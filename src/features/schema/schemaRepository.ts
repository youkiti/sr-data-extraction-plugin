// SchemaVersions / SchemaFields タブの読み書き（requirements.md §3.2）。
// 追記型・上書き禁止: 版の確定は常に新しい schema_version の行群を追記する
import { formatConsistencyRole, parseConsistencyRole } from '../../domain/consistencyRole';
import type { SchemaField, EntityLevel, FieldDataType } from '../../domain/schemaField';
import { isOutcomesPerRequest, type SchemaCreatedByType, type SchemaVersion } from '../../domain/schemaVersion';
import { multiSelectConfigOf, splitPipeList } from '../../domain/multiSelect';
import { SHEET_HEADERS } from '../../domain/sheetsSchema';
import { appendRow, appendRows, getBatchValues, getSheetValues, updateRow } from '../../lib/google/sheets';
import type { GoogleApiDeps } from '../../lib/google/types';

const VERSIONS_HEADER = SHEET_HEADERS.SchemaVersions;
const FIELDS_HEADER = SHEET_HEADERS.SchemaFields;

/**
 * 項目だけが残った番号も再利用せず、両タブの最大の版番号 + 1 を返す。
 */
export async function getNextSchemaVersion(
  spreadsheetId: string,
  deps: GoogleApiDeps,
): Promise<number> {
  const ranges = await getBatchValues(spreadsheetId, ['SchemaVersions!A2:A', 'SchemaFields!A2:A'], deps);
  let max = 0;
  for (const [cell] of ranges.flat()) {
    const n = Number.parseInt(cell ?? '', 10);
    if (Number.isFinite(n) && n > max) {
      max = n;
    }
  }
  return max + 1;
}

/** SchemaVersions タブに 1 行追記する。列順は SHEET_HEADERS.SchemaVersions に固定 */
export async function appendSchemaVersion(
  spreadsheetId: string,
  version: SchemaVersion,
  deps: GoogleApiDeps,
): Promise<void> {
  const map: Record<string, string | number | boolean | null> = {
    schema_version: version.schemaVersion,
    parent_version: version.parentVersion,
    protocol_version: version.protocolVersion,
    created_by_type: version.createdByType,
    created_at: version.createdAt,
    created_by: version.createdBy,
    note: version.note,
    outcomes_per_request: version.outcomesPerRequest ?? null,
  };
  const legacy = VERSIONS_HEADER.slice(0, 7);
  if (version.outcomesPerRequest != null) {
    const [headerRows] = await getBatchValues(spreadsheetId, ['SchemaVersions!1:1'], deps);
    const header = headerRows?.[0] ?? [];
    const expected = header.length < VERSIONS_HEADER.length ? legacy : VERSIONS_HEADER;
    expected.forEach((name, index) => {
      if (header[index] !== name) {
        throw new Error(`SchemaVersions のヘッダ ${index + 1} 列目が "${name}" ではありません`);
      }
    });
    if (header.length < VERSIONS_HEADER.length) {
      await updateRow(spreadsheetId, 'SchemaVersions', 1, [...VERSIONS_HEADER], deps);
    }
  }
  const columns = version.outcomesPerRequest == null ? legacy : VERSIONS_HEADER;
  await appendRow(spreadsheetId, 'SchemaVersions', columns.map((key) => map[key] ?? null), deps);
}

