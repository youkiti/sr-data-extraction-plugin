// studySelection（抽出の対象選択モデル）の単体テスト
import type { DocumentRecord } from '../../../../src/domain/document';
import type { StudyRecord } from '../../../../src/domain/study';
import {
  areAllUnextractedStudiesSelected,
  buildExtractionCandidates,
  buildStudySelection,
  documentsForStudies,
  effectiveStudyIds,
  selectableUnextractedStudyIds,
} from '../../../../src/features/documents/studySelection';

function makeDocument(overrides: Partial<DocumentRecord> & { documentId: string }): DocumentRecord {
  return {
    studyId: 's1',
    documentRole: 'article',
    driveFileId: 'drive-1',
    sourceFileId: 'src-1',
    filename: `${overrides.documentId}.pdf`,
    pmid: null,
    doi: null,
    textRef: 'ref',
    textStatus: 'ok',
    pageCount: 1,
    charCount: 100,
    importedAt: 't0',
    importedBy: 'me',
    note: null,
    excluded: false,
    exclusionReason: null,
    exclusionNote: null,
    excludedAt: null,
    ...overrides,
  };
}

function makeStudy(studyId: string): StudyRecord {
  return {
    studyId,
    reviewSet: null,
    studyLabel: `label-${studyId}`,
    registrationId: null,
    createdAt: 't0',
    createdBy: 'me',
    note: null,
  };
}

describe('buildStudySelection', () => {
  it('差し替え元と途中の文書だけを外し、通常の除外と解除済みの文書は残す', () => {
    const source = makeDocument({ documentId: 'a', excluded: true, exclusionNote: 'ページを指定し直したため' });
    const pending = makeDocument({
      documentId: 'b', excluded: true, exclusionNote: 'ページを指定し直す処理の途中（元の文書: a）',
    });
    const excluded = makeDocument({ documentId: 'c', excluded: true });
    const restored = { ...source, documentId: 'd', excluded: false };
    const resumed = { ...pending, documentId: 'e', excluded: false };
    const selection = buildStudySelection([makeStudy('s1'), makeStudy('s2')], [
      source, pending, excluded, restored, resumed, { ...pending, studyId: 's2', documentId: 'f' },
    ]);
    expect(selection).toHaveLength(1);
    expect(selection[0]?.documents).toEqual([excluded, restored, resumed]);
  });

  it('アクティブ study を作成順で返し、配下文書を role 固定順 → 取り込み順で並べる', () => {
    const documents = [
      makeDocument({ documentId: 'reg', studyId: 's1', documentRole: 'registration' }),
      makeDocument({ documentId: 'art', studyId: 's1', documentRole: 'article' }),
      makeDocument({ documentId: 'b', studyId: 's2', documentRole: 'article' }),
    ];
    const studies = [makeStudy('s1'), makeStudy('s2')];
    const selection = buildStudySelection(studies, documents);
    expect(selection.map((item) => item.study.studyId)).toEqual(['s1', 's2']);
    // s1 内は article → registration の順（role 固定順）
    expect(selection[0]?.documents.map((d) => d.documentId)).toEqual(['art', 'reg']);
    expect(selection[0]?.hasTextLayer).toBe(true);
  });

  it('参照 0 の study 行（非アクティブ）は除外する', () => {
    const documents = [makeDocument({ documentId: 'a', studyId: 's1' })];
    const studies = [makeStudy('s1'), makeStudy('s2-orphan')];
    const selection = buildStudySelection(studies, documents);
    expect(selection.map((item) => item.study.studyId)).toEqual(['s1']);
  });

  it('全文書が no_text_layer の study は hasTextLayer=false', () => {
    const documents = [
      makeDocument({ documentId: 'a', studyId: 's1', textStatus: 'no_text_layer' }),
      makeDocument({ documentId: 'b', studyId: 's1', textStatus: 'no_text_layer' }),
    ];
    const selection = buildStudySelection([makeStudy('s1')], documents);
    expect(selection[0]?.hasTextLayer).toBe(false);
  });

  it('1 件でもテキスト層があれば hasTextLayer=true', () => {
    const documents = [
      makeDocument({ documentId: 'a', studyId: 's1', textStatus: 'no_text_layer' }),
      makeDocument({ documentId: 'b', studyId: 's1', textStatus: 'ok' }),
    ];
    const selection = buildStudySelection([makeStudy('s1')], documents);
    expect(selection[0]?.hasTextLayer).toBe(true);
  });

  it('DOCUMENT_ROLE_ORDER に無いロールは末尾へ並べる（未知が先・防御的フォールバック）', () => {
    const documents = [
      makeDocument({
        documentId: 'weird',
        studyId: 's1',
        documentRole: 'unknown' as DocumentRecord['documentRole'],
      }),
      makeDocument({ documentId: 'art', studyId: 's1', documentRole: 'article' }),
    ];
    const selection = buildStudySelection([makeStudy('s1')], documents);
    expect(selection[0]?.documents.map((d) => d.documentId)).toEqual(['art', 'weird']);
  });

  it('未知ロールが複数あっても末尾へ取り込み順で並べる（比較の全方向を網羅）', () => {
    const documents = [
      makeDocument({ documentId: 'art', studyId: 's1', documentRole: 'article' }),
      makeDocument({
        documentId: 'wa',
        studyId: 's1',
        documentRole: 'weird-a' as DocumentRecord['documentRole'],
      }),
      makeDocument({
        documentId: 'wb',
        studyId: 's1',
        documentRole: 'weird-b' as DocumentRecord['documentRole'],
      }),
    ];
    const selection = buildStudySelection([makeStudy('s1')], documents);
    expect(selection[0]?.documents.map((d) => d.documentId)).toEqual(['art', 'wa', 'wb']);
  });
});

