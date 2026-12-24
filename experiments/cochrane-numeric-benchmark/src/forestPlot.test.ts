import assert from 'node:assert/strict';
import test from 'node:test';
import { parseForestPlots, type TextItem } from './forestPlot';

const item = (x: number, y: number, str: string, width = 20, size = 6): TextItem => ({ x, y, str, width, size });
const title = (y: number, id: string, outcome: string) =>
  item(30, y, 'Analysis ' + id + '. Comparison 1: 架空群, Outcome 2: ' + outcome, 300, 10);
const columns = (y: number, ...values: string[]) => values.flatMap((s, k) =>
  s ? [item(120 + 35*k, y, s)] : []);
const head = (y: number) => [item(20, y, 'Study or Subgroup', 60), ...columns(y, 'Events', 'Total', 'Events', 'Total'),
  item(260, y, 'Weight'), item(300, y, 'M-H, Fixed, 95% CI', 70)];

test('列順の断片から折り返し、脚注記号、続きのページと小計を復元する', () => {
  const items = [
    title(740, '1.2', 'Low-'), item(30, 728, 'density', 50, 10), item(30, 716, '測定', 40, 10),
    item(130, 700, '介入'), item(205, 700, '対照'), item(310, 700, 'Risk Ratio', 50),
    item(420, 700, 'Risk Ratio', 50), ...head(690),
    item(20, 680, '1.2.1 架空群'), item(20, 670, '架空甲 2081a', 48), item(69, 670, 'a', 3, 3.8),
    item(73, 670, 'b', 3, 3.8), item(137, 670, '2', 5), ...columns(670, '', '1,200', '1', '600'),
    item(267, 670, '12%'), item(300, 670, '1.00'), item(325, 670, '[0.1 , 10.0]'), item(430, 670, '?'),
    item(20, 660, '(Thailand) (1)'), item(20, 650, '架空乙 2082 (2)'), ...columns(650, '0', '', '0', '14'),
    item(300, 650, 'Not estimable'), item(20, 20, 'Copyright'),
  ].sort((a, b) => a.x - b.x);
  const next = [item(20, 790, '上部'), item(20, 740, 'Analysis 1.2.', 80, 10), item(110, 740, '(Continued)'),
    item(20, 720, '架空丙 2083'), ...columns(720, '0', '12', '0', '15'), item(300, 720, 'Not estimable'),
    item(20, 710, 'Subtotal (Wald'), item(75, 710, 'a', 3, 3.8), item(80, 710, ')'),
    ...columns(710, '', '1212', '', '629'), item(20, 700, 'Total events:'), ...columns(700, '2', '', '1'),
    item(20, 690, 'Heterogeneity: 略'), item(20, 680, 'Test for 略'), item(300, 670, '0.1'),
    item(20, 660, 'Favours 甲'), item(20, 650, 'Footnotes'), item(20, 640, '(1) 注記'),
    item(20, 630, '続き'), item(20, 620, 'a', 3, 3.8), item(25, 620, '別の注記'),
    item(20, 610, 'Risk of bias legend'), item(20, 600, '(A) 凡例')];
  const plots = parseForestPlots([{ page: 1, items }, { page: 2, items: next }]);
  assert.equal(plots.length, 1);
  const a = plots[0]!;
  assert.deepEqual([a.comparison, a.outcome, a.experimentalLabel, a.controlLabel, a.measure, a.method, a.model],
    ['架空群', 'Low-density 測定', '介入', '対照', 'Risk Ratio', 'M-H', 'Fixed']);
  assert.deepEqual(a.pages, [1, 2]);
  assert.equal(a.rows.length, 3);
  assert.deepEqual(a.rows[0], { rowId: '1.2#1', page: 1, subgroup: '1.2.1 架空群', study: '架空甲 2081a (Thailand)',
    markers: ['a', 'b', '1'], experimental: { cases: '2', n: '1200' }, control: { cases: '1', n: '600' },
    weight: '12%', effect: { estimate: '1.00', lower: '0.1', upper: '10.0' }, problem: null });
  assert.ok(a.rows[1]!.problem);
  assert.deepEqual(a.rows[1]!.experimental, { cases: '0' });
  assert.deepEqual(a.rows[1]!.markers, ['2']);
  assert.equal(a.rows[2]!.effect, 'not_estimable');
  assert.equal(a.rows[2]!.page, 2);
  assert.deepEqual(a.totals, [{ scope: 'subtotal', subgroup: '1.2.1 架空群',
    experimental: { n: '1212', cases: '2' }, control: { n: '629', cases: '1' } }]);
  assert.deepEqual(a.footnotes, { '1': '注記 続き', a: '別の注記' });
});

