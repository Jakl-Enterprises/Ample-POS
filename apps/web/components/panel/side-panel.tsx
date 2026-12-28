import Link from "next/link";
import type { ReactNode } from "react";
import { PanelKeys } from "./panel-keys";

/**
 * The right-hand editing panel. A list page shows it beside the list when `?open=<id>` is in the address,
 * so it survives a reload and can be linked to (search opens items this way). On a phone or tablet it
 * fills the screen. Close goes back to the list with the same search and filters.
 */
export function SidePanel({
  title,
  subtitle,
  closeHref,
  fullHref,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  closeHref: string;
  fullHref?: string;
  children: ReactNode;
}) {
  return (
    <aside
      aria-label={title}
      className="side-panel fixed inset-0 z-50 flex flex-col bg-white lg:sticky lg:inset-auto lg:top-24 lg:z-auto lg:max-h-[calc(100dvh-13rem)] lg:w-[26rem] lg:shrink-0 lg:rounded-xl lg:border lg:border-stone-200 lg:shadow-sm"
    >
      <PanelKeys closeHref={closeHref} />
      <header className="flex items-start justify-between gap-3 border-b border-stone-200 px-5 py-4">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold text-navy">{title}</h2>
          {subtitle && <div className="text-sm text-stone-500">{subtitle}</div>}
          {fullHref && (
            <Link
              href={fullHref}
              className="text-sm text-brand hover:underline"
            >
              Open full page
            </Link>
          )}
        </div>
        <Link
          href={closeHref}
          scroll={false}
          aria-label="Close"
          className="-mr-2 rounded-lg p-2 text-stone-500 hover:bg-stone-100 hover:text-stone-800"
        >
          <svg
            viewBox="0 0 20 20"
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            aria-hidden="true"
          >
            <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
          </svg>
        </Link>
      </header>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
        {children}
      </div>
    </aside>
  );
}

/** The list and, when one is open, the panel beside it. */
export function WithPanel({
  panel,
  children,
}: {
  panel: ReactNode | null;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-6">
      <div className="min-w-0 flex-1">{children}</div>
      {panel}
    </div>
  );
}

/** The current list address with `open` set to an id, or removed with null; other filters are kept. */
export function panelHref(
  path: string,
  params: Record<string, string | undefined>,
  open: string | null,
) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    if (v && k !== "open") qs.set(k, v);
  if (open) qs.set("open", open);
  const s = qs.toString();
  return s ? `${path}?${s}` : path;
}

/** A small "not found" body, for a link to something deleted or from another business. */
export function PanelMissing({ what }: { what: string }) {
  return (
    <p className="text-sm text-stone-600">
      This {what} wasn’t found. It may have been deleted.
    </p>
  );
}
