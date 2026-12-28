import { ApiClient, ApiError } from '@pos/sync';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { useSession } from '@/session';
import { Button, colors, ErrorText, styles } from '@/ui';

interface Person {
  id: string;
  name: string;
  locked: boolean;
}

/** Choosing your own PIN takes two entries; signing in takes one. */
type Step = 'pin' | 'new' | 'confirm';

const PROMPT: Record<Step, string> = { pin: 'Enter your PIN', new: 'Choose your own PIN', confirm: 'Enter your new PIN again' };

/**
 * Sign in on a paired register or handheld: tap your name, type your PIN on the
 * pad. The device's pairing proves which business and location this is, so no
 * email or password is needed. People are added on the web hub's Team page (Add).
 */
export default function PinSignIn() {
  const { session, update } = useSession();
  const [people, setPeople] = useState<Person[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [person, setPerson] = useState<Person | null>(null);
  const [step, setStep] = useState<Step>('pin');
  const [pin, setPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // The device credential, without anyone's sign-in.
  const device = new ApiClient({ baseUrl: session.apiUrl, tenantId: session.tenantId, deviceCredential: session.deviceCredential });

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const page = await device.get<{ people: Person[] }>('/pin-device/people');
      setPeople(page.people);
    } catch (err) {
      setLoadError(
        err instanceof ApiError && err.status === 401
          ? 'This device was revoked. Sign in with email to pair it again.'
          : `Could not reach Ample POS: ${(err as Error).message}`,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.apiUrl, session.tenantId, session.deviceCredential]);

  useEffect(() => void load(), [load]);

  const reset = (to: Person | null) => {
    setPerson(to);
    setStep('pin');
    setPin('');
    setNewPin('');
    setTyped('');
    setError('');
  };

  const signIn = async (current: string, chosen?: string) => {
    setBusy(true);
    setError('');
    try {
      const res = await device.post<{ token: string }>('/pin-device/login', { userId: person!.id, pin: current, ...(chosen ? { newPin: chosen } : {}) });
      await update({ token: res.token, userName: person!.name, pinSignIn: true, email: undefined });
      router.replace('/');
    } catch (err) {
      const code = err instanceof ApiError ? (err.body as { code?: string } | undefined)?.code : undefined;
      setTyped('');
      if (code === 'pin_change_required') {
        setPin(current);
        setStep('new');
      } else if (code === 'pin_too_easy') {
        setError((err as Error).message);
        setNewPin('');
        setStep('new');
      } else {
        // Wrong PIN, locked, or offline: start this person's entry again.
        setStep('pin');
        setPin('');
        setNewPin('');
        setError(code === 'bad_pin' ? 'That PIN isn’t right' : (err as Error).message);
        if (code === 'pin_locked') setPerson({ ...person!, locked: true });
      }
    } finally {
      setBusy(false);
    }
  };

  const enter = () => {
    if (typed.length < 4) return;
    if (step === 'pin') return void signIn(typed);
    if (step === 'new') {
      setNewPin(typed);
      setTyped('');
      setError('');
      return setStep('confirm');
    }
    if (typed !== newPin) {
      setError('The two PINs don’t match. Choose your PIN again.');
      setNewPin('');
      setTyped('');
      return setStep('new');
    }
    void signIn(pin, newPin);
  };

  const press = (key: string) => {
    if (busy) return;
    if (key === '⌫') return setTyped((t) => t.slice(0, -1));
    if (key === 'OK') return enter();
    setTyped((t) => (t.length < 8 ? t + key : t));
  };

  if (!people) {
    return (
      <View style={[styles.screen, { flex: 1, justifyContent: 'center' }]}>
        {loadError ? (
          <>
            <ErrorText>{loadError}</ErrorText>
            <Button title="Try again" onPress={() => void load()} />
            <Button title="Sign in with email" variant="secondary" onPress={() => router.push('/sign-in')} />
          </>
        ) : (
          <ActivityIndicator />
        )}
      </View>
    );
  }

  if (!person) {
    return (
      <ScrollView contentContainerStyle={styles.screen}>
        <Text style={styles.title}>Who’s signing in?</Text>
        <Text style={styles.muted}>
          {session.tenantName} · {session.device?.name} · {session.device?.locationName}
        </Text>
        {people.length === 0 && <Text style={styles.muted}>No one here signs in with a PIN yet. A manager can add people on the web hub’s Team page.</Text>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          {people.map((p) => (
            <Pressable
              key={p.id}
              accessibilityRole="button"
              onPress={() => reset(p)}
              style={({ pressed }) => [styles.card, { minWidth: 150, flexGrow: 1, alignItems: 'center', paddingVertical: 22, opacity: pressed ? 0.6 : 1 }]}
            >
              <Text style={{ fontSize: 17, fontWeight: '600', color: colors.text }}>{p.name}</Text>
              {p.locked && <Text style={{ color: colors.danger, fontSize: 12, marginTop: 4 }}>Locked</Text>}
            </Pressable>
          ))}
        </View>
        <View style={{ height: 16 }} />
        <Button title="Sign in with email" variant="secondary" onPress={() => router.push('/sign-in')} />
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={[styles.screen, { alignItems: 'center' }]}>
      <Text style={styles.title}>{person.name}</Text>
      {person.locked ? (
        <Text style={{ color: colors.danger }}>Too many wrong PINs. Ask a manager to reset your PIN.</Text>
      ) : (
        <>
          <Text style={styles.muted}>{PROMPT[step]}</Text>
          {step !== 'pin' && <Text style={[styles.muted, { textAlign: 'center' }]}>4 to 8 digits, not one digit repeated or a run like 1234.</Text>}
          <Text accessibilityLabel={`${typed.length} digits entered`} style={{ fontSize: 34, letterSpacing: 12, minHeight: 44, color: colors.text }}>
            {'•'.repeat(typed.length)}
          </Text>
          <ErrorText>{error}</ErrorText>
          <View style={{ width: 300, flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center' }}>
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'].map((key) => (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityLabel={key === '⌫' ? 'Delete' : key}
                disabled={busy || (key === 'OK' && typed.length < 4)}
                onPress={() => press(key)}
                style={({ pressed }) => ({
                  width: 88,
                  height: 72,
                  borderRadius: 12,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: key === 'OK' ? colors.navy : '#fff',
                  borderWidth: key === 'OK' ? 0 : 1,
                  borderColor: colors.border,
                  opacity: pressed || (key === 'OK' && typed.length < 4) ? 0.5 : 1,
                })}
              >
                {busy && key === 'OK' ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={{ fontSize: 24, fontWeight: '600', color: key === 'OK' ? '#fff' : colors.text }}>{key}</Text>
                )}
              </Pressable>
            ))}
          </View>
        </>
      )}
      <View style={{ height: 8 }} />
      <Button title={`Not ${person.name}?`} variant="secondary" onPress={() => reset(null)} />
    </ScrollView>
  );
}
