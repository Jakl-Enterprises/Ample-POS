import type { WooFetch } from './safe-fetch';

export class WooError extends Error {
  constructor(
    message: string,
    /** Retryable: throttled, 5xx, or the network. */
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface WooVariant {
  /** The variation id, or for a simple product the product id. */
  id: string;
  /** Set for a variation: the product it belongs to. */
  parentId: string | null;
  title: string;
  sku: string | null;
  /** Regular (non-sale) price as WooCommerce sends it, e.g. "12.50"; "" when unset. */
  price: string;
  barcode: string | null;
  /** WooCommerce keeps a stock count for this item (and not only on the parent). */
  tracked: boolean;
  stock: number | null;
  status: string;
}

export interface WooProduct {
  id: string;
  name: string;
  type: 'simple' | 'variable' | 'grouped' | 'external' | string;
  status: 'publish' | 'draft' | 'pending' | 'private' | string;
  category: string;
  variants: WooVariant[];
}

export interface WooOrder {
  id: string;
  number: string;
  status: string;
  lines: { productId: string; variationId: string | null; quantity: number }[];
}

interface RawItem {
  id: number;
  parent_id?: number;
  name?: string;
  type?: string;
  status?: string | boolean;
  sku?: string;
  price?: string;
  regular_price?: string;
  manage_stock?: boolean | 'parent';
  stock_quantity?: number | null;
  global_unique_id?: string;
  categories?: { name: string }[];
  attributes?: { name: string; option?: string }[];
}

interface RawOrder {
  id: number;
  number?: string;
  status: string;
  line_items?: { product_id: number; variation_id: number; quantity: number }[];
}

const PER_PAGE = 100;

const variantFrom = (raw: RawItem, parentId: string | null, title: string): WooVariant => ({
  id: String(raw.id),
  parentId,
  title,
  sku: raw.sku?.trim() || null,
  price: (raw.regular_price || raw.price || '').trim(),
  barcode: raw.global_unique_id?.trim() || null,
  tracked: raw.manage_stock === true,
  stock: typeof raw.stock_quantity === 'number' ? raw.stock_quantity : null,
  status: String(raw.status ?? 'publish'),
});

const variationTitle = (raw: RawItem) =>
  (raw.attributes ?? [])
    .map((a) => a.option)
    .filter(Boolean)
    .join(' / ') || `Variation ${raw.id}`;

/**
 * Minimal WooCommerce REST API (wc/v3) client, authenticated with a consumer
 * key and secret over HTTPS. `base` is the site address, e.g.
 * "https://shop.example.com" or "https://example.com/store".
 */
export class WooClient {
  constructor(
    private readonly base: string,
    private readonly key: string,
    private readonly secret: string,
    private readonly fetchImpl: WooFetch,
  ) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<{ data: T; totalPages: number }> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}/wp-json/wc/v3${path}`, {
        method,
        headers: {
          authorization: `Basic ${Buffer.from(`${this.key}:${this.secret}`).toString('base64')}`,
          accept: 'application/json',
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      throw new WooError(`Could not reach the store: ${(err as Error).message}`, !/private network|must use https/.test((err as Error).message));
    }
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // A WordPress error page or a security plugin's HTML.
    }
    if (!res.ok) {
      const message = (json as { message?: string } | null)?.message ?? `HTTP ${res.status}`;
      const hint = res.status === 401 ? ' Check the consumer key and secret, and that the key has Read/Write access.' : res.status === 404 ? ' Is WooCommerce installed, with pretty permalinks on?' : '';
      throw new WooError(`${message}${hint}`, res.status === 429 || res.status >= 500, res.status);
    }
    if (json === null && method === 'GET') throw new WooError('The store did not answer with WooCommerce data. Check the store address.', false, res.status);
    return { data: json as T, totalPages: Number(res.headers.get('x-wp-totalpages') ?? '1') || 1 };
  }

  async currency(): Promise<string> {
    const { data } = await this.call<{ value: string }>('GET', '/settings/general/woocommerce_currency');
    return data.value;
  }

  async *products(): AsyncGenerator<WooProduct> {
    for (let page = 1; ; page++) {
      const { data, totalPages } = await this.call<RawItem[]>('GET', `/products?per_page=${PER_PAGE}&page=${page}&orderby=id&order=asc`);
      for (const raw of data) yield this.withVariants(raw);
      if (page >= totalPages || data.length === 0) return;
    }
  }

  /** One product, or null if it's gone. A variation id resolves to its product. */
  async product(id: string): Promise<WooProduct | null> {
    try {
      const { data } = await this.call<RawItem>('GET', `/products/${encodeURIComponent(id)}`);
      if (data.type === 'variation' && data.parent_id) return this.product(String(data.parent_id));
      return await this.withVariants(data);
    } catch (err) {
      if (err instanceof WooError && err.status === 404) return null;
      throw err;
    }
  }

  private async withVariants(raw: RawItem): Promise<WooProduct> {
    const product: WooProduct = {
      id: String(raw.id),
      name: raw.name ?? `Product ${raw.id}`,
      type: raw.type ?? 'simple',
      status: String(raw.status ?? 'publish'),
      category: raw.categories?.[0]?.name ?? '',
      variants: [],
    };
    if (product.type === 'simple') product.variants = [variantFrom(raw, null, 'Default')];
    if (product.type === 'variable') {
      for (let page = 1; ; page++) {
        const { data, totalPages } = await this.call<RawItem[]>('GET', `/products/${raw.id}/variations?per_page=${PER_PAGE}&page=${page}&orderby=id&order=asc`);
        product.variants.push(...data.map((v) => variantFrom(v, product.id, variationTitle(v))));
        if (page >= totalPages || data.length === 0) break;
      }
    }
    return product;
  }

  private itemPath(id: string, parentId: string | null) {
    return parentId ? `/products/${encodeURIComponent(parentId)}/variations/${encodeURIComponent(id)}` : `/products/${encodeURIComponent(id)}`;
  }

  /** The store's stock count for an item, or null if it doesn't keep one. */
  async stock(id: string, parentId: string | null): Promise<number | null> {
    const { data } = await this.call<RawItem>('GET', this.itemPath(id, parentId));
    return data.manage_stock === true && typeof data.stock_quantity === 'number' ? data.stock_quantity : null;
  }

  async setStock(id: string, parentId: string | null, quantity: number): Promise<void> {
    await this.call('PUT', this.itemPath(id, parentId), { stock_quantity: quantity });
  }

  async order(id: string): Promise<WooOrder | null> {
    try {
      const { data } = await this.call<RawOrder>('GET', `/orders/${encodeURIComponent(id)}`);
      return toOrder(data);
    } catch (err) {
      if (err instanceof WooError && err.status === 404) return null;
      throw err;
    }
  }

  async *ordersModifiedSince(since: Date): AsyncGenerator<WooOrder> {
    const after = encodeURIComponent(since.toISOString().replace(/\.\d{3}Z$/, ''));
    for (let page = 1; ; page++) {
      const { data, totalPages } = await this.call<RawOrder[]>(
        'GET',
        `/orders?modified_after=${after}&dates_are_gmt=true&orderby=modified&order=asc&per_page=${PER_PAGE}&page=${page}`,
      );
      for (const o of data) yield toOrder(o);
      if (page >= totalPages || data.length === 0) return;
    }
  }

  async webhooks(): Promise<{ id: number; topic: string; delivery_url: string; status: string }[]> {
    const { data } = await this.call<{ id: number; topic: string; delivery_url: string; status: string }[]>('GET', '/webhooks?per_page=100');
    return data;
  }

  async createWebhook(topic: string, deliveryUrl: string, secret: string): Promise<void> {
    await this.call('POST', '/webhooks', { name: `Ample POS: ${topic}`, topic, delivery_url: deliveryUrl, secret, status: 'active' });
  }

  async updateWebhook(id: number, changes: { secret?: string; status?: string }): Promise<void> {
    await this.call('PUT', `/webhooks/${id}`, changes);
  }
}

const toOrder = (o: RawOrder): WooOrder => ({
  id: String(o.id),
  number: o.number ?? String(o.id),
  status: o.status,
  lines: (o.line_items ?? []).map((l) => ({ productId: String(l.product_id), variationId: l.variation_id ? String(l.variation_id) : null, quantity: l.quantity })),
});
