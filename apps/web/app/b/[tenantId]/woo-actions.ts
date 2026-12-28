'use server';

import { revalidatePath } from 'next/cache';
import { api, attempt, type ActionState } from '@/lib/api';

const path = (tenantId: string) => `/b/${tenantId}/sync`;
const str = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

export async function connectWoo(tenantId: string, _: ActionState, form: FormData): Promise<ActionState> {
  return attempt(async () => {
    await api('/integrations/woocommerce/connect', {
      tenantId,
      method: 'POST',
      body: { storeAddress: str(form, 'storeAddress'), consumerKey: str(form, 'consumerKey'), consumerSecret: str(form, 'consumerSecret') },
    });
    revalidatePath(path(tenantId));
  });
}

export async function disconnectWoo(tenantId: string) {
  await api('/integrations/woocommerce', { tenantId, method: 'DELETE' });
  revalidatePath(path(tenantId));
}

type WooAction = 'import' | 'push' | 'reconcile' | 'webhooks';
const WOO_ACTIONS: readonly WooAction[] = ['import', 'push', 'reconcile', 'webhooks'];

const describe: Record<WooAction, (r: never) => string> = {
  import: (r: { products: number; created: number; updated: number; matched: number; skipped: number }) =>
    `Imported ${r.products} products: ${r.created} new, ${r.matched} matched by SKU, ${r.updated} updated${r.skipped ? `, ${r.skipped} skipped` : ''}.`,
  push: (r: { seeded: number; pushed: number; unchanged: number; conflicts: number; failed: number }) =>
    `Stock sent: ${r.pushed} updated, ${r.unchanged} already right${r.seeded ? `, ${r.seeded} started from the store's count` : ''}${r.conflicts ? `, ${r.conflicts} changed in the store meanwhile (will retry)` : ''}${r.failed ? `, ${r.failed} failed` : ''}.`,
  reconcile: (r: { orders: number; stock: { pushed: number } }) => `Checked ${r.orders} recent online orders and updated ${r.stock.pushed} stock levels.`,
  webhooks: (r: { topic: string; ok: boolean; error: string | null }[]) =>
    r.every((x) => x.ok) ? 'The store will now tell us about product and order changes.' : `Some webhooks failed: ${r.filter((x) => !x.ok).map((x) => `${x.topic} (${x.error})`).join(', ')}`,
};

export async function runWooSync(tenantId: string, action: WooAction, _: ActionState): Promise<ActionState> {
  if (!WOO_ACTIONS.includes(action)) return { error: 'Unknown action' };
  return attempt(async () => {
    const result = await api(`/integrations/woocommerce/${action}`, { tenantId, method: 'POST' });
    revalidatePath(path(tenantId));
    return { ok: (describe[action] as (r: unknown) => string)(result) };
  });
}

export async function saveWooLocation(tenantId: string, _: ActionState, form: FormData): Promise<ActionState> {
  return attempt(async () => {
    await api('/integrations/woocommerce/settings', { tenantId, method: 'PUT', body: { locationId: str(form, 'locationId') || null } });
    revalidatePath(path(tenantId));
  });
}

export async function resolveWooIssue(tenantId: string, id: number) {
  if (!Number.isSafeInteger(id)) return;
  await api(`/integrations/woocommerce/issues/${id}/resolve`, { tenantId, method: 'POST' });
  revalidatePath(path(tenantId));
}
