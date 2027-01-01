import type { Snapshot, Write } from '@/ui/protocol';
import type { CheckIn, DailyField, DailyRow, HrMinute, ScoreRow, SleepRow, WorkoutNote, WorkoutRow } from '@/db/types';
import { pickNight } from '@/scores/naps';

/**
 * The phone app's database, kept in memory and saved to this browser. Same functions and same results as
 * src/db/repo.ts, so the shared code can't tell the difference.
 */
export type AlertRow = { id: number; ts: number; key: string; kind: string; title: string; body: string };
export type ChatRow = { id: number; ts: number; role: 'user' | 'assistant'; content: string };

const empty = () => ({
  kv: {} as Record<string, string>,
  daily: {} as Record<string, DailyRow>,
  sleep: {} as Record<string, SleepRow>,
  workouts: {} as Record<string, WorkoutRow>,
  notes: {} as Record<string, WorkoutNote>,
  checkins: {} as Record<string, CheckIn>,
  scores: {} as Record<string, ScoreRow>,
  hr: new Map<number, HrMinute>(),
  alerts: [] as AlertRow[],
  chat: [] as ChatRow[],
});

let db = empty();
let saving = false;

// ---- inside the phone app ----

let mirror: ((fn: Write, args: unknown[]) => void) | null = null;
/** From now on the user's changes are repeated on the phone's own database. */
export const mirrorTo = (to: typeof mirror) => void (mirror = to);

const by = <T, K extends keyof T>(rows: T[], key: K) => Object.fromEntries(rows.map((r) => [r[key], r])) as Record<string, T>;

/** Takes over the phone's data. Heart rate comes in parts: only minutes from `hrFrom` on are replaced. */
export function loadSnapshot(s: Snapshot): void {
  const hr = new Map([...db.hr].filter(([ts]) => ts < s.hrFrom));
  for (const [ts, bpm, bpm_max] of s.hr) hr.set(ts, { ts, bpm, bpm_max });
  db = { kv: s.kv, daily: by(s.daily, 'date'), sleep: by(s.sleep, 'id'), workouts: by(s.workouts, 'id'), notes: by(s.notes, 'start'), checkins: by(s.checkins, 'date'), scores: by(s.scores, 'date'), hr, alerts: s.alerts, chat: s.chat };
}

// ---- saving to the browser ----

const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('cirrus', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('state');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const store = async <T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const idb = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(idb.transaction('state', mode).objectStore('state'));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    idb.close();
  }
};

/** Loads what this browser saved earlier. From then on every change is saved. */
export async function openSaved(): Promise<void> {
  const saved = await store<ReturnType<typeof empty> | undefined>('readonly', (s) => s.get('db')).catch(() => undefined);
  db = saved ? { ...empty(), ...saved } : empty();
  saving = true;
}

/** An empty database that is never saved, for the sample. */
export function openTemporary(): void {
  db = empty();
  saving = false;
}

export async function eraseSaved(): Promise<void> {
  db = empty();
  clearTimeout(timer);
  await store('readwrite', (s) => s.delete('db')).catch(() => {});
}

let timer: ReturnType<typeof setTimeout> | undefined;
const flush = () => void store('readwrite', (s) => s.put(db, 'db')).catch(() => {});
function changed() {
  if (!saving) return;
  clearTimeout(timer);
  timer = setTimeout(flush, 400);
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && saving && flush());
}

const between = <T extends { date: string }>(rows: Record<string, T>, from: string, to: string) =>
  Object.values(rows).filter((r) => r.date >= from && r.date <= to);

// ---- key/value ----

export function kvGet<T>(key: string, fallback: T): T {
  return key in db.kv ? (JSON.parse(db.kv[key]) as T) : fallback;
}

export function kvSet(key: string, value: unknown) {
  db.kv[key] = JSON.stringify(value);
  mirror?.('kvSet', [key, value]);
  changed();
}

export function kvDelete(key: string) {
  delete db.kv[key];
  mirror?.('kvDelete', [key]);
  changed();
}

// ---- daily metrics ----

const DAY: Omit<DailyRow, 'date'> = {
  rhr: null, hrv: null, hrv_deep: null, spo2: null, spo2_low: null, resp: null, temp_nightly: null, temp_baseline: null, vo2max: null,
  cardio_fitness: null, steps: null, distance_m: null, calories: null, azm_fat: null, azm_cardio: null, azm_peak: null, night_hrv: null, night_hr: null,
};

export function upsertDaily(date: string, fields: Partial<Record<DailyField, number | string | null>>) {
  if (!Object.keys(fields).length) return;
  db.daily[date] = { ...DAY, ...db.daily[date], ...(fields as Partial<DailyRow>), date };
  changed();
}

