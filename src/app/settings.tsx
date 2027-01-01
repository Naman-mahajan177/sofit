import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { useEffect, useState } from 'react';
import { Alert, AppState, Linking, Share } from 'react-native';

import { signOut } from '@/api/auth';
import { AiSettings } from '@/components/ai-settings';
import { ProfileForm } from '@/components/profile-form';
import { Button, Card, Divider, IconButton, Notice, Row, SectionHeader, Screen, T, TextButton, ToggleRow } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { resetDatabase } from '@/db/db';
import { addDays, ageFrom, formatClock, minutesOfDay, relativeTime, today } from '@/lib/date';
import { buildExport } from '@/lib/export';
import { useData, useSync } from '@/lib/hooks';
import { Channels, ensureNotificationPermission, notificationsBlocked } from '@/lib/notifications';
import { MONITOR_TASK, registerMonitorTask, unregisterMonitorTask } from '@/monitor/backgroundTask';
import { recomputeScores } from '@/scores/compute';
import { type AlertSettings, useAppStore } from '@/store/settings';
import { getLastSync } from '@/sync/syncEngine';
import { getMessageStatus, type MessageStatus, sendTestMessage } from '@/workouts/postWorkout';

export default function SettingsScreen() {
  const { profile, settings, setProfile, updateSettings, setSignedIn, bumpData } = useAppStore();
  const { syncing, sync } = useSync();
  const [editingProfile, setEditingProfile] = useState(false);

  return (
    <Screen header>
      <SectionHeader title="Profile" />
      <Card style={{ gap: Spacing.sm }}>
        {editingProfile ? (
          <ProfileForm
            initial={profile}
            onSave={(p) => {
              setProfile(p);
              recomputeScores(addDays(today(), -89), today(), p);
              bumpData();
              setEditingProfile(false);
            }}
          />
        ) : (
          <Row style={{ justifyContent: 'space-between' }}>
            <T variant="body" style={{ flex: 1 }}>
              {profile ? `${ageFrom(profile.birthDate)}, ${profile.sex}, ${profile.heightCm} cm, ${profile.weightKg} kg` : 'Not set'}
            </T>
            <TextButton title="Edit" label="Edit profile" onPress={() => setEditingProfile(true)} />
          </Row>
        )}
      </Card>

      <SectionHeader title="AI coach" />
      <Card>
        <AiSettings />
      </Card>
      <Card>
        <ToggleRow
          label="Morning brief"
          caption="A short summary once last night’s sleep has synced"
          value={settings.morningBrief}
          onChange={(morningBrief) => updateSettings({ morningBrief })}
        />
      </Card>

      <SectionHeader title="Notifications" />
      <WorkoutMessages />
      <MonitoringSettings alerts={settings.alerts} onChange={(alerts) => updateSettings({ alerts })} />

      <SectionHeader title="Data" />
      <Card style={{ gap: Spacing.sm }}>
        <T variant="caption">Last synced {relativeTime(getLastSync()?.at)}</T>
        <Button title="Sync now" kind="secondary" loading={syncing} onPress={() => sync()} />
        <Button title="Export my data" kind="secondary" onPress={() => Share.share({ title: 'Cirrus data', message: buildExport() }).catch(() => {})} />
        <Button
          title="Download the last 90 days again"
          kind="secondary"
          disabled={syncing}
          onPress={() => sync({ full: true })}
        />
        <Button
          title="Delete data on this phone"
          kind="danger"
          onPress={() =>
            Alert.alert('Delete data on this phone?', 'This removes synced numbers, scores, ratings, alerts and chat. Your Google Health data stays as it is.', [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Delete',
                style: 'destructive',
                onPress: () => {
                  resetDatabase();
                  bumpData();
                },
              },
            ])
          }
        />
        <Button
          title="Sign out of Google"
          kind="danger"
          onPress={() =>
            Alert.alert('Sign out?', 'You will need to sign in again to sync.', [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Sign out',
                style: 'destructive',
                onPress: async () => {
                  await signOut();
                  await unregisterMonitorTask().catch(() => {});
                  setSignedIn(false);
                },
              },
            ])
          }
        />
      </Card>
    </Screen>
  );
}

const STATUS_TEXT: Record<MessageStatus['state'], (s: MessageStatus) => string> = {
  sent: (s) => `Last one: ${s.workout}, sent ${relativeTime(s.at)}.`,
  scheduled: (s) =>
    s.at > Date.now()
      ? `Next one: ${s.workout}, at ${formatClock(minutesOfDay(s.at))}.`
      : `Last one: ${s.workout}, sent ${relativeTime(s.at)}.`,
  waiting: (s) => `Waiting for your band to send the heart rate for ${s.workout}.`,
  blocked: (s) => `${s.workout} is waiting because Android is blocking notifications.`,
};

