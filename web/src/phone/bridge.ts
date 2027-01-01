import type { Calls, FromPage, ToPage, Write } from '@/ui/protocol';

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage: (text: string) => void };
    cirrus?: { take: (m: ToPage) => void };
  }
}

type PhoneEvent = Extract<ToPage, { event: string }>;

const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
const listeners = new Set<(e: PhoneEvent) => void>();
let last = 0;

export const post = (m: FromPage) => window.ReactNativeWebView?.postMessage(JSON.stringify(m));

/** Asks the phone for something and waits for the answer. */
export function call<K extends keyof Calls>(name: K, ...[args]: Parameters<Calls[K]>[0] extends null ? [] : [Parameters<Calls[K]>[0]]): Promise<ReturnType<Calls[K]>> {
  const id = ++last;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    post({ id, call: name, args: args ?? null });
  });
}

type Change = { write: Write; args: unknown[]; n: number };
let pending: Change[] = [];
let count = 0;

/** Repeats a change on the phone's database. */
export function mirror(write: Write, args: unknown[]): void {
  const change = { write, args, n: ++count };
  pending.push(change);
  post(change);
}

/** Changes made here that a copy of the data doesn't have yet, because it was taken just before they arrived. */
export function missing(seen: number): Change[] {
  pending = pending.filter((c) => c.n > seen);
  return pending;
}

export function onPhone(listener: (e: PhoneEvent) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Starts listening. Called once, before anything is asked. */
export function listen(): void {
  window.cirrus = {
    take(m) {
      if ('event' in m) return listeners.forEach((l) => l(m));
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if ('error' in m) w?.reject(new Error(m.error));
      else w?.resolve(m.result);
    },
  };
}
