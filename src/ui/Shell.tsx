import * as Notifications from 'expo-notifications';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler, Keyboard, Linking, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { snooze } from '@/alarm/alarms';
import { getDb } from '@/db/db';
import { saveNote } from '@/db/repo';
import { configureNotifications } from '@/lib/notifications';
import { seedOpenRouterKeyFromEnv } from '@/lib/secrets';
import { SELF_TEST, seedSelfTest } from '@/lib/selftest';
import { checkWorkouts, EFFORT_ACTIONS } from '@/workouts/postWorkout';

// Built from web/src by scripts/build-ui.mjs, which runs after every npm install.
import page from './page.json';
import { handlers, readStatus, recentSnapshot, startUp, write } from './phone';
import type { Calls, FromPage, Snapshot, ToPage } from './protocol';

/** Not a real website. It gives the page an address of its own, so its storage and requests have an owner. */
const ORIGIN = 'https://cirrus.local';
const HOME = `${ORIGIN}/`;

type WorkoutTap = { kind?: string; start?: string; date?: string; alarmId?: string };

/** Saves the effort button that was tapped and returns the day to open. */
function handleWorkoutTap(response: Notifications.NotificationResponse): string | null {
  const data = response.notification.request.content.data as WorkoutTap;
  if (data?.kind !== 'workout' || !data.start) return null;
  Notifications.clearLastNotificationResponse();
  const effort = EFFORT_ACTIONS[response.actionIdentifier];
  if (effort) saveNote(data.start, { effort });
  Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => {});
  return data.date ?? null;
}

/** Shows the page and answers it. */
export function Shell() {
  const web = useRef<WebView<object>>(null);
  const live = useRef(false);
  /** The last change from the page that is in the database. */
  const seen = useRef(0);
  const safe = useSafeAreaInsets();
  const [dark, setDark] = useState(true);
  const [keyboard, setKeyboard] = useState(0);
  // A new key starts the page again, after Android has thrown it away to free memory.
  const [run, setRun] = useState(0);
  const insets = useMemo(() => ({ top: safe.top, bottom: keyboard ? 0 : safe.bottom, typing: keyboard > 0 }), [safe.top, safe.bottom, keyboard]);

  const send = useCallback((message: ToPage) => web.current?.injectJavaScript(`window.cirrus?.take(${JSON.stringify(message)});true;`), []);
  const changed = useCallback((snapshot: Snapshot) => send({ event: 'data', snapshot, seen: seen.current }), [send]);

  const ready = useMemo(
    () =>
      (async () => {
        getDb();
        await seedOpenRouterKeyFromEnv().catch(() => {});
        if (SELF_TEST) seedSelfTest();
        await configureNotifications().catch(() => {});
      })(),
    [],
  );

  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const { actionIdentifier, notification } = response;
      const data = notification.request.content.data as WorkoutTap;
      if (data?.kind === 'workout') {
        // Before the page is up this is picked up by "start" instead.
        if (!live.current) return;
        const date = handleWorkoutTap(response);
        changed(recentSnapshot());
        if (date) send({ event: 'open', date });
        return;
      }
      if (data?.kind !== 'alarm') return;
      if (actionIdentifier === 'snooze') snooze(data.alarmId).catch(() => {});
      Notifications.dismissNotificationAsync(notification.request.identifier).catch(() => {});
    });
    return () => sub.remove();
  }, [changed, send]);

  useEffect(() => {
    const state = AppState.addEventListener('change', async (s) => {
      if (s !== 'active' || !live.current) return;
      // Covers coming back from the phone's settings after allowing notifications, and background syncs.
      await checkWorkouts().catch(() => 0);
      changed(recentSnapshot());
      send({ event: 'resume', status: await readStatus() });
    });
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!live.current) return false;
      send({ event: 'back' });
      return true;
    });
    const shown = Keyboard.addListener('keyboardDidShow', (e) => setKeyboard(e.endCoordinates.height));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboard(0));
    // Never leave someone looking at the splash screen.
    const fallback = setTimeout(() => SplashScreen.hideAsync(), 8000);
    return () => {
      [state, back, shown, hidden].forEach((s) => s.remove());
      clearTimeout(fallback);
    };
  }, [changed, send]);

  useEffect(() => {
    if (live.current) send({ event: 'insets', insets });
  }, [insets, send]);

  const reply = async (call: keyof Calls, args: unknown) => {
    if (call !== 'start') return (handlers(changed)[call] as (a: unknown) => Promise<unknown>)(args);
    await ready;
    await checkWorkouts().catch(() => 0);
    // A tap on a workout message can be what launched the app.
    const last = Notifications.getLastNotificationResponse();
    const open = last ? handleWorkoutTap(last) : null;
    const first = await startUp(open, insets);
    live.current = true;
    return first;
  };

  const onMessage = (e: WebViewMessageEvent) => {
    // Android names the sender by its origin, without the slash.
    const from = e.nativeEvent.url;
    if (from !== ORIGIN && !from.startsWith(HOME)) return;
    const m = JSON.parse(e.nativeEvent.data) as FromPage;
    if ('call' in m) {
      reply(m.call, m.args).then(
        (result) => send({ id: m.id, result }),
        (error: Error) => send({ id: m.id, error: error.message }),
      );
    } else if ('write' in m) {
      write(m.write, m.args);
      seen.current = m.n;
    }
    else if ('drawn' in m) SplashScreen.hideAsync();
    else if ('dark' in m) setDark(m.dark);
    else if ('leave' in m) BackHandler.exitApp();
  };

  // The height given for the keyboard leaves out the strip for gestures below it.
  return (
    <View style={{ flex: 1, backgroundColor: '#08162e', paddingBottom: keyboard && keyboard + safe.bottom }}>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <WebView<object>
        key={run}
        ref={web}
        source={{ html: page.html, baseUrl: HOME }}
        originWhitelist={['*']}
        onMessage={onMessage}
        // The page never leaves home. Links open in the browser.
        onShouldStartLoadWithRequest={({ url }) => {
          if (url.startsWith(HOME) || url.startsWith('about:') || url.startsWith('data:')) return true;
          if (url.startsWith('https://')) Linking.openURL(url).catch(() => {});
          return false;
        }}
        onRenderProcessGone={() => {
          live.current = false;
          seen.current = 0;
          setRun((n) => n + 1);
        }}
        setSupportMultipleWindows={false}
        webviewDebuggingEnabled={SELF_TEST}
        domStorageEnabled
        allowFileAccess={false}
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        style={{ flex: 1, backgroundColor: '#08162e' }}
      />
    </View>
  );
}
