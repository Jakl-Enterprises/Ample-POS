import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import {
  PanelMissing,
  panelHref,
  SidePanel,
  WithPanel,
} from "@/components/panel/side-panel";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/money";
import {
  can,
  type CurrentTenant,
  type PurchaseOrderSummary,
  type Supplier,
} from "@/lib/types";
import {
  addSupplier,
  archiveSupplier,
  updateSupplier,
} from "../../purchasing-actions";
import { StatusBadge } from "../status";

export default async function SuppliersPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantId: string }>;
  searchParams: Promise<{ archived?: string; open?: string }>;
}) {
  const { tenantId } = await params;
  const { archived, open } = await searchParams;
  const [current, suppliers] = await Promise.all([
    api<CurrentTenant>("/tenant", { tenantId }),
    api<Supplier[]>(`/suppliers${archived ? "?archived=true" : ""}`, {
      tenantId,
    }),
  ]);
  const canManage = can(current.membership.permissions, "purchasing.manage");
  const hrefFor = (id: string | null) =>
    panelHref(`/b/${tenantId}/purchasing/suppliers`, { archived }, id);
  // An archived supplier can be open while archived ones are hidden (a link from an order).
  const openSupplier = open
    ? (suppliers.find((s) => s.id === open) ??
      (archived
        ? undefined
        : (
            await api<Supplier[]>("/suppliers?archived=true", { tenantId })
          ).find((s) => s.id === open)))
    : undefined;
  const panel = open ? (
    openSupplier ? (
      <SupplierPanel
        tenantId={tenantId}
        supplier={openSupplier}
        closeHref={hrefFor(null)}
        currency={current.tenant.currency}
        canManage={canManage}
      />
    ) : (
      <SidePanel title="Supplier" closeHref={hrefFor(null)}>
        <PanelMissing what="supplier" />
      </SidePanel>
    )
  ) : null;

  return (
    <WithPanel panel={panel}>
      <div className="max-w-4xl space-y-6">
        <h1 className="text-2xl font-semibold">Suppliers</h1>

        {canManage && (
          <details className="card" open={suppliers.length === 0}>
            <summary className="cursor-pointer font-medium">
              Add a supplier
            </summary>
            <ActionForm
              action={addSupplier.bind(null, tenantId)}
              className="mt-3 grid gap-3 sm:grid-cols-2"
            >
              <SupplierFields />
              <div>
                <button className="btn">Add supplier</button>
              </div>
            </ActionForm>
          </details>
        )}

        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-stone-500">
              <tr>
                <th className="pb-2">Supplier</th>
                <th className="pb-2">Contact</th>
                <th className="pb-2 text-right">Open orders</th>
              </tr>
            </thead>
            <tbody>
              {suppliers.map((s) => (
                <tr
                  key={s.id}
                  className={`border-t border-stone-100 ${s.id === open ? "bg-navy-tint" : ""} ${s.archivedAt ? "opacity-60" : ""}`}
                  aria-current={s.id === open || undefined}
                >
                  <td className="py-2">
                    <Link
                      href={hrefFor(s.id)}
                      scroll={false}
                      className="font-medium hover:underline"
                    >
                      {s.name}
                    </Link>
                    {s.archivedAt && (
                      <span className="ml-2 text-xs text-stone-500">
                        archived
                      </span>
                    )}
                  </td>
                  <td className="text-stone-600">
                    {[s.contactName, s.email, s.phone]
                      .filter(Boolean)
                      .join(" · ") || <span className="text-stone-400">—</span>}
                  </td>
                  <td className="text-right tabular-nums">{s.openOrders}</td>
                </tr>
              ))}
              {suppliers.length === 0 && (
                <tr>
                  <td colSpan={3} className="py-4 text-stone-500">
                    No suppliers yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Link
          href={`/b/${tenantId}/purchasing/suppliers${archived ? "" : "?archived=1"}`}
          className="text-sm text-stone-500 hover:underline"
        >
          {archived ? "Hide archived suppliers" : "Show archived suppliers"}
        </Link>
      </div>
    </WithPanel>
  );
}

/** A supplier in the right-hand panel: contact details, archive, and their latest orders. */
async function SupplierPanel({
  tenantId,
  supplier: s,
  closeHref,
  currency,
  canManage,
}: {
  tenantId: string;
  supplier: Supplier;
  closeHref: string;
  currency: string;
  canManage: boolean;
}) {
  const orders = await api<PurchaseOrderSummary[]>(
    `/purchase-orders?limit=5&supplierId=${encodeURIComponent(s.id)}`,
    { tenantId },
  );
  return (
    <SidePanel
      title={s.name}
      subtitle={
        s.archivedAt
          ? "Archived"
          : `${s.openOrders} open order${s.openOrders === 1 ? "" : "s"}`
      }
      closeHref={closeHref}
    >
      {canManage ? (
        <>
          <ActionForm
            key={JSON.stringify(s)}
            action={updateSupplier.bind(null, tenantId, s.id)}
            className="grid gap-3"
          >
            <SupplierFields supplier={s} labelled />
            <button className="btn justify-self-start">Save supplier</button>
          </ActionForm>
          <form
            action={archiveSupplier.bind(null, tenantId, s.id, !s.archivedAt)}
          >
            <button className="text-sm text-stone-500 hover:underline">
              {s.archivedAt ? "Restore this supplier" : "Archive this supplier"}
            </button>
          </form>
        </>
      ) : (
        <dl className="grid gap-2 text-sm">
          {[
            ["Contact", s.contactName],
            ["Email", s.email],
            ["Phone", s.phone],
            ["Notes", s.notes],
          ].map(([label, value]) =>
            value ? (
              <div key={label}>
                <dt className="text-xs text-stone-500">{label}</dt>
                <dd>{value}</dd>
              </div>
            ) : null,
          )}
        </dl>
      )}
      <section className="space-y-2 border-t border-stone-100 pt-4">
        <h3 className="text-sm font-semibold text-stone-700">Latest orders</h3>
        {orders.length === 0 && (
          <p className="text-sm text-stone-500">No orders yet.</p>
        )}
        <ul className="divide-y divide-stone-100 text-sm">
          {orders.map((o) => (
            <li
              key={o.id}
              className="flex items-center justify-between gap-2 py-2"
            >
              <Link
                href={`/b/${tenantId}/purchasing?status=&open=${o.id}`}
                className="font-medium hover:underline"
              >
                {o.reference}
              </Link>
              <StatusBadge status={o.status} />
              <span className="tabular-nums">
                {formatMoney(o.totalMinor, currency)}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </SidePanel>
  );
}

function SupplierFields({
  supplier,
  labelled = false,
}: {
  supplier?: Supplier;
  labelled?: boolean;
}) {
  const fields: [string, string, string, string | null | undefined, string?][] =
    [
      ["name", "Name", "Name", supplier?.name],
      [
        "contactName",
        "Contact person",
        "Contact person",
        supplier?.contactName,
      ],
      [
        "email",
        "Email (for sending orders)",
        "Email (for sending orders)",
        supplier?.email,
        "email",
      ],
      ["phone", "Phone", "Phone", supplier?.phone, "tel"],
      [
        "notes",
        "Notes",
        "Notes, e.g. account number, delivery days",
        supplier?.notes,
      ],
    ];
  return (
    <>
      {fields.map(([name, label, placeholder, value, type]) => {
        const input = (
          <input
            name={name}
            type={type ?? "text"}
            placeholder={labelled ? undefined : placeholder}
            defaultValue={value ?? ""}
            required={name === "name"}
            className={`input ${labelled ? "mt-1" : ""}`}
          />
        );
        return labelled ? (
          <label key={name} className="block text-xs text-stone-500">
            {label}
            {input}
          </label>
        ) : (
          <div key={name} className={name === "notes" ? "sm:col-span-2" : ""}>
            {input}
          </div>
        );
      })}
    </>
  );
}
