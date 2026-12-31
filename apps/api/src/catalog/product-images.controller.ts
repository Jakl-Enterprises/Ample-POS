import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  StreamableFile,
} from "@nestjs/common";
import { schema } from "@pos/db";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import type { Response } from "express";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import { Db } from "../core/database";
import { RequireModule, RequirePermission } from "../core/decorators";
import { PHOTO_STORE, photoObjects, type PhotoStore } from "./photo-store";
import { Events } from "../core/events";
import { currentTenant, currentUserId } from "../core/request-context";
import { ZodPipe } from "../core/zod";
import { sniffLogoType } from "../platform/tenant.controller";

/** Largest upload accepted, before it is shrunk and re-encoded. */
export const IMAGE_UPLOAD_MAX_BYTES = 8 * 1024 * 1024;
/** Photos one item can have. */
export const IMAGES_PER_ITEM = 10;
/** The large copy fits in this square; the list's copy is a square crop of this size. */
const FULL_SIZE = 1200;
const THUMB_SIZE = 160;

const uploadBody = z.object({
  data: z
    .string()
    .min(1)
    .max(Math.ceil((IMAGE_UPLOAD_MAX_BYTES * 4) / 3) + 4),
});
const sizeQuery = z.object({ size: z.enum(["full", "thumb"]).default("full") });

/** Shrinks and re-encodes an upload. Re-encoding keeps only the pixels: no camera or location data. */
export async function encodeProductImage(bytes: Buffer) {
  // limitInputPixels guards against "decompression bombs": small files that expand to huge images.
  const source = () => sharp(bytes, { limitInputPixels: 40_000_000 }).rotate();
  const full = await source()
    .resize({
      width: FULL_SIZE,
      height: FULL_SIZE,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 82 })
    .toBuffer({ resolveWithObject: true });
  const thumb = await source()
    .resize({ width: THUMB_SIZE, height: THUMB_SIZE, fit: "cover" })
    .webp({ quality: 75 })
    .toBuffer();
  return {
    bytes: full.data,
    width: full.info.width,
    height: full.info.height,
    thumb,
  };
}

/** An item's photos. The first (lowest position) is its main photo, shown in lists. */
@Controller("catalog")
@RequireModule("catalog")
export class ProductImagesController {
  constructor(
    private readonly db: Db,
    private readonly events: Events,
    @Inject(PHOTO_STORE) private readonly store: PhotoStore,
  ) {}

  /**
   * The row values for a new photo: in R2 when it's configured (both copies uploaded first), otherwise in the
   * database. R2 objects are named <tenant>/<product>/<photo id> and never reused.
   */
  private async keep(productId: string, encoded: Awaited<ReturnType<typeof encodeProductImage>>) {
    if (!this.store.enabled) return { ...encoded };
    const id = randomUUID();
    const storageKey = `${currentTenant().tenantId}/${productId}/${id}`;
    const objects = photoObjects(storageKey);
    await this.store.put(objects.full, encoded.bytes, "image/webp");
    await this.store.put(objects.thumb, encoded.thumb, "image/webp");
    return {
      id,
      width: encoded.width,
      height: encoded.height,
      storageKey,
      externalUrl: this.store.publicUrl(objects.full),
    };
  }

  /** Removes a stored photo's R2 copies once its row is gone (nothing to do for others). */
  private async forget(storageKey: string | null) {
    if (!storageKey || !this.store.enabled) return;
    const objects = photoObjects(storageKey);
    await this.store.remove(objects.full);
    await this.store.remove(objects.thumb);
  }

  @RequirePermission("catalog.read")
  @Get("products/:id/images")
  async list(@Param("id", ParseUUIDPipe) productId: string) {
    await this.requireProduct(productId);
    return { images: await this.imagesOf(productId) };
  }

