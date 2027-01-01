import { AiError } from './errors';
import { streamGemini } from './gemini';
import { streamOpenRouter } from './openrouter';
import type { Provider } from './providers';
import type { ChatMessage, StreamOptions, ToolDefinition } from './types';

type AgentOptions = Omit<StreamOptions, 'tools' | 'allowTools'> & {
  provider: Provider;
  tools: ToolDefinition[];
  runTool: (name: string, args: Record<string, unknown>) => Promise<unknown> | unknown;
  onToolCall?: (name: string) => void;
  maxRounds?: number;
};

/** Chat with tool use: keeps calling tools until the model answers in plain text. */
export async function runAgent({ provider, runTool, onToolCall, maxRounds = 6, ...opts }: AgentOptions): Promise<string> {
  const stream = provider === 'gemini' ? streamGemini : streamOpenRouter;
  const messages: ChatMessage[] = [...opts.messages];
  for (let round = 0; round <= maxRounds; round++) {
    const allowTools = round < maxRounds;
    const { content, toolCalls, parts } = await stream({ ...opts, messages, allowTools });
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
