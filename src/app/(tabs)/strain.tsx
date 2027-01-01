import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { View } from 'react-native';

import { BarChart, LineChart, StackBar } from '@/components/charts';
import { Ring } from '@/components/ring';
import { Card, Choices, Row, SectionHeader, Screen, T, TextButton } from '@/components/ui';
import { DateNav, StatTile, TileGrid } from '@/components/widgets';
import { Colors, Spacing } from '@/constants/theme';
import { getDaily, getHrMinutes, getNotes, getScore, getScoresRange, getWorkoutsRange, saveNote } from '@/db/repo';
import { addDays, formatClock, formatDuration, minutesOfDay, parseIsoDate, shortDay } from '@/lib/date';
import { useData, useSync } from '@/lib/hooks';
import { parseDetails } from '@/scores/compute';
import { type Profile, useAppStore } from '@/store/settings';
import { isStrength, isWalk } from '@/workouts/merge';
import { strainForWorkout } from '@/workouts/postWorkout';
import { sessionLoad, workoutName } from '@/workouts/summary';

const ZONE_NAMES = ['Zone 1, 50 to 60%', 'Zone 2, 60 to 70%', 'Zone 3, 70 to 80%', 'Zone 4, 80 to 90%', 'Zone 5, above 90%'];

export default function StrainScreen() {
  const date = useAppStore((s) => s.selectedDate);
  const profile = useAppStore((s) => s.profile);
  const { syncing, sync } = useSync();

  const data = useData(() => {
    const score = getScore(date);
    const start = parseIsoDate(date).getTime() / 1000;
    const minutes = getHrMinutes(start, start + 86400);
    // Five-minute averages keep the chart readable.
    const buckets: { label: string; value: number | null }[] = [];
    for (let t = start; t < start + 86400; t += 300) {
      const inBucket = minutes.filter((m) => m.ts >= t && m.ts < t + 300);
      const hour = Math.floor((t - start) / 3600);
      buckets.push({
        label: (t - start) % (6 * 3600) === 0 ? `${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}` : '',
        value: inBucket.length ? inBucket.reduce((s, m) => s + m.bpm, 0) / inBucket.length : null,
      });
    }
    const lastData = buckets.map((b) => b.value).findLastIndex((v) => v != null);
    const scores = getScoresRange(addDays(date, -13), date);
    return {
      score,
      details: parseDetails(score?.details_json).strain,
      day: getDaily(date),
      hr: lastData >= 0 ? buckets.slice(0, lastData + 1) : [],
      maxBpm: minutes.length ? Math.max(...minutes.map((m) => m.bpm_max ?? m.bpm)) : null,
      workouts: workoutsFor(date, profile),
      chart: Array.from({ length: 14 }, (_, i) => {
        const d = addDays(date, i - 13);
        return { label: i % 2 === 1 ? shortDay(d) : '', value: scores.find((s) => s.date === d)?.strain ?? null };
      }),
    };
  });

  const { score, details, day } = data;
  const strain = score?.strain ?? null;
  const zoneTotal = details?.zoneMinutes.reduce((a, b) => a + b, 0) ?? 0;

  return (
    <Screen refreshing={syncing} onRefresh={() => sync()}>
      <DateNav title="Strain" />
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.lg }}>
        <Ring size={110} stroke={10} progress={(strain ?? 0) / 21} color={Colors.strain}>
          <T variant="title" style={{ fontSize: 30 }}>
            {strain != null ? strain.toFixed(1) : '–'}
          </T>
        </Ring>
        <View style={{ flex: 1, gap: 4 }}>
          <T variant="label">Day strain</T>
          <T variant="heading">{strainLabel(strain)}</T>
          <T variant="caption">
            {details?.source === 'estimated'
              ? 'Estimated from zone minutes and steps. Minute-by-minute heart rate is kept for 14 days.'
              : details
                ? `From ${formatDuration(zoneTotal)} above half of your max heart rate (${details.maxHr} bpm).`
                : 'No activity data for this day yet.'}
          </T>
        </View>
      </Card>

      {details?.source === 'heart-rate' && zoneTotal > 0 && (
        <>
          <SectionHeader title="Heart-rate zones" />
          <Card style={{ gap: Spacing.sm }}>
            <StackBar parts={details.zoneMinutes.map((v, i) => ({ value: v, color: Colors.zones[i] }))} />
            {details.zoneMinutes.map((m, i) => (
              <Row key={i} style={{ justifyContent: 'space-between' }}>
                <Row gap={6}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: Colors.zones[i] }} />
                  <T variant="caption">{ZONE_NAMES[i]}</T>
                </Row>
                <T variant="body">{formatDuration(m)}</T>
              </Row>
            ))}
          </Card>
        </>
      )}

      {data.hr.length > 0 && (
        <>
          <SectionHeader title="Heart rate" right={data.maxBpm ? <T variant="caption">Peak {Math.round(data.maxBpm)} bpm</T> : null} />
          <Card style={{ gap: Spacing.sm }}>
            <LineChart
              data={data.hr}
              color={Colors.heart}
              height={150}
              baseline={day?.rhr ?? null}
              label={`Heart rate through the day${data.maxBpm ? `, peak ${Math.round(data.maxBpm)} beats per minute` : ''}`}
            />
            <T variant="caption">5-minute averages.{day?.rhr != null ? ` The dashed line is your resting rate, ${Math.round(day.rhr)} bpm.` : ''}</T>
          </Card>
        </>
      )}

      <SectionHeader title="Activity" />
      <TileGrid>
        <StatTile label="Steps" value={day?.steps != null ? day.steps.toLocaleString() : '–'} metric="steps" />
        <StatTile label="Calories" value={day?.calories != null ? Math.round(day.calories).toLocaleString() : '–'} unit="kcal" metric="calories" />
        <StatTile label="Distance" value={day?.distance_m != null ? (day.distance_m / 1000).toFixed(1) : '–'} unit="km" />
        <StatTile label="Fat burn" value={String(day?.azm_fat ?? '–')} unit="min" />
        <StatTile label="Cardio" value={String(day?.azm_cardio ?? '–')} unit="min" />
        <StatTile label="Peak" value={String(day?.azm_peak ?? '–')} unit="min" />
      </TileGrid>

      <SectionHeader title="Workouts" />
      {data.workouts.length === 0 ? (
        <Card>
          <T variant="caption">No workouts recorded on this day.</T>
        </Card>
      ) : (
        data.workouts.map((x) => <WorkoutCard key={x.w.id} {...x} />)
      )}

      <SectionHeader title="Last 14 days" />
      <Card>
        <BarChart data={data.chart} colors={Colors.strain} max={21} label="Strain by day" format={(v) => v.toFixed(0)} />
      </Card>
    </Screen>
  );
}

