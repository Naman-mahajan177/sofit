import { useEffect, useRef } from 'react';

import { call, post } from './phone/bridge';

/** True in the copy of this page that lives inside the Android app. Decided when it is built, so each copy only carries its own parts. */
export const PHONE = import.meta.env.MODE === 'phone';

/** Asks before something that can't be undone. */
export const sure = async (title: string, text: string, yes: string, danger = true): Promise<boolean> =>
  PHONE ? call('confirm', { title, text, yes, danger }).catch(() => false) : window.confirm(`${title}\n\n${text}`);

/** What Android's back button closes, newest last. */
const open: (() => void)[] = [];

export function goBack(): void {
  const close = open.at(-1);
  if (close) close();
  else post({ leave: true });
}

/** Lets the back button close this while it is on screen. */
export function useBack(close: () => void, on = true): void {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!PHONE || !on) return;
    const entry = () => latest.current();
    open.push(entry);
    return () => void open.splice(open.indexOf(entry), 1);
  }, [on]);
}
