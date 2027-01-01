import { fetch } from 'expo/fetch';

import { getSecret, SecretKeys } from '@/lib/secrets';
import type { Settings } from '@/store/settings';

import { GEMINI_BASE } from './gemini';

export type Provider = 'openrouter' | 'gemini';

export type ModelChoice = { id: string; name: string; note: string };

export const PROVIDERS: Record<
  Provider,
  { name: string; secret: string; keyUrl: string; keyPage: string; placeholder: string; models: ModelChoice[] }
> = {
  openrouter: {
    name: 'OpenRouter',
    secret: SecretKeys.openRouterKey,
    keyUrl: 'https://openrouter.ai/keys',
    keyPage: 'openrouter.ai',
    placeholder: 'sk-or-v1-…',
    models: [
      { id: 'z-ai/glm-5.3:free', name: 'GLM 5.3', note: 'Free, with a daily limit' },
      { id: 'z-ai/glm-5.3-flash', name: 'GLM 5.3 Flash', note: 'Paid, faster' },
    ],
  },
  gemini: {
    name: 'Gemini',
    secret: SecretKeys.geminiKey,
    keyUrl: 'https://aistudio.google.com/apikey',
    keyPage: 'Google AI Studio',
    placeholder: 'AQ.…',
    models: [
      { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', note: 'Cheapest, enough for daily use' },
      { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', note: 'Smarter, uses more credit' },
    ],
  },
};

export type Ai = { provider: Provider; apiKey: string; model: string };

export const activeModel = (s: Pick<Settings, 'aiProvider' | 'aiModel' | 'geminiModel'>) =>
  s.aiProvider === 'gemini' ? s.geminiModel : s.aiModel;

/** The provider, key and model to use, or null when no key is saved for the chosen provider. */
export async function getAi(settings: Settings): Promise<Ai | null> {
  const apiKey = await getSecret(PROVIDERS[settings.aiProvider].secret);
  return apiKey ? { provider: settings.aiProvider, apiKey, model: activeModel(settings) } : null;
}

export function modelName(id: string): string {
  const known = Object.values(PROVIDERS).flatMap((p) => p.models).find((m) => m.id === id);
  return known?.name ?? id.split('/').pop() ?? id;
}

/** Catches the usual paste mistakes before a key is saved. Null means it looks fine. */
export function keyProblem(provider: Provider, key: string): string | null {
  const k = key.trim();
  if (/\s/.test(k)) return 'The key has a space or line break in it. Copy it again.';
  if (provider === 'gemini' && k.startsWith('sk-')) return 'This looks like an OpenRouter key. Switch to OpenRouter above, or paste a Gemini key.';
  if (provider === 'openrouter' && !k.startsWith('sk-')) return 'OpenRouter keys start with “sk-or-”. Copy it again from openrouter.ai.';
  if (k.length < 20) return 'The key looks cut off. Copy the whole key.';
  return null;
}

/** Asks the provider whether the key works. Uses no credit. */
export async function checkKey(provider: Provider, key: string, model: string): Promise<'ok' | 'rejected' | 'unknown'> {
  try {
    const res =
      provider === 'gemini'
        ? await fetch(`${GEMINI_BASE}/${model}`, { headers: { 'x-goog-api-key': key } })
        : await fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${key}` } });
    if (res.ok) return 'ok';
    return [400, 401, 403].includes(res.status) ? 'rejected' : 'unknown';
  } catch {
    return 'unknown';
  }
}
