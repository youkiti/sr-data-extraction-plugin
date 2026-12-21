import type { SchemaField } from './schemaField';

export const CONSISTENCY_ROLES = [
  'events', 'total', 'mean', 'sd', 'se', 'ci_lower', 'ci_upper', 'ci_level', 'median', 'q1', 'q3', 'min', 'max',
] as const;
export type ConsistencyRole = (typeof CONSISTENCY_ROLES)[number];
export type ConsistencyRoleGroup = 1 | 2 | null;

export interface ConsistencyRoleAssignment {
  role: ConsistencyRole;
  group: ConsistencyRoleGroup;
}

/** プリセットの項目名だけを対象にする。二値の総数と連続の人数は同じ役割。 */
export const PRESET_CONSISTENCY_ROLES: ReadonlyMap<string, ConsistencyRole> = new Map<string, ConsistencyRole>([
  ['outcome_events', 'events'],
  ['outcome_total', 'total'],
  ['outcome_n', 'total'],
  ['outcome_mean', 'mean'],
  ['outcome_sd', 'sd'],
  ['outcome_se', 'se'],
  ['outcome_ci_lower', 'ci_lower'],
  ['outcome_ci_upper', 'ci_upper'],
  ['outcome_ci_level', 'ci_level'],
  ['outcome_median', 'median'],
  ['outcome_q1', 'q1'],
  ['outcome_q3', 'q3'],
  ['outcome_min', 'min'],
  ['outcome_max', 'max'],
]);

/** 未設定と、読み込めない指定を区別する。 */
export function parseConsistencyRole(text: string): ConsistencyRoleAssignment | null | 'invalid' {
  const value = text.trim();
  if (value === '') return null;
  const [name, group, extra] = value.split(':');
  const role = CONSISTENCY_ROLES.find((candidate) => candidate === name);
  if (!role || extra !== undefined || (group !== undefined && group !== '1' && group !== '2')) return 'invalid';
  return { role, group: group === '1' ? 1 : group === '2' ? 2 : null };
}

export function formatConsistencyRole(value: ConsistencyRoleAssignment | null | undefined): string {
  if (!value) return '';
  return value.group === null ? value.role : `${value.role}:${value.group}`;
}

/** 抽出版の項目定義を保ち、同じ ID の項目の役割だけを最新版に合わせる。 */
export function overlayConsistencyRoles(fields: readonly SchemaField[], latest: readonly SchemaField[]): SchemaField[] {
  const byId = new Map(latest.map((field) => [field.fieldId, field]));
  return fields.map((field) => {
    const current = byId.get(field.fieldId);
    return current ? { ...field, consistencyRole: current.consistencyRole ?? null } : field;
  });
}

type RoleField = Pick<SchemaField, 'fieldName' | 'dataType' | 'consistencyRole'>;

function explicitConsistencyRole(field: RoleField): ConsistencyRoleAssignment | null {
  return field.dataType === 'integer' || field.dataType === 'float' ? field.consistencyRole ?? null : null;
}

/** 数値項目の明示指定を優先し、未指定なら型を問わずプリセット名の完全一致で決める。 */
export function effectiveConsistencyRole(field: RoleField): ConsistencyRoleAssignment | null {
  const explicit = explicitConsistencyRole(field);
  if (explicit) return explicit;
  const role = PRESET_CONSISTENCY_ROLES.get(field.fieldName);
  return role ? { role, group: null } : null;
}

interface DuplicateRole extends ConsistencyRoleAssignment {
  fields: string[];
}

/** 検証時のグループと群が同じで、明示指定を含む役割の重複だけを表の順で返す。 */
export function duplicateConsistencyRoles(
  rows: readonly (RoleField & Pick<SchemaField, 'entityLevel' | 'section'>)[],
): DuplicateRole[] {
  const entries = new Map<string, DuplicateRole>();
  const explicitKeys = new Set<string>();
  let studyRun = 0;
  let previousSection: string | undefined;
  for (const row of rows) {
    // study は役割のない行も含め、同じセクションが連続する範囲だけをまとめる。
    const study = row.entityLevel === 'study';
    if (study) {
      const section = row.section.trim();
      if (section !== previousSection) studyRun++;
      previousSection = section;
    }
    const fieldName = row.fieldName.trim();
    const assignment = effectiveConsistencyRole({ ...row, fieldName });
    if (!assignment) continue;
    const key = `${row.entityLevel}:${study ? studyRun : 0}:${formatConsistencyRole(assignment)}`;
    if (explicitConsistencyRole(row)) explicitKeys.add(key);
    const entry: DuplicateRole = entries.get(key) ?? { ...assignment, fields: [] };
    entry.fields.push(fieldName);
    entries.set(key, entry);
  }
  return [...entries].filter(([key, entry]) => entry.fields.length > 1 && explicitKeys.has(key))
    .map(([, entry]) => entry);
}
