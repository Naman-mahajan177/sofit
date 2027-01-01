import { insertHrMinutes, kvSet, openTemporary, saveCheckIn, saveNote, upsertDaily, upsertSleep, upsertWorkout } from '@/db/repo';
import type { SleepStage, SleepStageType, WorkoutRow } from '@/db/types';
import { addDays, isoDate, parseIsoDate, today } from '@/lib/date';
import { recomputeScores } from '@/scores/compute';
import type { Profile } from '@/store/settings';

declare module '@/db/repo' {
  export function openTemporary(): void;
  export function openSaved(): Promise<void>;
  export function eraseSaved(): Promise<void>;
}

/** The same numbers every time, so the sample always looks the same. */
const rand = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43_758.5453;
  return x - Math.floor(x);
};
const wave = (t: number, seed: number) => {
  const i = Math.floor(t);
  const f = t - i;
  const s = f * f * (3 - 2 * f);
  return rand(i + seed) * (1 - s) + rand(i + 1 + seed) * s;
};

type Plan = { ago: number; at: number; min: number; type: string; name: string | null; source: string; low: number; high: number; kcal: number; km?: number; effort?: number };
const WEEK: Plan[] = [
  { ago: 0, at: 7.9, min: 42, type: 'RUNNING', name: 'Morning run', source: 'band', low: 138, high: 171, kcal: 455, km: 6.4 },
  { ago: 1, at: 18.2, min: 74, type: 'STRENGTH_TRAINING', name: 'Upper body', source: 'Hevy', low: 98, high: 148, kcal: 410, effort: 7 },
  { ago: 3, at: 18.4, min: 24, type: 'HIIT', name: 'HIIT', source: 'band', low: 120, high: 176, kcal: 240, effort: 9 },
  { ago: 4, at: 18.1, min: 68, type: 'STRENGTH_TRAINING', name: 'Lower body', source: 'Hevy', low: 104, high: 156, kcal: 450, effort: 8 },
  { ago: 6, at: 7.5, min: 52, type: 'RUNNING', name: 'Long run', source: 'band', low: 136, high: 164, kcal: 560, km: 8.1 },
  { ago: 8, at: 18.2, min: 71, type: 'STRENGTH_TRAINING', name: 'Upper body', source: 'Hevy', low: 98, high: 146, kcal: 395, effort: 6 },
  { ago: 10, at: 18.3, min: 25, type: 'HIIT', name: 'HIIT', source: 'band', low: 118, high: 172, kcal: 235, effort: 8 },
  { ago: 12, at: 18.0, min: 66, type: 'STRENGTH_TRAINING', name: 'Lower body', source: 'Hevy', low: 102, high: 152, kcal: 430, effort: 7 },
];

const CYCLE: [SleepStageType, number][][] = [
  [['AWAKE', 7], ['LIGHT', 22], ['DEEP', 44], ['LIGHT', 16], ['REM', 12]],
  [['LIGHT', 26], ['DEEP', 31], ['LIGHT', 18], ['REM', 21], ['AWAKE', 4]],
  [['LIGHT', 41], ['DEEP', 14], ['LIGHT', 15], ['REM', 30]],
  [['LIGHT', 38], ['AWAKE', 6], ['LIGHT', 14], ['REM', 37], ['LIGHT', 21], ['AWAKE', 5]],
];

