import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WOO_FETCH, type WooFetch } from '../src/integrations/woocommerce/safe-fetch';
import { OutboxWorker } from '../src/worker/outbox.worker';
import { FakeWoo, type FakeItem } from './fake-woocommerce';
import { adminSql, Client, createTestApp, unique } from './helpers';

let app: INestApplication;
let worker: OutboxWorker;
let woo: FakeWoo;

beforeAll(async () => {
  app = await createTestApp({
    env: { SECRETS_KEY: randomBytes(32).toString('base64'), PUBLIC_API_URL: 'https://pos.example.com' },
    // Each test gets a fresh fake store; requests always go to the current one.
    providers: [[WOO_FETCH, ((url, init) => woo.fetch(url, init)) satisfies WooFetch]],
  });
  worker = app.get(OutboxWorker);
});

beforeEach(() => {
  woo = new FakeWoo();
});

afterAll(async () => {
  await app.close();
});

async function ownerWithSync() {
  const owner = await Client.signIn(app);
  await owner.createBusiness();
  await owner.put('/billing/website', { addon: 'simple' }).expect(200);
  for (const m of ['catalog', 'inventory', 'ecommerce-sync']) await owner.put(`/modules/${m}`, { enabled: true }).expect(200);
  return owner;
}

const connectBody = () => ({ storeAddress: `https://${woo.host}/`, consumerKey: woo.key, consumerSecret: woo.secret });

/** A business with the fake store connected and one location the website's stock comes from. */
async function connected() {
  const owner = await ownerWithSync();
  const store = (await owner.post('/locations', { name: 'Store', timezone: 'UTC' }).expect(201)).body;
  const conn = (await owner.post('/integrations/woocommerce/connect', connectBody()).expect(201)).body;
  return { owner, store, conn };
}

/** Imports the catalog, chooses the stock location; returns our variant id for a store item. */
async function linked(owner: Client, storeId: string) {
  await owner.post('/integrations/woocommerce/import').expect(201);
  await owner.put('/integrations/woocommerce/settings', { locationId: storeId }).expect(200);
  const sql = adminSql();
  try {
    const rows = await sql`select external_id, internal_id from external_mappings where kind = 'variant'`;
    const map = new Map(rows.map((r) => [r.external_id as string, r.internal_id as string]));
    return (i: FakeItem) => map.get(String(i.id))!;
  } finally {
    await sql.end();
  }
}

async function onHand(owner: Client, locationId: string, variantId: string): Promise<number> {
  const res = await owner.get(`/inventory/levels?locationId=${locationId}`).expect(200);
  return res.body.levels.find((l: { variantId: string }) => l.variantId === variantId)?.onHand ?? 0;
}

const send = (connId: string, hook: { body: string; headers: Record<string, string> }) =>
  request(app.getHttpServer()).post(`/webhooks/woocommerce/${connId}`).set(hook.headers).send(hook.body);

