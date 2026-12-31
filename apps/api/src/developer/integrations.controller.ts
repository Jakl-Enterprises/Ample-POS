import { BadRequestException, Body, Controller, HttpCode, Post } from '@nestjs/common';
import { schema } from '@pos/db';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { Db } from '../core/database';
import { RequireModule, RequirePermission } from '../core/decorators';
import { Events } from '../core/events';
import { currentContext, currentTenant } from '../core/request-context';
import { ZodPipe } from '../core/zod';
import { LedgerService } from '../inventory/ledger.service';

const money = z.number().int().min(0).max(1_000_000_000_00);
const sku = z.string().trim().min(1).max(64);
const barcode = z.string().trim().regex(/^[!-~]{1,64}$/, 'printable characters only, max 64');
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')
  .refine((d) => new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'not a real date');
const measure = z.number().min(0).max(1_000_000);
/** Photos one item can have (as for uploads). */
const PHOTOS_PER_ITEM = 10;
/**
 * A photo on an image host. Browsers load it from there and Ample's server never fetches it, so only plain
 * https links to named hosts are taken: no credentials in the link, no IP addresses or local names.
 */
const imageUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((raw) => {
    try {
      const u = new URL(raw);
      const host = u.hostname.toLowerCase();
      return (
        u.protocol === 'https:' &&
        !u.username &&
        !u.password &&
        host.includes('.') &&
        !/^[\d.]+$/.test(host) &&
        !host.startsWith('[') &&
        !host.endsWith('.local') &&
        !host.endsWith('.internal') &&
        host !== 'localhost'
      );
    } catch {
      return false;
    }
  }, 'an https link to an image on a named host');

const upsertBody = z.object({
  products: z
    .array(
      z.object({
        sku,
        /** Product name. */
        name: z.string().trim().min(1).max(200),
        /** Variant name, e.g. "Large"; defaults to "Default". */
        variantName: z.string().trim().min(1).max(100).optional(),
        priceMinor: money,
        costMinor: money.nullable().optional(),
        category: z.string().trim().max(100).nullable().optional(),
        description: z.string().trim().max(5000).nullable().optional(),
        trackInventory: z.boolean().optional(),
        /** Replaces the variant's barcodes when present. */
        barcodes: z.array(barcode).max(20).optional(),
        status: z.enum(['active', 'archived']).optional(),
        // Below: left as they are when missing; null clears them.
        category2: z.string().trim().max(100).nullable().optional(),
        condition: z.string().trim().max(50).nullable().optional(),
        /** Charged instead of the price while in effect (sale days in the store's time zone, inclusive). */
        salePriceMinor: money.nullable().optional(),
        saleStartsOn: day.nullable().optional(),
        saleEndsOn: day.nullable().optional(),
        retailMinor: money.nullable().optional(),
        weightLb: measure.nullable().optional(),
        lengthIn: measure.nullable().optional(),
        widthIn: measure.nullable().optional(),
        heightIn: measure.nullable().optional(),
        /** The item's main vendor, created in Suppliers if it's new; null removes the main vendor. */
        vendorName: z.string().trim().min(1).max(200).nullable().optional(),
        /** The vendor's own item number (with vendorName). */
        vendorSku: z.string().trim().max(100).nullable().optional(),
        /** On hand at the store, set to this number (not added). */
        onHand: z.number().int().min(-1_000_000).max(1_000_000).optional(),
        /** The item's linked photos, main first; replaces the links sent before. Photos uploaded in Ample stay, after these. */
        imageUrls: z.array(imageUrl).max(PHOTOS_PER_ITEM).optional(),
      })
      .refine((p) => !p.saleStartsOn || !p.saleEndsOn || p.saleEndsOn >= p.saleStartsOn, { message: 'The sale can’t end before it starts', path: ['saleEndsOn'] })
      .refine((p) => p.vendorSku == null || p.vendorName != null, { message: 'vendorSku needs vendorName', path: ['vendorSku'] }),
    )
    .min(1)
    .max(500)
    .refine((list) => new Set(list.map((p) => p.sku.toLowerCase())).size === list.length, 'each SKU may appear once'),
  /** Where onHand counts go; needed only when the business has more than one open store. */
  locationId: z.string().uuid().optional(),
});

