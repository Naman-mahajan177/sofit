import { type ReactNode, useEffect, useRef } from 'react';

import { Cross } from './Ask';
import { useBack } from './platform';

/** The window that settings and tonight's plan open in. */
export function Panel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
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