describe('connecting a WooCommerce store', () => {
  it('checks the keys, address and currency, and never returns or stores credentials in the clear', async () => {
    const owner = await ownerWithSync();
    expect((await owner.get('/integrations/woocommerce').expect(200)).body).toEqual({ connected: false });

    // Addresses that aren't a public https site are refused before anything is fetched.
    for (const storeAddress of ['http://shop.example.com', 'https://127.0.0.1', 'https://localhost', 'https://user:pw@shop.example.com', 'shop.example.com:8443', '']) {
      await owner.post('/integrations/woocommerce/connect', { ...connectBody(), storeAddress }).expect(400);
    }
    await owner.post('/integrations/woocommerce/connect', { ...connectBody(), consumerKey: 'not-a-key' }).expect(400);
    await owner.post('/integrations/woocommerce/connect', { ...connectBody(), consumerSecret: 'cs_' + 'c'.repeat(40) }).expect(400);
    await owner.post('/integrations/woocommerce/connect', { ...connectBody(), storeAddress: 'https://other-shop.example.com' }).expect(400);
    woo.currency = 'CAD';
    expect((await owner.post('/integrations/woocommerce/connect', connectBody()).expect(400)).body.message).toMatch(/CAD/);
    woo.currency = 'USD';

    const res = await owner.post('/integrations/woocommerce/connect', { ...connectBody(), storeAddress: `${woo.host.toUpperCase()}/wp-json/wc/v3` }).expect(201);
    expect(res.body).toMatchObject({ connected: true, provider: 'woocommerce', shopDomain: woo.host, status: 'active' });
    expect(res.body.webhookUrl).toBe(`https://pos.example.com/webhooks/woocommerce/${res.body.id}`);
    expect(JSON.stringify(res.body)).not.toContain(woo.secret);
    await owner.post('/integrations/woocommerce/connect', connectBody()).expect(409);

    const sql = adminSql();
    try {
      const [row] = await sql`select credentials from integration_connections where id = ${res.body.id}`;
      expect(row!.credentials).not.toContain(woo.secret);
      expect(row!.credentials).not.toContain(woo.key);
    } finally {
      await sql.end();
    }

    const staff = await owner.invite(await Client.signIn(app), 'staff');
    await staff.get('/integrations/woocommerce').expect(403);
    await staff.post('/integrations/woocommerce/import').expect(403);
  });

  it('keeps each business’s connection to itself', async () => {
    const a = await connected();
    const b = await ownerWithSync();
    expect((await b.get('/integrations/woocommerce').expect(200)).body).toEqual({ connected: false });
    await b.post('/integrations/woocommerce/import').expect(404);
    const issue = (await a.owner.get('/integrations/woocommerce/issues').expect(200)).body;
    expect(issue).toEqual([]);
    // B can connect its own store even though A has one.
    await b.post('/integrations/woocommerce/connect', connectBody()).expect(201);
  });

  it('registers signed webhooks once, and repairs them when run again', async () => {
    const { owner, conn } = await connected();
    const res = (await owner.post('/integrations/woocommerce/webhooks').expect(201)).body;
    expect(res.every((r: { ok: boolean }) => r.ok)).toBe(true);
    expect(woo.webhooks.map((w) => w.topic)).toEqual(['product.created', 'product.updated', 'product.deleted', 'product.restored', 'order.created', 'order.updated']);
    expect(new Set(woo.webhooks.map((w) => w.delivery_url))).toEqual(new Set([conn.webhookUrl]));
    expect(woo.webhooks[0]!.secret).toMatch(/^[0-9a-f]{64}$/);

    woo.webhooks[0]!.status = 'disabled';
    await owner.post('/integrations/woocommerce/webhooks').expect(201);
    expect(woo.webhooks).toHaveLength(6);
    expect(woo.webhooks[0]!.status).toBe('active');
  });

  it('acknowledges the creation ping but rejects unsigned or wrongly signed deliveries', async () => {
    const { owner, conn } = await connected();
    await owner.post('/integrations/woocommerce/webhooks').expect(201);
    const ping = await request(app.getHttpServer()).post(`/webhooks/woocommerce/${conn.id}`).type('form').send('webhook_id=12');
    expect(ping.status).toBe(200);
    expect(ping.body).toEqual({ received: true, ping: true });

    const tee = woo.addSimple('Tee', { sku: unique('T'), regular_price: '20.00' });
    const unsigned = woo.webhook('product.updated', { id: tee.id });
    delete (unsigned.headers as Record<string, string>)['x-wc-webhook-signature'];
    await send(conn.id, unsigned).expect(401);
    await send(conn.id, woo.webhook('product.updated', { id: tee.id }, 'd-bad', 'wrong-secret')).expect(401);
    // Another business's connection id doesn't accept this store's deliveries signed with a guessed secret.
    await send('00000000-0000-4000-8000-000000000000', woo.webhook('product.updated', { id: tee.id })).expect(404);
    await worker.runOnce();
    expect((await owner.get('/catalog/products?search=Tee').expect(200)).body.products).toEqual([]);
  });
});

