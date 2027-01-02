import { useState } from 'react';

import { type Alarm, loadAlarms, loadBedtimeReminder, nextWakeMinutes, suggestedBedtime, tonightSleepNeed } from '@/alarm/plan';
import { formatClock, formatDuration } from '@/lib/date';
import { payBack } from '@/scores/sleep';
import type { Profile } from '@/store/settings';

import { Panel } from '~/Panel';
import { sure } from '~/platform';

import { call } from './bridge';
import { setStatus, usePhone } from './start';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const at = (a: { hour: number; minute: number }) => a.hour * 60 + a.minute;
const when = (a: Alarm) => (!a.weekdays.length ? 'Once' : a.weekdays.length === 7 ? 'Every day' : a.weekdays.join() === '2,3,4,5,6' ? 'Weekdays' : a.weekdays.map((d) => DAYS[d - 1].slice(0, 3)).join(', '));

/** When to sleep tonight, and the alarms that wake you. */
export function Tonight({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const status = usePhone((s) => s.status);
  const [alarms, setAlarms] = useState(loadAlarms);
  const [reminder, setReminder] = useState(loadBedtimeReminder);
  const [editing, setEditing] = useState<Alarm | null>(null);
  const [refused, setRefused] = useState(false);

  const plan = tonightSleepNeed(profile);
  const wake = nextWakeMinutes(alarms);
  const bed = suggestedBedtime(wake, plan.need);
  const why = [payBack(plan.debt) >= 5 && `${formatDuration(Math.round(payBack(plan.debt)))} makes up for short nights`, (plan.strain ?? 0) > 8 && `today’s strain of ${plan.strain!.toFixed(1)} adds some`, plan.naps.credit > 0 && `${plan.naps.list.length > 1 ? 'naps take' : 'your nap takes'} ${formatDuration(plan.naps.credit)} off`].filter(Boolean).join(', and ');

  const save = async (a: Alarm) => {
    const done = await call('saveAlarm', a);
    setRefused(!done.allowed);
    if (!done.allowed) return;
    setAlarms(done.alarms);
    setEditing(null);
  };
  const remind = async (enabled: boolean) => {
    const t = (bed - 30 + 1440) % 1440;
    const done = await call('saveBedtime', { ...reminder, enabled, hour: Math.floor(t / 60), minute: t % 60 });
    setRefused(!done.allowed);
    setReminder(done.reminder);
  };

  return (
    <Panel title="Tonight" onClose={onClose}>
      <section>
        <dl className="tonight">
          <div>
            <dt>Asleep by</dt>
            <dd>{formatClock(bed + 15)}</dd>
          </div>
          <div>
            <dt>Up at</dt>
            <dd>{formatClock(wake)}</dd>
          </div>
        </dl>
        <p className="quiet">
          You need {formatDuration(plan.need)}. {why && `${why[0].toUpperCase()}${why.slice(1)}. `}Lights out at {formatClock(bed)} leaves 15 minutes to drop off.
        </p>
        <label className="tick">
          <input type="checkbox" checked={reminder.enabled} onChange={(e) => remind(e.target.checked)} />
          <span>{reminder.enabled ? `Reminding you every day at ${formatClock(at(reminder))}` : 'Remind me half an hour before lights out'}</span>
        </label>
        {reminder.enabled && at(reminder) !== (bed - 30 + 1440) % 1440 && (
          <button className="text-button" onClick={() => remind(true)}>
            Move it to {formatClock((bed - 30 + 1440) % 1440)}
          </button>
        )}
      </section>
      <section>
        <h3>Alarms on your phone</h3>
        <p className="quiet">They ring for a minute at your alarm volume, even on silent. They can’t buzz the band.</p>
        {refused && (
          <p className="problem">
            Android is blocking notifications, so nothing can ring. <button onClick={() => call('openSettings', { which: 'notifications' }).then(setStatus)}>Allow them</button>
          </p>
        )}
        {status && !status.exactAlarms && (
          <p className="problem">
            Android may ring alarms late. <button onClick={() => call('openSettings', { which: 'alarms' }).then(setStatus)}>Allow exact alarms</button>
          </p>
        )}
        {alarms.length > 0 && (
          <ul className="alarms">
            {alarms.map((a) =>
              editing?.id === a.id ? null : (
                <li key={a.id} className={a.enabled ? '' : 'off'}>
                  <button onClick={() => setEditing(a)} aria-label={`Change the ${formatClock(at(a))} alarm`}>
                    <b>{formatClock(at(a))}</b>
                    <span>{when(a)}</span>
                  </button>
                  <input type="checkbox" role="switch" className="toggle" aria-label={`${formatClock(at(a))} alarm`} checked={a.enabled} onChange={(e) => save({ ...a, enabled: e.target.checked })} />
                </li>
              ),
            )}
          </ul>
        )}
        {editing ? (
          <Editor
            key={editing.id}
            alarm={editing}
            saved={alarms.some((a) => a.id === editing.id)}
            onSave={save}
            onCancel={() => setEditing(null)}
            onDelete={async () => {
              if (!(await sure('Delete this alarm?', `It won’t ring at ${formatClock(at(editing))} any more.`, 'Delete'))) return;
              setAlarms((await call('deleteAlarm', { id: editing.id })).alarms);
              setEditing(null);
            }}
          />
        ) : (
          <button
            className="pill soft"
            onClick={() => setEditing({ id: String(Date.now()), hour: Math.floor(wake / 60), minute: wake % 60, weekdays: [2, 3, 4, 5, 6], enabled: true, label: 'Wake up', notificationIds: [] })}>
            Add an alarm
          </button>
        )}
      </section>
      <section>
        <h3>Alarm on your wrist</h3>
        <p className="quiet">Only Google’s app can set this one. Open it, tap Connections, your band, then Alarms. With Smart Wake on, it buzzes in light sleep up to 30 minutes early.</p>
        <button className="pill soft" onClick={() => call('openSettings', { which: 'health' })}>
          Open Google Health
        </button>
      </section>
    </Panel>
  );
}

function Editor({ alarm, saved, onSave, onCancel, onDelete }: { alarm: Alarm; saved: boolean; onSave: (a: Alarm) => void; onCancel: () => void; onDelete: () => void }) {
  const two = (n: number) => String(n).padStart(2, '0');
  const [time, setTime] = useState(`${two(alarm.hour)}:${two(alarm.minute)}`);
  const [days, setDays] = useState(alarm.weekdays);
  return (
    <form
      className="editor"
      onSubmit={(e) => {
        e.preventDefault();
        const [hour, minute] = time.split(':').map(Number);
        onSave({ ...alarm, hour, minute, weekdays: days, enabled: true });
      }}>
      <input type="time" required aria-label="Wake at" value={time} onChange={(e) => setTime(e.target.value)} />
      <div className="week" role="group" aria-label="Repeat on">
        {DAYS.map((name, i) => (
          <button type="button" key={name} aria-label={name} aria-pressed={days.includes(i + 1)} onClick={() => setDays(days.includes(i + 1) ? days.filter((d) => d !== i + 1) : [...days, i + 1].sort())}>
            {name[0]}
          </button>
        ))}
      </div>
      <p className="quiet">{days.length ? 'Rings every week on these days.' : 'No day picked, so it rings once.'}</p>
      <div className="actions">
        <button className="pill">Save alarm</button>
        <button type="button" className="pill soft" onClick={onCancel}>
          Cancel
        </button>
        {saved && (
          <button type="button" className="pill soft danger" onClick={onDelete}>
            Delete
          </button>
        )}
      </div>
    </form>
  );
}
