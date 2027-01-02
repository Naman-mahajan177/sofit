import { useState } from 'react';

import { saveNote } from '@/db/repo';
import { addDays, formatDuration, parseIsoDate } from '@/lib/date';
import { useAppStore } from '@/store/settings';
import { isStrength, isWalk } from '@/workouts/merge';
import { sessionLoad, workoutName } from '@/workouts/summary';

import type { Day, Workout } from './data';
import { clock, curve, useWidth } from './Ridge';

const ZONES = ['50 to 60%', '60 to 70%', '70 to 80%', '80 to 90%', 'above 90%'];
const describe = (s: number) => (s < 8 ? 'A light day so far.' : s < 14 ? 'A solid day.' : s < 18 ? 'A hard day.' : 'Close to your limit.');

export function StrainSection({ d, live }: { d: Day; live: boolean }) {
  const strain = d.score?.strain ?? null;
  const info = d.details.strain;
  const zones = info?.source === 'heart-rate' ? info.zoneMinutes : null;
  const total = zones?.reduce((a, b) => a + b, 0) ?? 0;
  return (
    <section id="strain" className="band">
      <div className="band-head">
        <h2>Strain</h2>
        <p className="figure">
          {strain != null ? strain.toFixed(1) : '0'}
          <small> of 21</small>
        </p>
        <p className="lead">
          {strain == null ? 'Nothing recorded for this day.' : live ? describe(strain) : describe(strain).replace(' so far', '')}
          {info && total > 0 && ` Your heart spent ${formatDuration(total)} above half of its maximum.`}
          {info?.minutes != null && info.of != null && info.of - info.minutes > 180 && ` Heart rate is missing for ${formatDuration(info.of - info.minutes)}, so the real number may be higher.`}
          {info?.source === 'estimated' && ' Worked out from Google’s zone minutes, because there is no heart rate for this day.'}
        </p>
        <Fortnight d={d} />
      </div>
      <div className="band-body">
        {zones && total > 0 && (
          <div className="zones" role="img" aria-label={`Time in heart-rate zones: ${zones.map((m, i) => `${ZONES[i]} of maximum, ${formatDuration(m)}`).join('; ')}`}>
            {zones.map((m, i) =>
              m > 0 ? (
                <div key={i} style={{ flexGrow: m }} className={`zone z${i}`}>
                  <i />
                  <b>{formatDuration(m)}</b>
                  <span>{ZONES[i]}</span>
                </div>
              ) : null,
            )}
          </div>
        )}
        {zones && total > 0 && (
          <ul className="zone-list">
            {zones.map((m, i) =>
              m > 0 ? (
                <li key={i} className={`z${i}`}>
                  <i />
                  {ZONES[i]} of max
                  <b>{formatDuration(m)}</b>
                </li>
              ) : null,
            )}
          </ul>
        )}
        {d.workouts.length === 0 ? <p className="quiet">No workouts on this day. Walks and sessions from the band, Hevy or Strava show up here.</p> : d.workouts.map((x) => <WorkoutRow key={x.w.id} x={x} />)}
      </div>
    </section>
  );
}

function Fortnight({ d }: { d: Day }) {
  const setDate = useAppStore((s) => s.setSelectedDate);
  const days = Array.from({ length: 14 }, (_, i) => addDays(d.date, i - 13));
  return (
    <div className="fortnight" role="group" aria-label="Strain over the last 14 days">
      {days.map((date) => {
        const v = d.strains.find((s) => s.date === date)?.strain ?? null;
        const name = parseIsoDate(date).toLocaleDateString(undefined, { weekday: 'long' });
        return (
          <button key={date} onClick={() => setDate(date)} className={date === d.date ? 'current' : ''} title={v != null ? `${name}: ${v.toFixed(1)}` : `${name}: nothing recorded`} aria-label={v != null ? `${name}, strain ${v.toFixed(1)}. Open this day` : `${name}, nothing recorded. Open this day`}>
            <i style={{ height: `${Math.max(2, ((v ?? 0) / 21) * 100)}%` }} />
          </button>
        );
      })}
    </div>
  );
}

function WorkoutRow({ x }: { x: Workout }) {
  const { w, hr, effort, minutes } = x;
  const bump = useAppStore((s) => s.bumpData);
  const [editing, setEditing] = useState(false);
  const facts = [
    clock(w.start),
    formatDuration(w.duration_s != null ? w.duration_s / 60 : null),
    hr ? `${hr.avgHr} average, ${hr.peakHr} peak bpm` : null,
    w.distance_m ? `${(w.distance_m / 1000).toFixed(2)} km` : null,
    w.calories ? `${Math.round(w.calories)} kcal` : null,
    w.source && w.source !== 'band' ? `from ${w.source}` : null,
  ].filter(Boolean);
  const rate = (n: number) => {
    saveNote(w.start, { effort: n, strength: isStrength(w) ? 1 : 0, ...(hr?.complete ? { strain: hr.strain } : {}) });
    setEditing(false);
    bump();
  };
  return (
    <article className="workout">
      <div className="workout-name">
        <h3>{workoutName(w)}</h3>
        <p>{facts.join(', ')}</p>
      </div>
      <Trace minutes={minutes.map((m) => m.bpm)} />
      <p className="workout-strain">{hr?.complete ? <b>{hr.strain.toFixed(1)}</b> : <small>Waiting for the band’s heart rate</small>}</p>
      {!isWalk(w) &&
        (effort && !editing ? (
          <p className="effort-done">
            {`Effort ${effort} of 10, load ${sessionLoad(effort, w)}`}
            <button onClick={() => setEditing(true)}>Change</button>
            <small>Your coach sees this. Strain counts heart rate only.</small>
          </p>
        ) : (
          <fieldset className="effort">
            <legend>How hard was it?</legend>
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
              <button key={n} aria-pressed={n === effort} aria-label={`${n} of 10`} onClick={() => rate(n)}>
                {n}
              </button>
            ))}
          </fieldset>
        ))}
    </article>
  );
}

function Trace({ minutes }: { minutes: number[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const height = 54;
  const lo = Math.min(...minutes) - 4;
  const hi = Math.max(...minutes, lo + 20);
  const line = width && minutes.length > 2 ? curve(minutes.map((b, i) => [(i / (minutes.length - 1)) * width, height - 3 - ((b - lo) / (hi - lo)) * (height - 8)])) : '';
  return (
    <div className="trace" ref={ref} aria-hidden="true">
      {line && (
        <svg width={width} height={height}>
          <path d={`${line} L${width},${height} L0,${height} Z`} className="trace-fill" />
          <path d={line} className="trace-line" />
        </svg>
      )}
    </div>
  );
}
