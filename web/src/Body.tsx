import type { Profile } from '@/store/settings';
import { AGE_MIN_NIGHTS, type AgeFactor } from '@/scores/age';
import { addDays, friendlyDate, today } from '@/lib/date';
import { MIN_BASELINE } from '@/lib/stats';

import { type Day, readAge, useRead } from './data';
import { type MetricKey, METRICS, noiseOf, series, show, TOTALS, usual } from './metrics';
import { curve, useWidth } from './Ridge';

const VITALS: MetricKey[] = ['hrv', 'rhr', 'sleephr', 'resp', 'spo2', 'temp', 'vo2max', 'steps', 'calories'];

export function BodySection({ d, profile, onOpen }: { d: Day; profile: Profile; onOpen: (m: MetricKey) => void }) {
  const rows = useRead(() => VITALS.map((key) => ({ key, points: series(key, d.date, 30) })), [d.date]);
  const known = rows.some((r) => !TOTALS.includes(r.key) && usual(r.points));
  return (
    <section id="body" className="band band-wide">
      <div className="band-head">
        <h2>Body</h2>
        <p className="lead">{known ? 'Each line is your last 30 days, and the shaded strip is normal for you.' : `Your last 30 days. What’s normal for you appears after ${MIN_BASELINE} earlier days.`}</p>
      </div>
      <div className="vitals">
        {rows.map((r) => (
          <VitalRow key={r.key} metric={r.key} points={r.points} live={d.date === today()} onOpen={() => onOpen(r.key)} />
        ))}
      </div>
      <Age profile={profile} />
    </section>
  );
}

function VitalRow({ metric, points, live, onOpen }: { metric: MetricKey; points: ReturnType<typeof series>; live: boolean; onOpen: () => void }) {
  const m = METRICS[metric];
  const value = points.at(-1)?.value ?? null;
  const base = usual(points);
  // Today's totals are still counting up, so they aren't held against full days.
  const unfinished = live && (metric === 'steps' || metric === 'calories');
  const delta = value != null && base && !unfinished ? value - base.avg : null;
  const calm = delta != null && Math.abs(delta) < noiseOf(metric, base?.avg ?? null);
  const good = delta == null || calm || !m.good ? null : delta > 0 === (m.good === 'up');
  const note =
    value == null
      ? metric === 'temp'
        ? 'From night 4'
        : 'No reading'
      : unfinished
        ? base
          ? `usually ${show(metric, base.avg)}`
          : 'so far today'
        : delta == null
          ? null
          : calm
            ? 'Normal for you'
            : `${show(metric, Math.abs(delta), false)} ${delta > 0 ? 'above' : 'below'} usual`;
  return (
    <button className="vital" onClick={onOpen}>
      <span className="vital-name">{m.name}</span>
      <Spark metric={metric} points={unfinished ? points.slice(0, -1) : points} base={base?.avg ?? null} />
      <span className="vital-value">
        {show(metric, value)}
        {value != null && m.unit && <small> {m.unit}</small>}
      </span>
      {note && <span className={`vital-note ${good == null ? '' : good ? 'good' : 'bad'}`}>{note}</span>}
    </button>
  );
}

function Spark({ metric, points, base }: { metric: MetricKey; points: ReturnType<typeof series>; base: number | null }) {
  const [ref, width] = useWidth<HTMLSpanElement>();
  const height = 40;
  const noise = noiseOf(metric, base);
  const have = points.map((p, i) => ({ i, v: p.value })).filter((p): p is { i: number; v: number } => p.v != null);
  const lo = Math.min(...have.map((p) => p.v), base != null ? base - noise * 1.4 : Infinity);
  const hi = Math.max(...have.map((p) => p.v), base != null ? base + noise * 1.4 : -Infinity);
  const x = (i: number) => 4 + (i / (points.length - 1)) * (width - 8);
  const y = (v: number) => (hi - lo < 1e-6 ? height / 2 : height - 5 - ((v - lo) / (hi - lo)) * (height - 10));
  const last = have.at(-1);
  return (
    <span className="spark" ref={ref} aria-hidden="true">
      {width > 0 && last && (
        <svg width={width} height={height}>
          {base != null && <rect x="0" width={width} y={y(base + noise)} height={Math.max(2, y(base - noise) - y(base + noise))} rx="3" className="spark-band" />}
          <path d={curve(have.map((p) => [x(p.i), y(p.v)]))} className={`spark-line ${METRICS[metric].tone}`} />
          <circle cx={x(last.i)} cy={y(last.v)} r="3.5" className={`spark-dot ${METRICS[metric].tone}`} />
        </svg>
      )}
    </span>
  );
}

function Age({ profile }: { profile: Profile }) {
  const age = useRead(() => readAge(profile), [profile]);
  const left = AGE_MIN_NIGHTS - age.nights;
  if (!age.ready) {
    return (
      <div className="age">
        <h3>Fitness age</h3>
        <p className="lead">
          {left === 1 ? 'One more night' : `${left} more nights`} with the band and this fills in. Worn every night, that’s {friendlyDate(addDays(today(), left))}.
        </p>
        <div className="age-nights" role="img" aria-label={`${age.nights} of ${AGE_MIN_NIGHTS} nights`}>
          {Array.from({ length: AGE_MIN_NIGHTS }, (_, i) => (
            <i key={i} className={i < age.nights ? 'on' : ''} />
          ))}
        </div>
      </div>
    );
  }
  const sorted = [...age.factors].sort((a, b) => a.years - b.years);
  const reach = Math.max(1, ...sorted.map((f) => Math.abs(f.years)));
  return (
    <div className="age ready">
      <div>
        <h3>Fitness age</h3>
        {age.bioAge != null && age.offset != null ? (
          <>
            <p className="figure">{age.bioAge.toFixed(1)}</p>
            <p className="lead">{age.offset === 0 ? `The same as your age of ${age.chronological}.` : `${Math.abs(age.offset).toFixed(1)} years ${age.offset < 0 ? 'younger' : 'older'} than your age of ${age.chronological}.`}</p>
          </>
        ) : (
          <p className="lead">{age.factors.some((f) => f.key === 'vo2max') ? 'Something is missing, so there is no number yet.' : 'Google hasn’t worked out your VO₂ max yet, and there is no number without it.'} The parts so far are here.</p>
        )}
        <p className="fine">Experimental. Useful for seeing which way you’re heading. It doesn’t measure how old your body is.</p>
      </div>
      <ul className="factors">
        {sorted.map((f) => (
          <Factor key={f.key} f={f} reach={reach} />
        ))}
      </ul>
    </div>
  );
}

function Factor({ f, reach }: { f: AgeFactor; reach: number }) {
  const width = `${(Math.abs(f.years) / reach) * 50}%`;
  return (
    <li>
      <span>
        {f.label}
        <small>
          {f.value.toLocaleString()}
          {f.unit === '%' ? '%' : f.unit ? ` ${f.unit}` : ''}
        </small>
      </span>
      <i className="factor-bar">
        <b className={f.years < 0 ? 'younger' : 'older'} style={f.years < 0 ? { right: '50%', width } : { left: '50%', width }} />
      </i>
      <em>
        {f.years > 0 ? '+' : f.years < 0 ? '−' : ''}
        {Math.abs(f.years).toFixed(1)}
      </em>
    </li>
  );
}