  /** The image itself, for the business's members only (row-level security keeps it to this business). */
  @RequirePermission("catalog.read")
  @Get("images/:imageId")
  async serve(
    @Param("imageId", ParseUUIDPipe) imageId: string,
    @Query(new ZodPipe(sizeQuery)) q: z.infer<typeof sizeQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const i = schema.productImages;
    const [row] = await this.db.tx
      .select({
        data: q.size === "thumb" ? i.thumb : i.bytes,
        contentType: i.contentType,
      })
      .from(i)
      .where(eq(i.id, imageId));
    // A linked photo has no bytes here: browsers load it from its own host (`url` in the list).
    if (!row?.data) throw new NotFoundException("Image not found");
    res.setHeader("X-Content-Type-Options", "nosniff");
    // An image never changes once saved (a new upload gets a new id), so it can be kept a while.
    res.setHeader("Cache-Control", "private, max-age=86400, immutable");
    res.setHeader("Content-Security-Policy", "default-src 'none'");
    return new StreamableFile(Buffer.from(row.data), {
      type: row.contentType,
      length: row.data.length,
    });
  }

  @RequirePermission("catalog.manage")
  @Post("products/:id/images")
  async upload(
    @Param("id", ParseUUIDPipe) productId: string,
    @Body(new ZodPipe(uploadBody)) body: z.infer<typeof uploadBody>,
  ) {
    await this.requireProduct(productId);
    const encoded = await decodeUpload(body.data);
    const i = schema.productImages;
    // Lock the item so two uploads at once can't both take the last place or the same position.
    await this.db.tx.execute(
      sql`select 1 from products where id = ${productId} for update`,
    );
    const [{ count, next }] = (await this.db.tx
      .select({
        count: sql<number>`count(*)`.mapWith(Number),
        next: sql<number>`coalesce(max(${i.position}) + 1, 0)`.mapWith(Number),
      })
      .from(i)
      .where(eq(i.productId, productId))) as [{ count: number; next: number }];
    if (count >= IMAGES_PER_ITEM)
      throw new BadRequestException(
        `An item can have up to ${IMAGES_PER_ITEM} photos. Remove one first.`,
      );
    const [saved] = await this.db.tx
      .insert(i)
      .values({
        tenantId: currentTenant().tenantId,
        productId,
        position: next,
        ...(await this.keep(productId, encoded)),
        createdBy: currentUserId(),
      })
      .returning({ id: i.id });
    await this.events.record(
      "product.image_added",
      { type: "product", id: productId },
      { imageId: saved!.id, bytes: encoded.bytes.length },
    );
    return { images: await this.imagesOf(productId) };
  }

  /** Swaps a photo for a new one in the same place (the main photo stays the main one). */
  @RequirePermission("catalog.manage")
  @Post("images/:imageId/replace")
  @HttpCode(200)
  async replace(
    @Param("imageId", ParseUUIDPipe) imageId: string,
    @Body(new ZodPipe(uploadBody)) body: z.infer<typeof uploadBody>,
  ) {
    const old = await this.findImage(imageId);
    const encoded = await decodeUpload(body.data);
    const i = schema.productImages;
    await this.db.tx.execute(
      sql`select 1 from products where id = ${old.productId} for update`,
    );
    // Inside one transaction: the new photo takes the old one's position as it goes.
    const kept = await this.keep(old.productId, encoded);
    await this.db.tx.delete(i).where(eq(i.id, imageId));
    const [saved] = await this.db.tx
      .insert(i)
      .values({
        tenantId: currentTenant().tenantId,
        productId: old.productId,
        position: old.position,
        ...kept,
        createdBy: currentUserId(),
      })
      .returning({ id: i.id });
    await this.events.record(
      "product.image_replaced",
      { type: "product", id: old.productId },
      { imageId: saved!.id, replaced: imageId, bytes: encoded.bytes.length },
    );
    await this.forget(old.storageKey);
    return { images: await this.imagesOf(old.productId) };
  }

