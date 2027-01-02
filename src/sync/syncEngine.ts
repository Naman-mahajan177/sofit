import { AuthRequiredError } from '@/api/auth';
import {
  type DataPoint,
  dailyRollUp,
  getPairedDevices,
  listDataPoints,
  type PairedDevice,
  pickBand,
  type RollupPoint,
  rollUp,
  GOOGLE,
  WEARABLES,
} from '@/api/googleHealth';
import {
  getDailyRange,
  getHrMinutes,
  getMainSleep,
  insertHrMinutes,
  kvGet,
  kvSet,
  latestHrTs,
  pruneHrMinutes,
  upsertDaily,
  replaceSleep,
  replaceWorkouts,
} from '@/db/repo';
import type { DailyField, SleepRow, SleepStage, WorkoutRow } from '@/db/types';
import { addDays, daysBetween, fromApiDate, isoDate, parseIsoDate, today } from '@/lib/date';
import { recomputeScores, RULES } from '@/scores/compute';
import { nightLevel } from '@/scores/night';
import { loadProfile } from '@/store/settings';
import { mergeWorkouts } from '@/workouts/merge';

const BACKFILL_DAYS = 90;
/** Days re-fetched on every incremental sync, since the band can upload late. */
const OVERLAP_DAYS = 3;
const HR_DAYS = 14;

export type SyncResult = { from: string; to: string; errors: string[]; at: number };

/** Parses a protobuf Duration string such as "1830s" or "12.5s" into seconds. */
export function durationSeconds(d: string | undefined | null): number | null {
  if (!d) return null;
  const n = parseFloat(d.replace(/s$/, ''));
  return isFinite(n) ? n : null;
}

const num = (v: string | number | undefined | null): number | null => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return isFinite(n) ? n : null;
};

// ---- per-type mappers ----

/**
 * Google Fit on the phone works out a resting heart rate of its own, and Google hands over both. Only the band measures
 * all night, so nothing else may stand in for it.
 */
export const fromBand = (p: DataPoint) => !p.dataSource?.platform || p.dataSource.platform === 'FITBIT';

type DailySpec = {
  dataType: string;
  fields: DailyField[];
  filterField: string;
  map: (p: DataPoint) => { date: string | null; fields: Partial<Record<DailyField, number | string | null>> } | undefined;
};

const DAILY_SPECS: DailySpec[] = [
  {
    dataType: 'daily-resting-heart-rate',
    fields: ['rhr'],
    filterField: 'daily_resting_heart_rate.date',
    map: (p) =>
      p.dailyRestingHeartRate && {
        date: fromApiDate(p.dailyRestingHeartRate.date),
        fields: { rhr: num(p.dailyRestingHeartRate.beatsPerMinute) },
      },
  },
  {
    dataType: 'daily-heart-rate-variability',
    fields: ['hrv', 'hrv_deep'],
    filterField: 'daily_heart_rate_variability.date',
    map: (p) =>
      p.dailyHeartRateVariability && {
        date: fromApiDate(p.dailyHeartRateVariability.date),
        fields: {
          hrv: num(p.dailyHeartRateVariability.averageHeartRateVariabilityMilliseconds),
          hrv_deep: num(p.dailyHeartRateVariability.deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds),
        },
      },
  },
  {
    dataType: 'daily-oxygen-saturation',
    fields: ['spo2', 'spo2_low'],
    filterField: 'daily_oxygen_saturation.date',
    map: (p) =>
      p.dailyOxygenSaturation && {
        date: fromApiDate(p.dailyOxygenSaturation.date),
        fields: {
          spo2: num(p.dailyOxygenSaturation.averagePercentage),
          spo2_low: num(p.dailyOxygenSaturation.lowerBoundPercentage),
        },
      },
  },
  {
    dataType: 'daily-respiratory-rate',
    fields: ['resp'],
    filterField: 'daily_respiratory_rate.date',
    map: (p) =>
      p.dailyRespiratoryRate && {
        date: fromApiDate(p.dailyRespiratoryRate.date),
        fields: { resp: num(p.dailyRespiratoryRate.breathsPerMinute) },
      },
  },
  {
    dataType: 'daily-sleep-temperature-derivations',
    fields: ['temp_nightly', 'temp_baseline'],
    filterField: 'daily_sleep_temperature_derivations.date',
    map: (p) =>
      p.dailySleepTemperatureDerivations && {
        date: fromApiDate(p.dailySleepTemperatureDerivations.date),
        fields: {
          temp_nightly: num(p.dailySleepTemperatureDerivations.nightlyTemperatureCelsius),
          temp_baseline: num(p.dailySleepTemperatureDerivations.baselineTemperatureCelsius),
        },
      },
  },
  {
    dataType: 'daily-vo2-max',
    fields: ['vo2max', 'cardio_fitness'],
    filterField: 'daily_vo2_max.date',
    map: (p) =>
      p.dailyVo2Max && {
        date: fromApiDate(p.dailyVo2Max.date),
        fields: { vo2max: num(p.dailyVo2Max.vo2Max), cardio_fitness: p.dailyVo2Max.cardioFitnessLevel ?? null },
      },
  },
];

