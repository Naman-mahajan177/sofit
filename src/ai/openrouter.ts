import { fetch } from 'expo/fetch';

import { AiError } from './errors';
import { postStream } from './sse';
import type { Completion, StreamOptions, ToolCall } from './types';

const BASE = 'https://openrouter.ai/api/v1';

type Chunk = {
  error?: { message?: string; code?: number };
  choices?: {
    delta?: {
      content?: string | null;
      tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[];
    };
  }[];
};

/** One streamed completion from OpenRouter. */
export async function streamOpenRouter(opts: StreamOptions): Promise<Completion> {
  let content = '';
  const calls: ToolCall[] = [];
  await postStream(
    `${BASE}/chat/completions`,
    {
      Authorization: `Bearer ${opts.apiKey}`,
      'HTTP-Referer': 'https://github.com/Naman-mahajan177/sofit',
      'X-Title': 'Cirrus',
    },
    {
      model: opts.model,
      messages: opts.messages.map((m) => {
        if (m.role === 'assistant') return { role: m.role, content: m.content, tool_calls: m.tool_calls };
        if (m.role === 'tool') return { role: m.role, tool_call_id: m.tool_call_id, content: m.content };
        return m;
      }),
      tools: opts.allowTools && opts.tools.length ? opts.tools : undefined,
      stream: true,
    },
    (json) => {
      const chunk = json as Chunk;
      if (chunk.error) throw new AiError(Number(chunk.error.code) || 500, chunk.error.message ?? 'Stream error');
      const delta = chunk.choices?.[0]?.delta;
      if (delta?.content) {
        content += delta.content;
        opts.onText?.(delta.content);
      }
      for (const tc of delta?.tool_calls ?? []) {
        const call = (calls[tc.index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
        if (tc.id) call.id = tc.id;
        if (tc.function?.name) call.function.name += tc.function.name;
        if (tc.function?.arguments) call.function.arguments += tc.function.arguments;
      }
    },
    opts.signal,
  );
  return { content, toolCalls: calls.filter(Boolean) };
}

export type ModelInfo = { id: string; name: string; contextLength: number; promptPrice: number };

export async function fetchModels(): Promise<ModelInfo[]> {
  const res = await fetch(`${BASE}/models`);
  if (!res.ok) throw new AiError(res.status, 'Could not load models');
  const json = (await res.json()) as {
    data: { id: string; name: string; context_length: number; pricing?: { prompt?: string }; supported_parameters?: string[] }[];
  };
  return json.data
    .filter((m) => !m.id.endsWith(':batch') && (m.supported_parameters?.includes('tools') ?? true))
    .map((m) => ({
      id: m.id,
      name: m.name,
      contextLength: m.context_length,
      promptPrice: Number(m.pricing?.prompt ?? 0) * 1_000_000,
    }));
}
