import { clearSession, fromOurPage, readSession } from './_session.js';

export async function POST(req: Request): Promise<Response> {
  if (!fromOurPage(req)) return Response.json({ ok: false }, { status: 403 });
  const session = readSession(req);
  if (session) {
    await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: session.refresh }) }).catch(() => {});
  }
  return Response.json({ ok: true }, { headers: { 'Set-Cookie': clearSession() } });
}
