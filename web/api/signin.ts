import { type Account, Changed, readTagged, samePassword, waitAfter, writeAccount } from './_account.js';
import { access } from './_renew.js';
import { config, fromOurPage, ready, sessionCookie } from './_session.js';

const no = (status: number, problem: string, more = {}) => Response.json({ problem, ...more }, { status });
const WRONG = 'That email and password don’t match.';

/** Remembered between requests, so a flood of guesses is turned away without touching the storage. */
let lockedUntil = 0;

const minutes = (ms: number) => {
  const m = Math.ceil(ms / 60_000);
  return m < 60 ? `${m} ${m === 1 ? 'minute' : 'minutes'}` : `${Math.ceil(m / 60)} ${m <= 60 ? 'hour' : 'hours'}`;
};
const wait = (until: number) => no(429, `Too many wrong tries. Wait ${minutes(until - Date.now())}, or continue with Google.`);

export async function POST(req: Request): Promise<Response> {
  if (!fromOurPage(req)) return no(403, 'Not allowed');
  if (!ready()) return no(503, 'Cirrus isn’t connected to Google yet.');
  const { email = '', password = '', remember } = (await req.json().catch(() => ({}))) as { email?: string; password?: string; remember?: boolean };
  if (!config().allowed.includes(String(email).trim().toLowerCase()) || typeof password !== 'string' || password.length > 200) return no(401, WRONG);
  if (lockedUntil > Date.now()) return wait(lockedUntil);

  let account: Account | null;
  let tag: string | undefined;
  try {
    const found = await readTagged();
    account = found?.account ?? null;
    tag = found?.tag;
  } catch {
    return no(503, 'Can’t reach your account right now. Try again in a minute.');
  }
  if (!account) return no(404, 'There’s no account yet, so this will create one.', { create: true });
  if (!account.password) return no(409, 'This account has no password yet. Continue with Google, or choose “Forgot password” to set one.');
  lockedUntil = account.lockedUntil;
  if (lockedUntil > Date.now()) return wait(lockedUntil);

  // The try is counted before the password is looked at. Otherwise a hundred guesses sent at the same moment would all
  // be checked before the first wrong one had been written down.
  const fails = account.fails + 1;
  const until = waitAfter(fails) ? Date.now() + waitAfter(fails) : 0;
  try {
    await writeAccount({ ...account, fails, lockedUntil: until }, tag);
  } catch (e) {
    return e instanceof Changed ? no(429, 'Another sign-in is being checked. Try again.') : no(503, 'Can’t reach your account right now. Try again in a minute.');
  }
  if (!(await samePassword(password, account.password))) {
    lockedUntil = until;
    return until ? wait(until) : no(401, WRONG);
  }
  await writeAccount({ ...account, fails: 0, lockedUntil: 0 }).catch(() => {});

  const got = await access(account.refresh);
  if (got === 'unavailable') return no(503, 'Google isn’t answering. Try again in a minute.');
  if (got === 'gone') return no(409, 'Google ended its connection to Cirrus. Continue with Google once to reconnect.');
  return Response.json(
    { ok: true },
    { headers: { 'Set-Cookie': sessionCookie({ ...got, version: account.version, remember: !!remember, since: Date.now() }) } },
  );
}
