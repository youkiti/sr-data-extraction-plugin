import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { RejectedAiItem } from '../../../src/features/extraction/validateAiOutput';
import { planRun } from '../../../src/features/extraction/planRun';
import type { DocumentRecord } from '../../../src/domain/document';
import { outcomesPerRequest } from './config';
import { buildFields, buildOutcomeList, FIELD_ORDER, chunkSchemaInput } from './schema';
import { buildStudyRequest, buildStudyRequests } from './prompt';
import { chunkResumeDecision, mergeChunks, readChunk, writeJsonAtomic, type ChunkRecord } from './chunk';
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

test('破損 chunk は退避して未保存扱いにし、台帳から再開する', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cochrane-test-'));
  try {
    const invalid = ['{', 'null', '[]', '{}', JSON.stringify({ ...record(0), outcome: 'unknown' }),
      JSON.stringify({ ...record(0), items: {} }), JSON.stringify({ ...record(0), chunk: '0' })];
    for (const [index, text] of invalid.entries()) {
      const name = `run.c${index}.json`;
      const file = path.join(dir, name);
      await writeFile(file, text, 'utf8');
      assert.equal(await readChunk(file), null);
      assert.equal(await readChunk(file), null);
      const backups = (await readdir(dir)).filter((entry) => entry.startsWith('_corrupt-') && entry.endsWith(`__${name}.bak`));
      assert.equal(backups.length, 1);
      assert.equal(await readFile(path.join(dir, backups[0]!), 'utf8'), text);
    }
    assert.deepEqual(chunkResumeDecision('run', 0, [{ ...line, chunk: 0 }],
      await readChunk(path.join(dir, 'run.c0.json')) !== null), { kind: 'execute', attempt: 2 });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('dry run の破損 chunk 読み取りはファイルを移動せず、一時ファイルは読まない', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cochrane-test-'));
  try {
    const file = path.join(dir, 'run.c0.json');
    for (const text of ['{', '{}']) {
      await writeFile(file, text, 'utf8');
      assert.equal(await readChunk(file, false), null);
      assert.deepEqual(await readdir(dir), ['run.c0.json']);
      assert.equal(await readFile(file, 'utf8'), text);
    }
    for (const outcome of ['ok', 'format_error', 'request_failed'] as const) {
      const saved = record(0, { outcome });
      await writeJsonAtomic(file, saved);
      assert.deepEqual(await readChunk(file), saved);
      assert.deepEqual(await readChunk(file, false), saved);
    }
    const missing = path.join(dir, 'run.c1.json');
    await writeFile(`${missing}.tmp-1-1`, JSON.stringify(record(1)), 'utf8');
    assert.equal(await readChunk(missing), null);
    assert.equal(await readChunk(missing, false), null);
    assert.deepEqual((await readdir(dir)).sort(), ['run.c0.json', 'run.c1.json.tmp-1-1']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('原子的な保存は確定ファイルだけを残し、既存の結果を置き換える', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cochrane-test-'));
  try {
    const folder = path.join(dir, '_chunks');
    const file = path.join(folder, 'run.c0.json');
    await writeJsonAtomic(file, record(0));
    assert.deepEqual(await readdir(folder), ['run.c0.json']);
    const saved = record(0, { attempts: 3 });
    await writeJsonAtomic(file, saved);
    assert.deepEqual(await readdir(folder), ['run.c0.json']);
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), saved);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('費用根拠は全 chunk が同じなら維持し、混在時は最初の非 measured を採る', () => {
  const bases = ['measured', 'estimated_input_tokens', 'measured_failure', 'estimated_output_limit', 'estimated_input_only'] as const;
  for (const costBasis of bases) {
    const merged = mergeChunks([record(0, { costBasis }), record(1, { costBasis })]);
    assert.equal(merged.costBasis, costBasis);
    assert.deepEqual(merged.chunks?.map((entry) => entry.costBasis), [costBasis, costBasis]);
  }
  for (const values of [bases, ['estimated_input_only', 'measured', 'measured_failure'] as const]) {
    const merged = mergeChunks(values.map((costBasis, i) => record(i, { costBasis })));
    assert.equal(merged.costBasis, values.find((costBasis) => costBasis !== 'measured'));
    assert.deepEqual(merged.chunks?.map((entry) => entry.costBasis), [...values]);
  }
});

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

test('欄の上限は型が混在しても和集合で判定し、単独で超える項目も順番どおり送る', () => {
  const binary = { ...items[0]!, data_type: 'dichotomous', fields: ['experimental_cases', 'control_n'] };
  const mixed = { ...study, items: [binary, binary, items[4]!, items[0]!, binary] };
  const ids = (limit: number) => buildStudyRequests(mixed, docs, null, limit).map((chunk) => chunk.outcomeIds);
  assert.deepEqual(ids(4), [['o1', 'o2'], ['o3'], ['o4'], ['o5']]);
  assert.deepEqual(ids(8), [['o1', 'o2'], ['o3'], ['o4'], ['o5']]);
  assert.deepEqual(ids(9), [['o1', 'o2', 'o3'], ['o4'], ['o5']]);
  assert.deepEqual(ids(1), [['o1'], ['o2'], ['o3'], ['o4'], ['o5']]);
  assert.deepEqual(buildStudyRequests(mixed, docs, null, 9)[0]!.fields.map((field) => field.fieldId),
    ['experimental_cases', 'control_n', 'control_mean']);
  assert.deepEqual(buildStudyRequests(study, docs, null, 16), buildStudyRequests(study, docs, 2));
});

test('項目数だけのハッシュを維持し、欄数の上限と聞き直しの版を区別する', () => {
  const names = ['BENCH_MODELS', 'BENCH_OUTCOMES_PER_REQUEST', 'BENCH_FIELDS_PER_REQUEST', 'BENCH_REASK'];
  const previous = names.map((name) => process.env[name]);
  const set: EvaluationSet = { studies: [study], documents: new Map([[study.studyKey, docs]]),
    values: [], excluded: [], hashes: {}, emptyGold: {} };
  try {
    process.env.BENCH_MODELS = line.model;
    delete process.env.BENCH_FIELDS_PER_REQUEST;
    delete process.env.BENCH_REASK;
    process.env.BENCH_OUTCOMES_PER_REQUEST = '2';
    const hash = () => requestHashes(set)[`request/${runIdFor(line.model, study.studyKey)}`];
    const chunks = buildStudyRequests(study, docs, 2).map((chunk) => ({ ...chunk,
      fields: chunk.fields.map(({ allowDerivation: _omit, ...field }) => field) }));
    assert.equal(hash(), sha256(JSON.stringify({ outcomesPerRequest: 2, chunks })));
    process.env.BENCH_REASK = '1';
    assert.equal(hash(), sha256(JSON.stringify({ outcomesPerRequest: 2, chunks, reask: { version: 1 } })));
    delete process.env.BENCH_OUTCOMES_PER_REQUEST;
    process.env.BENCH_FIELDS_PER_REQUEST = '16';
    assert.equal(hash(), sha256(JSON.stringify({ fieldsPerRequest: 16, chunks, reask: { version: 1 } })));
    delete process.env.BENCH_REASK;
    assert.equal(hash(), sha256(JSON.stringify({ fieldsPerRequest: 16, chunks })));
    process.env.BENCH_FIELDS_PER_REQUEST = '17';
    assert.equal(hash(), sha256(JSON.stringify({ fieldsPerRequest: 17, chunks })));
    const merged = mergeChunks([record(0)]);
    assert.ok(!('reask' in merged) && !('itemsBeforeReask' in merged) && !('thoughtsTokens' in merged.chunks![0]!));
  } finally {
    names.forEach((name, i) => {
      if (previous[i] === undefined) delete process.env[name]; else process.env[name] = previous[i];
    });
  }
});
