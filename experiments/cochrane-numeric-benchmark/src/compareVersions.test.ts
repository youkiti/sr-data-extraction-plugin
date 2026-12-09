import test from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { bootstrap, mulberry32 } from './bootstrap';
import { reconstructRows, type SavedValue } from './analyses';
import { assertSameValues, calculatedValues, compare, loadInput, drawStudies, pooled, verdict, type InputRun, type Interval } from './compareVersions';
import { sensitivity } from './score';
import type { RunRecord } from './runner';

function input(states: SavedValue['state'][] = ['match', 'wrong_value', 'match']): InputRun {
  const rows = reconstructRows(states.map((state, i) => ({ model: 'model', studyKey: `cc-by/R${i < 2 ? 1 : 2}/S${i}`,
    rowId: `row${i}`, field: 'experimental_mean', label: 'reported', state, errorCategory: null })));
  return { label: 'synthetic', outputsDir: 'outputs', promptVersion: 17, rows, ledger: [],
    runs: rows.map((row) => ({ studyKey: row.studyKey, promptVersion: 17, model: 'model', runId: row.studyKey,
      outcome: 'ok', items: [], elapsedMs: 0 }) as unknown as RunRecord) };
}
function asV18(run: InputRun): InputRun {
  return { ...run, label: 'v18', promptVersion: 18, runs: run.runs.map((item) => ({ ...item, promptVersion: 18 })) };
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
test('同じ採点結果は全指標で差と区間がゼロになる', () => {
  const run = input();
  run.rows[0]!.label = 'derivable';
  run.rows[1]!.label = 'not_in_documents';
  run.rows[2]!.answer.candidates = [{ fieldId: 'experimental_mean', entityKey: 'unused', value: '1', notReported: false, quote: '1', anchorStatus: 'exact' }];
  const result = compare([run], [asV18(run)], options);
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
  const current = compare([a], [asV18(b)], options);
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
  assert.throws(() => compare([mixed], [asV18(a)], options), /版数が混在/);
  const another = input(); another.label = 'another'; another.promptVersion = 18; another.runs.forEach((run) => { run.promptVersion = 18; });
  assert.throws(() => compare([a, another], [a], options), /版数が混在/);
});
test('計算値を導出レコード単位で集計し、直接記載候補を除く', () => {
  const run = input(['match']);
  const item = { fieldId: 'experimental_mean', entityKey: 'unused', value: '2', notReported: false, quote: '1', anchorStatus: 'exact' };
  run.rows[0]!.answer.candidates = [item];
  assert.equal(calculatedValues(run.rows).cells, 0);
  run.rows[0]!.answer.candidates = [Object.assign({}, item, { derivation: { derivationId: 'd', formula: 'a+a', inputs: [] }, forcedLowReasons: [] }),
    Object.assign({}, item, { derivation: { derivationId: 'd', formula: 'a+a', inputs: [] }, forcedLowReasons: ['derivation_mismatch'], anchorStatus: 'failed' })];
  const stats = calculatedValues(run.rows);
  assert.equal(stats.records, 1); assert.equal(stats.cells, 1); assert.equal(stats.recomputeMatch, 0); assert.equal(stats.allInputsAnchored, 0);
  assert.equal(stats.byLabel.reported!.match, 1);
});
test('導出の共有・複数 ID・ID 欠落を個別に数える', () => {
  const run = input(['match', 'match']);
  const base = { fieldId: 'experimental_mean', entityKey: 'unused', value: '2', notReported: false, quote: '1', anchorStatus: 'exact' };
  const derived = (id?: string) => Object.assign({}, base, { derivation: { derivationId: id, formula: 'a+a', inputs: [] } });
  const shared = derived('shared');
  run.rows[0]!.answer.candidates = [shared, derived('other'), derived(), derived(), { ...base, anchorStatus: 'failed' }];
  run.rows[1]!.answer.candidates = [shared];
  const stats = calculatedValues(run.rows);
  assert.equal(stats.cells, 2); assert.equal(stats.records, 4);
  assert.equal(stats.recomputeMatch, 4); assert.equal(stats.allInputsAnchored, 4);
  assert.equal(stats.recomputeMatchShare, 1); assert.equal(stats.allInputsAnchoredShare, 1);
});
test('指定側の版数と絶対 run パスの重複を検証し、少数反復を警告する', () => {
  const a = input(), b = asV18(input());
  assert.throws(() => compare([a], [{ ...input(), label: 'other17' }], options), /版数/);
  assert.throws(() => compare([b], [b], options), /版数/);
  assert.throws(() => compare([a, { ...a, outputsDir: 'outputs/../outputs' }], [b], options), /重複/);
  assert.throws(() => compare([a], [{ ...b, label: a.label }], options), /重複/);
  const warnings: unknown[][] = [];
  const original = console.warn;
  console.warn = (...args) => { warnings.push(args); };
  try {
    const result = compare([a], [b], options);
    assert.equal(warnings.length, 2);
    assert.ok(!('strata' in result.versions.v17.perRun[0]!.metrics));
    assert.ok(!('breakdown' in result.versions.v17.perRun[0]!.metrics));
    assert.ok('failedRuns' in result.versions.v17.perRun[0]!.metrics);
  } finally { console.warn = original; }
});
test('保存状態と run の不一致件数、summary のラベル・版数を検証する', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'compare-versions-'));
  try {
    await mkdir(path.join(dir, 'runs-sample'));
    await mkdir(path.join(dir, 'scores-sample'));
    const saved = { model: 'model', studyKey: 'cc-by/R1/S0', rowId: 'row', field: 'experimental_mean', label: 'reported', state: 'not_returned', errorCategory: null };
    const run = { ...input().runs[0]!, reviewId: 'R1', items: [] };
    await writeFile(path.join(dir, 'runs-sample', 'run.json'), JSON.stringify(run));
    await writeFile(path.join(dir, 'runs-sample', '_ledger.jsonl'), '');
    const valuesFile = path.join(dir, 'scores-sample', 'values.jsonl');
    await writeFile(valuesFile, JSON.stringify(saved));
    assert.equal((await loadInput(`sample@${dir}`, 'model')).rows.length, 1);
    await writeFile(valuesFile, JSON.stringify({ ...saved, state: 'match' }));
    await assert.rejects(loadInput(`sample@${dir}`, 'model'), /不一致: 1 件/);
    const candidate = { fieldId: saved.field, entityKey: 'outcome:o1', value: '2', notReported: false, quote: '2', anchorStatus: 'exact' };
    for (const [state, items, outcome] of [
      ['match', [candidate], 'ok'], ['wrong_value', [candidate], 'ok'],
      ['multiple_values', [candidate, { ...candidate, value: '3' }], 'ok'],
      ['not_reported', [{ ...candidate, value: null, notReported: true }], 'ok'],
      ['run_failed', [candidate], 'request_failed'],
    ] as const) {
      await writeFile(valuesFile, JSON.stringify({ ...saved, state }));
      await writeFile(path.join(dir, 'runs-sample', 'run.json'), JSON.stringify({ ...run, items, outcome }));
      assert.equal((await loadInput(`sample@${dir}`, 'model')).rows[0]!.answer.state, state);
    }
    await writeFile(path.join(dir, 'runs-sample', 'run.json'), JSON.stringify(run));
    await writeFile(valuesFile, JSON.stringify(saved));
    for (const inputs of [{ runLabel: 'other', promptVersion: 17 }, { runLabel: 'sample', promptVersion: 18 }]) {
      await writeFile(path.join(dir, 'scores-sample', 'summary.json'), JSON.stringify({ inputs }));
      await assert.rejects(loadInput(`sample@${dir}`, 'model'), /summary.json/);
    }
    await writeFile(path.join(dir, 'scores-sample', 'summary.json'), JSON.stringify({ inputs: { runLabel: 'sample', promptVersion: 17 } }));
    assert.equal((await loadInput(`sample@${dir}`, 'model')).promptVersion, 17);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('判定の境界は主指標だけが厳密不等号になる', () => {
  const interval = (point: number): Interval => ({ point, lower: point, upper: point });
  const d = { primary: interval(-0.02), micro: interval(0), wrongValueRate: interval(0),
    answerRateNotInDocuments: interval(0.01), derivableMatch: interval(0), anchorSuccessRate: interval(-0.02) };
  assert.equal(verdict(d).regression, 'yes');
  assert.equal(verdict(d).notInDocuments, true); assert.equal(verdict(d).anchor, true);
  d.primary.lower = 0.93 - 0.95;
  d.anchorSuccessRate.point = d.anchorSuccessRate.lower = 0.96 - 0.98;
  d.answerRateNotInDocuments.point = d.answerRateNotInDocuments.upper = 0.98 - 0.97;
  assert.equal(verdict(d).primary, false);
  assert.equal(verdict(d).anchor, true); assert.equal(verdict(d).reference.anchor, true);
  assert.equal(verdict(d).notInDocuments, true); assert.equal(verdict(d).reference.notInDocuments, true);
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
  const current = compare([a], [asV18(b)], options);
  assert.equal(current.bootstrap.omittedReviewDraws, old.omittedReviewDraws);
  assert.ok(current.bootstrap.omittedReviewDraws > 0);
  assert.equal(current.differences.primary.emptyReplicates, old.emptyReplicates);
  assert.equal(current.differences.primary.lower, old.difference!.lower);
  assert.equal(current.differences.primary.upper, old.difference!.upper);
});
