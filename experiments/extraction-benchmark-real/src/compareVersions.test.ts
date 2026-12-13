import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assertLabels, calculatedValues, compare, loadInput, markdown, mulberry32, parseArgs, pooled,
  prepareInput, quantile, spread, verdict, type ComparisonItem, type InputRun, type RawRun } from './compareVersions';
import type { LedgerEntry } from './costGuard';
import type { GoldFile } from './validateGold';

const ids = ['a', 'b'];
const gold = new Map<string, GoldFile>(ids.map((pdfId) => [pdfId, {
  pdf_id: pdfId, pmcid: '', schema_version: 1, created_by: 'test', created_at: '',
  rows: [
    { field_id: 'value', entity_key: '-', not_reported: false, value_gold: '42', acceptable_values: [], source_page: null, source_quote: '非公開 gold 引用', note: null },
    { field_id: 'absent', entity_key: '-', not_reported: true, value_gold: null, acceptable_values: [], source_page: null, source_quote: null, note: null },
  ],
}]));
const recalculate = (run: { costUsd: number | null }) => ({ costUsd: run.costUsd === null ? null : run.costUsd * 2, usedRecordedCost: false });
function item(overrides: Partial<ComparisonItem> = {}): ComparisonItem {
  return { fieldId: 'value', entityKey: '-', value: '42', notReported: false, quote: '非公開の応答引用',
    anchor: { status: 'exact' }, derivation: null, ...overrides };
}
function raw(pdfId = 'a', promptVersion = 17): RawRun {
  return { runId: `${pdfId}-run`, pdfId, promptVersion, model: 'model', inputMode: 'text_only', repeat: 1,
    elapsedMs: pdfId === 'a' ? 100 : 300, costUsd: 0.01, tokensIn: null, tokensOut: null,
    error: null, formatError: null, rawResponse: '非公開の本文',
    items: [item(), item({ fieldId: 'absent', value: null, notReported: true, quote: null, anchor: null })] };
}
function input(label = 'old', version = 17, runs = ids.map((id) => raw(id, version))): InputRun {
  return prepareInput(label, runs, version, gold, ids, 'benchmark-schema.json', recalculate);
}
function repeats(source: InputRun): InputRun[] {
  return [1, 2, 3].map((i) => ({ ...source, label: `${source.label}-${i}` }));
}
const options = { seed: 20261209, replicates: 2000 };

test('同一回答では主・参考指標の差と区間がすべてゼロになる', () => {
  const result = compare(repeats(input()), repeats(input('new', 18)), ids);
  for (const d of Object.values(result.differences)) {
    assert.deepEqual(d, { point: 0, lower: 0, upper: 0, emptyReplicates: 0 });
  }
  assert.equal(result.verdict.criterion3, 'pass');
  assert.deepEqual(result.bootstrap, options);
});

test('引用率は反復の分子・分母を合算し、空文字も分母に入れる', () => {
  const a = input('a'), b = input('b');
  a.papers[0]!.quotes = { quoted: 1, anchored: 1, verbatim: 1 };
  a.papers[1]!.quotes = { quoted: 0, anchored: 0, verbatim: 0 };
  b.papers[0]!.quotes = { quoted: 3, anchored: 1, verbatim: 0 };
  b.papers[1]!.quotes = { quoted: 0, anchored: 0, verbatim: 0 };
  assert.equal(pooled([a, b]).anchorSuccessRate, 0.5);
  assert.equal(pooled([a, b]).verbatimRate, 0.25);
  const run = raw();
  run.items = [item({ quote: '', anchor: { status: 'fuzzy' } }), item({ anchor: null }), item({ quote: null })];
  const prepared = prepareInput('single', [run], 17, gold, ['a'], 'benchmark-schema.json', recalculate);
  assert.equal(pooled([prepared]).anchorSuccessRate, 0.5);
  assert.equal(pooled([prepared]).verbatimRate, 0);
});

