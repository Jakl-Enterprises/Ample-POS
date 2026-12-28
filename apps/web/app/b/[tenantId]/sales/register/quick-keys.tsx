'use client';

import { useEffect, useState, useTransition } from 'react';
import { findButtonProducts, quickKeys, saveQuickKeys, type CatalogHit, type QuickKeyItem } from '../../sales-actions';

/** Most buttons the register shows (the server's limit). */
const MAX_BUTTONS = 200;

/**
 * The register's product buttons: products the business chose, in its order. A product
 * with several variants opens a row of variant buttons; one with a single variant goes
 * straight into the cart. People who manage the catalog can add, remove and reorder them.
 */
export function QuickKeysPanel({
  tenantId,
  money,
  onAdd,
  canEdit,
}: {
  tenantId: string;
  money: (n: number) => string;
  onAdd: (hit: CatalogHit) => void;
  canEdit: boolean;
}) {
  const [items, setItems] = useState<QuickKeyItem[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  // Edit mode: the buttons being arranged, not yet saved.
  const [draft, setDraft] = useState<QuickKeyItem[] | null>(null);

  useEffect(() => {
    let live = true;
    quickKeys(tenantId).then((r) => {
      if (!live) return;
      if (!r.ok) return setError(r.error);
      setItems(r.data.items);
      setMore(r.data.more);
    });
    return () => {
      live = false;
    };
  }, [tenantId]);

  if (error && !items) return <p className="text-sm text-red-700">{error}</p>;
  if (!items) return null;

  if (draft) {
    return (
      <ButtonEditor
        tenantId={tenantId}
        money={money}
        draft={draft}
        setDraft={setDraft}
        onSaved={(saved) => {
          setItems(saved.items);
          setMore(saved.more);
          setDraft(null);
        }}
      />
    );
  }

  if (!items.length) {
    if (!canEdit) return null;
    return (
      <section className="card flex items-center justify-between gap-3 p-3 text-sm" aria-label="Register buttons">
        <span className="text-stone-500">Add buttons for the products you sell most, so they’re one tap away.</span>
        <button className="btn-secondary whitespace-nowrap" onClick={() => setDraft([])}>
          Add buttons
        </button>
      </section>
    );
  }

  const tap = (item: QuickKeyItem) => {
    if (item.variants.length === 1) {
      const v = item.variants[0]!;
      setOpen(null);
      return onAdd({ variantId: v.id, label: v.name === 'Default' ? item.name : `${item.name} — ${v.name}`, sku: v.sku, priceMinor: v.priceMinor });
    }
    setOpen(open === item.id ? null : item.id);
  };
  const openItem = items.find((i) => i.id === open);

  return (
    <section className="card space-y-3 p-3" aria-label="Register buttons">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
        {items.map((item) => (
          <button
            key={item.id}
            onClick={() => tap(item)}
            aria-expanded={item.variants.length > 1 ? open === item.id : undefined}
            className={`flex min-h-16 flex-col justify-between rounded-lg border px-3 py-2 text-left text-sm hover:border-brand ${
              open === item.id ? 'border-brand bg-brand-soft' : 'border-stone-200 bg-white'
            }`}
          >
            <span className="line-clamp-2 font-medium">{item.name}</span>
            <span className="text-stone-500">{priceLabel(item, money)}</span>
          </button>
        ))}
      </div>
      {openItem && (
        <div className="space-y-2 border-t border-stone-100 pt-3">
          <p className="text-sm font-medium">{openItem.name}</p>
          <div className="flex flex-wrap gap-2">
            {openItem.variants.map((v) => (
              <button
                key={v.id}
                className="btn-secondary"
                onClick={() => {
                  setOpen(null);
                  onAdd({ variantId: v.id, label: `${openItem.name} — ${v.name}`, sku: v.sku, priceMinor: v.priceMinor });
                }}
              >
                {v.name} · {money(v.priceMinor)}
              </button>
            ))}
          </div>
        </div>
      )}
      {(more || canEdit) && (
        <div className="flex items-center justify-between gap-3 text-xs text-stone-500">
          <span>{more ? `Showing the first ${MAX_BUTTONS} buttons.` : ''}</span>
          {canEdit && (
            <button
              className="hover:underline"
              onClick={() => {
                setOpen(null);
                setDraft(items);
              }}
            >
              Edit buttons
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function priceLabel(item: QuickKeyItem, money: (n: number) => string) {
  const low = Math.min(...item.variants.map((v) => v.priceMinor));
  return item.variants.length > 1 ? `${item.variants.length} options · from ${money(low)}` : money(low);
}

/** Add, remove and reorder the buttons, then save them all at once. */
function ButtonEditor({
  tenantId,
  money,
  draft,
  setDraft,
  onSaved,
}: {
  tenantId: string;
  money: (n: number) => string;
  draft: QuickKeyItem[];
  setDraft: (d: QuickKeyItem[] | null) => void;
  onSaved: (saved: { items: QuickKeyItem[]; more: boolean }) => void;
}) {
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<QuickKeyItem[]>([]);
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const q = search.trim();
    if (!q) return setFound([]);
    let live = true;
    const timer = setTimeout(() => {
      findButtonProducts(tenantId, q).then((r) => {
        if (!live) return;
        if (r.ok) setFound(r.data);
        else setError(r.error);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [search, tenantId]);

  const move = (i: number, by: number) => {
    const next = [...draft];
    const [item] = next.splice(i, 1);
    next.splice(i + by, 0, item!);
    setDraft(next);
  };
  const chosen = new Set(draft.map((d) => d.id));
  const results = found.filter((f) => !chosen.has(f.id));
  const full = draft.length >= MAX_BUTTONS;

  const save = () =>
    startTransition(async () => {
      setError('');
      const r = await saveQuickKeys(
        tenantId,
        draft.map((d) => d.id),
      );
      if (r.ok) onSaved(r.data);
      else setError(r.error);
    });

  return (
    <section className="card space-y-3 p-3" aria-label="Edit register buttons">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="font-medium">Register buttons</h2>
        <span className="text-xs text-stone-500">Every register in the business shows these.</span>
      </div>
      {draft.length === 0 ? (
        <p className="text-sm text-stone-500">No buttons yet. Find a product below to add one.</p>
      ) : (
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
          {draft.map((item, i) => (
            <li key={item.id} className="flex min-h-16 flex-col justify-between gap-1 rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm">
              <span className="line-clamp-2 font-medium">{item.name}</span>
              <span className="flex items-center gap-1">
                <button
                  className="rounded px-1.5 text-stone-500 hover:bg-stone-100 disabled:opacity-30"
                  onClick={() => move(i, -1)}
                  disabled={i === 0}
                  aria-label={`Move ${item.name} earlier`}
                >
                  ←
                </button>
                <button
                  className="rounded px-1.5 text-stone-500 hover:bg-stone-100 disabled:opacity-30"
                  onClick={() => move(i, 1)}
                  disabled={i === draft.length - 1}
                  aria-label={`Move ${item.name} later`}
                >
                  →
                </button>
                <button
                  className="ml-auto rounded px-1.5 text-xs text-red-700 hover:bg-red-50"
                  onClick={() => setDraft(draft.filter((d) => d.id !== item.id))}
                  aria-label={`Remove ${item.name}`}
                >
                  Remove
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
      <div className="space-y-2">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={full ? `That’s the most buttons (${MAX_BUTTONS})` : 'Find a product to add, by name or SKU'}
          aria-label="Find a product to add"
          className="input"
          disabled={full}
        />
        {search.trim() && (
          <ul className="max-h-56 divide-y divide-stone-100 overflow-y-auto rounded-md border border-stone-200">
            {results.length === 0 ? (
              <li className="px-3 py-2 text-sm text-stone-500">{found.length ? 'Those already have buttons.' : 'No products match.'}</li>
            ) : (
              results.map((p) => (
                <li key={p.id}>
                  <button
                    className="flex w-full justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-stone-50"
                    onClick={() => {
                      setDraft([...draft, p]);
                      setSearch('');
                    }}
                  >
                    <span>+ {p.name}</span>
                    <span className="text-stone-500">{priceLabel(p, money)}</span>
                  </button>
                </li>
              ))
            )}
          </ul>
        )}
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button className="btn" onClick={save} disabled={pending}>
          Save buttons
        </button>
        <button className="btn-secondary" onClick={() => setDraft(null)} disabled={pending}>
          Cancel
        </button>
      </div>
    </section>
  );
}
