import type { ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { PanelMissing, SidePanel } from "@/components/panel/side-panel";
import { api, ApiError } from "@/lib/api";
import { formatMoney, moneyInput } from "@/lib/money";
import type { Product } from "@/lib/types";
import { addVariant, updateProduct, updateVariant } from "../catalog-actions";

/** An item in the right-hand panel: its details and variants, editable with catalog.manage. */
export async function ProductPanel({
  tenantId,
  productId,
  closeHref,
  currency,
  canManage,
}: {
  tenantId: string;
  productId: string;
  closeHref: string;
  currency: string;
  canManage: boolean;
}) {
  const product = await api<Product>(
    `/catalog/products/${encodeURIComponent(productId)}`,
    { tenantId },
  ).catch((err) => {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400))
      return null;
    throw err;
  });
  if (!product)
    return (
      <SidePanel title="Item" closeHref={closeHref}>
        <PanelMissing what="item" />
      </SidePanel>
    );
  const full = `/b/${tenantId}/catalog/${product.id}`;
  // Stock needs the inventory module and inventory.read; without either the section is left out.
  const stock = await api<{ levels: StockLevel[] }>(
    `/inventory/products/${product.id}/levels`,
    { tenantId },
  ).then(
    (r) => r.levels,
    (err) => {
      if (err instanceof ApiError && err.status === 403) return null;
      throw err;
    },
  );

  return (
    <SidePanel
      title={product.name}
      subtitle={
        [product.category, product.status === "archived" ? "Archived" : null]
          .filter(Boolean)
          .join(" · ") || undefined
      }
      closeHref={closeHref}
      fullHref={full}
    >
      {stock && stock.length > 0 && (
        <StockSection
          tenantId={tenantId}
          productName={product.name}
          levels={stock}
          variants={product.variants}
        />
      )}
      {canManage ? (
        <ActionForm
          key={`${product.id}:${product.version}`}
          action={updateProduct.bind(
            null,
            tenantId,
            product.id,
            product.version,
          )}
          className="grid gap-3"
        >
          <Field label="Name">
            <input
              name="name"
              defaultValue={product.name}
              required
              className="input mt-1"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Category">
              <input
                name="category"
                defaultValue={product.category ?? ""}
                className="input mt-1"
              />
            </Field>
            <Field label="Status">
              <select
                name="status"
                defaultValue={product.status}
                className="input mt-1"
              >
                <option value="active">Active</option>
                <option value="archived">Archived</option>
              </select>
            </Field>
          </div>
          <Field label="Description">
            <textarea
              name="description"
              defaultValue={product.description ?? ""}
              rows={2}
              className="input mt-1"
            />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="quickKey"
              defaultChecked={product.quickKey}
            />{" "}
            Button on the register
          </label>
          <button className="btn justify-self-start">Save item</button>
        </ActionForm>
      ) : (
        product.description && (
          <p className="text-sm text-stone-600">{product.description}</p>
        )
      )}

      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-stone-700">
          {product.variants.length === 1 ? "Price and codes" : "Variants"}
        </h3>
        {product.variants.map((v) =>
          canManage ? (
            <ActionForm
              key={`${v.id}:${v.version}`}
              action={updateVariant.bind(null, tenantId, v.id, v.version)}
              className={`grid grid-cols-2 gap-2 rounded-lg border border-stone-200 bg-stone-50/60 p-3 ${v.status === "archived" ? "opacity-60" : ""}`}
            >
              <Field label="Name">
                <input
                  name="name"
                  defaultValue={v.name}
                  required
                  className="input mt-1"
                />
              </Field>
              <Field label="SKU">
                <input
                  name="sku"
                  defaultValue={v.sku ?? ""}
                  className="input mt-1"
                />
              </Field>
              <Field label="Price">
                <input
                  name="price"
                  defaultValue={moneyInput(v.priceMinor)}
                  inputMode="decimal"
                  required
                  className="input mt-1"
                />
              </Field>
              <Field label="Cost">
                <input
                  name="cost"
                  defaultValue={moneyInput(v.costMinor)}
                  inputMode="decimal"
                  className="input mt-1"
                />
              </Field>
              <div className="col-span-2">
                <Field label="Barcodes">
                  <input
                    name="barcodes"
                    defaultValue={v.barcodes.join(", ")}
                    className="input mt-1"
                  />
                </Field>
              </div>
              <select
                name="status"
                defaultValue={v.status}
                aria-label={`${v.name} status`}
                className="input"
              >
                <option value="active">Active</option>
                <option value="archived">Archived</option>
              </select>
              <button className="btn-secondary">Save</button>
              <p className="col-span-2 text-xs text-stone-500">
                {v.trackInventory
                  ? "Stock tracked"
                  : "Stock not tracked"}
              </p>
            </ActionForm>
          ) : (
            <div
              key={v.id}
              className="flex justify-between rounded-lg border border-stone-200 p-3 text-sm"
            >
              <span>
                {v.name}{" "}
                {v.sku && <span className="text-stone-500">· {v.sku}</span>}
              </span>
              <span>{formatMoney(v.priceMinor, currency)}</span>
            </div>
          ),
        )}
      </section>

      {canManage && (
        <details className="rounded-lg border border-stone-200 p-3">
          <summary className="cursor-pointer text-sm font-medium">
            Add a variant
          </summary>
          <ActionForm
            action={addVariant.bind(null, tenantId, product.id)}
            className="mt-3 grid grid-cols-2 gap-2"
          >
            <input
              name="name"
              placeholder="Variant name"
              required
              className="input col-span-2"
            />
            <input name="sku" placeholder="SKU" className="input" />
            <input
              name="price"
              placeholder="Price"
              inputMode="decimal"
              required
              className="input"
            />
            <input
              name="barcodes"
              placeholder="Barcodes"
              className="input col-span-2"
            />
            <button className="btn justify-self-start">Add variant</button>
          </ActionForm>
        </details>
      )}
      <p className="text-xs text-stone-500">
        Price levels, suppliers and reorder points are on the full page.
      </p>
    </SidePanel>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-xs text-stone-500">
      {label}
      {children}
    </label>
  );
}

