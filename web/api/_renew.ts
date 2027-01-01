import { readAccount } from './_account.js';
import { type Session, token, type TokenReply } from './_session.js';

export type Renewed = { session: Session; renewed: boolean } | 'gone' | 'unavailable';

/** Swaps Google's long-lived permission for an hour of access. 'gone' means Google ended it. */
export async function access(refresh: string): Promise<{ access: string; expires: number } | 'gone' | 'unavailable'> {
  const { status, body } = await token({ grant_type: 'refresh_token', refresh_token: refresh }).catch(() => ({ status: 503, body: {} as TokenReply }));
  if (body.access_token) return { access: body.access_token, expires: Date.now() + (body.expires_in ?? 3600) * 1000 };
  return status === 400 || status === 401 ? 'gone' : 'unavailable';
}

/** A session with a working access token. Renewing is also when a changed password or deleted account ends it. */
export async function fresh(session: Session, force = false): Promise<Renewed> {
  if (!force && session.expires - Date.now() > 120_000) return { session, renewed: false };
  let account;
  try {
    account = await readAccount();
  } catch {
    return 'unavailable';
  }
  if (!account || account.version !== session.version) return 'gone';
  const got = await access(account.refresh);
  return typeof got === 'string' ? got : { renewed: true, session: { ...session, ...got } };
}
