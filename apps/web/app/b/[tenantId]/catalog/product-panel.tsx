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
  makeMainItemImage,
  removeItemImage,
  saveItem,
  updateVariant,
  uploadItemImage,
} from "../catalog-actions";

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

  return (
    <SidePanel
      title={product.name}
      subtitle={
        [product.category, product.status === "archived" ? "Archived" : null].filter(Boolean).join(" · ") ||
        undefined
      }
      closeHref={closeHref}
      fullHref={`/b/${tenantId}/catalog/${product.id}`}
    >
      {!editing && canManage && (
        <Link href={editHref} scroll={false} className="btn justify-self-start">
          Edit
        </Link>
      )}
      <Gallery tenantId={tenantId} productId={product.id} images={images} canManage={canManage} />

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
            className="grid gap-3"
          >
            <Field label="Item name">
              <input name="name" defaultValue={product.name} required maxLength={200} className="input mt-1" />
            </Field>
            <Field label="Item description">
              <textarea name="description" defaultValue={product.description ?? ""} rows={3} className="input mt-1" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Category">
                <input name="category" defaultValue={product.category ?? ""} className="input mt-1" />
              </Field>
              <Field label="Status">
                <select name="status" defaultValue={product.status} className="input mt-1">
                  <option value="active">Active</option>
                  <option value="archived">Archived</option>
                </select>
              </Field>
            </div>
            {single && (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Item #">
                  <input name="sku" defaultValue={single.sku ?? ""} className="input mt-1" />
                </Field>
                <Field label="UPC / barcodes">
                  <input name="barcodes" defaultValue={single.barcodes.join(", ")} className="input mt-1" />
                </Field>
                <Field label="Price">
                  <input name="price" defaultValue={moneyInput(single.priceMinor)} inputMode="decimal" required className="input mt-1" />
                </Field>
                <Field label="Cost">
                  <input name="cost" defaultValue={moneyInput(single.costMinor)} inputMode="decimal" className="input mt-1" />
                </Field>
              </div>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="quickKey" defaultChecked={product.quickKey} /> Button on the register
            </label>
            <div className="flex items-center gap-3">
              <button className="btn">Save</button>
              <Link href={viewHref} scroll={false} className="btn-secondary">
                Cancel
              </Link>
            </div>
          </ActionForm>
          {!single && (
            <VariantForms tenantId={tenantId} product={product} />
          )}
          {single && (
            <AddVariant tenantId={tenantId} productId={product.id} />
          )}
        </>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <Detail label="Item description" wide>
              {product.description ?? <span className="text-stone-400">None</span>}
            </Detail>
            <Detail label="Category">{product.category ?? <span className="text-stone-400">None</span>}</Detail>
            <Detail label="Status">{product.status === "active" ? "Active" : "Archived"}</Detail>
            {single && (
              <>
                <Detail label="Item #">{single.sku ?? <span className="text-stone-400">None</span>}</Detail>
                <Detail label="UPC">
                  {single.barcodes.length ? single.barcodes.join(", ") : <span className="text-stone-400">None</span>}
                </Detail>
                <Detail label="Price">{money(single.priceMinor)}</Detail>
                <Detail label="Cost">{single.costMinor == null ? <span className="text-stone-400">Not set</span> : money(single.costMinor)}</Detail>
              </>
            )}
            <Detail label="On the register">{product.quickKey ? "Has a button" : "No button"}</Detail>
            <Detail label="Stock">{product.variants.some((v) => v.trackInventory) ? "Tracked" : "Not tracked"}</Detail>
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
                      {money(v.priceMinor)}
                      {v.costMinor != null && <span className="block text-xs text-stone-500">cost {money(v.costMinor)}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {stock && stock.length > 0 && (
        <StockSection tenantId={tenantId} productName={product.name} levels={stock} variants={product.variants} />
      )}

      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-stone-700">Vendor</h3>
        {vendorRows.length === 0 ? (
          <p className="text-sm text-stone-500">No vendor yet. Add one on the full page.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {vendorRows.map((v) => (
              <li key={v.variant} className="flex justify-between gap-3">
                <span>
                  {v.supplier!.name}
                  {!single && <span className="text-stone-500"> · {v.variant}</span>}
                </span>
                <span className="text-stone-600">
                  {v.supplier!.supplierSku ? `Vendor item # ${v.supplier!.supplierSku}` : "No vendor item #"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="text-xs text-stone-500">Price levels, vendors and reorder points are on the full page.</p>
    </SidePanel>
  );
}

/** The item's photos: the first is the main one, shown in the list. */
function Gallery({
  tenantId,
  productId,
  images,
  canManage,
}: {
  tenantId: string;
  productId: string;
  images: ProductImage[];
  canManage: boolean;
}) {
  const src = (imageId: string, size?: "thumb") =>
    `/b/${tenantId}/catalog/images/${imageId}${size ? "?size=thumb" : ""}`;
  const [main, ...rest] = images;
  return (
    <section className="space-y-2">
      {main ? (
        <a href={src(main.id)} target="_blank" rel="noopener" className="block">
          <img
            src={src(main.id)}
            alt="Main photo"
            width={main.width}
            height={main.height}
            className="max-h-56 w-full rounded-lg border border-stone-200 bg-stone-50 object-contain"
          />
        </a>
      ) : (
        <div className="flex h-20 items-center justify-center rounded-lg border border-dashed border-stone-300 bg-stone-50 text-sm text-stone-500">
          No photo
        </div>
      )}
      {rest.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {images.map((img, i) => (
            <li key={img.id} className="space-y-1 text-center">
              <img
                src={src(img.id, "thumb")}
                alt={i === 0 ? "Main photo" : `Photo ${i + 1}`}
                width={64}
                height={64}
                className={`h-16 w-16 rounded-md border object-cover ${i === 0 ? "border-brand" : "border-stone-200"}`}
              />
              {canManage && (
                <div className="flex justify-center gap-1 text-xs">
                  {i > 0 && (
                    <form action={makeMainItemImage.bind(null, tenantId, img.id)}>
                      <button className="text-brand hover:underline" title="Make this the main photo">
                        Main
                      </button>
                    </form>
                  )}
                  <form action={removeItemImage.bind(null, tenantId, img.id)}>
                    <button className="text-red-700 hover:underline" aria-label={`Remove photo ${i + 1}`}>
                      Remove
                    </button>
                  </form>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {main && rest.length === 0 && canManage && (
        <form action={removeItemImage.bind(null, tenantId, main.id)}>
          <button className="text-xs text-red-700 hover:underline">Remove photo</button>
        </form>
      )}
      {canManage && images.length < 10 && (
        <ActionForm
          key={productId}
          action={uploadItemImage.bind(null, tenantId, productId)} className="flex flex-wrap items-center gap-2">
          <input
            type="file"
            name="image"
            accept="image/png,image/jpeg,image/webp"
            required
            aria-label="Photo"
            className="max-w-full text-sm file:mr-2 file:rounded-md file:border file:border-stone-300 file:bg-white file:px-3 file:py-1.5 file:text-sm"
          />
          <button className="btn-secondary">Add photo</button>
          <p className="w-full text-xs text-stone-500">PNG, JPEG or WebP, up to 8 MB. Up to 10 photos.</p>
        </ActionForm>
      )}
    </section>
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

function Detail({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? "col-span-2" : undefined}>
      <dt className="text-xs text-stone-500">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-line text-stone-800">{children}</dd>
    </div>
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
