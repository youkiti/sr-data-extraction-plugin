import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { estimateCostUsd } from '../../../src/lib/llm/pricing';
import { FALLBACK_PRICING } from './config';
import {
  appendLedger,
  assertPricingAvailable,
  attemptCount,
  billedCostUsd,
  extractBilledTokensOut,
  failedCostUsd,
  extractThoughtsTokens,
  readLedger,
  redactSecret,
  totalCostUsd,
  recalculateRunCost,
  recalculateLedger,
  readLedgerRuns,
  isCostLimitReached,
  type RecordedCostRun,
  type LedgerEntry,
} from './costGuard';

// 費用計算を確かめるためのトークン使用量:
// promptTokenCount 28322 / candidatesTokenCount 10947 / thoughtsTokenCount 17035。
// 記録された costUsd 0.141006 は candidates 分だけの計算で、thoughtsTokenCount 分の課金を数えていない
// （当時の tokensOut は candidatesTokenCount のみ）。
const SAMPLE_TOKENS_IN = 28322;
const SAMPLE_TOKENS_OUT = 10947;
const SAMPLE_THOUGHTS = 17035;

test('課金出力: Gemini を優先し、欠けた候補・思考は 0 とする', () => {
  assert.equal(extractBilledTokensOut({ usageMetadata: {}, usage: { output_tokens: 2000 } }), 0);
  assert.equal(extractBilledTokensOut({ usageMetadata: { thoughtsTokenCount: 25 } }), 25);
});

test('課金出力: Anthropic の使用量が無い・出力が有限の数でない場合は不明', () => {
  for (const rawResponse of [null, {}, { usage: null }, { usage: [] }, { usage: {} },
    { usage: { output_tokens: '2000' } }, { usage: { output_tokens: NaN } },
    { usage: { output_tokens: Infinity } }]) {
    assert.equal(extractBilledTokensOut(rawResponse), null);
    const result = billedCostUsd({ model: 'claude-sonnet-5-5', tokensIn: 1000,
      cachedTokensIn: 0, rawResponse });
    assert.equal(result.billedTokensOut, null);
    assert.equal(result.costUsd, null);
  }
  assert.equal(extractBilledTokensOut({ usage: { output_tokens: 0 } }), 0);
});

test('費用計算: Sonnet の思考込み出力を補助単価で数える', () => {
  // 本番の単価表に依存しないよう、本番側を空にして補助単価の経路だけを確かめる
  const input = { model: 'claude-sonnet-5-5', tokensIn: 1000, cachedTokensIn: 0,
    rawResponse: { usage: { input_tokens: 1000, output_tokens: 2000 } } };
  const result = billedCostUsd(input,
    { production: {}, fallback: FALLBACK_PRICING, estimate: estimateCostUsd });
  assert.equal(result.billedTokensOut, 2000);
  assert.equal(result.costSource, 'bench_fallback');
  assert.ok(Math.abs(result.costUsd! - 0.022) < 1e-12);
  // 実際の単価表（本番に claude-sonnet-5-5 が入った後は本番の単価）でも同じ額になる
  assert.ok(Math.abs(billedCostUsd(input).costUsd! - 0.022) < 1e-12);
});

test('費用計算: Sonnet の総入力にはキャッシュ割引を見込まない', () => {
  const result = billedCostUsd({ model: 'claude-sonnet-5-5', tokensIn: 1000, cachedTokensIn: 500,
    rawResponse: { usage: { input_tokens: 300, cache_read_input_tokens: 500,
      cache_creation_input_tokens: 200, output_tokens: 2000 } } });
  assert.ok(Math.abs(result.costUsd! - 0.022) < 1e-12);
});

test('単価の確認: Gemini と Sonnet の組み合わせを受け入れる', () => {
  assert.doesNotThrow(() => assertPricingAvailable(['gemini-3.8-flash', 'claude-sonnet-5-5']));
});

