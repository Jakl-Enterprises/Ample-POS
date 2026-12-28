import type { ReactNode } from 'react';
import { signOut } from '@/app/session-actions';
import type { MenuPage, TopMenu } from '@/lib/menu';
import { GlobalSearch } from './global-search';
import { Sidebar } from './sidebar';
import { SubMenu } from './sub-menu';
import { TopBar } from './top-bar';
import { VisitTracker } from './visit-tracker';

/**
 * A business's frame: the top bar with its menus, the open menu's sub-menu row, the person's own quick links
 * on the left, and the global search over the page. Sections are set apart by shading: a light grey page with
 * white bars and cards.
 */
export function HubShell({
  tenantId,
  base,
  businessName,
  logoSrc,
  menus,
  quickLinks,
  pages,
  person,
  accountLinks,
  admin,
  sidebarCollapsed,
  readOnly,
  children,
}: {
  tenantId: string;
  base: string;
  businessName: string;
  logoSrc: string | null;
  menus: TopMenu[];
  quickLinks: MenuPage[];
  pages: MenuPage[];
  person: { name: string; role: string };
  accountLinks: { label: string; href: string }[];
  admin: boolean;
  sidebarCollapsed: boolean;
  readOnly: boolean;
  children: ReactNode;
}) {
  const clock = pages.find((p) => p.path === '/clock');
  return (
    // The bars stay put and each side scrolls on its own, so the sidebar's buttons are always in reach.
    <div className="flex h-dvh flex-col bg-stone-100/70">
      {/* The read-only support view isn't the person's own use, so it isn't counted. */}
      {!readOnly && <VisitTracker tenantId={tenantId} base={base} />}
      <TopBar base={base} businessName={businessName} logoSrc={logoSrc} menus={menus} person={person} clockHref={clock?.href ?? null} accountLinks={accountLinks} admin={admin} signOut={signOut} />
      <SubMenu base={base} menus={menus} />
      <div className="flex min-h-0 flex-1">
        <Sidebar
          tenantId={tenantId}
          base={base}
          menus={menus}
          links={quickLinks}
          pages={pages}
          collapsed={sidebarCollapsed}
          admin={admin}
          readOnly={readOnly}
        />
        <div className="min-w-0 flex-1 overflow-y-auto" id="hub-content">
          <div className="sticky top-0 z-10 border-b border-stone-200 bg-stone-50 px-4 py-3 sm:px-6">
            <GlobalSearch tenantId={tenantId} />
          </div>
          <main className="mx-auto max-w-6xl px-4 py-8 sm:px-8">{children}</main>
        </div>
      </div>
    </div>
  );
}
