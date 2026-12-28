'use client';

import { useEffect, useState } from 'react';
import { quickKeys, type CatalogHit, type QuickKeyItem, type QuickKeys } from '../../sales-actions';

const FAVOURITES = '';

/**
 * Tappable product buttons beside the cart: a Favourites tab (products marked on their
 * product page) and one tab per category. A product with several variants opens a row
 * of variant buttons; one with a single variant goes straight into the cart.
 */
export function QuickKeysPanel({ tenantId, money, onAdd }: { tenantId: string; money: (n: number) => string; onAdd: (hit: CatalogHit) => void }) {
  const [tab, setTab] = useState<string | null>(null);
  const [data, setData] = useState<QuickKeys | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    quickKeys(tenantId, tab || undefined).then((r) => {
      if (!live) return;
      if (!r.ok) return setError(r.error);
      setError('');
      // First load: start on Favourites if there are any, otherwise the first category.
      if (tab === null && r.data.favourites === 0 && r.data.categories.length) return setTab(r.data.categories[0]!.name);
      setData(r.data);
    });
    return () => {
      live = false;
    };
  }, [tenantId, tab]);

  if (error) return <p className="text-sm text-red-700">{error}</p>;
  if (!data || (!data.favourites && !data.categories.length)) return null;

  const current = tab ?? FAVOURITES;
  const tabs = [...(data.favourites ? [{ key: FAVOURITES, label: 'Favourites' }] : []), ...data.categories.map((c) => ({ key: c.name, label: c.name }))];

  const tap = (item: QuickKeyItem) => {
    if (item.variants.length === 1) {
      const v = item.variants[0]!;
      setOpen(null);
      return onAdd({ variantId: v.id, label: v.name === 'Default' ? item.name : `${item.name} — ${v.name}`, sku: v.sku, priceMinor: v.priceMinor });
    }
    setOpen(open === item.id ? null : item.id);
  };

  const openItem = data.items.find((i) => i.id === open);

  return (
    <section className="card space-y-3 p-3" aria-label="Quick keys">
      <div className="flex gap-1 overflow-x-auto pb-1" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.key || 'favourites'}
            role="tab"
            aria-selected={current === t.key}
            onClick={() => {
              setOpen(null);
              setTab(t.key);
            }}
            className={`whitespace-nowrap rounded-md px-3 py-1.5 text-sm ${
              current === t.key ? 'bg-navy-tint font-medium text-navy' : 'text-stone-600 hover:bg-stone-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {data.items.length === 0 ? (
        <p className="text-sm text-stone-500">Nothing to show here.</p>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
          {data.items.map((item) => {
            const prices = item.variants.map((v) => v.priceMinor);
            const low = Math.min(...prices);
            return (
              <button
                key={item.id}
                onClick={() => tap(item)}
                aria-expanded={item.variants.length > 1 ? open === item.id : undefined}
                className={`flex min-h-16 flex-col justify-between rounded-lg border px-3 py-2 text-left text-sm hover:border-brand ${
                  open === item.id ? 'border-brand bg-brand-soft' : 'border-stone-200 bg-white'
                }`}
              >
                <span className="line-clamp-2 font-medium">{item.name}</span>
                <span className="text-stone-500">
                  {item.variants.length > 1 ? `${item.variants.length} options · from ${money(low)}` : money(low)}
                </span>
              </button>
            );
          })}
        </div>
      )}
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
      {data.more && <p className="text-xs text-stone-500">Showing the first 200. Search above to find the rest.</p>}
    </section>
  );
}
