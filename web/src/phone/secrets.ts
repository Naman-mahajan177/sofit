import { call } from './bridge';

/** AI keys stay in Android's secure storage and are fetched when a question is asked. */
export const SecretKeys = { googleTokens: 'google_tokens', openRouterKey: 'openrouter_key', geminiKey: 'gemini_key', mistralKey: 'mistral_key' } as const;
export const getSecret = (key: string) => call('getSecret', { key });
export const setSecret = async (key: string, value: string | null) => void (await call('setSecret', { key, value }));