async function syncDailyMetrics(start: string, endExcl: string, errors: string[]) {
  await Promise.all(
    DAILY_SPECS.map(async (spec) => {
      try {
        const filter = `${spec.filterField} >= "${start}" AND ${spec.filterField} < "${endExcl}"`;
        const mapped = (await listDataPoints(spec.dataType, filter)).filter(fromBand).map(spec.map).filter((m) => m?.date);
        // Everything was read, so whatever an older version stored from another app goes.
        for (const { date } of getDailyRange(start, addDays(endExcl, -1))) upsertDaily(date, Object.fromEntries(spec.fields.map((f) => [f, null])));
        for (const m of mapped) upsertDaily(m!.date!, m!.fields);
      } catch (e) {
        if (e instanceof AuthRequiredError) throw e;
        errors.push(`${spec.dataType}: ${(e as Error).message}`);
      }
    }),
  );
}

type RollupSpec = {
  dataType: string;
  map: (p: RollupPoint) => Partial<Record<DailyField, number | null>> | null;
};

const ROLLUP_SPECS: RollupSpec[] = [
  { dataType: 'steps', map: (p) => (p.steps ? { steps: num(p.steps.countSum) } : null) },
  {
    dataType: 'distance',
    map: (p) => (p.distance ? { distance_m: (num(p.distance.millimetersSum) ?? 0) / 1000 } : null),
  },
  { dataType: 'total-calories', map: (p) => (p.totalCalories ? { calories: num(p.totalCalories.kcalSum) } : null) },
  {
    dataType: 'active-zone-minutes',
    map: (p) =>
      p.activeZoneMinutes
        ? {
            azm_fat: num(p.activeZoneMinutes.sumInFatBurnHeartZone) ?? 0,
            azm_cardio: num(p.activeZoneMinutes.sumInCardioHeartZone) ?? 0,
            azm_peak: num(p.activeZoneMinutes.sumInPeakHeartZone) ?? 0,
          }
        : null,
  },
];

async function syncDailyRollups(start: string, endExcl: string, errors: string[]) {
  // total-calories allows at most 14 days per request; use that chunk size for all types.
  const chunks: [string, string][] = [];
  for (let s = start; s < endExcl; s = addDays(s, 14)) {
    const e = addDays(s, 14);
    chunks.push([s, e < endExcl ? e : endExcl]);
  }
  await Promise.all(
    ROLLUP_SPECS.map(async (spec) => {
      try {
        for (const [s, e] of chunks) {
          const points = await dailyRollUp(spec.dataType, s, e);
          for (const p of points) {
            const date = fromApiDate(p.civilStartTime?.date);
            const fields = spec.map(p);
            if (date && fields) upsertDaily(date, fields);
          }
        }
      } catch (e) {
        if (e instanceof AuthRequiredError) throw e;
        errors.push(`${spec.dataType}: ${(e as Error).message}`);
      }
    }),
  );
}

const STAGE_TYPES = new Set(['AWAKE', 'LIGHT', 'DEEP', 'REM', 'ASLEEP', 'RESTLESS']);

export function mapSleep(p: DataPoint) {
  const s = p.sleep;
  if (!s?.interval) return null;
  const stageMinutes = (type: string) =>
    num(s.summary?.stagesSummary?.find((st) => st.type === type)?.minutes) ?? null;
  const stages: SleepStage[] = (s.stages ?? [])
    .filter((st) => STAGE_TYPES.has(st.type))
    .map((st) => ({ start: st.startTime, end: st.endTime, type: st.type as SleepStage['type'] }));
  return {
    id: p.dataPointName ?? p.name ?? s.interval.startTime,
    date: fromApiDate(s.interval.civilEndTime?.date) ?? isoDate(new Date(s.interval.endTime)),
    start: s.interval.startTime,
    end: s.interval.endTime,
    is_main: (s.metadata?.mainSleep ?? !s.metadata?.nap) ? 1 : 0,
    minutes_asleep: num(s.summary?.minutesAsleep),
    minutes_awake: num(s.summary?.minutesAwake),
    minutes_in_period: num(s.summary?.minutesInSleepPeriod),
    latency: num(s.summary?.minutesToFallAsleep),
    deep: stageMinutes('DEEP'),
    light: stageMinutes('LIGHT'),
    rem: stageMinutes('REM'),
    awake: stageMinutes('AWAKE'),
    stages_json: stages.length ? JSON.stringify(stages) : null,
  };
}

