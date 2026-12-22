import assert from 'node:assert/strict';
import test from 'node:test';
import { createProvider } from '../../../src/lib/llm/providerFactory';
import type { ChatOptions } from '../../../src/lib/llm/LLMProvider';
import { MODELS, selectedModels } from './config';
import { guardCostUsd, listCostUsd, reportCostUsd, safeError } from './cost';
import { providerConfigFor, sentChatOptions, workerKeys } from './runner';

const mistral5 = MODELS.find((model) => model.id === 'mistral5-nano')!;
const qwen4 = MODELS.find((model) => model.id === 'qwen4-35b-a3b')!;

test('Mistral は明示選択のみで既定の 3 モデルを変えない', () => {
  const previous = process.env.BENCH_MODELS;
  try {
    delete process.env.BENCH_MODELS;
    assert.deepEqual(selectedModels().map((model) => model.id), ['gemini-3.8-flash', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
    process.env.BENCH_MODELS = 'mistral5-nano';
    assert.deepEqual(selectedModels(), [mistral5]);
  } finally {
    if (previous === undefined) delete process.env.BENCH_MODELS; else process.env.BENCH_MODELS = previous;
  }
});

test('Mistral は専用の鍵でループバックに接続し、60 分の時間切れにモデル名を含めない', async () => {
  const config = providerConfigFor(mistral5, { MISTRAL5_API_KEY: 'test-key' });
  assert.equal(config.provider, 'openai_compatible');
  assert.equal(config.endpoint, 'http://127.0.0.1:8602/v1/chat/completions');
  assert.equal(config.model, 'mistral5-nano');
  assert.equal(config.apiKey, 'test-key');
  assert.equal('reasoningEffort' in config, false);

  // 通信前に時間切れを再現する。
  const previousTimeout = AbortSignal.timeout;
  try {
    AbortSignal.timeout = (ms) => {
      assert.equal(ms, 3_600_000);
      return AbortSignal.abort();
    };
    await assert.rejects(config.fetch!(config.endpoint!), {
      name: 'TimeoutError', failureKind: 'timeout',
      message: 'ローカル LLM の要求が 3600000 ms で時間切れになりました',
    });
  } finally {
    AbortSignal.timeout = previousTimeout;
  }
});

async function requestBody(model: typeof mistral5 | typeof qwen4) {
  const config = providerConfigFor(model, { [model.keyEnv]: 'test-key' });
  const options: ChatOptions = { temperature: 0, responseSchema: { type: 'array', items: { type: 'object' } } };
  let body: Record<string, unknown> = {};
  config.fetch = async (_input, init) => {
    body = JSON.parse(init?.body as string);
    return new Response(JSON.stringify({ model: model.id, choices: [{ message: { content: '[]' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 2 } }));
  };
  await createProvider(config).chat([{ role: 'user', content: 'Synthetic article.' }], sentChatOptions(model, options));
  const { model: sentModel, ...rest } = body;
  assert.equal(sentModel, model.id);
  return rest;
}

test('Mistral の要求本文は model 以外が Qwen と一致し、生成設定を送らない', async () => {
  const body = await requestBody(mistral5);
  assert.deepEqual(body, await requestBody(qwen4));
  for (const key of ['temperature', 'reasoning_effort', 'max_tokens']) assert.equal(key in body, false);
});

test('Mistral の監視・定価・報告費用はすべて 0', () => {
  assert.equal(guardCostUsd(mistral5.id, 1_000_000, 1_000_000), 0);
  assert.equal(listCostUsd(mistral5.id, 1_000_000, 1_000_000), 0);
  assert.equal(reportCostUsd(mistral5.id, 1_000_000, 1_000_000, 500_000, Date.now()), 0);
});

test('safeError は MISTRAL5_API_KEY の値を伏せる', () => {
  const previous = process.env.MISTRAL5_API_KEY;
  try {
    process.env.MISTRAL5_API_KEY = 'secret-value';
    assert.equal(safeError(new Error('x secret-value y')).includes('secret-value'), false);
  } finally {
    if (previous === undefined) delete process.env.MISTRAL5_API_KEY; else process.env.MISTRAL5_API_KEY = previous;
  }
});

test('Qwen と Mistral は鍵が別なので同時数の合計は指定値の 2 倍になる', () => {
  assert.deepEqual(workerKeys([qwen4, mistral5], 1, 2),
    ['QWEN4_API_KEY', 'QWEN4_API_KEY', 'MISTRAL5_API_KEY', 'MISTRAL5_API_KEY']);
});
