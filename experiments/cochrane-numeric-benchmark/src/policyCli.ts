import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import dotenv from 'dotenv';
import type { ChatResponse } from '../../../src/lib/llm/LLMProvider';
import { createProvider } from '../../../src/lib/llm/providerFactory';
import { benchRoot, repoRoot, MODELS, policyDir, policyLabel, readSubset } from './config';
import { costLimits, failureUsage, guardCostUsd, safeError } from './cost';
import { inputRoot, loadEvaluation, readOptional, sha256 } from './io';
import { ledgerWriter, readLedger } from './ledger';
import { writeJsonAtomic } from './chunk';
import { policyRequest, policySchema, validateRules } from './policy';
import { EXTRACT_DATA_TEMPERATURE, promptCharacters } from './prompt';
import { classifyFailure, errorInfo, retryDecision, RETRY_MAX_ATTEMPTS } from './retry';
import { providerConfigFor } from './runner';

const model = MODELS.find((entry) => entry.id === 'gemini-3.8-flash')!;
type Validated = ReturnType<typeof validateRules>;
type Saved = Validated & { inputSha256: string };

async function main() {
  const dry = process.env.BENCH_DRY_RUN === '1';
  if (!dry) dotenv.config({ path: [path.join(benchRoot, '.env'), path.join(repoRoot, '.env')], quiet: true });
  const dir = policyDir(policyLabel('BENCH_POLICY_LABEL'));
  const limits = dry ? null : costLimits();
  const { studies } = await loadEvaluation(await inputRoot());
  const reviews = new Set(readSubset('BENCH_POLICY_REVIEWS', [...new Set(studies.map((study) => study.reviewId))]));
  const ledger = path.join(dir, '_ledger.jsonl');
  let total = (await readLedger(ledger)).reduce((sum, entry) => sum + entry.guardCostUsd, 0);
  const append = ledgerWriter(ledger);
  let items = 0, failed = 0, skipped = 0;
  const picks = { closest: 0, latest: 0, earliest: 0, end_of_intervention: 0, none: 0 };
  const invalid = { missing: 0, invalid_shape: 0, basis_not_found: 0 };
  function count(result: Validated) {
    for (const rule of Object.values(result.rules)) picks[rule.pick]++;
    for (const reason of Object.keys(invalid) as (keyof typeof invalid)[]) invalid[reason] += result.invalid[reason];
  }
  try {
    const pending = [];
    for (const reviewId of reviews) {
      const request = policyRequest(studies.filter((study) => study.reviewId === reviewId));
      const inputSha256 = sha256(JSON.stringify({ messages: request.messages, responseSchema: policySchema }));
      items += request.requested.length;
      const file = path.join(dir, `${reviewId}.json`);
      const saved = await readOptional<Saved>(file).catch((error: unknown) => {
        if (error instanceof SyntaxError) throw new Error('保存済みの規則を読めません。新しい BENCH_POLICY_LABEL を指定してください');
        throw error;
      });
      if (saved) {
        if (saved.inputSha256 !== inputSha256) throw new Error('規則の入力が違います。新しい BENCH_POLICY_LABEL を指定してください');
        count(saved);
        skipped++;
      } else pending.push({ reviewId, request, inputSha256, file });
    }
    if (dry || !pending.length) return;
    if (!process.env[model.keyEnv]?.trim()) throw new Error(`${model.keyEnv} がありません`);
    await mkdir(dir, { recursive: true });
    const provider = createProvider(providerConfigFor(model));
    for (const { reviewId, request, inputSha256, file } of pending) {
      const chars = promptCharacters(request.messages);
      for (let attempt = 1; attempt <= RETRY_MAX_ATTEMPTS; attempt++) {
        if (total >= limits!.pause) throw new Error(`費用の停止線に達しました（停止 $${limits!.pause} / 上限 $${limits!.limit}）`);
        const start = Date.now();
        let response: ChatResponse | null = null, failure: unknown = null;
        try {
          response = await provider.chat(request.messages, { temperature: EXTRACT_DATA_TEMPERATURE, responseSchema: policySchema });
        } catch (error) { failure = error; }
        const elapsedMs = Date.now() - start;
        let result: Validated | null = null;
        if (response) {
          try { result = validateRules(JSON.parse(response.text), request.requested, request.sourceText); }
          catch { /* 応答をエラー表示に含めず、形式不正として台帳に残す。 */ }
        }
        const usage = response ? {
          tokensIn: response.tokensIn ?? Math.ceil(chars / 4), tokensOut: response.tokensOut ?? 0,
          cachedTokensIn: response.cachedTokensIn,
          costBasis: response.tokensIn === null ? 'estimated_input_tokens' as const : 'measured' as const,
        } : failureUsage(failure, chars);
        const guard = guardCostUsd(model.id, usage.tokensIn, usage.tokensOut);
        total += guard;
        await append({ runId: reviewId, studyKey: reviewId, attempt, attemptAt: new Date(start).toISOString(),
          model: model.id, elapsedMs, ...usage, guardCostUsd: guard,
          outcome: result ? 'ok' : response ? 'format_error' : 'request_failed' });
        if (result && response) {
          await writeJsonAtomic(file, { version: 1, reviewId, inputSha256, model: model.id, ...result,
            tokensIn: usage.tokensIn, tokensOut: usage.tokensOut, guardCostUsd: guard, rawText: response.text });
          count(result);
          break;
        }
        if (!response) {
          const info = errorInfo(failure);
          const kind = classifyFailure(info);
          if (kind === 'auth' || kind === 'spend_cap') throw new Error(`${kind} により中断しました`);
          const decision = retryDecision(kind, attempt, info.retryAfterMs);
          if (decision.retry && total < limits!.pause) { await sleep(decision.waitMs); continue; }
        }
        failed++;
        process.exitCode = 1;
        break;
      }
    }
  } finally {
    console.log(`レビュー ${reviews.size}（保存済み ${skipped}、失敗 ${failed}）、項目 ${items}、累計 $${total.toFixed(6)}`);
    console.log({ picks, invalid });
  }
}

try { await main(); } catch (error) { console.error(safeError(error)); process.exitCode = 1; }
