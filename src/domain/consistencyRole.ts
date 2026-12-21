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

type RoleField = Pick<SchemaField, 'fieldName' | 'dataType' | 'consistencyRole'>;

/** 数値項目の明示指定を優先し、未指定なら型を問わずプリセット名の完全一致で決める。 */
export function effectiveConsistencyRole(field: RoleField): ConsistencyRoleAssignment | null {
  if ((field.dataType === 'integer' || field.dataType === 'float') && field.consistencyRole) {
    return field.consistencyRole;
  }
  const role = PRESET_CONSISTENCY_ROLES.get(field.fieldName);
  return role ? { role, group: null } : null;
}

interface DuplicateRole extends ConsistencyRoleAssignment {
  fields: string[];
}

/** 編集中の項目名は保存時と同じく前後の空白を除き、同じ階層・役割・群の項目を表の順で返す。 */
export function duplicateConsistencyRoles(rows: readonly (RoleField & Pick<SchemaField, 'entityLevel'>)[]): DuplicateRole[] {
  const entries = new Map<string, DuplicateRole>();
  for (const row of rows) {
    const fieldName = row.fieldName.trim();
    const assignment = effectiveConsistencyRole({ ...row, fieldName });
    if (!assignment) continue;
    const key = `${row.entityLevel}:${formatConsistencyRole(assignment)}`;
    const entry: DuplicateRole = entries.get(key) ?? { ...assignment, fields: [] };
    entry.fields.push(fieldName);
    entries.set(key, entry);
  }
  return [...entries.values()].filter((entry) => entry.fields.length > 1);
}
