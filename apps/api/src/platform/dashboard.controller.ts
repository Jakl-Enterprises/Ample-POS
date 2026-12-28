import { Controller, Get, Query } from '@nestjs/common';
import { hasPermission } from '@pos/modules';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { Db } from '../core/database';
import { currentTenant, currentUserId } from '../core/request-context';
import { ZodPipe } from '../core/zod';
import { enabledModuleIds } from './modules.controller';

const summaryQuery = z.object({ locationId: z.string().uuid().optional() });
const activityQuery = summaryQuery.extend({
  limit: z.coerce.number().int().min(1).max(30).default(12),
});

const n = (v: unknown) => Number(v ?? 0);

export interface ActivityEntry {
  kind: 'sale' | 'refund' | 'delivery' | 'change';
  at: string;
  who: string | null;
  text: string;
  /** Hub path (after /b/{tenant}) to open it, when there is a page for it. */
  href: string | null;
}

/** Words for audit actions; anything unlisted reads as "Thing changed". */
const VERBS: Record<string, string> = {
  created: 'added',
  added: 'added',
  updated: 'changed',
  changed: 'changed',
  deleted: 'removed',
  removed: 'removed',
  revoked: 'revoked',
  voided: 'voided',
  approved: 'approved',
  opened: 'opened',
  closed: 'closed',
  published: 'published',
  ordered: 'ordered',
  canceled: 'canceled',
  cancelled: 'canceled',
  submitted: 'submitted',
  started: 'started',
  enabled: 'turned on',
  disabled: 'turned off',
  registered: 'paired',
  connected: 'connected',
  disconnected: 'disconnected',
};

/** Audit entries for things the list already shows from their own records. */
const DUPLICATED = ['sale.completed', 'sale.refunded', 'purchase_order.received'];

const LINKS: Record<string, (id: string) => string> = {
  product: (id) => `/catalog/${id}`,
  customer: (id) => `/customers/${id}`,
  purchase_order: (id) => `/purchasing/${id}`,
  sale: (id) => `/sales/${id}`,
};

/** A short sentence for an audit entry. Only a plain name from its data is shown, never the rest of it. */
/** Internal names that read badly in the activity list. */
const NOUNS: Record<string, string> = { tenant: 'business', variant: 'item', tenant_module: 'module' };

export function describeAction(action: string, targetType: string | null, data: Record<string, unknown>): string {
  const [noun = action, ...rest] = action.split('.');
  const last = rest.at(-1) ?? '';
  const verb = VERBS[last] ?? (rest.length ? rest.join(' ').replace(/_/g, ' ') : 'changed');
  const thing = (NOUNS[noun] ?? noun).replace(/_/g, ' ');
  const name = [data.name, data.title, data.label].find((v): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= 80);
  const sentence = `${thing.charAt(0).toUpperCase()}${thing.slice(1)} ${verb}`;
  return name ? `${sentence}: ${name.trim()}` : sentence;
}

@Controller('dashboard')
export class DashboardController {
  constructor(private readonly db: Db) {}

