import { getRecentAlerts, kvGet } from '@/db/repo';
import { relativeTime } from '@/lib/date';
import { useAppStore } from '@/store/settings';
import type { MessageStatus } from '@/workouts/postWorkout';

import { useRead } from '~/data';

import { call } from './bridge';
import { setStatus, usePhone } from './start';

const RECENT = 3 * 86_400_000;

/** Unusual readings from the last few days, and a workout message Android is holding back. */
export function Alerts() {
  const blocked = usePhone((s) => s.status?.blocked);
  const wanted = useAppStore((s) => s.settings.workoutMessages);
  const held = useRead(() => kvGet<MessageStatus | null>('workouts:status', null));
  const alerts = useRead(() => getRecentAlerts(3).filter((a) => Date.now() - a.ts < RECENT));
  const waiting = wanted && blocked && held?.state === 'blocked';
  if (!waiting && !alerts.length) return null;
  return (
    <section className="alerts" aria-label="Alerts">
      {waiting && (
        <div>
          <h3>Your {held.workout} message is waiting</h3>
          <p>Android is blocking notifications from Cirrus. Allow them and it arrives.</p>
          <button className="pill" onClick={() => call('openSettings', { which: 'notifications' }).then(setStatus)}>
            Open notification settings
          </button>
        </div>
      )}
      {alerts.map((a) => (
        <div key={a.id}>
          <h3>{a.title}</h3>
          <p>{a.body}</p>
          <small>{relativeTime(a.ts)}</small>
        </div>
      ))}
    </section>
  );
}
