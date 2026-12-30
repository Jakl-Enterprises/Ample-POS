import Link from "next/link";
import type { ReactNode } from "react";
import { ClosedRail, PanelFrame } from "./panel-frame";
import { PanelPendingProvider } from "./panel-pending";

/**
 * The right sidebar's contents for an open item. A list page shows it when `?open=<id>` is in the address,
 * so it survives a reload and can be linked to (search opens items this way). On a wide screen it's docked
 * to the window's right edge and can be collapsed to a rail; on a phone or tablet it fills the screen.
 * Close goes back to the list with the same search and filters.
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
    <PanelFrame
      title={title}
      closeHref={closeHref}
      heading={
        <>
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
        </>
      }
    >
      {children}
    </PanelFrame>
  );
}

/** A list page and its right sidebar: the open item, or the rail when nothing is open. */
export function WithPanel({
  panel,
  children,
}: {
  panel: ReactNode | null;
  children: ReactNode;
}) {
  return (
    <PanelPendingProvider>
      {children}
      {/* Docked to the window's right edge by the hub shell; the page leaves room for it. */}
      {panel ?? <ClosedRail />}
    </PanelPendingProvider>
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
