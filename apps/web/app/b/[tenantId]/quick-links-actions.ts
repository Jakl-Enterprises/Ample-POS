'use server';

import { revalidatePath } from 'next/cache';
import { api, ApiError } from '@/lib/api';

/** Saves this person's sidebar links (page paths, in order). Returns a message on failure. */
export async function saveQuickLinks(tenantId: string, paths: string[]): Promise<{ error?: string }> {
  try {
    await api('/quick-links', { tenantId, method: 'PUT', body: { paths } });
  } catch (err) {
    if (err instanceof ApiError) return { error: err.message };
    throw err;
  }
  revalidatePath(`/b/${tenantId}`, 'layout');
  return {};
}

/** Back to the standard links. */
export async function resetQuickLinks(tenantId: string): Promise<{ error?: string }> {
  try {
    await api('/quick-links', { tenantId, method: 'DELETE' });
  } catch (err) {
    if (err instanceof ApiError) return { error: err.message };
    throw err;
  }
  revalidatePath(`/b/${tenantId}`, 'layout');
  return {};
}

/** Counts a page this person opened, for ranking their dashboard quick actions. Never fails the page. */
export async function recordVisit(tenantId: string, path: string): Promise<void> {
  if (typeof path !== 'string' || path.length > 300) return;
  await api('/quick-links/visits', { tenantId, method: 'POST', body: { path } }).catch(() => undefined);
}