  /**
   * The dashboard's cards, each only when its tool is on and the person may see it:
   * sales today, low stock, who's clocked in and scheduled, and purchase orders to receive.
   * Without a location, every store counts; "today" is each store's own day.
   */
  @Get('summary')
  async summary(@Query(new ZodPipe(summaryQuery)) q: z.infer<typeof summaryQuery>) {
    const { permissions } = currentTenant();
    const can = (p: string) => hasPermission(permissions, p);
    const on = await enabledModuleIds(this.db);
    const at = (col: string) => (q.locationId ? sql`and ${sql.raw(col)} = ${q.locationId}` : sql``);
    const out: Record<string, unknown> = {};

    if (on.has('pos') && can('reports.read')) {
      const [s] = await this.db.tx.execute<{
        count: string;
        gross: string;
      }>(sql`
        select count(*) as count, coalesce(sum(s.total_minor), 0) as gross
        from sales s join locations l on l.id = s.location_id
        where s.status = 'completed' ${at('s.location_id')}
          and (s.completed_at at time zone l.timezone)::date = (now() at time zone l.timezone)::date`);
      const [r] = await this.db.tx.execute<{ refunds: string }>(sql`
        select coalesce(sum(r.amount_minor), 0) as refunds
        from refunds r join sales s on s.id = r.sale_id join locations l on l.id = s.location_id
        where (r.created_at at time zone l.timezone)::date = (now() at time zone l.timezone)::date ${at('s.location_id')}`);
      out.sales = { count: n(s?.count), netMinor: n(s?.gross) - n(r?.refunds) };
    }

    if (on.has('inventory') && can('inventory.read')) {
      const [row] = await this.db.tx.execute<{ low: string }>(sql`
        select count(distinct rp.variant_id) as low
        from reorder_points rp
        join product_variants v on v.id = rp.variant_id
        join products p on p.id = v.product_id
        left join stock_levels sl on sl.location_id = rp.location_id and sl.variant_id = rp.variant_id
        where v.track_inventory and v.status = 'active' and p.status = 'active'
          and coalesce(sl.on_hand, 0) <= rp.reorder_point ${at('rp.location_id')}`);
      out.lowStock = { count: n(row?.low) };
    }

    const staff: Record<string, number> = {};
    if (on.has('time-clock') && can('timeclock.manage')) {
      // Someone is in when their latest punch (of the last two days) isn't a clock-out.
      const [row] = await this.db.tx.execute<{ inside: string }>(sql`
        select count(*) as inside from (
          select distinct on (user_id) user_id, kind, location_id
          from time_punches
          where voided_at is null and occurred_at > now() - interval '2 days' and occurred_at <= now()
          order by user_id, occurred_at desc
        ) latest
        where kind <> 'out' ${at('latest.location_id')}`);
      staff.clockedIn = n(row?.inside);
    }
    if (on.has('scheduling') && can('scheduling.read')) {
      const [row] = await this.db.tx.execute<{ scheduled: string }>(sql`
        select count(distinct sh.user_id) as scheduled
        from shifts sh join locations l on l.id = sh.location_id
        where sh.status = 'published' and sh.user_id is not null ${at('sh.location_id')}
          and (sh.starts_at at time zone l.timezone)::date = (now() at time zone l.timezone)::date`);
      staff.scheduled = n(row?.scheduled);
    }
    if (Object.keys(staff).length) out.staff = staff;

    if (on.has('purchasing') && can('purchasing.receive')) {
      const [row] = await this.db.tx.execute<{
        open: string;
        overdue: string;
        arriving: string;
      }>(sql`
        select count(*) filter (where po.status in ('ordered', 'partially_received')) as open,
               count(*) filter (where po.status in ('ordered', 'partially_received') and po.expected_on < (now() at time zone l.timezone)::date) as overdue,
               count(*) filter (where po.status in ('ordered', 'partially_received') and po.expected_on = (now() at time zone l.timezone)::date) as arriving
        from purchase_orders po join locations l on l.id = po.location_id
        where true ${at('po.location_id')}`);
      out.receiving = {
        open: n(row?.open),
        overdue: n(row?.overdue),
        arrivingToday: n(row?.arriving),
      };
    }

    return out;
  }

