import type { Snapshot } from '@/ui/protocol';

import { getDb } from './db';

/** Everything the page shows, in one go. `hrFrom` keeps later copies small. */
export function takeSnapshot(hrFrom = 0): Snapshot {
  const db = getDb();
  const all = <T>(sql: string) => db.getAllSync<T>(sql);
  return {
    kv: Object.fromEntries(all<{ key: string; value: string }>('SELECT key, value FROM kv').map((r) => [r.key, r.value])),
    daily: all('SELECT * FROM daily'),
    sleep: all('SELECT * FROM sleep'),
    workouts: all('SELECT * FROM workouts'),
    notes: all('SELECT * FROM workout_notes'),
    checkins: all('SELECT * FROM checkins'),
    scores: all('SELECT * FROM scores'),
    alerts: all('SELECT * FROM alerts ORDER BY ts DESC LIMIT 20'),
    chat: all<Snapshot['chat'][number]>('SELECT * FROM chat ORDER BY id DESC LIMIT 50').reverse(),
    hr: db
      .getAllSync<{ ts: number; bpm: number; bpm_max: number | null }>('SELECT ts, bpm, bpm_max FROM hr_minutes WHERE ts >= ? ORDER BY ts', hrFrom)
      .map((m) => [m.ts, Math.round(m.bpm * 10) / 10, m.bpm_max]),
    hrFrom,
  };
}
