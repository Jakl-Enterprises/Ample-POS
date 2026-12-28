import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  Injectable,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { schema } from '@pos/db';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { z } from 'zod';
import { assertCanDelegate } from '../core/access';
import { newToken, sha256 } from '../core/auth.service';
import { APP_CONFIG, type AppConfig } from '../core/config';
import { Db } from '../core/database';
import { Public, RequirePermission } from '../core/decorators';
import { Events } from '../core/events';
import { verifyDeviceCredential } from '../core/device-auth';
import { DUMMY_HASH, hashPassword, verifyPassword } from '../core/passwords';
import { RateLimiter } from '../core/rate-limit';
import { currentTenant, currentUserId } from '../core/request-context';
import { runAsSystem } from '../core/system-context';
import { ZodPipe } from '../core/zod';
import { PIN_HARD_LOCK_AFTER, PIN_PATTERN, PIN_SESSION_HOURS, PIN_SHORT_LOCK_AFTER, PIN_SHORT_LOCK_MS, pinProblem } from './pins';

const pin = z.string().regex(PIN_PATTERN, 'Use 4 to 8 digits');
const addBody = z.object({
  name: z.string().trim().min(1, 'Enter their name').max(100),
  roleId: z.string().uuid('Choose a role'),
  pin,
});
const pinBody = z.object({ pin });
const loginBody = z.object({ userId: z.string().uuid(), pin, newPin: pin.optional() });
/** Link codes are 32 random bytes, base64url: 43 characters. */
const LINK_CODE = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WINDOW = 15 * 60_000;
/** Never: the database stores this for a lock only a manager can lift. */
const FOREVER = new Date('9999-12-31T00:00:00Z');

/** Team members added by hand, their PINs, and each location's staff sign-in link. */
@Controller()
export class TeamPinController {
  constructor(
    private readonly db: Db,
    private readonly events: Events,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Adds someone with no email: they sign in by picking their name and typing a PIN. */
  @RequirePermission('members.manage')
  @Post('members/manual')
  async add(@Body(new ZodPipe(addBody)) body: z.infer<typeof addBody>) {
    const tx = this.db.tx;
    const [role] = await tx.select().from(schema.roles).where(eq(schema.roles.id, body.roleId));
    if (!role) throw new NotFoundException('Role not found');
    // Owner powers stay behind an email and password.
    if (role.key === 'owner') throw new BadRequestException('People who sign in with a PIN can’t be owners. Invite an owner by email instead.');
    assertCanDelegate(role.permissions);

    const [created] = await tx.execute<{ id: string }>(sql`select app_create_pin_user(${body.name}) as id`);
    const userId = created!.id;
    const { tenantId } = currentTenant();
    const [membership] = await tx.insert(schema.memberships).values({ tenantId, userId, roleId: role.id }).returning({ id: schema.memberships.id });
    await tx.insert(schema.memberPins).values({ tenantId, userId, pinHash: await hashPassword(body.pin), mustChange: true });
    // The PIN itself is never logged.
    await this.events.audit('member.added_with_pin', { type: 'membership', id: membership!.id }, { name: body.name, roleId: role.id });
    return { membershipId: membership!.id, userId };
  }

  /** A new starting PIN (they choose their own at next sign-in). Lifts any lock and signs them out. */
  @RequirePermission('members.manage')
  @Post('members/:id/pin')
  @HttpCode(200)
  async resetPin(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(pinBody)) body: z.infer<typeof pinBody>) {
    const tx = this.db.tx;
    const [member] = await tx
      .select({ userId: schema.memberships.userId, permissions: schema.roles.permissions })
      .from(schema.memberships)
      .innerJoin(schema.roles, eq(schema.roles.id, schema.memberships.roleId))
      .innerJoin(schema.memberPins, eq(schema.memberPins.userId, schema.memberships.userId))
      .where(eq(schema.memberships.id, id));
    if (!member) throw new NotFoundException('This person doesn’t sign in with a PIN');
    assertCanDelegate(member.permissions);
    await tx
      .update(schema.memberPins)
      .set({ pinHash: await hashPassword(body.pin), mustChange: true, failedAttempts: 0, lockedUntil: null, updatedAt: new Date() })
      .where(eq(schema.memberPins.userId, member.userId));
    await tx.execute(sql`select app_end_tenant_sessions(${member.userId}::uuid)`);
    await this.events.audit('member.pin_reset', { type: 'membership', id });
    return { ok: true };
  }

