import assert from 'node:assert/strict';
import test from 'node:test';
import { apiConcurrency, MODELS, selectedModels } from './config';
import { apiModel, assertRoute, checkEndpoint, modelId, routeFetch, routeProvider, selectRoute, type RouteInfo } from './openrouter';

test('専用の選択だけを許し既存の既定と並列上限を保つ', () => {
  const previous = process.env.BENCH_MODELS;
  try {
    delete process.env.BENCH_MODELS;
    assert.deepEqual(selectedModels().map(m => m.id), ['gemini-3.8-flash', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
    assert.ok(!MODELS.some(m => String(m.id) === modelId));
    assert.throws(() => selectRoute({}));
    assert.throws(() => selectRoute({ BENCH_MODELS: modelId + ',other' }));
    assert.equal(selectRoute({ BENCH_MODELS: modelId }), 'venice');
    const env = { BENCH_API_CONCURRENCY: '32' };
    assert.throws(() => apiConcurrency(env));
    assert.equal(apiConcurrency(env, 32), 32);
  } finally {
    if (previous === undefined) delete process.env.BENCH_MODELS;
    else process.env.BENCH_MODELS = previous;
  }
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
