import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps, ReactNode } from 'react';
import {
  ActivityIndicator,
  Platform,
  RefreshControl,
  ScrollView,
  type StyleProp,
  StyleSheet,
  Switch,
  Text,
  type TextProps,
  View,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Colors, Radius, Spacing, Touch } from '@/constants/theme';

import { Press } from './press';

export type IconName = ComponentProps<typeof Ionicons>['name'];

type Variant = 'display' | 'title' | 'section' | 'heading' | 'body' | 'caption' | 'label' | 'metric';

const variants = StyleSheet.create({
  display: { fontSize: 56, fontWeight: '800', color: Colors.text, letterSpacing: -1.5 },
  title: { fontSize: 28, fontWeight: '800', color: Colors.text, letterSpacing: -0.5 },
  section: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: Colors.text },
  heading: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: Colors.text },
  body: { fontSize: 16, lineHeight: 23, color: Colors.text },
  caption: { fontSize: 13, lineHeight: 18, color: Colors.textSecondary },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: Colors.textSecondary },
  metric: { fontSize: 24, fontWeight: '800', color: Colors.text, fontVariant: ['tabular-nums'] },
});

/** Large figures sit in fixed shapes, so they grow less than running text does. */
const MAX_SCALE: Partial<Record<Variant, number>> = { display: 1.2, title: 1.2, metric: 1.2 };

export function T({ variant = 'body', color, style, ...rest }: TextProps & { variant?: Variant; color?: string }) {
  return (
    <Text
      maxFontSizeMultiplier={MAX_SCALE[variant]}
      accessibilityRole={variant === 'section' || variant === 'title' ? 'header' : undefined}
      {...rest}
      style={[variants[variant], color ? { color } : null, style]}
    />
  );
}

/**
 * Page frame. The status bar strip stays clear: content scrolls under the page edge, not under the clock.
 * Set `header` on pages that have a native title bar, which already covers that strip.
 */
export function Screen({
  children,
  refreshing,
  onRefresh,
  scroll = true,
  header = false,
}: {
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  scroll?: boolean;
  header?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const frame = [styles.screen, { paddingTop: header ? 0 : insets.top }];
  if (!scroll) return <View style={frame}>{children}</View>;
  // Android's tab bar sits below the page; on iOS the page runs behind it.
  const bottom = header ? insets.bottom + Spacing.xl : Platform.OS === 'ios' ? insets.bottom + 100 : Spacing.lg;
  return (
    <View style={frame}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[styles.content, { paddingBottom: bottom }]}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={!!refreshing}
              onRefresh={onRefresh}
              tintColor={Colors.textSecondary}
              colors={[Colors.accent]}
              progressBackgroundColor={Colors.cardRaised}
            />
          ) : undefined
        }>
        {children}
      </ScrollView>
    </View>
  );
}

export function Card({
  children,
  style,
  onPress,
  label,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
  label?: string;
}) {
  if (onPress) {
    return (
      <Press onPress={onPress} label={label} style={[styles.card, style]}>
        {children}
      </Press>
    );
  }
  return <View style={[styles.card, style]}>{children}</View>;
}

export function SectionHeader({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <View style={styles.sectionHeader}>
      <T variant="section">{title}</T>
      {right}
    </View>
  );
}

export function Row({ children, style, gap = Spacing.sm }: { children: ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, style]}>{children}</View>;
}

/** Round icon button. The circle is 40dp; the touch area is the full 48dp. */
export function IconButton({
  icon,
  label,
  onPress,
  color = Colors.text,
  size = 20,
  disabled,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  color?: string;
  size?: number;
  disabled?: boolean;
}) {
  return (
    <Press onPress={onPress} label={label} disabled={disabled} style={styles.iconTarget}>
      <View style={styles.iconButton}>
        <Ionicons name={icon} size={size} color={color} />
      </View>
    </Press>
  );
}

/** A text action inside a card, such as "Refresh" or "Edit". */
export function TextButton({
  title,
  onPress,
  color = Colors.text,
  disabled,
  label,
}: {
  title: string;
  onPress: () => void;
  color?: string;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <Press onPress={onPress} disabled={disabled} label={label ?? title} hitSlop={4} style={styles.textButton}>
      <T variant="label" color={color}>
        {title}
      </T>
    </Press>
  );
}

export function Button({
  title,
  onPress,
  kind = 'primary',
  loading,
  disabled,
  icon,
}: {
  title: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'danger';
  loading?: boolean;
  disabled?: boolean;
  icon?: IconName;
}) {
  const bg = kind === 'primary' ? Colors.text : kind === 'danger' ? Colors.dangerSurface : Colors.cardRaised;
  const fg = kind === 'primary' ? Colors.background : kind === 'danger' ? Colors.danger : Colors.text;
  return (
    <Press
      onPress={onPress}
      label={title}
      state={{ busy: !!loading }}
      disabled={disabled || loading}
      style={[styles.button, { backgroundColor: bg }]}>
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <Row gap={8}>
          {icon && <Ionicons name={icon} size={18} color={fg} />}
          <Text style={[styles.buttonText, { color: fg }]}>{title}</Text>
        </Row>
      )}
    </Press>
  );
}

