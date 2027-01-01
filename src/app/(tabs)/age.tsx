import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { View } from 'react-native';

import { Button, Card, Row, SectionHeader, Screen, T } from '@/components/ui';
import { Colors, Spacing } from '@/constants/theme';
import { addDays, friendlyDate, today } from '@/lib/date';
import { useData, useSync } from '@/lib/hooks';
import { AGE_MIN_NIGHTS, type AgeFactor, PACE_MIN_NIGHTS } from '@/scores/age';
import { getAgeSummary } from '@/scores/compute';
import { useAppStore } from '@/store/settings';

export default function AgeScreen() {
  const profile = useAppStore((s) => s.profile)!;
  const { syncing, sync } = useSync();
  const age = useData(() => getAgeSummary(profile));

  const nightsLeft = AGE_MIN_NIGHTS - age.nights;
  const younger = age.offset < 0;
  const deltaColor = age.offset === 0 ? Colors.textSecondary : younger ? Colors.good : Colors.bad;
  const sorted = [...age.factors].sort((a, b) => a.years - b.years);

  return (
    <Screen refreshing={syncing} onRefresh={() => sync()}>
      <T variant="title" style={{ minHeight: 48, lineHeight: 48 }}>
        Cirrus Age
      </T>
      {!age.ready ? (
        <Card style={{ gap: Spacing.md, paddingVertical: Spacing.lg }}>
          <View style={{ gap: 4 }}>
            <T variant="heading">{nightsLeft === 1 ? 'One more night with the band' : `${nightsLeft} more nights with the band`}</T>
            <T variant="caption">
              A few nights say more about last week than about you, so the number waits until there are {AGE_MIN_NIGHTS}. If you wear it every
              night, it appears on {friendlyDate(addDays(today(), nightsLeft))}.
            </T>
          </View>
          <Row gap={6} style={{ alignSelf: 'stretch' }}>
            {Array.from({ length: AGE_MIN_NIGHTS }, (_, i) => (
              <View key={i} style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: i < age.nights ? Colors.age : Colors.cardRaised }} />
            ))}
          </Row>
          <T variant="caption">
            {age.nights} of {AGE_MIN_NIGHTS} nights
          </T>
        </Card>
      ) : (
        <>
          <Card style={{ alignItems: 'center', paddingVertical: Spacing.lg, gap: 4 }}>
            <T variant="display">{age.bioAge.toFixed(1)}</T>
            <Row gap={6} style={{ flexShrink: 1 }}>
              {age.offset !== 0 && <Ionicons name={younger ? 'arrow-down' : 'arrow-up'} size={16} color={deltaColor} />}
              <T variant="body" color={deltaColor} style={{ fontWeight: '600', flexShrink: 1, textAlign: 'center' }}>
                {age.offset === 0
                  ? `The same as your age of ${age.chronological}`
                  : `${Math.abs(age.offset).toFixed(1)} years ${younger ? 'younger' : 'older'} than your age of ${age.chronological}`}
              </T>
            </Row>
            {age.pace != null ? (
              <View style={{ marginTop: Spacing.md, alignItems: 'center' }}>
                <T variant="label">Pace of aging</T>
                <T variant="metric">{age.pace.toFixed(1)}×</T>
                <T variant="caption" style={{ textAlign: 'center' }}>
                  {age.pace < 1 ? 'Slower than the calendar' : age.pace > 1 ? 'Faster than the calendar' : 'In line with the calendar'}, comparing the last 30
                  days with the six months before.
                </T>
              </View>
            ) : (
              <T variant="caption" style={{ textAlign: 'center', marginTop: Spacing.sm }}>
                Pace of aging needs {PACE_MIN_NIGHTS} nights this month and {PACE_MIN_NIGHTS} from earlier months to compare.
              </T>
            )}
          </Card>

          <SectionHeader title="What’s behind it" right={<T variant="caption">30-day averages</T>} />
          <Card style={{ gap: Spacing.md }}>
            {sorted.map((f) => (
              <FactorRow key={f.key} factor={f} />
            ))}
          </Card>

          <Button
            title="Ask the coach how to lower it"
            icon="sparkles-outline"
            kind="secondary"
            onPress={() =>
              router.push({
                pathname: '/coach',
                params: { q: 'Look at my Cirrus Age breakdown. Which 2 factors would lower it the most, and what exactly should I do for the next 4 weeks?' },
              })
            }
          />
        </>
      )}
      <T variant="caption">
        Cirrus Age is a fitness estimate built from population norms for VO₂ max, resting heart rate, HRV, sleep,
        activity and body mass index (BMI). It is not a medical measurement.
      </T>
    </Screen>
  );
}

function FactorRow({ factor }: { factor: AgeFactor }) {
  const color = factor.status === 'good' ? Colors.good : factor.status === 'poor' ? Colors.bad : Colors.textSecondary;
  const unit = factor.unit === '%' ? '%' : factor.unit ? ` ${factor.unit}` : '';
  // Bar extends left (younger) or right (older) from the centre, scaled to ±3 years.
  const width = `${Math.min(50, (Math.abs(factor.years) / 3) * 50)}%` as const;
  return (
    <View accessible style={{ gap: 6 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <T variant="body" style={{ fontWeight: '600', flex: 1 }}>
          {factor.label}
        </T>
        <T variant="body" color={color} style={{ fontWeight: '700' }}>
          {factor.years > 0 ? '+' : ''}
          {factor.years.toFixed(1)} years
        </T>
      </Row>
      <View style={{ height: 6, backgroundColor: Colors.cardRaised, borderRadius: 3, flexDirection: 'row' }}>
        <View style={{ flex: 1, alignItems: 'flex-end' }}>
          {factor.years < 0 && <View style={{ width, height: 6, backgroundColor: color, borderRadius: 3 }} />}
        </View>
        <View style={{ width: 2, backgroundColor: Colors.textMuted }} />
        <View style={{ flex: 1 }}>
          {factor.years > 0 && <View style={{ width, height: 6, backgroundColor: color, borderRadius: 3 }} />}
        </View>
      </View>
      <T variant="caption">
        {factor.value.toLocaleString()}
        {unit}, target {factor.target.replace('> ', 'above ').replace('< ', 'below ').replace('–', ' to ')}
        {unit}
      </T>
    </View>
  );
}
