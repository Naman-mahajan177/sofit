import { useEffect, useRef, useState } from 'react';

import { runAgent } from '@/ai/agent';
import { type Brief, ensureMorningBrief, getCachedBrief } from '@/ai/brief';
import { explainAiError } from '@/ai/errors';
import { coachSystemPrompt } from '@/ai/prompts';
import { type Ai, getAis, modelName, restingUntil } from '@/ai/providers';
import { cleanAiText } from '@/ai/text';
import { runTool, TOOL_DEFINITIONS } from '@/ai/tools';
import { addChatMessage, clearChat, getChatHistory, getMainSleep, getScore } from '@/db/repo';
import { today } from '@/lib/date';
import { type Profile, useAppStore } from '@/store/settings';

import { useRead } from './data';
import { PHONE, sure, useBack } from './platform';

const DOING: Record<string, string> = {
  get_daily_metrics: 'Reading your days',
  get_sleep: 'Looking at your sleep',
  get_workouts: 'Looking at your workouts',
  get_heart_rate_day: 'Reading your heart rate',
  get_bio_age: 'Working out Cirrus Age',
  get_alerts_and_device: 'Checking the band',
};

type Turn = { q: string; a: string; failed?: string };

export function Ask({ profile, sample, hidden = false, onClose, onSettings }: { profile: Profile; sample: boolean; hidden?: boolean; onClose: () => void; onSettings: () => void }) {
  const settings = useAppStore((s) => s.settings);
  const bump = useAppStore((s) => s.bumpData);
  const [ais, setAis] = useState<Ai[] | null>(null);
  /** Whoever answers next, for the line under the title. */
  const [answering, setAnswering] = useState<Ai | null>(null);
  const ai = ais?.length ? (answering ?? ais.find((a) => !restingUntil(a)) ?? ais[0]) : ais && null;
  const [turns, setTurns] = useState<Turn[]>(() => {
    const out: Turn[] = [];
    for (const m of getChatHistory()) {
      if (m.role === 'user') out.push({ q: m.content, a: '' });
      else if (out.length) out[out.length - 1].a = m.content;
    }
    return out.filter((t) => t.a);
  });
  const [text, setText] = useState('');
  const [doing, setDoing] = useState<string | null>(null);
  const [briefError, setBriefError] = useState<string | null>(null);
  const [briefing, setBriefing] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const brief = useRead<Brief | null>(() => getCachedBrief());
  const scored = useRead(() => getScore(today())?.recovery != null);
  const slept = useRead(() => getMainSleep(today()) != null);

  useEffect(() => {
    getAis(settings).then((all) => {
      setAis(all);
      setAnswering(null);
    });
  }, [settings]);
  useEffect(() => {
    // On a phone this would throw the keyboard over the answers.
    if (!PHONE) box.current?.focus();
  }, [ais]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [turns, doing, hidden]);
  useEffect(() => () => abort.current?.abort(), []);
  useBack(onClose, !hidden);

  const write = async () => {
    setBriefing(true);
    setBriefError(null);
    try {
      await ensureMorningBrief(profile, settings, true);
      bump();
    } catch (e) {
      setBriefError(explainAiError(e));
    }
    setBriefing(false);
  };

  const ask = async (raw: string) => {
    const q = raw.trim();
    if (!q || doing || !ais?.length) return;
    const before = turns.filter((t) => !t.failed);
    const set = (patch: Partial<Turn>) => setTurns((t) => [...t.slice(0, -1), { ...t[t.length - 1], ...patch }]);
    setText('');
    setTurns([...before, { q, a: '' }]);
    setDoing('Thinking');
    abort.current = new AbortController();
    let streamed = '';
    try {
      const a = await runAgent({
        ais,
        onSwitch: (to) => {
          streamed = '';
          set({ a: '' });
          setAnswering(to);
          setDoing(`Asking ${modelName(to.model)} instead`);
        },
        messages: [
          { role: 'system', content: coachSystemPrompt(profile) },
          ...before.slice(-6).flatMap((t) => [{ role: 'user' as const, content: t.q }, { role: 'assistant' as const, content: t.a }]),
          { role: 'user', content: q },
        ],
        tools: TOOL_DEFINITIONS,
        runTool: (name, args) => runTool(name, args, profile),
        onToolCall: (name) => {
          streamed = '';
          setDoing(DOING[name] ?? 'Working');
        },
        onText: (piece) => {
          streamed += piece;
          set({ a: streamed });
        },
        signal: abort.current.signal,
      });
      set({ a });
      addChatMessage('user', q);
      addChatMessage('assistant', a);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') set({ failed: explainAiError(e) });
      else set({ failed: 'Stopped.' });
    }
    setDoing(null);
  };

  const ideas = scored ? ['Why is my recovery what it is today?', 'How should I train today?', 'Compare this week to last week'] : ['How did I sleep last night?', 'How should I train today?', 'How can I get more deep sleep?'];
  return (
    <aside className={PHONE ? 'ask page' : 'ask'} hidden={hidden} role="dialog" aria-label="Coach" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <header>
        <div>
          <h2>Coach</h2>
          {ai && <p>{modelName(ai.model)}</p>}
        </div>
        <div className="ask-tools">
          {turns.length > 0 && (
            <button
              className="text-button"
              onClick={async () => {
                if (!(await sure('Delete this chat?', `It is only kept ${PHONE ? 'on this phone' : 'in this browser'}.`, 'Delete'))) return;
                clearChat();
                setTurns([]);
              }}>
              Delete chat
            </button>
          )}
          {!PHONE && (
            <button className="round" onClick={onClose} aria-label="Close the coach">
              <Cross />
            </button>
          )}
        </div>
      </header>
      <div className="ask-scroll">
        {ai === null ? (
          <div className="ask-empty">
            <p className="lead">
              {sample
                ? 'With an AI key, the coach answers questions from your own numbers: why you slept badly, how hard to train, what changed this week.'
                : 'The coach answers from your own numbers. It needs a free AI key, pasted in once.'}
            </p>
            <button className="pill" onClick={onSettings}>
              Add a key
            </button>
          </div>
        ) : (
          <>
            {slept && (
              <section className="brief">
                <h3>This morning’s brief</h3>
                {brief ? <Prose text={brief.text} /> : <p className="quiet">{briefing ? 'Writing it now.' : 'Four short lines on last night and today.'}</p>}
                {briefError && <p className="problem">{briefError}</p>}
                <button className="text-button" onClick={write} disabled={briefing || !ai}>
                  {briefing ? 'Writing' : brief ? 'Write it again' : 'Write the brief'}
                </button>
              </section>
            )}
            {turns.map((t, i) => (
              <article key={i} className="turn">
                <p className="q">{t.q}</p>
                {t.a && <Prose text={t.a} />}
                {t.failed && (
                  <p className="problem">
                    {t.failed} <button onClick={() => ask(t.q)}>Ask again</button>
                  </p>
                )}
                {doing && i === turns.length - 1 && !t.a && <p className="doing">{doing}</p>}
              </article>
            ))}
            {turns.length === 0 && ai && (
              <div className="ideas">
                {ideas.map((q) => (
                  <button key={q} onClick={() => ask(q)}>
                    {q}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        <div ref={end} />
      </div>
      {ai && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (doing) abort.current?.abort();
            else ask(text);
          }}>
          <textarea
            ref={box}
            value={text}
            rows={1}
            placeholder="Ask about your sleep, strain or recovery"
            aria-label="Your question"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                ask(text);
              }
            }}
          />
          <button className="pill" disabled={!doing && !text.trim()}>
            {doing ? 'Stop' : 'Ask'}
          </button>
        </form>
      )}
    </aside>
  );
}

export const Cross = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
    <path d="M4 4l10 10M14 4L4 14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

const bold = (line: string) => line.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith('**') && p.endsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong> : p));

/** The bit of Markdown the coach uses: bold, bullets, numbers and headings. */
function Prose({ text }: { text: string }) {
  return (
    <div className="prose">
      {cleanAiText(text)
        .split('\n')
        .filter((l) => l.trim())
        .map((l, i) => {
          const item = /^\s*(?:[-*•]|\d+[.)])\s+(.*)/.exec(l);
          const heading = /^#{1,4}\s+(.*)/.exec(l);
          if (heading) return <h4 key={i}>{bold(heading[1])}</h4>;
          return (
            <p key={i} className={item ? 'item' : undefined}>
              {bold(item ? item[1] : l)}
            </p>
          );
        })}
    </div>
  );
}
