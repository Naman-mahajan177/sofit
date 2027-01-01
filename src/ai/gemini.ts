import { AiError } from './errors';
import { postStream } from './sse';
import type { ChatMessage, Completion, StreamOptions, ToolCall, ToolDefinition } from './types';

// Google's own endpoint rather than its OpenAI-style one: keys made in AI Studio since mid 2026
// ("AQ.…") are made for this one.
export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

type Part = {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  functionResponse?: { id?: string; name: string; response: Record<string, unknown> };
};
type Content = { role: 'user' | 'model'; parts: Part[] };
type Chunk = {
  error?: { message?: string; code?: number };
  candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
};

/** Converts the chat to Gemini's format. Turns must start with the user, and neighbours of one role are joined. */
export function toGeminiContents(messages: ChatMessage[]): { system: string; contents: Content[] } {
  const contents: Content[] = [];
  const add = (role: Content['role'], parts: Part[]) => {
    if (!contents.length && role === 'model') return;
    const last = contents[contents.length - 1];
    if (last?.role === role) last.parts.push(...parts);
    else contents.push({ role, parts: [...parts] });
  };
  let system = '';
  for (const m of messages) {
    if (m.role === 'system') system += (system ? '\n\n' : '') + m.content;
    else if (m.role === 'user') add('user', [{ text: m.content }]);
    else if (m.role === 'assistant') add('model', (m.parts as Part[] | undefined) ?? [{ text: m.content ?? '' }]);
    else {
      // One response per call, with the same id and name; the result has to be an object.
      const id = m.tool_call_id.startsWith('local-') ? undefined : m.tool_call_id;
      add('user', [{ functionResponse: { ...(id ? { id } : {}), name: m.name, response: { result: JSON.parse(m.content) } } }]);
    }
  }
  return { system, contents };
}

/** Gemini rejects an object schema without properties, so tools that take nothing leave it out. */
export function toFunctionDeclarations(tools: ToolDefinition[]) {
  return tools.map(({ function: f }) => ({
    name: f.name,
    description: f.description,
    ...(Object.keys(f.parameters.properties).length ? { parameters: f.parameters } : {}),
  }));
}

/** One streamed completion from the Gemini API. */
export async function streamGemini(opts: StreamOptions): Promise<Completion> {
  const { system, contents } = toGeminiContents(opts.messages);
  let content = '';
  let blocked: string | null = null;
  const toolCalls: ToolCall[] = [];
  const parts: Part[] = [];
  await postStream(
    `${GEMINI_BASE}/${opts.model}:streamGenerateContent?alt=sse`,
    { 'x-goog-api-key': opts.apiKey },
    {
      systemInstruction: { parts: [{ text: system }] },
      contents,
      tools: [{ functionDeclarations: toFunctionDeclarations(opts.tools) }],
      toolConfig: { functionCallingConfig: { mode: opts.allowTools ? 'AUTO' : 'NONE' } },
      generationConfig: { thinkingConfig: { thinkingLevel: 'low' } },
    },
    (json) => {
      const chunk = json as Chunk;
      if (chunk.error) throw new AiError(Number(chunk.error.code) || 500, chunk.error.message ?? 'Stream error');
      if (chunk.promptFeedback?.blockReason) blocked = chunk.promptFeedback.blockReason;
      const candidate = chunk.candidates?.[0];
      if (candidate?.finishReason && !['STOP', 'MAX_TOKENS'].includes(candidate.finishReason)) blocked = candidate.finishReason;
      for (const part of candidate?.content?.parts ?? []) {
        parts.push(part);
        if (part.functionCall) {
          toolCalls.push({
            id: part.functionCall.id ?? `local-${toolCalls.length}`,
            type: 'function',
            function: { name: part.functionCall.name, arguments: JSON.stringify(part.functionCall.args ?? {}) },
          });
        } else if (part.text && !part.thought) {
          content += part.text;
          opts.onText?.(part.text);
        }
      }
    },
    opts.signal,
  );
  if (!content && !toolCalls.length && blocked) throw new AiError(400, `it stopped early (${blocked}). Try asking another way.`);
  return { content, toolCalls, parts };
}
