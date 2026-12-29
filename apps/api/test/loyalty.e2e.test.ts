import { randomUUID } from 'node:crypto';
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

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** The program on: $20 of spending earns $5 off, usable right away, expiring after 60 days. */
const settings = {
  enabled: true,
  thresholdMinor: 2000,
  rewardKind: 'amount',
  rewardAmountMinor: 500,
  rewardPercentBps: 1000,
  expiryDays: 60,
  trackingStartsOn: day(-2),
  trackingEndsOn: null as string | null,
  overflow: 'carry',
  autoEnroll: false,
  promptEnroll: true,
  notifyEarned: true,
  holdDays: 0,
};

/** A cafe with lattes at $5.00 and 10% tax, an open register, and the rewards program on. */
async function cafe(overrides: Partial<typeof settings> = {}, modules = ['catalog', 'pos', 'customers', 'loyalty']) {
  const owner = await Client.signIn(app);
  await owner.createBusiness('Corner Cafe');
  for (const m of modules) await owner.put(`/modules/${m}`, { enabled: true }).expect(200);
  await owner.put('/rewards/settings', { ...settings, ...overrides }).expect(200);
  const location = (await owner.post('/locations', { name: 'Main St', timezone: 'America/Chicago', taxRateBps: 1000 }).expect(201)).body;
  const latte = (await owner.post('/catalog/products', { name: 'Latte', variants: [{ priceMinor: 500, sku: unique('L'), trackInventory: false }] }).expect(201)).body.variants[0];
  const register = (await owner.post('/registers/sessions', { locationId: location.id, openingFloatMinor: 0 }).expect(201)).body;
  const ring = async (customerId: string | null, quantity = 2) =>
    (await owner.post('/sales', { id: randomUUID(), registerSessionId: register.id, lines: [{ variantId: latte.id, quantity }], customerId }).expect(201)).body;
  const pay = async (sale: { id: string; dueMinor: number }) =>
    (await owner.post(`/sales/${sale.id}/payments`, { id: randomUUID(), method: 'cash', tenderedMinor: sale.dueMinor }).expect(201)).body.sale;
  const customer = async (name: string, join = true) => {
    const id = (await owner.post('/customers', { name, phone: `555${Math.floor(Math.random() * 1e7)}` }).expect(201)).body.id as string;
    if (join) await owner.post('/rewards/members', { customerId: id }).expect(200);
    return id;
  };
  const rewards = async (id: string) => (await owner.get(`/rewards/customers/${id}`).expect(200)).body;
  return { owner, register, latte, ring, pay, customer, rewards };
}

