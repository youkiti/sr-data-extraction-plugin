import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { SchemaField } from '../../../src/domain/schemaField';
import { parseExtractDataResponse } from '../../../src/features/extraction/skills/extractData';
import type { ChatResponse, LLMProvider } from '../../../src/lib/llm/LLMProvider';
import { createProvider } from '../../../src/lib/llm/providerFactory';
import { writeJsonAtomic } from './chunk';
import { MODELS } from './config';
import { failureUsage, guardCostUsd, listCostUsd, type CostBasis } from './cost';
import { readOptional, sha256 } from './io';
import { ledgerWriter } from './ledger';
import { promptCharacters } from './prompt';
import { classifyFailure, errorInfo, failureClass, retryDecision, RETRY_MAX_ATTEMPTS } from './retry';
import { providerConfigFor } from './runner';

const model = MODELS.find(m => m.id === 'gemini-3.8-flash')!;
export const modelId = model.id;
type Saved = Omit<ChatResponse, 'raw' | 'costUsd'> & { elapsedMs: number };

export function guard(dir: string, total: number, pause: number) {
  return { dir, total, pause, active: 0, stop: 0, append: ledgerWriter(path.join(dir, '_ledger.jsonl')) };
}
export type Guard = ReturnType<typeof guard>;

export function createProdProvider(state: Guard, runId: string, studyKey: string,
  worker: { lastFinished: number }, fields: SchemaField[], documentCount: number,
  inner: LLMProvider = createProvider(providerConfigFor(model))) {
  const counts = new Map<string, number>();
  const stats = { calls: 0, tokensIn: 0, tokensOut: 0, listCostUsd: 0, elapsedMs: 0 };
  const record = (input: number, output: number, elapsed: number) => {
    stats.tokensIn += input;
    stats.tokensOut += output;
    stats.elapsedMs += elapsed;
    stats.listCostUsd += listCostUsd(modelId, input, output);
  };
  // 本番側が例外をバッチ失敗として受け取っても、永続化の異常は全体で止める。
  async function persist<T>(operation: Promise<T>) {
    try { return await operation; }
    catch (error) { state.stop ||= 1; throw error; }
  }
  const provider: LLMProvider = {
    model: modelId, providerId: inner.providerId, supportsImageInput: inner.supportsImageInput,
    async chat(messages, options = {}) {
      const chunk = stats.calls++;
      const { logContext: _, ...stable } = options;
      const base = { messages, options: stable };
      const digest = sha256(JSON.stringify(base));
      const occurrence = (counts.get(digest) ?? 0) + 1;
      counts.set(digest, occurrence);
      const key = sha256(JSON.stringify({ ...base, occurrence }));
      const file = path.join(state.dir, '_calls', runId, `${key}.json`);
      const cached = await persist(readOptional<Saved>(file));
      const chars = promptCharacters([...messages]);
      if (cached) {
        record(cached.tokensIn ?? Math.ceil(chars / 4), cached.tokensOut ?? 0, cached.elapsedMs);
        return { ...cached, raw: null };
      }
      for (let attempt = 1; attempt <= RETRY_MAX_ATTEMPTS; attempt++) {
        if (state.stop) throw new Error('停止済みです');
        await sleep(Math.max(0, worker.lastFinished + 2000 - Date.now()));
        if (state.stop || state.total + (state.active + 1) * 0.25 > state.pause) {
          state.stop ||= 1;
          throw new Error('呼び出しを停止しました');
        }
        state.active++;
        const start = Date.now();
        let response: ChatResponse | undefined;
        let failure: unknown;
        try { response = await inner.chat(messages, options); }
        catch (error) { failure = error; }
        worker.lastFinished = Date.now();
        state.active--;
        const elapsedMs = worker.lastFinished - start;
        const info = errorInfo(failure);
        const kind = classifyFailure(info);
        if (!response && (kind === 'auth' || kind === 'spend_cap')) state.stop = 2;
        const usage = response ? {
          tokensIn: response.tokensIn ?? Math.ceil(chars / 4), tokensOut: response.tokensOut ?? 0,
          cachedTokensIn: response.cachedTokensIn,
          costBasis: (response.tokensIn === null ? 'estimated_input_tokens' : 'measured') as CostBasis,
        } : failureUsage(failure, chars);
        const cost = guardCostUsd(modelId, usage.tokensIn, usage.tokensOut);
        state.total += cost;
        record(usage.tokensIn, usage.tokensOut, elapsedMs);
        // 台帳には形式エラーも記録する。応答自体は保存し、採否は本番に任せる。
        let outcome: 'ok' | 'request_failed' | 'format_error' = response ? 'ok' : 'request_failed';
        if (response) {
          try { parseExtractDataResponse(response.text, fields, documentCount); }
          catch { outcome = 'format_error'; }
        }
        await persist(state.append({ runId, studyKey, model: modelId, chunk, attempt,
          attemptAt: new Date(start).toISOString(), elapsedMs, ...usage, guardCostUsd: cost,
          outcome, httpStatus: response ? null : info.status,
          failureClass: response ? null : failureClass(info),
          finishReason: response ? 'completed' : info.failureKind || failureClass(info) }));
        if (response) {
          const { text, tokensIn, tokensOut, cachedTokensIn, thoughtsTokensOut, responseModel, sentSettings } = response;
          await persist(writeJsonAtomic(file, { text, tokensIn, tokensOut, cachedTokensIn,
            thoughtsTokensOut, responseModel, sentSettings, elapsedMs }));
          return response;
        }
        const decision = retryDecision(kind, attempt, info.retryAfterMs);
        if (state.stop || !decision.retry) throw failure;
        await sleep(decision.waitMs);
      }
      throw new Error('再試行の上限です');
    },
  };
  return { provider, stats };
}
