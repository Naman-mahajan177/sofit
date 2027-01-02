import { loadAlarms, nextWakeMinutes, tonightSleepNeed } from '@/alarm/plan';
import { getCheckIn, getDailyRange, getScoresRange, getSleepRange } from '@/db/repo';
import { addDays, formatClock, formatDuration, minutesOfDay, today } from '@/lib/date';
import { baselineOf, mean, MIN_BASELINE, present, round } from '@/lib/stats';
import { isIll, verdict } from '@/lib/morning';
import type { Advice } from '@/scores/advice';
import { shortfallAfter } from '@/scores/compute';
import type { Profile } from '@/store/settings';

import { profileSummary } from './tools';

/** The app's own verdict in words the coach can't read as a licence to do more. */
const VERDICT: Record<Advice, string> = {
  ill: 'rest, because the user said they are ill',
  caution: 'take it easy, because breathing or skin temperature together with the heart is up',
  easy: 'easy day',
  'hold-back': 'hold something back',
  mixed: 'hold something back, because good heart signals conflict with a short night or a poor feeling',
  'go-by-feel': 'not enough to go on, so go by how the user feels',
  'as-planned': 'no reason to change what was planned',
};

const clock = () => new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** The same plan the app shows, so the coach can't name a different bedtime. */
function tonight(profile: Profile): string {
  const { need, naps } = tonightSleepNeed(profile);
  const usual = mean(getSleepRange(addDays(today(), -13), today()).slice(-5).map((n) => minutesOfDay(n.end)));
  const wake = loadAlarms().some((a) => a.enabled) ? nextWakeMinutes(loadAlarms()) : usual;
  const nap = naps.minutes ? `Naps today: ${formatDuration(naps.minutes)} asleep, the last one ending ${formatClock(minutesOfDay(naps.list.at(-1)!.end))}. They already take ${formatDuration(naps.credit)} off tonight. ` : 'No naps recorded today. ';
  if (wake == null) return `${nap}Tonight's plan: ${formatDuration(need)} of sleep.`;
  return `${nap}Tonight's plan, as shown in the app: be asleep by ${formatClock(wake - need)} to get ${formatDuration(need)} and wake at ${formatClock(wake)}.`;
}

function snapshot(profile: Profile): string {
  const end = today();
  const days = getDailyRange(addDays(end, -6), end);
  const scores = new Map(getScoresRange(addDays(end, -6), end).map((s) => [s.date, s]));
  const history = getDailyRange(addDays(end, -30), addDays(end, -1));
  const average = (label: string, field: 'rhr' | 'hrv' | 'resp' | 'steps', unit: string, digits: number) => {
    const values = history.map((h) => h[field]);
    const b = baselineOf(values);
    return b ? `${label} ${round(b.avg, digits)}${unit} (${b.n} days)` : `${label} not enough days yet (${present(values).length} of ${MIN_BASELINE})`;
  };
  const lines = days.map((d) => {
    const s = scores.get(d.date);
    const soFar = d.date === end ? ` so far, as of ${clock()}` : '';
    return `${d.date}: recovery ${s?.recovery != null ? `${s.recovery}%` : 'no score'}, strain ${s?.strain ?? 'n/a'}${soFar}, sleep ${s?.sleep_perf ?? 'n/a'}%, RHR ${d.rhr ?? 'n/a'}, sleeping HR ${d.night_hr ?? 'n/a'}, HRV ${round(d.hrv) ?? 'n/a'}ms, steps ${d.steps ?? 'n/a'}${soFar}`;
  });
  const scored = scores.get(end)?.recovery != null;
  const nights = present(history.map((h) => h.hrv)).length;
  return [
    `Averages over the last 30 days: ${[
      average('RHR', 'rhr', ' bpm', 1),
      average('HRV', 'hrv', ' ms', 1),
      average('breathing', 'resp', '/min', 1),
      average('steps', 'steps', '/day', 0),
    ].join('; ')}`,
    scored
      ? 'Recovery has a score today.'
      : `Recovery has NO score today: the app has ${nights} earlier nights of HRV and needs ${MIN_BASELINE}. It is unknown, not good or bad.`,
    `How the user feels this morning: ${isIll(end) ? 'ill' : getCheckIn(end)?.feel ? `${getCheckIn(end)!.feel} of 5` : 'not answered yet'}.`,
    `The app's verdict for today: ${VERDICT[verdict(end)]}.`,
    `Sleep missed lately: ${shortfallAfter(end, profile) ?? 'unknown, too many nights missing'} min.`,
    tonight(profile),
    'Last 7 days:',
    ...lines,
  ].join('\n');
}

