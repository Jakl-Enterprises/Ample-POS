import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminSql, Client, createTestApp, unique } from './helpers';

let app: INestApplication;

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

async function shop() {
  const owner = await Client.signIn(app);
  await owner.createBusiness();
  for (const m of ['catalog', 'pos', 'customers']) await owner.put(`/modules/${m}`, { enabled: true }).expect(200);
  const main = (await owner.post('/locations', { name: 'Main', timezone: 'UTC', taxRateBps: 0 }).expect(201)).body;
  const annex = (await owner.post('/locations', { name: 'Annex', timezone: 'UTC', taxRateBps: 0 }).expect(201)).body;
  const shirt = (
    await owner
      .post('/catalog/products', {
        name: 'Shirt',
        variants: [
          { name: 'Small', priceMinor: 2000, sku: unique('S') },
          { name: 'Large', priceMinor: 2200, sku: unique('L') },
        ],
      })
      .expect(201)
  ).body;
  const socks = (await owner.post('/catalog/products', { name: 'Socks', variants: [{ priceMinor: 500, sku: unique('K') }] }).expect(201)).body;
  const register = (await owner.post('/registers/sessions', { locationId: main.id, openingFloatMinor: 0 }).expect(201)).body;
  const ana = (await owner.post('/customers', { name: 'Ana', email: `${unique('ana')}@example.com` }).expect(201)).body.id as string;
  return { owner, main, annex, shirt, socks, register, ana, small: shirt.variants[0], large: shirt.variants[1], sock: socks.variants[0] };
}

