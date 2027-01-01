import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Colors, Radius, Spacing, Touch } from '@/constants/theme';
import { addDays, friendlyDate, today } from '@/lib/date';
import type { Baseline } from '@/lib/stats';
import { useAppStore } from '@/store/settings';

import { Press } from './press';
import { IconButton, Row, T } from './ui';

/** Day switcher shared by the Overview, Sleep and Strain tabs. */
export function DateNav({ title }: { title: string }) {
  const date = useAppStore((s) => s.selectedDate);
  const setDate = useAppStore((s) => s.setSelectedDate);
  const isToday = date >= today();
  return (
    <View style={styles.dateNav}>
      <T variant="title">{title}</T>
      <Row gap={0} style={{ marginRight: -Spacing.xs }}>
        <IconButton icon="chevron-back" size={18} label="Previous day" onPress={() => setDate(addDays(date, -1))} />
        <Press
          onPress={() => setDate(today())}
          label={isToday ? 'Showing today' : `Showing ${friendlyDate(date)}. Go to today`}
          style={styles.datePill}>
          <T variant="label" color={Colors.text}>
            {friendlyDate(date)}
          </T>
        </Press>
        <IconButton
          icon="chevron-forward"
          size={18}
          label="Next day"
          disabled={isToday}
          onPress={() => setDate(addDays(date, 1))}
        />
      </Row>
    </View>
  );
}

/**
 * Metric tile with the change against the user's own average. `goodWhen` says which direction is good.
 * Changes smaller than `noise` are ordinary day-to-day movement, so they stay grey.
 */
export function StatTile({
  label,
  value,
  unit,
  baseline,
  current,
  goodWhen = 'up',
  noise = 0,
  note,
  metric,
  digits = 0,
}: {
  label: string;
  value: string;
  unit?: string;
  baseline?: Baseline | null;
  current?: number | null;
  goodWhen?: 'up' | 'down' | 'neutral';
  noise?: number;
  /** Shown instead of a change, when a comparison wouldn't be fair. */
  note?: string;
  metric?: string;
  digits?: number;
}) {
  const delta = baseline != null && current != null ? current - baseline.avg : null;
  const flat = delta != null && Math.abs(delta) < 10 ** -digits / 2;
  const up = delta != null && delta > 0;
  const good = delta == null || flat || goodWhen === 'neutral' || Math.abs(delta) < noise ? null : up === (goodWhen === 'up');
  const color = good == null ? Colors.textSecondary : good ? Colors.good : Colors.bad;
  const amount = delta == null ? '' : Math.abs(delta).toLocaleString(undefined, { maximumFractionDigits: digits });
  const spoken = [
    `${label} ${value === '–' ? 'no data' : `${value} ${unit ?? ''}`}`.trim(),
    delta == null ? note : flat ? 'same as your average' : `${amount} ${up ? 'above' : 'below'} your average`,
  ]
    .filter(Boolean)
    .join(', ');

  const body = (
    <>
      <T variant="label" numberOfLines={1}>
        {label}
      </T>
      <Row gap={4} style={{ alignItems: 'baseline', marginTop: 4, flexWrap: 'wrap' }}>
        <T variant="metric" style={value.length > 6 ? { fontSize: 20 } : null}>
          {value}
        </T>
        {unit && value !== '–' ? <T variant="caption">{unit}</T> : null}
      </Row>
      {delta != null ? (
        <Row gap={2} style={{ marginTop: 2 }}>
          <Ionicons name={flat ? 'remove' : up ? 'arrow-up' : 'arrow-down'} size={13} color={color} />
          <T variant="caption" color={color}>
            {flat ? 'average' : amount}
          </T>
        </Row>
      ) : note ? (
        <T variant="caption" style={{ marginTop: 2 }}>
          {note}
        </T>
      ) : null}
    </>
  );
  if (!metric) {
    return (
      <View accessible accessibilityLabel={spoken} style={styles.tile}>
        {body}
      </View>
    );
  }
  return (
    <Press label={`${spoken}. Open history`} onPress={() => router.push({ pathname: '/metric/[key]', params: { key: metric } })} style={styles.tile}>
      {body}
    </Press>
  );
}

export function TileGrid({ children }: { children: React.ReactNode }) {
  return <View style={styles.grid}>{children}</View>;
}

const styles = StyleSheet.create({
  dateNav: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  datePill: {
    minHeight: 40,
    minWidth: Touch,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.full,
    backgroundColor: Colors.card,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  tile: {
    flexBasis: '31%',
    flexGrow: 1,
    backgroundColor: Colors.card,
    borderRadius: Radius.md,
    padding: 12,
  },
});
