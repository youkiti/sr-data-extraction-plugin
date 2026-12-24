import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir, utimes } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { RUN_LABEL } from './config';
import { readJson, writeJson } from './io';
import { readLedger } from './ledger';
import { providers } from './openrouter';
import type { RuleTask, RunSource } from './rulesData';
import { QUESTIONS } from './rulesQuestionnaire';
import { jobOrder, main } from './rulesRun';

const { modelId } = providers.venice;

test('各研究内で条件を混ぜ、同じ順序を再現する', () => {
  const order = () => jobOrder([1, 2, 3], ['A', 'B', 'C'], 3);
  const jobs = order();
  assert.deepEqual(jobs, order());
  assert.equal(jobs.length, 27);
  const orders = new Set<string>();
  for (let i = 0; i < jobs.length; i += 3) {
    const group = jobs.slice(i, i + 3);
    assert.equal(new Set(group.map(j => j.task)).size, 1);
    const ids = group.map(j => j.condition);
    orders.add(ids.join(''));
    assert.deepEqual(ids.sort(), ['A', 'B', 'C']);
  }
  assert.ok(orders.size > 1);
});

async function fixture(run: (root: string, dir: string) => Promise<void>) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'rules-'));
  const original = process.env;
  // 標準出力への大量の書き込みは、テスト実行器の子プロセス通信に混ざって失敗を起こすことがある。
  const { log, error } = console;
  console.log = console.error = () => {};
  try {
    process.env = { BENCH_RULES_ROOT: root, BENCH_MODELS: modelId, BENCH_PROVIDER_SLUG: 'venice', BENCH_REASK: '1',
      BENCH_FIELDS_PER_REQUEST: '4', BENCH_RULES_REPEATS: '1', BENCH_CONDITIONS: 'B',
      BENCH_COST_LIMIT_USD: '1', BENCH_API_CONCURRENCY: '1', PATH: original.PATH };
    const set = { answers: Object.fromEntries(QUESTIONS.map(q => [q.id, { choice: 'unspecified' }])), exceptions: [] };
    await writeJson(path.join(root, 'rules.json'), { status: 'final', reviews: { demo: { B: set, C: set } } });
    await writeJson(path.join(root, 'tasks', 'one.json'), { review: 'demo', study: 'sample', stem: 'one',
      role: 'score', license: 'cc-by', documents: [{ pmcid: 'doc' }], context: {},
      items: [{ row_id: 'row', fields: ['control_n'], data_type: 'continuous' }],
      gold: { row: { control_n: 'hidden-value' } } });
    await writeJson(path.join(root, 'texts', 'doc.json'), { docId: 'doc', pdfSha256: 'fake', pages: [{ page: 1, text: 'example' }] });
    await run(root, path.join(root, 'runs', RUN_LABEL));
  } finally {
    process.env = original;
    Object.assign(console, { log, error });
    await rm(root, { recursive: true, force: true });
  }
}

function fake(status: number | string = 0, provider = 'Venice', text = '[]') {
  const sent: string[] = [];
  let time = 0;
  const deps: NonNullable<Parameters<typeof main>[0]> = {
    now: () => time, wait: async ms => { time += ms; },
    factory: (slug, __, report) => ({
      async chat(messages, options) {
        sent.push(JSON.stringify({ messages, options }));
        if (status) throw Object.assign(new Error('模擬失敗'), typeof status === 'number' ? { status } : { failureKind: status });
        report({ model: providers[slug].apiModel, provider, costUsd: 0.001 });
        return { text, tokensIn: 100, tokensOut: 50000, cachedTokensIn: null, raw: null };
      },
    }),
  };
  return { sent, deps };
}

test('上限で停止後は聞き直しだけを送り、正解を渡さず、入力変更を拒む', () => fixture(async (root, dir) => {
  const { sent, deps } = fake();
  process.env.BENCH_COST_LIMIT_USD = '0.03';
  assert.equal(await main(deps), 1);
  assert.equal(sent.length, 1);
  process.env.BENCH_COST_LIMIT_USD = '1';
  assert.equal(await main(deps), 0);
  assert.equal(await main(deps), 0);
  assert.equal(sent.length, 2);
  assert.ok(sent.every(s => !s.includes('hidden-value') && !s.includes('"temperature"')));
  assert.equal((await readLedger(path.join(dir, '_ledger.jsonl'))).length, 2);
  await writeJson(path.join(root, 'texts', 'doc.json'), { docId: 'doc', pdfSha256: 'fake', pages: [{ page: 1, text: 'changed' }] });
  await assert.rejects(main(deps), /BENCH_RUN_LABEL/);
}));

