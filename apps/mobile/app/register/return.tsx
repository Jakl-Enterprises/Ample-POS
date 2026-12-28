import { parseReceiptBarcode } from '@pos/receipts';
import { formatMoney, returnableLines, returnAmount, type ReaderChoice, type ReaderRefund, type RefundRequest, type Sale } from '@pos/sync';
import { randomUUID } from 'expo-crypto';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { useRegister } from '@/register';
import { Button, colors, ErrorText, Field, styles } from '@/ui';

const POLL_MS = 2000;
const METHOD: Record<string, string> = { cash: 'Cash', card: 'Card', gift_card: 'Gift card', store_credit: 'Store credit', charge: 'Charge account' };

/**
 * Returns: find a past sale by its receipt (scan the barcode or type the
 * number), choose what comes back, and refund it. It's the same refund as on
 * the web: cash from this register, cards to the card, Interac debit on the
 * card reader, store credit and charge accounts to the customer's account.
 */
export default function ReturnScreen() {
  const params = useLocalSearchParams<{ receipt?: string }>();
  const { checkout, register } = useRegister();
  const [input, setInput] = useState(params.receipt ?? '');
  const [sale, setSale] = useState<Sale | null>(null);
  const [finding, setFinding] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [reason, setReason] = useState('');
  const [restock, setRestock] = useState(true);
  const [busy, setBusy] = useState(false);
  // Made once per refund and sent again on retry, so a retried refund is never recorded twice.
  const refundId = useRef(randomUUID());
  const request = useRef<RefundRequest | null>(null);
  // Interac debit: what must go back on the reader, the readers to pick from, and the attempt in progress.
  const [onReader, setOnReader] = useState<{ paymentId: string; amountMinor: number } | null>(null);
  const [readers, setReaders] = useState<ReaderChoice[] | null>(null);
  const [attempt, setAttempt] = useState<ReaderRefund | null>(null);

  const reset = () => {
    setQuantities({});
    setReason('');
    setRestock(true);
    setOnReader(null);
    setReaders(null);
    setAttempt(null);
    refundId.current = randomUUID();
    request.current = null;
  };

  const find = useCallback(
    async (value: string) => {
      const n = parseReceiptBarcode(value) ?? (/^\s*#?\d{1,15}\s*$/.test(value) ? Number(value.replace('#', '')) : NaN);
      setError('');
      setNotice('');
      if (!Number.isSafeInteger(n) || n < 1) return setError('Scan the receipt, or type its number, like 1042');
      setInput(String(n));
      setFinding(true);
      try {
        const found = await checkout.findReceipt(n);
        reset();
        setSale(found);
        if (!found) setError(`No sale has receipt #${n}`);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setFinding(false);
      }
    },
    [checkout],
  );

  // Opened from a scanned receipt barcode on the register.
  useEffect(() => {
    if (params.receipt) void find(params.receipt);
  }, [params.receipt, find]);

  const submit = async (refund: RefundRequest) => {
    if (!sale) return;
    setBusy(true);
    setError('');
    request.current = refund;
    try {
      const outcome = await checkout.refund(sale.id, refund, register?.id);
      if (outcome.status === 'on_reader') {
        setOnReader({ paymentId: outcome.paymentId, amountMinor: outcome.amountMinor });
        setAttempt(null);
      } else {
        reset();
        setSale(outcome.sale);
        setNotice(`Refund recorded on receipt #${outcome.sale.receiptNumber}.`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const refundChosen = () => {
    const lines = Object.entries(quantities)
      .filter(([, q]) => q > 0)
      .map(([saleLineId, quantity]) => ({ saleLineId, quantity }));
    if (!lines.length) return setError('Choose at least one item to refund');
    void submit({ id: refundId.current, lines, restock, reason: reason.trim() || undefined });
  };

  const startOnReader = async (readerId?: string) => {
    if (!sale || !onReader) return;
    setBusy(true);
    setError('');
    try {
      const started = await checkout.startReaderRefund(sale.id, { ...onReader, readerId });
      if (started.status === 'choose_reader') setReaders(started.readers);
      else {
        setReaders(null);
        setAttempt(started.refund);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // While the reader waits for the customer's card, keep asking; once it went through, record the refund.
  useEffect(() => {
    if (!sale || attempt?.status !== 'pending') return;
    const timer = setInterval(() => {
      checkout.readerRefundStep(sale.id, attempt.id, 'sync').then(
        (next) => {
          setAttempt(next);
          if (next.status === 'succeeded' && request.current) void submit(request.current);
        },
        () => {}, // A dropped connection: ask again next time.
      );
    }, POLL_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, sale?.id, checkout]);

  const stopWaiting = async () => {
    if (!sale || !attempt) return;
    setBusy(true);
    try {
      const next = await checkout.readerRefundStep(sale.id, attempt.id, 'cancel');
      setAttempt(next);
      if (next.status === 'succeeded' && request.current) await submit(request.current);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const lines = sale ? returnableLines(sale) : [];
  const total = lines.reduce((n, l) => n + returnAmount(l, quantities[l.id] ?? 0), 0);
  const paidBy = sale ? [...new Set(sale.payments.filter((p) => p.status === 'succeeded').map((p) => METHOD[p.method] ?? p.method))].join(', ') : '';
  const locked = !!onReader || busy;

  return (
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      <View style={styles.row}>
        <TextInput
          style={[styles.input, { flex: 1 }]}
          placeholder="Scan the receipt, or type its number"
          placeholderTextColor={colors.muted}
          value={input}
          onChangeText={setInput}
          autoCapitalize="characters"
          autoCorrect={false}
          returnKeyType="search"
          // Hardware scanners type the code and press enter.
          onSubmitEditing={() => void find(input)}
          blurOnSubmit={false}
          autoFocus={!params.receipt}
        />
        <Button title="Find" variant="secondary" onPress={() => void find(input)} busy={finding} />
      </View>
      {notice ? <Text style={{ color: colors.brand }}>{notice}</Text> : null}
      <ErrorText>{error}</ErrorText>

      {sale && (
        <View style={[styles.card, { gap: 12 }]}>
          <View style={[styles.row, { justifyContent: 'space-between', flexWrap: 'wrap' }]}>
            <Text style={{ fontSize: 17, fontWeight: '600' }}>Receipt #{sale.receiptNumber}</Text>
            <Text style={styles.muted}>
              {formatMoney(sale.totalMinor, sale.currency)}
              {paidBy ? ` · paid by ${paidBy}` : ''}
            </Text>
          </View>

          {sale.status !== 'completed' ? (
            <Text style={styles.muted}>This transaction was {sale.status === 'voided' ? 'voided' : 'never finished'}, so there’s nothing to refund.</Text>
          ) : !lines.length ? (
            <Text style={styles.muted}>Everything on this receipt has already been refunded.</Text>
          ) : (
            <>
              {lines.map((l) => {
                const q = quantities[l.id] ?? 0;
                const set = (next: number) => setQuantities((all) => ({ ...all, [l.id]: Math.max(0, Math.min(l.remaining, next)) }));
                return (
                  <View key={l.id} style={[styles.row, { justifyContent: 'space-between' }]}>
                    <View style={{ flex: 1 }}>
                      <Text>{l.description}</Text>
                      <Text style={styles.muted}>{formatMoney(l.eachMinor, sale.currency)} each</Text>
                    </View>
                    <Button title="−" variant="secondary" onPress={() => set(q - 1)} disabled={locked || q === 0} style={{ paddingVertical: 6 }} />
                    <Text style={{ minWidth: 32, textAlign: 'center', fontSize: 16 }}>{q}</Text>
                    <Button title="+" variant="secondary" onPress={() => set(q + 1)} disabled={locked || q >= l.remaining} style={{ paddingVertical: 6 }} />
                    <Text style={[styles.muted, { minWidth: 44 }]}>of {l.remaining}</Text>
                  </View>
                );
              })}
              <Field label="Reason (optional)" value={reason} onChangeText={setReason} editable={!locked} autoCapitalize="sentences" />
              <View style={[styles.row, { justifyContent: 'space-between' }]}>
                <Text>Put items back in stock</Text>
                <Switch value={restock} onValueChange={setRestock} disabled={locked} />
              </View>
              <Text style={styles.muted}>
                Card payments are refunded to the card. Cash is paid from this register. Interac debit is refunded on the card reader.
              </Text>

              {onReader ? (
                <View style={{ gap: 8, borderWidth: 1, borderColor: '#bae6fd', backgroundColor: '#f0f9ff', borderRadius: 8, padding: 12 }}>
                  <Text style={{ fontWeight: '600' }}>
                    Refund {formatMoney(onReader.amountMinor, sale.currency)} to the customer’s Interac debit card on the card reader
                  </Text>
                  {attempt?.status === 'pending' ? (
                    <>
                      <Text>Ask the customer to tap or insert the card they paid with on reader {attempt.readerCode}.</Text>
                      <Button title="Stop waiting" variant="secondary" onPress={() => void stopWaiting()} busy={busy} />
                    </>
                  ) : attempt?.status === 'succeeded' ? (
                    <Text>Refunded on the reader. Recording the refund…</Text>
                  ) : (
                    <>
                      {attempt?.status === 'failed' && (
                        <Text style={{ color: colors.danger }}>{attempt.error ?? 'The refund didn’t go through'}. Nothing was refunded.</Text>
                      )}
                      {readers ? (
                        readers.map((r) => <Button key={r.id} title={`${r.name} (${r.code})`} variant="secondary" onPress={() => void startOnReader(r.id)} busy={busy} />)
                      ) : (
                        <Button title={attempt ? 'Try again on the reader' : 'Refund on the reader'} onPress={() => void startOnReader()} busy={busy} />
                      )}
                      <Button
                        title="Back"
                        variant="secondary"
                        onPress={() => {
                          setOnReader(null);
                          setAttempt(null);
                          setReaders(null);
                        }}
                        disabled={busy}
                      />
                    </>
                  )}
                </View>
              ) : (
                <Button title={total ? `Refund ${formatMoney(total, sale.currency)}` : 'Refund'} onPress={refundChosen} busy={busy} disabled={!total} />
              )}
            </>
          )}
        </View>
      )}
    </ScrollView>
  );
}
