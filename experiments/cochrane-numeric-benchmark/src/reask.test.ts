import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fieldsPerRequest, requestSettings } from './config';
import { buildReaskRequest, buildStudyRequests } from './prompt';
import { chunkResumeDecision, readChunk, writeJsonAtomic, type ChunkRecord } from './chunk';
import { assertReaskTargets, canReask, mergeReasks, reaskTargets } from './reask';
import { metrics, scoreStage, scoringInputs } from './score';
import type { Study, UsableDocument } from './evaluationSet';
import type { ScoringItem } from './runner';
import type { LedgerEntry } from './ledger';

const items = ['control_n', 'experimental_mean', 'control_mean'].map((field, i) => ({
  row_id: `r${i}`, data_type: 'continuous', fields: [field], analysis_name: `Measure ${i}`, outcome: `Visit ${i}` }));
const study: Study = { tier: 'cc-by', reviewId: 'R', studyKey: 'R/S', stem: 'S', taskPath: '', context: null, items,
  task: { pmcid: 'PMC1', tier: 'cc-by', study_id: 'S', documents: [], items, gold: {} } };
const docs: UsableDocument[] = [{ pmcid: 'PMC1', pdf_path: null, pages: [{ page: 1, text: 'Synthetic text.' }] }];
const answer = (i: number, value: string | null, overrides: Partial<ScoringItem> = {}): ScoringItem => ({
  fieldId: items[i - 1]!.fields[0]!, entityKey: `outcome:o${i}`, value, notReported: false,
  quote: null, anchorStatus: null, ...overrides });
const line: LedgerEntry = { runId: 'run', model: 'gemini-3.8-flash', studyKey: study.studyKey, attempt: 1,
  attemptAt: '2026-12-01T00:00:00Z', outcome: 'ok', tokensIn: 20, tokensOut: 7, cachedTokensIn: null,
  guardCostUsd: 1, costBasis: 'measured', elapsedMs: 12, chunk: 0 };
function fake(chunk: number, answers: ScoringItem[], overrides: Partial<ChunkRecord> = {}): ChunkRecord {
  return { ...line, chunk, outcomeIds: ['o1'], tier: study.tier, reviewId: study.reviewId, promptVersion: 1,
    executedAt: line.attemptAt, attempts: 1, thoughtsTokens: 3, sentSettings: null, responseModel: null,
    listCostUsd: 1, reportCostUsd: 1, attemptsGuardCostUsd: 1, error: null, finishReason: 'completed',
    items: answers, rejected: [], rawText: null, ...overrides };
}

test('欄数と項目数は排他で、聞き直しはどちらかの指定時だけ有効', () => {
  assert.equal(fieldsPerRequest({}), null);
  assert.equal(fieldsPerRequest({ BENCH_FIELDS_PER_REQUEST: ' ' }), null);
  assert.equal(fieldsPerRequest({ BENCH_FIELDS_PER_REQUEST: ' 7 ' }), 7);
  for (const value of ['0', '-1', '1.5', 'abc', 'Infinity']) {
    assert.throws(() => fieldsPerRequest({ BENCH_FIELDS_PER_REQUEST: value }), /正の整数/);
  }
  assert.deepEqual(requestSettings({}), { k: null, n: null, split: false, reask: false, candidates: false });
  assert.throws(() => requestSettings({ BENCH_FIELDS_PER_REQUEST: '2', BENCH_OUTCOMES_PER_REQUEST: '1' }), /併用/);
  assert.throws(() => requestSettings({ BENCH_REASK: '1' }), /分割/);
  for (const name of ['BENCH_OUTCOMES_PER_REQUEST', 'BENCH_FIELDS_PER_REQUEST']) {
    assert.equal(requestSettings({ [name]: '2' }).reask, false);
    assert.equal(requestSettings({ [name]: '2', BENCH_REASK: '1' }).reask, true);
    for (const value of ['', '0', '2', 'true']) assert.throws(() => requestSettings({ [name]: '2', BENCH_REASK: value }));
  }
});

