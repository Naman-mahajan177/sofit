import { useState } from 'react';

import { kvGet } from '@/db/repo';
import { formatClock, minutesOfDay, relativeTime } from '@/lib/date';
import { type AlertSettings, useAppStore } from '@/store/settings';
import type { MessageStatus } from '@/workouts/postWorkout';

import { useRead } from '~/data';

import { call } from './bridge';
import { setStatus, usePhone } from './start';

const SAYS: Record<MessageStatus['state'], (s: MessageStatus) => string> = {
  sent: (s) => `Last one: ${s.workout}, sent ${relativeTime(s.at)}.`,
  scheduled: (s) => (s.at > Date.now() ? `Next one: ${s.workout}, at ${formatClock(minutesOfDay(s.at))}.` : `Last one: ${s.workout}, sent ${relativeTime(s.at)}.`),
  waiting: (s) => `Waiting for your band to send the heart rate for ${s.workout}.`,
  blocked: (s) => `${s.workout} is waiting because Android is blocking notifications.`,
};

const LIMITS: { key: Exclude<keyof AlertSettings, 'enabled'>; name: string; unit: string; step: number }[] = [
  { key: 'rhrRiseBpm', name: 'Resting heart rate above usual by', unit: 'bpm', step: 1 },
  { key: 'hrvDropSd', name: 'Heart rate variability below usual by', unit: 'SD', step: 0.5 },
  { key: 'spo2Min', name: 'Blood oxygen under', unit: '%', step: 1 },
  { key: 'respRise', name: 'Breathing rate above usual by', unit: 'a minute', step: 0.5 },
  { key: 'tempDevC', name: 'Skin temperature, with heart or breathing also up, by', unit: '°C', step: 0.1 },
  { key: 'batteryMin', name: 'Band battery under', unit: '%', step: 5 },
  { key: 'noSyncHours', name: 'Nothing from the band for', unit: 'hours', step: 6 },
];

/** Notifications, which only exist on the phone. */
export function PhoneSettings() {
  const { settings, updateSettings } = useAppStore();
  const status = usePhone((s) => s.status);
  const last = useRead(() => kvGet<MessageStatus | null>('workouts:status', null));
  const [tested, setTested] = useState(false);
  const { alerts } = settings;
  const set = (patch: Partial<AlertSettings>) => updateSettings({ alerts: { ...alerts, ...patch } });
  const watching = !!status?.monitoring && alerts.enabled;

  return (
    <section>
      <h3>Notifications</h3>
      <label className="line">
        <span>
          Workout messages
          <small>About 30 minutes after a workout, once its heart rate has arrived. Walks and anything under 20 minutes are skipped.</small>
        </span>
        <input type="checkbox" role="switch" className="toggle" checked={settings.workoutMessages} onChange={(e) => updateSettings({ workoutMessages: e.target.checked })} />
      </label>
      {settings.workoutMessages && (
        <>
          {last && <p className="quiet">{SAYS[last.state](last)}</p>}
          {status?.blocked ? (
            <button className="pill soft" onClick={() => call('openSettings', { which: 'notifications' }).then(setStatus)}>
              Open notification settings
            </button>
          ) : (
            <button
              className="pill soft"
              onClick={async () => {
                setTested(await call('testMessage').catch(() => false));
                setStatus(await call('status'));
              }}>
              {tested ? 'Sent. Check your notifications' : 'Send a test message'}
            </button>
          )}
        </>
      )}
      <label className="line">
        <span>
          Health alerts
          <small>{status && !status.background ? 'This phone doesn’t let Cirrus run in the background.' : 'Cirrus checks in the background, usually every 15 to 30 minutes, and tells you about unusual readings.'}</small>
        </span>
        <input
          type="checkbox"
          role="switch"
          className="toggle"
          checked={watching}
          onChange={async (e) => {
            const on = e.target.checked;
            set({ enabled: on });
            setStatus(await call('monitor', { on }));
          }}
        />
      </label>
      {watching && (
        <details>
          <summary>When to tell me</summary>
          {LIMITS.map(({ key, name, unit, step }) => {
            const value = alerts[key];
            const change = (by: number) => set({ [key]: Math.max(0, Math.round((value + by) * 10) / 10) });
            return (
              <div className="limit" key={key}>
                <span>{name}</span>
                <span className="stepper">
                  <button onClick={() => change(-step)} disabled={value <= 0} aria-label={`Less: ${name}`}>
                    −
                  </button>
                  <b>
                    {step < 1 ? value.toFixed(1) : value} <small>{unit}</small>
                  </b>
                  <button onClick={() => change(step)} aria-label={`More: ${name}`}>
                    +
                  </button>
                </span>
              </div>
            );
          })}
        </details>
      )}
      <label className="line">
        <span>
          Morning brief
          <small>Your coach writes four lines once last night has arrived. You’ll find them in Coach.</small>
        </span>
        <input type="checkbox" role="switch" className="toggle" checked={settings.morningBrief} onChange={(e) => updateSettings({ morningBrief: e.target.checked })} />
      </label>
    </section>
  );
}
