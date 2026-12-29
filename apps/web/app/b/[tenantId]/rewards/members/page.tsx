import Link from "next/link";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/money";
import { formatDate, homeTimeZone } from "@/lib/time";
import type { CurrentTenant, Location } from "@/lib/types";

interface Members {
  thresholdMinor: number;
  members: {
    customerId: string;
    name: string;
    phone: string | null;
    email: string | null;
    enrolledAt: string;
    progressMinor: number;
    openRewards: number;
    redeemedMinor: number;
  }[];
}

export default async function RewardMembersPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantId: string }>;
  searchParams: Promise<{ search?: string }>;
}) {
  const { tenantId } = await params;
  const { search = "" } = await searchParams;
  const [current, locations, data] = await Promise.all([
    api<CurrentTenant>("/tenant", { tenantId }),
    api<Location[]>("/locations?includeArchived=true", { tenantId }),
    api<Members>(`/rewards/members?search=${encodeURIComponent(search)}`, {
      tenantId,
    }),
  ]);
  const money = (n: number) => formatMoney(n, current.tenant.currency);
  const tz = homeTimeZone(locations);

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Members</h1>
        <p className="mt-1 text-stone-600">
          Customers enrolled in the rewards program
        </p>
      </div>

      <form className="flex gap-2">
        <input
          name="search"
          defaultValue={search}
          placeholder="Search by name or phone..."
          className="input max-w-sm"
        />
        <button className="btn-secondary">Search</button>
        {search && (
          <Link
            href={`/b/${tenantId}/rewards/members`}
            className="self-center text-sm text-stone-500 hover:underline"
          >
            Clear
          </Link>
        )}
      </form>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-stone-500">
            <tr>
              <th className="pb-2">Customer</th>
              <th className="pb-2">Phone</th>
              <th className="pb-2">Joined</th>
              <th className="pb-2">Toward next reward</th>
              <th className="pb-2 text-right">Open rewards</th>
              <th className="pb-2 text-right">Redeemed</th>
            </tr>
          </thead>
          <tbody>
            {data.members.map((m) => {
              const pct = Math.max(
                0,
                Math.min(100, (m.progressMinor / data.thresholdMinor) * 100),
              );
              return (
                <tr key={m.customerId} className="border-t border-stone-100">
                  <td className="py-2">
                    <Link
                      href={`/b/${tenantId}/customers/${m.customerId}`}
                      className="font-medium hover:underline"
                    >
                      {m.name}
                    </Link>
                  </td>
                  <td className="text-stone-600">{m.phone ?? "—"}</td>
                  <td className="text-stone-500">
                    {formatDate(m.enrolledAt, tz)}
                  </td>
                  <td className="min-w-40">
                    <div className="flex items-center gap-2">
                      <div
                        className="h-1.5 w-24 rounded-full bg-stone-100"
                        aria-hidden
                      >
                        <div
                          className="h-1.5 rounded-full bg-teal-600"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="tabular-nums text-stone-600">
                        {money(m.progressMinor)} of {money(data.thresholdMinor)}
                      </span>
                    </div>
                  </td>
                  <td className="text-right tabular-nums">{m.openRewards}</td>
                  <td className="text-right tabular-nums">
                    {money(m.redeemedMinor)}
                  </td>
                </tr>
              );
            })}
            {data.members.length === 0 && (
              <tr>
                <td colSpan={6} className="py-4 text-stone-500">
                  {search
                    ? `No members match “${search}”.`
                    : "No customers have joined the program yet."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
