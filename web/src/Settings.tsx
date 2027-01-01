import { useEffect, useState } from 'react';

import { checkKey, chooseModel, keyProblem, modelOf, PROVIDERS, type Provider, wake } from '@/ai/providers';
import { addDays, ageFrom, today } from '@/lib/date';
import { buildExport } from '@/lib/export';
import { getSecret, setSecret } from '@/lib/secrets';
import { recomputeScores } from '@/scores/compute';
import { maxHeartRate } from '@/scores/strain';
import { type Profile, type Sex, useAppStore } from '@/store/settings';

import { createAccount, deleteAccount, saveProfile } from '~/shim/auth';

import { Panel } from './Panel';
import { call } from './phone/bridge';
import { PhoneSettings } from './phone/PhoneSettings';
import { usePhone } from './phone/start';
import { PHONE, sure } from './platform';

export type Look = 'sky' | 'day' | 'night';

export function ProfileForm({ initial, onSave, label }: { initial: Profile | null; onSave: (p: Profile) => void; label: string }) {
  const [birth, setBirth] = useState(initial?.birthDate ?? '');
  const [sex, setSex] = useState<Sex>(initial?.sex ?? 'male');
  const [height, setHeight] = useState(String(initial?.heightCm ?? ''));
  const [weight, setWeight] = useState(String(initial?.weightKg ?? ''));
  const [sleep, setSleep] = useState(String(initial ? initial.sleepBaselineMin / 60 : 7.5));
  const [max, setMax] = useState(String(initial?.maxHr ?? ''));
  const guess = birth ? maxHeartRate(ageFrom(birth)) : null;
  return (
    <form
      className="profile"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ birthDate: birth, sex, heightCm: Number(height), weightKg: Number(weight), sleepBaselineMin: Math.round(Number(sleep) * 60), maxHr: max ? Math.round(Number(max)) : null });
      }}>
      <label>
        Birth date
        <input type="date" required min="1917-01-01" max={addDays(today(), -365 * 13)} value={birth} onChange={(e) => setBirth(e.target.value)} />
      </label>
      <label>
        Sex, for heart and fitness norms
        <select value={sex} onChange={(e) => setSex(e.target.value as Sex)}>
          <option value="male">Male</option>
          <option value="female">Female</option>
        </select>
      </label>
      <label>
        Height in cm
        <input type="number" required min="100" max="250" step="0.1" value={height} onChange={(e) => setHeight(e.target.value)} />
      </label>
      <label>
        Weight in kg
        <input type="number" required min="30" max="300" step="0.1" value={weight} onChange={(e) => setWeight(e.target.value)} />
      </label>
      <label>
        Hours of sleep you usually need
        <input type="number" required min="5" max="11" step="0.25" value={sleep} onChange={(e) => setSleep(e.target.value)} />
      </label>
      <label>
        Max heart rate, if you know it
        <input type="number" min="140" max="230" placeholder={guess ? `${guess} from your age` : 'From your age'} value={max} onChange={(e) => setMax(e.target.value)} />
      </label>
      <button className="pill">{label}</button>
    </form>
  );
}

