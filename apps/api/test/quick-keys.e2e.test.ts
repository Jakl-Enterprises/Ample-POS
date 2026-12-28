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
  items: { id: string; name: string; category: string | null; variants: { id: string; name: string; priceMinor: number }[] }[];
  more: boolean;
}

async function shop() {
  const owner = await Client.signIn(app);
  await owner.createBusiness();
  await owner.put('/modules/catalog', { enabled: true }).expect(200);
  const make = async (name: string, category: string | null, quickKey: boolean, variants: { name: string; priceMinor: number }[]) =>
    (await owner.post('/catalog/products', { name, category, quickKey, variants: variants.map((v) => ({ ...v, sku: unique('SKU') })) }).expect(201)).body;
  // Made in this order, so the ones with a button sit in this order.
  const muffin = await make('Muffin', 'Bakery', true, [{ name: 'Default', priceMinor: 400 }]);
  const coffee = await make('Coffee', 'Drinks', true, [{ name: 'Default', priceMinor: 300 }]);
  const tea = await make('Tea', 'Drinks', false, [
    { name: 'Small', priceMinor: 250 },
    { name: 'Large', priceMinor: 350 },
  ]);
  const napkin = await make('Napkin', null, true, [{ name: 'Default', priceMinor: 0 }]);
  return { owner, coffee, tea, muffin, napkin };
}

const names = async (c: Client) => ((await c.get('/catalog/quick-keys').expect(200)).body as QuickKeys).items.map((i) => i.name);

describe('Register buttons', () => {
  it('shows only the products given a button, in the order they were added, and nothing from categories', async () => {
    const { owner, tea, muffin, napkin } = await shop();
    const res: QuickKeys = (await owner.get('/catalog/quick-keys').expect(200)).body;
    expect(res.items.map((i) => i.name)).toEqual(['Muffin', 'Coffee', 'Napkin']);
    expect(res.more).toBe(false);
    expect(res).not.toHaveProperty('categories');

    // Ticking the box on a product puts it last; ticking it again leaves it where it is.
    const t = (await owner.patch(`/catalog/products/${tea.id}`, { version: tea.version, quickKey: true }).expect(200)).body;
    expect(await names(owner)).toEqual(['Muffin', 'Coffee', 'Napkin', 'Tea']);
    await owner.patch(`/catalog/products/${tea.id}`, { version: t.version, name: 'Green tea', quickKey: true }).expect(200);
    expect(await names(owner)).toEqual(['Muffin', 'Coffee', 'Napkin', 'Green tea']);

    // Archived products, and ones with no variant left to sell, drop out; archived variants too.
    const current = (await owner.get(`/catalog/products/${tea.id}`).expect(200)).body;
    const large = current.variants[1];
    await owner.patch(`/catalog/variants/${large.id}`, { version: large.version, status: 'archived' }).expect(200);
    await owner.patch(`/catalog/products/${muffin.id}`, { version: muffin.version, status: 'archived' }).expect(200);
    const only = napkin.variants[0];
    await owner.patch(`/catalog/variants/${only.id}`, { version: only.version, status: 'archived' }).expect(200);
    const after: QuickKeys = (await owner.get('/catalog/quick-keys').expect(200)).body;
    expect(after.items.map((i) => i.name)).toEqual(['Coffee', 'Green tea']);
    expect(after.items[1]!.variants.map((v) => v.name)).toEqual(['Small']);
  });

  it('sets exactly the buttons given, in that order, and bumps the products it changes', async () => {
    const { owner, coffee, tea, muffin, napkin } = await shop();
    const res: QuickKeys = (await owner.put('/catalog/quick-keys', { productIds: [tea.id, napkin.id, coffee.id] }).expect(200)).body;
    expect(res.items.map((i) => i.name)).toEqual(['Tea', 'Napkin', 'Coffee']);
    expect(await names(owner)).toEqual(['Tea', 'Napkin', 'Coffee']);

    // Muffin lost its button, and its product page shows that (with a new version).
    const m = (await owner.get(`/catalog/products/${muffin.id}`).expect(200)).body;
    expect(m.quickKey).toBe(false);
    expect(m.version).toBe(muffin.version + 1);
    // An older copy of the product page can't quietly put the button back.
    await owner.patch(`/catalog/products/${muffin.id}`, { version: muffin.version, quickKey: true }).expect(409);

    // Saving the same order again changes nothing.
    const c = (await owner.get(`/catalog/products/${coffee.id}`).expect(200)).body;
    await owner.put('/catalog/quick-keys', { productIds: [tea.id, napkin.id, coffee.id] }).expect(200);
    expect((await owner.get(`/catalog/products/${coffee.id}`).expect(200)).body.version).toBe(c.version);

    await owner.put('/catalog/quick-keys', { productIds: [] }).expect(200);
    expect(await names(owner)).toEqual([]);
  });

  it('refuses archived, unknown or repeated products, and too many', async () => {
    const { owner, coffee, muffin } = await shop();
    await owner.patch(`/catalog/products/${muffin.id}`, { version: muffin.version, status: 'archived' }).expect(200);
    await owner.put('/catalog/quick-keys', { productIds: [coffee.id, muffin.id] }).expect(400);
    await owner.put('/catalog/quick-keys', { productIds: [coffee.id, '00000000-0000-4000-8000-000000000000'] }).expect(400);
    await owner.put('/catalog/quick-keys', { productIds: [coffee.id, coffee.id] }).expect(400);
    await owner.put('/catalog/quick-keys', { productIds: ['not-a-uuid'] }).expect(400);
    const many = Array.from({ length: 201 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    await owner.put('/catalog/quick-keys', { productIds: many }).expect(400);
    expect(await names(owner)).toEqual(['Coffee', 'Napkin']);
  });

  it('lets staff use the buttons but not change them, and records who changed them', async () => {
    const { owner, coffee, tea } = await shop();
    const staff = await owner.invite(await Client.signIn(app), 'staff');
    expect(await names(staff)).toEqual(['Muffin', 'Coffee', 'Napkin']);
    await staff.put('/catalog/quick-keys', { productIds: [tea.id] }).expect(403);
    await staff.patch(`/catalog/products/${coffee.id}`, { version: coffee.version, quickKey: false }).expect(403);
    expect(await names(owner)).toEqual(['Muffin', 'Coffee', 'Napkin']);

    await owner.put('/catalog/quick-keys', { productIds: [tea.id] }).expect(200);
    const { entries } = (await owner.get('/audit?limit=5').expect(200)).body;
    expect(entries[0]).toMatchObject({ action: 'register_buttons.updated', data: { productIds: [tea.id] } });
  });

  it('never shows or sets another business’s products', async () => {
    const { coffee } = await shop();
    const other = await Client.signIn(app);
    await other.createBusiness();
    await other.put('/modules/catalog', { enabled: true }).expect(200);
    expect((await other.get('/catalog/quick-keys').expect(200)).body).toEqual({ items: [], more: false });
    await other.put('/catalog/quick-keys', { productIds: [coffee.id] }).expect(400);
  });
});
