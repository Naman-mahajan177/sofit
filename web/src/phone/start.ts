import * as repo from '~/shim/repo';
import { goBack } from '~/platform';
import { useAppStore } from '@/store/settings';
import type { Insets, Status } from '@/ui/protocol';
import { create } from 'zustand';

import { call, listen, mirror, missing, onPhone } from './bridge';

/** What the phone allows right now. Read again each time the app comes back to the front. */
export const usePhone = create<{ status: Status | null }>(() => ({ status: null }));
export const setStatus = (status: Status) => usePhone.setState({ status });

const inset = ({ top, bottom, typing }: Insets) => {
  document.documentElement.toggleAttribute('data-typing', !!typing);
  document.documentElement.style.setProperty('--top', `${top}px`);
  document.documentElement.style.setProperty('--bottom', `${bottom}px`);
};

const show = (date: string) => useAppStore.getState().setSelectedDate(date);

/** Loads the phone's data and follows it from then on. Says whether Google is connected. */
export async function startPhone(): Promise<boolean> {
  document.documentElement.dataset.phone = '';
  listen();
  const first = await call('start');
  repo.loadSnapshot(first.snapshot);
  repo.mirrorTo(mirror);
  setStatus(first.status);
  inset(first.insets);
  if (first.open) show(first.open);
  onPhone((e) => {
    if (e.event === 'data') {
      repo.loadSnapshot(e.snapshot);
      // A tap made while the phone was syncing is put back on top.
      repo.mirrorTo(null);
      for (const { write, args } of missing(e.seen)) (repo[write] as (...a: unknown[]) => void)(...args);
      repo.mirrorTo(mirror);
      useAppStore.getState().bumpData();
    } else if (e.event === 'resume') setStatus(e.status);
    else if (e.event === 'insets') inset(e.insets);
    else if (e.event === 'open') show(e.date);
    else goBack();
  });
  return first.signedIn;
}
