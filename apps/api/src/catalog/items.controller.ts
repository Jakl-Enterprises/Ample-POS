import { Controller, Get, Header, Inject, Query, Res } from "@nestjs/common";
import { schema } from "@pos/db";
import { hasPermission } from "@pos/modules";
import { and, eq, sql, type SQL } from "drizzle-orm";
import type { Response } from "express";
import { z } from "zod";
import { Db } from "../core/database";
import { RequireModule, RequirePermission } from "../core/decorators";
import { currentTenant } from "../core/request-context";
import { ZodPipe } from "../core/zod";
import { toCsv } from "../imports/csv";
import { PHOTO_STORE, photoObjects, type PhotoStore } from "./photo-store";

/** "No category" in the category filter; a real category can't be this (they are trimmed text). */
export const NO_CATEGORY = "__none__";

const filters = {
  search: z.string().trim().max(100).optional(),
  status: z.enum(["active", "archived", "all"]).default("active"),
  category: z.string().trim().max(100).optional(),
};
const listQuery = z.object({
  ...filters,
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});
const exportQuery = z.object(filters);

/** The product row being listed, named in full: inside select lists the query builder leaves columns unqualified. */
const PRODUCT_ID = sql.raw('"products"."id"');
const VARIANT_ID = sql.raw('"product_variants"."id"');
const VARIANT_TRACKED = sql.raw('"product_variants"."track_inventory"');

/** Most rows one export holds (one per variant). */
const EXPORT_LIMIT = 100_000;

/**
 * The Items page: products as table rows with their main photo, codes, prices and stock, the cards above
 * the table, the category filter and the CSV export. Quantities and the inventory value need the inventory
 * tool and inventory.read; without them those figures are null rather than refused, so the list still works.
 */
@Controller("catalog/items")
@RequireModule("catalog")
@RequirePermission("catalog.read")
export class ItemsController {
  constructor(
    private readonly db: Db,
    @Inject(PHOTO_STORE) private readonly store: PhotoStore,
  ) {}

  @Get()
  async list(@Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    const stock = await this.canSeeStock();
    const where = this.where(q);
    const p = schema.products;
    const rows = await this.db.tx
      .select({
        id: p.id,
        name: p.name,
        description: p.description,
        category: p.category,
        status: p.status,
        version: p.version,
        imageId: sql<
          string | null
        >`(select i.id from product_images i where i.product_id = ${PRODUCT_ID} order by i.position, i.created_at limit 1)`,
        /** The main photo's link when it's a linked photo (shown straight from its host). */
        imageUrl: sql<
          string | null
        >`(select i.external_url from product_images i where i.product_id = ${PRODUCT_ID} order by i.position, i.created_at limit 1)`,
        imageKey: sql<
          string | null
        >`(select i.storage_key from product_images i where i.product_id = ${PRODUCT_ID} order by i.position, i.created_at limit 1)`,
        variantCount:
          sql<number>`(select count(*) from product_variants v where v.product_id = ${PRODUCT_ID} and v.status = 'active')`.mapWith(
            Number,
          ),
        // Codes and cost are shown only for an item sold as one variant; with several, the panel lists them.
        sku: sql<
          string | null
        >`(select min(v.sku) from product_variants v where v.product_id = ${PRODUCT_ID} and v.status = 'active' having count(*) = 1)`,
        barcode: sql<
          string | null
        >`(select min(b.barcode) from product_variants v join variant_barcodes b on b.variant_id = v.id
              where v.product_id = ${PRODUCT_ID} and v.status = 'active'
                and (select count(*) from product_variants w where w.product_id = ${PRODUCT_ID} and w.status = 'active') = 1)`,
        costMinor: sql<
          number | null
        >`(select min(v.cost_minor) from product_variants v where v.product_id = ${PRODUCT_ID} and v.status = 'active' having count(*) = 1)`.mapWith(
          (v) => (v == null ? null : Number(v)),
        ),
        priceMinor: sql<
          number | null
        >`(select min(v.price_minor) from product_variants v where v.product_id = ${PRODUCT_ID} and v.status = 'active')`.mapWith(
          (v) => (v == null ? null : Number(v)),
        ),
        priceMaxMinor: sql<
          number | null
        >`(select max(v.price_minor) from product_variants v where v.product_id = ${PRODUCT_ID} and v.status = 'active')`.mapWith(
          (v) => (v == null ? null : Number(v)),
        ),
        quantity: stock
          ? sql<
              number | null
            >`(select sum(s.on_hand) from product_variants v join stock_levels s on s.variant_id = v.id
                where v.product_id = ${PRODUCT_ID} and v.status = 'active' and v.track_inventory)`.mapWith(
              (v) => (v == null ? null : Number(v)),
            )
          : sql<null>`null`,
      })
      .from(p)
      .where(where)
      .orderBy(sql`lower(${p.name})`, p.id)
      .limit(q.limit)
      .offset(q.offset);
    const [{ total }] = (await this.db.tx
      .select({ total: sql<number>`count(*)`.mapWith(Number) })
      .from(p)
      .where(where)) as [{ total: number }];
    return {
      // A main photo kept in R2 shows its small copy; a linked one its link.
      items: rows.map(({ imageKey, ...r }) => ({
        ...r,
        imageUrl: imageKey && this.store.enabled ? this.store.publicUrl(photoObjects(imageKey).thumb) : r.imageUrl,
      })),
      total,
      stock,
      nextOffset:
        q.offset + rows.length < total ? q.offset + rows.length : null,
    };
  }

