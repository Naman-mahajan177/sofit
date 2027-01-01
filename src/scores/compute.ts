import {
  getDaily,
  getDailyRange,
  getHrMinutes,
  getMainSleep,
  getScore,
  getSleepRange,
  latestDailyValue,
  upsertScore,
} from '@/db/repo';
import type { DailyRow, ScoreDetails } from '@/db/types';
import { addDays, ageFrom, daysBetween, parseIsoDate, today } from '@/lib/date';
import { mean, median, MIN_BASELINE, present } from '@/lib/stats';
import type { Profile } from '@/store/settings';

import { AGE_MIN_NIGHTS, type AgeResult, bandNights, computeBioAge, PACE_MIN_NIGHTS, paceOfAging } from './age';
import { napCredit, napsBetween, nightPieces, totalAsleep } from './naps';
import { computeRecovery } from './recovery';
import { sleepConsistency, sleepDebt, sleepEfficiency, sleepNeed, sleepPerformance } from './sleep';
import { effectiveMaxHr, estimateTrimpFromDaily, strainFromTrimp, trimpFromMinutes } from './strain';
import { temperatureShift } from './temperature';

/** Goes up when the rules change, so stored scores are worked out again once. */
export const RULES: number = 5;

/** Minimum minutes of heart-rate data in a day before we trust it over the AZM estimate. */
const MIN_HR_MINUTES = 60;

function dayBounds(date: string): [number, number] {
  const start = parseIsoDate(date).getTime() / 1000;
  return [start, parseIsoDate(addDays(date, 1)).getTime() / 1000];
}

/**
 * Resting heart rate for working out strain: the middle of the last week, so the same workout scores the same after a
 * bad night as after a good one.
 */
export function restingFor(date: string): number {
  const week = present(getDailyRange(addDays(date, -6), date).map((d) => d.rhr));
  return median(week) ?? latestDailyValue('rhr', date)?.value ?? 60;
}

function computeStrainFor(date: string, profile: Profile) {
  const maxHr = effectiveMaxHr(profile);
  // Minutes are only kept for two weeks. Past that a day is cut off or gone, so the score made in time stays.
  const age = daysBetween(date, today());
  if (age > 12) {
    const before = getScore(date);
    const made = parseDetails(before?.details_json).strain;
    if (before?.strain != null && made?.source === 'heart-rate') return { strain: before.strain, details: made };
  }
  const restingHr = restingFor(date);
  const [from, to] = dayBounds(date);
  const minutes = getHrMinutes(from, to);
  if (minutes.length >= MIN_HR_MINUTES && age < 14) {
    const { trimp, zoneMinutes } = trimpFromMinutes(
      minutes.map((m) => m.bpm),
      restingHr,
      maxHr,
      profile.sex,
    );
    return { strain: strainFromTrimp(trimp), details: { trimp, source: 'heart-rate' as const, zoneMinutes, maxHr } };
  }
  const daily = getDaily(date);
  // A phone's step count says nothing about the heart, so a day without the band has no strain.
  if (!daily || !wore(daily)) return null;
  const trimp = estimateTrimpFromDaily(daily);
  return {
    strain: strainFromTrimp(trimp),
    details: { trimp, source: 'estimated' as const, zoneMinutes: [0, 0, 0, 0, 0], maxHr },
  };
}

/** Whether the band measured anything that day. Google leaves zone minutes out on days that had none. */
const wore = (d: DailyRow) => d.rhr != null || d.hrv != null || (d.azm_fat ?? 0) + (d.azm_cardio ?? 0) + (d.azm_peak ?? 0) > 0;

const ms = (t: string) => new Date(t).getTime();

/** The night that ended on `date`, including any part slept after a short wake-up. */
export function nightOf(date: string) {
  const main = getMainSleep(date);
  if (!main) return null;
  const pieces = nightPieces(main, getSleepRange(addDays(date, -1), addDays(date, 1), false));
  return { main, pieces, asleep: main.minutes_asleep == null ? null : totalAsleep(pieces), start: ms(pieces[0].start), end: ms(pieces.at(-1)!.end) };
}

/** Naps taken after the night before `date` and before the night that ends on it, and what they take off that night. */
export function napsBefore(date: string) {
  const day = addDays(date, -1);
  const before = nightOf(day);
  const after = nightOf(date);
  const list = napsBetween(
    getSleepRange(day, date, false),
    before?.end ?? parseIsoDate(day).getTime(),
    after?.start ?? parseIsoDate(addDays(date, 1)).getTime(),
  );
  const minutes = totalAsleep(list);
  return { list, minutes, credit: napCredit(minutes) };
}

/** A night plus what the naps before it had covered. */
function covered(date: string): number | null {
  const asleep = nightOf(date)?.asleep;
  return asleep == null ? null : asleep + napsBefore(date).credit;
}

/** What tonight needs, seen from `date`: its strain and naps so far, and the sleep owed. */
export function needAfter(date: string, profile: Profile) {
  const debt = sleepDebtAfter(date, profile);
  const strain = getScore(date)?.strain ?? null;
  const naps = napsBefore(addDays(date, 1));
  return { need: sleepNeed({ baselineMin: profile.sleepBaselineMin, dayStrain: strain, debtMin: debt, napMin: naps.credit }), debt, strain, naps };
}