  /**
   * Recent activity: sales, refunds, deliveries received and changes from the audit log, newest first.
   * People who may read the audit log see the whole business; everyone else sees only what they did.
   * Store filtering applies to sales, refunds and deliveries; changes are business-wide.
   */
  @Get('activity')
  async activity(@Query(new ZodPipe(activityQuery)) q: z.infer<typeof activityQuery>): Promise<{ entries: ActivityEntry[]; scope: 'business' | 'mine' }> {
    const whole = hasPermission(currentTenant().permissions, 'audit.read');
    const me = currentUserId();
    const on = await enabledModuleIds(this.db);
    const mine = (col: string) => (whole ? sql`` : sql`and ${sql.raw(col)} = ${me}`);
    const at = (col: string) => (q.locationId ? sql`and ${sql.raw(col)} = ${q.locationId}` : sql``);
    type Row = {
      kind: ActivityEntry['kind'];
      at: Date | string;
      who: string | null;
      text: string;
      href: string | null;
    };
    // Run one after another: they share the request's transaction.
    const parts: (() => Promise<Row[]>)[] = [];
    const who = (col: string) => sql.raw(`(select coalesce(u.display_name, u.email) from users u where u.id = ${col})`);

    if (on.has('pos')) {
      parts.push(
        () =>
          this.db.tx
            .execute<{
              id: string;
              at: string;
              who: string | null;
              receipt: string | null;
              total: string;
              currency: string;
              location: string;
            }>(
              sql`
            select s.id, s.completed_at as at, ${who('s.created_by')} as who, s.receipt_number::text as receipt, s.total_minor as total,
                   s.currency, l.name as location
            from sales s join locations l on l.id = s.location_id
            where s.status = 'completed' ${mine('s.created_by')} ${at('s.location_id')}
            order by s.completed_at desc limit ${q.limit}`,
            )
            .then((rows) =>
              rows.map((r) => ({
                kind: 'sale' as const,
                at: r.at,
                who: r.who,
                text: `Transaction${r.receipt ? ` #${r.receipt}` : ''} · ${formatMinor(n(r.total), r.currency)} at ${r.location}`,
                href: `/sales/${r.id}`,
              })),
            ),
        () =>
          this.db.tx
            .execute<{
              sale_id: string;
              at: string;
              who: string | null;
              receipt: string | null;
              amount: string;
              currency: string;
            }>(
              sql`
            select r.sale_id, r.created_at as at, ${who('r.created_by')} as who, s.receipt_number::text as receipt, r.amount_minor as amount, s.currency
            from refunds r join sales s on s.id = r.sale_id
            where true ${mine('r.created_by')} ${at('s.location_id')}
            order by r.created_at desc limit ${q.limit}`,
            )
            .then((rows) =>
              rows.map((r) => ({
                kind: 'refund' as const,
                at: r.at,
                who: r.who,
                text: `Refund ${formatMinor(n(r.amount), r.currency)}${r.receipt ? ` on sale #${r.receipt}` : ''}`,
                href: `/sales/${r.sale_id}`,
              })),
            ),
      );
    }

    if (on.has('purchasing')) {
      parts.push(() =>
        this.db.tx
          .execute<{
            po: string;
            at: string;
            who: string | null;
            number: string;
            supplier: string;
          }>(
            sql`
            select po.id as po, rc.created_at as at, ${who('rc.created_by')} as who, po.number::text as number, sp.name as supplier
            from purchase_order_receipts rc
            join purchase_orders po on po.id = rc.purchase_order_id
            join suppliers sp on sp.id = po.supplier_id
            where true ${mine('rc.created_by')} ${at('po.location_id')}
            order by rc.created_at desc limit ${q.limit}`,
          )
          .then((rows) =>
            rows.map((r) => ({
              kind: 'delivery' as const,
              at: r.at,
              who: r.who,
              text: `Delivery received on PO #${r.number} from ${r.supplier}`,
              href: `/purchasing/${r.po}`,
            })),
          ),
      );
    }

    parts.push(() =>
      this.db.tx
        .execute<{
          action: string;
          target_type: string | null;
          target_id: string | null;
          data: Record<string, unknown>;
          at: string;
          who: string | null;
        }>(
          sql`
          select a.action, a.target_type, a.target_id, a.data, a.created_at as at, ${who('a.actor_user_id')} as who
          from audit_log a
          where a.action not in (${sql.join(DUPLICATED.map((d) => sql`${d}`), sql`, `)}) ${mine('a.actor_user_id')}
          order by a.id desc limit ${q.limit}`,
        )
        .then((rows) =>
          rows.map((r) => ({
            kind: 'change' as const,
            at: r.at,
            who: r.who,
            text: describeAction(r.action, r.target_type, r.data ?? {}),
            href: r.target_type && r.target_id && LINKS[r.target_type] && !r.action.endsWith('.deleted') ? LINKS[r.target_type]!(r.target_id) : null,
          })),
        ),
    );

    const rows: Row[] = [];
    for (const part of parts) rows.push(...(await part()));
    const entries = rows
      .map((e) => ({ ...e, at: new Date(e.at).toISOString() }))
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
      .slice(0, q.limit);
    return { entries, scope: whole ? 'business' : 'mine' };
  }
}

function formatMinor(minor: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
    }).format(minor / 100);
  } catch {
    return (minor / 100).toFixed(2);
  }
}
