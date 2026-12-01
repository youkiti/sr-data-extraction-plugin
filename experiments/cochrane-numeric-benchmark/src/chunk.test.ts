import assert from 'node:assert/strict';
import test from 'node:test';
import type { RejectedAiItem } from '../../../src/features/extraction/validateAiOutput';
import { planRun } from '../../../src/features/extraction/planRun';
import type { DocumentRecord } from '../../../src/domain/document';
import { outcomesPerRequest } from './config';
import { buildFields, buildOutcomeList, FIELD_ORDER, chunkSchemaInput } from './schema';
import { buildStudyRequest, buildStudyRequests } from './prompt';
import { chunkResumeDecision, mergeChunks, type ChunkRecord } from './chunk';
import { parseLedger, type LedgerEntry } from './ledger';
import { requestHashes, runIdFor } from './resume';
import { sha256, type EvaluationSet } from './io';
import type { Study, TaskItem, UsableDocument } from './evaluationSet';

const items: TaskItem[] = Array.from({ length: 5 }, (_, i) => ({ row_id: `r${i}`, data_type: 'continuous',
  fields: i === 4 ? ['control_mean'] : [...FIELD_ORDER], analysis_name: `Outcome ${i + 1}` }));
const study: Study = { tier: 'cc-by', reviewId: 'R', studyKey: 'R/S', stem: 'S', taskPath: '', context: {
  timing_rules: ['Use the final visit.'] }, items,
  task: { pmcid: 'PMC1', tier: 'cc-by', study_id: 'S', documents: [], items, gold: {} } };
const docs: UsableDocument[] = [{ pmcid: 'PMC1', pdf_path: null, pages: [{ page: 1, text: 'Synthetic article.' }] }];
const line: LedgerEntry = { runId: 'run', attempt: 1, attemptAt: '2026-12-01T00:00:00Z', model: 'gemini-3.8-flash',
  studyKey: study.studyKey, outcome: 'request_failed', tokensIn: 10, tokensOut: 2, cachedTokensIn: null,
  guardCostUsd: 1, costBasis: 'measured', elapsedMs: 5 };
function record(chunk: number, overrides: Partial<ChunkRecord> = {}): ChunkRecord {
  return { runId: 'run', model: line.model, studyKey: study.studyKey, tier: study.tier, reviewId: study.reviewId,
    promptVersion: 1, executedAt: line.attemptAt, attempts: 2, elapsedMs: 10, tokensIn: 100, tokensOut: 20,
    cachedTokensIn: 4, thoughtsTokens: 3, sentSettings: { model: 'first' }, responseModel: null,
    guardCostUsd: 1, listCostUsd: 2, reportCostUsd: 3, attemptsGuardCostUsd: 4, costBasis: 'measured',
    outcome: 'ok', error: null, items: [], rejected: [], rawText: 'response', chunk,
    outcomeIds: [`o${chunk + 1}`], finishReason: 'completed', ...overrides };
}

test('本番 planner は全 outcome_result フィールドを長文でも一つのバッチに保つ', () => {
  const fields = buildFields(items);
  assert.equal(fields.length, 8);
  for (const charCount of [89_258, 2_000_000]) {
    const document: DocumentRecord = { documentId: 'D', studyId: 'S', documentRole: 'article', driveFileId: '',
      sourceFileId: null, filename: '', pmid: null, doi: null, textRef: null, textStatus: 'ok', pageCount: null,
      charCount, importedAt: '', importedBy: '', note: null, excluded: false, exclusionReason: null,
      exclusionNote: null, excludedAt: null };
    const plan = planRun({ documents: [document], fields, model: 'gemini-3.8-flash' });
    assert.equal(plan.batches.length, 1);
    assert.equal(plan.batches[0]!.studyId, 'S');
    assert.deepEqual(plan.batches[0]!.fieldIds, [...FIELD_ORDER]);
  }
});

