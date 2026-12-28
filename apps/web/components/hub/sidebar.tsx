'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, useTransition } from 'react';
import { Icon } from '@/components/icons';
import type { MenuPage, TopMenu } from '@/lib/menu';
import { resetQuickLinks, saveQuickLinks } from '@/app/b/[tenantId]/quick-links-actions';
import { useActive } from './active';
import { SIDEBAR_COOKIE } from './sidebar-cookie';


/**
 * Each person's own quick links, in their order, with Customize and Collapse at the bottom.
 * The choice is saved to their account, so it follows them to any computer; collapsed or not is per browser.
 */
export function Sidebar({
  tenantId,
  base,
  menus,
  links,
  pages,
  collapsed: startCollapsed,
  admin,
  readOnly,
}: {
  tenantId: string;
  base: string;
  menus: TopMenu[];
  links: MenuPage[];
  pages: MenuPage[];
  collapsed: boolean;
  admin: boolean;
  readOnly: boolean;
}) {
  const [collapsed, setCollapsed] = useState(startCollapsed);
  const [customizing, setCustomizing] = useState(false);
  const { onDashboard, page } = useActive(base, menus);
  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `${SIDEBAR_COOKIE}=${next ? 'collapsed' : 'open'}; path=/; max-age=31536000; samesite=lax`;
  };
  const isActive = (p: MenuPage) => (p.path === '/' ? onDashboard : page?.href === p.href);
  const row = (active: boolean) =>
    `flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition ${collapsed ? 'justify-center' : ''} ${active ? 'bg-navy-tint font-semibold text-navy' : 'text-stone-700 hover:bg-stone-100 hover:text-stone-900'}`;

  return (
    <aside
      className={`hidden shrink-0 flex-col border-r border-stone-200 bg-white transition-[width] lg:flex ${collapsed ? 'w-16' : 'w-56'}`}
      aria-label="Quick links"
    >
      {!collapsed && <p className="px-5 pt-4 pb-2 text-[11px] font-semibold tracking-wider text-stone-500 uppercase">Quick nav</p>}
      <nav className={`flex-1 space-y-0.5 overflow-y-auto px-2 ${collapsed ? 'pt-4' : ''}`}>
        {links.map((p) => (
          <Link key={p.href} href={p.href} aria-current={isActive(p) ? 'page' : undefined} className={row(isActive(p))} title={collapsed ? p.label : undefined}>
            <Icon name={p.icon} className={`h-5 w-5 ${isActive(p) ? 'text-navy' : 'text-brand'}`} />
            {!collapsed && <span className="truncate">{p.label}</span>}
          </Link>
        ))}
        {links.length === 0 && !collapsed && <p className="px-3 py-2 text-sm text-stone-500">No links yet. Use Customize to add some.</p>}
        {admin && (
          <a href="/platform" className={`${row(false)} mt-3 border-t border-stone-100 pt-3`} title={collapsed ? 'Admin Dashboard' : undefined}>
            <Icon name="shield" className="h-5 w-5 text-navy" />
            {!collapsed && <span className="truncate">Admin Dashboard</span>}
          </a>
        )}
      </nav>
      <div className="space-y-0.5 border-t border-stone-200 p-2">
        {!readOnly && (
          <button type="button" onClick={() => setCustomizing(true)} className={`${row(false)} w-full text-stone-600`} title={collapsed ? 'Customize' : undefined}>
            <Icon name="pencil" className="h-4 w-4" />
            {!collapsed && 'Customize'}
          </button>
        )}
        <button type="button" onClick={toggle} className={`${row(false)} w-full text-stone-600`} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          <Icon name={collapsed ? 'chevronRight' : 'chevronLeft'} className="h-4 w-4" />
          {!collapsed && 'Collapse'}
        </button>
      </div>
      {customizing && <Customize tenantId={tenantId} links={links} pages={pages} menus={menus} onClose={() => setCustomizing(false)} />}
    </aside>
  );
}

