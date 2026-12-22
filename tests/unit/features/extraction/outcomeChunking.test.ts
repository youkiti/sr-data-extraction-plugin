import {
  expectedOutcomeCells, resolveOutcomesPerRequest, suggestOutcomeChunkingCells,
  resolveOutcomeChunking, resolveOutcomeChunkingFromSchemaState, toEditorOutcomesPerRequest,
} from '../../../../src/features/extraction/outcomeChunking';
import type { SchemaField } from '../../../../src/domain/schemaField';
import type { SchemaOutcome } from '../../../../src/domain/schemaOutcome';
import type { SchemaVersion } from '../../../../src/domain/schemaVersion';

const outcomes = [{ outcomeIndex: 2, outcomeId: 'b' }, { outcomeIndex: 1, outcomeId: 'a' }];

test('一覧を変更せずに表示順の id を返す', () => {
  expect(resolveOutcomeChunking({ outcomesPerRequest: 2 }, outcomes)).toEqual({
    outcomesPerRequest: 2, outcomeIds: ['a', 'b'],
  });
  expect(outcomes[0]?.outcomeId).toBe('b');
});

test.each([null, undefined, 0, -1, 1.5])('無効な設定 %p はオフ', (outcomesPerRequest) => {
  expect(resolveOutcomeChunking({ outcomesPerRequest }, outcomes)).toBeNull();
});

test('版、対象項目、一覧がない場合はオフ', () => {
  expect(resolveOutcomeChunking(undefined, outcomes)).toBeNull();
  expect(resolveOutcomeChunking({ outcomesPerRequest: 1 }, [])).toBeNull();
  const schema = { versions: [{ schemaVersion: 1, outcomesPerRequest: 2 } as SchemaVersion], currentOutcomes: null };
  expect(resolveOutcomeChunkingFromSchemaState(schema, null)).toBeNull();
  expect(resolveOutcomeChunkingFromSchemaState(schema, [])).toBeNull();
});

test.each([null, undefined, 1, 2, 5, 'auto'] as const)('編集用の設定では %p をオフか自動にそろえる', (size) => {
  expect(toEditorOutcomesPerRequest(size)).toBe(size == null ? null : 'auto');
});

test.each([
  [1, 21, 42, null], [1, 22, 44, 6], [2, 6, 24, null], [2, 10, 40, null], [2, 11, 44, 3],
  [3, 7, 42, null], [4, 6, 48, 1], [11, 2, 44, 1], [22, 1, 44, null], [0, 22, 0, null],
] as const)('結果項目 %i、一覧 %i 件で %i 欄なら自動設定は %p', (fields, count, cells, size) => {
  const outcomeIds = Array.from({ length: count }, (_, i) => String(i));
  expect(expectedOutcomeCells(fields, count)).toBe(cells);
  expect(resolveOutcomesPerRequest({ outcomesPerRequest: 'auto', outcomeIds }, fields)).toBe(size);
});

test.each([
  [1, 22, 44], [1, 21, null], [22, 1, null],
] as const)('オフの版で結果項目 %i、一覧 %i 件なら小分けの勧めは %p', (fieldCount, count, cells) => {
  const versions = [{ schemaVersion: 1, outcomesPerRequest: null } as SchemaVersion];
  const fields = Array.from({ length: fieldCount }, (_, i) => ({
    schemaVersion: 1, fieldId: String(i), entityLevel: 'outcome_result',
  } as SchemaField));
  const currentOutcomes = Array.from({ length: count }, (_, i) => ({ outcomeId: String(i) } as SchemaOutcome));
  expect(suggestOutcomeChunkingCells({ versions, currentOutcomes }, fields)).toBe(cells);
});

test('対象の版を特定できない場合は勧めない', () => {
  expect(suggestOutcomeChunkingCells({ versions: null, currentOutcomes: null }, null)).toBeNull();
});
