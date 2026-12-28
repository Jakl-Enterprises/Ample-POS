import Link from 'next/link';
import { cookies } from 'next/headers';
import { Icon } from '@/components/icons';
import { storeCookie } from '@/components/hub/store-cookie';
import { StorePicker } from '@/components/hub/store-picker';
import { api } from '@/lib/api';
import { linkablePages, topMenus, type MenuPage } from '@/lib/menu';
import { formatMoney } from '@/lib/money';
import { addDays, formatDateTime, formatDay, homeTimeZone, localDate } from '@/lib/time';
import { can, type CurrentTenant, type Device, type Location, type Member, type NavSection } from '@/lib/types';

interface SalesWeek {
  days: { date: string; salesCount: number; netMinor: number }[];
  totals: { salesCount: number; netMinor: number };
}

interface Summary {
  sales?: { count: number; netMinor: number };
  lowStock?: { count: number };
  staff?: { clockedIn?: number; scheduled?: number };
  receiving?: { open: number; overdue: number; arrivingToday: number };
}

interface Activity {
  scope: 'business' | 'mine';
  entries: { kind: 'sale' | 'refund' | 'delivery' | 'change'; at: string; who: string | null; text: string; href: string | null }[];
}

/** Quick actions shown until someone has used the hub enough to rank their own. */
const STARTERS = ['/sales/register', '/catalog', '/customers', '/inventory', '/reports', '/clock'];

