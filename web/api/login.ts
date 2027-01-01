import { challenge, config, pendingCookie, random, redirectUri, SCOPES } from './_session.js';

export function GET(req: Request): Response {
  const { id, secret, allowed } = config();
  if (!id || !secret || !allowed.length) return Response.redirect(`https://${new URL(req.url).host}/?problem=setup`, 302);
  const state = random();
  const verifier = random();
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: id,
    redirect_uri: redirectUri(req),
    response_type: 'code',
    scope: SCOPES.join(' '),
    state,
    code_challenge: challenge(verifier),
    code_challenge_method: 'S256',
    // Both are needed for Google to hand out a token that renews itself.
    access_type: 'offline',
    prompt: 'consent',
  }).toString();
  return new Response(null, { status: 302, headers: { Location: url.toString(), 'Set-Cookie': pendingCookie({ state, verifier, at: Date.now() }) } });
}