const levelsBody = z.object({
  locationId: z.string().uuid(),
  levels: z
    .array(
      z
        .object({ sku: sku.optional(), variantId: z.string().uuid().optional(), onHand: z.number().int().min(-1_000_000).max(1_000_000) })
        .refine((l) => Boolean(l.sku) !== Boolean(l.variantId), 'give either sku or variantId'),
    )
    .min(1)
    .max(1000),
  note: z.string().trim().max(500).optional(),
  /** Send the same key again to safely retry without applying twice. */
  idempotencyKey: z.string().trim().min(8).max(100).optional(),
});

type RowResult = {
  sku: string;
  status: 'created' | 'updated' | 'error';
  productId?: string;
  variantId?: string;
  error?: string;
  /** What didn't apply although the row saved, e.g. stock for an item that isn't tracked. */
  warnings?: string[];
};

/** The fields shared by a new and an updated variant: only those sent (null clears). */
function variantFields(row: z.infer<typeof upsertBody>['products'][number]) {
  const keys = ['salePriceMinor', 'saleStartsOn', 'saleEndsOn', 'retailMinor', 'weightLb', 'lengthIn', 'widthIn', 'heightIn'] as const;
  return Object.fromEntries(keys.filter((k) => row[k] !== undefined).map((k) => [k, row[k]]));
}

/**
 * Bulk endpoints for another app (a hub, an ERP, a supplier feed) that keeps
 * its own product list and stock counts and pushes them in. Rows are matched
 * by SKU; each row succeeds or fails on its own.
 */
@Controller('integrations')
export class IntegrationsController {
  constructor(
    private readonly db: Db,
    private readonly events: Events,
    private readonly ledger: LedgerService,
  ) {}

