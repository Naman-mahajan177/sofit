import { clamp, line, round } from '@/lib/stats';
import type { Sex } from '@/store/settings';

export type AgeInputs = {
  age: number;
  sex: Sex;
  vo2max: number | null;
  /** Awake resting heart rate, which is what the studies behind it measured. */
  rhr: number | null;
  sleepHours: number | null;
  stepsPerDay: number | null;
  /** Google's zone minutes, where a hard minute counts twice, as in the health guidelines. */
  activeMinPerWeek: number | null;
  bmi: number | null;
};

export type AgeFactorKey = 'vo2max' | 'rhr' | 'sleepHours' | 'activity' | 'bmi';

export type AgeFactor = {
  key: AgeFactorKey;
  label: string;
  value: number;
  unit: string;
  target: string;
  /** Years added (+) or removed (−) from the real age. */
  years: number;
  status: 'good' | 'neutral' | 'poor';
};

export type AgeResult = {
  chronological: number;
  /** Null until every factor is there. Fewer factors would be a different measurement. */
  bioAge: number | null;
  offset: number | null;
  factors: AgeFactor[];
};

/**
 * Years that a difference in risk is worth, as the risk of dying doubles about every eight years in later life. At 21 that
 * is only a common scale for weighing the factors against each other, so this is not a biological age.
 */
const yearsFor = (relativeRisk: number) => Math.log(relativeRisk) / (Math.LN2 / 8);

export const AGE_NORMS = {
  vo2Expected: (age: number, sex: Sex) => (sex === 'female' ? 38 - 0.28 * (age - 25) : 45 - 0.33 * (age - 25)),
  rhrExpected: (sex: Sex) => (sex === 'female' ? 65 : 62),
  /** Kodama 2009: 13% less risk for each 3.5 ml/kg/min. */
  vo2PerUnit: yearsFor(1 / 0.87) / 3.5,
  /** Zhang 2016: 9% more risk for each 10 beats. */
  rhrPerBeat: yearsFor(1.09) / 10,
  stepsTarget: 8000,
  activeTarget: 150,
};

const known = (v: number | null): v is number => v != null && Number.isFinite(v) && v >= 0;

export function computeFitnessAge(i: AgeInputs): AgeResult {
  const factors: AgeFactor[] = [];
  const add = (f: Omit<AgeFactor, 'status'>) =>
    factors.push({ ...f, years: round(f.years, 2)!, status: f.years <= -0.25 ? 'good' : f.years >= 0.25 ? 'poor' : 'neutral' });

  if (known(i.vo2max) && i.vo2max > 0) {
    const expected = AGE_NORMS.vo2Expected(i.age, i.sex);
    add({ key: 'vo2max', label: 'VO₂ max', value: round(i.vo2max, 1)!, unit: 'ml/kg/min', target: `> ${Math.round(expected)}`, years: clamp((expected - i.vo2max) * AGE_NORMS.vo2PerUnit, -5, 5) });
  }
  if (known(i.rhr) && i.rhr > 0) {
    const expected = AGE_NORMS.rhrExpected(i.sex);
    add({ key: 'rhr', label: 'Resting heart rate', value: Math.round(i.rhr), unit: 'bpm', target: `< ${expected}`, years: clamp((i.rhr - expected) * AGE_NORMS.rhrPerBeat, -1.5, 1.5) });
  }
  if (known(i.sleepHours)) {
    add({ key: 'sleepHours', label: 'Hours of sleep', value: round(i.sleepHours, 1)!, unit: 'h', target: '7–9', years: line(i.sleepHours, [[5, 2], [6, 1], [7, 0], [7.5, -0.5], [8.5, -0.5], [9.5, 0], [11, 1]]) });
  }
  if (known(i.stepsPerDay) && known(i.activeMinPerWeek)) {
    const steps = clamp((AGE_NORMS.stepsTarget - i.stepsPerDay) / 4000, -1, 1);
    const active = line(i.activeMinPerWeek, [[0, 1], [AGE_NORMS.activeTarget, 0], [300, -0.75], [600, -1.25]]);
    // Moving more is a large part of what makes VO2 max go up, so it counts half here.
    add({ key: 'activity', label: 'Steps and exercise', value: Math.round(i.stepsPerDay), unit: 'steps a day', target: `> ${AGE_NORMS.stepsTarget.toLocaleString()}`, years: 0.5 * clamp(steps + active, -2, 2) });
  }
  if (known(i.bmi) && i.bmi > 0) {
    add({ key: 'bmi', label: 'BMI', value: round(i.bmi, 1)!, unit: '', target: '18.5–27', years: line(i.bmi, [[17, 1], [18.5, 0], [20, -0.3], [25, -0.3], [27, 0], [30, 0.9], [35, 2]]) });
  }

  const cap = Math.min(10, i.age / 4);
  const complete = factors.length === 5 && Number.isFinite(i.age) && i.age > 0;
  const offset = complete ? round(clamp(factors.reduce((sum, f) => sum + f.years, 0), -cap, cap), 1)! : null;
  return { chronological: i.age, bioAge: offset == null ? null : round(i.age + offset, 1)!, offset, factors };
}

/** Nights with the band before any of this is shown. */
export const AGE_MIN_NIGHTS = 7;

/** Only the band, worn overnight, produces these. Phone step counts don't make a day count. */
export function bandNights(rows: { hrv: number | null; resp: number | null; spo2: number | null }[]): number {
  return rows.filter((r) => r.hrv != null || r.resp != null || r.spo2 != null).length;
}
