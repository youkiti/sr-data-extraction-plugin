import assert from 'node:assert/strict';
import test from 'node:test';
import { servedProvider, withRouting } from './openRouterRouting';

const url = 'https://openrouter.ai/api/v1/chat/completions';

test('OpenRouter だけ提供元を固定し、既存の指定も置き換える', async () => {
  const calls: (RequestInit | undefined)[] = [];
  const send = withRouting(async (_, init) => { calls.push(init); return new Response(); });
  const init = { body: '{"provider":{},"model":"test"}' };
  await send(url, init);
  assert.deepEqual(JSON.parse(String(calls[0]?.body)), { model: 'test', provider: {
    only: ['coreweave', 'modal', 'morph', 'primeintellect'], quantizations: ['fp8', 'bf16'],
    zdr: true, data_collection: 'deny', require_parameters: true, sort: 'throughput',
  } });
  await send('https://example.invalid', init);
  assert.equal(calls[1], init);
  assert.equal(servedProvider({ provider: 'test' }), 'test');
  assert.equal(servedProvider({ provider: 1 }), null);
});

test('本文を読めなければ送らない', async () => {
  let calls = 0;
  const send = withRouting(async () => { calls++; return new Response(); });
  for (const body of [undefined, new Blob(), '{', 'null', '[]', '1']) {
    await assert.rejects(send(new URL(url), { body }));
  }
  assert.equal(calls, 0);
});
