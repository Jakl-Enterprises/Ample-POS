import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { schema } from '@pos/db';
import { and, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { Db } from '../core/database';
import { RequireModule, RequirePermission } from '../core/decorators';
import { Events } from '../core/events';
import { ZodPipe } from '../core/zod';
import { LoyaltyService, viewReward } from './loyalty.service';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-01');
const settingsBody = z
  .object({
    enabled: z.boolean(),
    thresholdMinor: z.number().int().min(100, 'The threshold is at least $1').max(100_000_000),
    rewardKind: z.enum(['amount', 'percent']),
    rewardAmountMinor: z.number().int().min(1, 'A reward is worth at least 1 cent').max(100_000_000),
    rewardPercentBps: z.number().int().min(1, 'A reward is at least 0.01% off').max(10_000, 'A reward is at most 100% off'),
    expiryDays: z.number().int().min(1).max(3650).nullable(),
    trackingStartsOn: day,
    trackingEndsOn: day.nullable(),
    overflow: z.enum(['carry', 'one_carry', 'reset']),
    autoEnroll: z.boolean(),
    promptEnroll: z.boolean(),
    notifyEarned: z.boolean(),
    holdDays: z.number().int().min(0).max(365),
  })
  .strict()
  .refine((s) => !s.trackingEndsOn || s.trackingEndsOn >= s.trackingStartsOn, { message: 'The end date is before the start date', path: ['trackingEndsOn'] });
const issueBody = z.object({
  amountMinor: z.number().int().min(1, 'Enter an amount').max(100_000_000),
  note: z.string().trim().min(1, 'Say why, so the history makes sense later').max(200),
});
const voidBody = z.object({ note: z.string().trim().min(1, 'Say why, so the history makes sense later').max(200) });
const enrollBody = z.object({ customerId: z.string().uuid() });
const search = z.string().trim().max(100).optional();
const membersQuery = z.object({ search, limit: z.coerce.number().int().min(1).max(500).default(200) });
const redemptionsQuery = z.object({ search, from: day.optional(), to: day.optional(), limit: z.coerce.number().int().min(1).max(500).default(200) });

/** "%term%" for ILIKE, with the wildcards in the term escaped. */
const like = (term: string) => `%${term.replace(/[\\%_]/g, '\\$&')}%`;

/** The rewards program: settings, members, the overview and redemption history, and a customer's rewards. */
@Controller('rewards')
@RequireModule('loyalty')
export class LoyaltyController {
  constructor(
    private readonly db: Db,
    private readonly loyalty: LoyaltyService,
    private readonly events: Events,
  ) {}

  @RequirePermission('customers.use')
  @Get('settings')
  settings() {
    return this.loyalty.settings();
  }

  @RequirePermission('loyalty.manage')
  @Put('settings')
  async saveSettings(@Body(new ZodPipe(settingsBody)) body: z.infer<typeof settingsBody>) {
    const settings = await this.loyalty.saveSettings(body);
    await this.events.audit('rewards.settings_updated', { type: 'loyalty_program', id: 'program' }, { ...settings });
    return settings;
  }

  /** All-time totals, and the 25 customers who've redeemed the most. */
  @RequirePermission('loyalty.manage')
  @Get('overview')
  async overview() {
    const r = schema.rewards;
    const now = new Date();
    const [totals] = await this.db.tx
      .select({
        redeemedMinor: sql<number>`coalesce(sum(${r.redeemedMinor}) filter (where ${r.status} = 'redeemed'), 0)`.mapWith(Number),
        redemptions: sql<number>`count(*) filter (where ${r.status} = 'redeemed')`.mapWith(Number),
        // Value of every reward issued: dollar rewards at face value, percent rewards at what they took off once used.
        earnedMinor: sql<number>`coalesce(sum(case when ${r.kind} = 'amount' then ${r.amountMinor} else coalesce(${r.redeemedMinor}, 0) end) filter (where ${r.status} <> 'void'), 0)`.mapWith(
          Number,
        ),
        issued: sql<number>`count(*) filter (where ${r.status} <> 'void')`.mapWith(Number),
        openRewards: sql<number>`count(*) filter (where ${r.status} = 'open' and (${r.expiresAt} is null or ${r.expiresAt} > ${now.toISOString()}::timestamptz))`.mapWith(Number),
        openMinor: sql<number>`coalesce(sum(${r.amountMinor}) filter (where ${r.status} = 'open' and ${r.kind} = 'amount' and (${r.expiresAt} is null or ${r.expiresAt} > ${now.toISOString()}::timestamptz)), 0)`.mapWith(
          Number,
        ),
      })
      .from(r);
    const [members] = await this.db.tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(schema.rewardMembers);
    const top = await this.db.tx
      .select({
        customerId: r.customerId,
        name: schema.customers.name,
        phone: schema.customers.phone,
        redemptions: sql<number>`count(*)`.mapWith(Number),
        redeemedMinor: sql<number>`sum(${r.redeemedMinor})`.mapWith(Number),
      })
      .from(r)
      .innerJoin(schema.customers, eq(schema.customers.id, r.customerId))
      .where(eq(r.status, 'redeemed'))
      .groupBy(r.customerId, schema.customers.name, schema.customers.phone)
      .orderBy(desc(sql`sum(${r.redeemedMinor})`), schema.customers.name)
      .limit(25);
    return { ...totals!, members: members?.n ?? 0, top };
  }

  /** Customers in the program: progress toward the next reward, open rewards and what they've redeemed. */
  @RequirePermission('loyalty.manage')
  @Get('members')
  async members(@Query(new ZodPipe(membersQuery)) q: z.infer<typeof membersQuery>) {
    const m = schema.rewardMembers;
    const c = schema.customers;
    const now = new Date().toISOString();
    const filter = q.search ? or(ilike(c.name, like(q.search)), ilike(c.phone, like(q.search)), ilike(c.email, like(q.search))) : undefined;
    const rows = await this.db.tx
      .select({
        customerId: m.customerId,
        name: c.name,
        phone: c.phone,
        email: c.email,
        enrolledAt: m.enrolledAt,
        progressMinor: m.progressMinor,
        openRewards: sql<number>`(select count(*) from rewards r where r.customer_id = ${m.customerId} and r.status = 'open' and (r.expires_at is null or r.expires_at > ${now}::timestamptz))`.mapWith(
          Number,
        ),
        redeemedMinor: sql<number>`(select coalesce(sum(r.redeemed_minor), 0) from rewards r where r.customer_id = ${m.customerId} and r.status = 'redeemed')`.mapWith(Number),
      })
      .from(m)
      .innerJoin(c, eq(c.id, m.customerId))
      .where(filter)
      .orderBy(c.name, m.customerId)
      .limit(q.limit);
    const settings = await this.loyalty.settings();
    return { thresholdMinor: settings.thresholdMinor, members: rows };
  }

  /** Joins a customer to the program (from the register prompt or their page). */
  @RequirePermission('customers.use')
  @Post('members')
  @HttpCode(200)
  async enroll(@Body(new ZodPipe(enrollBody)) body: z.infer<typeof enrollBody>) {
    await this.findCustomer(body.customerId);
    if (await this.loyalty.enroll(body.customerId)) await this.events.audit('rewards.member_enrolled', { type: 'customer', id: body.customerId });
    return this.customer(body.customerId);
  }

  /** Takes a customer out of the program. Their open rewards stay theirs; spending stops counting. */
  @RequirePermission('loyalty.manage')
  @Delete('members/:customerId')
  async unenroll(@Param('customerId', ParseUUIDPipe) customerId: string) {
    await this.findCustomer(customerId);
    if (await this.loyalty.unenroll(customerId)) await this.events.audit('rewards.member_removed', { type: 'customer', id: customerId });
    return this.customer(customerId);
  }

  /** Every reward applied to a sale, newest first, with the count and total for the filters. */
  @RequirePermission('loyalty.manage')
  @Get('redemptions')
  async redemptions(@Query(new ZodPipe(redemptionsQuery)) q: z.infer<typeof redemptionsQuery>) {
    const r = schema.rewards;
    const c = schema.customers;
    const s = schema.sales;
    // Dates are the business's: each sale's location's local day.
    const localDay = sql`(${r.redeemedAt} at time zone ${schema.locations.timezone})::date`;
    const filters: (SQL | undefined)[] = [eq(r.status, 'redeemed')];
    if (q.search) filters.push(or(ilike(c.name, like(q.search)), ilike(c.phone, like(q.search))));
    if (q.from) filters.push(sql`${localDay} >= ${q.from}::date`);
    if (q.to) filters.push(sql`${localDay} <= ${q.to}::date`);
    const where = and(...filters);
    const base = this.db.tx
      .select({
        id: r.id,
        customerId: r.customerId,
        name: c.name,
        phone: c.phone,
        kind: r.kind,
        amountMinor: r.amountMinor,
        percentBps: r.percentBps,
        redeemedMinor: r.redeemedMinor,
        redeemedAt: r.redeemedAt,
        saleId: r.redeemedSaleId,
        receiptNumber: s.receiptNumber,
        saleStatus: s.status,
      })
      .from(r)
      .innerJoin(c, eq(c.id, r.customerId))
      .innerJoin(s, eq(s.id, r.redeemedSaleId))
      .innerJoin(schema.locations, eq(schema.locations.id, s.locationId))
      .where(where);
    const rows = await base.orderBy(desc(r.redeemedAt), desc(r.id)).limit(q.limit);
    const [totals] = await this.db.tx
      .select({ count: sql<number>`count(*)`.mapWith(Number), totalMinor: sql<number>`coalesce(sum(${r.redeemedMinor}), 0)`.mapWith(Number) })
      .from(r)
      .innerJoin(c, eq(c.id, r.customerId))
      .innerJoin(s, eq(s.id, r.redeemedSaleId))
      .innerJoin(schema.locations, eq(schema.locations.id, s.locationId))
      .where(where);
    return { count: totals?.count ?? 0, totalMinor: totals?.totalMinor ?? 0, redemptions: rows };
  }

  /** A customer's membership, progress and rewards. */
  @RequirePermission('customers.use')
  @Get('customers/:id')
  async customer(@Param('id', ParseUUIDPipe) id: string) {
    await this.findCustomer(id);
    const [settings, member, rewards] = await Promise.all([this.loyalty.settings(), this.loyalty.member(id), this.loyalty.rewardsFor(id)]);
    return {
      programOn: settings.enabled,
      member: member ? { enrolledAt: member.enrolledAt, progressMinor: member.progressMinor } : null,
      thresholdMinor: settings.thresholdMinor,
      rewards,
    };
  }

  /** Gives a customer a dollar reward by hand, with a reason (a goodwill gesture, a correction). */
  @RequirePermission('loyalty.manage')
  @Post('customers/:id/rewards')
  async issue(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(issueBody)) body: z.infer<typeof issueBody>) {
    await this.findCustomer(id);
    const reward = await this.loyalty.issue({ customerId: id, kind: 'amount', amountMinor: body.amountMinor, source: 'manual', note: body.note });
    await this.events.audit('rewards.reward_issued', { type: 'customer', id }, { rewardId: reward.id, amountMinor: body.amountMinor, note: body.note });
    return this.customer(id);
  }

  /** Cancels an open reward, with a reason. A reward already used on a sale can't be voided. */
  @RequirePermission('loyalty.manage')
  @Post(':rewardId/void')
  @HttpCode(200)
  async void(@Param('rewardId', ParseUUIDPipe) rewardId: string, @Body(new ZodPipe(voidBody)) body: z.infer<typeof voidBody>) {
    const [existing] = await this.db.tx.select().from(schema.rewards).where(eq(schema.rewards.id, rewardId));
    if (!existing) throw new NotFoundException('Reward not found');
    const voided = await this.loyalty.voidReward(rewardId);
    if (!voided) throw new BadRequestException(viewReward(existing).status === 'redeemed' ? 'This reward was used on a sale, so it can’t be voided' : 'This reward is already void');
    await this.events.audit('rewards.reward_voided', { type: 'customer', id: existing.customerId }, { rewardId, note: body.note });
    return this.customer(existing.customerId);
  }

  private async findCustomer(id: string) {
    const [c] = await this.db.tx.select({ id: schema.customers.id }).from(schema.customers).where(eq(schema.customers.id, id));
    if (!c) throw new NotFoundException('Customer not found');
  }
}

