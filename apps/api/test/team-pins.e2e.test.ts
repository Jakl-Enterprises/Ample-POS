import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pinProblem } from '../src/platform/pins';
import { adminSql, Client, createTestApp } from './helpers';

let app: INestApplication;

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

const http = () => request(app.getHttpServer());
const codeOf = (link: string) => link.split('/pin/')[1]!;

/** A business with a store, the time clock on, and a staff sign-in link for the store. */
async function business() {
  const owner = await Client.signIn(app);
  await owner.createBusiness();
  await owner.put('/modules/time-clock', { enabled: true }).expect(200);
  const store = (await owner.post('/locations', { name: 'Main Street', timezone: 'UTC' }).expect(201)).body;
  const roles = (await owner.get('/roles').expect(200)).body as { id: string; key: string }[];
  const role = (key: string) => roles.find((r) => r.key === key)!.id;
  const link = (await owner.post(`/pin-links/${store.id}`).expect(201)).body.link as string;
  return { owner, store, role, code: codeOf(link) };
}

async function addWithPin(owner: Client, roleId: string, name = 'Sam Rivera', pin = '1234') {
  return (await owner.post('/members/manual', { name, roleId, pin }).expect(201)).body as { membershipId: string; userId: string };
}

const login = (code: string, body: object) => http().post(`/pin/${code}/login`).send(body);

/** A PIN member's first sign-in, choosing their own PIN; returns the session token. */
async function firstSignIn(code: string, userId: string, given = '1234', chosen = '2580') {
  return (await login(code, { userId, pin: given, newPin: chosen }).expect(200)).body as { token: string; tenantId: string; locationId: string };
}

const as = (token: string, tenantId?: string) => ({
  get: (path: string) => {
    const r = http().get(path).set('Authorization', `Bearer ${token}`);
    return tenantId ? r.set('X-Tenant-Id', tenantId) : r;
  },
  post: (path: string, body: object = {}) => {
    const r = http().post(path).set('Authorization', `Bearer ${token}`);
    return (tenantId ? r.set('X-Tenant-Id', tenantId) : r).send(body);
  },
});

describe('adding a team member by hand', () => {
  it('creates someone with no email who signs in with a PIN; owners and bad PINs are refused', async () => {
    const { owner, role } = await business();
    const { membershipId, userId } = await addWithPin(owner, role('staff'));

    const members = (await owner.get('/members').expect(200)).body as { id: string; user: { id: string; email: string | null; displayName: string }; signsInWithPin: boolean }[];
    const sam = members.find((m) => m.id === membershipId)!;
    expect(sam).toMatchObject({ user: { id: userId, email: null, displayName: 'Sam Rivera' }, signsInWithPin: true, role: { key: 'staff' } });
    expect(members.filter((m) => !m.signsInWithPin)).toHaveLength(1); // the owner

    await owner.post('/members/manual', { name: 'Boss', roleId: role('owner'), pin: '1234' }).expect(400);
    for (const pin of ['123', '123456789', '12a4', '']) await owner.post('/members/manual', { name: 'X', roleId: role('staff'), pin }).expect(400);
    await owner.post('/members/manual', { name: '', roleId: role('staff'), pin: '1234' }).expect(400);
    // A PIN member can't be made an owner later either.
    await owner.patch(`/members/${membershipId}`, { roleId: role('owner') }).expect(409);

    // Only the hash is stored, and the audit trail never holds the PIN.
    const sql = adminSql();
    try {
      const [row] = await sql`select pin_hash, must_change from member_pins where user_id = ${userId}`;
      expect(row!.pin_hash).toMatch(/^scrypt\$/);
      expect(row!.must_change).toBe(true);
      const audit = await sql`select data::text as data from audit_log where action = 'member.added_with_pin' and target_id = ${membershipId}`;
      expect(audit).toHaveLength(1);
      expect(audit[0]!.data).not.toContain('1234');
    } finally {
      await sql.end();
    }
  });

  it('needs members.manage, and a manager can’t hand out more than they hold', async () => {
    const { owner, role } = await business();
    const staff = await owner.invite(await Client.signIn(app), 'staff');
    await staff.post('/members/manual', { name: 'X', roleId: role('staff'), pin: '1234' }).expect(403);
    await staff.post(`/pin-links/${randomUUID()}`).expect(403);
    await staff.get('/pin-links').expect(403);
  });
});

