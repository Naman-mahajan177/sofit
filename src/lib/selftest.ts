import { getDb } from '@/db/db';
import { insertHrMinutes, kvSet, replaceWorkouts, upsertDaily, upsertSleep } from '@/db/repo';
import { addDays, isoDate, today } from '@/lib/date';
import { recomputeScores } from '@/scores/compute';
import type { Profile } from '@/store/settings';

/** Only true in the emulator test build; real builds never set this variable. */
export const SELF_TEST = process.env.EXPO_PUBLIC_SELFTEST === '1';

/** Fills an empty app with made-up data: 20 nights and a gym session that ended 35 minutes ago. */
export function seedSelfTest() {
  const seeded = getDb().getFirstSync("SELECT 1 FROM kv WHERE key = 'profile'");
  if (seeded) return;
  const profile: Profile = { birthDate: '2000-01-01', sex: 'male', heightCm: 175, weightKg: 75, sleepBaselineMin: 450, maxHr: 195 };
  kvSet('profile', profile);
  for (let i = 0; i < 20; i++) {
    const date = addDays(today(), -i);
    upsertDaily(date, { hrv: 55 + (i % 5), rhr: 58 + (i % 3), resp: 14 + (i % 2) * 0.3, steps: 6000 + i * 100, azm_fat: 10 });
    const end = new Date(`${date}T07:00:00`);
    upsertSleep({
      id: `test-${i}`, date, start: new Date(end.getTime() - 8 * 3_600_000).toISOString(), end: end.toISOString(), is_main: 1,
      minutes_asleep: 430 + i, minutes_awake: 30, minutes_in_period: 480, latency: 10, deep: 80, light: 250, rem: 100, awake: 30, stages_json: null,
    });
  }
  const endMs = Math.floor((Date.now() - 35 * 60_000) / 60_000) * 60_000;
  const startMs = endMs - 75 * 60_000;
  insertHrMinutes(Array.from({ length: 75 }, (_, i) => ({ ts: startMs / 1000 + i * 60, bpm: 110 + (i % 10) * 6, bpm_max: 170 })));
  const date = isoDate(new Date(startMs));
  replaceWorkouts(date, addDays(date, 2), [
    {
      id: 'test-hevy', date, start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString(), type: 'STRENGTH_TRAINING',
      name: 'Upper Body', duration_s: 4500, calories: 400, avg_hr: null, azm: null, distance_m: null, zone_light_s: null,
      zone_moderate_s: null, zone_vigorous_s: null, zone_peak_s: null, source: 'Hevy',
    },
  ]);
  recomputeScores(addDays(today(), -5), today(), profile);
  // A recent sync time stops the app from trying a real sync without an account.
  kvSet('sync:last', { from: date, to: today(), errors: [], at: Date.now() });
}