async function syncSleep(start: string, endExcl: string, errors: string[]) {
  try {
    const filter = `sleep.interval.civil_end_time >= "${start}" AND sleep.interval.civil_end_time < "${endExcl}"`;
    // Naps the band missed can be logged by hand, so those count too.
    const points = await listDataPoints('sleep', filter, { reconcile: true, family: GOOGLE, pageSize: 25 });
    replaceSleep(start, endExcl, points.map(mapSleep).filter((r): r is SleepRow => r != null));
  } catch (e) {
    if (e instanceof AuthRequiredError) throw e;
    errors.push(`sleep: ${(e as Error).message}`);
  }
}

/** Works out each night's own heart rate and HRV from the band's readings, once its sleep and heart rate are in. */
async function syncNights(from: string, to: string, errors: string[]) {
  try {
    const start = new Date(parseIsoDate(addDays(from, -1)).getTime()).toISOString();
    const readings = (await listDataPoints('heart-rate-variability', `heart_rate_variability.sample_time.physical_time >= "${start}"`, { pageSize: 1000 }))
      .map((p) => ({
        // Each reading covers five minutes, so its middle decides the sleep stage.
        ts: new Date(p.heartRateVariability?.sampleTime?.physicalTime ?? NaN).getTime() / 1000 + 150,
        value: num(p.heartRateVariability?.rootMeanSquareOfSuccessiveDifferencesMilliseconds) ?? 0,
      }))
      .filter((r) => isFinite(r.ts));
    for (let date = from; date <= to; date = addDays(date, 1)) {
      const night = getMainSleep(date);
      if (!night?.stages_json) continue;
      const stages = JSON.parse(night.stages_json) as SleepStage[];
      const a = new Date(night.start).getTime() / 1000;
      const b = new Date(night.end).getTime() / 1000;
      const night_hrv = nightLevel(readings.filter((r) => r.ts >= a && r.ts < b), stages, 3, true);
      const night_hr = nightLevel(getHrMinutes(a, b).map((m) => ({ ts: m.ts, value: m.bpm })), stages, 15);
      // Minutes are only kept for two weeks, so a level worked out in time is never wiped.
      upsertDaily(date, { ...(night_hrv != null ? { night_hrv } : {}), ...(night_hr != null ? { night_hr } : {}) });
    }
  } catch (e) {
    if (e instanceof AuthRequiredError) throw e;
    errors.push(`heart-rate-variability: ${(e as Error).message}`);
  }
}

/** Names the app behind a workout that didn't come from the band. */
export function workoutSource(p: DataPoint): string {
  const app = p.dataSource?.application?.packageName ?? '';
  if (/hevy/i.test(app)) return 'Hevy';
  if (/strava/i.test(app)) return 'Strava';
  if (/apps\.fitness/i.test(app)) return 'Google Fit';
  const platform = p.dataSource?.platform;
  return !platform || platform === 'FITBIT' ? 'band' : 'Another app';
}

function toWorkout(p: DataPoint, source: string): WorkoutRow | null {
  const x = p.exercise;
  if (!x?.interval?.startTime || !x.interval.endTime) return null;
  const m = x.metricsSummary;
  const zones = m?.heartRateZoneDurations;
  return {
    id: p.dataPointName ?? p.name ?? x.interval.startTime,
    date: fromApiDate(x.interval.civilStartTime?.date) ?? isoDate(new Date(x.interval.startTime)),
    start: x.interval.startTime,
    end: x.interval.endTime,
    type: x.exerciseType ?? null,
    name: x.displayName ?? null,
    duration_s:
      durationSeconds(x.activeDuration) ??
      (new Date(x.interval.endTime).getTime() - new Date(x.interval.startTime).getTime()) / 1000,
    calories: num(m?.caloriesKcal),
    avg_hr: num(m?.averageHeartRateBeatsPerMinute),
    azm: num(m?.activeZoneMinutes),
    distance_m: m?.distanceMillimeters != null ? m.distanceMillimeters / 1000 : null,
    zone_light_s: durationSeconds(zones?.lightTime),
    zone_moderate_s: durationSeconds(zones?.moderateTime),
    zone_vigorous_s: durationSeconds(zones?.vigorousTime),
    zone_peak_s: durationSeconds(zones?.peakTime),
    source,
  };
}

