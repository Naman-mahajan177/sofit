import type { WorkoutRow } from '@/db/types';

const STRENGTH = /STRENGTH|WEIGHT|POWERLIFT|BODYBUILD|CALISTHEN|CROSSFIT|RESISTANCE/i;

export function isStrength(w: Pick<WorkoutRow, 'type'>): boolean {
  return STRENGTH.test(w.type ?? '');
}

export function isWalk(w: Pick<WorkoutRow, 'type'>): boolean {
  return /WALK/i.test(w.type ?? '');
}

const ms = (s: string) => new Date(s).getTime();

/**
 * Phones log hours of pottering about as one long "walk". Under 2 km/h over the whole stretch, nobody was walking, so
 * it isn't shown as a workout. The heart rate still counts towards the day.
 */
export function isPottering(w: Pick<WorkoutRow, 'type' | 'source' | 'start' | 'end' | 'distance_m'>): boolean {
  if (!isWalk(w) || w.source == null || w.source === 'band' || w.distance_m == null) return false;
  return w.distance_m / 1000 / ((ms(w.end) - ms(w.start)) / 3_600_000) < 2;
}

/** Milliseconds two sessions have in common. */
export function overlapMs(a: { start: string; end: string }, b: { start: string; end: string }): number {
  return Math.max(0, Math.min(ms(a.end), ms(b.end)) - Math.max(ms(a.start), ms(b.start)));
}

const length = (w: { start: string; end: string }) => Math.max(1, ms(w.end) - ms(w.start));
const fromBand = (w: WorkoutRow) => w.source == null || w.source === 'band';

/** Lifting logged by hand knows its exact start and end, so it beats the band's guess. */
function rank(w: WorkoutRow): number {
  if (isStrength(w)) return fromBand(w) ? 3 : 4;
  return fromBand(w) ? 2 : 1;
}

const METRICS = ['calories', 'avg_hr', 'azm', 'zone_light_s', 'zone_moderate_s', 'zone_vigorous_s', 'zone_peak_s'] as const;

/**
 * The same session can arrive from the band, a logging app and the phone. Sessions sharing at least
 * half of the shorter one are treated as one; band measurements fill in what the kept entry lacks.
 */
export function mergeWorkouts(rows: WorkoutRow[]): WorkoutRow[] {
  const valid = rows.filter((w) => ms(w.end) > ms(w.start));
  const ordered = [...valid].sort((a, b) => rank(b) - rank(a) || length(b) - length(a) || ms(a.start) - ms(b.start));
  const kept: WorkoutRow[] = [];
  for (const row of ordered) {
    const match = kept.find((k) => overlapMs(k, row) >= 0.5 * Math.min(length(k), length(row)));
    if (!match) {
      kept.push({ ...row });
      continue;
    }
    // A short walk inside a gym session says nothing about the whole session's calories.
    if (overlapMs(match, row) < 0.8 * length(match)) continue;
    for (const key of METRICS) {
      if (row[key] != null && (match[key] == null || (fromBand(row) && !fromBand(match)))) match[key] = row[key];
    }
  }
  return kept.sort((a, b) => ms(a.start) - ms(b.start));
}
