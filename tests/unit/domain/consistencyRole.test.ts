import {
  CONSISTENCY_ROLES, PRESET_CONSISTENCY_ROLES, duplicateConsistencyRoles, effectiveConsistencyRole,
  formatConsistencyRole, parseConsistencyRole,
} from '../../../src/domain/consistencyRole';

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
  const row = { entityLevel: 'study', dataType: 'integer', fieldName: 'first',
    consistencyRole: { role: 'total', group: null } } as const;
  expect(duplicateConsistencyRoles([
    row, { ...row, fieldName: 'second', entityLevel: 'arm' },
    { ...row, fieldName: 'third', consistencyRole: { role: 'total', group: 1 } },
    { ...row, fieldName: ' outcome_n ', consistencyRole: null },
    { ...row, fieldName: 'other', consistencyRole: null },
  ])).toEqual([{ role: 'total', group: null, fields: ['first', 'outcome_n'] }]);
});
