import assert from 'node:assert/strict';
import test from 'node:test';
import { createProvider } from '../../../src/lib/llm/providerFactory';
import type { ChatOptions } from '../../../src/lib/llm/LLMProvider';
import { MODELS, selectedModels } from './config';
import { guardCostUsd, listCostUsd, reportCostUsd, safeError } from './cost';
import { providerConfigFor, sentChatOptions, timeoutFetch, timeoutFetchFor, workerKeys } from './runner';

const qwen4 = MODELS.find((model) => model.id === 'qwen4-35b-a3b')!;
const gemini = MODELS.find((model) => model.id === 'gemini-3.8-flash')!;
const chatOptions: ChatOptions = { temperature: 0, responseSchema: { type: 'array', items: { type: 'object' } } };

test('Qwen は明示選択のみで既定の 3 モデルを変えない', () => {
  const previous = process.env.BENCH_MODELS;
  try {
    delete process.env.BENCH_MODELS;
    assert.deepEqual(selectedModels().map((model) => model.id), ['gemini-3.8-flash', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
    process.env.BENCH_MODELS = 'qwen4-35b-a3b';
    assert.deepEqual(selectedModels(), [qwen4]);
    process.env.BENCH_MODELS = 'gemini-3.8-flash,qwen4-35b-a3b';
    assert.deepEqual(selectedModels(), [gemini, qwen4]);
  } finally {
    if (previous === undefined) delete process.env.BENCH_MODELS; else process.env.BENCH_MODELS = previous;
  }
});

test('Qwen の接続先はループバック固定で reasoning effort を設定しない', () => {
  const config = providerConfigFor(qwen4, { QWEN4_API_KEY: 'test-key' });
  assert.equal(config.provider, 'openai_compatible');
  assert.equal(config.endpoint, 'http://127.0.0.1:8602/v1/chat/completions');
  assert.equal(new URL(config.endpoint!).hostname, '127.0.0.1');
  assert.equal(config.model, 'qwen4-35b-a3b'); assert.equal(config.apiKey, 'test-key');
  assert.equal('reasoningEffort' in config, false);
  const existing = providerConfigFor(gemini, { GEMINI_API_KEY: 'test-key' });
  assert.deepEqual(Object.keys(existing), ['apiKey', 'model', 'fetch']);
  assert.deepEqual(existing, { apiKey: 'test-key', model: 'gemini-3.8-flash', fetch: timeoutFetch });
  assert.equal(existing.fetch, timeoutFetch);
});

test('Qwen の要求は Bearer 認証とスキーマを送り temperature・reasoning_effort・max_tokens を送らない', async () => {
  const requests: { input: Parameters<typeof fetch>[0]; init: RequestInit | undefined }[] = [];
  const config = providerConfigFor(qwen4, { QWEN4_API_KEY: 'test-key' });
  config.fetch = async (input, init) => {
    requests.push({ input, init });
    return new Response(JSON.stringify({ model: qwen4.id, choices: [{ message: { content: '[]' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 2 } }), { status: 200 });
  };
  const response = await createProvider(config).chat([{ role: 'user', content: 'Synthetic article.' }], sentChatOptions(qwen4, chatOptions));
  assert.equal(requests.length, 1);
  const request = requests[0]!;
  assert.equal(request.input, 'http://127.0.0.1:8602/v1/chat/completions');
  assert.equal(new Headers(request.init?.headers).get('Authorization'), 'Bearer test-key');
  const body = JSON.parse(request.init?.body as string) as Record<string, unknown>;
  assert.equal(body.model, 'qwen4-35b-a3b');
  for (const key of ['temperature', 'reasoning_effort', 'max_tokens']) assert.equal(key in body, false);
  assert.deepEqual(body.response_format, { type: 'json_schema', json_schema: { name: 'response', strict: true, schema: chatOptions.responseSchema } });
  assert.equal(response.text, '[]'); assert.equal(response.tokensIn, 10); assert.equal(response.tokensOut, 2);
  assert.equal(response.cachedTokensIn, 0);
});

test('Qwen は 60 分、既存モデルは 10 分で、指定時間に signal が中断する', async () => {
  const previousFetch = globalThis.fetch;
  const previousTimeout = AbortSignal.timeout;
  const times: number[] = [];
  let guard: ReturnType<typeof setTimeout> | undefined;
  try {
    AbortSignal.timeout = (ms) => { times.push(ms); return previousTimeout(ms); };
    globalThis.fetch = async () => new Response('{}');
    assert.equal(qwen4.requestTimeoutMs, 3_600_000);
    await providerConfigFor(qwen4, { QWEN4_API_KEY: 'test-key' }).fetch!('http://127.0.0.1/');
    await providerConfigFor(gemini, { GEMINI_API_KEY: 'test-key' }).fetch!('http://127.0.0.1/');
    let signal: AbortSignal | null | undefined;
    globalThis.fetch = (_input, init) => new Promise<Response>((_resolve, reject) => {
      signal = init?.signal;
      assert.ok(signal);
      signal.addEventListener('abort', () => reject(signal!.reason), { once: true });
      // AbortSignal.timeout のタイマーはイベントループを維持しないため、失敗時の上限も兼ねて待機を保つ。
      guard = setTimeout(() => reject(new Error('signal が中断しませんでした')), 1000);
    });
    await assert.rejects(timeoutFetchFor(20)('http://127.0.0.1/'), { name: 'TimeoutError' });
    assert.equal(signal?.aborted, true);
    assert.deepEqual(times, [3_600_000, 600_000, 20]);
  } finally {
    clearTimeout(guard);
    globalThis.fetch = previousFetch; AbortSignal.timeout = previousTimeout;
  }
});

test('Qwen は監視・定価・報告費用がすべて 0', () => {
  assert.equal(guardCostUsd(qwen4.id, 1_000_000, 1_000_000), 0);
  assert.equal(listCostUsd(qwen4.id, 1_000_000, 1_000_000), 0);
  assert.equal(reportCostUsd(qwen4.id, 1_000_000, 1_000_000, 500_000, Date.now()), 0);
});

test('Qwen の worker は codex の同時数にかかわらず鍵ごとに 1 本', () => {
  const models = MODELS.filter((model) => [qwen4.id, gemini.id, 'claude-sonnet-5-5', 'claude-haiku-5-5'].includes(model.id));
  const keys = workerKeys(models, 1);
  assert.equal(keys.filter((key) => key === 'QWEN4_API_KEY').length, 1);
  assert.deepEqual(keys, ['GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'QWEN4_API_KEY']);
  assert.deepEqual(workerKeys([qwen4], 4), ['QWEN4_API_KEY']);
});

test('送信設定は Qwen の temperature だけ除き、既存モデルでは同じ参照を返す', () => {
  const sent = sentChatOptions(qwen4, chatOptions);
  assert.notEqual(sent, chatOptions); assert.equal('temperature' in sent, false);
  assert.deepEqual(sent, { responseSchema: chatOptions.responseSchema });
  assert.equal(sent.responseSchema, chatOptions.responseSchema);
  assert.equal(chatOptions.temperature, 0);
  assert.equal(sentChatOptions(gemini, chatOptions), chatOptions);
});

test('QWEN4_API_KEY は既定の秘密の選択に含まれ、例外の値を伏せる', () => {
  assert.equal(safeError(new Error('x secret-value y'), ['secret-value']).includes('secret-value'), false);
  assert.match(qwen4.keyEnv, /API_KEY|TOKEN|SECRET/);
  const previous = process.env.QWEN4_API_KEY;
  try {
    process.env.QWEN4_API_KEY = 'secret-value';
    assert.equal(safeError(new Error('x secret-value y')).includes('secret-value'), false);
  } finally {
    if (previous === undefined) delete process.env.QWEN4_API_KEY; else process.env.QWEN4_API_KEY = previous;
  }
});
