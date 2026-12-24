import { mkdir, open, readdir, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { AiOutputFormatError } from '../../../src/features/extraction/validateAiOutput';
import { EXTRACT_DATA_PROMPT_VERSION, parseExtractDataResponse } from '../../../src/features/extraction/skills/extractData';
import type { ChatResponse, LLMProvider } from '../../../src/lib/llm/LLMProvider';
import { mulberry32 } from './bootstrap';
import { apiConcurrency, requestSettings, RUN_LABEL, readSubset } from './config';
import { failureUsage, otherSpend, safeError, type CostBasis } from './cost';
import { readChunk, writeJsonAtomic, type ChunkRecord } from './chunk';
import { readOptional } from './io';
import { ledgerWriter, readLedger, type LedgerEntry } from './ledger';
import { assertRoute, checkEndpoint, guardCostUsd, providers, routeProvider, selectRoute, type RouteInfo, type Slug } from './openrouter';
import { buildStudyRequests, buildReaskRequest, promptCharacters } from './prompt';
import { assertReaskTargets, canReask, mergeReasks } from './reask';
import { harnessCommit, readRunState } from './resume';
import { classifyFailure, errorInfo, failureClass, retryDecision } from './retry';
import { Budget, congested, Pacer, reservation } from './rulesBudget';
import { digest, loadRules, loadTasks, rulesRoot, withCondition, type Condition, type LoadedTask, type RunSource } from './rulesData';
import { anchorItems } from './runner';

const version = EXTRACT_DATA_PROMPT_VERSION;

export function jobOrder<T>(studies: readonly T[], conditions: readonly Condition[], repeats: number) {
  const random = mulberry32(20261224);
  function shuffle<U>(values: readonly U[]) {
    const a = [...values];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  }
  return Array.from({ length: repeats }, (_, i) => shuffle(studies).flatMap(task =>
    shuffle(conditions).map(condition => ({ task, condition, repeat: i + 1 })))).flat();
}

interface Entry extends LedgerEntry {
  apiModel: string;
  condition: Condition; repeat: number; providerName: string | null; responseModel: string | null;
  generationId: string | null; costUsd: number | null; tokensReasoning?: number;
}
interface Job extends Pick<LoadedTask, 'study' | 'docs'> {
  condition: Condition; repeat: number; runId: string; file: string;
}
type Request = ReturnType<typeof buildStudyRequests>[number] & Pick<ChunkRecord, 'reaskTargets'>;
interface Dependencies {
  factory?: (slug: Slug, key: string, report: (info: RouteInfo) => void) => Pick<LLMProvider, 'chat'>;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  fetchImpl?: typeof fetch;
}

async function initialSpend(dir: string) {
  let total = otherSpend();
  console.log(`その他の費用 $${total.toFixed(6)}`);
  const labels = await readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  for (const label of labels) {
    if (!label.isDirectory()) continue;
    const entries = await readLedger(path.join(dir, label.name, '_ledger.jsonl'));
    const sum = entries.reduce((n, e) => n + e.guardCostUsd, 0);
    console.log(`${label.name} の監視費用 $${sum.toFixed(6)}`);
    total += sum;
  }
  console.log(`開始時の累計監視費用 $${total.toFixed(6)}`);
  return total;
}

function transient(entry: LedgerEntry) {
  const status = entry.httpStatus ?? null;
  return entry.outcome === 'request_failed' && status !== 429 &&
    (status === 408 || congested(status) || entry.failureClass === 'network' ||
      entry.finishReason === 'timeout' || entry.finishReason === 'malformed');
}

export async function main(deps: Dependencies = {}): Promise<number> {
  const plan = await prepare();
  if (plan.dry) return run(deps, plan);
  const dir = plan.runs;
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, '_running.lock');
  const lock = await open(file, 'wx').catch(async (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error;
    if (Date.now() - (await stat(file)).mtimeMs < 120000) throw new Error('同じルートで別の実行が進行中です');
    await unlink(file);
    return open(file, 'wx');
  });
  const timer = setInterval(() => {
    const now = new Date();
    lock.utimes(now, now).catch(() => console.error('実行ロックを更新できません'));
  }, 30000);
  timer.unref();
  try {
    return await run(deps, plan);
  } finally {
    clearInterval(timer);
    const own = await lock.stat();
    await lock.close();
    if ((await stat(file)).ino === own.ino) await unlink(file);
  }
}

