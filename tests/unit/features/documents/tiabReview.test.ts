// tiab-review 採用リスト取り込みの純ロジックのテスト（issue #68・requirements.md §4.5 / ※Q2）。
// tiab 側シートのヘッダ名ベースのパース・最終判定 include の抽出（相の選択 + OR 合議 +
// 最新判定への畳み込み + llm 判定の扱い）・study_label 生成・PDF 突き合わせ・反映プランを検証する
import type { DocumentRecord } from '../../../../src/domain/document';
import type { StudyRecord } from '../../../../src/domain/study';
import {
  countIncludeVotes,
  isProjectFulltextCandidateRef,
  parseFulltextPoolRule,
  buildTiabStudyLabel,
  extractDriveFileId,
  parseTiabDecisions,
  parseTiabReferences,
  parseTiabSpreadsheetId,
  planTiabImport,
  resolveAdoptedReferences,
  selectActiveTiabLlmIds,
  type TiabAdoptedList,
  type TiabDecision,
  type TiabReference,
} from '../../../../src/features/documents/tiabReview';

function makeRef(overrides: Partial<TiabReference> = {}): TiabReference {
  return {
    refId: 'ref-0001-uuid',
    title: 'Effect of X on Y',
    year: 2020,
    authors: 'Smith, John; Doe, Alice',
    doi: null,
    pmid: null,
    fulltextUrl: null,
    fulltextSet: null,
    relatedRefId: null, duplicateOf: null,
    ...overrides,
  };
}

function makeDecision(overrides: Partial<TiabDecision> = {}): TiabDecision {
  return {
    refId: 'ref-0001-uuid',
    reviewerId: 'a@example.com',
    decision: 'include',
    decidedAt: '2026-07-01T00:00:00Z',
    screeningPhase: 'fulltext',
    clientVersion: null,
    ...overrides,
  };
}

function makeStudy(overrides: Partial<StudyRecord> = {}): StudyRecord {
  return {
    studyId: 'study-1',
    reviewSet: null,
    studyLabel: 'smith2020',
    registrationId: null,
    createdAt: 't1',
    createdBy: 'tester@example.com',
    note: null,
    ...overrides,
  };
}

function makeDoc(overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    documentId: 'doc-1',
    studyId: 'study-1',
    documentRole: 'article',
    driveFileId: 'drive-1',
    sourceFileId: 'src-1',
    filename: 'smith2020.pdf',
    pmid: null,
    doi: null,
    textRef: 'https://drive.google.com/file/d/txt-1/view',
    textStatus: 'ok',
    pageCount: 10,
    charCount: 20000,
    importedAt: '2026-07-02T00:00:00Z',
    importedBy: 'tester@example.com',
    note: null,
    excluded: false,
    exclusionReason: null,
    exclusionNote: null,
    excludedAt: null,
    ...overrides,
  };
}

describe('parseTiabSpreadsheetId', () => {
  test('URL から /spreadsheets/d/{id} を抽出する', () => {
    expect(
      parseTiabSpreadsheetId('https://docs.google.com/spreadsheets/d/1AbC_d-EfG9/edit#gid=0'),
    ).toBe('1AbC_d-EfG9');
  });

  test('ID 直指定（20 文字以上の英数・ハイフン・アンダースコア）を受け付ける', () => {
    expect(parseTiabSpreadsheetId('  1AbCdEfGhIjKlMnOpQrStUvWx  ')).toBe(
      '1AbCdEfGhIjKlMnOpQrStUvWx',
    );
  });

  test('空・短すぎる・不正な形式は null', () => {
    expect(parseTiabSpreadsheetId('')).toBeNull();
    expect(parseTiabSpreadsheetId('   ')).toBeNull();
    expect(parseTiabSpreadsheetId('short-id')).toBeNull();
    expect(parseTiabSpreadsheetId('https://example.com/notasheet')).toBeNull();
  });
});

describe('parseTiabReferences', () => {
  const HEADER = ['ref_id', 'title', 'abstract', 'year', 'authors', 'doi', 'pmid', 'fulltext_url'];

  test('ヘッダ名で列を解決して TiabReference へ変換する（列順に依存しない）', () => {
    const reordered = ['title', 'ref_id', 'authors', 'year', 'pmid', 'doi', 'fulltext_url'];
    const rows = parseTiabReferences([
      reordered,
      ['T1', 'r1', 'Smith, J', '2020', '123', '10.1/x', 'https://drive.google.com/file/d/f1/view'],
    ]);
    expect(rows).toEqual([
      {
        refId: 'r1',
        title: 'T1',
        year: 2020,
        authors: 'Smith, J',
        doi: '10.1/x',
        pmid: '123',
        fulltextUrl: 'https://drive.google.com/file/d/f1/view',
        fulltextSet: null,
        relatedRefId: null, duplicateOf: null,
      },
    ]);
  });

  test('duplicate_of の前後空白を除き、空や列なしは null にする', () => {
    const rows = parseTiabReferences([
      ['duplicate_of', 'title', 'ref_id'],
      [' parent ', 'T1', 'r1'], ['  ', 'T2', 'r2'],
    ]);
    expect(rows.map((ref) => ref.duplicateOf)).toEqual(['parent', null]);
    expect(parseTiabReferences([['ref_id', 'title'], ['r', 'T']])[0]?.duplicateOf).toBeNull();
  });

  test('year が 4 桁数値でない・任意列が空のときは null にする', () => {
    const rows = parseTiabReferences([HEADER, ['r1', 'T1', '', '20xx', '', '', '', '']]);
    expect(rows[0]).toMatchObject({ year: null, authors: null, doi: null, pmid: null, fulltextUrl: null });
  });

  test('ref_id が空の行は読み飛ばす', () => {
    const rows = parseTiabReferences([HEADER, ['', 'T1'], ['r2', 'T2']]);
    expect(rows.map((r) => r.refId)).toEqual(['r2']);
  });

  test('ヘッダ行が無い・ref_id / title 列が無いシートは throw', () => {
    expect(() => parseTiabReferences([])).toThrow('tiab-review のスプレッドシート');
    expect(() => parseTiabReferences([['id', 'name'], ['1', 'x']])).toThrow(
      'References タブに ref_id / title 列が見つかりません。tiab-review のスプレッドシートを指定してください',
    );
  });

  test('重複ヘッダは最初の列を採用する', () => {
    const rows = parseTiabReferences([
      ['ref_id', 'title', 'title'],
      ['r1', 'first', 'second'],
    ]);
    expect(rows[0]?.title).toBe('first');
  });
});

