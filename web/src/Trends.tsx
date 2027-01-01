import { useEffect, useRef, useState } from 'react';

import { parseIsoDate, today } from '@/lib/date';
import { baselineOf, mean, present } from '@/lib/stats';

import { useRead } from './data';
import { type MetricKey, METRICS, noiseOf, series, show, TOTALS } from './metrics';
import { curve, useWidth } from './Ridge';

const RANGES = [7, 30, 90] as const;
const long = (date: string) => parseIsoDate(date).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

export function Trends({ metric, onMetric }: { metric: MetricKey; onMetric: (m: MetricKey) => void }) {
  const [days, setDays] = useState<number>(30);
  const [table, setTable] = useState(false);
  const list = useRef<HTMLElement>(null);
  useEffect(() => {
    // On a phone the list scrolls sideways, so the chosen one is brought into view.
    const chosen = list.current?.querySelector<HTMLElement>('[aria-current]');
    if (chosen) list.current!.scrollLeft = chosen.offsetLeft - 20;
  }, [metric]);
  const m = METRICS[metric];
  const points = useRead(() => series(metric, today(), days), [metric, days]);
  const counting = TOTALS.includes(metric);
  // Today's total is still going up, so it stays out of the average.
  const values = present((counting ? points.slice(0, -1) : points).map((p) => p.value));
  const avg = mean(values);
  const unit = m.unit ? ` ${m.unit}` : '';
  return (
    <main className="trends">
      <nav className="trend-list" aria-label="Measurements" ref={list}>
        {(Object.keys(METRICS) as MetricKey[]).map((k) => (
          <button key={k} aria-current={k === metric ? 'page' : undefined} onClick={() => onMetric(k)}>
            {METRICS[k].name}
          </button>
        ))}
      </nav>
      <section className="trend">
        <header>
          <div>
            <h1>{m.name}</h1>
            <p className="lead">{m.about}</p>
          </div>
          <div className="switch" role="group" aria-label="Period">
            {RANGES.map((r) => (
              <button key={r} aria-pressed={r === days} onClick={() => setDays(r)}>
                {r} days
              </button>
            ))}
          </div>
        </header>
        {present(points.map((p) => p.value)).length === 0 ? (
          <p className="quiet big">{metric === 'temp' ? 'This starts on your fourth night with the band, once there are three to compare with.' : `Nothing recorded in the last ${days} days. Wear the band, and this fills in by itself.`}</p>
        ) : table ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Day</th>
                  <th>
                    {m.name}
                    {m.unit && ` (${m.unit})`}
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...points].reverse().filter((p) => p.value != null).map((p) => (
                  <tr key={p.date}>
                    <td>{long(p.date)}</td>
                    <td>{show(metric, p.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Chart metric={metric} points={points} avg={metric === 'temp' ? 0 : (baselineOf(values)?.avg ?? null)} />
        )}
        {values.length > 0 && (
          <footer>
            <dl className="facts row">
              <div>
                <dt>Average</dt>
                <dd>
                  {show(metric, avg)}
                  {unit}
                </dd>
              </div>
              <div>
                <dt>Lowest</dt>
                <dd>
                  {show(metric, Math.min(...values))}
                  {unit}
                </dd>
              </div>
              <div>
                <dt>Highest</dt>
                <dd>
                  {show(metric, Math.max(...values))}
                  {unit}
                </dd>
              </div>
              <div>
                <dt>{counting ? 'Full days' : 'Days recorded'}</dt>
                <dd>
                  {values.length} of {counting ? days - 1 : days}
                </dd>
              </div>
            </dl>
            <button className="text-button" onClick={() => setTable(!table)}>
              {table ? 'Show the chart' : 'Show the numbers'}
            </button>
          </footer>
        )}
      </section>
    </main>
  );
}

/** A bar with a rounded top, standing on the axis. */
const bar = (x: number, y: number, w: number, h: number) => {
  const r = Math.min(w / 2, 5, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
};

/** Round numbers that suit the range: 5,000 and 10,000, never 5,353. */
function rounds(lo: number, hi: number, digits: number): number[] {
  const rough = (hi - lo) / 4;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(10 ** -digits, size * ([1, 2, 2.5, 5, 10].find((m) => m * size >= rough * 0.8) ?? 10));
  const tidy = digits === 0 && step === 2.5 ? 2 : step;
  const out: number[] = [];
  for (let v = Math.ceil(lo / tidy - 1e-9) * tidy; v <= hi + 1e-9; v += tidy) out.push(Number(v.toFixed(4)));
  return out;
}

function Chart({ metric, points, avg }: { metric: MetricKey; points: ReturnType<typeof series>; avg: number | null }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [at, setAt] = useState<number | null>(null);
  const m = METRICS[metric];
  const noise = noiseOf(metric, avg);
  const height = width < 600 ? 280 : 400;
  const pad = { l: 8, r: 54, t: 26, b: 34 };
  const have = points.map((p, i) => ({ i, v: p.value })).filter((p): p is { i: number; v: number } => p.v != null);
  const zero = TOTALS.includes(metric);
  let lo = zero ? 0 : Math.min(...have.map((p) => p.v), avg != null ? avg - noise * 1.5 : Infinity);
  let hi = Math.max(...have.map((p) => p.v), avg != null ? avg + noise * 1.5 : -Infinity);
  // A range narrower than ordinary movement would make small wobbles look dramatic.
  const least = noise * 2;
  if (!zero && hi - lo < least) [lo, hi] = [(lo + hi - least) / 2, (lo + hi + least) / 2];
  if (hi - lo < 1e-6) hi = lo + 1;
  const span = hi - lo;
  if (!zero) lo -= span * 0.08;
  hi += span * 0.06;
  const slot = (width - pad.l - pad.r) / points.length;
  // Totals are bars, one to a day. Everything else is a line between nights.
  const x = (i: number) => (zero ? pad.l + (i + 0.5) * slot : pad.l + (i / (points.length - 1)) * (width - pad.l - pad.r));
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (height - pad.t - pad.b);
  const marks = rounds(lo, hi, m.digits);
  const every = Math.max(1, Math.round(points.length / (width < 600 ? 4 : 7)));
  const nearest = (clientX: number, box: DOMRect) => {
    const px = clientX - box.left;
    return have.reduce((a, b) => (Math.abs(x(b.i) - px) < Math.abs(x(a.i) - px) ? b : a)).i;
  };
  const step = (by: number) => {
    const now = have.findIndex((p) => p.i === (at ?? have.at(-1)!.i));
    setAt(have[Math.max(0, Math.min(have.length - 1, now + by))].i);
  };
  const shown = points[at ?? have.at(-1)!.i];
  const line = curve(have.map((p) => [x(p.i), y(p.v)]));
  const final = have.at(-1)!.i;
  return (
    <div
      className={`chart ${m.tone}`}
      ref={ref}
      tabIndex={0}
      role="slider"
      aria-label={`${m.name}. Use the arrow keys to read each day.`}
      aria-valuemin={0}
      aria-valuemax={points.length - 1}
      aria-valuenow={at ?? final}
      aria-valuetext={`${long(shown.date)}, ${show(metric, shown.value)} ${m.unit}`}
      onPointerMove={(e) => setAt(nearest(e.clientX, e.currentTarget.getBoundingClientRect()))}
      onPointerLeave={() => setAt(null)}
      onBlur={() => setAt(null)}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        step(e.key === 'ArrowLeft' ? -1 : 1);
      }}>
      <p className="chart-read">
        <b>
          {show(metric, shown.value)}
          {m.unit && <small> {m.unit}</small>}
        </b>
        <span>
          {long(shown.date)}
          {zero && shown.date === today() && ', so far'}
        </span>
      </p>
      {width > 0 && (
        <svg width={width} height={height} aria-hidden="true">
          {marks.map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={width - pad.r + 6} y1={y(v)} y2={y(v)} className="grid" />
              <text x={width} y={y(v) + 4} textAnchor="end" className="axis">
                {zero && marks.every(Number.isInteger) ? v.toLocaleString() : show(metric, v)}
              </text>
            </g>
          ))}
          {!zero && avg != null && noise > 0 && <rect x={pad.l} width={width - pad.l - pad.r} y={y(Math.min(hi, avg + noise))} height={y(Math.max(lo, avg - noise)) - y(Math.min(hi, avg + noise))} rx="4" className="chart-band" />}
          {zero ? (
            have.map((p) => {
              const top = y(p.v);
              const w = Math.max(2, Math.min(44, slot * 0.68));
              const today_ = p.i === points.length - 1;
              return <path key={p.i} d={bar(x(p.i) - w / 2, top, w, height - pad.b - top)} className={`chart-bar ${at === p.i ? 'is-read' : ''} ${today_ ? 'is-today' : ''}`} />;
            })
          ) : (
            <>
              <path d={line} className="chart-line" />
              {have.length <= 31 && have.map((p) => <circle key={p.i} cx={x(p.i)} cy={y(p.v)} r="3" className="chart-dot" />)}
            </>
          )}
          {zero && avg != null && <line x1={pad.l} x2={width - pad.r} y1={y(avg)} y2={y(avg)} className="chart-average" />}
          {points.map((p, i) =>
            (points.length - 1 - i) % every === 0 && x(i) > 20 ? (
              <text key={p.date} x={x(i)} y={height - 8} textAnchor={i === points.length - 1 ? 'end' : 'middle'} className="axis">
                {parseIsoDate(p.date).toLocaleDateString(undefined, points.length <= 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short' })}
              </text>
            ) : null,
          )}
          {!zero && at != null && shown.value != null && (
            <g className="chart-now">
              <line x1={x(at)} x2={x(at)} y1={pad.t - 8} y2={height - pad.b} />
              <circle cx={x(at)} cy={y(shown.value)} r="6" />
            </g>
          )}
        </svg>
      )}
    </div>
  );
}
