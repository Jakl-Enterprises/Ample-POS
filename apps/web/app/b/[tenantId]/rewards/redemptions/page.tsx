import Link from "next/link";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/money";
import { formatDateTime, homeTimeZone } from "@/lib/time";
import { rewardLabel, type CurrentTenant, type Location } from "@/lib/types";

interface Redemptions {
  count: number;
  totalMinor: number;
  redemptions: {
    id: string;
    customerId: string;
    name: string;
    phone: string | null;
    kind: "amount" | "percent";
    amountMinor: number | null;
    percentBps: number | null;
    redeemedMinor: number;
    redeemedAt: string;
    saleId: string;
    receiptNumber: number | null;
    saleStatus: string;
  }[];
}

const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

export default async function RedemptionHistoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantId: string }>;
  searchParams: Promise<{ search?: string; from?: string; to?: string }>;
}) {
  const { tenantId } = await params;
  const q = await searchParams;
  const search = q.search ?? "";
  const from = q.from && isDay(q.from) ? q.from : "";
  const to = q.to && isDay(q.to) ? q.to : "";
  const query = new URLSearchParams({
    search,
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  });
  const [current, locations, data] = await Promise.all([
    api<CurrentTenant>("/tenant", { tenantId }),
    api<Location[]>("/locations?includeArchived=true", { tenantId }),
    api<Redemptions>(`/rewards/redemptions?${query}`, { tenantId }),
  ]);
  const money = (n: number) => formatMoney(n, current.tenant.currency);
  const tz = homeTimeZone(locations);
  const filtered = Boolean(search || from || to);

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Redemption History</h1>
        <p className="mt-1 text-stone-600">Every reward applied to a sale</p>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <form className="flex flex-wrap items-end gap-2">
          <label className="text-sm">
            Customer
            <input
              name="search"
              defaultValue={search}
              placeholder="Name or phone"
              className="input mt-1 w-56"
            />
          </label>
          <label className="text-sm">
            From
            <input
              name="from"
              type="date"
              defaultValue={from}
              className="input mt-1"
            />
          </label>
          <label className="text-sm">
            To
            <input
              name="to"
              type="date"
              defaultValue={to}
              className="input mt-1"
            />
          </label>
          <button className="btn-secondary">Filter</button>
          {filtered && (
            <Link
              href={`/b/${tenantId}/rewards/redemptions`}
              className="self-center text-sm text-stone-500 hover:underline"
            >
              Clear
            </Link>
          )}
        </form>
        <div className="text-right">
          <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
            {data.count.toLocaleString("en-US")} redemption
            {data.count === 1 ? "" : "s"}
          </p>
          <p className="text-2xl font-semibold tabular-nums">
            {money(data.totalMinor)}
          </p>
        </div>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-stone-500">
            <tr>
              <th className="pb-2">When</th>
              <th className="pb-2">Customer</th>
              <th className="pb-2">Reward</th>
              <th className="pb-2">Sale</th>
              <th className="pb-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {data.redemptions.map((r) => (
              <tr key={r.id} className="border-t border-stone-100">
                <td className="py-2 text-stone-600">
                  {formatDateTime(r.redeemedAt, tz)}
                </td>
                <td>
                  <Link
                    href={`/b/${tenantId}/customers/${r.customerId}`}
                    className="font-medium hover:underline"
                  >
                    {r.name}
                  </Link>
                  {r.phone && (
                    <span className="ml-2 text-stone-500">{r.phone}</span>
                  )}
                </td>
                <td className="text-stone-600">{rewardLabel(r, money)}</td>
                <td>
                  <Link
                    href={`/b/${tenantId}/sales/${r.saleId}`}
                    className="hover:underline"
                  >
                    {r.receiptNumber !== null
                      ? `#${r.receiptNumber}`
                      : "Open sale"}
                  </Link>
                  {r.saleStatus === "voided" && (
                    <span className="ml-2 text-stone-500">voided</span>
                  )}
                </td>
                <td className="text-right tabular-nums">
                  {money(r.redeemedMinor)}
                </td>
              </tr>
            ))}
            {data.redemptions.length === 0 && (
              <tr>
                <td colSpan={5} className="py-4 text-stone-500">
                  No redemptions match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {data.count > data.redemptions.length && (
          <p className="mt-3 text-sm text-stone-500">
            Showing the newest {data.redemptions.length}. Narrow the dates to
            see older ones.
          </p>
        )}
      </div>
    </div>
  );
}
