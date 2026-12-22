import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import type { DocumentRecord } from '../../../src/domain/document';
import type { Evidence } from '../../../src/domain/evidence';
import type { LLMProvider } from '../../../src/lib/llm/LLMProvider';
import { executeRun, type BatchFailure } from '../../../src/features/extraction/executeRun';
import { planRun } from '../../../src/features/extraction/planRun';
import { EXTRACT_DATA_PROMPT_VERSION as promptVersion } from '../../../src/features/extraction/skills/extractData';
import { writeJsonAtomic } from './chunk';
import { apiConcurrency, benchRoot, repoRoot, runsDir } from './config';
import { costLimits, otherSpend, safeError } from './cost';
import { readOptional, sha256 } from './io';
import { assertRunFilesLedger, budgetSpend, readLedger } from './ledger';
import { band, loadInputs, materials, selectStudies, settings, type ProdStudy, type Settings } from './prodInput';
import { createProdProvider, guard, modelId, type Guard } from './prodProvider';
import { runIdFor } from './resume';
import type { ScoringItem } from './runner';

export interface ProdRecord extends Settings {
  runId: string;
  model: string;
  studyKey: string;
  reviewId: string;
  promptVersion: number;
  fieldCount: number;
  outcomeCount: number;
  cells: number;
  batchCount: number;
  chunkSizes: number[];
  outcome: 'ok' | 'request_failed';
  batchFailures: (Pick<BatchFailure, 'reason' | 'failureKind' | 'detail'> & { outcomeIds?: readonly string[] })[];
  rejectedCount: number;
  items: ScoringItem[];
  calls: number;
  tokensIn: number;
  tokensOut: number;
  listCostUsd: number;
  elapsedMs: number;
}

export function scoringItems(rows: (ScoringItem & Pick<Evidence, 'quoteSeq'>)[]) {
  const items: ScoringItem[] = [];
  const segments = new Map<string, ScoringItem>();
  for (const { fieldId, entityKey, value, notReported, quote, anchorStatus, quoteSeq } of rows) {
    const item = { fieldId, entityKey, value, notReported, quote, anchorStatus };
    if (quoteSeq === null) { items.push(item); continue; }
    const key = JSON.stringify([fieldId, entityKey]);
    const first = segments.get(key);
    if (first && quoteSeq > 1) first.quote = [first.quote, quote].join(' ... ');
    else {
      item.anchorStatus = 'segments';
      segments.set(key, item);
      items.push(item);
    }
  }
  return items;
}

export function prepare(study: ProdStudy, config: Settings) {
  const runId = runIdFor(modelId, study.studyKey);
  const data = materials(study, config);
  const documents = study.documents.map<DocumentRecord>(({ pages }, i) => ({
    documentId: String(i), studyId: study.studyKey, documentRole: 'article', filename: `document-${i + 1}.pdf`,
    driveFileId: String(i), sourceFileId: null, pmid: null, doi: null, textRef: String(i), textStatus: 'ok',
    pageCount: pages.length, charCount: pages.reduce((sum, p) => sum + p.text.length, 0),
    importedAt: '', importedBy: '', note: null, excluded: false, exclusionReason: null, exclusionNote: null, excludedAt: null,
  }));
  const input = { ...data, model: modelId, documents, runId };
  const plan = planRun(input);
  const hash = sha256(JSON.stringify({ ...data, ...config, promptVersion,
    documents: study.documents.map(d => sha256(JSON.stringify(d.pages))) }));
  return { study, config, input, plan, hash };
}
type Job = ReturnType<typeof prepare>;

export async function previous(dir: string, job: Job, hashes: Record<string, string>) {
  const { input: { runId }, config, hash } = job;
  const saved = await readOptional<ProdRecord>(path.join(dir, `${runId}.json`));
  if ((saved || hashes[runId] !== undefined) && hashes[runId] !== hash) throw new Error('研究の入力が異なります');
  if (saved && (saved.promptVersion !== promptVersion || saved.dataset !== config.dataset ||
      saved.fieldStyle !== config.fieldStyle || saved.chunking !== config.chunking ||
      saved.runId !== runId || saved.model !== modelId || saved.studyKey !== job.study.studyKey)) {
    throw new Error('保存済みの設定が異なります');
  }
  return saved;
}

