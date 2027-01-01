import { useEffect, useRef, useState } from 'react';

import { checkKey, keyProblem, PROVIDERS, type Provider } from '@/ai/providers';
import { addDays, ageFrom, today } from '@/lib/date';
import { buildExport } from '@/lib/export';
import { getSecret, setSecret } from '@/lib/secrets';
import { recomputeScores } from '@/scores/compute';
import { maxHeartRate } from '@/scores/strain';
import { type Profile, type Sex, useAppStore } from '@/store/settings';

import { Cross } from './Ask';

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
  const ref = useRef<HTMLDialogElement>(null);
  const { profile, settings, setProfile, updateSettings, bumpData } = useAppStore();
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buildExport()], { type: 'text/csv' }));
    a.download = `cirrus-${today()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <dialog ref={ref} className="settings" onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()}>
      <div className="settings-inner">
        <header>
          <h2>Settings</h2>
          <button className="round" onClick={() => ref.current?.close()} aria-label="Close settings">
            <Cross />
          </button>
        </header>
        <section>
          <h3>Look</h3>
          <p className="quiet">The sky always follows your clock. The pages can follow it too, or stay put.</p>
          <div className="switch" role="group" aria-label="Look">
            {(
              [
                ['sky', 'With the sky'],
                ['day', 'Always light'],
                ['night', 'Always dark'],
              ] as const
            ).map(([k, n]) => (
              <button key={k} aria-pressed={look === k} onClick={() => onLook(k)}>
                {n}
              </button>
            ))}
          </div>
        </section>
        <section>
          <h3>AI key</h3>
          <div className="switch" role="group" aria-label="Who answers">
            {(Object.keys(PROVIDERS) as Provider[]).map((p) => (
              <button key={p} aria-pressed={settings.aiProvider === p} onClick={() => updateSettings({ aiProvider: p })}>
                {PROVIDERS[p].name}
              </button>
            ))}
          </div>
          <Key key={settings.aiProvider} provider={settings.aiProvider} />
        </section>
        {!sample && (
          <section>
            <h3>About you</h3>
            <ProfileForm
              initial={profile}
              label={saved ? 'Saved' : 'Save changes'}
              onSave={(p) => {
                setProfile(p);
                recomputeScores(addDays(today(), -89), today(), p);
                bumpData();
                setSaved(true);
              }}
            />
          </section>
        )}
        <section>
          <h3>Your data</h3>
          <p className="quiet">{sample ? 'This is made-up data. Nothing here is stored.' : 'Cirrus reads from Google Health and keeps a copy in this browser only. The server holds your sign-in and nothing else.'}</p>
          <div className="actions">
            <button className="pill soft" onClick={download}>
              Download as a spreadsheet
            </button>
            {!sample && (
              <>
                <button className="pill soft" onClick={onSync}>
                  Download the last 90 days again
                </button>
                <button className="pill soft danger" onClick={() => confirm('Sign out and delete the copy in this browser? Your Google Health data stays as it is.') && onSignOut()}>
                  Sign out and delete this copy
                </button>
              </>
            )}
          </div>
        </section>
      </div>
    </dialog>
  );
}

function Key({ provider }: { provider: Provider }) {
  const info = PROVIDERS[provider];
  const { settings, updateSettings } = useAppStore();
  const model = provider === 'gemini' ? settings.geminiModel : settings.aiModel;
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
          {info.name} key saved in this browser.{' '}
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
        Your questions and the numbers needed to answer them go to {provider === 'gemini' ? 'Google' : 'OpenRouter and the company running the model'}.{' '}
        {!have && (
          <a href={info.keyUrl} target="_blank" rel="noreferrer">
            Get a key
          </a>
        )}
      </p>
      <label className="model">
        Model
        <select value={model} onChange={(e) => updateSettings(provider === 'gemini' ? { geminiModel: e.target.value } : { aiModel: e.target.value })}>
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
