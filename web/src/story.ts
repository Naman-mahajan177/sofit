import { formatDuration, parseIsoDate, today } from '@/lib/date';
import { ENOUGH_SLEEP, SHORT_NIGHT } from '@/scores/advice';
import { payBack } from '@/scores/sleep';

import type { Day } from './data';

/** The headline: what the numbers add up to, in a sentence or two. Rules, not AI, so it is never wrong about the data. */
export function story(d: Day, hour: number, rated: boolean): { title: string; detail: string } {
  const { score, sleep } = d;
  const strain = score?.strain ?? null;
  const recovery = rated ? (score?.recovery ?? null) : null;
  const nap = d.naps.minutes ? `, plus ${d.naps.list.length > 1 ? `${d.naps.list.length} naps of ${formatDuration(d.naps.minutes)} in all` : `a ${formatDuration(d.naps.minutes)} nap`}` : '';
  const slept = sleep ? `${formatDuration(d.asleep)} asleep of the ${formatDuration(score?.sleep_need)} you needed${nap}` : null;

  if (d.date !== today()) {
    const weekday = parseIsoDate(d.date).toLocaleDateString(undefined, { weekday: 'long' });
    if (strain == null && !sleep) return { title: `Nothing recorded on ${weekday}.`, detail: 'The band wasn’t worn, or this day is before you had it.' };
    const effort = strain == null ? 'quiet' : strain < 8 ? 'light' : strain < 14 ? 'solid' : strain < 18 ? 'hard' : 'huge';
    return { title: `${weekday} was a ${effort} day.`, detail: [slept, recovery != null ? `${recovery}% recovered that morning` : null].filter(Boolean).join(', ') + '.' };
  }
  if (!sleep) return { title: 'Waiting for last night.', detail: 'Open Google Health on your phone so the band can send it over. This page picks it up by itself.' };
  if (d.ill) return { title: 'Rest today.', detail: 'You said you’re ill. Training can wait until you feel better.' };
  if (!rated && hour < 15) return { title: 'Rate yourself first.', detail: 'Answer before you look, so the numbers can’t sway you.' };
  if (strain != null && strain >= 14) return { title: 'That was a big day. Get to bed early.', detail: `Strain is at ${strain.toFixed(1)} of 21. ${slept}.` };
  if (hour >= 20) {
    const extra = Math.round(payBack(d.debt));
    return { title: (d.debt ?? 0) >= 30 ? 'You owe yourself some sleep.' : 'Nothing left to do but sleep.', detail: `You need ${formatDuration(d.tonight)} tonight${extra >= 5 ? `, including ${formatDuration(extra)} to make up for short nights` : ''}.` };
  }
  const share = d.share ?? 1;
  const r = d.details.recovery;
  switch (d.advice) {
    case 'ill':
    case 'caution':
      return {
        title: 'Take it easy and see how you feel.',
        detail: `${r?.caution === 'warm' ? `Your skin was ${r.tempDev?.toFixed(1)}°C warmer than usual, and your heart or breathing worked harder` : 'You breathed faster than usual last night'}. It can be nothing, or the start of a cold.`,
      };
    case 'easy':
      return { title: d.checkIn?.feel === 1 ? 'You feel exhausted. Make today an easy one.' : 'You’re running low. Make today an easy one.', detail: `${slept}.` };
    case 'mixed':
      return { title: 'Mixed signals. Hold something back.', detail: `Your heart looks rested, but ${d.checkIn?.feel === 2 ? 'you don’t feel it' : 'the night was short'}. ${slept}.` };
    case 'hold-back':
      if (share < SHORT_NIGHT) return { title: 'A short night. Keep today light.', detail: `${slept}.` };
      if (share < ENOUGH_SLEEP) return { title: 'A little short on sleep. Keep it moderate.', detail: `${slept}.` };
      return { title: d.checkIn?.feel === 2 && recovery == null ? 'You don’t feel it today. Hold something back.' : 'Partly recovered. Hold something back.', detail: `${slept}.` };
    case 'go-by-feel':
      if (recovery == null) return { title: share >= ENOUGH_SLEEP ? 'You slept enough. Go by how you feel.' : 'Go by how you feel.', detail: `${slept}.` };
      return { title: 'It looks fine. Go by how you feel.', detail: `${r?.steady ? '' : 'One odd night could still change this score. '}${slept}.` };
    case 'as-planned':
      return { title: 'No reason to change your plan.', detail: `${slept}.` };
  }
}
