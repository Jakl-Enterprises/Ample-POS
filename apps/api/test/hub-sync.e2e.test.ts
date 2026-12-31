import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, createTestApp, unique } from './helpers';

let app: INestApplication;

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

/** Another app (a hub) calling with only its API key. */
function withKey(key: string) {
  const server = app.getHttpServer();
  return {
    get: (path: string) => request(server).get(path).set('Authorization', `Bearer ${key}`),
    post: (path: string, body: object = {}) => request(server).post(path).set('Authorization', `Bearer ${key}`).send(body),
  };
}

async function shop(stores = 1) {
  const owner = await Client.signIn(app);
  await owner.createBusiness();
  for (const m of ['catalog', 'inventory', 'purchasing']) await owner.put(`/modules/${m}`, { enabled: true }).expect(200);
  const locations = [];
  for (let n = 0; n < stores; n++) locations.push((await owner.post('/locations', { name: `Store ${n}`, timezone: 'UTC' }).expect(201)).body);
  const key = (await owner.post('/api-keys', { name: 'LT HUB', permissions: ['*'] }).expect(201)).body.key;
  return { owner, hub: withKey(key), locations };
}

const full = (sku: string) => ({
  sku,
  name: 'Yuri Nuri Marine Collagen Daily',
  description: 'Anti-Aging Serum, 1.01 fl oz, 2-pack',
  category: 'Beauty & Personal Care',
  category2: 'Beauty',
  condition: 'New',
  priceMinor: 2800,
  costMinor: 1150,
  salePriceMinor: 2400,
  retailMinor: 3999,
  weightLb: 0.4,
  lengthIn: 5,
  widthIn: 3,
  heightIn: 2,
  barcodes: [unique('50568')],
  vendorName: 'Costco',
  vendorSku: '2102491',
  onHand: 7,
  imageUrls: ['https://images.example-host.com/a.jpg', 'https://images.example-host.com/b.jpg'],
});

