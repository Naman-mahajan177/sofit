import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import {
  getDaily,
  getHrMinutes,
  getNotes,
  getScore,
  getWorkoutsRange,
  kvGet,
  kvSet,
  latestDailyValue,
  saveNote,
} from '@/db/repo';
import type { WorkoutRow } from '@/db/types';
import { addDays, today } from '@/lib/date';
import { Channels, WORKOUT_CATEGORY } from '@/lib/notifications';
import { effectiveMaxHr } from '@/scores/strain';
import { loadProfile, loadSettings, type Profile } from '@/store/settings';

import { isStrength, overlapMs } from './merge';
import { composeMessage, decide, MESSAGE_DELAY_MIN, type WorkoutStrain, workoutStrain } from './summary';

type Sent = { start: string; end: string };

export function strainForWorkout(w: WorkoutRow, profile: Profile): WorkoutStrain | null {
  const from = new Date(w.start).getTime() / 1000;
  const to = new Date(w.end).getTime() / 1000;
  const restingHr = getDaily(w.date)?.rhr ?? latestDailyValue('rhr', w.date)?.value ?? 60;
  return workoutStrain(w, getHrMinutes(from - 60, to), {
    restingHr,
    maxHr: effectiveMaxHr(profile),
    sex: profile.sex,
  });
}

let checking: Promise<number> | null = null;

/** Messages about each finished workout once. Runs after every foreground and background sync. */
export function checkWorkouts(now = Date.now()): Promise<number> {
  checking ??= run(now).finally(() => {
    checking = null;
  });
  return checking;
}

async function run(now: number): Promise<number> {
  const profile = loadProfile();
  if (!profile || !loadSettings().workoutMessages) return 0;
  // Overlap rather than id: the same session can change id or times once another app's copy arrives.
  const sent = kvGet<Sent[]>('workouts:messaged', []);
  let count = 0;
  for (const w of getWorkoutsRange(addDays(today(), -1), today())) {
    if (sent.some((s) => overlapMs(s, w) > 0)) continue;
    const strain = strainForWorkout(w, profile);
    const decision = decide(w, strain, now);
    if (decision === 'ignore' || decision === 'wait') continue;

    const usable = decision === 'send-without-hr' ? null : strain;
    const notes = getNotes();
    const previous = notes
      .filter((n) => n.strain != null && n.start !== w.start && n.strength === (isStrength(w) ? 1 : 0))
      .slice(0, 10)
      .map((n) => n.strain!);
    const score = getScore(w.date);
    const { title, body } = composeMessage(w, usable, {
      dayStrain: score?.strain ?? null,
      recovery: score?.recovery ?? null,
      previous,
    });

    const sendAt = new Date(w.end).getTime() + MESSAGE_DELAY_MIN * 60_000;
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        categoryIdentifier: WORKOUT_CATEGORY,
        data: { kind: 'workout', start: w.start, date: w.date },
      },
      trigger:
        decision === 'schedule'
          ? { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(sendAt), channelId: Channels.workouts }
          : Platform.OS === 'android'
            ? { channelId: Channels.workouts }
            : null,
    });
    // Recorded only after it was handed to the system, so a failure is retried on the next sync.
    sent.push({ start: w.start, end: w.end });
    kvSet('workouts:messaged', sent.slice(-40));
    saveNote(w.start, { strain: usable?.strain ?? null, strength: isStrength(w) ? 1 : 0 });
    count++;
  }
  return count;
}

/** Effort stored by the buttons on the message. In-app chips give the full 1–10 range. */
export const EFFORT_ACTIONS: Record<string, number> = { easy: 3, medium: 6, hard: 9 };
