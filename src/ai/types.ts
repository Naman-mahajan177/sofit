export type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };

export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | {
      role: 'assistant';
      content: string | null;
      tool_calls?: ToolCall[];
      /** Gemini's own parts. They carry signatures that must go back exactly as they came. */
      parts?: unknown[];
    }
  | { role: 'tool'; tool_call_id: string; name: string; content: string };

export type ToolDefinition = {
  type: 'function';
  function: { name: string; description: string; parameters: { type: string; properties: Record<string, unknown>; required?: string[] } };
};

export type StreamOptions = {
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  tools: ToolDefinition[];
  /** False on the last round, when the model has to answer with what it has. */
  allowTools: boolean;
  onText?: (delta: string) => void;
  signal?: AbortSignal;
};

export type Completion = { content: string; toolCalls: ToolCall[]; parts?: unknown[] };
