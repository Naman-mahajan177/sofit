import { Platform } from 'react-native';

/**
 * Raw colours. Components never use these directly.
 * Green, blue and orange are the three arcs of the Cirrus mark, stepped slightly so the pairs stay
 * apart for red-green colour-blind readers on the dark cards.
 */
const palette = {
  ink950: '#07090C',
  ink900: '#11161D',
  ink800: '#18202A',
  ink700: '#232E3A',
  ink600: '#3A4757',
  white: '#FFFFFF',
  grey300: '#A3AEBD',
  grey400: '#8290A3',
  green: '#8DCFA6',
  blue: '#6EABE0',
  blueDeep: '#3F66C8',
  orange: '#DD8E68',
  amber: '#F4D576',
  rose: '#D46082',
  roseLight: '#F0899F',
  roseDark: '#2C151C',
  violet: '#9A7BE6',
  cloud: '#E8EDF2',
  heat1: '#8C6252',
  heat2: '#B2775F',
  heat3: '#D68F71',
  heat4: '#F0AE92',
  heat5: '#FFD3C2',
} as const;

/** What each colour means. Every screen uses these names. */
export const Colors = {
  background: palette.ink950,
  card: palette.ink900,
  cardRaised: palette.ink800,
  border: palette.ink700,
  outline: palette.ink600,
  text: palette.white,
  textSecondary: palette.grey300,
  textMuted: palette.grey400,
  accent: palette.green,
  recoveryHigh: palette.green,
  recoveryMid: palette.amber,
  recoveryLow: palette.rose,
  sleep: palette.blue,
  strain: palette.orange,
  age: palette.violet,
  heart: palette.roseLight,
  /** Small text that says a change is good or bad. Bright enough at 13px on a card. */
  good: palette.green,
  bad: palette.roseLight,
  warning: palette.amber,
  danger: palette.roseLight,
  dangerSurface: palette.roseDark,
  stageAwake: palette.cloud,
  stageRem: palette.violet,
  stageLight: palette.blue,
  stageDeep: palette.blueDeep,
  /** Zones 1 to 5: one hue, darker to lighter with effort. */
  zones: [palette.heat1, palette.heat2, palette.heat3, palette.heat4, palette.heat5],
} as const;

export const Fonts = {
  mono: Platform.select({ ios: 'Menlo', default: 'monospace' }),
};

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
} as const;

export const Radius = {
  sm: 8,
  md: 14,
  lg: 20,
  full: 999,
} as const;

/** Android's minimum comfortable touch target, in dp. */
export const Touch = 48;

/** Milliseconds. Press is felt on every tap, so it stays short; the ring moves a few times a day. */
export const Motion = {
  press: 120,
  fade: 180,
  ring: 450,
  ease: [0.23, 1, 0.32, 1],
} as const;

export function recoveryColor(score: number | null | undefined): string {
  if (score == null) return Colors.textMuted;
  if (score >= 67) return Colors.recoveryHigh;
  if (score >= 34) return Colors.recoveryMid;
  return Colors.recoveryLow;
}
