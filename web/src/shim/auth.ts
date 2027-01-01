import type { Profile } from '@/store/settings';

export class AuthRequiredError extends Error {
  constructor(message = 'Google sign-in required') {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

const ask = (path: string, init?: RequestInit) => window.fetch(path, { ...init, headers: { 'X-Cirrus': '1' } });

/** Whether this browser may keep a copy of the data once the window closes. */
export let remembered = true;

export async function isSignedIn(): Promise<boolean> {
  const res = await ask('/api/me');
  if (!res.ok) throw new Error('Could not reach the server');
  const me = (await res.json()) as { signedIn: boolean; remember?: boolean };
  remembered = me.remember ?? true;
  return me.signedIn;
}

type Details = { email: string; password: string; remember: boolean };
/** Either where to go next, or what went wrong. */
type Outcome = { next: string } | { problem: string; field?: string; create?: boolean };

async function post(path: string, body: Details, then: (r: { next?: string }) => string): Promise<Outcome> {
  try {
    const res = await window.fetch(path, { method: 'POST', headers: { 'X-Cirrus': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const reply = (await res.json()) as { next?: string; problem?: string; field?: string; create?: boolean };
    if (res.ok) return { next: then(reply) };
    return { problem: reply.problem ?? 'That didn’t work. Try again in a minute.', field: reply.field, create: reply.create };
  } catch {
    return { problem: 'Can’t reach Cirrus. Check the internet, then try again.' };
  }
}
export const signIn = (d: Details) => post('/api/signin', d, () => '/');
/** Also sets a new password on an account that exists. Google confirms who is asking. */
export const createAccount = (d: Details) => post('/api/signup', d, (r) => r.next ?? '/');

/** The real token never reaches the page: the server adds it to each request. This only keeps it current. */
export async function getAccessToken(forceRefresh = false): Promise<string> {
  if (forceRefresh) {
    const res = await ask('/api/me?renew=1');
    if (res.ok && !((await res.json()) as { signedIn: boolean }).signedIn) throw new AuthRequiredError();
  }
  return 'held-by-server';
}

export async function signOut(): Promise<void> {
  await ask('/api/logout', { method: 'POST' });
}

/** The details under "About you" travel with the account. */
export async function savedProfile(): Promise<Profile | null> {
  const res = await ask('/api/profile').catch(() => null);
  return res?.ok ? ((await res.json()) as { profile: Profile | null }).profile : null;
}
export async function saveProfile(p: Profile): Promise<void> {
  await ask('/api/profile', { method: 'POST', body: JSON.stringify(p) }).catch(() => {});
}

export async function deleteAccount(): Promise<boolean> {
  return (await ask('/api/logout?delete=1', { method: 'POST' }).catch(() => null))?.ok ?? false;
}
