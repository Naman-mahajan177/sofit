import type { RecoveryDetails } from '@/db/types';
import { clamp, mean, present, stdDev } from '@/lib/stats';

export type RecoveryInput = {
  hrv: number | null;
  rhr: number | null;
  resp: number | null;
  /** Last night's skin temperature against the nights before it, °C. */
  tempDev: number | null;
  sleepPerf: number | null;
};

export type RecoveryBaseline = {
  hrv: (number | null)[];
  rhr: (number | null)[];
  resp: (number | null)[];
};

const MIN_BASELINE_DAYS = 4;
/** Ordinary night-to-night spread: HRV as a share (natural log), resting heart rate in bpm, breaths a minute. */
const TYPICAL = { hrv: 0.15, rhr: 2.5, resp: 0.5 };

/** How many nights' worth of trust the typical spread gets against the user's own. */
const PRIOR_NIGHTS = 5;

/**
 * How unusual a night is for this person. A handful of nights can look far steadier than someone really is, and then a
 * small change reads as a crash, so their own spread is blended with a typical one until there is enough of it. The
 * average of a few nights is uncertain too, which the last factor allows for.
 */
function zScore(value: number | null, history: number[], typicalSd: number, invert = false): number | null {
  const n = history.length;
  if (value == null || n < MIN_BASELINE_DAYS) return null;
  const own = stdDev(history) ?? typicalSd;
  const sd = Math.sqrt(((n - 1) * own ** 2 + PRIOR_NIGHTS * typicalSd ** 2) / (n - 1 + PRIOR_NIGHTS)) * Math.sqrt(1 + 1 / n);
  const z = (value - mean(history)!) / sd;
  return clamp(invert ? -z : z, -3, 3);
}

/**
 * Recovery 0–100 from HRV (log-scaled), resting HR and breathing rate against the previous
 * 30 days, plus sleep performance and a skin-temperature penalty. Returns null while there
 * is too little HRV history to form a baseline.
 */
export function computeRecovery(input: RecoveryInput, baseline: RecoveryBaseline) {
  const hrvHistory = present(baseline.hrv).filter((v) => v > 0).map(Math.log);
  const hrvZ = input.hrv != null && input.hrv > 0 ? zScore(Math.log(input.hrv), hrvHistory, TYPICAL.hrv) : null;
  const rhrZ = zScore(input.rhr, present(baseline.rhr), TYPICAL.rhr, true);
  const respZ = zScore(input.resp, present(baseline.resp), TYPICAL.resp, true);
  const sleepZ = input.sleepPerf != null ? clamp((input.sleepPerf - 85) / 12, -3, 1.5) : null;

  const details: RecoveryDetails = {
    hrvZ,
    rhrZ,
    respZ,
    tempDev: input.tempDev,
    sleepPerf: input.sleepPerf,
    baselineDays: hrvHistory.length,
  };
  if (hrvZ == null) return { score: null, details };

  const parts: [number | null, number][] = [
    [hrvZ, 0.5],
    [rhrZ, 0.25],
    [respZ, 0.1],
    [sleepZ, 0.15],
  ];
  let weighted = 0;
  let totalWeight = 0;
  for (const [z, w] of parts) {
    if (z == null) continue;
    weighted += z * w;
    totalWeight += w;
  }
  let combined = weighted / totalWeight;
  // A warm or cold room moves skin temperature as much as an illness does, so it only counts when it is up
  // and the heart or the breathing is working harder too (both are inverted: below zero is worse).
  const strained = (rhrZ ?? 0) < -0.5 || (respZ ?? 0) < -0.5;
  if (strained && input.tempDev != null && input.tempDev > 0.5) combined -= Math.min(1.5, input.tempDev - 0.5);
  // Logistic map: an average day (combined = 0) lands around 62%.
  const score = 100 / (1 + Math.exp(-1.6 * (combined + 0.3)));
  return { score: Math.round(clamp(score, 1, 99)), details };
}