test('各項目自身の欄で欠落と根拠不備を区別し、複数値や報告なしだけなら聞き直さない', () => {
  const good = answer(1, '0', { forcedLowReasons: [] });
  const empty = answer(1, ' ', { anchorStatus: 'failed' });
  const reason = (...answers: ScoringItem[]) => reaskTargets(study, fake(0, answers)).map((target) => target.reason);
  assert.deepEqual(reason(), ['missing']);
  assert.deepEqual(reason(empty, answer(1, null)), ['missing']);
  assert.deepEqual(reason(good, answer(1, '8', { forcedLowReasons: ['input_not_in_quote'] })), ['unsupported']);
  assert.deepEqual(reason(answer(1, '5', { anchorStatus: 'failed' })), ['unsupported']);
  assert.deepEqual(reason(good, empty, answer(1, '9')), []);
  assert.deepEqual(reason(answer(1, null, { notReported: true })), []);
  assert.equal(buildReaskRequest(study, docs, fake(0, [good]), 1), null);
  for (const outcome of ['format_error', 'request_failed'] as const) {
    const failed = fake(0, [], { outcome });
    assert.equal(buildReaskRequest(study, docs, failed, 1), null);
    assert.equal(mergeReasks(study, [failed], []).outcome, outcome);
  }
});

test('飛び番でも説明と文面は通常の依頼と同じで、前の値を含めない', () => {
  const first = fake(0, [answer(1, '813579', { anchorStatus: 'failed' }), answer(2, '4')], { outcomeIds: ['o1', 'o2', 'o3'] });
  const request = buildReaskRequest(study, docs, first, 1)!;
  assert.deepEqual(request.outcomeIds, ['o1', 'o3']);
  assert.deepEqual(request.fields.map((field) => field.fieldId), ['control_n', 'control_mean']);
  assert.ok(!JSON.stringify(request.messages).includes('813579'));
  const onlyLast = fake(0, [answer(1, '2'), answer(2, '4')], { outcomeIds: first.outcomeIds });
  assert.deepEqual(buildReaskRequest(study, docs, onlyLast, 1)!.messages, buildStudyRequests(study, docs, 1)[2]!.messages);
});

test('対象の全候補を差し替え、使える要素がない欄は残し、対象外は捨てる', () => {
  const old = answer(1, '5', { anchorStatus: 'failed' });
  const keep = answer(2, '7', { forcedLowReasons: ['input_not_in_quote'] });
  const first = fake(0, [old, answer(1, '6'), keep], { outcomeIds: ['o1', 'o2', 'o3'] });
  const absent = answer(1, null, { notReported: true });
  const value = answer(3, '9', { entityKey: 'outcome:o3|arm:2' });
  const other = answer(3, '10');
  const extra = fake(1, [absent, answer(2, ' '), value, other, answer(1, '1', { fieldId: 'control_mean' })]);
  const run = mergeReasks(study, [first], [extra]);
  assert.deepEqual(run.itemsBeforeReask, first.items);
  assert.deepEqual(run.items, [keep, absent, value, other]);
  assert.deepEqual(run.reask, { firstRequests: 1, requests: 1, failedRequests: 0,
    targetCells: { missing: 1, unsupported: 2 }, replacedCells: 2 });
});

test('値と報告なしが矛盾する要素は初回判定を変えず、聞き直しでは採用しない', () => {
  const conflict = answer(1, '0', { notReported: true });
  assert.deepEqual(reaskTargets(study, fake(0, [conflict])), []);
  const first = fake(0, [answer(1, '5', { anchorStatus: 'failed' })]);
  const merge = (...answers: ScoringItem[]) => mergeReasks(study, [first], [fake(1, answers)]);
  assert.deepEqual(merge(conflict).items, first.items);
  assert.equal(merge(conflict).reask?.replacedCells, 0);
  for (const valid of [answer(1, '0'), answer(1, null, { notReported: true })]) {
    assert.deepEqual(merge(conflict, valid).items, [valid]);
  }
});

test('初回の一部が失敗した研究は、ほかの依頼に欠落があっても聞き直さない', () => {
  const missing = fake(0, []);
  assert.equal(canReask([missing, fake(1, [])]), true);
  for (const outcome of ['format_error', 'request_failed'] as const) {
    assert.equal(canReask([missing, fake(1, [], { outcome })]), false);
  }
});