/** Fills a temporary database with six weeks of an invented person. */
export function loadSample(now = Date.now()): Profile {
  openTemporary();
  const profile: Profile = { birthDate: '1999-04-12', sex: 'male', heightCm: 178, weightKg: 74, sleepBaselineMin: 465, maxHr: 194 };
  kvSet('profile', profile);
  const end = today();
  const nights = new Map<string, { a: number; b: number }>();
  for (let i = 0; i < 46; i++) {
    const date = addDays(end, -i);
    const midnight = parseIsoDate(date).getTime();
    const late = i === 0 ? 0.35 : rand(i + 5) * 1.5 - 0.35;
    let t = midnight + (late - 0.4) * 3_600_000;
    const start = t;
    const long = i === 0 ? 1.04 : 0.9 + rand(i + 40) * 0.26;
    const stages: SleepStage[] = CYCLE.flat().map(([type, min], k) => {
      const a = t;
      t += Math.round(min * long * (0.85 + rand(i * 31 + k) * 0.3)) * 60_000;
      return { type, start: new Date(a).toISOString(), end: new Date(t).toISOString() };
    });
    if (t > now) continue;
    const sum = (type: SleepStageType) => Math.round(stages.filter((s) => s.type === type).reduce((n, s) => n + (new Date(s.end).getTime() - new Date(s.start).getTime()) / 60_000, 0));
    const whole = Math.round((t - start) / 60_000);
    upsertSleep({
      id: `s${i}`, date, start: new Date(start).toISOString(), end: new Date(t).toISOString(), is_main: 1, minutes_asleep: whole - sum('AWAKE'), minutes_awake: sum('AWAKE'),
      minutes_in_period: whole, latency: 0, deep: sum('DEEP'), light: sum('LIGHT'), rem: sum('REM'), awake: sum('AWAKE'), stages_json: JSON.stringify(stages),
    });
    nights.set(date, { a: start, b: t });
    const form = wave(i / 5, 90);
    upsertDaily(date, {
      hrv: 56 + form * 13 + rand(i + 9) * 7, rhr: 57 - form * 4 + rand(i + 19) * 3, resp: 14.1 + rand(i + 29) * 0.7, spo2: 95.8 + rand(i + 39) * 1.6,
      temp_nightly: 34.2 + rand(i + 49) * 0.5, temp_baseline: 34.4, vo2max: 46.2 + (46 - i) * 0.035 + rand(i + 59) * 0.3,
    });
  }
  const hourNow = (now - parseIsoDate(end).getTime()) / 3_600_000;
  for (let i = 0; i < 46; i++) {
    const part = i === 0 ? Math.max(0.05, Math.min(1, (hourNow - 6) / 16)) : 1;
    upsertDaily(addDays(end, -i), {
      steps: Math.round((6200 + rand(i + 69) * 6400) * part), calories: Math.round((1900 + rand(i + 79) * 750) * Math.max(part, hourNow / 24 / (i === 0 ? 1 : hourNow / 24))),
      distance_m: 5200 * part, azm_fat: Math.round(22 * part + rand(i) * 12), azm_cardio: Math.round(rand(i + 3) * 24 * part), azm_peak: Math.round(rand(i + 4) * 8 * part), night_hrv: null, night_hr: 54 + Math.round(rand(i + 21) * 5),
    });
  }

  const sessions = WEEK.map((p) => {
    const a = parseIsoDate(addDays(end, -p.ago)).getTime() + p.at * 3_600_000;
    return { ...p, a, b: a + p.min * 60_000 };
  }).filter((p) => p.b < now);
  for (const p of sessions) {
    const row: WorkoutRow = {
      id: `w${p.ago}`, date: isoDate(new Date(p.a)), start: new Date(p.a).toISOString(), end: new Date(p.b).toISOString(), type: p.type, name: p.name, duration_s: p.min * 60, calories: p.kcal,
      avg_hr: null, azm: null, distance_m: p.km ? p.km * 1000 : null, zone_light_s: null, zone_moderate_s: null, zone_vigorous_s: null, zone_peak_s: null, source: p.source,
    };
    upsertWorkout(row);
    if (p.effort) saveNote(row.start, { effort: p.effort, strength: p.type === 'STRENGTH_TRAINING' ? 1 : 0 });
  }

  const minute = Math.floor(now / 60_000) * 60_000;
  const sleeps = [...nights.values()];
  insertHrMinutes(
    Array.from({ length: 13 * 1440 }, (_, k) => {
      const t = minute - k * 60_000;
      const m = t / 60_000;
      const session = sessions.find((p) => t >= p.a && t < p.b);
      const cooling = sessions.find((p) => t >= p.b && t < p.b + 2_400_000);
      const night = sleeps.find((s) => t >= s.a && t < s.b);
      let bpm: number;
      if (session) {
        const at = (t - session.a) / (session.b - session.a);
        const warm = Math.min(1, at * 6);
        const sets = session.type === 'RUNNING' ? 0.45 + at * 0.45 + wave(m / 5, 7) * 0.16 : 0.5 + 0.5 * Math.sin(m / (session.type === 'HIIT' ? 0.62 : 1.05));
        bpm = 84 + (session.low + (session.high - session.low) * sets - 84) * warm;
      } else if (night) {
        const at = (t - night.a) / (night.b - night.a);
        bpm = 59 - 7 * Math.sin(at * Math.PI * 0.8) + 3.2 * Math.sin(at * 27) + wave(m / 6, 3) * 3;
      } else {
        const h = new Date(t).getHours() + new Date(t).getMinutes() / 60;
        const moving = Math.max(0, wave(m / 34, 11) - 0.52) * 78 + Math.max(0, 1 - Math.abs(h - 9.6) * 2.4) * 22 + Math.max(0, 1 - Math.abs(h - 13.4) * 2) * 16;
        bpm = 66 + wave(m / 95, 21) * 9 + moving + wave(m / 7, 5) * 5;
      }
      if (cooling && !session) bpm += 42 * Math.exp(-(t - cooling.b) / 660_000);
      return { ts: t / 1000, bpm, bpm_max: bpm + 4 };
    }),
  );
  recomputeScores(addDays(end, -44), end, profile);
  for (let i = 0; i < 14; i++) saveCheckIn(addDays(end, -i), 4);
  kvSet('device', { name: 'sample', deviceVersion: 'Fitbit Air', batteryLevel: 68, lastSyncTime: new Date(now - 4 * 60_000).toISOString() });
  kvSet('sync:last', { from: end, to: end, errors: [], at: now });
  return profile;
}