  /** Which locations have a staff sign-in link (the links themselves are shown only once). */
  @RequirePermission('members.manage')
  @Get('pin-links')
  async links() {
    const rows = await this.db.tx
      .select({ locationId: schema.locations.id, name: schema.locations.name, createdAt: schema.pinSigninLinks.createdAt })
      .from(schema.locations)
      .leftJoin(schema.pinSigninLinks, eq(schema.pinSigninLinks.locationId, schema.locations.id))
      .where(isNull(schema.locations.archivedAt))
      .orderBy(asc(schema.locations.name));
    return rows.map((r) => ({ locationId: r.locationId, name: r.name, linkCreatedAt: r.createdAt }));
  }

  /** A new staff sign-in link for a location. Any older link for it stops working. */
  @RequirePermission('members.manage')
  @Post('pin-links/:locationId')
  async createLink(@Param('locationId', ParseUUIDPipe) locationId: string) {
    const tx = this.db.tx;
    const [location] = await tx
      .select({ id: schema.locations.id })
      .from(schema.locations)
      .where(and(eq(schema.locations.id, locationId), isNull(schema.locations.archivedAt)));
    if (!location) throw new NotFoundException('Location not found');
    const code = randomBytes(32).toString('base64url');
    const values = { tenantId: currentTenant().tenantId, locationId, codeHash: sha256(code), createdBy: currentUserId(), createdAt: new Date() };
    await tx
      .insert(schema.pinSigninLinks)
      .values(values)
      .onConflictDoUpdate({ target: [schema.pinSigninLinks.tenantId, schema.pinSigninLinks.locationId], set: values });
    await this.events.audit('pin_link.created', { type: 'location', id: locationId });
    return { link: `${this.config.WEB_URL}/pin/${code}` };
  }

  @RequirePermission('members.manage')
  @Delete('pin-links/:locationId')
  async removeLink(@Param('locationId', ParseUUIDPipe) locationId: string) {
    await this.db.tx.delete(schema.pinSigninLinks).where(eq(schema.pinSigninLinks.locationId, locationId));
    await this.events.audit('pin_link.removed', { type: 'location', id: locationId });
    return { ok: true };
  }
}

/** Where a PIN sign-in happens: a location's link, or a paired register or handheld. */
interface Place {
  tenantId: string;
  locationId: string;
  /** Rate-limit key for this link or device. */
  limitKey: string;
}

/** Pick your name, type your PIN: shared by the sign-in link and paired devices. */
@Injectable()
export class PinSignIn {
  constructor(
    private readonly db: Db,
    private readonly limiter: RateLimiter,
    private readonly events: Events,
  ) {}

  /** Business and location names and who can sign in there (names only). */
  people(link: Place, req: Request) {
    this.limiter.check(`pin-page:${req.ip}`, 120, 'Too many requests. Try again in a few minutes.');
    this.limiter.hit(`pin-page:${req.ip}`, WINDOW);
    return runAsSystem(this.db, link.tenantId, async () => {
      const tx = this.db.tx;
      const [place] = await tx
        .select({ business: schema.tenants.name, location: schema.locations.name })
        .from(schema.locations)
        .innerJoin(schema.tenants, eq(schema.tenants.id, schema.locations.tenantId))
        .where(eq(schema.locations.id, link.locationId));
      const people = await tx
        .select({ id: schema.users.id, name: schema.users.displayName, lockedUntil: schema.memberPins.lockedUntil })
        .from(schema.memberPins)
        .innerJoin(schema.memberships, eq(schema.memberships.userId, schema.memberPins.userId))
        .innerJoin(schema.users, eq(schema.users.id, schema.memberPins.userId))
        .where(and(eq(schema.memberships.status, 'active'), isNull(schema.users.disabledAt)))
        .orderBy(asc(schema.users.displayName));
      const now = Date.now();
      return {
        business: place!.business,
        location: place!.location,
        // Names only: no ids of roles, emails or anything else.
        people: people.map((p) => ({ id: p.id, name: p.name ?? 'Team member', locked: Boolean(p.lockedUntil && p.lockedUntil.getTime() > now) })),
      };
    });
  }

