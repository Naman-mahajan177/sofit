import { fetch } from 'expo/fetch';

import { AiError } from './errors';

/** Longest silence allowed before giving up, so a dropped connection can't leave "Thinking" on screen. */
const SILENCE_MS = 60_000;

/** POSTs JSON and hands each server-sent event to `onData`. */
export async function postStream(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  onData: (json: unknown) => void,
  signal?: AbortSignal,
): Promise<void> {
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => controller.abort();
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, SILENCE_MS);
  };
  if (signal?.aborted) stop();
  signal?.addEventListener('abort', stop);
  alive();

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok || !res.body) {
      const raw = await res.text().catch(() => '');
      throw new AiError(res.status, errorMessage(res.status, raw), raw);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const handle = (line: string) => {
      // Comment lines such as ": OPENROUTER PROCESSING" only keep the connection open.
      if (!line.startsWith('data:')) return;
      const data = line.slice(5).trim();
      if (data && data !== '[DONE]') onData(JSON.parse(data));
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      alive();
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      lines.forEach((l) => handle(l.trim()));
    }
    if (buffer.trim()) handle(buffer.trim());
  } catch (e) {
    if (timedOut) throw Object.assign(new Error('No reply'), { name: 'TimeoutError' });
    if (signal?.aborted) throw Object.assign(new Error('Stopped'), { name: 'AbortError' });
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

function errorMessage(status: number, raw: string): string {
  try {
    const parsed = JSON.parse(raw) as unknown;
    // Google and OpenRouter nest the message; Mistral puts it at the top as "message" or "detail".
    const body = (Array.isArray(parsed) ? parsed[0] : parsed) as { error?: { message?: string }; message?: unknown; detail?: unknown } | null;
    const text = body?.error?.message ?? body?.message ?? body?.detail;
    return typeof text === 'string' && text ? text : `Error ${status}`;
  } catch {
    return `Error ${status}`;
  }
}
