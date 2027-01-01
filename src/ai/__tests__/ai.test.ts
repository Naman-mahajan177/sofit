import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { runAgent } from '../agent';
import { AiError, explainAiError } from '../errors';
import { toFunctionDeclarations, toGeminiContents } from '../gemini';
import { keyProblem } from '../providers';
import { dropUnscoredRecovery } from '../text';
import type { ToolDefinition } from '../types';

const mockFetch = jest.fn<(url: string, init?: { body?: string; headers?: Record<string, string> }) => Promise<unknown>>();
jest.mock('expo/fetch', () => ({ fetch: (...a: [string]) => mockFetch(...a) }));
jest.mock('expo-secure-store', () => ({ AFTER_FIRST_UNLOCK: 0 }));

/** A streamed reply, cut into small pieces so events straddle reads. */
function stream(events: unknown[], size = 17) {
  const bytes = new TextEncoder().encode(events.map((e) => `data: ${JSON.stringify(e)}\r\n\r\n`).join(''));
  let at = 0;
  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () => {
          if (at >= bytes.length) return { done: true, value: undefined };
          const value = bytes.slice(at, at + size);
          at += size;
          return { done: false, value };
        },
      }),
    },
  };
}

const failure = (status: number, message: string) => ({ ok: false, status, body: null, text: async () => JSON.stringify({ error: { message } }) });
const sent = (i: number) => JSON.parse(mockFetch.mock.calls[i][1]!.body!);

const tools: ToolDefinition[] = [
  { type: 'function', function: { name: 'get_sleep', description: 'Sleep', parameters: { type: 'object', properties: { from: { type: 'string' } }, required: ['from'] } } },
  { type: 'function', function: { name: 'get_bio_age', description: 'Age', parameters: { type: 'object', properties: {} } } },
];
const ask = (provider: 'gemini' | 'openrouter', runTool = (name: string, args: unknown): unknown => ({ name, args }), maxRounds?: number) =>
  runAgent({
    provider,
    apiKey: 'AQ.key',
    model: 'gemini-3.5-flash-lite',
    messages: [
      { role: 'system', content: 'Coach' },
      { role: 'user', content: 'How did I sleep?' },
    ],
    tools,
    runTool,
    maxRounds,
  });

beforeEach(() => {
  mockFetch.mockReset();
});

describe('Gemini', () => {
  const call = { functionCall: { id: 'c1', name: 'get_sleep', args: { from: '2027-01-01' } }, thoughtSignature: 'SIG' };

  it('sends the key as a header, never in the address', async () => {
    mockFetch.mockResolvedValueOnce(stream([{ candidates: [{ content: { parts: [{ text: 'Fine.' }] }, finishReason: 'STOP' }] }]));
    expect(await ask('gemini')).toBe('Fine.');
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).not.toContain('AQ.key');
    expect(init!.headers!['x-goog-api-key']).toBe('AQ.key');
    expect(sent(0).systemInstruction.parts[0].text).toBe('Coach');
  });

  it('runs tools and returns the model’s own parts with their signatures', async () => {
    const second = { functionCall: { id: 'c2', name: 'get_bio_age' } };
    mockFetch
      .mockResolvedValueOnce(stream([{ candidates: [{ content: { parts: [call] } }] }, { candidates: [{ content: { parts: [second] }, finishReason: 'STOP' }] }]))
      .mockResolvedValueOnce(stream([{ candidates: [{ content: { parts: [{ text: 'hidden', thought: true }, { text: '7 ' }] } }] }, { candidates: [{ content: { parts: [{ text: 'hours.' }] } }] }]));
    expect(await ask('gemini')).toBe('7 hours.');
    const { contents } = sent(1);
    expect(contents).toHaveLength(3);
    expect(contents[1]).toEqual({ role: 'model', parts: [call, second] });
    expect(contents[2].parts).toEqual([
      { functionResponse: { id: 'c1', name: 'get_sleep', response: { result: { name: 'get_sleep', args: { from: '2027-01-01' } } } } },
      { functionResponse: { id: 'c2', name: 'get_bio_age', response: { result: { name: 'get_bio_age', args: {} } } } },
    ]);
  });

  it('makes it answer in words once the tool rounds run out', async () => {
    mockFetch
      .mockResolvedValueOnce(stream([{ candidates: [{ content: { parts: [call] } }] }]))
      .mockResolvedValueOnce(stream([{ candidates: [{ content: { parts: [{ text: 'Done.' }] } }] }]));
    expect(await ask('gemini', undefined, 1)).toBe('Done.');
    expect(sent(0).toolConfig.functionCallingConfig.mode).toBe('AUTO');
    expect(sent(1).toolConfig.functionCallingConfig.mode).toBe('NONE');
  });

  it('leaves out empty parameter lists, which Gemini rejects', () => {
    const [sleep, age] = toFunctionDeclarations(tools);
    expect(sleep.parameters).toBeDefined();
    expect(age).not.toHaveProperty('parameters');
  });

  it('starts with the user and joins neighbours of the same role', () => {
    const { contents } = toGeminiContents([
      { role: 'assistant', content: 'old reply' },
      { role: 'user', content: 'a' },
      { role: 'user', content: 'b' },
    ]);
    expect(contents).toEqual([{ role: 'user', parts: [{ text: 'a' }, { text: 'b' }] }]);
  });
});

