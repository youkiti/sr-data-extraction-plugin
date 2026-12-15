import type { SchemaField } from '../../domain/schemaField';
import type { SchemaOutcome } from '../../domain/schemaOutcome';
import type { SchemaVersion } from '../../domain/schemaVersion';

export interface OutcomeChunking {
  outcomesPerRequest: number;
  /** 一覧の outcome_index 昇順 */
  outcomeIds: readonly string[];
}

/** 編集画面ではオンの場合に 2 件ずつ依頼する。 */
export function toEditorOutcomesPerRequest(value: number | null | undefined): number | null {
  return value == null ? null : 2;
}

export function resolveOutcomeChunking(
  version: Pick<SchemaVersion, 'outcomesPerRequest'> | undefined | null,
  outcomes: readonly Pick<SchemaOutcome, 'outcomeId' | 'outcomeIndex'>[] | null | undefined,
): OutcomeChunking | null {
  const size = version?.outcomesPerRequest ?? 0;
  if (!Number.isInteger(size) || size < 1 || !outcomes?.length) {
    return null;
  }
  return {
    outcomesPerRequest: size,
    outcomeIds: [...outcomes].sort((a, b) => a.outcomeIndex - b.outcomeIndex).map((row) => row.outcomeId),
  };
}

/** 概算と進捗で、対象項目と同じ版の設定を使う。 */
export function resolveOutcomeChunkingFromSchemaState(
  schema: { versions: readonly SchemaVersion[] | null; currentOutcomes: readonly SchemaOutcome[] | null },
  fields: readonly SchemaField[] | null,
): OutcomeChunking | null {
  const version = schema.versions?.find((item) => item.schemaVersion === fields?.[0]?.schemaVersion);
  return resolveOutcomeChunking(version, schema.currentOutcomes);
}
