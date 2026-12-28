import Link from 'next/link';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { HubShell } from '@/components/hub/hub-shell';
import { SIDEBAR_COOKIE } from '@/components/hub/sidebar-cookie';
import { api, ApiError } from '@/lib/api';
import { linkablePages, topMenus } from '@/lib/menu';
import { endSupportView } from '@/app/platform/actions';
import { can, type CurrentTenant, type Me, type NavSection, type TenantBilling } from '@/lib/types';

export default async function TenantLayout({ children, params }: { children: ReactNode; params: Promise<{ tenantId: string }> }) {
  const { tenantId } = await params;
  let current: CurrentTenant;
  let nav: { sections: NavSection[]; account?: { label: string; path: string }[] };
  let me: Me;
  let saved: { paths: string[] };
  let platform: { admin: boolean };
  try {
    [current, nav, me, saved, platform] = await Promise.all([
      api<CurrentTenant>('/tenant', { tenantId }),
      api<{ sections: NavSection[]; account?: { label: string; path: string }[] }>('/navigation', { tenantId }),
      api<Me>('/me'),
      api<{ paths: string[] }>('/quick-links', { tenantId }),
      api<{ admin: boolean }>('/platform/access'),
    ]);
  } catch (err) {
    // Suspended by Ample POS: say so instead of an error page.
    if (err instanceof ApiError && (err.body as { code?: string } | null)?.code === 'business_suspended') {
      return (
        <main className="mx-auto mt-24 max-w-lg space-y-4 px-4 text-center">
          <h1 className="text-2xl font-semibold tracking-tight">This business is suspended</h1>
          <p className="text-stone-600">{err.message}</p>
          <Link href="/businesses" className="btn-secondary">
            Your businesses
          </Link>
        </main>
      );
    }
    throw err;
  }
  const base = `/b/${tenantId}`;

  const menus = topMenus(base, nav.sections);
  const pages = linkablePages(base, menus);
  const byPath = new Map(pages.map((p) => [p.path, p]));
  const quickLinks = saved.paths.flatMap((path) => byPath.get(path) ?? []);
  const role = current.support ? 'Support view' : (me.tenants.find((t) => t.id === tenantId)?.role.name ?? 'Team member');

  return (
    <HubShell
      tenantId={tenantId}
      base={base}
      businessName={current.tenant.name}
      logoSrc={current.logoUpdatedAt ? `${base}/business/logo?v=${encodeURIComponent(current.logoUpdatedAt)}` : null}
      menus={menus}
      quickLinks={quickLinks}
      pages={pages}
      person={{ name: me.user.displayName || me.user.email || 'You', role: current.billing?.standing === 'trial' ? `${role} · Free trial` : role }}
      accountLinks={(nav.account ?? []).map((i) => ({ label: i.label, href: `${base}${i.path}` }))}
      admin={platform.admin}
      sidebarCollapsed={(await cookies()).get(SIDEBAR_COOKIE)?.value === 'collapsed'}
      readOnly={Boolean(current.support)}
    >
      {current.support && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-50 px-5 py-3 text-sm">
          <p>
            <strong className="text-violet-900">Ample POS support view: read-only.</strong>{' '}
            <span className="text-stone-700">
              You see what the owner sees, but nothing can be changed. Ends{' '}
              {new Date(current.support.expiresAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short' })}.
              Reason: {current.support.reason}
            </span>
          </p>
          <form action={endSupportView.bind(null, tenantId)}>
            <button className="btn-secondary">End support view</button>
          </form>
        </div>
      )}
      {!current.support && <BillingBanner billing={current.billing} href={can(current.membership.permissions, 'billing.manage') ? `${base}/billing` : null} />}
      {children}
    </HubShell>
  );
}

/** Trial reminders and payment problems, shown on every page. Only owners get the link to fix them. */
function BillingBanner({ billing, href }: { billing: TenantBilling | null; href: string | null }) {
  if (!billing) return null;
  const days = Math.ceil((Date.parse(billing.trialEndsAt) - Date.now()) / 86_400_000);
  let message: string | null = null;
  let tone = 'border-amber-200 bg-amber-50';
  if (billing.standing === 'lapsed') {
    message = href
      ? 'Your free trial has ended. Paid modules are read-only until you subscribe.'
      : 'The free trial has ended. Paid modules are read-only until the owner subscribes.';
    tone = 'border-red-200 bg-red-50';
  } else if (billing.standing === 'past_due') {
    message = href ? 'Your last payment failed. Update your card to keep everything running.' : 'There is a billing problem; let the owner know.';
    tone = 'border-red-200 bg-red-50';
  } else if (billing.standing === 'trial' && days <= 3 && href) {
    message = `Your free trial ends in ${days} day${days === 1 ? '' : 's'}.`;
  }
  if (!message) return null;
  return (
    <div className={`mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${tone}`}>
      <span>{message}</span>
      {href && (
        <Link href={href} className="btn px-3 py-1.5 text-sm">
          {billing.standing === 'past_due' ? 'Fix billing' : 'Subscribe'}
        </Link>
      )}
    </div>
  );
}
