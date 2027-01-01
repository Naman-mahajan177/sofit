import { expect, it, jest } from '@jest/globals';

import type { SleepRow } from '@/db/types';
import type { Profile } from '@/store/settings';

import { pickNight as mockPick } from '../naps';

let mockSleep: SleepRow[] = [];
jest.mock('@/db/repo', () => ({
  getMainSleep: (d: string) => mockPick(mockSleep.filter((s) => s.date === d)),
  getSleepRange: (a: string, b: string) => mockSleep.filter((s) => s.date >= a && s.date <= b),
  getScore: () => null,
  getDaily: () => null,
}));
jest.mock('@/store/settings', () => ({}));

// eslint-disable-next-line import/first
import { needAfter, nightOf } from '../compute';

const row = (start: string, end: string, asleep: number, is_main = 1) =>
  ({ id: start, date: end.slice(0, 10), start: new Date(start).toISOString(), end: new Date(end).toISOString(), is_main, minutes_asleep: asleep }) as SleepRow;
const profile = { sleepBaselineMin: 420 } as Profile;

it('takes a nap off tonight, and does not call the shorter night after it a debt', () => {
  const full = row('2026-12-31T00:00', '2026-12-31T07:20', 420);
  const nap = row('2026-12-31T14:00', '2026-12-31T15:40', 90, 0);
  mockSleep = [full];
  expect(needAfter('2026-12-31', profile).need).toBe(420);
  mockSleep = [full, nap];
  expect(needAfter('2026-12-31', profile)).toMatchObject({ need: 330, debt: 0 });
  // Sleeping exactly what was left to sleep.
  mockSleep = [full, nap, row('2027-01-01T01:30', '2027-01-01T07:10', 330)];
  expect(needAfter('2027-01-01', profile)).toMatchObject({ need: 420, debt: 0 });
  // The same short night without a nap is a debt.
  mockSleep = [full, row('2027-01-01T01:30', '2027-01-01T07:10', 330)];
  expect(needAfter('2027-01-01', profile)).toMatchObject({ need: 438, debt: 54 });
});

it('counts going back to sleep as last night, and nothing twice', () => {
  mockSleep = [row('2027-01-01T01:40', '2027-01-01T06:00', 240), row('2027-01-01T07:00', '2027-01-01T08:10', 60, 0), row('2027-01-01T13:00', '2027-01-01T13:30', 25, 0), row('2027-01-01T17:00', '2027-01-01T17:40', 35, 0)];
  expect(nightOf('2027-01-01')?.asleep).toBe(300);
  expect(needAfter('2027-01-01', profile).naps).toMatchObject({ minutes: 60, credit: 60 });
});
