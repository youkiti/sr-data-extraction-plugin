import test from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, mulberry32 } from './bootstrap';
import { reconstructRows, type SavedValue } from './analyses';
import { assertSameValues, calculatedValues, compare, drawStudies, pooled, verdict, type InputRun, type Interval } from './compareVersions';
import { sensitivity } from './score';
import type { RunRecord } from './runner';

function input(states: SavedValue['state'][] = ['match', 'wrong_value', 'match']): InputRun {
  const rows = reconstructRows(states.map((state, i) => ({ model: 'model', studyKey: `cc-by/R${i < 2 ? 1 : 2}/S${i}`,
    rowId: `row${i}`, field: 'experimental_mean', label: 'reported', state, errorCategory: null })));
  return { label: 'synthetic', outputsDir: 'outputs', promptVersion: 17, rows, ledger: [],
    runs: rows.map((row) => ({ studyKey: row.studyKey, promptVersion: 17, model: 'model', runId: row.studyKey,
      outcome: 'ok', items: [], elapsedMs: 0 }) as unknown as RunRecord) };
}
const options = { seed: 20261122, replicates: 2000 };
test('単一反復の主指標は既存の sensitivity と一致する', () => {
  const run = input();
  assert.equal(pooled([run]).primary, sensitivity(run.rows).primary);
  assert.equal(pooled([run]).micro, sensitivity(run.rows).micro);
});
test('反復の一致を平均し、率は分子と分母をプールする', () => {
  const a = input(), b = input(['wrong_value', 'wrong_value', 'wrong_value']);
  assert.equal(pooled([a, b]).primary, 0.375);
  assert.equal(pooled([a, b]).micro, 1 / 3);
  const absentA = input(['match']), absentB = input(['not_reported']);
  absentA.rows[0]!.label = absentB.rows[0]!.label = 'not_in_documents';
  assert.equal(pooled([absentA, absentB]).answerRateNotInDocuments, 0.5);
  const quote = { fieldId: 'experimental_mean', entityKey: 'unused', value: '1', notReported: false, quote: '1', anchorStatus: 'exact' };
  a.rows[0]!.answer.candidates = [quote];
  b.rows[0]!.answer.candidates = [{ ...quote, anchorStatus: 'failed' }, { ...quote, anchorStatus: null }];
  assert.equal(pooled([a, b]).anchorSuccessRate, 1 / 3);
});
test('同じ版数の結果は全指標で差と区間がゼロになる', () => {
  const run = input();
  run.rows[0]!.label = 'derivable';
  run.rows[1]!.label = 'not_in_documents';
  run.rows[2]!.answer.candidates = [{ fieldId: 'experimental_mean', entityKey: 'unused', value: '1', notReported: false, quote: '1', anchorStatus: 'exact' }];
  const result = compare([run], [run], options);
  for (const difference of Object.values(result.differences)) {
    assert.equal(difference.point, 0);
    assert.equal(difference.lower, 0);
    assert.equal(difference.upper, 0);
  }
});
test('復元抽出の順序を揃え、既存 bootstrap の対応差を再現する', () => {
  const a = input(), b = input(['wrong_value', 'match', 'wrong_value']);
  const random = mulberry32(options.seed), referenceRandom = mulberry32(options.seed);
  for (let i = 0; i < 20; i++) {
    const reference = Array.from({ length: 2 }, () => {
      const review = Math.floor(referenceRandom() * 2);
      const pool = review === 0 ? ['cc-by/R1/S0', 'cc-by/R1/S1'] : ['cc-by/R2/S2'];
      return pool.map(() => pool[Math.floor(referenceRandom() * pool.length)]!);
    });
    assert.deepEqual(drawStudies(a.rows, random), reference);
  }
  const old = bootstrap(['a', 'b'], new Map([['a', a.rows], ['b', b.rows]]), options);
  const current = compare([a], [b], options);
  assert.equal(current.differences.primary.point, old.difference!.point);
  assert.equal(current.differences.primary.lower, old.difference!.lower);
  assert.equal(current.differences.primary.upper, old.difference!.upper);
  assert.equal(current.bootstrap.omittedReviewDraws, old.omittedReviewDraws);
});
test('値集合・ラベル・run 欠落・版数混在を拒否する', () => {
  const a = input(), b = input();
  b.rows.pop();
  assert.throws(() => assertSameValues([a, b]), /値集合/);
  const c = input(); c.rows[0]!.label = 'derivable';
  assert.throws(() => compare([a], [c], options), /参照ラベル/);
  const missing = input(); missing.runs.pop();
  assert.throws(() => compare([a], [missing], options), /run がありません/);
  const mixed = input(); mixed.runs[0]!.promptVersion = 18;
  assert.throws(() => compare([a], [mixed], options), /版数が混在/);
  const another = input(); another.promptVersion = 18; another.runs.forEach((run) => { run.promptVersion = 18; });
  assert.throws(() => compare([a, another], [a], options), /版数が混在/);
});
test('計算値を値単位で検出し、旧版のキー欠落は null と扱う', () => {
  const run = input(['match']);
  const item = { fieldId: 'experimental_mean', entityKey: 'unused', value: '2', notReported: false, quote: '1', anchorStatus: 'exact' };
  run.rows[0]!.answer.candidates = [item];
  assert.equal(calculatedValues(run.rows).cells, 0);
  run.rows[0]!.answer.candidates = [Object.assign({}, item, { derivation: { derivationId: 'd', formula: 'a+a', inputs: [] }, forcedLowReasons: [] }),
    Object.assign({}, item, { derivation: { derivationId: 'd', formula: 'a+a', inputs: [] }, forcedLowReasons: ['derivation_mismatch'], anchorStatus: 'failed' })];
  const stats = calculatedValues(run.rows);
  assert.equal(stats.cells, 1); assert.equal(stats.recomputeMatch, 0); assert.equal(stats.allInputsAnchored, 0);
  assert.equal(stats.byLabel.reported!.match, 1);
});
test('判定の境界は主指標だけが厳密不等号になる', () => {
  const interval = (point: number): Interval => ({ point, lower: point, upper: point });
  const d = { primary: interval(-0.02), micro: interval(0), wrongValueRate: interval(0),
    answerRateNotInDocuments: interval(0.01), derivableMatch: interval(0), anchorSuccessRate: interval(-0.02) };
  assert.equal(verdict(d).regression, 'yes');
  assert.equal(verdict(d).notInDocuments, true); assert.equal(verdict(d).anchor, true);
  d.primary.lower = -0.019999;
  assert.equal(verdict(d).regression, 'no');
  d.answerRateNotInDocuments.point = 0.010001;
  assert.equal(verdict(d).regression, 'yes');
  d.answerRateNotInDocuments.point = 0.01; d.anchorSuccessRate.point = -0.020001;
  assert.equal(verdict(d).regression, 'yes');
});
test('reported がゼロの抽出を既存処理と同じ回数だけ除外する', () => {
  const a = input(), b = input(['wrong_value', 'match', 'wrong_value']);
  a.rows[2]!.label = b.rows[2]!.label = 'derivable';
  const old = bootstrap(['a', 'b'], new Map([['a', a.rows], ['b', b.rows]]), options);
  const current = compare([a], [b], options);
  assert.equal(current.bootstrap.omittedReviewDraws, old.omittedReviewDraws);
  assert.ok(current.bootstrap.omittedReviewDraws > 0);
  assert.equal(current.differences.primary.emptyReplicates, old.emptyReplicates);
  assert.equal(current.differences.primary.lower, old.difference!.lower);
  assert.equal(current.differences.primary.upper, old.difference!.upper);
});
