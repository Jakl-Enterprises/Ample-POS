import { createHmac } from 'node:crypto';
import type { WooFetch } from '../src/integrations/woocommerce/safe-fetch';

export interface FakeItem {
  id: number;
  parent_id: number;
  name: string;
  type: 'simple' | 'variable' | 'variation' | 'grouped';
  status: string;
  sku: string;
  regular_price: string;
  manage_stock: boolean | 'parent';
  stock_quantity: number | null;
  global_unique_id: string;
  categories: { name: string }[];
  attributes: { name: string; option: string }[];
  variationIds: number[];
}

export interface FakeOrder {
  id: number;
  number: string;
  status: string;
  date_modified_gmt: string;
  line_items: { product_id: number; variation_id: number; quantity: number }[];
}

/**
 * In-memory stand-in for the WooCommerce REST API (wc/v3): Basic auth,
 * pagination headers, products with variations, stock counts that orders
 * reduce, webhooks and their signatures.
 */
export class FakeWoo {
  readonly host = 'shop.maple-test.com';
  readonly key = 'ck_' + 'a'.repeat(40);
  readonly secret = 'cs_' + 'b'.repeat(40);
  currency = 'USD';
  items = new Map<number, FakeItem>();
  orders = new Map<number, FakeOrder>();
  webhooks: { id: number; topic: string; delivery_url: string; secret: string; status: string }[] = [];
  stockWrites: { id: number; quantity: number }[] = [];
  requests: string[] = [];
  private seq = 1000;

  fetch: WooFetch = async (url, init) => {
    const u = new URL(url);
    if (u.host !== this.host || !u.pathname.startsWith('/wp-json/wc/v3/')) throw new Error('getaddrinfo ENOTFOUND');
    if (init.headers.authorization !== `Basic ${Buffer.from(`${this.key}:${this.secret}`).toString('base64')}`) {
      return json({ code: 'woocommerce_rest_cannot_view', message: 'Sorry, you cannot list resources.' }, 401);
    }
    const path = u.pathname.slice('/wp-json/wc/v3'.length);
    this.requests.push(`${init.method} ${path}`);
    const body = init.body ? JSON.parse(init.body) : {};
    let m: RegExpExecArray | null;
    if (path === '/settings/general/woocommerce_currency') return json({ id: 'woocommerce_currency', value: this.currency });
    if (init.method === 'GET' && path === '/products') {
      return this.page([...this.items.values()].filter((i) => i.type !== 'variation').sort((a, b) => a.id - b.id), u).map((i) => this.view(i));
    }
    if ((m = /^\/products\/(\d+)\/variations$/.exec(path)) && init.method === 'GET') {
      const parent = this.items.get(Number(m[1]));
      if (!parent) return json({ message: 'Invalid ID.' }, 404);
      return this.page(parent.variationIds.map((id) => this.items.get(id)!), u).map((i) => this.view(i));
    }
    if ((m = /^\/products\/(\d+)(?:\/variations\/(\d+))?$/.exec(path))) {
      const item = this.items.get(Number(m[2] ?? m[1]));
      if (!item || (m[2] && item.parent_id !== Number(m[1]))) return json({ message: 'Invalid ID.' }, 404);
      if (init.method === 'PUT') {
        item.stock_quantity = body.stock_quantity;
        this.stockWrites.push({ id: item.id, quantity: body.stock_quantity });
      }
      return json(this.view(item));
    }
    if ((m = /^\/orders\/(\d+)$/.exec(path))) {
      const order = this.orders.get(Number(m[1]));
      return order ? json(order) : json({ message: 'Invalid ID.' }, 404);
    }
    if (path === '/orders') {
      const after = u.searchParams.get('modified_after');
      const list = [...this.orders.values()].filter((o) => !after || o.date_modified_gmt > after);
      return this.page(list, u).map((o) => o);
    }
    if (path === '/webhooks' && init.method === 'GET') return json(this.webhooks);
    if (path === '/webhooks' && init.method === 'POST') {
      const hook = { id: this.seq++, topic: body.topic, delivery_url: body.delivery_url, secret: body.secret, status: body.status ?? 'active' };
      this.webhooks.push(hook);
      return json(hook, 201);
    }
    if ((m = /^\/webhooks\/(\d+)$/.exec(path)) && init.method === 'PUT') {
      const hook = this.webhooks.find((w) => w.id === Number(m![1]))!;
      Object.assign(hook, body);
      return json(hook);
    }
    return json({ code: 'rest_no_route', message: 'No route was found matching the URL and request method.' }, 404);
  };

