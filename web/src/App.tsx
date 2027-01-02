import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { ensureMorningBrief } from '@/ai/brief';
import { AuthRequiredError, isSignedIn, signOut } from '@/api/auth';
import { eraseSaved, openSaved, openTemporary } from '@/db/repo';
import { answerMorning } from '@/lib/morning';
import { addDays, friendlyDate, relativeTime, today } from '@/lib/date';
import { MIN_BASELINE } from '@/lib/stats';
import { loadProfile, useAppStore } from '@/store/settings';
import { syncAll } from '@/sync/syncEngine';

import { remembered, savedProfile, saveProfile } from '~/shim/auth';
import { forgetSecrets } from '~/shim/secrets';

import { call, onPhone, post } from './phone/bridge';
import { Alerts } from './phone/Alerts';
import { setStatus, startPhone } from './phone/start';
import { Tonight } from './phone/Tonight';
import { PHONE, useBack } from './platform';

import { Ask } from './Ask';
import { BodySection } from './Body';
import { dayLine, readDay, readSync, useRead } from './data';
import { Door } from './Door';
import { Mark } from './Mark';
import type { MetricKey } from './metrics';
import { Ridge } from './Ridge';
import { loadSample } from './sample';
import { type Look, ProfileForm, Settings } from './Settings';
import { Sky } from './Sky';
import { isNight } from './atmosphere';
import { SleepSection } from './Sleep';
import { story } from './story';
import { StrainSection } from './Strain';
import { Trends } from './Trends';

const params = new URLSearchParams(location.search);
const EVERY = 3 * 60_000;

const PROBLEMS: Record<string, string> = {
  cancelled: 'You closed the Google window before finishing. Try again when you’re ready.',
  expired: 'That sign-in took too long or started in another tab. Try again.',
  google: 'Google didn’t finish the sign-in. Try again in a minute.',
  account: 'This Cirrus belongs to someone else. You can look around with sample data.',
  storage: 'Google said yes, but the account couldn’t be saved. Try again in a minute.',
  permissions: 'Cirrus needs every box ticked on Google’s page to work out your scores. Try again and leave them all on.',
};

type Stage = 'opening' | 'welcome' | 'profile' | 'ready' | 'offline';

function useClock() {
  const fixed = params.get('hour');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const d = new Date(now);
  return { now, hour: fixed ? Number(fixed) : d.getHours() + d.getMinutes() / 60 };
}

