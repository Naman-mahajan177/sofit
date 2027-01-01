import { AiError, AllRestingError } from './errors';
import { streamGemini } from './gemini';
import { streamOpenAi } from './openai';
import { type Ai, PROVIDERS, rest, restingUntil } from './providers';
import type { ChatMessage, StreamOptions, ToolDefinition } from './types';

type AgentOptions = Omit<StreamOptions, 'tools' | 'allowTools' | 'apiKey' | 'model'> & {
  /** Who to ask, in order. See getAis. */
  ais: Ai[];
  tools: ToolDefinition[];
  runTool: (name: string, args: Record<string, unknown>) => Promise<unknown> | unknown;
  onToolCall?: (name: string) => void;
  /** The answer starts over with someone else, so anything shown so far should go. */
  onSwitch?: (to: Ai) => void;
  maxRounds?: number;
};

const STREAM = { gemini: streamGemini, openrouter: streamOpenAi('openrouter'), mistral: streamOpenAi('mistral') };

/** Chat with tool use. When one AI has reached its limit or is down, the next one answers instead. */
export async function runAgent({ ais, onSwitch, ...opts }: AgentOptions): Promise<string> {
  const awake = ais.filter((ai) => !restingUntil(ai));
  if (ais.length && !awake.length) throw new AllRestingError(Math.min(...ais.map((ai) => restingUntil(ai))));
  let limited = 0;
  let failure: unknown = new AiError(401, 'No key');
  let refused = '';
  for (const [i, ai] of awake.entries()) {
    // A refused key is refused for all of its models.
    if (refused === ai.provider) continue;
    if (i) onSwitch?.(ai);
    try {
      return await answer(ai, opts);
    } catch (e) {
      if (e instanceof AiError) {
        if ([402, 404, 429].includes(e.status)) rest(ai, e);
        if (e.status === 429) limited++;
        if (e.status === 401 || e.status === 403 || /api key/i.test(e.message)) refused = ai.provider;
      } else if ((e as Error).name !== 'TimeoutError') {
        // Stopped by the user, or no connection: asking someone else wouldn't help.
        throw Object.assign(e as Error, { service: PROVIDERS[ai.provider].name });
      }
      // The first failure that isn't a plain limit is the one worth explaining.
      if (!(failure instanceof AiError && failure.status !== 401 && failure.status !== 429)) failure = Object.assign(e as Error, { service: PROVIDERS[ai.provider].name });
    }
  }
  if (limited && ais.length > 1 && ais.every((ai) => restingUntil(ai))) throw new AllRestingError(Math.min(...ais.map((ai) => restingUntil(ai))));
  throw failure;
}

/** Keeps calling tools until the model answers in plain text. */
async function answer(ai: Ai, { runTool, onToolCall, maxRounds = 6, ...opts }: Omit<AgentOptions, 'ais' | 'onSwitch'>): Promise<string> {
  const messages: ChatMessage[] = [...opts.messages];
  for (let round = 0; round <= maxRounds; round++) {
    const allowTools = round < maxRounds;
    const { content, toolCalls, parts } = await STREAM[ai.provider]({ ...opts, apiKey: ai.apiKey, model: ai.model, messages, allowTools });
    if (!allowTools || !toolCalls.length) {
      if (!content.trim()) throw new AiError(502, 'Empty answer');
      return content;
    }
    messages.push({ role: 'assistant', content: content || null, tool_calls: toolCalls, parts });
    for (const call of toolCalls) {
      const name = call.function.name;
      onToolCall?.(name);
      let result: unknown;
      try {
        const args = call.function.arguments ? (JSON.parse(call.function.arguments) as Record<string, unknown>) : {};
        result = await runTool(name, args);
      } catch (e) {
        result = { error: (e as Error).message };
      }
      messages.push({ role: 'tool', tool_call_id: call.id, name, content: JSON.stringify(result ?? null) });
    }
  }
  throw new AiError(502, 'Empty answer');
}
