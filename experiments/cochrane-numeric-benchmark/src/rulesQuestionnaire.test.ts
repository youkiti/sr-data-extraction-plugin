import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { QUESTIONS, RULE_PRIORITY, renderRules, validateRuleSet, type RuleAnswer, type RuleSet } from './rulesQuestionnaire';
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

test('全11問で方法の節のとおりを選ぶと、回答も例外も詳細だけを文にする', () => {
  assert.equal(QUESTIONS.length, 11);
  const header = 'Selection rules set by the review authors before extraction:\n' + RULE_PRIORITY;
  const answer = { choice: 'as_planned', detail: ' Use  the\n$& group. ' };
  for (const q of QUESTIONS) {
    assert.deepEqual(q.options.find(o => o.id === 'as_planned'),
      { id: 'as_planned', labelJa: '方法の節のとおり', text: '{detail}' });
    const general = blank();
    general.answers[q.id] = answer;
    assert.equal(renderRules(general), header + '\n1. Use the $& group.', q.id);
    const exception = blank();
    exception.exceptions.push({ outcome: 'pain', question: q.id, answer });
    assert.equal(renderRules(exception), header + '\nExceptions for single outcomes:\npain: Use the $& group.', q.id);
  }
});

test('方法の節のとおりに調整の指定を添えると、詳細の後ろに付く', () => {
  const rules = blank();
  rules.answers.continuous = { choice: 'as_planned', detail: 'Use final values.', adjustment: 'adjusted' };
  assert.match(renderRules(rules)!, /\n1\. Use final values\. Use adjusted results\.$/);
});

function rejectBoth(question: string, answer: RuleAnswer) {
  const general = blank();
  general.answers[question] = answer;
  assert.throws(() => validateRuleSet(general));
  const exception = blank();
  exception.exceptions.push({ outcome: 'pain', question, answer });
  assert.throws(() => validateRuleSet(exception));
}

test('方法の節のとおりには回答でも例外でも英語の詳細を必須とする', () => {
  for (const q of QUESTIONS) {
    rejectBoth(q.id, { choice: 'as_planned' });
    for (const detail of ['', ' \n ', 'Use 全員.']) rejectBoth(q.id, { choice: 'as_planned', detail });
  }
});

test('分母の回答と例外で方法の節のとおりを含む順位と既存の選択肢の単独指定を拒む', () => {
  for (const choice of [['as_planned'], ['as_planned', 'randomised'], 'randomised']) {
    rejectBoth('denominator', { choice, detail: 'Use all participants.' });
  }
});

test('既存の全選択肢の依頼文を保つ', () => {
  const texts: string[] = [];
  for (const q of QUESTIONS) {
    for (const o of q.options) {
      if (o.id === 'as_planned') continue;
      const rules = blank();
      const answer: RuleAnswer = { choice: q.kind === 'ranked' ? [o.id] : o.id };
      if (o.text.includes('{detail}')) answer.detail = '12 weeks';
      rules.answers[q.id] = answer;
      texts.push(renderRules(rules)!);
    }
    for (const o of q.extra?.options ?? []) {
      const rules = blank();
      rules.answers[q.id] = { choice: 'unspecified', adjustment: o.id };
      const text = renderRules(rules);
      if (text !== null) texts.push(text);
    }
  }
  assert.equal(createHash('sha256').update(texts.join('\n\n')).digest('hex').slice(0, 16), 'd32b358ae837ff07');
});
