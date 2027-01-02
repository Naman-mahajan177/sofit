import { getCheckIn, getScore, kvGet, kvSet, saveCheckIn } from '@/db/repo';
import { addDays } from '@/lib/date';
import type { Advice } from '@/scores/advice';
import { adviceFor, nightOf, parseDetails, RULES } from '@/scores/compute';

/**
 * What the app believed on a morning, written down once, before the day's training. Later it shows whether the scores say
 * anything that feeling and sleep don't. It never changes afterwards, even when the rating does.
 */
export type Morning = {
  date: string;
  at: number;
  rules: number;
  /** Null when skipped. A rating given after seeing the scores doesn't count, so it isn't filled in later. */
  feel: number | null;
  ill: boolean;
  recovery: number | null;
  steady: boolean;
  caution: string | null;
  hrvZ: number | null;
  rhrZ: number | null;
  respZ: number | null;
  asleep: number | null;
  need: number | null;
  shortfall: number | null;
  strainBefore: number | null;
  advice: Advice;
};

const key = (date: string) => `morning:${date}`;
export const getMorning = (date: string) => kvGet<Morning | null>(key(date), null);
export const isIll = (date: string) => kvGet<boolean>(`ill:${date}`, false);

export const isSkipped = (date: string) => kvGet<boolean>(`skip:${date}`, false);

/** Saves the answer, or that there was none, and the first time for that date the numbers as they stood. */
export function answerMorning(date: string, feel: number | null, ill = false) {
  if (feel == null) kvSet(`skip:${date}`, true);
  else {
    saveCheckIn(date, feel);
    kvSet(`ill:${date}`, ill);
  }
  if (getMorning(date)) return;
  const score = getScore(date);
  const d = parseDetails(score?.details_json);
  kvSet(key(date), {
    date,
    at: Date.now(),
    rules: RULES,
    feel,
    ill,
    recovery: score?.recovery ?? null,
    steady: d.recovery?.steady === true,
    caution: d.recovery?.caution ?? null,
    hrvZ: d.recovery?.hrvZ ?? null,
    rhrZ: d.recovery?.rhrZ ?? null,
    respZ: d.recovery?.respZ ?? null,
    asleep: nightOf(date)?.asleep ?? null,
    need: score?.sleep_need ?? null,
    shortfall: d.sleep?.debt ?? null,
    strainBefore: getScore(addDays(date, -1))?.strain ?? null,
    advice: adviceFor(date, feel, ill),
  } satisfies Morning);
}

/** Today's verdict with whatever the user has said so far. */
export const verdict = (date: string): Advice => adviceFor(date, getCheckIn(date)?.feel || null, isIll(date));