test('失敗費用: Sonnet の思考込み使用量を実測として数える', () => {
  const result = failedCostUsd('claude-sonnet-5-5',
    { usage: { tokensIn: 1000, tokensOut: 2000, cachedTokensIn: 0 } }, 4000, 32768);
  assert.equal(result.costBasis, 'measured_failure');
  assert.equal(result.billedTokensOut, 2000);
  assert.ok(Math.abs(result.costUsd! - 0.022) < 1e-12);
});

test('billedCostUsd: 思考トークン込みの課金対象出力で、本番 estimateCostUsd と同じ式になる', () => {
  const expected = estimateCostUsd(
    'gemini-3.5-flash',
    SAMPLE_TOKENS_IN,
    SAMPLE_TOKENS_OUT + SAMPLE_THOUGHTS,
    null,
  );
  const result = billedCostUsd({
    model: 'gemini-3.5-flash',
    tokensIn: SAMPLE_TOKENS_IN,
    ...{ tokensOut: SAMPLE_TOKENS_OUT, thoughtsTokens: SAMPLE_THOUGHTS },
    rawResponse: { usageMetadata: { candidatesTokenCount: SAMPLE_TOKENS_OUT, thoughtsTokenCount: SAMPLE_THOUGHTS } },
    cachedTokensIn: null,
  });
  assert.equal(result.costSource, 'production_pricing');
  assert.equal(result.costUsd, expected);
  // candidates 分だけで計算した旧値（0.141006 付近）より必ず高くなる（思考トークン分が乗る）
  const candidatesOnly = estimateCostUsd('gemini-3.5-flash', SAMPLE_TOKENS_IN, SAMPLE_TOKENS_OUT, null);
  assert.ok((result.costUsd ?? 0) > (candidatesOnly ?? 0));
});

test('billedCostUsd: 応答が無い試行の costUsd は null', () => {
  const result = billedCostUsd({
    model: 'gemini-3.5-flash',
    tokensIn: null,
    rawResponse: null,
    cachedTokensIn: null,
  });
  assert.equal(result.costUsd, null);
});

test('billedCostUsd: キャッシュ分の割引が本番 estimateCostUsd 経由で効く', () => {
  const withoutCache = billedCostUsd({
    model: 'gemini-3.5-flash',
    tokensIn: 100_000,
    rawResponse: { usageMetadata: { candidatesTokenCount: 1_000 } },
    cachedTokensIn: 0,
  });
  const withCache = billedCostUsd({
    model: 'gemini-3.5-flash',
    tokensIn: 100_000,
    rawResponse: { usageMetadata: { candidatesTokenCount: 1_000 } },
    cachedTokensIn: 50_000,
  });
  const expectedWithCache = estimateCostUsd('gemini-3.5-flash', 100_000, 1_000, 50_000);
  assert.equal(withCache.costUsd, expectedWithCache);
  assert.ok((withCache.costUsd ?? 0) < (withoutCache.costUsd ?? 0));
});

test('billedCostUsd: 本番単価表に無いモデルは FALLBACK_PRICING を使い costSource が変わる', () => {
  const fallback = FALLBACK_PRICING['gemini-3.8-flash'];
  assert.ok(fallback !== undefined, 'テスト前提: config.FALLBACK_PRICING に gemini-3.8-flash がある');
  const tokensIn = 10_000;
  const tokensOut = 2_000;
  const thoughtsTokens = 500;
  // 本番表を空の fixture に差し替え、モデル追加に左右されず fallback 分岐を通す。
  const result = billedCostUsd({
    model: 'gemini-3.8-flash', tokensIn, cachedTokensIn: null,
    rawResponse: { usageMetadata: { candidatesTokenCount: tokensOut, thoughtsTokenCount: thoughtsTokens } },
  }, { production: {}, fallback: FALLBACK_PRICING, estimate: estimateCostUsd });
  const expected =
    (tokensIn / 1_000_000) * fallback.inputPerMillion + ((tokensOut + thoughtsTokens) / 1_000_000) * fallback.outputPerMillion;
  assert.equal(result.costSource, 'bench_fallback');
  assert.equal(result.costUsd, expected);
});

