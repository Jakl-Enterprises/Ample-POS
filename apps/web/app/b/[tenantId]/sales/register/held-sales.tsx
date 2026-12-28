'use client';

import type { HeldSaleSummary } from '../../sales-actions';

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** Sales parked at this location, with Resume and Discard. Resuming needs an empty cart. */
export function HeldSalesPanel({
  held,
  cartEmpty,
  disabled,
  onResume,
  onDiscard,
  onClose,
}: {
  held: HeldSaleSummary[];
  cartEmpty: boolean;
  disabled: boolean;
  onResume: (id: string) => void;
  onDiscard: (id: string) => void;
  onClose: () => void;
}) {
  return (
    <section className="card space-y-3" aria-label="Held sales">
      <div className="flex items-baseline justify-between">
        <h2 className="font-medium">Held sales</h2>
        <button className="text-sm text-stone-500 hover:underline" onClick={onClose}>
          Close
        </button>
      </div>
      {!cartEmpty && <p className="text-sm text-amber-800">Hold or clear the current cart before resuming another sale.</p>}
      {held.length === 0 ? (
        <p className="text-sm text-stone-500">No sales are on hold.</p>
      ) : (
        <ul className="divide-y divide-stone-100">
          {held.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0 text-sm">
                <p className="font-medium">{h.label || `Held at ${time(h.createdAt)}`}</p>
                <p className="text-stone-500">
                  {h.itemCount} {h.itemCount === 1 ? 'item' : 'items'}
                  {h.customerName && ` · ${h.customerName}`}
                  {` · ${time(h.createdAt)}`}
                  {h.heldBy && ` by ${h.heldBy}`}
                </p>
              </div>
              <div className="flex gap-2">
                <button className="btn" disabled={disabled || !cartEmpty} onClick={() => onResume(h.id)}>
                  Resume
                </button>
                <button
                  className="btn-secondary"
                  disabled={disabled}
                  onClick={() => {
                    if (window.confirm(`Discard ${h.label ? `“${h.label}”` : 'this held sale'}? Its cart can’t be brought back.`)) onDiscard(h.id);
                  }}
                >
                  Discard
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
