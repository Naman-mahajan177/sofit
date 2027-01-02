import type { SleepStage } from '@/db/types';
import { minutesOfDay } from '@/lib/date';
import { circularMinuteStdDev, clamp } from '@/lib/stats';

/** What is left of a shortfall after another night. Lost sleep adds up over days and fades over about a week. */
const CARRY = 0.85;
const MAX_SHORTFALL = 300;
/** After more unknown nights than this in a row, nobody knows what is still owed. */
const MAX_UNKNOWN = 3;

/**
 * Sleep missed lately, in minutes. Nights come oldest first, each with what the naps before it had already covered.
 * An unknown night neither pays anything back nor adds anything, and a long gap starts the count again.
 */
export function sleepShortfall(baselineMin: number, nights: (number | null)[]): number | null {
  let owed: number | null = null;
  let unknown = 0;
  for (const asleep of nights) {
    if (asleep == null) {
      if (++unknown > MAX_UNKNOWN) owed = null;
      continue;
    }
    unknown = 0;
    owed = clamp(CARRY * (owed ?? 0) + baselineMin - asleep, 0, MAX_SHORTFALL);
  }
  return owed == null ? null : Math.round(owed);
}

/** How much of a shortfall is worth making up in one night: a fifth, and never more than an hour. */
export const payBack = (shortfallMin: number | null) => Math.min(60, 0.2 * (shortfallMin ?? 0));

/** Tonight's need: baseline, plus extra after hard days, plus part of the shortfall, minus naps. */
export function sleepNeed(opts: { baselineMin: number; dayStrain: number | null; shortfallMin: number | null; napMin?: number }) {
  const strainAdj = opts.dayStrain != null && opts.dayStrain > 8 ? (opts.dayStrain - 8) * 3 : 0;
  const need = opts.baselineMin + strainAdj + payBack(opts.shortfallMin) - (opts.napMin ?? 0);
  return Math.round(clamp(need, 300, 660));
}

export function sleepPerformance(asleepMin: number | null, needMin: number): number | null {
  if (asleepMin == null || needMin <= 0) return null;
  return Math.round(clamp((asleepMin / needMin) * 100, 0, 100));
}

export function sleepEfficiency(asleepMin: number | null, inPeriodMin: number | null): number | null {
  if (!asleepMin || !inPeriodMin) return null;
  return Math.round(clamp((asleepMin / inPeriodMin) * 100, 0, 100));
}

/**
 * Consistency from the spread of bed and wake times across recent nights.
 * A 15-minute standard deviation scores 100; an hour scores about 46.
 */
export function sleepConsistency(nights: { start: string; end: string }[], minNights = 3): number | null {
  if (nights.length < minNights) return null;
  const sdBed = circularMinuteStdDev(nights.map((n) => minutesOfDay(n.start)));
  const sdWake = circularMinuteStdDev(nights.map((n) => minutesOfDay(n.end)));
  if (sdBed == null || sdWake == null) return null;
  const sd = (sdBed + sdWake) / 2;
  return Math.round(clamp(100 - (sd - 15) * 1.2, 0, 100));
}

/**
 * Minutes to fall asleep. Google often reports 0 even when the night opens with an awake block,
 * so that block is measured instead.
 */
export function fallAsleepMinutes(start: string, stages: SleepStage[], reported: number | null): number | null {
  if (reported) return reported;
  const first = [...stages]
    .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime())
    .find((s) => s.type !== 'AWAKE' && s.type !== 'RESTLESS');
  if (!first) return reported;
  return Math.max(0, Math.round((new Date(first.start).getTime() - new Date(start).getTime()) / 60_000));
}
