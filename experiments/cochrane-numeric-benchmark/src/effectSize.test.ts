import assert from 'node:assert/strict';
import test from 'node:test';
import { checkRow, checkTotals } from './effectSize';
import type { PlotAnalysis, PlotRow } from './forestPlot';

function row(estimate: string, lower: string, upper: string): PlotRow {
  return { rowId: '1.1#1', page: 1, study: '架空', subgroup: '甲', markers: [], weight: null, problem: null,
    experimental: { cases: '10', n: '50' }, control: { cases: '5', n: '50' }, effect: { estimate, lower, upper } };
}
const binary = (r: PlotRow, measure = 'Risk Ratio') => checkRow({ kind: 'dichotomous', measure, method: 'M-H' }, r);
const cont = (r: PlotRow, measure = 'Mean Difference') => checkRow({ kind: 'continuous', measure, method: 'IV' }, r);

test('両群各50人、イベント10件と5件の推定値と信頼区間', () => {
  assert.equal(binary(row('2.000', '0.73621', '5.43325')).status, 'verified');
  assert.equal(binary(row('2.25', '0.70894', '7.14098'), 'Odds Ratio').status, 'verified');
  assert.equal(binary(row('2.17379', '0.72919', '6.48030'), 'Peto Odds Ratio').status, 'verified');
  assert.equal(binary(row('0.100', '-0.03859', '0.23859'), 'Risk Difference').status, 'verified');
});

test('平均差と標準化平均差、入力の丸めと標準誤差ゼロ', () => {
  const r = row('2.000', '1.21601', '2.78399');
  r.experimental = { mean: '5', sd: '2', n: '50' };
  r.control = { mean: '3', sd: '2', n: '50' };
  assert.equal(cont(r).status, 'verified');
  r.effect = row('0.99233', '0.57598', '1.40868').effect;
  assert.equal(cont(r, 'Std. Mean Difference').status, 'verified');
  r.effect = row('2.20', '1.42', '2.98').effect;
  assert.equal(cont(r).status, 'verified_input_rounding');
  r.experimental.mean = '5.00';
  r.control.mean = '3.00';
  assert.equal(cont(r).reason, 'effect_mismatch');
  r.effect = 'not_estimable';
  r.experimental.sd = r.control.sd = '0';
  assert.equal(cont(r).status, 'not_estimable_consistent');
  assert.equal(cont(r, 'SMD').status, 'not_estimable_consistent');
});

test('ゼロセル補正と両群のイベントがない場合、全員の場合', () => {
  const r = row('0.09091', '0.00516', '1.60164');
  r.experimental.cases = '0';
  assert.equal(binary(r).zeroCell, true);
  assert.equal(binary(r).status, 'verified');
  r.control.cases = '0';
  r.effect = 'not_estimable';
  assert.equal(binary(r).status, 'not_estimable_consistent');
  r.effect = row('0.00', '-0.04', '0.04').effect;
  assert.equal(binary(r, 'RD').status, 'verified');
  r.control.cases = r.experimental.cases = '50';
  r.effect = row('1.00', '1.00', '1.00').effect;
  assert.equal(binary(r).status, 'verified');
  r.effect = row('1.00', '0.96', '1.04').effect;
  assert.equal(binary(r).status, 'verified');
  r.effect = 'not_estimable';
  assert.equal(binary(r, 'OR').status, 'not_estimable_consistent');
});

test('照合不能の理由と不正な人数を区別する', () => {
  const r = row('3.00', '0.01', '3.10');
  assert.equal(binary(r).reason, 'effect_mismatch');
  assert.equal(binary(r, 'Rate Ratio').reason, 'unsupported_measure');
  r.effect = row('2.00', '0.01', '3.10').effect;
  assert.equal(binary(r).reason, 'interval_mismatch');
  r.effect = null;
  assert.equal(binary(r).reason, 'no_printed_effect');
  r.effect = 'not_estimable';
  assert.equal(binary(r).reason, 'not_estimable_mismatch');
  for (const cases of ['51', '1.2', '-1', '文字']) {
    r.experimental.cases = cases;
    assert.equal(binary(r).reason, 'invalid_number');
  }
  r.experimental = { n: '0', cases: '1' };
  assert.equal(binary(r).reason, 'invalid_number');
  r.experimental.cases = '0';
  assert.equal(binary(r).status, 'not_estimable_consistent');
  delete r.experimental.cases;
  assert.equal(binary(r).reason, 'missing_cell');
});

test('重複行を含めて小計と全体を照合し、欠測をゼロとしない', () => {
  const r = row('2', '1', '5');
  const a: PlotAnalysis = { analysisId: '1.1', comparison: '', outcome: '', kind: 'dichotomous', measure: 'RR',
    method: '', model: '', experimentalLabel: '', controlLabel: '', pages: [1], footnotes: {}, genericRows: 0,
    problems: [], rows: [r, { ...r, subgroup: '乙', experimental: { n: '50', cases: '0' } }],
    totals: [{ scope: 'subtotal', subgroup: '甲', experimental: { n: '50' }, control: { n: '50' } },
      { scope: 'total', subgroup: null, experimental: { n: '100', cases: '10' }, control: { n: '100', cases: '10' } }] };
  assert.deepEqual(checkTotals(a).map(c => c.ok), Array(6).fill(true));
  delete a.rows[1]!.experimental.cases;
  a.totals[0]!.control.n = '49';
  assert.deepEqual(checkTotals(a).filter(c => !c.ok).map(c => c.field), ['control_n', 'experimental_cases']);
});

test('片群の全員に起きたときの補正、標準偏差ゼロの推定不能、推定不能の行を除く合計', () => {
  // (20.5/21) / (10.5/21) = 1.952、SE = sqrt(1/20.5 - 1/21 + 1/10.5 - 1/21)
  const r = row('1.95', '1.27', '3.01');
  r.experimental = { cases: '20', n: '20' };
  r.control = { cases: '10', n: '20' };
  assert.equal(binary(r).status, 'verified');
  const m = row('0', '0', '0');
  m.experimental = { mean: '5', sd: '0', n: '1' };
  m.control = { mean: '4', sd: '2', n: '4' };
  m.effect = 'not_estimable';
  assert.equal(cont(m).status, 'not_estimable_consistent');
  const zero = { ...row('0', '0', '0'), effect: 'not_estimable' as const,
    experimental: { cases: '0', n: '7' }, control: { cases: '0', n: '8' } };
  const total = (n: string, c: string) => ({ rows: [row('2', '1', '5'), zero],
    totals: [{ scope: 'total', subgroup: null, experimental: { n }, control: { n: c } }] }) as unknown as PlotAnalysis;
  assert.deepEqual(checkTotals(total('50', '50')).map(c => c.ok), [true, true]);
  assert.deepEqual(checkTotals(total('57', '58')).map(c => c.ok), [true, true]);
  assert.deepEqual(checkTotals(total('56', '58')).map(c => c.ok), [false, true]);
});

test('推定値と両端を同じ推定値・標準誤差で再現できる場合だけ丸めを認める', () => {
  const r = row('0.10', '-1.02', '1.02');
  r.experimental = r.control = { mean: '0.0', sd: '1.0', n: '10' };
  assert.equal(cont(r).reason, 'effect_mismatch');
  r.effect = row('0.08', '-0.80', '0.96').effect;
  assert.equal(cont(r).status, 'verified_input_rounding');
});
