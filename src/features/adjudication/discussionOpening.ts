// 旧版でも読めるよう、要相談の印と予約項目で相談開始を記録する。
import type { Decision } from '../../domain/decision';
import { STUDY_ENTITY_KEY } from '../../utils/entityKey';

const DISCUSSION_OPENED_FIELD_ID = '__discussion_opened__';

export function isDiscussionOpening(row: Decision): boolean {
  return row.fieldId === DISCUSSION_OPENED_FIELD_ID;
}

export function buildDiscussionOpening(input: {
  studyId: string;
  openedAt: string;
  decidedAt: string;
  decidedBy: string;
  schemaVersion: number;
}): Decision {
  const { openedAt, ...record } = input;
  return {
    ...record, fieldId: DISCUSSION_OPENED_FIELD_ID, entityKey: STUDY_ENTITY_KEY,
    annotator: 'consensus', annotatorType: 'consensus', action: 'flag_consult',
    value: new Date(openedAt).toISOString(), note: 'discussion_opened',
  };
}

export function discussionOpenedAt(rows: readonly Decision[]): string | null {
  let first = Infinity;
  for (const row of rows) {
    if (!isDiscussionOpening(row) || row.value === null) continue;
    const time = Date.parse(row.value);
    if (time < first) first = time;
  }
  return first === Infinity ? null : new Date(first).toISOString();
}
