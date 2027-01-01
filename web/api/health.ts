import { fresh } from './_renew.js';
import { fromOurPage, readSession, sessionCookie } from './_session.js';

/** The only Google Health calls that get through. All of them read. */
const READS: [string, RegExp][] = [
  ['GET', /^users\/me\/(identity|pairedDevices)$/],
  ['GET', /^users\/me\/dataTypes\/[a-z0-9-]+\/dataPoints(:reconcile)?$/],
  ['POST', /^users\/me\/dataTypes\/[a-z0-9-]+\/dataPoints:(rollUp|dailyRollUp)$/],
];

const refuse = (status: number, message: string) => Response.json({ error: { message } }, { status });

async function pass(req: Request): Promise<Response> {
  if (!fromOurPage(req)) return refuse(403, 'Not allowed');
  const url = new URL(req.url);
  let path: string;
  try {
    path = decodeURIComponent(url.pathname.replace(/^\/api\/health\/?/, ''));
  } catch {
    return refuse(404, 'Not found');
  }
  if (!READS.some(([method, pattern]) => method === req.method && pattern.test(path))) return refuse(404, 'Not found');

  const stored = readSession(req);
  if (!stored) return refuse(401, 'Sign in');
  const ready = await fresh(stored);
  if (ready === 'gone') return refuse(401, 'Sign in');
  if (ready === 'unavailable') return refuse(503, 'Google is not answering');

  const body = req.method === 'POST' ? await req.text() : undefined;
  if (body && body.length > 5000) return refuse(413, 'Too long');
  const res = await fetch(`https://health.googleapis.com/v4/${path}${url.search}`, {
    method: req.method,
    headers: { Authorization: `Bearer ${ready.session.access}`, Accept: 'application/json', 'Content-Type': 'application/json' },
    body,
  });
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  if (ready.renewed) headers.set('Set-Cookie', sessionCookie(ready.session));
  return new Response(await res.text(), { status: res.status, headers });
}

export const GET = pass;
export const POST = pass;
