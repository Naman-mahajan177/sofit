export class AuthRequiredError extends Error {
  constructor(message = 'Google sign-in required') {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

const ask = (path: string, init?: RequestInit) => window.fetch(path, { ...init, headers: { 'X-Cirrus': '1' } });

export async function isSignedIn(): Promise<boolean> {
  const res = await ask('/api/me');
  if (!res.ok) throw new Error('Could not reach the server');
  return ((await res.json()) as { signedIn: boolean }).signedIn;
}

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
