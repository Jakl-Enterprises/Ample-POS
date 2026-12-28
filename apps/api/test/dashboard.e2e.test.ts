import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PageVisitsJobs } from '../src/platform/page-visits.jobs';
import { adminSql, Client, createTestApp, unique } from './helpers';

let app: INestApplication;

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

/** Two stores; the mug's reorder point is 20 at Main St, where 10 are in stock; a staff member. */
async function business() {
  const owner = await Client.signIn(app);
  const tenantId = await owner.createBusiness();
  for (const m of ['catalog', 'inventory', 'pos', 'time-clock', 'scheduling', 'purchasing']) await owner.put(`/modules/${m}`, { enabled: true }).expect(200);
  const main = (await owner.post('/locations', { name: 'Main St', timezone: 'UTC' }).expect(201)).body;
  const north = (await owner.post('/locations', { name: 'North', timezone: 'UTC' }).expect(201)).body;
  const mug = (await owner.post('/catalog/products', { name: 'Mug', variants: [{ priceMinor: 1000, sku: unique('MUG') }] }).expect(201)).body.variants[0];
  await owner.post('/inventory/receipts', { locationId: main.id, lines: [{ variantId: mug.id, quantity: 10 }] }).expect(201);
  await owner.put(`/catalog/variants/${mug.id}/reorder-points`, { points: [{ locationId: main.id, reorderPoint: 20 }] }).expect(200);
  const staff = await owner.invite(await Client.signIn(app), 'staff');
  return { owner, staff, tenantId, main, north, mug };
}

async function sellAndPay(client: Client, locationId: string, variantId: string) {
  const register = (await client.post('/registers/sessions', { locationId, openingFloatMinor: 0 }).expect(201)).body;
  const sale = (await client.post('/sales', { id: randomUUID(), registerSessionId: register.id, lines: [{ variantId, quantity: 1 }] }).expect(201)).body;
  await client.post(`/sales/${sale.id}/payments`, { id: randomUUID(), method: 'cash', tenderedMinor: 5000 }).expect(201);
  return sale;
}

describe('dashboard', () => {
  it('shows each card only to people who may see it, for every store or one', async () => {
    const { owner, staff, main, north, mug } = await business();
    await sellAndPay(owner, main.id, mug.id);
    await staff.post('/timeclock/punches', { id: randomUUID(), kind: 'in', locationId: north.id }).expect(201);
    const supplier = (await owner.post('/suppliers', { name: unique('Supplier') }).expect(201)).body;
    const po = (await owner.post('/purchase-orders', { supplierId: supplier.id, locationId: main.id, expectedOn: '2026-01-02', lines: [{ variantId: mug.id, quantity: 5, unitCostMinor: 400 }] }).expect(201)).body;
    await owner.post(`/purchase-orders/${po.id}/order`, {}).expect(200);

    const all = (await owner.get('/dashboard/summary').expect(200)).body;
    expect(all.sales.count).toBe(1);
    expect(all.sales.netMinor).toBeGreaterThanOrEqual(1000);
    expect(all).toMatchObject({ lowStock: { count: 1 }, staff: { clockedIn: 1, scheduled: 0 }, receiving: { open: 1, overdue: 1, arrivingToday: 0 } });

    // One store: North had no sales and no low stock, but the staff member is clocked in there.
    expect((await owner.get(`/dashboard/summary?locationId=${north.id}`).expect(200)).body).toMatchObject({
      sales: { count: 0, netMinor: 0 },
      lowStock: { count: 0 },
      staff: { clockedIn: 1 },
      receiving: { open: 0 },
    });

    // Staff can't read reports, stock levels across the team, or receive orders by default: only what their role allows.
    const theirs = (await staff.get('/dashboard/summary').expect(200)).body;
    expect(theirs.sales).toBeUndefined();
    expect(theirs.staff?.clockedIn).toBeUndefined();
    await owner.get('/dashboard/summary?locationId=nope').expect(400);
  });

  it('shows managers the whole business and everyone else only their own activity', async () => {
    const { owner, staff, main, north, mug } = await business();
    const mine = await sellAndPay(owner, main.id, mug.id);
    const theirs = await sellAndPay(staff, north.id, mug.id); // a register per store on this plan

    const business_ = (await owner.get('/dashboard/activity').expect(200)).body;
    expect(business_.scope).toBe('business');
    const sales = business_.entries.filter((e: { kind: string }) => e.kind === 'sale');
    expect(sales.map((e: { href: string }) => e.href).sort()).toEqual([`/sales/${mine.id}`, `/sales/${theirs.id}`].sort());
    expect(business_.entries.some((e: { kind: string; text: string }) => e.kind === 'change' && e.text.startsWith('Location added'))).toBe(true);
    // Newest first.
    const times = business_.entries.map((e: { at: string }) => e.at);
    expect([...times].sort().reverse()).toEqual(times);

    const own = (await staff.get('/dashboard/activity').expect(200)).body;
    expect(own.scope).toBe('mine');
    expect(own.entries.filter((e: { kind: string }) => e.kind === 'sale').map((e: { href: string }) => e.href)).toEqual([`/sales/${theirs.id}`]);
    expect(own.entries.every((e: { text: string }) => !e.text.startsWith('Location added'))).toBe(true);
  });
});

describe('quick actions by use', () => {
  it('counts the pages each person opens and ranks them, for 30 days', async () => {
    const { owner, staff, tenantId } = await business();
    const visit = (c: Client, path: string) => c.post('/quick-links/visits', { path }).expect(204);
    for (const p of ['/catalog', '/catalog/123', '/inventory', '/catalog']) await visit(owner, p);
    await visit(owner, '/inventory/counts/abc');
    // The dashboard, pages outside the menu and made-up pages aren't counted.
    for (const p of ['/', '/platform', '/nothing-here']) await visit(owner, p);
    await owner.post('/quick-links/visits', { path: 'https://evil.example' }).expect(400);
    await staff.post('/quick-links/visits', { path: '/audit' }).expect(204);

    expect((await owner.get('/quick-links/ranked').expect(200)).body.pages).toEqual([
      { path: '/catalog', visits: 3 },
      { path: '/inventory', visits: 1 },
      { path: '/inventory/counts', visits: 1 },
    ]);
    expect((await staff.get('/quick-links/ranked').expect(200)).body.pages).toEqual([]);

    // Counts older than 30 days don't rank, and the daily cleanup deletes them.
    const sql = adminSql();
    try {
      await sql`insert into member_page_visits (tenant_id, user_id, path, day, visits)
        select tenant_id, user_id, '/customers', current_date - 31, 50 from member_page_visits where tenant_id = ${tenantId} limit 1`;
      expect((await owner.get('/quick-links/ranked').expect(200)).body.pages.map((p: { path: string }) => p.path)).not.toContain('/customers');
      expect(await app.get(PageVisitsJobs).prune()).toBeGreaterThanOrEqual(1);
      expect((await sql`select count(*)::int as n from member_page_visits where tenant_id = ${tenantId} and day < current_date - 30`)[0]!.n).toBe(0);
    } finally {
      await sql.end();
    }

    // A tool turned off drops out of the ranking.
    await owner.put('/modules/purchasing', { enabled: false }).expect(200);
    await owner.put('/modules/inventory', { enabled: false }).expect(200);
    expect((await owner.get('/quick-links/ranked').expect(200)).body.pages.map((p: { path: string }) => p.path)).toEqual(['/catalog']);
  });
});
