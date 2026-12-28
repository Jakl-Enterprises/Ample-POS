import { randomUUID } from "node:crypto";
import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { PanelMissing, SidePanel } from "@/components/panel/side-panel";
import { api, ApiError } from "@/lib/api";
import { formatMoney } from "@/lib/money";
import { formatDate, formatDateTime } from "@/lib/time";
import type { PurchaseOrder } from "@/lib/types";
import { receiveOrder } from "../purchasing-actions";
import { OrderActions } from "./[orderId]/order-actions";
import { StatusBadge } from "./status";

/**
 * A purchase order in the right-hand panel: what was ordered and received, receiving a delivery, and
 * closing or canceling. Editing and placing a draft stays on the full page, which has room for the item search.
 */
export async function OrderPanel({
  tenantId,
  orderId,
  closeHref,
  currency,
  timeZone,
  canManage,
}: {
  tenantId: string;
  orderId: string;
  closeHref: string;
  currency: string;
  timeZone: string;
  canManage: boolean;
}) {
  const order = await api<PurchaseOrder>(
    `/purchase-orders/${encodeURIComponent(orderId)}`,
    { tenantId },
  ).catch((err) => {
    if (err instanceof ApiError && (err.status === 404 || err.status === 400))
      return null;
    throw err;
  });
  if (!order)
    return (
      <SidePanel title="Purchase order" closeHref={closeHref}>
        <PanelMissing what="order" />
      </SidePanel>
    );
  const money = (n: number) => formatMoney(n, currency);
  const full = `/b/${tenantId}/purchasing/${order.id}`;
  const receiving =
    order.status === "ordered" || order.status === "partially_received";

  return (
    <SidePanel
      title={`${order.reference} · ${order.supplier.name}`}
      subtitle={
        <span className="flex flex-wrap items-center gap-2">
          <StatusBadge status={order.status} />
          <span>
            to {order.locationName}
            {order.orderedAt &&
              ` · ordered ${formatDate(order.orderedAt, timeZone)}`}
            {order.expectedOn && ` · needed by ${order.expectedOn}`}
          </span>
        </span>
      }
      closeHref={closeHref}
      fullHref={full}
    >
      {order.status === "draft" && (
        <p className="rounded-lg bg-stone-50 px-3 py-2 text-sm text-stone-700">
          This order is a draft.{" "}
          {canManage ? (
            <>
              <Link href={full} className="text-brand hover:underline">
                Open the full page
              </Link>{" "}
              to add items and place it.
            </>
          ) : (
            "It hasn’t been sent yet."
          )}
        </p>
      )}

      {receiving ? (
        <ActionForm
          key={`${order.id}:${order.receipts.length}`}
          action={receiveOrder.bind(null, tenantId, order.id, randomUUID())}
          className="space-y-3"
        >
          <h3 className="text-sm font-semibold text-stone-700">
            Receive a delivery
          </h3>
          <ul className="divide-y divide-stone-100">
            {order.lines.map((l) => {
              const left = Math.max(0, l.quantityOrdered - l.quantityReceived);
              return (
                <li
                  key={l.id}
                  className="flex items-center justify-between gap-3 py-2 text-sm"
                >
                  <div className="min-w-0">
                    <p className="truncate">{l.description}</p>
                    <p className="text-xs text-stone-500">
                      {l.quantityReceived} of {l.quantityOrdered} received ·{" "}
                      {l.onHand} in stock · {money(l.unitCostMinor)} each
                    </p>
                  </div>
                  <input
                    name={`qty:${l.id}`}
                    inputMode="numeric"
                    defaultValue={left || ""}
                    placeholder="0"
                    className="input w-20 shrink-0"
                    aria-label={`Arrived now: ${l.description}`}
                  />
                </li>
              );
            })}
          </ul>
          <input
            name="note"
            placeholder="Note, e.g. packing slip number (optional)"
            className="input"
          />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="updateCosts" defaultChecked /> Update
            item costs to what this order paid
          </label>
          <button className="btn">Receive into stock</button>
        </ActionForm>
      ) : (
        <section className="space-y-2">
          <ul className="divide-y divide-stone-100 text-sm">
            {order.lines.map((l) => (
              <li key={l.id} className="flex justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate">{l.description}</span>
                  <span className="text-xs text-stone-500">
                    {order.status === "draft"
                      ? `${l.quantityOrdered} ordered`
                      : `${l.quantityReceived} of ${l.quantityOrdered} received`}{" "}
                    · {money(l.unitCostMinor)} each
                  </span>
                </span>
                <span className="tabular-nums">
                  {money(l.unitCostMinor * l.quantityOrdered)}
                </span>
              </li>
            ))}
            {order.lines.length === 0 && (
              <li className="py-2 text-stone-500">No items yet.</li>
            )}
          </ul>
        </section>
      )}
      <p className="text-right text-sm font-medium">
        Total {money(order.totalMinor)}
      </p>

      {canManage && order.status === "partially_received" && (
        <OrderActions tenantId={tenantId} orderId={order.id} action="close" />
      )}
      {canManage && order.status === "ordered" && (
        <OrderActions tenantId={tenantId} orderId={order.id} action="cancel" />
      )}

      {order.receipts.length > 0 && (
        <section className="space-y-1 border-t border-stone-100 pt-4">
          <h3 className="text-sm font-semibold text-stone-700">Deliveries</h3>
          <ul className="text-sm">
            {order.receipts.map((r) => (
              <li key={r.id} className="py-1">
                <span className="text-stone-500">
                  {formatDateTime(r.createdAt, timeZone)}
                </span>{" "}
                · {r.units} units{r.receivedBy ? ` · ${r.receivedBy}` : ""}
                {r.note && <span className="text-stone-500"> · {r.note}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </SidePanel>
  );
}
