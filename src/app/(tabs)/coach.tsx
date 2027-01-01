import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { runAgent } from '@/ai/agent';
import { explainAiError } from '@/ai/errors';
import { coachSystemPrompt } from '@/ai/prompts';
import { type Ai, getAi, modelName, PROVIDERS } from '@/ai/providers';
import { runTool, TOOL_DEFINITIONS } from '@/ai/tools';
import type { ChatMessage } from '@/ai/types';
import { Markdown } from '@/components/markdown';
import { Press } from '@/components/press';
import { Button, Chip, IconButton, Notice, Row, Screen, T } from '@/components/ui';
import { Colors, Radius, Spacing } from '@/constants/theme';
import { addChatMessage, type ChatRow, clearChat, getChatHistory, getScore } from '@/db/repo';
import { today } from '@/lib/date';
import { useData } from '@/lib/hooks';
import { useAppStore } from '@/store/settings';

const SUGGESTIONS = [
  'Why is my recovery what it is today?',
  'How should I train today?',
  'Compare this week to last week',
  'How can I get more deep sleep?',
  'Does anything in my data look unusual?',
];

const TOOL_LABELS: Record<string, string> = {
  get_daily_metrics: 'Reading daily metrics',
  get_sleep: 'Checking sleep',
  get_workouts: 'Looking at workouts',
  get_heart_rate_day: 'Scanning heart rate',
  get_bio_age: 'Computing Cirrus Age',
  get_alerts_and_device: 'Checking alerts',
};

type UiMessage = { id: string; role: 'user' | 'assistant'; content: string; /** Set when this question got no answer. */ failed?: { text: string; question: string } };