  /** Two per page, to exercise pagination. */
  private page<T>(list: T[], u: URL) {
    const per = 2;
    const page = Number(u.searchParams.get('page') ?? '1');
    const slice = list.slice((page - 1) * per, page * per);
    const totalPages = Math.max(1, Math.ceil(list.length / per));
    return {
      map: (f: (x: T) => unknown) => json(slice.map(f), 200, { 'x-wp-totalpages': String(totalPages), 'x-wp-total': String(list.length) }),
    };
  }

  private view(i: FakeItem) {
    const { variationIds, ...rest } = i;
    return { ...rest, price: i.regular_price, variations: variationIds };
  }

  private base(overrides: Partial<FakeItem>): FakeItem {
    return {
      id: this.seq++,
      parent_id: 0,
      name: '',
      type: 'simple',
      status: 'publish',
      sku: '',
      regular_price: '',
      manage_stock: true,
      stock_quantity: 0,
      global_unique_id: '',
      categories: [],
      attributes: [],
      variationIds: [],
      ...overrides,
    };
  }

  addSimple(name: string, fields: Partial<FakeItem> = {}): FakeItem {
    const item = this.base({ name, ...fields });
    this.items.set(item.id, item);
    return item;
  }

  addVariable(name: string, variations: (Partial<FakeItem> & { option: string })[]): { product: FakeItem; variations: FakeItem[] } {
    const product = this.base({ name, type: 'variable', manage_stock: false, stock_quantity: null });
    this.items.set(product.id, product);
    const made = variations.map(({ option, ...fields }) => {
      const v = this.base({ type: 'variation', parent_id: product.id, attributes: [{ name: 'Size', option }], ...fields });
      this.items.set(v.id, v);
      product.variationIds.push(v.id);
      return v;
    });
    return { product, variations: made };
  }

  /** A paid order: WooCommerce reduces its own stock, as it does on payment. */
  placeOrder(lines: { item: FakeItem; quantity: number }[], status = 'processing'): FakeOrder {
    const id = this.seq++;
    for (const l of lines) if (l.item.manage_stock === true) l.item.stock_quantity = (l.item.stock_quantity ?? 0) - l.quantity;
    const order = {
      id,
      number: String(id),
      status,
      date_modified_gmt: new Date().toISOString().slice(0, 19),
      line_items: lines.map((l) => ({ product_id: l.item.parent_id || l.item.id, variation_id: l.item.parent_id ? l.item.id : 0, quantity: l.quantity })),
    };
    this.orders.set(id, order);
    return order;
  }

  /** Cancelling restores WooCommerce's stock. */
  cancelOrder(order: FakeOrder) {
    order.status = 'cancelled';
    order.date_modified_gmt = new Date().toISOString().slice(0, 19);
    for (const l of order.line_items) {
      const item = this.items.get(l.variation_id || l.product_id)!;
      if (item.manage_stock === true) item.stock_quantity = (item.stock_quantity ?? 0) + l.quantity;
    }
  }

  /** A delivery as WooCommerce would send it for a topic and payload, signed with the secret it was given. */
  webhook(topic: string, payload: Record<string, unknown>, deliveryId = `d${this.seq++}`, secret?: string) {
    const hook = this.webhooks.find((w) => w.topic === topic);
    const body = JSON.stringify(payload);
    const key = secret ?? hook?.secret ?? 'no-webhook-registered';
    return {
      body,
      headers: {
        'content-type': 'application/json',
        'x-wc-webhook-topic': topic,
        'x-wc-webhook-delivery-id': deliveryId,
        'x-wc-webhook-signature': createHmac('sha256', key).update(body).digest('base64'),
      },
    };
  }
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}