/** SchemaFields タブへ項目行をまとめて追記する。列順は SHEET_HEADERS.SchemaFields に固定 */
export async function appendSchemaFields(
  spreadsheetId: string,
  fields: readonly SchemaField[],
  deps: GoogleApiDeps,
): Promise<void> {
  const [headerRows] = await getBatchValues(spreadsheetId, ['SchemaFields!1:1'], deps);
  let header = headerRows?.[0] ?? [];
  FIELDS_HEADER.slice(0, 15).forEach((name, index) => {
    if (header[index] !== name) {
      throw new Error(`SchemaFields のヘッダ ${index + 1} 列目が "${name}" ではありません`);
    }
  });
  header.slice(15, FIELDS_HEADER.length).forEach((name, offset) => {
    const index = offset + 15;
    if (name !== FIELDS_HEADER[index]) {
      throw new Error(`SchemaFields のヘッダ ${index + 1} 列目が "${FIELDS_HEADER[index]}" ではありません`);
    }
  });
  const requiredWidth = fields.some((field) => field.consistencyRole != null) ? FIELDS_HEADER.length
    : fields.some((field) => field.allowDerivation !== undefined) ? 20
      : fields.some((field) => multiSelectConfigOf(field) !== null) ? 19
        : fields.some((field) => field.maxQuotes !== null) ? 16 : header.length;
  if (header.length < requiredWidth) {
    header = FIELDS_HEADER.slice(0, requiredWidth);
    await updateRow(spreadsheetId, 'SchemaFields', 1, header, deps);
  }
  const rows = fields.map((field) => {
    const map: Record<string, string | number | boolean | null> = {
      schema_version: field.schemaVersion,
      field_id: field.fieldId,
      field_index: field.fieldIndex,
      section: field.section,
      field_name: field.fieldName,
      field_label: field.fieldLabel,
      entity_level: field.entityLevel,
      data_type: field.dataType,
      unit: field.unit,
      allowed_values: field.allowedValues,
      required: field.required,
      extraction_instruction: field.extractionInstruction,
      example: field.example,
      ai_generated: field.aiGenerated,
      note: field.note,
      max_quotes: field.maxQuotes,
      consistency_role: formatConsistencyRole(field.consistencyRole) || null,
      allow_derivation: field.allowDerivation === true,
      multi_select: multiSelectConfigOf(field) !== null ? true : null,
      exclusive_values: multiSelectConfigOf(field)?.exclusiveValues.join('|') || null,
      free_text_values: multiSelectConfigOf(field)?.freeTextValues.join('|') || null,
    };
    return header.map((key) => map[key] ?? null);
  });
  await appendRows(spreadsheetId, 'SchemaFields', rows, deps);
}

/** 項目がある版の行だけを残す。両範囲とも先頭列は schema_version、ヘッダは除く。 */
export function versionsWithFields(versions: string[][], fields: string[][]): string[][] {
  const numbers = new Set(fields.map(([cell]) => Number.parseInt(cell ?? '', 10)).filter(Number.isFinite));
  return versions.filter(([cell]) => numbers.has(Number.parseInt(cell ?? '', 10)));
}

/** 項目がある版を schema_version 降順で返す。1 件も無ければ [] */
export async function listSchemaVersions(
  spreadsheetId: string,
  deps: GoogleApiDeps,
): Promise<SchemaVersion[]> {
  const [rows, fields] = (await getBatchValues(
    spreadsheetId, ['SchemaVersions', 'SchemaFields!A2:A'], deps,
  )) as [string[][], string[][]];
  if (rows.length <= 1) {
    return [];
  }
  const hasChunkSize = rows[0]![7] === 'outcomes_per_request';
  return versionsWithFields(rows.slice(1), fields)
    .map((row) => fromVersionRow(hasChunkSize ? row : row.slice(0, 7)))
    .sort((a, b) => b.schemaVersion - a.schemaVersion);
}

/** 指定版の SchemaFields 行一覧を field_index 昇順で返す。1 件も無ければ [] */
export async function getSchemaFieldsByVersion(
  spreadsheetId: string,
  schemaVersion: number,
  deps: GoogleApiDeps,
): Promise<SchemaField[]> {
  const rows = await getSheetValues(spreadsheetId, 'SchemaFields', deps);
  if (rows.length <= 1) {
    return [];
  }
  const versionIdx = FIELDS_HEADER.indexOf('schema_version');
  const result: SchemaField[] = [];
  const header = rows[0] as string[];
  const mismatch = FIELDS_HEADER.findIndex((name, index) => header[index] !== name);
  const width = Math.max(15, mismatch < 0 ? FIELDS_HEADER.length : mismatch);
  for (const row of rows.slice(1)) {
    const cell = row[versionIdx] ?? '';
    if (Number.parseInt(cell, 10) === schemaVersion) {
      result.push(fromFieldRow(row.slice(0, width)));
    }
  }
  return result.sort((a, b) => a.fieldIndex - b.fieldIndex);
}

