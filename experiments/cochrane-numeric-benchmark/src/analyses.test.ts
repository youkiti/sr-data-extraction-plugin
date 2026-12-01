import assert from 'node:assert/strict';
import test from 'node:test';
import { breakdown, compareInputHashes, compareReproduction, decimalPlaces, distribution, excludePilot, figureAnalysis, footnoteCounts,
  notReturnedAnalysis, numericOccurrences, quartileBin, reconstructRows, itemIndexMismatches,
  smokeCounts, sumOrDifference, wrongValueAnalysis, wrongValueRule, type SavedValue } from './analyses';
import { scoreValues, type ScoredValue } from './score';
import type { EvalValue, Study, UsableDocument } from './evaluationSet';
import type { RunRecord, ScoringItem } from './runner';
import type { LedgerEntry } from './ledger';

const value = (overrides: Partial<EvalValue> = {}): EvalValue => ({ tier: 'cc-by', reviewId: 'REV1', studyKey: 'cc-by/REV1/S1',
  rowId: 'REV1:r:1', itemIndex: 1, field: 'experimental_mean', group: 'experimental', valueKind: 'mean', dataType: 'continuous',
  gold: '2', label: 'reported', provenance: 'unknown', figureOnly: null, ...overrides });
const item = (text: string | null = '2', overrides: Partial<ScoringItem> = {}): ScoringItem => ({ fieldId: 'experimental_mean',
  entityKey: 'outcome:o1|arm:1|time:1d', value: text, notReported: false, quote: '合成引用', anchorStatus: 'exact', ...overrides });
const run = (items: ScoringItem[] = [], overrides: Partial<RunRecord> = {}): RunRecord => ({ runId: 'test', model: 'claude-haiku-5-5',
  studyKey: 'cc-by/REV1/S1', tier: 'cc-by', reviewId: 'REV1', promptVersion: 1, executedAt: '2026-12-01T00:00:00Z', attempts: 1,
  elapsedMs: 1, tokensIn: 0, tokensOut: 18000, cachedTokensIn: 0, thoughtsTokens: null, sentSettings: { maxOutputTokens: 20000 },
  responseModel: null, guardCostUsd: 0, listCostUsd: 0, reportCostUsd: 0, costBasis: 'measured', attemptsGuardCostUsd: 0,
  error: null, rejected: [], rawText: null, outcome: 'ok', items, ...overrides });
const documents = (text: string): UsableDocument[] => [{ pmcid: 'PMC1', pdf_path: null, pages: [{ page: 3, text }] }];
const scored = (gold: string, answer: string | null, overrides: Partial<EvalValue> = {}): ScoredValue => ({ ...value({ gold, ...overrides }),
  answer: { state: 'wrong_value', value: answer, candidates: [] }, errorCategory: '4_other' });
const saved = (overrides: Partial<SavedValue> = {}): SavedValue => ({ model: 'model', studyKey: 'cc-by/REV1/S1', rowId: 'r1', field: 'experimental_mean', label: 'reported', state: 'match', errorCategory: null, ...overrides });

