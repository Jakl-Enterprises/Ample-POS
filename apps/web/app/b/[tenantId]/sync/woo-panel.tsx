import { ActionForm } from '@/components/action-form';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/time';
import type { Location } from '@/lib/types';
import { connectWoo, disconnectWoo, resolveWooIssue, runWooSync, saveWooLocation } from '../woo-actions';

export interface WooStatus {
  connected: boolean;
  id?: string;
  shopDomain?: string;
  status?: 'active' | 'error';
  statusMessage?: string | null;
  lastImportAt?: string | null;
  lastPushAt?: string | null;
  ordersCheckedAt?: string | null;
  settings?: { onlineOrdersLocationId?: string };
  webhookUrl?: string | null;
  counts?: { products: number; variants: number; openIssues: number };
}

interface Issue {
  id: number;
  kind: string;
  message: string;
  createdAt: string;
}

export async function WooPanel({ tenantId, status, locations, tz }: { tenantId: string; status: WooStatus; locations: Location[]; tz: string }) {
  if (!status.connected) return <WooConnect tenantId={tenantId} />;
  const when = (iso?: string | null) => (iso ? formatDateTime(iso, tz, true) : 'never');
  const issues = await api<Issue[]>('/integrations/woocommerce/issues', { tenantId });
  const locationName = locations.find((l) => l.id === status.settings?.onlineOrdersLocationId)?.name;
  const action = (a: 'import' | 'push' | 'reconcile' | 'webhooks', label: string, primary = false) => (
    <ActionForm action={runWooSync.bind(null, tenantId, a)}>
      <button className={primary ? 'btn' : 'btn-secondary'}>{label}</button>
    </ActionForm>
  );

  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold">WooCommerce</h2>
      <section className={`card space-y-3 ${status.status === 'error' ? 'border-red-300' : ''}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-medium">WooCommerce · {status.shopDomain}</p>
            <p className={`text-sm ${status.status === 'error' ? 'text-red-700' : 'text-stone-500'}`}>{status.statusMessage}</p>
          </div>
          <form action={disconnectWoo.bind(null, tenantId)}>
            <button className="text-sm text-red-700 hover:underline">Disconnect</button>
          </form>
        </div>
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <div className="flex justify-between gap-3 sm:block">
            <dt className="text-stone-500">Products linked</dt>
            <dd>{`${status.counts!.products} (${status.counts!.variants} items)`}</dd>
          </div>
          <div className="flex justify-between gap-3 sm:block">
            <dt className="text-stone-500">Stock comes from</dt>
            <dd>{locationName ?? 'not chosen yet'}</dd>
          </div>
          <div className="flex justify-between gap-3 sm:block">
            <dt className="text-stone-500">Last product import</dt>
            <dd>{when(status.lastImportAt)}</dd>
          </div>
          <div className="flex justify-between gap-3 sm:block">
            <dt className="text-stone-500">Last stock update sent</dt>
            <dd>{when(status.lastPushAt)}</dd>
          </div>
          <div className="flex justify-between gap-3 sm:block">
            <dt className="text-stone-500">Online orders checked</dt>
            <dd>{when(status.ordersCheckedAt)}</dd>
          </div>
          <div className="flex justify-between gap-3 sm:block">
            <dt className="text-stone-500">Webhook address</dt>
            <dd className="break-all">{status.webhookUrl ?? 'set PUBLIC_API_URL on the server'}</dd>
          </div>
        </dl>
        <div className="flex flex-wrap gap-2 border-t border-stone-100 pt-3">
          {action('import', 'Import products from WooCommerce', true)}
          {action('push', 'Send stock to WooCommerce')}
          {action('reconcile', 'Check for missed orders')}
          {status.webhookUrl && action('webhooks', 'Turn on live updates')}
        </div>
        <p className="text-xs text-stone-500">
          WooCommerce is the source for product names, variations, SKUs, GTINs and regular prices. Ample POS is the source for stock counts. Paid online
          orders reduce stock here at the location below, and cancelled ones put it back.
        </p>
      </section>

      <section className="card space-y-3">
        <h3 className="font-medium">Stock location</h3>
        <p className="text-sm text-stone-600">
          WooCommerce keeps one stock count per item, so choose the Ample POS location it should show. The first time an item is linked we start from
          WooCommerce’s count; after that, counts from Ample POS are sent to the store.
        </p>
        <ActionForm action={saveWooLocation.bind(null, tenantId)} className="flex flex-wrap items-center gap-2">
          <label className="text-sm" htmlFor="woo-location">
            Website stock comes from
          </label>
          <select id="woo-location" name="locationId" defaultValue={status.settings?.onlineOrdersLocationId ?? ''} className="input w-48">
            <option value="">Not chosen (nothing is sent)</option>
            {locations.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button className="btn-secondary">Save</button>
        </ActionForm>
      </section>

      <section className="space-y-2">
        <h3 className="font-medium">Needs attention</h3>
        <ul className="card divide-y divide-stone-100 text-sm">
          {issues.map((i) => (
            <li key={i.id} className="flex items-start justify-between gap-3 py-2">
              <span>
                {i.message}
                <span className="block text-xs text-stone-400">{formatDateTime(i.createdAt, tz, true)}</span>
              </span>
              <form action={resolveWooIssue.bind(null, tenantId, i.id)}>
                <button className="text-xs text-stone-500 hover:underline">Dismiss</button>
              </form>
            </li>
          ))}
          {issues.length === 0 && <li className="py-2 text-stone-500">Nothing needs attention.</li>}
        </ul>
      </section>
    </div>
  );
}

function WooConnect({ tenantId }: { tenantId: string }) {
  return (
    <div className="max-w-2xl space-y-4">
      <h2 className="text-lg font-semibold">WooCommerce</h2>
      <ActionForm action={connectWoo.bind(null, tenantId)} className="card space-y-3">
        <h3 className="font-medium">Connect your WooCommerce store</h3>
        <p className="text-sm text-stone-600">
          In WordPress, go to WooCommerce → Settings → Advanced → REST API, choose <em>Add key</em>, give it <strong>Read/Write</strong> permission, and
          paste the consumer key and secret here. The store must use https.
        </p>
        <label className="block text-sm">
          Store address
          <input name="storeAddress" placeholder="https://shop.example.com" required className="input mt-1" />
        </label>
        <label className="block text-sm">
          Consumer key
          <input name="consumerKey" placeholder="ck_…" autoComplete="off" required className="input mt-1" />
        </label>
        <label className="block text-sm">
          Consumer secret
          <input name="consumerSecret" type="password" placeholder="cs_…" autoComplete="off" required className="input mt-1" />
        </label>
        <p className="text-xs text-stone-500">Both are encrypted before they are stored and are never shown again.</p>
        <button className="btn">Connect WooCommerce</button>
      </ActionForm>
    </div>
  );
}
