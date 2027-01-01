import { getCheckIns, getDailyRange, getNotes, getScoresRange, getWorkoutsRange } from '@/db/repo';
import { addDays, today } from '@/lib/date';
import { napsBefore, nightOf } from '@/scores/compute';
import { durationMin, workoutName } from '@/workouts/summary';

function cell(v: string | number | null | undefined): string {
  if (v == null) return '';
  // A name that starts like a formula would run as one when the file is opened in a spreadsheet.
  const s = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const table = (head: string[], rows: (string | number | null | undefined)[][]) =>
  [head, ...rows].map((r) => r.map(cell).join(',')).join('\n');

/** The last 90 days as two CSV tables: one row per day, then one per workout. */
export function buildExport(): string {
  const to = today();
  const from = addDays(to, -89);
  const scores = new Map(getScoresRange(from, to).map((s) => [s.date, s]));
  const feel = new Map(getCheckIns().map((c) => [c.date, c.feel || null]));
  const notes = new Map(getNotes(1000).map((n) => [n.start, n]));
  const days = getDailyRange(from, to).map((d) => {
    const s = scores.get(d.date);
    return [
      d.date, feel.get(d.date), s?.recovery, s?.strain, s?.sleep_perf, nightOf(d.date)?.asleep, napsBefore(addDays(d.date, 1)).minutes,
      d.hrv, d.rhr, d.night_hrv, d.night_hr, d.resp, d.temp_nightly, d.temp_baseline, d.spo2, d.steps,
    ];
  });
  const workouts = getWorkoutsRange(from, to).map((w) => {
    const n = notes.get(w.start);
    return [w.start, workoutName(w), w.source, durationMin(w), n?.strain, n?.effort];
  });
  return [
    table(
      ['date', 'feel_1_5', 'recovery', 'strain', 'sleep_perf', 'asleep_min', 'naps_min', 'hrv', 'rhr', 'night_hrv', 'night_hr', 'resp', 'temp', 'temp_base', 'spo2', 'steps'],
      days,
    ),
    table(['start', 'name', 'source', 'minutes', 'workout_strain', 'effort_0_10'], workouts),
  ].join('\n\n');
}
