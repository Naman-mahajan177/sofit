import type { HrMinute, WorkoutRow } from '@/db/types';
import { strainFromTrimp, trimpFromMinutes } from '@/scores/strain';
import type { Sex } from '@/store/settings';

import { isStrength, isWalk } from './merge';

/** How long after a workout the message should arrive. */
export const MESSAGE_DELAY_MIN = 30;
/** Stop waiting for the band's heart rate after this long and say so instead. */
export const GIVE_UP_MIN = 180;
/** Never message about anything older, e.g. on the first sync after an update. */
export const MAX_AGE_MIN = 360;
const MIN_WORKOUT_MIN = 20;
/** Share of the session's minutes that need a heart rate before its strain is trusted. */
const MIN_COVERAGE = 0.7;

export type WorkoutStrain = {
  strain: number;
  avgHr: number;
  peakHr: number;
  /** Minutes above 80% of max heart rate. */
  hardMin: number;
  coverage: number;
  /** True once the band has uploaded heart rate through the end of the session. */
  complete: boolean;
};

const sec = (iso: string) => new Date(iso).getTime() / 1000;

export function durationMin(w: Pick<WorkoutRow, 'start' | 'end'>): number {
  return Math.round((sec(w.end) - sec(w.start)) / 60);
}

export function workoutStrain(
  w: Pick<WorkoutRow, 'start' | 'end'>,
  minutes: HrMinute[],
  p: { restingHr: number; maxHr: number; sex: Sex },
): WorkoutStrain | null {
  const from = sec(w.start);
  const to = sec(w.end);
  const inside = minutes.filter((m) => m.ts >= from - 59 && m.ts < to);
  if (!inside.length || to <= from) return null;
  const bpms = inside.map((m) => m.bpm);
  const { trimp, zoneMinutes } = trimpFromMinutes(bpms, p.restingHr, p.maxHr, p.sex);
  const coverage = Math.min(1, inside.length / Math.max(1, (to - from) / 60));
  return {
    strain: strainFromTrimp(trimp),
    avgHr: Math.round(bpms.reduce((a, b) => a + b, 0) / bpms.length),
    // The highest two-second reading, unless it stands so far above its minute that it must be a slip.
    peakHr: Math.round(Math.max(...inside.map((m) => (m.bpm_max != null && m.bpm_max <= m.bpm + 25 ? m.bpm_max : m.bpm)))),
    hardMin: zoneMinutes[3] + zoneMinutes[4],
    coverage,
    complete: coverage >= MIN_COVERAGE && Math.max(...inside.map((m) => m.ts)) >= to - 6 * 60,
  };
}

export type Decision = 'ignore' | 'wait' | 'send' | 'schedule' | 'send-without-hr';

/** What to do about a workout right now. Times are epoch ms. */
export function decide(w: WorkoutRow, strain: WorkoutStrain | null, now: number): Decision {
  const age = (now - new Date(w.end).getTime()) / 60_000;
  if (isWalk(w) || durationMin(w) < MIN_WORKOUT_MIN || age > MAX_AGE_MIN || age < 0) return 'ignore';
  if (strain?.complete) return age >= MESSAGE_DELAY_MIN ? 'send' : 'schedule';
  return age >= GIVE_UP_MIN ? 'send-without-hr' : 'wait';
}

export function workoutName(w: Pick<WorkoutRow, 'name' | 'type'>): string {
  if (w.name) return w.name;
  if (isStrength(w)) return 'Strength training';
  if (!w.type) return 'Workout';
  const words = w.type.toLowerCase().split('_').filter(Boolean).join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function composeMessage(
  w: WorkoutRow,
  s: WorkoutStrain | null,
  ctx: { dayStrain: number | null; recovery: number | null; previous: number[] },
): { title: string; body: string } {
  const name = workoutName(w);
  const mins = `${durationMin(w)} min`;
  if (!s) {
    return {
      title: `${name} logged`,
      body: `${mins}, but no full heart rate from your band, so no strain. Open Google Health to sync it. How hard was it?`,
    };
  }
  const parts = [`${mins}, average ${s.avgHr}, peak ${s.peakHr} bpm.`];
  if (s.hardMin > 0) parts.push(`${s.hardMin} min above 80% of max.`);
  if (ctx.previous.length >= 3) {
    const avg = ctx.previous.reduce((a, b) => a + b, 0) / ctx.previous.length;
    const diff = Math.round((s.strain - avg) * 10) / 10;
    parts.push(
      Math.abs(diff) < 0.5
        ? `In line with your average of ${avg.toFixed(1)}.`
        : `${Math.abs(diff).toFixed(1)} ${diff > 0 ? 'above' : 'below'} your average.`,
    );
  }
  if (ctx.dayStrain != null) parts.push(`Day strain ${ctx.dayStrain.toFixed(1)} so far.`);
  if (ctx.recovery != null && ctx.recovery < 34 && s.strain >= 10) {
    parts.push(`That is a lot on ${ctx.recovery}% recovery. Aim for an early night.`);
  }
  parts.push('How hard was it?');
  return { title: `${name}: ${s.strain.toFixed(1)} strain`, body: parts.join(' ') };
}

/** Session load for lifting: effort (0–10) × minutes. Kept apart from strain until it is calibrated. */
export function sessionLoad(effort: number, w: Pick<WorkoutRow, 'start' | 'end'>): number {
  return Math.round(effort * durationMin(w));
}
