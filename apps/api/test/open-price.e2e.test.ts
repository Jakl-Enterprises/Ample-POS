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
  for (const m of ['catalog', 'inventory', 'pos', 'customers']) await owner.put(`/modules/${m}`, { enabled: true }).expect(200);
  // 10% tax so custom items are seen to be taxed.
  const location = (await owner.post('/locations', { name: 'Main', timezone: 'UTC', taxRateBps: 1000 }).expect(201)).body;
  const mug = (await owner.post('/catalog/products', { name: 'Mug', variants: [{ priceMinor: 1500, sku: unique('MUG') }] }).expect(201)).body.variants[0];
  const register = (await owner.post('/registers/sessions', { locationId: location.id, openingFloatMinor: 0 }).expect(201)).body;
  const sell = (who: Client, lines: unknown[], customerId: string | null = null) =>
    who.post('/sales', { id: randomUUID(), registerSessionId: register.id, customerId, lines });
  return { owner, location, mug, register, sell };
}

describe('Custom items and price overrides', () => {
  it('rings up a custom item and an overridden price, taxed, and records both', async () => {
    const { owner, mug, register, sell } = await shop();
    const sale = (
      await sell(owner, [
        { variantId: mug.id, quantity: 2, unitPriceMinor: 1200 },
        { custom: { description: 'Gift wrap', unitPriceMinor: 300, quantity: 1 } },
      ]).expect(201)
    ).body;
    const [mugLine, wrapLine] = sale.lines;
    expect(mugLine).toMatchObject({ variantId: mug.id, unitPriceMinor: 1200, originalPriceMinor: 1500, quantity: 2, taxMinor: 240, totalMinor: 2640 });
    expect(wrapLine).toMatchObject({ kind: 'item', variantId: null, description: 'Gift wrap', unitPriceMinor: 300, taxMinor: 30, totalMinor: 330, trackInventory: false });
    expect(sale).toMatchObject({ subtotalMinor: 2700, taxMinor: 270, totalMinor: 2970 });

    const [audit] = await adminSql()`select data from audit_log where action = 'sale.price_override' and target_id = ${sale.id}`;
    expect(audit!.data).toEqual({
      overrides: [{ variantId: mug.id, catalogPriceMinor: 1500, unitPriceMinor: 1200, quantity: 2 }],
      customItems: [{ description: 'Gift wrap', unitPriceMinor: 300, quantity: 1 }],
    });

    // Paid, then the custom item refunded: no stock movement for it.
    await owner.post(`/sales/${sale.id}/payments`, { id: randomUUID(), method: 'cash', tenderedMinor: 3000 }).expect(201);
    const refund = await owner
      .post(`/sales/${sale.id}/refunds`, { id: randomUUID(), lines: [{ saleLineId: wrapLine.id, quantity: 1 }], restock: true, registerSessionId: register.id })
      .expect(201);
    expect(JSON.stringify(refund.body)).toContain('330');
    // Only the mugs moved stock (sold); the custom item never touches inventory, sold or refunded.
    const moves = await adminSql()`select variant_id, quantity_delta from stock_movements where reference_id = ${sale.id} or reference_id = ${refund.body.id ?? ''}`;
    expect(moves.map((m) => [m.variant_id, Number(m.quantity_delta)])).toEqual([[mug.id, -2]]);
  });

  it('treats the catalog price sent back as no override, and needs pos.price_override otherwise', async () => {
    const { owner, mug, sell } = await shop();
    const plain = (await sell(owner, [{ variantId: mug.id, quantity: 1, unitPriceMinor: 1500 }]).expect(201)).body;
    expect(plain.lines[0]).toMatchObject({ unitPriceMinor: 1500, originalPriceMinor: null });

    const staff = await owner.invite(await Client.signIn(app), 'staff');
    const back = (await owner.post('/locations', { name: 'Back', timezone: 'UTC' }).expect(201)).body;
    const own = (await staff.post('/registers/sessions', { locationId: back.id, openingFloatMinor: 0 }).expect(201)).body;
    const staffSell = (lines: unknown[]) => staff.post('/sales', { id: randomUUID(), registerSessionId: own.id, lines });
    expect((await staffSell([{ variantId: mug.id, quantity: 1, unitPriceMinor: 100 }]).expect(403)).body.message).toMatch(/pos.price_override/);
    await staffSell([{ custom: { description: 'Thing', unitPriceMinor: 100, quantity: 1 } }]).expect(403);
    await staffSell([{ variantId: mug.id, quantity: 1, unitPriceMinor: 1500 }]).expect(201);
    // A discount on a custom item still needs pos.discount too.
    expect((await staffSell([{ custom: { description: 'Thing', unitPriceMinor: 100, quantity: 1, discountMinor: 10 } }]).expect(403)).body.message).toMatch(
      /pos\.(discount|price_override)/,
    );
  });

  it('keeps typed prices when the customer changes, while their discount % applies', async () => {
    const { owner, mug, sell } = await shop();
    const ana = (await owner.post('/customers', { name: 'Ana', email: `${unique('a')}@example.com` }).expect(201)).body.id;
    await owner.patch(`/customers/${ana}`, { discountBps: 1000 }).expect(200);
    const sale = (
      await sell(owner, [
        { variantId: mug.id, quantity: 1, unitPriceMinor: 1000 },
        { custom: { description: 'Engraving', unitPriceMinor: 500, quantity: 1 } },
      ]).expect(201)
    ).body;
    const after = (await owner.post(`/sales/${sale.id}/customer`, { customerId: ana }).expect(200)).body;
    expect(after.lines.map((l: { unitPriceMinor: number; customerDiscountMinor: number }) => [l.unitPriceMinor, l.customerDiscountMinor])).toEqual([
      [1000, 100],
      [500, 50],
    ]);
  });

  it('rejects bad custom items and lets existing managers override', async () => {
    const { owner, mug, sell } = await shop();
    await sell(owner, [{ custom: { description: '  ', unitPriceMinor: 100, quantity: 1 } }]).expect(400);
    await sell(owner, [{ custom: { description: 'x', unitPriceMinor: -1, quantity: 1 } }]).expect(400);
    await sell(owner, [{ custom: { description: 'x', unitPriceMinor: 100, quantity: 1, discountMinor: 200 } }]).expect(400);

    const manager = await owner.invite(await Client.signIn(app), 'manager');
    const back = (await owner.post('/locations', { name: 'Back', timezone: 'UTC' }).expect(201)).body;
    const own = (await manager.post('/registers/sessions', { locationId: back.id, openingFloatMinor: 0 }).expect(201)).body;
    await manager.post('/sales', { id: randomUUID(), registerSessionId: own.id, lines: [{ variantId: mug.id, quantity: 1, unitPriceMinor: 999 }] }).expect(201);
  });
});
