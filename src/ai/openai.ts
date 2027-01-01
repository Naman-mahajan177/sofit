import { AiError } from './errors';
import { postStream } from './sse';
import type { Completion, StreamOptions, ToolCall } from './types';

type Chunk = {
  error?: { message?: string; code?: number };
  choices?: {
    delta?: {
      // Mistral's thinking models send a list of pieces instead of plain text.
      content?: string | { type: string; text?: string }[] | null;
      tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[];
    };
  }[];
};

const SERVICES = {
  openrouter: {
    url: 'https://openrouter.ai/api/v1/chat/completions',
    headers: { 'HTTP-Referer': 'https://github.com/Naman-mahajan177/sofit', 'X-Title': 'Cirrus' },
  },
  mistral: { url: 'https://api.mistral.ai/v1/chat/completions', headers: {} },
} as const;

/** One streamed completion from OpenRouter or Mistral, which speak the same language. */
export const streamOpenAi =
  (service: keyof typeof SERVICES) =>
  async (opts: StreamOptions): Promise<Completion> => {
    let content = '';
    const calls: ToolCall[] = [];
    await postStream(
      SERVICES[service].url,
      { Authorization: `Bearer ${opts.apiKey}`, ...SERVICES[service].headers },
      {
        model: opts.model,
        messages: opts.messages.map((m) => {
          if (m.role === 'assistant') return { role: m.role, content: m.content ?? '', tool_calls: m.tool_calls };
          if (m.role === 'tool') return { role: m.role, tool_call_id: m.tool_call_id, name: m.name, content: m.content };
          return m;
        }),
        tools: opts.allowTools && opts.tools.length ? opts.tools : undefined,
        stream: true,
      },
      (json) => {
        const chunk = json as Chunk;
        if (chunk.error) throw new AiError(Number(chunk.error.code) || 500, chunk.error.message ?? 'Stream error');
        const delta = chunk.choices?.[0]?.delta;
        const text = typeof delta?.content === 'string' ? delta.content : (delta?.content ?? []).map((c) => (c.type === 'text' ? (c.text ?? '') : '')).join('');
        if (text) {
          content += text;
          opts.onText?.(text);
        }
        for (const tc of delta?.tool_calls ?? []) {
          const call = (calls[tc.index ?? 0] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
          if (tc.id && tc.id !== 'null') call.id = tc.id;
          if (tc.function?.name) call.function.name += tc.function.name;
          if (tc.function?.arguments) call.function.arguments += tc.function.arguments;
        }
      },
      opts.signal,
    );
    return { content, toolCalls: calls.filter(Boolean) };
  };
