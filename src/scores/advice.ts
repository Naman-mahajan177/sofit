import { recoveryLevel } from './recovery';

/** What the numbers say about today's training. None of these asks for more than was planned. */
export type Advice =
  | 'ill'
  | 'caution'
  | 'easy'
  | 'hold-back'
  | 'mixed'
  | 'go-by-feel'
  | 'as-planned';

export type AdviceInput = {
  recovery: number | null;
  /** Minutes asleep against the need, not rounded. */
  slept: number | null;
  /** 1 to 5, or null when not asked yet. */
  feel: number | null;
  ill: boolean;
  caution: boolean;
  /** Has to be known to be true. */
  steady: boolean | undefined;
};

/** Below this a night is short enough to hold back, whatever the heart says. */
export const SHORT_NIGHT = 0.75;
/** Below this nobody is told that all is well. */
export const ENOUGH_SLEEP = 0.9;

/**
 * One rule for every screen and for the coach. The first thing that speaks against training decides, and silence on any
 * point counts as not knowing, never as good news.
 */
export function advise(i: AdviceInput): Advice {
  if (i.ill) return 'ill';
  if (i.feel === 1) return 'easy';
  if (i.caution) return 'caution';
  const level = i.recovery == null ? null : recoveryLevel(i.recovery);
  if (level === 0) return 'easy';
  if (i.feel === 2 || (i.slept != null && i.slept < SHORT_NIGHT)) return level === 2 ? 'mixed' : 'hold-back';
  if (level === 1) return 'hold-back';
  if (i.slept != null && i.slept < ENOUGH_SLEEP) return level === 2 ? 'mixed' : 'hold-back';
  if (i.slept == null || i.feel == null || level == null || i.steady !== true) return 'go-by-feel';
  return 'as-planned';
}
