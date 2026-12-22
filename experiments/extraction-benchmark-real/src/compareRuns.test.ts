import assert from 'node:assert/strict';
import test from 'node:test';
import { countOutcome, itemEstimate, outcomeEstimate, paired, parseArgs, summary, validateRuns } from './compareRuns';
import { prepareInput, type RawRun } from './compareVersions';
import type { GoldRow } from './validateGold';

const ids = ['a', 'b'];
const row: GoldRow = { field_id: 'or_mean', entity_key: 'outcome:tst|arm:1|time:post', value_gold: '4',
  not_reported: false, acceptable_values: [], source_page: null, source_quote: null, note: null };
const item = { fieldId: row.field_id, entityKey: row.entity_key, value: '4', notReported: false,
  anchor: null, quote: null };
const run = { error: null, formatError: null, items: [item] };

test('反復を平均し、論文平均と行の割合を分ける', () => {
  const a = [row, { ...row, field_id: 'or_sd', not_reported: true, value_gold: null }];
  const b = [row, { ...row, field_id: 'or_sd' }, { ...row, field_id: 'or_n' }];
  const extra = { ...run, items: [item, { ...item, fieldId: 'or_sd' }] };
  const missing = { ...run, items: [] };
  const first = new Map([['a', countOutcome(a, extra)], ['b', countOutcome(b, missing)]]);
  const second = new Map([['a', countOutcome(a, { ...run, error: '失敗' })], ['b', countOutcome(b, missing)]]);
  const estimate = outcomeEstimate([first, second]);
  const values = estimate(ids);
  assert.equal(values['paper.correct'], 0.25);
  assert.equal(values['rows.correct'], 1 / 8);
  assert.equal(values['paper.run_failed'], 0.25);
  assert.equal(values['rows.omitted'], 6 / 8);
  assert.equal(values['rows.foundSameArm'], 1 / 8);
  assert.equal(values['paper.nr_gave_value'], 0.5);
  assert.equal(estimate(['b'])['rows.nr_gave_value'], null);
  const diff = paired(ids, estimate, outcomeEstimate([first]));
  assert.deepEqual(diff['paper.correct'], { point: 0.25, lower: 0, upper: 0.5 });
  assert.deepEqual(diff['rows.omitted'], { point: 0, lower: 0, upper: 0 });
});

test('別時点で見つけた値と、誤答・記載なしの区別', () => {
  const items = [{ ...item, value: '3' }, { ...item, entityKey: 'outcome:tst|arm:1|time:long' }];
  const counts = countOutcome([row], { ...run, items });
  assert.equal(counts.wrong_value, 1);
  assert.equal(counts.foundSameArm, 1);
  assert.equal(countOutcome([row], { ...run, items: [{ ...item, notReported: true }] }).said_not_reported, 1);
});

test('項目の正確度は反復と論文を平均し、復元抽出の重複も数える', () => {
  const gold = new Map(ids.map((id) => [id, { pdf_id: id, pmcid: '', schema_version: 1,
    created_by: '', created_at: '', rows: [row] }]));
  const inputs = ['one', 'two'].map((label) => {
    const runs: RawRun[] = ids.map((pdfId) => ({ ...run, pdfId, runId: pdfId, model: 'm', promptVersion: 1,
      repeat: 1, elapsedMs: 5, tokensIn: null, tokensOut: null, costUsd: null, inputMode: 'text_only',
      items: [{ ...item, value: pdfId === 'a' && label === 'one' ? '4' : '2' }] }));
    return prepareInput(label, runs, 1, gold, ids, 'benchmark-schema.json',
      () => ({ costUsd: null, usedRecordedCost: true }));
  });
  const estimate = itemEstimate(inputs);
  assert.equal(estimate(ids).accuracy, 0.25);
  assert.equal(estimate(['a', 'a']).accuracyNumeric, 0.5);
  assert.equal(Object.keys(estimate(ids)).length, 6);
});

test('台帳は再試行と費用不明も含め、台帳がなければ合計を出さない', () => {
  const runs = [{ ...run, elapsedMs: 10, servedProvider: 'test' }, { ...run, formatError: '失敗', elapsedMs: 40 }];
  assert.deepEqual(summary(runs, [[{ costUsd: 1 }, { costUsd: null }], [{ costUsd: 2 }]]),
    { cost: { costUsd: 3, unknown: 1 }, medianMs: 25, failed: 1, providers: { test: 1, 不明: 1 } });
  assert.equal(summary(runs, [[]]).cost, null);
});

test('群の指定と論文・版・モデルの照合', () => {
  const args = ['--mode', 'outcome', '--group', '旧=m@1:a,b', '--group', '新=x/y@2:c',
    '--pair', '旧,新', '--out', 'result'];
  const g = parseArgs(args).groups[0]!;
  assert.deepEqual(g.labels, ['a', 'b']);
  assert.throws(() => parseArgs([...args, '--pair', '旧,別']));
  assert.throws(() => parseArgs([...args, '--group', '別=m@1:../bad']));
  const a = { pdfId: 'a', model: 'm', promptVersion: 1 };
  const b = { ...a, pdfId: 'b' };
  validateRuns([a, b], ids, g);
  for (const runs of [[a], [a, a], [a, { ...b, model: 'x' }], [a, { ...b, promptVersion: 2 }]]) {
    assert.throws(() => validateRuns(runs, ids, g));
  }
});
