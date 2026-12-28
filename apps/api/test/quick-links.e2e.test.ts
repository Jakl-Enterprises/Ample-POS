import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, createTestApp } from './helpers';

let app: INestApplication;

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

describe('quick links', () => {
  it('starts with the standard links, saves each person’s own, and only allows pages in their menu', async () => {
    const owner = await Client.signIn(app);
    await owner.createBusiness();
    for (const m of ['catalog', 'pos', 'customers']) await owner.put(`/modules/${m}`, { enabled: true }).expect(200);

    // Nothing chosen yet: the dashboard, making a sale and products.
    expect((await owner.get('/quick-links').expect(200)).body).toEqual({ paths: ['/', '/sales/register', '/catalog'], custom: false });

    await owner.put('/quick-links', { paths: ['/customers', '/', '/sales-history'] }).expect(200);
    expect((await owner.get('/quick-links').expect(200)).body).toEqual({ paths: ['/customers', '/', '/sales-history'], custom: true });

    // Pages outside the menu, made-up pages, repeats and Tasks are refused.
    await owner.put('/quick-links', { paths: ['/platform'] }).expect(400);
    await owner.put('/quick-links', { paths: ['/tasks'] }).expect(400);
    await owner.put('/quick-links', { paths: ['/', '/'] }).expect(400);
    await owner.put('/quick-links', { paths: Array.from({ length: 31 }, (_, i) => `/x${i}`) }).expect(400);

    // Each person has their own; a staff member can't pick a page their role doesn't open.
    const staff = await owner.invite(await Client.signIn(app), 'staff');
    expect((await staff.get('/quick-links').expect(200)).body.custom).toBe(false);
    await staff.put('/quick-links', { paths: ['/audit'] }).expect(400);
    await staff.put('/quick-links', { paths: ['/customers'] }).expect(200);
    expect((await owner.get('/quick-links').expect(200)).body.paths).toEqual(['/customers', '/', '/sales-history']);

    // A tool turned off drops out of the saved links without losing the rest.
    await owner.put('/modules/customers', { enabled: false }).expect(200);
    expect((await owner.get('/quick-links').expect(200)).body.paths).toEqual(['/', '/sales-history']);

    // Back to the standard links.
    await owner.delete('/quick-links').expect(204);
    expect((await owner.get('/quick-links').expect(200)).body.custom).toBe(false);
  });

  it('keeps each business’s links to itself', async () => {
    const person = await Client.signIn(app);
    const first = await person.createBusiness('First');
    await person.put('/modules/catalog', { enabled: true }).expect(200);
    await person.put('/quick-links', { paths: ['/catalog'] }).expect(200);
    const second = await person.createBusiness('Second');
    expect(person.tenantId).toBe(second);
    expect((await person.get('/quick-links').expect(200)).body).toEqual({ paths: ['/'], custom: false });
    person.tenantId = first;
    expect((await person.get('/quick-links').expect(200)).body.paths).toEqual(['/catalog']);
  });
});
