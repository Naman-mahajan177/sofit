import { getMainSleep, getScore, kvGet, kvSet } from '@/db/repo';
import { today } from '@/lib/date';
import type { Profile, Settings } from '@/store/settings';

import { runAgent } from './agent';
import { coachSystemPrompt, morningBriefPrompt } from './prompts';
import { getAis } from './providers';
import { dropUnscoredRecovery } from './text';
import { runTool, TOOL_DEFINITIONS } from './tools';

export type Brief = { date: string; text: string; at: number };

// Renamed when the brief's rules change, so a brief written under the old ones isn't shown.
const key = (date: string) => `brief4:${date}`;

export function getCachedBrief(date = today()): Brief | null {
  return kvGet<Brief | null>(key(date), null);
}

/**
 * Generates today's brief once last night's sleep has synced. Returns the cached copy when
 * one exists, or null when there's no key or no sleep yet.
 */
export async function ensureMorningBrief(profile: Profile, settings: Settings, force = false): Promise<Brief | null> {
  const date = today();
  const cached = getCachedBrief(date);
  if (cached && !force) return cached;
  if (!settings.morningBrief && !force) return null;
  if (!getMainSleep(date)) return null;
  const ais = await getAis(settings);
  if (!ais.length) return null;
  const scored = getScore(date)?.recovery != null;

  const text = await runAgent({
    ais,
    messages: [
      { role: 'system', content: coachSystemPrompt(profile) },
      { role: 'user', content: morningBriefPrompt(scored) },
    ],
    tools: TOOL_DEFINITIONS,
    runTool: (name, args) => runTool(name, args, profile),
    maxRounds: 3,
  });
  const brief: Brief = { date, text: scored ? text.trim() : dropUnscoredRecovery(text), at: Date.now() };
  kvSet(key(date), brief);
  return brief;
}
