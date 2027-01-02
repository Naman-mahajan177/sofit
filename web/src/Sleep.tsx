import { useState } from 'react';

import type { SleepStageType } from '@/db/types';
import { addDays, formatClock, formatDuration, minutesOfDay, parseIsoDate, today } from '@/lib/date';
import { useAppStore } from '@/store/settings';

import type { Day } from './data';
import { clock, STAGE, useWidth } from './Ridge';

const LANES: SleepStageType[] = ['AWAKE', 'REM', 'LIGHT', 'DEEP'];
const lane = (t: SleepStageType) => (t === 'RESTLESS' ? 0 : t === 'ASLEEP' ? 2 : LANES.indexOf(t));
const LANE_NAMES = ['Awake', 'REM', 'Light', 'Deep'];

export function SleepSection({ d, onPlan }: { d: Day; onPlan?: () => void }) {
  const { sleep, stages, score, details } = d;
  const isToday = d.date === today();
  if (!sleep) {
    return (
      <section id="sleep" className="band">
        <div className="band-head">
          <h2>Sleep</h2>
          <p className="lead">{isToday ? 'Last night hasn’t arrived yet. Open Google Health on your phone and it will show up here.' : 'No sleep was recorded for this night.'}</p>
          {onPlan && isToday && (
            <button className="pill soft plan" onClick={onPlan}>
              Tonight’s plan and alarms
            </button>
          )}
        </div>
        <Nights d={d} />
      </section>
    );
  }
  // A piece slept after a long break only counts in part, so this goes by what counts.
  const short = Math.round((score?.sleep_need ?? 0) * (1 - (d.share ?? 1)));
  const later = d.pieces.filter((p) => p.id !== sleep.id);
  const { naps } = d;
  const hour = new Date().getHours();
  // Late enough to be past the morning, early enough to leave eight hours before bed.
  const napBy = d.wake != null ? Math.floor((((d.wake - d.tonight + 1440) % 1440) - 480 + 1440) % 1440 / 60) : null;
  const napHelps = isToday && !naps.list.length && short >= 45 && napBy != null && hour >= 11 && hour < napBy && napBy <= 18;
  const total = sleep.minutes_in_period ?? 0;
  const facts: [string, string][] = [
    ['Fell asleep in', d.latency != null ? `${d.latency} min` : 'Not recorded'],
    ['Awake in the night', formatDuration(sleep.minutes_awake)],
    ['Time in bed spent asleep', details.sleep?.efficiency != null ? `${details.sleep.efficiency}%` : 'Not recorded'],
    ['Same hours each night', details.sleep?.consistency != null ? `${details.sleep.consistency}%` : 'Needs 4 nights'],
    ...later.map((p): [string, string] => [`Part of the night, ${clock(p.start)} to ${clock(p.end)}`, formatDuration(p.minutes_asleep)]),
    ...naps.list.map((n): [string, string] => [`Nap, ${clock(n.start)} to ${clock(n.end)}`, formatDuration(n.minutes_asleep)]),
  ];
  return (
    <section id="sleep" className="band">
      <div className="band-head">
        <h2>Sleep</h2>
        <p className="figure">{formatDuration(d.asleep)}</p>
        <p className="lead">
          {short > 5 ? `${formatDuration(short)} less than you needed.` : 'As much as you needed.'}
          {naps.credit > 0 && ` ${naps.list.length > 1 ? 'Naps take' : 'Your nap takes'} ${formatDuration(naps.credit)} off ${isToday ? 'tonight' : 'the next night'}.`}
          {isToday && d.wake != null && ` To wake at ${formatClock(d.wake)} with enough sleep, be asleep by ${formatClock(d.wake - d.tonight)}.`}
          {isToday && d.lateNap && ' That nap ended late, so falling asleep may take longer.'}
          {napHelps && ` A nap of 20 to 30 minutes before ${formatClock(napBy * 60).replace(':00', '')} would help.`}
        </p>
        <dl className="facts">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        {onPlan && isToday && (
          <button className="pill soft plan" onClick={onPlan}>
            Tonight’s plan and alarms
          </button>
        )}
      </div>
      <div className="band-body">
        {stages.length > 0 && <Night d={d} />}
        {stages.length > 0 && (
          <ul className="stages">
            {(
              [
                ['rem', 'REM', sleep.rem],
                ['light', 'Light', sleep.light],
                ['deep', 'Deep', sleep.deep],
                ['awake', 'Awake', sleep.awake],
              ] as const
            ).map(([k, name, min]) => (
              <li key={k}>
                <i className={`dot ${k}`} />
                <span>{name}</span>
                <b>{formatDuration(min)}</b>
                <small>{min != null && total ? `${Math.round((min / total) * 100)}%` : ''}</small>
              </li>
            ))}
          </ul>
        )}
        <Nights d={d} />
      </div>
    </section>
  );
}