export function App() {
  const { now, hour } = useClock();
  const [look, setLook] = useState<Look>(() => (localStorage.getItem('cirrus:look') as Look) ?? 'sky');
  const [stage, setStage] = useState<Stage>('opening');
  const [sample, setSample] = useState(params.has('sample'));
  const night = isNight(hour);
  const dark = look === 'night' || (look === 'sky' && night);

  useEffect(() => {
    document.documentElement.dataset.sky = night ? 'night' : 'day';
    document.documentElement.dataset.sheet = dark ? 'dark' : 'light';
  }, [night, dark]);

  // The phone's status bar sits on the sky until the page has been scrolled up under it.
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    if (!PHONE) return;
    const look = () => {
      const sheet = [...document.querySelectorAll('.page, .sheet, .paper')].findLast((e) => e.getClientRects().length);
      // Words dissolve before they reach the menu: into the page, or into the ground while the page is still below.
      const top = sheet?.getBoundingClientRect().top ?? Infinity;
      const root = document.documentElement;
      if (top < innerHeight - 90) root.dataset.under = 'page';
      else if (top < innerHeight + 40) root.dataset.under = 'land';
      else delete root.dataset.under;
      setCovered(!!sheet && sheet.getBoundingClientRect().top < parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--top')) + 4);
    };
    addEventListener('scroll', look, { passive: true });
    // The page also moves without a scroll, when data arrives or the words on top get longer.
    const grown = new ResizeObserver(look);
    grown.observe(document.body);
    return () => {
      removeEventListener('scroll', look);
      grown.disconnect();
    };
  }, []);
  useEffect(() => {
    if (PHONE) document.documentElement.toggleAttribute('data-covered', covered);
    if (PHONE && stage !== 'opening') post({ dark: covered ? dark : night });
  }, [covered, dark, night, stage]);
  useEffect(() => {
    // Two frames on, the first picture really is on screen, and the phone can lift its own start screen.
    if (PHONE && stage !== 'opening') requestAnimationFrame(() => requestAnimationFrame(() => post({ drawn: true })));
  }, [stage]);

  const showSample = useCallback(() => {
    loadSample();
    useAppStore.getState().hydrate(true);
    useAppStore.getState().bumpData();
    setSample(true);
    setStage('ready');
    history.replaceState(null, '', `?sample${location.hash}`);
    scrollTo(0, 0);
  }, []);

  useEffect(() => {
    if (PHONE) {
      startPhone().then((signedIn) => {
        useAppStore.getState().hydrate(signedIn);
        setStage(!signedIn ? 'welcome' : loadProfile() ? 'ready' : 'profile');
      });
      return;
    }
    if (params.has('sample')) return showSample();
    isSignedIn()
      .then(async (yes) => {
        if (!yes) return setStage('welcome');
        if (remembered) await openSaved();
        else openTemporary();
        useAppStore.getState().hydrate(true);
        const known = loadProfile() ?? (await savedProfile());
        if (known) useAppStore.getState().setProfile(known);
        setStage(known ? 'ready' : 'profile');
      })
      .catch(async () => {
        // No connection: what this browser saved is still worth showing.
        await openSaved();
        useAppStore.getState().hydrate(true);
        setStage(loadProfile() ? 'ready' : 'offline');
      });
  }, [showSample]);

  const leave = async () => {
    await signOut().catch(() => {});
    if (PHONE) return setStage('welcome');
    await eraseSaved();
    await forgetSecrets();
    location.assign('/');
  };

  return (
    <>
      <Sky hour={hour} />
      {PHONE && covered && <div className="cap" />}
      {stage === 'opening' && <div className="opening" aria-label="Opening Cirrus" />}
      {(stage === 'welcome' || stage === 'offline') && <Welcome offline={stage === 'offline'} onSample={showSample} onConnected={() => setStage(loadProfile() ? 'ready' : 'profile')} />}
      {stage === 'profile' && (
        <div className="welcome form">
          <header className="top">
            <Brand />
          </header>
          <main>
            <h1>A few things about you.</h1>
            <p>They set your heart-rate zones, sleep need and fitness age.{!PHONE && ' Use the same numbers as on your phone and both will show the same scores.'}</p>
            <div className="paper">
              <ProfileForm
                initial={null}
                label="Show my data"
                onSave={(p) => {
                  useAppStore.getState().setProfile(p);
                  if (PHONE) call('setUp').then(setStatus).catch(() => {});
                  else saveProfile(p);
                  setStage('ready');
                }}
              />
            </div>
          </main>
        </div>
      )}
      {stage === 'ready' && (
        <Home
          now={now}
          hour={hour}
          sample={sample}
          look={look}
          onLook={(l) => {
            localStorage.setItem('cirrus:look', l);
            setLook(l);
          }}
          onSignedOut={() => setStage('welcome')}
          onLeave={leave}
        />
      )}
    </>
  );
}

const Brand = () => PHONE ? (
  <span className="brand">
    <Mark />
    Cirrus
  </span>
) : (
  <a className="brand" href={params.has('sample') ? '/?sample' : '/'} aria-label="Cirrus, today">
    <Mark />
    Cirrus
  </a>
);

function Welcome({ offline, onSample, onConnected }: { offline: boolean; onSample: () => void; onConnected: () => void }) {
  const sample = (
    <button className={offline ? 'pill large' : 'text-button'} onClick={onSample}>
      {offline ? 'See it with sample data' : 'Look around first'}
    </button>
  );
  return (
    <div className="welcome">
      <header className="top">
        <Brand />
        {!PHONE && (
          <a className="top-link" href="https://www.namanmahajan.co.in/">
            Made by Naman Mahajan
          </a>
        )}
      </header>
      <main>
        <h1>How you slept, how hard you went, and what’s left for today.</h1>
        {PHONE ? (
          <Connect onConnected={onConnected} />
        ) : offline ? (
          <>
            <p className="problem" role="alert">
              No connection. Check the internet and reload this page.
            </p>
            <div className="welcome-actions">{sample}</div>
          </>
        ) : (
          <Door problem={PROBLEMS[params.get('problem') ?? '']}>{sample}</Door>
        )}
      </main>
      <Mark values={[0.82, 0.74, 0.58]} className="welcome-mark" />
    </div>
  );
}

