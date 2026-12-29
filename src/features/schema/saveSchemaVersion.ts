// 「版として確定」パイプライン（S5）: エディタ行を検証し、
// SchemaFields（N 行）→ SchemaVersions（1 行）→ SchemaOutcomes（M 行）を新しい schema_version で追記する。
// 追記型のため過去版は常に保持される（requirements.md §3.1）
import { splitPipeList } from '../../domain/multiSelect';
import type { SchemaField } from '../../domain/schemaField';
import type { SchemaOutcome } from '../../domain/schemaOutcome';
import { isOutcomesPerRequest, type OutcomesPerRequest, type SchemaCreatedByType, type SchemaVersion } from '../../domain/schemaVersion';
import type { GoogleApiDeps } from '../../lib/google/types';
import { t } from '../../lib/i18n';
import { nowIso8601 } from '../../utils/iso8601';
import { generateUuid } from '../../utils/uuid';
import {
  appendSchemaFields,
  appendSchemaVersion,
  getNextSchemaVersion,
} from './schemaRepository';
import type { SchemaEditorRow, SchemaOutcomeEditorRow } from './types';
import { appendSchemaOutcomes } from './schemaOutcomeRepository';
import { validateOutcomeRows } from './schemaOutcomes';
import { validateEditorRows } from './validateField';

export interface SaveSchemaVersionParams {
  outcomesPerRequest?: OutcomesPerRequest | null;
  spreadsheetId: string;
  rows: readonly SchemaEditorRow[];
  existingFields?: readonly Pick<SchemaField, 'fieldId' | 'fieldName' | 'entityLevel'>[];
  outcomes: readonly SchemaOutcomeEditorRow[];
  listModeBefore: boolean;
  /** 派生元の版。初版は null */
  parentVersion: number | null;
  /** 依拠した Protocol.version */
  protocolVersion: number;
  createdByType: SchemaCreatedByType;
  createdBy: string;
  /** 改訂理由（任意） */
  note: string | null;
}

export interface SaveSchemaVersionDeps {
  google: GoogleApiDeps;
  newUuid?: () => string;
  now?: () => string;
}

export interface SaveSchemaVersionResult {
  version: SchemaVersion;
  fields: SchemaField[];
  outcomes: SchemaOutcome[];
}

/** バリデーション未通過のまま確定しようとしたときの失敗（UI 側は事前検証する前提の防衛線） */
export class SchemaValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SchemaValidationError';
  }
}

/**
 * エディタ行を新しい版として確定する。fieldId が null の行（新規）は UUID を採番し、
 * 既存 ID の行はそのまま維持する（版をまたいだ改名追跡。requirements.md §3.2）
 */
export async function saveSchemaVersion(
  params: SaveSchemaVersionParams,
  deps: SaveSchemaVersionDeps,
): Promise<SaveSchemaVersionResult> {
  if (params.rows.length === 0) {
    throw new SchemaValidationError('表のデザイン項目が 1 件もありません');
  }
  const validationErrors = validateEditorRows(params.rows, { existingFields: params.existingFields });
  if (validationErrors.length > 0) {
    const first = validationErrors
      .slice(0, 1)
      .map((error) => error.message)
      .join('');
    throw new SchemaValidationError(
      `表のデザインにエラーが ${validationErrors.length} 件あります（先頭: ${first}）`,
    );
  }

  const uuid = deps.newUuid ?? generateUuid;
  const outcomeErrors = validateOutcomeRows(params.outcomes, { listModeBefore: params.listModeBefore });
  if (outcomeErrors.length > 0) {
    throw new SchemaValidationError(outcomeErrors.map((error) => error.message).join('。'));
  }
  const now = deps.now ?? nowIso8601;
  const schemaVersion = await getNextSchemaVersion(params.spreadsheetId, deps.google);

  const size = params.outcomesPerRequest;
  const version: SchemaVersion = {
    ...(params.outcomes.length > 0 && isOutcomesPerRequest(size) ? { outcomesPerRequest: size } : {}),
    schemaVersion,
    parentVersion: params.parentVersion,
    protocolVersion: params.protocolVersion,
    createdByType: params.createdByType,
    createdAt: now(),
    createdBy: params.createdBy,
    note: params.note,
  };
  const fields: SchemaField[] = params.rows.map((row, index) => ({
    schemaVersion,
    fieldId: row.fieldId ?? uuid(),
    fieldIndex: index + 1,
    section: row.section.trim(),
    fieldName: row.fieldName.trim(),
    fieldLabel: row.fieldLabel.trim(),
    entityLevel: row.entityLevel,
    dataType: row.dataType,
    unit: row.unit,
    allowedValues: row.dataType === 'enum' ? row.allowedValues : null,
    required: row.required,
    extractionInstruction: row.extractionInstruction.trim(),
    example: row.example,
    aiGenerated: row.aiGenerated,
    note: row.note,
    maxQuotes: row.maxQuotes,
    allowDerivation: row.allowDerivation === true,
    consistencyRole: row.dataType === 'integer' || row.dataType === 'float' ? row.consistencyRole ?? null : null,
    multiSelect: row.dataType === 'enum' && row.multiSelect ? {
      exclusiveValues: splitPipeList(row.exclusiveValues),
      freeTextValues: splitPipeList(row.freeTextValues),
    } : null,
  }));

  // 項目が空の版を現行版にしないため、項目の保存後に版を記録する。
  try {
    await appendSchemaFields(params.spreadsheetId, fields, deps.google);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new Error(t('schema.errSaveFields', { detail: message }), { cause });
  }
  try {
    await appendSchemaVersion(params.spreadsheetId, version, deps.google);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new Error(t('schema.errSaveVersion', { version: schemaVersion, detail: message }), { cause });
  }
  // isOutcomeListMode は全版のアウトカム行の有無だけを見る。版のない行で
  // 論文単位モードが一覧モードに変わらないよう、アウトカムは版の記録後に書く。
  const outcomes: SchemaOutcome[] = params.outcomes.map((row, index) => ({
    schemaVersion,
    outcomeIndex: index + 1,
    outcomeId: row.outcomeId.trim(),
    aliases: row.aliases.map((alias) => alias.trim()),
    outcomeLabel: row.outcomeLabel.trim(),
    description: row.description?.trim() || null,
    typicalTimepoints: row.typicalTimepoints?.trim() || null,
    addedVia: row.addedVia,
    note: row.note?.trim() || null,
  }));
  try {
    await appendSchemaOutcomes(params.spreadsheetId, outcomes, deps.google);
  } catch (err) {
    throw new Error(`版 ${schemaVersion} の項目は保存しましたが、アウトカムの一覧の保存に失敗しました。もう一度確定してください`, { cause: err });
  }
  return { version, fields, outcomes };
}
