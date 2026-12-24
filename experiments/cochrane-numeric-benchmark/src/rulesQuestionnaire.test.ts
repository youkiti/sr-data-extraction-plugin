import assert from 'node:assert/strict';
import test from 'node:test';
import { QUESTIONS, RULE_PRIORITY, renderRules, validateRuleSet, type RuleSet } from './rulesQuestionnaire';
import { protocolContext } from './schema';

const blank = (): RuleSet => ({
  answers: Object.fromEntries(QUESTIONS.map(q => [q.id, { choice: 'unspecified' }])), exceptions: [],
});

test('規則なしの背景文をそのまま保つ', () => {
  const context = { timing_rules: ['a', 'b'], outcome_definitions: ' c ' };
  const before = 'Timing rules from the review:\na\nb\nOutcome definitions from the review:\n c ';
  assert.equal(protocolContext(context), before);
  assert.equal(protocolContext({ ...context, rules_text: ' d ' }), before + '\nd');
  assert.equal(protocolContext(null), null);
});

test('未指定の詳細と不要な例外を除き、調整だけの指定を残す', () => {
  const rules = blank();
  rules.answers.scale_priority!.detail = 'ignored';
  rules.exceptions.push({ outcome: 'pain', question: 'population', answer: { choice: 'unspecified' } });
  assert.equal(renderRules(rules), null);
  rules.answers.continuous!.adjustment = 'adjusted';
  assert.equal(renderRules(rules), 'Selection rules set by the review authors before extraction:\n' + RULE_PRIORITY + '\n1. Use adjusted results.');
  rules.answers.population = { choice: 'itt' };
  assert.match(renderRules(rules)!, /pain: no rule applies/);
});

test('詳細と順位を反映し、計算の注意は一度だけ出す', () => {
  const r = blank();
  r.answers.multi_arm = { choice: 'combine' };
  r.answers.no_mean_sd = { choice: 'compute_sd' };
  r.answers.denominator = { choice: ['treated', 'randomised'] };
  r.answers.timepoint = { choice: 'closest_to', detail: ' 12\n weeks ' };
  const text = renderRules(r)!;
  assert.match(text, /12 weeks/);
  assert.match(text, /1\) participants who received.*2\) participants randomised/);
  assert.equal(text.split('If a number').length, 2);
});

test('欠落・不明の設問と選択肢・詳細不足・順位の重複を拒む', () => {
  assert.throws(() => validateRuleSet({ answers: {}, exceptions: [] }));
  for (const [id, choice] of [['unknown', 'unspecified'], ['population', 'other'], ['timepoint', 'closest_to'],
    ['multi_arm', 'named_arm'], ['scale_priority', 'text'], ['denominator', ['treated', 'treated']]] as const) {
    const r = blank();
    assert.throws(() => validateRuleSet({ ...r, answers: { ...r.answers, [id]: { choice } } }));
  }
});
