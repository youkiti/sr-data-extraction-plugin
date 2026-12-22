import { parseEntityKey } from '../../../src/utils/entityKey';
import type { Study, TaskItem } from './evaluationSet';
import type { RunRecord, ScoringItem } from './runner';
import { mergeChunks, type ChunkRecord } from './chunk';
import { schemaInput } from './schema';

// 全 outcome に和集合を尋ねるため、追加するたびに既存の項目の欄数も変わる。
export function splitByFields(items: TaskItem[], limit: number): TaskItem[][] {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('欄の上限は正の整数で指定してください');
  const groups: TaskItem[][] = [];
  let group: TaskItem[] = [];
  let fields = new Set<string>();
  for (const item of items) {
    const union = new Set([...fields, ...item.fields]);
    if (group.length && union.size * (group.length + 1) > limit) {
      groups.push(group);
      group = [];
      fields = new Set(item.fields);
    } else fields = union;
    group.push(item);
  }
  if (group.length) groups.push(group);
  return groups;
}

type Target = { outcomeId: string; fieldId: string; reason: 'missing' | 'unsupported' };
export interface ReaskSummary {
  firstRequests: number; requests: number; failedRequests: number;
  targetCells: { missing: number; unsupported: number }; replacedCells: number;
}
function cellKey(item: ScoringItem): string {
  const entity = parseEntityKey(item.entityKey);
  return entity?.level === 'outcome_result' ? `${entity.outcome}:${item.fieldId}` : '';
}
const usable = (item: ScoringItem) => item.notReported || !!item.value?.trim();

export function canReask(first: ChunkRecord[]): boolean {
  return first.every((record) => record.outcome === 'ok');
}

export function assertReaskTargets(saved: ChunkRecord, current: NonNullable<ChunkRecord['reaskTargets']>): void {
  const targets = saved.reaskTargets;
  if (!Array.isArray(targets) || targets.length !== current.length ||
    !current.every(({ outcomeId, fieldId }) => targets.some((target) =>
      target?.outcomeId === outcomeId && target.fieldId === fieldId))) {
    throw new Error('保存済みの聞き直しの対象欄が未記録か、現在の対象欄と異なります。新しい BENCH_RUN_LABEL を使ってください。');
  }
}

export function reaskTargets(study: Study, first: ChunkRecord): Target[] {
  if (first.outcome !== 'ok') return [];
  const targets: Target[] = [];
  for (const outcomeId of first.outcomeIds) {
    const task = study.items[Number(outcomeId.slice(1)) - 1]!;
    for (const fieldId of new Set(task.fields)) {
      const items = first.items.filter((item) => cellKey(item) === `${outcomeId}:${fieldId}`);
      if (!items.some(usable)) targets.push({ outcomeId, fieldId, reason: 'missing' });
      else if (items.some((item) => item.value?.trim() && (item.forcedLowReasons?.length || item.anchorStatus === 'failed'))) {
        targets.push({ outcomeId, fieldId, reason: 'unsupported' });
      }
    }
  }
  return targets;
}

export function reaskInput(study: Study, targets: Target[], candidates = false) {
  const input = schemaInput(study, candidates);
  const ids = new Set(targets.map((target) => target.outcomeId));
  const fields = new Set(targets.map((target) => target.fieldId));
  return { ...input, fields: input.fields.filter((field) => fields.has(field.fieldId)),
    outcomeList: input.outcomeList.filter((entry) => ids.has(entry.outcomeId)) };
}

export function mergeReasks(study: Study, first: ChunkRecord[], extra: ChunkRecord[]): RunRecord {
  const before = mergeChunks(first);
  const records = [...first, ...extra];
  const all = mergeChunks(records);
  const targetCells = { missing: 0, unsupported: 0 };
  const replaced = new Set<string>();
  const additions: ScoringItem[] = [];
  for (const record of extra) {
    const targets = reaskTargets(study, first[record.chunk - first.length]!);
    const keys = new Set(targets.map(({ outcomeId, fieldId }) => `${outcomeId}:${fieldId}`));
    for (const target of targets) targetCells[target.reason]++;
    if (record.outcome !== 'ok') continue;
    // 採否は欄ごとに決め、採用した欄の候補はまとめて差し替える。
    const candidates = record.items.filter((item) => keys.has(cellKey(item)) && !(item.notReported && item.value?.trim()));
    for (const item of candidates) if (usable(item)) replaced.add(cellKey(item));
    additions.push(...candidates.filter((item) => replaced.has(cellKey(item))));
  }
  return { ...all, outcome: before.outcome, error: before.error, finishReason: before.finishReason,
    chunks: all.chunks!.map((chunk, i) => ({ ...chunk, thoughtsTokens: records[i]!.thoughtsTokens })),
    itemsBeforeReask: before.items, items: [...before.items.filter((item) => !replaced.has(cellKey(item))), ...additions],
    reask: { firstRequests: first.length, requests: extra.length, failedRequests: extra.filter((r) => r.outcome !== 'ok').length,
      targetCells, replacedCells: replaced.size } };
}
