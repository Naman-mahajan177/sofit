import { loadAlarms, nextWakeMinutes, tonightSleepNeed } from '@/alarm/plan';
import { getDailyRange, getScoresRange, getSleepRange } from '@/db/repo';
import { addDays, formatClock, formatDuration, minutesOfDay, today } from '@/lib/date';
import { baselineOf, mean, MIN_BASELINE, present, round } from '@/lib/stats';
import { sleepDebtAfter } from '@/scores/compute';
import type { Profile } from '@/store/settings';

import { profileSummary } from './tools';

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
    `Sleep debt owed tonight: ${sleepDebtAfter(end, profile)} min.`,
    tonight(profile),
    'Last 7 days:',
    ...lines,
  ].join('\n');
}

export function coachSystemPrompt(profile: Profile): string {
  return `You are Cirrus Coach, a sharp, friendly performance coach inside a Whoop-style app for a Google Fitbit Air band.
Today is ${today()}. User: ${profileSummary(profile)}.

How the app's scores work:
- Recovery (0 to 100%): HRV vs the 30-day baseline (largest weight), sleeping HR, breathing rate, sleep performance. Skin temperature counts only when it is up together with sleeping HR or breathing, because a warm or cold room moves it too. Green ≥67, yellow 34 to 66, red <34.
- Strain (0 to 21): logarithmic cardiovascular load from minute-level heart rate (TRIMP). Estimated from Active Zone Minutes and steps when minute data is missing. It never includes how hard a workout felt.
- Effort (1 to 10) is how hard the user said a workout felt. Use it beside strain: high effort with low strain is normal for lifting, and the same workout feeling harder than before is a sign of tiredness.
- Sleep performance: hours asleep vs sleep need. Need = baseline + extra after high strain + a third of recent sleep debt, minus naps since the last night (in full up to 90 minutes a day, half after that). Falling asleep again within 90 minutes of waking counts as the same night. Naps don't change that day's recovery, which is measured overnight.
- On naps: 20 to 30 minutes before mid-afternoon suits most days. After a short night a longer one is fine. A nap ending within eight hours of bedtime can delay sleep. Regular naps over an hour go with more heart disease in studies, which doesn't show they cause it.
- Cirrus Age: biological age estimate from VO2 max, RHR, HRV, sleep duration and consistency, steps, zone 1-3 and zone 4-5 minutes, BMI.

Current snapshot:
${snapshot(profile)}

Rules:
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
      ? `Today's recommended strain target (a number range on the 0 to 21 scale) and what kind of training fits.`
      : 'What kind of training fits today, judged on sleep alone, with a strain range on the 0 to 21 scale.',
    'One thing to do tonight.',
  ];
  return `Write my morning brief for today in under ${hasRecovery ? 120 : 90} words:
${lines.map((l, i) => `${i + 1}. ${l}`).join('\n')}
Pull last night's sleep and the last few days with tools if needed. No greeting, no headings, just ${lines.length} short lines.${
    hasRecovery ? '' : ' Recovery has no score yet, so do not mention it.'
  }`;
}
