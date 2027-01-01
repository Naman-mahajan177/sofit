import { type ReactNode, useState } from 'react';
import { type LayoutChangeEvent, StyleSheet, Text, type TextStyle, View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { Colors, Radius } from '@/constants/theme';
import type { SleepStage, SleepStageType } from '@/db/types';
import { formatClock, minutesOfDay } from '@/lib/date';

import { T } from './ui';

function useWidth(): [number, (e: LayoutChangeEvent) => void] {
  const [width, setWidth] = useState(0);
  return [width, (e) => setWidth(Math.round(e.nativeEvent.layout.width))];
}

export type Point = { label: string; value: number | null };

/** Line chart with a soft fill. Null values break the line. */
export function LineChart({
  data,
  color,
  height = 140,
  baseline,
  showLabels = true,
  format = (v: number) => String(Math.round(v)),
  label,
}: {
  data: Point[];
  color: string;
  /** Read aloud in place of the drawing. */
  label?: string;
  height?: number;
  baseline?: number | null;
  showLabels?: boolean;
  format?: (v: number) => string;
}) {
  const [width, onLayout] = useWidth();
  const values = data.map((d) => d.value).filter((v): v is number => v != null);
  const pad = { top: 12, bottom: showLabels ? 24 : 6, left: 4, right: 40 };
  const innerW = Math.max(1, width - pad.left - pad.right);
  const innerH = height - pad.top - pad.bottom;

  let min = Math.min(...values, baseline ?? Infinity);
  let max = Math.max(...values, baseline ?? -Infinity);
  if (!values.length) [min, max] = [0, 1];
  if (max - min < 1e-6) [min, max] = [min - 1, max + 1];
  const [rawMin, rawMax] = [min, max];
  const span = max - min;
  min -= span * 0.1;
  max += span * 0.1;

  const x = (i: number) => pad.left + (data.length <= 1 ? innerW / 2 : (i / (data.length - 1)) * innerW);
  const y = (v: number) => pad.top + innerH - ((v - min) / (max - min)) * innerH;

  let line = '';
  let area = '';
  let segStart: number | null = null;
  data.forEach((d, i) => {
    if (d.value == null) {
      if (segStart != null) area += `L${x(i - 1)},${pad.top + innerH} L${x(segStart)},${pad.top + innerH} Z `;
      segStart = null;
      return;
    }
    const cmd = segStart == null ? 'M' : 'L';
    if (segStart == null) segStart = i;
    line += `${cmd}${x(i)},${y(d.value)} `;
    area += `${cmd}${x(i)},${y(d.value)} `;
  });
  if (segStart != null) area += `L${x(data.length - 1)},${pad.top + innerH} L${x(segStart)},${pad.top + innerH} Z`;

  const lastIdx = data.map((d) => d.value).findLastIndex((v) => v != null);
  const labelEvery = Math.max(1, Math.ceil(data.length / 7));
  // When callers pre-blank labels (e.g. only every 6 hours), show exactly the non-empty ones.
  const sparse = data.some((d) => !d.label);

  return (
    <View onLayout={onLayout} style={{ height }} accessible accessibilityRole="image" accessibilityLabel={label}>
      {width > 0 && (
        <Svg width={width} height={height}>
          <Defs>
            <LinearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={color} stopOpacity={0.22} />
              <Stop offset="1" stopColor={color} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          {baseline != null && (
            <Line
              x1={pad.left}
              x2={pad.left + innerW}
              y1={y(baseline)}
              y2={y(baseline)}
              stroke={Colors.textMuted}
              strokeDasharray="4 4"
              strokeWidth={1}
            />
          )}
          <Path d={area} fill="url(#fill)" />
          <Path d={line} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" strokeLinecap="round" />
          {lastIdx >= 0 && <Circle cx={x(lastIdx)} cy={y(data[lastIdx].value!)} r={4} fill={color} />}
        </Svg>
      )}
      {width > 0 && values.length > 0 && (
        <>
          <Axis style={{ top: y(rawMax) - 8, right: 0 }}>{format(rawMax)}</Axis>
          <Axis style={{ top: y(rawMin) - 8, right: 0 }}>{format(rawMin)}</Axis>
        </>
      )}
      {showLabels && width > 0 && (
        <View style={[StyleSheet.absoluteFill, { top: height - 18 }]} pointerEvents="none">
          {data.map((d, i) =>
            (sparse ? !!d.label : i % labelEvery === 0 || i === data.length - 1) ? (
              <Axis key={i} style={{ left: Math.max(0, Math.min(width - 48, x(i) - 24)), width: 48, textAlign: i === 0 ? 'left' : 'center' }}>
                {d.label}
              </Axis>
            ) : null,
          )}
        </View>
      )}
    </View>
  );
}

const AXIS_H = 20;

/** Vertical bars. Days without data stay empty; `goal` draws a dashed target line. */
export function BarChart({
  data,
  colors,
  height = 132,
  max,
  goal,
  label,
  empty = 'No data in this period yet.',
  format = (v: number) => String(Math.round(v)),
}: {
  data: Point[];
  colors: string | ((v: number) => string);
  height?: number;
  max?: number;
  goal?: number | null;
  /** What the bars measure, for TalkBack. */
  label: string;
  empty?: string;
  format?: (v: number) => string;
}) {
  const [width, onLayout] = useWidth();
  const values = data.map((d) => d.value).filter((v): v is number => v != null);
  if (!values.length) return <T variant="caption">{empty}</T>;

  const top = max ?? Math.max(1, goal ?? 0, ...values);
  const gap = 6;
  const barW = Math.max(4, (width - gap * (data.length - 1)) / data.length);
  const innerH = height - AXIS_H - 20;
  // With a target line the values go inside the bars, where the line can't run through them.
  const inside = (v: number) => goal != null && (v / top) * innerH >= 28;
  const spoken = `${label}. ${data
    .filter((d) => d.value != null && d.label)
    .map((d) => `${d.label} ${format(d.value!)}`)
    .join(', ')}`;
  return (
    <View onLayout={onLayout} style={{ height }} accessible accessibilityRole="image" accessibilityLabel={spoken}>
      {width > 0 && (
        <>
          <View style={[styles.baseline, { bottom: AXIS_H }]} />
          {goal != null && (
            <Svg width={width} height={2} style={{ position: 'absolute', bottom: AXIS_H + (goal / top) * innerH }}>
              <Line x1={0} x2={width} y1={1} y2={1} stroke={Colors.textMuted} strokeWidth={1} strokeDasharray="4 4" />
            </Svg>
          )}
          {data.map((d, i) => {
            const left = i * (barW + gap);
            return (
              <View key={i} pointerEvents="none">
                {d.value != null && (
                  <View style={{ position: 'absolute', left: left - gap, width: barW + gap * 2, top: 0, height: height - AXIS_H, justifyContent: 'flex-end' }}>
                    {!inside(d.value) && (
                      <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={styles.barValue}>
                        {format(d.value)}
                      </Text>
                    )}
                    <View
                      style={{
                        marginHorizontal: gap,
                        height: Math.max(3, (d.value / top) * innerH),
                        backgroundColor: typeof colors === 'string' ? colors : colors(d.value),
                        borderTopLeftRadius: 4,
                        borderTopRightRadius: 4,
                      }}>
                      {inside(d.value) && (
                        <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.barValue, { color: Colors.background, marginTop: 4, letterSpacing: -0.3 }]}>
                          {format(d.value)}
                        </Text>
                      )}
                    </View>
                  </View>
                )}
                <Axis style={{ top: height - 16, left: left - gap, width: barW + gap * 2, textAlign: 'center' }}>{d.label}</Axis>
              </View>
            );
          })}
        </>
      )}
    </View>
  );
}

