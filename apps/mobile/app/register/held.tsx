import { formatMoney, type HeldSale } from '@pos/sync';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, Text, View } from 'react-native';
import { useRegister } from '@/register';
import { Button, colors, ErrorText, Field, styles } from '@/ui';

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/**
 * Held sales: park the cart to serve the next customer, and bring a parked one
 * back. They're the same held sales as on the web register: any register open
 * at this location sees them, and only one can resume each.
 */
export default function HeldSalesScreen() {
  const { checkout, cart, setCart, customer, setCustomer, newSale } = useRegister();
  const [held, setHeld] = useState<HeldSale[] | null>(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setHeld(await checkout.heldSales());
    } catch (err) {
      setError((err as Error).message);
    }
  }, [checkout]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const hold = async () => {
    setBusy('hold');
    setError('');
    try {
      await checkout.holdSale(cart, customer?.id ?? null, label);
      newSale();
      router.back();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const resume = async (sale: HeldSale) => {
    setBusy(sale.id);
    setError('');
    try {
      const resumed = await checkout.resumeHeldSale(sale.id);
      // A fresh sale id first, then the resumed cart and customer.
      newSale();
      setCart(resumed.cart);
      setCustomer(resumed.customer);
      router.back();
      if (resumed.dropped > 0) {
        const n = resumed.dropped;
        Alert.alert('Some items left out', `${n} item${n === 1 ? ' was' : 's were'} archived since this sale was held, so ${n === 1 ? 'it isn’t' : 'they aren’t'} in the cart.`);
      }
    } catch (err) {
      setError((err as Error).message);
      void load();
    } finally {
      setBusy(null);
    }
  };

  const discard = (sale: HeldSale) =>
    Alert.alert('Discard this held sale?', 'Its cart is deleted. This can’t be undone.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: async () => {
          setBusy(sale.id);
          setError('');
          try {
            await checkout.discardHeldSale(sale.id);
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(null);
            void load();
          }
        },
      },
    ]);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="handled">
      {!cart.isEmpty && (
        <View style={[styles.card, { gap: 10 }]}>
          <Text style={{ fontWeight: '600', fontSize: 16 }}>Hold this sale</Text>
          <Text style={styles.muted}>
            {cart.itemCount} item{cart.itemCount === 1 ? '' : 's'} · {formatMoney(cart.subtotalMinor + (cart.accountPaymentMinor ?? 0))} before tax
            {customer ? ` · ${customer.name}` : ''}
          </Text>
          <Field label="Name or note (optional)" value={label} onChangeText={setLabel} placeholder="e.g. Blue jacket" maxLength={60} autoCapitalize="sentences" />
          <Button title="Hold sale" onPress={hold} busy={busy === 'hold'} disabled={busy !== null} />
        </View>
      )}

      <ErrorText>{error}</ErrorText>

      <Text style={{ fontWeight: '600', fontSize: 16 }}>Held at this location</Text>
      {held === null ? (
        <ActivityIndicator />
      ) : held.length === 0 ? (
        <Text style={styles.muted}>No sales are on hold.</Text>
      ) : (
        held.map((h) => (
          <View key={h.id} style={[styles.card, { gap: 8 }]}>
            <Text style={{ fontWeight: '600' }}>{h.label || `Held at ${time(h.createdAt)}`}</Text>
            <Text style={styles.muted}>
              {[`${h.itemCount} item${h.itemCount === 1 ? '' : 's'}`, h.customerName, h.heldBy && `held by ${h.heldBy}`, time(h.createdAt)]
                .filter(Boolean)
                .join(' · ')}
            </Text>
            {h.webOnly && <Text style={styles.muted}>Has {h.webOnly}: resume it on the web register.</Text>}
            <View style={[styles.row, { gap: 8 }]}>
              <Button
                title="Resume"
                onPress={() => void resume(h)}
                busy={busy === h.id}
                disabled={busy !== null || !cart.isEmpty || !!h.webOnly}
                style={{ flex: 1, paddingVertical: 8 }}
              />
              <Button title="Discard" variant="danger" onPress={() => discard(h)} disabled={busy !== null} style={{ flex: 1, paddingVertical: 8 }} />
            </View>
          </View>
        ))
      )}
      {held && held.length > 0 && !cart.isEmpty && <Text style={styles.muted}>Hold or finish the sale in the cart before resuming another.</Text>}
    </ScrollView>
  );
}