describe('catalog import (WooCommerce → Ample POS)', () => {
  it('imports simple and variable products, matches by SKU, and skips what it can’t sell', async () => {
    const { owner } = await connected();
    const sku = unique('MUG');
    const existing = (await owner.post('/catalog/products', { name: 'Old mug name', variants: [{ sku, priceMinor: 900 }] }).expect(201)).body;
    woo.addSimple('Mug', { sku, regular_price: '12.5', global_unique_id: unique('0123'), categories: [{ name: 'Kitchen' }] });
    const shirt = woo.addVariable('Shirt', [
      { option: 'Small', sku: unique('S'), regular_price: '25.00' },
      { option: 'Large', sku: unique('L'), regular_price: '27.000' },
    ]);
    woo.addSimple('No price', { sku: unique('N'), regular_price: '' });
    woo.addSimple('Bundle', { type: 'grouped' });

    const res = (await owner.post('/integrations/woocommerce/import').expect(201)).body;
    expect(res).toEqual({ products: 4, created: 2, matched: 1, updated: 0, skipped: 2 });

    const mug = (await owner.get(`/catalog/products/${existing.id}`).expect(200)).body;
    expect(mug).toMatchObject({ name: 'Mug', category: 'Kitchen' });
    expect(mug.variants[0]).toMatchObject({ priceMinor: 1250, sku });
    const shirts = (await owner.get('/catalog/products?search=Shirt').expect(200)).body.products;
    expect(shirts[0].variants.map((v: { name: string; priceMinor: number }) => [v.name, v.priceMinor])).toEqual([
      ['Small', 2500],
      ['Large', 2700],
    ]);
    const issues = (await owner.get('/integrations/woocommerce/issues').expect(200)).body;
    expect(issues.map((i: { kind: string }) => i.kind)).toEqual(['invalid_price']);

    // A variation removed in the store is archived here on the next import.
    woo.items.get(shirt.product.id)!.variationIds.pop();
    expect((await owner.post('/integrations/woocommerce/import').expect(201)).body).toMatchObject({ updated: 2 });
    const after = (await owner.get(`/catalog/products/${shirts[0].id}`).expect(200)).body;
    expect(after.variants.find((v: { name: string }) => v.name === 'Large').status).toBe('archived');
  });

  it('applies product webhooks by re-reading the store, including variation changes and deletes', async () => {
    const { owner, conn } = await connected();
    await owner.post('/integrations/woocommerce/webhooks').expect(201);
    const shirt = woo.addVariable('Shirt', [{ option: 'Small', sku: unique('S'), regular_price: '25.00' }]);
    await owner.post('/integrations/woocommerce/import').expect(201);

    // The delivery's body claims one price; the store says another. The store wins.
    shirt.variations[0]!.regular_price = '29.00';
    await send(conn.id, woo.webhook('product.updated', { id: shirt.variations[0]!.id, parent_id: shirt.product.id, regular_price: '1.00' })).expect(200);
    await worker.runOnce();
    let local = (await owner.get('/catalog/products?search=Shirt').expect(200)).body.products[0];
    expect(local.variants[0].priceMinor).toBe(2900);

    woo.items.delete(shirt.product.id);
    await send(conn.id, woo.webhook('product.deleted', { id: shirt.product.id })).expect(200);
    await worker.runOnce();
    local = (await owner.get(`/catalog/products/${local.id}`).expect(200)).body;
    expect(local.status).toBe('archived');
  });
});

describe('stock (Ample POS → WooCommerce)', () => {
  it('sends on-hand counts at the chosen location, and adopts the store’s count the first time', async () => {
    const { owner, store } = await connected();
    const tee = woo.addSimple('Tee', { sku: unique('T'), regular_price: '20.00', stock_quantity: 3 });
    const shirt = woo.addVariable('Shirt', [{ option: 'Small', sku: unique('S'), regular_price: '25.00', stock_quantity: 5 }]);
    const untracked = woo.addSimple('Gift wrap', { sku: unique('G'), regular_price: '2.00', manage_stock: false, stock_quantity: null });
    const local = await linked(owner, store.id);

    // First push: nothing counted here yet, so the store's counts become ours.
    expect((await owner.post('/integrations/woocommerce/push').expect(201)).body).toMatchObject({ seeded: 2, pushed: 0 });
    expect(await onHand(owner, store.id, local(tee))).toBe(3);
    expect(await onHand(owner, store.id, local(shirt.variations[0]!))).toBe(5);
    expect(woo.stockWrites).toEqual([]);

    await owner.post('/inventory/receipts', { locationId: store.id, lines: [{ variantId: local(tee), quantity: 10 }, { variantId: local(shirt.variations[0]!), quantity: 1 }] }).expect(201);
    await worker.runOnce();
    expect(woo.items.get(tee.id)!.stock_quantity).toBe(13);
    expect(woo.items.get(shirt.variations[0]!.id)!.stock_quantity).toBe(6);
    expect(woo.requests).toContain(`PUT /products/${shirt.product.id}/variations/${shirt.variations[0]!.id}`);
    expect(woo.stockWrites.some((w) => w.id === untracked.id)).toBe(false);

    // Nothing changed: nothing sent.
    const writes = woo.stockWrites.length;
    expect((await owner.post('/integrations/woocommerce/push').expect(201)).body).toMatchObject({ pushed: 0, unchanged: 2 });
    expect(woo.stockWrites).toHaveLength(writes);
  });

  it('holds off when the store’s count moved since the last update, then sends on the retry', async () => {
    const { owner, store } = await connected();
    const tee = woo.addSimple('Tee', { sku: unique('T'), regular_price: '20.00', stock_quantity: 0 });
    const local = await linked(owner, store.id);
    await owner.post('/inventory/receipts', { locationId: store.id, lines: [{ variantId: local(tee), quantity: 10 }] }).expect(201);
    await worker.runOnce();
    expect(woo.items.get(tee.id)!.stock_quantity).toBe(10);

    // Someone changes the count in WooCommerce directly; we don't overwrite it at once.
    woo.items.get(tee.id)!.stock_quantity = 4;
    await owner.post('/inventory/receipts', { locationId: store.id, lines: [{ variantId: local(tee), quantity: 1 }] }).expect(201);
    expect((await owner.post('/integrations/woocommerce/push').expect(201)).body).toMatchObject({ conflicts: 1, pushed: 0 });
    expect(woo.items.get(tee.id)!.stock_quantity).toBe(4);
    expect((await owner.post('/integrations/woocommerce/push').expect(201)).body).toMatchObject({ conflicts: 0, pushed: 1 });
    expect(woo.items.get(tee.id)!.stock_quantity).toBe(11);
  });

  it('sends nothing until a location is chosen, or while the Inventory tool is off', async () => {
    const { owner, store } = await connected();
    woo.addSimple('Tee', { sku: unique('T'), regular_price: '20.00', stock_quantity: 9 });
    await owner.post('/integrations/woocommerce/import').expect(201);
    expect((await owner.post('/integrations/woocommerce/push').expect(201)).body).toMatchObject({ seeded: 0, pushed: 0 });
    await owner.put('/integrations/woocommerce/settings', { locationId: store.id }).expect(200);
    await owner.put('/modules/inventory', { enabled: false }).expect(200);
    expect((await owner.post('/integrations/woocommerce/push').expect(201)).body).toMatchObject({ seeded: 0, pushed: 0 });
    expect(woo.stockWrites).toEqual([]);
  });
});

