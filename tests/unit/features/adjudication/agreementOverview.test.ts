import type { Decision } from '../../../../src/domain/decision';
import { buildAgreementReport } from '../../../../src/features/adjudication/agreement';
import { buildDiscussionOpening } from '../../../../src/features/adjudication/discussionOpening';
import { buildAgreementOverview } from '../../../../src/features/adjudication/agreementOverview';
import { collectAgreementStudies, type AgreementMaterials } from '../../../../src/features/adjudication/agreementStudies';
import { decision, field, outcomeEvidence, reviewSet, study } from '../review/reviewSetFixtures';

function source(fields: string[], decisions: Decision[], ids = ['s1']): AgreementMaterials {
  return {
    studies: ids.map((studyId) => study({ studyId })),
    documents: ids.map((studyId) => ({
      documentId: studyId, studyId, documentRole: 'article', driveFileId: 'pdf', sourceFileId: null,
      filename: 'a.pdf', note: null, pmid: null, doi: null, textRef: null, textStatus: 'ok',
      pageCount: 1, charCount: 1, importedBy: 'a', importedAt: 't0',
      excluded: studyId === 'excluded', exclusionReason: null, exclusionNote: null, excludedAt: null,
    })),
    sets: [], fields: fields.map((fieldId) => field({ fieldId, fieldName: fieldId })),
    armRows: [], outcomeList: null, decisions,
    evidenceByStudy: new Map(ids.map((id) => [id, { evidence: fields.map((fieldId) => ({
      ...outcomeEvidence(), studyId: id, entityKey: '-', fieldId, value: 'X', notReported: fieldId === 'nr',
    })) }])),
  };
}

function vote(annotator: string, fieldId: string, value: string | null, patch: Partial<Decision> = {}) {
  return decision({ annotator, fieldId, value,
    annotatorType: annotator === 'consensus' ? 'consensus' : 'human_with_ai', ...patch });
}
const overview = (input: AgreementMaterials) => buildAgreementOverview(input, new Map(), 'a');
function report(input: AgreementMaterials) {
  return buildAgreementReport(input.fields, collectAgreementStudies(input).pairs.map((pair) => ({
    ...pair, cells: pair.before,
  })));
}

test('相談後の訂正で一致率・κ・不一致一覧・無修正承認は動かず、全体のκはカードと同じ', () => {
  const initial = source(['f'], [
    vote('a', 'f', 'X'), vote('b', 'f', 'Y', { action: 'edit' }),
    vote('a', 'f', 'Y', { studyId: 's2' }), vote('b', 'f', 'Y', { studyId: 's2' }),
  ], ['s1', 's2']);
  const changed = { ...initial, decisions: [...initial.decisions, vote('a', 'f', 'Y', { decidedAt: 't1', action: 'edit' })] };
  const card = report(changed);
  expect(card).toEqual(report(initial));
  expect(card.disagreements).toMatchObject([{ valueA: 'X', valueB: 'Y' }]);
  expect(card.overall).toMatchObject({ agreementRate: 0.5, kappa: 0 });
  const result = overview(changed);
  expect(result.withAiStudyCount).toBe(2);
  expect(result.totals.humanBefore?.kappa).toBe(card.overall.kappa);
  expect(result.totals.aiBefore).toEqual(overview(initial).totals.aiBefore);
  expect(result.totals.aiBefore).toMatchObject({ accept: 3, decided: 4, ownAccept: 2, ownDecided: 2 });
  expect(result.totals.humanAfter).toMatchObject({ same: 1, corrected: 1 });
  expect(result.totals.aiAfter).toMatchObject({ different: 2, compared: 2 });
});

