import assert from 'node:assert/strict';
import test from 'node:test';
import { MODELS, requestSettings } from './config';
import type { EvalValue, Study, UsableDocument } from './evaluationSet';
import type { ChunkRecord } from './chunk';
import { sha256, type EvaluationSet } from './io';
import { applyPolicy, checkPolicyKeys, isEndOfIntervention, parseTimeDays, policyKey, policyRequest, policySchema, selectCandidates, selectionMetrics, validateRules, type Rule } from './policy';
import { buildReaskRequest, buildStudyRequests } from './prompt';
import { requestHashes, runIdFor } from './resume';
import type { ScoringItem } from './runner';
import { CANDIDATE_INSTRUCTION } from './schema';
import { scoreValues } from './score';

const task = { row_id: 'r', data_type: 'continuous', fields: ['control_mean', 'control_n'],
  analysis_name: 'Orbit score', outcome: 'Starlight', footnotes: 'Private note' };
const study: Study = { tier: 'cc-by', reviewId: 'R', studyKey: 'R/SecretStudy', stem: 'SecretStudy', taskPath: '',
  context: { timing_rules: ['Use the latest visit.'], outcome_definitions: 'Orbit score at week 3.' }, items: [task],
  task: { pmcid: 'R', tier: 'cc-by', study_id: 'SecretStudy', documents: [], items: [task], gold: { r: { control_mean: '987654' } } } };
const docs: UsableDocument[] = [{ pmcid: 'R', pdf_path: null, pages: [{ page: 1, text: 'Private article' }] }];
const first: ChunkRecord = { runId: 'run', model: MODELS[0].id, studyKey: study.studyKey, tier: study.tier, reviewId: 'R',
  chunk: 0, outcomeIds: ['o1'], promptVersion: 1, executedAt: '', attempts: 1, elapsedMs: 1, tokensIn: 1, tokensOut: 1,
  cachedTokensIn: null, thoughtsTokens: null, sentSettings: null, responseModel: null, guardCostUsd: 0, listCostUsd: 0,
  reportCostUsd: 0, attemptsGuardCostUsd: 0, costBasis: 'measured', outcome: 'ok', error: null, finishReason: 'completed',
  items: [], rejected: [], rawText: null };
const answer = (time: string, value: string | null, overrides: Partial<ScoringItem> = {}): ScoringItem => ({
  fieldId: 'control_mean', entityKey: 'outcome:o1' + (time ? `|time:${time}` : ''), value, notReported: false,
  quote: null, anchorStatus: null, ...overrides });
const latest: Rule = { minDays: null, maxDays: null, targetDays: null, pick: 'latest', basis: 'Use the latest visit.' };

test('候補の指定は分割時の 1 だけを許し、初回と聞き直しの全欄に同じ指示を追加する', () => {
  assert.match(CANDIDATE_INSTRUCTION, /time:end_of_intervention_12w/);
  assert.match(CANDIDATE_INSTRUCTION, /time:follow_up_6mo/);
  assert.throws(() => requestSettings({ BENCH_CANDIDATES: '1' }), /分割/);
  for (const name of ['BENCH_FIELDS_PER_REQUEST', 'BENCH_OUTCOMES_PER_REQUEST']) {
    for (const value of ['', '0', 'true', '2']) assert.throws(() => requestSettings({ [name]: '2', BENCH_CANDIDATES: value }));
    const { k, n, candidates } = requestSettings({ [name]: '2', BENCH_CANDIDATES: '1' });
    assert.equal(candidates, true);
    const requests = (enabled: boolean) => [...buildStudyRequests(study, docs, k, n, enabled),
      buildReaskRequest(study, docs, first, 1, enabled)!];
    const plain = requests(false);
    requests(candidates).forEach((request, i) => {
      assert.equal(request.fields.length, 2);
      assert.equal(JSON.stringify(plain[i]!.messages).includes(CANDIDATE_INSTRUCTION), false);
      assert.equal(JSON.stringify(request.messages).split(CANDIDATE_INSTRUCTION).length, 3);
      request.fields.forEach((field, j) => assert.equal(field.extractionInstruction,
        plain[i]!.fields[j]!.extractionInstruction + ' ' + CANDIDATE_INSTRUCTION));
    });
  }
});