export async function runStudy(job: Job, state: Guard, worker: { lastFinished: number }, inner?: LLMProvider) {
  const { study, config, input, plan } = job;
  const { runId, cells, fields, outcomeList } = input;
  const { studyKey, reviewId } = study;
  const { provider, stats } = createProdProvider(state, runId, studyKey, worker, fields, input.documents.length, inner);
  const batchFailures: ProdRecord['batchFailures'] = [];
  const result = await executeRun({ ...input, plan }, {
    provider, maxConcurrency: 1, appendEvidence: async () => {},
    loadDocumentPages: async id => study.documents[Number(id)]!.pages,
    onProgress({ failure }) {
      if (!failure) return;
      // 成功通知は保存時まで遅れるので、応答直後の失敗には呼び出し順を使う。
      const { reason, failureKind, detail } = failure;
      const outcomeIds = reason === 'api_error' || reason === 'format_error'
        ? plan.batches[stats.calls - 1]?.outcomeIds : undefined;
      batchFailures.push({ reason, failureKind, detail: safeError(detail).slice(0, 200), outcomeIds });
    },
  });
  if (state.stop) return null;
  const record: ProdRecord = { ...config, runId, model: modelId, studyKey, reviewId, promptVersion,
    cells, fieldCount: fields.length, outcomeCount: outcomeList.length, batchCount: plan.batches.length,
    chunkSizes: plan.batches.map(b => b.outcomeIds?.length ?? outcomeList.length),
    outcome: batchFailures.length === plan.batches.length ? 'request_failed' : 'ok',
    batchFailures, rejectedCount: result.rejectedItems.length, items: scoringItems(result.evidence), ...stats };
  await writeJsonAtomic(path.join(state.dir, `${runId}.json`), record);
  return record;
}

async function main() {
  const config = settings();
  const dry = process.env.BENCH_DRY_RUN === '1';
  const { studies, excluded } = await loadInputs(config.dataset, false);
  const jobs = selectStudies(studies, config).map(s => prepare(s, config));
  const byCells = Object.fromEntries(['<24', '24-43', '44+'].map(key =>
    [key, jobs.filter(job => band(job.input.cells) === key).length]));
  console.log(JSON.stringify({ studies: jobs.length, byCells, excluded, filtered: studies.length - jobs.length,
    requests: jobs.reduce((sum, job) => sum + job.plan.batches.length, 0) }));
  if (dry) return;
  dotenv.config({ path: [path.join(benchRoot, '.env'), path.join(repoRoot, '.env')], quiet: true });
  if (!process.env.GEMINI_API_KEY?.trim()) throw new Error('API キーがありません');
  const dir = runsDir();
  const spend = await budgetSpend(path.dirname(dir), otherSpend());
  const state = guard(dir, spend.total, costLimits().pause);
  await mkdir(dir, { recursive: true });
  await assertRunFilesLedger(dir, await readLedger(path.join(dir, '_ledger.jsonl')));
  const file = path.join(dir, '_inputs.json');
  const hashes = await readOptional<Record<string, string>>(file) ?? {};
  const queue: Job[] = [];
  for (const job of jobs) {
    const saved = await previous(dir, job, hashes);
    hashes[job.input.runId] = job.hash;
    if (!saved || (process.env.BENCH_RETRY_FAILED === '1' && saved.batchFailures.some(b => b.reason === 'api_error'))) {
      queue.push(job);
    }
  }
  await writeJsonAtomic(file, hashes);
  let executed = 0, failed = 0;
  const skipped = jobs.length - queue.length;
  await Promise.all(Array.from({ length: apiConcurrency() }, async () => {
    const worker = { lastFinished: 0 };
    while (!state.stop) {
      const job = queue.shift();
      if (!job) break;
      try {
        const record = await runStudy(job, state, worker);
        if (record) {
          executed++;
          if (record.batchFailures.length) failed++;
        }
      } catch { state.stop ||= 1; }
    }
  }));
  console.log(JSON.stringify({ executed, skipped, failed, cumulativeUsd: state.total }));
  if (state.stop) process.exitCode = state.stop;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(); }
  catch { console.error('入力・設定・保存済みの記録を確認してください'); process.exitCode = 1; }
}
