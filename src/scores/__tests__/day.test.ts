import { beforeEach, expect, it, jest } from '@jest/globals';

import type { DailyRow, ScoreRow, SleepRow } from '@/db/types';
import type { Profile } from '@/store/settings';
import { addDays, parseIsoDate, today } from '@/lib/date';

/** The whole way from stored readings to the verdict, with a small store in place of the database. */
const mockDb = { daily: new Map<string, Partial<DailyRow>>(), sleep: [] as SleepRow[], scores: new Map<string, ScoreRow>(), hr: [] as { ts: number; bpm: number }[], kv: new Map<string, unknown>(), feel: new Map<string, number>() };
jest.mock('@/db/repo', () => ({
  getDaily: (d: string) => mockDb.daily.get(d) ?? null,
  getDailyRange: (a: string, b: string) => [...mockDb.daily].filter(([d]) => d >= a && d <= b).sort(([x], [y]) => x.localeCompare(y)).map(([date, v]) => ({ rhr: null, hrv: null, resp: null, spo2: null, steps: null, vo2max: null, azm_fat: null, azm_cardio: null, azm_peak: null, night_hrv: null, night_hr: null, temp_nightly: null, ...v, date })),
  getHrMinutes: (a: number, b: number) => mockDb.hr.filter((m) => m.ts >= a && m.ts < b),
  getMainSleep: (d: string) => mockDb.sleep.find((s) => s.date === d && s.is_main) ?? null,
  getSleepRange: (a: string, b: string) => mockDb.sleep.filter((s) => s.date >= a && s.date <= b),
  getScore: (d: string) => mockDb.scores.get(d) ?? null,
  latestDailyValue: () => null,
  upsertScore: (s: ScoreRow) => mockDb.scores.set(s.date, s),
  getCheckIn: (d: string) => (mockDb.feel.has(d) ? { date: d, feel: mockDb.feel.get(d) } : null),
  saveCheckIn: (d: string, n: number) => mockDb.feel.set(d, n),
  kvGet: (k: string, d: unknown) => mockDb.kv.get(k) ?? d,
  kvSet: (k: string, v: unknown) => mockDb.kv.set(k, v),
}));
jest.mock('@/store/settings', () => ({}));

/* eslint-disable import/first */
import { answerMorning, getMorning, verdict } from '@/lib/morning';
import { getAgeSummary, parseDetails, recomputeScores } from '../compute';

const profile = { birthDate: '1999-01-01', sex: 'male', heightCm: 180, weightKg: 76, sleepBaselineMin: 420, maxHr: 193 } as Profile;
const day = addDays(today(), -1);
const at = (date: string, min: number) => parseIsoDate(date).getTime() / 1000 + min * 60;
const wear = (date: string, from: number, bpms: number[]) => bpms.forEach((bpm, i) => mockDb.hr.push({ ts: at(date, from + i), bpm }));
const night = (date: string, asleep: number) =>
  mockDb.sleep.push({ id: date, date, start: new Date(at(date, 30) * 1000).toISOString(), end: new Date(at(date, 30 + asleep + 20) * 1000).toISOString(), is_main: 1, minutes_asleep: asleep, minutes_in_period: asleep + 20, stages_json: null } as SleepRow);
const score = (date = day) => (recomputeScores(date, date, profile), mockDb.scores.get(date)!);

beforeEach(() => {
  mockDb.daily.clear(); mockDb.scores.clear(); mockDb.kv.clear(); mockDb.feel.clear();
  mockDb.sleep = []; mockDb.hr = [];
});

it('has no strain for a day known only from the phone’s steps', () => {
  mockDb.daily.set(day, { steps: 10_000 });
  expect(score().strain).toBeNull();
  wear(day, 600, [75]);
  expect(score().strain).toBeNull();
});

it('never loses work to quiet minutes that arrive later', () => {
  mockDb.daily.set(day, { rhr: 60, azm_fat: 20, azm_cardio: 20, azm_peak: 10 });
  const first = score().strain!;
  expect(first).toBeGreaterThan(4);
  const seen = [360, 360].map((n, k) => (wear(day, 720 + k * 360, Array(n).fill(70)), score().strain!));
  expect(seen).toEqual([first, first]);
});

it('adds the unmeasured half of a workout, and says what is missing', () => {
  mockDb.daily.set(day, { rhr: 60, azm_fat: 0, azm_cardio: 120, azm_peak: 0 });
  wear(day, 600, Array(30).fill(165));
  const s = score();
  expect(s.strain!).toBeGreaterThan(10);
  expect(parseDetails(s.details_json).strain).toMatchObject({ source: 'heart-rate', minutes: 30, of: 1440 });
});

const weeks = (n: number) => {
  for (let i = 1; i <= n; i++) {
    const d = addDays(day, -i);
    mockDb.daily.set(d, { hrv: 60, rhr: 60, resp: 13, temp_nightly: 34 });
    night(d, 420);
  }
};

it('puts a reported illness and a warning sign above a good score', () => {
  weeks(7);
  mockDb.daily.set(day, { hrv: 75, rhr: 60, resp: 16, temp_nightly: 35.5 });
  night(day, 400);
  expect(score().recovery!).toBeGreaterThanOrEqual(67);
  answerMorning(day, 3, false);
  expect(verdict(day)).toBe('caution');
  answerMorning(day, 3, true);
  expect(verdict(day)).toBe('ill');
});

it('keeps the first answer of a morning for later, whatever is changed afterwards', () => {
  weeks(8);
  mockDb.daily.set(day, { hrv: 75, rhr: 56, resp: 12, temp_nightly: 34 });
  night(day, 420);
  const s = score();
  answerMorning(day, 4, false);
  answerMorning(day, 1, false);
  expect(getMorning(day)).toMatchObject({ feel: 4, recovery: s.recovery, steady: true, advice: 'as-planned', asleep: 420, need: 420 });
  expect(verdict(day)).toBe('easy');
});

it('takes a skipped rating as unknown, and never as an ordinary day', () => {
  weeks(8);
  mockDb.daily.set(day, { hrv: 75, rhr: 56, resp: 12, temp_nightly: 34 });
  night(day, 420);
  score();
  answerMorning(day, null);
  expect(verdict(day)).toBe('go-by-feel');
  // Rated after seeing the scores: it counts for today's advice, but not as a blind answer.
  answerMorning(day, 5);
  expect(verdict(day)).toBe('as-planned');
  expect(getMorning(day)).toMatchObject({ feel: null, advice: 'go-by-feel' });
});

it('does not reassure after too few nights or a short one', () => {
  weeks(4);
  mockDb.daily.set(day, { hrv: 75, rhr: 56, resp: 12, temp_nightly: 34 });
  night(day, 420);
  score();
  mockDb.feel.set(day, 4);
  expect(verdict(day)).toBe('go-by-feel');
  weeks(8);
  mockDb.sleep = mockDb.sleep.filter((x) => x.date !== day);
  night(day, 313);
  expect(score().recovery!).toBeGreaterThanOrEqual(67);
  expect(verdict(day)).toBe('mixed');
});

it('shows the parts of fitness age but no number without VO2 max', () => {
  weeks(8);
  for (const [d, v] of mockDb.daily) mockDb.daily.set(d, { ...v, steps: 8000, azm_fat: 20 });
  const a = getAgeSummary(profile);
  expect(a).toMatchObject({ ready: true, offset: null, bioAge: null });
  expect(a.factors.length).toBe(4);
});
