import { parseCsv } from '../../../../../src/features/export/parseCsv';
import {
  buildDataDictionaryCsv,
  DATA_DICTIONARY_HEADER,
} from '../../../../../src/features/export/rset/buildDataDictionaryCsv';
import { makeField } from './testHelpers';

describe('buildDataDictionaryCsv', () => {
  test('項目が無ければヘッダーのみ', () => {
    const result = buildDataDictionaryCsv([]);
    expect(result.csv).toBe(`${DATA_DICTIONARY_HEADER.join(',')}\r\n`);
    expect(result.rowCount).toBe(0);
  });

  test('field_index 順に並び、null 許容列は空文字へ正規化する', () => {
    const fields = [
      makeField({
        fieldId: 'f-2',
        fieldIndex: 2,
        fieldName: 'country',
        unit: null,
        allowedValues: null,
        example: null,
      }),
      makeField({
        fieldId: 'f-1',
        fieldIndex: 1,
        fieldName: 'sample_size_total',
        unit: 'people',
        allowedValues: 'a|b',
        example: '120',
        required: false,
      }),
    ];
    const result = buildDataDictionaryCsv(fields);
    expect(result.rowCount).toBe(2);
    const records = parseCsv(result.csv);
    expect(records[1]).toEqual([
      'f-1',
      'sample_size_total',
      'フィールド 1',
      'methods',
      'study',
      'text',
      'people',
      'a|b',
      'false',
      '抽出指示',
      '',
      '',
      '',
      '',
      '120',
      '1',
      'false',
      '',
    ]);
    expect(records[2]).toEqual([
      'f-2',
      'country',
      'フィールド 1',
      'methods',
      'study',
      'text',
      '',
      '',
      'true',
      '抽出指示',
      '',
      '',
      '',
      '',
      '',
      '1',
      'false',
      '',
    ]);
  });
});

test('最大引用件数をデータ辞書へ出力する', () => {
  const records = parseCsv(buildDataDictionaryCsv([makeField({ maxQuotes: 12 })]).csv);
  expect(records[1]?.[DATA_DICTIONARY_HEADER.indexOf('max_quotes')]).toBe('12');
});

test.each([undefined, false, true])('計算許可 %p をデータ辞書へ出力する', (allowDerivation) => {
  const records = parseCsv(buildDataDictionaryCsv([makeField({ allowDerivation })]).csv);
  expect(records[1]?.[DATA_DICTIONARY_HEADER.indexOf('allow_derivation')]).toBe(String(allowDerivation === true));
});


test('複数選択の設定をデータ辞書に出力する', () => {
  const records = parseCsv(buildDataDictionaryCsv([makeField({
    multiSelect: { exclusiveValues: ['NA', 'unclear'], freeTextValues: ['Other'] },
  })]).csv);
  expect(records[1]?.slice(DATA_DICTIONARY_HEADER.indexOf('multi_select'), DATA_DICTIONARY_HEADER.indexOf('multi_select') + 3))
    .toEqual(['TRUE', 'NA|unclear', 'Other']);
});

test('データ辞書には項目名由来を含めず明示した役割だけを出力する', () => {
  const records = parseCsv(buildDataDictionaryCsv([
    makeField({ fieldIndex: 1, fieldName: 'outcome_n', dataType: 'integer' }),
    makeField({ fieldIndex: 2, dataType: 'integer', consistencyRole: { role: 'total', group: 1 } }),
  ]).csv);
  expect(records[0]?.slice(-2)).toEqual(['allow_derivation', 'consistency_role']);
  expect(records.slice(1).map((row) => row.at(-1))).toEqual(['', 'total:1']);
});
