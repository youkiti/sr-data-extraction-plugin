import { derivationAllowed, parseDerivationCell, serializeDerivation } from '../../../src/domain/derivation';

const record = {
  derivationId: '12345678-1234-1234-1234-123456789abc',
  formula: 'v1*2',
  inputs: [{ id: 'v1', label: '人数', value: '12' }],
};

test('計算記録を往復し空欄と破損を区別する', () => {
  expect(parseDerivationCell(serializeDerivation(record))).toEqual({ kind: 'ok', derivation: record });
  expect(parseDerivationCell('  ')).toEqual({ kind: 'none' });
});
test.each([
  '{', 'null', '1', '{}',
  ...[
    { derivationId: 1 }, { derivationId: 'x' }, { formula: 1 }, { formula: ' ' },
    { inputs: null }, { inputs: [] }, { inputs: Array(21).fill(record.inputs[0]) },
    { inputs: [null] }, { inputs: [1] }, { inputs: [{ id: 'v2', label: 'n', value: '1' }] },
    { inputs: [{ id: 'v1', label: 1, value: '1' }] },
    { inputs: [{ id: 'v1', label: '', value: '1' }] },
    { inputs: [{ id: 'v1', label: 'n', value: 1 }] },
    { inputs: [{ id: 'v1', label: 'n', value: '' }] },
  ].map((patch) => JSON.stringify({ ...record, ...patch })),
])('壊れた記録 %s', (text) => {
  expect(parseDerivationCell(text)).toEqual({ kind: 'broken' });
});
test('明示的に許可した数値項目のみ計算を許可する', () => {
  expect(derivationAllowed({ dataType: 'integer' })).toBe(false);
  expect(derivationAllowed({ dataType: 'integer', allowDerivation: true })).toBe(true);
  expect(derivationAllowed({ dataType: 'float' })).toBe(false);
  expect(derivationAllowed({ dataType: 'text', allowDerivation: true })).toBe(false);
  expect(derivationAllowed({ dataType: 'float', allowDerivation: true })).toBe(true);
  expect(derivationAllowed({ dataType: 'float', allowDerivation: false })).toBe(false);
  expect(derivationAllowed({ dataType: 'text' })).toBe(false);
});