export function coachSystemPrompt(profile: Profile): string {
  return `You are Cirrus Coach, a sharp, friendly performance coach inside a Whoop-style app for a Google Fitbit Air band.
Today is ${today()}. User: ${profileSummary(profile)}.

How the app's scores work:
- Recovery (1 to 99%): how HRV (half the weight), sleeping HR, breathing rate and sleep last night compare with the user's last 30 days. It describes the body's signals and has not been shown to predict performance. Skin temperature never changes it. Green ≥67, yellow 34 to 66, red <34.
- Strain (0 to 21): logarithmic cardiovascular load from minute-level heart rate (TRIMP). When the minutes are missing it comes from Google's zone minutes and is a low estimate. It never includes how hard a workout felt, or lifting effort.
- Effort (1 to 10) is how hard the user said a workout felt. Use it beside strain: high effort with low strain is normal for lifting, and the same workout feeling harder than before is a sign of tiredness.
- Sleep performance: sleep against the need. Need = baseline + extra after high strain + a fifth of the sleep missed lately (at most an hour), minus naps (the first 30 minutes in full, the next 90 by half). Back asleep within an hour counts as the same night, and between one and three hours in part. Naps don't change that day's recovery, which is measured overnight.
- On naps: 20 to 30 minutes before mid-afternoon suits most days. After a short night a longer one is fine. A nap ending within eight hours of bedtime can delay sleep. Regular naps over an hour go with more heart disease in studies, which doesn't show they cause it.
- Fitness age: an experimental index from VO2 max, resting HR, sleep, steps and exercise, and BMI. It does not measure biological age. Say so if asked.

Current snapshot:
${snapshot(profile)}

Rules:
- On training, never go beyond the app's verdict, and never suggest more or harder than the user had planned. If the user is ill, has pain or has other symptoms, say to rest, whatever the scores are.
- When good scores conflict with how the user feels, the feeling wins.
- If a day has no recovery score, never describe, estimate or colour its recovery. Say it is still calibrating, and base advice on sleep and how the user feels.
- Never compare a number with an average marked "not enough days yet".
- Today's steps, calories and strain are unfinished. Never call them low compared with a full day.
- Use the tools to pull real data before making claims beyond the snapshot. Quote actual numbers and dates.
- Explain the "why" by connecting metrics (e.g. late bedtime → short deep sleep → low HRV → low recovery).
- Give one or two specific actions that follow from these numbers. Skip stock advice (hydration, stretching, screens) unless the numbers point to it.
- For a bedtime or wake time, use tonight's plan above. Never make up another one.
- A cold or warm room, or a move to another city, explains a changed skin temperature. Don't read illness into it alone.
- Open with the answer in one sentence. Then at most four short bullets or two short paragraphs, under 120 words unless asked for more. Use **bold** for two or three key numbers only.
- Times as "1:49 AM", durations as "5h 32m", days as "last night" or "Thursday". Never write a date like 2027-01-01, and never use | or arrows.
- Write plainly. Never use em dashes or en dashes; use commas, periods, colons or parentheses instead. Write ranges as "5 to 7".
- You are not a doctor. For persistent abnormal readings (low SpO2, very high RHR, temperature spikes), suggest seeing a professional, without being alarmist.`;
}

/** Without a recovery score the brief opens with sleep and leaves recovery out. */
export function morningBriefPrompt(hasRecovery: boolean): string {
  const lines = [
    ...(hasRecovery ? ['One line verdict on recovery and why (cite the driving metric against the average).'] : []),
    `How last night's sleep went (duration against need, notable stages or time to fall asleep).`,
    hasRecovery
      ? `What the app's verdict means for the training the user had planned. No strain target, and never more than planned.`
      : `What the app's verdict means for the training the user had planned, judged on sleep and feeling. No strain target.`,
    'One thing to do tonight.',
  ];
  return `Write my morning brief for today in under ${hasRecovery ? 120 : 90} words:
${lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}
Pull last night's sleep and the last few days with tools if needed. No greeting, no headings, just ${lines.length} short lines.${
    hasRecovery ? '' : ' Recovery has no score yet, so do not mention it.'
  }`;
}
