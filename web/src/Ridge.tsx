import { useEffect, useMemo, useRef, useState } from 'react';

import type { SleepRow, SleepStageType } from '@/db/types';
import { formatClock, formatDuration, minutesOfDay } from '@/lib/date';
import { workoutName } from '@/workouts/summary';

import type { dayLine, Moment, Workout } from './data';
import { useScrub } from './scrub';

export function useWidth<T extends Element>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const o = new ResizeObserver(([e]) => e.contentRect.width && setWidth(Math.round(e.contentRect.width)));
    o.observe(ref.current);
    return () => o.disconnect();
  }, []);
  return [ref, width];
}

export const clock = (t: number | string) => formatClock(minutesOfDay(t));
export const STAGE: Record<SleepStageType, string> = { AWAKE: 'Awake', RESTLESS: 'Restless', REM: 'REM sleep', LIGHT: 'Light sleep', DEEP: 'Deep sleep', ASLEEP: 'Asleep' };

const FLOOR = 44;

/** A smooth curve through the points that never overshoots them, so a peak is as high as the heart rate was. */
export function curve(p: [number, number][]): string {
  if (!p.length) return '';
  const slope = p.map((_, i) => {
    const a = p[i - 1];
    const b = p[i];
    const c = p[i + 1];
    if (!a || !c) return 0;
    const l = (b[1] - a[1]) / (b[0] - a[0]);
    const r = (c[1] - b[1]) / (c[0] - b[0]);
    return l * r <= 0 ? 0 : (2 * l * r) / (l + r);
  });
  return p.reduce((d, [x, y], i) => {
    if (!i) return `M${x.toFixed(1)},${y.toFixed(1)}`;
    const [x0, y0] = p[i - 1];
    const k = (x - x0) / 3;
    return `${d}C${(x0 + k).toFixed(1)},${(y0 + k * slope[i - 1]).toFixed(1)} ${(x - k).toFixed(1)},${(y - k * slope[i]).toFixed(1)} ${x.toFixed(1)},${y.toFixed(1)}`;
  }, '');
}

/** Fills holes with a straight line between their edges, and the end with its last value when `onwards`. */
function bridge(v: (number | null)[], onwards: boolean): (number | null)[] {
  const out = [...v];
  let last = -1;
  v.forEach((b, i) => {
    if (b == null) return;
    if (last >= 0) for (let k = last + 1; k < i; k++) out[k] = v[last]! + ((b - v[last]!) * (k - last)) / (i - last);
    last = i;
  });
  if (onwards && last >= 0) out.fill(v[last], last + 1);
  // The window rarely starts on a reading, and a cliff at the edge would look like one.
  const first = v.findIndex((b) => b != null);
  if (first > 0 && first <= 24) out.fill(v[first], 0, first);
  return out;
}

const soften = (v: (number | null)[]) =>
  v.map((b, i) => {
    if (b == null) return null;
    const near = [v[i - 1], b, b, v[i + 1]].filter((x): x is number => x != null);
    return near.reduce((s, x) => s + x, 0) / near.length;
  });

/** Consecutive moments for which `pick` gives the same non-null answer. */
function runs(moments: Moment[], pick: (m: Moment) => string | null): { key: string; a: number; b: number }[] {
  const out: { key: string; a: number; b: number }[] = [];
  moments.forEach((m, i) => {
    const key = pick(m);
    const last = out.at(-1);
    if (key == null) return;
    if (last && last.key === key && last.b === i - 1) last.b = i;
    else out.push({ key, a: i, b: i });
  });
  return out;
}