test('目次を除外し、同じページで重みなしの連続値と一般の解析を分ける', () => {
  const plots = parseForestPlots([{ page: 3, items: [
    title(760, '1.1', '目次 ....'), title(720, '1.3', '連続値'), item(360, 700, 'Mean Difference', 52),
    item(20, 690, 'Study or Subgroup'), ...columns(690, 'Mean', 'SD', 'Total', 'Mean', 'SD', 'Total'),
    item(350, 690, 'IV, Random, 95% CI', 80), item(20, 680, '架空丁 2090 (島) (3)'),
    ...columns(680, '−2.5', '1', '40', '1.5', '2', '35'), item(350, 680, '−4 [−5 , -3]'),
    title(640, '1.4', '一般'), item(20, 620, 'Study or Subgroup'), ...columns(620, 'SMD', 'SE', 'Total', 'Total'),
    item(20, 610, '架空戊 2091'), ...columns(610, '1', '0.1', '25', '30'), item(20, 600, 'Total (95% CI)'),
    title(550, '1.5', '見出しなし'),
  ] }]);
  assert.deepEqual(plots.map(a => a.kind), ['continuous', 'generic']);
  const r = plots[0]!.rows[0]!;
  assert.deepEqual(r.experimental, { mean: '-2.5', sd: '1', n: '40' });
  assert.deepEqual(r.effect, { estimate: '-4', lower: '-5', upper: '-3' });
  assert.equal(r.study, '架空丁 2090 (島)');
  assert.equal(r.weight, null);
  assert.equal(r.problem, null);
  assert.equal(plots[1]!.genericRows, 1);
  assert.deepEqual(plots[1]!.rows, []);
});

test('見出しより右にずれた値、上付き数字の行、ページの飾りと付録を読み分ける', () => {
  // 実物の図と同じく、値の右端は見出しの右端より右に出る。列の間が狭い。
  const right = (y: number, ...values: string[]) => values.map((s, k) => item(161 + 30*k, y, s, 7));
  const wide = [20, 50, 80, 110].map((x, k) => item(120 + x, 690, ['Events', 'Total', 'Events', 'Total'][k]!, 20));
  const plots = parseForestPlots([{ page: 7, items: [
    title(740, '2.1', '体格指数 (kg/m'), item(330, 744, '2', 3, 5), item(332, 740, ')', 3, 10),
    item(160, 700, '介入'), item(220, 700, '対照'), item(290, 700, 'Risk Ratio', 50),
    item(20, 690, 'Study or Subgroup', 60), ...wide, item(258, 690, 'Weight', 20), item(290, 690, 'M-H, Fixed, 95% CI', 70),
    item(20, 680, '架空己 2084'), ...right(680, '3', '30', '4', '31'), item(275, 680, '99.0%', 9), item(310, 680, '0.78 [0.19 , 3.17]', 60),
    item(20, 670, 'Total (95% CI)'), item(191, 670, '30', 7), item(251, 670, '31', 7), item(275, 670, '100.0%', 9),
    item(20, 660, 'Total events:'), item(161, 660, '3', 7), item(221, 660, '4', 7),
    item(20, 600, 'A P P E N D I C E S', 90, 10), item(20, 580, '架空庚 2085', 60, 9), ...right(580, '1', '2', '3', '4'),
    item(12, 90, '架空の長い題名の', 90, 8), item(12, 80, 'レビュー (Review)', 90, 8), item(500, 80, '7', 5, 8),
    item(12, 70, 'Copyright © 架空', 90, 8), item(12, 60, 'Collaboration.', 90, 8),
  ] }]);
  const a = plots[0]!;
  assert.equal(a.measure, 'Risk Ratio');
  assert.deepEqual(a.rows.map(r => [r.study, r.experimental, r.control, r.problem]),
    [['架空己 2084', { cases: '3', n: '30' }, { cases: '4', n: '31' }, null]]);
  assert.deepEqual(a.totals, [{ scope: 'total', subgroup: null,
    experimental: { n: '30', cases: '3' }, control: { n: '31', cases: '4' } }]);
});

test('続きのページに重ねて印字された行と小計は1回だけ数える', () => {
  const body = (y: number) => [item(20, y, '架空辛 2086'), ...columns(y, '1', '12', '2', '15'), item(300, y, '0.63 [0.06 , 6.09]'),
    item(20, y - 10, 'Subtotal (95% CI)'), ...columns(y - 10, '', '12', '', '15')];
  const first = [title(740, '3.1', '重なり'), item(435, 742, 'a', 4, 8), ...head(690), item(20, 680, '3.1.1 甲'), ...body(670)];
  const second = [item(20, 740, 'Analysis 3.1.', 80, 10), item(110, 740, '(Continued)'), ...body(700),
    item(20, 680, 'Total events:'), ...columns(680, '1', '', '2'), item(20, 670, '3.1.2 乙'), ...body(660)];
  const a = parseForestPlots([{ page: 1, items: first }, { page: 2, items: second }])[0]!;
  assert.deepEqual(a.rows.map(r => [r.page, r.subgroup]), [[1, '3.1.1 甲'], [2, '3.1.2 乙']]);
  assert.deepEqual(a.totals.map(t => [t.subgroup, t.experimental]), [['3.1.1 甲', { n: '12', cases: '1' }], ['3.1.2 乙', { n: '12' }]]);
});
