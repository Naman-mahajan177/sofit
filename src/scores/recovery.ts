import type { RecoveryDetails } from '@/db/types';
import { clamp, mean, median, present } from '@/lib/stats';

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

const usable = (values: (number | null)[]) => present(values).filter((v) => v > 0);

/**
 * How unusual a night is for this person. One freak night is pulled in before it can move what counts as normal. Their
 * own spread is blended with a typical one until there is enough of it, and never goes below the typical one, or a run of
 * steady nights would turn a tiny change into a crash. The last factor allows for the average of a few nights being uncertain.
 */
function zScore(value: number | null, history: number[], typicalSd: number, invert = false): number | null {
  const n = history.length;
  if (value == null || n < MIN_BASELINE_DAYS) return null;
  const centre = median(history)!;
  const reach = 2.5 * Math.max(typicalSd, 1.4826 * median(history.map((v) => Math.abs(v - centre)))!);
  const kept = history.map((v) => clamp(v, centre - reach, centre + reach));
  const avg = mean(kept)!;
  const own = kept.reduce((sum, v) => sum + (v - avg) ** 2, 0);
  const sd = Math.sqrt(((own + PRIOR_NIGHTS * typicalSd ** 2) / (n - 1 + PRIOR_NIGHTS)) * (1 + 1 / n));
  const z = (value - avg) / Math.max(typicalSd, sd);
  return invert ? -z : z;
}

/**
 * Recovery 1–99: how last night's HRV (log-scaled), heart rate, breathing and sleep compare with the previous 30 days.
 * It describes the body's signals. What to do about them is in advice.ts.
 * Null without enough HRV history, or with HRV alone, because one signal is too easily wrong.
 */
export function computeRecovery(input: RecoveryInput, baseline: RecoveryBaseline) {
  const ok = (v: number | null) => (v != null && v > 0 ? v : null);
  const hrv = ok(input.hrv);
  const hrvHistory = usable(baseline.hrv).map(Math.log);
  const respHistory = usable(baseline.resp);
  const hrvZ = hrv == null ? null : zScore(Math.log(hrv), hrvHistory, TYPICAL.hrv);
  const rhrZ = zScore(ok(input.rhr), usable(baseline.rhr), TYPICAL.rhr, true);
  const respZ = zScore(ok(input.resp), respHistory, TYPICAL.resp, true);
  const sleepZ = input.sleepPerf != null ? clamp((input.sleepPerf - 85) / 12, -3, 1.25) : 0;

  // A warm room moves skin temperature as much as an illness does, so it only counts together with something else.
  const strained = (rhrZ ?? 0) <= -1 || (respZ ?? 0) <= -1;
  const caution: RecoveryDetails['caution'] =
    input.tempDev != null && input.tempDev >= 1 && strained ? 'warm' : respZ != null && input.resp! - mean(respHistory)! >= 2 ? 'breathing' : null;
  const details: RecoveryDetails = {
    hrvZ,
    rhrZ,
    respZ,
    tempDev: input.tempDev,
    sleepPerf: input.sleepPerf,
    baselineDays: hrvHistory.length,
    caution,
  };
  if (hrvZ == null || (rhrZ == null && respZ == null)) return { score: null, details };

  // HRV far above normal can come with being overreached as well as rested, so it earns less than it can cost.
  // A missing signal counts as an ordinary one.
  const combined = 0.5 * clamp(hrvZ, -3, 1) + 0.25 * clamp(rhrZ ?? 0, -3, 1.5) + 0.1 * clamp(respZ ?? 0, -3, 1.5) + 0.15 * sleepZ;
  // Logistic map: an average day (combined = 0) lands around 62%.
  const score = 100 / (1 + Math.exp(-1.6 * (combined + 0.3)));
  return { score: Math.round(clamp(score, 1, 99)), details };
}

/** 0 low, 1 middling, 2 high. */
export const recoveryLevel = (score: number) => (score >= 67 ? 2 : score >= 34 ? 1 : 0);

/** Nights before a recovery score is steady enough to lean on. */
export const STEADY_NIGHTS = 7;

/** Whether today would still be in the same third if any one of the earlier nights hadn't happened. */
export function isSteady(input: RecoveryInput, baseline: RecoveryBaseline): boolean {
  const { score, details } = computeRecovery(input, baseline);
  if (score == null || details.baselineDays < STEADY_NIGHTS) return false;
  return baseline.hrv.every((_, i) => {
    const without = (v: (number | null)[]) => v.filter((__, k) => k !== i);
    const other = computeRecovery(input, { hrv: without(baseline.hrv), rhr: without(baseline.rhr), resp: without(baseline.resp) }).score;
    return other != null && recoveryLevel(other) === recoveryLevel(score);
  });
}