async function prepare() {
  const env = process.env;
  const slug = selectRoute(env);
  const root = rulesRoot();
  const dry = env.BENCH_DRY_RUN === '1';
  const role = env.BENCH_RULES_ROLE ?? 'score';
  if (role !== 'score' && role !== 'practice') throw new Error('対象は score または practice を指定してください');
  const { n, reask, candidates } = requestSettings();
  if (!n || !reask || candidates) throw new Error('欄数の指定と聞き直しが必須です。候補列挙は使えません');
  const parallel = apiConcurrency({ BENCH_API_CONCURRENCY: env.BENCH_API_CONCURRENCY ?? '16' }, 32);
  const repeats = Number(env.BENCH_RULES_REPEATS ?? 3);
  if (!Number.isSafeInteger(repeats) || repeats < 1) throw new Error('反復数は正の整数で指定してください');
  const conditions = [...new Set(readSubset('BENCH_CONDITIONS', ['A', 'B', 'C'] as const))];
  const limit = Number(env.BENCH_COST_LIMIT_USD);
  if (!dry && (!Number.isFinite(limit) || limit <= 0)) throw new Error('費用上限に正の数値を指定してください');
  const rules = await loadRules(root, env.BENCH_RULES_FILE);
  if (rules.status === 'draft') {
    if (!dry && role === 'score' && conditions.some(c => c !== 'A')) throw new Error('採点には確定済みの規則が必要です');
    console.log('規則は下書き（draft）です');
  }
  const all = await loadTasks(root, role);
  const keys = readSubset('BENCH_STUDIES', all.map(t => t.study.studyKey));
  const tasks = all.filter(t => keys.includes(t.study.studyKey));
  if (!tasks.length || !conditions.length) throw new Error('対象の研究または条件がありません');
  const runs = path.join(root, 'runs');
  return { env, slug, dry, n, reask, parallel, repeats, conditions, limit, rules, tasks, runs };
}

