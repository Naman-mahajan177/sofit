import { del, get, put } from '@vercel/blob';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

import { seal, unseal } from './_session.js';

/** The one account. It is encrypted before it is stored, so the storage alone gives nothing away. */
export type Account = {
  email: string;
  /** Missing when the account only signs in with Google. */
  password?: string;
  /** Google's permission to read the health data. */
  refresh: string;
  /** Changes with the password. Cookies made under an older one stop working. */
  version: string;
  fails: number;
  lockedUntil: number;
  /** "About you" from the settings. */
  profile?: unknown;
};

const FILE = 'account.sealed';

/** Where the account lives. Tests replace these. */
export const disk = {
  async read(): Promise<string | null> {
    const found = await get(FILE, { access: 'private', useCache: false });
    return found?.statusCode === 200 ? await new Response(found.stream).text() : null;
  },
  async write(text: string): Promise<void> {
    await put(FILE, text, { access: 'private', allowOverwrite: true, contentType: 'text/plain', cacheControlMaxAge: 60 });
  },
  async remove(): Promise<void> {
    await del(FILE);
  },
};

export async function readAccount(): Promise<Account | null> {
  const text = await disk.read();
  return text ? unseal<Account>(text, 'account') : null;
}
export const writeAccount = (a: Account) => disk.write(seal(a, 'account'));

// ---- passwords ----

const stretch = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => scrypt(password.normalize('NFKC'), salt, 32, { N: 65_536, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }, (e, k) => (e ? reject(e) : resolve(k))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('base64url')}.${(await stretch(password, salt)).toString('base64url')}`;
}

export async function samePassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split('.').map((p) => Buffer.from(p, 'base64url'));
  return timingSafeEqual(await stretch(password, salt), hash);
}

/** Null when it will do. Length is what makes a password hard to guess, so that is all we ask for. */
export function passwordProblem(password: unknown, email = ''): string | null {
  if (typeof password !== 'string' || password.length < 10) return 'Use at least 10 characters.';
  if (password.length > 200) return 'Use 200 characters or fewer.';
  if (new Set(password).size < 4 || password.toLowerCase().includes(email.split('@')[0] || '\0')) return 'That one is easy to guess. Try three or four unrelated words.';
  return null;
}

// ---- wrong tries ----

const FREE_TRIES = 5;
/** After five wrong tries each further one doubles the wait, from a minute up to a day. */
export const waitAfter = (fails: number) => (fails < FREE_TRIES ? 0 : Math.min(60_000 * 2 ** (fails - FREE_TRIES), 86_400_000));
