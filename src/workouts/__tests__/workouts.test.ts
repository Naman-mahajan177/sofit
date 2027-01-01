import { describe, expect, it } from '@jest/globals';

import type { HrMinute, WorkoutRow } from '@/db/types';

import { mergeWorkouts } from '../merge';
import { composeMessage, decide, sessionLoad, workoutStrain } from '../summary';

const at = (hhmm: string) => `2027-01-01T${hhmm}:00Z`;
const epoch = (hhmm: string) => new Date(at(hhmm)).getTime();

function workout(start: string, end: string, patch: Partial<WorkoutRow> = {}): WorkoutRow {
  return {
    id: `${start}-${patch.source ?? 'band'}`, date: '2027-01-01', start: at(start), end: at(end), type: 'STRENGTH_TRAINING',
    name: null, duration_s: null, calories: null, avg_hr: null, azm: null, distance_m: null, zone_light_s: null,
    zone_moderate_s: null, zone_vigorous_s: null, zone_peak_s: null, source: 'band', ...patch,
  };
}

function hr(start: string, count: number, bpm: number): HrMinute[] {
  return Array.from({ length: count }, (_, i) => ({ ts: epoch(start) / 1000 + i * 60, bpm, bpm_max: bpm }));
}

const body = { restingHr: 60, maxHr: 193, sex: 'male' as const };
const hevy = workout('16:49', '18:08', { source: 'Hevy', name: 'Upper Body', calories: 127 });

describe('merging sessions', () => {
  it('keeps the Hevy entry and takes the measurements from the band', () => {
    const band = workout('16:52', '18:05', { calories: 410, avg_hr: 118 });
    const merged = mergeWorkouts([band, hevy]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ name: 'Upper Body', source: 'Hevy', start: at('16:49'), calories: 410, avg_hr: 118 });
  });

  it('absorbs a phone-detected walk inside a gym session without taking its calories', () => {
    const walk = workout('17:10', '17:19', { type: 'WALKING', source: 'Google Fit', calories: 30 });
    const merged = mergeWorkouts([walk, hevy]);
    expect(merged).toHaveLength(1);
    expect(merged[0].calories).toBe(127);
  });

  it('keeps back-to-back sessions separate', () => {
    expect(mergeWorkouts([hevy, workout('18:08', '18:50', { type: 'WALKING' })])).toHaveLength(2);
  });

  it('merges the same walk from the band and the phone', () => {
    const a = workout('20:00', '20:40', { type: 'WALKING', avg_hr: 99 });
    const b = workout('20:02', '20:41', { type: 'WALKING', source: 'Google Fit' });
    expect(mergeWorkouts([b, a])).toMatchObject([{ source: 'band', avg_hr: 99 }]);
  });

  it('drops entries with no length', () => {
    expect(mergeWorkouts([workout('10:00', '10:00')])).toEqual([]);
  });
});

describe('when to message', () => {
  const full = workoutStrain(hevy, hr('16:49', 79, 120), body);
  const partial = workoutStrain(hevy, hr('16:49', 40, 120), body);

  it('holds the message until 30 minutes after the end', () => {
    expect(decide(hevy, full, epoch('18:20'))).toBe('schedule');
    expect(decide(hevy, full, epoch('18:38'))).toBe('send');
  });

  it('waits for the band, then gives up after three hours', () => {
    expect(partial?.complete).toBe(false);
    expect(decide(hevy, partial, epoch('19:00'))).toBe('wait');
    expect(decide(hevy, null, epoch('19:00'))).toBe('wait');
    expect(decide(hevy, null, epoch('21:08'))).toBe('send-without-hr');
  });

  it('treats a session with good coverage but a missing end as incomplete', () => {
    expect(workoutStrain(hevy, hr('16:49', 65, 120), body)?.complete).toBe(false);
  });

  it('announces a 23-minute HIIT session, however late the sync is that morning', () => {
    const hiit = workout('08:48', '09:11', { type: 'HIIT' });
    const strain = workoutStrain(hiit, hr('08:48', 23, 129), body);
    expect(strain?.complete).toBe(true);
    expect(decide(hiit, strain, epoch('09:20'))).toBe('schedule');
    expect(decide(hiit, strain, epoch('09:59'))).toBe('send');
    expect(decide(hiit, strain, epoch('14:30'))).toBe('send');
  });

  it('ignores walks, short sessions, old sessions and sessions in the future', () => {
    expect(decide(workout('16:00', '17:00', { type: 'WALKING' }), full, epoch('18:00'))).toBe('ignore');
    expect(decide(workout('16:00', '16:15'), full, epoch('18:00'))).toBe('ignore');
    expect(decide(hevy, full, epoch('18:08') + 361 * 60_000)).toBe('ignore');
    expect(decide(hevy, full, epoch('17:00'))).toBe('ignore');
  });
});

describe('message text', () => {
  const s = workoutStrain(hevy, [...hr('16:49', 70, 120), ...hr('17:59', 9, 160)], body)!;

  it('reports the session and compares it once there are three earlier ones', () => {
    const first = composeMessage(hevy, s, { dayStrain: 12.3, recovery: 70, previous: [5, 6] });
    expect(first.title).toBe(`Upper Body: ${s.strain.toFixed(1)} strain`);
    expect(first.body).toBe('79 min, average 125, peak 160 bpm. 9 min above 80% of max. Day strain 12.3 so far. How hard was it?');
    const later = composeMessage(hevy, s, { dayStrain: null, recovery: 70, previous: [s.strain - 2, s.strain - 2, s.strain - 2] });
    expect(later.body).toContain('2.0 above your average.');
  });

  it('says so when there is no heart rate, rather than showing zero strain', () => {
    const m = composeMessage(hevy, null, { dayStrain: 4, recovery: null, previous: [] });
    expect(m.title).toBe('Upper Body logged');
    expect(m.body).toContain('no strain');
  });

  it('falls back to a readable name', () => {
    expect(composeMessage({ ...hevy, name: null }, null, { dayStrain: null, recovery: null, previous: [] }).title).toBe('Strength training logged');
  });

  it('works out session load', () => {
    expect(sessionLoad(8, hevy)).toBe(632);
  });
});
