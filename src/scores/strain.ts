import { ageFrom } from '@/lib/date';
import { clamp, ramp } from '@/lib/stats';
import type { Profile, Sex } from '@/store/settings';

/** Tanaka-style estimate: 208 − 0.7 × age. */
export function maxHeartRate(age: number): number {
  return Math.round(208 - 0.7 * age);
}

/** The user's own measured max when they have entered one, otherwise the age estimate. */
export function effectiveMaxHr(profile: Pick<Profile, 'birthDate' | 'maxHr'>): number {
  return profile.maxHr ?? maxHeartRate(ageFrom(profile.birthDate));
}

// Strain = 21 · (1 − e^(−TRIMP / K)). K is tuned so an easy day lands around 4–7,
// a 45-minute hard run around 12, and only very long hard days approach 21.
const STRAIN_K = 150;

/** Zone lower bounds as a fraction of max HR (zones 1–5). */
const ZONE_BOUNDS = [0.5, 0.6, 0.7, 0.8, 0.9];

export function strainFromTrimp(trimp: number): number {
  return Math.round(21 * (1 - Math.exp(-Math.max(0, trimp) / STRAIN_K)) * 10) / 10;
}

const COEFFICIENTS: Record<Sex, [number, number]> = { male: [0.64, 1.92], female: [0.86, 1.67] };

/**
 * Banister's load for one minute at a share of the heart-rate reserve. It fades in between 20 and 40% of the reserve, so
 * sitting with a coffee adds next to nothing and no single beat makes the difference.
 */
function loadAt(reserve: number, sex: Sex): number {
  const [a, b] = COEFFICIENTS[sex];
  return ramp(reserve, 0.2, 0.4) * reserve * a * Math.exp(b * reserve);
}

const reserveOf = (bpm: number, restingHr: number, maxHr: number) => clamp((bpm - restingHr) / Math.max(1, maxHr - restingHr), 0, 1);

/** Banister TRIMP over one-minute heart-rate samples, and the minutes in each zone. */
export function trimpFromMinutes(bpms: number[], restingHr: number, maxHr: number, sex: Sex) {
  const zoneMinutes = [0, 0, 0, 0, 0];
  let trimp = 0;
  for (const bpm of bpms) {
    trimp += loadAt(reserveOf(bpm, restingHr, maxHr), sex);
    const zone = ZONE_BOUNDS.filter((z) => bpm / maxHr >= z).length - 1;
    if (zone >= 0) zoneMinutes[zone]++;
  }
  return { trimp, zoneMinutes };
}

/** Minutes in Google's moderate, vigorous and peak zones. */
export type GoogleZones = [number, number, number];

/** Google gives two credits for a vigorous or peak minute. Null when it sent nothing, which is not the same as zero. */
export function googleZones(d: { azm_fat: number | null; azm_cardio: number | null; azm_peak: number | null } | null): GoogleZones | null {
  if (!d || (d.azm_fat == null && d.azm_cardio == null && d.azm_peak == null)) return null;
  return [d.azm_fat ?? 0, (d.azm_cardio ?? 0) / 2, (d.azm_peak ?? 0) / 2];
}

/** Where Google's zones start, as a share of the reserve. */
const GOOGLE_BOUNDS = [0.4, 0.6, 0.85];

/** What Google goes by: 220 minus age, and that day's own resting heart rate. */
export type GoogleBasis = { restingHr: number; age: number };

/**
 * The least load those minutes can have been: each one counts at the heart rate where Google's zone starts, measured on
 * our own scale. The two differ in both resting and maximum heart rate, so the zone's share can't be used as it is.
 */
export function zoneLoad(zones: GoogleZones, google: GoogleBasis, ours: { restingHr: number; maxHr: number; sex: Sex }): number {
  return zones.reduce((sum, minutes, i) => {
    const bpm = google.restingHr + GOOGLE_BOUNDS[i] * (220 - google.age - google.restingHr);
    return sum + minutes * loadAt(reserveOf(bpm, ours.restingHr, ours.maxHr), ours.sex);
  }, 0);
}

/**
 * Zone minutes the day's heart rate can't account for. The comparison uses Google's own zone limits. They can't be more than the minutes that are missing, and a
 * day that is all but complete is left as it was measured.
 */
export function unmatchedZones(zones: GoogleZones, bpms: number[], missing: number, google: GoogleBasis): GoogleZones {
  const seen = [0, 0, 0];
  for (const bpm of bpms) {
    const zone = GOOGLE_BOUNDS.filter((z) => reserveOf(bpm, google.restingHr, 220 - google.age) >= z).length - 1;
    if (zone >= 0) seen[zone]++;
  }
  const left = zones.map((m, i) => Math.max(0, m - seen[i]));
  const total = left.reduce((a, b) => a + b, 0);
  const share = total > 0 ? Math.min(1, Math.max(0, missing) / total) * ramp(missing, 60, 180) : 0;
  return left.map((m) => m * share) as GoogleZones;
}