  /** Makes this photo the item's main one; the others keep their order after it. */
  @RequirePermission("catalog.manage")
  @Post("images/:imageId/main")
  @HttpCode(200)
  async makeMain(@Param("imageId", ParseUUIDPipe) imageId: string) {
    const image = await this.findImage(imageId);
    const i = schema.productImages;
    await this.db.tx.execute(
      sql`select 1 from products where id = ${image.productId} for update`,
    );
    const [{ first }] = (await this.db.tx
      .select({ first: sql<number>`min(${i.position})`.mapWith(Number) })
      .from(i)
      .where(eq(i.productId, image.productId))) as [{ first: number }];
    if (image.position !== first) {
      // Shift everything up one, then put this photo in the freed first place.
      await this.db.tx
        .update(i)
        .set({ position: sql`${i.position} + 1` })
        .where(eq(i.productId, image.productId));
      await this.db.tx.update(i).set({ position: 0 }).where(eq(i.id, imageId));
    }
    await this.events.record(
      "product.image_main",
      { type: "product", id: image.productId },
      { imageId },
    );
    return { images: await this.imagesOf(image.productId) };
  }

  @RequirePermission("catalog.manage")
  @Delete("images/:imageId")
  async remove(@Param("imageId", ParseUUIDPipe) imageId: string) {
    const image = await this.findImage(imageId);
    const i = schema.productImages;
    await this.db.tx.delete(i).where(eq(i.id, imageId));
    await this.db.tx
      .update(i)
      .set({ position: sql`${i.position} - 1` })
      .where(
        and(eq(i.productId, image.productId), gt(i.position, image.position)),
      );
    await this.events.record(
      "product.image_removed",
      { type: "product", id: image.productId },
      { imageId },
    );
    await this.forget(image.storageKey);
    return { images: await this.imagesOf(image.productId) };
  }

  private async imagesOf(productId: string) {
    const i = schema.productImages;
    return this.db.tx
      .select({
        id: i.id,
        position: i.position,
        width: i.width,
        height: i.height,
        /** Set for a photo that browsers load straight from its host: a link, or one kept in R2. */
        url: i.externalUrl,
        storageKey: i.storageKey,
      })
      .from(i)
      .where(eq(i.productId, productId))
      .orderBy(asc(i.position), asc(i.createdAt))
      .then((rows) =>
        rows.map(({ storageKey, ...r }) => ({
          ...r,
          /** The list's small copy, for a photo kept in R2; otherwise the same as url (or null). */
          thumbUrl: storageKey && this.store.enabled ? this.store.publicUrl(photoObjects(storageKey).thumb) : r.url,
          /** Uploaded in Ample (kept here or in R2), as opposed to a link a connected app sent. */
          uploaded: storageKey !== null || r.url === null,
        })),
      );
  }

  private async findImage(imageId: string) {
    const i = schema.productImages;
    const [row] = await this.db.tx
      .select({ productId: i.productId, position: i.position, storageKey: i.storageKey })
      .from(i)
      .where(eq(i.id, imageId));
    if (!row) throw new NotFoundException("Image not found");
    return row;
  }

  private async requireProduct(productId: string) {
    const [row] = await this.db.tx
      .select({ id: schema.products.id })
      .from(schema.products)
      .where(eq(schema.products.id, productId));
    if (!row) throw new NotFoundException("Product not found");
  }
}

/** Checks an uploaded photo by its own bytes (PNG, JPEG or WebP, 8 MB at most) and re-encodes it. */
async function decodeUpload(data: string) {
  const text = data.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text))
    throw new BadRequestException("The photo didn’t upload properly. Try again.");
  const bytes = Buffer.from(text, "base64");
  if (bytes.length > IMAGE_UPLOAD_MAX_BYTES)
    throw new BadRequestException("The photo must be 8 MB or smaller");
  if (!sniffLogoType(bytes))
    throw new BadRequestException("The photo must be a PNG, JPEG or WebP image");
  return encodeProductImage(bytes).catch(() => {
    throw new BadRequestException(
      "That image couldn’t be read. Try saving it again as a PNG or JPEG.",
    );
  });
}
