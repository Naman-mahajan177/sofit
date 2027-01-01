import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Image, Linking, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, ReduceMotion } from 'react-native-reanimated';

import { type Brief, ensureMorningBrief, getCachedBrief } from '@/ai/brief';
import { explainAiError } from '@/ai/errors';
import { getAi, PROVIDERS } from '@/ai/providers';
import { BarChart } from '@/components/charts';
import { Markdown } from '@/components/markdown';
import { Press } from '@/components/press';
import { Ring } from '@/components/ring';
import { Button, Card, Choices, IconButton, Notice, Row, SectionHeader, Screen, T, TextButton } from '@/components/ui';
import { DateNav, StatTile, TileGrid } from '@/components/widgets';
import { Colors, Motion, recoveryColor, Spacing } from '@/constants/theme';
import { getCheckIn, getDaily, getDailyRange, getMainSleep, getRecentAlerts, getScore, getScoresRange, saveCheckIn } from '@/db/repo';
import { addDays, formatDuration, friendlyDate, relativeTime, shortDay, today } from '@/lib/date';
import { useData, useSync } from '@/lib/hooks';
import { baselineOf, MIN_BASELINE, round } from '@/lib/stats';
import { parseDetails } from '@/scores/compute';
import { useAppStore } from '@/store/settings';
import { getLastSync, getStoredDevice } from '@/sync/syncEngine';
import { checkWorkouts, getMessageStatus } from '@/workouts/postWorkout';

const FOREGROUND_SYNC_MIN_GAP = 10 * 60_000;

