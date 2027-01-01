import { describe, expect, it } from '@jest/globals';

import { baselineOf } from '@/lib/stats';

import { bandNights, computeBioAge, paceOfAging } from '../age';
import { computeRecovery } from '../recovery';
import { nightLevel } from '../night';
import { isLateNap, napCredit, napsBetween, nightPieces, pickNight } from '../naps';
import { temperatureShift } from '../temperature';
import { fallAsleepMinutes, sleepConsistency, sleepDebt, sleepNeed, sleepPerformance } from '../sleep';
import { estimateTrimpFromDaily, maxHeartRate, strainFromTrimp, trimpFromMinutes } from '../strain';

describe('strain', () => {
  it('estimates max heart rate from age', () => {
    expect(maxHeartRate(30)).toBe(187);
  });

  it('maps TRIMP onto the 0–21 scale', () => {
    expect(strainFromTrimp(0)).toBe(0);
    expect(strainFromTrimp(150)).toBe(13.3);
    expect(strainFromTrimp(10_000)).toBe(21);
  });

  it('ignores minutes below 50% of max HR and buckets the rest into zones', () => {
    const { trimp, zoneMinutes } = trimpFromMinutes([80, 100, 170], 60, 187, 'male');
    expect(trimp).toBeCloseTo(3.2932, 3);
    expect(zoneMinutes).toEqual([1, 0, 0, 0, 1]);
  });

  it('weights female TRIMP with the female coefficients', () => {
    const male = trimpFromMinutes([150], 60, 187, 'male').trimp;
    const female = trimpFromMinutes([150], 60, 187, 'female').trimp;
    expect(female).not.toBeCloseTo(male, 3);
  });

  it('estimates TRIMP from zone minutes and steps', () => {
    expect(estimateTrimpFromDaily({ steps: 10_000, azm_fat: 20, azm_cardio: 20, azm_peak: 0 })).toBe(47);
  });
});

describe('sleep', () => {
  it('weights recent shortfalls most', () => {
    expect(sleepDebt(450, [390, 450, 300])).toBe(51);
    expect(sleepDebt(450, [null, null, null])).toBe(0);
  });

  it('raises need after hard days and with debt', () => {
    expect(sleepNeed({ baselineMin: 450, dayStrain: 14, debtMin: 51 })).toBe(485);
    expect(sleepNeed({ baselineMin: 450, dayStrain: 5, debtMin: 0 })).toBe(450);
    expect(sleepNeed({ baselineMin: 450, dayStrain: null, debtMin: 0, napMin: 30 })).toBe(420);
  });

  it('caps performance at 100%', () => {
    expect(sleepPerformance(400, 480)).toBe(83);
    expect(sleepPerformance(500, 480)).toBe(100);
    expect(sleepPerformance(null, 480)).toBeNull();
  });

  const night = (bedH: number, wakeH: number, day: number) => ({
    start: new Date(2026, 0, day, bedH, 0).toISOString(),
    end: new Date(2026, 0, day + 1, wakeH, 0).toISOString(),
  });

  it('scores identical schedules at 100 and an hour of spread around 46', () => {
    expect(sleepConsistency([night(23, 7, 1), night(23, 7, 2), night(23, 7, 3)])).toBe(100);
    expect(sleepConsistency([night(22, 6, 1), night(0, 8, 2), night(23, 7, 3)])).toBe(46);
  });

  it('treats bedtimes either side of midnight as close together', () => {
    const nights = [
      { start: new Date(2026, 0, 1, 23, 50).toISOString(), end: new Date(2026, 0, 2, 7, 0).toISOString() },
      { start: new Date(2026, 0, 3, 0, 10).toISOString(), end: new Date(2026, 0, 3, 7, 0).toISOString() },
      { start: new Date(2026, 0, 4, 0, 0).toISOString(), end: new Date(2026, 0, 4, 7, 0).toISOString() },
    ];
    expect(sleepConsistency(nights)).toBe(100);
  });

  it('needs at least three nights', () => {
    expect(sleepConsistency([night(23, 7, 1), night(23, 7, 2)])).toBeNull();
  });
});