export default async function Dashboard({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = await params;
  const base = `/b/${tenantId}`;
  const [current, nav, locations] = await Promise.all([
    api<CurrentTenant>('/tenant', { tenantId }),
    api<{ sections: NavSection[] }>('/navigation', { tenantId }),
    api<Location[]>('/locations', { tenantId }),
  ]);
  const perms = current.membership.permissions;
  const on = new Set(current.enabledModules);

  // The store filter: remembered per computer; a store that's gone falls back to all.
  const chosen = (await cookies()).get(storeCookie(tenantId))?.value ?? '';
  const stores = locations.filter((l) => !l.archivedAt);
  const store = stores.find((l) => l.id === chosen) ?? null;
  const at = store ? `locationId=${store.id}` : '';
  const zone = store?.timezone ?? homeTimeZone(locations);

  const [summary, activity, ranked, devices, members] = await Promise.all([
    api<Summary>(`/dashboard/summary?${at}`, { tenantId }).catch(() => ({}) as Summary),
    api<Activity>(`/dashboard/activity?limit=12&${at}`, { tenantId }).catch(() => null),
    api<{ pages: { path: string; visits: number }[] }>('/quick-links/ranked', { tenantId }).catch(() => ({ pages: [] })),
    can(perms, 'devices.manage') ? api<Device[]>('/devices', { tenantId }).catch(() => null) : Promise.resolve(null),
    can(perms, 'members.read') ? api<Member[]>('/members', { tenantId }).catch(() => null) : Promise.resolve(null),
  ]);

  const today = localDate(new Date(), zone);
  const from = addDays(today, -6);
  const week =
    on.has('reporting') && on.has('pos') && can(perms, 'reports.read')
      ? await api<SalesWeek>(`/reports/sales?from=${from}&to=${today}${store ? `&locationId=${store.id}` : ''}`, { tenantId }).catch(() => null)
      : null;
  const money = (n: number) => formatMoney(n, current.tenant.currency);

  // Quick actions: the person's most-opened pages, topped up with starters they can open.
  const pages = linkablePages(base, topMenus(base, nav.sections));
  const byPath = new Map(pages.map((p) => [p.path, p]));
  const actions: { page: MenuPage; visits: number }[] = ranked.pages.flatMap((r) => (byPath.has(r.path) ? [{ page: byPath.get(r.path)!, visits: r.visits }] : []));
  const usedRanking = actions.length > 0;
  for (const path of STARTERS) {
    if (actions.length >= 6) break;
    const page = byPath.get(path);
    if (page && !actions.some((a) => a.page.path === path)) actions.push({ page, visits: 0 });
  }
  actions.splice(6);

  const steps = [
    { done: current.enabledModules.length > 0, label: 'Choose the modules your business uses', href: `${base}/tools`, show: can(perms, 'modules.manage') },
    { done: locations.length > 0, label: 'Add your first location', href: `${base}/locations`, show: can(perms, 'locations.manage') },
    { done: (devices?.length ?? 0) > 0, label: 'Pair a register or handheld', href: `${base}/devices`, show: devices !== null },
    { done: (members?.length ?? 0) > 1, label: 'Invite your team', href: `${base}/team`, show: can(perms, 'members.manage') },
  ].filter((s) => s.show);
  const done = steps.filter((s) => s.done).length;

  const billing = current.billing;
  const trialDays = billing ? Math.max(0, Math.ceil((Date.parse(billing.trialEndsAt) - Date.now()) / 86_400_000)) : 0;
  const status =
    billing?.standing === 'free'
      ? 'Free account'
      : billing?.standing === 'trial'
        ? `Free trial · ${trialDays} day${trialDays === 1 ? '' : 's'} left`
        : billing?.standing === 'active'
          ? 'Subscribed'
          : billing?.standing === 'past_due'
            ? 'Payment problem'
            : billing?.standing === 'lapsed'
              ? 'Trial ended'
              : null;

  const series = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(from, i);
    return { date, net: week?.days.find((d) => d.date === date)?.netMinor ?? 0 };
  });
  const peak = Math.max(1, ...series.map((d) => d.net));
  const where = store ? store.name : stores.length > 1 ? 'All stores' : (stores[0]?.name ?? '');
  const inventoryHref = `${base}/inventory?low=1${store ? `&location=${store.id}` : ''}`;
  const staffHref = byPath.get('/timecards')?.href ?? byPath.get('/schedule')?.href ?? null;

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-navy">{formatDay(today)}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="mt-1 text-sm text-stone-500">
            {current.tenant.name}
            {where ? ` · ${where}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {stores.length > 1 && <StorePicker tenantId={tenantId} stores={stores.map((l) => ({ id: l.id, name: l.name }))} value={store?.id ?? ''} />}
          {status && (
            <Link
              href={can(perms, 'billing.manage') ? `${base}/billing` : base}
              className="rounded-full border border-stone-200 bg-white px-3 py-1 text-sm font-medium text-navy hover:border-navy"
            >
              {status}
            </Link>
          )}
        </div>
      </section>

      {(summary.sales || summary.lowStock || summary.staff || summary.receiving) && (
        <section aria-label="Today at a glance" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {summary.sales && (
            <Card
              icon="chart"
              label="Transactions today"
              value={money(summary.sales.netMinor)}
              note={`${summary.sales.count} transaction${summary.sales.count === 1 ? '' : 's'}, after refunds`}
              href={byPath.get('/reports')?.href ?? byPath.get('/sales-history')?.href ?? null}
            />
          )}
          {summary.lowStock && (
            <Card
              icon="layers"
              label="Inventory"
              value={String(summary.lowStock.count)}
              note={summary.lowStock.count === 1 ? 'item at or below its reorder point' : 'items at or below their reorder point'}
              href={inventoryHref}
              tone={summary.lowStock.count > 0 ? 'warn' : undefined}
            />
          )}
          {summary.staff && (
            <Card
              icon="users"
              label="Employees"
              value={
                summary.staff.clockedIn !== undefined && summary.staff.scheduled !== undefined
                  ? `${summary.staff.clockedIn} / ${summary.staff.scheduled}`
                  : String(summary.staff.clockedIn ?? summary.staff.scheduled ?? 0)
              }
              note={
                summary.staff.clockedIn !== undefined && summary.staff.scheduled !== undefined
                  ? 'clocked in / scheduled today'
                  : summary.staff.clockedIn !== undefined
                    ? 'clocked in now'
                    : 'scheduled today'
              }
              href={staffHref}
            />
          )}
          {summary.receiving && (
            <Card
              icon="truck"
              label="Receiving"
              value={String(summary.receiving.open)}
              note={[
                `open purchase order${summary.receiving.open === 1 ? '' : 's'}`,
                summary.receiving.arrivingToday ? `${summary.receiving.arrivingToday} due today` : '',
                summary.receiving.overdue ? `${summary.receiving.overdue} overdue` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
              href={byPath.get('/purchasing')?.href ?? null}
              tone={summary.receiving.overdue > 0 ? 'warn' : undefined}
            />
          )}
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-6">
          {actions.length > 0 && (
            <section className="card">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="font-semibold">Quick actions</h2>
                <span className="text-xs text-stone-500">{usedRanking ? 'What you open most, last 30 days' : 'These rank themselves as you use the hub'}</span>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {actions.map(({ page }) => (
                  <Link
                    key={page.path}
                    href={page.href}
                    className="flex items-center gap-3 rounded-xl border border-stone-200 bg-stone-50 px-3 py-3 text-sm font-medium hover:border-navy hover:bg-navy-soft"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-brand shadow-xs">
                      <Icon name={page.icon} className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 truncate">{page.label}</span>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {week && (
            <section className="card">
              <div className="flex items-baseline justify-between">
                <h2 className="font-semibold">Transactions this week</h2>
                <span className="text-sm text-stone-500">
                  {money(week.totals.netMinor)} · {week.totals.salesCount} transactions
                </span>
              </div>
              <div className="mt-6 flex h-40 items-end gap-2 sm:gap-3">
                {series.map((d) => (
                  <div key={d.date} className="flex flex-1 flex-col items-center gap-2">
                    <div className="flex h-32 w-full items-end">
                      <div
                        title={`${formatDay(d.date)}: ${money(d.net)}`}
                        className={`w-full rounded-t-md ${d.date === today ? 'bg-navy' : 'bg-navy/20'}`}
                        style={{ height: `${Math.max(3, (d.net / peak) * 100)}%` }}
                      />
                    </div>
                    <span className="text-[11px] text-stone-500">
                      {new Date(`${d.date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {steps.length > 0 && done < steps.length && (
            <section className="card">
              <div className="flex items-baseline justify-between">
                <h2 className="font-semibold">Get set up</h2>
                <span className="text-sm text-stone-500">
                  {done} of {steps.length} done
                </span>
              </div>
              <div className="mt-3 h-1.5 rounded-full bg-stone-100">
                <div className="h-1.5 rounded-full bg-brand transition-all" style={{ width: `${(done / steps.length) * 100}%` }} />
              </div>
              <ul className="mt-4 space-y-1">
                {steps.map((s) => (
                  <li key={s.label}>
                    <Link href={s.href} className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-stone-50">
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] ${s.done ? 'bg-brand text-white' : 'border border-stone-300 text-transparent'}`}
                      >
                        ✓
                      </span>
                      <span className={s.done ? 'text-stone-400 line-through' : ''}>{s.label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <section className="card self-start">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-semibold">Recent activity</h2>
            <span className="text-xs text-stone-500">{activity?.scope === 'mine' ? 'Yours' : 'Whole business'}</span>
          </div>
          {!activity || activity.entries.length === 0 ? (
            <p className="mt-4 text-sm text-stone-500">Nothing yet. Transactions, refunds, deliveries and changes show up here.</p>
          ) : (
            <ol className="mt-3 divide-y divide-stone-100">
              {activity.entries.map((e, i) => {
                const body = (
                  <>
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[e.kind]}`} aria-hidden />
                    <span className="min-w-0">
                      <span className="block text-sm text-stone-800">{e.text}</span>
                      <span className="block text-xs text-stone-500">
                        {formatDateTime(e.at, zone)}
                        {e.who ? ` · ${e.who}` : ''}
                      </span>
                    </span>
                  </>
                );
                return (
                  <li key={`${e.at}-${i}`}>
                    {e.href ? (
                      <Link href={`${base}${e.href}`} className="-mx-2 flex gap-3 rounded-lg px-2 py-2.5 hover:bg-stone-50">
                        {body}
                      </Link>
                    ) : (
                      <div className="flex gap-3 py-2.5">{body}</div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}

const DOT: Record<Activity['entries'][number]['kind'], string> = {
  sale: 'bg-brand',
  refund: 'bg-amber-500',
  delivery: 'bg-navy',
  change: 'bg-stone-300',
};

function Card({
  icon,
  label,
  value,
  note,
  href,
  tone,
}: {
  icon: Parameters<typeof Icon>[0]['name'];
  label: string;
  value: string;
  note: string;
  href: string | null;
  tone?: 'warn';
}) {
  const inner = (
    <>
      <span className="flex items-center justify-between">
        <span className="text-sm font-medium text-stone-600">{label}</span>
        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${tone === 'warn' ? 'bg-amber-50 text-amber-600' : 'bg-navy-tint text-navy'}`}>
          <Icon name={icon} className="h-4 w-4" />
        </span>
      </span>
      <span className="mt-2 block text-2xl font-semibold tracking-tight">{value}</span>
      <span className="mt-0.5 block text-xs text-stone-500">{note}</span>
    </>
  );
  return href ? (
    <Link href={href} className="card block p-5 transition hover:border-navy">
      {inner}
    </Link>
  ) : (
    <div className="card p-5">{inner}</div>
  );
}