export default function Overview() {
  const date = useAppStore((s) => s.selectedDate);
  const settings = useAppStore((s) => s.settings);
  const bumpData = useAppStore((s) => s.bumpData);
  const { syncing, sync } = useSync();

  // Sync on open and whenever the app returns to the foreground, at most every 10 minutes.
  useEffect(() => {
    const maybeSync = () => {
      const last = getLastSync();
      if (!last || Date.now() - last.at > FOREGROUND_SYNC_MIN_GAP) sync({ quiet: true });
      // Covers coming back from the phone's settings after allowing notifications.
      else checkWorkouts().then(() => bumpData()).catch(() => {});
    };
    maybeSync();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && maybeSync());
    return () => sub.remove();
  }, [sync, bumpData]);

  const data = useData(() => {
    const score = getScore(date);
    const day = getDaily(date);
    const history = getDailyRange(addDays(date, -30), addDays(date, -1));
    const week = getScoresRange(addDays(date, -6), date);
    return {
      score,
      details: parseDetails(score?.details_json),
      day,
      sleep: getMainSleep(date),
      base: {
        hrv: baselineOf(history.map((h) => h.hrv)),
        rhr: baselineOf(history.map((h) => h.rhr)),
        resp: baselineOf(history.map((h) => h.resp)),
        spo2: baselineOf(history.map((h) => h.spo2)),
        steps: baselineOf(history.map((h) => h.steps)),
      },
      week: Array.from({ length: 7 }, (_, i) => {
        const d = addDays(date, i - 6);
        return { label: shortDay(d), value: week.find((w) => w.date === d)?.recovery ?? null };
      }),
      device: getStoredDevice(),
      lastSync: getLastSync(),
      checkIn: getCheckIn(date),
      messages: getMessageStatus(),
      alerts: getRecentAlerts(3).filter((a) => Date.now() - a.ts < 3 * 86_400_000),
    };
  });

  const { score, details, day, sleep, base } = data;
  // Today's recovery stays hidden until the morning rating, so the score can't sway the answer.
  const askFirst = date === today() && score?.recovery != null && data.checkIn == null;
  const recovery = askFirst ? null : (score?.recovery ?? null);
  const isToday = date === today();
  const tempDev = day?.temp_nightly != null && day.temp_baseline != null ? day.temp_nightly - day.temp_baseline : null;

  return (
    <Screen refreshing={syncing} onRefresh={() => sync()}>
      <Row style={{ justifyContent: 'space-between', marginBottom: -Spacing.md }}>
        <Row gap={6}>
          <Image source={require('../../../assets/images/mark.png')} style={{ width: 28, height: 28 }} accessible={false} />
          <T variant="heading">Cirrus</T>
        </Row>
        <Row gap={0} style={{ marginRight: -Spacing.xs }}>
          <IconButton icon="alarm-outline" label="Alarms and sleep plan" onPress={() => router.push('/alarm')} />
          <IconButton icon="settings-outline" label="Settings" onPress={() => router.push('/settings')} />
        </Row>
      </Row>
      <DateNav title="Overview" />

      {askFirst && <CheckInCard date={date} />}

      {data.messages?.state === 'blocked' && settings.workoutMessages && (
        <Card>
          <Notice
            icon="notifications-off-outline"
            text={`Android is blocking notifications from Cirrus, so your ${data.messages.workout} message is waiting. Allow notifications and it will arrive.`}
            action={<Button title="Open notification settings" kind="secondary" onPress={() => Linking.openSettings()} />}
          />
        </Card>
      )}

      <Card style={{ paddingVertical: Spacing.lg }}>
        <View style={styles.rings}>
          <Press label={`Sleep ${score?.sleep_perf != null ? `${score.sleep_perf} percent` : 'no score'}`} onPress={() => router.push('/sleep')} style={styles.ringCol}>
            <Ring size={92} stroke={8} progress={(score?.sleep_perf ?? 0) / 100} color={Colors.sleep}>
              <T variant="metric">{score?.sleep_perf != null ? `${score.sleep_perf}%` : '–'}</T>
            </Ring>
            <T variant="label">Sleep</T>
          </Press>
          <Press
            label={`Recovery ${recovery != null ? `${recovery} percent` : askFirst ? 'hidden until you rate how you feel' : 'no score yet'}`}
            onPress={() => router.push({ pathname: '/metric/[key]', params: { key: 'recovery' } })}
            style={styles.ringCol}>
            <Ring size={128} stroke={11} progress={(recovery ?? 0) / 100} color={recoveryColor(recovery)}>
              <T variant="title" style={{ fontSize: 34 }} color={recovery == null ? Colors.textMuted : Colors.text}>
                {recovery != null ? `${recovery}%` : '–'}
              </T>
            </Ring>
            <T variant="label">Recovery</T>
          </Press>
          <Press label={`Strain ${score?.strain != null ? `${score.strain.toFixed(1)} of 21` : 'no score'}`} onPress={() => router.push('/strain')} style={styles.ringCol}>
            <Ring size={92} stroke={8} progress={(score?.strain ?? 0) / 21} color={Colors.strain}>
              <T variant="metric">{score?.strain != null ? score.strain.toFixed(1) : '–'}</T>
            </Ring>
            <T variant="label">Strain</T>
          </Press>
        </View>
        <T variant="caption" style={{ textAlign: 'center', marginTop: Spacing.md }}>
          {askFirst
            ? 'Recovery is ready. Rate how you feel to see it.'
            : recoveryCaption(date, recovery, details.recovery?.baselineDays ?? 0, details.recovery?.hrvZ ?? null)}
        </T>
      </Card>

      {date === today() && !askFirst && <BriefCard />}

      {data.alerts.map((a) => (
        <Card key={a.id} style={{ gap: 4 }}>
          <Row>
            <Ionicons name="warning-outline" size={18} color={Colors.warning} />
            <T variant="heading" style={{ flex: 1 }}>
              {a.title}
            </T>
          </Row>
          <T variant="caption">{a.body}</T>
        </Card>
      ))}

      <SectionHeader title="Vitals" right={<T variant="caption">{base.hrv ? 'vs your 30-day average' : `Averages after ${MIN_BASELINE} nights`}</T>} />
      <TileGrid>
        <StatTile label="HRV" value={day?.hrv != null ? String(Math.round(day.hrv)) : '–'} unit="ms" current={day?.hrv} baseline={base.hrv} noise={5} metric="hrv" />
        <StatTile label="Resting HR" value={day?.rhr != null ? String(Math.round(day.rhr)) : '–'} unit="bpm" current={day?.rhr} baseline={base.rhr} noise={3} goodWhen="down" metric="rhr" />
        <StatTile label="Breathing" value={day?.resp != null ? day.resp.toFixed(1) : '–'} unit="/min" current={day?.resp} baseline={base.resp} noise={1} goodWhen="down" metric="resp" digits={1} />
        <StatTile label="SpO₂" value={day?.spo2 != null ? day.spo2.toFixed(1) : '–'} unit="%" current={day?.spo2} baseline={base.spo2} noise={1} metric="spo2" digits={1} />
        <StatTile
          label="Skin temp"
          value={tempDev != null ? `${tempDev > 0 ? '+' : ''}${tempDev.toFixed(1)}` : '–'}
          unit="°C"
          goodWhen="neutral"
          metric="temp_nightly"
        />
        <StatTile label="VO₂ max" value={day?.vo2max != null ? String(round(day.vo2max, 1)) : '–'} unit="" metric="vo2max" />
      </TileGrid>

      <SectionHeader title="Activity" right={isToday ? <T variant="caption">So far today</T> : null} />
      <TileGrid>
        <StatTile
          label="Steps"
          value={day?.steps != null ? day.steps.toLocaleString() : '–'}
          current={day?.steps}
          baseline={isToday ? null : base.steps}
          note={isToday && base.steps ? `usual ${Math.round(base.steps.avg).toLocaleString()}` : undefined}
          noise={1000}
          metric="steps"
        />
        <StatTile label="Calories" value={day?.calories != null ? Math.round(day.calories).toLocaleString() : '–'} unit="kcal" metric="calories" />
        <StatTile
          label="Active zone"
          value={day ? String((day.azm_fat ?? 0) + (day.azm_cardio ?? 0) + (day.azm_peak ?? 0)) : '–'}
          unit="min"
          metric="azm"
        />
      </TileGrid>

      <SectionHeader title="Last night" />
      <Card onPress={() => router.push('/sleep')} label={`Last night: ${formatDuration(sleep?.minutes_asleep)} asleep, need ${formatDuration(score?.sleep_need)}. Open sleep`}>
        <Row style={{ justifyContent: 'space-between' }}>
          <View>
            <T variant="metric">{formatDuration(sleep?.minutes_asleep)}</T>
            <T variant="caption">asleep, need {formatDuration(score?.sleep_need)}</T>
          </View>
          <Ionicons name="chevron-forward" size={18} color={Colors.textSecondary} />
        </Row>
      </Card>

      <SectionHeader title="Recovery this week" />
      <Card>
        <BarChart
          data={data.week}
          colors={recoveryColor}
          max={100}
          label="Recovery by day"
          empty="Your scores show up here once recovery has calibrated."
        />
      </Card>

      <DeviceCard device={data.device} lastSyncAt={data.lastSync?.at ?? null} errors={data.lastSync?.errors ?? []} syncing={syncing} />
    </Screen>
  );
}

