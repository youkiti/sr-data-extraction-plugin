import { preDiscussionDecisions, type PreDiscussionInput } from '../../../../src/features/adjudication/preDiscussion';
import { deriveCellStates, cellKeyOf } from '../../../../src/features/verification/cellState';
import { decision, field, outcomeEvidence } from '../review/reviewSetFixtures';

const a = decision().annotator;
const b = 'b';
const input: PreDiscussionInput = {
  fields: [field()], studyDecisions: [], armStructureOf: () => null, evidence: [], outcomeList: null,
};

test('完了前の取り消しと再入力を反映し、同時刻はシート順で復元する', () => {
  const rows = [
    decision({ annotator: b, decidedAt: 't3' }),
    decision({ action: 'undo' }),
    decision({ value: '誤り', decidedAt: 't1' }),
    decision({ action: 'undo', decidedAt: 't1' }),
    decision({ action: 'flag_consult', decidedAt: 't1' }),
    decision({ value: '訂正', decidedAt: 't2' }),
    decision({ value: '同時刻', decidedAt: 't3' }),
    decision({ action: 'undo', decidedAt: 't4' }),
  ];
  const result = preDiscussionDecisions({ ...input, studyDecisions: rows }, [a, b]);
  expect(result?.completedAt).toBe('t3');
  expect(result?.byAnnotator.get(a)?.map((row) => row.action)).toEqual(['undo', 'accept', 'undo', 'accept', 'accept']);
  expect(deriveCellStates(result!.byAnnotator.get(a)!).get(cellKeyOf('f1', '-'))?.value).toBe('同時刻');
});

test('項目追加で完了が遅れても、初回裁定時に判定済みの値は固定し未検証だけ補う', () => {
  const judge = decision({ annotator: 'consensus', annotatorType: 'consensus', decidedAt: 't2' });
  const rows = [
    { ...judge, action: 'flag_consult' as const, decidedAt: 't0' },
    decision({ decidedAt: 't1' }), decision({ annotator: b, decidedAt: 't1', value: '米国' }),
    decision({ fieldId: 'new' }), decision({ fieldId: 'new', action: 'undo', decidedAt: 't1' }),
    judge, decision({ decidedAt: 't3', value: '米国' }), { ...judge, decidedAt: 't4' },
    decision({ fieldId: 'new', decidedAt: 't5' }), decision({ fieldId: 'new', annotator: b, decidedAt: 't6' }),
  ];
  const result = preDiscussionDecisions({ ...input, studyDecisions: rows,
    fields: [field(), field({ fieldId: 'new', fieldName: '追加' })] }, [a, b]);
  expect(result?.completedAt).toBe('t6');
  expect(result?.byAnnotator.get(a)?.map((row) => row.decidedAt)).toEqual(['t0', 't1', 't1', 't5']);
});

test('一度も同時に完了していない場合とセルがない場合は対象外', () => {
  expect(preDiscussionDecisions({ ...input, fields: [] }, [a])).toBeNull();
  expect(preDiscussionDecisions({ ...input, studyDecisions: [
    decision(), decision({ action: 'undo' }), decision({ annotator: b }),
  ] }, [a, b])).toBeNull();
});

test('独立入力では AI 由来のセルを要求せず、インスタンス宣言を残す', () => {
  const own = decision({ annotatorType: 'human_independent' });
  const source = { ...input, fields: [field(), field({ fieldId: 'f-out', entityLevel: 'outcome_result' })],
    evidence: [outcomeEvidence()], studyDecisions: [own] };
  expect(preDiscussionDecisions(source, [a])?.completedAt).toBe('t0');
  expect(preDiscussionDecisions({ ...source, studyDecisions: [decision()] }, [a])).toBeNull();
  const declaration = { ...own, fieldId: '__entity_instance__', entityKey: 'outcome:x|arm:1' };
  const studyDecisions = [own, declaration, { ...declaration, fieldId: 'f-out' }];
  expect(preDiscussionDecisions({ ...source, studyDecisions }, [a])?.byAnnotator.get(a)).toEqual(studyDecisions);
});

test('片方の完了待ちに行った訂正を採用し、完了後の訂正と裁定は採用しない', () => {
  const rows = [
    decision({ value: '誤り' }), decision({ action: 'undo', decidedAt: 't1' }),
    decision({ value: '訂正', decidedAt: 't2' }), decision({ annotator: b, decidedAt: 't3' }),
    decision({ value: '相談後', decidedAt: 't4' }),
    decision({ annotator: 'consensus', annotatorType: 'consensus', decidedAt: 't5' }),
  ];
  const result = preDiscussionDecisions({ ...input, studyDecisions: rows }, [a, b]);
  expect(result?.byAnnotator.get(a)?.at(-1)?.value).toBe('訂正');
  expect(result?.completedAt).toBe('t3');
});

test('裁定後に既存項目の唯一の判定を取り消しても、追加項目がそろえば完了する', () => {
  const first = decision();
  const added = decision({ fieldId: 'new', decidedAt: 't3' });
  const result = preDiscussionDecisions({
    ...input, fields: [field(), field({ fieldId: 'new', fieldName: '追加' })],
    studyDecisions: [
      first, decision({ annotator: b, value: '米国' }),
      decision({ annotator: 'consensus', annotatorType: 'consensus', decidedAt: 't1' }),
      decision({ action: 'undo', decidedAt: 't2' }),
      added, { ...added, annotator: b, decidedAt: 't4' },
    ],
  }, [a, b]);
  expect(result?.completedAt).toBe('t4');
  expect(result?.byAnnotator.get(a)).toEqual([first, added]);
});