function Night({ d }: { d: Day }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [at, setAt] = useState<number | null>(null);
  const from = new Date(d.sleep!.start).getTime();
  const to = new Date(d.sleep!.end).getTime();
  const left = 52;
  const gap = 46;
  const x = (t: number) => left + ((t - from) / (to - from)) * (width - left);
  const y = (l: number) => 14 + l * gap;
  const list = d.stages.map((s) => ({ ...s, a: new Date(s.start).getTime(), b: new Date(s.end).getTime(), l: lane(s.type) }));
  const shown = at == null ? null : list[at];
  // The next full hour on the local clock. Not every time zone is a whole number of hours from UTC.
  const first = new Date(from).setMinutes(60, 0, 0);
  const hours = Array.from({ length: 24 }, (_, i) => first + i * 3_600_000).filter((t) => t < to);
  const every = width < 560 ? 2 : 1;
  return (
    <figure className="night" ref={ref}>
      <figcaption>
        {shown ? (
          <>
            <b>{STAGE[shown.type]}</b> from {clock(shown.a)} to {clock(shown.b)}, {formatDuration((shown.b - shown.a) / 60_000)}
          </>
        ) : (
          <>
            {clock(from)} to {clock(to)}
          </>
        )}
      </figcaption>
      {width > 0 && (
        <svg width={width} height={gap * 4 + 24} role="img" aria-label={`Sleep stages from ${clock(from)} to ${clock(to)}. Totals are listed below.`} onPointerLeave={() => setAt(null)}>
          {LANE_NAMES.map((n, i) => (
            <text key={n} x="0" y={y(i) + 12} className="axis">
              {n}
            </text>
          ))}
          {hours.filter((_, i) => i % every === 0).map((t) => (
            <g key={t}>
              <line x1={x(t)} x2={x(t)} y1="4" y2={gap * 4 - 8} className="grid" />
              <text x={x(t)} y={gap * 4 + 16} textAnchor="middle" className="axis">
                {clock(t).replace(':00', '')}
              </text>
            </g>
          ))}
          {list.slice(1).map((s, i) => (
            <line key={s.a} x1={x(s.a)} x2={x(s.a)} y1={y(list[i].l) + 8} y2={y(s.l) + 8} className="step" />
          ))}
          {list.map((s, i) => (
            <g key={s.a} onPointerEnter={(e) => e.pointerType === 'mouse' && setAt(i)} onClick={() => setAt(i)}>
              <rect x={x(s.a)} y={y(s.l) - 14} width={Math.max(4, x(s.b) - x(s.a))} height="44" fill="transparent" />
              <rect x={x(s.a) - 0.5} y={y(s.l)} width={Math.max(3, x(s.b) - x(s.a) + 1)} height="16" rx={Math.min(8, Math.max(1.5, (x(s.b) - x(s.a)) / 2))} className={`stage s${s.l} ${at != null && at !== i ? 'faded' : ''}`} />
            </g>
          ))}
        </svg>
      )}
    </figure>
  );
}

/** When each night began and ended. Level tops and bottoms mean steady hours. */
function Nights({ d }: { d: Day }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [at, setAt] = useState<string | null>(null);
  const setDate = useAppStore((s) => s.setSelectedDate);
  const days = Array.from({ length: 14 }, (_, i) => addDays(d.date, i - 13));
  const fromNoon = (t: string) => (minutesOfDay(t) + 720) % 1440;
  const rows = days.map((date) => ({ date, n: d.nights.filter((n) => n.date === date).at(-1) }));
  const have = rows.filter((r) => r.n);
  if (!have.length) return null;
  const lo = Math.floor((Math.min(...have.map((r) => fromNoon(r.n!.start))) - 20) / 60) * 60;
  const hi = Math.ceil((Math.max(...have.map((r) => fromNoon(r.n!.end))) + 20) / 60) * 60;
  const left = 52;
  const height = 210;
  const col = (width - left) / 14;
  const y = (m: number) => ((m - lo) / (hi - lo)) * (height - 30) + 4;
  const marks = Array.from({ length: 12 }, (_, i) => Math.ceil(lo / 120) * 120 + i * 120).filter((m) => m <= hi);
  const shown = rows.find((r) => r.date === at)?.n ?? null;
  return (
    <figure className="nights" ref={ref}>
      <figcaption>
        {shown ? (
          <>
            <b>{parseIsoDate(shown.date).toLocaleDateString(undefined, { weekday: 'long' })}</b>, {clock(shown.start)} to {clock(shown.end)}, {formatDuration(d.slept.get(shown.date) ?? shown.minutes_asleep)} asleep
          </>
        ) : have.length < 4 ? (
          `Bedtime to wake-up, ${have.length === 1 ? 'one night' : `${have.length} nights`} so far.`
        ) : (
          'Bedtime to wake-up over two weeks. Pick a night to open it.'
        )}
      </figcaption>
      {width > 0 && (
        <svg width={width} height={height} onPointerLeave={() => setAt(null)}>
          {marks.map((m) => (
            <g key={m}>
              <line x1={left} x2={width} y1={y(m)} y2={y(m)} className="grid" />
              <text x="0" y={y(m) + 4} className="axis">
                {formatClock(m - 720).replace(':00', '')}
              </text>
            </g>
          ))}
          {rows.map(({ date, n }, i) => {
            const cx = left + col * (i + 0.5);
            const w = Math.min(26, col * 0.56);
            const name = parseIsoDate(date).toLocaleDateString(undefined, { weekday: 'short' });
            return (
              <g
                key={date}
                className={`column ${date === d.date ? 'current' : ''}`}
                role={n ? 'button' : undefined}
                tabIndex={n ? 0 : undefined}
                aria-label={n ? `${name}: ${clock(n.start)} to ${clock(n.end)}, ${formatDuration(n.minutes_asleep)} asleep. Open this day` : undefined}
                onPointerEnter={(e) => e.pointerType === 'mouse' && setAt(n ? date : null)}
                onFocus={() => setAt(n ? date : null)}
                onClick={() => n && setDate(date)}
                onKeyDown={(e) => e.key === 'Enter' && n && setDate(date)}>
                <rect x={cx - col / 2} y="0" width={col} height={height} fill="transparent" />
                {n && <rect x={cx - w / 2} y={y(fromNoon(n.start))} width={w} height={Math.max(6, y(fromNoon(n.end)) - y(fromNoon(n.start)))} rx={w / 2} className="bar" />}
                {(col > 34 || i % 2 === 1) && (
                  <text x={cx} y={height - 6} textAnchor="middle" className="axis">
                    {name.slice(0, col > 44 ? 3 : 2)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </figure>
  );
}
