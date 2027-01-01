import type { SleepRow } from '@/db/types';
import { minutesOfDay } from '@/lib/date';

type Bout = Pick<SleepRow, 'id' | 'start' | 'end' | 'is_main' | 'minutes_asleep'>;
const at = (t: string) => new Date(t).getTime();
const asleep = (s: Bout) => s.minutes_asleep ?? 0;
export const totalAsleep = (list: Bout[]) => list.reduce((sum, s) => sum + asleep(s), 0);

/** Three hours or more is a night at any time of day, so shift work is fine. Shorter than that, it has to start at night. */
export function isNight(s: Bout): boolean {
  const hour = minutesOfDay(s.start) / 60;
  return asleep(s) >= 180 || (s.is_main === 1 && (hour >= 20 || hour < 6));
}

/** The night among the sessions that ended on one date, or null when there were only naps. */
export function pickNight<T extends Bout>(sessions: T[]): T | null {
  return sessions.filter(isNight).sort((a, b) => b.is_main - a.is_main || asleep(b) - asleep(a))[0] ?? null;
}

/** Waking for less than this and going back to sleep is one broken night, not a nap. */
const SAME_NIGHT_MS = 90 * 60_000;

/** The night with every piece that belongs to it, in order. */
export function nightPieces<T extends Bout>(night: T, sessions: T[]): T[] {
  const pieces = [night];
  const rest = sessions.filter((s) => s.id !== night.id).sort((a, b) => at(a.start) - at(b.start));
  for (let grew = true; grew; ) {
    grew = false;
    for (const s of rest) {
      if (pieces.includes(s)) continue;
      const from = Math.min(...pieces.map((p) => at(p.start)));
      const to = Math.max(...pieces.map((p) => at(p.end)));
      // Two records of the same sleep must not be counted twice.
      if (at(s.start) < to && at(s.end) > from) continue;
      const gap = at(s.start) >= to ? at(s.start) - to : from - at(s.end);
      if (gap <= SAME_NIGHT_MS) {
        pieces.push(s);
        grew = true;
      }
    }
  }
  return pieces.sort((a, b) => at(a.start) - at(b.start));
}

/** Sessions between two nights. Either end can be open. Overlapping records count once. */
export function napsBetween<T extends Bout>(sessions: T[], after: number, before: number): T[] {
  const out: T[] = [];
  for (const s of [...sessions].sort((a, b) => asleep(b) - asleep(a))) {
    if (at(s.start) < after || at(s.end) > before || asleep(s) <= 0) continue;
    if (!out.some((o) => at(s.start) < at(o.end) && at(s.end) > at(o.start))) out.push(s);
  }
  return out.sort((a, b) => at(a.start) - at(b.start));
}

/**
 * Minutes that naps take off the coming night. They count in full up to 90 minutes a day, about one sleep cycle, and by
 * half after that: several naps relieve sleep pressure less than the same hours at night, so the night stays the core.
 */
export function napCredit(minutes: number): number {
  return Math.round(Math.min(minutes, 90) + Math.max(0, minutes - 90) / 2);
}

/** A nap that ends within eight hours of bedtime can make it harder to fall asleep. Both in minutes of day. */
export function isLateNap(napEnd: number, bedtime: number): boolean {
  return (((bedtime - napEnd) % 1440) + 1440) % 1440 < 480;
}
