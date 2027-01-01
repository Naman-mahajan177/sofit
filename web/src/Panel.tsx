import { type ReactNode, useEffect, useRef } from 'react';

import { Cross } from './Ask';
import { PHONE, useBack } from './platform';

/** What settings and tonight's plan open in: a window on the website, a page above the menu on the phone. */
export const Panel = (p: { title: string; onClose: () => void; tab?: boolean; children: ReactNode }) => (PHONE ? <Page {...p} /> : <Window {...p} />);

function Page({ title, onClose, tab, children }: { title: string; onClose: () => void; tab?: boolean; children: ReactNode }) {
  useBack(onClose);
  return (
    <section className={`page settings ${tab ? '' : 'over'}`} aria-label={title}>
      <div className="settings-inner">
        <header>
          <h2>{title}</h2>
          {!tab && (
            <button className="round" onClick={onClose} aria-label={`Close ${title.toLowerCase()}`}>
              <Cross />
            </button>
          )}
        </header>
        {children}
      </div>
    </section>
  );
}

function Window({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = () => ref.current?.close();
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  useBack(close);
  return (
    <dialog ref={ref} className="settings" aria-label={title} onClose={onClose} onClick={(e) => e.target === ref.current && close()}>
      <div className="settings-inner">
        <header>
          <h2>{title}</h2>
          <button className="round" onClick={close} aria-label={`Close ${title.toLowerCase()}`}>
            <Cross />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