test('無指定なら従来のハッシュを保ち、候補の指定時だけ文面と版を含める', () => {
  const names = ['BENCH_MODELS', 'BENCH_FIELDS_PER_REQUEST', 'BENCH_OUTCOMES_PER_REQUEST', 'BENCH_REASK', 'BENCH_CANDIDATES'];
  const previous = names.map((name) => process.env[name]);
  const set: EvaluationSet = { studies: [study], documents: new Map([[study.studyKey, docs]]),
    values: [], excluded: [], hashes: {}, emptyGold: {} };
  try {
    for (const name of names) delete process.env[name];
    process.env.BENCH_MODELS = first.model;
    const hash = () => requestHashes(set)[`request/${runIdFor(first.model, study.studyKey)}`];
    const { messages, chatOptions } = buildStudyRequests(study, docs, null)[0]!;
    assert.equal(hash(), sha256(JSON.stringify({ messages, chatOptions })));
    for (const name of ['BENCH_FIELDS_PER_REQUEST', 'BENCH_OUTCOMES_PER_REQUEST']) {
      process.env[name] = '2';
      for (const reask of [false, true]) for (const enabled of [false, true]) {
        if (reask) process.env.BENCH_REASK = '1'; else delete process.env.BENCH_REASK;
        if (enabled) process.env.BENCH_CANDIDATES = '1'; else delete process.env.BENCH_CANDIDATES;
        const { k, n } = requestSettings();
        const chunks = buildStudyRequests(study, docs, k, n, enabled).map((chunk) => ({ ...chunk,
          fields: chunk.fields.map(({ allowDerivation: _omit, ...field }) => field) }));
        assert.equal(hash(), sha256(JSON.stringify({ ...(k ? { outcomesPerRequest: k } : { fieldsPerRequest: n }), chunks,
          ...(reask ? { reask: { version: 1 } } : {}), ...(enabled ? { candidates: { version: 1 } } : {}) })));
      }
      delete process.env[name];
    }
  } finally {
    names.forEach((name, i) => {
      if (previous[i] === undefined) delete process.env[name]; else process.env[name] = previous[i];
    });
  }
});

test('時点の単位、順序、範囲の上端を読み、異なる時点が混在したら選ばない', () => {
  for (const [aliases, days] of [
    ['min mins minute minutes', 1 / 1440], ['h hr hrs hour hours', 1 / 24], ['d day days', 1],
    ['w wk wks week weeks', 7], ['m mo mos month months', 30.4375], ['y yr yrs year years', 365.25],
  ] as const) for (const unit of aliases.split(' ')) {
    assert.equal(parseTimeDays(`1${unit}`), days);
    assert.equal(parseTimeDays(`${unit.toUpperCase()}_1`), days);
  }
  for (const [label, days] of [
    ['six_month_follow_up', 6 * 30.4375], ['week two', 14], ['day_of_surgery', 0],
    ['immediately after treatment', 0], ['end_of_intervention_12w', 84], ['6_months_post intervention', 6 * 30.4375],
    ['24h', 1], ['76 weeks', 532], ['18-month', 18 * 30.4375], ['1.5y', 1.5 * 365.25],
    ['week 116', 812], ['day_7', 7], ['at week 12 follow-up', 84], ['0-24h', 1],
    ['12 to 24 weeks', 168], ['weeks 2-4', 28], ['1d (24h)', 1], ['baseline visit', 0], ['Immediately_after', 0],
  ] as const) assert.equal(parseTimeDays(label), days, label);
  for (const label of [null, '', 'follow-up', 'day', 'day of visit two', 'visit 3', 'baseline 2', '3 weeks and 1 year', '2 months / 4d']) {
    assert.equal(parseTimeDays(label), null);
  }
});

test('英語の数詞を日数に直す', () => {
  'one two three four five six seven eight nine ten eleven twelve'.split(' ').forEach((word, i) => {
    assert.equal(parseTimeDays(word + '-day'), i + 1);
  });
});

