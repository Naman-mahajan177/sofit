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

const HOST = 'https://cirrus.example';
let calls = [];
let google;
beforeEach(() => {
  calls = [];
  google = {};
});
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url: String(url), init });
  const answer = Object.entries(google).find(([k]) => String(url).includes(k))?.[1] ?? { status: 404, body: {} };
  return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 });
};
const idToken = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
const jar = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !c.endsWith('=')).join('; ');
const ours = (path, cookie, init = {}) => new Request(HOST + path, { ...init, headers: { 'x-cirrus': '1', 'sec-fetch-site': 'same-origin', cookie: cookie ?? '' } });
const signedIn = (expires = Date.now() + 3_600_000) => session.sessionCookie({ refresh: 'R', access: 'A', expires }).split(';')[0];

async function comeBack({ claims = { email: 'me@example.com', email_verified: true }, scope = session.SCOPES.join(' '), state } = {}) {
  const start = login(new Request(`${HOST}/api/login`));
  const sent = new URL(start.headers.get('location'));
  google = { 'oauth2.googleapis.com/token': { body: { access_token: 'A', refresh_token: 'R', expires_in: 3600, scope, id_token: idToken(claims) } }, revoke: { body: {} } };
  return callback(new Request(`${HOST}/api/callback?code=C&state=${state ?? sent.searchParams.get('state')}`, { headers: { cookie: jar(start) } }));
}

test('asks Google only for reading, with a challenge', () => {
  const url = new URL(login(new Request(`${HOST}/api/login`)).headers.get('location'));
  assert.equal(url.host, 'accounts.google.com');
  assert.equal(url.searchParams.get('redirect_uri'), `${HOST}/api/callback`);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  const scopes = url.searchParams.get('scope').split(' ').filter((s) => s.startsWith('https'));
  assert.ok(scopes.length === 4 && scopes.every((s) => s.endsWith('.readonly')));
});

test('signs the owner in and keeps the tokens unreadable', async () => {
  const res = await comeBack();
  assert.equal(res.headers.get('location'), `${HOST}/`);
  const set = res.headers.getSetCookie().find((c) => c.startsWith('__Host-cirrus='));
  assert.match(set, /HttpOnly; Secure; SameSite=Lax/);
  assert.deepEqual(session.readSession(new Request(HOST, { headers: { cookie: jar(res) } })).refresh, 'R');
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
  const old = signedIn(Date.now() + 30_000);
  google = { 'oauth2.googleapis.com/token': { body: { access_token: 'NEW', expires_in: 3600 } }, 'health.googleapis.com': { body: {} } };
  const res = await read(ours('/api/health/users/me/identity', old));
  assert.equal(calls.at(-1).init.headers.Authorization, 'Bearer NEW');
  assert.equal(session.readSession(new Request(HOST, { headers: { cookie: jar(res) } })).refresh, 'R');

  google = { 'oauth2.googleapis.com/token': { status: 503, body: {} } };
  const down = await me(ours('/api/me', old));
  assert.equal(down.status, 503);
  assert.equal(down.headers.getSetCookie().length, 0);

  google = { 'oauth2.googleapis.com/token': { status: 400, body: { error: 'invalid_grant' } } };
  const gone = await me(ours('/api/me', old));
  assert.deepEqual(await gone.json(), { signedIn: false, ended: true });
  assert.match(gone.headers.getSetCookie()[0], /Max-Age=0/);
});
