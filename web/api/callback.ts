import { randomUUID } from 'node:crypto';

import { readAccount, writeAccount } from './_account.js';
import { clearPending, config, readPending, redirectUri, SCOPES, sessionCookie, token } from './_session.js';

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const home = (problem?: string, cookie?: string) => {
    const headers = new Headers({ Location: `https://${url.host}/${problem ? `?problem=${problem}` : ''}` });
    headers.append('Set-Cookie', clearPending());
    if (cookie) headers.append('Set-Cookie', cookie);
    return new Response(null, { status: 302, headers });
  };
  const pending = readPending(req);
  const code = url.searchParams.get('code');
  if (url.searchParams.get('error')) return home('cancelled');
  if (!pending || !code || url.searchParams.get('state') !== pending.state) return home('expired');

  const { body } = await token({ grant_type: 'authorization_code', code, code_verifier: pending.verifier, redirect_uri: redirectUri(req) });
  if (!body.access_token || !body.refresh_token || !body.id_token) return home('google');

  // Straight from Google over HTTPS in answer to our secret, so the contents can be trusted without checking the signature.
  const claims = JSON.parse(Buffer.from(body.id_token.split('.')[1], 'base64url').toString('utf8')) as { email?: string; email_verified?: boolean };
  const email = (claims.email ?? '').toLowerCase();
  if (!claims.email_verified || !config().allowed.includes(email)) {
    await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: body.refresh_token }) }).catch(() => {});
    return home('account');
  }
  const granted = new Set((body.scope ?? '').split(' '));
  if (SCOPES.some((s) => s.startsWith('https://') && !granted.has(s))) return home('permissions');

  try {
    const old = await readAccount();
    const version = pending.password || !old ? randomUUID() : old.version;
    await writeAccount({ ...old, email, password: pending.password ?? old?.password, refresh: body.refresh_token, version, fails: 0, lockedUntil: 0 });
    return home(
      undefined,
      sessionCookie({ version, access: body.access_token, expires: Date.now() + (body.expires_in ?? 3600) * 1000, remember: pending.remember, since: Date.now() }),
    );
  } catch (e) {
    console.error('account storage', (e as Error).message);
    return home('storage');
  }
}
