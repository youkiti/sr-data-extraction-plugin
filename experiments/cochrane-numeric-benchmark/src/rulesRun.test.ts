import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { RUN_LABEL } from './config';
import { writeJson } from './io';
import { readLedger } from './ledger';
import { apiModel, modelId } from './openrouter';
import { QUESTIONS } from './rulesQuestionnaire';
import { jobOrder, main } from './rulesRun';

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
    process.env = { BENCH_RULES_ROOT: root, BENCH_MODELS: modelId, BENCH_REASK: '1',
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

function fake(status = 0, provider = 'Venice') {
  const sent: string[] = [];
  let time = 0;
  const deps: NonNullable<Parameters<typeof main>[0]> = {
    now: () => time, wait: async ms => { time += ms; },
    factory: (_, __, report) => ({
      async chat(messages, options) {
        sent.push(JSON.stringify({ messages, options }));
        if (status) throw Object.assign(new Error('模擬失敗'), { status });
        report({ model: apiModel, provider, costUsd: 0.001 });
        return { text: '[]', tokensIn: 100, tokensOut: 50000, cachedTokensIn: null, raw: null };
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