export default function CoachScreen() {
  const insets = useSafeAreaInsets();
  const scored = useData(() => getScore(today())?.recovery != null);
  const params = useLocalSearchParams<{ q?: string }>();
  const profile = useAppStore((s) => s.profile)!;
  const settings = useAppStore((s) => s.settings);
  const service = PROVIDERS[settings.aiProvider].name;
  const [ai, setAi] = useState<Ai | null | undefined>(undefined);
  const [messages, setMessages] = useState<UiMessage[]>(() =>
    getChatHistory().map((m: ChatRow) => ({ id: String(m.id), role: m.role, content: m.content })),
  );
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const list = useRef<FlatList<UiMessage>>(null);
  const abort = useRef<AbortController | null>(null);
  const handledQuery = useRef<string | null>(null);

  // Re-read on focus so a key added in Settings takes effect without a restart.
  useFocusEffect(
    useCallback(() => {
      getAi(settings).then(setAi);
    }, [settings]),
  );

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || busy || !ai) return;
    setInput('');
    const history: ChatMessage[] = messages.filter((m) => !m.failed && m.content).slice(-12).map((m) => ({ role: m.role, content: m.content }));
    const userMsg: UiMessage = { id: `u${Date.now()}`, role: 'user', content: question };
    const replyId = `a${Date.now()}`;
    // A retry replaces the attempt that failed.
    setMessages((m) => {
      const kept = m[m.length - 1]?.failed?.question === question ? m.slice(0, -2) : m;
      return [...kept, userMsg, { id: replyId, role: 'assistant', content: '' }];
    });
    setBusy(true);
    setStatus('Thinking');
    abort.current = new AbortController();

    let streamed = '';
    try {
      const answer = await runAgent({
        ...ai,
        messages: [{ role: 'system', content: coachSystemPrompt(profile) }, ...history, { role: 'user', content: question }],
        tools: TOOL_DEFINITIONS,
        runTool: (name, args) => runTool(name, args, profile),
        onToolCall: (name) => {
          streamed = '';
          setStatus(TOOL_LABELS[name] ?? 'Working');
        },
        onText: (delta) => {
          streamed += delta;
          setStatus(null);
          setMessages((m) => m.map((x) => (x.id === replyId ? { ...x, content: streamed } : x)));
        },
        signal: abort.current.signal,
      });
      setMessages((m) => m.map((x) => (x.id === replyId ? { ...x, content: answer } : x)));
      // Stored as a pair, so a failed question doesn't come back later without its answer.
      addChatMessage('user', question);
      addChatMessage('assistant', answer);
    } catch (e) {
      const text = (e as Error).name === 'AbortError' ? 'Stopped.' : explainAiError(e, service);
      setMessages((m) => m.map((x) => (x.id === replyId ? { ...x, content: streamed, failed: { text, question } } : x)));
    } finally {
      setBusy(false);
      setStatus(null);
      abort.current = null;
    }
  };

  // A question handed over from another screen (e.g. the Age tab).
  useEffect(() => {
    if (params.q && ai && handledQuery.current !== params.q) {
      handledQuery.current = params.q;
      send(params.q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.q, ai]);

  if (ai === undefined) return <Screen scroll={false}>{null}</Screen>;

  if (!ai) {
    return (
      <Screen>
        <T variant="title">Coach</T>
        <T variant="body" color={Colors.textSecondary}>
          Ask why you slept badly or how hard to train, and get an answer from your own numbers. It needs an AI key from {service}, which you
          add once in Settings.
        </T>
        <Button title="Set up AI" onPress={() => router.push('/settings')} />
      </Screen>
    );
  }

  return (
    <Screen scroll={false}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={0}>
        <Row style={{ justifyContent: 'space-between', paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm }}>
          <View>
            <T variant="title">Coach</T>
            <T variant="caption" numberOfLines={1}>
              {modelName(ai.model)}
            </T>
          </View>
          {messages.length > 0 && (
            <IconButton
              icon="trash-outline"
              size={18}
              label="Delete this chat"
              disabled={busy}
              onPress={() =>
                Alert.alert('Delete this chat?', 'Your questions and the answers are removed from this phone.', [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Delete',
                    style: 'destructive',
                    onPress: () => {
                      clearChat();
                      setMessages([]);
                    },
                  },
                ])
              }
            />
          )}
        </Row>
        <FlatList
          ref={list}
          data={messages}
          keyExtractor={(m) => m.id}
          contentContainerStyle={{ padding: Spacing.md, gap: Spacing.md, flexGrow: 1 }}
          onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
          ListEmptyComponent={
            <View style={{ flex: 1, justifyContent: 'center', gap: Spacing.md }}>
              <Ionicons name="sparkles" size={28} color={Colors.accent} />
              <T variant="heading">Ask about your sleep, strain or recovery</T>
              <T variant="caption">The coach looks up your own numbers before it answers.</T>
            </View>
          }
          renderItem={({ item, index }) =>
            item.role === 'user' ? (
              <View style={styles.userBubble}>
                <T variant="body">{item.content}</T>
              </View>
            ) : (
              <View style={styles.assistant}>
                {item.content ? <Markdown text={item.content} /> : null}
                {item.failed ? (
                  <Notice
                    tone={item.failed.text === 'Stopped.' ? 'quiet' : 'danger'}
                    icon={item.failed.text === 'Stopped.' ? 'stop-circle-outline' : undefined}
                    text={item.failed.text}
                    action={
                      index === messages.length - 1 ? (
                        <Button title="Ask again" kind="secondary" icon="refresh" disabled={busy} onPress={() => send(item.failed!.question)} />
                      ) : null
                    }
                  />
                ) : !item.content && index === messages.length - 1 && status ? (
                  <Row style={{ minHeight: 24 }} gap={10}>
                    <ActivityIndicator size="small" color={Colors.accent} />
                    <T variant="caption">{status}…</T>
                  </Row>
                ) : null}
              </View>
            )
          }
        />
        {messages.length === 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={{ flexGrow: 0 }}
            contentContainerStyle={{ alignItems: 'center', gap: 8, paddingHorizontal: Spacing.md, paddingBottom: Spacing.sm }}>
            {(scored ? SUGGESTIONS : ['How did I sleep last night?', ...SUGGESTIONS.slice(1)]).map((s) => (
              <Chip key={s} label={s} onPress={() => send(s)} />
            ))}
          </ScrollView>
        )}
        <View style={[styles.inputBar, { paddingBottom: Platform.OS === 'ios' ? insets.bottom + 56 : Spacing.sm }]}>
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="Ask your coach"
            accessibilityLabel="Your question"
            placeholderTextColor={Colors.textMuted}
            style={styles.input}
            multiline
            onSubmitEditing={() => send(input)}
          />
          <Press
            label={busy ? 'Stop' : 'Send'}
            disabled={!busy && !input.trim()}
            onPress={() => (busy ? abort.current?.abort() : send(input))}
            style={[styles.send, { backgroundColor: busy || input.trim() ? Colors.text : Colors.cardRaised }]}>
            <Ionicons name={busy ? 'stop' : 'arrow-up'} size={18} color={busy || input.trim() ? Colors.background : Colors.textMuted} />
          </Press>
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  userBubble: {
    alignSelf: 'flex-end',
    maxWidth: '85%',
    backgroundColor: Colors.cardRaised,
    borderRadius: Radius.lg,
    borderBottomRightRadius: 4,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  assistant: { alignSelf: 'stretch', paddingRight: Spacing.md },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: Colors.border,
  },
  input: {
    flex: 1,
    maxHeight: 120,
    minHeight: 48,
    backgroundColor: Colors.card,
    borderRadius: 24,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    color: Colors.text,
    fontSize: 16,
  },
  send: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
});
