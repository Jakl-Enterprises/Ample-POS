import { randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { schema } from '@pos/db';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../../core/config';
import { Db } from '../../core/database';
import { Events } from '../../core/events';
import { currentTenant, currentUserId } from '../../core/request-context';
import { SECRET_BOX, type SecretBox } from '../../core/secrets';
import { LedgerService } from '../../inventory/ledger.service';
import type { PushResult } from '../shopify/shopify-sync.service';
import { WooClient, WooError, type WooOrder, type WooProduct } from './client';
import { WOO_FETCH, type WooFetch } from './safe-fetch';

type Connection = typeof schema.integrationConnections.$inferSelect;

interface Credentials {
  consumerKey: string;
  consumerSecret: string;
  /** Made by us; WooCommerce signs webhook deliveries with it. */
  webhookSecret: string;
}

export const WOO_WEBHOOK_TOPICS = ['product.created', 'product.updated', 'product.deleted', 'product.restored', 'order.created', 'order.updated'];

/** Order statuses in which WooCommerce has taken the items out of its stock. */
const STOCK_TAKEN = new Set(['processing', 'on-hold', 'completed']);

/**
 * Normalises what a person types as their store address to "host[/path]",
 * e.g. "https://Shop.Example.com/store/" → "shop.example.com/store".
 * Only https addresses with a real host name are accepted.
 */
export function normaliseStoreAddress(input: string): string | null {
  const raw = input.trim();
  if (!raw || /^http:\/\//i.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(/^https:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (url.username || url.password || url.port || url.search || url.hash) return null;
  const host = url.hostname.toLowerCase();
  // A dotted public-looking name; not an IP address or a single-label host like "localhost".
  if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) return null;
  const path = url.pathname.replace(/\/+$/, '').replace(/\/wp-json.*$/, '');
  if (path && !/^(\/[A-Za-z0-9._~-]+)+$/.test(path)) return null;
  return `${host}${path}`;
}

/** WooCommerce price strings ("12", "12.5", "12.50", "12.500") to minor units. */
export function parseWooMoney(value: string): number | null {
  const m = /^(\d{1,12})(?:\.(\d{1,2})0*)?$/.exec(value.trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
}

/**
 * Keeps a business in step with one WooCommerce store, the same way as Shopify:
 *  - catalog: imported from WooCommerce (names, SKUs, GTINs, regular prices)
 *  - stock:   Ample POS's count at the chosen location is sent to WooCommerce
 *  - orders:  paid online orders take stock from that location
 * WooCommerce keeps one stock count per item, so one location stands for the store.
 */
@Injectable()
export class WooSyncService {
  private readonly logger = new Logger('WooSync');

  constructor(
    private readonly db: Db,
    private readonly events: Events,
    private readonly ledger: LedgerService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(SECRET_BOX) private readonly secrets: SecretBox | null,
    @Inject(WOO_FETCH) private readonly fetchImpl: WooFetch,
  ) {}

  // Connection ---------------------------------------------------------------

  async connection(): Promise<Connection | null> {
    const [conn] = await this.db.tx
      .select()
      .from(schema.integrationConnections)
      .where(and(eq(schema.integrationConnections.provider, 'woocommerce'), ne(schema.integrationConnections.status, 'disconnected')));
    return conn ?? null;
  }

  async requireConnection(): Promise<Connection> {
    const conn = await this.connection();
    if (!conn) throw new NotFoundException('Connect a WooCommerce store first');
    return conn;
  }

  async connect(input: { storeAddress: string; consumerKey: string; consumerSecret: string }) {
    const box = this.box();
    if (await this.connection()) throw new ConflictException('A WooCommerce store is already connected. Disconnect it first.');
    const address = input.storeAddress;
    const credentials: Credentials = { consumerKey: input.consumerKey, consumerSecret: input.consumerSecret, webhookSecret: randomBytes(32).toString('hex') };
    const client = new WooClient(`https://${address}`, credentials.consumerKey, credentials.consumerSecret, this.fetchImpl);
    let currency: string;
    try {
      currency = await client.currency();
    } catch (err) {
      throw new BadRequestException(`Could not connect to ${address}: ${(err as Error).message}`);
    }
    const [tenant] = await this.db.tx.select({ currency: schema.tenants.currency }).from(schema.tenants);
    if (currency !== tenant!.currency) throw new BadRequestException(`${address} sells in ${currency} but this business uses ${tenant!.currency}`);
    const [conn] = await this.db.tx
      .insert(schema.integrationConnections)
      .values({
        tenantId: currentTenant().tenantId,
        provider: 'woocommerce',
        shopDomain: address,
        credentials: box.seal(credentials),
        statusMessage: `Connected to ${address}`,
        createdBy: currentUserId(),
      })
      .returning();
    await this.events.audit('integration.connected', { type: 'integration', id: conn!.id }, { provider: 'woocommerce', shopDomain: address, method: 'token' });
    return this.status();
  }

  async disconnect() {
    const conn = await this.requireConnection();
    await this.db.tx
      .update(schema.integrationConnections)
      .set({ status: 'disconnected', statusMessage: 'Disconnected' })
      .where(eq(schema.integrationConnections.id, conn.id));
    await this.events.audit('integration.disconnected', { type: 'integration', id: conn.id }, { provider: 'woocommerce' });
    return { connected: false };
  }

  async status() {
    const conn = await this.connection();
    if (!conn) return { connected: false as const };
    const [counts] = await this.db.tx.execute<{ products: string; variants: string; issues: string }>(sql`
      select
        (select count(*) from external_mappings where connection_id = ${conn.id} and kind = 'product') as products,
        (select count(*) from external_mappings where connection_id = ${conn.id} and kind = 'variant') as variants,
        (select count(*) from sync_issues where connection_id = ${conn.id} and resolved_at is null) as issues
    `);
    const { credentials: _hidden, ...publicFields } = conn;
    return {
      connected: true as const,
      ...publicFields,
      webhookUrl: this.webhookUrl(conn),
      counts: { products: Number(counts?.products), variants: Number(counts?.variants), openIssues: Number(counts?.issues) },
    };
  }

  private webhookUrl(conn: Connection): string | null {
    return this.config.PUBLIC_API_URL ? `${this.config.PUBLIC_API_URL.replace(/\/+$/, '')}/webhooks/woocommerce/${conn.id}` : null;
  }

  /** The location whose stock the website shows, and which online orders take stock from. */
  async updateSettings(settings: { locationId: string | null }) {
    const conn = await this.requireConnection();
    if (settings.locationId) {
      const [loc] = await this.db.tx.select({ id: schema.locations.id }).from(schema.locations).where(eq(schema.locations.id, settings.locationId));
      if (!loc) throw new NotFoundException('Location not found');
    }
    await this.db.tx
      .update(schema.integrationConnections)
      .set({ settings: settings.locationId ? { onlineOrdersLocationId: settings.locationId } : {} })
      .where(eq(schema.integrationConnections.id, conn.id));
    return this.status();
  }

  // Catalog (WooCommerce -> POS) ---------------------------------------------

  async importCatalog() {
    const conn = await this.requireConnection();
    const totals = { products: 0, created: 0, updated: 0, matched: 0, skipped: 0 };
    try {
      for await (const product of this.client(conn).products()) {
        const r = await this.upsertProduct(conn, product);
        totals.products++;
        totals.created += r.created;
        totals.updated += r.updated;
        totals.matched += r.matched;
        totals.skipped += r.skipped;
      }
    } catch (err) {
      throw this.asHttpError(err);
    }
    await this.db.tx.update(schema.integrationConnections).set({ lastImportAt: new Date() }).where(eq(schema.integrationConnections.id, conn.id));
    await this.events.audit('integration.catalog_imported', { type: 'integration', id: conn.id }, { provider: 'woocommerce', ...totals });
    return totals;
  }

  /** Webhook path: re-read one product (or a variation's product) from the store and apply it. */
  async importProduct(productId: string) {
    const conn = await this.requireConnection();
    const product = await this.call(conn, (c) => c.product(productId));
    if (product) await this.upsertProduct(conn, product);
    else await this.archiveProduct(conn, productId);
  }

  /** A product deleted (or trashed) in the store stops being sold here; its history stays. */
  async archiveProduct(conn: Connection, productId: string) {
    const mapped = (await this.mappings(conn.id, 'product')).get(productId);
    if (!mapped) return;
    await this.db.tx
      .update(schema.products)
      .set({ status: 'archived', version: sql`${schema.products.version} + 1`, updatedAt: new Date() })
      .where(eq(schema.products.id, mapped.internalId));
  }

  private async upsertProduct(conn: Connection, product: WooProduct) {
    const r = { created: 0, updated: 0, matched: 0, skipped: 0 };
    // Grouped products are only a list of other products; external ones are links to another shop.
    if (product.type !== 'simple' && product.type !== 'variable') {
      r.skipped++;
      return r;
    }
    const tx = this.db.tx;
    const status = product.status === 'publish' ? 'active' : 'archived';
    const productMappings = await this.mappings(conn.id, 'product');
    const variantMappings = await this.mappings(conn.id, 'variant');

    // Where each store item should land: its mapped variant, or an unmapped one with the same SKU.
    const targets = new Map<string, { variantId: string; productId: string; matched: boolean }>();
    for (const v of product.variants) {
      const mapped = variantMappings.get(v.id);
      if (mapped) {
        const [pv] = await tx.select({ productId: schema.productVariants.productId }).from(schema.productVariants).where(eq(schema.productVariants.id, mapped.internalId));
        if (pv) targets.set(v.id, { variantId: mapped.internalId, productId: pv.productId, matched: false });
        continue;
      }
      if (!v.sku) continue;
      const [bySku] = await tx
        .select({ id: schema.productVariants.id, productId: schema.productVariants.productId })
        .from(schema.productVariants)
        .where(
          and(
            sql`lower(${schema.productVariants.sku}) = lower(${v.sku})`,
            sql`not exists (select 1 from external_mappings m where m.connection_id = ${conn.id} and m.kind = 'variant' and m.internal_id = ${schema.productVariants.id})`,
          ),
        );
      if (bySku) targets.set(v.id, { variantId: bySku.id, productId: bySku.productId, matched: true });
    }

    let productId = productMappings.get(product.id)?.internalId ?? [...targets.values()][0]?.productId ?? null;
    if (productId) {
      const [existing] = await tx.select().from(schema.products).where(eq(schema.products.id, productId));
      if (!existing) productId = null;
      else if (existing.name !== product.name || existing.status !== status || (existing.category ?? '') !== product.category) {
        await tx
          .update(schema.products)
          .set({ name: product.name, status, category: product.category || null, version: sql`${schema.products.version} + 1`, updatedAt: new Date() })
          .where(eq(schema.products.id, productId));
      }
    }
    if (!productId) {
      const [created] = await tx
        .insert(schema.products)
        .values({ tenantId: conn.tenantId, name: product.name, status, category: product.category || null })
        .returning({ id: schema.products.id });
      productId = created!.id;
    }
    await this.setMapping(conn, 'product', product.id, productId);

    for (const [position, v] of product.variants.entries()) {
      const label = `${product.name} — ${v.title}`;
      const price = parseWooMoney(v.price);
      if (price === null) {
        await this.issue(conn, 'invalid_price', `${label}: ${v.price ? `price "${v.price}" could not be read` : 'has no price in the store'}`, v.id);
        r.skipped++;
        continue;
      }
      const target = targets.get(v.id);
      let sku = v.sku;
      if (sku) {
        const [clash] = await tx
          .select({ id: schema.productVariants.id })
          .from(schema.productVariants)
          .where(and(sql`lower(${schema.productVariants.sku}) = lower(${sku})`, target ? ne(schema.productVariants.id, target.variantId) : undefined));
        if (clash) {
          await this.issue(conn, 'duplicate_sku', `${label}: SKU ${sku} is already used by another item; imported without it`, v.id);
          sku = null;
        }
      }
      const fields = {
        name: v.title,
        sku,
        priceMinor: price,
        trackInventory: v.tracked,
        status: v.status === 'publish' || v.status === 'true' ? ('active' as const) : ('archived' as const),
        position,
      };
      let variantId: string;
      if (target) {
        await tx
          .update(schema.productVariants)
          .set({ ...fields, version: sql`${schema.productVariants.version} + 1`, updatedAt: new Date() })
          .where(eq(schema.productVariants.id, target.variantId));
        variantId = target.variantId;
        if (target.matched) r.matched++;
        else r.updated++;
      } else {
        const [created] = await tx
          .insert(schema.productVariants)
          .values({ tenantId: conn.tenantId, productId, ...fields })
          .returning({ id: schema.productVariants.id });
        variantId = created!.id;
        r.created++;
      }
      await this.setBarcode(conn, variantId, v.barcode, label);
      await this.setMapping(conn, 'variant', v.id, variantId, v.parentId ? { parentId: v.parentId } : {});
    }

    // Variations removed from this product in the store stop being sold here too.
    const live = new Set(product.variants.map((v) => v.id));
    const gone: { ext: string; id: string }[] = [];
    for (const [ext, m] of variantMappings) {
      if (live.has(ext)) continue;
      const [pv] = await tx.select({ productId: schema.productVariants.productId }).from(schema.productVariants).where(eq(schema.productVariants.id, m.internalId));
      if (pv?.productId === productId) gone.push({ ext, id: m.internalId });
    }
    if (gone.length) {
      await tx.update(schema.productVariants).set({ status: 'archived', updatedAt: new Date() }).where(inArray(schema.productVariants.id, gone.map((g) => g.id)));
      await tx
        .delete(schema.externalMappings)
        .where(and(eq(schema.externalMappings.connectionId, conn.id), eq(schema.externalMappings.kind, 'variant'), inArray(schema.externalMappings.externalId, gone.map((g) => g.ext))));
    }
    return r;
  }

  /** Adds the store's GTIN/UPC/EAN as a barcode. Barcodes added in Ample POS are kept. */
  private async setBarcode(conn: Connection, variantId: string, barcode: string | null, label: string) {
    const code = barcode?.trim();
    if (!code || !/^[!-~]{1,64}$/.test(code)) return;
    const tx = this.db.tx;
    const [taken] = await tx
      .select({ variantId: schema.variantBarcodes.variantId })
      .from(schema.variantBarcodes)
      .where(eq(schema.variantBarcodes.barcode, code));
    if (taken && taken.variantId !== variantId) {
      await this.issue(conn, 'duplicate_barcode', `${label}: barcode ${code} is already used by another item`, code);
      return;
    }
    if (!taken) await tx.insert(schema.variantBarcodes).values({ tenantId: conn.tenantId, variantId, barcode: code });
  }

  // Stock (POS -> WooCommerce) -----------------------------------------------

  /**
   * Sets WooCommerce's stock count to our on-hand count at the chosen
   * location, for every linked item the store keeps a count for (or only
   * `variantIds`).
   *
   * WooCommerce has no compare-and-swap, so before each update we read the
   * store's count: if it moved since our last update (usually an online order
   * we haven't recorded yet), we skip it this time, count a conflict and
   * remember the store's value; the retry a little later sends our count.
   * The first time an item is seen with no stock record here, the store's
   * count is adopted as our starting stock rather than overwritten with zero.
   */
  async pushInventory(variantIds?: string[]): Promise<PushResult> {
    const conn = await this.connection();
    const result: PushResult = { seeded: 0, pushed: 0, unchanged: 0, conflicts: 0, failed: 0 };
    const locationId = conn?.settings.onlineOrdersLocationId;
    if (!conn || conn.status !== 'active' || !locationId || !(await this.inventoryEnabled())) return result;
    const client = this.client(conn);
    const tx = this.db.tx;

    const items = await tx.execute<{ variant_id: string; external_id: string; parent_id: string | null; on_hand: number | null }>(sql`
      select v.internal_id as variant_id, v.external_id, v.data->>'parentId' as parent_id, s.on_hand
      from external_mappings v
      join product_variants pv on pv.id = v.internal_id and pv.track_inventory
      left join stock_levels s on s.variant_id = v.internal_id and s.location_id = ${locationId}::uuid
      where v.connection_id = ${conn.id} and v.kind = 'variant'
        ${variantIds?.length ? sql`and v.internal_id in (${sql.join(variantIds.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``}
    `);

    for (const item of items) {
      const p = { variant_id: item.variant_id, location_id: locationId };
      const desired = Math.max(0, Number(item.on_hand ?? 0));
      await tx
        .insert(schema.inventoryPushState)
        .values({ tenantId: conn.tenantId, connectionId: conn.id, variantId: item.variant_id, locationId })
        .onConflictDoNothing();
      const [state] = await tx
        .select()
        .from(schema.inventoryPushState)
        .where(
          and(
            eq(schema.inventoryPushState.connectionId, conn.id),
            eq(schema.inventoryPushState.variantId, item.variant_id),
            eq(schema.inventoryPushState.locationId, locationId),
          ),
        )
        .for('update');
      if (state!.lastPushed === desired) {
        result.unchanged++;
        continue;
      }
      try {
        const current = await client.stock(item.external_id, item.parent_id);
        if (current === null) continue; // The store doesn't keep a count for this item.
        if (state!.lastPushed === null && item.on_hand === null) {
          if (current > 0) {
            await this.ledger.record({
              kind: 'adjustment',
              idempotencyKey: `woocommerce:${conn.id}:seed:${item.variant_id}:${locationId}`,
              note: 'Starting stock from WooCommerce',
              lines: [{ locationId, variantId: item.variant_id, quantityDelta: current, reason: 'adjustment' }],
            });
          }
          await this.savePushState(conn, p, current);
          result.seeded++;
          continue;
        }
        if (current === desired) {
          await this.savePushState(conn, p, desired);
          result.unchanged++;
          continue;
        }
        if (state!.lastPushed !== null && current !== state!.lastPushed) {
          await this.savePushState(conn, p, current);
          result.conflicts++;
          continue;
        }
        await client.setStock(item.external_id, item.parent_id, desired);
        await this.savePushState(conn, p, desired);
        result.pushed++;
      } catch (err) {
        if (err instanceof WooError && err.retryable) throw err;
        await this.issue(conn, 'push_failed', `Could not set stock in WooCommerce: ${(err as Error).message}`, item.external_id);
        result.failed++;
      }
    }
    if (result.pushed) await tx.update(schema.integrationConnections).set({ lastPushAt: new Date() }).where(eq(schema.integrationConnections.id, conn.id));
    return result;
  }

  private async inventoryEnabled(): Promise<boolean> {
    const [row] = await this.db.tx.select({ enabled: schema.tenantModules.enabled }).from(schema.tenantModules).where(eq(schema.tenantModules.moduleId, 'inventory'));
    return row?.enabled ?? false;
  }

  private async savePushState(conn: Connection, p: { variant_id: string; location_id: string }, quantity: number) {
    await this.db.tx
      .update(schema.inventoryPushState)
      .set({ lastPushed: quantity, pushSeq: sql`${schema.inventoryPushState.pushSeq} + 1`, lastPushedAt: new Date() })
      .where(
        and(
          eq(schema.inventoryPushState.connectionId, conn.id),
          eq(schema.inventoryPushState.variantId, p.variant_id),
          eq(schema.inventoryPushState.locationId, p.location_id),
        ),
      );
  }

  // Online orders (WooCommerce -> POS stock) ---------------------------------

  async ingestOrder(orderId: string) {
    const conn = await this.requireConnection();
    const order = await this.call(conn, (c) => c.order(orderId));
    if (order) await this.applyOrder(conn, order);
  }

  /**
   * A paid order (processing, on hold or completed: when WooCommerce reduces
   * its own stock) is recorded as sale movements at the chosen location; a
   * cancelled one we recorded is returned. Keyed by order id, so repeated
   * webhooks or reconciliation never count an order twice.
   */
  private async applyOrder(conn: Connection, order: WooOrder) {
    const taken = STOCK_TAKEN.has(order.status);
    const cancelled = order.status === 'cancelled';
    if ((!taken && !cancelled) || !(await this.inventoryEnabled())) return;
    const locationId = conn.settings.onlineOrdersLocationId;
    if (!locationId) {
      await this.issue(conn, 'orders_location_missing', `Online order #${order.number} was not recorded: choose the location the website’s stock comes from`, order.id);
      return;
    }
    const variantMappings = await this.mappings(conn.id, 'variant');
    const quantities = new Map<string, number>();
    let unmapped = false;
    for (const line of order.lines) {
      const mapped = variantMappings.get(line.variationId ?? line.productId);
      if (!mapped) {
        unmapped = true;
        continue;
      }
      quantities.set(mapped.internalId, (quantities.get(mapped.internalId) ?? 0) + line.quantity);
    }
    if (unmapped) await this.issue(conn, 'unmapped_item', `Online order #${order.number} has items that aren't imported yet; import products to include them`, order.id);

    const tracked = quantities.size
      ? await this.db.tx
          .select({ id: schema.productVariants.id })
          .from(schema.productVariants)
          .where(and(inArray(schema.productVariants.id, [...quantities.keys()]), eq(schema.productVariants.trackInventory, true)))
      : [];
    const lines = tracked.map((t) => ({ variantId: t.id, quantity: quantities.get(t.id)! })).filter((l) => l.quantity > 0);
    if (!lines.length) return;

    const saleKey = `woocommerce:${conn.id}:order:${order.id}`;
    const [alreadySold] = await this.db.tx.select({ id: schema.inventoryOperations.id }).from(schema.inventoryOperations).where(eq(schema.inventoryOperations.idempotencyKey, saleKey));
    // An order first seen already cancelled never took stock here.
    if (cancelled && !alreadySold) return;

    const changed: { variantId: string; quantityDelta: number }[] = [];
    const reference = { type: 'woocommerce_order', id: order.id };
    if (taken && !alreadySold) {
      await this.ledger.record({
        kind: 'sale',
        idempotencyKey: saleKey,
        note: `Online order #${order.number}`,
        reference,
        lines: lines.map((l) => ({ locationId, variantId: l.variantId, quantityDelta: -l.quantity, reason: 'sale' })),
      });
      changed.push(...lines.map((l) => ({ variantId: l.variantId, quantityDelta: -l.quantity })));
    }
    if (cancelled) {
      const result = await this.ledger.record({
        kind: 'refund',
        idempotencyKey: `woocommerce:${conn.id}:order-cancel:${order.id}`,
        note: `Online order #${order.number} cancelled`,
        reference,
        lines: lines.map((l) => ({ locationId, variantId: l.variantId, quantityDelta: l.quantity, reason: 'return' })),
      });
      if (!result.replayed) changed.push(...lines.map((l) => ({ variantId: l.variantId, quantityDelta: l.quantity })));
    }
    if (!changed.length) return;
    // WooCommerce already moved its own count for this order. Shift our record of
    // what we last sent by the same amount, so the follow-up push isn't a false conflict.
    for (const c of changed) {
      await this.db.tx
        .update(schema.inventoryPushState)
        .set({ lastPushed: sql`${schema.inventoryPushState.lastPushed} + ${c.quantityDelta}` })
        .where(
          and(
            eq(schema.inventoryPushState.connectionId, conn.id),
            eq(schema.inventoryPushState.variantId, c.variantId),
            eq(schema.inventoryPushState.locationId, locationId),
            sql`${schema.inventoryPushState.lastPushed} is not null`,
          ),
        );
    }
    await this.events.record('inventory.online_order', { type: 'operation', id: order.id }, {
      orderName: `#${order.number}`,
      provider: 'woocommerce',
      locationId,
      lines: changed.map((c) => ({ locationId, ...c })),
    });
  }

  // Reconciliation -----------------------------------------------------------

  /** Catches up on anything webhooks missed: orders changed since the last check, then every item's stock. */
  async reconcile() {
    const conn = await this.requireConnection();
    const startedAt = new Date();
    const since = conn.ordersCheckedAt ?? new Date(startedAt.getTime() - 24 * 3600_000);
    let orders = 0;
    try {
      for await (const order of this.client(conn).ordersModifiedSince(new Date(since.getTime() - 60_000))) {
        await this.applyOrder(conn, order);
        orders++;
      }
    } catch (err) {
      throw this.asHttpError(err);
    }
    await this.db.tx.update(schema.integrationConnections).set({ ordersCheckedAt: startedAt }).where(eq(schema.integrationConnections.id, conn.id));
    const stock = await this.pushInventory().catch((err) => {
      throw this.asHttpError(err);
    });
    return { orders, stock };
  }

  /**
   * Creates (or repairs) the store's webhooks for products and orders, pointing
   * at this connection's address and signed with its secret. WooCommerce turns a
   * webhook off after repeated failed deliveries; running this again turns it back on.
   */
  async registerWebhooks() {
    const conn = await this.requireConnection();
    const url = this.webhookUrl(conn);
    if (!url) throw new BadRequestException('Set PUBLIC_API_URL so the store can reach this server');
    const { webhookSecret } = this.credentials(conn);
    const existing = await this.call(conn, (c) => c.webhooks());
    const results = [];
    for (const topic of WOO_WEBHOOK_TOPICS) {
      const found = existing.find((w) => w.topic === topic && w.delivery_url === url);
      try {
        if (found) await this.client(conn).updateWebhook(found.id, { secret: webhookSecret, status: 'active' });
        else await this.client(conn).createWebhook(topic, url, webhookSecret);
        results.push({ topic, ok: true, error: null });
      } catch (err) {
        if (err instanceof WooError && err.retryable) throw this.asHttpError(err);
        results.push({ topic, ok: false, error: (err as Error).message });
      }
    }
    return results;
  }

  // Issues -------------------------------------------------------------------

  async issues() {
    const conn = await this.requireConnection();
    return this.db.tx
      .select()
      .from(schema.syncIssues)
      .where(and(eq(schema.syncIssues.connectionId, conn.id), isNull(schema.syncIssues.resolvedAt)))
      .orderBy(sql`${schema.syncIssues.id} desc`)
      .limit(100);
  }

  async resolveIssue(id: number) {
    const conn = await this.requireConnection();
    const [row] = await this.db.tx
      .update(schema.syncIssues)
      .set({ resolvedAt: new Date() })
      .where(and(eq(schema.syncIssues.id, id), eq(schema.syncIssues.connectionId, conn.id), isNull(schema.syncIssues.resolvedAt)))
      .returning({ id: schema.syncIssues.id });
    if (!row) throw new NotFoundException('Issue not found');
    return { id, resolved: true };
  }

  private async issue(conn: Connection, kind: string, message: string, externalRef: string | null) {
    const [open] = await this.db.tx
      .select({ id: schema.syncIssues.id })
      .from(schema.syncIssues)
      .where(
        and(
          eq(schema.syncIssues.connectionId, conn.id),
          eq(schema.syncIssues.kind, kind),
          externalRef ? eq(schema.syncIssues.externalRef, externalRef) : isNull(schema.syncIssues.externalRef),
          isNull(schema.syncIssues.resolvedAt),
        ),
      );
    if (open) return;
    this.logger.warn(`${kind}: ${message}`);
    await this.db.tx.insert(schema.syncIssues).values({ tenantId: conn.tenantId, connectionId: conn.id, kind, message, externalRef });
  }

  // Helpers ------------------------------------------------------------------

  credentials(conn: Connection): Credentials {
    return this.box().open<Credentials>(conn.credentials);
  }

  private client(conn: Connection): WooClient {
    const creds = this.credentials(conn);
    return new WooClient(`https://${conn.shopDomain}`, creds.consumerKey, creds.consumerSecret, this.fetchImpl);
  }

  private async call<T>(conn: Connection, fn: (c: WooClient) => Promise<T>): Promise<T> {
    try {
      return await fn(this.client(conn));
    } catch (err) {
      throw this.asHttpError(err);
    }
  }

  /** Inside a request: turn store failures into a clear HTTP error. Background work rethrows to retry. */
  private asHttpError(err: unknown): unknown {
    if (err instanceof WooError) {
      return err.retryable ? new ServiceUnavailableException(`The WooCommerce store is unavailable: ${err.message}`) : new BadRequestException(`WooCommerce: ${err.message}`);
    }
    return err;
  }

  private box(): SecretBox {
    if (!this.secrets) throw new ServiceUnavailableException('Integrations are disabled: set SECRETS_KEY on the server');
    return this.secrets;
  }

  private async mappings(connectionId: string, kind: 'product' | 'variant') {
    const rows = await this.db.tx
      .select()
      .from(schema.externalMappings)
      .where(and(eq(schema.externalMappings.connectionId, connectionId), eq(schema.externalMappings.kind, kind)));
    return new Map(rows.map((r) => [r.externalId, r]));
  }

  private async setMapping(conn: Connection, kind: 'product' | 'variant', externalId: string, internalId: string, data: Record<string, string> = {}) {
    await this.db.tx
      .delete(schema.externalMappings)
      .where(
        and(
          eq(schema.externalMappings.connectionId, conn.id),
          eq(schema.externalMappings.kind, kind),
          eq(schema.externalMappings.internalId, internalId),
          ne(schema.externalMappings.externalId, externalId),
        ),
      );
    await this.db.tx
      .insert(schema.externalMappings)
      .values({ tenantId: conn.tenantId, connectionId: conn.id, kind, externalId, internalId, data })
      .onConflictDoUpdate({
        target: [schema.externalMappings.connectionId, schema.externalMappings.kind, schema.externalMappings.externalId],
        set: { internalId, data, updatedAt: new Date() },
      });
  }
}
