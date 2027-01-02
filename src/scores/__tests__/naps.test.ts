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
import { napsBefore, needAfter, nightOf } from '../compute';

const row = (start: string, end: string, asleep: number, is_main = 1) =>
  ({ id: start, date: end.slice(0, 10), start: new Date(start).toISOString(), end: new Date(end).toISOString(), is_main, minutes_asleep: asleep }) as SleepRow;
const profile = { sleepBaselineMin: 420 } as Profile;

it('takes a nap off tonight, and does not call the shorter night after it a debt', () => {
  const full = row('2026-12-31T00:00', '2026-12-31T07:20', 420);
  const nap = row('2026-12-31T14:00', '2026-12-31T15:40', 90, 0);
  mockSleep = [full];
  expect(needAfter('2026-12-31', profile).need).toBe(420);
  mockSleep = [full, nap];
  expect(needAfter('2026-12-31', profile)).toMatchObject({ need: 360, debt: 0 });
  // Sleeping exactly what was left to sleep.
  mockSleep = [full, nap, row('2027-01-01T01:00', '2027-01-01T07:10', 360)];
  expect(needAfter('2027-01-01', profile)).toMatchObject({ need: 420, debt: 0 });
  // The same short night without a nap is missed sleep.
  mockSleep = [full, row('2027-01-01T01:00', '2027-01-01T07:10', 360)];
  expect(needAfter('2027-01-01', profile)).toMatchObject({ need: 432, debt: 60 });
});

it('counts going back to sleep as last night, and nothing twice', () => {
  mockSleep = [row('2027-01-01T01:40', '2027-01-01T06:00', 240), row('2027-01-01T07:00', '2027-01-01T08:10', 60, 0), row('2027-01-01T13:00', '2027-01-01T13:30', 25, 0), row('2027-01-01T17:00', '2027-01-01T17:40', 35, 0)];
  expect(nightOf('2027-01-01')).toMatchObject({ asleep: 300, counted: 300 });
  expect(needAfter('2027-01-01', profile).naps).toMatchObject({ minutes: 60, credit: 45 });
});

it('splits sleep after a long break between the night and the next one’s naps', () => {
  const at = (gap: number) => {
    const back = new Date('2027-01-01T04:00').getTime() + gap * 60_000;
    mockSleep = [row('2027-01-01T00:00', '2027-01-01T04:00', 235), { ...row('2027-01-01T04:00', '2027-01-01T08:00', 205, 0), id: 'b', start: new Date(back).toISOString(), end: new Date(back + 210 * 60_000).toISOString() }];
    const n = nightOf('2027-01-01')!;
    return { asleep: n.asleep, counted: Math.round(n.counted!), later: Math.round(n.later), list: napsBefore('2027-01-02').list.length, credit: napsBefore('2027-01-02').credit };
  };
  expect(at(85)).toEqual({ asleep: 440, counted: 397, later: 43, list: 0, credit: 36 });
  expect(at(95)).toEqual({ asleep: 440, counted: 380, later: 60, list: 0, credit: 45 });
  // Mostly a nap by now: listed as one, but the part that counted for the night isn't taken off tonight as well.
  expect(at(150)).toEqual({ asleep: 235, counted: 286, later: 154, list: 1, credit: 75 });
});
