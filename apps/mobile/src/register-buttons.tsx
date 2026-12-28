import { formatMoney, type CatalogVariant, type RegisterButton } from '@pos/sync';
import { useState } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { colors, styles } from './ui';

/**
 * The register's product buttons, chosen on the web register. A product with one
 * variant goes straight into the cart; one with several shows them to pick from.
 */
export function RegisterButtons({ buttons, onAdd }: { buttons: RegisterButton[]; onAdd: (v: CatalogVariant) => void }) {
  const { width } = useWindowDimensions();
  const [open, setOpen] = useState<string | null>(null);
  if (!buttons.length) return null;
  const columns = width >= 900 ? 4 : width >= 600 ? 3 : 2;
  const openButton = buttons.find((b) => b.productId === open);

  return (
    <View style={{ gap: 8, paddingBottom: 6 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {buttons.map((b) => {
          const low = Math.min(...b.variants.map((v) => v.priceMinor));
          const selected = open === b.productId;
          return (
            <Pressable
              key={b.productId}
              accessibilityRole="button"
              accessibilityState={b.variants.length > 1 ? { expanded: selected } : undefined}
              onPress={() => {
                if (b.variants.length === 1) {
                  setOpen(null);
                  onAdd(b.variants[0]!);
                } else setOpen(selected ? null : b.productId);
              }}
              style={({ pressed }) => [
                styles.card,
                {
                  width: `${(100 - (columns - 1) * 2) / columns}%`,
                  minHeight: 68,
                  padding: 10,
                  justifyContent: 'space-between',
                  borderColor: selected ? colors.brand : '#e7e5e4',
                  backgroundColor: selected ? '#f0fdf4' : '#fff',
                },
                pressed && { opacity: 0.7 },
              ]}
            >
              <Text numberOfLines={2} style={{ fontWeight: '600' }}>
                {b.name}
              </Text>
              <Text style={styles.muted}>{b.variants.length > 1 ? `${b.variants.length} options · from ${formatMoney(low)}` : formatMoney(low)}</Text>
            </Pressable>
          );
        })}
      </View>
      {openButton && (
        <View style={[styles.card, { gap: 8 }]}>
          <Text style={{ fontWeight: '600' }}>{openButton.name}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {openButton.variants.map((v) => (
              <Pressable
                key={v.id}
                accessibilityRole="button"
                onPress={() => {
                  setOpen(null);
                  onAdd(v);
                }}
                style={({ pressed }) => [styles.button, styles.secondary, { paddingVertical: 8 }, pressed && { opacity: 0.7 }]}
              >
                <Text>
                  {v.name} · {formatMoney(v.priceMinor)}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}
    </View>
  );
}
