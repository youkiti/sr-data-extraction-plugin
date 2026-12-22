import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { resolveOutcomesPerRequest } from '../../../src/features/extraction/outcomeChunking';
import type { LLMProvider } from '../../../src/lib/llm/LLMProvider';
import { readOptional } from './io';
import { readLedger } from './ledger';
import { convertStudy, labelByOccurrence } from './medsr';
import { materials, type Settings } from './prodInput';
import { guard, modelId } from './prodProvider';
import { prepare, runStudy, scoringItems, type ProdRecord } from './prodRun';
import { conditions, scoreGrouped, scoreProduct } from './prodScore';
import type { ScoringItem } from './runner';

const config: Settings = { dataset: 'medsr', fieldStyle: 'product', chunking: 'auto' };
const doc = (text: string) => ({ pmcid: ['PM', 'C', '00000'].join(''), pdf_path: null, pages: [{ page: 1, text }] });
const group = { 'group num': '1', outcome: 'Result. Details: day', 'study arm': 'A vs B',
  Subgroup: 'Young. Details: age', 'Data type': 'Dichotomous', 'Effect measure': 'hidden',
  data_studies: 'hidden', 'gt conclusion': 'hidden' };
const row = { 'group num': '1', Subgroup: ' young ', 'Experimental cases': '12', 'Control cases': '9',
  'Experimental N': '30', 'Control N': '32', Mean: 'hidden', 'CI start': 'hidden', 'CI end': 'hidden' };
function fixture(n = 6) {
  return { PICO: { P: 'People', I: '', C: '', O: '', S: '', Details: { name: 'hidden' } },
    trials: [{ 'study name': 'hidden', title: 'hidden' }],
    'study group': [group, { ...group, Subgroup: 'Other' }], hidden: Array.from({ length: n }, () => row) };
}
const studyOf = (n = 6) => convertStudy(fixture(n), 'hidden', 'sample', doc('12 9 30 32'), 'cc-by', {});

test('群を項目に含めたときも本番の自動分割と同じ件数になる', () => {
  const grouped: Settings = { ...config, fieldStyle: 'grouped' };
  for (const f of [2, 3, 4]) for (let n = 1; n <= 12; n++) {
    const study = studyOf(n);
    for (const item of study.items) item.fields = ['experimental', 'control'].flatMap(arm =>
      ['cases', 'n', 'mean', 'sd'].slice(0, f).map(kind => `${arm}_${kind}`));
    const a = materials(study, config);
    const b = materials(study, grouped);
    assert.equal(a.cells, 2 * f * n);
    assert.equal(a.cells, b.cells);
    const productSize = resolveOutcomesPerRequest(a.outcomeChunking, f);
    const groupedSize = resolveOutcomesPerRequest(b.outcomeChunking, 2 * f);
    assert.equal(productSize, groupedSize);
    if (f === 2 && (n === 10 || n === 11)) {
      const size = n === 10 ? null : 3;
      const batches = n === 10 ? 1 : 4;
      assert.equal(productSize, size);
      assert.equal(groupedSize, size);
      assert.equal(prepare(study, config).plan.batches.length, batches);
      assert.equal(prepare(study, grouped).plan.batches.length, batches);
    }
  }
});

test('小群、型、空欄と非数、別形式の行を処理し、正解情報を依頼に渡さない', () => {
  const excluded = {};
  const review = { ...fixture(), hidden: [{ RoB: 'hidden' }, { ...row, 'Experimental N': ' N/A ', 'Control N': 'bad' }] };
  const study = convertStudy(review, 'hidden', 'sample', doc('12'), 'cc-by', excluded);
  assert.deepEqual(excluded, { rows: 1, nonNumeric: 1 });
  assert.equal(study.items[0]?.subgroup, 'Young');
  assert.equal(study.items[0]?.footnotes, group.Subgroup);
  assert.deepEqual(study.items[0]?.fields, ['experimental_cases', 'control_cases']);
  assert.equal(study.protocolText, 'Review question (PICO):\nP: People');
  for (const fieldStyle of ['product', 'grouped'] as const) {
    assert.ok(!JSON.stringify(materials(study, { ...config, fieldStyle })).includes('hidden'));
  }
  const continuous = { ...review, 'study group': [{ ...group, 'Data type': 'Continuous' }] };
  assert.throws(() => convertStudy(continuous, 'hidden', 'sample', doc('12'), 'cc-by', {}));
  const other = { ...continuous, hidden: [{ ...row, 'Experimental mean': '5', 'Control SD': '4' }] };
  assert.deepEqual(convertStudy(other, 'hidden', 'sample', doc('12'), 'cc-by', {}).items[0]?.fields,
    ['experimental_n', 'experimental_mean', 'control_n', 'control_sd']);
});

test('数の途中は除き、符号、桁区切り、小数点と末尾のゼロを吸収する', () => {
  const docs = [doc('112 12.5 1,012 −5·30 -2.0 8⋅1')];
  assert.equal(labelByOccurrence('12', docs), 'not_in_documents');
  for (const gold of ['1012', '5.3', '2', '−8.10']) assert.equal(labelByOccurrence(gold, docs), 'reported');
});

function fake(chat: LLMProvider['chat']): LLMProvider {
  return { model: modelId, providerId: 'gemini', supportsImageInput: true, chat };
}
const key = 'outcome:o1|arm:77';
function reply() {
  const text = JSON.stringify([{ field_id: 'cases', entity_key: key, value: '12', not_reported: false,
    quote: '12 9 30 32', page: 1, document_index: 1, confidence: 'high' }]);
  return { text, raw: {}, tokensIn: 30, tokensOut: 5, cachedTokensIn: null };
}

