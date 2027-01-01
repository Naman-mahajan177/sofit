import { getDb } from '@/db/db';
import { insertHrMinutes, kvSet, replaceWorkouts, upsertDaily, upsertSleep } from '@/db/repo';
import { addDays, isoDate, today } from '@/lib/date';
import { SecretKeys, setSecret } from '@/lib/secrets';
import type { SleepStage } from '@/db/types';
import { recomputeScores } from '@/scores/compute';
import type { Profile } from '@/store/settings';

/** Only true in the emulator test build; real builds never set this variable. */
export const SELF_TEST = process.env.EXPO_PUBLIC_SELFTEST === '1';

/** How many nights of made-up band data to create. 3 shows the app as it looks in the first week. */
const NIGHTS = Number(process.env.EXPO_PUBLIC_SELFTEST_NIGHTS) || 20;

const PATTERN: [SleepStage['type'], number][] = [
  ['AWAKE', 9], ['LIGHT', 25], ['DEEP', 50], ['LIGHT', 70], ['REM', 40], ['AWAKE', 6], ['LIGHT', 90], ['DEEP', 30], ['REM', 60], ['LIGHT', 85], ['AWAKE', 15],
];

function stagesFrom(start: number): SleepStage[] {
  let t = start;
  return PATTERN.map(([type, min]) => {
    const from = t;
    t += min * 60_000;
    return { type, start: new Date(from).toISOString(), end: new Date(t).toISOString() };
  });
}

/** Fills an empty app with made-up data: nights, a gym session that ended an hour ago and HIIT that ended 26 minutes ago. */
export function seedSelfTest() {
  const seeded = getDb().getFirstSync("SELECT 1 FROM kv WHERE key = 'profile'");
  if (seeded) return;
  const profile: Profile = { birthDate: '2000-01-01', sex: 'male', heightCm: 175, weightKg: 75, sleepBaselineMin: 450, maxHr: 195 };
  kvSet('profile', profile);
  for (let i = 0; i < 20; i++) {
    const date = addDays(today(), -i);
    // Steps come from the phone, so they exist before the band does.
    upsertDaily(date, { steps: i === 0 ? 907 : 6000 + i * 100 });
    if (i >= NIGHTS) continue;
    upsertDaily(date, { hrv: 55 + (i % 5), rhr: 58 + (i % 3), resp: 14 + (i % 2) * 0.3, spo2: 96.4, calories: 1850, azm_fat: 10, azm_cardio: 4, azm_peak: 0 });
    const end = new Date(`${date}T07:00:00`);
    upsertSleep({
      id: `test-${i}`, date, start: new Date(end.getTime() - 8 * 3_600_000).toISOString(), end: end.toISOString(), is_main: 1,
      minutes_asleep: 360 + i * 5, minutes_awake: 30, minutes_in_period: 480, latency: 0, deep: 80, light: 270, rem: 100, awake: 30,
      stages_json: JSON.stringify(stagesFrom(end.getTime() - 8 * 3_600_000)),
    });
  }
  const minute = Math.floor(Date.now() / 60_000) * 60_000;
  const session = (endsAgo: number, length: number, bpm: number) => {
    const end = minute - endsAgo * 60_000;
    const start = end - length * 60_000;
    insertHrMinutes(Array.from({ length }, (_, i) => ({ ts: start / 1000 + i * 60, bpm: bpm + (i % 10) * 6, bpm_max: bpm + 60 })));
    return { start: new Date(start).toISOString(), end: new Date(end).toISOString(), duration_s: length * 60, date: isoDate(new Date(start)) };
  };
  const blank = {
    avg_hr: null, azm: null, distance_m: null, zone_light_s: null, zone_moderate_s: null, zone_vigorous_s: null, zone_peak_s: null,
  };
  const gym = session(60, 75, 110);
  const date = gym.date;
  replaceWorkouts(date, addDays(date, 2), [
    { ...blank, ...gym, id: 'test-hevy', type: 'STRENGTH_TRAINING', name: 'Upper Body', calories: 400, source: 'Hevy' },
    { ...blank, ...session(26, 23, 115), id: 'test-hiit', type: 'HIIT', name: 'HIIT', calories: 185, source: 'band' },
  ]);
  recomputeScores(addDays(today(), -13), today(), profile);
  // Not a real key. It lets the emulator open the coach and see how a refused or offline request reads.
  setSecret(SecretKeys.openRouterKey, 'sk-or-v1-selftest-not-a-real-key').catch(() => {});
  // A recent sync time stops the app from trying a real sync without an account.
  kvSet('sync:last', { from: date, to: today(), errors: [], at: Date.now() });
}