  /** Creates products that don't exist yet and updates the ones that do, by SKU. */
  @RequireModule('catalog')
  @RequirePermission('catalog.manage')
  @Post('products/upsert')
  @HttpCode(200)
  async upsertProducts(@Body(new ZodPipe(upsertBody)) body: z.infer<typeof upsertBody>) {
    const { tenantId } = currentTenant();
    const v = schema.productVariants;
    const existing = await this.db.tx
      .select({ id: v.id, productId: v.productId, sku: v.sku })
      .from(v)
      .where(inArray(sql`lower(${v.sku})`, body.products.map((p) => p.sku.toLowerCase())));
    const bySku = new Map(existing.map((e) => [e.sku!.toLowerCase(), e]));

    const results: RowResult[] = [];
    for (const row of body.products) {
      const found = bySku.get(row.sku.toLowerCase());
      try {
        // Each row in its own savepoint: a bad row doesn't undo the others.
        const result = await this.db.tx.transaction(async (sp) => {
          if (found) {
            await sp
              .update(schema.products)
              .set({
                name: row.name,
                ...(row.category !== undefined ? { category: row.category } : {}),
                ...(row.category2 !== undefined ? { category2: row.category2 } : {}),
                ...(row.condition !== undefined ? { condition: row.condition } : {}),
                ...(row.description !== undefined ? { description: row.description } : {}),
                version: sql`${schema.products.version} + 1`,
                updatedAt: new Date(),
              })
              .where(eq(schema.products.id, found.productId));
            await sp
              .update(v)
              .set({
                priceMinor: row.priceMinor,
                ...(row.variantName ? { name: row.variantName } : {}),
                ...(row.costMinor !== undefined ? { costMinor: row.costMinor } : {}),
                ...(row.trackInventory !== undefined ? { trackInventory: row.trackInventory } : {}),
                ...(row.status ? { status: row.status } : {}),
                ...variantFields(row),
                version: sql`${v.version} + 1`,
                updatedAt: new Date(),
              })
              .where(eq(v.id, found.id));
            if (row.barcodes) {
              await sp.delete(schema.variantBarcodes).where(eq(schema.variantBarcodes.variantId, found.id));
              if (row.barcodes.length) await sp.insert(schema.variantBarcodes).values(row.barcodes.map((b) => ({ tenantId, variantId: found.id, barcode: b })));
            }
            await this.extras(sp, tenantId, found.productId, found.id, row);
            return { status: 'updated' as const, productId: found.productId, variantId: found.id };
          }
          const [product] = await sp
            .insert(schema.products)
            .values({
              tenantId,
              name: row.name,
              category: row.category ?? null,
              category2: row.category2 ?? null,
              condition: row.condition ?? null,
              description: row.description ?? null,
              status: row.status ?? 'active',
            })
            .returning({ id: schema.products.id });
          const [variant] = await sp
            .insert(v)
            .values({
              tenantId,
              productId: product!.id,
              name: row.variantName ?? 'Default',
              sku: row.sku,
              priceMinor: row.priceMinor,
              costMinor: row.costMinor ?? null,
              trackInventory: row.trackInventory ?? true,
              status: row.status ?? 'active',
              ...variantFields(row),
            })
            .returning({ id: v.id });
          if (row.barcodes?.length) await sp.insert(schema.variantBarcodes).values(row.barcodes.map((b) => ({ tenantId, variantId: variant!.id, barcode: b })));
          await this.extras(sp, tenantId, product!.id, variant!.id, row);
          return { status: 'created' as const, productId: product!.id, variantId: variant!.id };
        });
        if (result.status === 'created') {
          await this.events.record('product.created', { type: 'product', id: result.productId }, { name: row.name, sku: row.sku, source: 'api' });
        } else {
          await this.events.record('variant.updated', { type: 'variant', id: result.variantId }, { productId: result.productId, sku: row.sku, priceMinor: row.priceMinor, source: 'api' });
        }
        results.push({ sku: row.sku, ...result });
      } catch (err) {
        results.push({ sku: row.sku, status: 'error', error: friendly(err) });
      }
    }

    // Stock for the rows that saved, as one adjustment at the store.
    const counts = body.products.flatMap((row) => {
      const saved = results.find((r) => r.sku === row.sku && r.variantId);
      return row.onHand !== undefined && saved ? [{ variantId: saved.variantId!, onHand: row.onHand }] : [];
    });
    if (counts.length) {
      const locationId = body.locationId ?? (await this.onlyStore());
      const stock = await this.applyLevels(locationId, counts, `Stock levels set by ${currentContext().apiKey?.name ?? 'an integration'}`);
      for (const r of stock.results) {
        if (r.status !== 'error') continue;
        const row = results.find((x) => x.variantId === r.variantId);
        if (row) row.warnings = [...(row.warnings ?? []), `Stock not set: ${r.error}`];
      }
    }
    return summary(results);
  }

