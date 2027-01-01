import { readAccount, writeAccount } from './_account.js';
import { fromOurPage, readSession } from './_session.js';

/** Birth date, height and the rest of "About you", so a new browser doesn't have to ask again. */
async function handle(req: Request): Promise<Response> {
  if (!fromOurPage(req)) return Response.json({}, { status: 403 });
  const session = readSession(req);
  if (!session) return Response.json({}, { status: 401 });
  try {
    const account = await readAccount();
    if (!account || account.version !== session.version) return Response.json({}, { status: 401 });
    if (req.method === 'GET') return Response.json({ profile: account.profile ?? null });
    const text = await req.text();
    if (text.length > 1000) return Response.json({}, { status: 413 });
    await writeAccount({ ...account, profile: JSON.parse(text) as unknown });
    return Response.json({ ok: true });
  } catch {
    return Response.json({}, { status: 503 });
  }
}

export const GET = handle;
export const POST = handle;
