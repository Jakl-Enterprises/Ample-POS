import type { IconName } from '@/components/icons';
import type { NavSection } from './types';

/** One page in the menus, with its full address in this business. */
export interface MenuPage {
  /** The page's path within the business, as quick links store it ('/' is the dashboard). */
  path: string;
  href: string;
  label: string;
  icon: IconName;
  /** Other pages under which this one stays lit (Locations & taxes under Business details). */
  also?: string[];
}

/** A top menu: its sub-menu row is `pages`; the menu itself opens the first one. */
export interface TopMenu {
  title: string;
  pages: MenuPage[];
}

const ICONS: Record<string, IconName> = {
  '/': 'dashboard',
  '/sales/register': 'cart',
  '/sales': 'receipt',
  '/sales-history': 'list',
  '/receipts': 'receipt',
  '/registers': 'register',
  '/gift-cards': 'gift',
  '/catalog': 'box',
  '/catalog/categories': 'tag',
  '/catalog/departments': 'building',
  '/inventory': 'layers',
  '/inventory/counts': 'clipboard',
  '/purchasing': 'truck',
  '/purchasing/suppliers': 'building',
  '/customers': 'users',
  '/rewards': 'star',
  '/rewards/members': 'users',
  '/rewards/redemptions': 'list',
  '/rewards/settings': 'settings',
  '/team': 'idcard',
  '/roles': 'shield',
  '/clock': 'clock',
  '/timecards': 'clock',
  '/schedule': 'calendar',
  '/reports': 'chart',
  '/business': 'building',
  '/tools': 'settings',
  '/devices': 'device',
  '/payments': 'card',
  '/sync': 'sync',
  '/billing': 'card',
  '/import': 'upload',
  '/developers': 'code',
  '/audit': 'list',
};

/** The dashboard, as a page: the first top menu and a quick link. */
export const dashboardPage = (base: string): MenuPage => ({ path: '/', href: base, label: 'Dashboard', icon: 'dashboard' });

/** The top menus from the server's navigation: Dashboard first, then each group with its pages. */
export function topMenus(base: string, sections: NavSection[]): TopMenu[] {
  return sections.map((s) => ({
    title: s.title,
    pages: s.items.map((item) => ({
      path: item.path,
      href: `${base}${item.path}`,
      label: item.label,
      icon: ICONS[item.path] ?? 'link',
      also: item.alsoActive?.map((p) => `${base}${p}`),
    })),
  }));
}

/** Every page someone can put in their sidebar: the dashboard and every page in their menus. */
export function linkablePages(base: string, menus: TopMenu[]): MenuPage[] {
  return [dashboardPage(base), ...menus.flatMap((m) => m.pages)];
}