test('サーバー障害は八回で未完とし再開時に再試行する', () => fixture(async (_, dir) => {
  const { sent, deps } = fake(503);
  assert.equal(await main(deps), 1);
  assert.equal(sent.length, 8);
  assert.ok(!(await readdir(dir)).includes('B__r1__one.json'));
  assert.equal(await main(fake().deps), 0);
}));

test('提供元の不一致と支払いエラーは全体を止める', () => fixture(async () => {
  await assert.rejects(main(fake(0, 'other').deps), /提供元/);
  const { sent, deps } = fake(402);
  assert.equal(await main(deps), 2);
  assert.equal(sent.length, 1);
}));

test('下書きの採点は拒み、試算では通信も保存もしない', () => fixture(async root => {
  await writeJson(path.join(root, 'rules.json'), { status: 'draft', reviews: {} });
  const { sent, deps } = fake();
  await assert.rejects(main(deps), /確定済み/);
  process.env.BENCH_DRY_RUN = '1';
  process.env.BENCH_CONDITIONS = 'A';
  assert.equal(await main(), 0);
  assert.equal(sent.length, 0);
  assert.ok(!(await readdir(root)).includes('runs'));
}));

test('事前確認は一度だけ行い、通信断では予約全額を台帳に残す', () => fixture(async (_, dir) => {
  process.env.OPENROUTER_API_KEY = 'dummy';
  let checks = 0, calls = 0;
  const result = await main({
    wait: async () => {},
    fetchImpl: async url => {
      if (String(url).endsWith('/endpoints')) {
        checks++;
        return Response.json({ data: { endpoints: [{ tag: 'venice/fp8', quantization: 'fp8',
          pricing: { prompt: '0.00000004', completion: '0.0000003' } }] } });
      }
      calls++;
      throw new Error('通信断');
    },
  });
  assert.equal(result, 1);
  assert.equal(checks, 1);
  assert.equal(calls, 3);
  const entries = await readLedger(path.join(dir, '_ledger.jsonl'));
  assert.equal(entries.length, 3);
  assert.ok(entries.every(e => e.guardCostUsd >= 65536 * 0.30 / 1e6));
}));

test('反復を追加しても既存のジョブは再送しない', () => fixture(async () => {
  const { sent, deps } = fake();
  assert.equal(await main(deps), 0);
  process.env.BENCH_RULES_REPEATS = '3';
  assert.equal(await main(deps), 0);
  assert.equal(sent.length, 6);
}));

const id = 'B__r1__one';
const outcome = async (dir: string, name = id) =>
  (await readJson<{ outcome: string }>(path.join(dir, name + '.json'))).outcome;

test('選択したモデルと提供元の単価を実行記録に反映する', () => fixture(async (_, dir) => {
  const model = 'openrouter/deepseek-v4.1-flash';
  const apiModel = 'deepseek/deepseek-v4.1-flash-1214';
  process.env.BENCH_MODELS = model;
  process.env.BENCH_PROVIDER_SLUG = 'deepinfra';
  assert.equal(await main(fake(0, 'DeepInfra').deps), 0);
  const entries = await readLedger(path.join(dir, '_ledger.jsonl'));
  assert.equal(entries.length, 2);
  for (const entry of entries) {
    assert.equal(entry.model, model);
    assert.ok('apiModel' in entry && entry.apiModel === apiModel);
    assert.equal(entry.guardCostUsd, (100 * 0.098 + 50000 * 0.294) / 1e6);
  }
  const chunk = await readJson<{ model: string; apiModel: string }>(path.join(dir, '_chunks', id + '.c0.json'));
  assert.equal(chunk.model, model);
  assert.equal(chunk.apiModel, apiModel);
  const sources = await readJson<Record<string, RunSource>>(path.join(dir, '_sources.json'));
  assert.equal(sources[id]?.modelId, model);
  assert.equal(sources[id]?.apiModel, apiModel);
  assert.equal(sources[id]?.slug, 'deepinfra');
  process.env.BENCH_PROVIDER_SLUG = 'morph';
  await assert.rejects(main(fake(0, 'Morph').deps), /BENCH_RUN_LABEL/);
}));

test('形式不正の応答は形式エラーとして記録する', () => fixture(async (_, dir) => {
  assert.equal(await main(fake(0, 'Venice', '{}').deps), 0);
  assert.equal(await outcome(dir), 'format_error');
}));

