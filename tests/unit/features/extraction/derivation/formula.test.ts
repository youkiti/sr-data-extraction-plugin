import { parseFormula, evaluateDerivation, parseSingleNumber, compareDerivedValue } from '../../../../../src/features/extraction/derivation/formula';

describe('計算式', () => {
  test.each([
    ['1+2*3', 7], ['(1+2)*3', 9], ['8/2-1', 3], ['--2', 2],
    ['−2×3÷2', -3], ['sqrt(9)', 3], ['round(2.5)', 3], ['round(-2.5)', -3],
    ['round(-1.25,1)', -1.3], ['round(1.234, 2)', 1.23], ['round(0.1,10)', 0.1],
    ['round(-1.005,2)', -1.01], ['round(0.0000001,10)', 0.0000001],
    ['round((0.3-0.1)*2.5)', 1],
    ['  .5 + 0.5 ', 1], ['1000000000000000', 1e15],
  ])('%s', (formula, result) => {
    expect(evaluateDerivation(formula, [])).toMatchObject({ ok: true, result });
  });
  test.each([
    ['', 'syntax_error'], ['1e2', 'syntax_error'], ['1,000', 'syntax_error'],
    ['1+', 'syntax_error'], ['(1', 'syntax_error'], ['sqrt 1', 'syntax_error'],
    ['sqrt(1', 'syntax_error'], ['sqrt(1,2)', 'syntax_error'],
    ['round(1,11)', 'syntax_error'], ['round(1,-1)', 'syntax_error'],
    ['round(1,1.5)', 'syntax_error'], ['round(1,v1)', 'syntax_error'],
    ['1 '.repeat(251), 'syntax_error'], ['v21', 'unknown_identifier'],
    ['foo', 'unknown_identifier'], ['v1', 'unknown_identifier'],
    ['1/0', 'division_by_zero'], ['sqrt(-1)', 'negative_sqrt'],
    ['1000000000000001', 'value_out_of_range'], ['1/0.0000000000000001', 'value_out_of_range'],
    ['9'.repeat(400), 'non_finite_result'],
  ])('%s のエラー', (formula, error) => {
    expect(evaluateDerivation(formula, [])).toEqual({ ok: false, error });
  });
  test('上限と入力の利用状況、定数', () => {
    expect(parseFormula('1' + ' '.repeat(499)).ok).toBe(true);
    expect(evaluateDerivation('v1+v1*2', [{ id: 'v1', value: '3' }, { id: 'v2', value: '4' }]))
      .toEqual({ ok: true, result: 9, usedIds: ['v1'], unusedIds: ['v2'], constants: [2] });
    expect(evaluateDerivation('v1', [{ id: 'v1', value: '<0.01' }]))
      .toEqual({ ok: false, error: 'input_not_numeric' });
    expect(evaluateDerivation('v1', [{ id: 'v1', value: '1000000000000001' }]))
      .toEqual({ ok: false, error: 'value_out_of_range' });
    expect(evaluateDerivation('-v1', [{ id: 'v1', value: '2' }])).toMatchObject({ result: -2 });
  });
  test('入力の中間演算の誤差を丸め前に揃える', () => {
    expect(evaluateDerivation('round((v1-v2)*v3)', [
      { id: 'v1', value: '0.3' }, { id: 'v2', value: '0.1' }, { id: 'v3', value: '2.5' },
    ])).toMatchObject({ ok: true, result: 1 });
  });
  test.each([
    ['２３．５０％', 23.5, 2], ['1,234.00', 1234, 2], ['−1·25', -1.25, 2],
    ['+2・5', 2.5, 1], ['.5', 0.5, 1], ['12', 12, 0],
    ['1,234', 1234, 0], ['12,345.6', 12345.6, 1], ['-1,234%', -1234, 0],
  ])('数値 %s', (text, value, decimals) => {
    expect(parseSingleNumber(text)).toEqual({ value, decimals });
  });
  test.each(['<0.01', '1-2', '95% CI 1.2-3.4', '1e2', '', '9'.repeat(400), '1,25', '1,2'])('非数値 %s', (text) => {
    expect(parseSingleNumber(text)).toBeNull();
  });
  test.each([
    [14.55, '15', 'mismatch'], [14.55, '14.6', 'match'],
    [14.55, '14.55', 'match'], [14.55, '14.5', 'match'],
    [15, '15', 'match'], [15, '15.0', 'match'],
    [8.48528137423857, '8.49', 'match'], [8.48528137423857, '8.5', 'mismatch'],
    [0.30000000000000004, '0.3', 'match'], [0.3, '0', 'mismatch'],
    [24.5, '25', 'match'], [0, '0', 'match'],
    [9.996, '10.0', 'match'], [9.996, '10', 'mismatch'], [9.996, '10.00', 'match'],
    [0.9996, '1.00', 'match'], [99.96, '100', 'match'],
  ] as const)('計算結果 %s と表記 %s の丸めの粗さを比較する', (result, text, expected) => {
    expect(compareDerivedValue(result, text, 'float')).toBe(expected);
  });

  test('整数と記載小数桁の比較', () => {
    expect(compareDerivedValue(23.6, '24', 'integer')).toBe('mismatch');
    expect(compareDerivedValue(24, '24', 'integer')).toBe('match');
    expect(compareDerivedValue(24 + 1e-10, '24', 'integer')).toBe('match');
    expect(compareDerivedValue(24, '25', 'integer')).toBe('mismatch');
    expect(compareDerivedValue(1.24, '1.2', 'float')).toBe('match');
    expect(compareDerivedValue(1.24, '1.20', 'float')).toBe('mismatch');
    expect(compareDerivedValue(1.205, '1.20', 'float')).toBe('match');
    expect(compareDerivedValue(1, '<1', 'float')).toBe('not_numeric');
    expect(compareDerivedValue(Infinity, '1', 'float')).toBe('mismatch');
    expect(compareDerivedValue(1e16, '1', 'float')).toBe('mismatch');
  });
});
