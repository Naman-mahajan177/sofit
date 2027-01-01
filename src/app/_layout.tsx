// Registers the background monitor task at module scope, before any UI mounts.
import '@/monitor/backgroundTask';

import * as Notifications from 'expo-notifications';
import { DarkTheme, router, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import { snooze } from '@/alarm/alarms';
import { isSignedIn } from '@/api/auth';
import { Colors } from '@/constants/theme';
import { getDb } from '@/db/db';
import { saveNote } from '@/db/repo';
import { configureNotifications } from '@/lib/notifications';
import { seedOpenRouterKeyFromEnv } from '@/lib/secrets';
import { SELF_TEST, seedSelfTest } from '@/lib/selftest';
import { useAppStore } from '@/store/settings';
import { checkWorkouts, EFFORT_ACTIONS } from '@/workouts/postWorkout';

SplashScreen.preventAutoHideAsync();

const theme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: Colors.background, card: Colors.card, primary: Colors.text },
};

type WorkoutTap = { kind?: string; start?: string; date?: string };

/** Saves the effort button that was tapped, then opens that day's Strain tab. */
function handleWorkoutTap(response: Notifications.NotificationResponse) {
  const data = response.notification.request.content.data as WorkoutTap;
  if (data?.kind !== 'workout' || !data.start) return;
  Notifications.clearLastNotificationResponse();
  const effort = EFFORT_ACTIONS[response.actionIdentifier];
  if (effort) saveNote(data.start, { effort });
  Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => {});
  const store = useAppStore.getState();
  if (data.date) store.setSelectedDate(data.date);
  store.bumpData();
  router.navigate('/strain');
}

export default function RootLayout() {
  const hydrated = useAppStore((s) => s.hydrated);
  const ready = useAppStore((s) => s.signedIn && s.profile != null);

  useEffect(() => {
    getDb();
    configureNotifications().catch(() => {});
    seedOpenRouterKeyFromEnv()
      .catch(() => {})
      .then(() => {
        if (SELF_TEST) seedSelfTest();
        return SELF_TEST || isSignedIn();
      })
      .then((signedIn) => useAppStore.getState().hydrate(signedIn))
      .then(() => {
        if (SELF_TEST) configureNotifications().then(() => checkWorkouts());
      })
      .finally(() => SplashScreen.hideAsync());

    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const { actionIdentifier, notification } = response;
      const data = notification.request.content.data as { kind?: string; alarmId?: string };
      if (data?.kind === 'workout') {
        // Before the first screen exists this is picked up by the effect below instead.
        if (useAppStore.getState().hydrated) handleWorkoutTap(response);
        return;
      }
      if (data?.kind !== 'alarm') return;
      if (actionIdentifier === 'snooze') snooze(data.alarmId).catch(() => {});
      Notifications.dismissNotificationAsync(notification.request.identifier).catch(() => {});
    });
    return () => sub.remove();
  }, []);

  // A tap on a workout message can be what launched the app.
  useEffect(() => {
    if (!ready) return;
    const last = Notifications.getLastNotificationResponse();
    if (last) handleWorkoutTap(last);
  }, [ready]);

  if (!hydrated) return null;

  return (
    <ThemeProvider value={theme}>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: Colors.background } }}>
        <Stack.Protected guard={ready} redirectTo="/onboarding">
          <Stack.Screen name="(tabs)" />
          <Stack.Screen
            name="settings"
            options={{ headerShown: true, title: 'Settings', headerStyle: { backgroundColor: Colors.background } }}
          />
          <Stack.Screen
            name="alarm"
            options={{ headerShown: true, title: 'Alarms & sleep plan', headerStyle: { backgroundColor: Colors.background } }}
          />
          <Stack.Screen
            name="metric/[key]"
            options={{ headerShown: true, title: '', headerStyle: { backgroundColor: Colors.background } }}
          />
        </Stack.Protected>
        <Stack.Protected guard={!ready} redirectTo="/">
          <Stack.Screen name="onboarding" />
        </Stack.Protected>
      </Stack>
    </ThemeProvider>
  );
}
