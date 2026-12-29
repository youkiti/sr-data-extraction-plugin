import { pageFilename, parsePageRange, type PageRange } from '../../../../src/features/documents/pageRange';
import { originalPageRange, resolveRespecifiedPages } from '../../../../src/features/documents/respecifyPages';

test('残す指定と外す指定は同じページ範囲に正規化する', () => {
  const expected = parsePageRange('1-2,5', 6);
  expect(resolveRespecifiedPages('5, 1-2', 6, 'keep')).toEqual(expected);
  expect(resolveRespecifiedPages('3-4,6', 6, 'drop')).toEqual(expected);
  expect(resolveRespecifiedPages('1-6', 6, 'keep')).toBe('all');
  expect(resolveRespecifiedPages('1-6', 6, 'drop')).toBe('none');
  expect(resolveRespecifiedPages('', 6, 'keep')).toBe('format');
  expect(resolveRespecifiedPages('7', 6, 'drop')).toBe('bounds');
});

test('記録したページ数が一致する場合だけ原本のページ番号に戻す', () => {
  const kept = parsePageRange('1-2', 4) as PageRange;
  expect(originalPageRange(kept, { note: 'pdf_pages=3-6/21' })).toEqual(parsePageRange('3-4', 21));
  expect(originalPageRange(parsePageRange('2-3', 3) as PageRange, { note: 'pdf_pages=1-2,5/21' }))
    .toEqual(parsePageRange('2,5', 21));
  expect(originalPageRange(kept, { note: null })).toBe(kept);
  expect(originalPageRange(kept, { note: 'pdf_pages=1-3/21' })).toBe(kept);
});

test('直前の指定と完全に一致する接尾辞だけを差し替える', () => {
  const range = parsePageRange('1-2,5', 21) as PageRange;
  const name = 'a (p. 3-6).PDF';
  expect(pageFilename(name, range, 'pdf_pages=3-6/21')).toBe('a (p. 1-2, 5).PDF');
  expect(pageFilename(name, range, null)).toBe('a (p. 3-6) (p. 1-2, 5).PDF');
  expect(pageFilename(name, range, 'pdf_pages=2-6/21')).toBe('a (p. 3-6) (p. 1-2, 5).PDF');
  expect(pageFilename('a (p. 1-2, 5)', range, 'pdf_pages=1-2,5/21')).toBe('a (p. 1-2, 5)');
});
