'use client';

import Link from 'next/link';
import { Icon } from '@/components/icons';
import type { TopMenu } from '@/lib/menu';
import { useActive } from './active';

/** The open menu's pages, as a row of tabs under the top bar. Pages keep their own tabs for a third level. */
export function SubMenu({ base, menus }: { base: string; menus: TopMenu[] }) {
  const { menu, page } = useActive(base, menus);
  if (!menu || menu.pages.length < 2) return null;
  return (
    <nav aria-label={menu.title} className="hidden shrink-0 border-b border-stone-200 bg-white lg:block">
      <div className="flex justify-center gap-1 overflow-x-auto px-4 py-2">
        {menu.pages.map((p) => {
          const active = p === page;
          return (
            <Link
              key={p.href}
              href={p.href}
              aria-current={active ? 'page' : undefined}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm whitespace-nowrap transition ${active ? 'bg-navy font-medium text-white shadow-sm' : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'}`}
            >
              <Icon name={p.icon} className="h-4 w-4" />
              {p.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