  /** Category-independent extras of a saved row: its main vendor and its linked photos. */
  private async extras(
    sp: Parameters<Parameters<Db['tx']['transaction']>[0]>[0],
    tenantId: string,
    productId: string,
    variantId: string,
    row: z.infer<typeof upsertBody>['products'][number],
  ) {
    if (row.vendorName !== undefined) {
      const sup = schema.suppliers;
      const link = schema.supplierProducts;
      if (row.vendorName === null) {
        await sp.delete(link).where(and(eq(link.variantId, variantId), eq(link.isPrimary, true)));
      } else {
        // The vendor by name (as Suppliers keeps them: one open supplier per name), added if it's new.
        let [vendor] = await sp
          .select({ id: sup.id })
          .from(sup)
          .where(and(sql`lower(${sup.name}) = lower(${row.vendorName})`, isNull(sup.archivedAt)));
        if (!vendor) {
          [vendor] = await sp.insert(sup).values({ tenantId, name: row.vendorName }).returning({ id: sup.id });
          await this.events.record('supplier.created', { type: 'supplier', id: vendor!.id }, { name: row.vendorName, source: 'api' });
        }
        await sp
          .update(link)
          .set({ isPrimary: false, updatedAt: new Date() })
          .where(and(eq(link.variantId, variantId), eq(link.isPrimary, true), sql`${link.supplierId} <> ${vendor!.id}`));
        const values = { isPrimary: true, updatedAt: new Date(), ...(row.vendorSku !== undefined ? { supplierSku: row.vendorSku } : {}) };
        await sp
          .insert(link)
          .values({ tenantId, variantId, supplierId: vendor!.id, supplierSku: row.vendorSku ?? null, isPrimary: true })
          .onConflictDoUpdate({ target: [link.tenantId, link.supplierId, link.variantId], set: values });
      }
    }
    if (row.imageUrls !== undefined) {
      const i = schema.productImages;
      const links = [...new Set(row.imageUrls)];
      await sp.execute(sql`select 1 from products where id = ${productId} for update`);
      // Only the links sent before: photos uploaded in Ample (in the database or R2) stay.
      await sp.delete(i).where(and(eq(i.productId, productId), sql`${i.externalUrl} is not null and ${i.storageKey} is null`));
      const uploaded = await sp
        .select({ id: i.id })
        .from(i)
        .where(eq(i.productId, productId))
        .orderBy(asc(i.position), asc(i.createdAt));
      if (links.length + uploaded.length > PHOTOS_PER_ITEM)
        throw new BadRequestException(
          `An item can have up to ${PHOTOS_PER_ITEM} photos; it has ${uploaded.length} uploaded in Ample POS, so send at most ${PHOTOS_PER_ITEM - uploaded.length} links`,
        );
      // Links first, in the order sent; photos uploaded in Ample follow.
      for (const [n, u] of uploaded.entries()) await sp.update(i).set({ position: links.length + n }).where(eq(i.id, u.id));
      if (links.length)
        await sp.insert(i).values(links.map((url, position) => ({ tenantId, productId, position, externalUrl: url, contentType: 'image/webp' })));
    }
  }

  /** The business's one open store, for stock sent without a location. */
  private async onlyStore(): Promise<string> {
    const l = schema.locations;
    const open = await this.db.tx.select({ id: l.id }).from(l).where(isNull(l.archivedAt)).limit(2);
    if (open.length === 1) return open[0]!.id;
    throw new BadRequestException(
      open.length ? 'This business has more than one store: send locationId with onHand' : 'Add a store before sending stock (onHand)',
    );
  }

  /**
   * Sets on-hand counts at one location to the numbers given (not +/-).
   * Recorded as one stock adjustment, so history and reports stay correct.
   */
  @RequireModule('inventory')
  @RequirePermission('inventory.adjust')
  @Post('inventory/levels')
  @HttpCode(200)
  async setLevels(@Body(new ZodPipe(levelsBody)) body: z.infer<typeof levelsBody>) {
    return this.applyLevels(body.locationId, body.levels, body.note, body.idempotencyKey);
  }

