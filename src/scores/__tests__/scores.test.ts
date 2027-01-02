import { describe, expect, it } from '@jest/globals';

import { baselineOf } from '@/lib/stats';

import { advise, type AdviceInput } from '../advice';
import { type AgeInputs, bandNights, computeFitnessAge } from '../age';
import { computeRecovery, isSteady } from '../recovery';
import { nightLevel } from '../night';
import { isLateNap, napCredit, napsBetween, nightPieces, nightShares, pickNight } from '../naps';
import { temperatureShift } from '../temperature';
import { fallAsleepMinutes, payBack, sleepConsistency, sleepNeed, sleepPerformance, sleepShortfall } from '../sleep';
import { googleZones, maxHeartRate, strainFromTrimp, trimpFromMinutes, unmatchedZones, zoneLoad } from '../strain';

describe('strain', () => {
  it('estimates max heart rate from age', () => {
    expect(maxHeartRate(30)).toBe(187);
  });

  it('maps TRIMP onto the 0–21 scale', () => {
    expect(strainFromTrimp(0)).toBe(0);
    expect(strainFromTrimp(150)).toBe(13.3);
    expect(strainFromTrimp(10_000)).toBe(21);
  });

  const strain = (bpms: number[]) => strainFromTrimp(trimpFromMinutes(bpms, 60, 193, 'male').trimp);

  it('scores workouts as before and sorts minutes into zones', () => {
    expect([120, 150, 175].map((b) => strain(Array(45).fill(b)))).toEqual([3.9, 8, 12.2]);
    expect(trimpFromMinutes([80, 100, 170], 60, 187, 'male').zoneMinutes).toEqual([1, 0, 0, 0, 1]);
  });

  it('has no step where a heart rate starts to count', () => {
    const four = [95, 96, 97, 98].map((b) => trimpFromMinutes(Array(240).fill(b), 60, 193, 'male').trimp);
    for (let i = 1; i < four.length; i++) expect(four[i] - four[i - 1]).toBeLessThan(5);
  });

  it('weights female TRIMP with the female coefficients', () => {
    const male = trimpFromMinutes([150], 60, 187, 'male').trimp;
    const female = trimpFromMinutes([150], 60, 187, 'female').trimp;
    expect(female).not.toBeCloseTo(male, 3);
  });

  it('halves Google’s double credits, and knows nothing from zero', () => {
    expect(googleZones({ azm_fat: 18, azm_cardio: 4, azm_peak: 0 })).toEqual([18, 2, 0]);
    expect(googleZones({ azm_fat: null, azm_cardio: null, azm_peak: null })).toBeNull();
    expect(googleZones(null)).toBeNull();
  });

  const google = { restingHr: 60, age: 27 }; // a maximum of 193
  it('adds only the zone minutes that heart rate doesn’t cover', () => {
    const half = Array(30).fill(160);
    const left = unmatchedZones([0, 60, 0], half, 1410, google);
    expect(left).toEqual([0, 30, 0]);
    expect(strainFromTrimp(trimpFromMinutes(half, 60, 193, 'male').trimp + zoneLoad(left, google, { restingHr: 60, maxHr: 193, sex: 'male' }))).toBe(10);
  });

  it('leaves a complete day as it was measured, even when Google’s zones start elsewhere', () => {
    const day = [...Array(1380).fill(60), ...Array(60).fill(114)];
    expect(unmatchedZones([60, 0, 0], day, 0, { restingHr: 60, age: 17 })).toEqual([0, 0, 0]);
    expect(unmatchedZones([60, 0, 0], day.slice(50), 50, { restingHr: 60, age: 17 })).toEqual([0, 0, 0]);
  });

  it('never counts a zone minute as more than it can have been, whoever’s resting and maximum heart rate differ', () => {
    for (const sex of ['male', 'female'] as const)
      for (const theirs of [55, 60, 67, 74])
        for (const restingHr of [55, 60, 67, 74])
          for (const maxHr of [185, 193, 205])
            for (let b = theirs; b <= 205; b++) {
              const h = (b - theirs) / (199 - theirs);
              const z = [h >= 0.4 && h < 0.6, h >= 0.6 && h < 0.85, h >= 0.85].map(Number) as [number, number, number];
              expect(zoneLoad(z, { restingHr: theirs, age: 21 }, { restingHr, maxHr, sex })).toBeLessThanOrEqual(trimpFromMinutes([b], restingHr, maxHr, sex).trimp + 1e-9);
            }
  });

  it('keeps an hour at 116 bpm at what it was, when Google had a lower resting heart rate that day', () => {
    const ours = { restingHr: 67, maxHr: 193, sex: 'male' as const };
    const measured = strainFromTrimp(trimpFromMinutes(Array(60).fill(116), 67, 193, 'male').trimp);
    expect(strainFromTrimp(zoneLoad([60, 0, 0], { restingHr: 60, age: 21 }, ours))).toBeLessThanOrEqual(measured);
  });
});

