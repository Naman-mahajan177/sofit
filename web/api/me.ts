import { fresh } from './_renew.js';
import { clearSession, fromOurPage, readSession, sessionCookie } from './_session.js';

/** Says whether the user is signed in, and renews access ahead of a sync. */
export async function GET(req: Request): Promise<Response> {
  if (!fromOurPage(req)) return Response.json({ signedIn: false }, { status: 403 });
  const session = readSession(req);
  if (!session) return Response.json({ signedIn: false });
  const result = await fresh(session, new URL(req.url).searchParams.get('renew') === '1');
  if (result === 'unavailable') return Response.json({ error: 'Google is not answering' }, { status: 503 });
  if (result === 'gone') return Response.json({ signedIn: false, ended: true }, { headers: { 'Set-Cookie': clearSession() } });
  return Response.json({ signedIn: true, remember: session.remember }, result.renewed ? { headers: { 'Set-Cookie': sessionCookie(result.session) } } : undefined);
}
