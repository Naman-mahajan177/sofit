import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';

/** What the cookie holds. It is encrypted, so the browser can carry it but not read it. */
export type Session = { version: string; access: string; expires: number; remember: boolean; since: number };
/** Kept while the user is on Google's page. `password` is the scrambled new password, if one was chosen. */
type Pending = { state: string; verifier: string; at: number; remember: boolean; password?: string };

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
/** Without "remember me" the cookie goes when the browser closes, and stops working after this long anyway. */
const SHORT = 12 * 3_600_000;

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

const cookie = (name: string, value: string, maxAge: number | null) =>
  `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax${maxAge == null ? '' : `; Max-Age=${maxAge}`}`;

export const sessionCookie = (s: Session) => cookie(SESSION, seal(s, 'session'), s.remember ? YEAR : null);
export const clearSession = () => cookie(SESSION, '', 0);
export function readSession(req: Request): Session | null {
  const s = unseal<Session>(cookies(req)[SESSION], 'session');
  // Browsers drop old cookies, but a copied one would not drop itself.
  return s?.version && Date.now() - s.since < (s.remember ? YEAR * 1000 : SHORT) ? s : null;
}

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

/** Blocks requests made by other websites on the user's behalf. */
export const fromOurPage = (req: Request) => req.headers.get('x-cirrus') === '1' && ['same-origin', null].includes(req.headers.get('sec-fetch-site'));

/** Starts Google's sign-in page. The cookie proves that whoever comes back is whoever left. */
export function toGoogle(req: Request, extra: Pick<Pending, 'remember' | 'password'>, email?: string): { url: string; cookie: string } {
  const state = random();
  const verifier = random();
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: config().id,
    redirect_uri: redirectUri(req),
    response_type: 'code',
    scope: SCOPES.join(' '),
    state,
    code_challenge: challenge(verifier),
    code_challenge_method: 'S256',
    // Both are needed for Google to hand out a token that renews itself.
    access_type: 'offline',
    prompt: 'consent',
    // Only when the visitor typed it. Filling it in for everyone would tell strangers whose account this is.
    ...(email ? { login_hint: email } : {}),
  }).toString();
  return { url: url.toString(), cookie: pendingCookie({ state, verifier, at: Date.now(), ...extra }) };
}

export const ready = () => !!(config().id && config().secret && config().allowed.length);
