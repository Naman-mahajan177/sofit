import { useCallback, useEffect, useRef, useState } from 'react';

import { ensureMorningBrief } from '@/ai/brief';
import { AuthRequiredError, isSignedIn, signOut } from '@/api/auth';
import { eraseSaved, openSaved, saveCheckIn } from '@/db/repo';
import { addDays, friendlyDate, relativeTime, today } from '@/lib/date';
import { MIN_BASELINE } from '@/lib/stats';
import { loadProfile, useAppStore } from '@/store/settings';
import { syncAll } from '@/sync/syncEngine';

import { Ask } from './Ask';
import { BodySection } from './Body';
import { dayLine, readDay, readSync, useRead } from './data';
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
  setup: 'Sign-in isn’t set up on the server yet.',
  cancelled: 'You closed the Google window before finishing. Try again when you’re ready.',
  expired: 'That sign-in took too long or started in another tab. Try again.',
  google: 'Google didn’t finish the sign-in. Try again in a minute.',
  account: 'This Cirrus belongs to someone else. You can look around with sample data.',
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
    if (params.has('sample')) return showSample();
    isSignedIn()
      .then(async (yes) => {
        if (!yes) return setStage('welcome');
        await openSaved();
        useAppStore.getState().hydrate(true);
        setStage(loadProfile() ? 'ready' : 'profile');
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
    await eraseSaved();
    location.assign('/');
  };

  return (
    <>
      <Sky hour={hour} />
      {stage === 'opening' && <div className="opening" aria-label="Opening Cirrus" />}
      {(stage === 'welcome' || stage === 'offline') && <Welcome offline={stage === 'offline'} onSample={showSample} />}
      {stage === 'profile' && (
        <div className="welcome form">
          <header className="top">
            <Brand />
          </header>
          <main>
            <h1>A few things about you.</h1>
            <p>They set your heart-rate zones, sleep need and Cirrus Age. Use the same numbers as on your phone and both will show the same scores.</p>
            <div className="paper">
              <ProfileForm
                initial={null}
                label="Show my data"
                onSave={(p) => {
                  useAppStore.getState().setProfile(p);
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

const Brand = () => (
  <a className="brand" href={params.has('sample') ? '/?sample' : '/'} aria-label="Cirrus, today">
    <Mark />
    Cirrus
  </a>
);

function Welcome({ offline, onSample }: { offline: boolean; onSample: () => void }) {
  const problem = offline ? 'No connection. Check the internet and reload this page.' : PROBLEMS[params.get('problem') ?? ''];
  return (
    <div className="welcome">
      <header className="top">
        <Brand />
        <a className="top-link" href="https://www.namanmahajan.co.in/">
          Made by Naman Mahajan
        </a>
      </header>
      <main>
        <h1>How you slept, how hard you went, and what’s left for today.</h1>
        <p>Cirrus turns a Fitbit Air into three scores: recovery, sleep and strain. It’s built for one person, and this is the big-screen version.</p>
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
        <div className="welcome-actions">
          <button className="pill large" onClick={onSample}>
            See it with sample data
          </button>
          {!offline && (
            <a className="pill large soft" href="/api/login">
              Sign in
            </a>
          )}
        </div>
      </main>
      <Mark values={[0.82, 0.74, 0.58]} className="welcome-mark" />
    </div>
  );
}

/** Keeps the page current: on opening, on coming back to the tab, and every few minutes while it's visible. */
function useLive(sample: boolean, onSignedOut: () => void) {
  const bump = useAppStore((s) => s.bumpData);
  const [state, setState] = useState<{ busy: boolean; problem: string | null }>({ busy: false, problem: null });
  const last = useRef(0);
  const sync = useCallback(
    async (full = false) => {
      if (sample) return;
      last.current = Date.now();
      setState((s) => ({ ...s, busy: true }));
      try {
        if (!(await isSignedIn())) throw new AuthRequiredError();
        const { errors } = await syncAll({ full });
        setState({ busy: false, problem: errors.length ? `${errors.length === 1 ? 'One kind of data' : `${errors.length} kinds of data`} didn’t arrive. ${errors[0]}` : null });
        bump();
        const { profile, settings } = useAppStore.getState();
        if (profile) ensureMorningBrief(profile, settings).then((b) => b && bump()).catch(() => {});
      } catch (e) {
        if (e instanceof AuthRequiredError) return onSignedOut();
        setState({ busy: false, problem: 'Can’t reach Google Health right now. Showing the last data that arrived.' });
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
    document.addEventListener('visibilitychange', back);
    addEventListener('online', back);
    return () => {
      clearInterval(id);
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

  const open = (to: 'day' | 'trends', m?: MetricKey) => {
    if (m) setMetric(m);
    setView(to);
    history.replaceState(null, '', `${location.pathname}${location.search}${to === 'trends' ? '#trends' : ''}`);
    scrollTo(0, 0);
  };
  const scored = d.score?.recovery != null;
  const asked = !isToday || !scored || d.checkIn != null;
  const recovery = asked ? (d.score?.recovery ?? null) : null;
  const peak = Math.max(0, ...line.moments.map((m) => m.bpm ?? 0));
  const words = story(d, hour, asked);
  const nightsSoFar = d.details.recovery?.baselineDays ?? 0;
  const whenReady = !isToday ? 'No score' : nightsSoFar >= MIN_BASELINE ? 'Not yet' : `From ${friendlyDate(addDays(date, MIN_BASELINE - nightsSoFar))}`;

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
        <nav aria-label="Main">
          <button aria-current={view === 'day' ? 'page' : undefined} onClick={() => open('day')}>
            Day
          </button>
          <button aria-current={view === 'trends' ? 'page' : undefined} onClick={() => open('trends')}>
            Trends
          </button>
          <button onClick={() => setAsking(true)}>Coach</button>
          <button onClick={() => setSettings(true)}>Settings</button>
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

      {view === 'trends' ? (
        <div className="sheet alone">
          <Trends metric={metric} onMetric={setMetric} />
        </div>
      ) : (
        <main>
          <section className="hero" key={date}>
            <div className="hero-words">
              <h1>{words.title}</h1>
              <p>{words.detail}</p>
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
              <Mark values={[(recovery ?? 0) / 100, (d.score?.sleep_perf ?? 0) / 100, (d.score?.strain ?? 0) / 21]} />
              <p className="pulse">{isToday && line.latest ? <><b>{Math.round(line.latest.bpm)}</b>bpm{now - line.latest.ts * 1000 < 120_000 ? ' now' : `, ${relativeTime(line.latest.ts * 1000)}`}</> : peak ? <><b>{Math.round(peak)}</b>bpm peak</> : null}</p>
              <dl>
                <div className="g-recovery">
                  <dt>Recovery</dt>
                  <dd className={recovery == null ? 'text' : ''}>{recovery != null ? <>{recovery}<small>%</small></> : scored ? <Feel onRate={(n) => (saveCheckIn(date, n), bump())} /> : whenReady}</dd>
                </div>
                <div className="g-sleep">
                  <dt>Sleep</dt>
                  <dd className={d.score?.sleep_perf == null ? 'text' : ''}>{d.score?.sleep_perf != null ? <>{d.score.sleep_perf}<small>%</small></> : 'Not yet'}</dd>
                </div>
                <div className="g-strain">
                  <dt>Strain</dt>
                  <dd className={d.score?.strain == null ? 'text' : ''}>{d.score?.strain != null ? d.score.strain.toFixed(1) : 'Not yet'}</dd>
                </div>
              </dl>
            </div>
          </section>
          <Ridge line={line} workouts={d.around} asleepMin={d.sleep?.minutes_asleep ?? null} live={isToday} />
          <div className="ground">
          <div className="sheet">
            <SleepSection d={d} />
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
      {asking && (
        <Ask
          profile={profile}
          sample={sample}
          onClose={() => setAsking(false)}
          onSettings={() => {
            setAsking(false);
            setSettings(true);
          }}
        />
      )}
      {settings && <Settings sample={sample} look={look} onLook={onLook} onClose={() => setSettings(false)} onSync={() => live.sync(true)} onSignOut={onLeave} />}
    </div>
  );
}

/** Asked before the score is shown, so the number can't sway the answer. */
function Feel({ onRate }: { onRate: (n: number) => void }) {
  return (
    <span className="feel" role="group" aria-label="How recovered do you feel, from 1 wrecked to 5 great? Your score shows after you answer.">
      <span>How do you feel?</span>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} onClick={() => onRate(n)} aria-label={`${n} of 5${n === 1 ? ', wrecked' : n === 5 ? ', great' : ''}`}>
          {n}
        </button>
      ))}
    </span>
  );
}

const Chevron = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
    <path d="M11 4L6 9l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
