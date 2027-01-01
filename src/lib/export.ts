import { getCheckIns, getDailyRange, getHrMinutes, getNotes, getScoresRange, getWorkoutsRange } from '@/db/repo';
import { addDays, today } from '@/lib/date';
import { round } from '@/lib/stats';
import { napsBefore, nightOf, restingFor } from '@/scores/compute';
import { effectiveMaxHr } from '@/scores/strain';
import type { Profile } from '@/store/settings';
import { durationMin, workoutName, workoutStrain } from '@/workouts/summary';

import { type Sheet, toXlsx } from './xlsx';

const two = (n: number) => String(n).padStart(2, '0');
const clock = (t: string) => {
  const d = new Date(t);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** The last 90 days as two sheets, newest first: one row per day, and one per workout. Times are the phone's own. */
export function exportSheets(profile: Profile | null): Sheet[] {
  const to = today();
  const from = addDays(to, -89);
  const scores = new Map(getScoresRange(from, to).map((s) => [s.date, s]));
  const feel = new Map(getCheckIns().map((c) => [c.date, c.feel || null]));
  const notes = new Map(getNotes(1000).map((n) => [n.start, n]));
  const days = getDailyRange(from, to).map((d) => {
    const s = scores.get(d.date);
    const night = nightOf(d.date);
    const naps = napsBefore(addDays(d.date, 1)).minutes;
    return [
      d.date, s?.recovery, s?.strain, s?.sleep_perf,
      night?.asleep == null ? null : round(night.asleep / 60, 2), night && clock(new Date(night.start).toISOString()), night && clock(new Date(night.end).toISOString()),
      // Without a night from the band, nobody knows whether there was a nap.
      night || naps ? naps : null,
      round(d.night_hrv ?? d.hrv, 1), round(d.night_hr, 1), round(d.rhr), round(d.resp, 1), round(d.temp_nightly, 1), round(d.spo2, 1), round(d.vo2max, 1),
      round(d.steps), round(d.calories), feel.get(d.date),
    ];
  });
  const workouts = getWorkoutsRange(from, to).map((w) => {
    const n = notes.get(w.start);
    const start = new Date(w.start);
    const hr = profile && workoutStrain(w, getHrMinutes(start.getTime() / 1000 - 60, new Date(w.end).getTime() / 1000), { restingHr: restingFor(w.date), maxHr: effectiveMaxHr(profile), sex: profile.sex });
    return [
      w.date, clock(w.start), clock(w.end), workoutName(w), w.source === 'band' || !w.source ? 'Band' : w.source, durationMin(w),
      w.distance_m == null ? null : round(w.distance_m / 1000, 2), hr?.avgHr ?? round(w.avg_hr), hr?.peakHr, n?.strain ?? hr?.strain, n?.effort, round(w.calories),
    ];
  });
  return [
    {
      name: 'Days',
      head: ['Date', 'Recovery %', 'Strain (0-21)', 'Sleep score %', 'Hours asleep', 'Fell asleep', 'Woke up', 'Naps (min)', 'HRV (ms)', 'Sleeping heart rate', 'Resting heart rate', 'Breaths a minute', 'Skin temp (°C)', 'Blood oxygen %', 'VO2 max', 'Steps', 'Calories', 'How you felt (1-5)'],
      rows: days.reverse(),
    },
    {
      name: 'Workouts',
      head: ['Date', 'Start', 'End', 'Workout', 'From', 'Minutes', 'Distance (km)', 'Average bpm', 'Peak bpm', 'Strain', 'Effort (0-10)', 'Calories'],
      rows: workouts.sort((a, b) => `${b[0]}${b[1]}`.localeCompare(`${a[0]}${a[1]}`)),
    },
  ];
}

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const buildExport = (profile: Profile | null) => ({ name: `Cirrus ${today()}.xlsx`, bytes: toXlsx(exportSheets(profile)) });