/** The phone signs in with Google itself, so there's no password to remember. */
function Connect({ onConnected }: { onConnected: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      <div className="welcome-actions">
        <button
          className="pill large"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setProblem(null);
            const result = await call('signIn').catch((e: Error) => ({ problem: e.message }));
            setBusy(false);
            if ('ok' in result) onConnected();
            else setProblem(result.problem);
          }}>
          {busy ? 'Waiting for Google' : 'Continue with Google'}
        </button>
      </div>
      <p className="hint">Cirrus reads your band’s data from Google Health. It can only read, never change anything.</p>
    </>
  );
}

/** Keeps the page current: on opening, on coming back to the tab, and every few minutes while it's visible. */
function useLive(sample: boolean, onSignedOut: () => void) {
  const bump = useAppStore((s) => s.bumpData);
  const [state, setState] = useState<{ busy: boolean; problem: string | null }>({ busy: false, problem: null });
  const last = useRef(0);
  const sync = useCallback(
    async (full = false): Promise<string | null> => {
      if (sample) return null;
      last.current = Date.now();
      setState((s) => ({ ...s, busy: true }));
      try {
        if (!(await isSignedIn())) throw new AuthRequiredError();
        const { errors } = await syncAll({ full });
        const problem = errors.length ? `${errors.length === 1 ? 'One kind of data' : `${errors.length} kinds of data`} didn’t arrive. ${errors[0]}` : null;
        setState({ busy: false, problem });
        bump();
        const { profile, settings } = useAppStore.getState();
        if (profile) ensureMorningBrief(profile, settings).then((b) => b && bump()).catch(() => {});
        return problem;
      } catch (e) {
        if (e instanceof AuthRequiredError) {
          onSignedOut();
          return null;
        }
        const problem = 'Can’t reach Google Health right now. Showing the last data that arrived.';
        setState({ busy: false, problem });
        return problem;
      }
    },
    [sample, bump, onSignedOut],
  );
  useEffect(() => {
    if (sample) return;
    sync();
    const due = (wait: number) => !document.hidden && Date.now() - last.current > wait && sync();
    const id = setInterval(() => due(EVERY - 1000), 15_000);
    const back = () => due(60_000);
    const phone = PHONE ? onPhone((e) => e.event === 'resume' && back()) : undefined;
    document.addEventListener('visibilitychange', back);
    addEventListener('online', back);
    return () => {
      clearInterval(id);
      phone?.();
      document.removeEventListener('visibilitychange', back);
      removeEventListener('online', back);
    };
  }, [sample, sync]);
  return { ...state, sync };
}

