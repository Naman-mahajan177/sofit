import { getDailyRange, getScoresRange, getSleepRange } from '@/db/repo';
import type { DailyRow, ScoreRow } from '@/db/types';
import { addDays } from '@/lib/date';
import { type Baseline, baselineOf } from '@/lib/stats';
import { nightOf, parseDetails } from '@/scores/compute';

export type MetricKey = 'recovery' | 'strain' | 'asleep' | 'hrv' | 'rhr' | 'sleephr' | 'resp' | 'spo2' | 'temp' | 'vo2max' | 'steps' | 'calories';

type Metric = {
  name: string;
  unit: string;
  digits: number;
  /** Changes smaller than this are ordinary day-to-day movement. */
  noise: number;
  good: 'up' | 'down' | null;
  about: string;
  tone: 'recovery' | 'sleep' | 'strain';
  value: (d: DailyRow | undefined, s: ScoreRow | undefined, asleep: number | null) => number | null | undefined;
};

export const METRICS: Record<MetricKey, Metric> = {
  recovery: { name: 'Recovery', unit: '%', digits: 0, noise: 8, good: 'up', tone: 'recovery', about: 'How last night’s heart rate variability, sleeping heart rate, breathing and sleep compare with your own last 30 days.', value: (_, s) => s?.recovery },
  strain: { name: 'Strain', unit: '', digits: 1, noise: 3, good: null, tone: 'strain', about: 'How hard your heart worked, on a scale of 0 to 21. Each extra point takes more effort than the one before.', value: (_, s) => s?.strain },
  asleep: { name: 'Time asleep', unit: 'h', digits: 1, noise: 0.5, good: 'up', tone: 'sleep', about: 'Hours asleep each night, without the time you lay awake.', value: (_, __, a) => (a != null ? a / 60 : null) },
  hrv: { name: 'Heart rate variability', unit: 'ms', digits: 0, noise: 5, good: 'up', tone: 'recovery', about: 'How much the gaps between heartbeats vary while you sleep. Above your usual level normally means you’re well recovered.', value: (d) => d?.hrv },
  rhr: { name: 'Resting heart rate', unit: 'bpm', digits: 0, noise: 3, good: 'down', tone: 'recovery', about: 'Lower is generally better. A jump of 5 or more can follow illness, stress, alcohol or a late night.', value: (d) => d?.rhr },
  sleephr: { name: 'Sleeping heart rate', unit: 'bpm', digits: 0, noise: 3, good: 'down', tone: 'recovery', about: 'Your heart rate while you slept, balanced across sleep stages so a night with more REM isn’t marked down. Recovery uses this, because it reacts to last night. Google’s resting heart rate is smoothed over several days.', value: (d) => d?.night_hr },
  resp: { name: 'Breathing rate', unit: 'a minute', digits: 1, noise: 1, good: 'down', tone: 'sleep', about: 'Breaths a minute while you sleep. It barely moves from night to night, so a rise is worth noticing.', value: (d) => d?.resp },
  spo2: { name: 'Blood oxygen', unit: '%', digits: 1, noise: 1, good: 'up', tone: 'sleep', about: 'Average overnight oxygen level. 95 to 100% is typical.', value: (d) => d?.spo2 },
  temp: { name: 'Skin temperature', unit: '°C', digits: 1, noise: 0.5, good: null, tone: 'strain', about: 'How far a night was from your last seven. A cold or warm room moves it a lot, so it only counts against recovery when it’s up and your heart or breathing rate is up too. After changing city it settles in about four nights.', value: (_, s) => parseDetails(s?.details_json).recovery?.tempDev },
  vo2max: { name: 'VO₂ max', unit: '', digits: 1, noise: 1, good: 'up', tone: 'recovery', about: 'An estimate of how much oxygen you can use at full effort. The strongest single factor in Cirrus Age.', value: (d) => d?.vo2max },
  steps: { name: 'Steps', unit: '', digits: 0, noise: 1000, good: 'up', tone: 'strain', about: 'Steps each day, from your phone and the band.', value: (d) => d?.steps },
  calories: { name: 'Calories', unit: 'kcal', digits: 0, noise: 200, good: null, tone: 'strain', about: 'Everything you burned, including what your body uses at rest.', value: (d) => d?.calories },
};

export type Point = { date: string; value: number | null };

export function series(key: MetricKey, to: string, days: number): Point[] {
  const from = addDays(to, -(days - 1));
  const daily = new Map(getDailyRange(from, to).map((d) => [d.date, d]));
  const scores = new Map(getScoresRange(from, to).map((s) => [s.date, s]));
  const nights = new Map(getSleepRange(from, to).map((s) => [s.date, nightOf(s.date)?.asleep ?? null]));
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(from, i);
    return { date, value: METRICS[key].value(daily.get(date), scores.get(date), nights.get(date) ?? null) ?? null };
  });
}

/** HRV differs several times over between people, so its ordinary movement is a share of their own level. */
export const noiseOf = (key: MetricKey, avg: number | null) => (key === 'hrv' && avg != null ? Math.max(3, avg * 0.1) : METRICS[key].noise);

/** These count up through the day, so today's can't be held against full days. */
export const TOTALS: MetricKey[] = ['strain', 'steps', 'calories'];

/** The user's own average before the last point, or null while there is too little to compare with. */
export const usual = (points: Point[]): Baseline | null => baselineOf(points.slice(0, -1).map((p) => p.value));

export const show = (key: MetricKey, v: number | null | undefined, signed = key === 'temp') =>
  v == null ? '–' : `${signed && v > 0 ? '+' : ''}${v.toLocaleString(undefined, { minimumFractionDigits: METRICS[key].digits, maximumFractionDigits: METRICS[key].digits })}`.replace('-', '−');