test('論文内の反復平均から論文平均を作り、null を二段で除外して記録する', () => {
  const variedGold = new Map(gold);
  variedGold.set('a', { ...gold.get('a')!, rows: gold.get('a')!.rows.filter((row) => !row.not_reported) });
  variedGold.set('b', { ...gold.get('b')!, rows: [...gold.get('b')!.rows,
    { ...gold.get('b')!.rows[1]!, field_id: 'another_absent' }] });
  const sides = [1, 2, 3].map((i) => prepareInput(`old-${i}`, ids.map((id) => raw(id)), 17,
    variedGold, ids, 'benchmark-schema.json', recalculate));
  sides[0]!.papers[0]!.overall.accuracy = 0;
  sides[1]!.papers[0]!.overall.accuracy = 0.5;
  sides[2]!.papers[0]!.overall.accuracy = 1;
  for (const side of sides) {
    side.papers[0]!.overall.rowCount = 100;
    side.papers[1]!.overall.accuracy = 1;
  }
  const result = compare(sides, repeats(input('new', 18)), ids);
  assert.equal(result.versions.v17.pooled.accuracy, 0.75);
  assert.equal(result.versions.v17.pooled.notReportedSensitivity, 0.5);
  assert.deepEqual(result.versions.v17.perPdf[0]!.counts.notReportedSensitivity, { numerator: 0, denominator: 0 });
  assert.deepEqual(result.versions.v17.omitted.notReportedSensitivity, { runValues: 3, papers: 1 });
  assert.deepEqual(result.versions.v17.spread.accuracy, { min: 0.5, max: 1, sd: 0.25, omitted: 0 });
});

test('計算記録は ID ごと、ID 無しは項目ごと。欄は fieldId と entityKey で数える', () => {
  const derived = (id?: string, overrides: Partial<ComparisonItem> = {}) => item({ derivation: { derivationId: id }, ...overrides });
  const shared = derived('shared');
  const stats = calculatedValues([
    shared, shared, derived('shared', { forcedLowReasons: ['derivation_mismatch'] }),
    derived('other', { fieldId: 'second', anchor: { status: 'failed' } }),
    derived(undefined, { anchor: null }), derived(), item(),
  ]);
  assert.deepEqual(stats, { cells: 2, records: 4, recomputeMatch: 3, allInputsAnchored: 2,
    recomputeMatchShare: 0.75, allInputsAnchoredShare: 0.5 });
  assert.equal(calculatedValues([]).recomputeMatchShare, null);
  const runs = ids.map((id) => ({ ...raw(id, 18), items: [derived('shared'), derived('shared')] }));
  const result = compare(repeats(input()), repeats(input('new', 18, runs)), ids);
  assert.equal(result.versions.v18.calculated.records, 6);
  assert.equal(result.versions.v18.calculated.cells, 6);
  assert.equal(result.versions.v18.calculated.allInputsAnchoredShare, 1);
});

test('版数・論文の欠けと重複と余分・gold の欠け・ラベル重複を拒否する', () => {
  assert.throws(() => input('bad', 18, [raw('a', 18), raw('b', 17)]), /版数/);
  for (const runs of [[raw('a')], [raw('a'), raw('a')], [raw('a'), raw('b'), raw('extra')], [raw('a'), raw('extra')]]) {
    assert.throws(() => input('bad', 17, runs), /論文/);
  }
  assert.throws(() => prepareInput('bad', [raw()], 17, new Map(), ['a'], 'benchmark-schema.json', recalculate), /gold/);
  assert.throws(() => assertLabels(['same'], ['same']), /重複/);
  assert.throws(() => assertLabels(['same', 'same'], ['new']), /重複/);
  assert.throws(() => assertLabels([], ['new']), /1 回以上/);
  assert.throws(() => assertLabels(['../bad'], ['new']), /ラベル/);
  const wrong = input('wrong', 18);
  wrong.papers[0]!.promptVersion = 17;
  assert.throws(() => compare(repeats(input()), repeats(wrong), ids), /版数/);
  const missing = input('missing', 18); missing.papers.pop();
  assert.throws(() => compare(repeats(input()), repeats(missing), ids), /論文/);
});

