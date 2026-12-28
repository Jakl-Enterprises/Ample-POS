'use client';

import { useActionState } from 'react';
import { pinSignIn, type PinState } from '../actions';

/** Type your PIN; the first time, choose your own as well. */
export function PinForm({ code, userId, name }: { code: string; userId: string; name: string }) {
  const [state, action, pending] = useActionState<PinState, FormData>(pinSignIn.bind(null, code, userId), undefined);
  const digits = { inputMode: 'numeric' as const, pattern: '\\d{4,8}', autoComplete: 'off', required: true, className: 'input mt-1 text-center text-2xl tracking-[0.5em]' };

  return (
    <form action={action} className="card grid gap-4">
      <p className="text-lg font-semibold">{name}</p>
      <label className="block text-sm">
        {state?.chooseNew ? 'PIN you were given' : 'PIN'}
        <input name="pin" type="password" autoFocus={!state?.chooseNew} {...digits} />
      </label>
      {state?.chooseNew && (
        <>
          <p className="text-sm text-stone-600">Choose your own PIN: 4 to 8 digits, not one digit repeated or a run like 1234.</p>
          <label className="block text-sm">
            New PIN
            <input name="newPin" type="password" autoFocus {...digits} />
          </label>
          <label className="block text-sm">
            New PIN again
            <input name="confirmPin" type="password" {...digits} />
          </label>
        </>
      )}
      {state?.error && <p className="text-sm text-red-700">{state.error}</p>}
      <button className="btn w-full py-3 text-base" disabled={pending}>
        {state?.chooseNew ? 'Save PIN and sign in' : 'Sign in'}
      </button>
    </form>
  );
}
