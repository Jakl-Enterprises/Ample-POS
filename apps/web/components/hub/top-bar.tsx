'use client';

import Link from 'next/link';
import { BusinessMark } from '../business-mark';
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Icon } from '@/components/icons';
import type { TopMenu } from '@/lib/menu';
import { useActive } from './active';

export interface TopBarProps {
  base: string;
  businessName: string;
  /** The uploaded logo (member-only route), or null to show the first letter. */
  logoSrc: string | null;
  menus: TopMenu[];
  person: { name: string; role: string };
  clockHref: string | null;
  /** Business settings kept in the account menu (Modules, Card payments, Subscription), for whoever may manage them. */
  accountLinks: { label: string; href: string }[];
  admin: boolean;
  signOut: () => Promise<void>;
}

/** The bar across the top: the business, the main menus, Clock In/Out and the signed-in person. */
export function TopBar({ base, businessName, logoSrc, menus, person, clockHref, accountLinks, admin, signOut }: TopBarProps) {
  const { onDashboard, menu: current } = useActive(base, menus);
  const [open, setOpen] = useState(false);
  const path = usePathname();
  useEffect(() => setOpen(false), [path]);

  const tab = (active: boolean) =>
    `rounded-lg px-3 py-1.5 text-sm whitespace-nowrap transition ${active ? 'bg-navy-tint font-semibold text-navy' : 'text-stone-700 hover:bg-stone-100 hover:text-stone-900'}`;

  return (
    <header className="relative z-30 shrink-0 border-b border-stone-200 bg-white">
      <div className="flex h-16 items-center gap-3 px-3 sm:px-4">
        <Link href={base} className="flex min-w-0 shrink-0 items-center gap-2.5" aria-label={`${businessName} dashboard`}>
          <BusinessMark
            name={businessName}
            src={logoSrc}
            className={`h-9 w-9 shrink-0 rounded-lg text-sm ${logoSrc ? 'border border-stone-200' : 'bg-navy text-white'}`}
          />
          <span className="hidden min-w-0 sm:block">
            <span className="block max-w-[11rem] truncate text-sm font-bold text-navy">{businessName}</span>
            <span className="block text-[10px] font-semibold tracking-wider text-brand uppercase">Ample POS</span>
          </span>
        </Link>

        <nav aria-label="Main" className="ml-2 hidden min-w-0 flex-1 items-center gap-0.5 overflow-x-auto lg:flex">
          <Link href={base} aria-current={onDashboard ? 'page' : undefined} className={tab(onDashboard)}>
            Dashboard
          </Link>
          {menus.map((m) => (
            <Link key={m.title} href={m.pages[0]!.href} aria-current={current === m ? 'true' : undefined} className={tab(current === m)}>
              {m.title}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-2">
          {clockHref && (
            <Link href={clockHref} className="hidden items-center gap-1.5 rounded-full border border-navy/20 bg-navy-tint px-3.5 py-1.5 text-sm font-medium text-navy hover:bg-navy-soft sm:inline-flex">
              <Icon name="clock" className="h-4 w-4" />
              Clock In/Out
            </Link>
          )}
          <AccountMenu base={base} person={person} admin={admin} signOut={signOut} clockHref={clockHref} accountLinks={accountLinks} />
          <button
            type="button"
            className="rounded-lg border border-stone-200 p-2 text-stone-700 lg:hidden"
            aria-expanded={open}
            aria-label={open ? 'Close menu' : 'Open menu'}
            onClick={() => setOpen((o) => !o)}
          >
            <Icon name={open ? 'close' : 'menu'} />
          </button>
        </div>
      </div>

      {/* Phones and tablets: every menu and its pages, tucked away. */}
      {open && (
        <nav aria-label="Main" className="max-h-[75vh] space-y-4 overflow-y-auto border-t border-stone-200 bg-stone-50 px-4 py-4 lg:hidden">
          <Link href={base} className={`block ${tab(onDashboard)}`}>
            Dashboard
          </Link>
          {menus.map((m) => (
            <div key={m.title}>
              <p className="px-3 pb-1 text-[11px] font-semibold tracking-wider text-stone-500 uppercase">{m.title}</p>
              <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
                {m.pages.map((p) => (
                  <Link key={p.href} href={p.href} className={tab(false)}>
                    {p.label}
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </nav>
      )}
    </header>
  );
}

function AccountMenu({ base, person, admin, signOut, clockHref, accountLinks }: Pick<TopBarProps, 'base' | 'person' | 'admin' | 'signOut' | 'clockHref' | 'accountLinks'>) {
  const ref = useRef<HTMLDetailsElement>(null);
  const path = usePathname();
  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [path]);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
    };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);
  const item = 'block rounded-md px-3 py-2 text-sm text-stone-700 hover:bg-stone-100';
  return (
    <details ref={ref} className="relative">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-stone-100 [&::-webkit-details-marker]:hidden">
        <span className="flex h-9 w-9 items-center justify-center rounded-full border border-stone-200 bg-white text-sm font-semibold text-navy uppercase">
          {person.name.slice(0, 1)}
        </span>
        <span className="hidden text-right md:block">
          <span className="block max-w-[10rem] truncate text-sm font-semibold text-stone-900">{person.name}</span>
          <span className="block text-[11px] text-stone-500">{person.role}</span>
        </span>
      </summary>
      <div className="absolute right-0 z-40 mt-2 w-56 rounded-xl border border-stone-200 bg-white p-1.5 shadow-lg">
        {clockHref && (
          <a href={clockHref} className={`${item} sm:hidden`}>
            Clock In/Out
          </a>
        )}
        <a href="/account" className={item}>
          Your account
        </a>
        {accountLinks.length > 0 && (
          <div className="my-1 border-y border-stone-100 py-1">
            {accountLinks.map((l) => (
              <a key={l.href} href={l.href} className={item}>
                {l.label}
              </a>
            ))}
          </div>
        )}
        <a href="/businesses" className={item}>
          Switch business
        </a>
        {admin && (
          <a href="/platform" className={item}>
            Admin Dashboard
          </a>
        )}
        <form action={signOut} className="border-t border-stone-100 pt-1">
          <button className={`${item} w-full text-left`}>Sign out</button>
        </form>
      </div>
    </details>
  );
}