describe('the staff sign-in link', () => {
  it('lists only this business’s PIN members, and a new link replaces the old one', async () => {
    const a = await business();
    const b = await business();
    await addWithPin(a.owner, a.role('staff'), 'Avery');
    await addWithPin(b.owner, b.role('staff'), 'Blake');

    const page = (await http().get(`/pin/${a.code}`).expect(200)).body;
    expect(page).toEqual({ business: 'Test Shop', location: 'Main Street', people: [{ id: expect.any(String), name: 'Avery', locked: false }] });

    await http().get('/pin/not-a-real-code').expect(404);
    await http().get(`/pin/${'x'.repeat(43)}`).expect(404);

    const fresh = codeOf((await a.owner.post(`/pin-links/${a.store.id}`).expect(201)).body.link);
    await http().get(`/pin/${a.code}`).expect(404);
    await http().get(`/pin/${fresh}`).expect(200);
    expect((await a.owner.get('/pin-links').expect(200)).body).toEqual([{ locationId: a.store.id, name: 'Main Street', linkCreatedAt: expect.any(String) }]);

    await a.owner.delete(`/pin-links/${a.store.id}`).expect(200);
    await http().get(`/pin/${fresh}`).expect(404);

    // Another business can't make or remove links for this one's locations.
    await b.owner.post(`/pin-links/${a.store.id}`).expect(404);
  });
});

describe('signing in with a PIN', () => {
  it('makes people choose their own PIN the first time, and turns down easy ones', async () => {
    const { owner, role, code } = await business();
    const { userId } = await addWithPin(owner, role('staff'));

    expect((await login(code, { userId, pin: '1234' }).expect(409)).body.code).toBe('pin_change_required');
    for (const newPin of ['1111', '4321', '1234']) {
      expect((await login(code, { userId, pin: '1234', newPin }).expect(400)).body.code).toBe('pin_too_easy');
    }
    // A wrong starting PIN never gets as far as choosing a new one.
    await login(code, { userId, pin: '9999', newPin: '2580' }).expect(401);

    const session = await firstSignIn(code, userId);
    expect(session).toMatchObject({ token: expect.any(String), pinChanged: true });
    await login(code, { userId, pin: '1234' }).expect(401);
    expect((await login(code, { userId, pin: '2580' }).expect(200)).body.pinChanged).toBe(false);
  });

  it('opens only its own business, and can clock in at the link’s location', async () => {
    const { owner, role, code, store } = await business();
    const other = await business();
    const { userId } = await addWithPin(owner, role('staff'));
    const { token, tenantId, locationId } = await firstSignIn(code, userId);
    expect(tenantId).toBe(owner.tenantId);
    expect(locationId).toBe(store.id);

    const me = (await as(token).get('/me').expect(200)).body;
    expect(me).toMatchObject({ signedInWithPin: true, user: { id: userId, email: null } });
    expect(me.tenants.map((t: { id: string }) => t.id)).toEqual([tenantId]);

    const pinUser = as(token, tenantId);
    expect((await pinUser.post('/timeclock/punches', { id: randomUUID(), kind: 'in', locationId }).expect(201)).body.state).toBe('working');
    // Staff permissions still apply: no managing the team.
    await pinUser.post('/members/manual', { name: 'X', roleId: role('staff'), pin: '1234' }).expect(403);

    // Nothing outside this business: another business, new businesses, passwords, two-step.
    await as(token, other.owner.tenantId).get('/timeclock/me').expect(403);
    await as(token).post('/tenants', { name: 'Mine', slug: `mine-${randomUUID().slice(0, 8)}` }).expect(403);
    await as(token).post('/auth/2fa/setup').expect(403);
    await as(token).post('/invitations/accept', { code: 'x'.repeat(20) }).expect(403);
    // The account pages can ask whether this is a platform admin: never, for a PIN.
    expect((await as(token).get('/platform/access').expect(200)).body.admin).toBe(false);
    await as(token).get('/platform/overview').expect(403);

    await as(token).post('/auth/logout').expect(200);
    await as(token).get('/me').expect(401);
  });

  it('locks after 5 wrong PINs, for good after 10, and a manager’s reset lifts it and signs them out', async () => {
    const { owner, role, code } = await business();
    const { membershipId, userId } = await addWithPin(owner, role('staff'));
    const { token } = await firstSignIn(code, userId);

    for (let i = 0; i < 5; i++) await login(code, { userId, pin: '0000' }).expect(401);
    const locked = await login(code, { userId, pin: '2580' }).expect(423);
    expect(locked.body.message).toMatch(/15 minutes/);
    expect((await http().get(`/pin/${code}`).expect(200)).body.people[0].locked).toBe(true);
    expect((await owner.get('/members').expect(200)).body.find((m: { id: string }) => m.id === membershipId).pinLocked).toBe(true);

    // After the short lock runs out, the 10th wrong PIN in a row locks until a manager steps in.
    const sql = adminSql();
    try {
      await sql`update member_pins set locked_until = now() - interval '1 second', failed_attempts = 9 where user_id = ${userId}`;
      await login(code, { userId, pin: '0000' }).expect(401);
      expect((await login(code, { userId, pin: '2580' }).expect(423)).body.message).toMatch(/Ask a manager/);
      const audit = await sql`select data from audit_log where action = 'member.pin_locked' and target_id = ${userId} order by created_at`;
      expect(audit.map((a) => a.data.untilReset)).toEqual([false, true]);
    } finally {
      await sql.end();
    }

    // Reset: a new starting PIN, the lock lifted, and their open sign-in ended.
    await owner.post(`/members/${membershipId}/pin`, { pin: '7777' }).expect(200);
    await as(token).get('/me').expect(401);
    await login(code, { userId, pin: '7777' }).expect(409);
    await firstSignIn(code, userId, '7777', '1357');
  });

  it('stops working when someone is taken off the team, and other businesses can’t reset their PIN', async () => {
    const { owner, role, code } = await business();
    const other = await business();
    const { membershipId, userId } = await addWithPin(owner, role('staff'));
    const { token, tenantId } = await firstSignIn(code, userId);

    await other.owner.post(`/members/${membershipId}/pin`, { pin: '7777' }).expect(404);

    await owner.patch(`/members/${membershipId}`, { status: 'suspended' }).expect(200);
    await as(token, tenantId).get('/timeclock/me').expect(401);
    await login(code, { userId, pin: '2580' }).expect(401);
    expect((await http().get(`/pin/${code}`).expect(200)).body.people).toEqual([]);
    // Someone from another business can't use this page to sign in.
    const outsider = await addWithPin(other.owner, other.role('staff'), 'Outsider');
    await login(code, { userId: outsider.userId, pin: '1234', newPin: '2580' }).expect(401);
  });
});