describe('documentsForStudies', () => {
  it('選択 study の配下文書だけを作成順 → role 順で返す', () => {
    const documents = [
      makeDocument({ documentId: 'a1', studyId: 's1' }),
      makeDocument({ documentId: 'b1', studyId: 's2' }),
      makeDocument({ documentId: 'c1', studyId: 's3' }),
    ];
    const selection = buildStudySelection([makeStudy('s1'), makeStudy('s2'), makeStudy('s3')], documents);
    const picked = documentsForStudies(selection, ['s1', 's3']);
    expect(picked.map((d) => d.documentId)).toEqual(['a1', 'c1']);
  });

  it('選択が空なら空配列', () => {
    const documents = [makeDocument({ documentId: 'a', studyId: 's1' })];
    const selection = buildStudySelection([makeStudy('s1')], documents);
    expect(documentsForStudies(selection, [])).toEqual([]);
  });
});

describe('buildExtractionCandidates（issue #181: 除外文書を除いた抽出候補）', () => {
  it('除外なしなら buildStudySelection と同じ全件を返す', () => {
    const documents = [
      makeDocument({ documentId: 'a', studyId: 's1' }),
      makeDocument({ documentId: 'b', studyId: 's2' }),
    ];
    const studies = [makeStudy('s1'), makeStudy('s2')];
    expect(buildExtractionCandidates(studies, documents)).toEqual(
      buildStudySelection(studies, documents),
    );
  });

  it('全文書が除外された study は候補から外れる', () => {
    const documents = [
      makeDocument({ documentId: 'a', studyId: 's1', excluded: true }),
      makeDocument({ documentId: 'b', studyId: 's1', documentRole: 'registration', excluded: true }),
      makeDocument({ documentId: 'c', studyId: 's2' }),
    ];
    const studies = [makeStudy('s1'), makeStudy('s2')];
    const candidates = buildExtractionCandidates(studies, documents);
    expect(candidates.map((item) => item.study.studyId)).toEqual(['s2']);
  });

  it('一部除外の study は残り文書で候補になる', () => {
    const documents = [
      makeDocument({ documentId: 'a', studyId: 's1', documentRole: 'article', excluded: true }),
      makeDocument({ documentId: 'b', studyId: 's1', documentRole: 'registration', excluded: false }),
    ];
    const studies = [makeStudy('s1')];
    const candidates = buildExtractionCandidates(studies, documents);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.documents.map((d) => d.documentId)).toEqual(['b']);
  });
});

