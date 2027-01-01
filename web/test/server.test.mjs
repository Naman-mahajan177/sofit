import './ts.mjs';

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

process.env.GOOGLE_CLIENT_ID = 'id.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
process.env.ALLOWED_EMAIL = 'Me@Example.com';

const session = await import('../api/_session.ts');
const { GET: login } = await import('../api/login.ts');
const { GET: callback } = await import('../api/callback.ts');
const { GET: me } = await import('../api/me.ts');
const { GET: read, POST: write } = await import('../api/health.ts');
const { POST: signup } = await import('../api/signup.ts');
const { POST: signin } = await import('../api/signin.ts');
const { POST: logout } = await import('../api/logout.ts');
const store = await import('../api/_account.ts');

const HOST = 'https://cirrus.example';
let calls = [];
let google;
let saved = null;
let writes = 0;
Object.assign(store.disk, {
  read: async () => saved && { text: saved, tag: saved },
  write: async (t, over) => {
    if (over && over !== saved) throw new store.Changed();
    saved = t;
    writes++;
  },
  remove: async () => (saved = null),
});
beforeEach(() => {
  calls = [];
  google = {};
  saved = null;
  writes = 0;
});
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url: String(url), init });
  const answer = Object.entries(google).find(([k]) => String(url).includes(k))?.[1] ?? { status: 404, body: {} };
  return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 });
};
const idToken = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
const jar = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !c.endsWith('=')).join('; ');
const ours = (path, cookie, init = {}) => new Request(HOST + path, { ...init, headers: { 'x-cirrus': '1', 'sec-fetch-site': 'same-origin', cookie: cookie ?? '' } });
const signedIn = (expires = Date.now() + 3_600_000) => session.sessionCookie({ version: 'v1', access: 'A', expires, remember: true, since: Date.now() }).split(';')[0];

const account = (more) => store.writeAccount({ email: 'me@example.com', refresh: 'R', version: 'v1', fails: 0, lockedUntil: 0, ...more });
const post = (fn, path, body, cookie) => fn(ours(path, cookie, { method: 'POST', body: JSON.stringify(body) }));

async function comeBack({ start = login(new Request(`${HOST}/api/login`)), at, claims = { email: 'me@example.com', email_verified: true }, scope = session.SCOPES.join(' '), state } = {}) {
  const sent = new URL(at ?? start.headers.get('location'));
  google = { 'oauth2.googleapis.com/token': { body: { access_token: 'A', refresh_token: 'R', expires_in: 3600, scope, id_token: idToken(claims) } }, revoke: { body: {} } };
  return callback(new Request(`${HOST}/api/callback?code=C&state=${state ?? sent.searchParams.get('state')}`, { headers: { cookie: jar(start) } }));
}

test('asks Google only for reading, with a challenge', () => {
  const url = new URL(login(new Request(`${HOST}/api/login`)).headers.get('location'));
  assert.equal(url.host, 'accounts.google.com');
  assert.equal(url.searchParams.get('redirect_uri'), `${HOST}/api/callback`);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(!url.href.includes('example.com'), 'the owner’s address must not reach strangers');
  const scopes = url.searchParams.get('scope').split(' ').filter((s) => s.startsWith('https'));
  assert.ok(scopes.length === 4 && scopes.every((s) => s.endsWith('.readonly')));
});

test('signs the owner in and keeps the tokens unreadable', async () => {
  const res = await comeBack();
  assert.equal(res.headers.get('location'), `${HOST}/`);
  const set = res.headers.getSetCookie().find((c) => c.startsWith('__Host-cirrus='));
  assert.match(set, /HttpOnly; Secure; SameSite=Lax/);
  assert.equal(session.readSession(new Request(HOST, { headers: { cookie: jar(res) } })).access, 'A');
  assert.equal((await store.readAccount()).refresh, 'R');
  assert.ok(!saved.includes('example.com') && !Buffer.from(saved, 'base64url').toString('latin1').includes('example.com'));
  assert.ok(!Buffer.from(set.split('=')[1].split(';')[0], 'base64url').toString().includes('refresh'));
});

test('turns away other accounts and gives their access back', async () => {
  const res = await comeBack({ claims: { email: 'someone@example.com', email_verified: true } });
  assert.match(res.headers.get('location'), /problem=account/);
  assert.equal(jar(res), '');
  assert.ok(calls.some((c) => c.url.includes('revoke')));
  assert.match((await comeBack({ claims: { email: 'me@example.com', email_verified: false } })).headers.get('location'), /problem=account/);
});

test('refuses a forged return and missing permissions', async () => {
  assert.match((await comeBack({ state: 'forged' })).headers.get('location'), /problem=expired/);
  assert.match((await comeBack({ scope: 'openid email' })).headers.get('location'), /problem=permissions/);
});

test('lets nobody in when no owner is set', () => {
  process.env.ALLOWED_EMAIL = '';
  assert.match(login(new Request(`${HOST}/api/login`)).headers.get('location'), /problem=setup/);
  process.env.ALLOWED_EMAIL = 'Me@Example.com';
});