  /**
   * Sign in with a PIN. A PIN a manager chose must be replaced first: the reply is
   * 409 pin_change_required, and the page asks again with newPin.
   */
  async login(link: Place, body: z.infer<typeof loginBody>, req: Request) {
    this.limiter.check(`pin-ip:${req.ip}`, 30, 'Too many wrong PINs from here. Try again in 15 minutes.');
    this.limiter.check(link.limitKey, 100, 'Too many wrong PINs here. Try again in 15 minutes.');

    const outcome = await runAsSystem(this.db, link.tenantId, async () => {
      const tx = this.db.tx;
      const [tenant] = await tx.select({ suspendedAt: schema.tenants.suspendedAt }).from(schema.tenants);
      if (tenant?.suspendedAt) return { kind: 'suspended' as const };
      const [row] = await tx
        .select({ pin: schema.memberPins, status: schema.memberships.status, disabledAt: schema.users.disabledAt })
        .from(schema.memberPins)
        .innerJoin(schema.memberships, eq(schema.memberships.userId, schema.memberPins.userId))
        .innerJoin(schema.users, eq(schema.users.id, schema.memberPins.userId))
        .where(eq(schema.memberPins.userId, body.userId))
        .for('update', { of: schema.memberPins });
      const usable = row && row.status === 'active' && !row.disabledAt;
      if (usable && row.pin.lockedUntil && row.pin.lockedUntil > new Date()) {
        return { kind: 'locked' as const, hard: row.pin.lockedUntil.getTime() >= FOREVER.getTime() };
      }
      // Same work whether or not the person exists, so timing gives nothing away.
      const ok = await verifyPassword(body.pin, usable ? row.pin.pinHash : DUMMY_HASH);
      if (!usable || !ok) {
        if (usable) {
          const failed = row.pin.failedAttempts + 1;
          const lockedUntil = failed >= PIN_HARD_LOCK_AFTER ? FOREVER : failed % PIN_SHORT_LOCK_AFTER === 0 ? new Date(Date.now() + PIN_SHORT_LOCK_MS) : null;
          await tx.update(schema.memberPins).set({ failedAttempts: failed, lockedUntil }).where(eq(schema.memberPins.userId, body.userId));
          if (lockedUntil) {
            await this.events.audit('member.pin_locked', { type: 'user', id: body.userId }, { failedAttempts: failed, untilReset: lockedUntil === FOREVER });
          }
        }
        return { kind: 'wrong' as const };
      }
      if (row.pin.mustChange) {
        if (!body.newPin) return { kind: 'change' as const };
        const problem = pinProblem(body.newPin);
        if (problem) return { kind: 'weak' as const, problem };
        if (body.newPin === body.pin) return { kind: 'weak' as const, problem: 'Choose a PIN different from the one you were given' };
      }
      await tx
        .update(schema.memberPins)
        .set({
          failedAttempts: 0,
          lockedUntil: null,
          ...(row.pin.mustChange ? { pinHash: await hashPassword(body.newPin!), mustChange: false, updatedAt: new Date() } : {}),
        })
        .where(eq(schema.memberPins.userId, body.userId));
      const { secret, secretHash } = newToken();
      const [session] = await tx.execute<{ id: string }>(
        sql`select app_start_tenant_session(${body.userId}::uuid, ${link.tenantId}::uuid, ${secretHash}, ${req.headers['user-agent'] ?? null}, ${PIN_SESSION_HOURS}) as id`,
      );
      return { kind: 'ok' as const, token: `${session!.id}.${secret}`, changed: row.pin.mustChange };
    });

    switch (outcome.kind) {
      case 'suspended':
        throw new HttpException({ statusCode: 403, code: 'business_suspended', message: 'This business is suspended. Contact Ample POS support.' }, 403);
      case 'locked':
        throw new HttpException(
          {
            statusCode: 423,
            code: 'pin_locked',
            message: outcome.hard ? 'Too many wrong PINs. Ask a manager to reset your PIN.' : 'Too many wrong PINs. Try again in 15 minutes, or ask a manager to reset your PIN.',
          },
          423,
        );
      case 'wrong':
        this.limiter.hit(`pin-ip:${req.ip}`, WINDOW);
        this.limiter.hit(link.limitKey, WINDOW);
        throw new UnauthorizedException({ code: 'bad_pin', message: 'That PIN isn’t right' });
      case 'change':
        throw new ConflictException({ code: 'pin_change_required', message: 'Choose your own PIN to finish signing in' });
      case 'weak':
        throw new BadRequestException({ code: 'pin_too_easy', message: outcome.problem });
      case 'ok':
        return { token: outcome.token, tenantId: link.tenantId, locationId: link.locationId, pinChanged: outcome.changed };
    }
  }

}

