import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { Icon } from "@/components/icons";
import { panelHref, WithPanel } from "@/components/panel/side-panel";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/money";
import {
  can,
  type CurrentTenant,
  type ItemRow,
  type ItemsSummary,
  type PriceLevelName,
} from "@/lib/types";
import { renamePriceLevels } from "../catalog-actions";
import { ItemsTable } from "./items-table";
import { NewItemPanel, ProductPanel } from "./product-panel";

const PAGE_SIZE = 50;
/** The category filter's "no category" choice (matches the API). */
const NO_CATEGORY = "__none__";

interface ItemsList {
  items: ItemRow[];
  total: number;
  stock: boolean;
  nextOffset: number | null;
}

export default async function ItemsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantId: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { tenantId } = await params;
  const sp = await searchParams;
  const search = sp.search ?? "";
  const status = ["active", "archived", "all"].includes(sp.status ?? "")
    ? sp.status!
    : "active";
  const category = sp.category ?? "";
  const page = Math.max(1, Math.min(20000, Number(sp.page) || 1));
  const filters = {
    status,
    ...(search ? { search } : {}),
    ...(category ? { category } : {}),
  };
  const qs = new URLSearchParams({
    ...filters,
    limit: String(PAGE_SIZE),
    offset: String((page - 1) * PAGE_SIZE),
  });
  const [current, list, summary, cats] = await Promise.all([
    api<CurrentTenant>("/tenant", { tenantId }),
    api<ItemsList>(`/catalog/items?${qs}`, { tenantId }),
    api<ItemsSummary>("/catalog/items/summary", { tenantId }),
    api<{
      categories: { name: string; items: number }[];
      uncategorized: number;
    }>("/catalog/items/categories", { tenantId }),
  ]);
  const currency = current.tenant.currency;
  const money = (n: number) => formatMoney(n, currency);
  const canManage = can(current.membership.permissions, "catalog.manage");
  const path = `/b/${tenantId}/catalog`;
  // The address keeps the filters and page, so a reload or a shared link shows the same list.
  const keep = {
    search: sp.search,
    status: sp.status,
    category: sp.category,
    page: page > 1 ? String(page) : undefined,
  };
  const hrefFor = (id: string | null) => panelHref(path, keep, id);
  const pageHref = (n: number) =>
    panelHref(
      path,
      { ...keep, page: n > 1 ? String(n) : undefined, open: sp.open },
      sp.open ?? null,
    );
  const exportHref = `${path}/export?${new URLSearchParams(filters)}`;
  const first = list.total ? (page - 1) * PAGE_SIZE + 1 : 0;
  const last = (page - 1) * PAGE_SIZE + list.items.length;

  const cards = [
    {
      label: "Total Items",
      value: summary.totalItems.toLocaleString("en-US"),
      icon: "box" as const,
    },
    {
      label: "Total Quantity",
      value:
        summary.totalQuantity == null
          ? "—"
          : summary.totalQuantity.toLocaleString("en-US"),
      icon: "layers" as const,
    },
    {
      label: "Inventory Value",
      value:
        summary.inventoryValueMinor == null
          ? "—"
          : money(summary.inventoryValueMinor),
      icon: "chart" as const,
      note: "At full price",
    },
    {
      label: "Needs Web Sync",
      value: "—",
      icon: "sync" as const,
      note: "Coming with Sync to Web",
    },
  ];

  let panel = null;
  if (sp.new === "1" && canManage)
    panel = <NewItemPanel tenantId={tenantId} closeHref={hrefFor(null)} />;
  else if (sp.open)
    panel = (
      <ProductPanel
        tenantId={tenantId}
        productId={sp.open}
        closeHref={hrefFor(null)}
        viewHref={hrefFor(sp.open)}
        editHref={`${hrefFor(sp.open)}&edit=1`}
        editing={sp.edit === "1" && canManage}
        currency={currency}
        canManage={canManage}
      />
    );

  return (
    <WithPanel panel={panel}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {cards.map((c) => (
            <section
              key={c.label}
              className="card flex items-center gap-3 py-4"
            >
              <Icon name={c.icon} className="h-6 w-6 shrink-0 text-brand" />
              <div className="min-w-0">
                <p className="text-xl font-semibold tabular-nums text-navy">
                  {c.value}
                </p>
                <p className="text-xs text-stone-500">
                  {c.label}
                  {c.note && (
                    <span className="text-stone-400"> · {c.note}</span>
                  )}
                </p>
              </div>
            </section>
          ))}
        </div>

        <section className="card space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="mr-2 flex items-center gap-2 text-xl font-semibold">
              <Icon name="box" className="h-5 w-5 text-brand" />
              Inventory
              <span className="text-sm font-normal text-stone-500">
                ({list.total.toLocaleString("en-US")})
              </span>
            </h1>
            <form
              className="flex flex-1 flex-wrap items-center gap-2"
              role="search"
            >
              <select
                name="category"
                defaultValue={category}
                aria-label="Category"
                className="input w-48"
              >
                <option value="">All Categories</option>
                {cats.categories.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name} ({c.items})
                  </option>
                ))}
                {cats.uncategorized > 0 && (
                  <option value={NO_CATEGORY}>
                    No category ({cats.uncategorized})
                  </option>
                )}
              </select>
              <select
                name="status"
                defaultValue={status}
                aria-label="Status"
                className="input w-36"
              >
                <option value="active">Active</option>
                <option value="archived">Archived</option>
                <option value="all">All Status</option>
              </select>
              <input
                name="search"
                defaultValue={search}
                placeholder="Search title, item #, UPC..."
                aria-label="Search items"
                className="input min-w-48 flex-1"
              />
              <button className="btn-secondary">Search</button>
              {(search || category || status !== "active") && (
                <Link
                  href={path}
                  className="text-sm text-stone-500 hover:underline"
                >
                  Clear
                </Link>
              )}
            </form>
            <div className="flex flex-wrap items-center gap-2">
              <a href={exportHref} className="btn-secondary" download>
                Export
              </a>
              {canManage && (
                <Link
                  href={`${path}?new=1`}
                  scroll={false}
                  className="btn-secondary"
                >
                  + Add New Item
                </Link>
              )}
              <button
                type="button"
                className="btn"
                disabled
                title="Printing tags from the web is coming soon"
              >
                Print Tags
              </button>
            </div>
          </div>

          <ItemsTable
            tenantId={tenantId}
            items={list.items}
            currency={currency}
            showStock={list.stock}
            openId={sp.open ?? null}
            openHrefs={Object.fromEntries(
              list.items.map((i) => [i.id, hrefFor(i.id)]),
            )}
            empty={
              search || category || status !== "active"
                ? "No items match."
                : "No items yet."
            }
          />

          {list.total > PAGE_SIZE && (
            <nav
              aria-label="Pages"
              className="flex items-center justify-between text-sm text-stone-600"
            >
              <span>
                {first.toLocaleString("en-US")}–{last.toLocaleString("en-US")}{" "}
                of {list.total.toLocaleString("en-US")}
              </span>
              <span className="flex gap-2">
                {page > 1 && (
                  <Link href={pageHref(page - 1)} className="btn-secondary">
                    Previous
                  </Link>
                )}
                {list.nextOffset != null && (
                  <Link href={pageHref(page + 1)} className="btn-secondary">
                    Next
                  </Link>
                )}
              </span>
            </nav>
          )}
        </section>

        {canManage && <PriceLevelNames tenantId={tenantId} />}
      </div>
    </WithPanel>
  );
}

/** QuickBooks POS has five prices per item; levels 2–5 can be renamed (e.g. "Wholesale"). */
async function PriceLevelNames({ tenantId }: { tenantId: string }) {
  const levels = await api<PriceLevelName[]>("/catalog/price-levels", {
    tenantId,
  });
  return (
    <details className="card">
      <summary className="cursor-pointer font-medium">
        Price level names
      </summary>
      <p className="mt-2 text-sm text-stone-600">
        Besides the regular price, each item can have up to four more prices,
        for customers on a price level (wholesale, staff, members…). Name them
        here; set the prices on each product’s page or import them as Price 2–5.
      </p>
      <ActionForm
        action={renamePriceLevels.bind(null, tenantId)}
        className="mt-3 grid gap-2 sm:grid-cols-5"
      >
        {levels.map((l) => (
          <label key={l.level} className="text-xs text-stone-500">
            Level {l.level}
            <input
              name={`level${l.level}`}
              defaultValue={l.name}
              maxLength={40}
              className="input mt-1"
            />
          </label>
        ))}
        <button className="btn-secondary self-end">Save names</button>
      </ActionForm>
    </details>
  );
}
