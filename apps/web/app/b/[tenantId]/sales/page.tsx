import Link from 'next/link';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { formatDateTime, zoneFinder } from '@/lib/time';
import type { CurrentTenant, Location, RegisterSummary, SaleSummary } from '@/lib/types';
import { closedParam, RegisterPanel } from '../register-panel';

const STATUS: Record<SaleSummary['status'], string> = {
  open: 'bg-sky-50 text-sky-800',
  completed: 'bg-teal-50 text-teal-800',
  voided: 'bg-stone-100 text-stone-500',
};

export default async function SalesPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantId: string }>;
  searchParams: Promise<{ receipt?: string; closed?: string }>;
}) {
  const { tenantId } = await params;
  const { receipt, closed } = await searchParams;
  const closedId = closedParam(closed);
  const closedSession = closedId ? await api<RegisterSummary>(`/registers/sessions/${closedId}`, { tenantId }).catch(() => null) : null;
  const qs = receipt && /^\d+$/.test(receipt) ? `?receipt=${receipt}` : '?limit=50';
  const [current, { session }, allLocations, { sales }] = await Promise.all([
    api<CurrentTenant>('/tenant', { tenantId }),
    api<{ session: RegisterSummary | null }>('/registers/sessions/current', { tenantId }),
    api<Location[]>('/locations?includeArchived=true', { tenantId }),
    api<{ sales: SaleSummary[] }>(`/sales${qs}`, { tenantId }),
  ]);
  // Archived stores still have past sales; only open ones can open a register.
  const zoneOf = zoneFinder(allLocations);
  const locations = allLocations.filter((l) => !l.archivedAt);
  const money = (n: number) => formatMoney(n, current.tenant.currency);

  return (
    <div className="max-w-5xl space-y-6">
      <h1 className="text-2xl font-semibold">Transactions</h1>

      <RegisterPanel
        tenantId={tenantId}
        currency={current.tenant.currency}
        session={session}
        closedSession={closedSession}
        locations={locations}
        returnTo="sales"
      />

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-medium">Recent transactions</h2>
          <form className="flex gap-2">
            <input name="receipt" defaultValue={receipt ?? ''} placeholder="Receipt #" inputMode="numeric" className="input w-32" />
            <button className="btn-secondary">Find</button>
          </form>
        </div>
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-stone-500">
              <tr>
                <th className="pb-2">Receipt</th>
                <th className="pb-2">When</th>
                <th className="pb-2">Location</th>
                <th className="pb-2">Cashier</th>
                <th className="pb-2">Customer</th>
                <th className="pb-2">Status</th>
                <th className="pb-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {sales.map((s) => (
                <tr key={s.id} className="border-t border-stone-100">
                  <td className="py-2">
                    <Link href={`/b/${tenantId}/sales/${s.id}`} className="font-medium hover:underline">
                      {s.receiptNumber ? `#${s.receiptNumber}` : 'View'}
                    </Link>
                  </td>
                  <td className="text-stone-500">{formatDateTime(s.createdAt, zoneOf(s.locationId))}</td>
                  <td>{s.locationName}</td>
                  <td>{s.cashier ?? s.cashierEmail}</td>
                  <td>
                    {s.customerId ? (
                      <Link href={`/b/${tenantId}/customers/${s.customerId}`} className="hover:underline">
                        {s.customerName}
                      </Link>
                    ) : (
                      <span className="text-stone-400">—</span>
                    )}
                  </td>
                  <td>
                    <span className={`rounded px-2 py-0.5 text-xs capitalize ${STATUS[s.status]}`}>{s.status}</span>
                    {s.refundedMinor > 0 && <span className="ml-2 text-xs text-red-700">refunded {money(s.refundedMinor)}</span>}
                  </td>
                  <td className="text-right tabular-nums">{money(s.totalMinor)}</td>
                </tr>
              ))}
              {sales.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-4 text-stone-500">
                    No sales yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
