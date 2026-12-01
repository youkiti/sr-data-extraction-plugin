import { parseEntityKey } from '../../../src/utils/entityKey';
import type { RunRecord } from './runner';
import type { LedgerEntry } from './ledger';
import { RETRY_MAX_ATTEMPTS } from './retry';

export interface ChunkSummary {
  chunk: number; outcomeIds: string[]; outcome: RunRecord['outcome']; attempts: number;
  tokensIn: number; tokensOut: number; elapsedMs: number; finishReason: string | null;
  rejectedCount: number; outOfChunkItems: number;
}
export interface ChunkRecord extends RunRecord { chunk: number; outcomeIds: string[]; finishReason: string | null }
export function chunkResumeDecision(runId: string, chunk: number, ledger: readonly LedgerEntry[], present: boolean) {
  if (present) return { kind: 'reuse' as const };
  const lines = ledger.filter((line) => line.runId === runId && line.chunk === chunk);
  if (lines.length >= RETRY_MAX_ATTEMPTS) return { kind: 'finalise' as const, last: lines[lines.length - 1]! };
  return { kind: 'execute' as const, attempt: lines.length + 1 };
}
export function mergeChunks(records: ChunkRecord[]): RunRecord {
  const first = records[0];
  if (!first) throw new Error('集約する chunk がありません');
  const sum = (key: 'attempts' | 'elapsedMs' | 'tokensIn' | 'tokensOut' | 'guardCostUsd' | 'listCostUsd' |
    'reportCostUsd' | 'attemptsGuardCostUsd') => records.reduce((total, record) => total + record[key], 0);
  const nullableSum = (key: 'cachedTokensIn' | 'thoughtsTokens') => records.some((record) => record[key] === null)
    ? null : records.reduce((total, record) => total + record[key]!, 0);
  const chunks: ChunkSummary[] = records.map((record) => ({ chunk: record.chunk, outcomeIds: record.outcomeIds,
    outcome: record.outcome, attempts: record.attempts, tokensIn: record.tokensIn, tokensOut: record.tokensOut,
    elapsedMs: record.elapsedMs, finishReason: record.finishReason, rejectedCount: record.rejected.length,
    outOfChunkItems: record.items.filter((item) => {
      const entity = parseEntityKey(item.entityKey);
      return entity?.level === 'outcome_result' && !record.outcomeIds.includes(entity.outcome);
    }).length }));
  const { chunk, outcomeIds, ...base } = first;
  return { ...base, attempts: sum('attempts'), elapsedMs: sum('elapsedMs'), tokensIn: sum('tokensIn'), tokensOut: sum('tokensOut'),
    cachedTokensIn: nullableSum('cachedTokensIn'), thoughtsTokens: nullableSum('thoughtsTokens'),
    guardCostUsd: sum('guardCostUsd'), listCostUsd: sum('listCostUsd'), reportCostUsd: sum('reportCostUsd'),
    attemptsGuardCostUsd: sum('attemptsGuardCostUsd'), outcome: records.find((record) => record.outcome !== 'ok')?.outcome ?? 'ok',
    finishReason: records.find((record) => record.outcome !== 'ok')?.finishReason ?? 'completed',
    error: records.find((record) => record.error !== null)?.error ?? null,
    items: records.filter((record) => record.outcome === 'ok').flatMap((record) => record.items),
    rejected: records.flatMap((record) => record.rejected), rawText: null,
    responseModel: records.find((record) => record.responseModel !== null)?.responseModel ?? null,
    requests: records.length, chunks };
}
