'use server';

import { revalidatePath } from 'next/cache';
import { api, ApiError, attempt, type ActionState } from '@/lib/api';
import { parseMoney } from '@/lib/money';
import type { RewardSettings, Sale } from '@/lib/types';
import type { Result } from './sales-actions';

async function call<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    if (err instanceof ApiError) return { ok: false, error: err.message };
    throw err;
  }
}

/** Puts one of the customer's rewards on the sale. */
export async function redeemReward(tenantId: string, saleId: string, rewardId: string): Promise<Result<Sale>> {
  return call(() => api<Sale>(`/sales/${saleId}/reward`, { tenantId, method: 'POST', body: { rewardId } }));
}

export async function removeReward(tenantId: string, saleId: string): Promise<Result<Sale>> {
  return call(() => api<Sale>(`/sales/${saleId}/reward`, { tenantId, method: 'DELETE' }));
}

/** Signs the sale's customer up from the register, then returns the sale as it is now. */
export async function enrollAtRegister(tenantId: string, saleId: string, customerId: string): Promise<Result<Sale>> {
  return call(async () => {
    await api('/rewards/members', { tenantId, method: 'POST', body: { customerId } });
    return api<Sale>(`/sales/${saleId}`, { tenantId });
  });
}

const whole = (v: FormDataEntryValue | null) => (/^\s*\d+\s*$/.test(String(v ?? '')) ? Number(String(v).trim()) : NaN);
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

export async function saveRewardSettings(tenantId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const text = (k: string) => String(form.get(k) ?? '').trim();
  const thresholdMinor = parseMoney(text('threshold'));
  if (!thresholdMinor || thresholdMinor < 100) return { error: 'Enter the purchase threshold, like 100.00' };
  const rewardKind = text('rewardKind') === 'percent' ? 'percent' : 'amount';
  const value = text('rewardValue');
  let rewardAmountMinor = 500;
  let rewardPercentBps = 1000;
  if (rewardKind === 'amount') {
    const minor = parseMoney(value);
    if (!minor) return { error: 'Enter the reward amount, like 5.00' };
    rewardAmountMinor = minor;
  } else {
    const pct = Number(value);
    if (!/^\d+(\.\d{1,2})?$/.test(value) || pct <= 0 || pct > 100) return { error: 'Enter the reward as a percent from 0.01 to 100' };
    rewardPercentBps = Math.round(pct * 100);
  }
  // Expiry: a preset or a custom number of days; 0 or none never expires.
  const preset = text('expiry');
  const days = preset === 'custom' ? whole(form.get('expiryCustom')) : preset === 'none' ? 0 : whole(preset);
  if (!Number.isInteger(days) || days > 3650) return { error: 'Enter the days until a reward expires, from 0 (never) to 3650' };
  const trackingStartsOn = text('trackingStartsOn');
  if (!isDay(trackingStartsOn)) return { error: 'Choose the day earning begins' };
  const noEnd = form.get('noEndDate') === 'on';
  const trackingEndsOn = noEnd ? null : text('trackingEndsOn');
  if (trackingEndsOn !== null && !isDay(trackingEndsOn)) return { error: 'Choose an end date, or check No end date' };
  const holdDays = whole(form.get('holdDays'));
  if (!Number.isInteger(holdDays) || holdDays > 365) return { error: 'Enter the days a reward is held, from 0 to 365' };
  const overflow = text('overflow');
  const body: RewardSettings = {
    enabled: form.get('enabled') === 'on',
    thresholdMinor,
    rewardKind,
    rewardAmountMinor,
    rewardPercentBps,
    expiryDays: days === 0 ? null : days,
    trackingStartsOn,
    trackingEndsOn,
    overflow: overflow === 'one_carry' || overflow === 'reset' ? overflow : 'carry',
    autoEnroll: form.get('autoEnroll') === 'on',
    promptEnroll: form.get('promptEnroll') === 'on',
    notifyEarned: form.get('notifyEarned') === 'on',
    holdDays,
  };
  return attempt(async () => {
    await api('/rewards/settings', { tenantId, method: 'PUT', body });
    revalidatePath(`/b/${tenantId}/rewards`, 'layout');
    return { ok: body.enabled ? 'Saved. The program is on.' : 'Saved. The program is off.' };
  });
}

export async function issueReward(tenantId: string, customerId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const amountMinor = parseMoney(String(form.get('amount') ?? ''));
  if (!amountMinor) return { error: 'Enter the reward amount, like 5.00' };
  return attempt(async () => {
    await api(`/rewards/customers/${customerId}/rewards`, { tenantId, method: 'POST', body: { amountMinor, note: String(form.get('note') ?? '') } });
    revalidatePath(`/b/${tenantId}/customers/${customerId}`);
    return { ok: 'Reward issued' };
  });
}

export async function voidReward(tenantId: string, customerId: string, rewardId: string, _: ActionState, form: FormData): Promise<ActionState> {
  return attempt(async () => {
    await api(`/rewards/${rewardId}/void`, { tenantId, method: 'POST', body: { note: String(form.get('note') ?? '') } });
    revalidatePath(`/b/${tenantId}/customers/${customerId}`);
    return { ok: 'Reward voided' };
  });
}

export async function enrollCustomer(tenantId: string, customerId: string, _: ActionState, _form: FormData): Promise<ActionState> {
  return attempt(async () => {
    await api('/rewards/members', { tenantId, method: 'POST', body: { customerId } });
    revalidatePath(`/b/${tenantId}/customers/${customerId}`);
    return { ok: 'Joined the rewards program' };
  });
}

export async function unenrollCustomer(tenantId: string, customerId: string, _: ActionState, _form: FormData): Promise<ActionState> {
  return attempt(async () => {
    await api(`/rewards/members/${customerId}`, { tenantId, method: 'DELETE' });
    revalidatePath(`/b/${tenantId}/customers/${customerId}`);
    return { ok: 'Taken out of the rewards program. Their open rewards stay theirs.' };
  });
}
