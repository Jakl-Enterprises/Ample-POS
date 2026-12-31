import type { ReactNode } from "react";
import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { PanelMissing, SidePanel } from "@/components/panel/side-panel";
import { api, ApiError } from "@/lib/api";
import { formatMoney, moneyInput } from "@/lib/money";
import type { Product, ProductImage, VariantDetails } from "@/lib/types";
import {
  addVariant,
  createProduct,
  saveItem,
  updateVariant,
} from "../catalog-actions";
import { ArchiveButton } from "./archive-button";
import { ItemPhotos } from "./item-photos";

const notFound = (err: unknown) => {
  if (err instanceof ApiError && (err.status === 404 || err.status === 400)) return null;
  throw err;
};

/**
 * An item in the right-hand panel. It shows the item read-only; Edit (catalog.manage) switches the same
 * panel to the forms, and saving or Cancel switches back.
 */
export async function ProductPanel({
  tenantId,
  productId,
  closeHref,
  viewHref,
  editHref,
  editing,
  currency,
  canManage,
}: {
  tenantId: string;
  productId: string;
  closeHref: string;
  viewHref: string;
  editHref: string;
  editing: boolean;
  currency: string;
  canManage: boolean;
}) {
  const id = encodeURIComponent(productId);
  const product = await api<Product>(`/catalog/products/${id}`, { tenantId }).catch(notFound);
  if (!product)
    return (
      <SidePanel title="Item" closeHref={closeHref}>
        <PanelMissing what="item" />
      </SidePanel>
    );
  const money = (n: number) => formatMoney(n, currency);
  const active = product.variants.filter((v) => v.status === "active");
  const single = product.variants.length === 1 ? product.variants[0]! : null;
  // Stock needs the inventory module and inventory.read; without either the section is left out.
  const [stock, images, vendors] = await Promise.all([
    api<{ levels: StockLevel[] }>(`/inventory/products/${product.id}/levels`, { tenantId }).then(
      (r) => r.levels,
      (err) => {
        if (err instanceof ApiError && err.status === 403) return null;
        throw err;
      },
    ),
    api<{ images: ProductImage[] }>(`/catalog/products/${product.id}/images`, { tenantId }).then((r) => r.images),
    // The main vendor of each variant (first ten), from the item's supplier part numbers.
    Promise.all(
      active.slice(0, 10).map((v) =>
        api<VariantDetails>(`/catalog/variants/${v.id}/details`, { tenantId }).then(
          (d) => ({ variant: v.name, supplier: d.suppliers[0] ?? null }),
          () => ({ variant: v.name, supplier: null }),
        ),
      ),
    ),
  ]);
  const vendorRows = vendors.filter((v) => v.supplier);
  const vendor = vendorRows[0]?.supplier ?? null;
  const quantity = stock ? stock.reduce((n, l) => n + l.onHand, 0) : null;
  const locations = new Set(stock?.map((l) => l.locationId) ?? []).size;
  const none = <span className="text-stone-400">—</span>;
  const archived = product.status === "archived";

  return (
    <SidePanel
      title={product.name}
      subtitle={archived ? "Archived" : undefined}
      closeHref={closeHref}
      fullHref={`/b/${tenantId}/catalog/${product.id}`}
    >
      <ItemPhotos tenantId={tenantId} productId={product.id} images={images} canManage={canManage} />

      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-medium tracking-wide text-stone-500 uppercase">Item #</p>
          <p className="text-xl font-semibold text-brand tabular-nums">
            {single ? (single.sku ?? none) : `${product.variants.length} variants`}
          </p>
        </div>
        {!editing && canManage && (
          <Link href={editHref} scroll={false} className="btn-secondary">
            <PencilIcon />
            Edit
          </Link>
        )}
      </div>

      {editing ? (
        <>
          <ActionForm
            key={`${product.id}:${product.version}:${single?.version ?? ""}`}
            action={saveItem.bind(
              null,
              tenantId,
              product.id,
              product.version,
              single ? { id: single.id, version: single.version } : null,
              viewHref,
            )}
            className="grid grid-cols-2 gap-x-3 gap-y-3"
          >
            <Field label="Item name" wide>
              <input name="name" defaultValue={product.name} required maxLength={200} className="input mt-1" />
            </Field>
            <Field label="Item description" wide>
              <textarea name="description" defaultValue={product.description ?? ""} rows={2} className="input mt-1" />
            </Field>
            {single && (
              <>
                <Field label="Item #">
                  <input name="sku" defaultValue={single.sku ?? ""} className="input mt-1" />
                </Field>
                <Field label="UPC">
                  <input name="barcodes" defaultValue={single.barcodes.join(", ")} className="input mt-1" />
                </Field>
              </>
            )}
            <Box label="Vendor item #" hint="Set on the full page">{vendor?.supplierSku ?? none}</Box>
            <Box label="Vendor name" hint="Set on the full page">{vendor?.name ?? none}</Box>
            <Field label="Category 1">
              <input name="category" defaultValue={product.category ?? ""} maxLength={100} className="input mt-1" />
            </Field>
            <Field label="Category 2">
              <input name="category2" defaultValue={product.category2 ?? ""} maxLength={100} className="input mt-1" />
            </Field>
            {single ? (
              <>
                <Field label="Sale price">
                  <input name="salePrice" defaultValue={moneyInput(single.salePriceMinor)} inputMode="decimal" placeholder="None" className="input mt-1" />
                </Field>
                <Field label="Price">
                  <input name="price" defaultValue={moneyInput(single.priceMinor)} inputMode="decimal" required className="input mt-1" />
                </Field>
                <SaleDates starts={single.saleStartsOn} ends={single.saleEndsOn} />
                <Field label="Cost">
                  <input name="cost" defaultValue={moneyInput(single.costMinor)} inputMode="decimal" className="input mt-1" />
                </Field>
                <Field label="Retail">
                  <input name="retail" defaultValue={moneyInput(single.retailMinor)} inputMode="decimal" placeholder="Compare at" className="input mt-1" />
                </Field>
                <ConditionField value={product.condition} />
                <Field label="Weight (lb)">
                  <input name="weight" defaultValue={single.weightLb ?? ""} inputMode="decimal" className="input mt-1" />
                </Field>
                <fieldset className="col-span-2">
                  <legend className="text-xs text-stone-500">Dimensions (in)</legend>
                  <div className="mt-1 grid grid-cols-3 gap-2">
                    <input name="length" defaultValue={single.lengthIn ?? ""} inputMode="decimal" placeholder="Length" aria-label="Length (in)" className="input" />
                    <input name="width" defaultValue={single.widthIn ?? ""} inputMode="decimal" placeholder="Width" aria-label="Width (in)" className="input" />
                    <input name="height" defaultValue={single.heightIn ?? ""} inputMode="decimal" placeholder="Height" aria-label="Height (in)" className="input" />
                  </div>
                </fieldset>
              </>
            ) : (
              <ConditionField value={product.condition} />
            )}
            <Field label="Status">
              <select name="status" defaultValue={product.status} className="input mt-1">
                <option value="active">Active</option>
                <option value="archived">Archived</option>
              </select>
            </Field>
            <Box label="Quantity" hint="From counts and receiving">{quantity ?? none}</Box>
            <label className="col-span-2 flex items-center gap-2 text-sm">
              <input type="checkbox" name="quickKey" defaultChecked={product.quickKey} /> Button on the register
            </label>
            <div className="col-span-2 flex items-center gap-3">
              <button className="btn">Save</button>
              <Link href={viewHref} scroll={false} className="btn-secondary">
                Cancel
              </Link>
            </div>
          </ActionForm>
          {!single && <VariantForms tenantId={tenantId} product={product} />}
          {single && <AddVariant tenantId={tenantId} productId={product.id} />}
        </>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-3">
            <Box label="Item name" wide>{product.name}</Box>
            <Box label="Item description" wide>{product.description ?? none}</Box>
            <Box label="Vendor item #">{vendor?.supplierSku ?? none}</Box>
            <Box label="UPC">{single?.barcodes.length ? single.barcodes.join(", ") : none}</Box>
            <Box label="Vendor name">{vendor?.name ?? none}</Box>
            <Box label="Category 1">{product.category ?? none}</Box>
            <Box label="Category 2">{product.category2 ?? none}</Box>
            <Box label="Quantity">{quantity ?? none}</Box>
            {single ? (
              <>
                <Box label="Sale price" note={saleNote(single)}>
                  {single.salePriceMinor == null ? none : money(single.salePriceMinor)}
                </Box>
                <Box label="Price">{money(single.priceMinor)}</Box>
                <Box label="Cost">{single.costMinor == null ? none : money(single.costMinor)}</Box>
                <Box label="Retail">{single.retailMinor == null ? none : money(single.retailMinor)}</Box>
                <Box label="Condition">{product.condition ?? none}</Box>
                <Box label="Weight">{single.weightLb == null ? none : `${single.weightLb} lb`}</Box>
                <Box label="Dimensions">{dimensions(single) ?? none}</Box>
              </>
            ) : (
              <>
                <Box label="Condition">{product.condition ?? none}</Box>
                <Box label="Dimensions">{none}</Box>
              </>
            )}
            <Box label="Web Sync" inline>
              <span className="font-medium text-stone-600">Not synced</span>
            </Box>
            <Box label="Status" inline>
              <span className={`font-medium ${archived ? "text-stone-500" : "text-brand"}`}>{archived ? "Archived" : "Active"}</span>
            </Box>
          </dl>

          {!single && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-stone-700">Variants ({product.variants.length})</h3>
              <ul className="divide-y divide-stone-100 rounded-lg border border-stone-200 text-sm">
                {product.variants.map((v) => (
                  <li key={v.id} className={`flex justify-between gap-3 px-3 py-2 ${v.status === "archived" ? "opacity-60" : ""}`}>
                    <span>
                      <span className="font-medium">{v.name}</span>
                      {v.sku && <span className="text-stone-500"> · {v.sku}</span>}
                      {v.barcodes[0] && <span className="block text-xs text-stone-500">{v.barcodes.join(", ")}</span>}
                    </span>
                    <span className="text-right tabular-nums">
                      {v.onSale ? (
                        <>
                          <span className="font-medium text-brand">{money(v.currentPriceMinor)}</span>{" "}
                          <span className="text-xs text-stone-500 line-through">{money(v.priceMinor)}</span>
                        </>
                      ) : (
                        money(v.priceMinor)
                      )}
                      {v.costMinor != null && <span className="block text-xs text-stone-500">cost {money(v.costMinor)}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {stock && stock.length > 0 && (locations > 1 || !single) && (
        <StockSection tenantId={tenantId} productName={product.name} levels={stock} variants={product.variants} />
      )}

      <div className="space-y-2 border-t border-stone-200 pt-4">
        <div className="flex gap-2">
          <button type="button" className="btn flex-1" disabled title="Printing tags from the web is coming soon">
            <TagIcon />
            Print Tags
          </button>
          <input
            type="number"
            min={1}
            defaultValue={1}
            disabled
            aria-label="Tags to print"
            className="input w-16 text-center"
          />
        </div>
        <button type="button" className="btn-secondary w-full" disabled title="Coming with Sync to Web">
          <SyncIcon />
          Sync to Web
        </button>
        {canManage && (
          <ArchiveButton tenantId={tenantId} productId={product.id} version={product.version} archived={archived} />
        )}
        <p className="text-center text-xs text-stone-500">Print Tags and Sync to Web are coming soon.</p>
      </div>
    </SidePanel>
  );
}

/** When a sale price runs, in words, under the Sale price box; null when it simply applies. */
function saleNote(v: Product["variants"][number]): string | null {
  if (v.salePriceMinor == null) return null;
  const fmt = (d: string) =>
    new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const range =
    v.saleStartsOn && v.saleEndsOn
      ? `${fmt(v.saleStartsOn)} – ${fmt(v.saleEndsOn)}`
      : v.saleStartsOn
        ? `From ${fmt(v.saleStartsOn)}`
        : v.saleEndsOn
          ? `Until ${fmt(v.saleEndsOn)}`
          : null;
  if (v.onSale) return range ? `On now · ${range}` : "On now";
  return range ? `Not on today · ${range}` : null;
}

function dimensions(v: Product["variants"][number]): string | null {
  const parts = [v.lengthIn, v.widthIn, v.heightIn];
  if (parts.every((p) => p == null)) return null;
  return `${parts.map((p) => p ?? "—").join(" × ")} in`;
}

/** The sale's optional start and end days, under the Sale price field. */
function SaleDates({ starts, ends }: { starts: string | null; ends: string | null }) {
  return (
    <fieldset className="col-span-2 -mt-1">
      <legend className="text-xs text-stone-500">Sale dates (optional; leave blank to run until removed)</legend>
      <div className="mt-1 grid grid-cols-2 gap-3">
        <input type="date" name="saleStartsOn" defaultValue={starts ?? ""} aria-label="Sale starts" className="input" />
        <input type="date" name="saleEndsOn" defaultValue={ends ?? ""} aria-label="Sale ends" className="input" />
      </div>
    </fieldset>
  );
}

const CONDITIONS = ["New", "Open box", "Like new", "Used", "Refurbished", "Damaged"];

function ConditionField({ value }: { value: string | null }) {
  return (
    <Field label="Condition">
      <input name="condition" defaultValue={value ?? ""} list="item-conditions" maxLength={50} className="input mt-1" />
      <datalist id="item-conditions">
        {CONDITIONS.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
    </Field>
  );
}

/** A read-only value in the sidebar's grid: its label above a light box. */
function Box({
  label,
  wide,
  inline,
  hint,
  note,
  children,
}: {
  label: string;
  wide?: boolean;
  /** Label and value side by side in the box (Web Sync, Status). */
  inline?: boolean;
  /** Why it can't be edited here (edit mode). */
  hint?: string;
  /** A line under the box. */
  note?: string | null;
  children: ReactNode;
}) {
  const box = "rounded-lg border border-stone-200 bg-stone-50/60 px-3 py-2 text-sm text-stone-800";
  if (inline)
    return (
      <div className={`${box} flex items-center justify-between gap-2 self-end ${wide ? "col-span-2" : ""}`}>
        <dt className="text-[11px] font-medium tracking-wide text-stone-500 uppercase">{label}</dt>
        <dd>{children}</dd>
      </div>
    );
  return (
    <div className={wide ? "col-span-2" : undefined}>
      <dt className="text-xs text-stone-500">{label}</dt>
      <dd className={`mt-1 min-h-[2.375rem] whitespace-pre-line ${box}`} title={hint}>
        {children}
      </dd>
      {note && <p className="mt-1 text-xs text-stone-500">{note}</p>}
    </div>
  );
}

function PencilIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M13.5 3.5l3 3L7 16H4v-3l9.5-9.5z" strokeLinejoin="round" />
    </svg>
  );
}

function TagIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M3 3h7l7 7-7 7-7-7V3z" strokeLinejoin="round" />
      <circle cx="7" cy="7" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

function SyncIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M16 8a6 6 0 00-11-2M4 12a6 6 0 0011 2M5 3v3h3M15 17v-3h-3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Edit mode for an item with several variants: one small form per variant, then Add a variant. */
function VariantForms({ tenantId, product }: { tenantId: string; product: Product }) {
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold text-stone-700">Variants</h3>
      {product.variants.map((v) => (
        <ActionForm
          key={`${v.id}:${v.version}`}
          action={updateVariant.bind(null, tenantId, v.id, v.version)}
          className={`grid grid-cols-2 gap-2 rounded-lg border border-stone-200 bg-stone-50/60 p-3 ${v.status === "archived" ? "opacity-60" : ""}`}
        >
          <Field label="Name">
            <input name="name" defaultValue={v.name} required className="input mt-1" />
          </Field>
          <Field label="Item #">
            <input name="sku" defaultValue={v.sku ?? ""} className="input mt-1" />
          </Field>
          <Field label="Price">
            <input name="price" defaultValue={moneyInput(v.priceMinor)} inputMode="decimal" required className="input mt-1" />
          </Field>
          <Field label="Cost">
            <input name="cost" defaultValue={moneyInput(v.costMinor)} inputMode="decimal" className="input mt-1" />
          </Field>
          <div className="col-span-2">
            <Field label="UPC / barcodes">
              <input name="barcodes" defaultValue={v.barcodes.join(", ")} className="input mt-1" />
            </Field>
          </div>
          <Field label="Sale price">
            <input name="salePrice" defaultValue={moneyInput(v.salePriceMinor)} inputMode="decimal" placeholder="None" className="input mt-1" />
          </Field>
          <Field label="Retail">
            <input name="retail" defaultValue={moneyInput(v.retailMinor)} inputMode="decimal" placeholder="Compare at" className="input mt-1" />
          </Field>
          <SaleDates starts={v.saleStartsOn} ends={v.saleEndsOn} />
          <Field label="Weight (lb)">
            <input name="weight" defaultValue={v.weightLb ?? ""} inputMode="decimal" className="input mt-1" />
          </Field>
          <fieldset>
            <legend className="text-xs text-stone-500">L × W × H (in)</legend>
            <div className="mt-1 grid grid-cols-3 gap-1">
              <input name="length" defaultValue={v.lengthIn ?? ""} inputMode="decimal" aria-label={`${v.name} length (in)`} className="input px-2" />
              <input name="width" defaultValue={v.widthIn ?? ""} inputMode="decimal" aria-label={`${v.name} width (in)`} className="input px-2" />
              <input name="height" defaultValue={v.heightIn ?? ""} inputMode="decimal" aria-label={`${v.name} height (in)`} className="input px-2" />
            </div>
          </fieldset>
          <select name="status" defaultValue={v.status} aria-label={`${v.name} status`} className="input">
            <option value="active">Active</option>
            <option value="archived">Archived</option>
          </select>
          <button className="btn-secondary">Save variant</button>
        </ActionForm>
      ))}
      <AddVariant tenantId={tenantId} productId={product.id} />
    </section>
  );
}

function AddVariant({ tenantId, productId }: { tenantId: string; productId: string }) {
  return (
    <details className="rounded-lg border border-stone-200 p-3">
      <summary className="cursor-pointer text-sm font-medium">Add a variant</summary>
      <ActionForm action={addVariant.bind(null, tenantId, productId)} className="mt-3 grid grid-cols-2 gap-2">
        <input name="name" placeholder="Variant name" required className="input col-span-2" />
        <input name="sku" placeholder="Item #" className="input" />
        <input name="price" placeholder="Price" inputMode="decimal" required className="input" />
        <input name="barcodes" placeholder="UPC / barcodes" className="input col-span-2" />
        <button className="btn justify-self-start">Add variant</button>
      </ActionForm>
    </details>
  );
}

/** Add New Item, in the panel. Extra variant rows are optional; blank ones are skipped. */
export function NewItemPanel({ tenantId, closeHref }: { tenantId: string; closeHref: string }) {
  const row = (i: number) => (
    <div key={i} className="grid grid-cols-2 gap-2 rounded-lg border border-stone-200 bg-stone-50/60 p-3">
      <Field label="Variant name">
        <input name={`v${i}.name`} placeholder={i === 0 ? "Default" : "e.g. Large"} className="input mt-1" />
      </Field>
      <Field label="Item #">
        <input name={`v${i}.sku`} className="input mt-1" />
      </Field>
      <Field label="Price">
        <input name={`v${i}.price`} inputMode="decimal" required={i === 0} className="input mt-1" />
      </Field>
      <Field label="Cost">
        <input name={`v${i}.cost`} inputMode="decimal" className="input mt-1" />
      </Field>
      <div className="col-span-2">
        <Field label="UPC / barcodes">
          <input name={`v${i}.barcodes`} placeholder="Separate several with commas" className="input mt-1" />
        </Field>
      </div>
    </div>
  );
  return (
    <SidePanel title="Add New Item" closeHref={closeHref}>
      <ActionForm action={createProduct.bind(null, tenantId)} className="grid gap-3">
        <Field label="Item name">
          <input name="name" required maxLength={200} className="input mt-1" />
        </Field>
        <Field label="Item description">
          <textarea name="description" rows={2} className="input mt-1" />
        </Field>
        <Field label="Category">
          <input name="category" className="input mt-1" />
        </Field>
        {row(0)}
        <details className="space-y-2">
          <summary className="cursor-pointer text-sm font-medium">More variants (sizes, colours…)</summary>
          <div className="mt-2 space-y-2">{[1, 2, 3, 4].map(row)}</div>
        </details>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="trackInventory" value="off" /> Don’t track stock
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="quickKey" /> Button on the register
        </label>
        <p className="text-xs text-stone-500">Add photos after saving.</p>
        <button className="btn justify-self-start">Add item</button>
      </ActionForm>
    </SidePanel>
  );
}

function Field({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <label className={`block text-xs text-stone-500 ${wide ? "col-span-2" : ""}`}>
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