test('同じ種の論文復元抽出で差の区間を再現する', () => {
  const old = input(), current = input('new', 18);
  current.papers[0]!.overall.accuracy = 0;
  current.papers[0]!.quotes = { quoted: 3, anchored: 1, verbatim: 1 };
  const result = compare(repeats(old), repeats(current), [...ids].reverse());
  const again = compare(repeats(old), repeats(current), ids);
  assert.deepEqual(result.differences, again.differences);
  const random = mulberry32(options.seed), accuracy: number[] = [], anchor: number[] = [];
  for (let i = 0; i < options.replicates; i++) {
    const draw = ids.map(() => Math.floor(random() * ids.length));
    accuracy.push(draw.reduce((sum, index) => sum + (index === 0 ? -1 : 0), 0) / 2);
    const countA = draw.filter((index) => index === 0).length;
    anchor.push(2 / (countA * 3 + (2 - countA)) - 1);
  }
  assert.equal(result.differences.accuracy.lower, quantile(accuracy, 0.025));
  assert.equal(result.differences.accuracy.upper, quantile(accuracy, 0.975));
  assert.equal(result.differences.anchorSuccessRate.lower, quantile(anchor, 0.025));
  assert.equal(result.differences.anchorSuccessRate.upper, quantile(anchor, 0.975));
  assert.equal(quantile([0, 10], 0.025), 0.25);
});

test('境界 −0.02 は合格とし、点と区間の参考判定を分ける', () => {
  assert.deepEqual(verdict({ point: -0.02, lower: -0.03, upper: 0 }), { criterion3: 'pass', reference: 'fail' });
  assert.deepEqual(verdict({ point: 0.96 - 0.98, lower: 0.96 - 0.98, upper: 0 }), { criterion3: 'pass', reference: 'pass' });
  assert.equal(verdict({ point: -0.020001, lower: -0.03, upper: 0 }).criterion3, 'fail');
  assert.equal(verdict({ point: null, lower: null, upper: null }).criterion3, 'fail');
});

test('費用は再計算値を平均し、null の件数・時間中央値と比・失敗を残す', () => {
  const oldRuns = [raw('a'), raw('b')];
  oldRuns[0]!.costUsd = null;
  oldRuns[0]!.error = '非公開のエラー本文'; oldRuns[0]!.items = [];
  oldRuns[1]!.formatError = '非公開の形式エラー'; oldRuns[1]!.items = [];
  const newRuns = ids.map((id) => ({ ...raw(id, 18), costUsd: 0.02, elapsedMs: raw(id).elapsedMs * 2 }));
  const result = compare(repeats(input('old', 17, oldRuns)), repeats(input('new', 18, newRuns)), ids);
  assert.equal(result.versions.v17.pooled.accuracy, 0);
  assert.equal(result.versions.v17.failedRuns, 6);
  assert.ok(Math.abs(result.versions.v17.costs.meanCostUsd! - 0.02) < 1e-12);
  assert.equal(result.versions.v17.costs.omittedCosts, 3);
  assert.equal(result.versions.v17.costs.meanElapsedMs, 200);
  assert.equal(result.versions.v17.costs.medianElapsedMs, 200);
  assert.ok(Math.abs(result.costRatios.meanCostUsd! - 2) < 1e-12);
  assert.equal(result.costRatios.meanElapsedMs, 2);
  assert.equal(result.costRatios.medianElapsedMs, 2);
  assert.equal(result.differences.anchorSuccessRate.emptyReplicates, 2000);
  assert.equal(result.differences.anchorSuccessRate.point, null);
  for (const text of [JSON.stringify(result), markdown(result)]) {
    assert.ok(!text.includes('非公開'));
    assert.ok(!text.includes('value_gold'));
    assert.ok(!text.includes('rawResponse'));
  }
  const empty = input(); empty.papers.forEach((paper) => { paper.costUsd = null; });
  assert.equal(compare(repeats(empty), repeats(input('new', 18)), ids).costRatios.meanCostUsd, null);
});