  /** The cards: active items, and with stock access the units on hand and their value at full price. */
  @Get("summary")
  async summary() {
    const stock = await this.canSeeStock();
    const [{ items }] = (await this.db.tx
      .select({ items: sql<number>`count(*)`.mapWith(Number) })
      .from(schema.products)
      .where(eq(schema.products.status, "active"))) as [{ items: number }];
    if (!stock)
      return {
        totalItems: items,
        totalQuantity: null,
        inventoryValueMinor: null,
      };
    // Units on hand, counting an oversold (negative) count as none; value at each variant's regular price.
    const [row] = (await this.db.tx.execute(sql`
      select coalesce(sum(greatest(s.on_hand, 0)), 0)::bigint as quantity,
             coalesce(sum(greatest(s.on_hand, 0)::bigint * v.price_minor), 0)::bigint as value
        from stock_levels s
        join product_variants v on v.id = s.variant_id
        join products p on p.id = v.product_id
       where v.status = 'active' and p.status = 'active' and v.track_inventory`)) as unknown as {
      quantity: string;
      value: string;
    }[];
    return {
      totalItems: items,
      totalQuantity: Number(row?.quantity ?? 0),
      inventoryValueMinor: Number(row?.value ?? 0),
    };
  }

  /** The categories in use, with how many items each has, for the filter. */
  @Get("categories")
  async categories() {
    const p = schema.products;
    const rows = await this.db.tx
      .select({
        category: p.category,
        items: sql<number>`count(*)`.mapWith(Number),
      })
      .from(p)
      .where(sql`${p.status} = 'active'`)
      .groupBy(p.category)
      .orderBy(sql`lower(${p.category}) nulls last`);
    return {
      categories: rows
        .filter((r) => r.category)
        .map((r) => ({ name: r.category!, items: r.items })),
      uncategorized: rows.find((r) => !r.category)?.items ?? 0,
    };
  }

  /** One row per variant, with the same filters as the list. */
  @Get("export.csv")
  @Header("Content-Type", "text/csv; charset=utf-8")
  async export(
    @Query(new ZodPipe(exportQuery)) q: z.infer<typeof exportQuery>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const stock = await this.canSeeStock();
    const p = schema.products;
    const v = schema.productVariants;
    const rows = await this.db.tx
      .select({
        sku: v.sku,
        barcodes: sql<string>`coalesce((select string_agg(b.barcode, ' ' order by b.created_at, b.barcode) from variant_barcodes b where b.variant_id = ${VARIANT_ID}), '')`,
        name: p.name,
        variant: v.name,
        description: p.description,
        category: p.category,
        quantity: stock
          ? sql<
              number | null
            >`case when ${VARIANT_TRACKED} then (select sum(s.on_hand) from stock_levels s where s.variant_id = ${VARIANT_ID}) end`.mapWith(
              (x) => (x == null ? null : Number(x)),
            )
          : sql<null>`null`,
        priceMinor: v.priceMinor,
        costMinor: v.costMinor,
        status: sql<string>`case when ${p.status} = 'archived' or ${v.status} = 'archived' then 'archived' else 'active' end`,
      })
      .from(v)
      .innerJoin(p, eq(p.id, v.productId))
      .where(
        and(
          this.where(q),
          q.status === "active" ? eq(v.status, "active") : undefined,
        ),
      )
      .orderBy(sql`lower(${p.name})`, p.id, v.position, v.id)
      .limit(EXPORT_LIMIT);
    const dollars = (minor: number | null) =>
      minor == null ? "" : (minor / 100).toFixed(2);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="ample-pos-items-${new Date().toISOString().slice(0, 10)}.csv"`,
    );
    return toCsv([
      [
        "Item #",
        "UPC",
        "Item name",
        "Variant",
        "Description",
        "Category",
        ...(stock ? ["Quantity"] : []),
        "Price",
        "Cost",
        "Status",
      ],
      ...rows.map((r) => [
        r.sku,
        r.barcodes,
        r.name,
        r.variant,
        r.description,
        r.category,
        ...(stock ? [r.quantity] : []),
        dollars(r.priceMinor),
        dollars(r.costMinor),
        r.status,
      ]),
    ]);
  }

  private where(q: {
    search?: string;
    status: "active" | "archived" | "all";
    category?: string;
  }): SQL | undefined {
    const p = schema.products;
    const parts: (SQL | undefined)[] = [
      q.status === "all" ? undefined : eq(p.status, q.status),
    ];
    if (q.category === NO_CATEGORY) parts.push(sql`${p.category} is null`);
    else if (q.category) parts.push(eq(p.category, q.category));
    if (q.search) {
      const term = `%${q.search.replace(/[\\%_]/g, "\\$&")}%`;
      // Title, description or category; any variant's item # (SKU); or an exact UPC/barcode.
      parts.push(sql`(${p.name} ilike ${term} or ${p.description} ilike ${term} or ${p.category} ilike ${term}
        or exists (select 1 from product_variants v where v.product_id = ${p.id} and v.sku ilike ${term})
        or exists (select 1 from product_variants v join variant_barcodes b on b.variant_id = v.id
                    where v.product_id = ${p.id} and b.barcode = ${q.search}))`);
    }
    return and(...parts);
  }

  /** Whether this person may see stock: the inventory tool is on and they have inventory.read. */
  private async canSeeStock(): Promise<boolean> {
    if (!hasPermission(currentTenant().permissions, "inventory.read"))
      return false;
    const [row] = await this.db.tx
      .select({ enabled: schema.tenantModules.enabled })
      .from(schema.tenantModules)
      .where(eq(schema.tenantModules.moduleId, "inventory"));
    return row?.enabled ?? false;
  }
}
