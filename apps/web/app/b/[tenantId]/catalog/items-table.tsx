"use client";

import { useEffect, useRef, useState } from "react";
import { usePanelPending } from "@/components/panel/panel-pending";
import { formatMoney } from "@/lib/money";
import type { ItemRow } from "@/lib/types";

/**
 * The Items table. Ticking a row selects it for the bulk actions and opens it in the panel (the last one
 * ticked); clicking anywhere else on the row opens it too. The selection survives paging and filtering
 * until it's cleared.
 */
export function ItemsTable({
  tenantId,
  items,
  currency,
  showStock,
  openId,
  openHrefs,
  empty,
}: {
  tenantId: string;
  items: ItemRow[];
  currency: string;
  showStock: boolean;
  openId: string | null;
  openHrefs: Record<string, string>;
  empty: string;
}) {
  const { pending, openItem } = usePanelPending();
  const [selected, setSelected] = useState<string[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const money = (n: number) => formatMoney(n, currency);
  // The clicked row and the sidebar show the item at once; the server fills in its details.
  const open = (id: string) =>
    openItem(openHrefs[id]!, {
      id,
      title: items.find((i) => i.id === id)?.name ?? "",
    });
  const shownOpenId = pending?.id ?? openId;

  const onPage = items.map((i) => i.id);
  const allOnPage =
    onPage.length > 0 && onPage.every((id) => selected.includes(id));
  const someOnPage = onPage.some((id) => selected.includes(id));
  const headerBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (headerBox.current)
      headerBox.current.indeterminate = someOnPage && !allOnPage;
  }, [someOnPage, allOnPage]);

  const toggle = (id: string, on: boolean) => {
    setSelected((s) =>
      on ? [...s.filter((x) => x !== id), id] : s.filter((x) => x !== id),
    );
    if (on) open(id);
  };
  const togglePage = (on: boolean) =>
    setSelected((s) =>
      on
        ? [...new Set([...s, ...onPage])]
        : s.filter((id) => !onPage.includes(id)),
    );

  const price = (i: ItemRow) => {
    if (i.priceMinor == null) return "—";
    return i.priceMaxMinor != null && i.priceMaxMinor !== i.priceMinor
      ? `${money(i.priceMinor)} – ${money(i.priceMaxMinor)}`
      : money(i.priceMinor);
  };
  const several = (i: ItemRow) => i.variantCount > 1;
  // While the right sidebar is open (not folded) the table is narrower; the sidebar shows the description,
  // so the column waits for room. See `.item-desc` in globals.css.
  const descClass = "item-desc";

  return (
    <div className="space-y-2">
      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-sm">
          <span className="font-medium">{selected.length} selected</span>
          <div className="relative">
            <button
              type="button"
              className="btn-secondary"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((o) => !o)}
            >
              Bulk Actions ▾
            </button>
            {menuOpen && (
              <div
                role="menu"
                className="absolute left-0 z-20 mt-1 w-56 rounded-lg border border-stone-200 bg-white p-1 shadow-lg"
              >
                <button
                  type="button"
                  role="menuitem"
                  disabled
                  className="block w-full cursor-not-allowed rounded px-3 py-2 text-left text-stone-400"
                >
                  Sync to Web <span className="text-xs">· coming soon</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled
                  className="block w-full cursor-not-allowed rounded px-3 py-2 text-left text-stone-400"
                >
                  Print Tags <span className="text-xs">· coming soon</span>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            className="ml-auto text-stone-500 hover:underline"
            onClick={() => {
              setSelected([]);
              setMenuOpen(false);
            }}
          >
            Clear selection
          </button>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-stone-200 text-left text-xs font-medium text-stone-500">
            <tr>
              <th className="w-10 py-2 pl-1 pr-2">
                <input
                  ref={headerBox}
                  type="checkbox"
                  aria-label="Select all on this page"
                  checked={allOnPage}
                  onChange={(e) => togglePage(e.target.checked)}
                />
              </th>
              <th className="w-16 py-2">Image</th>
              <th className="whitespace-nowrap py-2 pl-3">Item #</th>
              <th className="py-2 pl-3">UPC</th>
              <th className="whitespace-nowrap py-2 pl-3">Item Name</th>
              <th className={`whitespace-nowrap py-2 pl-3 ${descClass}`}>
                Item Description
              </th>
              {showStock && <th className="py-2 pl-3 text-right">Quantity</th>}
              <th className="py-2 pl-4 text-right">Price</th>
              <th className="py-2 pl-4 text-right">Cost</th>
              <th className="py-2 pl-4">Category</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => {
              const isOpen = i.id === shownOpenId;
              const isSelected = selected.includes(i.id);
              return (
                <tr
                  key={i.id}
                  aria-current={isOpen || undefined}
                  onClick={() => open(i.id)}
                  className={`cursor-pointer border-b border-stone-100 hover:bg-stone-50 ${isOpen ? "bg-navy-tint shadow-[inset_3px_0_0_var(--color-brand)]" : isSelected ? "bg-stone-50" : ""}`}
                >
                  <td
                    className="py-2 pl-1 pr-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      aria-label={`Select ${i.name}`}
                      checked={isSelected}
                      onChange={(e) => toggle(i.id, e.target.checked)}
                    />
                  </td>
                  <td className="py-2">
                    {i.imageId ? (
                      // Uploaded photos come through our own route with the member's session (small WebP copies); linked ones straight from their host.
                      <img
                        src={i.imageUrl ?? `/b/${tenantId}/catalog/images/${i.imageId}?size=thumb`}
                        referrerPolicy="no-referrer"
                        alt=""
                        width={48}
                        height={48}
                        loading="lazy"
                        className="h-12 w-12 rounded-md border border-stone-200 object-cover"
                      />
                    ) : (
                      <div
                        className="h-12 w-12 rounded-md border border-dashed border-stone-200 bg-stone-50"
                        aria-hidden
                      />
                    )}
                  </td>
                  <td className="whitespace-nowrap py-2 pl-3 tabular-nums text-stone-700">
                    {several(i) ? (
                      <span className="text-stone-500">
                        {i.variantCount} variants
                      </span>
                    ) : (
                      (i.sku ?? "—")
                    )}
                  </td>
                  <td className="whitespace-nowrap py-2 pl-3 tabular-nums text-stone-600">
                    {several(i) ? "" : (i.barcode ?? "—")}
                  </td>
                  <td className="min-w-40 py-2 pl-3 font-medium">
                    <a
                      href={openHrefs[i.id]}
                      onClick={(e) => e.preventDefault()}
                      className="hover:underline"
                    >
                      {i.name}
                    </a>
                    {i.status === "archived" && (
                      <span className="ml-2 text-xs font-normal text-stone-400">
                        archived
                      </span>
                    )}
                  </td>
                  <td
                    className={`max-w-xs truncate py-2 pl-3 text-stone-600 ${descClass}`}
                    title={i.description ?? undefined}
                  >
                    {i.description ?? ""}
                  </td>
                  {showStock && (
                    <td
                      className={`py-2 pl-3 text-right tabular-nums ${i.quantity != null && i.quantity < 0 ? "text-red-700" : ""}`}
                    >
                      {i.quantity ?? "—"}
                    </td>
                  )}
                  <td className="whitespace-nowrap py-2 pl-4 text-right font-medium tabular-nums">
                    {price(i)}
                  </td>
                  <td className="whitespace-nowrap py-2 pl-4 text-right tabular-nums text-stone-600">
                    {several(i)
                      ? ""
                      : i.costMinor == null
                        ? "—"
                        : money(i.costMinor)}
                  </td>
                  <td className="whitespace-nowrap py-2 pl-4 pr-1 text-stone-600">
                    {i.category ?? "—"}
                  </td>
                </tr>
              );
            })}
            {items.length === 0 && (
              <tr>
                <td
                  colSpan={showStock ? 10 : 9}
                  className="py-6 text-center text-stone-500"
                >
                  {empty}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
