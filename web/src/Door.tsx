import { type ReactNode, useEffect, useRef, useState } from 'react';

import { createAccount, signIn } from '~/shim/auth';

type Mode = 'in' | 'new' | 'forgot';
const WORDS: Record<Mode, { title: string; button: string; busy: string; hint?: string }> = {
  in: { title: 'Sign in', button: 'Sign in', busy: 'Signing in' },
  new: { title: 'Create your account', button: 'Create account', busy: 'Opening Google', hint: 'Next, Google asks once to share your Fitbit data. After that, your email and password are enough.' },
  forgot: { title: 'Choose a new password', button: 'Set new password', busy: 'Opening Google', hint: 'Google confirms it’s you, then you’re in. Other browsers are signed out.' },
};

const EMAIL = 'cirrus:email';
const KEEP = 'cirrus:remember';

/** Email and password, with Google as the way in when there's no password yet or it's forgotten. */
export function Door({ problem, children }: { problem?: string; children?: ReactNode }) {
  const [mode, setMode] = useState<Mode>('in');
  const [email, setEmail] = useState(() => localStorage.getItem(EMAIL) ?? '');
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [remember, setRemember] = useState(() => localStorage.getItem(KEEP) !== '0');
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<{ field?: string; text: string } | null>(problem ? { text: problem } : null);
  const first = useRef<HTMLInputElement>(null);
  const secret = useRef<HTMLInputElement>(null);
  const words = WORDS[mode];

  const go = (to: Mode) => {
    setMode(to);
    setWrong(null);
    setPassword('');
    (email ? secret : first).current?.focus();
  };

  useEffect(() => {
    // Back from Google with the back button: the page is restored as it was, still waiting.
    const back = (e: PageTransitionEvent) => e.persisted && setBusy(false);
    addEventListener('pageshow', back);
    return () => removeEventListener('pageshow', back);
  }, []);

  const submit = async () => {
    setBusy(true);
    setWrong(null);
    localStorage.setItem(KEEP, remember ? '1' : '0');
    if (remember) localStorage.setItem(EMAIL, email.trim());
    else localStorage.removeItem(EMAIL);
    const body = { email: email.trim(), password, remember };
    const result = await (mode === 'in' ? signIn(body) : createAccount(body));
    if ('next' in result) return location.assign(result.next);
    setBusy(false);
    if (result.create) setMode('new');
    setWrong({ field: result.field, text: result.problem });
    if (result.field === 'email') first.current?.focus();
    else secret.current?.focus();
  };

  return (
    <div className="door">
      <form
        method="post"
        aria-label={words.title}
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) submit();
        }}>
        {mode !== 'in' && <h2>{words.title}</h2>}
        <label>
          Email
          <input ref={first} type="email" name="email" autoComplete="username" required inputMode="email" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={wrong?.field === 'email' || undefined} />
        </label>
        <div className="field">
          <label htmlFor="door-password">Password</label>
          <span className="secret">
            <input
              id="door-password"
              ref={secret}
              key={mode === 'in' ? 'current' : 'new'}
              type={shown ? 'text' : 'password'}
              name="password"
              autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
              required
              minLength={mode === 'in' ? undefined : 10}
              maxLength={200}
              placeholder={mode === 'in' ? '' : 'At least 10 characters'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={wrong?.field === 'password' || undefined}
            />
            <button type="button" onClick={() => setShown(!shown)} aria-pressed={shown} aria-label="Show password">
              {shown ? 'Hide' : 'Show'}
            </button>
          </span>
        </div>
        <div className="door-row">
          <label className="tick">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            Remember me
          </label>
          {mode === 'in' && (
            <button type="button" className="text-button" onClick={() => go('forgot')}>
              Forgot password
            </button>
          )}
        </div>
        {wrong && (
          <p className="problem" role="alert">
            {wrong.text}
          </p>
        )}
        <button className="pill large" disabled={busy}>
          {busy ? words.busy : words.button}
        </button>
        {words.hint && <p className="hint">{words.hint}</p>}
      </form>
      <div className="door-more">
        <button className="text-button" onClick={() => go(mode === 'in' ? 'new' : 'in')}>
          {mode === 'in' ? 'Create account' : 'Sign in instead'}
        </button>
        <a className="text-button" href={`/api/login?remember=${remember ? 1 : 0}`}>
          Continue with Google
        </a>
        {children}
      </div>
    </div>
  );
}
