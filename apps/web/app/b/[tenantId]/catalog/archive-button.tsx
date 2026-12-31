"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { setItemStatus } from "../catalog-actions";

/** How long the bar takes to fill before the item is archived. */
const HOLD_MS = 5000;

/**
 * Archive item: clicking starts a bar filling across the button; when it's full (five seconds) the item is
 * archived. Clicking again before then cancels. An archived item is hidden from the list and the register,
 * keeps its history, and comes back with Restore item (find it with the Archived status filter).
 */
export function ArchiveButton({
  tenantId,
  productId,
  version,
  archived,
}: {
  tenantId: string;
  productId: string;
  version: number;
  archived: boolean;
}) {
  const [counting, setCounting] = useState(false);
  const [left, setLeft] = useState(HOLD_MS);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const tick = useRef<ReturnType<typeof setInterval>>(undefined);

  const stop = () => {
    clearTimeout(timer.current);
    clearInterval(tick.current);
    setCounting(false);
    setLeft(HOLD_MS);
  };
  useEffect(() => stop, []);
  // Another item opened in the sidebar: never carry a running countdown over to it.
  useEffect(() => stop, [productId]);

  const save = (status: "active" | "archived") =>
    startTransition(async () => {
      setError(null);
      const result = await setItemStatus(tenantId, productId, version, status);
      if (result?.error) setError(result.error);
    });

  if (archived)
    return (
      <div className="space-y-1">
        <button type="button" className="btn-secondary w-full" disabled={pending} onClick={() => save("active")}>
          {pending ? "Restoring…" : "Restore item"}
        </button>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </div>
    );

  const start = () => {
    const began = Date.now();
    setCounting(true);
    tick.current = setInterval(() => setLeft(Math.max(0, HOLD_MS - (Date.now() - began))), 250);
    timer.current = setTimeout(() => {
      stop();
      save("archived");
    }, HOLD_MS);
  };

  return (
    <div className="space-y-1">
      <button
        type="button"
        disabled={pending}
        onClick={() => (counting ? stop() : start())}
        aria-label={counting ? `Archiving in ${Math.ceil(left / 1000)} seconds. Click to cancel.` : "Archive item"}
        className="relative w-full overflow-hidden rounded-lg border border-red-300 bg-white px-3.5 py-2 text-sm font-medium text-red-700 shadow-xs transition hover:bg-red-50 disabled:opacity-50"
      >
        {/* The bar: fills over five seconds once clicked. */}
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-0 bg-red-100"
          style={{ width: counting ? "100%" : "0%", transition: counting ? `width ${HOLD_MS}ms linear` : "none" }}
        />
        <span className="relative flex items-center justify-center gap-1.5">
          <ArchiveIcon />
          {pending ? "Archiving…" : counting ? `Archiving in ${Math.ceil(left / 1000)}s · click to cancel` : "Archive item"}
        </span>
      </button>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}

function ArchiveIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M3 5h14v3H3zM4.5 8v7.5h11V8M8 11h4" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
