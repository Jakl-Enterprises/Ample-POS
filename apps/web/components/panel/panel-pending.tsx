"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useOptimistic,
  useTransition,
  type ReactNode,
} from "react";

/** The item someone just clicked, shown at once while the server loads it. */
export interface PendingItem {
  id: string;
  title: string;
}

interface PanelPendingValue {
  pending: PendingItem | null;
  /** Opens an item: the row and sidebar show it straight away, then the address loads. */
  openItem: (href: string, item: PendingItem) => void;
}

const PanelPendingContext = createContext<PanelPendingValue>({
  pending: null,
  openItem: () => {},
});

/**
 * Lets a list and its right sidebar show a clicked item immediately. Loading an item reloads the page from the
 * server, which can take a moment on a busy server; until it arrives the row is marked open and the sidebar
 * shows the item's name with a loading body. The pending item clears itself when the new page arrives (or the
 * load fails), so nothing here outlives the click.
 */
export function PanelPendingProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [pending, setPending] = useOptimistic<PendingItem | null>(null);
  const openItem = useCallback(
    (href: string, item: PendingItem) =>
      startTransition(() => {
        setPending(item);
        router.push(href, { scroll: false });
      }),
    [router, setPending],
  );
  return (
    <PanelPendingContext.Provider value={{ pending, openItem }}>
      {children}
    </PanelPendingContext.Provider>
  );
}

export const usePanelPending = () => useContext(PanelPendingContext);

/** A placeholder for the sidebar's body while an item loads. */
export function PanelLoading() {
  return (
    <div role="status" aria-label="Loading" className="animate-pulse space-y-4 motion-reduce:animate-none">
      <div className="h-40 rounded-lg bg-stone-100" />
      <div className="h-4 w-2/3 rounded bg-stone-100" />
      <div className="h-4 w-1/2 rounded bg-stone-100" />
      <div className="h-24 rounded-lg bg-stone-100" />
    </div>
  );
}