// issue #180: 全選択トグルの対象判定
describe('selectableUnextractedStudyIds', () => {
  it('抽出済みを除外して選択リストの並び順で返す', () => {
    const documents = [
      makeDocument({ documentId: 'a', studyId: 's1' }),
      makeDocument({ documentId: 'b', studyId: 's2' }),
      makeDocument({ documentId: 'c', studyId: 's3' }),
    ];
    const selection = buildStudySelection(
      [makeStudy('s1'), makeStudy('s2'), makeStudy('s3')],
      documents,
    );
    expect(selectableUnextractedStudyIds(selection, ['s2'])).toEqual(['s1', 's3']);
  });

  it('抽出済み配列が空なら全件を返す', () => {
    const documents = [makeDocument({ documentId: 'a', studyId: 's1' })];
    const selection = buildStudySelection([makeStudy('s1')], documents);
    expect(selectableUnextractedStudyIds(selection, [])).toEqual(['s1']);
  });

  it('全部抽出済みなら空配列を返す', () => {
    const documents = [
      makeDocument({ documentId: 'a', studyId: 's1' }),
      makeDocument({ documentId: 'b', studyId: 's2' }),
    ];
    const selection = buildStudySelection([makeStudy('s1'), makeStudy('s2')], documents);
    expect(selectableUnextractedStudyIds(selection, ['s1', 's2'])).toEqual([]);
  });
});

// issue #181 PR レビュー対応: S6/S7 表示後に S3 で除外された study が selectedStudyIds に
// 残ったままにならないよう、候補との積集合に絞る
describe('effectiveStudyIds', () => {
  it('全て候補に含まれるなら selectedStudyIds をそのまま返す', () => {
    const documents = [
      makeDocument({ documentId: 'a', studyId: 's1' }),
      makeDocument({ documentId: 'b', studyId: 's2' }),
    ];
    const candidates = buildExtractionCandidates([makeStudy('s1'), makeStudy('s2')], documents);
    expect(effectiveStudyIds(candidates, ['s1', 's2'])).toEqual(['s1', 's2']);
  });

  it('候補から外れた（除外済みの）study_id は欠落する', () => {
    const documents = [
      makeDocument({ documentId: 'a', studyId: 's1', excluded: true }),
      makeDocument({ documentId: 'b', studyId: 's2' }),
    ];
    const candidates = buildExtractionCandidates([makeStudy('s1'), makeStudy('s2')], documents);
    // s1 は全文書除外で候補から外れる。selectedStudyIds には s1 が残っていても除去される
    expect(effectiveStudyIds(candidates, ['s1', 's2'])).toEqual(['s2']);
  });

  it('selectedStudyIds の並び順を維持する', () => {
    const documents = [
      makeDocument({ documentId: 'a', studyId: 's1' }),
      makeDocument({ documentId: 'b', studyId: 's2' }),
      makeDocument({ documentId: 'c', studyId: 's3' }),
    ];
    const candidates = buildExtractionCandidates(
      [makeStudy('s1'), makeStudy('s2'), makeStudy('s3')],
      documents,
    );
    // selectedStudyIds は候補の作成順（s1,s2,s3）とは異なる並びで渡す
    expect(effectiveStudyIds(candidates, ['s3', 's1', 's2'])).toEqual(['s3', 's1', 's2']);
  });

  it('候補が空なら空配列', () => {
    expect(effectiveStudyIds([], ['s1', 's2'])).toEqual([]);
  });
});

describe('areAllUnextractedStudiesSelected', () => {
  it('未抽出すべてが選択済みなら true', () => {
    expect(areAllUnextractedStudiesSelected(['s1', 's2'], ['s1', 's2', 's3'])).toBe(true);
  });

  it('一部が未選択なら false', () => {
    expect(areAllUnextractedStudiesSelected(['s1', 's2'], ['s1'])).toBe(false);
  });

  it('未抽出が 0 件なら true（every の性質上）', () => {
    expect(areAllUnextractedStudiesSelected([], [])).toBe(true);
  });
});