function computeSleepFor(date: string, profile: Profile) {
  const night = nightOf(date);
  const main = night?.main ?? null;
  const debt = sleepDebt(profile.sleepBaselineMin, [1, 2, 3].map((i) => covered(addDays(date, -i))));
  const prevStrain = getScore(addDays(date, -1))?.strain ?? null;
  const napMin = napsBefore(date).credit;
  const need = sleepNeed({ baselineMin: profile.sleepBaselineMin, dayStrain: prevStrain, debtMin: debt, napMin });
  const asleep = night?.asleep ?? null;
  const recent = getSleepRange(addDays(date, -6), date);
  return {
    performance: sleepPerformance(asleep, need),
    need,
    details: {
      asleep,
      need,
      debt,
      efficiency: sleepEfficiency(main?.minutes_asleep ?? null, main?.minutes_in_period ?? null),
      consistency: sleepConsistency(recent, MIN_BASELINE),
    },
  };
}

function computeRecoveryFor(date: string, sleepPerf: number | null) {
  const day = getDaily(date);
  if (!day) return null;
  const history = getDailyRange(addDays(date, -30), addDays(date, -1));
  const tempDev = temperatureShift(day.temp_nightly, history.map((h) => h.temp_nightly));
  // The night's own levels react to last night. Google's resting heart rate is smoothed over days and can move the other
  // way, so it only stands in where a night has no levels. The two are never compared with each other.
  const pick = (own: 'night_hrv' | 'night_hr', google: 'hrv' | 'rhr') =>
    day[own] != null && present(history.map((h) => h[own])).length >= Math.min(MIN_BASELINE, present(history.map((h) => h[google])).length) ? own : google;
  const hrv = pick('night_hrv', 'hrv');
  const rhr = pick('night_hr', 'rhr');
  return computeRecovery(
    { hrv: day[hrv], rhr: day[rhr], resp: day.resp, tempDev, sleepPerf },
    { hrv: history.map((h) => h[hrv]), rhr: history.map((h) => h[rhr]), resp: history.map((h) => h.resp) },
  );
}

/** Recomputes and stores scores for each date in [from, to], oldest first so strain feeds the next night's need. */
export function recomputeScores(from: string, to: string, profile: Profile) {
  const days = daysBetween(from, to);
  for (let i = 0; i <= days; i++) {
    const date = addDays(from, i);
    const strain = computeStrainFor(date, profile);
    const sleep = computeSleepFor(date, profile);
    const recovery = computeRecoveryFor(date, sleep.performance);
    const details: ScoreDetails = {
      strain: strain?.details,
      sleep: sleep.details,
      recovery: recovery?.details,
    };
    upsertScore({
      date,
      recovery: recovery?.score ?? null,
      strain: strain?.strain ?? null,
      sleep_perf: sleep.performance,
      sleep_need: sleep.need,
      details_json: JSON.stringify(details),
    });
  }
}

export function parseDetails(json: string | null | undefined): ScoreDetails {
  if (!json) return {};
  try {
    return JSON.parse(json) as ScoreDetails;
  } catch {
    return {};
  }
}

// ---- biological age ----

type AgeWindow = { result: AgeResult; nights: number };

function ageForWindow(end: string, days: number, profile: Profile): AgeWindow {
  const start = addDays(end, -(days - 1));
  const rows = getDailyRange(start, end);
  // Today is still filling up, so it would drag every daily total down.
  const fullDays = rows.filter((r) => r.date < today());
  const nights = getSleepRange(start, end);
  // Days with the band but no zone minutes count as zero. Leaving them out would flatter the weekly total.
  const azmDays = fullDays.filter(wore);
  const perWeek = (sum: number) => (azmDays.length ? (sum / azmDays.length) * 7 : null);
  const heightM = profile.heightCm / 100;
  // Sleep per 24 hours, which is what the advice on hours of sleep is about.
  const sleepMinutes = present(nights.map((n) => covered(n.date)));

  const result = computeBioAge({
    age: ageFrom(profile.birthDate, parseIsoDate(end)),
    sex: profile.sex,
    vo2max: mean(rows.map((r) => r.vo2max)),
    rhr: mean(rows.map((r) => r.rhr)),
    hrv: mean(rows.map((r) => r.hrv)),
    sleepHours: sleepMinutes.length ? mean(sleepMinutes)! / 60 : null,
    sleepConsistency: sleepConsistency(nights, AGE_MIN_NIGHTS),
    stepsPerDay: mean(fullDays.map((r) => r.steps)),
    moderateMinPerWeek: perWeek(azmDays.reduce((s, r) => s + (r.azm_fat ?? 0), 0)),
    vigorousMinPerWeek: perWeek(azmDays.reduce((s, r) => s + ((r.azm_cardio ?? 0) + (r.azm_peak ?? 0)) / 2, 0)),
    bmi: heightM > 0 && profile.weightKg > 0 ? profile.weightKg / (heightM * heightM) : null,
  });
  return { result, nights: bandNights(rows) };
}

export type AgeSummary = AgeResult & { pace: number | null; nights: number; ready: boolean };

/** Cirrus Age from the last 30 days, with pace of aging against the six months before that. */
export function getAgeSummary(profile: Profile, end = today()): AgeSummary {
  const recent = ageForWindow(end, 30, profile);
  const prior = ageForWindow(addDays(end, -30), 180, profile);
  const comparable = recent.nights >= PACE_MIN_NIGHTS && prior.nights >= PACE_MIN_NIGHTS;
  return {
    ...recent.result,
    pace: comparable ? paceOfAging(recent.result.offset, prior.result.offset) : null,
    nights: recent.nights,
    ready: recent.nights >= AGE_MIN_NIGHTS,
  };
}

/** Sleep debt once the night that ended on `date` is counted, i.e. what is owed that evening. */
export function sleepDebtAfter(date: string, profile: Profile): number {
  return sleepDebt(
    profile.sleepBaselineMin,
    [0, 1, 2].map((i) => covered(addDays(date, -i))),
  );
}