/** Pick links with the boxes, then drag (or use the arrows) to put them in order. */
function Customize({ tenantId, links, pages, menus, onClose }: { tenantId: string; links: MenuPage[]; pages: MenuPage[]; menus: TopMenu[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [chosen, setChosen] = useState<string[]>(links.map((l) => l.path));
  const [dragging, setDragging] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [busy, start] = useTransition();
  const byPath = new Map(pages.map((p) => [p.path, p]));

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const toggle = (path: string) => setChosen((c) => (c.includes(path) ? c.filter((p) => p !== path) : [...c, path]));
  const move = (from: number, to: number) =>
    setChosen((c) => {
      if (to < 0 || to >= c.length) return c;
      const next = [...c];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item!);
      return next;
    });
  const save = () =>
    start(async () => {
      const res = await saveQuickLinks(tenantId, chosen);
      if (res.error) setError(res.error);
      else onClose();
    });
  const reset = () =>
    start(async () => {
      const res = await resetQuickLinks(tenantId);
      if (res.error) setError(res.error);
      else onClose();
    });

  const groups = [{ title: 'Dashboard', pages: pages.filter((p) => p.path === '/') }, ...menus];
  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      className="m-auto w-[min(44rem,calc(100vw-2rem))] rounded-2xl border border-stone-200 p-0 shadow-xl backdrop:bg-stone-900/30"
    >
      <div className="flex items-center justify-between border-b border-stone-200 bg-stone-50 px-5 py-3">
        <h2 className="font-semibold text-navy">Customize your quick links</h2>
        <button type="button" onClick={() => dialog.current?.close()} className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-200" aria-label="Close">
          <Icon name="close" className="h-4 w-4" />
        </button>
      </div>
      <div className="grid gap-5 p-5 sm:grid-cols-2">
        <div>
          <p className="mb-2 text-xs font-semibold tracking-wider text-stone-500 uppercase">Pages</p>
          <div className="max-h-[55vh] space-y-3 overflow-y-auto pr-1">
            {groups.map((g) => (
              <fieldset key={g.title}>
                <legend className="mb-1 text-xs font-medium text-stone-500">{g.title}</legend>
                {g.pages.map((p) => (
                  <label key={p.path} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-stone-50">
                    <input type="checkbox" checked={chosen.includes(p.path)} onChange={() => toggle(p.path)} />
                    <Icon name={p.icon} className="h-4 w-4 text-brand" />
                    {p.label}
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-2 text-xs font-semibold tracking-wider text-stone-500 uppercase">Your order</p>
          <ol className="max-h-[55vh] space-y-1 overflow-y-auto">
            {chosen.map((path, i) => {
              const p = byPath.get(path);
              if (!p) return null;
              return (
                <li
                  key={path}
                  draggable
                  onDragStart={() => setDragging(i)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragging !== null && dragging !== i) {
                      move(dragging, i);
                      setDragging(i);
                    }
                  }}
                  onDragEnd={() => setDragging(null)}
                  className={`flex items-center gap-2 rounded-lg border bg-white px-2 py-1.5 text-sm ${dragging === i ? 'border-navy shadow' : 'border-stone-200'}`}
                >
                  <span className="cursor-grab text-stone-400" aria-hidden="true">
                    <Icon name="grip" className="h-4 w-4" />
                  </span>
                  <Icon name={p.icon} className="h-4 w-4 text-brand" />
                  <span className="flex-1 truncate">{p.label}</span>
                  <button type="button" onClick={() => move(i, i - 1)} disabled={i === 0} className="rounded p-1 text-stone-500 hover:bg-stone-100 disabled:opacity-30" aria-label={`Move ${p.label} up`}>
                    <Icon name="arrowUp" className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => move(i, i + 1)}
                    disabled={i === chosen.length - 1}
                    className="rounded p-1 text-stone-500 hover:bg-stone-100 disabled:opacity-30"
                    aria-label={`Move ${p.label} down`}
                  >
                    <Icon name="arrowDown" className="h-3.5 w-3.5" />
                  </button>
                </li>
              );
            })}
            {chosen.length === 0 && <li className="text-sm text-stone-500">Tick pages on the left to add them.</li>}
          </ol>
        </div>
      </div>
      {error && <p className="px-5 pb-2 text-sm text-red-700">{error}</p>}
      <div className="flex items-center justify-between gap-2 border-t border-stone-200 bg-stone-50 px-5 py-3">
        <button type="button" onClick={reset} disabled={busy} className="text-sm text-stone-600 hover:text-stone-900">
          Use the standard links
        </button>
        <div className="flex gap-2">
          <button type="button" onClick={() => dialog.current?.close()} className="btn-secondary">
            Cancel
          </button>
          <button type="button" onClick={save} disabled={busy} className="btn">
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </dialog>
  );
}
