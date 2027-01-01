import { disk, readAccount } from './_account.js';
import { clearSession, fromOurPage, readSession } from './_session.js';

/**
 * Signs this browser out. With ?delete=1 the account goes too. Google's permission is left alone in both cases:
 * the phone app shares it, and withdrawing it here would sign the phone out.
 */
export async function POST(req: Request): Promise<Response> {
  if (!fromOurPage(req)) return Response.json({ ok: false }, { status: 403 });
  if (new URL(req.url).searchParams.get('delete') === '1') {
    const session = readSession(req);
    try {
      const account = await readAccount();
      if (!session || (account && account.version !== session.version)) return Response.json({ ok: false }, { status: 401 });
      if (account) await disk.remove();
    } catch {
      return Response.json({ ok: false }, { status: 503 });
    }
  }
  return Response.json({ ok: true }, { headers: { 'Set-Cookie': clearSession() } });
}