describe('recovery', () => {
  // ln-mean of HRV is ln(50), RHR mean 60, breathing mean 15: today's values sit exactly on baseline.
  const baseline = {
    hrv: [40, 62.5, 40, 62.5],
    rhr: [55, 65, 55, 65],
    resp: [14, 16, 14, 16],
  };
  const onBaseline = { hrv: 50, rhr: 60, resp: 15, tempDev: 0, sleepPerf: 85 };

  it('puts an on-baseline day at about 62%', () => {
    expect(computeRecovery(onBaseline, baseline).score).toBe(62);
  });

  it('rises with HRV and falls with resting HR', () => {
    const base = computeRecovery(onBaseline, baseline).score!;
    expect(computeRecovery({ ...onBaseline, hrv: 65 }, baseline).score!).toBeGreaterThan(base);
    expect(computeRecovery({ ...onBaseline, rhr: 68 }, baseline).score!).toBeLessThan(base);
  });

  it('counts a warmer night only when the heart or breathing is up too, and never a cold one', () => {
    const base = computeRecovery(onBaseline, baseline).score!;
    expect(computeRecovery({ ...onBaseline, tempDev: 1.2 }, baseline).score).toBe(base);
    expect(computeRecovery({ ...onBaseline, tempDev: -2 }, baseline).score).toBe(base);
    const racing = { ...onBaseline, rhr: 66 };
    expect(computeRecovery({ ...racing, tempDev: 1.2 }, baseline).score!).toBeLessThan(computeRecovery(racing, baseline).score!);
    expect(computeRecovery({ ...racing, tempDev: -2 }, baseline).score).toBe(computeRecovery(racing, baseline).score);
  });

  it('gets used to a colder or warmer place within a few nights', () => {
    expect(temperatureShift(34, [34.1, 33.9])).toBeNull();
    const pune = [34, 34.1, 33.9, 34, 34.1, 34, 33.9];
    expect(temperatureShift(33, pune)).toBeCloseTo(-1);
    expect(temperatureShift(33, [...pune, 33, 33.1, 32.9, 33])).toBeCloseTo(0, 0);
  });

  it('waits for four nights of HRV before scoring', () => {
    const result = computeRecovery(onBaseline, { ...baseline, hrv: [50, 52, 48] });
    expect(result.score).toBeNull();
    expect(result.details.baselineDays).toBe(3);
  });

  it('stays within 1–99', () => {
    const bad = computeRecovery({ hrv: 10, rhr: 90, resp: 22, tempDev: 3, sleepPerf: 20 }, baseline).score!;
    const good = computeRecovery({ hrv: 200, rhr: 40, resp: 10, tempDev: 0, sleepPerf: 100 }, baseline).score!;
    expect(bad).toBeGreaterThanOrEqual(1);
    expect(good).toBeLessThanOrEqual(99);
  });
});

describe('the night’s own levels', () => {
  const t0 = new Date('2027-01-01T01:00').getTime() / 1000;
  const iso = (min: number) => new Date((t0 + min * 60) * 1000).toISOString();
  const night = (light: number, deep: number, rem: number) => {
    const stages = [['LIGHT', 0, light], ['DEEP', light, light + deep], ['REM', light + deep, light + deep + rem]].map(([type, a, b]) => ({ type: type as 'LIGHT', start: iso(a as number), end: iso(b as number) }));
    const value = (m: number) => (m < light ? 70 : m < light + deep ? 55 : 25);
    return { stages, samples: Array.from({ length: (light + deep + rem) / 5 }, (_, i) => ({ ts: t0 + i * 300 + 150, value: value(i * 5) })) };
  };

  it('does not change because there was more REM sleep', () => {
    const a = night(200, 90, 40);
    const b = night(200, 90, 140);
    expect(nightLevel(a.samples, a.stages, 3, true)).toBe(nightLevel(b.samples, b.stages, 3, true));
  });

  it('stays empty without deep sleep, and ignores a wild reading', () => {
    const none = night(200, 0, 60);
    expect(nightLevel(none.samples, none.stages, 3, true)).toBeNull();
    const a = night(200, 90, 40);
    const wild = a.samples.map((s, i) => (i === 3 ? { ...s, value: 400 } : s));
    expect(nightLevel(wild, a.stages, 3, true)).toBe(nightLevel(a.samples, a.stages, 3, true));
  });
});

