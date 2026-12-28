import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, createTestApp, unique } from './helpers';

let app: INestApplication;

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

interface QuickKeys {
  categories: { name: string; count: number }[];
  favourites: number;
  items: { id: string; name: string; category: string | null; variants: { id: string; name: string; priceMinor: number }[] }[];
  more: boolean;
}

async function shop() {
  const owner = await Client.signIn(app);
  await owner.createBusiness();
  await owner.put('/modules/catalog', { enabled: true }).expect(200);
  const make = async (name: string, category: string | null, quickKey: boolean, variants: { name: string; priceMinor: number }[]) =>
    (await owner.post('/catalog/products', { name, category, quickKey, variants: variants.map((v) => ({ ...v, sku: unique('SKU') })) }).expect(201)).body;
  const coffee = await make('Coffee', 'Drinks', true, [{ name: 'Default', priceMinor: 300 }]);
  const tea = await make('Tea', 'Drinks', false, [
    { name: 'Small', priceMinor: 250 },
    { name: 'Large', priceMinor: 350 },
  ]);
  const muffin = await make('Muffin', 'Bakery', true, [{ name: 'Default', priceMinor: 400 }]);
  const napkin = await make('Napkin', null, true, [{ name: 'Default', priceMinor: 0 }]);
  return { owner, coffee, tea, muffin, napkin };
}

describe('Register quick keys', () => {
  it('lists favourites by default and a category on request, with only sellable products and variants', async () => {
    const { owner, coffee, tea, muffin, napkin } = await shop();

    let res: QuickKeys = (await owner.get('/catalog/quick-keys').expect(200)).body;
    expect(res.categories).toEqual([
      { name: 'Bakery', count: 1 },
      { name: 'Drinks', count: 2 },
    ]);
    expect(res.favourites).toBe(3);
    expect(res.items.map((i) => i.name)).toEqual(['Coffee', 'Muffin', 'Napkin']);
    expect(res.more).toBe(false);

    res = (await owner.get('/catalog/quick-keys?category=Drinks').expect(200)).body;
    expect(res.items.map((i) => i.name)).toEqual(['Coffee', 'Tea']);
    expect(res.items[1]!.variants.map((v) => v.name)).toEqual(['Small', 'Large']);

    // An archived variant drops out of the grid; an archived product, or one with no
    // sellable variant left, drops out entirely (and out of the counts).
    const large = tea.variants[1];
    await owner.patch(`/catalog/variants/${large.id}`, { version: large.version, status: 'archived' }).expect(200);
    await owner.patch(`/catalog/products/${muffin.id}`, { version: muffin.version, status: 'archived' }).expect(200);
    const only = napkin.variants[0];
    await owner.patch(`/catalog/variants/${only.id}`, { version: only.version, status: 'archived' }).expect(200);

    res = (await owner.get('/catalog/quick-keys').expect(200)).body;
    expect(res.categories).toEqual([{ name: 'Drinks', count: 2 }]);
    expect(res.favourites).toBe(1);
    expect(res.items.map((i) => i.id)).toEqual([coffee.id]);
    res = (await owner.get('/catalog/quick-keys?category=Drinks').expect(200)).body;
    expect(res.items.find((i) => i.id === tea.id)!.variants.map((v) => v.name)).toEqual(['Small']);
  });

  it('turns Favourites on and off from the product, and staff can read the grid but not change it', async () => {
    const { owner, tea } = await shop();
    const updated = (await owner.patch(`/catalog/products/${tea.id}`, { version: tea.version, quickKey: true }).expect(200)).body;
    expect(updated.quickKey).toBe(true);
    let res: QuickKeys = (await owner.get('/catalog/quick-keys').expect(200)).body;
    expect(res.items.map((i) => i.name)).toContain('Tea');

    const staff = await owner.invite(await Client.signIn(app), 'staff');
    res = (await staff.get('/catalog/quick-keys').expect(200)).body;
    expect(res.favourites).toBe(4);
    await staff.patch(`/catalog/products/${tea.id}`, { version: updated.version, quickKey: false }).expect(403);

    await owner.patch(`/catalog/products/${tea.id}`, { version: updated.version, quickKey: false }).expect(200);
    res = (await owner.get('/catalog/quick-keys').expect(200)).body;
    expect(res.items.map((i) => i.name)).not.toContain('Tea');
  });

  it('never shows another business’s products', async () => {
    await shop();
    const other = await Client.signIn(app);
    await other.createBusiness();
    await other.put('/modules/catalog', { enabled: true }).expect(200);
    const res: QuickKeys = (await other.get('/catalog/quick-keys').expect(200)).body;
    expect(res).toEqual({ categories: [], favourites: 0, items: [], more: false });
    expect((await other.get('/catalog/quick-keys?category=Drinks').expect(200)).body.items).toEqual([]);
  });

  it('rejects a bad category filter', async () => {
    const { owner } = await shop();
    await owner.get(`/catalog/quick-keys?category=${'x'.repeat(101)}`).expect(400);
  });
});
