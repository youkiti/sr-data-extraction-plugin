import { formatConsistencyRole } from '../../../domain/consistencyRole';
import { multiSelectConfigOf } from '../../../domain/multiSelect';
// data_dictionary.csv（issue #60 design-r-export.md §2）: 1 行 = 1 スキーマ項目。
// エクスポートに使う最新確定版の SchemaFields 全項目を、CSV 列名（field_name）↔ field_id の
// 対応表を兼ねて出力する（R 側の型付け・列選択の正典）。ma.csv の rob_tool / rob_overall_judgement は
// SchemaFields に実在しない複製列のため、ここには出さず design-r-export.md の文書側で説明する
import type { SchemaField } from '../../../domain/schemaField';
import { buildCsv } from '../csvEncode';

export const DATA_DICTIONARY_HEADER = [
  'field_id',
  'field_name',
  'field_label',
  'section',
  'entity_level',
  'data_type',
  'unit',
  'allowed_values',
  'required',
  'extraction_instruction',
  'max_quotes',
  'multi_select',
  'exclusive_values',
  'free_text_values',
  'example',
  'schema_version',
  'allow_derivation',
  'consistency_role',
] as const;

export interface DataDictionaryBuildResult {
  csv: string;
  rowCount: number;
}

export function buildDataDictionaryCsv(fields: readonly SchemaField[]): DataDictionaryBuildResult {
  const sorted = [...fields].sort((a, b) => a.fieldIndex - b.fieldIndex);
  const rows = sorted.map((field) => [
    field.fieldId,
    field.fieldName,
    field.fieldLabel,
    field.section,
    field.entityLevel,
    field.dataType,
    field.unit ?? '',
    field.allowedValues ?? '',
    String(field.required),
    field.extractionInstruction,
    field.maxQuotes === null ? '' : String(field.maxQuotes),
    multiSelectConfigOf(field) !== null ? 'TRUE' : '',
    multiSelectConfigOf(field)?.exclusiveValues.join('|') ?? '',
    multiSelectConfigOf(field)?.freeTextValues.join('|') ?? '',
    field.example ?? '',
    String(field.schemaVersion),
    String(field.allowDerivation === true),
    formatConsistencyRole(field.consistencyRole),
  ]);
  return { csv: buildCsv(DATA_DICTIONARY_HEADER, rows), rowCount: rows.length };
}