export function Chip({ label, active, onPress, a11y }: { label: string; active?: boolean; onPress?: () => void; a11y?: string }) {
  return (
    <Press
      onPress={onPress}
      haptic
      label={a11y ?? label}
      state={{ selected: !!active }}
      style={[styles.chip, active && styles.chipActive]}>
      <Text style={[styles.chipText, active && { color: Colors.background }]}>{label}</Text>
    </Press>
  );
}

/** Evenly split choices, e.g. a 1 to 10 rating or two providers. */
export function Choices<V extends string | number>({
  options,
  value,
  onChange,
  columns,
  describe,
}: {
  options: { value: V; label: string }[];
  value: V | null;
  onChange: (v: V) => void;
  columns?: number;
  describe?: (o: { value: V; label: string }) => string;
}) {
  const per = columns ?? options.length;
  const rows = Array.from({ length: Math.ceil(options.length / per) }, (_, i) => options.slice(i * per, (i + 1) * per));
  return (
    <View style={{ gap: Spacing.sm }} accessibilityRole="radiogroup">
      {rows.map((row, i) => (
        <Row key={i}>
          {row.map((o) => {
            const active = o.value === value;
            return (
              <Press
                key={o.value}
                role="radio"
                haptic
                label={describe?.(o) ?? o.label}
                state={{ checked: active }}
                onPress={() => onChange(o.value)}
                style={[styles.choice, active && styles.chipActive]}>
                <Text numberOfLines={1} style={[styles.choiceText, active && { color: Colors.background }]}>
                  {o.label}
                </Text>
              </Press>
            );
          })}
        </Row>
      ))}
    </View>
  );
}

export function ToggleRow({
  label,
  caption,
  value,
  onChange,
}: {
  label: string;
  caption?: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <Row style={{ justifyContent: 'space-between', minHeight: Touch }} gap={Spacing.md}>
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="body">{label}</T>
        {caption ? <T variant="caption">{caption}</T> : null}
      </View>
      <Toggle label={label} value={value} onChange={onChange} />
    </Row>
  );
}

export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Switch
      accessibilityLabel={label}
      value={value}
      onValueChange={onChange}
      trackColor={{ true: Colors.accent, false: Colors.outline }}
      thumbColor={Colors.text}
      ios_backgroundColor={Colors.outline}
    />
  );
}

/** A line that needs attention: icon, words and colour together. */
export function Notice({ icon = 'alert-circle-outline', text, action, tone = 'warning' }: { icon?: IconName; text: string; action?: ReactNode; tone?: 'warning' | 'danger' | 'quiet' }) {
  const color = tone === 'danger' ? Colors.danger : tone === 'warning' ? Colors.warning : Colors.textSecondary;
  return (
    <View style={{ gap: Spacing.sm }} accessibilityLiveRegion="polite">
      <Row style={{ alignItems: 'flex-start' }}>
        <Ionicons name={icon} size={18} color={color} />
        <T variant="caption" color={Colors.text} style={{ flex: 1 }}>
          {text}
        </T>
      </Row>
      {action}
    </View>
  );
}

export function Divider() {
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: Colors.outline, marginVertical: Spacing.xs }} />;
}

export function EmptyState({ icon, title, body, action }: { icon: IconName; title: string; body: string; action?: ReactNode }) {
  return (
    <Card style={{ alignItems: 'center', paddingVertical: Spacing.xl, gap: Spacing.sm }}>
      <Ionicons name={icon} size={32} color={Colors.textSecondary} />
      <T variant="heading">{title}</T>
      <T variant="caption" style={{ textAlign: 'center' }}>
        {body}
      </T>
      {action}
    </Card>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.background },
  content: { paddingHorizontal: Spacing.md, paddingTop: Spacing.sm, gap: Spacing.md },
  card: {
    backgroundColor: Colors.card,
    borderRadius: Radius.lg,
    padding: Spacing.md,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginTop: Spacing.sm,
    marginBottom: -Spacing.xs,
  },
  iconTarget: { width: Touch, height: Touch, alignItems: 'center', justifyContent: 'center' },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.card,
  },
  textButton: { minHeight: 40, minWidth: Touch, paddingHorizontal: Spacing.sm, marginRight: -Spacing.sm, alignItems: 'flex-end', justifyContent: 'center' },
  button: {
    minHeight: 52,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.md,
  },
  buttonText: { fontSize: 16, fontWeight: '700' },
  chip: {
    minHeight: Touch,
    minWidth: Touch,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: Radius.full,
    borderWidth: 1,
    borderColor: Colors.outline,
    backgroundColor: Colors.card,
  },
  chipActive: { backgroundColor: Colors.text, borderColor: Colors.text },
  chipText: { color: Colors.text, fontSize: 14, fontWeight: '600' },
  choice: {
    flex: 1,
    minHeight: Touch,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.outline,
    backgroundColor: Colors.cardRaised,
  },
  choiceText: { color: Colors.text, fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