test('完了後の片側 undo は未解消、両側 undo は元の一致・訂正に分ける', () => {
  const ids = ['one', 'both', 'same'];
  const rows = ids.flatMap((id) => [vote('a', id, 'X'), vote('b', id, id === 'both' ? 'Y' : 'X')]);
  for (const id of ids) {
    for (const who of id === 'one' ? ['a'] : ['a', 'b']) {
      rows.push(vote(who, id, null, { decidedAt: 't1', action: 'undo' }));
    }
  }
  const result = overview(source(ids, rows));
  expect(result.rows).toHaveLength(1);
  expect(result.incompleteCount).toBe(0);
  expect(result.totals.humanAfter).toEqual({
    same: 1, corrected: 1, adjudicated: 0, unresolved: 1, opened: 0, later: 0, differed: 1, differedResolved: 1,
  });
  expect(result.totals.aiAfter).toMatchObject({ unresolved: 1, compared: 0 });
});

test('片側入力・訂正・裁定・後からの入力を重複なく分類し、裁定値を優先する', () => {
  const values: [string, string | null, string | null][] = [
    ['same', 'X', 'X'], ['fixed', 'X', 'Y'], ['third', 'X', 'Y'], ['one', null, 'Y'],
    ['later', null, null], ['empty', null, null], ['open', 'X', 'Y'], ['blank', 'X', 'Y'],
  ];
  const rows = values.flatMap(([id, a, b]) => [vote('a', id, a), vote('b', id, b)]);
  const later = { decidedAt: 't1' };
  rows.push(vote('b', 'fixed', 'X', later), vote('consensus', 'fixed', ' X ', later),
    vote('b', 'third', 'X', later), vote('consensus', 'third', 'NR', later),
    vote('consensus', 'one', 'X', later), vote('consensus', 'later', 'X', later),
    vote('consensus', 'blank', '', later));
  const result = overview(source(values.map(([id]) => id), rows));
  expect(result.totals.humanBefore?.oneSided).toBe(1);
  const counts = result.totals.humanAfter!;
  expect(counts).toEqual({ same: 1, corrected: 1, adjudicated: 3, unresolved: 1, opened: 0, later: 1, differed: 5, differedResolved: 4 });
  expect(counts.same + counts.corrected + counts.adjudicated + counts.unresolved + counts.later).toBe(7);
  expect(result.totals.aiAfter).toEqual({ same: 4, different: 0, notReported: 1, compared: 5, unresolved: 1 });
});

test('本人の最新の有効判定が AI 付きのセルだけ数え、双方報告なしを承認に含める', () => {
  const input = source(['nr', 'edit', 'reject', 'none'], [
    vote('a', 'nr', 'NR', { action: 'not_reported' }),
    vote('a', 'edit', 'Y', { action: 'edit' }),
    vote('a', 'reject', 'Z', { action: 'reject' }),
    vote('a', 'none', 'NR', { action: 'not_reported' }),
    ...['nr', 'edit', 'reject', 'none'].map((id) => vote('b', id, 'NR', { annotatorType: 'human_independent' })),
    vote('consensus', 'edit', 'X', { decidedAt: 't1' }),
  ]);
  expect(overview(input).totals.aiBefore).toEqual({
    accept: 1, edit: 1, reject: 1, notReported: 1, decided: 4, ownAccept: 1, ownDecided: 4,
  });
  expect(overview(input).withAiStudyCount).toBe(0);
  expect(buildAgreementOverview(input, new Map([['run', 't1']]), 'a').totals.aiBefore.decided).toBe(0);
});

test('単独の完了・未完了・未着手を分け、全除外の判定者は人数に含めない', () => {
  const input = source(['a', 'b'], [
    vote('a', 'a', 'X'), vote('a', 'b', 'X'), vote('a', 'a', 'Y', { decidedAt: 't1' }),
    vote('consensus', 'b', 'NR', { decidedAt: 't2' }), vote('a', 'a', 'X', { studyId: 'started' }),
    vote('b', 'b', 'X', { studyId: 'excluded' }), vote('a', 'a', 'X', { studyId: 'excluded' }),
    vote('b', 'a', 'X', { action: 'flag_consult', studyId: 'idle' }),
  ], ['s1', 'started', 'idle', 'excluded']);
  const result = overview(input);
  expect(result).toMatchObject({ mode: 'single', incompleteCount: 1, excludedStudies: [{ studyId: 'excluded' }] });
  expect(result.rows).toMatchObject([{ studyId: 's1', humanBefore: null, humanAfter: null }]);
  expect(result.totals).toMatchObject({ aiBefore: { decided: 2, accept: 2 },
    aiAfter: { compared: 2, different: 1, notReported: 1 }, humanBefore: null, humanAfter: null });
  expect(overview({ ...input, sets: [reviewSet()] }).mode).toBe('pair');
  expect(overview(source(['a'], []))).toMatchObject({ mode: 'pair', rows: [] });
});