test('分割数は未指定と空を許容し、正の整数だけを受け付ける', () => {
  assert.equal(outcomesPerRequest({}), null);
  assert.equal(outcomesPerRequest({ BENCH_OUTCOMES_PER_REQUEST: '' }), null);
  for (const value of ['1', '2', '100']) assert.equal(outcomesPerRequest({ BENCH_OUTCOMES_PER_REQUEST: value }), Number(value));
  for (const value of ['0', '-1', '1.5', 'abc', 'Infinity']) {
    assert.throws(() => outcomesPerRequest({ BENCH_OUTCOMES_PER_REQUEST: value }), /BENCH_OUTCOMES_PER_REQUEST.*正の整数/);
  }
});

test('既定の依頼は同一で、分割時も outcome ID と必要フィールドを保つ', () => {
  const { chunk, outcomeIds, ...request } = buildStudyRequests(study, docs, null)[0]!;
  assert.equal(chunk, 0);
  assert.deepEqual(outcomeIds, ['o1', 'o2', 'o3', 'o4', 'o5']);
  assert.deepEqual(request, buildStudyRequest(study, docs));
  assert.equal(JSON.stringify(request), JSON.stringify(buildStudyRequest(study, docs)));
  assert.deepEqual(buildOutcomeList(items), buildOutcomeList(items, 0));
  const chunks = buildStudyRequests(study, docs, 2);
  assert.deepEqual(chunks.map((entry) => entry.chunk), [0, 1, 2]);
  assert.deepEqual(chunks.map((entry) => entry.outcomeIds), [['o1', 'o2'], ['o3', 'o4'], ['o5']]);
  assert.deepEqual(chunks[2]!.fields.map((field) => field.fieldId), ['control_mean']);
  assert.deepEqual(chunkSchemaInput(study, items.slice(4), 4).outcomeList.map((entry) => entry.outcomeId), ['o5']);
  assert.equal(chunks[2]!.documentCount, 1);
});

test('chunk の再開は同じ研究の同じ chunk の台帳だけで数え、保存済みを優先する', () => {
  assert.deepEqual(chunkResumeDecision('run', 1, [], false), { kind: 'execute', attempt: 1 });
  const lines = [{ ...line, chunk: 1 }, { ...line, chunk: 1, attempt: 2 }, { ...line, chunk: 0 },
    { ...line, runId: 'other', chunk: 1 }];
  assert.deepEqual(chunkResumeDecision('run', 1, lines, false), { kind: 'execute', attempt: 3 });
  assert.deepEqual(chunkResumeDecision('run', 2, lines, false), { kind: 'execute', attempt: 1 });
  const exhausted = [...lines, { ...line, chunk: 1, attempt: 3 }, { ...line, chunk: 1, attempt: 4 }];
  assert.deepEqual(chunkResumeDecision('run', 1, exhausted, false), { kind: 'finalise', last: exhausted.at(-1) });
  assert.deepEqual(chunkResumeDecision('run', 1, exhausted, true), { kind: 'reuse' });
  const old = parseLedger(JSON.stringify(line) + '\n')[0]!;
  assert.equal(old.chunk, null); assert.equal(old.chunkCount, null); assert.equal(old.finishReason, null);
});

