import type { ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { PanelMissing, SidePanel } from "@/components/panel/side-panel";
import { api, ApiError } from "@/lib/api";
import { formatMoney } from "@/lib/money";
import { formatDate } from "@/lib/time";
import type { Customer } from "@/lib/types";
import { updateCustomer } from "../customer-actions";

/** A customer in the right-hand panel: contact details (editable with customers.manage) and balances. */
export async function CustomerPanel({
  tenantId,
  customerId,
  closeHref,
  currency,
  timeZone,
  canManage,
}: {
  tenantId: string;
  customerId: string;
  closeHref: string;
  currency: string;
  timeZone: string;
  canManage: boolean;
}) {
  const customer = await api<Customer>(
    `/customers/${encodeURIComponent(customerId)}`,
    { tenantId },
  ).catch((err) => {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400))
      return null;
    throw err;
  });
  if (!customer)
    return (
      <SidePanel title="Customer" closeHref={closeHref}>
        <PanelMissing what="customer" />
      </SidePanel>
    );
  const money = (n: number) => formatMoney(n, currency);
  const { storeCreditMinor, chargeMinor } = customer.accounts;

  return (
    <SidePanel
      title={customer.name}
      subtitle={
        [customer.email, customer.phone].filter(Boolean).join(" · ") ||
        undefined
      }
      closeHref={closeHref}
      fullHref={`/b/${tenantId}/customers/${customer.id}`}
    >
      <dl className="grid grid-cols-3 gap-3 text-sm">
        <Stat label="Visits" value={String(customer.visits)} />
        <Stat label="Spent" value={money(customer.spentMinor)} />
        <Stat
          label="Last visit"
          value={
            customer.lastVisitAt
              ? formatDate(customer.lastVisitAt, timeZone)
              : "—"
          }
        />
        <Stat label="Store credit" value={money(storeCreditMinor)} />
        <Stat
          label={chargeMinor < 0 ? "Account in credit" : "Owed on account"}
          value={money(Math.abs(chargeMinor))}
        />
      </dl>

      {canManage ? (
        <ActionForm
          key={customer.id}
          action={updateCustomer.bind(null, tenantId, customer.id)}
          className="grid gap-3"
        >
          <Field label="Name">
            <input
              name="name"
              defaultValue={customer.name}
              required
              className="input mt-1"
            />
          </Field>
          <Field label="Email (for receipts)">
            <input
              name="email"
              type="email"
              defaultValue={customer.email ?? ""}
              className="input mt-1"
            />
          </Field>
          <Field label="Phone">
            <input
              name="phone"
              type="tel"
              defaultValue={customer.phone ?? ""}
              className="input mt-1"
            />
          </Field>
          <Field label="Note">
            <input
              name="note"
              defaultValue={customer.note ?? ""}
              className="input mt-1"
            />
          </Field>
          <button className="btn justify-self-start">Save customer</button>
        </ActionForm>
      ) : (
        customer.note && <p className="text-sm">{customer.note}</p>
      )}
      <p className="text-xs text-stone-500">
        Store credit and account changes, pricing, loyalty points and their
        history are on the full page.
      </p>
    </SidePanel>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-stone-500">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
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
