import * as BackgroundTask from 'expo-background-task';
import Constants from 'expo-constants';
import { File, Paths } from 'expo-file-system';
import * as Notifications from 'expo-notifications';
import * as Sharing from 'expo-sharing';
import * as TaskManager from 'expo-task-manager';
import { Alert, Linking, Platform } from 'react-native';

import { deleteAlarm, openGoogleHealthApp, rescheduleAll, saveAlarm, saveBedtimeReminder } from '@/alarm/alarms';
import { loadAlarms } from '@/alarm/plan';
import { AuthRequiredError, isSignedIn, signInWithGoogle, signOut } from '@/api/auth';
import { getIdentity, HealthApiError } from '@/api/googleHealth';
import { resetDatabase } from '@/db/db';
import { addChatMessage, clearChat, kvDelete, kvSet, saveCheckIn, saveNote, upsertScore } from '@/db/repo';
import { takeSnapshot } from '@/db/snapshot';
import { Channels, ensureNotificationPermission, notificationsBlocked } from '@/lib/notifications';
import { getSecret, SecretKeys, setSecret } from '@/lib/secrets';
import { SELF_TEST } from '@/lib/selftest';
import { MONITOR_TASK, registerMonitorTask, runMonitorChecks, unregisterMonitorTask } from '@/monitor/backgroundTask';
import { syncAll } from '@/sync/syncEngine';
import { checkWorkouts, sendTestMessage } from '@/workouts/postWorkout';

import type { Calls, Insets, Snapshot, Status, Write } from './protocol';

/** The page may read and save AI keys. Google's sign-in stays out of its reach. */
const PAGE_SECRETS: string[] = [SecretKeys.openRouterKey, SecretKeys.geminiKey, SecretKeys.mistralKey];

const WRITERS: Record<Write, (...args: never[]) => void> = { kvSet, kvDelete, saveNote, saveCheckIn, upsertScore, addChatMessage, clearChat };
export const write = (fn: Write, args: unknown[]) => WRITERS[fn]?.(...(args as never[]));

const orFalse = (p: Promise<boolean>) => p.catch(() => false);

export async function readStatus(): Promise<Status> {
  return {
    blocked: await orFalse(notificationsBlocked(Channels.workouts)),
    monitoring: await orFalse(TaskManager.isTaskRegisteredAsync(MONITOR_TASK)),
    background: await orFalse(BackgroundTask.getStatusAsync().then((s) => s === BackgroundTask.BackgroundTaskStatus.Available)),
    exactAlarms: Platform.OS !== 'android' || (await orFalse(Notifications.getExactAlarmPermissionsAsync().then((p) => p.granted))),
    version: Constants.expoConfig?.version ?? '',
  };
}

/** Two days back covers anything a later sync can still add to. */
export const recentSnapshot = (): Snapshot => takeSnapshot(Math.floor(Date.now() / 1000) - 2 * 86_400);

type Handlers = { [K in keyof Omit<Calls, 'start'>]: (args: Parameters<Calls[K]>[0]) => Promise<ReturnType<Calls[K]>> };

/** Everything the page can ask for. `changed` sends it fresh data. */
export const handlers = (changed: (snapshot: Snapshot) => void): Handlers => ({
  async signIn() {
    const result = await signInWithGoogle();
    if (!('ok' in result)) return result;
    try {
      await getIdentity();
      return result;
    } catch (e) {
      await signOut();
      if (e instanceof HealthApiError && e.reason === 'ACCOUNT_NOT_LINKED') {
        return { problem: 'This Google account isn’t linked to Google Health yet. Open the Google Health app, finish its setup with this account, then try again.' };
      }
      return { problem: (e as Error).message };
    }
  },
  async signOut() {
    await signOut();
    await unregisterMonitorTask().catch(() => {});
    return null;
  },
  async setUp() {
    await ensureNotificationPermission().catch(() => false);
    await registerMonitorTask().catch(() => false);
    return readStatus();
  },
  async sync({ full }) {
    // The emulator build has no Google account.
    if (SELF_TEST) {
      await checkWorkouts().catch(() => 0);
      changed(recentSnapshot());
      return { errors: [] };
    }
    try {
      const { errors } = await syncAll({ full });
      await checkWorkouts().catch(() => 0);
      await runMonitorChecks().catch(() => 0);
      changed(full ? takeSnapshot() : recentSnapshot());
      return { errors };
    } catch (e) {
      if (e instanceof AuthRequiredError) return { errors: [], signedOut: true };
      throw e;
    }
  },
  status: readStatus,
  async getSecret({ key }) {
    return PAGE_SECRETS.includes(key) ? getSecret(key) : null;
  },
  async setSecret({ key, value }) {
    if (PAGE_SECRETS.includes(key)) await setSecret(key, value);
    return null;
  },
  async testMessage() {
    return (await sendTestMessage()) || ((await ensureNotificationPermission()) && sendTestMessage());
  },
  async monitor({ on }) {
    await (on ? registerMonitorTask() : unregisterMonitorTask());
    return readStatus();
  },
  async saveAlarm(alarm) {
    if (alarm.enabled && !(await ensureNotificationPermission())) return { alarms: loadAlarms(), allowed: false };
    return { alarms: await saveAlarm(alarm), allowed: true };
  },
  async deleteAlarm({ id }) {
    return { alarms: await deleteAlarm(id) };
  },
  async saveBedtime(reminder) {
    if (reminder.enabled && !(await ensureNotificationPermission())) return { reminder: { ...reminder, enabled: false }, allowed: false };
    return { reminder: await saveBedtimeReminder(reminder), allowed: true };
  },
  async openSettings({ which }) {
    if (which === 'health') await openGoogleHealthApp().catch(() => {});
    else if (which === 'alarms') {
      const granted = await orFalse(Notifications.requestExactAlarmPermissionsAsync().then((p) => p.granted));
      // Alarms saved before this was allowed ring late until they are set again.
      if (granted) await rescheduleAll().catch(() => {});
    } else await Linking.openSettings();
    return readStatus();
  },
  async shareFile({ name, type, data }) {
    if (!(await Sharing.isAvailableAsync())) return false;
    const file = new File(Paths.cache, name.replace(/[^\w .-]/g, ''));
    file.create({ overwrite: true });
    file.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
    await Sharing.shareAsync(file.uri, { mimeType: type, dialogTitle: name });
    return true;
  },
  confirm: ({ title, text, yes, danger }) =>
    new Promise((resolve) =>
      Alert.alert(
        title,
        text,
        [
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
          { text: yes, style: danger ? 'destructive' : 'default', onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      ),
    ),
  async erase() {
    resetDatabase();
    changed(takeSnapshot());
    return null;
  },
});

export const startUp = async (open: string | null, insets: Insets): Promise<ReturnType<Calls['start']>> => ({
  snapshot: takeSnapshot(),
  signedIn: SELF_TEST || (await isSignedIn()),
  status: await readStatus(),
  insets,
  open,
});
