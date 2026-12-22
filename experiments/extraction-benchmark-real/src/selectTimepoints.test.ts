import assert from 'node:assert/strict';
import test from 'node:test';
import { selectTimepoints, timeOffset } from './selectTimepoints';

test('開始・終了・追跡の表記と曖昧な語', () => {
  for (const token of ['baseline', 'pre_treatment', 'pretreatment', 'pre', 'week_0', '0_days']) {
    assert.deepEqual(timeOffset(token, null), { kind: 'baseline' });
  }
  for (const token of ['post_treatment', 'posttreatment', 'post', 'end_of_treatment', 'POST -_ Treatment']) {
    assert.deepEqual(timeOffset(token, null), { kind: 'offset', days: 0 });
  }
  const cases: [string, number][] = [
    ['followup_1_day', 1], ['followup_2_days', 2], ['follow_up_2_weeks', 14],
    ['followup_1_year', 365.25], ['followup_2_years', 730.5], ['6_month_followup', 182.625],
    ['3_months_post_treatment', 91.3125], ['3_months_after_treatment', 91.3125],
    ['week_8', 0], ['8_weeks', 0], ['day_42', -14], ['month_2', 4.875],
  ];
  for (const [token, days] of cases) assert.deepEqual(timeOffset(token, 56), { kind: 'offset', days });
  for (const token of ['post_treatment_3_months', 'week_3_4', '2_days_3_weeks', 'other']) {
    assert.equal(timeOffset(token, 56), null);
  }
  assert.equal(timeOffset('week_8', null), null);
});

function row(time: string, value: string | null = '1', arm = 1, fieldId = 'or_mean', slug = 'severity') {
  return { fieldId, entityKey: 'outcome:' + slug + '|arm:' + arm + '|time:' + time, value, notReported: value === null };
}
const duration = { fieldId: 'treatment_weeks', entityKey: '-', value: '8', notReported: false };

test('群と項目を通して時点を選び、同日の別名と欠測をまとめる', () => {
  const original = row('week_8');
  const result = selectTimepoints([duration, original, row('post', ' 1.0 '), row('post', null, 2),
    row('week_8', '2', 1, 'or_sd'), row('week_7', '3', 2), row('week_7', '5', 1, 'or_n'),
    row('bad'), row('pre'), row('followup_6_months'), row('followup_3_months', '8', 2),
    row('post', '2', 1, 'or_mean', 'other'), { ...original, entityKey: 'outcome:severity|time:post' },
    { ...original, entityKey: 'outcome:severity|arm:1' }]);
  assert.deepEqual(result.items, [row('baseline'), row('post'), row('post', null, 2),
    row('post', '2', 1, 'or_sd'), row('long')]);
  assert.deepEqual(original, row('week_8'));
  assert.equal(result.selection.unreadableTokens, 1);
  assert.equal(result.selection.conflict, 0);
  assert.equal(Object.keys(result.selection.states).length, 9);
});

test('同日の食い違いは該当セルだけ落とす', () => {
  const result = selectTimepoints([duration, row('week_8'), row('post', '2'), row('post', '4', 2)]);
  assert.equal(result.selection.conflict, 1);
  assert.deepEqual(result.items, [row('post', '4', 2)]);
});

test('等距離、期間不明、候補なしを区別する', () => {
  const tie = selectTimepoints([duration, row('week_6'), row('followup_2_weeks'), row('followup_6_months')]);
  assert.equal(tie.selection.states['severity.post'], 'tie');
  assert.deepEqual(tie.items, []);
  const unreadable = selectTimepoints([row('week_8'), row('bad'), row('bad', '2', 2), row('post', null)]);
  assert.equal(unreadable.selection.states['severity.post'], 'unreadable');
  assert.equal(unreadable.selection.unreadableTokens, 2);
  assert.equal(unreadable.selection.states['sol.post'], 'no_candidate');
  assert.deepEqual(selectTimepoints([row('week_8'), row('post', '3')]).items, [row('post', '3')]);
});

test('長期は許容範囲内で最も遅く、終了時に採った時点より後だけ', () => {
  for (const n of [2.84, 2.85, 3, 3.1, 11.9, 12, 12.6, 12.61]) {
    const result = selectTimepoints([row('post'), row('followup_' + n + '_months')]);
    assert.equal(result.selection.states['severity.long'], n >= 2.85 && n <= 12.6 ? 'selected' : 'no_candidate');
  }
  assert.deepEqual(selectTimepoints([row('followup_3_months')]).items, [row('post')]);
  assert.deepEqual(selectTimepoints([duration, row('week_7'), row('week_10', '2')]).items, [row('post')]);
  const remission = (time: string) => row(time, '2', 1, 'or_events', 'remission');
  assert.deepEqual(selectTimepoints([remission('pre'), remission('post'), remission('followup_1_year')]).items,
    [remission('post'), remission('long')]);
});