/** The day as hills: height is heart rate, the valley is sleep, and the peaks are workouts. Yesterday stands behind in the haze. */
export function Ridge({ line, workouts, sleeps, live }: { line: ReturnType<typeof dayLine>; workouts: Workout[]; sleeps: SleepRow[]; live: boolean }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [at, setAt] = useState<number | null>(null);
  const height = width < 700 ? 210 : 290;
  const land = 52;
  const { moments } = line;
  const has = moments.some((m) => m.bpm != null);

  const shape = useMemo(() => {
    if (!width) return null;
    const raw = moments.map((m) => m.bpm);
    const end = raw.findLastIndex((v) => v != null);
    const first = raw.findIndex((v) => v != null);
    const start = first > 24 ? first : 0;
    // Where nothing was recorded the land carries on under a dashed edge: it is a guess. That goes for the last stretch too,
    // because Google passes the band's heart rate on late.
    const mine = soften(bridge(raw, live));
    const earlier = soften(bridge(moments.map((m) => m.earlier), false));
    const top = Math.max(142, ...mine.map((v) => v ?? 0), ...earlier.map((v) => v ?? 0));
    const x = (i: number) => (i / (moments.length - 1)) * width;
    const y = (bpm: number | null) => height - land - ((Math.max(FLOOR, bpm ?? FLOOR) - FLOOR) / (top - FLOOR)) * (height - land - 62);
    const points = mine.map((v, i) => [x(i), y(v)] as [number, number]);
    // A little past the edge, so a rounded width never leaves a sliver of sky there.
    const close = (p: [number, number][]) => ` L${width + 2},${p.at(-1)![1].toFixed(1)} L${width + 2},${height} L0,${height} Z`;
    const behind = earlier.map((v, i) => [x(i), y(v) - 6] as [number, number]);
    const guess: string[] = [];
    for (let a = start, i = a; end >= 0 && i < raw.length; i++) {
      const last = i === raw.length - 1;
      if (!last && (raw[i + 1] == null) === (raw[i] == null)) continue;
      // Single missing readings are not worth showing.
      const from = raw[a] == null ? Math.max(0, a - 1) : a;
      const to = raw[a] == null ? Math.min(raw.length - 1, i + 1) : i;
      const part = points.slice(from, to + 1);
      if (raw[a] == null && i - a >= 2 && part.length > 1 && mine[to] != null) guess.push(curve(part));
      a = i + 1;
    }
    return { x, y, points, end, front: curve(points) + close(points), guess, back: earlier.some((v) => v != null) ? curve(behind) + close(behind) : null };
  }, [moments, width, height, live]);

  const asleep = runs(moments, (m) => (m.stage ? 'sleep' : null)).filter((r) => r.b - r.a > 2);
  const sessions = runs(moments, (m) => m.workout);
  const point = at == null ? null : moments[at];
  const every = width < 700 ? 6 : 3;
  const ticks = moments.map((m, i) => ({ i, d: new Date(m.ts * 1000) })).filter(({ i, d }) => d.getMinutes() === 0 && d.getHours() % every === 0 && i > 3 && i < moments.length - 4);

  // Names of workouts that are close together are stacked, so they never print over each other.
  const placed: { from: number; to: number; y: number }[] = [];
  const labels = !shape
    ? []
    : sessions.map((r) => {
        const found = workouts.find((w) => w.w.start === r.key)!;
        const text = `${workoutName(found.w)}${found.hr ? `, ${found.hr.peakHr} bpm` : ''}`;
        const half = text.length * 3.9 + 4;
        const peak = shape.points.slice(r.a, r.b + 1).reduce((p, q) => (q[1] < p[1] ? q : p));
        const x = Math.max(half + 4, Math.min(width - half - 4, peak[0]));
        const near = placed.filter((l) => l.from < x + half && l.to > x - half);
        const y = Math.max(12, Math.min(peak[1] - 28, ...near.map((l) => l.y - 20)));
        placed.push({ from: x - half, to: x + half, y });
        return { r, peak, x, y, text };
      });

  const describe = (m: Moment) => {
    const name = m.workout ? workoutName(workouts.find((w) => w.w.start === m.workout)!.w) : m.stage ? STAGE[m.stage] : null;
    return [m.bpm != null ? `${Math.round(m.bpm)} bpm` : live && moments.indexOf(m) > (shape?.end ?? 0) ? 'Not here yet' : 'No heart rate', name].filter(Boolean).join(', ');
  };
  const scrub = useScrub((clientX, box) => setAt(Math.max(0, Math.min(moments.length - 1, Math.round(((clientX - box.left) / box.width) * (moments.length - 1))))), () => setAt(null));

  return (
    <div
      ref={ref}
      className="ridge"
      style={{ height }}
      tabIndex={has ? 0 : -1}
      role="slider"
      aria-label="Heart rate over the last 24 hours. Use the arrow keys to read it."
      aria-valuemin={0}
      aria-valuemax={moments.length - 1}
      aria-valuenow={at ?? moments.length - 1}
      aria-valuetext={point ? `${clock(point.ts * 1000)}, ${describe(point)}` : 'Not reading'}
      {...scrub}
      onBlur={() => setAt(null)}
      onKeyDown={(e) => {
        const by = { ArrowLeft: -1, ArrowRight: 1, PageDown: -12, PageUp: 12 }[e.key];
        if (!by) return;
        e.preventDefault();
        setAt((a) => Math.max(0, Math.min(moments.length - 1, (a ?? moments.length - 1) + by)));
      }}>
      {shape && (
        <svg width={width} height={height} className="ridge-svg">
          {shape.back && <path d={shape.back} className="ridge-back" />}
          <path d={shape.front} className="ridge-front" />
          {shape.guess.map((d) => (
            <path key={d} d={d} className="ridge-guess" />
          ))}
          {asleep.map((r) => (
            <path key={r.a} d={curve(shape.points.slice(r.a, r.b + 1))} className="ridge-edge is-sleep" />
          ))}
          {sessions.map((r) => (
            <path key={r.key} d={curve(shape.points.slice(Math.max(0, r.a - 1), r.b + 2))} className="ridge-edge is-workout" />
          ))}
          {ticks.map(({ i, d }) => (
            <text key={i} x={shape.x(i)} y={height - 18} textAnchor="middle" className="ridge-tick">
              {formatClock(d.getHours() * 60).replace(':00', '')}
            </text>
          ))}
          {asleep.map((r) => {
            const mid = shape.points[Math.round((r.a + r.b) / 2)];
            const lowest = Math.min(...shape.points.slice(r.a, r.b + 1).map((p) => p[1]));
            const from = moments[r.a].ts * 1000;
            const to = moments[r.b].ts * 1000 + 300_000;
            const known = sleeps.find((s) => new Date(s.start).getTime() < to && new Date(s.start).getTime() >= from - 300_000);
            const nap = to - from < 3 * 3_600_000;
            // A nap is narrow, so its name stays only where no workout is named beside it.
            const room = nap ? !labels.some((l) => Math.abs(l.x - mid[0]) < 130) && mid[0] > 50 && mid[0] < width - 50 : shape.x(r.b) - shape.x(r.a) > 130;
            return room && at == null ? (
              <text key={r.a} x={mid[0]} y={lowest - 16} textAnchor="middle" className="ridge-label">
                {nap ? 'Nap' : 'Asleep'} {formatDuration(known?.minutes_asleep ?? (r.b - r.a + 1) * 5)}
              </text>
            ) : null;
          })}
          {at == null &&
            labels.map(({ r, peak, x, y, text }) => {
              return (
                <g key={r.key}>
                  {y === peak[1] - 28 && <line x1={peak[0]} x2={peak[0]} y1={peak[1] - 6} y2={y + 8} className="ridge-leader" />}
                  <text x={x} y={y} textAnchor="middle" className="ridge-label">
                    {text}
                  </text>
                </g>
              );
            })}
          {live && shape.end >= 0 && at == null && (
            <g className="ridge-now">
              <circle cx={Math.min(width - 9, shape.x(shape.end))} cy={shape.points[shape.end][1]} r="5" className="ridge-pulse" />
              <circle cx={Math.min(width - 9, shape.x(shape.end))} cy={shape.points[shape.end][1]} r="4.5" />
            </g>
          )}
          {at != null && (
            <g className="ridge-read">
              <line x1={shape.x(at)} x2={shape.x(at)} y1="0" y2={height - land + 14} />
              {point?.bpm != null && <circle cx={shape.x(at)} cy={shape.points[at][1]} r="5" />}
            </g>
          )}
        </svg>
      )}
      {point && shape && (
        <div className="ridge-tip" style={{ left: Math.max(8, Math.min(width - 236, shape.x(at!) + 14)) }}>
          <strong>{clock(point.ts * 1000)}</strong>
          <span>{describe(point)}</span>
          {point.earlier != null && <small>{Math.round(point.earlier)} bpm a day earlier</small>}
        </div>
      )}
      {!has && <p className="ridge-empty">No heart rate for this day.</p>}
    </div>
  );
}
