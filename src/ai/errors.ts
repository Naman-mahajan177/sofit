/** A reply from the AI service saying no. `status` is the HTTP code. */
export class AiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** The whole reply, which says things the message leaves out, such as whether a limit is daily. */
    public raw = message,
  ) {
    super(message);
    this.name = 'AiError';
  }
}

/** Every saved AI has reached a limit. `until` is when the first one is free again. */
export class AllRestingError extends AiError {
  constructor(public until: number) {
    super(429, 'All at their limit');
    this.name = 'AllRestingError';
  }
}

/** Turns anything that can go wrong with an AI request into what happened and what to do. */
export function explainAiError(e: unknown, fallback = 'The AI'): string {
  const service = (e as { service?: string })?.service ?? fallback;
  if (e instanceof AllRestingError) {
    const at = new Date(e.until);
    const soon = e.until - Date.now() < 90_000;
    return `Every AI you’ve added has reached its limit. ${soon ? 'Try again in a minute' : `The next one is free again at ${at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}, or add another free key in Settings.`;
  }
  const message = (e as Error)?.message ?? '';
  if (!(e instanceof AiError)) {
    if ((e as Error)?.name === 'TimeoutError') return `${service} took too long to answer. Try again.`;
    if (/fetch|network|connect|resolve host|timeout|socket|unreachable/i.test(message)) {
      return `Couldn’t reach ${service}. Check your internet connection, then try again.`;
    }
    return `Something went wrong while asking ${service}. Try again.`;
  }
  if (e.status === 401 || e.status === 403 || /api key|credentials|user not found/i.test(message)) {
    return `${service} didn’t accept your key. Add a new one in Settings.`;
  }
  if (e.status === 402 || /credit|billing|prepay|spend(ing)? cap|insufficient/i.test(message)) {
    return `Your ${service} credit has run out or hit its cap. Top it up, or switch to a free model in Settings.`;
  }
  if (e.status === 429) return `You’ve reached ${service}’s limit for now. Wait a minute, or pick another model in Settings.`;
  if (e.status === 404) return `This model isn’t available from ${service} any more. Pick another one in Settings.`;
  if (e.status >= 500) return `${service} is having trouble right now. Try again in a few minutes.`;
  return `${service} couldn’t answer: ${message.split('\n')[0].slice(0, 140)}`;
}
