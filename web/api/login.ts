import { ready, toGoogle } from './_session.js';

/** "Continue with Google". */
export function GET(req: Request): Response {
  const here = new URL(req.url);
  if (!ready()) return Response.redirect(`https://${here.host}/?problem=setup`, 302);
  const { url, cookie } = toGoogle(req, { remember: here.searchParams.get('remember') !== '0' });
  return new Response(null, { status: 302, headers: { Location: url, 'Set-Cookie': cookie } });
}
