import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config';
import { PHOTO_STORE, type PhotoStore } from '../src/catalog/photo-store';
import { Client, createTestApp, unique } from './helpers';

/** An R2 bucket in memory. */
const objects = new Map<string, { body: Buffer; type: string }>();
let refuse = false;
const fakeStore: PhotoStore = {
  enabled: true,
  async put(key, body, type) {
    if (refuse) throw new Error('The photo couldn’t be saved. Try again in a moment.');
    objects.set(key, { body, type });
  },
  async remove(key) {
    objects.delete(key);
  },
  publicUrl: (key) => `https://images.example-r2.com/${key}`,
};

let app: INestApplication;

beforeAll(async () => {
  app = await createTestApp({ providers: [[PHOTO_STORE, fakeStore]] });
});

afterAll(async () => {
  await app.close();
});

async function shop() {
  const owner = await Client.signIn(app);
  await owner.createBusiness();
  await owner.put('/modules/catalog', { enabled: true }).expect(200);
  const product = (await owner.post('/catalog/products', { name: 'Lamp', variants: [{ priceMinor: 100, sku: unique('L') }] }).expect(201)).body;
  return { owner, product };
}

const png = async (background: string) =>
  (await sharp({ create: { width: 300, height: 200, channels: 3, background } }).png().toBuffer()).toString('base64');

describe('photos in Cloudflare R2', () => {
  it('keeps an upload in R2: both copies, a public link, nothing in the database', async () => {
    const { owner, product } = await shop();
    const images = (await owner.post(`/catalog/products/${product.id}/images`, { data: await png('#c33') }).expect(201)).body.images;
    const [img] = images;
    expect(img.url).toMatch(new RegExp(`^https://images\\.example-r2\\.com/${owner.tenantId}/${product.id}/[0-9a-f-]{36}\\.webp$`));
    expect(img.thumbUrl).toBe(img.url.replace('.webp', '-thumb.webp'));
    expect(img.uploaded).toBe(true);
    const key = img.url.replace('https://images.example-r2.com/', '');
    expect(objects.get(key)?.type).toBe('image/webp');
    expect((await sharp(objects.get(key.replace('.webp', '-thumb.webp'))!.body).metadata()).width).toBe(160);
    // Browsers load it from R2; the API has no bytes to serve.
    await owner.get(`/catalog/images/${img.id}`).expect(404);
    const row = (await owner.get(`/catalog/items?search=Lamp`).expect(200)).body.items.find((i: { id: string }) => i.id === product.id);
    expect(row.imageUrl).toBe(img.thumbUrl);
  });

  it('removes the old copies on replace and remove', async () => {
    const { owner, product } = await shop();
    const first = (await owner.post(`/catalog/products/${product.id}/images`, { data: await png('#111') }).expect(201)).body.images[0];
    const oldKey = first.url.replace('https://images.example-r2.com/', '');
    const replaced = (await owner.post(`/catalog/images/${first.id}/replace`, { data: await png('#222') }).expect(200)).body.images[0];
    expect(replaced.position).toBe(0);
    expect(objects.has(oldKey)).toBe(false);
    expect(objects.has(oldKey.replace('.webp', '-thumb.webp'))).toBe(false);
    const newKey = replaced.url.replace('https://images.example-r2.com/', '');
    expect(objects.has(newKey)).toBe(true);
    await owner.delete(`/catalog/images/${replaced.id}`).expect(200);
    expect(objects.has(newKey)).toBe(false);
  });

  it('saves nothing when R2 refuses the upload', async () => {
    const { owner, product } = await shop();
    refuse = true;
    try {
      const res = await owner.post(`/catalog/products/${product.id}/images`, { data: await png('#333') });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(JSON.stringify(res.body)).not.toMatch(/r2\.cloudflarestorage|secret/i);
    } finally {
      refuse = false;
    }
    expect((await owner.get(`/catalog/products/${product.id}/images`).expect(200)).body.images).toEqual([]);
  });

  it('keeps R2 uploads when a hub syncs its photo links', async () => {
    const { owner, product } = await shop();
    await owner.post(`/catalog/products/${product.id}/images`, { data: await png('#444') }).expect(201);
    const key = (await owner.post('/api-keys', { name: 'LT HUB', permissions: ['*'] }).expect(201)).body.key;
    const sku = product.variants[0].sku;
    await request(app.getHttpServer())
      .post('/integrations/products/upsert')
      .set('Authorization', `Bearer ${key}`)
      .send({ products: [{ sku, name: 'Lamp', priceMinor: 100, imageUrls: ['https://lt-hub-images.example.com/1.jpg'] }] })
      .expect(200);
    await request(app.getHttpServer())
      .post('/integrations/products/upsert')
      .set('Authorization', `Bearer ${key}`)
      .send({ products: [{ sku, name: 'Lamp', priceMinor: 100, imageUrls: ['https://lt-hub-images.example.com/2.jpg'] }] })
      .expect(200);
    const images = (await owner.get(`/catalog/products/${product.id}/images`).expect(200)).body.images;
    expect(images.map((i: { uploaded: boolean; url: string }) => [i.uploaded, i.url.startsWith('https://images.example-r2.com/')])).toEqual([
      [false, false],
      [true, true],
    ]);
    expect(images[0].url).toBe('https://lt-hub-images.example.com/2.jpg');
  });
});

describe('R2 settings', () => {
  const base = { DATABASE_URL: 'postgres://u:p@localhost/db' };
  const r2 = {
    R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
    R2_ACCESS_KEY_ID: 'AKIAEXAMPLEEXAMPLE00',
    R2_SECRET_ACCESS_KEY: 'x'.repeat(40),
    R2_BUCKET: 'ample-pos-images',
    R2_PUBLIC_URL: 'https://images.amplepos.net/',
  };
  it('takes all of them or none, with an https public address', () => {
    expect(loadConfig({ ...base, ...r2 }).R2_PUBLIC_URL).toBe('https://images.amplepos.net');
    expect(() => loadConfig({ ...base, R2_BUCKET: 'ample-pos-images' })).toThrow(/or none/);
    expect(() => loadConfig({ ...base, ...r2, R2_PUBLIC_URL: 'http://images.amplepos.net' })).toThrow(/https/);
    expect(loadConfig(base).R2_BUCKET).toBeUndefined();
  });
});