test('chunk 集約は成功項目を保ち、最初の失敗・エラー・モデルと合計値を返す', () => {
  const item = { fieldId: 'control_mean', entityKey: 'outcome:o9', value: '4', notReported: false,
    quote: null, anchorStatus: null };
  const rejected: RejectedAiItem = { index: 0, reason: 'invalid_shape', detail: '形式', raw: {} };
  const first = record(0, { items: [item], rejected: [rejected] });
  const second = record(1, { outcome: 'format_error', error: '形式', finishReason: 'completed', items: [item],
    cachedTokensIn: null, thoughtsTokens: null, responseModel: 'actual' });
  const third = record(2, { outcome: 'request_failed', error: '通信', finishReason: 'timeout',
    sentSettings: { model: 'third' }, responseModel: 'later', rejected: [rejected] });
  const merged = mergeChunks([first, second, third]);
  assert.equal(merged.outcome, 'format_error'); assert.equal(merged.error, '形式');
  assert.deepEqual(merged.items, [item]); assert.deepEqual(merged.rejected, [rejected, rejected]);
  assert.equal(merged.attempts, 6); assert.equal(merged.elapsedMs, 30);
  assert.equal(merged.tokensIn, 300); assert.equal(merged.tokensOut, 60);
  assert.equal(merged.guardCostUsd, 3); assert.equal(merged.listCostUsd, 6);
  assert.equal(merged.reportCostUsd, 9); assert.equal(merged.attemptsGuardCostUsd, 12);
  assert.equal(merged.cachedTokensIn, null); assert.equal(merged.thoughtsTokens, null);
  assert.equal(merged.rawText, null); assert.equal(merged.requests, 3);
  assert.equal(merged.responseModel, 'actual'); assert.deepEqual(merged.sentSettings, first.sentSettings);
  assert.deepEqual(merged.chunks?.map((entry) => entry.outOfChunkItems), [1, 1, 0]);
  assert.deepEqual(merged.chunks?.map((entry) => entry.rejectedCount), [1, 0, 1]);
  assert.deepEqual(merged.chunks?.map((entry) => entry.finishReason), ['completed', 'completed', 'timeout']);
  const ok = mergeChunks([record(0), record(1)]);
  assert.equal(ok.outcome, 'ok'); assert.equal(ok.error, null); assert.equal(ok.responseModel, null);
  assert.equal(ok.cachedTokensIn, 8); assert.equal(ok.thoughtsTokens, 6);
  assert.equal(mergeChunks([record(0, { cachedTokensIn: null }), record(1)]).thoughtsTokens, 6);
  assert.equal(mergeChunks([record(0, { thoughtsTokens: null }), record(1)]).cachedTokensIn, 8);
  assert.throws(() => mergeChunks([]), /chunk/);
});

test('既定ハッシュは従来の計算式と一致し、K と codex effort の変更を検出する', () => {
  const names = ['BENCH_MODELS', 'BENCH_OUTCOMES_PER_REQUEST', 'BENCH_CODEX_EFFORT'] as const;
  const previous = names.map((name) => process.env[name]);
  const set: EvaluationSet = { studies: [study], documents: new Map([[study.studyKey, docs]]),
    values: [], excluded: [], hashes: {}, emptyGold: {} };
  try {
    const { messages, chatOptions } = buildStudyRequest(study, docs);
    for (const model of ['gemini-3.8-flash', 'gpt-6.2-sol']) {
      process.env.BENCH_MODELS = model;
      process.env.BENCH_CODEX_EFFORT = 'low';
      delete process.env.BENCH_OUTCOMES_PER_REQUEST;
      const key = `request/${runIdFor(model, study.studyKey)}`;
      const original = requestHashes(set)[key];
      assert.equal(original, sha256(JSON.stringify(model === 'gpt-6.2-sol'
        ? { messages, chatOptions, codex: { reasoningEffort: 'low' } } : { messages, chatOptions })));
      process.env.BENCH_OUTCOMES_PER_REQUEST = '';
      assert.equal(requestHashes(set)[key], original);
      process.env.BENCH_OUTCOMES_PER_REQUEST = '2';
      const split = requestHashes(set)[key];
      assert.notEqual(split, original); assert.equal(requestHashes(set)[key], split);
      process.env.BENCH_OUTCOMES_PER_REQUEST = '3';
      assert.notEqual(requestHashes(set)[key], split);
      process.env.BENCH_OUTCOMES_PER_REQUEST = '2';
      if (model === 'gpt-6.2-sol') {
        process.env.BENCH_CODEX_EFFORT = 'medium';
        assert.notEqual(requestHashes(set)[key], split);
      }
    }
  } finally {
    names.forEach((name, i) => {
      if (previous[i] === undefined) delete process.env[name]; else process.env[name] = previous[i];
    });
  }
});
