import Link from "next/link";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/money";
import type { CurrentTenant, RewardSettings } from "@/lib/types";
import { ProgramStatus } from "./program-status";

interface Overview {
  redeemedMinor: number;
  redemptions: number;
  earnedMinor: number;
  issued: number;
  openRewards: number;
  openMinor: number;
  members: number;
  top: {
    customerId: string;
    name: string;
    phone: string | null;
    redemptions: number;
    redeemedMinor: number;
  }[];
}

export default async function RewardsOverviewPage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  const { tenantId } = await params;
  const [current, overview, settings] = await Promise.all([
    api<CurrentTenant>("/tenant", { tenantId }),
    api<Overview>("/rewards/overview", { tenantId }),
    api<RewardSettings>("/rewards/settings", { tenantId }),
  ]);
  const money = (n: number) => formatMoney(n, current.tenant.currency);
  const stats = [
    {
      label: "Redeemed",
      value: money(overview.redeemedMinor),
      note: "All-time program total",
    },
    {
      label: "Earned",
      value: money(overview.earnedMinor),
      note: "Value of every reward issued",
    },
    {
      label: "Open rewards",
      value: overview.openRewards.toLocaleString("en-US"),
      note: "Issued and not yet spent",
    },
    {
      label: "Members",
      value: overview.members.toLocaleString("en-US"),
      note: "Enrolled customers",
    },
  ];

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Rewards Overview</h1>
          <p className="mt-1 text-stone-600">The whole program, all-time</p>
        </div>
        <ProgramStatus tenantId={tenantId} enabled={settings.enabled} />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((s) => (
          <section key={s.label} className="card">
            <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
              {s.label}
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {s.value}
            </p>
            <p className="mt-1 text-sm text-stone-500">{s.note}</p>
          </section>
        ))}
      </div>

      <section className="card overflow-x-auto">
        <h2 className="font-medium">Redeemed by customer</h2>
        <p className="text-sm text-stone-500">Top 25 by amount redeemed</p>
        <table className="mt-3 w-full text-sm">
          <thead className="text-left text-stone-500">
            <tr>
              <th className="pb-2">Customer</th>
              <th className="pb-2">Phone</th>
              <th className="pb-2 text-right">Redemptions</th>
              <th className="pb-2 text-right">Redeemed</th>
            </tr>
          </thead>
          <tbody>
            {overview.top.map((c) => (
              <tr key={c.customerId} className="border-t border-stone-100">
                <td className="py-2">
                  <Link
                    href={`/b/${tenantId}/customers/${c.customerId}`}
                    className="font-medium hover:underline"
                  >
                    {c.name}
                  </Link>
                </td>
                <td className="text-stone-600">{c.phone ?? "—"}</td>
                <td className="text-right tabular-nums">{c.redemptions}</td>
                <td className="text-right tabular-nums">
                  {money(c.redeemedMinor)}
                </td>
              </tr>
            ))}
            {overview.top.length === 0 && (
              <tr>
                <td colSpan={4} className="py-4 text-stone-500">
                  No rewards have been redeemed yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