export function Settings({ sample, look, onLook, onClose, onSync, onSignOut }: { sample: boolean; look: Look; onLook: (l: Look) => void; onClose: () => void; onSync: () => void; onSignOut: () => void }) {
  const { profile, settings, setProfile, updateSettings, bumpData } = useAppStore();
  const [saved, setSaved] = useState(false);
  const version = usePhone((p) => p.status?.version);
  const download = () => {
    if (PHONE) return void call('share', { title: 'Cirrus data', text: buildExport() });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buildExport()], { type: 'text/csv' }));
    a.download = `cirrus-${today()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <Panel title="Settings" onClose={onClose}>
        <section>
          <h3>Look</h3>
          <p className="quiet">The sky always follows your clock. The pages can follow it too, or stay put.</p>
          <div className="switch" role="group" aria-label="Look">
            {(
              [
                ['sky', 'With the sky'],
                ['day', 'Light'],
                ['night', 'Dark'],
              ] as const
            ).map(([k, n]) => (
              <button key={k} aria-pressed={look === k} onClick={() => onLook(k)}>
                {n}
              </button>
            ))}
          </div>
        </section>
        {PHONE && <PhoneSettings />}
        <section>
          <h3>Coach</h3>
          <p className="quiet">Save a free key from one or more of these. The one you pick is asked first.</p>
          <div className="switch" role="group" aria-label="Who answers">
            {(Object.keys(PROVIDERS) as Provider[]).map((p) => (
              <button key={p} aria-pressed={settings.aiProvider === p} onClick={() => updateSettings({ aiProvider: p })}>
                {PROVIDERS[p].name}
              </button>
            ))}
          </div>
          <Key key={settings.aiProvider} provider={settings.aiProvider} />
          <label className="tick">
            <input type="checkbox" checked={settings.aiSwitch} onChange={(e) => updateSettings({ aiSwitch: e.target.checked })} />
            <span>When one reaches its free limit, ask the next</span>
          </label>
        </section>
        {!sample && (
          <section>
            <h3>About you</h3>
            <ProfileForm
              initial={profile}
              label={saved ? 'Saved' : 'Save changes'}
              onSave={(p) => {
                setProfile(p);
                if (!PHONE) saveProfile(p);
                recomputeScores(addDays(today(), -89), today(), p);
                bumpData();
                setSaved(true);
              }}
            />
          </section>
        )}
        <section>
          <h3>Your data</h3>
          <p className="quiet">{PHONE ? `Cirrus ${version ?? ''} reads from Google Health and keeps a copy on this phone.` : sample ? 'This is made-up data. Nothing here is stored.' : 'Cirrus reads from Google Health and keeps a copy in this browser. The server holds your account and the details under “About you”, encrypted. Your readings are never stored there.'}</p>
          <div className="actions">
            <button className="pill soft" onClick={download}>
              {PHONE ? 'Share as a spreadsheet' : 'Download as a spreadsheet'}
            </button>
            {!sample && (
              <>
                <button className="pill soft" onClick={onSync}>
                  Download the last 90 days again
                </button>
                {PHONE && (
                  <>
                    <button
                      className="pill soft danger"
                      onClick={async () => (await sure('Delete the data on this phone?', 'This removes synced numbers, scores, ratings, alerts and chat. Your Google Health data stays as it is.', 'Delete')) && call('erase')}>
                      Delete data on this phone
                    </button>
                    <button className="pill soft danger" onClick={async () => (await sure('Sign out?', 'You’ll need to sign in with Google again to update. The website stays signed in.', 'Sign out')) && (onClose(), onSignOut())}>
                      Sign out
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </section>
        {!sample && !PHONE && <Account onSignOut={onSignOut} />}
    </Panel>
  );
}

function Account({ onSignOut }: { onSignOut: () => void }) {
  const [changing, setChanging] = useState(false);
  const [email, setEmail] = useState(() => localStorage.getItem('cirrus:email') ?? '');
  const [password, setPassword] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const change = async () => {
    const result = await createAccount({ email: email.trim(), password, remember: localStorage.getItem('cirrus:remember') !== '0' });
    if ('next' in result) location.assign(result.next);
    else setNote(result.problem);
  };
  return (
    <section>
      <h3>Account</h3>
      {changing && (
        <form
          className="account"
          onSubmit={(e) => {
            e.preventDefault();
            change();
          }}>
          <label>
            Email
            <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label>
            New password
            <input type="password" autoComplete="new-password" required minLength={10} maxLength={200} placeholder="At least 10 characters" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <p className="quiet">Google confirms it’s you, then every other browser is signed out.</p>
          <button className="pill">Set new password</button>
        </form>
      )}
      {note && <p className="problem">{note}</p>}
      <div className="actions">
        {!changing && (
          <button className="pill soft" onClick={() => setChanging(true)}>
            Change password
          </button>
        )}
        <button className="pill soft" onClick={onSignOut}>
          Sign out
        </button>
        <button
          className="pill soft danger"
          onClick={async () => {
            if (!(await sure('Delete your Cirrus account?', 'The copy in this browser goes too. Your phone app and your Google Health data stay as they are.', 'Delete'))) return;
            if (await deleteAccount()) onSignOut();
            else setNote('The account couldn’t be deleted just now. Try again in a minute.');
          }}>
          Delete account
        </button>
      </div>
    </section>
  );
}

function Key({ provider }: { provider: Provider }) {
  const info = PROVIDERS[provider];
  const { settings, updateSettings } = useAppStore();
  const model = modelOf(settings, provider);
  const [have, setHave] = useState<boolean | null>(null);
  const [key, setKey] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getSecret(info.secret).then((k) => setHave(!!k));
  }, [info.secret]);
  const save = async () => {
    const problem = keyProblem(provider, key);
    if (problem) return setNote(problem);
    setBusy(true);
    const result = await checkKey(provider, key.trim(), model);
    setBusy(false);
    if (result === 'rejected') return setNote(`${info.name} didn’t accept this key. Copy it again from ${info.keyPage}.`);
    await setSecret(info.secret, key.trim());
    wake(provider);
    setKey('');
    setNote(null);
    setHave(true);
    // Tells the coach to look for the key again.
    updateSettings({ aiProvider: provider });
  };
  return (
    <div className="key">
      {have ? (
        <p>
          {info.name} key saved {PHONE ? 'on this phone' : 'in this browser'}.{' '}
          <button
            className="text-button"
            onClick={async () => {
              await setSecret(info.secret, null);
              setHave(false);
              updateSettings({ aiProvider: provider });
            }}>
            Remove it
          </button>
        </p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}>
          <input type="password" autoComplete="off" value={key} onChange={(e) => (setKey(e.target.value), setNote(null))} placeholder={info.placeholder} aria-label={`${info.name} key`} />
          <button className="pill" disabled={!key.trim() || busy}>
            {busy ? 'Checking' : 'Save key'}
          </button>
        </form>
      )}
      {note && <p className="problem">{note}</p>}
      <p className="quiet">
        {info.about}{' '}
        {!have && (
          <a href={info.keyUrl} target="_blank" rel="noreferrer">
            Get a free key
          </a>
        )}
      </p>
      <p className="quiet">{info.privacy}</p>
      <label className="model">
        Model
        <select value={model} onChange={(e) => updateSettings(chooseModel(provider, e.target.value))}>
          {(info.models.some((m) => m.id === model) ? info.models : [...info.models, { id: model, name: model, note: '' }]).map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
              {m.note && ` (${m.note.toLowerCase()})`}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