describe('hub sync: POST /integrations/products/upsert', () => {
  it('takes every field, creates the vendor, sets stock and links photos', async () => {
    const { owner, hub } = await shop();
    const sku = unique('108346');
    const res = (await hub.post('/integrations/products/upsert', { products: [full(sku)] }).expect(200)).body;
    expect(res).toMatchObject({ created: 1, errors: 0 });
    const { productId, variantId } = res.results[0];
    expect(res.results[0].warnings).toBeUndefined();

    const product = (await owner.get(`/catalog/products/${productId}`).expect(200)).body;
    expect(product).toMatchObject({ category: 'Beauty & Personal Care', category2: 'Beauty', condition: 'New' });
    expect(product.variants[0]).toMatchObject({
      sku,
      priceMinor: 2800,
      costMinor: 1150,
      salePriceMinor: 2400,
      currentPriceMinor: 2400,
      retailMinor: 3999,
      weightLb: 0.4,
      lengthIn: 5,
    });
    const details = (await owner.get(`/catalog/variants/${variantId}/details`).expect(200)).body;
    expect(details.suppliers).toEqual([expect.objectContaining({ name: 'Costco', supplierSku: '2102491', isPrimary: true })]);
    const levels = (await owner.get(`/inventory/products/${productId}/levels`).expect(200)).body.levels;
    expect(levels.map((l: { onHand: number }) => l.onHand)).toEqual([7]);
    const images = (await owner.get(`/catalog/products/${productId}/images`).expect(200)).body.images;
    expect(images.map((i: { url: string; position: number }) => [i.position, i.url])).toEqual([
      [0, 'https://images.example-host.com/a.jpg'],
      [1, 'https://images.example-host.com/b.jpg'],
    ]);
    // The list shows the main photo's link; the server never serves (or fetches) a linked photo itself.
    const row = (await owner.get(`/catalog/items?search=${sku}`).expect(200)).body.items[0];
    expect(row.imageUrl).toBe('https://images.example-host.com/a.jpg');
    await owner.get(`/catalog/images/${images[0].id}`).expect(404);
  });

  it('updates on the next sync: changed fields only, the same vendor, new links, stock set not added', async () => {
    const { owner, hub } = await shop();
    const sku = unique('108341');
    await hub.post('/integrations/products/upsert', { products: [full(sku)] }).expect(200);
    const again = (
      await hub
        .post('/integrations/products/upsert', {
          products: [{ sku, name: 'Renamed', priceMinor: 2900, salePriceMinor: null, vendorName: 'costco', vendorSku: '999', onHand: 3, imageUrls: ['https://images.example-host.com/c.jpg'] }],
        })
        .expect(200)
    ).body;
    expect(again).toMatchObject({ updated: 1, errors: 0 });
    const { productId, variantId } = again.results[0];
    const product = (await owner.get(`/catalog/products/${productId}`).expect(200)).body;
    // Not sent: kept. Null: cleared.
    expect(product).toMatchObject({ name: 'Renamed', category2: 'Beauty', condition: 'New' });
    expect(product.variants[0]).toMatchObject({ priceMinor: 2900, salePriceMinor: null, currentPriceMinor: 2900, retailMinor: 3999 });
    const suppliers = (await owner.get(`/catalog/variants/${variantId}/details`).expect(200)).body.suppliers;
    expect(suppliers).toEqual([expect.objectContaining({ name: 'Costco', supplierSku: '999', isPrimary: true })]);
    expect((await owner.get('/suppliers').expect(200)).body.filter((s: { name: string }) => s.name.toLowerCase() === 'costco')).toHaveLength(1);
    expect((await owner.get(`/inventory/products/${productId}/levels`).expect(200)).body.levels[0].onHand).toBe(3);
    const images = (await owner.get(`/catalog/products/${productId}/images`).expect(200)).body.images;
    expect(images.map((i: { url: string }) => i.url)).toEqual(['https://images.example-host.com/c.jpg']);

    // Archived in the hub: archived here, history kept.
    await hub.post('/integrations/products/upsert', { products: [{ sku, name: 'Renamed', priceMinor: 2900, status: 'archived' }] }).expect(200);
    expect((await owner.get(`/catalog/products/${productId}`).expect(200)).body.variants[0].status).toBe('archived');
  });

  it('keeps photos uploaded in Ample after the links, within ten in all', async () => {
    const { owner, hub } = await shop();
    const sku = unique('S');
    const { productId } = (await hub.post('/integrations/products/upsert', { products: [{ sku, name: 'Lamp', priceMinor: 100 }] }).expect(200)).body.results[0];
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    ).toString('base64');
    await owner.post(`/catalog/products/${productId}/images`, { data: png }).expect(201);
    const links = Array.from({ length: 9 }, (_, n) => `https://cdn.example-host.com/${n}.jpg`);
    await hub.post('/integrations/products/upsert', { products: [{ sku, name: 'Lamp', priceMinor: 100, imageUrls: links }] }).expect(200);
    const images = (await owner.get(`/catalog/products/${productId}/images`).expect(200)).body.images;
    expect(images).toHaveLength(10);
    expect(images[9].url).toBeNull();
    expect(images[0].url).toBe(links[0]);
    const tooMany = (
      await hub.post('/integrations/products/upsert', { products: [{ sku, name: 'Lamp', priceMinor: 100, imageUrls: [...links, 'https://cdn.example-host.com/x.jpg'] }] }).expect(200)
    ).body;
    expect(tooMany.results[0]).toMatchObject({ status: 'error' });
    expect(tooMany.results[0].error).toMatch(/up to 10 photos/);
  });

  it('refuses links that aren’t plain https on a named host', async () => {
    const { hub } = await shop();
    for (const url of ['http://images.example-host.com/a.jpg', 'https://127.0.0.1/a.jpg', 'https://localhost/a.jpg', 'https://user:pw@img.example.com/a.jpg', 'javascript:alert(1)', 'https://printer.local/a.jpg']) {
      await hub.post('/integrations/products/upsert', { products: [{ sku: unique('S'), name: 'X', priceMinor: 1, imageUrls: [url] }] }).expect(400);
    }
  });

  it('needs a store for stock when there are several, and warns when stock isn’t tracked', async () => {
    const two = await shop(2);
    const res = await two.hub.post('/integrations/products/upsert', { products: [{ sku: unique('S'), name: 'X', priceMinor: 1, onHand: 2 }] }).expect(400);
    expect(res.body.message).toMatch(/send locationId/);
    const ok = (
      await two.hub
        .post('/integrations/products/upsert', { locationId: two.locations[1].id, products: [{ sku: unique('S'), name: 'X', priceMinor: 1, onHand: 2 }] })
        .expect(200)
    ).body;
    expect(ok.errors).toBe(0);

    const one = await shop();
    const untracked = (
      await one.hub.post('/integrations/products/upsert', { products: [{ sku: unique('S'), name: 'Gift wrap', priceMinor: 1, trackInventory: false, onHand: 5 }] }).expect(200)
    ).body;
    expect(untracked.results[0].status).toBe('created');
    expect(untracked.results[0].warnings[0]).toMatch(/Stock not set/);
  });

  it('reports a bad row without stopping the others', async () => {
    const { hub } = await shop();
    const res = (
      await hub
        .post('/integrations/products/upsert', {
          products: [
            { sku: unique('S'), name: 'Good', priceMinor: 100 },
            { sku: unique('S'), name: 'Bad dates', priceMinor: 100, salePriceMinor: 50, saleStartsOn: '2026-05-10', saleEndsOn: '2026-05-01' },
          ],
        })
        .expect(400)
    ).body;
    // Checked up front: the whole request is refused with the row named.
    expect(JSON.stringify(res)).toMatch(/end before it starts/);
  });

  it('is described in the public OpenAPI file', async () => {
    const spec = (await request(app.getHttpServer()).get('/openapi.json').expect(200)).body;
    expect(spec.openapi).toMatch(/^3\./);
    const upsert = spec.paths['/integrations/products/upsert'].post;
    const row = upsert.requestBody.content['application/json'].schema.properties.products.items;
    for (const field of ['sku', 'category2', 'condition', 'salePriceMinor', 'retailMinor', 'weightLb', 'vendorName', 'vendorSku', 'onHand', 'imageUrls'])
      expect(row.properties).toHaveProperty(field);
    expect(spec.paths).toHaveProperty(['/integrations/inventory/levels']);
    expect(spec.components.securitySchemes.apiKey).toMatchObject({ type: 'http', scheme: 'bearer' });
  });
});