  /** Sets on-hand counts at one location, as one stock adjustment; each row reports set, unchanged or why not. */
  private async applyLevels(
    locationId: string,
    levels: { sku?: string; variantId?: string; onHand: number }[],
    givenNote?: string,
    idempotencyKey?: string,
  ) {
    const body = { locationId, levels, note: givenNote, idempotencyKey };
    const v = schema.productVariants;
    const skus = body.levels.filter((l) => l.sku).map((l) => l.sku!.toLowerCase());
    const ids = body.levels.filter((l) => l.variantId).map((l) => l.variantId!);
    const variants = await this.db.tx
      .select({ id: v.id, sku: v.sku, track: v.trackInventory })
      .from(v)
      .where(
        sql`${skus.length ? inArray(sql`lower(${v.sku})`, skus) : sql`false`} or ${ids.length ? inArray(v.id, ids) : sql`false`}`,
      );
    const bySku = new Map(variants.filter((x) => x.sku).map((x) => [x.sku!.toLowerCase(), x]));
    const byId = new Map(variants.map((x) => [x.id, x]));

    const [location] = await this.db.tx
      .select({ id: schema.locations.id })
      .from(schema.locations)
      .where(and(eq(schema.locations.id, body.locationId), isNull(schema.locations.archivedAt)));
    if (!location) throw new BadRequestException('Location not found or archived');

    const current = variants.length
      ? await this.db.tx
          .select({ variantId: schema.stockLevels.variantId, onHand: schema.stockLevels.onHand })
          .from(schema.stockLevels)
          .where(and(eq(schema.stockLevels.locationId, body.locationId), inArray(schema.stockLevels.variantId, variants.map((x) => x.id))))
      : [];
    const onHand = new Map(current.map((c) => [c.variantId, c.onHand]));

    type LevelResult = { sku: string | null; variantId: string | null; status: 'set' | 'unchanged' | 'error'; before?: number; after?: number; error?: string };
    const results: LevelResult[] = [];
    const lines: { variantId: string; quantityDelta: number }[] = [];
    const seen = new Set<string>();
    for (const level of body.levels) {
      const variant = level.sku ? bySku.get(level.sku.toLowerCase()) : byId.get(level.variantId!);
      const ref = { sku: level.sku ?? variant?.sku ?? null, variantId: variant?.id ?? level.variantId ?? null };
      if (!variant) {
        results.push({ ...ref, status: 'error', error: 'No product with this SKU' });
        continue;
      }
      if (!variant.track) {
        results.push({ ...ref, status: 'error', error: 'Inventory isn’t tracked for this product' });
        continue;
      }
      if (seen.has(variant.id)) {
        results.push({ ...ref, status: 'error', error: 'Listed more than once' });
        continue;
      }
      seen.add(variant.id);
      const before = onHand.get(variant.id) ?? 0;
      if (before === level.onHand) {
        results.push({ ...ref, status: 'unchanged', before, after: before });
        continue;
      }
      lines.push({ variantId: variant.id, quantityDelta: level.onHand - before });
      results.push({ ...ref, status: 'set', before, after: level.onHand });
    }

    let operationId: string | null = null;
    if (lines.length) {
      const note = body.note ?? `Stock levels set by ${currentContext().apiKey?.name ?? 'an integration'}`;
      const result = await this.ledger.record({
        kind: 'adjustment',
        idempotencyKey: body.idempotencyKey,
        note,
        lines: lines.map((l) => ({ locationId: body.locationId, ...l, reason: 'adjustment' as const })),
      });
      operationId = result.operationId;
      if (!result.replayed) {
        await this.events.record('inventory.adjusted', { type: 'operation', id: result.operationId }, { note, source: 'api', lines: result.movements.map((m) => ({ locationId: m.locationId, variantId: m.variantId, quantityDelta: m.quantityDelta })) });
      }
    }
    return {
      operationId,
      set: results.filter((r) => r.status === 'set').length,
      unchanged: results.filter((r) => r.status === 'unchanged').length,
      errors: results.filter((r) => r.status === 'error').length,
      results,
    };
  }
}

function summary(results: RowResult[]) {
  return {
    created: results.filter((r) => r.status === 'created').length,
    updated: results.filter((r) => r.status === 'updated').length,
    errors: results.filter((r) => r.status === 'error').length,
    results,
  };
}

/** Database errors in plain words. */
function friendly(err: unknown): string {
  for (let e: unknown = err; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    const pg = e as { code?: string; constraint_name?: string; message?: string };
    if (pg.code === '23505' && pg.constraint_name === 'suppliers_name') return 'A vendor with this name was just added; send the row again';
    if (pg.code === '23505') return pg.constraint_name?.includes('barcode') ? 'A barcode is already used by another product' : 'Already exists';
    if (pg.code === '23514')
      return pg.constraint_name === 'product_variants_sale_dates' ? 'The sale can’t end before it starts' : 'A value is out of range';
  }
  return (err as Error)?.message ?? 'Could not save';
}