test('担当の重なる依頼へ鍵を渡し、停止後は台帳も呼び出しも重複させない', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'prod-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const job = prepare(studyOf(11), config);
  assert.deepEqual(job.plan.batches.map(batch => batch.outcomeIds?.length), [3, 3, 3, 2]);
  // 本番は次の担当分だけに鍵を絞るので、引き継ぎを観測するために担当を一つ重ねる。
  job.plan.batches[1]!.outcomeIds = ['o1', 'o4', 'o5', 'o6'];
  const prompts: string[] = [];
  const inner = fake(async messages => {
    prompts.push(JSON.stringify(messages[1]?.content));
    return reply();
  });
  const first = guard(dir, 0, 0.25);
  assert.equal(await runStudy(job, first, { lastFinished: 0 }, inner), null);
  assert.equal(first.stop, 1);
  assert.equal(await readOptional(path.join(dir, `${job.input.runId}.json`)), null);
  assert.equal(prompts.length, 1);
  const result = await runStudy(job, guard(dir, first.total, 1), { lastFinished: 0 }, inner);
  assert.equal(result?.tokensIn, 120);
  assert.equal(prompts.length, 4);
  assert.ok(prompts[1]?.includes(key));
  const ledger = await readLedger(path.join(dir, '_ledger.jsonl'));
  assert.deepEqual(ledger.map(line => line.chunk), [0, 1, 2, 3]);
});

test('認証失敗は全体を止め、通常の失敗なら部分成功を残す', async t => {
  for (const status of [401, 400]) {
    const dir = await mkdtemp(path.join(tmpdir(), 'prod-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    let calls = 0;
    let second = '';
    const state = guard(dir, 0, 1);
    const inner = fake(async messages => {
      calls++;
      if (status === 401 || calls === 2) {
        if (calls === 2) second = JSON.stringify(messages[1]?.content);
        throw Object.assign(new Error('失敗'), { status });
      }
      return reply();
    });
    const result = await runStudy(prepare(studyOf(11), config), state, { lastFinished: 0 }, inner);
    if (status === 401) {
      assert.equal(state.stop, 2);
      assert.equal(calls, 1);
      assert.equal(result, null);
    } else {
      assert.ok(second && !second.includes(key));
      assert.ok(result);
      assert.equal(result.outcome, 'ok');
      assert.equal(calls, 4);
      assert.equal(result.batchFailures.length, 1);
      assert.equal(result.batchFailures[0]?.reason, 'api_error');
      assert.deepEqual(result.batchFailures[0]?.outcomeIds, ['o4', 'o5', 'o6']);
    }
    assert.equal((await readLedger(path.join(dir, '_ledger.jsonl'))).length, calls);
  }
});

function answer(index: number, arm: string, value: string | null, fieldId = 'cases'): ScoringItem {
  return { fieldId, entityKey: `outcome:o${index}${arm ? '|arm:' + arm : ''}`, value, notReported: value === null,
    quote: value, anchorStatus: 'exact' };
}
test('断片だけをまとめる', () => {
  const item = answer(1, '1', '12');
  assert.deepEqual(scoringItems([{ ...item, quoteSeq: null }, { ...item, quoteSeq: 1 },
    { ...item, quoteSeq: 2, quote: '次' }]), [item, { ...item, quote: '12 ... 次', anchorStatus: 'segments' }]);
});

function record(items: ScoringItem[], cells = 24): ProdRecord {
  return { ...config, runId: 'sample', studyKey: studyOf().studyKey, reviewId: 'sample', model: modelId,
    promptVersion: 1, fieldCount: 2, outcomeCount: cells / 4, cells, batchCount: 1, chunkSizes: [cells / 4],
    outcome: 'ok', batchFailures: [], rejectedCount: 0, items, calls: 1, tokensIn: 0, tokensOut: 0,
    listCostUsd: 1, elapsedMs: 1 };
}
test('群なしの未報告は全群、群なしの値は一群だけ緩い判定で補う', () => {
  const run = record([answer(1, '', null), answer(1, '', '30', 'n')]);
  const result = scoreProduct([{ study: studyOf(1), run }]);
  assert.equal(result.missingStrict, 4);
  assert.equal(result.missingLenient, 1);
});
test('同数の入れ替わり、曖昧な群とアウトカム内の矛盾を区別する', () => {
  const run = record([answer(1, '1', '12'), answer(1, '2', '9'), answer(2, '2', '12'), answer(2, '1', '9'),
    answer(3, '1', '12'), answer(3, '2', '12'), answer(3, '3', '9'),
    answer(4, '1', '12'), answer(4, '2', '9'), answer(4, '2', '30', 'n'), answer(4, '1', '32', 'n')]);
  const { arms } = scoreProduct([{ study: studyOf(4), run }]);
  assert.equal(arms.conflicts, 1);
  assert.equal(arms.outcomes, 2);
  assert.equal(arms.outcomeRate, 0.5);
  assert.equal(arms.studyRate, 0);
});
test('条件の境界を含み、小さい研究は一括のまま合成する', () => {
  assert.deepEqual(conditions(0.05, 0.2, 0.2, 0.88, 0.9), { accuracy: true, wrong: true, anchor: true });
  assert.deepEqual(conditions(0.049, 0.21, 0.2, 0.87, 0.9), { accuracy: false, wrong: false, anchor: false });
  const hit = answer(1, '', '12', 'experimental_cases');
  const { summary } = scoreGrouped([{ study: studyOf(), whole: record([]), split: record([hit]) },
    { study: studyOf(1), whole: record([hit], 4) }]);
  assert.equal(summary.allStudies.auto.reported.micro, 2 / 28);
  assert.equal(summary.allStudies.whole.reported.micro, 1 / 28);
  assert.equal(summary.difference.reported.lower, 1 / 24);
});
