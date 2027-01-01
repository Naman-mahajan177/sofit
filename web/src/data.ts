import { useMemo } from 'react';

import { getCheckIn, getDaily, getDailyRange, getHrMinutes, getMainSleep, getNotes, getScore, getScoresRange, getSleepRange, getWorkoutsRange, latestDailyValue } from '@/db/repo';
import type { HrMinute, SleepRow, SleepStage, SleepStageType, WorkoutRow } from '@/db/types';
import { addDays, minutesOfDay, parseIsoDate, today } from '@/lib/date';
import { baselineOf, mean } from '@/lib/stats';
import { getAgeSummary, parseDetails, sleepDebtAfter } from '@/scores/compute';
import { fallAsleepMinutes, sleepNeed } from '@/scores/sleep';
import { effectiveMaxHr } from '@/scores/strain';
import { type Profile, useAppStore } from '@/store/settings';
import { getLastSync, getStoredDevice } from '@/sync/syncEngine';
import { workoutStrain } from '@/workouts/summary';

const ms = (iso: string) => new Date(iso).getTime();
export const stagesOf = (s: SleepRow | null): SleepStage[] => (s?.stages_json ? (JSON.parse(s.stages_json) as SleepStage[]) : []);

/** Re-reads whenever a sync finishes, a rating is saved or the day changes. */
export function useRead<T>(read: () => T, deps: unknown[] = []): T {
  const version = useAppStore((s) => s.dataVersion);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(read, [version, ...deps]);
}

export function workoutsOn(from: string, to: string, profile: Profile) {
  const notes = getNotes();
  return getWorkoutsRange(from, to).map((w: WorkoutRow) => {
    const minutes = getHrMinutes(ms(w.start) / 1000 - 60, ms(w.end) / 1000);
    const restingHr = getDaily(w.date)?.rhr ?? latestDailyValue('rhr', w.date)?.value ?? 60;
    return {
      w,
      minutes,
      hr: workoutStrain(w, minutes, { restingHr, maxHr: effectiveMaxHr(profile), sex: profile.sex }),
      effort: notes.find((n) => n.start === w.start)?.effort ?? null,
    };
  });
}
export type Workout = ReturnType<typeof workoutsOn>[number];

export type Moment = { ts: number; bpm: number | null; earlier: number | null; stage: SleepStageType | null; workout: string | null };

const STEP = 300;

/** Averages a day's minutes into five-minute steps; empty steps stay empty. */
function steps(minutes: HrMinute[], from: number, count: number): (number | null)[] {
  const sum = new Array<number>(count).fill(0);
  const n = new Array<number>(count).fill(0);
  for (const m of minutes) {
    const i = Math.floor((m.ts - from) / STEP);
    if (i >= 0 && i < count) {
      sum[i] += m.bpm;
      n[i]++;
    }
  }
  return sum.map((s, i) => (n[i] ? s / n[i] : null));
}

/** 24 hours of heart rate: up to this minute for today, midnight to midnight for any other day. */
export function dayLine(date: string, now: number, workouts: Workout[]): { from: number; to: number; moments: Moment[]; latest: HrMinute | null } {
  const midnight = parseIsoDate(date).getTime() / 1000;
  const live = date === today();
  const to = live ? Math.ceil(now / 1000 / STEP) * STEP : midnight + 86_400;
  const from = to - 86_400;
  const count = 86_400 / STEP;
  const minutes = getHrMinutes(from, to);
  const mine = steps(minutes, from, count);
  const before = steps(getHrMinutes(from - 86_400, from), from - 86_400, count);
  const nights = getSleepRange(addDays(date, -1), date, false);
  const spans = nights.flatMap((s) => (s.stages_json ? stagesOf(s) : [{ start: s.start, end: s.end, type: 'ASLEEP' as const }]));
  const moments = mine.map((bpm, i) => {
    const ts = from + i * STEP;
    const mid = (ts + STEP / 2) * 1000;
    return {
      ts,
      bpm,
      earlier: before[i],
      stage: spans.find((s) => ms(s.start) <= mid && ms(s.end) > mid)?.type ?? null,
      workout: workouts.find(({ w }) => ms(w.start) <= mid && ms(w.end) > mid)?.w.start ?? null,
    };
  });
  return { from, to, moments, latest: minutes.at(-1) ?? null };
}

export function readDay(date: string, profile: Profile) {
  const score = getScore(date);
  const details = parseDetails(score?.details_json);
  const day = getDaily(date);
  const sleep = getMainSleep(date);
  const stages = stagesOf(sleep);
  const history = getDailyRange(addDays(date, -30), addDays(date, -1));
  const nights = getSleepRange(addDays(date, -13), date);
  const debt = sleepDebtAfter(date, profile);
  const wake = mean(nights.slice(-5).map((n) => minutesOfDay(n.end)));
  const naps = getSleepRange(date, date, false).filter((s) => !s.is_main);
  return {
    date,
    score,
    details,
    day,
    sleep,
    stages,
    naps,
    nights,
    debt,
    wake,
    /** Tonight's need with today's strain so far. */
    tonight: sleepNeed({ baselineMin: profile.sleepBaselineMin, dayStrain: score?.strain ?? null, debtMin: debt }),
    latency: sleep ? fallAsleepMinutes(sleep.start, stages, sleep.latency) : null,
    usualSteps: baselineOf(history.map((h) => h.steps)),
    workouts: workoutsOn(date, date, profile),
    checkIn: getCheckIn(date),
    strains: getScoresRange(addDays(date, -13), date),
    /** The last 24 hours can reach into the day before. */
    around: workoutsOn(addDays(date, -1), date, profile),
  };
}
export type Day = ReturnType<typeof readDay>;

export const readAge = (profile: Profile) => getAgeSummary(profile);
export const readSync = () => ({ last: getLastSync(), device: getStoredDevice() });