describe('sleep', () => {
  it('adds lost sleep up over days, and lets it fade', () => {
    expect([1, 2, 5].map((n) => sleepShortfall(420, Array(n).fill(360)))).toEqual([60, 111, 223]);
    expect(sleepShortfall(420, [332])).toBe(88);
    expect(sleepShortfall(420, [360, 360, 540])).toBe(0);
  });

  it('pays nothing back on unknown nights, and starts again after a long gap', () => {
    expect(sleepShortfall(420, [300, null, null, null])).toBe(120);
    expect(sleepShortfall(420, [300, null, null, null, null])).toBeNull();
    expect(sleepShortfall(420, [180, ...Array(30).fill(null), 420])).toBe(0);
    expect(sleepShortfall(420, [null, null])).toBeNull();
  });

  it('raises need after hard days and short nights, within bounds', () => {
    expect(sleepNeed({ baselineMin: 420, dayStrain: 6, shortfallMin: 88 })).toBe(438);
    expect(sleepNeed({ baselineMin: 450, dayStrain: 14, shortfallMin: null })).toBe(468);
    expect(payBack(300)).toBe(60);
    expect(sleepNeed({ baselineMin: 300, dayStrain: null, shortfallMin: null, napMin: 75 })).toBe(300);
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

  it('never changes for skin temperature, but cautions when something else is up as well', () => {
    const run = (o: object) => computeRecovery({ ...onBaseline, ...o }, baseline);
    expect(run({ tempDev: 3 }).score).toBe(run({}).score);
    expect(run({ tempDev: 3 }).details.caution).toBeNull();
    expect(run({ rhr: 66, tempDev: 1.2 }).score).toBe(run({ rhr: 66 }).score);
    expect(run({ rhr: 66, tempDev: 1.2 }).details.caution).toBe('warm');
    expect(run({ rhr: 66, tempDev: -2 }).details.caution).toBeNull();
    expect(run({ resp: 18 }).details.caution).toBe('breathing');
  });

  it('needs more than HRV, and ignores empty entries in the history', () => {
    expect(computeRecovery({ ...onBaseline, rhr: null, resp: null }, baseline).score).toBeNull();
    const gaps = { ...baseline, hrv: [...baseline.hrv, null, 0] };
    expect(computeRecovery(onBaseline, gaps).score).toBe(62);
  });

  const same = (n: number) => ({ hrv: Array(n).fill(60), rhr: Array(n).fill(60), resp: Array(n).fill(13) });
  it('moves by a point or so for a tenth of a beat or breath, however steady the history', () => {
    for (const n of [4, 10, 30])
      for (let x = -6; x < 6; x += 0.1) {
        const at = (rhr: number, resp: number) => computeRecovery({ hrv: 60, rhr, resp, tempDev: 2, sleepPerf: 85 }, same(n)).score!;
        expect(Math.abs(at(60 + x + 0.1, 13) - at(60 + x, 13))).toBeLessThanOrEqual(1);
        expect(Math.abs(at(60, 13 + x / 4 + 0.1) - at(60, 13 + x / 4))).toBeLessThanOrEqual(2);
      }
  });

  it('knows when one night decides the verdict', () => {
    const t = { hrv: 75, rhr: 56, resp: 12, tempDev: 0, sleepPerf: 93 };
    expect(isSteady(t, same(4))).toBe(false);
    expect(isSteady(t, same(7))).toBe(true);
    expect(isSteady({ ...t, hrv: 64, rhr: 60, resp: 13, sleepPerf: 85 }, { ...same(7), hrv: [180, ...Array(6).fill(60)] })).toBe(false);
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

  it('calls the same dip less unusual for someone whose HRV always moves a lot', () => {
    const score = (hrv: number[]) => computeRecovery({ hrv: 46, rhr: 60, resp: null, tempDev: null, sleepPerf: null }, { hrv, rhr: Array(30).fill(60), resp: [] }).score!;
    const calm = Array.from({ length: 30 }, (_, i) => 55 + (i % 2));
    const lively = Array.from({ length: 30 }, (_, i) => (i % 2 ? 75 : 41));
    expect(score(lively)).toBeGreaterThan(score(calm) + 10);
  });
});

describe('what to do today', () => {
  const good: AdviceInput = { recovery: 80, slept: 1, feel: 4, ill: false, caution: false, steady: true };
  const a = (o: Partial<AdviceInput>) => advise({ ...good, ...o });

  it('puts illness first, then feeling, then warning signs', () => {
    expect(a({ ill: true })).toBe('ill');
    expect(a({ feel: 1 })).toBe('easy');
    expect(a({ feel: 1, recovery: null, slept: null })).toBe('easy');
    expect(a({ caution: true })).toBe('caution');
    expect(a({ feel: 2 })).toBe('mixed');
  });

  it('never takes silence for good news', () => {
    for (const o of [{ steady: undefined }, { steady: false }, { feel: null }, { recovery: null }, { slept: null }]) expect(a(o)).toBe('go-by-feel');
    expect(a({})).toBe('as-planned');
  });

  it('does not call a short night fine', () => {
    expect(a({ slept: 312 / 420 })).toBe('mixed');
    expect(a({ slept: 313 / 420 })).toBe('mixed');
    expect(a({ slept: 0.89 })).toBe('mixed');
    expect(a({ slept: 0.8, recovery: null })).toBe('hold-back');
  });

  it('never asks for more when anything gets worse', () => {
    const rank = { ill: 0, easy: 1, caution: 1, 'hold-back': 2, mixed: 2, 'go-by-feel': 3, 'as-planned': 4 };
    const go = (recovery: number, slept: number, feel: number) => rank[a({ recovery, slept, feel })];
    for (let r = 1; r < 99; r++)
      for (let s = 0; s < 1; s += 0.05)
        for (let f = 1; f < 5; f++) {
          expect(go(r, s, f)).toBeLessThanOrEqual(go(r + 1, s, f));
          expect(go(r, s, f)).toBeLessThanOrEqual(go(r, s + 0.05, f));
          expect(go(r, s, f)).toBeLessThanOrEqual(go(r, s, f + 1));
        }
  });
});

describe('fitness age', () => {
  const plain: AgeInputs = { age: 21, sex: 'male', vo2max: 46.32, rhr: 62, sleepHours: 7, stepsPerDay: 8000, activeMinPerWeek: 150, bmi: 27 };
  const years = (o: Partial<AgeInputs>) => computeFitnessAge({ ...plain, ...o }).offset;

  it('is the real age for someone exactly as expected', () => {
    expect(computeFitnessAge(plain)).toMatchObject({ offset: 0, bioAge: 21 });
  });

  it('has no number until every part is there, and never an invalid one', () => {
    for (const k of ['vo2max', 'rhr', 'sleepHours', 'stepsPerDay', 'activeMinPerWeek', 'bmi'] as const)
      for (const bad of [null, NaN]) expect(computeFitnessAge({ ...plain, [k]: bad })).toMatchObject({ offset: null, bioAge: null });
    expect(years({ age: NaN })).toBeNull();
  });

  it('follows the published risks', () => {
    expect(years({ vo2max: 56.32 })).toBe(-4.6);
    expect(years({ rhr: 72 })).toBe(1);
    expect(computeFitnessAge({ ...plain, sex: 'female', rhr: 65 }).factors.find((f) => f.key === 'rhr')!.years).toBe(0);
  });

  it('has no jumps and a limit that grows with age', () => {
    expect(Math.abs(years({ sleepHours: 6.98 })! - years({ sleepHours: 7 })!)).toBeLessThan(0.11);
    const fit = { vo2max: 62, rhr: 45, sleepHours: 8, stepsPerDay: 15_000, activeMinPerWeek: 700, bmi: 22 };
    expect(computeFitnessAge({ ...plain, ...fit }).offset).toBe(-5.2);
    expect(computeFitnessAge({ ...plain, ...fit, age: 45, vo2max: 60 }).offset).toBeGreaterThanOrEqual(-10);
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

  it('counts half an hour in full and the next hour and a half by half', () => {
    expect([0, 25, 30, 90, 120, 300].map(napCredit)).toEqual([0, 25, 30, 60, 75, 75]);
  });

  it('fades a piece of sleep from night to nap, without losing a minute', () => {
    const after = (gap: number) => {
      const start = new Date(night.end).getTime() + gap * 60_000;
      const piece = { ...s('p', '01T09:00', '01T12:00', 205), start: new Date(start).toISOString(), end: new Date(start + 205 * 60_000).toISOString() };
      return nightShares(night, [piece]).find((p) => p.s.id === 'p')?.share ?? 0;
    };
    expect([30, 60, 120, 180, 240].map(after)).toEqual([1, 1, 0.5, 0, 0]);
    expect(after(85) - after(95)).toBeLessThan(0.1);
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