test('3 回以外の入力を警告し、標本 SD の算出不可を残す', () => {
  const warnings: unknown[][] = [], original = console.warn;
  console.warn = (...args) => { warnings.push(args); };
  try {
    compare([input()], [input('new', 18)], ids);
    assert.equal(warnings.length, 2);
    warnings.length = 0;
    compare([...repeats(input()), input('fourth')], repeats(input('new', 18)), ids);
    assert.equal(warnings.length, 1);
  } finally { console.warn = original; }
  assert.deepEqual(spread([1, null]), { min: 1, max: 1, sd: null, omitted: 1 });
});

test('引数を解析し、重複ラベル・不足・未対応の引数を拒否する', () => {
  const args = ['--v17', 'old', '--v18', 'new', '--model', 'model', '--out', 'result'];
  assert.deepEqual(parseArgs(args), { specs: { v17: ['old'], v18: ['new'] }, model: 'model', out: 'result' });
  assert.throws(() => parseArgs([...args, '--v18', 'old']), /重複/);
  assert.throws(() => parseArgs([...args, '--unknown', 'x']), /未対応/);
  assert.throws(() => parseArgs([...args, '--out']), /値/);
  assert.throws(() => parseArgs(args.slice(0, 4)), /必要/);
});

test('合成ファイルでモデルを限定し、_ の JSON を除外して再採点する', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'real-compare-'));
  try {
    const dir = path.join(root, 'outputs', 'runs-synthetic');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, '_metadata.json'), 'これは run ではない');
    await writeFile(path.join(dir, 'other.json'), JSON.stringify({ ...raw('extra', 18), model: 'other' }));
    for (const id of ids) await writeFile(path.join(dir, `${id}.json`), JSON.stringify(raw(id)));
    const readCosts = async (file: string): Promise<LedgerEntry[]> => {
      assert.equal(file, path.join(dir, '_cost-ledger.jsonl'));
      return [];
    };
    const result = await loadInput('synthetic', 'model', 17, gold, ids, root, 'benchmark-schema.json', recalculate, readCosts);
    assert.equal(result.papers.length, 2);
    assert.equal(result.papers[0]!.costUsd, 0.02);
    assert.equal(pooled([result]).accuracy, 1);
    assert.ok(!JSON.stringify(result).includes('非公開'));
    const retried = await loadInput('synthetic', 'model', 17, gold, ids, root, 'benchmark-schema.json', recalculate,
      async (file) => {
        assert.equal(file, path.join(dir, '_cost-ledger.jsonl'));
        return [ledgerEntry('a-run', '2026-12-09T01:00:00Z', 0.03), ledgerEntry('a-run', '2026-12-09T02:00:00Z', 99)];
      });
    assert.equal(retried.papers[0]!.costUsd, 0.05);
    await assert.rejects(loadInput('synthetic', 'model', 17, gold, ids, root, 'synthetic-schema.json', recalculate, readCosts), /スキーマ/);
    await assert.rejects(loadInput('synthetic', 'model', 18, gold, ids, root, 'benchmark-schema.json', recalculate, async () => []), /版数/);
    await writeFile(path.join(dir, 'duplicate.json'), JSON.stringify(raw('a')));
    await assert.rejects(loadInput('synthetic', 'model', 17, gold, ids, root, 'benchmark-schema.json', recalculate, async () => []), /論文/);
    await writeFile(path.join(dir, 'duplicate.json'), '非公開の壊れた JSON');
    await assert.rejects(loadInput('synthetic', 'model', 17, gold, ids, root, 'benchmark-schema.json', recalculate, async () => []), /run JSON の読み込みに失敗/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('未報告の感度は論文平均でなく分子と分母の和で求め、再抽出でも合算する', () => {
  const variedGold = new Map(ids.map((pdfId) => [pdfId, { ...gold.get(pdfId)!,
    rows: Array.from({ length: pdfId === 'a' ? 1 : 9 }, (_, i) => ({
      ...gold.get(pdfId)!.rows[1]!, field_id: `absent-${i}`,
    })),
  }]));
  const make = (version: number) => prepareInput(`v${version}`, ids.map((pdfId) => ({
    ...raw(pdfId, version), items: pdfId === 'a' || version === 18
      ? variedGold.get(pdfId)!.rows.map((row) => item({ fieldId: row.field_id, notReported: true, value: null })) : [],
  })), version, variedGold, ids, 'benchmark-schema.json', recalculate);
  const result = compare(repeats(make(17)), repeats(make(18)), ids);
  assert.equal(result.versions.v17.pooled.notReportedSensitivity, 0.1);
  assert.equal(result.versions.v17.pooled.notReportedSpecificity, null);
  assert.equal(result.versions.v17.pooled.majorErrorRate, null);
  assert.equal(result.versions.v17.pooled.accuracy, 0.5);
  assert.equal(result.versions.v17.pooled.accuracyNumeric, 0.5);
  assert.equal(result.versions.v17.perRun[0]!.metrics.notReportedSensitivity, 0.1);
  assert.equal(result.versions.v17.perPdf[1]!.counts.notReportedSensitivity.denominator, 27);
  const random = mulberry32(options.seed), differences: number[] = [];
  for (let i = 0; i < options.replicates; i++) {
    const draw = ids.map(() => Math.floor(random() * ids.length));
    const numerator = draw.filter((index) => index === 0).length;
    const denominator = draw.reduce((sum, index) => sum + (index === 0 ? 1 : 9), 0);
    differences.push(1 - numerator / denominator);
  }
  assert.equal(result.differences.notReportedSensitivity.point, 0.9);
  assert.equal(result.differences.notReportedSensitivity.lower, quantile(differences, 0.025));
  assert.equal(result.differences.notReportedSensitivity.upper, quantile(differences, 0.975));
  assert.equal(result.aggregation.accuracy, '論文ごとの反復平均の論文平均');
  assert.equal(result.aggregation.notReportedSensitivity, '全反復の分子の和 ÷ 分母の和');
  assert.ok(markdown(result).includes('集計方法'));
  assert.ok(markdown(result).includes(result.aggregation.notReportedSensitivity!));
});

test('特異度と重大エラー率も reported の gold 行を分母として合算する', () => {
  const variedGold = new Map(ids.map((pdfId) => [pdfId, { ...gold.get(pdfId)!,
    rows: Array.from({ length: pdfId === 'a' ? 1 : 9 }, (_, i) => ({
      ...gold.get(pdfId)!.rows[0]!, field_id: `reported-${i}`,
    })),
  }]));
  const runs = ids.map((pdfId) => ({ ...raw(pdfId), items: pdfId === 'a'
    ? [item({ fieldId: 'reported-0', value: 'wrong' })] : [] }));
  const prepared = prepareInput('old', runs, 17, variedGold, ids, 'benchmark-schema.json', recalculate);
  const result = pooled(repeats(prepared));
  assert.equal(result.notReportedSpecificity, 0.1);
  assert.equal(result.majorErrorRate, 0.1);
  assert.equal(result.notReportedSensitivity, null);
});

test('丸めた率から整数の分子を復元できなければ止める', () => {
  const prepared = input();
  prepared.papers[0]!.overall.notReportedSensitivity = 0.5;
  assert.throws(() => pooled([prepared]), /整数の分子/);
  const thirdsGold = new Map([['a', { ...gold.get('a')!, rows: Array.from({ length: 3 }, (_, i) => ({
    ...gold.get('a')!.rows[1]!, field_id: `absent-${i}`,
  })) }]]);
  const thirds = prepareInput('thirds', [{ ...raw(), items: [item({ fieldId: 'absent-0', notReported: true })] }],
    17, thirdsGold, ['a'], 'benchmark-schema.json', recalculate);
  assert.equal(pooled([thirds]).notReportedSensitivity, 1 / 3);
  const manyRows = new Map([['a', { ...gold.get('a')!, rows: Array.from({ length: 600 }, (_, i) => ({
    ...gold.get('a')!.rows[1]!, field_id: `absent-${i}`,
  })) }]]);
  const rounded = prepareInput('rounded', [{ ...raw(), items: [item({ fieldId: 'absent-0', notReported: true })] }],
    17, manyRows, ['a'], 'benchmark-schema.json', recalculate);
  assert.throws(() => pooled([rounded]), /整数の分子/);
});

test('スキーマ名が無い run は既定名として扱い、採点する名前との不一致を拒否する', () => {
  assert.doesNotThrow(() => input());
  const custom = ids.map((id) => ({ ...raw(id), schemaFile: 'synthetic-schema.json' }));
  assert.doesNotThrow(() => prepareInput('custom', custom, 17, gold, ids, 'synthetic-schema.json', recalculate));
  assert.throws(() => input('bad', 17, custom), /スキーマ/);
  assert.throws(() => prepareInput('bad', ids.map((id) => raw(id)), 17, gold, ids,
    'synthetic-schema.json', recalculate), /スキーマ/);
});

function ledgerEntry(runId: string, attemptAt: string, costUsd: number | null): LedgerEntry {
  return { runId, attemptAt, costUsd, model: 'model', pdfId: runId.split('-')[0]!, repeat: 1,
    outcome: 'ok', tokensIn: null, tokensOut: null, thoughtsTokens: null, cachedTokensIn: null,
    costSource: 'production_pricing', elapsedMs: 999 };
}

test('台帳の同じ runId の最後を除く費用を足し、null の行数と加算対象を残す', () => {
  const ledger = [
    ledgerEntry('a-run', '2026-12-09T02:00:00Z', 99),
    ledgerEntry('b-run', '2026-12-09T01:00:00Z', 88),
    ledgerEntry('a-run', '2026-12-09T01:00:00Z', 0.03),
    ledgerEntry('other-run', '2026-12-09T00:00:00Z', 77),
  ];
  const prepared = prepareInput('old', ids.map((id) => raw(id)), 17, gold, ids,
    'benchmark-schema.json', recalculate, ledger);
  assert.equal(prepared.papers[0]!.costUsd, 0.05);
  assert.equal(prepared.papers[1]!.costUsd, 0.02);
  const result = compare(repeats(prepared), repeats(input('new', 18)), ids);
  assert.equal(result.versions.v17.costs.runsWithPreviousAttempts, 3);
  assert.equal(result.versions.v17.costs.previousCostUsd, 0.09);
  assert.equal(result.versions.v17.costs.unknownPreviousCosts, 0);
  assert.equal(result.versions.v17.costs.meanElapsedMs, 200);
  assert.equal(result.costRatios.meanElapsedMs, 1);
  const unknown = prepareInput('unknown', [raw()], 17, gold, ['a'], 'benchmark-schema.json', recalculate,
    [ledgerEntry('a-run', '2026-12-09T00:00:00Z', null), ledgerEntry('a-run', '2026-12-09T01:00:00Z', 99)]);
  assert.equal(unknown.papers[0]!.costUsd, 0.02);
  assert.equal(unknown.papers[0]!.unknownPreviousCosts, 1);
  const costs = compare(repeats(unknown), repeats(prepareInput('new', [raw('a', 18)], 18, gold, ['a'],
    'benchmark-schema.json', recalculate)), ['a']).versions.v17.costs;
  assert.equal(costs.runsWithPreviousAttempts, 3);
  assert.equal(costs.unknownPreviousCosts, 3);
  assert.equal(costs.previousCostUsd, 0);
  assert.ok(markdown(result).includes('previousCostUsd'));
});