test('assertPricingAvailable: どちらの表にも無いモデルは throw する', () => {
  assert.throws(() => assertPricingAvailable(['no-such-model-xyz']));
  assert.doesNotThrow(() => assertPricingAvailable(['gemini-3.5-flash', 'gemini-3.8-flash']));
});

test('extractThoughtsTokens: usageMetadata.thoughtsTokenCount を取り出す。無ければ null', () => {
  assert.equal(extractThoughtsTokens({ usageMetadata: { thoughtsTokenCount: 17035 } }), 17035);
  assert.equal(extractThoughtsTokens({ usageMetadata: {} }), null);
  assert.equal(extractThoughtsTokens({}), null);
  assert.equal(extractThoughtsTokens(null), null);
  assert.equal(extractThoughtsTokens('not an object'), null);
  assert.equal(extractThoughtsTokens({ usageMetadata: { thoughtsTokenCount: 'x' } }), null);
});

test('redactSecret: 生のキーと URL エンコードされたキーの両方を置換する', () => {
  const secret = 'AIzaSy+Test/Key=1';
  const encoded = encodeURIComponent(secret);
  const raw = `fetch failed: https://example.com/x?key=${secret} and also ${encoded}`;
  const result = redactSecret(raw, secret);
  assert.ok(!result.includes(secret));
  assert.ok(!result.includes(encoded));
  assert.ok(result.includes('[REDACTED]'));
  // 空文字の secret では何もしない
  assert.equal(redactSecret('unchanged', ''), 'unchanged');
});