test('a changed cookie is worthless', () => {
  const good = signedIn();
  const bad = good.slice(0, -3) + (good.endsWith('AAA') ? 'BBB' : 'AAA');
  assert.equal(session.readSession(new Request(HOST, { headers: { cookie: bad } })), null);
});

test('reads health data with the hidden token and nothing else gets through', async () => {
  google = { 'health.googleapis.com': { body: { dataPoints: [] } } };
  const ok = await read(ours('/api/health/users/me/dataTypes/sleep/dataPoints:reconcile?filter=a%20%3E%3D%20%22b%22', signedIn()));
  assert.equal(ok.status, 200);
  assert.equal(calls[0].url, 'https://health.googleapis.com/v4/users/me/dataTypes/sleep/dataPoints:reconcile?filter=a%20%3E%3D%20%22b%22');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer A');
  for (const [fn, path, method] of [
    [read, '/api/health/users/me/dataTypes/sleep/dataPoints/123', 'GET'],
    [read, '/api/health/users/someone/identity', 'GET'],
    [read, '/api/health/users/me/..%2f..%2fv1/things', 'GET'],
    [write, '/api/health/users/me/dataTypes/sleep/dataPoints:batchDelete', 'POST'],
    [write, '/api/health/users/me/dataTypes/sleep/dataPoints', 'POST'],
  ]) {
    assert.equal((await fn(ours(path, signedIn(), { method }))).status, 404, path);
  }
  assert.equal(calls.length, 1);
});

test('other websites and signed-out visitors get nothing', async () => {
  const path = '/api/health/users/me/identity';
  assert.equal((await read(ours(path))).status, 401);
  assert.equal((await read(new Request(HOST + path, { headers: { cookie: signedIn() } }))).status, 403);
  assert.equal((await read(new Request(HOST + path, { headers: { cookie: signedIn(), 'x-cirrus': '1', 'sec-fetch-site': 'cross-site' } }))).status, 403);
  assert.equal(calls.length, 0);
});

test('renews access before it runs out, and signs out only when Google says so', async () => {
  await account();
  const old = signedIn(Date.now() + 30_000);
  google = { 'oauth2.googleapis.com/token': { body: { access_token: 'NEW', expires_in: 3600 } }, 'health.googleapis.com': { body: {} } };
  const res = await read(ours('/api/health/users/me/identity', old));
  assert.equal(calls.at(-1).init.headers.Authorization, 'Bearer NEW');
  assert.equal(session.readSession(new Request(HOST, { headers: { cookie: jar(res) } })).access, 'NEW');

  google = { 'oauth2.googleapis.com/token': { status: 503, body: {} } };
  const down = await me(ours('/api/me', old));
  assert.equal(down.status, 503);
  assert.equal(down.headers.getSetCookie().length, 0);

  google = { 'oauth2.googleapis.com/token': { status: 400, body: { error: 'invalid_grant' } } };
  const gone = await me(ours('/api/me', old));
  assert.deepEqual(await gone.json(), { signedIn: false, ended: true });
  assert.match(gone.headers.getSetCookie()[0], /Max-Age=0/);
});

const PASSWORD = 'seven clouds over pune';
const create = async (password = PASSWORD, remember = true, email = 'me@example.com') => {
  const res = await post(signup, '/api/signup', { email, password, remember });
  const body = await res.json();
  return { res, body, done: body.next && (await comeBack({ start: res, at: body.next })) };
};
const renews = { 'oauth2.googleapis.com/token': { body: { access_token: 'B', expires_in: 3600 } } };

test('creating an account stores nothing until Google confirms the email', async () => {
  const res = await post(signup, '/api/signup', { email: ' ME@example.com ', password: PASSWORD, remember: true });
  const { next } = await res.json();
  assert.equal(saved, null);
  assert.match((await comeBack({ start: res, at: next, claims: { email: 'other@example.com', email_verified: true } })).headers.get('location'), /problem=account/);
  assert.equal(saved, null);
  assert.equal((await comeBack({ start: res, at: next })).headers.get('location'), `${HOST}/`);
  const a = await store.readAccount();
  assert.ok(a.password && !a.password.includes(PASSWORD));
});

test('only the owner’s email and a decent password will do', async () => {
  assert.equal((await create(PASSWORD, true, 'someone@example.com')).res.status, 403);
  for (const weak of ['short', 'aaaaaaaaaaaa', 'me-and-you-me', undefined]) assert.equal((await post(signup, '/api/signup', { email: 'me@example.com', password: weak })).status, 400, String(weak));
  assert.equal(calls.length, 0);
});

