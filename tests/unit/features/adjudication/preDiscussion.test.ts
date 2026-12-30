import { isStudyRevealed, preDiscussionDecisions, type PreDiscussionInput } from '../../../../src/features/adjudication/preDiscussion';
import { deriveCellStates, cellKeyOf } from '../../../../src/features/verification/cellState';
import { decision, field, outcomeEvidence } from '../review/reviewSetFixtures';

const a = decision().annotator;
const b = 'b';
const input: PreDiscussionInput = {
  openedAt: null, fields: [field()], studyDecisions: [], armStructureOf: () => null, evidence: [], outcomeList: null,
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
  expect(result?.asOf).toBe('t3');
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
  expect(result?.asOf).toBe('t6');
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
  expect(preDiscussionDecisions(source, [a])?.asOf).toBe('t0');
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
  expect(result?.asOf).toBe('t3');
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
  expect(result?.asOf).toBe('t4');
  expect(result?.byAnnotator.get(a)).toEqual([first, added]);
});

test('相談と同時刻の訂正をすべて含み、完了が先か同時なら完了時点で固定する', () => {
  const studyDecisions = [decision(), decision({ decidedAt: 't1' }), decision({ decidedAt: 't1', value: '訂正' }),
    decision({ annotator: b, decidedAt: 't2' }), decision({ decidedAt: 't3' })];
  const at = (openedAt: string) => preDiscussionDecisions({ ...input, studyDecisions, openedAt }, [a, b]);
  expect(at('t1')).toMatchObject({ asOf: 't1', openedEarly: true });
  expect(at('t1')?.byAnnotator.get(a)).toEqual(studyDecisions.slice(0, 3));
  expect(at('t1')?.byAnnotator.get(b)).toEqual([]);
  expect(at('t2')).toMatchObject({ asOf: 't2', openedEarly: false });
  expect(at('t3')).toEqual(preDiscussionDecisions({ ...input, studyDecisions }, [a, b]));
  expect(preDiscussionDecisions({ ...input, fields: [], openedAt: 't1' }, [a, b])).toBeNull();
});

test('相談開始前は担当ペアか、実際に判定した全員の完了を待つ', () => {
  const one = { ...input, studyDecisions: [decision(), decision({ annotator: b, action: 'flag_consult' }),
    decision({ annotator: 'c', fieldId: '__entity_instance__' }), decision({ annotatorType: 'consensus' })] };
  expect(isStudyRevealed(one, null)).toBe(false);
  expect(isStudyRevealed({ ...one, openedAt: 't1' }, null)).toBe(true);
  const two = { ...one, studyDecisions: [...one.studyDecisions, decision({ annotator: b })] };
  expect(isStudyRevealed(two, null)).toBe(true);
  const third = decision({ annotator: 'c', annotatorType: 'human_independent', fieldId: 'other' });
  const three = { ...two, studyDecisions: [...two.studyDecisions, third] };
  expect(isStudyRevealed(three, null)).toBe(false);
  expect(isStudyRevealed(three, [a, b])).toBe(true);
  expect(isStudyRevealed(three, [a, 'c'])).toBe(false);
  expect(isStudyRevealed({ ...three, studyDecisions: [...three.studyDecisions, { ...third, fieldId: 'f1' }] }, null)).toBe(true);
});
