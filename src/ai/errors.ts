/** A reply from the AI service saying no. `status` is the HTTP code. */
export class AiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'AiError';
  }
}

/** Turns anything that can go wrong with an AI request into what happened and what to do. */
export function explainAiError(e: unknown, service: string): string {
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