function CheckInCard({ date }: { date: string }) {
  const bumpData = useAppStore((s) => s.bumpData);
  const save = (feel: number) => {
    saveCheckIn(date, feel);
    bumpData();
  };
  return (
    <Card style={{ gap: Spacing.sm }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <T variant="heading">How recovered do you feel?</T>
        <TextButton title="Skip" onPress={() => save(0)} color={Colors.textSecondary} />
      </Row>
      <Choices
        options={[1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) }))}
        value={null}
        onChange={save}
        describe={(o) => `${o.value} of 5${o.value === 1 ? ', wrecked' : o.value === 5 ? ', great' : ''}`}
      />
      <Row style={{ justifyContent: 'space-between' }}>
        <T variant="caption">Wrecked</T>
        <T variant="caption">Great</T>
      </Row>
    </Card>
  );
}

function recoveryCaption(date: string, recovery: number | null, baselineDays: number, hrvZ: number | null): string {
  if (recovery == null) {
    return baselineDays < 4
      ? date === today()
        ? `Still learning what’s normal for you. Wear the band every night and your first score should arrive on ${friendlyDate(addDays(date, MIN_BASELINE - baselineDays))}.`
        : 'No score for this day. Cirrus didn’t have enough earlier nights to compare with.'
      : 'No HRV for this night yet. Wear the band to sleep and sync.';
  }
  const hrvNote = hrvZ == null ? '' : hrvZ > 0.5 ? ' HRV is above your baseline.' : hrvZ < -0.5 ? ' HRV is below your baseline.' : ' HRV is near your baseline.';
  if (recovery >= 67) return `You’re ready for a hard day.${hrvNote}`;
  if (recovery >= 34) return `Moderate recovery: train, but hold something back.${hrvNote}`;
  return `Low recovery: put rest and sleep first today.${hrvNote}`;
}

