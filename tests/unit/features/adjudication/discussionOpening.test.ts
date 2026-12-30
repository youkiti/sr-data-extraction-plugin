import { buildDiscussionOpening, discussionOpenedAt, isDiscussionOpening } from '../../../../src/features/adjudication/discussionOpening';
import { decision } from '../review/reviewSetFixtures';

const record = { studyId: 's1', decidedBy: 'judge', decidedAt: '2026-12-30T03:00:00.000Z', schemaVersion: 2 };
const row = buildDiscussionOpening({ ...record, openedAt: '2026-12-30T11:00:00+09:00' });

test('相談開始を予約項目に UTC で記録する', () => {
  expect(row).toEqual({ ...record, fieldId: '__discussion_opened__', entityKey: '-', annotator: 'consensus',
    annotatorType: 'consensus', action: 'flag_consult', value: '2026-12-30T02:00:00.000Z', note: 'discussion_opened' });
  expect(isDiscussionOpening(row)).toBe(true);
  expect(isDiscussionOpening(decision())).toBe(false);
});

test('壊れた時刻と通常の判定を無視し、最初の相談時刻を正準化する', () => {
  const invalid = [decision({ value: '2001-01-01' }), { ...row, value: null }, { ...row, value: '不明' }];
  expect(discussionOpenedAt(invalid)).toBeNull();
  expect(discussionOpenedAt([...invalid, row, { ...row, value: '2026-12-30T10:00:00+09:00' }, row]))
    .toBe('2026-12-30T01:00:00.000Z');
});