/** The public staff sign-in page behind a location's link. */
@Controller('pin')
export class PinSignInController {
  constructor(
    private readonly db: Db,
    private readonly pins: PinSignIn,
  ) {}

  @Public()
  @Get(':code')
  async page(@Param('code') code: string, @Req() req: Request) {
    return this.pins.people(await this.link(code), req);
  }

  /**
   * Sign in with a PIN. A PIN a manager chose must be replaced first: the reply is
   * 409 pin_change_required, and the page asks again with newPin.
   */
  @Public()
  @Post(':code/login')
  @HttpCode(200)
  async login(@Param('code') code: string, @Body(new ZodPipe(loginBody)) body: z.infer<typeof loginBody>, @Req() req: Request) {
    return this.pins.login(await this.link(code), body, req);
  }

  private async link(code: string): Promise<Place> {
    if (!LINK_CODE.test(code)) throw new NotFoundException('This sign-in link isn’t valid. Ask a manager for the current one.');
    const codeHash = sha256(code);
    const [row] = await this.db.pool.execute<{ tenant_id: string; location_id: string }>(sql`select * from app_pin_link(${codeHash})`);
    if (!row) throw new NotFoundException('This sign-in link isn’t valid. Ask a manager for the current one.');
    return { tenantId: row.tenant_id, locationId: row.location_id, limitKey: `pin-link:${codeHash}` };
  }
}

/**
 * PIN sign-in on a paired register or handheld: the device's own credential
 * (X-Tenant-Id plus X-Device-Credential, from pairing) stands in for the link,
 * and the device's location is where the person signs in.
 */
@Controller('pin-device')
export class PinDeviceController {
  constructor(
    private readonly db: Db,
    private readonly pins: PinSignIn,
    private readonly limiter: RateLimiter,
  ) {}

  @Public()
  @Get('people')
  async people(@Req() req: Request) {
    return this.pins.people(await this.device(req), req);
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body(new ZodPipe(loginBody)) body: z.infer<typeof loginBody>, @Req() req: Request) {
    return this.pins.login(await this.device(req), body, req);
  }

  private async device(req: Request): Promise<Place> {
    const tenantId = req.headers['x-tenant-id'];
    const credential = req.headers['x-device-credential'];
    const bad = () => new UnauthorizedException({ code: 'device_unknown', message: 'This device is not recognized or has been revoked. Pair it again.' });
    if (typeof tenantId !== 'string' || !UUID.test(tenantId) || typeof credential !== 'string' || credential.length > 200) throw bad();
    // Unknown credentials count against the address, like wrong PINs.
    this.limiter.check(`pin-device-bad:${req.ip}`, 20, 'Too many tries from here. Try again in 15 minutes.');
    const device = await runAsSystem(this.db, tenantId, () => verifyDeviceCredential(this.db.tx, credential));
    if (!device) {
      this.limiter.hit(`pin-device-bad:${req.ip}`, WINDOW);
      throw bad();
    }
    return { tenantId, locationId: device.locationId, limitKey: `pin-device:${device.id}` };
  }
}