describe('Holding and resuming sales', () => {
  it('parks a cart, lists it at the location, and resumes it once, priced from the catalog', async () => {
    const { owner, small, sock, ana, register } = await shop();

    const held = (
      await owner
        .post('/registers/held', {
          label: 'Blue jacket guy',
          customerId: ana,
          lines: [
            { variantId: small.id, quantity: 2, discountMinor: 100 },
            { variantId: sock.id, quantity: 1 },
            { giftCard: { amountMinor: 2500 } },
            { accountPayment: { amountMinor: 1000 } },
          ],
        })
        .expect(201)
    ).body;
    expect(held).toMatchObject({ label: 'Blue jacket guy', itemCount: 5 });

    const list = (await owner.get('/registers/held').expect(200)).body;
    expect(list).toEqual([expect.objectContaining({ id: held.id, label: 'Blue jacket guy', itemCount: 5, customerName: 'Ana', webOnly: 'a gift card' })]);

    // The price changed while it was parked: the cart comes back at today's price.
    const v = (await owner.get(`/catalog/products/${small.productId}`).expect(200)).body.variants[0];
    await owner.patch(`/catalog/variants/${v.id}`, { version: v.version, priceMinor: 2100 }).expect(200);

    const cart = (await owner.post(`/registers/held/${held.id}/resume`).expect(201)).body;
    expect(cart).toEqual({
      label: 'Blue jacket guy',
      customer: { id: ana, name: 'Ana', email: expect.any(String), phone: null },
      items: [
        { key: small.id, variantId: small.id, label: 'Shirt — Small', sku: small.sku, priceMinor: 2100, quantity: 2, discountMinor: 100 },
        { key: sock.id, variantId: sock.id, label: 'Socks', sku: sock.sku, priceMinor: 500, quantity: 1, discountMinor: 0 },
      ],
      giftCards: [{ amountMinor: 2500 }],
      accountPaymentMinor: 1000,
      dropped: 0,
    });

    // Gone from the list, and a second register can't take it again.
    expect((await owner.get('/registers/held').expect(200)).body).toEqual([]);
    expect((await owner.post(`/registers/held/${held.id}/resume`).expect(404)).body.message).toMatch(/Another register/);

    // The resumed cart rings up as a normal sale.
    await owner
      .post('/sales', {
        id: randomUUID(),
        registerSessionId: register.id,
        customerId: ana,
        lines: cart.items.map((i: { variantId: string; quantity: number; discountMinor: number }) => ({
          variantId: i.variantId,
          quantity: i.quantity,
          discountMinor: i.discountMinor,
        })),
      })
      .expect(201);

    const audit = await adminSql()`select action from audit_log where target_id = ${held.id} order by created_at`;
    expect(audit.map((r) => r.action)).toEqual(['sale.held', 'sale.resumed']);
  });

  it('tells the tablet register which held sales only the web register can ring up', async () => {
    const { owner, small, sock, ana } = await shop();
    const hold = async (label: string, lines: unknown[]) =>
      (await owner.post('/registers/held', { label, customerId: ana, lines }).expect(201)).body.id as string;
    await hold('plain', [{ variantId: small.id, quantity: 2 }, { variantId: sock.id, quantity: 1, discountMinor: 0 }, { accountPayment: { amountMinor: 500 } }]);
    await hold('custom', [{ custom: { description: 'Alteration', unitPriceMinor: 1500, quantity: 1 } }]);
    await hold('gift', [{ variantId: sock.id, quantity: 1 }, { giftCard: { amountMinor: 2500 } }]);
    await hold('price', [{ variantId: small.id, quantity: 1, unitPriceMinor: 1800 }]);
    await hold('discount', [{ variantId: small.id, quantity: 1, discountMinor: 200 }]);
    const list = (await owner.get('/registers/held').expect(200)).body as { label: string; webOnly: string | null }[];
    expect(list.map((h) => [h.label, h.webOnly])).toEqual([
      ['plain', null],
      ['custom', 'a custom item'],
      ['gift', 'a gift card'],
      ['price', 'a changed price'],
      ['discount', 'a discount'],
    ]);
    // The stored lines themselves are never listed.
    expect(list[0]).not.toHaveProperty('lines');
  });

  it('keeps typed prices and custom items, but only for a cashier allowed to use them', async () => {
    const { owner, small, sock, annex, register } = await shop();
    const lines = [
      { variantId: small.id, quantity: 1, unitPriceMinor: 1500 },
      { variantId: sock.id, quantity: 2, unitPriceMinor: 500 }, // the catalog price: not a change
      { custom: { description: 'Hemming', unitPriceMinor: 1200, quantity: 3 } },
    ];
    const held = (await owner.post('/registers/held', { lines }).expect(201)).body;
    expect(held.itemCount).toBe(6);

    const cart = (await owner.post(`/registers/held/${held.id}/resume`).expect(201)).body;
    expect(cart.dropped).toBe(0);
    expect(cart.items).toEqual([
      expect.objectContaining({ key: small.id, variantId: small.id, priceMinor: 2000, override: 1500, quantity: 1 }),
      expect.not.objectContaining({ override: expect.anything() }),
      { key: expect.stringMatching(/^custom:/), variantId: '', label: 'Hemming', sku: null, priceMinor: 1200, quantity: 3, discountMinor: 0, custom: true },
    ]);
    expect(cart.items[1]).toMatchObject({ key: sock.id, priceMinor: 500, quantity: 2 });

    // Rung up as the register sends it, the sale keeps the typed price and the custom item.
    const sale = (
      await owner
        .post('/sales', {
          id: randomUUID(),
          registerSessionId: register.id,
          lines: [
            { variantId: small.id, quantity: 1, unitPriceMinor: 1500 },
            { variantId: sock.id, quantity: 2 },
            { custom: { description: 'Hemming', unitPriceMinor: 1200, quantity: 3 } },
          ],
        })
        .expect(201)
    ).body;
    expect(sale.totalMinor).toBe(1500 + 1000 + 3600);

    // Staff (no pos.price_override) get catalog prices back, and the custom item is left out.
    const staff = await owner.invite(await Client.signIn(app), 'staff');
    await staff.post('/registers/sessions', { locationId: annex.id, openingFloatMinor: 0 }).expect(201);
    const parked = (await staff.post('/registers/held', { lines }).expect(201)).body;
    const theirs = (await staff.post(`/registers/held/${parked.id}/resume`).expect(201)).body;
    expect(theirs.dropped).toBe(1);
    expect(theirs.items.map((i: { label: string; priceMinor: number; override?: number }) => [i.label, i.priceMinor, i.override])).toEqual([
      ['Shirt — Small', 2000, undefined],
      ['Socks', 500, undefined],
    ]);
  });

  it('drops items archived while parked, and discards a held sale', async () => {
    const { owner, small, large, shirt } = await shop();
    const held = (
      await owner
        .post('/registers/held', {
          lines: [
            { variantId: small.id, quantity: 1 },
            { variantId: large.id, quantity: 1 },
          ],
        })
        .expect(201)
    ).body;
    await owner.patch(`/catalog/variants/${large.id}`, { version: large.version, status: 'archived' }).expect(200);
    const cart = (await owner.post(`/registers/held/${held.id}/resume`).expect(201)).body;
    expect(cart.items.map((i: { label: string }) => i.label)).toEqual(['Shirt — Small']);
    expect(cart.dropped).toBe(1);
    expect(cart.customer).toBeNull();

    const other = (await owner.post('/registers/held', { lines: [{ variantId: small.id, quantity: 3 }] }).expect(201)).body;
    await owner.patch(`/catalog/products/${shirt.id}`, { version: shirt.version, status: 'archived' }).expect(200);
    await owner.delete(`/registers/held/${other.id}`).expect(204);
    await owner.delete(`/registers/held/${other.id}`).expect(404);
    expect((await owner.get('/registers/held').expect(200)).body).toEqual([]);
  });

  it('keeps held sales to their location and their business', async () => {
    const { owner, annex, small } = await shop();
    const held = (await owner.post('/registers/held', { lines: [{ variantId: small.id, quantity: 1 }] }).expect(201)).body;

    // A cashier with a register at another location doesn't see or take it.
    const staff = await owner.invite(await Client.signIn(app), 'staff');
    await staff.post('/registers/sessions', { locationId: annex.id, openingFloatMinor: 0 }).expect(201);
    expect((await staff.get('/registers/held').expect(200)).body).toEqual([]);
    await staff.post(`/registers/held/${held.id}/resume`).expect(404);
    await staff.delete(`/registers/held/${held.id}`).expect(404);

    // Another business never sees it either.
    const rival = await Client.signIn(app);
    await rival.createBusiness();
    for (const m of ['catalog', 'pos']) await rival.put(`/modules/${m}`, { enabled: true }).expect(200);
    const loc = (await rival.post('/locations', { name: 'Theirs', timezone: 'UTC' }).expect(201)).body;
    await rival.post('/registers/sessions', { locationId: loc.id, openingFloatMinor: 0 }).expect(201);
    expect((await rival.get('/registers/held').expect(200)).body).toEqual([]);
    await rival.post(`/registers/held/${held.id}/resume`).expect(404);

    // Still there for the owner.
    expect((await owner.get('/registers/held').expect(200)).body).toHaveLength(1);
  });

  it('needs an open register, a real customer, and a customer for account payments', async () => {
    const { owner, small, register } = await shop();
    await owner.post('/registers/held', { customerId: randomUUID(), lines: [{ variantId: small.id, quantity: 1 }] }).expect(400);
    expect((await owner.post('/registers/held', { lines: [{ accountPayment: { amountMinor: 500 } }] }).expect(409)).body.message).toMatch(/needs the customer/);
    await owner.post('/registers/held', { lines: [] }).expect(400);
    await owner.post('/registers/held', { label: 'x'.repeat(61), lines: [{ variantId: small.id, quantity: 1 }] }).expect(400);

    await owner.post(`/registers/sessions/${register.id}/close`, { countedCashMinor: 0 }).expect(201);
    expect((await owner.get('/registers/held').expect(200)).body).toEqual([]);
    expect((await owner.post('/registers/held', { lines: [{ variantId: small.id, quantity: 1 }] }).expect(409)).body.message).toMatch(/Open a register/);
  });
});
