import { Receiving } from '@pos/sync';
import { randomUUID } from 'expo-crypto';
import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { useRegister } from '@/register';
import { useSession } from '@/session';
import { switchUser } from '@/switch-user';
import { useSync } from '@/sync';
import { colors, styles } from '@/ui';

interface Item {
  label: string;
  hint?: string;
  onPress: () => void;
  busy?: boolean;
  danger?: boolean;
}

/**
 * Everything under the register's More button, as a screen. It used to be a
 * pop-up, but Android shows at most three buttons in one, so the rest of the
 * list (Print tags, Close register) never appeared there.
 */
export default function RegisterMenu() {
  const { refreshCatalog, catalogSyncedAt, canRefund } = useRegister();
  const { api, session, switchUser: endSignIn } = useSession();
  const sync = useSync();
  const [canReceive, setCanReceive] = useState(false);
  const [canClose, setCanClose] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void new Receiving(api, randomUUID).available().then(setCanReceive, () => setCanReceive(false));
  }, [api]);
  // Only managers close registers; the server refuses anyone else.
  useEffect(() => {
    void api.get<{ membership: { permissions: string[] } }>('/tenant').then(
      (t) => setCanClose(t.membership.permissions.some((p) => p === '*' || p === 'pos.register.manage')),
      () => setCanClose(false),
    );
  }, [api, session.token]);

  const go = (href: Href) => () => router.push(href);
  const update = async () => {
    setUpdating(true);
    setNote(null);
    try {
      await refreshCatalog();
      setNote({ ok: true, text: 'Products updated' });
    } catch (err) {
      setNote({ ok: false, text: `Could not update products: ${(err as Error).message}` });
    } finally {
      setUpdating(false);
    }
  };

  const sections: { title: string; items: Item[] }[] = [
    {
      title: 'Selling',
      items: [
        { label: 'Held sales', hint: 'Hold the cart, or resume a held sale', onPress: go('/register/held') },
        ...(canRefund ? [{ label: 'Return', hint: 'Refund items from a past transaction', onPress: go('/register/return') }] : []),
      ],
    },
    {
      title: 'Products',
      items: [
        {
          label: 'Update products',
          hint: catalogSyncedAt ? `Last updated ${new Date(catalogSyncedAt).toLocaleString()}` : 'Download prices, barcodes and register buttons',
          onPress: () => void update(),
          busy: updating,
        },
        { label: 'Print tags', hint: 'Shelf and price tags', onPress: go('/tags') },
        ...(canReceive ? [{ label: 'Receive a delivery', hint: 'Check in a purchase order', onPress: go('/receiving') }] : []),
      ],
    },
    {
      title: 'Register',
      items: [
        {
          label: 'Switch user',
          hint: `Signed in as ${session.userName ?? session.email ?? 'you'}. The next person signs in with their PIN`,
          onPress: () => void switchUser(sync, endSignIn),
        },
        { label: 'Card reader', hint: 'Connect or change the card reader', onPress: go('/register/reader') },
        ...(canClose ? [{ label: 'Close register', hint: 'Count the drawer and end the shift', onPress: go('/register/close'), danger: true }] : []),
      ],
    },
  ];

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16, gap: 16 }}>
      {note && <Text style={{ color: note.ok ? colors.brand : colors.danger, fontWeight: '500' }}>{note.text}</Text>}
      {sections.map((section) => (
        <View key={section.title} style={{ gap: 6 }}>
          <Text style={[styles.muted, { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 }]}>{section.title}</Text>
          <View style={[styles.card, { padding: 0, overflow: 'hidden' }]}>
            {section.items.map((item, i) => (
              <Pressable
                key={item.label}
                accessibilityRole="button"
                accessibilityHint={item.hint}
                onPress={item.onPress}
                disabled={item.busy}
                style={({ pressed }) => [
                  { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: 16, paddingVertical: 10, gap: 12 },
                  i > 0 && { borderTopWidth: 1, borderColor: colors.border },
                  pressed && { backgroundColor: '#f5f5f4' },
                ]}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ fontSize: 16, color: item.danger ? colors.danger : colors.text }}>{item.label}</Text>
                  {item.hint && <Text style={styles.muted}>{item.hint}</Text>}
                </View>
                {item.busy ? <ActivityIndicator /> : <Text style={[styles.muted, { fontSize: 18 }]}>›</Text>}
              </Pressable>
            ))}
          </View>
        </View>
      ))}
    </ScrollView>
  );
}
