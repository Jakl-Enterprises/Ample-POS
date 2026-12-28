import { api } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { formatDateTime, zoneFinder } from '@/lib/time';
import { can, type CurrentTenant, type Location, type RegisterSummary } from '@/lib/types';
import { ActionForm } from '@/components/action-form';
import { closedParam, RegisterPanel } from '../register-panel';
import { closeRegister } from '../sales-actions';

export default async function RegistersPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantId: string }>;
  searchParams: Promise<{ closed?: string }>;
}) {
  const { tenantId } = await params;
  const closedId = closedParam((await searchParams).closed);
  const [current, sessions, locations] = await Promise.all([
    api<CurrentTenant>('/tenant', { tenantId }),
    api<RegisterSummary[]>('/registers/sessions?limit=100', { tenantId }),
    api<Location[]>('/locations?includeArchived=true', { tenantId }),
  ]);
  // Your own register (the one this sign-in opened on the web), to go to or close from here too.
  // It needs pos.sell; without it this page is the shift list alone.
  const sells = can(current.membership.permissions, 'pos.sell');
  const manages = can(current.membership.permissions, 'pos.register.manage');
  const [own, closedSession] = sells
    ? await Promise.all([
        api<{ session: RegisterSummary | null }>('/registers/sessions/current', { tenantId }),
        closedId ? api<RegisterSummary>(`/registers/sessions/${closedId}`, { tenantId }).catch(() => null) : null,
      ])
    : [null, null];
  const zoneOf = zoneFinder(locations);
  const money = (n: number | null) => (n === null ? '—' : formatMoney(n, current.tenant.currency));

  return (
    <div className="max-w-6xl space-y-6">
      <h1 className="text-2xl font-semibold">End of Day</h1>
      {sells && (
        <RegisterPanel
          tenantId={tenantId}
          currency={current.tenant.currency}
          session={own?.session ?? null}
          closedSession={closedSession}
          locations={locations.filter((l) => !l.archivedAt)}
          returnTo="registers"
          canClose={manages}
        />
      )}
      <p className="text-sm text-stone-600">
        Each row is one shift. Expected cash is the starting float plus cash transactions minus cash refunds. {manages ? 'Close each open register with the cash counted in its drawer.' : 'A manager closes each register with the cash counted in its drawer.'}
      </p>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-stone-500">
            <tr>
              <th className="pb-2">Opened</th>
              <th className="pb-2">Location</th>
              <th className="pb-2">Status</th>
              <th className="pb-2 text-right">Transactions</th>
              <th className="pb-2 text-right">Card</th>
              <th className="pb-2 text-right">Cash</th>
              <th className="pb-2 text-right">Expected cash</th>
              <th className="pb-2 text-right">Counted</th>
              <th className="pb-2 text-right">Over / short</th>
            </tr>
          </thead>
          <tbody>
            {sessions.map((s) => (
              <tr key={s.id} className="border-t border-stone-100">
                <td className="py-2 whitespace-nowrap">{formatDateTime(s.openedAt, zoneOf(s.locationId))}</td>
                <td>
                  {s.locationName}
                  {s.deviceId ? '' : <span className="ml-1 text-xs text-stone-400">(web)</span>}
                </td>
                <td>
                  {manages && s.status === 'open' && s.id !== own?.session?.id ? (
                    <ActionForm action={closeRegister.bind(null, tenantId, s.id, 'registers')} className="flex gap-1.5">
                      <input name="counted" inputMode="decimal" placeholder="Cash counted" required aria-label={`Cash counted at ${s.locationName}`} className="input w-28 py-1" />
                      <button className="btn-secondary py-1">Close</button>
                    </ActionForm>
                  ) : (
                    <span className="capitalize">{s.status}</span>
                  )}
                </td>
                <td className="text-right tabular-nums">
                  {s.totals.salesCount} · {money(s.totals.grossMinor)}
                </td>
                <td className="text-right tabular-nums">
                  {money(s.totals.cardMinor)}
                  {s.totals.giftCardMinor > 0 && <div className="text-xs text-stone-500">+ {money(s.totals.giftCardMinor)} gift cards</div>}
                  {s.totals.storeCreditMinor > 0 && <div className="text-xs text-stone-500">+ {money(s.totals.storeCreditMinor)} store credit</div>}
                  {s.totals.chargeMinor > 0 && <div className="text-xs text-stone-500">+ {money(s.totals.chargeMinor)} charged to accounts</div>}
                </td>
                <td className="text-right tabular-nums">{money(s.totals.cashMinor - s.totals.cashRefundsMinor)}</td>
                <td className="text-right tabular-nums">{money(s.totals.expectedCashMinor)}</td>
                <td className="text-right tabular-nums">{money(s.countedCashMinor)}</td>
                <td
                  className={`text-right font-medium tabular-nums ${s.varianceMinor && s.varianceMinor < 0 ? 'text-red-700' : s.varianceMinor ? 'text-teal-700' : ''}`}
                >
                  {s.varianceMinor === null ? '—' : `${s.varianceMinor > 0 ? '+' : ''}${money(s.varianceMinor)}`}
                </td>
              </tr>
            ))}
            {sessions.length === 0 && (
              <tr>
                <td colSpan={9} className="py-4 text-stone-500">
                  No registers opened yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