test('レジャ: append → read の往復と attemptCount / totalCostUsd', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'costguard-ledger-'));
  const ledgerPath = path.join(dir, 'ledger.jsonl');
  try {
    const entry = (overrides: Partial<LedgerEntry>): LedgerEntry => ({
      runId: 'model__text_only__pdf__r1',
      attemptAt: new Date().toISOString(),
      model: 'gemini-3.5-flash',
      pdfId: 'pdf',
      repeat: 1,
      outcome: 'ok',
      tokensIn: 100,
      tokensOut: 50,
      thoughtsTokens: null,
      cachedTokensIn: null,
      costUsd: 0.01,
      costSource: 'production_pricing',
      elapsedMs: 1000,
      ...overrides,
    });
    await appendLedger(ledgerPath, entry({}));
    await appendLedger(ledgerPath, entry({ outcome: 'transport_error', costUsd: null }));
    const entries = await readLedger(ledgerPath);
    assert.equal(entries.length, 2);
    assert.equal(attemptCount(entries, 'model__text_only__pdf__r1'), 2);
    assert.equal(attemptCount(entries, 'no-such-run'), 0);
    assert.equal(totalCostUsd(entries), 0.01); // null は 0 として扱う
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('レジャ: 空ファイル無し(ENOENT)は空配列、壊れた行があれば throw する', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'costguard-ledger-'));
  try {
    const missingPath = path.join(dir, 'missing.jsonl');
    assert.deepEqual(await readLedger(missingPath), []);

    const brokenPath = path.join(dir, 'broken.jsonl');
    await writeFile(brokenPath, '{"runId":"a"}\nnot json\n', 'utf8');
    await assert.rejects(() => readLedger(brokenPath));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('billedCostUsd: tokensOut が思考込みでも二重計上しない', () => {
  const run = {
    model: 'gemini-3.5-flash', tokensIn: SAMPLE_TOKENS_IN,
    tokensOut: SAMPLE_TOKENS_OUT + SAMPLE_THOUGHTS, thoughtsTokens: SAMPLE_THOUGHTS,
    cachedTokensIn: null,
    rawResponse: { usageMetadata: { candidatesTokenCount: SAMPLE_TOKENS_OUT, thoughtsTokenCount: SAMPLE_THOUGHTS } },
  };
  const result = billedCostUsd(run);
  assert.equal(result.billedTokensOut, SAMPLE_TOKENS_OUT + SAMPLE_THOUGHTS);
  assert.equal(result.costUsd, estimateCostUsd(run.model, run.tokensIn, run.tokensOut, null));
});

test('billedCostUsd: thoughts が無いモデルは candidates のみ', () => {
  const result = billedCostUsd({ model: 'gemini-3.5-flash', tokensIn: 100, cachedTokensIn: null,
    rawResponse: { usageMetadata: { candidatesTokenCount: 50 } } });
  assert.equal(result.billedTokensOut, 50);
  assert.equal(result.costUsd, estimateCostUsd('gemini-3.5-flash', 100, 50));
});

test('billedCostUsd: candidates が無ければ thoughts のみ', () => {
  const result = billedCostUsd({ model: 'gemini-3.5-flash', tokensIn: 100, cachedTokensIn: null,
    rawResponse: { usageMetadata: { thoughtsTokenCount: 25 } } });
  assert.equal(result.billedTokensOut, 25);
  assert.equal(result.costUsd, estimateCostUsd('gemini-3.5-flash', 100, 25));
});

test('billedCostUsd: usageMetadata が無ければトークン記録があっても費用不明', () => {
  const run = { model: 'gemini-3.5-flash', tokensIn: 100, tokensOut: 50, thoughtsTokens: 25,
    cachedTokensIn: null, rawResponse: {} };
  assert.equal(billedCostUsd(run).costUsd, null);
  assert.equal(billedCostUsd(run).billedTokensOut, null);
});

test('billedCostUsd: 両単価表に無いモデルは費用不明', () => {
  const result = billedCostUsd({ model: 'no-such-model-xyz', tokensIn: 100, cachedTokensIn: null,
    rawResponse: { usageMetadata: { candidatesTokenCount: 50 } } });
  assert.equal(result.costUsd, null);
  assert.equal(result.costSource, 'bench_fallback');
});

const costRun: RecordedCostRun = {
  executedAt: '2026-10-04T00:00:00Z',
  runId: 'model__pdf__r1', model: 'gemini-3.5-flash', tokensIn: 100_000,
  tokensOut: 30_000, thoughtsTokens: 20_000, cachedTokensIn: 50_000, costUsd: 0.5325,
  rawResponse: { usageMetadata: { candidatesTokenCount: 10_000, thoughtsTokenCount: 20_000 } },
};
test('Haiku の報告は境界で全体を切り替え、監視は常に高い段で数える', () => {
  assert.doesNotThrow(() => assertPricingAvailable(['claude-haiku-5-5']));
  for (const pricing of [undefined, { production: {}, fallback: FALLBACK_PRICING, estimate: estimateCostUsd }]) {
    for (const tokensIn of [100_000, 100_001]) {
      const input = { model: 'claude-haiku-5-5', tokensIn, cachedTokensIn: 0,
        rawResponse: { usage: { output_tokens: 2_000 } } };
      const expected = tokensIn === 100_000
        ? (tokensIn * 0.1 + 2_000 * 0.5) / 1e6 : (tokensIn * 0.5 + 2_000 * 2.5) / 1e6;
      assert.ok(Math.abs(billedCostUsd(input, pricing).costUsd! - expected) < 1e-12);
    }
    const input = { model: 'claude-haiku-5-5', tokensIn: 50_000, cachedTokensIn: 10_000,
      rawResponse: { usage: { output_tokens: 2_000 } } };
    assert.ok(Math.abs(billedCostUsd(input, pricing, undefined, 'guard').costUsd! -
      (40_000 * 0.5 + 10_000 * 0.05 + 2_000 * 2.5) / 1e6) < 1e-12);
    const report = billedCostUsd(input, pricing).costUsd!;
    const expectedReport = pricing === undefined
      ? (40_000 * 0.1 + 10_000 * 0.01 + 2_000 * 0.5) / 1e6
      : (50_000 * 0.1 + 2_000 * 0.5) / 1e6;
    assert.ok(Math.abs(report - expectedReport) < 1e-12);
  }
  const expectedGuard = (50_000 * 0.5 + 2_000 * 2.5) / 1e6;
  assert.ok(Math.abs(failedCostUsd('claude-haiku-5-5', { failureKind: 'output_limit' },
    200_000, 2_000).costUsd! - expectedGuard) < 1e-12);
});

const costEntry: LedgerEntry = {
  ...costRun, thoughtsTokens: 20_000, cachedTokensIn: 50_000,
  attemptAt: '2026-10-04T00:00:00Z', pdfId: 'pdf', repeat: 1,
  outcome: 'ok', costSource: 'production_pricing', elapsedMs: 1000,
};

test('Haiku の実測失敗は監視用と報告用の費用を計算する', () => {
  for (const tokensIn of [50_000, 150_000]) {
    const guard = (tokensIn * 0.5 + 2_000 * 2.5) / 1e6;
    const result = failedCostUsd('claude-haiku-5-5', { usage: { tokensIn, tokensOut: 2_000 } }, 0, 1000);
    assert.equal(result.costBasis, 'measured_failure');
    assert.ok(Math.abs(result.costUsd! - guard) < 1e-12);
    assert.ok(Math.abs(result.reportCostUsd! - (tokensIn === 50_000
      ? (tokensIn * 0.1 + 2_000 * 0.5) / 1e6 : guard)) < 1e-12);
  }
  const estimated = failedCostUsd('claude-haiku-5-5', { failureKind: 'output_limit' }, 200_000, 2_000);
  assert.equal(estimated.costBasis, 'estimated_output_limit');
  assert.equal(estimated.reportCostUsd, estimated.costUsd);
});

test('実測失敗の報告は保存した報告用費用を使い、監視と旧記録は保存費用を維持する', () => {
  for (const tokensIn of [50_000, 150_000]) {
    const guard = (tokensIn * 0.5 + 2_000 * 2.5) / 1e6;
    const reportCostUsd = tokensIn === 50_000 ? 0.006 : guard;
    const oldRun: RecordedCostRun = { ...costRun, model: 'claude-haiku-5-5', tokensIn: null,
      tokensOut: null, cachedTokensIn: null, rawResponse: null, costBasis: 'measured_failure', costUsd: guard };
    const run = { ...oldRun, reportCostUsd };
    assert.deepEqual(recalculateRunCost(run, 'report'), { costUsd: reportCostUsd, usedRecordedCost: true });
    assert.deepEqual(recalculateRunCost(run, 'guard'), { costUsd: guard, usedRecordedCost: true });
    const entry: LedgerEntry = { ...costEntry, ...run, cachedTokensIn: null, costSource: 'production_pricing' };
    assert.equal(recalculateLedger([entry], new Map([[run.runId, run]])).totalUsd, guard);
    for (const preserved of [
      oldRun, { ...run, reportCostUsd: null },
      { ...run, costBasis: 'estimated_output_limit' as const },
    ]) assert.deepEqual(recalculateRunCost(preserved), { costUsd: guard, usedRecordedCost: true });
  }
  const gemini = { ...costRun, costBasis: 'measured_failure' as const, costUsd: 1 };
  assert.deepEqual(recalculateRunCost(gemini), { costUsd: 1, usedRecordedCost: true });
});

test('Haiku の古いレジャは報告用の低い段でなく監視用の高い段で再計算する', () => {
  const run: RecordedCostRun = { ...costRun, model: 'claude-haiku-5-5', tokensIn: 50_000,
    tokensOut: 2_000, thoughtsTokens: null, cachedTokensIn: 0,
    rawResponse: { usage: { output_tokens: 2_000 } } };
  const entry: LedgerEntry = { ...costEntry, ...run, thoughtsTokens: null, cachedTokensIn: 0,
    costSource: 'production_pricing' };
  assert.ok(Math.abs(recalculateRunCost(run).costUsd! - (50_000 * 0.1 + 2_000 * 0.5) / 1e6) < 1e-12);
  assert.ok(Math.abs(recalculateLedger([entry], new Map([[run.runId, run]])).totalUsd -
    (50_000 * 0.5 + 2_000 * 2.5) / 1e6) < 1e-12);
});

test('費用再計算: Sonnet の run と古いレジャを使用量から数え直す', () => {
  const run: RecordedCostRun = { ...costRun, model: 'claude-sonnet-5-5', tokensIn: 1000,
    tokensOut: 2000, thoughtsTokens: null, cachedTokensIn: 0, costUsd: null,
    rawResponse: { usage: { input_tokens: 1000, output_tokens: 2000 } } };
  const cost = recalculateRunCost(run);
  assert.equal(cost.usedRecordedCost, false);
  assert.ok(Math.abs(cost.costUsd! - 0.022) < 1e-12);
  const entry: LedgerEntry = { ...costEntry, ...run, thoughtsTokens: null, cachedTokensIn: 0, costSource: 'bench_fallback' };
  const ledger = recalculateLedger([entry], new Map([[run.runId, run]]));
  assert.equal(ledger.recalculatedCount, 1);
  assert.equal(ledger.recordedCount, 0);
  assert.ok(Math.abs(ledger.totalUsd - 0.022) < 1e-12);
  assert.equal(isCostLimitReached(ledger.totalUsd, 0.02), true);
});

test('費用再計算: CLI が報告した費用の run は usage があっても記録値を維持する', () => {
  const run: RecordedCostRun = { ...costRun, model: 'claude-sonnet-5-5', tokensIn: 1000,
    tokensOut: 2000, thoughtsTokens: null, cachedTokensIn: 0, costUsd: 0.1482,
    costSource: 'claude_cli_reported',
    rawResponse: { total_cost_usd: 0.1482, usage: { input_tokens: 1000, output_tokens: 2000 } } };
  assert.deepEqual(recalculateRunCost(run), { costUsd: 0.1482, usedRecordedCost: true });
});

test('採点費用: 使用量があれば再計算し、無い場合だけ記録値を維持する', () => {
  const corrected = recalculateRunCost(costRun);
  assert.equal(corrected.costUsd, estimateCostUsd(costRun.model, 100_000, 30_000, 50_000));
  assert.equal(corrected.usedRecordedCost, false);
  assert.deepEqual(recalculateRunCost({ ...costRun, rawResponse: null }),
    { costUsd: costRun.costUsd, usedRecordedCost: true });
  assert.deepEqual(recalculateRunCost({ ...costRun, model: 'no-such-model-xyz' }),
    { costUsd: null, usedRecordedCost: false });
});

test('採点費用: 改定直前の実行は旧単価で計算する', (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2027-02-01T00:00:00Z'));
  for (const model of ['gemini-3.6-flash', 'gemini-3.7-flash', 'gemini-3.8-flash']) {
    const run = { ...costRun, model, executedAt: '2026-12-31T23:59:59.999Z' };
    assert.deepEqual(recalculateRunCost(run), { costUsd: 0.15375, usedRecordedCost: false });
  }
});

test('採点費用: 改定開始時刻以降の実行は新単価で計算する', () => {
  for (const model of ['gemini-3.6-flash', 'gemini-3.7-flash', 'gemini-3.8-flash']) {
    const run = { ...costRun, model, executedAt: '2027-01-01T00:00:00Z' };
    assert.deepEqual(recalculateRunCost(run), { costUsd: 0.3075, usedRecordedCost: false });
  }
});

test('採点費用: 実行日時の欠落・不正は記録費用を維持する', (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2027-02-01T00:00:00Z'));
  for (const executedAt of [undefined, '', 'invalid']) {
    const run = { ...costRun, model: 'gemini-3.8-flash', executedAt };
    assert.deepEqual(recalculateRunCost(run), { costUsd: run.costUsd, usedRecordedCost: true });
    const entry = { ...costEntry, costUsd: 0.5 };
    assert.deepEqual(recalculateLedger([entry], new Map([[run.runId, run]])), {
      recalculatedCount: 0, recordedCount: 1, recordedTotalUsd: 0.5, totalUsd: 0.5,
    });
  }
});

test('billedCostUsd: 日時を省略した新しい実行は現在の単価で見積もる', (t) => {
  for (const [now, costUsd] of [
    ['2026-12-31T23:59:59.999Z', 0.15375],
    ['2027-01-01T00:00:00Z', 0.3075],
  ] as const) {
    t.mock.method(Date, 'now', () => Date.parse(now));
    assert.equal(billedCostUsd({ ...costRun, model: 'gemini-3.8-flash',
      cachedTokensIn: 50_000, rawResponse: costRun.rawResponse }).costUsd, costUsd);
  }
});

test('レジャ再計算: トークン値が一致する古い行だけ数え直し、上限判定に使う', () => {
  const entries = [costEntry];
  const runs = new Map([[costRun.runId, costRun]]);
  const before = JSON.stringify({ entries, runs: [...runs] });
  const result = recalculateLedger(entries, runs);
  assert.equal(result.recalculatedCount, 1);
  assert.equal(result.recordedCount, 0);
  assert.equal(result.recordedTotalUsd, costEntry.costUsd);
  assert.equal(result.totalUsd, recalculateRunCost(costRun).costUsd);
  assert.equal(isCostLimitReached(result.recordedTotalUsd, 0.4), true);
  assert.equal(isCostLimitReached(result.totalUsd, 0.4), false);
  assert.equal(isCostLimitReached(result.totalUsd, result.totalUsd), true);
  assert.equal(JSON.stringify({ entries, runs: [...runs] }), before);
});

test('レジャ再計算: 新形式・トークン不一致・run 欠落・使用量欠落は記録費用を維持', () => {
  const cases: Array<{ entry: LedgerEntry; run?: RecordedCostRun }> = [
    { entry: { ...costEntry, billedTokensOut: 30_000 }, run: costRun },
    { entry: { ...costEntry, billedTokensOut: null }, run: costRun },
    { entry: { ...costEntry, tokensOut: 10_000 }, run: costRun },
    { entry: { ...costEntry, thoughtsTokens: null }, run: costRun },
    { entry: costEntry },
    { entry: costEntry, run: { ...costRun, rawResponse: {} } },
    { entry: costEntry, run: { ...costRun, runId: 'different' } },
  ];
  for (const { entry, run } of cases) {
    const result = recalculateLedger([entry], new Map(run ? [[entry.runId, run]] : []));
    assert.deepEqual(result, { recalculatedCount: 0, recordedCount: 1,
      recordedTotalUsd: entry.costUsd, totalUsd: entry.costUsd });
  }
  assert.deepEqual(recalculateLedger([], new Map()),
    { recalculatedCount: 0, recordedCount: 0, recordedTotalUsd: 0, totalUsd: 0 });
});

test('レジャ run 読み込み: 欠落を許容し、新形式は読まず、JSON 破損は通知する', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'costguard-runs-'));
  try {
    assert.equal((await readLedgerRuns(dir, [costEntry])).size, 0);
    const file = path.join(dir, `${costEntry.runId}.json`);
    await writeFile(file, JSON.stringify(costRun), 'utf8');
    assert.deepEqual((await readLedgerRuns(dir, [costEntry])).get(costEntry.runId), costRun);
    await writeFile(file, 'broken', 'utf8');
    assert.equal((await readLedgerRuns(dir, [{ ...costEntry, billedTokensOut: null }])).size, 0);
    await assert.rejects(() => readLedgerRuns(dir, [costEntry]));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('失敗費用: 思考込みの実測・上限見積もり・不明を区別する', () => {
  const model = 'gemini-3.5-flash';
  const measured = failedCostUsd(model, { usage: { tokensIn: 100, tokensOut: 75,
    thoughtsTokensOut: 25, cachedTokensIn: 20 } }, 999, 32768);
  assert.equal(measured.costBasis, 'measured_failure');
  assert.equal(measured.billedTokensOut, 75);
  assert.equal(measured.costUsd, estimateCostUsd(model, 100, 75, 20));
  for (const usage of [null, {}, { tokensIn: NaN, tokensOut: 75 }, { tokensIn: 100, tokensOut: -1 }]) {
    const estimated = failedCostUsd(model, { failureKind: 'output_limit', usage }, 101, 32768);
    assert.equal(estimated.costBasis, 'estimated_output_limit');
    assert.equal(estimated.costUsd, estimateCostUsd(model, 26, 32768, null));
    assert.equal(estimated.reportCostUsd, estimated.costUsd);
  }
  for (const error of [null, new Error('network'), { status: 401 }, { status: 429 }, { status: 503 }]) {
    const unknown = failedCostUsd(model, error, 101, 32768);
    assert.equal(unknown.costBasis, 'unknown');
    assert.equal(unknown.costUsd, null);
    assert.equal(unknown.reportCostUsd, unknown.costUsd);
  }
});

test('古いレジャ: 成功は実測、費用 null は不明として読む', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cost-basis-'));
  const file = path.join(dir, 'ledger.jsonl');
  await writeFile(file, [costEntry, { ...costEntry, costUsd: null }].map((entry) => JSON.stringify(entry)).join('\n'), 'utf8');
  const entries = await readLedger(file);
  assert.deepEqual(entries.map((entry) => entry.costBasis), ['measured', 'unknown']);
});

