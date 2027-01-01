import * as Haptics from 'expo-haptics';
import { type ReactNode, useState } from 'react';
import { type AccessibilityState, Pressable, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { cubicBezier, useReducedMotion } from 'react-native-reanimated';

import { Motion } from '@/constants/theme';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** Every tappable thing in the app: dips on touch-down, and only dims when motion is reduced. */
export function Press({
  children,
  onPress,
  style,
  label,
  state,
  role = 'button',
  disabled,
  hitSlop,
  haptic,
}: {
  children: ReactNode;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  /** Read aloud by TalkBack. Needed whenever the visible text isn't the whole story. */
  label?: string;
  state?: AccessibilityState;
  role?: 'button' | 'link' | 'radio' | 'tab';
  disabled?: boolean;
  hitSlop?: number;
  /** A light tick for choosing a value. */
  haptic?: boolean;
}) {
  const reduced = useReducedMotion();
  const [down, setDown] = useState(false);
  return (
    <AnimatedPressable
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={{ ...state, disabled: !!disabled }}
      disabled={disabled}
      hitSlop={hitSlop}
      onPressIn={() => setDown(true)}
      onPressOut={() => setDown(false)}
      onPress={() => {
        if (haptic) Haptics.selectionAsync().catch(() => {});
        onPress?.();
      }}
      style={[
        style,
        {
          opacity: disabled ? 0.45 : down ? 0.85 : 1,
          transform: [{ scale: down && !reduced ? 0.97 : 1 }],
          transitionProperty: ['opacity', 'transform'],
          transitionDuration: Motion.press,
          transitionTimingFunction: cubicBezier(...Motion.ease),
        },
      ]}>
      {children}
    </AnimatedPressable>
  );
}