async function syncWorkouts(start: string, endExcl: string, errors: string[]) {
  const filter = `exercise.interval.civil_start_time >= "${start}" AND exercise.interval.civil_start_time < "${endExcl}"`;
  const fetchRows = async (bandOnly: boolean) => {
    const points = await listDataPoints(
      'exercise',
      filter,
      bandOnly ? { reconcile: true, family: WEARABLES, pageSize: 25 } : { pageSize: 25 },
    );
    return points.map((p) => toWorkout(p, bandOnly ? 'band' : workoutSource(p))).filter((w): w is WorkoutRow => w != null);
  };
  try {
    let rows: WorkoutRow[];
    try {
      // Every source, so sessions logged in Hevy and similar apps are included.
      rows = await fetchRows(false);
    } catch (e) {
      if (e instanceof AuthRequiredError) throw e;
      rows = await fetchRows(true);
      errors.push(`exercise from other apps: ${(e as Error).message}`);
    }
    replaceWorkouts(start, endExcl, mergeWorkouts(rows));
  } catch (e) {
    if (e instanceof AuthRequiredError) throw e;
    errors.push(`exercise: ${(e as Error).message}`);
  }
}

async function syncHeartRate(errors: string[]) {
  const now = Math.floor(Date.now() / 1000);
  const floor = now - HR_DAYS * 86400;
  const latest = latestHrTs();
  // Always re-read at least the last 24h, because the band uploads in batches.
  let from = latest == null ? floor : Math.max(floor, Math.min(latest, now - 86400));
  from -= from % 60;
  try {
    while (from < now) {
      const to = Math.min(now, from + 86400);
      const points = await rollUp(
        'heart-rate',
        new Date(from * 1000).toISOString(),
        new Date(to * 1000).toISOString(),
        '60s',
      );
      insertHrMinutes(
        points
          .filter((p) => p.startTime && p.heartRate?.beatsPerMinuteAvg != null)
          .map((p) => ({
            ts: Math.floor(new Date(p.startTime!).getTime() / 1000),
            bpm: p.heartRate!.beatsPerMinuteAvg!,
            bpm_max: p.heartRate!.beatsPerMinuteMax ?? null,
          })),
      );
      from = to;
    }
    pruneHrMinutes(floor - 86400);
  } catch (e) {
    if (e instanceof AuthRequiredError) throw e;
    errors.push(`heart-rate: ${(e as Error).message}`);
  }
}

async function syncDevice(errors: string[]) {
  try {
    const device = pickBand(await getPairedDevices());
    kvSet('device', device);
  } catch (e) {
    if (e instanceof AuthRequiredError) throw e;
    errors.push(`devices: ${(e as Error).message}`);
  }
}

export function getStoredDevice(): PairedDevice | null {
  return kvGet<PairedDevice | null>('device', null);
}

export function getLastSync(): SyncResult | null {
  return kvGet<SyncResult | null>('sync:last', null);
}

let running: { full: boolean; done: Promise<SyncResult> } | null = null;

/**
 * Pulls Google Health data into SQLite and recomputes scores. The first run backfills
 * 90 days; later runs start a few days before the last synced date.
 */
export function syncAll(opts: { full?: boolean } = {}): Promise<SyncResult> {
  // An ordinary update can share one that is under way. A full one waits for it and then still runs, rather than be
  // answered with the last few days.
  if (running && (running.full || !opts.full)) return running.done;
  const before = running?.done.catch(() => {}) ?? Promise.resolve();
  const mine = { full: !!opts.full, done: before.then(() => doSync(opts)) };
  running = mine;
  return mine.done.finally(() => {
    if (running === mine) running = null;
  });
}

async function doSync(opts: { full?: boolean }): Promise<SyncResult> {
  const to = today();
  // New rules can also mean reading the data differently, so everything is fetched again once.
  const changed = kvGet<number>('scores:rules', 1) !== RULES;
  const full = opts.full || changed;
  const last = kvGet<string | null>('sync:lastDate', null);
  let from = full || !last ? addDays(to, -(BACKFILL_DAYS - 1)) : addDays(last, -OVERLAP_DAYS);
  if (daysBetween(from, to) > BACKFILL_DAYS) from = addDays(to, -(BACKFILL_DAYS - 1));
  const endExcl = addDays(to, 1);
  const errors: string[] = [];

  await Promise.all([
    syncDailyMetrics(from, endExcl, errors),
    syncDailyRollups(from, endExcl, errors),
    syncSleep(from, endExcl, errors),
    syncWorkouts(from, endExcl, errors),
    syncHeartRate(errors),
    syncDevice(errors),
  ]);

  await syncNights(from, to, errors);

  const profile = loadProfile();
  if (profile) {
    recomputeScores(from, to, profile);
    // Without the heart rates the next sync fetches everything again.
    if (!errors.some((e) => /^(daily-resting-)?heart-rate:/.test(e))) kvSet('scores:rules', RULES);
  }

  const result: SyncResult = { from, to, errors, at: Date.now() };
  kvSet('sync:lastDate', to);
  kvSet('sync:last', result);
  return result;
}
