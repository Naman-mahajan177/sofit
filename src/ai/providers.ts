import { fetch } from 'expo/fetch';

import { kvGet, kvSet } from '@/db/repo';
import { getSecret, SecretKeys } from '@/lib/secrets';
import type { Settings } from '@/store/settings';

import { AiError } from './errors';
import { GEMINI_BASE } from './gemini';

export type Provider = Settings['aiProvider'];

export type ModelChoice = { id: string; name: string; note: string; /** Costs nothing, so it may step in on its own. */ free: boolean };

type ProviderInfo = {
  name: string;
  secret: string;
  keyUrl: string;
  keyPage: string;
  placeholder: string;
  /** What to know before choosing it. */
  about: string;
  /** Where the questions go. */
  privacy: string;
  models: ModelChoice[];
};

export const PROVIDERS: Record<Provider, ProviderInfo> = {
  gemini: {
    name: 'Gemini',
    secret: SecretKeys.geminiKey,
    keyUrl: 'https://aistudio.google.com/apikey',
    keyPage: 'Google AI Studio',
    placeholder: 'AQ.…',
    about: 'The roomiest free plan. Each model has its own daily limit.',
    privacy: 'Your questions, and the health numbers needed to answer them, go to Google. On the free plan Google may use them to improve its products, and people may read them.',
    models: [
      { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', note: 'Free, hundreds of requests a day', free: true },
      { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', note: 'Free, smarter, about 20 requests a day', free: true },
    ],
  },
  openrouter: {
    name: 'OpenRouter',
    secret: SecretKeys.openRouterKey,
    keyUrl: 'https://openrouter.ai/keys',
    keyPage: 'openrouter.ai',
    placeholder: 'sk-or-v1-…',
    about: 'Free models share 50 requests a day. One question can use two or three.',
    privacy: 'Your questions, and the health numbers needed to answer them, go to OpenRouter and the company running the model, which may keep them.',
    models: [
      { id: 'z-ai/glm-5.3:free', name: 'GLM 5.3', note: 'Free', free: true },
      { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', name: 'Nemotron 3 Ultra', note: 'Free', free: true },
      { id: 'z-ai/glm-5.3-flash', name: 'GLM 5.3 Flash', note: 'Paid, faster', free: false },
    ],
  },
  mistral: {
    name: 'Mistral',
    secret: SecretKeys.mistralKey,
    keyUrl: 'https://console.mistral.ai/api-keys',
    keyPage: 'Mistral’s console',
    placeholder: 'Paste the key',
    about: 'Free after you confirm a phone number. Mistral doesn’t publish the limit; your console shows it.',
    privacy: 'Your questions, and the health numbers needed to answer them, go to Mistral. It may train on them unless you turn that off under Privacy in its admin panel.',
    models: [
      { id: 'mistral-medium-latest', name: 'Mistral Medium', note: 'Free plan', free: true },
      { id: 'mistral-small-latest', name: 'Mistral Small', note: 'Free plan, faster', free: true },
    ],
  },
};

export type Ai = { provider: Provider; apiKey: string; model: string };

const MODEL_SETTING = { gemini: 'geminiModel', openrouter: 'aiModel', mistral: 'mistralModel' } as const;
export const modelOf = (s: Settings, p: Provider): string => s[MODEL_SETTING[p]];
export const chooseModel = (p: Provider, model: string): Partial<Settings> => ({ [MODEL_SETTING[p]]: model });

/**
 * Everyone who can be asked, in order: the chosen one, its other free models, then the other saved keys.
 * Empty when no key is saved.
 */
export async function getAis(settings: Settings): Promise<Ai[]> {
  const order = [settings.aiProvider, ...(Object.keys(PROVIDERS) as Provider[]).filter((p) => p !== settings.aiProvider)];
  const out: Ai[] = [];
  for (const provider of order) {
    const apiKey = await getSecret(PROVIDERS[provider].secret);
    if (!apiKey) continue;
    const chosen = modelOf(settings, provider);
    const spare = PROVIDERS[provider].models.filter((m) => m.free && m.id !== chosen).map((m) => m.id);
    out.push(...[chosen, ...spare].map((model) => ({ provider, apiKey, model })));
    if (!settings.aiSwitch) return out.slice(0, 1);
  }
  return out;
}

// ---- resting after a limit ----

const RESTING = 'ai:resting';
type Resting = Record<string, number>;
const DAY = 86_400_000;
/** The next time the clock reads this hour in UTC. */
const nextUtc = (hour: number, now: number) => Math.floor((now - hour * 3_600_000) / DAY) * DAY + DAY + hour * 3_600_000;

export const restingUntil = (ai: Ai, now = Date.now()): number => {
  const all = kvGet<Resting>(RESTING, {});
  const until = Math.max(all[ai.provider] ?? 0, all[ai.model] ?? 0);
  return until > now ? until : 0;
};

/** Notes that a model can't be used for a while, so the next question doesn't waste a try on it. */
export function rest(ai: Ai, e: AiError, now = Date.now()): void {
  const daily = /per.?day|daily/i.test(e.raw);
  let who: string = ai.model;
  let until = now + 60_000;
  if (e.status === 404) until = now + DAY;
  else if (e.status === 402) until = now + 3_600_000;
  else if (ai.provider === 'openrouter' && daily) {
    // All its free models share one allowance, which starts again at midnight UTC.
    who = ai.provider;
    until = nextUtc(0, now);
  } else if (ai.provider === 'gemini' && daily) until = nextUtc(8, now); // midnight in California
  else if (ai.provider === 'mistral' && /month/i.test(e.raw)) until = now + 6 * 3_600_000;
  const kept = Object.entries(kvGet<Resting>(RESTING, {})).filter(([, t]) => t > now);
  kvSet(RESTING, { ...Object.fromEntries(kept), [who]: until });
}

/** A new key starts fresh. */
export function wake(provider: Provider): void {
  const ids = new Set<string>([provider, ...PROVIDERS[provider].models.map((m) => m.id)]);
  kvSet(RESTING, Object.fromEntries(Object.entries(kvGet<Resting>(RESTING, {})).filter(([k]) => !ids.has(k))));
}

// ---- names and keys ----

export function modelName(id: string): string {
  const known = Object.values(PROVIDERS).flatMap((p) => p.models).find((m) => m.id === id);
  return known?.name ?? id.split('/').pop() ?? id;
}

/** Catches the usual paste mistakes before a key is saved. Null means it looks fine. */
export function keyProblem(provider: Provider, key: string): string | null {
  const k = key.trim();
  if (/\s/.test(k)) return 'The key has a space or line break in it. Copy it again.';
  if (provider !== 'openrouter' && k.startsWith('sk-')) return `This looks like an OpenRouter key. Switch to OpenRouter above, or paste a ${PROVIDERS[provider].name} key.`;
  if (provider !== 'gemini' && /^(AQ\.|AIza)/.test(k)) return 'This looks like a Gemini key. Switch to Gemini above to save it.';
  if (provider === 'openrouter' && !k.startsWith('sk-')) return 'OpenRouter keys start with “sk-or-”. Copy it again from openrouter.ai.';
  if (k.length < 20) return 'The key looks cut off. Copy the whole key.';
  return null;
}

/** Asks the provider whether the key works. Uses none of the allowance. */
export async function checkKey(provider: Provider, key: string, model: string): Promise<'ok' | 'rejected' | 'unknown'> {
  const bearer = { headers: { Authorization: `Bearer ${key}` } };
  try {
    const res =
      provider === 'gemini'
        ? await fetch(`${GEMINI_BASE}/${model}`, { headers: { 'x-goog-api-key': key } })
        : await fetch(provider === 'mistral' ? 'https://api.mistral.ai/v1/models' : 'https://openrouter.ai/api/v1/key', bearer);
    if (res.ok) return 'ok';
    return [400, 401, 403].includes(res.status) ? 'rejected' : 'unknown';
  } catch {
    return 'unknown';
  }
}
