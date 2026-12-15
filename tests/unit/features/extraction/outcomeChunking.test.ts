import {
  resolveOutcomeChunking, resolveOutcomeChunkingFromSchemaState,
} from '../../../../src/features/extraction/outcomeChunking';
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