test('サーバー障害は再開を含めて24回で確定し、混雑は数えない', () => fixture(async (_, dir) => {
  const busy = fake(429), server = fake(503);
  for (let i = 0; i < 3; i++) assert.equal(await main(busy.deps), 1);
  assert.equal(busy.sent.length, 24);
  assert.ok(!(await readdir(dir)).includes(id + '.json'));
  for (const code of [1, 1, 0]) assert.equal(await main(server.deps), code);
  assert.equal(server.sent.length, 24);
  assert.equal(await outcome(dir), 'request_failed');
  assert.equal(await outcome(dir, '_chunks/' + id + '.c0'), 'request_failed');
}));

test('成功前の400は設定エラーとして停止し、成功後の400は確定して再送しない', () => fixture(async (_, dir) => {
  const { sent, deps } = fake(400);
  assert.equal(await main(deps), 1);
  assert.ok(!(await readdir(dir)).includes('_chunks'));
  assert.equal(await main(fake().deps), 0);
  process.env.BENCH_RULES_REPEATS = '2';
  assert.equal(await main(deps), 0);
  assert.equal(await outcome(dir, 'B__r2__one'), 'request_failed');
  assert.equal(await main(deps), 0);
  assert.equal(sent.length, 2);
  const sources = await readJson<Record<string, RunSource>>(path.join(dir, '_sources.json'));
  assert.deepEqual(Object.keys(sources).sort(), [id, 'B__r2__one']);
  assert.ok(sources[id]!.rulesHash && sources[id]!.files['texts/doc.json'] && sources[id]!.files['tasks/one.json']);
  assert.equal(sources[id]!.modelId, modelId);
}));

test('聞き直しの確定失敗は保存して初回の結果を残す', () => fixture(async (_, dir) => {
  process.env.BENCH_COST_LIMIT_USD = '0.03';
  assert.equal(await main(fake().deps), 1);
  process.env.BENCH_COST_LIMIT_USD = '1';
  assert.equal(await main(fake('content_filter').deps), 0);
  assert.equal(await outcome(dir, '_chunks/' + id + '.c1'), 'request_failed');
  assert.equal(await outcome(dir), 'ok');
}));

test('出力上限は3回で確定し、残りの初回依頼を送らず、集約前に止まっても再送しない', () => fixture(async (root, dir) => {
  process.env.BENCH_FIELDS_PER_REQUEST = '1';
  const file = path.join(root, 'tasks', 'one.json');
  const task = await readJson<RuleTask>(file);
  task.items.push({ ...task.items[0]!, row_id: 'second' });
  task.gold.second = task.gold.row!;
  await writeJson(file, task);
  const { sent, deps } = fake('output_limit');
  assert.equal(await main(deps), 0);
  assert.equal(await outcome(dir), 'request_failed');
  await rm(path.join(dir, id + '.json'));
  process.env.BENCH_DRY_RUN = '1';
  const logs: string[] = [];
  console.log = line => logs.push(String(line));
  assert.equal(await main(deps), 0);
  assert.ok(logs.includes('初回依頼 0、追加最大 0'));
  delete process.env.BENCH_DRY_RUN;
  assert.equal(await main(deps), 0);
  assert.equal(await outcome(dir), 'request_failed');
  assert.equal(sent.length, 3);
}));

test('試算では初回と聞き直し込みの入力と費用を分ける', () => fixture(async () => {
  process.env.BENCH_DRY_RUN = '1';
  const logs: string[] = [];
  console.log = line => logs.push(String(line));
  assert.equal(await main(), 0);
  const inputs = logs.filter(s => s.includes('推定費用')).map(s => Number(s.match(/推定入力 (\d+)/)?.[1]));
  assert.equal(inputs.length, 2);
  assert.ok(inputs[0]! > 0);
  assert.equal(inputs[1], 2 * inputs[0]!);
}));

test('新しいロックを拒み、古いロックを引き継ぎ、正常時も例外時も解除する', () => fixture(async root => {
  const dir = path.join(root, 'runs'), file = path.join(dir, '_running.lock');
  await writeJson(file, {});
  const { deps } = fake();
  await assert.rejects(main(deps), /進行中/);
  await utimes(file, 0, 0);
  assert.equal(await main(deps), 0);
  assert.ok(!(await readdir(dir)).includes('_running.lock'));
  process.env.BENCH_RULES_REPEATS = '2';
  await assert.rejects(main(fake(0, 'other').deps), /提供元/);
  assert.ok(!(await readdir(dir)).includes('_running.lock'));
}));