test('失敗費用: 再計算後も保存値を維持し、累計と費用上限に含める', () => {
  for (const costBasis of ['measured_failure', 'estimated_output_limit'] as const) {
    const entry = { ...costEntry, costBasis, costUsd: 1 };
    const run = { ...costRun, costBasis, costUsd: 1 };
    assert.equal(recalculateRunCost(run).costUsd, 1);
    assert.equal(recalculateLedger([entry], new Map([[run.runId, run]])).totalUsd, 1);
    assert.equal(isCostLimitReached(totalCostUsd([entry]), 1), true);
  }
});

test('OpenRouter の実費は監視・報告・台帳・再計算で一致する', () => {
  for (const cost of [0, 0.023]) {
    const rawResponse = { usage: { prompt_tokens: 50, completion_tokens: 30, cost,
      completion_tokens_details: { reasoning_tokens: 20 } } };
    const input = { model: 'qwen/qwen4-35b-a3b', rawResponse, tokensIn: 50, cachedTokensIn: null };
    const billed = billedCostUsd(input, undefined, undefined, 'guard');
    assert.deepEqual(billed, { costUsd: cost, billedTokensOut: 30, costSource: 'provider_reported' });
    assert.deepEqual(billedCostUsd(input), billed);
    assert.equal(extractThoughtsTokens(rawResponse), 20);
    const entry: LedgerEntry = { ...costEntry, ...input, ...billed, tokensOut: 30, thoughtsTokens: 20 };
    const run = { ...entry, rawResponse, costUsd: 99 };
    assert.equal(recalculateRunCost(run).costUsd, cost);
    assert.equal(recalculateLedger([entry], new Map([[entry.runId, run]])).totalUsd, cost);
    assert.deepEqual(failedCostUsd(input.model, { usage: { costUsd: cost, tokensOut: 30 } }, 0, 65536),
      { ...billed, reportCostUsd: cost, costBasis: 'measured_failure' });
  }
});

test('OpenRouter の実費が不正なら単価で見積もり、思考を二重に加算しない', () => {
  const model = 'qwen/qwen4-35b-a3b';
  for (const cost of [undefined, -1, Infinity, NaN, '0']) {
    const rawResponse = { usage: { completion_tokens: 1_000_000, cost } };
    const billed = billedCostUsd({ model, rawResponse, tokensIn: 1_000_000, cachedTokensIn: null },
      { production: {}, fallback: FALLBACK_PRICING, estimate: estimateCostUsd });
    assert.equal(billed.costSource, 'bench_fallback');
    assert.equal(billed.costUsd, 0.84);
  }
  assert.equal(extractBilledTokensOut({ usage: { output_tokens: 2, completion_tokens: 3 } }), 2);
});