test('介入の終了時点と終了を基準にした別の時点を区別する', () => {
  for (const noun of ['treatment', 'intervention', 'therapy', 'training', 'program', 'programme']) {
    for (const prefix of ['end of', 'completion of']) {
      assert.ok(isEndOfIntervention(prefix + ' ' + noun));
      assert.ok(isEndOfIntervention(prefix + ' the ' + noun + ' 12w'));
    }
  }
  for (const label of ['end_of_intervention_12w', 'end of treatment', 'EOT', 'eot_12w', 'post_intervention',
    'immediately after treatment', 'Immediate-Post-Test']) assert.ok(isEndOfIntervention(label), label);
  for (const label of ['post treatment', 'post intervention', 'post therapy', 'post training', 'post test',
    'posttreatment', 'postintervention', 'posttest', 'after treatment', 'after the intervention',
    'after therapy', 'after the training']) {
    for (const prefix of ['', 'immediate ', 'immediately ']) assert.ok(isEndOfIntervention(prefix + label), prefix + label);
  }
  for (const label of [null, '', '6_months_post intervention', 'six months post treatment', 'follow_up_6mo',
    'before the end of treatment', 'follow up after end of treatment', '3 months after the end of treatment',
    'since completion of therapy', 'from the end of training', 'follow-up end of intervention', 'posttest_2w']) {
    assert.equal(isEndOfIntervention(label), false, String(label));
  }
});

test('介入終了時だけを残し、該当なしや終了時の値が食い違うときは選ばない', () => {
  const rule: Rule = { ...latest, pick: 'end_of_intervention' };
  const a = answer('post_intervention', '37'), b = answer('end_of_intervention_12w', '37.0');
  const other = [answer('unknown', '59'), answer('6_months_post intervention', '61'), answer('eot', null)];
  assert.deepEqual(selectCandidates(other, rule), { status: 'empty_window', items: other });
  assert.deepEqual(selectCandidates([...other, a, b], rule), { status: 'selected', items: [a, b] });
  const conflict = [a, ...other, answer('immediately after treatment', '63')];
  assert.deepEqual(selectCandidates(conflict, rule), { status: 'other_axis', items: conflict });
});

test('日数で選ぶときは期間のない介入終了直後を 0 日とみなさない', () => {
  const a = answer('1w', '37'), b = answer('end_of_intervention_12w', '59');
  const items = [a, answer('immediately after treatment', '59')];
  for (const pick of ['closest', 'latest', 'earliest'] as const) {
    assert.deepEqual(selectCandidates(items, { ...latest, pick, targetDays: 0 }), { status: 'unparsed_time', items });
  }
  assert.deepEqual(selectCandidates([a, b], latest), { status: 'selected', items: [b] });
});

test('食い違いのない値と選べない欄はそのまま残す', () => {
  const a = answer('1w', '37'), b = answer('3w', '59');
  const unchanged = (items: ScoringItem[], rule: Rule | null, status: string) => {
    const result = selectCandidates(items, rule);
    assert.equal(result.status, status);
    assert.equal(result.items, items);
  };
  unchanged([], null, 'single');
  unchanged([a, answer('3w', '37.00'), answer('', ' '), answer('', null), answer('', '59', { notReported: true })], latest, 'single');
  unchanged([a, b], null, 'no_rule');
  unchanged([a, b], { ...latest, pick: 'none' }, 'no_rule');
  for (const time of ['', 'later']) unchanged([a, b, answer(time, '37')], latest, 'unparsed_time');
  unchanged([a, b], { ...latest, minDays: 24 }, 'empty_window');
  unchanged([a, b], { ...latest, pick: 'closest', targetDays: 14 }, 'tie');
  unchanged([answer('1h', '37'), answer('3h', '59')], { ...latest, pick: 'closest', targetDays: 2 / 24 }, 'tie');
  unchanged([a, b, answer('21d', '61')], latest, 'other_axis');
});

test('群や同じ時点表記での食い違いは範囲で絞る前に判定する', () => {
  const a = answer('1w', '37', { entityKey: 'outcome:o1|arm:A|time:1w' });
  const b = answer('3w', '59');
  const rule = { ...latest, minDays: 14 };
  for (const items of [
    [a, { ...b, entityKey: 'outcome:o1|arm:B|time:3w' }],
    [a, b, answer('1w', '61')],
    [b, answer('', '37'), answer('', '61')],
  ]) {
    assert.deepEqual(selectCandidates(items, rule), { status: 'other_axis', items });
    assert.equal(selectCandidates(items, { ...rule, pick: 'none' }).status, 'no_rule');
  }
  const items = [a, b, answer('1w', '37.0'), answer('7d', '61'), answer('', null, { entityKey: 'outcome:o1|arm:B' })];
  assert.deepEqual(selectCandidates(items, rule), { status: 'selected', items: [b] });
});