describe('recovery in the first weeks', () => {
  it('does not swing to an extreme because four nights happened to be alike', () => {
    const alike = { hrv: [55, 56, 55, 56], rhr: [60, 60, 61, 60], resp: [13, 13, 13, 13.1] };
    const night = { hrv: 51, rhr: 62, resp: 13.3, tempDev: null, sleepPerf: 85 };
    const score = computeRecovery(night, alike).score!;
    expect(score).toBeGreaterThan(38);
    expect(score).toBeLessThan(60);
  });

  it('trusts the user’s own spread once there is enough of it', () => {
    const steady = Array.from({ length: 30 }, (_, i) => 55 + (i % 2));
    const few = computeRecovery({ hrv: 48, rhr: null, resp: null, tempDev: null, sleepPerf: null }, { hrv: steady.slice(0, 4), rhr: [], resp: [] }).score!;
    const many = computeRecovery({ hrv: 48, rhr: null, resp: null, tempDev: null, sleepPerf: null }, { hrv: steady, rhr: [], resp: [] }).score!;
    expect(many).toBeLessThan(few);
  });
});

describe('bio age', () => {
  const empty = {
    age: 30,
    sex: 'male' as const,
    vo2max: null,
    rhr: null,
    hrv: null,
    sleepHours: null,
    sleepConsistency: null,
    stepsPerDay: null,
    moderateMinPerWeek: null,
    vigorousMinPerWeek: null,
    bmi: null,
  };

  it('equals chronological age with no data', () => {
    const r = computeBioAge(empty);
    expect(r.bioAge).toBe(30);
    expect(r.factors).toHaveLength(0);
  });

  it('takes 4.5 years off for VO2 max 10 above the age norm', () => {
    // Male norm at 30 is 45 − 0.33 × 5 = 43.35.
    const r = computeBioAge({ ...empty, vo2max: 53.35 });
    expect(r.factors[0].years).toBe(-4.5);
    expect(r.bioAge).toBe(25.5);
  });

  it('accepts hard exercise instead of moderate, and the other way round', () => {
    const years = (moderateMinPerWeek: number, vigorousMinPerWeek: number) => computeBioAge({ ...empty, moderateMinPerWeek, vigorousMinPerWeek }).factors.map((f) => f.years);
    expect(Math.max(...years(0, 80))).toBeLessThanOrEqual(0);
    expect(Math.max(...years(160, 0))).toBeLessThanOrEqual(0);
    expect(years(0, 0)).toEqual([1, 1]);
  });

  it('clamps the total offset to ±10 years', () => {
    const r = computeBioAge({
      ...empty,
      vo2max: 15,
      rhr: 95,
      hrv: 10,
      sleepHours: 4,
      sleepConsistency: 10,
      stepsPerDay: 500,
      moderateMinPerWeek: 0,
      vigorousMinPerWeek: 0,
      bmi: 38,
    });
    expect(r.offset).toBe(10);
    expect(r.bioAge).toBe(40);
  });

  it('rewards a fit profile', () => {
    const r = computeBioAge({
      ...empty,
      vo2max: 52,
      rhr: 50,
      hrv: 75,
      sleepHours: 7.8,
      sleepConsistency: 90,
      stepsPerDay: 12_000,
      moderateMinPerWeek: 300,
      vigorousMinPerWeek: 120,
      bmi: 22.5,
    });
    expect(r.bioAge).toBeLessThan(25);
    expect(r.factors.every((f) => f.status === 'good')).toBe(true);
  });

  it('computes pace of aging from the change in offset', () => {
    expect(paceOfAging(0, 0)).toBe(1);
    expect(paceOfAging(-1, -0.5)).toBe(0.1);
    expect(paceOfAging(5, -5)).toBe(3);
  });
});

