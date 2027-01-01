import { getScore, kvGet } from '@/db/repo';
import { today } from '@/lib/date';
import { sleepDebtAfter } from '@/scores/compute';
import { sleepNeed } from '@/scores/sleep';
import type { Profile } from '@/store/settings';

export type Alarm = {
  id: string;
  hour: number;
  minute: number;
  /** 1 = Sunday … 7 = Saturday. Empty means ring once. */
  weekdays: number[];
  enabled: boolean;
  label: string;
  notificationIds: string[];
};

export type BedtimeReminder = { enabled: boolean; hour: number; minute: number; notificationId: string | null };

export function loadAlarms(): Alarm[] {
  return kvGet<Alarm[]>('alarms', []);
}

export function loadBedtimeReminder(): BedtimeReminder {
  return kvGet<BedtimeReminder>('bedtime', { enabled: false, hour: 22, minute: 30, notificationId: null });
}

/** Tonight's sleep need from today's strain and the last three nights. */
export function tonightSleepNeed(profile: Profile): { need: number; debt: number; strain: number | null } {
  const date = today();
  const debt = sleepDebtAfter(date, profile);
  const strain = getScore(date)?.strain ?? null;
  return { need: sleepNeed({ baselineMin: profile.sleepBaselineMin, dayStrain: strain, debtMin: debt }), debt, strain };
}

/** Bedtime (minutes of day) so that `need` minutes asleep end at the wake time, allowing time to fall asleep. */
export function suggestedBedtime(wakeMinutes: number, needMinutes: number, latencyMinutes = 15): number {
  return (((wakeMinutes - needMinutes - latencyMinutes) % 1440) + 1440) % 1440;
}

/** When the next alarm rings, in minutes of day, or 7:00 when there is none. */
export function nextWakeMinutes(alarms: Alarm[]): number {
  const enabled = alarms.filter((a) => a.enabled);
  if (!enabled.length) return 7 * 60;
  const tomorrow = ((new Date().getDay() + 1) % 7) + 1;
  const next = enabled.find((a) => !a.weekdays.length || a.weekdays.includes(tomorrow)) ?? enabled[0];
  return next.hour * 60 + next.minute;
}