describe('online orders (WooCommerce → Ample POS)', () => {
  it('records a paid order once, restocks it on cancel, and keeps both counts in step', async () => {
    const { owner, store, conn } = await connected();
    await owner.post('/integrations/woocommerce/webhooks').expect(201);
    const tee = woo.addSimple('Tee', { sku: unique('T'), regular_price: '20.00', stock_quantity: 0 });
    const local = await linked(owner, store.id);
    await owner.post('/inventory/receipts', { locationId: store.id, lines: [{ variantId: local(tee), quantity: 10 }] }).expect(201);
    await worker.runOnce();
    expect(woo.items.get(tee.id)!.stock_quantity).toBe(10);
    const writes = woo.stockWrites.length;

    const order = woo.placeOrder([{ item: tee, quantity: 2 }]);
    const hook = woo.webhook('order.created', { id: order.id }, 'delivery-1');
    await send(conn.id, hook).expect(200);
    expect((await send(conn.id, hook).expect(200)).body.duplicate).toBe(true);
    await send(conn.id, woo.webhook('order.updated', { id: order.id }, 'delivery-2')).expect(200);
    await worker.runOnce();
    expect(await onHand(owner, store.id, local(tee))).toBe(8);
    // The store already shows 8, so nothing needed sending (and no false conflict).
    expect(woo.items.get(tee.id)!.stock_quantity).toBe(8);
    expect(woo.stockWrites).toHaveLength(writes);

    woo.cancelOrder(order);
    await send(conn.id, woo.webhook('order.updated', { id: order.id }, 'delivery-3')).expect(200);
    await worker.runOnce();
    expect(await onHand(owner, store.id, local(tee))).toBe(10);
    expect(woo.items.get(tee.id)!.stock_quantity).toBe(10);
  });

  it('ignores unpaid orders, and catches up on orders webhooks missed', async () => {
    const { owner, store } = await connected();
    const tee = woo.addSimple('Tee', { sku: unique('T'), regular_price: '20.00', stock_quantity: 0 });
    const local = await linked(owner, store.id);
    await owner.post('/inventory/receipts', { locationId: store.id, lines: [{ variantId: local(tee), quantity: 10 }] }).expect(201);
    await worker.runOnce();

    woo.placeOrder([{ item: tee, quantity: 1 }], 'pending');
    woo.placeOrder([{ item: tee, quantity: 3 }], 'completed');
    const res = (await owner.post('/integrations/woocommerce/reconcile').expect(201)).body;
    expect(res.orders).toBe(2);
    expect(await onHand(owner, store.id, local(tee))).toBe(7);
    // Running it again counts nothing twice.
    await owner.post('/integrations/woocommerce/reconcile').expect(201);
    expect(await onHand(owner, store.id, local(tee))).toBe(7);
  });

  it('flags an order it can’t record yet', async () => {
    const { owner, conn } = await connected();
    await owner.post('/integrations/woocommerce/webhooks').expect(201);
    const tee = woo.addSimple('Tee', { sku: unique('T'), regular_price: '20.00', stock_quantity: 5 });
    await owner.post('/integrations/woocommerce/import').expect(201);
    const order = woo.placeOrder([{ item: tee, quantity: 1 }]);
    await send(conn.id, woo.webhook('order.created', { id: order.id })).expect(200);
    await worker.runOnce();
    const issues = (await owner.get('/integrations/woocommerce/issues').expect(200)).body;
    expect(issues.map((i: { kind: string }) => i.kind)).toEqual(['orders_location_missing']);
    await owner.post(`/integrations/woocommerce/issues/${issues[0].id}/resolve`).expect(201);
    expect((await owner.get('/integrations/woocommerce/issues').expect(200)).body).toEqual([]);
  });
});
