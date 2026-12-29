import assert from 'node:assert/strict';
import test from 'node:test';
import type { Study } from './evaluationSet';
import type { Condition, RulesFile } from './rulesData';
import { QUESTIONS } from './rulesQuestionnaire';
import { runKey, scoreRules, stageGate, type Labels } from './rulesScore';
import type { ScoreRun } from './score';

function fixture() {
  const conditions: Condition[] = ['A', 'B', 'C'];
  const studies: Study[] = [];
  const labels = new Map<string, Labels>();
  const runs = new Map<string, ScoreRun>();
  const rules: RulesFile = { status: 'final', reviews: {} };
  const field = 'control_n';
  function add(reviewId: string, stem: string, kinds: Labels['values'][number]['label'][],
    a: string[], c: string[]) {
    const items = kinds.map((_, i) => ({ row_id: String(i), fields: [field], data_type: 'continuous' }));
    const gold = Object.fromEntries(items.map(item => [item.row_id, { [field]: '10' }]));
    studies.push({ reviewId, stem, studyKey: stem, items, context: {}, taskPath: '', tier: 'cc-by',
      task: { pmcid: reviewId, study_id: stem, tier: 'cc-by', items, gold, documents: [] } });
    labels.set(stem, { stem, values: kinds.map((label, i) =>
      ({ row_id: String(i), field, label, needs_rule: label === 'applied' })) });
    const answers = Object.fromEntries(QUESTIONS.map(q => [q.id, { choice: 'unspecified' }]));
    const set = { answers, exceptions: [] };
    rules.reviews[reviewId] = { B: set, C: set };
    for (const condition of conditions) (condition === 'C' ? c : a).forEach((pattern, i) => {
      runs.set(runKey(stem, condition, i + 1), { outcome: 'ok',
        items: [...pattern].flatMap((ch, j) => ch === '-' ? [] : [{ entityKey: 'outcome:o' + (j + 1),
          fieldId: field, value: ch === '1' ? '10.0' : '9', notReported: false,
          quote: '引用', anchorStatus: ch === '1' ? 'exact' : 'failed' }]) });
    });
  }
  add('甲', 'x', ['stated', 'not_found', 'unknown'], ['1-1', '1--', '10-'], ['00-', '01-', '1--']);
  add('甲', 'y', ['applied', 'stated'], ['00', '00', '00'], ['11', '11', '10']);
  add('乙', 'z', ['stated'], ['1', '1', '1'], ['0', '0', '0']);
  return { studies, labels, rules, runs, conditions, repeats: 3 };
}

test('レビュー平均と全体比、要規則、対応再抽出、過半数と反復別変化を手計算と照合する', () => {
  const input = fixture();
  const { summary: s, values } = scoreRules(input);
  assert.equal(s.overall.A!.primary, (1 / 3 + 1) / 2);
  assert.equal(s.overall.A!.micro, .5);
  assert.deepEqual(s.byRepeat.overall.A, [1, 2, 3].map(repeat =>
    ({ repeat, primary: (1 / 3 + 1) / 2, matched: 2, total: 4, micro: .5 })));
  assert.equal(s.overall.C!.primary, 1 / 3);
  assert.equal(s.needsRule.C!.primary, 1);
  assert.equal(s.needsRule.C!.matched, 1);
  assert.equal(s.needsRule.C!.total, 1);
  assert.deepEqual(s.byKind.n, s.overall);
  assert.equal(s.byReview[0]!.unspecified.B!.count, 11);
  assert.equal(s.unknown, 1);
  assert.equal(values.length, 45);
  assert.ok(values.every(v => !('quote' in v) && !('value' in v)));
  assert.deepEqual(s.diagnostics.C!.changes, { gained: 2, lost: 2, pairedGained: 5 / 3, pairedLost: 5 / 3 });
  assert.equal(s.diagnostics.A!.notFound.share, 1 / 3);
  assert.equal(s.diagnostics.C!.notFound.share, 2 / 3);
  assert.equal(s.diagnostics.C!.notFound.points, 100 / 3);
  assert.equal(s.diagnostics.A!.anchored, 6);
  assert.equal(s.diagnostics.A!.quoted, 13);
  assert.deepEqual(s.primary, scoreRules(input).summary.primary);
  assert.equal(s.primary.replicates, 2000);
  assert.deepEqual(s.primary.estimates['B-A'], { point: 0, lower: 0, upper: 0 });
  // 両方とも甲で各抽出が y のみになる確率は 1/64。次の値は (0 + 1/3) / 2。
  assert.equal(s.primary.estimates.A!.lower, 1 / 6);
  assert.equal(s.primary.estimates.A!.upper, 1);
});

