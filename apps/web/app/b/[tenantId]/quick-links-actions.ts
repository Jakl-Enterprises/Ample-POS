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