function WorkoutMessages() {
  const on = useAppStore((s) => s.settings.workoutMessages);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const status = useData(() => getMessageStatus());
  const [blocked, setBlocked] = useState(false);
  const [tested, setTested] = useState(false);

  useEffect(() => {
    const check = () => notificationsBlocked(Channels.workouts).then(setBlocked).catch(() => {});
    check();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && check());
    return () => sub.remove();
  }, []);

  return (
    <Card style={{ gap: Spacing.sm }}>
      <ToggleRow
        label="Workout messages"
        caption="About 30 min after a workout ends, once its heart rate has synced. Walks and anything under 20 min are skipped."
        value={on}
        onChange={(workoutMessages) => updateSettings({ workoutMessages })}
      />
      {on && status && !blocked && <T variant="caption">{STATUS_TEXT[status.state](status)}</T>}
      {on &&
        (blocked ? (
          <Notice
            icon="notifications-off-outline"
            text={status?.state === 'blocked' ? STATUS_TEXT.blocked(status) : 'Android is blocking these messages.'}
            action={<Button title="Open notification settings" kind="secondary" onPress={() => Linking.openSettings()} />}
          />
        ) : (
          <Button
            title={tested ? 'Sent. Check your notifications' : 'Send a test message'}
            kind="secondary"
            onPress={async () => {
              const ok = await sendTestMessage().catch(() => false);
              setTested(ok);
              if (!ok) setBlocked(!(await ensureNotificationPermission()));
            }}
          />
        ))}
    </Card>
  );
}

function MonitoringSettings({ alerts, onChange }: { alerts: AlertSettings; onChange: (a: AlertSettings) => void }) {
  const [registered, setRegistered] = useState<boolean | null>(null);
  const [available, setAvailable] = useState(true);

  useEffect(() => {
    TaskManager.isTaskRegisteredAsync(MONITOR_TASK).then(setRegistered);
    BackgroundTask.getStatusAsync().then((s) => setAvailable(s === BackgroundTask.BackgroundTaskStatus.Available));
  }, []);

  const set = (patch: Partial<AlertSettings>) => onChange({ ...alerts, ...patch });

  return (
    <Card style={{ gap: Spacing.sm }}>
      <ToggleRow
        label="Health alerts"
        caption={
          !available
            ? 'This phone doesn’t let Cirrus run in the background.'
            : 'Syncs in the background, usually every 15 to 30 min, and tells you about unusual readings.'
        }
        value={!!registered && alerts.enabled}
        onChange={async (on) => {
          set({ enabled: on });
          if (on) setRegistered(await registerMonitorTask());
          else {
            await unregisterMonitorTask();
            setRegistered(false);
          }
        }}
      />
      <Divider />
      <Threshold label="Resting HR above usual by" value={alerts.rhrRiseBpm} unit="bpm" step={1} onChange={(rhrRiseBpm) => set({ rhrRiseBpm })} />
      <Threshold label="HRV drop, in standard deviations" value={alerts.hrvDropSd} unit="" step={0.5} onChange={(hrvDropSd) => set({ hrvDropSd })} />
      <Threshold label="SpO₂ average below" value={alerts.spo2Min} unit="%" step={1} onChange={(spo2Min) => set({ spo2Min })} />
      <Threshold label="Breathing rate up by" value={alerts.respRise} unit="/min" step={0.5} onChange={(respRise) => set({ respRise })} />
      <Threshold label="Skin temp change of" value={alerts.tempDevC} unit="°C" step={0.1} onChange={(tempDevC) => set({ tempDevC })} />
      <Threshold label="Band battery at" value={alerts.batteryMin} unit="%" step={5} onChange={(batteryMin) => set({ batteryMin })} />
      <Threshold label="No band sync for" value={alerts.noSyncHours} unit="h" step={6} onChange={(noSyncHours) => set({ noSyncHours })} />
      {__DEV__ && (
        <Button
          title="Run background task now (debug)"
          kind="secondary"
          onPress={() => BackgroundTask.triggerTaskWorkerForTestingAsync()}
        />
      )}
    </Card>
  );
}

function Threshold({ label, value, unit, step, onChange }: { label: string; value: number; unit: string; step: number; onChange: (v: number) => void }) {
  const fmt = (v: number) => (step < 1 ? v.toFixed(1) : String(v));
  return (
    <Row style={{ justifyContent: 'space-between' }}>
      <T variant="label" style={{ flex: 1 }}>
        {label}
      </T>
      <Row gap={0} style={{ marginRight: -Spacing.xs }}>
        <IconButton icon="remove" label={`Less: ${label}`} disabled={value <= 0} onPress={() => onChange(Math.max(0, Math.round((value - step) * 10) / 10))} />
        <T variant="body" style={{ minWidth: 72, textAlign: 'center', fontWeight: '600', fontVariant: ['tabular-nums'] }}>
          {fmt(value)} {unit}
        </T>
        <IconButton icon="add" label={`More: ${label}`} onPress={() => onChange(Math.round((value + step) * 10) / 10)} />
      </Row>
    </Row>
  );
}