test('群が片側にだけあるとき、両者の取り消しで現在の一覧から消えた群も数える', () => {
  const input = source(['f'], ['a', 'b'].map((who) => vote(who, 'f', 'X', { entityKey: 'arm:' + (who === 'a' ? '1' : '2') })));
  const result = overview({ ...input, fields: [field({ fieldId: 'f', entityLevel: 'arm' })],
    evidenceByStudy: new Map(), decisions: [...input.decisions,
      ...input.decisions.map((row) => ({ ...row, action: 'undo' as const, decidedAt: 't1' }))] });
  expect(result.totals.humanBefore?.oneSided).toBe(2);
  expect(result.totals.humanAfter?.corrected).toBe(2);
});

test('単独で取り消したセルや廃止した項目の根拠は最終値との比較に入れない', () => {
  const input = source(['f', 'old'], [vote('a', 'f', 'X'), vote('a', 'f', null, { decidedAt: 't1', action: 'undo' })]);
  const result = overview({ ...input, fields: [field({ fieldId: 'f' })] });
  expect(result.totals.aiBefore.accept).toBe(1);
  expect(result.totals.aiAfter.compared).toBe(0);
});

test('較正と全除外の研究はペアの合算にも入らない', () => {
  const ids = ['s1', 'cal', 'excluded'];
  const input = source(['f'], ids.flatMap((studyId) =>
    ['a', 'b'].map((who) => vote(who, 'f', 'X', { studyId }))), ids);
  const result = overview({ ...input, sets: [reviewSet({ studyIds: ['cal'], setId: 'calibration' })] });
  expect(result.calibrationCount).toBe(1);
  expect(result.rows.map((row) => row.studyId)).toEqual(['s1']);
  expect(result.totals).toMatchObject({ aiBefore: { decided: 2 }, aiAfter: { compared: 1 },
    humanBefore: { pairCount: 1 }, humanAfter: { same: 1 } });
});

test('群の裁定後に両者が判定を取り消しても裁定値を AI と比べる', () => {
  const entityKey = 'arm:1';
  const rows = [vote('a', 'f', 'X', { entityKey }), vote('b', 'f', 'Y', { entityKey })];
  const result = overview({
    ...source(['f'], rows),
    fields: [field({ fieldId: 'f', entityLevel: 'arm' })],
    evidenceByStudy: new Map([['s1', { evidence: [{ ...outcomeEvidence(), fieldId: 'f', entityKey, value: 'Y' }] }]]),
    decisions: [...rows, vote('consensus', 'f', 'Y', { entityKey, decidedAt: 't1' }),
      ...rows.map((row) => ({ ...row, action: 'undo' as const, decidedAt: 't2' }))],
  });
  expect(result.totals.aiAfter).toMatchObject({ compared: 1, same: 1, unresolved: 0 });
});