test('日数で選ぶときは介入終了からの期間を他の時点と比べない', () => {
  const follow = [answer('follow_up_4w', '37'), answer('6_months_post intervention', '59'),
    answer('3 months after the end of treatment', '61')];
  for (const pick of ['closest', 'latest', 'earliest'] as const) {
    const rule = { ...latest, pick, targetDays: 28, minDays: 14 };
    for (const label of ['12w', 'end_of_intervention_12w', 'baseline']) for (const item of follow) {
      const items = [answer(label, '63'), item];
      assert.deepEqual(selectCandidates(items, rule), { status: 'unparsed_time', items });
    }
    assert.deepEqual(selectCandidates(follow, rule), { status: 'selected', items: [follow[pick === 'latest' ? 1 : 0]] });
  }
});

test('規則の欠落はレビュー別に異なるキーだけを数え、保存済みの none は認める', () => {
  const other = { ...task, outcome: 'Moonlight' };
  const studies = [study, { ...study, items: [task, other] }, { ...study, reviewId: 'S' }];
  assert.throws(() => checkPolicyKeys('R', studies, {}), { message: 'R の規則が 2 件欠落しています' });
  const rules = { [policyKey(task)]: { ...latest, pick: 'none' as const, basis: null } };
  assert.throws(() => checkPolicyKeys('R', studies, rules), { message: 'R の規則が 1 件欠落しています' });
  checkPolicyKeys('S', studies, rules);
});

test('選んだ時点で使える同値の候補はすべて残し、窓の両端を 5% 広げる', () => {
  const a = answer('19d', '37'), b = answer('21d', '59'), c = answer('3w', '59.0');
  const items = [a, b, c, answer('', null), answer('', ' ', { notReported: true })];
  const rule = { ...latest, minDays: 20, maxDays: 20 };
  assert.deepEqual(selectCandidates(items, rule), { status: 'selected', items: [b, c] });
  assert.deepEqual(selectCandidates(items, { ...rule, pick: 'earliest' }).items, [a]);
  assert.deepEqual(selectCandidates(items, { ...rule, pick: 'closest', targetDays: 20.5 }).items, [b, c]);
});

test('規則作成には項目名とレビューの文だけを渡し、項目名の組で重複を除く', () => {
  const { requested, messages } = policyRequest([study, study]);
  assert.equal(policyKey({ row_id: '', fields: [], data_type: '' }), '["",""]');
  assert.equal(requested.length, 1);
  assert.equal(requested[0]!.id, 'p1');
  const text = JSON.stringify(messages);
  assert.doesNotMatch(text, /gold|987654|SecretStudy|Private note|Private article|control_mean/);
  for (const part of ['Orbit score', 'Starlight', 'Use the latest visit.', 'Orbit score at week 3.']) assert.ok(text.includes(part));
});

test('介入終了時の規則では日数を保存せず、根拠は 1,000 字まで受け付ける', () => {
  assert.ok(policySchema.items.properties.pick.enum.includes('end_of_intervention'));
  const basis = 'x'.repeat(1000);
  const rule: Rule = { ...latest, pick: 'end_of_intervention', basis };
  const check = (days: object) => validateRules([{ ...rule, id: 'p1', ...days }], [{ id: 'p1', key: 'orbit' }], basis);
  for (const days of [{}, { minDays: 42, maxDays: 14, targetDays: -1 }]) {
    assert.deepEqual(check(days).rules.orbit, rule);
  }
  assert.equal(check({ minDays: '3' }).invalid.invalid_shape, 1);
});