describe('OpenRouter', () => {
  it('joins tool calls that arrive in pieces and sends nothing Gemini-specific', async () => {
    mockFetch
      .mockResolvedValueOnce(
        stream([
          { choices: [{ delta: { tool_calls: [{ index: 0, id: 't1', function: { name: 'get_sleep', arguments: '{"from":' } }] } }] },
          { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"2027-01-01"}' } }] } }] },
        ]),
      )
      .mockResolvedValueOnce(stream([{ choices: [{ delta: { content: 'Good.' } }] }]));
    expect(await ask('openrouter')).toBe('Good.');
    const reply = sent(1).messages.slice(-2);
    expect(reply[0].tool_calls[0].function.arguments).toBe('{"from":"2027-01-01"}');
    expect(reply[0]).not.toHaveProperty('parts');
    expect(reply[1]).toEqual({ role: 'tool', tool_call_id: 't1', content: JSON.stringify({ name: 'get_sleep', args: { from: '2027-01-01' } }) });
  });

  it('treats an empty answer as a failure rather than showing a blank reply', async () => {
    mockFetch.mockResolvedValueOnce(stream([{ choices: [{ delta: {} }] }]));
    await expect(ask('openrouter')).rejects.toBeInstanceOf(AiError);
  });
});

describe('error wording', () => {
  const offline = new Error('fetch failed: java.net.ConnectException: Failed to connect to openrouter.ai/104.18.2.115:443');

  it('never shows the raw network error', () => {
    const text = explainAiError(offline, 'OpenRouter');
    expect(text).toMatch(/Couldn’t reach OpenRouter/);
    expect(text).not.toMatch(/java|104\.18/);
  });

  it('tells apart a bad key, no credit, a limit and a retired model', async () => {
    const cases: [number, string, RegExp][] = [
      [400, 'API key not valid. Please pass a valid API key.', /didn’t accept your key/],
      [401, 'User not found.', /didn’t accept your key/],
      [402, 'This request requires more credits', /credit has run out/],
      [429, 'Your prepayment credits are depleted.', /credit has run out/],
      [429, 'Rate limit exceeded', /limit for now/],
      [404, 'No endpoints found', /isn’t available/],
      [503, 'Overloaded', /having trouble/],
    ];
    for (const [status, message, expected] of cases) {
      mockFetch.mockResolvedValueOnce(failure(status, message));
      const error = await ask('gemini').catch((e) => e);
      expect(explainAiError(error, 'Gemini')).toMatch(expected);
    }
  });

  it('catches the usual paste mistakes', () => {
    expect(keyProblem('gemini', 'sk-or-v1-0123456789abcdef')).toMatch(/OpenRouter key/);
    expect(keyProblem('openrouter', 'AQ.Ab0123456789abcdefgh')).toMatch(/sk-or-/);
    expect(keyProblem('gemini', 'AQ.short')).toMatch(/cut off/);
    expect(keyProblem('gemini', ' AQ.Ab0123456789abcdefgh ')).toBeNull();
  });
});

describe('morning brief', () => {
  it('drops a recovery verdict when there is no score', () => {
    const brief = '**Recovery: solid, roughly yellow to green.** HRV 56.5.\n**Last night:** 5 h 32 m.\n1. Recovery looks fine.\nTonight: bed by 11.';
    expect(dropUnscoredRecovery(brief)).toBe('**Last night:** 5 h 32 m.\nTonight: bed by 11.');
  });

  it('keeps the text when nothing else would be left', () => {
    expect(dropUnscoredRecovery('Recovery is calibrating.')).toBe('Recovery is calibrating.');
  });
});
