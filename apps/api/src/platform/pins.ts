/** PINs for team members added by hand: 4 to 8 digits. */
export const PIN_PATTERN = /^\d{4,8}$/;

/** Wrong PINs in a row before a 15-minute lock, and before a lock only a manager can lift. */
export const PIN_SHORT_LOCK_AFTER = 5;
export const PIN_HARD_LOCK_AFTER = 10;
export const PIN_SHORT_LOCK_MS = 15 * 60_000;

/** PIN sign-ins last a working day, not 30 days like a password sign-in. */
export const PIN_SESSION_HOURS = 12;

/**
 * Why a PIN someone chose for themselves is too easy to guess, or null.
 * Turned down: one digit repeated (1111) and straight runs up or down (1234, 9876).
 */
export function pinProblem(pin: string): string | null {
  if (!PIN_PATTERN.test(pin)) return 'Use 4 to 8 digits';
  if (/^(\d)\1+$/.test(pin)) return 'Don’t use the same digit over and over';
  const steps = new Set<number>();
  for (let i = 1; i < pin.length; i++) steps.add((Number(pin[i]) - Number(pin[i - 1]) + 10) % 10);
  if (steps.size === 1 && (steps.has(1) || steps.has(9))) return 'Don’t use digits in a row like 1234';
  return null;
}