test('欠落、重複、不正な日数や根拠を区別し、要求外の id は捨てる', () => {
  const { requested, sourceText } = policyRequest([study]);
  const entry = { ...latest, id: 'p1' };
  const check = (...rows: unknown[]) => validateRules(rows, requested, sourceText);
  assert.throws(() => validateRules({}, requested, sourceText));
  assert.deepEqual(check({ ...entry, id: 'p9' }).invalid, { missing: 1, invalid_shape: 0, basis_not_found: 0 });
  assert.equal(check(entry, entry).invalid.invalid_shape, 1);
  for (const change of [{ pick: 'closest' }, { pick: 'guess' }, { minDays: 4, maxDays: 3 }, { minDays: -1 },
    { targetDays: Infinity }, { targetDays: -1 }, { maxDays: '2' }, { basis: 'z'.repeat(1001) }]) {
    const result = check({ ...entry, ...change });
    assert.equal(result.invalid.invalid_shape, 1);
    assert.equal(result.rules[policyKey(task)]!.pick, 'none');
  }
  for (const basis of [null, '', 'Invented visit']) assert.equal(check({ ...entry, basis }).invalid.basis_not_found, 1);
  assert.equal(check({ ...entry, pick: 'none', basis: null }).invalid.basis_not_found, 0);
  const valid = check({ ...entry, pick: 'closest', targetDays: 0, basis: 'Use the   latest visit.' });
  assert.equal(valid.rules[policyKey(task)]!.pick, 'closest');
});

test('欄外と単一値は変えず、選択前の一致と選択後の採点を別に数える', () => {
  const a = answer('1w', '37'), b = answer('3w', '59');
  const single = answer('', '81', { fieldId: 'control_n' });
  const outside = answer('', '61', { entityKey: 'arm:1' });
  const extra = answer('', '63', { fieldId: 'experimental_mean' });
  const run = { ...first, items: [outside, a, single, b, extra] };
  const value: EvalValue = { studyKey: study.studyKey, reviewId: 'R', tier: 'cc-by', itemIndex: 1, rowId: 'r',
    field: 'control_mean', gold: '59', label: 'reported', group: 'control', valueKind: 'mean', dataType: 'continuous',
    provenance: '', figureOnly: false };
  const before = new Map([[run.studyKey, run]]);
  const evaluate = (rules: Record<string, Rule>) => {
    const result = applyPolicy(run, study, rules);
    const rows = scoreValues([value, { ...value, field: 'control_n', label: 'not_in_documents' }],
      new Map([[run.studyKey, result.run]]));
    const metrics = selectionMetrics(rows, before, rows.map((row) => result.statuses.get(`o1:${row.field}`)!));
    return { items: result.run.items, state: rows[0]!.answer.state, metrics };
  };
  const selected = evaluate({ [policyKey(task)]: latest });
  assert.deepEqual(selected.items, [outside, single, b, extra]);
  assert.deepEqual(run.items, [outside, a, single, b, extra]);
  assert.equal(selected.state, 'match');
  assert.equal(selected.metrics.all.single, 1);
  assert.equal(selected.metrics.reported.single, 0);
  assert.equal(selected.metrics.reported.selected, 1);
  assert.equal(selected.metrics.multipleWithGoldSelected, 1);
  const kept = evaluate({});
  assert.equal(kept.state, 'multiple_values');
  assert.equal(kept.metrics.multiple, 1);
  assert.equal(kept.metrics.multipleWithGold, 1);
  assert.equal(kept.metrics.multipleWithGoldSelected, 0);
  const wrong = evaluate({ [policyKey(task)]: { ...latest, pick: 'earliest' } });
  assert.equal(wrong.metrics.anyCandidateMatch, 1);
  assert.equal(wrong.metrics.multipleSelectedWrong, 1);
});

test('失敗した研究に正解を含む候補が残っても reported の件数だけに含める', () => {
  const run = { ...first, outcome: 'request_failed' as const, items: [answer('1w', '37'), answer('3w', '59')] };
  const before = new Map([[run.studyKey, run]]);
  const rows = scoreValues([{ studyKey: study.studyKey, reviewId: 'R', tier: 'cc-by', itemIndex: 1, rowId: 'r',
    field: 'control_mean', gold: '59', label: 'reported', group: 'control', valueKind: 'mean', dataType: 'continuous',
    provenance: '', figureOnly: false }], before);
  assert.equal(rows[0]!.answer.state, 'run_failed');
  const { all, reported, ...counts } = selectionMetrics(rows, before, ['selected']);
  assert.equal(all.selected, 1);
  assert.equal(reported.selected, 1);
  assert.deepEqual(Object.values(counts), [0, 0, 0, 0, 0]);
});
