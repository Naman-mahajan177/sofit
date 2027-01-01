import { hashPassword, passwordProblem } from './_account.js';
import { config, fromOurPage, ready, toGoogle } from './_session.js';

/**
 * Creates the account, or sets a new password on it. Either way Google then confirms that the email
 * belongs to whoever is asking, and nothing is stored until it has (see callback.ts).
 */
export async function POST(req: Request): Promise<Response> {
  if (!fromOurPage(req)) return Response.json({ problem: 'Not allowed' }, { status: 403 });
  if (!ready()) return Response.json({ problem: 'Cirrus isn’t connected to Google yet.' }, { status: 503 });
  const { email = '', password, remember } = (await req.json().catch(() => ({}))) as { email?: string; password?: string; remember?: boolean };
  const who = String(email).trim().toLowerCase();
  if (!config().allowed.includes(who)) return Response.json({ field: 'email', problem: 'This Cirrus is private, and that isn’t its owner’s email.' }, { status: 403 });
  const problem = passwordProblem(password, who);
  if (problem) return Response.json({ field: 'password', problem }, { status: 400 });
  const { url, cookie } = toGoogle(req, { remember: !!remember, password: await hashPassword(password!) }, who);
  return Response.json({ next: url }, { headers: { 'Set-Cookie': cookie } });
}