describe('parseTiabDecisions', () => {
  const HEADER = [
    'decision_id',
    'ref_id',
    'reviewer_id',
    'decision',
    'reason',
    'labels',
    'note',
    'decided_at',
    'client_version',
    'source_url',
    'screening_phase',
  ];

  test('ヘッダ名で列を解決し、screening_phase 空欄は tiab として読む', () => {
    const rows = parseTiabDecisions([
      HEADER,
      ['d1', 'r1', 'a@example.com', 'include', '', '', '', '2026-07-01T00:00:00Z', '', '', ''],
      ['d2', 'r1', 'b@example.com', 'exclude', 'pop', '', '', '2026-07-02T00:00:00Z', '', '', 'fulltext'],
    ]);
    expect(rows).toEqual([
      {
        refId: 'r1',
        reviewerId: 'a@example.com',
        decision: 'include',
        decidedAt: '2026-07-01T00:00:00Z',
        screeningPhase: 'tiab',
        clientVersion: null,
      },
      {
        refId: 'r1',
        reviewerId: 'b@example.com',
        decision: 'exclude',
        decidedAt: '2026-07-02T00:00:00Z',
        screeningPhase: 'fulltext',
        clientVersion: null,
      },
    ]);
  });

  test('ref_id / reviewer_id が空・decision が不正な行は読み飛ばす', () => {
    const rows = parseTiabDecisions([
      ['ref_id', 'reviewer_id', 'decision'],
      ['', 'a@example.com', 'include'],
      ['r1', '', 'include'],
      ['r1', 'a@example.com', 'banana'],
      ['r1', 'a@example.com', 'maybe'],
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.decision).toBe('maybe');
  });

  test('ヘッダ行が無い・必須列が無いシートは throw', () => {
    expect(() => parseTiabDecisions([])).toThrow('tiab-review のスプレッドシート');
    expect(() => parseTiabDecisions([['ref_id', 'decision'], ['r1', 'include']])).toThrow(
      'Decisions タブに ref_id / reviewer_id / decision 列が見つかりません。tiab-review のスプレッドシートを指定してください',
    );
  });
});

describe('extractDriveFileId', () => {
  test('webViewLink（/file/d/{id}）と open?id= 形式から ID を取り出す', () => {
    expect(extractDriveFileId('https://drive.google.com/file/d/abc_DEF-123/view?usp=sharing')).toBe(
      'abc_DEF-123',
    );
    expect(extractDriveFileId('https://drive.google.com/open?id=xyz-9')).toBe('xyz-9');
    expect(extractDriveFileId('https://drive.usercontent.google.com/download?id=q_1')).toBe('q_1');
  });

  test('Drive 以外の URL・不正な URL・不正な id は null', () => {
    expect(extractDriveFileId('https://example.com/file/d/abc/view')).toBeNull();
    expect(extractDriveFileId('not a url')).toBeNull();
    expect(extractDriveFileId('https://drive.google.com/open?id=a b')).toBeNull();
    expect(extractDriveFileId('https://drive.google.com/drive/folders/xyz')).toBeNull();
  });
});

describe('buildTiabStudyLabel', () => {
  test('「姓, 名」形式は姓 + (year)', () => {
    expect(buildTiabStudyLabel(makeRef())).toBe('Smith (2020)');
  });

  test('「Smith JP」形式（末尾イニシャル）は先頭側を姓とする', () => {
    expect(buildTiabStudyLabel(makeRef({ authors: 'Smith JP; Doe A' }))).toBe('Smith (2020)');
    expect(buildTiabStudyLabel(makeRef({ authors: 'van der Berg JP' }))).toBe('van der Berg (2020)');
  });

  test('「John Smith」形式は末尾トークンを姓とする', () => {
    expect(buildTiabStudyLabel(makeRef({ authors: 'John Smith' }))).toBe('Smith (2020)');
  });

  test('単一トークンの著者はそのまま使う', () => {
    expect(buildTiabStudyLabel(makeRef({ authors: 'Smith' }))).toBe('Smith (2020)');
  });

  test('year が無ければ括弧を付けない', () => {
    expect(buildTiabStudyLabel(makeRef({ year: null }))).toBe('Smith');
  });

  test('著者が無ければタイトル先頭 40 字へフォールバックする', () => {
    const longTitle = 'A'.repeat(60);
    expect(buildTiabStudyLabel(makeRef({ authors: null, title: longTitle }))).toBe(
      `${'A'.repeat(40)} (2020)`,
    );
  });

  test('第一著者が空（先頭が区切り・カンマ前が空）のときもタイトルへフォールバックする', () => {
    expect(buildTiabStudyLabel(makeRef({ authors: '; Doe, A', title: 'T' }))).toBe('T (2020)');
    expect(buildTiabStudyLabel(makeRef({ authors: ', John', title: 'T' }))).toBe('T (2020)');
  });

  test('著者もタイトルも無ければ ref_id 先頭 8 桁へフォールバックする', () => {
    expect(buildTiabStudyLabel(makeRef({ authors: null, title: '  ', year: null }))).toBe('ref-0001');
  });
});

describe('resolveAdoptedReferences', () => {
  test('重複除外済みの文献と判定は全集計から外す', () => {
    const alive = makeRef({ refId: 'alive' });
    const removed = ['included', 'adjudicated', 'not-candidate'].map((refId) =>
      makeRef({ refId, duplicateOf: 'alive' }));
    const decisions = [alive, ...removed].flatMap((ref) => [
      makeDecision({ refId: ref.refId, screeningPhase: 'tiab' }),
      makeDecision({ refId: ref.refId }),
    ]);
    decisions.push(makeDecision({ refId: 'adjudicated', reviewerId: 'adjudication:owner', decision: 'exclude' }));
    const adopted = resolveAdoptedReferences([alive, ...removed], decisions, null);
    expect(adopted).toEqual({
      phase: 'fulltext', includes: [alive], totalReferences: 1, orIncludeCount: 1,
      adjudicationExcluded: [], notCandidateExcluded: [],
    });
  });

  test.each(['reviewer', 'adjudication:owner'])('重複除外済みの文献にしか全文判定がなければ TiAb 相（%s）', (reviewerId) => {
    const alive = makeRef({ refId: 'alive' });
    const removed = makeRef({ refId: 'removed', duplicateOf: 'alive' });
    const adopted = resolveAdoptedReferences([alive, removed], [
      makeDecision({ refId: 'alive', screeningPhase: 'tiab' }),
      makeDecision({ refId: 'removed', reviewerId }),
      makeDecision({ refId: 'removed', screeningPhase: 'tiab' }),
    ], null);
    expect(adopted.phase).toBe('tiab');
    expect(adopted.includes).toEqual([alive]);
    expect(adopted.orIncludeCount).toBe(1);
    expect(adopted.totalReferences).toBe(1);
  });

  const refs = [makeRef({ refId: 'r1' }), makeRef({ refId: 'r2' }), makeRef({ refId: 'r3' })];
  const candidates = refs.map((ref) => makeDecision({ refId: ref.refId, screeningPhase: 'tiab' }));

  test.each(['exclude', 'maybe', 'pending'] as const)('通常票の include より裁定の %s を優先する', (decision) => {
    const adopted = resolveAdoptedReferences(refs, [
      ...candidates,
      makeDecision({ refId: 'r1', reviewerId: 'a', decision: 'include' }),
      makeDecision({ refId: 'r1', reviewerId: 'b', decision: 'exclude' }),
      makeDecision({ refId: 'r1', reviewerId: 'adjudication:owner', decision }),
    ], null);
    expect(adopted.includes).toEqual([]);
    expect(adopted.orIncludeCount).toBe(1);
    expect(adopted.adjudicationExcluded).toEqual([refs[0]]);
    const plan = planTiabImport({ adopted, studies: [makeStudy()], documents: [makeDoc()] });
    expect(plan.orIncludeCount).toBe(1);
    expect(plan.adjudicationExcluded).toEqual([refs[0]]);
    expect(plan.studyUpdates).toEqual([]);
    expect(plan.documentUpdates).toEqual([]);
  });

  test('通常票が全員 exclude でも裁定 include なら採用する', () => {
    const adopted = resolveAdoptedReferences(refs, [
      ...candidates,
      makeDecision({ refId: 'r1', decision: 'exclude' }),
      makeDecision({ refId: 'r1', reviewerId: 'adjudication:owner', decision: 'include' }),
    ], null);
    expect(adopted.includes).toEqual([refs[0]]);
    expect(adopted.orIncludeCount).toBe(0);
    expect(adopted.adjudicationExcluded).toEqual([]);
  });

  test.each([false, true])('判定者をまたいで最新の裁定を採用する（逆順=%s）', (reverse) => {
    const decisions = [
      makeDecision({ refId: 'r1', reviewerId: 'a', decision: 'include' }),
      makeDecision({ refId: 'r1', reviewerId: 'adjudication:a', decision: 'include', decidedAt: '' }),
      makeDecision({ refId: 'r1', reviewerId: 'adjudication:b', decision: 'exclude', decidedAt: '2026-10-02' }),
      makeDecision({ refId: 'r1', reviewerId: 'adjudication:a', decision: 'maybe', decidedAt: '2026-10-01' }),
    ];
    const adopted = resolveAdoptedReferences(refs, [...candidates, ...(reverse ? decisions.reverse() : decisions)], null);
    expect(adopted.includes).toEqual([]);
    expect(adopted.adjudicationExcluded).toEqual([refs[0]]);
  });

  test('同時刻・空時刻の裁定は先の票を採用し、裁定だけでも fulltext 相にする', () => {
    const adopted = resolveAdoptedReferences(refs, [
      ...candidates,
      makeDecision({ refId: 'r1', reviewerId: 'adjudication:a', decision: 'exclude', decidedAt: '' }),
      makeDecision({ refId: 'r1', reviewerId: 'adjudication:b', decision: 'include', decidedAt: '' }),
      makeDecision({ refId: 'r2', screeningPhase: 'tiab', decision: 'include' }),
    ], null);
    expect(adopted.phase).toBe('fulltext');
    expect(adopted.includes).toEqual([]);
  });

  test('TiAb 相は裁定の特別扱いをせず従来の OR 合議を維持する', () => {
    const adopted = resolveAdoptedReferences(refs, [
      makeDecision({ refId: 'r1', screeningPhase: 'tiab', decision: 'include' }),
      makeDecision({ refId: 'r1', screeningPhase: 'tiab', reviewerId: 'adjudication:a', decision: 'exclude' }),
    ], null);
    expect(adopted.includes).toEqual([refs[0]]);
    expect(adopted.orIncludeCount).toBe(1);
    expect(adopted.adjudicationExcluded).toEqual([]);
  });

  test('fulltext 相の判定があるシートは fulltext 相の OR 合議で include を決める', () => {
    const decisions = [
      ...candidates,
      // r1: fulltext で A exclude / B include → OR で include
      makeDecision({ refId: 'r1', reviewerId: 'a@example.com', decision: 'exclude' }),
      makeDecision({ refId: 'r1', reviewerId: 'b@example.com', decision: 'include' }),
      // r2: tiab include のみ（fulltext 未判定）→ 採用しない
      makeDecision({ refId: 'r2', screeningPhase: 'tiab', decision: 'include' }),
      // r3: fulltext exclude のみ → 採用しない
      makeDecision({ refId: 'r3', decision: 'exclude' }),
    ];
    const adopted = resolveAdoptedReferences(refs, decisions, null);
    expect(adopted.phase).toBe('fulltext');
    expect(adopted.totalReferences).toBe(3);
    expect(adopted.includes.map((r) => r.refId)).toEqual(['r1']);
  });

  test('fulltext 相の判定が無いシートは TiAb 相の OR 合議へフォールバックする', () => {
    const decisions = [
      makeDecision({ refId: 'r1', screeningPhase: 'tiab', decision: 'include' }),
      makeDecision({ refId: 'r2', screeningPhase: 'tiab', decision: 'exclude' }),
    ];
    const adopted = resolveAdoptedReferences(refs, decisions, null);
    expect(adopted.phase).toBe('tiab');
    expect(adopted.includes.map((r) => r.refId)).toEqual(['r1']);
  });

  test('同一（相・文献・判定者）は decided_at 最新の判定だけを有効にする', () => {
    const decisions = [
      ...candidates,
      makeDecision({ refId: 'r1', decision: 'include', decidedAt: '2026-07-01T00:00:00Z' }),
      makeDecision({ refId: 'r1', decision: 'exclude', decidedAt: '2026-07-02T00:00:00Z' }),
      // r2 は逆順（後から古い行を読んでも上書きしない）
      makeDecision({ refId: 'r2', decision: 'include', decidedAt: '2026-07-05T00:00:00Z' }),
      makeDecision({ refId: 'r2', decision: 'exclude', decidedAt: '2026-07-04T00:00:00Z' }),
    ];
    const adopted = resolveAdoptedReferences(refs, decisions, null);
    expect(adopted.includes.map((r) => r.refId)).toEqual(['r2']);
  });

  test('最新判定が pending の文献は未判定として扱う', () => {
    const decisions = [
      makeDecision({ refId: 'r1', decision: 'include', decidedAt: '2026-07-01T00:00:00Z' }),
      makeDecision({ refId: 'r1', decision: 'pending', decidedAt: '2026-07-02T00:00:00Z' }),
    ];
    expect(resolveAdoptedReferences(refs, decisions, null).includes).toEqual([]);
  });

  test('llm: 判定は fulltext 相の採用ラウンドのみ集計する', () => {
    const decisions = [
      makeDecision({ refId: 'r1', reviewerId: 'llm:round-1', decision: 'include' }),
      makeDecision({ refId: 'r2', reviewerId: 'llm:round-2', decision: 'include' }),
      ...candidates,
    ];
    const adopted = resolveAdoptedReferences(refs, decisions, 'llm:round-1');
    expect(adopted.phase).toBe('fulltext');
    expect(adopted.includes.map((r) => r.refId)).toEqual(['r1']);
  });

  test('採用ラウンド未設定なら llm: の fulltext 判定は集計せず、TiAb 相へフォールバックする', () => {
    const decisions = [
      makeDecision({ refId: 'r1', reviewerId: 'llm:round-1', decision: 'include' }),
      makeDecision({ refId: 'r2', screeningPhase: 'tiab', decision: 'include' }),
    ];
    const adopted = resolveAdoptedReferences(refs, decisions, null);
    expect(adopted.phase).toBe('tiab');
    expect(adopted.includes.map((r) => r.refId)).toEqual(['r2']);
  });

  test('TiAb 相の llm: 判定は集計しない', () => {
    const decisions = [
      makeDecision({ refId: 'r1', reviewerId: 'llm:exec-1', screeningPhase: 'tiab', decision: 'include' }),
    ];
    expect(resolveAdoptedReferences(refs, decisions, null).includes).toEqual([]);
  });
});

describe('planTiabImport', () => {
  function adoptedOf(includes: TiabReference[], totalReferences = includes.length): TiabAdoptedList {
    return { phase: 'fulltext', includes, totalReferences, orIncludeCount: includes.length, adjudicationExcluded: [], notCandidateExcluded: [] };
  }

  test('fulltext_url の Drive ファイル ID = source_file_id で突き合わせ、study_label と DOI / PMID を反映する', () => {
    const ref = makeRef({
      refId: 'r1',
      doi: '10.1000/XYZ',
      pmid: '123',
      fulltextUrl: 'https://drive.google.com/file/d/src-1/view',
    });
    const plan = planTiabImport({
      adopted: adoptedOf([ref]),
      studies: [makeStudy()],
      documents: [makeDoc()],
    });
    expect(plan.items).toEqual([
      {
        refId: 'r1',
        title: ref.title,
        studyLabel: 'Smith (2020)',
        status: 'update',
        matchedFilenames: ['smith2020.pdf'],
      },
    ]);
    expect(plan.studyUpdates).toEqual([makeStudy({ studyLabel: 'Smith (2020)' })]);
    expect(plan.documentUpdates).toEqual([makeDoc({ doi: '10.1000/XYZ', pmid: '123' })]);
    expect(plan.includeCount).toBe(1);
    expect(plan.phase).toBe('fulltext');
  });

  test.each([
    [2, 2],
    [2, 1],
    [1, 2],
  ])('同じ原本を指す include が %i 件、切り出し文書が %i 件なら原本 ID では結び付けない', (refs, docs) => {
    const plan = planTiabImport({
      adopted: adoptedOf(Array.from({ length: refs }, (_, i) => makeRef({
        refId: 'ref-' + i, pmid: String(i), fulltextUrl: 'https://drive.google.com/file/d/src-1/view',
      }))),
      studies: [makeStudy()],
      documents: Array.from({ length: docs }, (_, i) => makeDoc({
        documentId: 'doc-' + i, note: `pdf_pages=${i + 1}/21`,
      })),
    });
    expect(plan.items.map((item) => item.status)).toEqual(Array(refs).fill('unmatched'));
    expect(plan.studyUpdates).toEqual([]);
    expect(plan.documentUpdates).toEqual([]);
  });

  test('指定し直した文書だけを原本と照合し、通常の除外文書は照合対象に残す', () => {
    const ref = makeRef({ fulltextUrl: 'https://drive.google.com/file/d/src-1/view', pmid: '123' });
    const doc = makeDoc({ note: 'pdf_pages=1/21' });
    const documents = [
      makeDoc({ documentId: 'old', excluded: true, exclusionNote: 'ページを指定し直したため' }),
      makeDoc({ documentId: 'pending', excluded: true, exclusionNote: 'ページを指定し直す処理の途中' }),
      doc,
    ];
    const params = { adopted: adoptedOf([ref]), studies: [makeStudy()] };
    expect(planTiabImport({ ...params, documents }).documentUpdates).toEqual([{ ...doc, pmid: '123' }]);
    const other = { ...doc, excluded: true, exclusionNote: 'その他' };
    expect(planTiabImport({ ...params, documents: [other] }).documentUpdates).toEqual([{ ...other, pmid: '123' }]);
  });

  test('切り出し文書と include が一対一なら原本 ID で照合する', () => {
    const ref = makeRef({ fulltextUrl: 'https://drive.google.com/file/d/src-1/view', pmid: '123' });
    const doc = makeDoc({ note: 'pdf_pages=1/21' });
    const plan = planTiabImport({ adopted: adoptedOf([ref]), studies: [makeStudy()], documents: [doc] });
    expect(plan.documentUpdates).toEqual([{ ...doc, pmid: '123' }]);
  });

  test('原本が共通でもファイル名タグのある切り出し文書は該当する include に結び付く', () => {
    const fulltextUrl = 'https://drive.google.com/file/d/src-1/view';
    const doc = makeDoc({ filename: '抄録 [abcdef12] (p. 2).pdf', note: 'pdf_pages=2/21' });
    const plan = planTiabImport({
      adopted: adoptedOf([makeRef({ fulltextUrl, pmid: '111' }), makeRef({ fulltextUrl, refId: 'abcdef123', pmid: '222' })]),
      studies: [makeStudy()],
      documents: [doc],
    });
    expect(plan.documentUpdates).toEqual([{ ...doc, pmid: '222' }]);
  });

  test('ファイル名の [ref_id 先頭 8 桁] タグで突き合わせる', () => {
    const ref = makeRef({ refId: 'abcdef1234567890' });
    const doc = makeDoc({ filename: 'Effect of X on Y [abcdef12].pdf', sourceFileId: null });
    const plan = planTiabImport({ adopted: adoptedOf([ref]), studies: [makeStudy()], documents: [doc] });
    expect(plan.items[0]?.status).toBe('update');
    expect(plan.items[0]?.matchedFilenames).toEqual(['Effect of X on Y [abcdef12].pdf']);
  });

  test('DOI（大文字小文字を無視）/ PMID の一致で突き合わせる', () => {
    const byDoi = planTiabImport({
      adopted: adoptedOf([makeRef({ doi: '10.1000/ABC' })]),
      studies: [makeStudy()],
      documents: [makeDoc({ doi: '10.1000/abc' })],
    });
    expect(byDoi.items[0]?.status).toBe('update');

    const byPmid = planTiabImport({
      adopted: adoptedOf([makeRef({ pmid: '999' })]),
      studies: [makeStudy()],
      documents: [makeDoc({ pmid: '999' })],
    });
    expect(byPmid.items[0]?.status).toBe('update');
  });

  test('突き合わせ先が無い include は unmatched（更新は出さない）', () => {
    const plan = planTiabImport({
      adopted: adoptedOf([makeRef({ refId: 'r-unmatched' })]),
      studies: [makeStudy()],
      documents: [makeDoc()],
    });
    expect(plan.items[0]).toMatchObject({ status: 'unmatched', matchedFilenames: [] });
    expect(plan.studyUpdates).toEqual([]);
    expect(plan.documentUpdates).toEqual([]);
  });

  test('label・識別子とも反映済みなら already（冪等）', () => {
    const ref = makeRef({ pmid: '123', fulltextUrl: 'https://drive.google.com/file/d/src-1/view' });
    const plan = planTiabImport({
      adopted: adoptedOf([ref]),
      studies: [makeStudy({ studyLabel: 'Smith (2020)' })],
      documents: [makeDoc({ pmid: '123' })],
    });
    expect(plan.items[0]?.status).toBe('already');
    expect(plan.studyUpdates).toEqual([]);
    expect(plan.documentUpdates).toEqual([]);
  });

  test('tiab 側に無い識別子は既存値を残す（null で上書きしない）', () => {
    const ref = makeRef({ doi: null, pmid: null, fulltextUrl: 'https://drive.google.com/file/d/src-1/view' });
    const plan = planTiabImport({
      adopted: adoptedOf([ref]),
      studies: [makeStudy({ studyLabel: 'Smith (2020)' })],
      documents: [makeDoc({ doi: '10.1/existing', pmid: '42' })],
    });
    expect(plan.items[0]?.status).toBe('already');
    expect(plan.documentUpdates).toEqual([]);
  });

  test('1 文書は 1 Reference にのみ紐付く（先勝ち）', () => {
    const ref1 = makeRef({ refId: 'r1', pmid: '1', fulltextUrl: 'https://drive.google.com/file/d/src-1/view' });
    const ref2 = makeRef({ refId: 'r2', pmid: '2', fulltextUrl: 'https://drive.google.com/file/d/src-1/view' });
    const plan = planTiabImport({
      adopted: adoptedOf([ref1, ref2]),
      studies: [makeStudy()],
      documents: [makeDoc()],
    });
    expect(plan.items[0]?.status).toBe('update');
    expect(plan.items[1]?.status).toBe('unmatched');
  });

  test('同一 study へ複数 include が紐付いたら study_label は先勝ちで 1 回だけ更新する', () => {
    const ref1 = makeRef({ refId: 'r1', authors: 'Smith, J', fulltextUrl: 'https://drive.google.com/file/d/src-1/view' });
    const ref2 = makeRef({ refId: 'r2', authors: 'Doe, A', fulltextUrl: 'https://drive.google.com/file/d/src-2/view' });
    const docs = [makeDoc(), makeDoc({ documentId: 'doc-2', sourceFileId: 'src-2', filename: 'doe.pdf' })];
    const plan = planTiabImport({ adopted: adoptedOf([ref1, ref2]), studies: [makeStudy()], documents: docs });
    expect(plan.studyUpdates).toEqual([makeStudy({ studyLabel: 'Smith (2020)' })]);
    // ref2 は label 更新を伴わない（識別子の変更も無い）ため already
    expect(plan.items.map((item) => item.status)).toEqual(['update', 'already']);
  });

  test('再実行で全件「適用済み」へ収束する（同一 study 複数 include でラベルが振動しない）', () => {
    const ref1 = makeRef({
      refId: 'r1',
      authors: 'Smith, J',
      pmid: '1',
      fulltextUrl: 'https://drive.google.com/file/d/src-1/view',
    });
    const ref2 = makeRef({
      refId: 'r2',
      authors: 'Doe, A',
      pmid: '2',
      fulltextUrl: 'https://drive.google.com/file/d/src-2/view',
    });
    // 統合済み study-1 に 2 文書（各 ref が別文書に一致）
    const docs = [makeDoc(), makeDoc({ documentId: 'doc-2', sourceFileId: 'src-2', filename: 'doe.pdf' })];
    const adopted = adoptedOf([ref1, ref2]);

    const first = planTiabImport({ adopted, studies: [makeStudy()], documents: docs });
    expect(first.studyUpdates).toEqual([makeStudy({ studyLabel: 'Smith (2020)' })]);

    // 1 回目の反映結果を適用した状態で再実行 → 更新 0 件・全件 already（A→B→A の振動をしない）
    const appliedDocs = docs.map(
      (doc) => first.documentUpdates.find((updated) => updated.documentId === doc.documentId) ?? doc,
    );
    const second = planTiabImport({ adopted, studies: first.studyUpdates, documents: appliedDocs });
    expect(second.studyUpdates).toEqual([]);
    expect(second.documentUpdates).toEqual([]);
    expect(second.items.map((item) => item.status)).toEqual(['already', 'already']);
  });

  test('現ラベルが先頭 ref と一致していても claim され、後続 ref がラベルを奪わない', () => {
    const ref1 = makeRef({
      refId: 'r1',
      authors: 'Smith, J',
      fulltextUrl: 'https://drive.google.com/file/d/src-1/view',
    });
    const ref2 = makeRef({
      refId: 'r2',
      authors: 'Doe, A',
      fulltextUrl: 'https://drive.google.com/file/d/src-2/view',
    });
    const docs = [makeDoc(), makeDoc({ documentId: 'doc-2', sourceFileId: 'src-2', filename: 'doe.pdf' })];
    // 単回実行でも、現ラベル == 先頭 ref のラベルから始まると後続 ref に奪われないこと
    const plan = planTiabImport({
      adopted: adoptedOf([ref1, ref2]),
      studies: [makeStudy({ studyLabel: 'Smith (2020)' })],
      documents: docs,
    });
    expect(plan.studyUpdates).toEqual([]);
    expect(plan.items.map((item) => item.status)).toEqual(['already', 'already']);
  });

  test('URL 形式の DOI（doi.org / dx.doi.org）も照合でき、転記はプレフィクスを剥がした形へ正規化する', () => {
    // ref 側が URL 形式 → 照合成功 + 正規形（10.…）への転記が走る
    const refUrl = planTiabImport({
      adopted: adoptedOf([makeRef({ doi: 'https://doi.org/10.1000/ABC' })]),
      studies: [makeStudy({ studyLabel: 'Smith (2020)' })],
      documents: [makeDoc({ doi: '10.1000/abc' })],
    });
    expect(refUrl.items[0]?.status).toBe('update');
    expect(refUrl.documentUpdates[0]?.doi).toBe('10.1000/ABC');

    // doc 側が URL 形式（dx.doi.org）→ 照合成功 + 正規形へ揃える
    const docUrl = planTiabImport({
      adopted: adoptedOf([makeRef({ doi: '10.1000/abc' })]),
      studies: [makeStudy({ studyLabel: 'Smith (2020)' })],
      documents: [makeDoc({ doi: 'http://dx.doi.org/10.1000/ABC' })],
    });
    expect(docUrl.items[0]?.status).toBe('update');
    expect(docUrl.documentUpdates[0]?.doi).toBe('10.1000/abc');
  });

  test('複数文書に一致した場合は全文書へ識別子を転記し、study は最初の文書のものを使う', () => {
    const ref = makeRef({ refId: 'abcdef1234567890', pmid: '7' });
    const docs = [
      makeDoc({ documentId: 'doc-1', studyId: 'study-1', filename: 'main [abcdef12].pdf' }),
      makeDoc({ documentId: 'doc-2', studyId: 'study-2', filename: 'suppl [abcdef12].pdf' }),
    ];
    const studies = [makeStudy(), makeStudy({ studyId: 'study-2', studyLabel: 'other' })];
    const plan = planTiabImport({ adopted: adoptedOf([ref]), studies, documents: docs });
    expect(plan.documentUpdates.map((doc) => doc.documentId)).toEqual(['doc-1', 'doc-2']);
    expect(plan.studyUpdates.map((study) => study.studyId)).toEqual(['study-1']);
    expect(plan.items[0]?.matchedFilenames).toEqual(['main [abcdef12].pdf', 'suppl [abcdef12].pdf']);
  });

  test('文書の study_id が Studies に無い場合も識別子の転記だけは行う', () => {
    const ref = makeRef({ pmid: '5', fulltextUrl: 'https://drive.google.com/file/d/src-1/view' });
    const plan = planTiabImport({
      adopted: adoptedOf([ref]),
      studies: [],
      documents: [makeDoc({ studyId: 'study-ghost' })],
    });
    expect(plan.items[0]?.status).toBe('update');
    expect(plan.studyUpdates).toEqual([]);
    expect(plan.documentUpdates).toHaveLength(1);
  });

  test('fulltext_url が Drive 以外でもタグ・DOI / PMID の突き合わせは機能する', () => {
    const ref = makeRef({ fulltextUrl: 'https://example.com/paper.pdf', pmid: '11' });
    const plan = planTiabImport({
      adopted: adoptedOf([ref]),
      studies: [makeStudy({ studyLabel: 'Smith (2020)' })],
      documents: [makeDoc({ pmid: '11' })],
    });
    expect(plan.items[0]?.status).toBe('already');
  });
});

describe('selectActiveTiabLlmIds', () => {
  const runs = ['run_id', 'is_active', 'status', 'created_at'];
  const executions = ['execution_id', 'execution_type', 'run_id'];

  test.each(['TRUE', 'true'])('有効な最新 Run のバッチ実行だけ選ぶ（%s）', (active) => {
    expect(selectActiveTiabLlmIds([
      runs,
      ['old', active, 'confirmed', '2026-01-01'],
      ['active', active, 'confirmed', '2026-02-01'],
      ['pending', 'true', 'pending', '2026-03-01'],
      ['inactive', 'false', 'confirmed', '2026-04-01'],
    ], [
      executions,
      ['llm:old', 'batch_screening', 'old'],
      ['llm:current', 'batch_screening', 'active'],
      ['llm:another', 'batch_screening', 'active'],
      ['llm:other', 'other', 'active'],
      ['llm:legacy', 'batch_screening', ''],
    ])).toEqual(new Set(['llm:current', 'llm:another']));
  });

  test('列順に依存せず、pending 以外は confirmed として扱う', () => {
    expect(selectActiveTiabLlmIds([
      ['created_at', 'status', 'run_id', 'is_active'], ['2026-01-01', '', 'r', 'true'],
    ], [['run_id', 'execution_type', 'execution_id'], ['r', 'batch_screening', 'llm:x']]))
      .toEqual(new Set(['llm:x']));
  });

  test('有効な Run なし、必要列なし、空の入力は空集合', () => {
    expect(selectActiveTiabLlmIds([], [])).toEqual(new Set());
    expect(selectActiveTiabLlmIds([runs], [])).toEqual(new Set());
    expect(selectActiveTiabLlmIds([runs], [executions])).toEqual(new Set());
    expect(selectActiveTiabLlmIds([runs, ['r', 'false', 'confirmed', '2026-01-01']], [executions])).toEqual(new Set());
    for (const missing of runs) {
      expect(selectActiveTiabLlmIds([runs.filter((name) => name !== missing)], [executions])).toEqual(new Set());
    }
    for (const missing of executions) {
      expect(selectActiveTiabLlmIds([runs], [executions.filter((name) => name !== missing)])).toEqual(new Set());
    }
  });
});

describe('フルテキスト候補', () => {
  const config = { fulltextPoolRule: null, fulltextAssignmentStatus: 'none' as const, activeTiabLlmIds: new Set<string>() };
  const tiab = (overrides: Partial<TiabDecision> = {}) => makeDecision({ screeningPhase: 'tiab', ...overrides });

  test('規則なしでも TiAb の最新判定が exclude なら全文 include を候補外にする', () => {
    const ref = makeRef();
    const adopted = resolveAdoptedReferences([ref], [
      tiab(), tiab({ decision: 'exclude', decidedAt: 'z' }), makeDecision(),
    ], null, config);
    expect(adopted.includes).toEqual([]);
    expect(adopted.notCandidateExcluded).toEqual([ref]);
  });

  test.each([null, { version: 1 as const, voters: ['llm:run'], threshold: 1 }])('有効な Run の TiAb include だけを候補判定に使う（%j）', (fulltextPoolRule) => {
    const ref = makeRef();
    const decisions = [tiab({ reviewerId: 'llm:run' }), makeDecision()];
    const inactive = resolveAdoptedReferences([ref], decisions, null, { ...config, fulltextPoolRule });
    expect(inactive.includes).toEqual([]);
    expect(inactive.notCandidateExcluded).toEqual([ref]);
    const active = resolveAdoptedReferences([ref], decisions, null, {
      ...config, fulltextPoolRule, activeTiabLlmIds: new Set(['llm:run']),
    });
    expect(active.includes).toEqual([ref]);
    expect(active.notCandidateExcluded).toEqual([]);
    expect(resolveAdoptedReferences([ref], [tiab({ reviewerId: 'llm:run' })], null, {
      ...config, activeTiabLlmIds: new Set(['llm:run']),
    }).includes).toEqual([]);
  });

  test.each(['bad', 'null', '{}', '{"voters":[1],"threshold":1}', '{"voters":[],"threshold":"1"}', '{"voters":[],"threshold":0}'])('不正な規則 %s は null', (json) => {
    expect(parseFulltextPoolRule(json)).toBeNull();
  });

  test('規則の版は 1 に正規化し、追加列もヘッダ名で読む', () => {
    expect(parseFulltextPoolRule('{"version":9,"voters":["human:a"],"threshold":1}')).toEqual({ version: 1, voters: ['human:a'], threshold: 1 });
    expect(parseTiabReferences([['ref_id', 'title', 'fulltext_set', 'related_ref_id'], ['r', 'T', ' set ', ' parent ']])[0]).toMatchObject({ fulltextSet: 'set', relatedRefId: 'parent' });
    expect(parseTiabDecisions([['ref_id', 'reviewer_id', 'decision', 'client_version'], ['r', 'a', 'include', ' v-ml ']])[0]?.clientVersion).toBe('v-ml');
    expect(parseTiabDecisions([['ref_id', 'reviewer_id', 'decision'], ['r', 'a', 'include']])[0]?.clientVersion).toBeNull();
  });

  test('関連文献は無条件、担当セットは configured のときだけ候補にする', () => {
    const excludedPool = { ...config, fulltextPoolRule: { version: 1 as const, voters: [], threshold: 1 } };
    expect(isProjectFulltextCandidateRef({ ref: makeRef({ relatedRefId: ' parent ' }), decisions: [], config: excludedPool })).toBe(true);
    expect(isProjectFulltextCandidateRef({ ref: makeRef({ fulltextSet: ' set ', relatedRefId: ' ' }), decisions: [], config: { ...excludedPool, fulltextAssignmentStatus: 'configured' } })).toBe(true);
    expect(isProjectFulltextCandidateRef({ ref: makeRef({ fulltextSet: 'set' }), decisions: [], config: excludedPool })).toBe(false);
    expect(isProjectFulltextCandidateRef({ ref: makeRef(), decisions: [], config: { ...config, fulltextAssignmentStatus: 'configured' } })).toBe(false);
    expect(isProjectFulltextCandidateRef({ ref: makeRef({ fulltextSet: ' ' }), decisions: [], config: { ...config, fulltextAssignmentStatus: 'configured' } })).toBe(false);
  });

  test('規則なしは過去も含め TiAb include があれば候補、全文票だけでは候補にしない', () => {
    expect(isProjectFulltextCandidateRef({ ref: makeRef(), decisions: [makeDecision(), tiab({ decision: 'exclude' })], config })).toBe(false);
    expect(isProjectFulltextCandidateRef({ ref: makeRef(), decisions: [tiab(), tiab({ decision: 'exclude', decidedAt: 'z' })], config })).toBe(true);
    expect(isProjectFulltextCandidateRef({ ref: makeRef(), decisions: [], config })).toBe(false);
  });

  test('ML キー、同一人物の最新票、LLM 実行ごとの票と閾値を使う', () => {
    const rule = { version: 1 as const, voters: ['human:a', 'ml:a', 'ml:b', 'llm:one', 'llm:two', 'human:legacy', 'human:mixed'], threshold: 6 };
    const decisions = [
      tiab({ reviewerId: 'a', clientVersion: 'v-human', decidedAt: '1' }),
      tiab({ reviewerId: ' a ', clientVersion: 'v-ml', decidedAt: '2' }),
      tiab({ reviewerId: 'a', clientVersion: 'v-human', decision: 'exclude', decidedAt: '1' }),
      tiab({ reviewerId: 'a', clientVersion: 'v-human', decision: 'exclude', decidedAt: '2' }),
      tiab({ reviewerId: 'b', clientVersion: 'v-ml', decidedAt: '' }),
      tiab({ reviewerId: 'llm:one' }),
      tiab({ reviewerId: 'llm:one', decision: 'exclude', decidedAt: '' }),
      tiab({ reviewerId: 'llm:two' }),
      tiab({ reviewerId: 'legacy', clientVersion: '0.1.0' }),
      tiab({ reviewerId: 'mixed', clientVersion: 'v-ml-human' }),
      tiab({ reviewerId: 'unselected', clientVersion: '' }),
      tiab({ reviewerId: ' ' }),
      makeDecision({ reviewerId: 'b' }),
    ];
    expect(countIncludeVotes(decisions, rule)).toBe(6);
    expect(countIncludeVotes(decisions, { ...rule, voters: ['human:b'] })).toBe(0);
    expect(countIncludeVotes([tiab({ reviewerId: 'a', decision: 'exclude' })], rule)).toBe(0);
    expect(isProjectFulltextCandidateRef({ ref: makeRef(), decisions, config: { ...config, fulltextPoolRule: rule } })).toBe(true);
    expect(isProjectFulltextCandidateRef({ ref: makeRef(), decisions, config: { ...config, fulltextPoolRule: { ...rule, threshold: 7 } } })).toBe(false);
  });

  test.each([false, true])('TiAb 全員除外は全文 include でも候補外（裁定=%s）', (adjudicated) => {
    const ref = makeRef();
    const pool = { version: 1 as const, voters: ['human:a', 'human:b', 'human:c', 'human:d'], threshold: 1 };
    const decisions = pool.voters.map((v) => tiab({ reviewerId: v.slice(6), decision: 'exclude' }));
    decisions.push(makeDecision({ reviewerId: adjudicated ? 'adjudication:owner' : 'a' }));
    const adopted = resolveAdoptedReferences([ref], decisions, null, { ...config, fulltextPoolRule: pool });
    expect(adopted.includes).toEqual([]);
    expect(adopted.notCandidateExcluded).toEqual([ref]);
    expect(adopted.orIncludeCount).toBe(adjudicated ? 0 : 1);
    expect(adopted.adjudicationExcluded).toEqual([]);
    expect(planTiabImport({ adopted, studies: [], documents: [] }).notCandidateExcluded).toEqual([ref]);
    expect(resolveAdoptedReferences([ref], [tiab()], null, { ...config, fulltextPoolRule: pool }).includes).toEqual([ref]);
  });

  test('プールの LLM は全文採用ラウンドと無関係で、文献ごとに判定する', () => {
    const refs = [makeRef({ refId: 'r1' }), makeRef({ refId: 'r2' })];
    const decisions = [tiab({ refId: 'r1', reviewerId: 'llm:old' }), makeDecision({ refId: 'r1' }), makeDecision({ refId: 'r2' })];
    const adopted = resolveAdoptedReferences(refs, decisions, 'llm:new', { ...config, activeTiabLlmIds: new Set(['llm:old']), fulltextPoolRule: { version: 1, voters: ['llm:old'], threshold: 1 } });
    expect(adopted.includes).toEqual([refs[0]]);
    expect(adopted.notCandidateExcluded).toEqual([refs[1]]);
    const inactive = resolveAdoptedReferences(refs, decisions, 'llm:new', { ...config, fulltextPoolRule: { version: 1, voters: ['llm:old'], threshold: 1 } });
    expect(inactive.includes).toEqual([]);
    expect(inactive.notCandidateExcluded).toEqual(refs);
    expect(adopted.orIncludeCount).toBe(2);
  });
});