describe('first week with the band', () => {
  const empty = { hrv: null, resp: null, spo2: null };

  it('does not count days that only have phone steps', () => {
    expect(bandNights([{ ...empty, hrv: 56 }, { ...empty, spo2: 96 }, empty, empty])).toBe(2);
  });

  it('holds back averages until there are four days behind them', () => {
    expect(baselineOf([74, 74, null])).toBeNull();
    expect(baselineOf([70, 72, null, 74, 76])).toEqual({ avg: 73, n: 4 });
  });

  it('can wait for more nights before scoring consistency', () => {
    const nights = [1, 2, 3].map((d) => ({ start: new Date(2027, 0, d, 1).toISOString(), end: new Date(2027, 0, d, 8).toISOString() }));
    expect(sleepConsistency(nights)).toBe(100);
    expect(sleepConsistency(nights, 4)).toBeNull();
  });

  it('owes about 70 minutes after his 5 h 32 m night', () => {
    expect(sleepDebt(450, [332, 450, 520])).toBe(71);
  });
});

describe('naps', () => {
  const s = (id: string, start: string, end: string, asleep: number, is_main = 0) => ({ id, start: new Date(`2027-01-${start}`).toISOString(), end: new Date(`2027-01-${end}`).toISOString(), minutes_asleep: asleep, is_main });
  const night = s('n', '01T01:40', '01T06:00', 240, 1);

  it('adds sleep after a short wake-up to the night, piece by piece', () => {
    const back = s('b', '01T07:00', '01T08:00', 55);
    const again = s('c', '01T09:10', '01T09:40', 25);
    const nap = s('d', '01T14:00', '01T15:00', 50);
    expect(nightPieces(night, [nap, again, back, night]).map((p) => p.id)).toEqual(['n', 'b', 'c']);
  });

  it('adds up several naps, ignores a second record of the same one, and stays between the nights', () => {
    const list = [s('a', '01T13:00', '01T13:30', 25), s('b', '01T17:00', '01T18:00', 50), s('b2', '01T17:05', '01T17:50', 40), night];
    const naps = napsBetween(list, new Date(night.end).getTime(), new Date('2027-01-02T00:30').getTime());
    expect(naps.map((n) => n.id)).toEqual(['a', 'b']);
  });

  it('counts 90 minutes a day in full and half of the rest', () => {
    expect([0, 25, 90, 180].map(napCredit)).toEqual([0, 25, 90, 135]);
  });

  it('never takes a nap for the night', () => {
    expect(pickNight([s('a', '01T14:00', '01T15:30', 80, 1)])).toBeNull();
    expect(pickNight([s('a', '01T14:00', '01T15:30', 80, 1), night])?.id).toBe('n');
    expect(pickNight([s('a', '01T09:00', '01T14:00', 280)])?.id).toBe('a');
  });

  it('knows a nap that ends close to bedtime, across midnight', () => {
    expect(isLateNap(18 * 60, 30)).toBe(true);
    expect(isLateNap(15 * 60, 30)).toBe(false);
  });
});

describe('time to fall asleep', () => {
  const start = '2027-01-01T01:40:00.000Z';
  const stage = (type: 'AWAKE' | 'LIGHT', from: string, to: string) => ({ type, start: `2027-01-01T${from}:00.000Z`, end: `2027-01-01T${to}:00.000Z` });

  it('measures the opening awake block when Google reports 0', () => {
    expect(fallAsleepMinutes(start, [stage('LIGHT', '01:46', '02:10'), stage('AWAKE', '01:40', '01:46')], 0)).toBe(6);
  });

  it('keeps a real reported value and copes without stages', () => {
    expect(fallAsleepMinutes(start, [], 12)).toBe(12);
    expect(fallAsleepMinutes(start, [], null)).toBeNull();
  });
});
