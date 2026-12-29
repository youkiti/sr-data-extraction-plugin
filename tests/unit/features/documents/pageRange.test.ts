import { pageRangeNote, parsePageRange, readPageRangeNote } from '../../../../src/features/documents/pageRange';

test('全角・別表記・空白を受け、重複や隣接範囲をまとめて昇順にする', () => {
  expect(parsePageRange('８－１０， 1–2、５, ８~９, 1〜1, ９ー１０, 11', 21)).toEqual({
    total: 21, count: 7, label: '1-2,5,8-11', includePages: [[0, 1], 4, [7, 10]],
  });
  expect(parsePageRange('5', 21)).toMatchObject({ count: 1, includePages: [4] });
  expect(parsePageRange('3-21,1-4', 21)).toMatchObject({ count: 21 });
});

test.each(['', '  ', '1-', '2.5', 'a', '1,,3', ',5', '5,'])('書式の誤り %s', (value) => {
  expect(parsePageRange(value, 21)).toBe('format');
});

test.each(['0', '22', '1-22', '3-1'])('範囲の誤り %s', (value) => {
  expect(parsePageRange(value, 21)).toBe('bounds');
});

test('ページ指定を記録し、通常のメモや壊れた値は除外する', () => {
  const range = parsePageRange('5,1-2', 21);
  if (typeof range === 'string') throw new Error(range);
  expect(pageRangeNote(range)).toBe('pdf_pages=1-2,5/21');
  expect(readPageRangeNote(pageRangeNote(range))).toEqual(range);
  expect(readPageRangeNote(null)).toBeNull();
  expect(readPageRangeNote('メモ')).toBeNull();
  expect(readPageRangeNote('pdf_pages=9/8')).toBeNull();
});