async function run(deps: Dependencies, plan: Awaited<ReturnType<typeof prepare>>): Promise<number> {
  const { env, slug, dry, n, reask, parallel, repeats, conditions, limit, rules, tasks, runs } = plan;
  const { modelId, apiModel } = providers[slug];
  const dir = path.join(runs, RUN_LABEL);
  const ledger = path.join(dir, '_ledger.jsonl');
  const manifest = path.join(dir, '_inputs.json');
  const hashes = await readOptional<Record<string, string>>(manifest) ?? {};
  const sourceFile = path.join(dir, '_sources.json');
  const sources = await readOptional<Record<string, RunSource>>(sourceFile) ?? {};
  const history = await readLedger(ledger);
  const previous = new Set(history.map(e => e.runId));
  let succeeded = history.some(e => e.outcome === 'ok');
  const failures = new Map<string, number>();
  function countFailure(entry: LedgerEntry) {
    const key = entry.runId + ':' + entry.chunk;
    const count = (failures.get(key) ?? 0) + 1;
    failures.set(key, count);
    return count;
  }
  for (const entry of history) if (transient(entry)) countFailure(entry);
  const budget = new Budget(limit, await initialSpend(runs));
  const commit = await harnessCommit();
  const rulesHash = digest(rules);
  const queue: Job[] = [];
  const jobs = jobOrder(tasks, conditions, repeats);
  const chunkPath = (id: string, i: number) => path.join(dir, '_chunks', `${id}.c${i}.json`);
  let done = 0, failed = 0, firstCount = 0, extraCount = 0, tokens = 0, extraTokens = 0, pending = 0;
  for (const { task, condition, repeat } of jobs) {
    const { docs } = task;
    const selected = withCondition(task.study, condition, rules);
    // 正解はファイルの照合にだけ使い、依頼の組み立てからは外す。
    const study = { ...selected, task: { ...selected.task, gold: {} } };
    const runId = `${condition}__r${repeat}__${study.stem}`;
    const file = path.join(dir, runId + '.json');
    const requests = buildStudyRequests(study, docs, null, n);
    sources[runId] = { n, reask, modelId, apiModel, slug, version, commit, rulesHash, files: task.hashes };
    const hash = digest({ requests: requests.map(({ messages, chatOptions }) => ({ messages, chatOptions })),
      ...sources[runId] });
    const state = await readRunState(file);
    if (hashes[runId] !== hash && (Object.hasOwn(hashes, runId) || previous.has(runId) || state.kind !== 'missing'))
      throw new Error('入力のハッシュが違います。新しい BENCH_RUN_LABEL を使ってください');
    hashes[runId] = hash;
    if (state.kind === 'parsed') {
      done++;
      if (state.outcome !== 'ok') failed++;
      continue;
    }
    queue.push({ study, docs, condition, repeat, runId, file });
    if (!dry) continue;
    const saved: ChunkRecord[] = [];
    let missingTokens = 0;
    for (const r of requests) {
      const record = await readChunk(chunkPath(runId, r.chunk), false);
      if (record) saved.push(record);
      else missingTokens += Math.ceil(promptCharacters(r.messages) / 4);
    }
    if (saved.some(record => record.outcome === 'request_failed')) continue;
    const before = firstCount + extraCount;
    firstCount += requests.length - saved.length;
    tokens += missingTokens;
    if (canReask(saved)) {
      extraTokens += missingTokens;
      extraCount += requests.length - saved.length;
      for (const record of saved) {
        const extra = buildReaskRequest(study, docs, record, requests.length);
        if (extra && !await readChunk(chunkPath(runId, extra.chunk), false)) {
          extraCount++;
          extraTokens += Math.ceil(promptCharacters(extra.messages) / 4);
        }
      }
    }
    if (firstCount + extraCount > before) pending++;
  }
  if (dry) {
    const factor = Number(env.BENCH_EST_INPUT_FACTOR ?? 1.3);
    const output = Number(env.BENCH_EST_OUTPUT_TOKENS ?? 48000);
    if (!(factor > 0 && output >= 0 && Number.isFinite(factor + output))) throw new Error('見積もり設定が不正です');
    console.log(`研究 ${tasks.length}、レビュー ${new Set(tasks.map(t => t.study.reviewId)).size}、完了済み ${done}`);
    for (const c of conditions) console.log(`条件 ${c} のジョブ ${tasks.length * repeats}`);
    console.log(`初回依頼 ${firstCount}、追加最大 ${extraCount}`);
    for (const [label, input] of [['初回のみ', tokens], ['聞き直し込み', tokens + extraTokens]] as const) {
      const estimate = guardCostUsd(slug, input * factor, output * pending);
      console.log(`${label} 推定入力 ${input} トークン（倍率 ${factor}）、推定費用 割引前 $${estimate.toFixed(6)}、半額 $${(estimate / 2).toFixed(6)}`);
    }
    return 0;
  }

  const key = env.OPENROUTER_API_KEY?.trim() ?? '';
  const { now = Date.now, wait = sleep } = deps;
  const factory: NonNullable<Dependencies['factory']> = deps.factory ??
    ((pin, secret, report) => routeProvider(pin, secret, report, deps.fetchImpl));
  const started = now();
  const pace = new Pacer(parallel, now, wait);
  const append = ledgerWriter(ledger);
  let stop = 0, calls = 0, billed = 0;
  const stopped = () => stop !== 0 || budget.stopped;
  if (queue.length) {
    if (!key && !deps.factory) throw new Error('OPENROUTER_API_KEY がありません');
    if (!deps.factory || deps.fetchImpl) {
      try { await checkEndpoint(slug, deps.fetchImpl); }
      catch (error) {
        if ([401, 402, 403].includes(errorInfo(error).status ?? 0)) {
          console.error('提供元の確認時に認証または支払いの問題が発生しました');
          return 2;
        }
        throw error;
      }
    }
    await writeJsonAtomic(manifest, hashes);
  }
  await writeJsonAtomic(sourceFile, sources);

  async function execute(job: Job, request: Request, count: number): Promise<ChunkRecord | null> {
    const { study, runId, condition, repeat } = job;
    const { chunk, outcomeIds, reaskTargets } = request;
    const file = chunkPath(runId, chunk);
    const saved = await readChunk(file);
    if (saved) {
      if (reaskTargets) assertReaskTargets(saved, reaskTargets);
      return saved;
    }
    const chars = promptCharacters(request.messages);
    const estimate = reservation(slug, chars);
    let attemptsGuardCostUsd = 0;
    for (let attempt = 1; !stopped(); attempt++) {
      await pace.acquire();
      if (stopped() || !budget.reserve(estimate)) { pace.release(null); return null; }
      const start = now();
      const route: RouteInfo = {};
      let response: ChatResponse | undefined, failure: unknown;
      calls++;
      try {
        const provider = factory(slug, key, meta => Object.assign(route, meta));
        response = await provider.chat(request.messages, { responseSchema: request.chatOptions.responseSchema });
      } catch (error) { failure = error; }
      const elapsedMs = now() - start;
      const info = errorInfo(failure);
      const kind = classifyFailure(info);
      const status = info.status;
      if (!response && (status === 402 || kind === 'auth' || kind === 'spend_cap')) stop = 2;
      const retryAfterMs = route.retryAfterMs ?? info.retryAfterMs;
      pace.release({ ok: !!response, status, retryAfterMs });
      let outcome: Entry['outcome'] = response ? 'ok' : 'request_failed';
      let items: ChunkRecord['items'] = [], rejected: ChunkRecord['rejected'] = [];
      let mismatch: unknown;
      if (response) {
        try { assertRoute(slug, route); }
        catch (error) { mismatch = error; stop ||= 1; outcome = 'request_failed'; }
        if (!mismatch) {
          let parsed;
          try {
            parsed = parseExtractDataResponse(response.text, request.fields, request.documentCount);
          } catch (error) {
            if (!(error instanceof AiOutputFormatError)) throw error;
            outcome = 'format_error';
          }
          if (parsed) {
            items = anchorItems(parsed.items, job.docs);
            rejected = parsed.rejected;
          }
        }
      }
      const usage = response ? {
        tokensIn: response.tokensIn ?? Math.ceil(chars / 4), tokensOut: response.tokensOut ?? 0,
        cachedTokensIn: response.cachedTokensIn,
        costBasis: (response.tokensIn === null ? 'estimated_input_tokens' : 'measured') as CostBasis,
      } : failureUsage(route.usage ? { usage: route.usage } : failure, chars);
      const cls = response ? null : failureClass(info);
      const lost = cls === 'network' || cls === 'timeout';
      const cost = lost && usage.costBasis !== 'measured_failure' ? estimate : guardCostUsd(slug, usage.tokensIn, usage.tokensOut);
      budget.settle(estimate, cost);
      attemptsGuardCostUsd += cost;
      billed += route.costUsd ?? 0;
      const attemptAt = new Date(start).toISOString();
      const finishReason = response ? 'completed' : info.failureKind ?? cls;
      const entry: Entry = { runId, model: modelId, apiModel, studyKey: study.studyKey, condition, repeat, attempt, attemptAt,
        chunk, chunkCount: count * 2, outcome, ...usage, guardCostUsd: cost, elapsedMs, httpStatus: status,
        failureClass: cls, finishReason, providerName: route.provider ?? null, responseModel: route.model ?? null,
        generationId: route.id ?? null, costUsd: route.costUsd ?? null, tokensReasoning: route.tokensReasoning };
      await append(entry);
      if (mismatch) throw mismatch;
      if (outcome === 'ok') succeeded = true;
      if (!response) {
        if (stopped()) return null;
        const busy = congested(status);
        const temporary = transient(entry);
        const cumulative = temporary ? countFailure(entry) : 0;
        if (kind === 'retryable' && cumulative < 24 && attempt < (busy ? 8 : 3)) {
          if (!busy) await wait(retryDecision(kind, attempt, retryAfterMs).waitMs);
          continue;
        }
        if (status === 429 || (temporary && cumulative < 24)) return null;
        if (!temporary && info.failureKind !== 'output_limit' && !succeeded) {
          console.error('このラベルで成功した依頼がないため設定エラーとして停止します ' + runId);
          stop ||= 1;
          return null;
        }
      }
      const record: ChunkRecord & { apiModel: string } = { runId, model: modelId, apiModel, studyKey: study.studyKey, chunk, outcomeIds, reaskTargets,
        finishReason, outcome, elapsedMs, ...usage, guardCostUsd: cost, responseModel: entry.responseModel,
        tier: study.tier, reviewId: study.reviewId, promptVersion: version, executedAt: attemptAt, attempts: attempt,
        thoughtsTokens: route.tokensReasoning ?? response?.thoughtsTokensOut ?? null,
        sentSettings: response?.sentSettings ?? null, listCostUsd: cost, reportCostUsd: route.costUsd ?? cost,
        attemptsGuardCostUsd, error: outcome === 'ok' ? null : outcome === 'format_error' ? '応答形式が不正です' : '依頼に失敗しました',
        items, rejected, rawText: response?.text ?? null };
      await writeJsonAtomic(file, record);
      return record;
    }
    return null;
  }

  async function worker() {
    while (!stopped()) {
      const job = queue.shift();
      if (!job) return;
      const requests = buildStudyRequests(job.study, job.docs, null, n);
      const first: ChunkRecord[] = [], extra: ChunkRecord[] = [];
      for (const request of requests) {
        const record = await execute(job, request, requests.length);
        if (!record) break;
        first.push(record);
        if (record.outcome === 'request_failed') break;
      }
      const failure = first.find(r => r.outcome === 'request_failed');
      if (!failure && first.length !== requests.length) continue;
      let complete = true;
      if (canReask(first)) for (const record of first) {
        const request = buildReaskRequest(job.study, job.docs, record, first.length);
        if (!request) continue;
        const result = await execute(job, request, first.length);
        if (!result) { complete = false; break; }
        extra.push(result);
      }
      if (!complete) continue;
      const run = mergeReasks(job.study, first, extra);
      if (failure) {
        run.outcome = failure.outcome;
        run.error = failure.error;
        run.finishReason = failure.finishReason;
      }
      await writeJsonAtomic(job.file, run);
      done++;
      if (run.outcome !== 'ok') failed++;
    }
  }
  const results = await Promise.allSettled(Array.from({ length: parallel }, () => worker().catch(error => {
    stop ||= 1;
    throw error;
  })));
  const elapsed = now() - started;
  console.log(`完了 ${done}、残り ${jobs.length - done}、失敗 ${failed}、累計監視費用 $${budget.spent.toFixed(6)}、今回の請求額合計 $${billed.toFixed(6)}`);
  console.log(`経過 ${elapsed} ミリ秒、毎分 ${(calls * 60000 / Math.max(elapsed, 1)).toFixed(2)} 件`);
  if (stop === 2) { console.error('認証または支払いの問題で停止しました'); return 2; }
  const error = results.find(r => r.status === 'rejected');
  if (error?.status === 'rejected') throw error.reason;
  if (budget.stopped) console.error('費用上限のため停止しました');
  return stopped() || done < jobs.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.exitCode = await main(); }
  catch (error) {
    console.error(safeError(error instanceof SyntaxError ? '入力または応答の JSON が不正です' : error));
    process.exitCode = 1;
  }
}