test('保存済みの聞き直しは順序を問わず対象欄の組が一致するときだけ再利用する', () => {
  const first = fake(0, [], { outcomeIds: ['o1', 'o2'] });
  const current = buildReaskRequest(study, docs, first, 1)!.reaskTargets;
  const a = { outcomeId: 'o1', fieldId: 'control_n' };
  const b = { outcomeId: 'o2', fieldId: 'experimental_mean' };
  assert.deepEqual(current, [a, b]);
  assert.doesNotThrow(() => assertReaskTargets(fake(1, [], { reaskTargets: [b, a] }), current));
  for (const reaskTargets of [undefined, [a], [a, a], [a, b, b],
    [{ ...a, fieldId: b.fieldId }, { ...b, fieldId: a.fieldId }], [a, { ...b, outcomeId: 'o3' }]]) {
    assert.throws(() => assertReaskTargets(fake(1, [], { reaskTargets }), current), /新しい BENCH_RUN_LABEL/);
  }
});

test('聞き直しの失敗は費用と試行に含め、研究の成否と初回の答えを保つ', () => {
  const first = fake(0, [answer(1, '5', { anchorStatus: 'failed' })]);
  for (const outcome of ['request_failed', 'format_error'] as const) {
    const run = mergeReasks(study, [first], [fake(1, [], { outcome, error: '失敗', finishReason: 'other' })]);
    assert.deepEqual(run.items, first.items);
    assert.equal(run.outcome, 'ok'); assert.equal(run.error, null); assert.equal(run.finishReason, 'completed');
    assert.equal(run.requests, 2); assert.equal(run.attempts, 2); assert.equal(run.guardCostUsd, 2);
    assert.equal(run.chunks?.[1]?.outcome, outcome);
    assert.equal(run.reask?.failedRequests, 1); assert.equal(run.reask?.replacedCells, 0);
  }
});

test('再開時は保存した初回から同じ依頼を作り、元の番号に初回の総数を足す', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reask-'));
  try {
    const first = fake(1, [], { outcomeIds: ['o2'] });
    const file = path.join(dir, 'run.c1.json');
    await writeJsonAtomic(file, first);
    const request = buildReaskRequest(study, docs, (await readChunk(file))!, 3)!;
    assert.deepEqual(request, buildReaskRequest(study, docs, first, 3));
    assert.equal(request.chunk, 4);
    const ledger = [{ ...line, chunk: 1 }, { ...line, chunk: 4 }];
    assert.deepEqual(chunkResumeDecision('run', request.chunk, ledger, false), { kind: 'execute', attempt: 2 });
    const extra = path.join(dir, 'run.c4.json');
    await writeJsonAtomic(extra, fake(4, [answer(2, '4')], { outcomeIds: ['o2'] }));
    assert.deepEqual(chunkResumeDecision('run', request.chunk, ledger, !!(await readChunk(extra))), { kind: 'reuse' });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('初回採点は初回の再試行を含め、聞き直しの費用・時間・トークンを除く', () => {
  const first = fake(0, []);
  const run = mergeReasks(study, [first], [fake(1, [answer(1, '3')], { thoughtsTokens: null, elapsedMs: 80 })]);
  const ledger = [line, { ...line, attempt: 2 }, { ...line, chunk: 1, elapsedMs: 80 }];
  assert.deepEqual(scoringInputs([run], ledger, scoreStage({})), { runs: [run], ledger });
  for (const value of ['', 'after']) assert.throws(() => scoreStage({ BENCH_SCORE_STAGE: value }));
  const stage = scoreStage({ BENCH_SCORE_STAGE: 'before-reask' });
  assert.throws(() => scoringInputs([first], ledger, stage), /itemsBeforeReask/);
  const before = scoringInputs([run], ledger, stage);
  assert.deepEqual(before.runs[0]!.items, []);
  assert.deepEqual(before.ledger, ledger.slice(0, 2));
  const result = metrics([], before.runs, before.ledger);
  assert.equal(result.reportCostPerStudy, metrics([], [first], ledger.slice(0, 2)).reportCostPerStudy);
  assert.equal(result.tokensInPerStudy, 40); assert.equal(result.tokensOutPerStudy, 14);
  assert.equal(result.thoughtsTokensPerStudy, 3); assert.equal(result.retries, 1);
  assert.equal(result.elapsedMsSuccessfulRunMean, 12); assert.equal(result.elapsedMsPerRequestMean, 12);
});
