import { Injectable } from '@nestjs/common';
import { schema } from '@pos/db';
import { and, asc, desc, eq, gt, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { Db } from '../core/database';
import { currentTenant, currentUserId } from '../core/request-context';

/** The rewards program's settings (Program Settings). */
export interface Settings {
  enabled: boolean;
  /** Spending (after discounts, before tax) that earns one reward. */
  thresholdMinor: number;
  rewardKind: 'amount' | 'percent';
  rewardAmountMinor: number;
  /** 1000 = 10% off the sale it's used on. */
  rewardPercentBps: number;
  /** Days until a reward expires; null never. */
  expiryDays: number | null;
  /** Purchases count from this day (YYYY-MM-DD, the sale's local date) ... */
  trackingStartsOn: string;
  /** ... until this day, inclusive; null has no end. */
  trackingEndsOn: string | null;
  overflow: 'carry' | 'one_carry' | 'reset';
  autoEnroll: boolean;
  promptEnroll: boolean;
  notifyEarned: boolean;
  holdDays: number;
}

const today = () => new Date().toISOString().slice(0, 10);

export const defaultSettings = (): Settings => ({
  enabled: false,
  thresholdMinor: 10_000,
  rewardKind: 'amount',
  rewardAmountMinor: 500,
  rewardPercentBps: 1000,
  expiryDays: 60,
  trackingStartsOn: today(),
  trackingEndsOn: null,
  overflow: 'carry',
  autoEnroll: false,
  promptEnroll: true,
  notifyEarned: true,
  holdDays: 1,
});

type Sale = typeof schema.sales.$inferSelect;
type RewardRow = typeof schema.rewards.$inferSelect;

/** A reward as the register and customer pages show it. */
export interface RewardView {
  id: string;
  kind: 'amount' | 'percent';
  amountMinor: number | null;
  percentBps: number | null;
  source: 'earned' | 'converted' | 'manual';
  note: string | null;
  issuedAt: Date;
  availableAt: Date;
  expiresAt: Date | null;
  status: 'open' | 'redeemed' | 'void' | 'expired';
  /** Open, not expired, and past its hold: it can go on a sale now. */
  usable: boolean;
  redeemedSaleId: string | null;
  redeemedAt: Date | null;
  redeemedMinor: number | null;
}

export function viewReward(r: RewardRow, now = new Date()): RewardView {
  const expired = r.status === 'open' && r.expiresAt !== null && r.expiresAt <= now;
  return {
    id: r.id,
    kind: r.kind,
    amountMinor: r.amountMinor,
    percentBps: r.percentBps,
    source: r.source,
    note: r.note,
    issuedAt: r.issuedAt,
    availableAt: r.availableAt,
    expiresAt: r.expiresAt,
    status: expired ? 'expired' : r.status,
    usable: r.status === 'open' && !expired && r.availableAt <= now,
    redeemedSaleId: r.redeemedSaleId,
    redeemedAt: r.redeemedAt,
    redeemedMinor: r.redeemedMinor,
  };
}

/** What a reward takes off a sale whose items come to `itemsMinor` (after other discounts, before tax). */
export function rewardValue(r: Pick<RewardRow, 'kind' | 'amountMinor' | 'percentBps'>, itemsMinor: number): number {
  if (itemsMinor <= 0) return 0;
  if (r.kind === 'amount') return Math.min(r.amountMinor ?? 0, itemsMinor);
  return Math.floor((itemsMinor * (r.percentBps ?? 0)) / 10_000);
}

/**
 * Rewards earned for crossing the threshold, given a member's progress after adding `credit`.
 * Only a positive credit can earn; how the rest carries depends on the program's overflow rule.
 */
export function applyCredit(progressMinor: number, credit: number, thresholdMinor: number, overflow: Settings['overflow']) {
  let progress = progressMinor + credit;
  let earned = 0;
  if (credit > 0 && progress >= thresholdMinor) {
    if (overflow === 'carry') {
      earned = Math.floor(progress / thresholdMinor);
      progress -= earned * thresholdMinor;
    } else if (overflow === 'one_carry') {
      earned = 1;
      progress -= thresholdMinor;
    } else {
      earned = 1;
      progress = 0;
    }
  }
  return { progress, earned };
}

/**
 * The rewards program. Members build up spending toward a threshold; each time they reach it they
 * earn a reward ($ or % off) that the cashier can put on a later sale. How much of each sale counted
 * is kept in an append-only ledger (reward_credits), so completing, refunding or changing the
 * customer on a sale just writes the difference.
 */
@Injectable()
export class LoyaltyService {
  constructor(private readonly db: Db) {}

  /** The Loyalty rewards tool is turned on (Modules). The program has its own on/off in its settings. */
  async enabled(): Promise<boolean> {
    const [row] = await this.db.tx
      .select({ enabled: schema.tenantModules.enabled })
      .from(schema.tenantModules)
      .where(eq(schema.tenantModules.moduleId, 'loyalty'));
    return row?.enabled ?? false;
  }

  async settings(): Promise<Settings> {
    const p = schema.loyaltyPrograms;
    const [row] = await this.db.tx.select().from(p);
    if (!row) return defaultSettings();
    return {
      enabled: row.enabled,
      thresholdMinor: row.thresholdMinor,
      rewardKind: row.rewardKind,
      rewardAmountMinor: row.rewardAmountMinor,
      rewardPercentBps: row.rewardPercentBps,
      expiryDays: row.expiryDays,
      trackingStartsOn: row.trackingStartsOn,
      trackingEndsOn: row.trackingEndsOn,
      overflow: row.overflow,
      autoEnroll: row.autoEnroll,
      promptEnroll: row.promptEnroll,
      notifyEarned: row.notifyEarned,
      holdDays: row.holdDays,
    };
  }

  async saveSettings(s: Settings): Promise<Settings> {
    await this.db.tx
      .insert(schema.loyaltyPrograms)
      .values({ tenantId: currentTenant().tenantId, ...s })
      .onConflictDoUpdate({ target: schema.loyaltyPrograms.tenantId, set: { ...s, updatedAt: new Date() } });
    return this.settings();
  }

  /** Both switches on: the tool (Modules) and the program (Program Settings). */
  async running(): Promise<Settings | null> {
    if (!(await this.enabled())) return null;
    const s = await this.settings();
    return s.enabled ? s : null;
  }

  /** The old points rate, used to turn imported points into a dollar reward (100 points = $5 by default). */
  async pointsRate(): Promise<{ rewardPoints: number; rewardValueMinor: number }> {
    const [row] = await this.db.tx
      .select({ rewardPoints: schema.loyaltyPrograms.rewardPoints, rewardValueMinor: schema.loyaltyPrograms.rewardValueMinor })
      .from(schema.loyaltyPrograms);
    return row ?? { rewardPoints: 100, rewardValueMinor: 500 };
  }

  // Members --------------------------------------------------------------------

  async member(customerId: string) {
    const [row] = await this.db.tx.select().from(schema.rewardMembers).where(eq(schema.rewardMembers.customerId, customerId));
    return row ?? null;
  }

  /** Joins the program (no-op if already a member). Returns whether they were added just now. */
  async enroll(customerId: string, at?: Date): Promise<boolean> {
    const rows = await this.db.tx
      .insert(schema.rewardMembers)
      .values({ tenantId: currentTenant().tenantId, customerId, enrolledBy: currentUserId(), ...(at ? { enrolledAt: at } : {}) })
      .onConflictDoNothing()
      .returning({ customerId: schema.rewardMembers.customerId });
    return rows.length > 0;
  }

  async unenroll(customerId: string): Promise<boolean> {
    const rows = await this.db.tx
      .delete(schema.rewardMembers)
      .where(eq(schema.rewardMembers.customerId, customerId))
      .returning({ customerId: schema.rewardMembers.customerId });
    return rows.length > 0;
  }

  /** Locks a member's row so two registers can't change their progress or rewards at once. */
  private async lockMember(customerId: string) {
    const [row] = await this.db.tx.select().from(schema.rewardMembers).where(eq(schema.rewardMembers.customerId, customerId)).for('update');
    return row ?? null;
  }

  // Rewards --------------------------------------------------------------------

  async rewardsFor(customerId: string, limit = 200): Promise<RewardView[]> {
    const rows = await this.db.tx
      .select()
      .from(schema.rewards)
      .where(eq(schema.rewards.customerId, customerId))
      .orderBy(desc(schema.rewards.issuedAt), desc(schema.rewards.id))
      .limit(limit);
    const now = new Date();
    return rows.map((r) => viewReward(r, now));
  }

  /** Open, unexpired rewards, oldest first (whether or not they're past their hold). */
  async openRewards(customerId: string): Promise<RewardView[]> {
    const now = new Date();
    const r = schema.rewards;
    const rows = await this.db.tx
      .select()
      .from(r)
      .where(and(eq(r.customerId, customerId), eq(r.status, 'open'), or(isNull(r.expiresAt), gt(r.expiresAt, now))))
      .orderBy(asc(r.issuedAt), asc(r.id));
    return rows.map((row) => viewReward(row, now));
  }

  /** The reward to put on a sale, locked: the one asked for, or the oldest usable one. */
  async lockUsable(customerId: string, rewardId: string | null): Promise<RewardRow | null> {
    const now = new Date();
    const r = schema.rewards;
    const [row] = await this.db.tx
      .select()
      .from(r)
      .where(
        and(
          eq(r.customerId, customerId),
          eq(r.status, 'open'),
          or(isNull(r.expiresAt), gt(r.expiresAt, now)),
          lte(r.availableAt, now),
          rewardId ? eq(r.id, rewardId) : undefined,
        ),
      )
      .orderBy(asc(r.issuedAt), asc(r.id))
      .limit(1)
      .for('update');
    return row ?? null;
  }

  async markRedeemed(rewardId: string, saleId: string, amountMinor: number) {
    await this.db.tx
      .update(schema.rewards)
      .set({ status: 'redeemed', redeemedSaleId: saleId, redeemedAt: new Date(), redeemedMinor: amountMinor })
      .where(eq(schema.rewards.id, rewardId));
  }

  /** Back to open (taken off an unpaid sale, or the sale was voided). It keeps its expiry date. */
  async reopen(rewardId: string) {
    await this.db.tx
      .update(schema.rewards)
      .set({ status: 'open', redeemedSaleId: null, redeemedAt: null, redeemedMinor: null })
      .where(and(eq(schema.rewards.id, rewardId), eq(schema.rewards.status, 'redeemed')));
  }

  async voidReward(rewardId: string): Promise<RewardRow | null> {
    const [row] = await this.db.tx
      .update(schema.rewards)
      .set({ status: 'void', voidedAt: new Date() })
      .where(and(eq(schema.rewards.id, rewardId), eq(schema.rewards.status, 'open')))
      .returning();
    return row ?? null;
  }

  /** Undoes a void (an import undone puts back the reward it replaced), if it's still void. */
  async unvoid(rewardId: string) {
    await this.db.tx.update(schema.rewards).set({ status: 'open', voidedAt: null }).where(and(eq(schema.rewards.id, rewardId), eq(schema.rewards.status, 'void')));
  }

  /** Whether the customer has any rewards or credited spending; undoing an import leaves such members in. */
  async hasActivity(customerId: string): Promise<boolean> {
    const [r] = await this.db.tx.select({ id: schema.rewards.id }).from(schema.rewards).where(and(eq(schema.rewards.customerId, customerId), ne(schema.rewards.status, 'void'))).limit(1);
    if (r) return true;
    const [c] = await this.db.tx.select({ id: schema.rewardCredits.id }).from(schema.rewardCredits).where(eq(schema.rewardCredits.customerId, customerId)).limit(1);
    return Boolean(c);
  }

  /** Issues a reward. Earned ones follow the program's hold and expiry; others are usable now and don't expire. */
  async issue(input: {
    customerId: string;
    kind: 'amount' | 'percent';
    amountMinor?: number | null;
    percentBps?: number | null;
    source: 'earned' | 'converted' | 'manual';
    earnedSaleId?: string | null;
    note?: string | null;
    holdDays?: number;
    expiryDays?: number | null;
  }): Promise<RewardRow> {
    const now = Date.now();
    const day = 86_400_000;
    const [row] = await this.db.tx
      .insert(schema.rewards)
      .values({
        tenantId: currentTenant().tenantId,
        customerId: input.customerId,
        kind: input.kind,
        amountMinor: input.kind === 'amount' ? input.amountMinor! : null,
        percentBps: input.kind === 'percent' ? input.percentBps! : null,
        source: input.source,
        earnedSaleId: input.earnedSaleId ?? null,
        note: input.note ?? null,
        issuedAt: new Date(now),
        availableAt: new Date(now + (input.holdDays ?? 0) * day),
        expiresAt: input.expiryDays ? new Date(now + input.expiryDays * day) : null,
        createdBy: currentUserId(),
      })
      .returning();
    return row!;
  }

  /** Rewards a sale earned (for the "reward earned" notice and the receipt). */
  async earnedOnSale(saleId: string): Promise<RewardView[]> {
    const rows = await this.db.tx.select().from(schema.rewards).where(eq(schema.rewards.earnedSaleId, saleId)).orderBy(asc(schema.rewards.issuedAt));
    const now = new Date();
    return rows.map((r) => viewReward(r, now));
  }

  // Earning --------------------------------------------------------------------

  /**
   * Brings a sale's credit toward the threshold in line with the sale as it is now. A completed sale
   * counts for its customer if they were a member when it completed and its local date falls in the
   * tracking period: what was paid before tax, less gift cards sold and what's been refunded. Anyone
   * else who was credited for it gives that back. A positive credit can earn rewards; a negative one
   * (a refund) can take progress below 0. Rewards already earned stay. Does nothing while the
   * program is off, so turning it off freezes progress.
   */
  async syncEarned(sale: Sale, refundedMinor: number): Promise<RewardRow[]> {
    const settings = await this.running();
    if (!settings) return [];
    const desired = new Map<string, number>();
    if (sale.status === 'completed' && sale.customerId && sale.totalMinor > 0) {
      const completedAt = sale.completedAt ?? new Date();
      if (settings.autoEnroll) await this.enroll(sale.customerId, completedAt);
      const member = await this.member(sale.customerId);
      const [loc] = await this.db.tx
        .select({ day: sql<string>`to_char((${completedAt.toISOString()}::timestamptz at time zone ${schema.locations.timezone})::date, 'YYYY-MM-DD')` })
        .from(schema.locations)
        .where(eq(schema.locations.id, sale.locationId));
      const day = loc?.day ?? completedAt.toISOString().slice(0, 10);
      const inPeriod = day >= settings.trackingStartsOn && (!settings.trackingEndsOn || day <= settings.trackingEndsOn);
      if (member && member.enrolledAt <= completedAt && inPeriod) {
        // Buying a gift card or paying on account doesn't count; spending is what counts.
        const [other] = await this.db.tx
          .select({ total: sql<number>`coalesce(sum(${schema.saleLines.totalMinor}), 0)`.mapWith(Number) })
          .from(schema.saleLines)
          .where(and(eq(schema.saleLines.saleId, sale.id), ne(schema.saleLines.kind, 'item')));
        const preTax = sale.totalMinor - sale.taxMinor - (other?.total ?? 0);
        const kept = Math.max(0, sale.totalMinor - refundedMinor);
        const base = Math.max(0, Number((BigInt(preTax) * BigInt(kept)) / BigInt(sale.totalMinor)));
        if (base > 0) desired.set(sale.customerId, base);
      }
    }
    const c = schema.rewardCredits;
    const current = await this.db.tx
      .select({ customerId: c.customerId, amount: sql<number>`sum(${c.amountMinor})`.mapWith(Number) })
      .from(c)
      .where(eq(c.saleId, sale.id))
      .groupBy(c.customerId);
    const have = new Map(current.map((x) => [x.customerId, x.amount]));
    const issued: RewardRow[] = [];
    for (const customerId of new Set([...desired.keys(), ...have.keys()])) {
      const delta = (desired.get(customerId) ?? 0) - (have.get(customerId) ?? 0);
      if (delta === 0) continue;
      await this.db.tx.insert(c).values({ tenantId: currentTenant().tenantId, customerId, saleId: sale.id, amountMinor: delta });
      const member = await this.lockMember(customerId);
      if (!member) continue; // Left the program: the credit is recorded, but there's no progress to move.
      const { progress, earned } = applyCredit(member.progressMinor, delta, settings.thresholdMinor, settings.overflow);
      await this.db.tx.update(schema.rewardMembers).set({ progressMinor: progress }).where(eq(schema.rewardMembers.customerId, customerId));
      for (let i = 0; i < earned; i++) {
        issued.push(
          await this.issue({
            customerId,
            kind: settings.rewardKind,
            amountMinor: settings.rewardAmountMinor,
            percentBps: settings.rewardPercentBps,
            source: 'earned',
            earnedSaleId: sale.id,
            holdDays: settings.holdDays,
            expiryDays: settings.expiryDays,
          }),
        );
      }
    }
    return issued;
  }
}