function Home({ now, hour, sample, look, onLook, onSignedOut, onLeave }: { now: number; hour: number; sample: boolean; look: Look; onLook: (l: Look) => void; onSignedOut: () => void; onLeave: () => void }) {
  const profile = useAppStore((s) => s.profile)!;
  const date = useAppStore((s) => s.selectedDate);
  const setDate = useAppStore((s) => s.setSelectedDate);
  const bump = useAppStore((s) => s.bumpData);
  const live = useLive(sample, onSignedOut);
  const [view, setView] = useState<'day' | 'trends'>(() => (location.hash === '#trends' ? 'trends' : 'day'));
  const [metric, setMetric] = useState<MetricKey>('hrv');
  const [asking, setAsking] = useState(false);
  const [settings, setSettings] = useState(false);
  const [planning, setPlanning] = useState(false);
  useBack(() => open('day'), view === 'trends');
  useEffect(() => (PHONE ? onPhone((e) => e.event === 'open' && openDay.current()) : undefined), []);
  const openDay = useRef(() => {});
  useEffect(() => {
    // A tapped workout message: whatever is open makes way for that day.
    openDay.current = () => {
      setPlanning(false);
      open('day');
      setTimeout(() => document.getElementById('strain')?.scrollIntoView(), 50);
    };
  });

  const isToday = date >= today();
  const d = useRead(() => readDay(date, profile), [date, profile]);
  const line = useRead(() => dayLine(date, now, d.around), [date, d, isToday ? Math.floor(now / 60_000) : 0]);
  const { last, device } = useRead(readSync, [now]);

  // At midnight the page moves on with the day.
  const shown = useRef(today());
  useEffect(() => {
    if (today() !== shown.current && date === shown.current) setDate(today());
    shown.current = today();
  }, [now, date, setDate]);

  // On the phone the coach and settings are pages of their own. Each page stays where it was left.
  const tab = PHONE && settings ? 'settings' : PHONE && asking ? 'coach' : view;
  const places = useRef<Partial<Record<typeof tab, number>>>({});
  const leaving = () => (places.current[tab] = scrollY);
  useLayoutEffect(() => {
    scrollTo({ top: places.current[tab] ?? 0, behavior: 'instant' });
    // The status bar's colour depends on what is under it now.
    dispatchEvent(new Event('scroll'));
  }, [tab]);
  const open = (to: 'day' | 'trends', m?: MetricKey) => {
    leaving();
    if (m) {
      setMetric(m);
      places.current.trends = 0;
    }
    if (tab === to) scrollTo({ top: 0, behavior: 'smooth' });
    setAsking(false);
    setSettings(false);
    setView(to);
    history.replaceState(null, '', `${location.pathname}${location.search}${to === 'trends' ? '#trends' : ''}`);
  };
  const coach = () => {
    leaving();
    setSettings(false);
    setAsking(true);
  };
  const adjust = () => {
    leaving();
    setAsking(false);
    setSettings(true);
  };
  // Built on the first visit, then only hidden, so coming back is instant and the coach keeps its thread.
  const met = useRef(new Set<string>()).current;
  met.add(tab);
  const scored = d.score?.recovery != null;
  const asked = !isToday || !d.sleep || d.checkIn != null || d.skipped;
  const [again, setAgain] = useState(false);
  /** In the morning the sleep score waits for the answer as well. */
  const sleepScore = !asked && hour < 15 && !d.ill ? null : (d.score?.sleep_perf ?? null);
  const recovery = asked ? (d.score?.recovery ?? null) : null;
  const peak = Math.max(0, ...line.moments.map((m) => m.bpm ?? 0));
  const words = story(d, hour, asked);
  const nightsSoFar = d.details.recovery?.baselineDays ?? 0;
  const whenReady = !isToday ? 'No score' : nightsSoFar >= MIN_BASELINE ? 'Not yet' : `From ${friendlyDate(addDays(date, MIN_BASELINE - nightsSoFar))}`;

  /** Until there are enough earlier nights, the recovery arc counts them instead of looking empty. */
  const learning = isToday && !scored && nightsSoFar < MIN_BASELINE ? { done: Math.min(MIN_BASELINE, nightsSoFar + (d.day?.hrv != null ? 1 : 0)), of: MIN_BASELINE } : null;

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, dialog, [role=slider]') || e.metaKey || e.ctrlKey) return;
      if (e.key === 'ArrowLeft') setDate(addDays(date, -1));
      if (e.key === 'ArrowRight' && !isToday) setDate(addDays(date, 1));
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  }, [date, isToday, setDate]);

  return (
    <div className={`home ${asking ? 'is-asking' : ''} view-${view}`}>
      <header className="top">
        <Brand />
        <nav aria-label="Main" className={PHONE ? 'dock' : undefined}>
          {(
            [
              ['day', 'Day', () => open('day')],
              ['trends', 'Trends', () => open('trends')],
              ['coach', 'Coach', coach],
              ['settings', 'Settings', adjust],
            ] as const
          ).map(([key, name, go]) => (
            <button key={key} aria-current={tab === key ? 'page' : undefined} onClick={go}>
              {name}
            </button>
          ))}
        </nav>
        {view === 'day' && (
          <div className="days">
            <button className="round" onClick={() => setDate(addDays(date, -1))} aria-label="Previous day">
              <Chevron />
            </button>
            <button className="days-now" onClick={() => setDate(today())} disabled={isToday}>
              {friendlyDate(date)}
            </button>
            <button className="round flip" onClick={() => setDate(addDays(date, 1))} disabled={isToday} aria-label="Next day">
              <Chevron />
            </button>
          </div>
        )}
      </header>

      {met.has('trends') && (
        <div className="sheet alone" hidden={tab !== 'trends'}>
          <Trends metric={metric} onMetric={setMetric} />
        </div>
      )}
      {met.has('day') && (
        <main hidden={tab !== 'day'}>
          <section className="hero" key={date}>
            <div className="hero-words">
              <h1>{words.title}</h1>
              <p>{words.detail}</p>
              {isToday && (!asked || again) && <Feel onRate={(n, ill = false) => (answerMorning(date, n, ill), setAgain(false), bump())} />}
              {isToday && (d.checkIn != null || d.skipped) && !again && (
                <p className="said">
                  {d.ill ? 'You said you’re ill.' : d.checkIn ? `You rated yourself ${d.checkIn.feel} of 5.` : 'You skipped the rating.'} <button onClick={() => setAgain(true)}>{d.checkIn ? 'Change' : 'Rate now'}</button>
                </p>
              )}
              <p className="status">
                {sample ? (
                  <>
                    Sample data. <a href="/">Leave the sample</a>
                  </>
                ) : (
                  <>
                    <i className={live.busy ? 'on busy' : live.problem ? '' : 'on'} />
                    {live.busy ? 'Updating' : live.problem ? live.problem : `Updated ${relativeTime(last?.at)}`}
                    {!live.busy && device?.lastSyncTime && !live.problem && `, band synced ${relativeTime(device.lastSyncTime)}`}
                    {!live.busy && <button onClick={() => live.sync()}>Update now</button>}
                  </>
                )}
              </p>
            </div>
            <div className="gauge">
              <Mark learning={learning} values={[(recovery ?? 0) / 100, (sleepScore ?? 0) / 100, (d.score?.strain ?? 0) / 21]} />
              <p className="pulse">{isToday && line.latest ? <><b>{Math.round(line.latest.bpm)}</b>bpm{now - line.latest.ts * 1000 < 120_000 ? ' now' : `, ${relativeTime(line.latest.ts * 1000)}`}</> : peak ? <><b>{Math.round(peak)}</b>bpm peak</> : null}</p>
              <dl>
                <div className="g-recovery">
                  <dt>{recovery != null && (d.details.recovery?.baselineDays ?? 14) < 14 ? 'Recovery, early' : 'Recovery'}</dt>
                  <dd className={recovery == null ? 'text' : ''}>{recovery != null ? <>{recovery}<small>%</small></> : scored ? 'Rate first' : learning ? <>{learning.done} of {learning.of} nights<small>first score {friendlyDate(addDays(date, MIN_BASELINE - nightsSoFar))}</small></> : whenReady}</dd>
                </div>
                <div className="g-sleep">
                  <dt>Sleep</dt>
                  <dd className={sleepScore == null ? 'text' : ''}>{sleepScore != null ? <>{sleepScore}<small>%</small></> : d.score?.sleep_perf != null ? 'Rate first' : 'Not yet'}</dd>
                </div>
                <div className="g-strain">
                  <dt>Strain</dt>
                  <dd className={d.score?.strain == null ? 'text' : ''}>{d.score?.strain != null ? d.score.strain.toFixed(1) : 'Not yet'}</dd>
                </div>
              </dl>
            </div>
          </section>
          <Ridge line={line} workouts={d.around} sleeps={[...(d.sleep ? [d.sleep] : []), ...d.naps.list]} live={isToday} />
          <div className="ground">
          <div className="sheet">
            {PHONE && isToday && <Alerts />}
            <SleepSection d={d} onPlan={PHONE ? () => setPlanning(true) : undefined} />
            <StrainSection d={d} live={isToday} />
            <BodySection d={d} profile={profile} onOpen={(m) => open('trends', m)} />
            <footer className="foot">
              <p>
                {device?.deviceVersion ?? 'Fitbit Air'}
                {device?.batteryLevel != null && `, ${device.batteryLevel}% battery`}. Scores are estimates for training, not medical advice.
              </p>
            </footer>
          </div>
          </div>
        </main>
      )}
      {(PHONE ? met.has('coach') : asking) && (
        <Ask
          hidden={PHONE && tab !== 'coach'}
          profile={profile}
          sample={sample}
          onClose={() => setAsking(false)}
          onSettings={adjust}
        />
      )}
      {planning && <Tonight profile={profile} onClose={() => setPlanning(false)} />}
      {settings && <Settings sample={sample} look={look} onLook={onLook} onClose={() => setSettings(false)} onSync={() => live.sync(true)} onSignOut={onLeave} />}
    </div>
  );
}

/** Asked before the score is shown, so the number can't sway the answer. */
function Feel({ onRate }: { onRate: (n: number | null, ill?: boolean) => void }) {
  return (
    <div className="feel" role="group" aria-label="How recovered do you feel, from 1 exhausted to 5 excellent?">
      <b>How recovered do you feel?</b>
      <div>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} onClick={() => onRate(n, false)} aria-label={`${n} of 5${['', ', exhausted', ', below normal', ', normal', ', good', ', excellent'][n]}`}>
            {n}
          </button>
        ))}
        <button className="pill soft" onClick={() => onRate(1, true)}>
          I’m ill
        </button>
      </div>
      <small>
        1 is exhausted, 3 is normal, 5 is excellent. <button className="skip" onClick={() => onRate(null)}>Skip today</button>
      </small>
    </div>
  );
}

const Chevron = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
    <path d="M11 4L6 9l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
