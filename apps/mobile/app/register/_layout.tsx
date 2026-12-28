import { Stack } from 'expo-router';
import { RegisterProvider } from '@/register';

export default function RegisterLayout() {
  return (
    <RegisterProvider>
      <Stack screenOptions={{ headerTintColor: '#0b2e50' }}>
        <Stack.Screen name="index" options={{ title: 'Register' }} />
        <Stack.Screen name="pay" options={{ title: 'Payment', headerBackTitle: 'Cart' }} />
        <Stack.Screen name="reader" options={{ title: 'Card reader' }} />
        <Stack.Screen name="customer" options={{ title: 'Customer', presentation: 'modal' }} />
        <Stack.Screen name="close" options={{ title: 'Close register' }} />
        <Stack.Screen name="menu" options={{ title: 'More', headerBackTitle: 'Register' }} />
        <Stack.Screen name="held" options={{ title: 'Held sales', headerBackTitle: 'Register' }} />
        <Stack.Screen name="return" options={{ title: 'Return', headerBackTitle: 'Register' }} />
      </Stack>
    </RegisterProvider>
  );
}
