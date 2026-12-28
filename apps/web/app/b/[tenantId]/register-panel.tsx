import Link from 'next/link';
import { ActionForm } from '@/components/action-form';
import { formatMoney } from '@/lib/money';
import type { Location, RegisterSummary } from '@/lib/types';
import { closeRegister, openRegister, type CloseReturn } from './sales-actions';

/**
 * This person's web register: the summary after closing one, then either the
 * open register (Go to register, Cash counted, Close register) or the form to
 * open one. Shown on End of Day; closing comes back there.
 */
export function RegisterPanel({
  tenantId,
  currency,
  session,
  closedSession,
  locations,
  returnTo,
  canClose,
}: {
  tenantId: string;
  currency: string;
  session: RegisterSummary | null;
  /** The register just closed (from `?closed=`), for its expected-vs-counted summary. */
  closedSession: RegisterSummary | null;
  /** Open locations, for opening a register. */
  locations: Location[];
  returnTo: CloseReturn;
  /** Managers close registers (pos.register.manage); cashiers leave theirs open for one. */
  canClose: boolean;
}) {
  const money = (n: number) => formatMoney(n, currency);
  return (
    <>
      {closedSession?.status === 'closed' && (
        <section className="card border-teal-200 bg-teal-50">
          <p className="font-medium">Register closed at {closedSession.locationName}</p>
          <p className="mt-1 text-sm">
            Expected {money(closedSession.totals.expectedCashMinor ?? 0)} · counted {money(closedSession.countedCashMinor ?? 0)} ·{' '}
            <span className={closedSession.varianceMinor && closedSession.varianceMinor < 0 ? 'font-semibold text-red-700' : 'font-semibold'}>
              {closedSession.varianceMinor === 0
                ? 'drawer balances'
                : `${(closedSession.varianceMinor ?? 0) < 0 ? 'short' : 'over'} ${money(Math.abs(closedSession.varianceMinor ?? 0))}`}
            </span>
          </p>
        </section>
      )}

      {session ? (
        <section className="card flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="font-medium">Register open at {session.locationName}</p>
            <p className="text-sm text-stone-500">
              {session.totals.salesCount} transactions · {money(session.totals.grossMinor)} · cash expected in drawer {money(session.totals.expectedCashMinor ?? 0)}
            </p>
          </div>
          <div className="flex flex-wrap items-start gap-3">
            <Link href={`/b/${tenantId}/sales/register`} className="btn">
              Go to register
            </Link>
            {canClose ? (
              <ActionForm action={closeRegister.bind(null, tenantId, session.id, returnTo)} className="flex flex-wrap gap-2">
                <input name="counted" inputMode="decimal" placeholder="Cash counted" required aria-label="Cash counted" className="input w-36" />
                <button className="btn-secondary">Close register</button>
              </ActionForm>
            ) : (
              <p className="self-center text-sm text-stone-500">A manager closes this register.</p>
            )}
          </div>
        </section>
      ) : (
        <OpenRegisterForm tenantId={tenantId} locations={locations} />
      )}
    </>
  );
}

/** The register named by `?closed=` (a UUID), or null. */
export const closedParam = (closed: string | undefined) => (closed && /^[0-9a-f-]{36}$/i.test(closed) ? closed : null);

/** Opening a register: which store and the starting cash. Opening goes straight to ringing up. */
export function OpenRegisterForm({ tenantId, locations }: { tenantId: string; locations: Location[] }) {
  return locations.length ? (
        <ActionForm action={openRegister.bind(null, tenantId)} className="card flex flex-wrap items-end gap-3">
          <label className="text-sm">
            Location
            <select name="locationId" className="input mt-1 w-48">
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Starting cash in drawer
            <input name="float" inputMode="decimal" placeholder="100.00" className="input mt-1 w-36" />
          </label>
          <button className="btn">Open register</button>
        </ActionForm>
      ) : (
        <p className="text-stone-600">
          Add a{' '}
          <Link href={`/b/${tenantId}/locations`} className="underline">
            location
          </Link>{' '}
          before opening a register.
        </p>
      );
}
