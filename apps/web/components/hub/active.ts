'use client';

import { usePathname } from 'next/navigation';
import type { MenuPage, TopMenu } from '@/lib/menu';

const under = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

/**
 * The page you're on: the menu page whose address is the longest match for the current one
 * (Suppliers at /purchasing/suppliers beats Purchase orders at /purchasing), or one it lists in `also`.
 * The dashboard only when you're exactly on it.
 */
export function activePage(path: string, base: string, menus: TopMenu[]): { menu: TopMenu | null; page: MenuPage | null } {
  if (path === base) return { menu: null, page: null };
  let best: { menu: TopMenu; page: MenuPage; length: number } | null = null;
  for (const menu of menus) {
    for (const page of menu.pages) {
      for (const href of [page.href, ...(page.also ?? [])]) {
        if (under(path, href) && (!best || href.length > best.length)) best = { menu, page, length: href.length };
      }
    }
  }
  return best ? { menu: best.menu, page: best.page } : { menu: null, page: null };
}

export function useActive(base: string, menus: TopMenu[]) {
  const path = usePathname();
  return { path, onDashboard: path === base, ...activePage(path, base, menus) };
}
