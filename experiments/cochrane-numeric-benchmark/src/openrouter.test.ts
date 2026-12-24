import assert from 'node:assert/strict';
import test from 'node:test';
import { apiConcurrency, MODELS, selectedModels } from './config';
import { assertRoute, checkEndpoint, guardCostUsd, routeFetch, routeProvider, selectRoute, type RouteInfo } from './openrouter';

const modelId = 'openrouter/qwen4-35b-a3b';
const apiModel = 'qwen/qwen4-35b-a3b';
const deepId = 'openrouter/deepseek-v4.1-flash';
const deepApi = 'deepseek/deepseek-v4.1-flash-1214';

test('専用の選択だけを許し既存の既定と並列上限を保つ', () => {
  const previous = process.env.BENCH_MODELS;
  try {
    delete process.env.BENCH_MODELS;
    assert.deepEqual(selectedModels().map(m => m.id), ['gemini-3.8-flash', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
    assert.ok(!MODELS.some(m => String(m.id) === modelId));
    assert.throws(() => selectRoute({}));
    assert.throws(() => selectRoute({ BENCH_MODELS: modelId + ',other' }));
    assert.equal(selectRoute({ BENCH_MODELS: modelId }), 'coreweave');
    const env = { BENCH_API_CONCURRENCY: '32' };
    assert.throws(() => apiConcurrency(env));
    assert.equal(apiConcurrency(env, 32), 32);
  } finally {
    if (previous === undefined) delete process.env.BENCH_MODELS;
    else process.env.BENCH_MODELS = previous;
  }
});

test('モデルに対応する提供元だけを選べる', () => {
  for (const [model, other, slugs] of [[modelId, deepId, ['coreweave', 'venice', 'pearl-research', 'modal']],
    [deepId, modelId, ['morph', 'deepinfra']]] as const) {
    for (const slug of slugs) {
      assert.equal(selectRoute({ BENCH_MODELS: model, BENCH_PROVIDER_SLUG: slug }), slug);
      assert.throws(() => selectRoute({ BENCH_MODELS: other, BENCH_PROVIDER_SLUG: slug }));
    }
  }
  assert.throws(() => selectRoute({ BENCH_MODELS: deepId }), /BENCH_PROVIDER_SLUG/);
  assert.throws(() => selectRoute({ BENCH_MODELS: modelId, BENCH_PROVIDER_SLUG: 'other' }));
});

test('提供元ごとの定価で監視費用を計算する', () => {
  for (const [slug, input, output] of [['venice', 0.04, 0.30], ['pearl-research', 0.04, 0.30],
    ['coreweave', 0.06, 0.36], ['modal', 0.06, 0.36], ['morph', 0.069, 0.265], ['deepinfra', 0.098, 0.294]] as const) {
    assert.equal(guardCostUsd(slug, 100, 200), (100 * input + 200 * output) / 1e6);
  }
});

test('DeepSeek の確認と送信には短い日付を使い、応答では正式名も許す', async () => {
  await checkEndpoint('morph', async url => {
    assert.ok(String(url).endsWith(`/models/${deepApi}/endpoints`));
    return Response.json({ data: { endpoints: [{ tag: 'morph/fp8', quantization: 'fp8',
      pricing: { prompt: '0.000000069', completion: '0.000000265' } }] } });
  });
  const p = routeProvider('morph', 'dummy', () => {}, async (_, init) => {
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, deepApi);
    assert.deepEqual(body.provider.only, ['morph/fp8']);
    for (const k of ['temperature', 'reasoning', 'reasoning_effort']) assert.ok(!(k in body));
    return Response.json({ choices: [{ message: { content: '[]' } }] });
  });
  await p.chat([]);
  for (const model of [deepApi, 'deepseek/deepseek-v4.1-flash-20261214'])
    assertRoute('morph', { provider: 'Morph', model });
  assert.throws(() => assertRoute('morph', { provider: 'Morph', model: apiModel }));
});

test('提供元の固定と費用、再試行までの秒数を伝える', async () => {
  const info: RouteInfo = {};
  const p = routeProvider('venice', 'dummy', value => Object.assign(info, value), async (url, init) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, apiModel);
    assert.deepEqual(body.provider, { only: ['venice/fp8'], allow_fallbacks: false, data_collection: 'deny',
      quantizations: ['fp8'], require_parameters: true });
    assert.deepEqual(body.usage, { include: true });
    for (const k of ['temperature', 'max_tokens', 'reasoning_effort']) assert.ok(!(k in body));
    return Response.json({ provider: 'Venice', model: apiModel, choices: [{ message: { content: '[]' } }],
      usage: { cost: 0.01 } }, { headers: { 'Retry-After': '3' } });
  });
  await p.chat([]);
  assert.equal(info.costUsd, 0.01);
  assert.equal(info.retryAfterMs, 3000);
  assertRoute('venice', info);
  assert.throws(() => assertRoute('pearl-research', info));
  assert.throws(() => assertRoute('venice', { ...info, model: 'other' }));
});

test('成功扱いのエラーを HTTP エラーに戻す', async () => {
  for (const [data, status] of [[{ error: { code: 429 } }, 429],
    [{ choices: [{ error: { code: 503 } }] }, 503], [{ choices: [{ finish_reason: 'error' }] }, 502]] as const) {
    const send = routeFetch('venice', () => {}, async () => Response.json(data));
    assert.equal((await send('test', { body: '{}' })).status, status);
  }
});

test('量子化の違い、タグの欠落、割引前の値上げを拒む', async () => {
  const pricing = { prompt: '0.00000002', completion: '0.00000015', discount: 0.5 };
  const entry = { tag: 'venice/fp8', quantization: 'fp8', pricing };
  const check = (change: object) => checkEndpoint('venice', async () =>
    Response.json({ data: { endpoints: [{ ...entry, ...change }] } }));
  await check({});
  for (const change of [{ quantization: 'bf16' }, { quantization: 'int4' }, { tag: '' }, { pricing: { ...pricing, prompt: '0.00000003' } }])
    await assert.rejects(check(change));
});
