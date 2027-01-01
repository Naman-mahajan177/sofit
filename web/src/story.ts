import { formatDuration, parseIsoDate, today } from '@/lib/date';

import type { Day } from './data';

/** The headline: what the numbers add up to, in a sentence or two. Rules, not AI, so it is never wrong about the data. */
export function story(d: Day, hour: number, ratedOrPast: boolean): { title: string; detail: string } {
  const { score, sleep } = d;
  const perf = score?.sleep_perf ?? null;
  const strain = score?.strain ?? null;
  const recovery = ratedOrPast ? (score?.recovery ?? null) : null;
  const nap = d.naps.minutes ? `, plus ${d.naps.list.length > 1 ? `${d.naps.list.length} naps of ${formatDuration(d.naps.minutes)} in all` : `a ${formatDuration(d.naps.minutes)} nap`}` : '';
  const slept = sleep ? `${formatDuration(d.asleep)} asleep of the ${formatDuration(score?.sleep_need)} you needed${nap}` : null;

  if (d.date !== today()) {
    const weekday = parseIsoDate(d.date).toLocaleDateString(undefined, { weekday: 'long' });
    if (strain == null && !sleep) return { title: `Nothing recorded on ${weekday}.`, detail: 'The band wasn’t worn, or this day is before you had it.' };
    const effort = strain == null ? 'quiet' : strain < 8 ? 'light' : strain < 14 ? 'solid' : strain < 18 ? 'hard' : 'huge';
    return { title: `${weekday} was a ${effort} day.`, detail: [slept, recovery != null ? `${recovery}% recovered that morning` : null].filter(Boolean).join(', ') + '.' };
  }
  if (!sleep) return { title: 'Waiting for last night.', detail: 'Open Google Health on your phone so the band can send it over. This page picks it up by itself.' };
  if (strain != null && strain >= 14) return { title: 'That was a big day. Get to bed early.', detail: `Strain is at ${strain.toFixed(1)} of 21. ${slept}.` };
  if (hour >= 20) return { title: d.debt >= 30 ? 'You owe yourself some sleep.' : 'Nothing left to do but sleep.', detail: `You need ${formatDuration(d.tonight)} tonight${d.debt >= 10 ? `, including time for ${formatDuration(d.debt)} of sleep debt` : ''}.` };
  if (recovery != null) {
    if (recovery >= 67) return { title: 'You’re recovered. Go hard if you want to.', detail: `${slept}.` };
    if (recovery >= 34) return { title: 'Partly recovered. Train, but hold something back.', detail: `${slept}.` };
    return { title: 'You’re running low. Make today an easy one.', detail: `${slept}.` };
  }
  if (perf != null && perf < 75) return { title: 'A short night. Keep today light.', detail: `${slept}.` };
  if (perf != null && perf < 90) return { title: 'A little short on sleep. Keep it moderate.', detail: `${slept}.` };
  return { title: 'You slept enough. Train as planned.', detail: `${slept}.` };
}
