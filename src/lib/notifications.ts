import * as Notifications from 'expo-notifications';
import { AndroidAudioContentType, AndroidAudioUsage, AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications';
import { Platform } from 'react-native';

export const Channels = {
  // Android never lets a channel change its sound, so the louder one has a new name.
  alarm: 'wake',
  health: 'health',
  reminders: 'reminders',
  workouts: 'workouts',
} as const;

export const ALARM_CATEGORY = 'alarm';
export const WORKOUT_CATEGORY = 'workout';

let configured: Promise<void> | null = null;

/** Channels, categories and the foreground handler. Safe to call more than once. */
export function configureNotifications(): Promise<void> {
  configured ??= configure().catch((e) => {
    configured = null;
    throw e;
  });
  return configured;
}

async function configure() {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(Channels.alarm, {
      name: 'Alarms',
      importance: AndroidImportance.MAX,
      // A minute long, because Android plays a notification's sound once. It follows the alarm volume, so a phone on silent still rings.
      sound: 'cirrus_alarm.ogg',
      audioAttributes: { usage: AndroidAudioUsage.ALARM, contentType: AndroidAudioContentType.SONIFICATION },
      vibrationPattern: [0, ...Array.from({ length: 48 }, () => [800, 450]).flat()],
      bypassDnd: true,
      lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
    });
    await Notifications.deleteNotificationChannelAsync('alarm').catch(() => {});
    await Notifications.setNotificationChannelAsync(Channels.health, {
      name: 'Health alerts',
      importance: AndroidImportance.HIGH,
    });
    await Notifications.setNotificationChannelAsync(Channels.reminders, {
      name: 'Bedtime reminders',
      importance: AndroidImportance.DEFAULT,
    });
    await Notifications.setNotificationChannelAsync(Channels.workouts, {
      name: 'Workout summaries',
      importance: AndroidImportance.HIGH,
    });
  }

  await Notifications.setNotificationCategoryAsync(ALARM_CATEGORY, [
    { identifier: 'snooze', buttonTitle: 'Snooze 9 min', options: { opensAppToForeground: false } },
    { identifier: 'dismiss', buttonTitle: 'Dismiss', options: { opensAppToForeground: false, isDestructive: true } },
  ]);
  // These open the app: a button handled while the app is closed isn't guaranteed to be saved.
  await Notifications.setNotificationCategoryAsync(WORKOUT_CATEGORY, [
    { identifier: 'easy', buttonTitle: 'Easy', options: { opensAppToForeground: true } },
    { identifier: 'medium', buttonTitle: 'Medium', options: { opensAppToForeground: true } },
    { identifier: 'hard', buttonTitle: 'Hard', options: { opensAppToForeground: true } },
  ]);
}

export async function ensureNotificationPermission(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const res = await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowSound: true, allowBadge: false },
  });
  return res.granted;
}

/** True when the phone would silently drop a message on this channel. */
export async function notificationsBlocked(channelId: string): Promise<boolean> {
  if (!(await Notifications.getPermissionsAsync()).granted) return true;
  if (Platform.OS !== 'android') return false;
  const channel = await Notifications.getNotificationChannelAsync(channelId);
  return channel?.importance === AndroidImportance.NONE;
}

export async function notifyNow(title: string, body: string, channelId: string = Channels.health) {
  await Notifications.scheduleNotificationAsync({
    content: { title, body },
    trigger: Platform.OS === 'android' ? { channelId } : null,
  });
}
