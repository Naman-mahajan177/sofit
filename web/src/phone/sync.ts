import { AuthRequiredError } from '@/api/auth';
import type { PairedDevice } from '@/api/googleHealth';
import { kvGet } from '@/db/repo';
import type { SyncResult } from '@/sync/syncEngine';

import { call } from './bridge';

export const getStoredDevice = () => kvGet<PairedDevice | null>('device', null);
export const getLastSync = () => kvGet<SyncResult | null>('sync:last', null);

/** The phone does the syncing, so it works in the background too. Fresh data arrives before this resolves. */
export async function syncAll({ full = false }: { full?: boolean } = {}): Promise<Pick<SyncResult, 'errors'>> {
  const { errors, signedOut } = await call('sync', { full });
  if (signedOut) throw new AuthRequiredError();
  return { errors };
}