test('the password opens the account, and remember me decides how long for', async () => {
  await create();
  google = renews;
  const kept = await post(signin, '/api/signin', { email: 'Me@example.com', password: PASSWORD, remember: true });
  assert.match(kept.headers.getSetCookie()[0], /Max-Age=31536000/);
  const brief = await post(signin, '/api/signin', { email: 'me@example.com', password: PASSWORD, remember: false });
  assert.doesNotMatch(brief.headers.getSetCookie()[0], /Max-Age/);
  assert.deepEqual(await (await me(ours('/api/me', jar(brief)))).json(), { signedIn: true, remember: false });
  const yesterday = session.sessionCookie({ version: 'v1', access: 'A', expires: Date.now() + 1e6, remember: false, since: Date.now() - 13 * 3_600_000 }).split(';')[0];
  assert.deepEqual(await (await me(ours('/api/me', yesterday))).json(), { signedIn: false });
  assert.equal((await signin(new Request(`${HOST}/api/signin`, { method: 'POST', body: JSON.stringify({ email: 'me@example.com', password: PASSWORD }) }))).status, 403);
});

test('a new password signs every other browser out', async () => {
  const first = jar((await create()).done);
  await create('nine rivers under delhi');
  google = renews;
  assert.deepEqual(await (await me(ours('/api/me?renew=1', first))).json(), { signedIn: false, ended: true });
  assert.equal((await post(signin, '/api/signin', { email: 'me@example.com', password: PASSWORD })).status, 401);
  assert.equal((await post(signin, '/api/signin', { email: 'me@example.com', password: 'nine rivers under delhi' })).status, 200);
});

test('continuing with Google keeps the password', async () => {
  await create();
  await comeBack();
  assert.ok((await store.readAccount()).password);
});

test('signing out leaves the account and Google alone; deleting removes the account', async () => {
  const cookie = jar((await create()).done);
  calls = [];
  await logout(ours('/api/logout', cookie, { method: 'POST' }));
  assert.ok(saved);
  assert.equal((await logout(ours('/api/logout?delete=1', '', { method: 'POST' }))).status, 401);
  assert.ok(saved);
  assert.equal((await logout(ours('/api/logout?delete=1', cookie, { method: 'POST' }))).status, 200);
  assert.equal(saved, null);
  assert.equal(calls.length, 0);
});

test('details travel with the account, only for whoever is signed in', async () => {
  const { GET, POST } = await import('../api/profile.ts');
  const cookie = jar((await create()).done);
  assert.equal((await post(POST, '/api/profile', { heightCm: 175 })).status, 401);
  assert.equal((await post(POST, '/api/profile', { heightCm: 175 }, cookie)).status, 200);
  await comeBack();
  assert.deepEqual(await (await GET(ours('/api/profile', cookie))).json(), { profile: { heightCm: 175 } });
  await create('nine rivers under delhi');
  assert.equal((await GET(ours('/api/profile', cookie))).status, 401);
  assert.equal((await post(POST, '/api/profile', { x: 'y'.repeat(2000) }, jar((await create()).done))).status, 413);
});

test('a hundred guesses at once get no more tries than five in a row', async () => {
  await create();
  const tries = await Promise.all(Array.from({ length: 100 }, () => post(signin, '/api/signin', { email: 'me@example.com', password: 'not the password' })));
  assert.equal(tries.filter((r) => r.status === 401).length, 1);
  assert.equal((await store.readAccount()).fails, 1);
  google = renews;
  assert.equal((await post(signin, '/api/signin', { email: 'me@example.com', password: PASSWORD })).status, 200);
  assert.equal((await store.readAccount()).fails, 0);
});

test('a copied cookie stops working after a year, and odd addresses are turned away', async () => {
  const old = session.sessionCookie({ version: 'v1', access: 'A', expires: Date.now() + 1e6, remember: true, since: Date.now() - 366 * 86_400_000 }).split(';')[0];
  assert.deepEqual(await (await me(ours('/api/me', old))).json(), { signedIn: false });
  assert.equal((await read(ours('/api/health/%E0%A4%A', signedIn()))).status, 404);
  assert.equal((await write(ours('/api/health/users/me/dataTypes/steps/dataPoints:rollUp', signedIn(), { method: 'POST', body: 'x'.repeat(6000) }))).status, 413);
});

// Last, because the lock outlives a request.
test('guessing is shut down after a few tries without wearing out the storage', async () => {
  await create();
  writes = 0;
  const guess = (email = 'me@example.com') => post(signin, '/api/signin', { email, password: 'not the password', remember: true });
  const seen = [];
  for (let i = 0; i < 40; i++) seen.push((await guess()).status);
  assert.deepEqual(seen.slice(0, 5), [401, 401, 401, 401, 429]);
  assert.ok(seen.slice(5).every((s) => s === 429));
  assert.equal(writes, 5);
  assert.equal((await post(signin, '/api/signin', { email: 'me@example.com', password: PASSWORD })).status, 429);
  assert.equal((await guess('someone@example.com')).status, 401);
  assert.equal(store.waitAfter(6), 120_000);
  assert.equal(store.waitAfter(60), 86_400_000);
});
