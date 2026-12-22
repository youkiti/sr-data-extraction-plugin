// S5 スキーマエディタの行型。SchemaFields タブの 1 行に対応するが、
// schema_version / field_index は「版として確定」時に採番するためここでは持たない
import type { ConsistencyRoleAssignment } from '../../domain/consistencyRole';
import type { EntityLevel, FieldDataType } from '../../domain/schemaField';
import type { OutcomeAddedVia } from '../../domain/schemaOutcome';

export interface SchemaOutcomeEditorRow {
  outcomeId: string;
  /** 同じアウトカムとして扱う既存の id。 */
  aliases: string[];
  outcomeLabel: string;
  description: string | null;
  typicalTimepoints: string | null;
  addedVia: OutcomeAddedVia;
  note: string | null;
  idLocked: boolean;
  idEdited: boolean;
}

export interface SchemaEditorRow {
  /** 既存版から引き継いだ項目は同じ ID を維持（改名追跡。requirements.md §3.2）。新規行は null → 確定時に採番 */
  fieldId: string | null;
  section: string;
  fieldName: string;
  fieldLabel: string;
  entityLevel: EntityLevel;
  dataType: FieldDataType;
  unit: string | null;
  allowedValues: string | null;
  required: boolean;
  extractionInstruction: string;
  example: string | null;
  /** 監査用（AI ドラフト由来の行か。人間が値を書き換えても維持する） */
  aiGenerated: boolean;
  note: string | null;
  /** 複数引用の上限（text のみ 2〜20）。null は通常の 1 引用 */
  maxQuotes: number | null;
  allowDerivation?: boolean;
  consistencyRole?: ConsistencyRoleAssignment | null;
  multiSelect: boolean;
  exclusiveValues: string | null;
  freeTextValues: string | null;
}
