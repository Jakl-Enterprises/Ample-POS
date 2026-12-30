"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { PanelLoading, usePanelPending } from "./panel-pending";

/** Where a list page remembers its last opened item, for the rail's "reopen" button (this tab only). */
const lastKey = (pathname: string) => `ample:panel:${pathname}`;
/** How long the slide-out plays before the list address is loaded. Matches `.side-panel-closing`. */
const CLOSE_MS = 160;

const reducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const wide = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(min-width: 1024px)").matches;

/**
 * The right sidebar around an open item. On a wide screen it's docked to the window's right edge, the full
 * height under the menus; Collapse folds it to a thin rail (the item stays open and nothing typed is lost) and
 * Close slides it shut. On a phone or tablet it fills the screen. Escape closes it unless someone is typing.
 */
export function PanelFrame({
  title,
  heading,
  closeHref,
  children,
}: {
  title: string;
  heading: ReactNode;
  closeHref: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const openParam = useSearchParams().get("open");
  const { pending } = usePanelPending();
  // Another row was just clicked: show its name and a loading body until the server sends it.
  const loading = pending !== null && pending.id !== openParam;
  const [collapsed, setCollapsed] = useState(false);
  const [closing, setClosing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Another item opened (a row clicked or ticked): show it, even if the last one was folded away.
  useEffect(() => {
    setCollapsed(false);
    setClosing(false);
  }, [title]);
  useEffect(() => () => clearTimeout(timer.current), []);

  // Remember the open item (not its Edit mode) so the rail can bring it back after it's closed.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.get("open")) return;
    params.delete("edit");
    try {
      sessionStorage.setItem(
        lastKey(pathname),
        JSON.stringify({ href: `${pathname}?${params}`, title }),
      );
    } catch {
      // Storage can be off (private windows); the rail then just has nothing to reopen.
    }
  }, [pathname, title]);

  const close = useCallback(() => {
    if (closing) return;
    if (reducedMotion() || !wide() || collapsed) {
      router.replace(closeHref, { scroll: false });
      return;
    }
    setClosing(true);
    timer.current = setTimeout(
      () => router.replace(closeHref, { scroll: false }),
      CLOSE_MS,
    );
  }, [closing, collapsed, closeHref, router]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const el = document.activeElement;
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement
      )
        return;
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  const folded = collapsed && !loading;
  return (
    <>
      {folded && (
        <Rail
          label={`Show ${title}`}
          title={title}
          onClick={() => setCollapsed(false)}
          icon="expand"
        />
      )}
      {/* Kept mounted while folded, so a half-filled form survives Collapse. */}
      <aside
        aria-label={loading ? pending.title : title}
        aria-busy={loading || undefined}
        hidden={folded}
        className={`${folded ? "" : `side-panel ${closing ? "side-panel-closing" : ""}`} fixed inset-0 z-50 flex flex-col bg-white lg:absolute lg:inset-y-0 lg:right-0 lg:left-auto lg:z-20 lg:w-[26rem] lg:border-l lg:border-stone-200 lg:shadow-[-8px_0_16px_-12px_rgb(0_0_0/0.18)]`}
      >
        <header className="flex items-start justify-between gap-2 border-b border-stone-200 px-5 py-4">
          <div className="min-w-0">
            {loading ? (
              <h2 className="truncate text-lg font-semibold text-navy">
                {pending.title}
              </h2>
            ) : (
              heading
            )}
          </div>
          <div className="-mr-2 flex shrink-0 items-center">
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              aria-label="Collapse panel"
              title="Collapse panel"
              className="hidden rounded-lg p-2 text-stone-500 hover:bg-stone-100 hover:text-stone-800 lg:block"
            >
              <Chevron direction="right" />
            </button>
            <Link
              href={closeHref}
              scroll={false}
              replace
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0)
                  return;
                e.preventDefault();
                close();
              }}
              aria-label="Close"
              title="Close"
              className="rounded-lg p-2 text-stone-500 hover:bg-stone-100 hover:text-stone-800"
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
          </div>
        </header>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {loading && <PanelLoading />}
          {/* Kept mounted (hidden) while the next item loads, in case the load fails. */}
          <div hidden={loading} className="space-y-5">
            {children}
          </div>
        </div>
      </aside>
    </>
  );
}

/**
 * The rail on a list page with nothing open: it keeps the sidebar's place and reopens the last item opened
 * here in this tab. Wide screens only.
 */
export function ClosedRail() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const { pending } = usePanelPending();
  const [last, setLast] = useState<{ href: string; title: string } | null>(
    null,
  );
  useEffect(() => {
    try {
      const saved = JSON.parse(
        sessionStorage.getItem(lastKey(pathname)) ?? "null",
      );
      // Only an address on this same page, in case storage holds something odd.
      setLast(
        saved &&
          typeof saved.href === "string" &&
          saved.href.startsWith(`${pathname}?`)
          ? saved
          : null,
      );
    } catch {
      setLast(null);
    }
  }, [pathname]);
  // An item was just clicked: slide the sidebar in now, with a loading body.
  if (pending)
    return (
      <PanelFrame
        title={pending.title}
        heading={null}
        closeHref={search ? `${pathname}?${search}` : pathname}
      >
        {null}
      </PanelFrame>
    );
  if (!last)
    return <Rail label="Open an item to see it here" title="" icon="expand" />;
  return (
    <Rail
      label={`Reopen ${last.title}`}
      title={last.title}
      icon="expand"
      onClick={() => router.push(last.href, { scroll: false })}
    />
  );
}

function Rail({
  label,
  title,
  icon,
  onClick,
}: {
  label: string;
  title: string;
  icon: "expand";
  onClick?: () => void;
}) {
  return (
    <aside className="side-rail absolute inset-y-0 right-0 z-20 hidden w-12 border-l border-stone-200 bg-white lg:block">
      <button
        type="button"
        onClick={onClick}
        disabled={!onClick}
        aria-label={label}
        title={label}
        className="flex h-full w-full flex-col items-center gap-3 py-4 text-stone-500 enabled:hover:bg-stone-50 enabled:hover:text-navy disabled:cursor-default disabled:text-stone-300"
      >
        {icon === "expand" && <Chevron direction="left" />}
        {title && (
          <span className="max-h-[60vh] truncate text-sm font-medium text-navy [writing-mode:vertical-rl]">
            {title}
          </span>
        )}
      </button>
    </aside>
  );
}

function Chevron({ direction }: { direction: "left" | "right" }) {
  return (
    <svg
      viewBox="0 0 20 20"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path
        d={direction === "right" ? "M8 5l5 5-5 5" : "M12 5l-5 5 5 5"}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
