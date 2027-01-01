import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { fetchModels, type ModelInfo } from '@/ai/openrouter';
import { activeModel, checkKey, keyProblem, modelName, type Provider, PROVIDERS } from '@/ai/providers';
import { Colors, Radius, Spacing, Touch } from '@/constants/theme';
import { getSecret, setSecret } from '@/lib/secrets';
import { useAppStore } from '@/store/settings';

import { Press } from './press';
import { Button, Choices, Divider, Notice, Row, T, TextButton } from './ui';

const PROVIDER_OPTIONS: { value: Provider; label: string }[] = [
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'gemini', label: 'Gemini' },
];

const WHERE_DATA_GOES: Record<Provider, string> = {
  openrouter:
    'Your questions, and the health numbers needed to answer them, go to OpenRouter and the company running the model.',
  gemini:
    'Your questions, and the health numbers needed to answer them, go to Google. On the free tier Google may use them to improve its products. With billing set up, it doesn’t.',
};

type KeyState = 'loading' | 'none' | 'saved' | 'works' | 'unchecked';

/** Choose who answers, save a key for them, and pick a model. Used in Settings and during setup. */
export function AiSettings({ onSaved }: { onSaved?: () => void }) {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const provider = settings.aiProvider;
  const model = activeModel(settings);
  const onModel = (id: string) => updateSettings(provider === 'gemini' ? { geminiModel: id } : { aiModel: id });

  return (
    <View style={{ gap: Spacing.md }}>
      <Choices options={PROVIDER_OPTIONS} value={provider} onChange={(aiProvider) => updateSettings({ aiProvider })} />
      <KeyField key={provider} provider={provider} model={model} onSaved={onSaved} />
      <T variant="caption">{WHERE_DATA_GOES[provider]}</T>
      <Divider />
      <ModelPicker provider={provider} model={model} onModel={onModel} />
    </View>
  );
}

function KeyField({ provider, model, onSaved }: { provider: Provider; model: string; onSaved?: () => void }) {
  const info = PROVIDERS[provider];
  const [state, setState] = useState<KeyState>('loading');
  const [key, setKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    getSecret(info.secret).then((k) => setState(k ? 'saved' : 'none'));
  }, [info.secret]);

  const save = async () => {
    const value = key.trim();
    const problem = keyProblem(provider, value);
    setError(problem);
    if (problem) return;
    setChecking(true);
    const result = await checkKey(provider, value, model);
    setChecking(false);
    if (result === 'rejected') {
      setError(`${info.name} didn’t accept this key. Copy it again from ${info.keyPage}.`);
      return;
    }
    await setSecret(info.secret, value);
    setKey('');
    setState(result === 'ok' ? 'works' : 'unchecked');
    onSaved?.();
  };

  if (state === 'loading') return <View style={{ height: Touch }} />;
  if (state !== 'none') {
    return (
      <Row style={{ justifyContent: 'space-between', minHeight: Touch }}>
        <View style={{ flex: 1 }}>
          <T variant="body">{info.name} key saved</T>
          <T variant="caption">
            {state === 'works'
              ? `${info.name} accepted it. It stays on this phone.`
              : state === 'unchecked'
                ? `Couldn’t check it with ${info.name} just now. It stays on this phone.`
                : 'It stays on this phone.'}
          </T>
        </View>
        <TextButton
          title="Remove"
          label={`Remove the ${info.name} key`}
          color={Colors.danger}
          onPress={async () => {
            await setSecret(info.secret, null);
            setState('none');
          }}
        />
      </Row>
    );
  }
  return (
    <View style={{ gap: Spacing.sm }}>
      <T variant="label">{info.name} key</T>
      <TextInput
        value={key}
        onChangeText={(k) => {
          setKey(k);
          setError(null);
        }}
        accessibilityLabel={`${info.name} key`}
        placeholder={info.placeholder}
        placeholderTextColor={Colors.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
        style={styles.input}
      />
      {error ? <Notice tone="danger" text={error} /> : null}
      <Row>
        <View style={{ flex: 1 }}>
          <Button title="Get a key" kind="secondary" icon="open-outline" onPress={() => WebBrowser.openBrowserAsync(info.keyUrl).catch(() => {})} />
        </View>
        <View style={{ flex: 1 }}>
          <Button title="Save key" disabled={!key.trim()} loading={checking} onPress={save} />
        </View>
      </Row>
    </View>
  );
}

function ModelPicker({ provider, model, onModel }: { provider: Provider; model: string; onModel: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const [models, setModels] = useState<ModelInfo[] | 'loading' | 'failed' | null>(null);

  const listed = PROVIDERS[provider].models;
  const choices = listed.some((m) => m.id === model) ? listed : [...listed, { id: model, name: modelName(model), note: model }];
  const matches = Array.isArray(models) ? models.filter((m) => m.id.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 12) : [];

  const search = (q: string) => {
    setQuery(q);
    if (Array.isArray(models) || models === 'loading') return;
    setModels('loading');
    fetchModels().then(setModels, () => setModels('failed'));
  };

  return (
    <View style={{ gap: Spacing.sm }} accessibilityRole="radiogroup">
      <T variant="label">Model</T>
      {choices.map((m) => {
        const active = m.id === model;
        return (
          <Press
            key={m.id}
            role="radio"
            haptic
            label={`${m.name}. ${m.note}`}
            state={{ checked: active }}
            onPress={() => onModel(m.id)}
            style={[styles.model, active && { borderColor: Colors.accent }]}>
            <View style={[styles.radio, active && { borderColor: Colors.accent }]}>{active && <View style={styles.radioDot} />}</View>
            <View style={{ flex: 1 }}>
              <T variant="body">{m.name}</T>
              <T variant="caption">{m.note}</T>
            </View>
          </Press>
        );
      })}
      {provider === 'openrouter' && (
        <>
          <TextInput
            value={query}
            onChangeText={search}
            accessibilityLabel="Search all OpenRouter models"
            placeholder="Search all models"
            placeholderTextColor={Colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />
          {query.trim().length > 0 &&
            (models === 'loading' ? (
              <T variant="caption">Loading models…</T>
            ) : models === 'failed' ? (
              <Notice tone="danger" text="Couldn’t load the list. Check your connection and type again." />
            ) : matches.length === 0 ? (
              <T variant="caption">No model matches “{query.trim()}”.</T>
            ) : (
              matches.map((m) => (
                <Press
                  key={m.id}
                  onPress={() => {
                    onModel(m.id);
                    setQuery('');
                  }}
                  style={styles.result}>
                  <T variant="body">{m.id}</T>
                  <T variant="caption">{m.promptPrice > 0 ? `$${m.promptPrice.toFixed(2)} per million tokens in` : 'Free'}</T>
                </Press>
              ))
            ))}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  input: {
    minHeight: Touch,
    backgroundColor: Colors.cardRaised,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.outline,
    paddingHorizontal: 14,
    color: Colors.text,
    fontSize: 16,
  },
  model: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 60,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Colors.outline,
    backgroundColor: Colors.cardRaised,
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: Colors.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: Colors.accent },
  result: { minHeight: Touch, justifyContent: 'center' },
});
