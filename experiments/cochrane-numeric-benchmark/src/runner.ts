import { mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import { EXTRACT_DATA_PROMPT_VERSION, parseExtractDataResponse } from '../../../src/features/extraction/skills/extractData';
import type { ValidatedAiItem, RejectedAiItem } from '../../../src/features/extraction/validateAiOutput';
import { createProvider, type ProviderConfig } from '../../../src/lib/llm/providerFactory';
import type { ChatOptions, ChatResponse } from '../../../src/lib/llm/LLMProvider';
import { normalizeText } from '../../../src/features/anchoring/normalizeText';
import { anchorQuote } from '../../../src/features/anchoring/anchorQuote';
import { anchorQuoteSegments } from '../../../src/features/anchoring/anchorQuoteSegments';
import { benchRoot, repoRoot, runsDir, selectedModels, codexEffort, codexConcurrency, apiConcurrency, codexTimeoutMs, requestSettings, MODELS } from './config';
import { codexPreflight, createCodexProvider, type CodexResponse } from './codexProvider';
import { inputRoot, loadEvaluation, printCounts, writeJson } from './io';
import { assertReaskTargets, canReask, mergeReasks, type ReaskSummary } from './reask';
import { buildReaskRequest, buildStudyRequests, promptCharacters } from './prompt';
import { classifyFailure, errorInfo, failureClass, retryDecision, RETRY_MAX_ATTEMPTS } from './retry';
import { costLimits, failureUsage, guardCostUsd, listCostUsd, reportCostUsd, safeError, otherSpend, type CostBasis } from './cost';
import { ledgerWriter, readLedger, budgetSpend, type LedgerEntry } from './ledger';
import { harnessCommit, inputManifest, readRunState, resumeDecision, runIdFor } from './resume';
import { chunkResumeDecision, mergeChunks, readChunk, writeJsonAtomic, type ChunkRecord, type ChunkSummary } from './chunk';
import type { Study, UsableDocument } from './evaluationSet';
import { loopbackFetch } from './loopbackFetch';

export interface ScoringItem {
  forcedLowReasons?: string[];
  fieldId: string; entityKey: string; value: string | null; notReported: boolean; quote: string | null; anchorStatus: string | null;
}
export interface RunRecord {
  runId: string; model: string; studyKey: string; tier: string; reviewId: string; promptVersion: number;
  executedAt: string; attempts: number; elapsedMs: number; tokensIn: number; tokensOut: number; cachedTokensIn: number | null;
  thoughtsTokens: number | null; sentSettings: unknown; responseModel: string | null;
  // 費用欄は依頼ごとの最後の試行（分割時はその合計）。採点は台帳の全試行を合算する。
  guardCostUsd: number; listCostUsd: number; reportCostUsd: number; costBasis: CostBasis;
  // 依頼ごとの実行内の合計（各依頼の中断前の分は含めない）。
  attemptsGuardCostUsd: number;
  outcome: 'ok' | 'format_error' | 'request_failed'; error: string | null;
  finishReason?: string | null; requests?: number; chunks?: ChunkSummary[];
  itemsBeforeReask?: ScoringItem[]; reask?: ReaskSummary;
  items: ScoringItem[]; rejected: RejectedAiItem[]; rawText: string | null;
}
// extraction-benchmark-real/src/runner.ts の timeoutFetch を移植。
export function timeoutFetchFor(ms: number): typeof fetch {
  return (input, init) => {
    const timeoutSignal = AbortSignal.timeout(ms);
    const callerSignal = init?.signal;
    const signal = callerSignal != null ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal;
    return fetch(input, { ...init, signal });
  };
}
export const timeoutFetch = timeoutFetchFor(600_000);
export function providerConfigFor(model: Extract<typeof MODELS[number], { keyEnv: string }>, env: NodeJS.ProcessEnv = process.env): ProviderConfig {
  if ('endpoint' in model) return { provider: model.provider, endpoint: model.endpoint, apiKey: env[model.keyEnv]!, model: model.id, fetch: loopbackFetch(model.requestTimeoutMs) };
  return { apiKey: env[model.keyEnv]!, model: model.id, fetch: timeoutFetch };
}
export function sentChatOptions(model: typeof MODELS[number], chatOptions: ChatOptions): ChatOptions {
  // ハッシュは temperature 込みの依頼の組み立ての同一性を記録し、omitTemperature のモデルでは送るときにだけ temperature を外す。
  if ('omitTemperature' in model) {
    const { temperature, ...options } = chatOptions;
    return options;
  }
  return chatOptions;
}
export function workerKeys(pendingModels: readonly typeof MODELS[number][], concurrency: number, apiConcurrency = 1): string[] {
  return [...[...new Set(pendingModels.flatMap((model) => 'keyEnv' in model ? [model.keyEnv] : []))].flatMap((keyEnv) => Array.from({ length: apiConcurrency }, () => keyEnv)),
    ...Array.from({ length: pendingModels.some((model) => !('keyEnv' in model)) ? concurrency : 0 }, () => 'codex')];
}
export function sharedTaker<T>(items: T[]): () => Generator<T> {
  return function* () { while (items.length) yield items.shift()!; };
}
export function anchorItems(items: ValidatedAiItem[], docs: UsableDocument[]) {
  const normalized = docs.map((doc) => doc.pages.map((page) => ({ page: page.page, text: normalizeText(page.text) })));
  return items.map((item) => {
    const pages = normalized[item.documentIndex - 1] ?? [];
    let anchorStatus: string | null = item.quote === null ? null : anchorQuote(normalizeText(item.quote), pages, item.page).status;
    if (anchorStatus === 'failed' && item.quoteSeq === null && anchorQuoteSegments(item.quote!, pages, item.page) !== null) anchorStatus = 'segments';
    return { ...item, anchorStatus };
  });
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export function interruptedRecord(study: Study, last: LedgerEntry): RunRecord {
  return { ...last, tier: study.tier, reviewId: study.reviewId, promptVersion: EXTRACT_DATA_PROMPT_VERSION,
    executedAt: last.attemptAt, attempts: last.attempt, thoughtsTokens: null, sentSettings: null, responseModel: null,
    listCostUsd: listCostUsd(last.model, last.tokensIn, last.tokensOut), attemptsGuardCostUsd: 0,
    reportCostUsd: reportCostUsd(last.model, last.tokensIn, last.tokensOut, last.cachedTokensIn, Date.parse(last.attemptAt)),
    outcome: 'request_failed', error: '再試行の上限に達した後に中断されていました', items: [], rejected: [], rawText: null };
}

export async function main(): Promise<void> {
  let executed = 0, skipped = 0, failed = 0, cumulative = 0;
  try {
    console.log(`harness commit: ${await harnessCommit()}, prompt version: ${EXTRACT_DATA_PROMPT_VERSION}`);
    const dry = process.env.BENCH_DRY_RUN === '1';
    if (!dry) dotenv.config({ path: [path.join(benchRoot, '.env'), path.join(repoRoot, '.env')], quiet: true });
    const models = selectedModels();
    const { k, n, split, reask, candidates } = requestSettings();
    const usesCodex = models.some((model) => !('keyEnv' in model));
    const effort = usesCodex ? codexEffort() : null;
    const concurrency = usesCodex ? codexConcurrency() : 1;
    const apiWorkers = models.some((model) => 'keyEnv' in model) ? apiConcurrency() : 1;
    const timeoutMs = usesCodex ? codexTimeoutMs() : undefined;
    const root = await inputRoot();
    const limits = dry ? null : costLimits();
    for (const model of models) guardCostUsd(model.id, 0, 0);
    const set = await loadEvaluation(root);
    printCounts(set);
    const dir = runsDir();
    const ledgerFile = path.join(dir, '_ledger.jsonl');
    const ledger = await readLedger(ledgerFile);
    const spend = await budgetSpend(path.join(benchRoot, 'outputs'), otherSpend());
    cumulative = spend.total;
    for (const [label, cost] of Object.entries(spend.labels)) console.log(`guard cost / ${label}: $${cost.toFixed(6)}`);
    console.log(`guard cost / other: $${spend.other.toFixed(6)}, total: $${spend.total.toFixed(6)}`);
    const plans: { model: typeof models[number]; study: Study; docs: UsableDocument[]; runId: string;
      file: string; action: ReturnType<typeof resumeDecision>; requests: ReturnType<typeof buildStudyRequests> }[] = [];
    for (const model of models) for (const study of set.studies) {
      const runId = runIdFor(model.id, study.studyKey);
      const file = path.join(dir, `${runId}.json`);
      const action = resumeDecision(await readRunState(file), !split ? ledger.filter((line) => line.runId === runId) : [], EXTRACT_DATA_PROMPT_VERSION);
      const docs = set.documents.get(study.studyKey)!;
      plans.push({ model, study, docs, runId, file, action, requests: buildStudyRequests(study, docs, k, n, candidates) });
    }
    await inputManifest(set, dry, root);
    skipped = plans.filter((plan) => plan.action.kind === 'skip').length;
    const needsRequest = new Set<string>();
    let requests = 0, maxExtra = 0;
    for (const plan of plans) {
      if (plan.action.kind === 'skip') continue;
      if (!split) {
        if (plan.action.kind === 'execute' || plan.action.kind === 'backup_execute') requests++;
        continue;
      }
      const pending = async (chunk: number) => {
        const saved = await readChunk(path.join(dir, '_chunks', `${plan.runId}.c${chunk}.json`), !dry);
        const execute = chunkResumeDecision(plan.runId, chunk, ledger, saved !== null).kind === 'execute';
        if (execute) needsRequest.add(plan.model.id);
        return { saved, execute };
      };
      const first: ChunkRecord[] = [];
      let remaining = 0;
      for (const request of plan.requests) {
        const { saved, execute } = await pending(request.chunk);
        if (execute) remaining++;
        if (saved) first.push(saved);
      }
      requests += remaining;
      const count = plan.requests.length;
      // 保存も実行もされない初回は、中断による失敗で確定する。
      if (!reask || first.length + remaining !== count || !canReask(first)) continue;
      // 初回が未完なら最大件数だけ見積もり、保存済みの聞き直しはまだ読まない。
      maxExtra += remaining;
      for (const record of first) {
        const extra = buildReaskRequest(plan.study, plan.docs, record, count, candidates);
        if (!extra) continue;
        if (remaining) { maxExtra++; continue; }
        const { saved, execute } = await pending(extra.chunk);
        if (saved) assertReaskTargets(saved, extra.reaskTargets);
        if (execute) maxExtra++;
      }
    }
    if (dry) {
      const userChars = plans.reduce((sum, plan) => sum + plan.requests.reduce((n, request) => n + promptCharacters(request.messages.slice(1)), 0), 0);
      console.log(`requests: ${requests}, planned: ${plans.length - skipped}, skip: ${skipped}, items: ${plans.reduce((n, p) => n + p.study.items.length, 0)}, documents: ${plans.reduce((n, p) => n + p.docs.length, 0)}, user-prompt characters: ${userChars}`);
      if (reask) console.log(`聞き直しは初回の応答しだいで最大 ${maxExtra} 件追加します`);
      return;
    }
    // 依頼が残る全キーを呼び出し前に検査し、途中で別モデルだけが進むことを防ぐ。
    const pendingModels = models.filter((model) => plans.some((plan) => plan.model.id === model.id &&
      (plan.action.kind === 'execute' || plan.action.kind === 'backup_execute')));
    const activeModels = !split ? pendingModels : pendingModels.filter((model) => needsRequest.has(model.id));
    const codex = activeModels.some((model) => !('keyEnv' in model)) ? await codexPreflight() : null;
    for (const plan of plans) if (plan.action.kind === 'finalise') {
      await writeJson(plan.file, interruptedRecord(plan.study, plan.action.last));
      executed++; failed++;
    }
    for (const model of activeModels) if ('keyEnv' in model && !process.env[model.keyEnv]?.trim()) throw new Error(`${model.keyEnv} がありません`);
    await mkdir(dir, { recursive: true });
    const append = ledgerWriter(ledgerFile);
    let stopped = false;
    const workers = workerKeys(pendingModels, concurrency, apiWorkers);
    const apiPlans = new Map([...new Set(workers.filter((keyEnv) => keyEnv !== 'codex'))].map((keyEnv) =>
      [keyEnv, sharedTaker(plans.filter((entry) => 'keyEnv' in entry.model && entry.model.keyEnv === keyEnv && entry.action.kind !== 'skip'))]));
    const codexPlans = plans.filter((entry) => !('keyEnv' in entry.model) && entry.action.kind !== 'skip');
    function* takeCodexPlans() { while (codexPlans.length) yield codexPlans.shift()!; }
    const worker = async (keyEnv: string) => {
      let lastFinished = 0;
      const queue = keyEnv === 'codex' ? takeCodexPlans() : apiPlans.get(keyEnv)!();
      for (const plan of queue) {
        if (stopped) return;
        if (plan.action.kind === 'skip' || plan.action.kind === 'finalise') continue;
        if (plan.action.kind === 'backup_execute') await rename(plan.file, path.join(dir, `_corrupt-${Date.now()}__${plan.runId}.json.bak`));
        const records: ChunkRecord[] = [];
        const count = plan.requests.length;
        function* requestsForRun(): Generator<ReturnType<typeof buildStudyRequests>[number] & Pick<ChunkRecord, 'reaskTargets'>> {
          yield* plan.requests;
          if (!reask || !canReask(records)) return;
          for (const first of records.slice(0, count)) {
            const extra = buildReaskRequest(plan.study, plan.docs, first, count, candidates);
            if (extra) yield extra;
          }
        }
        for (const request of requestsForRun()) {
          const chunkFile = path.join(dir, '_chunks', `${plan.runId}.c${request.chunk}.json`);
          const saved = !split ? null : await readChunk(chunkFile);
          const action = !split ? plan.action : chunkResumeDecision(plan.runId, request.chunk, ledger, saved !== null);
          if (action.kind === 'reuse') {
            if (request.reaskTargets) assertReaskTargets(saved!, request.reaskTargets);
            records.push(saved!); continue;
          }
          const chunkInfo = { chunk: request.chunk, outcomeIds: request.outcomeIds, reaskTargets: request.reaskTargets };
          if (action.kind === 'finalise') {
            const record: ChunkRecord = { ...interruptedRecord(plan.study, action.last), ...chunkInfo,
              finishReason: action.last.finishReason ?? action.last.failureClass ?? 'other' };
            await writeJsonAtomic(chunkFile, record); records.push(record); continue;
          }
          const provider = 'keyEnv' in plan.model
            ? createProvider(providerConfigFor(plan.model))
            : createCodexProvider({ effort: effort!, codexVersion: codex!.codexVersion, timeoutMs });
          const chars = promptCharacters(request.messages);
          let attemptsGuardCostUsd = 0;
          for (let attempt = action.attempt; attempt <= RETRY_MAX_ATTEMPTS; attempt++) {
            await sleep(Math.max(0, lastFinished + 2000 - Date.now()));
            if (stopped) return;
            if (cumulative >= limits!.pause) {
              stopped = true; process.exitCode = 1;
              console.error(`費用の見張りで停止しました（累計 $${cumulative.toFixed(6)} / 停止 $${limits!.pause} / 上限 $${limits!.limit}）。本人に確認してから BENCH_COST_PAUSE_USD を上げて再開してください`);
              return;
            }
            const attemptAt = new Date().toISOString();
            const start = Date.now();
            let response: ChatResponse | CodexResponse | null = null, failure: unknown = null;
            try { response = await provider.chat(request.messages, sentChatOptions(plan.model, request.chatOptions)); } catch (error) { failure = error; }
            const elapsedMs = Date.now() - start;
            lastFinished = Date.now();
            const info = errorInfo(failure);
            const kind = classifyFailure(info);
            if (failure !== null && (kind === 'spend_cap' || kind === 'auth')) {
              stopped = true; process.exitCode = 2; console.error(`${kind} により全体を中断しました`); return;
            }
            let outcome: RunRecord['outcome'] = response ? 'ok' : 'request_failed';
            let items: RunRecord['items'] = [], rejected: RejectedAiItem[] = [];
            if (response) {
              try {
                const parsed = parseExtractDataResponse(response.text, request.fields, request.documentCount);
                items = anchorItems(parsed.items, plan.docs); rejected = parsed.rejected;
              } catch (error) { outcome = 'format_error'; failure = error; }
            }
            const usage = response ? {
              tokensIn: response.tokensIn ?? Math.ceil(chars / 4), tokensOut: response.tokensOut ?? 0,
              cachedTokensIn: response.cachedTokensIn,
              costBasis: (response.tokensIn === null ? 'estimated_input_tokens' : 'measured') as CostBasis,
            } : failureUsage(failure, chars);
            const guard = guardCostUsd(plan.model.id, usage.tokensIn, usage.tokensOut);
            // extraction-benchmark-real/src/runner.ts と同じく、費用の永続化を run 保存より先にする。
            cumulative += guard;
            attemptsGuardCostUsd += guard;
            const finishInfo = errorInfo(failure);
            const finishReason = response ? 'completed' : finishInfo.failureKind?.trim() || failureClass(finishInfo);
            await append({ runId: plan.runId, attempt, attemptAt, model: plan.model.id, studyKey: plan.study.studyKey,
              outcome, ...usage, guardCostUsd: guard, elapsedMs, httpStatus: response ? null : info.status,
              failureClass: response ? null : failureClass(info), finishReason,
              ...(!split ? {} : { chunk: request.chunk, chunkCount: reask ? 2 * count : count }) });
            const decision = response ? { retry: false, waitMs: 0 } : retryDecision(kind, attempt, info.retryAfterMs);
            if (decision.retry) { await sleep(decision.waitMs); continue; }
            const record: RunRecord = { runId: plan.runId, model: plan.model.id, studyKey: plan.study.studyKey,
              tier: plan.study.tier, reviewId: plan.study.reviewId, promptVersion: EXTRACT_DATA_PROMPT_VERSION,
              executedAt: attemptAt, attempts: attempt, elapsedMs, ...usage,
              thoughtsTokens: response?.thoughtsTokensOut ?? null, sentSettings: response?.sentSettings ??
                (typeof failure === 'object' && failure !== null ? (failure as Record<string, unknown>).sentSettings ?? null : null),
              responseModel: response?.responseModel ?? null, guardCostUsd: guard,
              listCostUsd: listCostUsd(plan.model.id, usage.tokensIn, usage.tokensOut), attemptsGuardCostUsd,
              reportCostUsd: reportCostUsd(plan.model.id, usage.tokensIn, usage.tokensOut, usage.cachedTokensIn, Date.parse(attemptAt)),
              finishReason, outcome, error: failure === null ? null : safeError(failure), items, rejected, rawText: response?.text ?? null };
            if (!split) {
              await writeJson(plan.file, record);
              executed++; if (outcome !== 'ok') failed++;
            } else {
              const chunkRecord: ChunkRecord = { ...record, ...chunkInfo, finishReason };
              await writeJsonAtomic(chunkFile, chunkRecord); records.push(chunkRecord);
            }
            break;
          }
        }
        if (split) {
          const record = reask ? mergeReasks(plan.study, records.slice(0, count), records.slice(count)) : mergeChunks(records);
          await writeJson(plan.file, record);
          executed++; if (record.outcome !== 'ok') failed++;
        }
      }
    };
    const results = await Promise.allSettled(workers.map((keyEnv) => worker(keyEnv).catch((error) => {
      stopped = true;
      throw error;
    })));
    const rejectedWorker = results.find((result) => result.status === 'rejected');
    if (rejectedWorker?.status === 'rejected') throw rejectedWorker.reason;
  } finally {
    console.log(`executed: ${executed}, skipped: ${skipped}, failed: ${failed}, cumulative guard cost: $${cumulative.toFixed(6)}`);
  }
}

// テストからは I/O を起動しない。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(); } catch (error) { console.error(safeError(error)); process.exitCode = 1; }
}