interface StockLevel {
  variantId: string;
  locationId: string;
  locationName: string;
  onHand: number;
  reorderPoint: number | null;
  low: boolean;
}

/** On hand at each open location, per tracked variant, with low stock marked. */
function StockSection({
  tenantId,
  productName,
  levels,
  variants,
}: {
  tenantId: string;
  productName: string;
  levels: StockLevel[];
  variants: Product["variants"];
}) {
  const tracked = variants.filter((v) =>
    levels.some((l) => l.variantId === v.id),
  );
  return (
    <section className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-stone-700">Stock</h3>
        <a
          href={`/b/${tenantId}/inventory?search=${encodeURIComponent(productName)}`}
          className="text-xs text-brand hover:underline"
        >
          Inventory
        </a>
      </div>
      {tracked.map((v) => {
        const rows = levels.filter((l) => l.variantId === v.id);
        const total = rows.reduce((n, l) => n + l.onHand, 0);
        return (
          <div
            key={v.id}
            className="rounded-lg border border-stone-200 p-3 text-sm"
          >
            {tracked.length > 1 && (
              <p className="mb-1 flex justify-between font-medium">
                <span>{v.name}</span>
                <span className="tabular-nums">{total} total</span>
              </p>
            )}
            <ul className="space-y-0.5">
              {rows.map((l) => (
                <li key={l.locationId} className="flex justify-between gap-2">
                  <span className="text-stone-600">{l.locationName}</span>
                  <span
                    className={`tabular-nums ${l.low ? "font-semibold text-red-700" : ""}`}
                  >
                    {l.onHand}
                    {l.low && (
                      <span className="ml-1 text-xs font-normal">low</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            {tracked.length === 1 && rows.length > 1 && (
              <p className="mt-1 flex justify-between border-t border-stone-100 pt-1 font-medium">
                <span>Total</span>
                <span className="tabular-nums">{total}</span>
              </p>
            )}
          </div>
        );
      })}
    </section>
  );
}