function workoutsFor(date: string, profile: Profile | null) {
  const notes = getNotes();
  return getWorkoutsRange(date, date).map((w) => ({
    w,
    hr: profile ? strainForWorkout(w, profile) : null,
    effort: notes.find((n) => n.start === w.start)?.effort ?? null,
  }));
}

type WorkoutItem = ReturnType<typeof workoutsFor>[number];

function WorkoutCard({ w, hr, effort }: WorkoutItem) {
  const bumpData = useAppStore((s) => s.bumpData);
  const [editing, setEditing] = useState(false);
  const facts = [
    formatDuration(w.duration_s != null ? w.duration_s / 60 : null),
    hr ? `average ${hr.avgHr}, peak ${hr.peakHr} bpm` : w.avg_hr ? `average ${Math.round(w.avg_hr)} bpm` : null,
    w.calories ? `${Math.round(w.calories)} kcal` : null,
    w.distance_m ? `${(w.distance_m / 1000).toFixed(2)} km` : null,
  ].filter(Boolean);
  const rate = (n: number) => {
    saveNote(w.start, { effort: n, strength: isStrength(w) ? 1 : 0, ...(hr?.complete ? { strain: hr.strain } : {}) });
    setEditing(false);
    bumpData();
  };
  return (
    <Card style={{ gap: Spacing.sm }}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <Row style={{ flex: 1 }}>
          <Ionicons name={isStrength(w) ? 'barbell-outline' : 'fitness-outline'} size={20} color={Colors.strain} />
          <T variant="heading" style={{ flex: 1 }}>
            {workoutName(w)}
          </T>
        </Row>
        <T variant="caption" style={{ lineHeight: 22 }}>
          {formatClock(minutesOfDay(w.start))}
          {w.source && w.source !== 'band' ? `, ${w.source}` : ''}
        </T>
      </Row>
      <T variant="caption">{facts.join(', ')}</T>
      {hr?.complete ? (
        <Row gap={6} style={{ alignItems: 'baseline' }}>
          <T variant="metric">{hr.strain.toFixed(1)}</T>
          <T variant="caption">workout strain</T>
        </Row>
      ) : (
        <T variant="caption">Your band hasn’t sent the full heart rate for this one, so there’s no workout strain.</T>
      )}
      {isWalk(w) ? null : effort && !editing ? (
        <Row style={{ justifyContent: 'space-between' }}>
          <T variant="body">
            Effort {effort}/10 · load {sessionLoad(effort, w)}
          </T>
          <TextButton title="Change" label="Change the effort rating" onPress={() => setEditing(true)} />
        </Row>
      ) : (
        <View style={{ gap: Spacing.sm }}>
          <T variant="label">How hard was it?</T>
          <Choices
            options={[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => ({ value: n, label: String(n) }))}
            value={effort}
            onChange={rate}
            columns={5}
            describe={(o) => `${o.value} of 10`}
          />
          <T variant="caption">1 is very easy, 10 is all you had.</T>
        </View>
      )}
    </Card>
  );
}

function strainLabel(strain: number | null): string {
  if (strain == null) return '–';
  if (strain < 8) return 'Light';
  if (strain < 14) return 'Moderate';
  if (strain < 18) return 'Strenuous';
  return 'All out';
}