function BriefCard() {
  const profile = useAppStore((s) => s.profile);
  const settings = useAppStore((s) => s.settings);
  const bumpData = useAppStore((s) => s.bumpData);
  const brief = useData<Brief | null>(() => getCachedBrief());
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const service = PROVIDERS[settings.aiProvider].name;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Re-read on focus so a key added in Settings takes effect right away.
  useFocusEffect(
    useCallback(() => {
      getAi(settings).then((ai) => setHasKey(!!ai));
    }, [settings]),
  );

  if (!settings.morningBrief || hasKey === null) return null;

  const generate = async () => {
    if (!profile) return;
    setLoading(true);
    setError(null);
    try {
      const b = await ensureMorningBrief(profile, settings, true);
      if (!b) setError('Last night’s sleep hasn’t synced yet. Open Google Health, then pull down to refresh.');
      bumpData();
    } catch (e) {
      setError(explainAiError(e, service));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card style={{ gap: Spacing.sm }}>
      <Row style={{ justifyContent: 'space-between', minHeight: 40 }}>
        <Row gap={8}>
          <Ionicons name="sparkles" size={16} color={Colors.accent} />
          <T variant="heading">Morning brief</T>
        </Row>
        {hasKey && (
          <TextButton
            title={loading ? 'Writing…' : brief ? 'Refresh' : 'Write it now'}
            label={brief ? 'Refresh the morning brief' : 'Write the morning brief now'}
            onPress={generate}
            disabled={loading}
          />
        )}
      </Row>
      {!hasKey ? (
        <>
          <T variant="caption">Add an AI key to get a short summary each morning.</T>
          <Button title="Set up AI" kind="secondary" onPress={() => router.push('/settings')} />
        </>
      ) : brief ? (
        <Animated.View key={brief.at} entering={FadeIn.duration(Motion.fade).reduceMotion(ReduceMotion.Never)} style={{ gap: Spacing.sm }}>
          <Markdown text={brief.text} />
          <T variant="caption">Written {relativeTime(brief.at)}</T>
        </Animated.View>
      ) : error ? null : (
        <T variant="caption">Written once last night’s sleep has synced.</T>
      )}
      {error ? <Notice tone="danger" text={error} /> : null}
    </Card>
  );
}

function DeviceCard({
  device,
  lastSyncAt,
  errors,
  syncing,
}: {
  device: ReturnType<typeof getStoredDevice>;
  lastSyncAt: number | null;
  errors: string[];
  syncing: boolean;
}) {
  const battery = device?.batteryLevel ?? null;
  const batteryIcon = battery == null ? 'battery-dead-outline' : battery > 60 ? 'battery-full' : battery > 20 ? 'battery-half' : 'battery-dead';
  return (
    <Card style={{ gap: 6 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Row>
          <Ionicons name="watch-outline" size={18} color={Colors.text} />
          <T variant="heading">
            {device?.deviceVersion ?? 'Fitbit Air'}
          </T>
        </Row>
        <Row gap={4}>
          <Ionicons name={batteryIcon} size={18} color={battery != null && battery <= 20 ? Colors.danger : Colors.textSecondary} />
          <T variant="caption">{battery != null ? `${battery}%` : '–'}</T>
        </Row>
      </Row>
      <T variant="caption">
        Band synced {relativeTime(device?.lastSyncTime)}. Cirrus synced {syncing ? 'just now' : relativeTime(lastSyncAt)}.
      </T>
      {errors.length > 0 && (
        <T variant="caption" color={Colors.warning} numberOfLines={3}>
          {errors.length === 1 ? '1 kind of data' : `${errors.length} kinds of data`} didn’t sync last time. Pull down to try again. ({errors[0]})
        </T>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  rings: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  ringCol: { alignItems: 'center', gap: 8 },
});