function fromVersionRow(row: readonly string[]): SchemaVersion {
  const cell = (key: string): string => {
    const idx = VERSIONS_HEADER.indexOf(key);
    /* istanbul ignore if -- 呼び出しは固定キーのみ */
    if (idx < 0) return '';
    return row[idx] ?? '';
  };
  const schemaVersion = Number.parseInt(cell('schema_version'), 10);
  const parentVersion = Number.parseInt(cell('parent_version'), 10);
  const protocolVersion = Number.parseInt(cell('protocol_version'), 10);
  const raw = cell('outcomes_per_request');
  const size = raw === 'auto' ? raw : Number(raw);
  return {
    outcomesPerRequest: isOutcomesPerRequest(size) ? size : null,
    schemaVersion,
    parentVersion: Number.isFinite(parentVersion) ? parentVersion : null,
    protocolVersion: Number.isFinite(protocolVersion) ? protocolVersion : 0,
    createdByType: parseCreatedByType(cell('created_by_type')),
    createdAt: cell('created_at'),
    createdBy: cell('created_by'),
    note: emptyToNull(cell('note')),
  };
}

function fromFieldRow(row: readonly string[]): SchemaField {
  const cell = (key: string): string => {
    const idx = FIELDS_HEADER.indexOf(key);
    /* istanbul ignore if -- 呼び出しは固定キーのみ */
    if (idx < 0) return '';
    return row[idx] ?? '';
  };
  const consistencyRole = parseConsistencyRole(cell('consistency_role'));
  const fieldIndex = Number.parseInt(cell('field_index'), 10);
  return {
    // 呼び出し元（getSchemaFieldsByVersion）が version 一致行だけを渡すため必ず数値
    schemaVersion: Number.parseInt(cell('schema_version'), 10),
    fieldId: cell('field_id'),
    fieldIndex: Number.isFinite(fieldIndex) ? fieldIndex : 0,
    section: cell('section'),
    fieldName: cell('field_name'),
    fieldLabel: cell('field_label'),
    entityLevel: parseEntityLevel(cell('entity_level')),
    dataType: parseDataType(cell('data_type')),
    unit: emptyToNull(cell('unit')),
    allowedValues: emptyToNull(cell('allowed_values')),
    required: toBool(cell('required')),
    extractionInstruction: cell('extraction_instruction'),
    example: emptyToNull(cell('example')),
    aiGenerated: toBool(cell('ai_generated')),
    note: emptyToNull(cell('note')),
    consistencyRole: consistencyRole === 'invalid' ? null : consistencyRole,
    allowDerivation: cell('allow_derivation').trim().toLowerCase() === 'true',
    maxQuotes: cell('max_quotes').trim() !== '' && Number.isInteger(Number(cell('max_quotes')))
      ? Number(cell('max_quotes')) : null,
    multiSelect: toBool(cell('multi_select')) ? {
      exclusiveValues: splitPipeList(cell('exclusive_values')),
      freeTextValues: splitPipeList(cell('free_text_values')),
    } : null,
  };
}

function emptyToNull(value: string): string | null {
  return value === '' ? null : value;
}

/** Sheets は boolean を 'TRUE'/'FALSE' 文字列として返す（RAW 書き込み時の素通りも考慮） */
function toBool(value: string): boolean {
  return String(value).toUpperCase() === 'TRUE';
}

function parseCreatedByType(value: string): SchemaCreatedByType {
  return value === 'user_edit' || value === 'pilot_revision' ? value : 'ai_draft';
}

function parseEntityLevel(value: string): EntityLevel {
  return value === 'arm' || value === 'outcome_result' || value === 'rob_domain'
    ? value
    : 'study';
}

function parseDataType(value: string): FieldDataType {
  return ['integer', 'float', 'boolean', 'enum', 'date'].includes(value)
    ? (value as FieldDataType)
    : 'text';
}