test('途中で開いた時点で片側だけの判定は AI 比較だけに残し、以後の訂正は除外数に足さない', () => {
  const openedAt = '2026-12-30T01:00:00.000Z';
  const later = { decidedAt: '2026-12-30T02:00:00.000Z' };
  const opening = buildDiscussionOpening({ studyId: 's1', decidedBy: 'judge', schemaVersion: 1,
    openedAt, decidedAt: later.decidedAt });
  const fields = ['both', 'one', 'neither', 'judge', 'empty'];
  const initial = [opening, vote('a', 'both', 'X', { decidedAt: openedAt }),
    vote('b', 'both', 'Y', { decidedAt: openedAt }), vote('a', 'one', 'X', { decidedAt: openedAt })];
  const current = [...initial, vote('a', 'both', 'Y', later), vote('b', 'one', 'X', later),
    vote('a', 'neither', 'X', later), vote('b', 'neither', 'Z', later),
    vote('consensus', 'judge', 'X', later)];
  const result = overview(source(fields, current));
  expect(result.openedStudies).toEqual([{ studyId: 's1', studyLabel: '研究1' }]);
  expect(result.rows[0]).toMatchObject({ opened: true, excludedAfterOpening: { aiHuman: 3, humanHuman: 3 } });
  expect(result.totals).toMatchObject({
    aiBefore: { decided: 3, ownDecided: 2 }, humanBefore: { pairCount: 1, agreementCount: 0, oneSided: 0 },
    humanAfter: { opened: 2, corrected: 1, later: 0, unresolved: 1 },
    excludedAfterOpening: { aiHuman: 3, humanHuman: 3 },
  });
  const card = report(source(fields, current));
  expect(card).toMatchObject({ openedStudyCount: 1, afterOpeningCount: 3,
    disagreements: [{ fieldId: 'both', valueA: 'X', valueB: 'Y' }] });
  const finished = source(fields, [...current, vote('consensus', 'neither', 'Z', later),
    ...['judge', 'empty'].flatMap((id) => ['a', 'b'].map((who) => vote(who, id, 'X', later)))]);
  expect(overview(finished).totals.aiBefore).toEqual(result.totals.aiBefore);
  expect(report(finished).overall).toEqual(card.overall);
  expect(overview(finished).totals.humanAfter).toMatchObject({ opened: 4, unresolved: 0 });
  const single = overview(source(fields, [opening, vote('a', 'one', 'X', later)]));
  expect(single).toMatchObject({ mode: 'single', incompleteCount: 1, openedStudies: [], rows: [],
    totals: { excludedAfterOpening: { aiHuman: 0, humanHuman: 0 } } });
});

test('開いた時点で両者が棄却済みのセルに値が付いたら、後から足したセルに数える', () => {
  const openedAt = '2026-12-30T01:00:00.000Z';
  const opening = buildDiscussionOpening({ studyId: 's1', decidedBy: 'judge', schemaVersion: 1,
    openedAt, decidedAt: openedAt });
  const result = overview(source(['rejected', 'waiting'], [opening,
    ...['a', 'b'].flatMap((who) => [
      vote(who, 'rejected', null, { action: 'reject', decidedAt: openedAt }),
      vote(who, 'rejected', 'X', { decidedAt: '2026-12-30T02:00:00.000Z' }),
    ])]));
  expect(result.totals).toMatchObject({ humanAfter: { later: 1, opened: 0 },
    excludedAfterOpening: { aiHuman: 0, humanHuman: 0 } });
});

test('開いた時点の片側だけの判定はそのままなら除外数に入れず、その後の片側・両側・裁定をセルごとに数える', () => {
  const openedAt = '2026-12-30T01:00:00.000Z';
  const later = { decidedAt: '2026-12-30T02:00:00.000Z' };
  const opening = buildDiscussionOpening({ studyId: 's1', decidedBy: 'judge', schemaVersion: 1,
    openedAt, decidedAt: openedAt });
  const fields = ['untouched', 'one', 'both', 'judge'];
  const initial = [opening, vote('a', 'untouched', 'X', { decidedAt: openedAt }),
    vote('b', 'one', 'Y', { decidedAt: openedAt })];
  expect(report(source(fields, initial)).afterOpeningCount).toBe(0);
  const current = source(fields, [...initial, vote('b', 'one', 'Z', later),
    vote('a', 'both', 'X', later), vote('b', 'both', 'X', later), vote('consensus', 'judge', 'X', later)]);
  expect(report(current).afterOpeningCount).toBe(3);
  expect(overview(current).totals.excludedAfterOpening.humanHuman).toBe(3);
});
