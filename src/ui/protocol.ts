import type { Alarm, BedtimeReminder } from '@/alarm/plan';
import type { AlertRow, ChatRow } from '@/db/repo';
import type { CheckIn, DailyRow, ScoreRow, SleepRow, WorkoutNote, WorkoutRow } from '@/db/types';

/**
 * How the page (web/src, shown in a WebView) and the phone talk. The phone owns the database, the sync,
 * notifications, alarms and keys. The page gets a copy of the data and sends back what the user changes.
 */
export type Snapshot = {
  kv: Record<string, string>;
  daily: DailyRow[];
  sleep: SleepRow[];
  workouts: WorkoutRow[];
  notes: WorkoutNote[];
  checkins: CheckIn[];
  scores: ScoreRow[];
  alerts: AlertRow[];
  chat: ChatRow[];
  /** [second, bpm, highest bpm] for every minute from `hrFrom` on. Earlier minutes haven't changed. */
  hr: [number, number, number | null][];
  hrFrom: number;
};

export type Status = {
  /** Android is dropping the workout messages. */
  blocked: boolean;
  /** The background check is switched on. */
  monitoring: boolean;
  /** The phone lets apps run in the background at all. */
  background: boolean;
  /** Alarms may ring on the minute. */
  exactAlarms: boolean;
  version: string;
};

export type Insets = { top: number; bottom: number; typing?: boolean };

/** What the page can ask for, with what it gets back. */
export type Calls = {
  start: (a: null) => { snapshot: Snapshot; signedIn: boolean; status: Status; insets: Insets; open: string | null };
  signIn: (a: null) => { ok: true } | { problem: string | null };
  signOut: (a: null) => null;
  /** After the first sign-in: notifications and the background check. */
  setUp: (a: null) => Status;
  sync: (a: { full: boolean }) => { errors: string[]; signedOut?: boolean };
  status: (a: null) => Status;
  getSecret: (a: { key: string }) => string | null;
  setSecret: (a: { key: string; value: string | null }) => null;
  testMessage: (a: null) => boolean;
  monitor: (a: { on: boolean }) => Status;
  saveAlarm: (a: Alarm) => { alarms: Alarm[]; allowed: boolean };
  deleteAlarm: (a: { id: string }) => { alarms: Alarm[] };
  saveBedtime: (a: BedtimeReminder) => { reminder: BedtimeReminder; allowed: boolean };
  openSettings: (a: { which: 'notifications' | 'alarms' | 'health' }) => Status;
  /** A file for another app. `data` is base64. False when nothing on the phone can take it. */
  shareFile: (a: { name: string; type: string; data: string }) => boolean;
  confirm: (a: { title: string; text: string; yes: string; danger: boolean }) => boolean;
  erase: (a: null) => null;
};

/** Changes the page makes, repeated on the phone's database with the function of the same name. */
export const WRITES = ['kvSet', 'kvDelete', 'saveNote', 'saveCheckIn', 'upsertScore', 'addChatMessage', 'clearChat'] as const;
export type Write = (typeof WRITES)[number];

export type FromPage =
  | { id: number; call: keyof Calls; args: unknown }
  /** Numbered, so the phone can say which changes a copy of the data already has. */
  | { write: Write; args: unknown[]; n: number }
  /** The first picture is on screen. */
  | { drawn: true }
  /** Whether the status bar sits on something dark. */
  | { dark: boolean }
  /** Back was pressed with nothing left to close. */
  | { leave: true };

export type ToPage =
  | { id: number; result: unknown }
  | { id: number; error: string }
  | { event: 'data'; snapshot: Snapshot; seen: number }
  | { event: 'resume'; status: Status }
  | { event: 'open'; date: string }
  | { event: 'insets'; insets: Insets }
  | { event: 'back' };
