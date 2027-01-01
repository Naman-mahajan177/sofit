import type { SleepStage } from '@/db/types';
import { clamp } from '@/lib/stats';

export type NightSample = { ts: number; value: number };

/**
 * HRV falls by half or more in REM sleep, and heart rate climbs, so a plain average of the night partly measures how
 * much REM there was. Each stage is averaged on its own and then combined in fixed shares, led by deep sleep, where the
 * heart is steadiest. Stages are only roughly detected by any wrist band, so no single one decides the result.
 */
const SHARE: Partial<Record<SleepStage['type'], number>> = { DEEP: 0.5, LIGHT: 0.35, REM: 0.15 };

/** The night's level, or null when there is too little deep or light sleep with readings. `min` is readings per stage. */
export function nightLevel(samples: NightSample[], stages: SleepStage[], min: number, geometric = false): number | null {
  const spans = stages.map((s) => ({ type: s.type, from: new Date(s.start).getTime() / 1000, to: new Date(s.end).getTime() / 1000 }));
  const by = new Map<string, number[]>();
  for (const { ts, value } of samples) {
    const type = spans.find((s) => s.from <= ts && s.to > ts)?.type;
    if (!type || !SHARE[type] || !(value > 0)) continue;
    const list = by.get(type) ?? [];
    list.push(geometric ? Math.log(value) : value);
    by.set(type, list);
  }
  // Without both of these it would be a different measurement, not comparable with other nights.
  if ((by.get('DEEP')?.length ?? 0) < min || (by.get('LIGHT')?.length ?? 0) < min) return null;
  let sum = 0;
  let share = 0;
  for (const [type, list] of by) {
    if (list.length < min) continue;
    const w = SHARE[type as SleepStage['type']]!;
    sum += middle(list) * w;
    share += w;
  }
  const level = sum / share;
  return Math.round((geometric ? Math.exp(level) : level) * 10) / 10;
}

/** An average without the most extreme tenth at each end, which is where movement spoils a wrist reading. */
function middle(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const cut = clamp(Math.floor(v.length * 0.1), 0, Math.floor((v.length - 1) / 2));
  const kept = v.slice(cut, v.length - cut);
  return kept.reduce((a, b) => a + b, 0) / kept.length;
}
