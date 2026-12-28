'use server';

import { revalidatePath } from 'next/cache';
import { api, attempt, type ActionState } from '@/lib/api';

const str = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

/** Adds someone by hand: they sign in by picking their name and typing the starting PIN. */
export async function addMemberWithPin(tenantId: string, _: ActionState, form: FormData): Promise<ActionState> {
  return attempt(async () => {
    const name = str(form, 'name');
    await api('/members/manual', { tenantId, method: 'POST', body: { name, roleId: str(form, 'roleId'), pin: str(form, 'pin') } });
    revalidatePath(`/b/${tenantId}/team`);
    return { ok: `${name} added. Give them their starting PIN; they’ll choose their own the first time they sign in.` };
  });
}

/** A new starting PIN for someone who forgot theirs or got locked out. */
export async function resetMemberPin(tenantId: string, membershipId: string, _: ActionState, form: FormData): Promise<ActionState> {
  return attempt(async () => {
    await api(`/members/${membershipId}/pin`, { tenantId, method: 'POST', body: { pin: str(form, 'pin') } });
    revalidatePath(`/b/${tenantId}/team`);
    return { ok: 'New starting PIN set. They’ll choose their own when they next sign in.' };
  });
}

/** A location's staff sign-in link, shown once. Making a new one stops the old one. */
export async function createPinLink(tenantId: string, locationId: string): Promise<ActionState> {
  return attempt(async () => {
    const { link } = await api<{ link: string }>(`/pin-links/${locationId}`, { tenantId, method: 'POST' });
    revalidatePath(`/b/${tenantId}/team`);
    return { secret: link };
  });
}

export async function removePinLink(tenantId: string, locationId: string): Promise<ActionState> {
  return attempt(async () => {
    await api(`/pin-links/${locationId}`, { tenantId, method: 'DELETE' });
    revalidatePath(`/b/${tenantId}/team`);
    return { ok: 'Link turned off' };
  });
}