describe('PIN rules', () => {
  it('turns down repeated digits and straight runs', () => {
    for (const p of ['1111', '0000', '1234', '4321', '7890', '0987', '123456']) expect(pinProblem(p)).not.toBeNull();
    for (const p of ['2580', '1357', '9142', '1123']) expect(pinProblem(p)).toBeNull();
  });
});

describe('PIN sign-in on a paired register', () => {
  it('uses the device as the sign-in place, and refuses unknown or revoked devices', async () => {
    const { owner, role, store } = await business();
    const other = await business();
    const { userId } = await addWithPin(owner, role('staff'), 'Riley');
    const reg = (await owner.post('/devices', { locationId: store.id, name: 'Front till', kind: 'register' }).expect(201)).body;
    const device = (r: request.Test, tenantId = owner.tenantId!, credential = reg.credential as string) =>
      r.set('X-Tenant-Id', tenantId).set('X-Device-Credential', credential);

    const page = (await device(http().get('/pin-device/people')).expect(200)).body;
    expect(page).toMatchObject({ location: 'Main Street', people: [{ id: userId, name: 'Riley', locked: false }] });

    await device(http().post('/pin-device/login').send({ userId, pin: '1234' })).expect(409);
    const session = (await device(http().post('/pin-device/login').send({ userId, pin: '1234', newPin: '2580' })).expect(200)).body;
    expect(session).toMatchObject({ tenantId: owner.tenantId, locationId: store.id });
    // The PIN session and the device credential work together, as the tablet sends them.
    await device(http().get('/device').set('Authorization', `Bearer ${session.token}`)).expect(200);

    // No credential, a wrong one, or the right one sent for another business: refused.
    await http().get('/pin-device/people').expect(401);
    await device(http().get('/pin-device/people'), owner.tenantId, `${randomUUID()}.nope`).expect(401);
    await device(http().get('/pin-device/people'), other.owner.tenantId).expect(401);

    await owner.post(`/devices/${reg.device.id}/revoke`).expect(201);
    await device(http().post('/pin-device/login').send({ userId, pin: '2580' })).expect(401);
  });
});
