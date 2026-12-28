'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { api, ApiError, TOKEN_COOKIE } from '@/lib/api';
import { PIN_PAGE_COOKIE } from '@/lib/pin';

/** PIN sign-ins last a working day (the API ends them after 12 hours too). */
const PIN_SESSION_SECONDS = 12 * 60 * 60;
const CODE = /^[A-Za-z0-9_-]{43}$/;

export type PinState = { error?: string; chooseNew?: boolean } | undefined;

const field = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

export async function pinSignIn(code: string, userId: string, _: PinState, form: FormData): Promise<PinState> {
  const pin = field(form, 'pin');
  const newPin = field(form, 'newPin');
  if (newPin && newPin !== field(form, 'confirmPin')) return { chooseNew: true, error: 'The two new PINs don’t match' };
  let res: { token: string; tenantId: string; locationId: string };
  try {
    res = await api('/pin/' + encodeURIComponent(code) + '/login', {
      method: 'POST',
      anonymous: true,
      body: { userId, pin, ...(newPin ? { newPin } : {}) },
    });
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    const reason = (err.body as { code?: string } | undefined)?.code;
    if (reason === 'pin_change_required') return { chooseNew: true };
    return { error: err.message, chooseNew: reason === 'pin_too_easy' };
  }
  const jar = await cookies();
  const secure = process.env.NODE_ENV === 'production';
  jar.set(TOKEN_COOKIE, res.token, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: PIN_SESSION_SECONDS });
  jar.set(PIN_PAGE_COOKIE, code, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: PIN_SESSION_SECONDS });
  redirect(`/b/${res.tenantId}/clock?location=${res.locationId}`);
}

/** Signs out and goes back to the staff sign-in page, ready for the next person. */
export async function pinDone() {
  const jar = await cookies();
  if (jar.get(TOKEN_COOKIE)) await api('/auth/logout', { method: 'POST' }).catch(() => {});
  jar.delete(TOKEN_COOKIE);
  const code = jar.get(PIN_PAGE_COOKIE)?.value;
  jar.delete(PIN_PAGE_COOKIE);
  redirect(code && CODE.test(code) ? `/pin/${code}` : '/login');
}
