import { present } from '@/lib/stats';

/** Earlier nights needed before a temperature can be called high or low. */
export const TEMP_MIN_NIGHTS = 3;

/**
 * How far a night was from the middle of the last seven, in °C. Google compares with a much longer stretch, which
 * goes wrong for weeks after moving between a warm and a cold place. This settles in about four nights.
 * `previous` is oldest first and ends the night before.
 */
export function temperatureShift(night: number | null | undefined, previous: (number | null | undefined)[]): number | null {
  const last = present(previous).slice(-7).sort((a, b) => a - b);
  if (night == null || last.length < TEMP_MIN_NIGHTS) return null;
  const mid = last.length / 2;
  const median = last.length % 2 ? last[Math.floor(mid)] : (last[mid - 1] + last[mid]) / 2;
  return night - median;
}
