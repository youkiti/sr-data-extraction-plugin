import { comparePair, openingCounts, studyInput, collectAgreementStudies, type AgreementMaterials } from '../../../../src/features/adjudication/agreementStudies';
import { decision, field, outcomeEvidence, reviewSet, study } from '../review/reviewSetFixtures';

function materials(ids: string[]): AgreementMaterials {
  return {
    studies: ids.map((studyId) => study({ studyId })),
    documents: ids.map((studyId) => ({
      documentId: studyId, studyId, documentRole: 'article', driveFileId: 'pdf', sourceFileId: null,
      filename: 'a.pdf', note: null, pmid: null, doi: null, textRef: null, textStatus: 'ok',
      pageCount: 1, charCount: 1, importedBy: 'a', importedAt: 't0',
      excluded: studyId.startsWith('x'), exclusionReason: null, exclusionNote: null, excludedAt: null,
    })),
    sets: [], fields: [field()], armRows: [], evidenceByStudy: new Map(), outcomeList: null,
    decisions: ids.flatMap((studyId) => ['a', 'b', 'c'].map((annotator) => decision({ studyId, annotator }))),
  };
}

test('除外を先に判別し、担当外・較正・選択待ち・未完了を別々に数える', () => {
  const source = materials(['s1', 'x1', 'cal', 'x2', 'many', 'started']);
  const result = collectAgreementStudies({ ...source, sets: [
    reviewSet({ studyIds: ['s1', 'x1', 'started'], reviewerEmails: ['a', 'b'] }),
    reviewSet({ setId: 'calibration', studyIds: ['cal', 'x2'] }),
  ], decisions: [
    ...source.decisions.filter((row) => row.studyId !== 'started' || row.annotator === 'a'),
    decision({ studyId: 'started', annotator: 'b', action: 'flag_consult' }),
    decision({ annotator: 'c', annotatorType: 'human_independent' }),
    decision({ annotator: 'c', action: 'flag_consult' }),
  ] });
  expect(result).toMatchObject({ outsideCount: 2, incompleteCount: 1, selectableCount: 1, calibrationCount: 1 });
  expect(result.pairs.map((pair) => pair.studyId)).toEqual(['s1']);
  expect(result.excludedStudies.map((item) => item.studyId)).toEqual(['x1', 'x2']);
});

test('保存した群対応は両時点の突き合わせにだけ適用し、報告なしと取り消しも復元する', () => {
  const source = materials(['s1']);
  const a = decision({ annotator: 'a', entityKey: 'arm:1', value: 'NR', action: 'not_reported' });
  const b = { ...a, annotator: 'b', entityKey: 'arm:2' };
  const judge = { ...a, annotator: 'consensus', annotatorType: 'consensus' as const, decidedAt: 't1' };
  const [pair] = collectAgreementStudies({ ...source, fields: [field({ entityLevel: 'arm' })],
    decisions: [a, b, { ...a, fieldId: '__entity_instance__' }, judge,
      { ...judge, action: 'undo', decidedAt: 't2' }, { ...b, action: 'edit', value: '20', decidedAt: 't2' }],
    armRows: [{ studyId: 's1', version: 1, armKey: 'arm:1', armName: '群', annotator: 'consensus',
      annotatorType: 'consensus', confirmedAt: 't1', note: 'arm_mapping:{"arm:2":"arm:1"}' }],
  }).pairs;
  expect(pair?.before).toMatchObject([{ entityKey: 'arm:1', matches: true, valueB: 'NR' }]);
  expect(pair?.current).toMatchObject([{ entityKey: 'arm:1', matches: false, valueB: '20' }]);
  expect(pair?.beforeDecisions.get('b')).toEqual([b]);
  expect(pair?.consensus.size).toBe(0);
});

test('保存した対応先と同名の群を退避し、別の群の取り消しから守る', () => {
  const a = decision({ annotator: 'a', entityKey: 'arm:1', value: '10' });
  const mapped = { ...a, annotator: 'b', entityKey: 'arm:2' };
  const other = { ...a, annotator: 'b', value: '20' };
  const [pair] = collectAgreementStudies({
    ...materials(['s1']), fields: [field({ entityLevel: 'arm' })],
    decisions: [a, mapped, other, { ...mapped, action: 'undo', decidedAt: 't1' }],
    evidenceByStudy: new Map([['s1', { evidence: [{ ...outcomeEvidence(), entityKey: 'outcome:death|arm:3' }] }]]),
    armRows: [{ studyId: 's1', version: 1, armKey: 'arm:1', armName: '群', annotator: 'consensus',
      annotatorType: 'consensus', confirmedAt: 't1', note: 'arm_mapping:{"arm:2":"arm:1"}' }],
  }).pairs;
  expect(pair?.before).toMatchObject([
    { entityKey: 'arm:1', valueB: '10', matches: true }, { entityKey: 'arm:4', valueB: '20' },
  ]);
  expect(pair?.current).toMatchObject([
    { entityKey: 'arm:1', valueB: null }, { entityKey: 'arm:4', valueB: '20' },
  ]);
});

test('途中で開く前の見積もりは群を対応づけず、比較時は対応後の棄却も判定済みにする', () => {
  const a = decision({ annotator: 'a', entityKey: 'arm:1', action: 'reject', value: null });
  const b = { ...a, annotator: 'b', entityKey: 'arm:2' };
  const source = { ...materials(['s1']), fields: [field({ entityLevel: 'arm' }),
    field({ entityLevel: 'arm', fieldName: 'second', fieldId: 'f2' })],
    decisions: [a, b, { ...a, fieldId: 'f2', value: '10', action: 'edit' as const, decidedAt: 't2' }] };
  const input = { ...studyInput(source, 's1'), openedAt: 't1' };
  expect(openingCounts(study(), input, 'a', 'b', 't1')).toEqual({ usable: 0, rest: 4 });
  expect(openingCounts(study(), { ...input, fields: [] }, 'a', 'b', 't1')).toEqual({ usable: 0, rest: 0 });
  const pair = comparePair(study(), input, 'a', 'b',
    { annotatorA: 'a', annotatorB: 'b', remap: new Map([['arm:2', 'arm:1']]) });
  expect(pair).toMatchObject({ opened: true, afterOpening: 1, before: [{ bothEmpty: true, entityKey: 'arm:1' }] });
});

test('指定した時刻で両者の判定が残るセルを数える', () => {
  const input = studyInput({ ...materials(['s1']), decisions: [decision({ annotator: 'a' }),
    decision({ annotator: 'b', decidedAt: 't1' }), decision({ annotator: 'b', action: 'undo', decidedAt: 't2' })] }, 's1');
  expect(openingCounts(study(), input, 'a', 'b', 't1')).toEqual({ usable: 1, rest: 0 });
  expect(openingCounts(study(), input, 'a', 'b', 't2')).toEqual({ usable: 0, rest: 1 });
});