test('数値トークンは最大一致し、符号・範囲・桁区切り・中点を扱う', () => {
  for (const text of ['2015', '15.3']) assert.equal(numericOccurrences('15', documents(text)).length, 0);
  for (const [text, gold] of [['−3.2', '3.2'], ['1,234', '234'], ['(−3.2', '3.2'], [' -3.2', '3.2']]) {
    assert.equal(numericOccurrences(gold!, documents(text!)).length, 0);
  }
  for (const [text, gold] of [['1·5', '1.5'], ['1⋅5', '1.5'], ['−3.2', '-3.2'], ['-3.2', '-3.2'], ['(−3.2', '-3.2'],
    [' -3.2', '-3.2'], [' +3.2', '3.2'], ['10-12', '10'], ['10-12', '12'], ['IL-6', '6'], ['1,234', '1234']]) {
    assert.equal(numericOccurrences(gold!, documents(text!)).length, 1);
  }
  assert.equal(numericOccurrences('2', documents('2 2 2')).length, 3);
});
test('入力ハッシュは対象キーだけを双方向で比較する', () => {
  const expected = { 'textlayer/a': 'a', 'upstream/data/raw/b': 'b', 'x/numeric_tasks/c': 'c' };
  assert.deepEqual(compareInputHashes(expected, expected), { missing: 0, extra: 0, different: 0 });
  for (const key of Object.keys(expected)) {
    const reduced: Record<string, string> = { ...expected };
    delete reduced[key];
    assert.deepEqual(compareInputHashes(reduced, expected), { missing: 1, extra: 0, different: 0 });
    assert.deepEqual(compareInputHashes(expected, reduced), { missing: 0, extra: 1, different: 0 });
    assert.deepEqual(compareInputHashes({ ...expected, [key]: '別ハッシュ' }, expected), { missing: 0, extra: 0, different: 1 });
  }
  assert.deepEqual(compareInputHashes({ ...expected, 'request/a': 'a', 'request/b': 'b', 'other/a': 'a' },
    { ...expected, 'request/a': '異なる値', 'request/c': 'c', 'other/b': 'b' }), { missing: 0, extra: 0, different: 0 });
});
test('和・差は同研究の別々の2行を使い、対象自身を含めない', () => {
  const target = value({ gold: '7' });
  const other = (id: string, gold: string) => value({ rowId: id, gold });
  assert.equal(sumOrDifference(target, [target, other('r2', '3'), other('r3', '4')]), true);
  assert.equal(sumOrDifference(target, [other('r2', '10'), other('r3', '3')]), true);
  assert.equal(sumOrDifference(target, [target, other('r2', '0')]), false);
  assert.equal(sumOrDifference(target, [other('r2', '3'), other('r3', '5')]), false);
  assert.equal(sumOrDifference(target, [other('r2', '3'), { ...other('r3', '4'), studyKey: 'cc-by/REV2/S2' }]), false);
  assert.equal(sumOrDifference(target, [other('r2', 'NA'), other('r3', '7')]), false);
});
test('図由来値は本文を優先し、較正と決定的な文脈標本を記録する', () => {
  const values = [value({ figureOnly: true }), value({ rowId: 'r2', gold: '5', figureOnly: true }),
    value({ rowId: 'r3', gold: '3' }), value({ rowId: 'r4', gold: '101', figureOnly: true }), value({ rowId: 'r5', gold: '8', figureOnly: false })];
  const rows = values.map((v) => ({ ...v, answer: { state: 'match' as const, value: v.gold, candidates: [] }, errorCategory: null }));
  const docs = new Map([[values[0]!.studyKey, documents('文脈 2\n2 終了')]]);
  const models = new Map([['gemini-3.8-flash', rows], ['claude-haiku-5-5', rows]]);
  const result = figureAnalysis(values, docs, models);
  assert.deepEqual(result.counts, { text: 1, sum_or_difference: 1, neither: 1 });
  assert.deepEqual(result.calibration, { eligible: 1, hits: 1, hitRate: 1 });
  assert.equal(result.contextSample[0]!.matchingTokenOccurrences, 2);
  assert.equal(result.contextSample[0]!.pmcid, 'PMC1'); assert.equal(result.contextSample[0]!.page, 3);
  assert.equal(result.contextSample[0]!.context, '文脈 2 2 終了');
  assert.deepEqual(result, figureAnalysis(values, docs, models));
});
test('文脈標本は10件を非復元で抽出する', () => {
  const values = Array.from({ length: 15 }, (_, i) => value({ rowId: `r${i}`, figureOnly: true }));
  const rows = values.map((v) => ({ ...v, answer: { state: 'match' as const, value: v.gold, candidates: [] }, errorCategory: null }));
  const docs = new Map([[values[0]!.studyKey, documents('2')]]);
  const models = new Map([['gemini-3.8-flash', rows]]);
  const sample = figureAnalysis(values, docs, models).contextSample;
  assert.equal(sample.length, 10);
  assert.equal(new Set(sample.map((row) => row.rowId)).size, 10);
  assert.deepEqual(sample, figureAnalysis(values, docs, models).contextSample);
});
test('誤値の全ルールと先勝ちの順序、小数末尾ゼロを検証する', () => {
  const n = value({ field: 'experimental_n', valueKind: 'n', gold: '25' });
  const cases: [ScoredValue, string][] = [
    [scored('10', '2', { valueKind: 'sd' }), 'se_as_sd'],
    [scored('2', '20'), 'power_of_ten'], [scored('1.24', '1.2'), 'rounding'],
    [scored('3', '12', { valueKind: 'events' }), 'percent_for_count'],
    [scored('2', '7'), 'other'], [scored('不明', '7'), 'other'], [scored('2', null), 'other'],
    // 丸めと百分率の両方に合う場合は丸めを採る。
    [scored('0.1', '0', { valueKind: 'events' }), 'rounding'],
  ];
  for (const [row, rule] of cases) assert.equal(wrongValueRule(row, [row, n]), rule);
  const n100 = { ...n, gold: '100' };
  assert.equal(wrongValueRule(scored('20', '2', { valueKind: 'sd' }), [n100]), 'se_as_sd');
  assert.equal(wrongValueRule(scored('0.02', '0.2'), []), 'power_of_ten');
  assert.equal(wrongValueRule(scored('0.001', '0.01'), []), 'power_of_ten');
  assert.equal(wrongValueRule(scored('1.240', '1.200'), []), 'other');
  assert.equal(wrongValueRule(scored('3', '12', { valueKind: 'events' }), [{ ...n, gold: '0' }]), 'other');
  assert.equal(decimalPlaces('1,234·500'), 3);
  assert.equal(decimalPlaces('−3.20'), 2);
  const rows = cases.map(([row]) => row);
  const result = wrongValueAnalysis([...rows, { ...n, answer: { state: 'match', value: '25', candidates: [] }, errorCategory: null }]);
  assert.equal(Object.values(result.counts).reduce((a, b) => a + b, 0), rows.length);
  assert.equal(result.byValueKind.se_as_sd!.sd, 1);
});
test('pilot の重複・欠落・除外後の研究数を拒否する', () => {
  const rows = Array.from({ length: 138 }, (_, i) => scored('2', '2', { studyKey: `cc-by/REV1/S${i}` }));
  const pilot = rows.slice(0, 10).map((row) => row.studyKey);
  const models = new Map([['a', rows], ['b', rows]]);
  assert.equal(new Set(excludePilot(models, pilot).get('a')!.map((row) => row.studyKey)).size, 128);
  assert.throws(() => excludePilot(models, pilot.slice(1)), /10/);
  assert.throws(() => excludePilot(models, [...pilot.slice(1), pilot[1]!]), /重複/);
  assert.throws(() => excludePilot(models, [...pilot.slice(1), '存在しない']), /ありません/);
  assert.throws(() => excludePilot(new Map([['a', rows.slice(0, 137)]]), pilot), /128/);
});
test('type 7 の分位数とビンは境界を下のビンに含める', () => {
  assert.deepEqual(distribution([1, 2, 3, 4]), { min: 1, q1: 1.75, median: 2.5, q3: 3.25, max: 4 });
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => quartileBin(n, [2, 3, 4])), [0, 0, 1, 2, 3]);
  assert.equal(quartileBin(2, [2, 2, 2]), 0); assert.equal(quartileBin(3, [2, 2, 2]), 3);
  assert.equal(distribution([]).min, null);
});
test('保存行の初出順からモデル・研究別に itemIndex を復元する', () => {
  const rows = reconstructRows([saved({ rowId: 'z' }), saved({ rowId: 'z', field: 'experimental_sd' }), saved({ rowId: 'a', field: 'control_cases' }),
    saved({ rowId: 'z', field: 'experimental_n' }), saved({ rowId: 'a', studyKey: 'cc-by-nc/REV2/S2' }), saved({ rowId: 'a', model: 'other' })]);
  assert.deepEqual(rows.map((row) => row.itemIndex), [1, 1, 2, 1, 1, 1]);
  assert.equal(rows[2]!.valueKind, 'events'); assert.equal(rows[2]!.group, 'control');
  assert.equal(rows[4]!.reviewId, 'REV2'); assert.equal(rows[4]!.tier, 'cc-by-nc');
  assert.deepEqual(rows[0]!.answer, { state: 'match', value: null, candidates: [] });
  assert.throws(() => reconstructRows([saved({ field: 'unknown' })]), /不正/);
});
test('項目復元検証は空候補と失敗 run を利用不可として扱う', () => {
  const rows = reconstructRows([saved()]);
  assert.equal(itemIndexMismatches(rows, [run([item()])]), 0);
  assert.equal(itemIndexMismatches(rows, [run([item(' ')])]), 1);
  assert.equal(itemIndexMismatches(reconstructRows([saved({ state: 'not_returned' })]), [run([item(null)])]), 0);
  assert.equal(itemIndexMismatches(reconstructRows([saved({ state: 'run_failed' })]), [run([item()], { outcome: 'request_failed' })]), 0);
  assert.equal(itemIndexMismatches(reconstructRows([saved({ state: 'not_reported' })]), [run([item(null, { notReported: true })])]), 0);
  assert.equal(itemIndexMismatches(reconstructRows([saved({ state: 'run_missing' })]), []), 0);
});
test('再現比較は許容差とキーの一致を確認し不一致の場所を返す', () => {
  assert.deepEqual(compareReproduction({ primary: 0.5 }, { primary: 0.5 + 1e-13 }), []);
  assert.equal(compareReproduction({ primary: 0.5 }, { primary: 0.6 })[0]!.path, 'primary');
  assert.equal(compareReproduction({ breakdown: { other: 1 } }, { breakdown: { other: 2 } })[0]!.path, 'breakdown.other');
  assert.equal(compareReproduction({ breakdown: { extra: 0 } }, { breakdown: {} }).length, 1);
  assert.equal(compareReproduction(null, 0).length, 1);
  assert.deepEqual(breakdown([scored('2', '7')]), { '4_other': 1 });
});
test('未返却の割合は失敗を除外し、出力上限と棄却要素を集計する', () => {
  const v1 = value(), v2 = value({ studyKey: 'cc-by/REV1/S2' });
  const runs = [run([]), run([], { runId: 'failed', studyKey: v2.studyKey, outcome: 'request_failed', tokensOut: null as unknown as number })];
  const rows = scoreValues([v1, v2], new Map(runs.map((run) => [run.studyKey, run])));
  const ledger = [{ runId: 'test', model: 'claude-haiku-5-5', failureClass: 'output_limit' }, { runId: 'other', failureClass: 'output_limit' }] as LedgerEntry[];
  const result = notReturnedAnalysis(rows, runs, ledger);
  assert.equal(result.excludedRuns, 1); assert.equal(result.notReturnedProportions.median, 1);
  assert.equal(result.bins[0]!.studies, 2); assert.equal(result.bins[0]!.eligibleStudies, 1);
  assert.equal(result.bins[0]!.pooledProportion, 1); assert.equal(result.bins[0]!.meanProportion, 1);
  assert.equal(result.nearLimitRuns, 1); assert.equal(result.outputLimitAttempts, 1);
  assert.equal(result.outputTokens.min, 18000);
  assert.equal(notReturnedAnalysis(rows.slice(0, 1), [run([], { model: 'gemini-3.8-flash', tokensOut: 60000 })], []).outputLimits[0]!.limit, 65536);
  assert.equal(notReturnedAnalysis(rows.slice(0, 1), [run([], { model: 'gpt-6.2-sol' })], []).outputLimits[0]!.limit, null);
});
test('出力トークンは実測のみを使い上限失敗試行は台帳から数える', () => {
  const runs = [run([], { tokensOut: 100 }),
    run([], { runId: 'failed', costBasis: 'measured_failure', tokensOut: 19000, outcome: 'request_failed' }),
    run([], { runId: 'estimated', costBasis: 'estimated_output_limit', tokensOut: 65536, outcome: 'request_failed' })];
  const rows = scoreValues([value()], new Map([[runs[0]!.studyKey, runs[0]!]]));
  const ledger = [{ runId: 'estimated', model: runs[0]!.model, failureClass: 'output_limit' }] as LedgerEntry[];
  const result = notReturnedAnalysis(rows, runs, ledger);
  assert.deepEqual(result.outputTokens, distribution([100, 19000]));
  assert.equal(result.unmeasuredTokenRuns, 1);
  assert.deepEqual(result.outputLimits.map((row) => row.nearLimit), [false, true, false]);
  assert.equal(result.nearLimitRuns, 1);
  assert.equal(result.outputLimitAttempts, 1);
});
test('smoke は値付き候補と明示的な未報告のみ返却に数える', () => {
  const rows = [value(), value({ field: 'experimental_sd', valueKind: 'sd' }), value({ itemIndex: 2, rowId: 'r2' })];
  const result = smokeCounts(rows, run([item(), item(null, { fieldId: 'experimental_sd', notReported: true }), item(' ', { entityKey: 'outcome:o2' })]));
  assert.equal(result.requestedItems, 2); assert.equal(result.requestedValues, 3);
  assert.equal(result.returnedItems, 1); assert.equal(result.returnedValues, 2); assert.equal(result.rawItems, 3);
});
test('脚注の数字がある評価項目と対応値を数える', () => {
  const rows = [value(), value({ field: 'experimental_sd', valueKind: 'sd', label: 'derivable' })];
  const study = { studyKey: rows[0]!.studyKey, items: [{ row_id: rows[0]!.rowId, fields: [], data_type: 'continuous', footnotes: 'n = 25' },
    { row_id: 'other', fields: [], data_type: 'continuous', footnotes: '数字なし' }] } as unknown as Study;
  assert.deepEqual(footnoteCounts({ studies: [study], values: rows }), { digitItems: 1, totalItems: 2, attachedRows: 2, reportedRows: 1 });
});