describe('rewards program', () => {
  it('needs Customers; settings start off with $100 for $5; only managers change them', async () => {
    const owner = await Client.signIn(app);
    await owner.createBusiness();
    for (const m of ['catalog', 'pos']) await owner.put(`/modules/${m}`, { enabled: true }).expect(200);
    await owner.put('/modules/loyalty', { enabled: true }).expect(409);
    await owner.put('/modules/customers', { enabled: true }).expect(200);
    await owner.get('/rewards/settings').expect(403); // the tool is off
    await owner.put('/modules/loyalty', { enabled: true }).expect(200);
    expect((await owner.get('/rewards/settings').expect(200)).body).toMatchObject({
      enabled: false,
      thresholdMinor: 10000,
      rewardKind: 'amount',
      rewardAmountMinor: 500,
      expiryDays: 60,
      trackingEndsOn: null,
      overflow: 'carry',
      autoEnroll: false,
      promptEnroll: true,
      notifyEarned: true,
      holdDays: 1,
    });
    await owner.put('/rewards/settings', { ...settings, thresholdMinor: 0 }).expect(400);
    await owner.put('/rewards/settings', { ...settings, rewardKind: 'percent', rewardPercentBps: 10_001 }).expect(400);
    await owner.put('/rewards/settings', { ...settings, trackingEndsOn: day(-5) }).expect(400); // ends before it starts
    await owner.put('/rewards/settings', { ...settings, overflow: 'sometimes' }).expect(400);
    await owner.put('/rewards/settings', { ...settings, tenantId: randomUUID() }).expect(400); // unknown fields are refused
    expect((await owner.put('/rewards/settings', { ...settings, expiryDays: null, overflow: 'reset' }).expect(200)).body).toMatchObject({ expiryDays: null, overflow: 'reset' });
    const staff = await owner.invite(await Client.signIn(app), 'staff');
    await staff.get('/rewards/settings').expect(200);
    await staff.put('/rewards/settings', settings).expect(403);
    await staff.get('/rewards/overview').expect(403);
    await staff.get('/rewards/members').expect(403);
    await staff.get('/rewards/redemptions').expect(403);
  });

  it('members build up spending before tax and earn a reward at the threshold', async () => {
    const { owner, ring, pay, customer, rewards } = await cafe();
    const ana = await customer('Ana');
    const first = await pay(await ring(ana)); // $10.00 before tax
    expect(first.rewards).toMatchObject({ member: true, progressMinor: 1000, thresholdMinor: 2000, earned: [], openRewards: [] });
    const second = await pay(await ring(ana)); // $20.00: one reward, back to $0
    expect(second.rewards.progressMinor).toBe(0);
    expect(second.rewards.earned).toEqual([expect.objectContaining({ kind: 'amount', amountMinor: 500, source: 'earned', status: 'open', usable: true })]);
    const expires = new Date(second.rewards.earned[0].expiresAt).getTime() - new Date(second.rewards.earned[0].issuedAt).getTime();
    expect(Math.round(expires / 86_400_000)).toBe(60);
    expect((await rewards(ana)).rewards).toHaveLength(1);
    // The receipt tells them.
    const receipt = (await owner.get(`/sales/${second.id}/receipt`).expect(200)).body;
    expect(receipt.rewards).toEqual({ earned: ['$5.00 off'], awayMinor: 2000 });

    // Someone who isn't a member earns nothing, and the register is told to ask them.
    const ben = await customer('Ben', false);
    const sale = await pay(await ring(ben, 10));
    expect(sale.rewards).toMatchObject({ member: false, promptEnroll: true, earned: [] });
    expect((await rewards(ben)).member).toBeNull();
    // Joining now doesn't count what they bought before.
    await owner.post('/rewards/members', { customerId: ben }).expect(200);
    expect((await rewards(ben)).member).toMatchObject({ progressMinor: 0 });
  });

  it('handles spending past the threshold the way the business chose', async () => {
    // $55.00 of lattes on a $20 threshold.
    for (const [overflow, count, progress] of [
      ['carry', 2, 1500],
      ['one_carry', 1, 3500],
      ['reset', 1, 0],
    ] as const) {
      const { ring, pay, customer } = await cafe({ overflow });
      const ana = await customer('Ana');
      const sale = await pay(await ring(ana, 11));
      expect(sale.rewards.earned, overflow).toHaveLength(count);
      expect(sale.rewards.progressMinor, overflow).toBe(progress);
    }
  });

  it('a refund takes progress back, even below zero; rewards already earned stay', async () => {
    const { owner, register, ring, pay, customer, rewards } = await cafe();
    const ana = await customer('Ana');
    const sale = await pay(await ring(ana, 4)); // $20.00: earns one
    const refunded = (
      await owner
        .post(`/sales/${sale.id}/refunds`, { id: randomUUID(), lines: [{ saleLineId: sale.lines[0].id, quantity: 2 }], restock: false, registerSessionId: register.id })
        .expect(201)
    ).body;
    expect(refunded.rewards.progressMinor).toBe(-1000);
    const r = await rewards(ana);
    expect(r.rewards).toHaveLength(1);
    expect(r.rewards[0].status).toBe('open');
  });

  it('the cashier puts a whole reward on a sale; it can be taken off again until paid', async () => {
    const { owner, ring, pay, customer, rewards } = await cafe();
    const ana = await customer('Ana');
    await pay(await ring(ana, 4)); // earns $5 off
    const sale = await ring(ana, 2); // $10.00 + $1.00 tax
    expect(sale.rewards.openRewards).toHaveLength(1);
    const rewardId = sale.rewards.openRewards[0].id;
    const applied = (await owner.post(`/sales/${sale.id}/reward`, { rewardId }).expect(200)).body;
    expect(applied).toMatchObject({ rewardMinor: 500, rewardId, taxMinor: 50, totalMinor: 550 });
    expect(applied.rewards.openRewards).toHaveLength(0);
    await owner.post(`/sales/${sale.id}/reward`, {}).expect(409); // one per sale
    // Taken off: the price and the reward are back.
    const removed = (await owner.delete(`/sales/${sale.id}/reward`).expect(200)).body;
    expect(removed).toMatchObject({ rewardMinor: 0, rewardId: null, totalMinor: 1100 });
    expect(removed.rewards.openRewards).toHaveLength(1);
    // Without a rewardId (older register apps), the oldest usable reward is used.
    const again = (await owner.post(`/sales/${sale.id}/reward`, {}).expect(200)).body;
    expect(again.rewardId).toBe(rewardId);
    // The customer can't change while a reward is on the sale.
    const ben = await customer('Ben');
    await owner.post(`/sales/${sale.id}/customer`, { customerId: ben }).expect(409);
    const paid = await pay(again);
    await owner.delete(`/sales/${sale.id}/reward`).expect(409);
    expect((await rewards(ana)).rewards.find((r: { id: string }) => r.id === rewardId)).toMatchObject({
      status: 'redeemed',
      redeemedSaleId: paid.id,
      redeemedMinor: 500,
    });
    // Another customer's reward can't be used.
    const benSale = await ring(ben, 2);
    await owner.post(`/sales/${benSale.id}/reward`, { rewardId }).expect(409);
  });

  it('takes no more than the items come to, and a sale it covers completes', async () => {
    const { owner, ring, customer } = await cafe({ rewardAmountMinor: 800 });
    const ana = await customer('Ana');
    await owner.post(`/rewards/customers/${ana}/rewards`, { amountMinor: 800, note: 'Sorry about the wait' }).expect(201);
    const sale = await ring(ana, 1); // $5.00
    const applied = (await owner.post(`/sales/${sale.id}/reward`, {}).expect(200)).body;
    expect(applied).toMatchObject({ rewardMinor: 500, totalMinor: 0, status: 'completed' });
  });

  it('a percent reward takes that share of the sale it is used on', async () => {
    const { owner, ring, pay, customer } = await cafe({ rewardKind: 'percent', rewardPercentBps: 2500 });
    const ana = await customer('Ana');
    await pay(await ring(ana, 4));
    const sale = await ring(ana, 3); // $15.00
    const applied = (await owner.post(`/sales/${sale.id}/reward`, {}).expect(200)).body;
    expect(applied).toMatchObject({ rewardMinor: 375, totalMinor: Math.round(1125 * 1.1) });
  });

  it('holds a new reward for the days set before it can be used', async () => {
    const { owner, ring, pay, customer } = await cafe({ holdDays: 1 });
    const ana = await customer('Ana');
    const earned = await pay(await ring(ana, 4));
    expect(earned.rewards.earned[0].usable).toBe(false);
    const sale = await ring(ana, 2);
    expect(sale.rewards.openRewards[0]).toMatchObject({ usable: false });
    await owner.post(`/sales/${sale.id}/reward`, {}).expect(409);
  });

  it('a reward on an unpaid sale can still come off after the program is turned off', async () => {
    const { owner, ring, pay, customer, rewards } = await cafe();
    const ana = await customer('Ana');
    await pay(await ring(ana, 4));
    const sale = await ring(ana, 2);
    await owner.post(`/sales/${sale.id}/reward`, {}).expect(200);
    await owner.put('/rewards/settings', { ...settings, enabled: false }).expect(200);
    expect((await owner.delete(`/sales/${sale.id}/reward`).expect(200)).body.rewardMinor).toBe(0);
    expect((await rewards(ana)).rewards[0].status).toBe('open');
  });

  it('a voided sale gives its reward back', async () => {
    const { owner, ring, pay, customer, rewards } = await cafe();
    const ana = await customer('Ana');
    await pay(await ring(ana, 4));
    const sale = await ring(ana, 2);
    await owner.post(`/sales/${sale.id}/reward`, {}).expect(200);
    await owner.post(`/sales/${sale.id}/void`, {}).expect(201);
    expect((await rewards(ana)).rewards[0]).toMatchObject({ status: 'open', redeemedSaleId: null });
  });

  it('counts only purchases inside the tracking period, and nothing while the program is off', async () => {
    const later = await cafe({ trackingStartsOn: day(3) });
    const ana = await later.customer('Ana');
    expect((await later.pay(await later.ring(ana, 10))).rewards).toMatchObject({ progressMinor: 0, earned: [] });

    const ended = await cafe({ trackingStartsOn: day(-10), trackingEndsOn: day(-3) });
    const ben = await ended.customer('Ben');
    expect((await ended.pay(await ended.ring(ben, 10))).rewards.progressMinor).toBe(0);

    const off = await cafe();
    const cy = await off.customer('Cy');
    const kept = await off.pay(await off.ring(cy, 3)); // $15.00 while on
    await off.owner.put('/rewards/settings', { ...settings, enabled: false }).expect(200);
    const sale = await off.ring(cy, 4);
    expect(sale.rewards).toMatchObject({ programOn: false, promptEnroll: false, openRewards: [] });
    await off.owner.post(`/sales/${sale.id}/reward`, {}).expect(403);
    await off.pay(sale);
    // Turned back on: progress and settings were kept, and the sale made while off didn't count.
    await off.owner.put('/rewards/settings', settings).expect(200);
    expect((await off.rewards(cy)).member.progressMinor).toBe(kept.rewards.progressMinor);
  });

  it('can enroll every customer automatically', async () => {
    const { ring, pay, customer } = await cafe({ autoEnroll: true });
    const ana = await customer('Ana', false);
    const sale = await pay(await ring(ana, 4));
    expect(sale.rewards).toMatchObject({ member: true, promptEnroll: false });
    expect(sale.rewards.earned).toHaveLength(1);
  });

  it('managers issue and void rewards with a reason; cashiers can only enroll', async () => {
    const { owner, customer, rewards } = await cafe();
    const ana = await customer('Ana');
    await owner.post(`/rewards/customers/${ana}/rewards`, { amountMinor: 300, note: '' }).expect(400);
    const issued = (await owner.post(`/rewards/customers/${ana}/rewards`, { amountMinor: 300, note: 'Birthday' }).expect(201)).body;
    expect(issued.rewards[0]).toMatchObject({ source: 'manual', amountMinor: 300, note: 'Birthday', usable: true, expiresAt: null });
    const id = issued.rewards[0].id;
    await owner.post(`/rewards/${id}/void`, {}).expect(400);
    expect((await owner.post(`/rewards/${id}/void`, { note: 'Given by mistake' }).expect(200)).body.rewards[0].status).toBe('void');
    await owner.post(`/rewards/${id}/void`, { note: 'Again' }).expect(400);

    const staff = await owner.invite(await Client.signIn(app), 'staff');
    const ben = (await staff.post('/customers', { name: 'Ben' }).expect(201)).body.id;
    await staff.post('/rewards/members', { customerId: ben }).expect(200);
    await staff.post(`/rewards/customers/${ben}/rewards`, { amountMinor: 300, note: 'x' }).expect(403);
    await staff.delete(`/rewards/members/${ben}`).expect(403);
    await owner.delete(`/rewards/members/${ben}`).expect(200);
    expect((await rewards(ben)).member).toBeNull();
  });

  it('shows the overview, members and redemption history', async () => {
    const { owner, ring, pay, customer } = await cafe();
    const ana = await customer('Ana Lopez');
    await customer('Ben Ng');
    await pay(await ring(ana, 8)); // two rewards
    const sale = await ring(ana, 2);
    await owner.post(`/sales/${sale.id}/reward`, {}).expect(200);
    await pay(sale);

    const overview = (await owner.get('/rewards/overview').expect(200)).body;
    expect(overview).toMatchObject({ redeemedMinor: 500, earnedMinor: 1000, openRewards: 1, members: 2 });
    expect(overview.top).toEqual([expect.objectContaining({ customerId: ana, name: 'Ana Lopez', redeemedMinor: 500, redemptions: 1 })]);

    const members = (await owner.get('/rewards/members?search=lop').expect(200)).body;
    expect(members.members).toEqual([expect.objectContaining({ customerId: ana, openRewards: 1, redeemedMinor: 500, progressMinor: 500 })]);
    expect((await owner.get('/rewards/members?search=100%25').expect(200)).body.members).toEqual([]);

    const all = (await owner.get('/rewards/redemptions').expect(200)).body;
    expect(all).toMatchObject({ count: 1, totalMinor: 500 });
    expect(all.redemptions[0]).toMatchObject({ customerId: ana, redeemedMinor: 500, saleId: sale.id });
    expect((await owner.get('/rewards/redemptions?search=ben').expect(200)).body).toMatchObject({ count: 0, totalMinor: 0 });
    expect((await owner.get(`/rewards/redemptions?from=${day(2)}`).expect(200)).body.count).toBe(0);
    expect((await owner.get(`/rewards/redemptions?from=${day(-2)}&to=${day(2)}`).expect(200)).body.count).toBe(1);
    await owner.get('/rewards/redemptions?from=yesterday').expect(400);
  });

  it('keeps each business’s rewards to itself', async () => {
    const a = await cafe();
    const b = await cafe();
    const ana = await a.customer('Ana');
    const issued = (await a.owner.post(`/rewards/customers/${ana}/rewards`, { amountMinor: 300, note: 'Hi' }).expect(201)).body;
    await b.owner.get(`/rewards/customers/${ana}`).expect(404);
    await b.owner.post('/rewards/members', { customerId: ana }).expect(404);
    await b.owner.post(`/rewards/${issued.rewards[0].id}/void`, { note: 'x' }).expect(404);
    await b.owner.post(`/rewards/customers/${ana}/rewards`, { amountMinor: 300, note: 'x' }).expect(404);
    expect((await b.owner.get('/rewards/overview').expect(200)).body).toMatchObject({ members: 0, openRewards: 0 });
    // B's sale can't use A's reward.
    const bob = await b.customer('Bob');
    const sale = await b.ring(bob, 2);
    await b.owner.post(`/sales/${sale.id}/reward`, { rewardId: issued.rewards[0].id }).expect(409);
  });
});
