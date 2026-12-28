import { api } from '@/lib/api';
import { can, type CurrentTenant, type Location, type RegisterSummary } from '@/lib/types';
import { Register } from './register';
import { OpenRegisterForm } from '../../register-panel';

export default async function RegisterPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = await params;
  const [current, { session, paymentsProvider }, locations] = await Promise.all([
    api<CurrentTenant>('/tenant', { tenantId }),
    api<{ session: RegisterSummary | null; paymentsProvider: string }>('/registers/sessions/current', { tenantId }),
    api<Location[]>('/locations', { tenantId }),
  ]);
  if (!session) {
    return (
      <div className="max-w-3xl space-y-4">
        <h1 className="text-2xl font-semibold">Make a Sale</h1>
        <p className="text-sm text-stone-600">Open a register to start ringing up. Count the cash in the drawer first.</p>
        <OpenRegisterForm tenantId={tenantId} locations={locations} />
      </div>
    );
  }
  const location = locations.find((l) => l.id === session.locationId);

  return (
    <div className="max-w-6xl space-y-4">
      <div className="flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Register · {session.locationName}</h1>
        <a href={`/b/${tenantId}/sales`} className="text-sm text-stone-500 hover:underline">
          Transactions
        </a>
      </div>
      <Register
        tenantId={tenantId}
        sessionId={session.id}
        currency={current.tenant.currency}
        taxRateBps={location?.taxRateBps ?? 0}
        canDiscount={can(current.membership.permissions, 'pos.discount')}
        canOverride={can(current.membership.permissions, 'pos.price_override')}
        canRefund={can(current.membership.permissions, 'pos.refund')}
        canEditButtons={can(current.membership.permissions, 'catalog.manage')}
        simulatedReader={paymentsProvider === 'simulated'}
        giftCards={current.enabledModules.includes('gift-cards')}
        customers={current.enabledModules.includes('customers') && can(current.membership.permissions, 'customers.use')}
      />
    </div>
  );
}
