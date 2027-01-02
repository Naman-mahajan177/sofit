export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** 0 up to `a`, 1 from `b`, and a straight line between, so that nothing jumps at a limit. */
export const ramp = (x: number, a: number, b: number) => clamp((x - a) / (b - a), 0, 1);

/** Straight lines through the given points, level beyond the ends. */
export function line(x: number, points: [number, number][]): number {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = points[i - 1];
    const [c, d] = points[i];
    if (x <= c) return b + ((d - b) * (x - a)) / (c - a);
  }
  return points.at(-1)![1];
}

export function present(values: (number | null | undefined)[]): number[] {
  return values.filter((v): v is number => v != null && isFinite(v));
}

export function mean(values: (number | null | undefined)[]): number | null {
  const v = present(values);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

export function median(values: (number | null | undefined)[]): number | null {
  const v = present(values).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

export function stdDev(values: (number | null | undefined)[]): number | null {
  const v = present(values);
  if (v.length < 2) return null;
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
}

export function round(v: number | null | undefined, digits = 0): number | null {
  if (v == null || !isFinite(v)) return null;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** Standard deviation of clock times (minutes of day), unwrapped around a reference so 23:50 and 00:10 are 20 min apart. */
export function circularMinuteStdDev(minutes: number[]): number | null {
  if (minutes.length < 2) return null;
  const ref = minutes[0];
  const unwrapped = minutes.map((m) => {
    let d = m - ref;
    if (d > 720) d -= 1440;
    if (d < -720) d += 1440;
    return ref + d;
  });
  return stdDev(unwrapped);
}

export type Baseline = { avg: number; n: number };

/** Nights needed before "above or below your average" means anything. */
export const MIN_BASELINE = 4;

/** The user's own average, or null while there are too few days behind it to compare with. */
export function baselineOf(values: (number | null | undefined)[], min = MIN_BASELINE): Baseline | null {
  const v = present(values);
  return v.length >= min ? { avg: v.reduce((a, b) => a + b, 0) / v.length, n: v.length } : null;
}
