import type { SleepRow } from '@/db/types';
import { minutesOfDay } from '@/lib/date';
import { ramp } from '@/lib/stats';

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

/**
 * How much of a piece of sleep belongs to the night next to it. Back asleep within an hour it is one broken night, after
 * three hours it is a nap, and in between it is partly both. What isn't night counts as a nap, so no minute is lost or
 * counted twice.
 */
const shareOf = (gapMs: number) => 1 - ramp(gapMs / 60_000, 60, 180);

/** Every piece that belongs to the night at least in part, in order, with its share. */
export function nightShares<T extends Bout>(night: T, sessions: T[]): { s: T; share: number }[] {
  const found = [{ s: night, share: 1 }];
  const rest = sessions.filter((s) => s.id !== night.id).sort((a, b) => at(a.start) - at(b.start));
  for (let grew = true; grew; ) {
    grew = false;
    // Only what is mostly night can reach on to the next piece.
    const core = found.filter((p) => p.share >= 0.5).map((p) => p.s);
    const from = Math.min(...core.map((p) => at(p.start)));
    const to = Math.max(...core.map((p) => at(p.end)));
    for (const s of rest) {
      if (found.some((p) => p.s === s)) continue;
      // Two records of the same sleep must not be counted twice.
      if (found.some((p) => at(s.start) < at(p.s.end) && at(s.end) > at(p.s.start)) || (at(s.start) < to && at(s.end) > from)) continue;
      const share = shareOf(at(s.start) >= to ? at(s.start) - to : from - at(s.end));
      if (share > 0) {
        found.push({ s, share });
        grew = true;
        break;
      }
    }
  }
  return found.sort((a, b) => at(a.s.start) - at(b.s.start));
}

/** The night with every piece that is mostly part of it. */
export const nightPieces = <T extends Bout>(night: T, sessions: T[]): T[] => nightShares(night, sessions).filter((p) => p.share >= 0.5).map((p) => p.s);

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
 * Minutes that naps take off the coming night: half an hour in full and the next hour and a half by half. Naps relieve
 * sleep pressure less than the same minutes at night, so the night stays the core.
 */
export function napCredit(minutes: number): number {
  return Math.round(Math.min(minutes, 30) + Math.max(0, Math.min(minutes, 120) - 30) / 2);
}

/** A nap that ends within eight hours of bedtime can make it harder to fall asleep. Both in minutes of day. */
export function isLateNap(napEnd: number, bedtime: number): boolean {
  return (((bedtime - napEnd) % 1440) + 1440) % 1440 < 480;
}
