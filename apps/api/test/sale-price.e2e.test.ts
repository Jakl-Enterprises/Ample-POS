import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, createTestApp, unique } from './helpers';
import { currentPrice, dayIn, onSale } from '../src/catalog/sale-price';

let app: INestApplication;

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

const DAY = 86_400_000;
const today = dayIn('UTC', new Date());
const yesterday = dayIn('UTC', new Date(Date.now() - DAY));
const tomorrow = dayIn('UTC', new Date(Date.now() + DAY));

async function shop() {
  const owner = await Client.signIn(app);
  await owner.createBusiness();
  for (const m of ['catalog', 'pos', 'customers']) await owner.put(`/modules/${m}`, { enabled: true }).expect(200);
  const location = (await owner.post('/locations', { name: 'Main', timezone: 'UTC', taxRateBps: 0 }).expect(201)).body;
  const register = (await owner.post('/registers/sessions', { locationId: location.id, openingFloatMinor: 0 }).expect(201)).body;
  const item = async (variant: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    (await owner.post('/catalog/products', { name: unique('Item'), variants: [{ priceMinor: 2000, sku: unique('S'), ...variant }], ...extra }).expect(201)).body;
  const ring = async (variantId: string, customerId: string | null = null, line: Record<string, unknown> = {}) =>
    (await owner.post('/sales', { id: randomUUID(), registerSessionId: register.id, customerId, lines: [{ variantId, quantity: 1, discountMinor: 0, ...line }] }).expect(201)).body;
  return { owner, item, ring };
}

describe('sale price rules', () => {
  const v = { priceMinor: 2000, salePriceMinor: 1500 };
  it('applies from the start day to the end day, both inclusive, either open-ended', () => {
    expect(currentPrice({ ...v, saleStartsOn: null, saleEndsOn: null }, '2026-06-15')).toBe(1500);
    expect(currentPrice({ ...v, saleStartsOn: '2026-06-15', saleEndsOn: '2026-06-15' }, '2026-06-15')).toBe(1500);
    expect(currentPrice({ ...v, saleStartsOn: '2026-06-16', saleEndsOn: null }, '2026-06-15')).toBe(2000);
    expect(currentPrice({ ...v, saleStartsOn: null, saleEndsOn: '2026-06-14' }, '2026-06-15')).toBe(2000);
    expect(onSale({ salePriceMinor: null, saleStartsOn: null, saleEndsOn: null }, '2026-06-15')).toBe(false);
  });

  it('counts days in the store’s time zone', () => {
    const at = new Date('2026-06-15T03:00:00Z');
    expect(dayIn('UTC', at)).toBe('2026-06-15');
    expect(dayIn('America/Denver', at)).toBe('2026-06-14');
    expect(dayIn('Not/A_Zone', at)).toBe('2026-06-15');
  });
});

describe('item details', () => {
  it('saves category 2, condition, sale and retail prices, weight and dimensions', async () => {
    const { owner, item } = await shop();
    const p = await item(
      { salePriceMinor: 1500, saleStartsOn: yesterday, saleEndsOn: tomorrow, retailMinor: 2999, weightLb: 1.25, lengthIn: 10, widthIn: 4.5, heightIn: 2 },
      { category: 'Beauty & Personal Care', category2: 'Beauty', condition: 'New' },
    );
    expect(p).toMatchObject({ category2: 'Beauty', condition: 'New' });
    expect(p.variants[0]).toMatchObject({
      priceMinor: 2000,
      salePriceMinor: 1500,
      saleStartsOn: yesterday,
      saleEndsOn: tomorrow,
      retailMinor: 2999,
      weightLb: 1.25,
      lengthIn: 10,
      widthIn: 4.5,
      heightIn: 2,
      currentPriceMinor: 1500,
      onSale: true,
    });

    await owner.patch(`/catalog/products/${p.id}`, { version: p.version, category2: null, condition: 'Open box' }).expect(200);
    const variant = (await owner.patch(`/catalog/variants/${p.variants[0].id}`, { version: p.variants[0].version, salePriceMinor: null, weightLb: null }).expect(200)).body;
    expect(variant).toMatchObject({ salePriceMinor: null, weightLb: null, currentPriceMinor: 2000, onSale: false, retailMinor: 2999 });
    const again = (await owner.get(`/catalog/products/${p.id}`).expect(200)).body;
    expect(again).toMatchObject({ category2: null, condition: 'Open box' });
  });

  it('refuses a sale that ends before it starts, and dates that aren’t real', async () => {
    const { owner, item } = await shop();
    await owner
      .post('/catalog/products', { name: 'Bad', variants: [{ priceMinor: 100, salePriceMinor: 50, saleStartsOn: tomorrow, saleEndsOn: yesterday }] })
      .expect(400);
    await owner.post('/catalog/products', { name: 'Bad', variants: [{ priceMinor: 100, saleStartsOn: '2026-02-30' }] }).expect(400);
    const p = await item({ salePriceMinor: 1500, saleStartsOn: today });
    const res = await owner.patch(`/catalog/variants/${p.variants[0].id}`, { version: p.variants[0].version, saleEndsOn: yesterday }).expect(400);
    expect(res.body.message).toBe('The sale can’t end before it starts');
  });

  it('gives the registers today’s price in every catalog read', async () => {
    const { owner, item } = await shop();
    const p = await item({ salePriceMinor: 1500, barcodes: [unique('7')] }, { quickKey: true });
    const variantId = p.variants[0].id;
    const exported = (await owner.get('/catalog/variants').expect(200)).body.variants.find((x: { id: string }) => x.id === variantId);
    expect(exported).toMatchObject({ priceMinor: 2000, currentPriceMinor: 1500 });
    const keys = (await owner.get('/catalog/quick-keys').expect(200)).body.items[0].variants[0];
    expect(keys).toMatchObject({ priceMinor: 2000, currentPriceMinor: 1500 });
    const scanned = (await owner.get(`/catalog/lookup?code=${p.variants[0].barcodes[0]}`).expect(200)).body;
    expect(scanned).toMatchObject({ priceMinor: 2000, currentPriceMinor: 1500, onSale: true });
    const listed = (await owner.get(`/catalog/products?search=${encodeURIComponent(p.name)}`).expect(200)).body.products[0].variants[0];
    expect(listed).toMatchObject({ priceMinor: 2000, currentPriceMinor: 1500 });
  });
});

describe('the register charges the sale price', () => {
  it('while the sale is on, and the regular price before and after it', async () => {
    const { item, ring } = await shop();
    const open = await item({ salePriceMinor: 1500 });
    const running = await item({ salePriceMinor: 1500, saleStartsOn: yesterday, saleEndsOn: today });
    const later = await item({ salePriceMinor: 1500, saleStartsOn: tomorrow });
    const over = await item({ salePriceMinor: 1500, saleEndsOn: yesterday });
    expect((await ring(open.variants[0].id)).totalMinor).toBe(1500);
    expect((await ring(running.variants[0].id)).totalMinor).toBe(1500);
    expect((await ring(later.variants[0].id)).totalMinor).toBe(2000);
    expect((await ring(over.variants[0].id)).totalMinor).toBe(2000);
  });

  it('treats a typed sale price as the catalog price, and records a real override against it', async () => {
    const { item, ring } = await shop();
    const p = await item({ salePriceMinor: 1500 });
    const same = await ring(p.variants[0].id, null, { unitPriceMinor: 1500 });
    expect(same.lines[0]).toMatchObject({ unitPriceMinor: 1500, originalPriceMinor: null });
    const typed = await ring(p.variants[0].id, null, { unitPriceMinor: 1200 });
    expect(typed.lines[0]).toMatchObject({ unitPriceMinor: 1200, originalPriceMinor: 1500 });
  });

  it('charges a customer on a price level the lower of their price and the sale price', async () => {
    const { owner, item, ring } = await shop();
    await owner.put('/catalog/price-levels', { levels: [{ level: 2, name: 'Wholesale' }] }).expect(200);
    const deep = await item({ salePriceMinor: 1000 });
    const shallow = await item({ salePriceMinor: 1900 });
    for (const p of [deep, shallow]) await owner.put(`/catalog/variants/${p.variants[0].id}/prices`, { prices: { '2': 1600 } }).expect(200);
    const c = (await owner.post('/customers', { name: unique('Cust'), email: `${unique('c')}@example.com` }).expect(201)).body;
    await owner.patch(`/customers/${c.id}`, { priceLevel: 2 }).expect(200);

    expect((await ring(deep.variants[0].id, c.id)).lines[0]).toMatchObject({ unitPriceMinor: 1000, priceLevel: null });
    expect((await ring(shallow.variants[0].id, c.id)).lines[0]).toMatchObject({ unitPriceMinor: 1600, priceLevel: 2 });
    // The cart's preview leaves out the level price where the sale price is lower.
    const quote = (await owner.get(`/customers/${c.id}/pricing?variantIds=${deep.variants[0].id},${shallow.variants[0].id}`).expect(200)).body;
    expect(quote.prices).toEqual({ [shallow.variants[0].id]: 1600 });

    // Changing the customer on an unpaid sale reprices it the same way.
    const sale = await ring(deep.variants[0].id);
    expect(sale.totalMinor).toBe(1000);
    const priced = (await owner.post(`/sales/${sale.id}/customer`, { customerId: c.id }).expect(200)).body;
    expect(priced.lines[0]).toMatchObject({ unitPriceMinor: 1000, priceLevel: null });
  });
});