test('反復ごとの一致率と一致数を手計算と全反復の集計に照らす', () => {
  const input = fixture();
  input.runs.get(runKey('z', 'C', 2))!.items[0]!.value = '10';
  const s = scoreRules(input).summary;
  assert.deepEqual(s.byRepeat.overall.C, [
    { repeat: 1, primary: 1 / 3, matched: 2, total: 4, micro: .5 },
    { repeat: 2, primary: (2 / 3 + 1) / 2, matched: 3, total: 4, micro: .75 },
    { repeat: 3, primary: 1 / 3, matched: 2, total: 4, micro: .5 },
  ]);
  for (const key of ['overall', 'needsRule'] as const) for (const c of s.conditions) {
    const rows = s.byRepeat[key][c]!;
    assert.equal(rows.length, 3);
    assert.ok(rows.every(v => Number.isInteger(v.matched)));
    for (const field of ['primary', 'matched'] as const) {
      const mean = rows.reduce((sum, row) => sum + row[field]!, 0) / 3;
      assert.ok(Math.abs(mean - s[key][c]![field]!) < 1e-12);
    }
  }
});

test('失敗実行は全問不一致、偶数回の半数は不正解、欠落は全件を数えて停止する', () => {
  const input = fixture();
  input.repeats = 2;
  input.runs.get(runKey('z', 'C', 1))!.items[0]!.value = '10';
  input.runs.get(runKey('x', 'C', 1))!.outcome = 'request_failed';
  const { summary, values } = scoreRules(input);
  assert.equal(summary.diagnostics.C!.failed, 1);
  assert.equal(summary.diagnostics.C!.changes!.lost, 2);
  assert.equal(values.filter(v => v.state === 'run_failed').length, 2);
  input.runs.delete(runKey('x', 'A', 1));
  input.runs.delete(runKey('y', 'B', 2));
  assert.throws(() => scoreRules(input), /不足件数 2/);
});

test('重複・不足・余分なラベルを拒む', () => {
  const input = fixture();
  const rows = input.labels.get('x')!.values;
  rows.push(rows[0]!);
  assert.throws(() => scoreRules(input), /重複/);
  rows.pop();
  const last = rows.pop()!;
  assert.throws(() => scoreRules(input), /不足/);
  rows.push(last, { ...last, row_id: '余分' });
  assert.throws(() => scoreRules(input), /余分/);
});

test('採点可能なセルがない抽出は分母から外す', () => {
  const input = fixture();
  for (const file of input.labels.values()) for (const v of file.values) v.label = 'unknown';
  const s = scoreRules(input).summary;
  assert.equal(s.primary.omittedReviewDraws, 4000);
  for (const set of Object.values(s.byRepeat))
    assert.deepEqual(set.A, [1, 2, 3].map(repeat => ({ repeat, primary: null, matched: 0, total: 0, micro: null })));
  assert.equal(s.primary.emptyReplicates, 2000);
  assert.equal(s.primary.estimates.A!.point, null);
  assert.equal(s.gate.numeric.pass, null);
});

test('段階判定の境界、改善レビュー数、獲得ゼロと未測定', () => {
  const good = stageGate(.01, 5, 8, 2, { gained: 2, lost: 1 }, .9, 15);
  const bad = stageGate(0, 5, 8, 2.1, { gained: 0, lost: 1 }, .89, 16);
  const empty = stageGate(null, 0, 0, null, null);
  assert.ok(Object.values(good).every(g => g.pass === true));
  assert.ok(Object.values(bad).every(g => g.pass === false));
  assert.ok(Object.values(empty).every(g => g.pass === null));
  const few = stageGate(.1, 4, 8, 0, { gained: 0, lost: 0 });
  assert.equal(few.primary.pass, false);
  assert.equal(few.loss.pass, true);
});

test('数字のない回答は数値回答に含めず、調整方法だけの指定も数える', () => {
  const input = fixture();
  input.runs.get(runKey('x', 'A', 3))!.items[1]!.value = 'not available';
  input.rules.reviews['甲']!.B.answers.continuous!.adjustment = 'unadjusted';
  const { summary } = scoreRules(input);
  assert.equal(summary.diagnostics.A!.notFound.answered, 0);
  assert.equal(summary.byReview.find(r => r.review === '甲')!.unspecified.B!.count, 10);
});
