import { type ReactNode, useEffect } from 'react';
import { View } from 'react-native';
import Animated, { Easing, useAnimatedProps, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { Colors, Motion } from '@/constants/theme';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/**
 * Circular progress dial. `progress` is 0–1; the arc starts at 12 o'clock. It opens at its value and
 * only moves when the value changes, such as after a sync or when recovery is revealed.
 */
export function Ring({
  size,
  stroke = 10,
  progress,
  color,
  track = Colors.cardRaised,
  children,
}: {
  size: number;
  stroke?: number;
  progress: number | null;
  color: string;
  track?: string;
  children?: ReactNode;
}) {
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(1, progress ?? 0));
  const reduced = useReducedMotion();
  const shown = useSharedValue(p);

  useEffect(() => {
    shown.set(reduced ? p : withTiming(p, { duration: Motion.ring, easing: Easing.bezier(...Motion.ease) }));
  }, [p, reduced, shown]);

  const arc = useAnimatedProps(() => ({
    strokeDashoffset: circumference * (1 - shown.get()),
    // A round cap would otherwise leave a dot at zero.
    strokeOpacity: shown.get() > 0.002 ? 1 : 0,
  }));

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={track} strokeWidth={stroke} fill="none" />
        <AnimatedCircle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${circumference} ${circumference}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          animatedProps={arc}
        />
      </Svg>
      {children}
    </View>
  );
}
