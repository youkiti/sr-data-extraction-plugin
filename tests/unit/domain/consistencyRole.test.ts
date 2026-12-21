import {
  CONSISTENCY_ROLES, PRESET_CONSISTENCY_ROLES, duplicateConsistencyRoles, effectiveConsistencyRole,
  formatConsistencyRole, overlayConsistencyRoles, parseConsistencyRole,
} from '../../../src/domain/consistencyRole';
import type { SchemaField } from '../../../src/domain/schemaField';

test('全役割と群を往復でき、未設定は空欄になる', () => {
  expect(CONSISTENCY_ROLES).toHaveLength(13);
  expect(PRESET_CONSISTENCY_ROLES.size).toBe(14);
  for (const role of CONSISTENCY_ROLES) {
    expect(PRESET_CONSISTENCY_ROLES.get(`outcome_${role}`)).toBe(role);
    for (const group of [null, 1, 2] as const) {
      const value = { role, group };
      const text = formatConsistencyRole(value);
      expect(text).toBe(group === null ? role : `${role}:${group}`);
      expect(parseConsistencyRole(` ${text} `)).toEqual(value);
    }
  }
  expect(parseConsistencyRole('  ')).toBeNull();
  expect(formatConsistencyRole(null)).toBe('');
  expect(formatConsistencyRole(undefined)).toBe('');
});

test.each(['foo', 'events:3', 'events:', 'events:1:', 'events: 1', 'EVENTS'])('不正な役割 %s', (value) => {
  expect(parseConsistencyRole(value)).toBe('invalid');
});

test('明示指定は数値型だけを優先し、名前は完全一致だけを使う', () => {
  const consistencyRole = { role: 'mean', group: 2 } as const;
  const field = { fieldName: 'outcome_n', consistencyRole };
  for (const dataType of ['integer', 'float'] as const) {
    expect(effectiveConsistencyRole({ ...field, dataType })).toEqual(consistencyRole);
  }
  expect(effectiveConsistencyRole({ ...field, dataType: 'text' })).toEqual({ role: 'total', group: null });
  expect(effectiveConsistencyRole({ ...field, fieldName: 'outcome_n ', dataType: 'text' })).toBeNull();
  expect(effectiveConsistencyRole({ fieldName: 'n', dataType: 'integer' })).toBeNull();
});

test('同じ階層と群で重複した役割だけを項目名由来も含め行順で返す', () => {
  const row = { entityLevel: 'study', section: 'methods', dataType: 'integer', fieldName: 'first',
    consistencyRole: { role: 'total', group: null } } as const;
  expect(duplicateConsistencyRoles([
    row, { ...row, fieldName: 'second', entityLevel: 'arm' },
    { ...row, fieldName: 'third', consistencyRole: { role: 'total', group: 1 } },
    { ...row, fieldName: ' outcome_n ', consistencyRole: null },
    { ...row, fieldName: 'other', consistencyRole: null },
  ])).toEqual([{ role: 'total', group: null, fields: ['first', 'outcome_n'] }]);
});

test('最新版に同じ ID がある場合だけ役割を反映し、指定の解除も反映する', () => {
  const role = { role: 'total', group: 1 } as const;
  const field = { fieldId: 'a', fieldName: 'old', dataType: 'integer' } as SchemaField;
  const clear = { ...field, fieldId: 'b', consistencyRole: role };
  const missing = { ...clear, fieldId: 'c' };
  const fields = overlayConsistencyRoles([field, clear, missing], [
    { ...clear, consistencyRole: null },
    { ...field, fieldName: 'new', dataType: 'float', consistencyRole: role },
  ]);
  expect(fields[0]).toEqual({ ...field, consistencyRole: role });
  expect(fields[1]).toEqual({ ...clear, consistencyRole: null });
  expect(fields[2]).toBe(missing);
  expect(overlayConsistencyRoles([clear], [{ ...field, fieldId: 'b' }])[0]?.consistencyRole).toBeNull();
});

test('study は保存時と同様に空白を除き、同じセクションの連続範囲だけで重複を調べる', () => {
  const a = { entityLevel: 'study', section: 'methods', dataType: 'float', fieldName: 'a',
    consistencyRole: { role: 'mean', group: null } } as const;
  const b = { ...a, fieldName: 'b', section: ' methods ' };
  const other = { ...a, fieldName: 'other', section: 'results', consistencyRole: null };
  expect(duplicateConsistencyRoles([a, other, b])).toEqual([]);
  expect(duplicateConsistencyRoles([a, { ...other, entityLevel: 'arm' }, b]))
    .toEqual([{ role: 'mean', group: null, fields: ['a', 'b'] }]);
});

test('アウトカムはセクションをまたいで重複を調べ、数値型の明示指定があるときだけ知らせる', () => {
  const total = { entityLevel: 'outcome_result', section: 'binary', fieldName: 'outcome_total',
    dataType: 'integer' } as const;
  const n = { ...total, section: 'continuous', fieldName: 'outcome_n' };
  const consistencyRole = { role: 'total', group: null } as const;
  expect(duplicateConsistencyRoles([total, n])).toEqual([]);
  expect(duplicateConsistencyRoles([total, { ...n, dataType: 'text', consistencyRole }])).toEqual([]);
  expect(duplicateConsistencyRoles([total, { ...n, consistencyRole }]))
    .toEqual([{ ...consistencyRole, fields: ['outcome_total', 'outcome_n'] }]);
});
