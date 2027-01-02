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
import type { DailyRow, ScoreDetails, SleepRow } from '@/db/types';
import { addDays, ageFrom, daysBetween, parseIsoDate, today } from '@/lib/date';
import { mean, median, MIN_BASELINE, present } from '@/lib/stats';
import type { Profile } from '@/store/settings';

import { type Advice, advise } from './advice';
import { AGE_MIN_NIGHTS, type AgeResult, bandNights, computeFitnessAge } from './age';
import { napCredit, napsBetween, nightShares, totalAsleep } from './naps';
import { computeRecovery, isSteady } from './recovery';
import { sleepConsistency, sleepEfficiency, sleepNeed, sleepPerformance, sleepShortfall } from './sleep';
import { effectiveMaxHr, googleZones, strainFromTrimp, trimpFromMinutes, unmatchedZones, zoneLoad } from './strain';
import { temperatureShift } from './temperature';

/** Goes up when the rules change, so stored scores are worked out again once. */
export const RULES: number = 6;

/** With fewer minutes of heart rate than this and no zone minutes either, a day has no strain yet. */
const MIN_HR_MINUTES = 30;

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
  const bpms = getHrMinutes(from, to).map((m) => m.bpm);
  const daily = getDaily(date);
  const zones = googleZones(daily);
  const google = { restingHr: daily?.rhr ?? restingHr, age: ageFrom(profile.birthDate, parseIsoDate(date)) };
  const ours = { restingHr, maxHr, sex: profile.sex };
  const of = Math.round((Math.min(to, Date.now() / 1000) - from) / 60);
  if (bpms.length && age < 14 && (zones || bpms.length >= MIN_HR_MINUTES)) {
    const { trimp: measured, zoneMinutes } = trimpFromMinutes(bpms, restingHr, maxHr, profile.sex);
    const trimp = measured + (zones ? zoneLoad(unmatchedZones(zones, bpms, of - bpms.length, google), google, ours) : 0);
    return { strain: strainFromTrimp(trimp), details: { trimp, source: 'heart-rate' as const, zoneMinutes, maxHr, minutes: bpms.length, of } };
  }
  // Steps say nothing about the heart, so without heart rate or zone minutes there is no strain.
  if (!zones) return null;
  const trimp = zoneLoad(zones, google, ours);
  return { strain: strainFromTrimp(trimp), details: { trimp, source: 'estimated' as const, zoneMinutes: [0, 0, 0, 0, 0], maxHr } };
}

/** Whether the band measured anything that day. Google leaves zone minutes out on days that had none. */
const wore = (d: DailyRow) => d.rhr != null || d.hrv != null || (d.azm_fat ?? 0) + (d.azm_cardio ?? 0) + (d.azm_peak ?? 0) > 0;

const ms = (t: string) => new Date(t).getTime();

/** The night that ended on `date`, including any part slept after waking up for a while. */
export function nightOf(date: string) {
  const main = getMainSleep(date);
  if (!main) return null;
  const shares = nightShares(main, getSleepRange(addDays(date, -1), addDays(date, 1), false));
  const pieces = shares.filter((p) => p.share >= 0.5).map((p) => p.s);
  const known = main.minutes_asleep != null;
  const rest = (list: typeof shares) => list.reduce((sum, p) => sum + (1 - p.share) * (p.s.minutes_asleep ?? 0), 0);
  return {
    main,
    pieces,
    /** Minutes really slept. */
    asleep: known ? totalAsleep(pieces) : null,
    /** Minutes that count as this night. What is left over counts as a nap on the side it was slept. */
    counted: known ? shares.reduce((sum, p) => sum + p.share * (p.s.minutes_asleep ?? 0), 0) : null,
    earlier: rest(shares.filter((p) => ms(p.s.start) < ms(main.start))),
    later: rest(shares.filter((p) => ms(p.s.start) > ms(main.start))),
    start: ms(pieces[0].start),
    end: ms(pieces.at(-1)!.end),
  };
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
  // A piece that is partly night has its nap part in the leftovers of that night already.
  const shared = (night: typeof before, s: SleepRow) => night != null && nightShares(night.main, getSleepRange(addDays(night.main.date, -1), addDays(night.main.date, 1), false)).some((p) => p.s.id === s.id);
  const own = totalAsleep(list.filter((s) => !shared(before, s) && !shared(after, s)));
  return { list, minutes: totalAsleep(list), credit: napCredit(own + (before?.later ?? 0) + (after?.earlier ?? 0)) };
}

/** What each date's night covered, looked up once per calculation. */
type Covered = Map<string, number | null>;

/** A night plus what the naps before it had covered. */
function covered(date: string, known: Covered): number | null {
  let minutes = known.get(date);
  if (minutes === undefined) {
    const counted = nightOf(date)?.counted;
    minutes = counted == null ? null : counted + napsBefore(date).credit;
    known.set(date, minutes);
  }
  return minutes;
}

