import assert from 'node:assert/strict';
import test from 'node:test';
import type { PlotAnalysis, PlotRow } from './forestPlot';
import type { RowCheck } from './effectSize';
import { allocate, buildTask, rowsOf, type PlotFile } from './rulesSelect';

function row(rowId: string, study = '架空'): PlotRow & { check: RowCheck } {
  return { rowId, study, page: 1, subgroup: '1.3.1 全体', markers: [], weight: null, effect: null,
    problem: null, experimental: { cases: '3', n: '12' }, control: { cases: '4', n: '20' },
    check: { status: 'verified', reason: null, computed: null, zeroCell: false } };
}
function analysis(id: string, rows = [row(id)], edits: Partial<Omit<PlotAnalysis, 'rows'>> = {}) {
  return { analysisId: id, comparison: '群間', outcome: '痛み', kind: 'dichotomous' as const,
    experimentalLabel: '群甲', controlLabel: '群乙', measure: '', method: '', model: '', pages: [1],
    footnotes: {}, totals: [], genericRows: 0, problems: [], ...edits, rows };
}
const build = (analyses: PlotFile['analyses'], cap = 44) =>
  buildTask('架空', { review: 'r', analyses }, 'r__x', 1, cap);

test('空白やダッシュの種類と全角を吸収し、部分一致と不適格行を除く', () => {
  const rows = [row('1', '研　究‑Ａ—B'), row('2', '研究AB続'), row('3', '研究AB'), row('4', '研究AB')];
  rows[2]!.problem = '欠損';
  rows[3]!.check.status = 'unverified';
  const plots = { review: 'r', analyses: [analysis('a', rows), analysis('b', rows, { kind: 'generic' })] };
  assert.deepEqual(rowsOf('研究 a-b', plots).map(e => e.row.rowId), ['1']);
});

test('補充と除外時の解放、同一試験と予約の排除、値に依存しない再現性', () => {
  const groups = [['t'], ['t', 'u', 'u', 'v', 'w', 'x'], ['t', 'y', 'z']];
  const candidates = groups.flatMap((ts, i) => ts.map((trial, j) =>
    ({ review: String(i), study: '架空' + j, trial, pmcids: trial === 'w' ? [] : ['文書'] })));
  const plots = new Map<string, PlotFile>();
  for (const review of ['0', '1', '2']) plots.set(review, { review, analyses: [
    analysis(review, candidates.filter(c => c.review === review && c.trial !== 'x').map(c => row(c.study, c.study))),
  ] });
  const input = { reviews: ['0', '1'], replacements: ['2'], candidates, plots, reservedTrials: ['v'],
    seed: 42, maxStudies: 7, practice: 1, minScore: 1 };
  const result = allocate(input);
  assert.equal(result.dropped[0]!.eligible, 1);
  assert.deepEqual(result.accepted.map(d => d.review), ['1', '2']);
  const [first, second] = result.accepted;
  assert.deepEqual(first!.skipped.map(s => s.reason).sort(), ['no_eligible_row', 'no_text', 'same_trial', 'same_trial']);
  assert.deepEqual(second!.skipped, [{ study: '架空0', reason: 'same_trial' }]);
  assert.equal(first!.practice.length, 1);
  assert.equal(first!.score.length, 1);
  plots.get('1')!.analyses[0]!.rows[0]!.experimental.n = '99';
  assert.deepEqual(allocate({ ...input, candidates: [...candidates].reverse() }), result);
  assert.deepEqual(allocate({ ...input, reviews: ['1'] }).accepted[0], first);
});

test('群の左右を入れ替えても人数と包含関係のある結果を統合し、別の結果では人数だけ統合する', () => {
  const b = row('b');
  [b.control, b.experimental] = [b.experimental, b.control];
  const t = build([analysis('a'), analysis('b', [b], { experimentalLabel: '群 乙', controlLabel: '群甲', outcome: '強い 痛み' }),
    analysis('c', undefined, { outcome: '疲労' })]);
  assert.equal(t.cells, 6);
  assert.deepEqual(t.merged[0], { kept: { row_id: 'a', field: 'control_cases' },
    dropped: { row_id: 'b', field: 'experimental_cases' } });
  assert.deepEqual(t.items[1]!.fields, ['experimental_cases', 'control_cases']);
  assert.equal(t.gold.b, undefined);
});

test('時点、人数、群が違う場合は統合しない', () => {
  const b = row('b');
  b.experimental.n = '13';
  assert.equal(build([analysis('a'), analysis('b', [b], { controlLabel: '群丙' })]).cells, 8);
  const times = ['6 months', '12-month', '1 to 6 months', '24 h'];
  assert.equal(build(times.map(t => analysis(t, undefined, { outcome: t }))).cells, 16);
  assert.equal(build(['6 months', '6-month'].map(t => analysis(t, [{ ...row(t), subgroup: t }]))).cells, 4);
});

test('平均と標準偏差は表示桁を無視し、正解には印字を残す', () => {
  const rows = ['1.20', '1.2'].map((mean, i) => ({ ...row(String(i)),
    experimental: { mean, n: '10', sd: '2' }, control: { mean, n: '11', sd: '3' } }));
  const t = build([analysis('a', rows, { kind: 'continuous' })]);
  assert.equal(t.cells, 6);
  assert.equal(t.gold['0']!.experimental_mean, '1.20');
  assert.equal(t.ambiguousRows, 2);
});

test('同じ解析で層が異なるときは人数だけを統合する', () => {
  const rows = ['男性', '女性'].map(subgroup => ({ ...row(subgroup), subgroup }));
  const t = build([analysis('a', rows)]);
  assert.equal(t.cells, 6);
  assert.deepEqual(t.items[1]!.fields, ['experimental_cases', 'control_cases']);
});

test('脚注中の独立した正解は一桁でも隠す', () => {
  const a = row('a');
  a.markers = ['a', 'b', 'c'];
  const t = build([analysis('a', [a], { footnotes: { a: '計12人', b: '312人', c: '3件' } })]);
  assert.equal(t.maskedFootnotes, 2);
  assert.equal(t.items[0]!.footnotes, '312人');
  assert.equal(t.items[0]!.subgroup, '全体');
});

test('統合後の項目を切らずに上限を守り文書順に戻す', () => {
  const a = Array.from({ length: 13 }, (_, i) => analysis(String(i), undefined, { outcome: i + ' h' }));
  const t = build(a);
  assert.equal(t.cellsBeforeCap, 52);
  assert.equal(t.cells, 44);
  const ids = t.items.map(item => Number(item.row_id));
  assert.deepEqual(ids, [...ids].sort((x, y) => x - y));
  assert.equal(build(a, 7).cells, 4);
  assert.throws(() => build(a, 3));
});
