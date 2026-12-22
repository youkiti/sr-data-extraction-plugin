import type { SchemaField } from '../../domain/schemaField';
import type { SchemaOutcome } from '../../domain/schemaOutcome';
import { isOutcomesPerRequest, type OutcomesPerRequest, type SchemaVersion } from '../../domain/schemaVersion';

export interface OutcomeChunking {
  outcomesPerRequest: OutcomesPerRequest;
  /** 一覧の outcome_index 昇順 */
  outcomeIds: readonly string[];
}

/** 固定件数の版も編集画面では自動にそろえる。 */
export function toEditorOutcomesPerRequest(value: OutcomesPerRequest | null | undefined): 'auto' | null {
  return value == null ? null : 'auto';
}

export function resolveOutcomeChunking(
  version: Pick<SchemaVersion, 'outcomesPerRequest'> | undefined | null,
  outcomes: readonly Pick<SchemaOutcome, 'outcomeId' | 'outcomeIndex'>[] | null | undefined,
): OutcomeChunking | null {
  const size = version?.outcomesPerRequest;
  if (!isOutcomesPerRequest(size) || !outcomes?.length) {
    return null;
  }
  return {
    outcomesPerRequest: size,
    outcomeIds: [...outcomes].sort((a, b) => a.outcomeIndex - b.outcomeIndex).map((row) => row.outcomeId),
  };
}

// 介入群と対照群の 2 群を比べると仮定して、論文を読む前に欄の数を見積もる。
export const ASSUMED_GROUPS = 2;
const SPLIT_THRESHOLD_CELLS = 44;
const TARGET_CELLS_PER_REQUEST = 12;

export function expectedOutcomeCells(fieldCount: number, outcomeCount: number): number {
  return fieldCount * ASSUMED_GROUPS * outcomeCount;
}

export function resolveOutcomesPerRequest(
  chunking: OutcomeChunking | null | undefined,
  fieldCount: number,
): number | null {
  if (!chunking || fieldCount === 0) return null;
  const count = chunking.outcomeIds.length;
  let size = chunking.outcomesPerRequest;
  if (!isOutcomesPerRequest(size)) return null;
  if (size === 'auto') {
    if (expectedOutcomeCells(fieldCount, count) < SPLIT_THRESHOLD_CELLS) return null;
    size = Math.max(1, Math.floor(TARGET_CELLS_PER_REQUEST / (fieldCount * ASSUMED_GROUPS)));
  }
  return count > size ? size : null;
}

interface ChunkingSchemaState {
  versions: readonly SchemaVersion[] | null;
  currentOutcomes: readonly SchemaOutcome[] | null;
}

function versionForFields(schema: ChunkingSchemaState, fields: readonly SchemaField[] | null): SchemaVersion | undefined {
  return schema.versions?.find((item) => item.schemaVersion === fields?.[0]?.schemaVersion);
}

/** 概算と進捗で、対象項目と同じ版の設定を使う。 */
export function resolveOutcomeChunkingFromSchemaState(
  schema: ChunkingSchemaState,
  fields: readonly SchemaField[] | null,
): OutcomeChunking | null {
  const version = versionForFields(schema, fields);
  return resolveOutcomeChunking(version, schema.currentOutcomes);
}

/** オフの版で、自動にすると実際に依頼が分かれる場合だけ勧める。 */
export function suggestOutcomeChunkingCells(
  schema: ChunkingSchemaState,
  fields: readonly SchemaField[] | null,
): number | null {
  const version = versionForFields(schema, fields);
  if (!version || isOutcomesPerRequest(version.outcomesPerRequest) || !schema.currentOutcomes?.length) return null;
  const fieldCount = fields!.filter((field) => field.entityLevel === 'outcome_result').length;
  const outcomeIds = schema.currentOutcomes.map((row) => row.outcomeId);
  const size = resolveOutcomesPerRequest({ outcomesPerRequest: 'auto', outcomeIds }, fieldCount);
  return size === null ? null : expectedOutcomeCells(fieldCount, outcomeIds.length);
}
