/** The AI key stays in this browser. It is only ever sent to the company it belongs to. */
export const SecretKeys = { googleTokens: 'google_tokens', openRouterKey: 'openrouter_key', geminiKey: 'gemini_key', mistralKey: 'mistral_key' } as const;

export async function getSecret(key: string): Promise<string | null> {
  return localStorage.getItem(`cirrus:${key}`);
}

export async function setSecret(key: string, value: string | null): Promise<void> {
  if (value == null) localStorage.removeItem(`cirrus:${key}`);
  else localStorage.setItem(`cirrus:${key}`, value);
}

export async function seedOpenRouterKeyFromEnv(): Promise<void> {}