/** Nights looked back on. A shortfall has faded to nothing long before that. */
const LOOK_BACK = 30;

/** Sleep missed lately, once the night that ended on `date` is counted. Null when too many nights are unknown. */
export function shortfallAfter(date: string, profile: Profile, known: Covered = new Map()): number | null {
  return sleepShortfall(profile.sleepBaselineMin, Array.from({ length: LOOK_BACK }, (_, i) => covered(addDays(date, i - LOOK_BACK + 1), known)));
}

/** What tonight needs, seen from `date`: its strain and naps so far, and the sleep missed lately. */
export function needAfter(date: string, profile: Profile) {
  const debt = shortfallAfter(date, profile);
  const strain = getScore(date)?.strain ?? null;
  const naps = napsBefore(addDays(date, 1));
  return { need: sleepNeed({ baselineMin: profile.sleepBaselineMin, dayStrain: strain, shortfallMin: debt, napMin: naps.credit }), debt, strain, naps };
}

function computeSleepFor(date: string, profile: Profile, known: Covered) {
  const night = nightOf(date);
  const main = night?.main ?? null;
  const debt = shortfallAfter(addDays(date, -1), profile, known);
  const prevStrain = getScore(addDays(date, -1))?.strain ?? null;
  const napMin = napsBefore(date).credit;
  const need = sleepNeed({ baselineMin: profile.sleepBaselineMin, dayStrain: prevStrain, shortfallMin: debt, napMin });
  const recent = getSleepRange(addDays(date, -6), date);
  return {
    performance: sleepPerformance(night?.counted ?? null, need),
    need,
    details: {
      asleep: night?.asleep ?? null,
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
  const input = { hrv: day[hrv], rhr: day[rhr], resp: day.resp, tempDev, sleepPerf };
  const baseline = { hrv: history.map((h) => h[hrv]), rhr: history.map((h) => h[rhr]), resp: history.map((h) => h.resp) };
  const { score, details } = computeRecovery(input, baseline);
  return { score, details: { ...details, steady: isSteady(input, baseline) } };
}

/** Recomputes and stores scores for each date in [from, to], oldest first so strain feeds the next night's need. */
export function recomputeScores(from: string, to: string, profile: Profile) {
  const days = daysBetween(from, to);
  const known: Covered = new Map();
  for (let i = 0; i <= days; i++) {
    const date = addDays(from, i);
    const strain = computeStrainFor(date, profile);
    const sleep = computeSleepFor(date, profile, known);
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

/** How a date's numbers and what the user said about it add up. Every screen and the coach go through here. */
export function adviceFor(date: string, feel: number | null, ill: boolean): Advice {
  const score = getScore(date);
  const details = parseDetails(score?.details_json);
  const counted = nightOf(date)?.counted ?? null;
  return advise({
    recovery: score?.recovery ?? null,
    slept: counted != null && score?.sleep_need ? counted / score.sleep_need : null,
    feel,
    ill,
    caution: !!details.recovery?.caution,
    steady: details.recovery?.steady,
  });
}

// ---- fitness age ----

export type AgeSummary = AgeResult & { nights: number; ready: boolean };

/** Fitness age from the last 30 days. */
export function getAgeSummary(profile: Profile, end = today()): AgeSummary {
  const start = addDays(end, -29);
  const rows = getDailyRange(start, end);
  // Today is still filling up, so it would drag every daily total down.
  const worn = rows.filter((r) => r.date < today() && wore(r));
  const known: Covered = new Map();
  // Sleep per 24 hours, which is what the advice on hours of sleep is about.
  const sleepMinutes = present(getSleepRange(start, end).map((n) => covered(n.date, known)));
  const heightM = profile.heightCm / 100;
  const nights = bandNights(rows);
  const result = computeFitnessAge({
    age: ageFrom(profile.birthDate, parseIsoDate(end)),
    sex: profile.sex,
    vo2max: mean(rows.map((r) => r.vo2max)),
    rhr: mean(rows.map((r) => r.rhr)),
    sleepHours: sleepMinutes.length ? mean(sleepMinutes)! / 60 : null,
    stepsPerDay: mean(worn.map((r) => r.steps)),
    // A day with the band but no zone minutes counts as zero. Leaving it out would flatter the weekly total.
    activeMinPerWeek: worn.length ? (worn.reduce((sum, r) => sum + (r.azm_fat ?? 0) + (r.azm_cardio ?? 0) + (r.azm_peak ?? 0), 0) / worn.length) * 7 : null,
    bmi: heightM > 0 && profile.weightKg > 0 ? profile.weightKg / (heightM * heightM) : null,
  });
  return { ...result, nights, ready: nights >= AGE_MIN_NIGHTS };
}