export const getDailyRange = (from: string, to: string): DailyRow[] => between(db.daily, from, to).sort((a, b) => a.date.localeCompare(b.date));
export const getDaily = (date: string): DailyRow | null => db.daily[date] ?? null;

export function latestDailyValue(field: DailyField, onOrBefore: string): { date: string; value: number } | null {
  const row = Object.values(db.daily)
    .filter((d) => d.date <= onOrBefore && d[field] != null)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  return row ? { date: row.date, value: row[field] as number } : null;
}

// ---- sleep ----

export function upsertSleep(row: SleepRow) {
  db.sleep[row.id] = row;
  changed();
}

export function replaceSleep(from: string, endExcl: string, rows: SleepRow[]) {
  for (const s of Object.values(db.sleep)) if (s.date >= from && s.date < endExcl) delete db.sleep[s.id];
  rows.forEach(upsertSleep);
  changed();
}

export function getMainSleep(date: string): SleepRow | null {
  return pickNight(Object.values(db.sleep).filter((s) => s.date === date));
}

export const getSleepRange = (from: string, to: string, mainOnly = true): SleepRow[] =>
  between(db.sleep, from, to)
    .filter((s) => !mainOnly || getMainSleep(s.date)?.id === s.id)
    .sort((a, b) => a.start.localeCompare(b.start));

// ---- workouts ----

export function upsertWorkout(row: WorkoutRow) {
  db.workouts[row.id] = row;
  changed();
}

export function replaceWorkouts(from: string, endExcl: string, rows: WorkoutRow[]) {
  for (const w of Object.values(db.workouts)) if (w.date >= from && w.date < endExcl) delete db.workouts[w.id];
  rows.forEach(upsertWorkout);
  changed();
}

export const getWorkoutsRange = (from: string, to: string): WorkoutRow[] => between(db.workouts, from, to).sort((a, b) => b.start.localeCompare(a.start));

export function saveNote(start: string, patch: Partial<Omit<WorkoutNote, 'start'>>) {
  const old: WorkoutNote = db.notes[start] ?? { start, effort: null, strain: null, strength: 0 };
  db.notes[start] = { ...old, ...patch };
  mirror?.('saveNote', [start, patch]);
  changed();
}

export const getNotes = (limit = 200): WorkoutNote[] =>
  Object.values(db.notes)
    .sort((a, b) => b.start.localeCompare(a.start))
    .slice(0, limit);

export function saveCheckIn(date: string, feel: number) {
  db.checkins[date] = { date, feel };
  mirror?.('saveCheckIn', [date, feel]);
  changed();
}

export const getCheckIn = (date: string): CheckIn | null => db.checkins[date] ?? null;
export const getCheckIns = (): CheckIn[] => Object.values(db.checkins).sort((a, b) => a.date.localeCompare(b.date));

// ---- heart rate minutes ----

export function insertHrMinutes(rows: HrMinute[]) {
  rows.forEach((r) => db.hr.set(r.ts, r));
  changed();
}

export const getHrMinutes = (fromTs: number, toTs: number): HrMinute[] =>
  [...db.hr.values()].filter((m) => m.ts >= fromTs && m.ts < toTs).sort((a, b) => a.ts - b.ts);

export function latestHrTs(): number | null {
  let max: number | null = null;
  for (const ts of db.hr.keys()) if (max == null || ts > max) max = ts;
  return max;
}

export function pruneHrMinutes(beforeTs: number) {
  for (const ts of db.hr.keys()) if (ts < beforeTs) db.hr.delete(ts);
  changed();
}

// ---- scores ----

export function upsertScore(row: ScoreRow) {
  db.scores[row.date] = row;
  mirror?.('upsertScore', [row]);
  changed();
}

export const getScore = (date: string): ScoreRow | null => db.scores[date] ?? null;
export const getScoresRange = (from: string, to: string): ScoreRow[] => between(db.scores, from, to).sort((a, b) => a.date.localeCompare(b.date));

// ---- alerts ----

export function recordAlert(key: string, kind: string, title: string, body: string): boolean {
  if (db.alerts.some((a) => a.key === key)) return false;
  db.alerts.push({ id: db.alerts.length + 1, ts: Date.now(), key, kind, title, body });
  changed();
  return true;
}

export const getRecentAlerts = (limit = 20): AlertRow[] => [...db.alerts].sort((a, b) => b.ts - a.ts).slice(0, limit);

// ---- chat ----

export function addChatMessage(role: ChatRow['role'], content: string) {
  db.chat.push({ id: (db.chat.at(-1)?.id ?? 0) + 1, ts: Date.now(), role, content });
  mirror?.('addChatMessage', [role, content]);
  changed();
}

export const getChatHistory = (limit = 50): ChatRow[] => db.chat.slice(-limit);

export function clearChat() {
  db.chat = [];
  mirror?.('clearChat', []);
  changed();
}
