import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';

/** What the cookie holds. It is encrypted, so the browser can carry it but not read it. */
export type Session = { refresh: string; access: string; expires: number };
type Pending = { state: string; verifier: string; at: number };

export const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly',
  'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly',
  'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
  'https://www.googleapis.com/auth/googlehealth.settings.readonly',
];

const SESSION = '__Host-cirrus';
const PENDING = '__Host-cirrus-login';
const YEAR = 365 * 86_400;

export const config = () => ({
  id: (process.env.GOOGLE_CLIENT_ID ?? '').trim(),
  secret: (process.env.GOOGLE_CLIENT_SECRET ?? '').trim(),
  /** Accounts allowed in. Empty means nobody. */
  allowed: (process.env.ALLOWED_EMAIL ?? '').toLowerCase().split(',').map((e: string) => e.trim()).filter(Boolean),
});

const key = (purpose: string) => Buffer.from(hkdfSync('sha256', config().secret, 'cirrus', purpose, 32));

export function seal(value: unknown, purpose: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(purpose), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function unseal<T>(text: string | undefined, purpose: string): T | null {
  if (!text || !config().secret) return null;
  try {
    const raw = Buffer.from(text, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key(purpose), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')) as T;
  } catch {
    return null;
  }
}

const cookies = (req: Request) =>
  Object.fromEntries(
    (req.headers.get('cookie') ?? '').split(';').map((c) => {
      const i = c.indexOf('=');
      return [c.slice(0, i).trim(), c.slice(i + 1).trim()];
    }),
  );

const cookie = (name: string, value: string, maxAge: number) =>
  `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

export const sessionCookie = (s: Session) => cookie(SESSION, seal(s, 'session'), YEAR);
export const clearSession = () => cookie(SESSION, '', 0);
export const readSession = (req: Request) => unseal<Session>(cookies(req)[SESSION], 'session');

export const pendingCookie = (p: Pending) => cookie(PENDING, seal(p, 'login'), 600);
export const clearPending = () => cookie(PENDING, '', 0);
export function readPending(req: Request): Pending | null {
  const p = unseal<Pending>(cookies(req)[PENDING], 'login');
  return p && Date.now() - p.at < 600_000 ? p : null;
}

export const random = () => randomBytes(32).toString('base64url');
export const challenge = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');
export const redirectUri = (req: Request) => `https://${new URL(req.url).host}/api/callback`;

export type TokenReply = { access_token?: string; refresh_token?: string; expires_in?: number; id_token?: string; scope?: string; error?: string };

export async function token(params: Record<string, string>): Promise<{ status: number; body: TokenReply }> {
  const { id, secret } = config();
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: id, client_secret: secret, ...params }),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as TokenReply };
}

/** A session with a working access token. 'gone' means Google ended it and the user has to sign in again. */
export async function fresh(session: Session, force = false): Promise<{ session: Session; renewed: boolean } | 'gone' | 'unavailable'> {
  if (!force && session.expires - Date.now() > 120_000) return { session, renewed: false };
  const { status, body } = await token({ grant_type: 'refresh_token', refresh_token: session.refresh }).catch(() => ({ status: 503, body: {} as TokenReply }));
  if (body.access_token) {
    return {
      renewed: true,
      session: { refresh: body.refresh_token ?? session.refresh, access: body.access_token, expires: Date.now() + (body.expires_in ?? 3600) * 1000 },
    };
  }
  return status === 400 || status === 401 ? 'gone' : 'unavailable';
}

/** Blocks requests made by other websites on the user's behalf. */
export const fromOurPage = (req: Request) => req.headers.get('x-cirrus') === '1' && ['same-origin', null].includes(req.headers.get('sec-fetch-site'));
