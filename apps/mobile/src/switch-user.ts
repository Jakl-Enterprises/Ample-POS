import { router } from 'expo-router';
import { Alert } from 'react-native';
import type { SyncValue } from './sync';

/**
 * Hand the device to the next person: their PIN screen comes up and the device
 * stays paired. Count entries upload under whoever is signed in when they are
 * sent, so anything still waiting must upload first.
 */
export async function switchUser(sync: Pick<SyncValue, 'flush' | 'engine'>, end: () => Promise<void>): Promise<void> {
  await sync.flush().catch(() => {});
  const { pending } = await sync.engine.status();
  if (pending > 0) {
    Alert.alert(
      'Still uploading',
      `${pending} count ${pending === 1 ? 'entry is' : 'entries are'} still waiting to upload. Check the connection and try again, so they’re saved under the right person.`,
    );
    return;
  }
  await end();
  router.replace('/pin');
}