const STAGE_ROWS: SleepStageType[] = ['AWAKE', 'REM', 'LIGHT', 'DEEP'];
const STAGE_COLORS: Record<SleepStageType, string> = {
  AWAKE: Colors.stageAwake,
  REM: Colors.stageRem,
  LIGHT: Colors.stageLight,
  DEEP: Colors.stageDeep,
  ASLEEP: Colors.stageLight,
  RESTLESS: Colors.stageAwake,
};

function stageRow(type: SleepStageType): number {
  if (type === 'ASLEEP') return 2;
  if (type === 'RESTLESS') return 0;
  return STAGE_ROWS.indexOf(type);
}

/** Sleep stage timeline: one lane per stage, bars across the night. */
export function Hypnogram({ stages, start, end, height = 150 }: { stages: SleepStage[]; start: string; end: string; height?: number }) {
  const [width, onLayout] = useWidth();
  const t0 = new Date(start).getTime();
  const t1 = new Date(end).getTime();
  const labelW = 52;
  const laneH = (height - 22) / STAGE_ROWS.length;
  const innerW = Math.max(1, width - labelW);
  const x = (t: number) => labelW + ((t - t0) / Math.max(1, t1 - t0)) * innerW;
  return (
    <View
      onLayout={onLayout}
      style={{ height }}
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Sleep stages from ${formatClock(minutesOfDay(start))} to ${formatClock(minutesOfDay(end))}. The totals are listed below.`}>
      {width > 0 && (
        <Svg width={width} height={height - 22}>
          {STAGE_ROWS.map((_, i) => (
            <Line key={i} x1={labelW} x2={width} y1={laneH * (i + 0.5)} y2={laneH * (i + 0.5)} stroke={Colors.border} strokeWidth={1} />
          ))}
          {stages.map((s, i) => {
            const row = stageRow(s.type);
            const x0 = x(new Date(s.start).getTime());
            const x1 = x(new Date(s.end).getTime());
            return (
              <Rect
                key={i}
                x={x0}
                y={laneH * row + laneH * 0.18}
                width={Math.max(1.5, x1 - x0)}
                height={laneH * 0.64}
                rx={2}
                fill={STAGE_COLORS[s.type]}
              />
            );
          })}
        </Svg>
      )}
      {STAGE_ROWS.map((s, i) => (
        <Axis key={s} style={{ left: 0, top: laneH * (i + 0.5) - 8 }}>
          {s === 'AWAKE' ? 'Awake' : s === 'REM' ? 'REM' : s === 'LIGHT' ? 'Light' : 'Deep'}
        </Axis>
      ))}
      <Axis style={{ left: labelW, bottom: 0 }}>{formatClock(minutesOfDay(start))}</Axis>
      <Axis style={{ right: 0, bottom: 0 }}>{formatClock(minutesOfDay(end))}</Axis>
    </View>
  );
}

/** Horizontal stacked bar for time in zones or sleep stages. The list beside it carries the numbers. */
export function StackBar({ parts, height = 12 }: { parts: { value: number; color: string }[]; height?: number }) {
  const shown = parts.filter((p) => p.value > 0);
  return (
    <View style={{ flexDirection: 'row', gap: 2, height, borderRadius: Radius.full, overflow: 'hidden', backgroundColor: Colors.card }} importantForAccessibility="no-hide-descendants">
      {shown.length ? (
        shown.map((p, i) => <View key={i} style={{ flex: p.value, backgroundColor: p.color }} />)
      ) : (
        <View style={{ flex: 1, backgroundColor: Colors.cardRaised }} />
      )}
    </View>
  );
}

function Axis({ children, style }: { children: ReactNode; style: TextStyle }) {
  return (
    <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.axis, style]}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  axis: { position: 'absolute', fontSize: 12, lineHeight: 16, color: Colors.textMuted, fontVariant: ['tabular-nums'] },
  barValue: { fontSize: 12, lineHeight: 16, fontWeight: '600', marginBottom: 2, color: Colors.text, textAlign: 'center', fontVariant: ['tabular-nums'] },
  baseline: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: Colors.outline },
});
