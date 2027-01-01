import { remembered } from './auth';

/** The AI key stays in this browser. It is only ever sent to the company it belongs to. */
export const SecretKeys = { googleTokens: 'google_tokens', openRouterKey: 'openrouter_key', geminiKey: 'gemini_key', mistralKey: 'mistral_key' } as const;

/** Without "remember me" a key goes with the window, like everything else. */
const places = () => [sessionStorage, localStorage];

export async function getSecret(key: string): Promise<string | null> {
  return places().reduce<string | null>((found, place) => found ?? place.getItem(`cirrus:${key}`), null);
}

export async function setSecret(key: string, value: string | null): Promise<void> {
  for (const place of places()) place.removeItem(`cirrus:${key}`);
  if (value != null) (remembered ? localStorage : sessionStorage).setItem(`cirrus:${key}`, value);
}

/** Signing out of a shared computer must not leave the keys for the next person. */
export const forgetSecrets = () => Promise.all(Object.values(SecretKeys).map((k) => setSecret(k, null)));

export async function seedOpenRouterKeyFromEnv(): Promise<void> {}
