import { readAllSchemaOutcomes } from '../../../../src/features/schema/schemaOutcomeRepository';
import type { SchemaOutcome } from '../../../../src/domain/schemaOutcome';
jest.mock('../../../../src/features/schema/schemaOutcomeRepository', () => ({ readAllSchemaOutcomes: jest.fn() }));
import { quoteRow } from '../../features/verification/quoteSetFixtures';
import { persistVerifyQuoteSet } from '../../../../src/app/services/verifyService';
import { appendQuoteSetRows, readQuoteSetRows } from '../../../../src/features/verification/quoteSetRepository';
jest.mock('../../../../src/features/verification/quoteSetRepository');
import {
  composeEvidenceByStudy,
  invalidateVerifyTargets,
  latestRunEvidenceByStudy,
  loadVerifyTargets,
  openVerifyStudy,
  persistVerifyArmConfirmation,
  persistVerifyDecision,
  persistVerifyInstanceDeclarations,
  persistVerifyRelocateQuote,
  readVerifyTargetMaterials,
  setVerifyAssignedOnly,
  setVerifyLayoutMode,
  setVerifyPaneLayout,
  syncVerifyTargetProgress,
} from '../../../../src/app/services/verifyService';
import { relocateQuote } from '../../../../src/app/services/relocateQuoteService';
import * as verificationService from '../../../../src/app/services/verificationService';
import {
  resultsCellKeyOf,
  type QueuedDecisionWrite,
  type VerificationDeps,
} from '../../../../src/app/services/verificationService';
import { createInitialState, createStore, type Store, type VerifyTarget } from '../../../../src/app/store';
import type { Decision } from '../../../../src/domain/decision';
import type { DocumentRecord } from '../../../../src/domain/document';
import type { Evidence } from '../../../../src/domain/evidence';
import type { SchemaField } from '../../../../src/domain/schemaField';
import type { SchemaVersion } from '../../../../src/domain/schemaVersion';
import type { StudyRecord } from '../../../../src/domain/study';
import { readDocuments } from '../../../../src/features/documents/documentRepository';
import { readStudies } from '../../../../src/features/documents/studyRepository';
import type { DisposablePdfDocument } from '../../../../src/features/documents/extractTextLayer';
import { buildDashboard } from '../../../../src/features/verification/dashboard';
import type { VerificationData } from '../../../../src/features/verification/types';
import {
  AnnotationConflictError,
  readResultsDataRows,
  readStudyDataSheet,
  upsertResultsDataRows,
  upsertStudyDataRows,
} from '../../../../src/features/extraction/annotationRepository';
import { readEvidenceRows } from '../../../../src/features/extraction/evidenceRepository';
import { readCompletedRunMetas } from '../../../../src/features/extraction/runRepository';
import type { CompletedRunMeta } from '../../../../src/features/extraction/runRepository';
import {
  getSchemaFieldsByVersion,
  listSchemaVersions,
} from '../../../../src/features/schema/schemaRepository';
import {
  appendArmStructureVersion,
  readAllArmStructures,
  readArmStructuresByStudy,
} from '../../../../src/features/verification/armStructureRepository';
import {
  appendDecisionRows,
  readAllDecisions,
} from '../../../../src/features/verification/decisionRepository';
import { getFileBinary, getFileText } from '../../../../src/lib/google/drive';
import { getCurrentUserEmail } from '../../../../src/lib/google/identity';
import type { OfflineQueue } from '../../../../src/lib/storage/offlineQueue';

jest.mock('../../../../src/features/documents/documentRepository', () => ({
  readDocuments: jest.fn(),
}));
jest.mock('../../../../src/features/documents/studyRepository', () => ({
  // resolveActiveStudies は純粋関数なので実物を使う（buildStudySelection が依存する）
  ...jest.requireActual('../../../../src/features/documents/studyRepository'),
  readStudies: jest.fn(),
}));
jest.mock('../../../../src/features/extraction/annotationRepository', () => ({
  ...jest.requireActual('../../../../src/features/extraction/annotationRepository'),
  readResultsDataRows: jest.fn(),
  readStudyDataSheet: jest.fn(),
  upsertResultsDataRows: jest.fn(),
  upsertStudyDataRows: jest.fn(),
}));
jest.mock('../../../../src/features/extraction/evidenceRepository', () => ({
  readEvidenceRows: jest.fn(),
}));
jest.mock('../../../../src/features/extraction/runRepository', () => ({
  // pickLatestCompletedRunByStudy は純粋関数（ソート規約）のため実物を使う
  // （readVerifyTargetMaterials が S7 バッジ注記と同じ関数を再利用しているため。brief 要件）
  ...jest.requireActual('../../../../src/features/extraction/runRepository'),
  readCompletedRunMetas: jest.fn(),
}));
jest.mock('../../../../src/features/schema/schemaRepository', () => ({
  getSchemaFieldsByVersion: jest.fn(),
  listSchemaVersions: jest.fn(),
}));
jest.mock('../../../../src/features/verification/decisionRepository', () => ({
  appendDecisionRows: jest.fn(),
  readAllDecisions: jest.fn(),
}));
jest.mock('../../../../src/features/verification/armStructureRepository', () => ({
  ...jest.requireActual('../../../../src/features/verification/armStructureRepository'),
  appendArmStructureVersion: jest.fn(),
  readAllArmStructures: jest.fn(),
  readArmStructuresByStudy: jest.fn(),
}));
jest.mock('../../../../src/lib/google/drive', () => ({
  getFileBinary: jest.fn(),
  getFileText: jest.fn(),
}));
jest.mock('../../../../src/lib/google/identity', () => ({
  getCurrentUserEmail: jest.fn(),
}));
jest.mock('../../../../src/app/services/relocateQuoteService', () => ({
  relocateQuote: jest.fn(),
}));

const readDocumentsMock = readDocuments as jest.MockedFunction<typeof readDocuments>;
const readStudiesMock = readStudies as jest.MockedFunction<typeof readStudies>;
const readStudyDataSheetMock = readStudyDataSheet as jest.MockedFunction<typeof readStudyDataSheet>;
const readResultsDataRowsMock = readResultsDataRows as jest.MockedFunction<typeof readResultsDataRows>;
const upsertStudyMock = upsertStudyDataRows as jest.MockedFunction<typeof upsertStudyDataRows>;
const upsertResultsMock = upsertResultsDataRows as jest.MockedFunction<typeof upsertResultsDataRows>;
const readEvidenceRowsMock = readEvidenceRows as jest.MockedFunction<typeof readEvidenceRows>;
const readCompletedRunMetasMock = readCompletedRunMetas as jest.MockedFunction<
  typeof readCompletedRunMetas
>;
const getSchemaFieldsMock = getSchemaFieldsByVersion as jest.MockedFunction<
  typeof getSchemaFieldsByVersion
>;
const listSchemaVersionsMock = listSchemaVersions as jest.MockedFunction<typeof listSchemaVersions>;
const appendDecisionsMock = appendDecisionRows as jest.MockedFunction<typeof appendDecisionRows>;
const readAllDecisionsMock = readAllDecisions as jest.MockedFunction<typeof readAllDecisions>;
const appendArmVersionMock = appendArmStructureVersion as jest.MockedFunction<
  typeof appendArmStructureVersion
>;
const readAllArmStructuresMock = readAllArmStructures as jest.MockedFunction<
  typeof readAllArmStructures
>;
const readArmStructuresMock = readArmStructuresByStudy as jest.MockedFunction<
  typeof readArmStructuresByStudy
>;
const getFileBinaryMock = getFileBinary as jest.MockedFunction<typeof getFileBinary>;
const getFileTextMock = getFileText as jest.MockedFunction<typeof getFileText>;
const getCurrentUserEmailMock = getCurrentUserEmail as jest.MockedFunction<
  typeof getCurrentUserEmail
>;
const relocateQuoteMock = relocateQuote as jest.MockedFunction<typeof relocateQuote>;

const ME = 'me@example.com';

function makeDocument(overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  // フェーズ 1 は 1 文書 = 1 study。文書ごとに一意な study_id を自動採番する
  const documentId = overrides.documentId ?? 'doc-1';
  return {
    documentId,
    studyId: `study-${documentId}`,
    documentRole: 'article',
    driveFileId: 'drive-1',
    sourceFileId: 'src-1',
    filename: 'smith2020.pdf',
    pmid: null,
    doi: null,
    textRef: 'https://drive.google.com/file/d/txt-1/view',
    textStatus: 'ok',
    pageCount: 2,
    charCount: 1000,
    importedAt: 't0',
    importedBy: ME,
    note: null,
    excluded: false,
    exclusionReason: null,
    exclusionNote: null,
    excludedAt: null,
    ...overrides,
  };
}

function makeStudy(overrides: Partial<StudyRecord> = {}): StudyRecord {
  return {
    studyId: 'study-doc-1',
    reviewSet: null,
    studyLabel: 'Smith 2020',
    registrationId: null,
    createdAt: 't0',
    createdBy: ME,
    note: null,
    ...overrides,
  };
}

/** documents から一意 study_id を作成順に拾って Studies 行を作る（1 文書 = 1 study） */
function studiesFor(documents: readonly DocumentRecord[]): StudyRecord[] {
  return [...new Set(documents.map((doc) => doc.studyId))].map((studyId) => makeStudy({ studyId }));
}

function makeField(overrides: Partial<SchemaField> = {}): SchemaField {
  return {
    maxQuotes: null,
    multiSelect: null,
    schemaVersion: 1,
    fieldId: 'f-total',
    fieldIndex: 1,
    section: 'methods',
    fieldName: 'sample_size_total',
    fieldLabel: '総サンプルサイズ',
    entityLevel: 'study',
    dataType: 'integer',
    unit: null,
    allowedValues: null,
    required: true,
    extractionInstruction: '総 N を抽出',
    example: null,
    aiGenerated: false,
    note: null,
    ...overrides,
  };
}

function makeEvidence(overrides: Partial<Evidence> = {}): Evidence {
  return {
    quoteTheme: null,
    quoteSeq: null,
    section: null,
    evidenceId: 'ev-1',
    runId: 'run-1',
    studyId: 'study-doc-1',
    documentId: 'doc-1',
    fieldId: 'f-total',
    entityKey: '-',
    value: '120',
    notReported: false,
    quote: 'a total of 120',
    page: 1,
    confidence: 'high',
    anchorStatus: 'exact',
    bboxPage: null,
    bbox: null,
    relocatedFrom: null,
    ...overrides,
  };
}

function makeCompletedRunMeta(overrides: Partial<CompletedRunMeta> = {}): CompletedRunMeta {
  return {
    runId: 'run-1',
    schemaVersion: 1,
    startedAt: 't0',
    studyIds: ['study-doc-1'],
    fieldIds: null,
    warnings: null,
    ...overrides,
  };
}

function makeSchemaVersion(overrides: Partial<SchemaVersion> = {}): SchemaVersion {
  return {
    schemaVersion: 1,
    parentVersion: null,
    protocolVersion: 1,
    createdByType: 'ai_draft',
    createdAt: 't0',
    createdBy: ME,
    note: null,
    ...overrides,
  };
}

function makeDecision(overrides: Partial<Decision> = {}): Decision {
  return {
    decidedAt: 't-now',
    decidedBy: ME,
    studyId: 'study-doc-1',
    fieldId: 'f-total',
    entityKey: '-',
    annotator: ME,
    annotatorType: 'human_with_ai',
    schemaVersion: 1,
    action: 'accept',
    value: '120',
    note: null,
    ...overrides,
  };
}

function makePdf(): DisposablePdfDocument {
  return {
    numPages: 1,
    getPage: jest.fn().mockResolvedValue({
      getViewport: () => ({ width: 612, height: 792 }),
      getTextContent: async () => ({
        items: [
          {
            str: 'a total of 120',
            transform: [1, 0, 0, 1, 0, 700],
            width: 140,
            height: 10,
            hasEOL: false,
          },
        ],
      }),
      cleanup: jest.fn(),
    }),
    destroy: jest.fn().mockResolvedValue(undefined),
  };
}

function makeQueue(): jest.Mocked<OfflineQueue<QueuedDecisionWrite>> {
  return {
    enqueue: jest.fn().mockResolvedValue(undefined),
    flush: jest.fn().mockResolvedValue({ flushedCount: 0, remainingCount: 0 }),
  };
}

/** resolve を外から呼べる保留中 Promise（直列化の順序を検証するための deferred な mock 用） */
function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeDeps(overrides: Partial<VerificationDeps> = {}): VerificationDeps {
  return {
    google: { fetch: jest.fn(), getAccessToken: jest.fn() },
    profile: { getProfileUserInfo: jest.fn() } as unknown as VerificationDeps['profile'],
    loadPdf: jest.fn().mockResolvedValue(makePdf()),
    decisionQueue: makeQueue(),
    newUuid: () => 'uuid-1',
    now: () => 't-now',
    ...overrides,
  };
}

function makeTarget(overrides: Partial<VerifyTarget> = {}): VerifyTarget {
  return {
    quoteEvidence: [],
    study: makeStudy(),
    documents: [makeDocument()],
    evidence: [makeEvidence()],
    fields: [makeField()],
    schemaVersion: 1,
    progress: { decided: 0, total: 1, byTab: [] },
    armWarnings: [],
    aiExtractionStatus: 'extracted',
    ...overrides,
  };
}

function makeStore(patch: {
  withProject?: boolean;
  documents?: DocumentRecord[] | null;
  studies?: StudyRecord[] | null;
  verify?: Partial<ReturnType<typeof createInitialState>['verify']>;
  role?: ReturnType<typeof createInitialState>['role']['role'];
}): Store {
  const state = createInitialState();
  state.reviewSets.sets = [];
  if (patch.withProject !== false) {
    state.currentProject = {
      projectId: 'p1',
      spreadsheetId: 'sheet-1',
      driveFolderId: 'folder-1',
      name: 'テスト SR',
    };
  }
  const records = patch.documents ?? null;
  // studies 未指定なら documents から導出してキャッシュ（readStudies を呼ばない）。
  // documents が null のときは studies も null（readStudies 経路のテスト用）
  const studies =
    patch.studies !== undefined ? patch.studies : records === null ? null : studiesFor(records);
  state.documents = { ...state.documents, records, studies };
  state.verify = { ...state.verify, ...(patch.verify ?? {}) };
  if (patch.role !== undefined) {
    state.role = { ...state.role, role: patch.role };
  }
  return createStore(state);
}

beforeEach(() => {
  jest.mocked(readAllSchemaOutcomes).mockResolvedValue([]);
  jest.mocked(readQuoteSetRows).mockResolvedValue([]);
  readEvidenceRowsMock.mockResolvedValue([makeEvidence()]);
  readCompletedRunMetasMock.mockResolvedValue([makeCompletedRunMeta()]);
  readAllDecisionsMock.mockResolvedValue([]);
  readAllDecisionsMock.mockResolvedValue([]);
  readStudyDataSheetMock.mockResolvedValue({ fieldNames: [], rows: [] });
  readResultsDataRowsMock.mockResolvedValue([]);
  readAllArmStructuresMock.mockResolvedValue([]);
  readArmStructuresMock.mockResolvedValue([]);
  getSchemaFieldsMock.mockResolvedValue([makeField()]);
  listSchemaVersionsMock.mockResolvedValue([]);
  getCurrentUserEmailMock.mockResolvedValue(ME);
  getFileBinaryMock.mockResolvedValue(new ArrayBuffer(8));
  getFileTextMock.mockResolvedValue('');
  readStudiesMock.mockResolvedValue([makeStudy()]);
});

test.each(['owner', 'reviewer_independent'] as const)('現行一覧を対象読込時に解決し、study 切替では再取得しない: %s', async (role) => {
  jest.mocked(readAllSchemaOutcomes).mockResolvedValue([{ aliases: [] as string[], schemaVersion: 2, outcomeId: 'pain' } as SchemaOutcome]);
  listSchemaVersionsMock.mockResolvedValue([2, 1].map((schemaVersion) => ({ schemaVersion } as SchemaVersion)));
  getSchemaFieldsMock.mockResolvedValue([makeField({ entityLevel: 'outcome_result' })]);
  const store = makeStore({ documents: [makeDocument()], role });
  await loadVerifyTargets(store, makeDeps());
  expect(store.getState().verify.targets?.[0]?.outcomeList?.currentIds).toEqual(new Set(['pain']));
  await openVerifyStudy(store, makeDeps(), 'study-doc-1');
  await openVerifyStudy(store, makeDeps(), 'study-doc-1');
  expect(store.getState().verify.verification?.outcomeList?.schemaVersion).toBe(2);
  expect(readAllSchemaOutcomes).toHaveBeenCalledTimes(1);
  expect(listSchemaVersionsMock).toHaveBeenCalledTimes(1);
});

test('アウトカムの一覧があっても確定版が無ければ、一覧は使わない', async () => {
  jest.mocked(readAllSchemaOutcomes).mockResolvedValue([{ aliases: [] as string[], schemaVersion: 2, outcomeId: 'pain' } as SchemaOutcome]);
  listSchemaVersionsMock.mockResolvedValue([]);
  getSchemaFieldsMock.mockResolvedValue([makeField({ entityLevel: 'outcome_result' })]);
  const store = makeStore({ documents: [makeDocument()], role: 'owner' });
  await loadVerifyTargets(store, makeDeps());
  expect(store.getState().verify.targets?.[0]?.outcomeList).toBeNull();
  expect(listSchemaVersionsMock).toHaveBeenCalledTimes(1);
});

describe('latestRunEvidenceByStudy', () => {
  test('study ごとに最後に現れた run の Evidence だけを残す', () => {
    const map = latestRunEvidenceByStudy(
      [
        makeEvidence({ evidenceId: 'a', studyId: 'study-1', runId: 'run-1' }),
        makeEvidence({ evidenceId: 'b', studyId: 'study-2', runId: 'run-1' }),
        makeEvidence({ evidenceId: 'c', studyId: 'study-1', runId: 'run-2' }), // study-1 の新しい run
        makeEvidence({ evidenceId: 'd', studyId: 'study-1', runId: 'run-2', fieldId: 'f-2' }),
      ],
      new Set(['run-1', 'run-2']),
    );
    expect(map.get('study-1')?.runId).toBe('run-2');
    expect(map.get('study-1')?.evidence.map((item) => item.evidenceId)).toEqual(['c', 'd']);
    expect(map.get('study-2')?.runId).toBe('run-1');
  });

  test('ExtractionRuns に無い run の Evidence（孤児）は対象外とし、既知 run の最新を採る', () => {
    const map = latestRunEvidenceByStudy(
      [
        makeEvidence({ evidenceId: 'a', studyId: 'study-1', runId: 'run-1' }),
        makeEvidence({ evidenceId: 'b', studyId: 'study-1', runId: 'run-orphan' }), // 中断の孤児（最後に現れる）
        makeEvidence({ evidenceId: 'c', studyId: 'study-2', runId: 'run-orphan' }),
      ],
      new Set(['run-1']),
    );
    // study-1 は孤児を無視して既知の run-1 を表示、study-2 は孤児しかないため未抽出扱い
    expect(map.get('study-1')?.runId).toBe('run-1');
    expect(map.get('study-1')?.evidence.map((item) => item.evidenceId)).toEqual(['a']);
    expect(map.has('study-2')).toBe(false);
  });
});

describe('composeEvidenceByStudy（issue #80: run 単位のフィールド選択に対応した field 単位合成ビュー）', () => {
  test('空 field_ids（旧行）= 全項目として合成される（後方互換）', () => {
    const byStudy = composeEvidenceByStudy(
      [
        makeEvidence({ evidenceId: 'a', studyId: 'study-1', runId: 'run-1', fieldId: 'f-a' }),
        makeEvidence({ evidenceId: 'b', studyId: 'study-1', runId: 'run-1', fieldId: 'f-b' }),
      ],
      [makeCompletedRunMeta({ runId: 'run-1', fieldIds: null })],
    );
    expect(byStudy.get('study-1')?.evidence.map((item) => item.evidenceId).sort()).toEqual([
      'a',
      'b',
    ]);
  });

  test('サブセット run が最新になっても、過去 run の他 field の Evidence が見え続ける', () => {
    const byStudy = composeEvidenceByStudy(
      [
        // run-1（旧・全項目）: f-a, f-b
        makeEvidence({ evidenceId: 'old-a', studyId: 'study-1', runId: 'run-1', fieldId: 'f-a', value: 'old-a' }),
        makeEvidence({ evidenceId: 'old-b', studyId: 'study-1', runId: 'run-1', fieldId: 'f-b', value: 'old-b' }),
        // run-2（新・f-a のみのサブセット再抽出）
        makeEvidence({ evidenceId: 'new-a', studyId: 'study-1', runId: 'run-2', fieldId: 'f-a', value: 'new-a' }),
      ],
      [
        makeCompletedRunMeta({ runId: 'run-1', startedAt: 't1', fieldIds: null }),
        makeCompletedRunMeta({ runId: 'run-2', startedAt: 't2', fieldIds: ['f-a'] }),
      ],
    );
    const entry = byStudy.get('study-1');
    // f-b は run-2 の対象外なので run-1（過去 run）の値のまま見え続ける
    expect(entry?.evidence.find((item) => item.fieldId === 'f-b')?.evidenceId).toBe('old-b');
    // f-a は run-2（最新）の値に置き換わる（次のテストで詳細確認）
    expect(entry?.evidence.find((item) => item.fieldId === 'f-a')?.evidenceId).toBe('new-a');
    // schemaVersion / runId は「study を含む最新の完了 run」= run-2 を採用する
    expect(entry?.runId).toBe('run-2');
  });

  test('サブセット run に含まれる field は、過去 run の値ではなく最新 run の値に置き換わる', () => {
    const byStudy = composeEvidenceByStudy(
      [
        makeEvidence({ evidenceId: 'old-a', studyId: 'study-1', runId: 'run-1', fieldId: 'f-a', value: '古い値' }),
        makeEvidence({ evidenceId: 'new-a', studyId: 'study-1', runId: 'run-2', fieldId: 'f-a', value: '新しい値' }),
      ],
      [
        makeCompletedRunMeta({ runId: 'run-1', startedAt: 't1', fieldIds: null }),
        makeCompletedRunMeta({ runId: 'run-2', startedAt: 't2', fieldIds: ['f-a'] }),
      ],
    );
    const evidence = byStudy.get('study-1')?.evidence ?? [];
    expect(evidence).toHaveLength(1);
    expect(evidence[0]).toMatchObject({ evidenceId: 'new-a', value: '新しい値' });
  });

  test('選定 run に当該 field の Evidence が 0 件のとき、古い run へフォールバックしない', () => {
    const byStudy = composeEvidenceByStudy(
      [
        // run-1（旧・全項目）: f-a に Evidence あり
        makeEvidence({ evidenceId: 'old-a', studyId: 'study-1', runId: 'run-1', fieldId: 'f-a' }),
        // run-2（新・f-a と f-b を対象にしたが、f-a は破棄されて 0 件。f-b のみ Evidence が残る）
        makeEvidence({ evidenceId: 'new-b', studyId: 'study-1', runId: 'run-2', fieldId: 'f-b' }),
      ],
      [
        makeCompletedRunMeta({ runId: 'run-1', startedAt: 't1', fieldIds: null }),
        makeCompletedRunMeta({ runId: 'run-2', startedAt: 't2', fieldIds: ['f-a', 'f-b'] }),
      ],
    );
    const evidence = byStudy.get('study-1')?.evidence ?? [];
    // f-a は run-2（最新の対象 run）に 0 件のため、run-1 のフォールバックはせず出力されない
    expect(evidence.find((item) => item.fieldId === 'f-a')).toBeUndefined();
    expect(evidence.find((item) => item.fieldId === 'f-b')?.evidenceId).toBe('new-b');
  });

  test('ExtractionRuns に無い run_id（孤児 Evidence）は除外する', () => {
    const byStudy = composeEvidenceByStudy(
      [
        makeEvidence({ evidenceId: 'a', studyId: 'study-1', runId: 'run-1' }),
        makeEvidence({ evidenceId: 'orphan', studyId: 'study-1', runId: 'run-orphan' }),
        makeEvidence({ evidenceId: 'b', studyId: 'study-2', runId: 'run-orphan' }),
      ],
      [makeCompletedRunMeta({ runId: 'run-1' })],
    );
    expect(byStudy.get('study-1')?.evidence.map((item) => item.evidenceId)).toEqual(['a']);
    // study-2 は孤児 run しかないため一覧に出ない（未抽出扱い）
    expect(byStudy.has('study-2')).toBe(false);
  });

  test('Evidence 内の run 出現順が新→旧でも、field 単位の勝者選定は started_at で正しく最新を選ぶ', () => {
    // evidence 配列としては run-2（新）の行が先・run-1（旧）の行が後という、
    // シート追記順とは逆の並びを渡す（孤児や再読込順の揺れを想定した頑健性の確認）
    const byStudy = composeEvidenceByStudy(
      [
        makeEvidence({ evidenceId: 'new', studyId: 'study-1', runId: 'run-2', fieldId: 'f-a', value: '新しい' }),
        makeEvidence({ evidenceId: 'old', studyId: 'study-1', runId: 'run-1', fieldId: 'f-a', value: '古い' }),
      ],
      [
        makeCompletedRunMeta({ runId: 'run-1', startedAt: 't1' }),
        makeCompletedRunMeta({ runId: 'run-2', startedAt: 't2' }),
      ],
    );
    const evidence = byStudy.get('study-1')?.evidence ?? [];
    expect(evidence).toEqual([expect.objectContaining({ evidenceId: 'new', value: '新しい' })]);
  });

  test('completedRuns の配列順が新→旧でも started_at で正しく並べ替えて最新を選ぶ', () => {
    // 配列としては run-2（新）が先・run-1（旧）が後という、シート行順とは逆の並びを渡す
    const byStudy = composeEvidenceByStudy(
      [
        makeEvidence({ evidenceId: 'old', studyId: 'study-1', runId: 'run-1', fieldId: 'f-a', value: '古い' }),
        makeEvidence({ evidenceId: 'new', studyId: 'study-1', runId: 'run-2', fieldId: 'f-a', value: '新しい' }),
      ],
      [
        makeCompletedRunMeta({ runId: 'run-2', startedAt: 't2' }),
        makeCompletedRunMeta({ runId: 'run-1', startedAt: 't1' }),
      ],
    );
    const evidence = byStudy.get('study-1')?.evidence ?? [];
    expect(evidence).toEqual([expect.objectContaining({ evidenceId: 'new', value: '新しい' })]);
  });

  test('started_at が null・同値の run は安定ソートでシート行順を保つ', () => {
    // 3 つの run がすべて同じ startedAt（またはいずれも null）。配列の並び順（= シート行順）が
    // そのまま新旧順になり、末尾（配列で最後）の run が最新として選ばれる
    const byStudy = composeEvidenceByStudy(
      [
        makeEvidence({ evidenceId: 'a', studyId: 'study-1', runId: 'run-1', fieldId: 'f-a', value: '1番目' }),
        makeEvidence({ evidenceId: 'b', studyId: 'study-1', runId: 'run-2', fieldId: 'f-a', value: '2番目' }),
        makeEvidence({ evidenceId: 'c', studyId: 'study-1', runId: 'run-3', fieldId: 'f-a', value: '3番目' }),
      ],
      [
        makeCompletedRunMeta({ runId: 'run-1', startedAt: null }),
        makeCompletedRunMeta({ runId: 'run-2', startedAt: null }),
        makeCompletedRunMeta({ runId: 'run-3', startedAt: null }),
      ],
    );
    const evidence = byStudy.get('study-1')?.evidence ?? [];
    expect(evidence).toEqual([expect.objectContaining({ evidenceId: 'c', value: '3番目' })]);
  });

  test('running 行のみ（未完了）の run は対象外（readCompletedRunMetas が完了行しか返さない前提）', () => {
    // readCompletedRunMetas は完了行のみを返すため、completedRuns に running 専用の run は
    // 現れない。その状態で当該 run_id の Evidence が来た場合は孤児と同じ扱いになることを確認する
    // （従来は中断 run の flush 済み Evidence も S8/S9 に表示されていたが、issue #80 で
    // 意図的に除外へ厳格化した。composeEvidenceByStudy の doc コメント参照）
    const byStudy = composeEvidenceByStudy(
      [makeEvidence({ evidenceId: 'a', studyId: 'study-1', runId: 'run-running-only' })],
      [], // 完了 run が 1 件も無い
    );
    expect(byStudy.size).toBe(0);
  });

  test('同一 run 内の複数エンティティ（arm 等）の Evidence はまとめて採用される', () => {
    const byStudy = composeEvidenceByStudy(
      [
        makeEvidence({ evidenceId: 'arm-1', studyId: 'study-1', runId: 'run-1', fieldId: 'f-arm', entityKey: 'arm:1' }),
        makeEvidence({ evidenceId: 'arm-2', studyId: 'study-1', runId: 'run-1', fieldId: 'f-arm', entityKey: 'arm:2' }),
      ],
      [makeCompletedRunMeta({ runId: 'run-1', fieldIds: ['f-arm'] })],
    );
    expect(byStudy.get('study-1')?.evidence.map((item) => item.evidenceId).sort()).toEqual([
      'arm-1',
      'arm-2',
    ]);
  });

  test('armWarnings: 最新完了 run の warnings から当該 study ぶんだけを抜き出す（issue #106）', () => {
    const warningOfStudy1 = {
      kind: 'arm_completeness' as const,
      studyId: 'study-1',
      section: null,
      expectedArmKeys: ['arm:1', 'arm:2'],
      missingItems: [{ armKey: 'arm:2', fieldId: 'f-a' }],
    };
    const warningOfStudy2 = { ...warningOfStudy1, studyId: 'study-2' };
    const byStudy = composeEvidenceByStudy(
      [
        // run-1（旧）にも warnings があるが、最新 run（run-2）の warnings だけを使う
        makeEvidence({ evidenceId: 'old', studyId: 'study-1', runId: 'run-1', fieldId: 'f-a' }),
        makeEvidence({ evidenceId: 'new', studyId: 'study-1', runId: 'run-2', fieldId: 'f-a' }),
        makeEvidence({ evidenceId: 's2', studyId: 'study-2', runId: 'run-2', fieldId: 'f-a' }),
      ],
      [
        makeCompletedRunMeta({
          runId: 'run-1',
          startedAt: 't1',
          warnings: [{ ...warningOfStudy1, expectedArmKeys: ['arm:9'] }],
        }),
        makeCompletedRunMeta({
          runId: 'run-2',
          startedAt: 't2',
          warnings: [warningOfStudy1, warningOfStudy2],
        }),
      ],
    );
    expect(byStudy.get('study-1')?.armWarnings).toEqual([warningOfStudy1]);
    expect(byStudy.get('study-2')?.armWarnings).toEqual([warningOfStudy2]);
  });

  test('armWarnings: 最新完了 run の warnings が null（警告なし）なら空配列', () => {
    const byStudy = composeEvidenceByStudy(
      [makeEvidence({ evidenceId: 'a', studyId: 'study-1', runId: 'run-1' })],
      [makeCompletedRunMeta({ runId: 'run-1', warnings: null })],
    );
    expect(byStudy.get('study-1')?.armWarnings).toEqual([]);
  });
});

describe('loadVerifyTargets', () => {
  test('Evidence がある study を進捗チップ付きで組み立てる（Evidence なし study は除外）', async () => {
    const store = makeStore({
      documents: [makeDocument(), makeDocument({ documentId: 'doc-no-evidence' })],
    });
    readAllDecisionsMock.mockResolvedValue([
      makeDecision(),
      makeDecision({ studyId: 'study-doc-other' }), // 他 study の判定は数えない
      makeDecision({ annotator: 'other@example.com', fieldId: 'f-x' }), // 他人の判定は数えない
    ]);
    await loadVerifyTargets(store, makeDeps());
    const { verify } = store.getState();
    expect(verify.loading).toBe(false);
    expect(verify.targets).toHaveLength(1);
    expect(verify.targets?.[0]).toMatchObject({
      schemaVersion: 1,
      progress: { decided: 1, total: 1 },
    });
    expect(verify.targets?.[0]?.study.studyId).toBe('study-doc-1');
    expect(verify.targets?.[0]?.documents.map((doc) => doc.documentId)).toEqual(['doc-1']);
  });

  test('直近 run の arm completeness 警告を target.armWarnings へ渡す（issue #106）', async () => {
    const warning = {
      kind: 'arm_completeness' as const,
      studyId: 'study-doc-1',
      section: null,
      expectedArmKeys: ['arm:1', 'arm:2'],
      missingItems: [{ armKey: 'arm:2', fieldId: 'f-total' }],
    };
    readCompletedRunMetasMock.mockResolvedValue([makeCompletedRunMeta({ warnings: [warning] })]);
    const store = makeStore({ documents: [makeDocument()] });
    await loadVerifyTargets(store, makeDeps());
    expect(store.getState().verify.targets?.[0]?.armWarnings).toEqual([warning]);
  });

  test('同じ schema_version の fields 読み出しはキャッシュする', async () => {
    const store = makeStore({
      documents: [makeDocument(), makeDocument({ documentId: 'doc-2' })],
    });
    readEvidenceRowsMock.mockResolvedValue([
      makeEvidence(),
      makeEvidence({ evidenceId: 'ev-2', studyId: 'study-doc-2', documentId: 'doc-2' }),
    ]);
    await loadVerifyTargets(store, makeDeps());
    expect(getSchemaFieldsMock).toHaveBeenCalledTimes(1);
    expect(store.getState().verify.targets).toHaveLength(2);
  });

  test('文献一覧が未読込なら readDocuments で解決する', async () => {
    const store = makeStore({ documents: null });
    readDocumentsMock.mockResolvedValue([makeDocument()]);
    await loadVerifyTargets(store, makeDeps());
    expect(readDocumentsMock).toHaveBeenCalledWith('sheet-1', expect.anything());
    expect(store.getState().verify.targets).toHaveLength(1);
  });

  test('読込済み・読込中・プロジェクト未選択はスキップし、force で再読込する', async () => {
    await loadVerifyTargets(makeStore({ withProject: false }), makeDeps());
    expect(readEvidenceRowsMock).not.toHaveBeenCalled();

    const loading = makeStore({ verify: { loading: true } });
    await loadVerifyTargets(loading, makeDeps());
    expect(readEvidenceRowsMock).not.toHaveBeenCalled();

    const loaded = makeStore({ documents: [makeDocument()], verify: { targets: [] } });
    await loadVerifyTargets(loaded, makeDeps());
    expect(readEvidenceRowsMock).not.toHaveBeenCalled();
    await loadVerifyTargets(loaded, makeDeps(), { force: true });
    expect(readEvidenceRowsMock).toHaveBeenCalledTimes(1);
  });

  test('ExtractionRuns に無い run_id（孤児 Evidence）はエラーにせず未抽出として除外する', async () => {
    const store = makeStore({ documents: [makeDocument()] });
    readCompletedRunMetasMock.mockResolvedValue([]);
    await loadVerifyTargets(store, makeDeps());
    expect(store.getState().verify.loadError).toBeNull();
    expect(store.getState().verify.targets).toHaveLength(0);
    expect(store.getState().verify.loading).toBe(false);
  });

  test('読み込み失敗は loadError（Error 以外は文字列化）', async () => {
    const store = makeStore({ documents: [makeDocument()] });
    readEvidenceRowsMock.mockRejectedValue('壊れた応答');
    await loadVerifyTargets(store, makeDeps());
    expect(store.getState().verify.loadError).toBe('壊れた応答');
  });

  test('email 不明（null）は空文字 annotator として進捗を数える', async () => {
    const store = makeStore({ documents: [makeDocument()] });
    getCurrentUserEmailMock.mockResolvedValue(null);
    readAllDecisionsMock.mockResolvedValue([makeDecision()]); // ME の判定は数えない
    await loadVerifyTargets(store, makeDeps());
    expect(store.getState().verify.targets?.[0]?.progress).toEqual({
      decided: 0,
      total: 1,
      byTab: [{ tab: 'study', decided: 0, total: 1 }],
    });
  });

  test('ArmStructures の確定 arm を進捗分母に含める', async () => {
    const store = makeStore({ documents: [makeDocument()] });
    getSchemaFieldsMock.mockResolvedValue([
      makeField({ fieldId: 'f-arm', fieldName: 'arm_n', entityLevel: 'arm' }),
    ]);
    readEvidenceRowsMock.mockResolvedValue([makeEvidence({ fieldId: 'f-total' })]);
    readAllArmStructuresMock.mockResolvedValue([
      {
        studyId: 'study-doc-1',
        version: 1,
        armKey: 'arm:1',
        armName: '介入群',
        annotator: ME,
        annotatorType: 'human_with_ai',
        confirmedAt: 't0',
        note: null,
      },
    ]);
    await loadVerifyTargets(store, makeDeps());
    expect(store.getState().verify.targets?.[0]?.progress).toEqual({
      decided: 0,
      total: 1,
      byTab: [{ tab: 'arm', decided: 0, total: 1 }],
    });
  });
});

describe('invalidateVerifyTargets', () => {
  test('読込済みキャッシュをリセットし、表示中 PDF を解放する（PR #190: 抽出完了時に呼ぶ）', () => {
    const disposePdf = jest.fn().mockResolvedValue(undefined);
    const store = makeStore({
      verify: {
        targets: [],
        selectedStudyId: 'study-doc-1',
        verification: { disposePdf } as unknown as VerificationData,
        verifyError: '前回のエラー',
        loadError: '前回の読込エラー',
        studyValues: { field: '1' },
        studyRowUpdatedAt: 't1',
        resultsRowUpdatedAt: { 'entity:field': 't2' },
        conflictMessage: '競合しています',
        // 触らないはずの項目（PR #190 の指示どおり据え置きを確認する）
        loading: true,
        queuedDecisions: 3,
        layoutMode: 'list',
      },
    });
    invalidateVerifyTargets(store);
    const { verify } = store.getState();
    expect(disposePdf).toHaveBeenCalledTimes(1);
    expect(verify.targets).toBeNull();
    expect(verify.selectedStudyId).toBeNull();
    expect(verify.verification).toBeNull();
    expect(verify.verifyError).toBeNull();
    expect(verify.loadError).toBeNull();
    expect(verify.studyValues).toBeNull();
    expect(verify.studyRowUpdatedAt).toBeNull();
    expect(verify.resultsRowUpdatedAt).toEqual({});
    expect(verify.conflictMessage).toBeNull();
    // loading / queuedDecisions / layoutMode は触らない
    expect(verify.loading).toBe(true);
    expect(verify.queuedDecisions).toBe(3);
    expect(verify.layoutMode).toBe('list');
  });

  test('表示中の検証データが無い（verification: null）ときも disposePdf を呼ばず安全に無効化する', () => {
    const store = makeStore({ verify: { targets: [] } });
    expect(() => invalidateVerifyTargets(store)).not.toThrow();
    expect(store.getState().verify.targets).toBeNull();
  });
});

test.each(['owner', 'reviewer_with_ai'] as const)('抽出版を保ち最新版の役割を同じ版の研究で共有する: %s', async (role) => {
  const store = makeStore({ documents: [makeDocument(), makeDocument({ documentId: 'doc-2' })], role });
  readEvidenceRowsMock.mockResolvedValue([
    makeEvidence(),
    makeEvidence({ evidenceId: 'ev-2', studyId: 'study-doc-2', documentId: 'doc-2' }),
  ]);
  const consistencyRole = { role: 'total', group: null } as const;
  listSchemaVersionsMock.mockResolvedValue([makeSchemaVersion({ schemaVersion: 2 }), makeSchemaVersion()]);
  getSchemaFieldsMock.mockImplementation(async (_, version) => version === 1 ? [makeField()] :
    [makeField({ schemaVersion: 2, fieldName: 'renamed', consistencyRole })]);
  const { materials } = await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1');
  expect(materials[0]?.target.schemaVersion).toBe(1);
  expect(materials[0]?.target.fields).toEqual([makeField({ consistencyRole })]);
  expect(materials[1]?.target.fields).toBe(materials[0]?.target.fields);
  expect(listSchemaVersionsMock).toHaveBeenCalledTimes(1);
  expect(getSchemaFieldsMock).toHaveBeenCalledTimes(2);
});

test('抽出版が最新版なら読み込んだ項目をそのまま使う', async () => {
  const store = makeStore({ documents: [makeDocument()] });
  const fields = [makeField()];
  listSchemaVersionsMock.mockResolvedValue([makeSchemaVersion()]);
  getSchemaFieldsMock.mockResolvedValue(fields);
  const { materials } = await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1');
  expect(materials[0]?.target.fields).toBe(fields);
  expect(getSchemaFieldsMock).toHaveBeenCalledTimes(1);
});

test('異なる抽出版の研究でも最新版の項目を一度だけ取得する', async () => {
  const store = makeStore({ documents: [makeDocument(), makeDocument({ documentId: 'doc-2' })] });
  readCompletedRunMetasMock.mockResolvedValue([
    makeCompletedRunMeta(),
    makeCompletedRunMeta({ runId: 'run-2', schemaVersion: 2, studyIds: ['study-doc-2'] }),
  ]);
  listSchemaVersionsMock.mockResolvedValue([3, 2, 1].map((schemaVersion) => makeSchemaVersion({ schemaVersion })));
  const { materials } = await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1');
  expect(materials.map(({ target }) => target.schemaVersion)).toEqual([1, 2]);
  expect(getSchemaFieldsMock.mock.calls.map(([, version]) => version).sort()).toEqual([1, 2, 3]);
  expect(listSchemaVersionsMock).toHaveBeenCalledTimes(1);
});

describe('readVerifyTargetMaterials: AI 抽出結果なしの study（no_result）', () => {
  test('完了 run の対象だが Evidence が 1 行も無い study は一覧に出て aiExtractionStatus が no_result になる', async () => {
    const store = makeStore({ documents: [makeDocument()] });
    readEvidenceRowsMock.mockResolvedValue([]); // 抽出は完了したが Evidence が 0 行（応答の途中打ち切り・空応答等の全滅）
    readCompletedRunMetasMock.mockResolvedValue([makeCompletedRunMeta({ studyIds: ['study-doc-1'] })]);
    const { materials } = await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1');
    expect(materials).toHaveLength(1);
    expect(materials[0]?.target).toMatchObject({
      aiExtractionStatus: 'no_result',
      evidence: [],
      armWarnings: [],
      schemaVersion: 1,
    });
    // 群構成・進捗（study レベル項目は入力可）は通常の study と同じ組み立て方
    expect(materials[0]?.target.progress).toEqual({
      decided: 0,
      total: 1,
      byTab: [{ tab: 'study', decided: 0, total: 1 }],
    });
  });

  test('Evidence がある study は従来どおり aiExtractionStatus が extracted になる（既存挙動の回帰確認）', async () => {
    const store = makeStore({ documents: [makeDocument()] });
    // beforeEach の既定どおり Evidence あり
    const { materials } = await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1');
    expect(materials[0]?.target.aiExtractionStatus).toBe('extracted');
  });

  test('running 行のみ（中断）で完了行がない run しか含まない study は一覧に出ない（既存規約の維持）', async () => {
    const store = makeStore({ documents: [makeDocument()] });
    readEvidenceRowsMock.mockResolvedValue([]);
    // readCompletedRunMetas は completed 行のみを返す実装のため、running 行しかない run は
    // ここに 1 件も現れない（= 中断 run の study はこの経路では検出しようがなく、従来どおり除外）
    readCompletedRunMetasMock.mockResolvedValue([]);
    const { materials } = await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1');
    expect(materials).toHaveLength(0);
  });

  test('同一 study が複数の完了 run に含まれるとき、schemaVersion は最新 run のものになる（started_at 同値はシート行順。pickLatestCompletedRunByStudy を再利用）', async () => {
    const store = makeStore({ documents: [makeDocument()] });
    readEvidenceRowsMock.mockResolvedValue([]);
    readCompletedRunMetasMock.mockResolvedValue([
      makeCompletedRunMeta({ runId: 'run-old', schemaVersion: 1, startedAt: null, studyIds: ['study-doc-1'] }),
      makeCompletedRunMeta({ runId: 'run-new', schemaVersion: 2, startedAt: null, studyIds: ['study-doc-1'] }),
    ]);
    const { materials } = await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1');
    expect(materials[0]?.target.schemaVersion).toBe(2);
    expect(getSchemaFieldsMock).toHaveBeenCalledWith('sheet-1', 2, expect.anything());
  });

  test('study_ids が空の完了 run（他用途）が混在しても壊れない', async () => {
    const store = makeStore({ documents: [makeDocument()] });
    readEvidenceRowsMock.mockResolvedValue([]);
    readCompletedRunMetasMock.mockResolvedValue([
      makeCompletedRunMeta({ runId: 'run-empty', studyIds: [] }),
      makeCompletedRunMeta({ runId: 'run-1', studyIds: ['study-doc-1'] }),
    ]);
    const { materials } = await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1');
    expect(materials).toHaveLength(1);
    expect(materials[0]?.target.aiExtractionStatus).toBe('no_result');
  });

  test('全 study が no_result（Evidence 0 行）のときも一覧を組める', async () => {
    const store = makeStore({
      documents: [makeDocument(), makeDocument({ documentId: 'doc-2' })],
    });
    readEvidenceRowsMock.mockResolvedValue([]);
    readCompletedRunMetasMock.mockResolvedValue([
      makeCompletedRunMeta({ studyIds: ['study-doc-1', 'study-doc-2'] }),
    ]);
    const { materials } = await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1');
    expect(materials).toHaveLength(2);
    expect(materials.every((material) => material.target.aiExtractionStatus === 'no_result')).toBe(true);
  });
});

describe('readVerifyTargetMaterials: runStartedAt（dashboard.ts のセル単位 AI 精度算入判定の素材。PR #190 レビュー対応）', () => {
  test('完了 run の run_id → started_at を map で返す（Sheets の追加 GET はしない。既読の completedRuns から作るだけ）', async () => {
    const store = makeStore({ documents: [makeDocument()] });
    // readCompletedRunMetas は raw シート行の空文字を emptyToNull で null 変換済みの
    // CompletedRunMeta（startedAt: string | null）を返す契約（runRepository.ts）。
    // verifyService はその値をそのまま map 化するだけで、ここで再変換はしない
    readCompletedRunMetasMock.mockResolvedValue([
      makeCompletedRunMeta({ runId: 'run-1', startedAt: 't1' }),
      makeCompletedRunMeta({ runId: 'run-2', startedAt: null }), // 旧プロトコルで未記録の run
    ]);
    const { runStartedAt, agreementSource } = await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1');
    // completedRuns の読み出し自体は 1 回のみ（S8 一覧の素材読込と共用。追加の GET はしない）
    expect(readCompletedRunMetasMock).toHaveBeenCalledTimes(1);
    expect(agreementSource?.documents).toEqual([makeDocument()]);
    expect(agreementSource?.evidenceByStudy).toBeInstanceOf(Map);
    expect(runStartedAt.get('run-1')).toBe('t1');
    expect(runStartedAt.get('run-2')).toBeNull();
  });

  test('独立入力モード（reviewer_independent）は空 map（ダッシュボード非対象のため実害なし）', async () => {
    const store = makeStore({ documents: [makeDocument()], role: 'reviewer_independent' });
    listSchemaVersionsMock.mockResolvedValue([makeSchemaVersion()]);
    const { runStartedAt, agreementSource } = await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1');
    expect(agreementSource).toBeUndefined();
    expect(runStartedAt.size).toBe(0);
  });
});

describe('readVerifyTargetMaterials: 独立入力モード（reviewer_independent。design §5.1）', () => {
  test('Evidence / ExtractionRuns を読まず、Studies × 最新確定スキーマから対象一覧を組む', async () => {
    const store = makeStore({ documents: [makeDocument()], role: 'reviewer_independent' });
    listSchemaVersionsMock.mockResolvedValue([
      makeSchemaVersion({ schemaVersion: 2 }),
      makeSchemaVersion({ schemaVersion: 1 }),
    ]);
    const { materials } = await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1');
    expect(readEvidenceRowsMock).not.toHaveBeenCalled();
    expect(readCompletedRunMetasMock).not.toHaveBeenCalled();
    // 最新版（先頭行）で解決する
    expect(getSchemaFieldsMock).toHaveBeenCalledWith('sheet-1', 2, expect.anything());
    expect(materials).toHaveLength(1);
    expect(materials[0]?.target.evidence).toEqual([]);
    expect(materials[0]?.target.quoteEvidence).toEqual([]);
    expect(materials[0]?.target.schemaVersion).toBe(2);
    expect(materials[0]?.target.study.studyId).toBe('study-doc-1');
    // 独立入力モードは AI 抽出の実施状況を一切見せない盲検レビューのため常に 'extracted' 固定
    // （evidence が空でも no_result バナーは出さない）
    expect(materials[0]?.target.aiExtractionStatus).toBe('extracted');
  });

  test('確定済みスキーマが 1 つも無ければ空配列（画面側が空状態メッセージを出す）', async () => {
    const store = makeStore({ documents: [makeDocument()], role: 'reviewer_independent' });
    listSchemaVersionsMock.mockResolvedValue([]);
    const { materials } = await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1');
    expect(materials).toEqual([]);
    expect(getSchemaFieldsMock).not.toHaveBeenCalled();
  });

  test('アクティブ study が 0 件（Studies 未参照）なら空配列', async () => {
    const store = makeStore({ documents: [], role: 'reviewer_independent' });
    listSchemaVersionsMock.mockResolvedValue([makeSchemaVersion()]);
    const { materials } = await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1');
    expect(materials).toEqual([]);
  });

  test('自分の判定・確定済み群構成を進捗へ反映する', async () => {
    const store = makeStore({ documents: [makeDocument()], role: 'reviewer_independent' });
    listSchemaVersionsMock.mockResolvedValue([makeSchemaVersion()]);
    readAllDecisionsMock.mockResolvedValue([makeDecision()]);
    readAllArmStructuresMock.mockResolvedValue([
      {
        studyId: 'study-doc-1',
        version: 1,
        armKey: 'arm:1',
        armName: '介入群',
        annotator: ME,
        annotatorType: 'human_independent',
        confirmedAt: 't0',
        note: null,
      },
      // 他 study の行は自分の study の armStructure に混ざらないことを確認する
      {
        studyId: 'study-doc-other',
        version: 1,
        armKey: 'arm:1',
        armName: '他 study の群',
        annotator: ME,
        annotatorType: 'human_independent',
        confirmedAt: 't0',
        note: null,
      },
    ]);
    const { materials } = await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1');
    expect(materials[0]?.target.progress).toEqual({
      decided: 1,
      total: 1,
      byTab: [{ tab: 'study', decided: 1, total: 1 }],
    });
    expect(materials[0]?.armStructure).toEqual({
      version: 1,
      arms: [{ armKey: 'arm:1', armName: '介入群' }],
    });
  });

  test('owner / reviewer_with_ai は従来どおり Evidence 起点（role 省略時は owner）', async () => {
    const store = makeStore({ documents: [makeDocument()] });
    await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1');
    expect(readEvidenceRowsMock).toHaveBeenCalled();
    expect(listSchemaVersionsMock).toHaveBeenCalledTimes(1);
  });

  test('email 不明（null）は空文字 annotator として進捗を数える', async () => {
    const store = makeStore({ documents: [makeDocument()], role: 'reviewer_independent' });
    listSchemaVersionsMock.mockResolvedValue([makeSchemaVersion()]);
    getCurrentUserEmailMock.mockResolvedValue(null);
    readAllDecisionsMock.mockResolvedValue([makeDecision()]); // ME の判定は数えない
    const { materials } = await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1');
    expect(materials[0]?.target.progress).toEqual({
      decided: 0,
      total: 1,
      byTab: [{ tab: 'study', decided: 0, total: 1 }],
    });
  });
});

describe('openVerifyStudy', () => {
  test('検証データ束を読み込み、selectedStudyId と studyValues を反映する', async () => {
    const store = makeStore({ verify: { targets: [makeTarget()] } });
    readStudyDataSheetMock.mockResolvedValue({
      fieldNames: ['sample_size_total'],
      rows: [
        {
          studyId: 'study-doc-1',
          annotator: ME,
          annotatorType: 'human_with_ai',
          schemaVersion: 1,
          runId: null,
          updatedAt: 't0',
          values: { sample_size_total: '100' },
        },
      ],
    });
    await openVerifyStudy(store, makeDeps(), 'study-doc-1');
    const { verify } = store.getState();
    expect(verify.selectedStudyId).toBe('study-doc-1');
    expect(verify.verifyLoading).toBe(false);
    expect(verify.verification?.annotator).toBe(ME);
    expect(verify.verification?.armStructure).toBeNull();
    expect(verify.verification?.documents.map((doc) => doc.document.documentId)).toEqual(['doc-1']);
    expect(verify.studyValues).toEqual({ sample_size_total: '100' });
    // bundle 組み立て時点では PDF を 1 件も読まない（issue #28 案3）。extracted_texts のみ先読み
    expect(getFileBinaryMock).not.toHaveBeenCalled();
    expect(getFileTextMock).toHaveBeenCalled();
    // レイアウトモードは検証データ束の読込時に settingsStore から読む（issue #38。未設定は既定 focus）
    expect(verify.layoutMode).toBe('focus');
    // 楽観ロックのトークン（issue #64）は bundle の値をそのまま反映する
    expect(verify.studyRowUpdatedAt).toBe('t0');
  });

  test('データ束読込のたびに楽観ロックのトークン・競合バナーをリセットしてから読み直す（issue #64）', async () => {
    const store = makeStore({
      verify: {
        targets: [makeTarget()],
        studyRowUpdatedAt: 'stale',
        resultsRowUpdatedAt: { stale: 'stale' },
        conflictMessage: '前回の競合メッセージ',
      },
    });
    await openVerifyStudy(store, makeDeps(), 'study-doc-1');
    const { verify } = store.getState();
    expect(verify.conflictMessage).toBeNull();
    expect(verify.studyRowUpdatedAt).toBeNull(); // 自分の行が無いので null
    expect(verify.resultsRowUpdatedAt).toEqual({});
  });

  test('extracted_texts を全文書ぶん先読みし、ページ別テキストへ復元する', async () => {
    const store = makeStore({ verify: { targets: [makeTarget()] } });
    getFileTextMock.mockResolvedValue('page one\fpage two');
    await openVerifyStudy(store, makeDeps(), 'study-doc-1');
    const { verification } = store.getState().verify;
    expect(getFileTextMock).toHaveBeenCalledWith('txt-1', expect.anything());
    expect(verification?.documents[0]?.extractedPages).toEqual([
      { page: 1, text: 'page one' },
      { page: 2, text: 'page two' },
    ]);
  });

  test('textRef が null（no_text_layer）の文書は extracted_texts を読まず空配列にする', async () => {
    const doc = makeDocument({ textRef: null, textStatus: 'no_text_layer' });
    const store = makeStore({
      documents: [doc],
      verify: { targets: [makeTarget({ documents: [doc] })] },
    });
    await openVerifyStudy(store, makeDeps(), 'study-doc-1');
    const { verification } = store.getState().verify;
    expect(getFileTextMock).not.toHaveBeenCalled();
    expect(verification?.documents[0]?.extractedPages).toEqual([]);
    expect(verification?.documents[0]?.extractedTextError).toBeNull();
  });

  test('extracted_texts の読込失敗は空配列 + extractedTextError に留め、bundle 全体は失敗させない', async () => {
    const store = makeStore({ verify: { targets: [makeTarget()] } });
    getFileTextMock.mockRejectedValue(new Error('403 forbidden'));
    await openVerifyStudy(store, makeDeps(), 'study-doc-1');
    const { verify } = store.getState();
    expect(verify.verifyError).toBeNull();
    expect(verify.verification?.documents[0]?.extractedPages).toEqual([]);
    expect(verify.verification?.documents[0]?.extractedTextError).toBe('403 forbidden');
  });

  test('loadPdfView / retryPdfView は同じ documentId への複数回呼び出しでも Drive を都度読まない', async () => {
    const store = makeStore({ verify: { targets: [makeTarget()] } });
    await openVerifyStudy(store, makeDeps(), 'study-doc-1');
    const { verification } = store.getState().verify;
    await verification?.loadPdfView('doc-1');
    await verification?.loadPdfView('doc-1');
    expect(getFileBinaryMock).toHaveBeenCalledTimes(1);
    getFileBinaryMock.mockRejectedValueOnce(new Error('一時的なエラー'));
    // retryPdfView はキャッシュを無視して読み直す
    const retried = await verification?.retryPdfView('doc-1');
    expect(retried?.pdfError).toBe('一時的なエラー');
    expect(getFileBinaryMock).toHaveBeenCalledTimes(2);
  });

  test('一覧に無い study_id は verifyError にして選び直せる', async () => {
    const store = makeStore({ verify: { targets: [makeTarget()] } });
    await openVerifyStudy(store, makeDeps(), 'study-9');
    expect(store.getState().verify.verifyError).toContain('study-9 が見つかりません');
    expect(readAllDecisionsMock).not.toHaveBeenCalled();
  });

  test('プロジェクト未選択・一覧未読込・同じ研究の読込中はスキップする', async () => {
    await openVerifyStudy(makeStore({ withProject: false }), makeDeps(), 'study-doc-1');
    await openVerifyStudy(makeStore({}), makeDeps(), 'study-doc-1');
    await openVerifyStudy(
      makeStore({ verify: { targets: [makeTarget()], verifyLoading: true, selectedStudyId: 'study-doc-1' } }),
      makeDeps(),
      'study-doc-1',
    );
    expect(readAllDecisionsMock).not.toHaveBeenCalled();
  });

  function makeSwitchingStore(): Store {
    return makeStore({
      documents: [makeDocument(), makeDocument({ documentId: 'doc-2' })],
      verify: {
        targets: [makeTarget(), makeTarget({
          study: makeStudy({ studyId: 'study-doc-2' }),
          documents: [makeDocument({ documentId: 'doc-2' })],
        })],
      },
    });
  }

  async function startHeldLoad(store: Store): Promise<{
    first: Promise<void>;
    release: (rows: Decision[]) => void;
    fail: (error: Error) => void;
  }> {
    const started = deferred();
    let release!: (rows: Decision[]) => void;
    let fail!: (error: Error) => void;
    readAllDecisionsMock.mockImplementationOnce(() => {
      started.resolve();
      return new Promise<Decision[]>((resolve, reject) => {
        release = resolve;
        fail = reject;
      });
    });
    const first = openVerifyStudy(store, makeDeps(), 'study-doc-1');
    await started.promise;
    return { first, release, fail };
  }

  test('研究の切替直後、最初の await 前に読み込み中にして前のパネルを外す', async () => {
    const store = makeSwitchingStore();
    const deps = makeDeps();
    await openVerifyStudy(store, deps, 'study-doc-1');
    const gate = deferred();
    const disposePdf = jest.fn(() => gate.promise);
    store.getState().verify.verification!.disposePdf = disposePdf;
    const next = openVerifyStudy(store, deps, 'study-doc-2');
    expect(store.getState().verify).toMatchObject({
      verifyLoading: true,
      verifyError: null,
      selectedStudyId: 'study-doc-2',
      verification: null,
      studyValues: null,
      studyRowUpdatedAt: null,
      resultsRowUpdatedAt: {},
      conflictMessage: null,
    });
    expect(disposePdf).toHaveBeenCalledTimes(1);
    gate.resolve();
    await next;
  });

  test('前の PDF の破棄が失敗しても新しい研究の読み込みを完了する', async () => {
    const store = makeSwitchingStore();
    const deps = makeDeps();
    await openVerifyStudy(store, deps, 'study-doc-1');
    const disposePdf = jest.fn().mockRejectedValue(new Error('PDF 破棄失敗'));
    store.getState().verify.verification!.disposePdf = disposePdf;

    await openVerifyStudy(store, deps, 'study-doc-2');

    expect(disposePdf).toHaveBeenCalledTimes(1);
    expect(store.getState().verify).toMatchObject({
      selectedStudyId: 'study-doc-2',
      verifyLoading: false,
      verifyError: null,
    });
    expect(store.getState().verify.verification?.documents[0]?.document.documentId).toBe('doc-2');
  });

  test.each([true, false])('先の読み込みが後から成功しても上書きせず PDF を破棄する（破棄関数あり: %s）', async (hasDispose) => {
    const store = makeSwitchingStore();
    const disposePdf = jest.fn().mockResolvedValue(undefined);
    const loadBundle = verificationService.loadVerificationBundle;
    const spy = jest.spyOn(verificationService, 'loadVerificationBundle')
      .mockImplementationOnce(async (...args) => {
        const bundle = await loadBundle(...args);
        bundle.verification.disposePdf = hasDispose ? disposePdf : undefined;
        return bundle;
      });
    try {
      const held = await startHeldLoad(store);
      await openVerifyStudy(store, makeDeps(), 'study-doc-2');
      const latest = store.getState().verify.verification;
      held.release([]);
      await held.first;
      expect(store.getState().verify.selectedStudyId).toBe('study-doc-2');
      expect(store.getState().verify.verification).toBe(latest);
      expect(store.getState().verify.verifyLoading).toBe(false);
      expect(disposePdf).toHaveBeenCalledTimes(hasDispose ? 1 : 0);
    } finally {
      spy.mockRestore();
    }
  });

  test('先の読み込みが後から失敗してもエラーを出さず新しい結果を保つ', async () => {
    const store = makeSwitchingStore();
    const held = await startHeldLoad(store);
    await openVerifyStudy(store, makeDeps(), 'study-doc-2');
    const latest = store.getState().verify.verification;
    held.fail(new Error('古い読み込みの失敗'));
    await held.first;
    expect(store.getState().verify.selectedStudyId).toBe('study-doc-2');
    expect(store.getState().verify.verification).toBe(latest);
    expect(store.getState().verify.verifyError).toBeNull();
    expect(store.getState().verify.verifyLoading).toBe(false);
  });

  test('同じ研究の読み込み中は二重に読み込まない', async () => {
    const store = makeSwitchingStore();
    const held = await startHeldLoad(store);
    await openVerifyStudy(store, makeDeps(), 'study-doc-1');
    expect(readAllDecisionsMock).toHaveBeenCalledTimes(1);
    expect(store.getState().verify.verifyLoading).toBe(true);
    held.release([]);
    await held.first;
    expect(store.getState().verify.verification?.documents[0]?.document.documentId).toBe('doc-1');
  });

  test.each(['読込前', '束の組立後'])('古い読み込みの可視性確認が失敗しても新しい結果を保つ: %s', async (phase) => {
    const store = makeSwitchingStore();
    store.setState({ role: { ...store.getState().role, role: 'reviewer_independent' } });
    const started = deferred();
    let failVisibility!: (error: Error) => void;
    let first: Promise<void>;
    let release: () => void;
    if (phase === '読込前') {
      getCurrentUserEmailMock.mockImplementationOnce(() => {
        started.resolve();
        return new Promise<string>((_resolve, reject) => { failVisibility = reject; });
      });
      first = openVerifyStudy(store, makeDeps(), 'study-doc-1');
      await started.promise;
      release = () => failVisibility(new Error('担当確認の失敗'));
    } else {
      const held = await startHeldLoad(store);
      first = held.first;
      release = () => {
        getCurrentUserEmailMock.mockRejectedValueOnce(new Error('担当確認の失敗'));
        held.release([]);
      };
    }
    await openVerifyStudy(store, makeDeps(), 'study-doc-2');
    const latest = store.getState().verify.verification;
    expect(latest).not.toBeNull();
    release();
    await first;
    expect(store.getState().verify.selectedStudyId).toBe('study-doc-2');
    expect(store.getState().verify.verification).toBe(latest);
    expect(store.getState().verify.verifyLoading).toBe(false);
    expect(store.getState().verify.verifyError).toBeNull();
  });

  test('study 切替時は前の PDF を破棄する', async () => {
    const store = makeStore({
      verify: {
        targets: [
          makeTarget(),
          makeTarget({
            study: makeStudy({ studyId: 'study-doc-2' }),
            documents: [
              makeDocument({ documentId: 'doc-2', studyId: 'study-doc-2', driveFileId: 'drive-2' }),
            ],
          }),
        ],
      },
    });
    const pdf = makePdf();
    const deps = makeDeps({ loadPdf: jest.fn().mockResolvedValue(pdf) });
    await openVerifyStudy(store, deps, 'study-doc-1');
    // 表示中文書の PDF を読み込む（loadVerificationBundle 自体は PDF を読まないため明示的に読み込む）
    await store.getState().verify.verification?.loadPdfView('doc-1');
    expect(pdf.destroy).not.toHaveBeenCalled();
    await openVerifyStudy(store, deps, 'study-doc-2');
    expect(pdf.destroy).toHaveBeenCalledTimes(1);
    expect(store.getState().verify.selectedStudyId).toBe('study-doc-2');
  });

  test('読み込み失敗は verifyError に落ちる', async () => {
    const store = makeStore({ verify: { targets: [makeTarget()] } });
    readAllDecisionsMock.mockRejectedValue(new Error('権限がありません'));
    await openVerifyStudy(store, makeDeps(), 'study-doc-1');
    expect(store.getState().verify.verifyError).toBe('権限がありません');
    expect(store.getState().verify.verifyLoading).toBe(false);
  });

  test('role=reviewer_independent は annotatorType=human_independent の束を組み立てる（独立入力モード §5.2）', async () => {
    const store = makeStore({
      verify: { targets: [makeTarget()] },
      role: 'reviewer_independent',
    });
    await openVerifyStudy(store, makeDeps(), 'study-doc-1');
    expect(store.getState().verify.verification?.annotatorType).toBe('human_independent');
  });

  test('role 省略（owner 相当）は annotatorType=human_with_ai の束を組み立てる', async () => {
    const store = makeStore({ verify: { targets: [makeTarget()] } });
    await openVerifyStudy(store, makeDeps(), 'study-doc-1');
    expect(store.getState().verify.verification?.annotatorType).toBe('human_with_ai');
  });
});

describe('persistVerifyDecision', () => {
  function makeVerifyingStore(fields: SchemaField[] = [makeField()]): Store {
    return makeStore({
      verify: {
        targets: [makeTarget({ fields })],
        selectedStudyId: 'study-doc-1',
        studyValues: { country: 'Japan' },
      },
    });
  }

  test.each(['flag_consult', 'unflag_consult'] as const)('要相談 %s は値を変更せず保存し一覧素材を無効化する', async (action) => {
    const store = makeVerifyingStore();
    const before = store.getState().verify.studyValues;
    const deps = makeDeps();
    await persistVerifyDecision(store, deps, makeDecision({ action, value: '値を変えない' }));
    expect(upsertStudyMock).not.toHaveBeenCalled();
    expect(upsertResultsMock).not.toHaveBeenCalled();
    expect(appendDecisionsMock).toHaveBeenCalledWith('sheet-1', [expect.objectContaining({ action })], deps.google);
    expect(store.getState().verify.studyValues).toEqual(before);
    expect(store.getState().dashboard.data).toBeNull();
    expect(store.getState().export.built).toBeNull();
  });

  test.each([false, true])('質問したstudyだけ印を付け、失敗時のキューにも残す: %s', async (used) => {
    const store = makeVerifyingStore();
    store.setState({
      askPaper: { ...store.getState().askPaper, usedStudyIds: used ? ['study-doc-1'] : ['other'] },
    });
    const deps = makeDeps();
    const decision = makeDecision({ note: '確認メモ' });
    await persistVerifyDecision(store, deps, decision);
    expect(appendDecisionsMock).toHaveBeenCalledWith(
      'sheet-1',
      [expect.objectContaining({ note: used ? '[chat-assist] 確認メモ' : '確認メモ' })],
      deps.google,
    );
    upsertStudyMock.mockRejectedValueOnce(new Error('offline'));
    await persistVerifyDecision(store, deps, decision);
    expect(deps.decisionQueue?.enqueue).toHaveBeenCalledWith(
      'sheet-1',
      ME,
      expect.objectContaining({
        decision: expect.objectContaining({ note: used ? '[chat-assist] 確認メモ' : '確認メモ' }),
      }),
    );
    expect(decision.note).toBe('確認メモ');
  });
  test('プロジェクト未選択は何もしない', async () => {
    await persistVerifyDecision(makeStore({ withProject: false }), makeDeps(), makeDecision());
    expect(appendDecisionsMock).not.toHaveBeenCalled();
  });

  test('スキーマに無い field_id はトーストだけ出して保存しない', async () => {
    const store = makeVerifyingStore();
    await persistVerifyDecision(store, makeDeps(), makeDecision({ fieldId: 'f-ghost' }));
    expect(appendDecisionsMock).not.toHaveBeenCalled();
  });

  test('study 項目: values 全量スナップショットで StudyData を upsert → Decisions 追記', async () => {
    const store = makeVerifyingStore();
    const deps = makeDeps();
    const decision = makeDecision();
    await persistVerifyDecision(store, deps, decision);
    expect(upsertStudyMock).toHaveBeenCalledWith(
      'sheet-1',
      [
        expect.objectContaining({
          studyId: 'study-doc-1',
          annotator: ME,
          values: { country: 'Japan', sample_size_total: '120' },
        }),
      ],
      deps.google,
    );
    expect(appendDecisionsMock).toHaveBeenCalledWith('sheet-1', [decision], deps.google);
    expect(store.getState().verify.studyValues).toEqual({
      country: 'Japan',
      sample_size_total: '120',
    });
    expect(store.getState().verify.queuedDecisions).toBe(0);
  });

  test('arm 項目: ResultsData を upsert（studyValues は変えない）', async () => {
    const armField = makeField({ fieldId: 'f-arm-n', fieldName: 'arm_n', entityLevel: 'arm' });
    const store = makeVerifyingStore([armField]);
    const deps = makeDeps();
    await persistVerifyDecision(
      store,
      deps,
      makeDecision({ fieldId: 'f-arm-n', entityKey: 'arm:1', value: '50' }),
    );
    expect(upsertResultsMock).toHaveBeenCalledWith(
      'sheet-1',
      [expect.objectContaining({ entityKey: 'arm:1', value: '50', notReported: false })],
      deps.google,
      { newUuid: deps.newUuid },
    );
    expect(store.getState().verify.studyValues).toEqual({ country: 'Japan' });
  });

  test('studyValues 未読込（null）でも当該項目だけのスナップショットで保存する', async () => {
    const store = makeStore({
      verify: { targets: [makeTarget()], selectedStudyId: 'study-doc-1', studyValues: null },
    });
    await persistVerifyDecision(store, makeDeps(), makeDecision());
    expect(upsertStudyMock).toHaveBeenCalledWith(
      'sheet-1',
      [expect.objectContaining({ values: { sample_size_total: '120' } })],
      expect.anything(),
    );
  });

  test('保存失敗はオフラインキューへ退避して件数を増やす', async () => {
    const store = makeVerifyingStore();
    const deps = makeDeps();
    upsertStudyMock.mockRejectedValueOnce(new Error('offline'));
    await persistVerifyDecision(store, deps, makeDecision());
    expect(deps.decisionQueue?.enqueue).toHaveBeenCalled();
    expect(store.getState().verify.queuedDecisions).toBe(1);
  });

  test('保存成功後の flush 残数を queuedDecisions へ反映する', async () => {
    const store = makeVerifyingStore();
    const queue = makeQueue();
    queue.flush.mockResolvedValue({ flushedCount: 1, remainingCount: 3 });
    await persistVerifyDecision(store, makeDeps({ decisionQueue: queue }), makeDecision());
    expect(store.getState().verify.queuedDecisions).toBe(3);
  });

  describe('楽観ロック（issue #64）', () => {
    test('study 項目は verify.studyRowUpdatedAt を期待値として upsert へ渡す', async () => {
      const store = makeStore({
        verify: {
          targets: [makeTarget()],
          selectedStudyId: 'study-doc-1',
          studyValues: { country: 'Japan' },
          studyRowUpdatedAt: 't-study-0',
        },
      });
      await persistVerifyDecision(store, makeDeps(), makeDecision());
      expect(upsertStudyMock).toHaveBeenCalledWith(
        'sheet-1',
        [expect.objectContaining({ expectedUpdatedAt: 't-study-0' })],
        expect.anything(),
      );
    });

    test('非 study 項目は resultsRowUpdatedAt のセルキーから期待値を解決する（無ければ null）', async () => {
      const armField = makeField({ fieldId: 'f-arm-n', fieldName: 'arm_n', entityLevel: 'arm' });
      const store = makeStore({
        verify: {
          targets: [makeTarget({ fields: [armField] })],
          selectedStudyId: 'study-doc-1',
          resultsRowUpdatedAt: { [resultsCellKeyOf('arm:1', 'f-arm-n')]: 't-cell-0' },
        },
      });
      await persistVerifyDecision(
        store,
        makeDeps(),
        makeDecision({ fieldId: 'f-arm-n', entityKey: 'arm:1', value: '50' }),
      );
      expect(upsertResultsMock).toHaveBeenCalledWith(
        'sheet-1',
        [expect.objectContaining({ expectedUpdatedAt: 't-cell-0' })],
        expect.anything(),
        expect.anything(),
      );

      // 別のセル（マップに無い）は「行が無い」= null を期待値にする
      await persistVerifyDecision(
        store,
        makeDeps(),
        makeDecision({ fieldId: 'f-arm-n', entityKey: 'arm:2', value: '60' }),
      );
      expect(upsertResultsMock).toHaveBeenLastCalledWith(
        'sheet-1',
        [expect.objectContaining({ expectedUpdatedAt: null })],
        expect.anything(),
        expect.anything(),
      );
    });

    test('AnnotationConflictError（楽観ロック競合）はキューへ退避せず conflictMessage を立てる', async () => {
      const store = makeVerifyingStore();
      const conflict = new AnnotationConflictError({
        tab: 'StudyData',
        studyId: 'study-doc-1',
        annotator: ME,
        entityKey: null,
        fieldId: null,
        expectedUpdatedAt: 't-old',
        actualUpdatedAt: 't-new',
      });
      upsertStudyMock.mockRejectedValueOnce(conflict);
      await persistVerifyDecision(store, makeDeps(), makeDecision());
      expect(store.getState().verify.conflictMessage).toBe(conflict.message);
      expect(store.getState().verify.queuedDecisions).toBe(0);
    });

    test('保存成功時は studyRowUpdatedAt / resultsRowUpdatedAt を進める（study 項目）', async () => {
      const store = makeStore({
        verify: {
          targets: [makeTarget()],
          selectedStudyId: 'study-doc-1',
          studyValues: { country: 'Japan' },
          studyRowUpdatedAt: 't-study-0',
        },
      });
      const decision = makeDecision({ decidedAt: 't-study-1' });
      await persistVerifyDecision(store, makeDeps(), decision);
      expect(store.getState().verify.studyRowUpdatedAt).toBe('t-study-1');
    });

    test('保存成功時は resultsRowUpdatedAt のセルキーを進める（非 study 項目）', async () => {
      const armField = makeField({ fieldId: 'f-arm-n', fieldName: 'arm_n', entityLevel: 'arm' });
      const store = makeStore({
        verify: { targets: [makeTarget({ fields: [armField] })], selectedStudyId: 'study-doc-1' },
      });
      const decision = makeDecision({
        fieldId: 'f-arm-n',
        entityKey: 'arm:1',
        value: '50',
        decidedAt: 't-cell-1',
      });
      await persistVerifyDecision(store, makeDeps(), decision);
      expect(store.getState().verify.resultsRowUpdatedAt).toEqual({
        [resultsCellKeyOf('arm:1', 'f-arm-n')]: 't-cell-1',
      });
    });
  });

  describe('同一スプレッドシートへの書き込みの直列化', () => {
    test('2 本同時に呼ぶと、2 本目の保存は 1 本目が決着してから始まる', async () => {
      const store = makeVerifyingStore();
      const order: string[] = [];
      const gate = deferred<void>();
      upsertStudyMock.mockImplementationOnce(async () => {
        order.push('call-1-start');
        await gate.promise;
        order.push('call-1-end');
      });
      upsertStudyMock.mockImplementationOnce(async () => {
        order.push('call-2-start');
      });

      const p1 = persistVerifyDecision(store, makeDeps(), makeDecision({ decidedAt: 't-1' }));
      const p2 = persistVerifyDecision(store, makeDeps(), makeDecision({ decidedAt: 't-2' }));

      // 1 本目が gate で止まっている間は 2 本目の保存（upsertStudyDataRows 呼び出し）は
      // まだ始まらない（直列化）
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(order).toEqual(['call-1-start']);

      gate.resolve();
      await p1;
      await p2;
      expect(order).toEqual(['call-1-start', 'call-1-end', 'call-2-start']);
    });

    test('偽の競合を起こさない: 2 本目の expectedUpdatedAt は 1 本目の保存で更新された後のトークンになる（ストア読み取りが排他の内側にある証拠）', async () => {
      const store = makeStore({
        verify: {
          targets: [makeTarget()],
          selectedStudyId: 'study-doc-1',
          studyValues: { country: 'Japan' },
          studyRowUpdatedAt: 't-study-0',
        },
      });
      const gate = deferred<void>();
      upsertStudyMock.mockImplementationOnce(async () => {
        await gate.promise;
      });
      upsertStudyMock.mockImplementationOnce(async () => undefined);

      const p1 = persistVerifyDecision(store, makeDeps(), makeDecision({ decidedAt: 't-study-1' }));
      const p2 = persistVerifyDecision(store, makeDeps(), makeDecision({ decidedAt: 't-study-2' }));

      gate.resolve();
      await p1;
      await p2;

      // 1 本目の保存（expectedUpdatedAt = 呼び出し前の 't-study-0'）で studyRowUpdatedAt が
      // 't-study-1' へ進んだあと、2 本目はその「更新後」のトークンを expectedUpdatedAt として渡す
      // （排他の外でストアを読んでいたら、2 本目も古い 't-study-0' のままになり偽の競合を招く）
      expect(upsertStudyMock).toHaveBeenNthCalledWith(
        1,
        'sheet-1',
        [expect.objectContaining({ expectedUpdatedAt: 't-study-0' })],
        expect.anything(),
      );
      expect(upsertStudyMock).toHaveBeenNthCalledWith(
        2,
        'sheet-1',
        [expect.objectContaining({ expectedUpdatedAt: 't-study-1' })],
        expect.anything(),
      );
      expect(store.getState().verify.studyRowUpdatedAt).toBe('t-study-2');
    });
  });
});

describe('persistVerifyArmConfirmation', () => {
  async function makeShowingStore(): Promise<Store> {
    const store = makeStore({ verify: { targets: [makeTarget()] } });
    await openVerifyStudy(store, makeDeps(), 'study-doc-1');
    return store;
  }

  test('表示中 study の群構成を ArmStructures へ追記する', async () => {
    const store = await makeShowingStore();
    const deps = makeDeps();
    appendArmVersionMock.mockResolvedValue({ version: 1, arms: [] });
    await persistVerifyArmConfirmation(store, deps, [{ armKey: 'arm:1', armName: '介入群' }]);
    expect(appendArmVersionMock).toHaveBeenCalledWith(
      'sheet-1',
      {
        studyId: 'study-doc-1',
        arms: [{ armKey: 'arm:1', armName: '介入群' }],
        annotator: ME,
        annotatorType: 'human_with_ai',
        confirmedAt: 't-now',
      },
      deps.google,
    );
  });

  test('now 未注入は既定の nowIso8601 を使う', async () => {
    const store = await makeShowingStore();
    appendArmVersionMock.mockResolvedValue({ version: 1, arms: [] });
    await persistVerifyArmConfirmation(store, makeDeps({ now: undefined }), [
      { armKey: 'arm:1', armName: 'A' },
    ]);
    expect(appendArmVersionMock.mock.calls.at(-1)?.[1].confirmedAt).toMatch(/^\d{4}-/);
  });

  test('プロジェクト未選択・検証データ未読込は何もしない', async () => {
    appendArmVersionMock.mockClear();
    await persistVerifyArmConfirmation(makeStore({ withProject: false }), makeDeps(), []);
    await persistVerifyArmConfirmation(makeStore({}), makeDeps(), []);
    expect(appendArmVersionMock).not.toHaveBeenCalled();
  });

  test('独立入力モード（reviewer_independent）は annotatorType=human_independent で追記する（design §5.3）', async () => {
    const store = makeStore({ verify: { targets: [makeTarget()] }, role: 'reviewer_independent' });
    await openVerifyStudy(store, makeDeps(), 'study-doc-1');
    const deps = makeDeps();
    appendArmVersionMock.mockResolvedValue({ version: 1, arms: [] });
    await persistVerifyArmConfirmation(store, deps, [{ armKey: 'arm:1', armName: '介入群' }]);
    expect(appendArmVersionMock).toHaveBeenCalledWith(
      'sheet-1',
      expect.objectContaining({ annotatorType: 'human_independent' }),
      deps.google,
    );
  });
});

describe('persistVerifyInstanceDeclarations', () => {
  test('予約 Decision を Decisions へ追記する', async () => {
    const store = makeStore({});
    const decision = makeDecision({
      fieldId: '__entity_instance__',
      entityKey: 'outcome:mortality|arm:1',
      action: 'edit',
      value: 'outcome:mortality|arm:1',
      note: 'outcome_instance_declared',
    });
    await persistVerifyInstanceDeclarations(store, makeDeps(), [decision]);
    expect(store.getState().schema.migrationStale).toBe(true);
    expect(appendDecisionsMock).toHaveBeenCalledWith('sheet-1', [decision], expect.anything());
    expect(upsertResultsMock).not.toHaveBeenCalled();
    expect(upsertStudyMock).not.toHaveBeenCalled();
  });

  test('プロジェクト未選択なら何もしない', async () => {
    await persistVerifyInstanceDeclarations(makeStore({ withProject: false }), makeDeps(), [
      makeDecision({ fieldId: '__entity_instance__' }),
    ]);
    expect(appendDecisionsMock).not.toHaveBeenCalled();
  });
});

/** persistVerifyRelocateQuote のテスト用最小 VerificationData（issue #94） */
function makeVerificationData(overrides: Partial<VerificationData> = {}): VerificationData {
  return {
    quoteSetRows: [],
    study: makeStudy(),
    documents: [
      {
        document: makeDocument(),
        extractedPages: [{ page: 1, text: 'a total of 120 patients' }],
        extractedTextError: null,
      },
    ],
    fields: [makeField()],
    evidence: [makeEvidence()],
    decisions: [],
    annotator: ME,
    annotatorType: 'human_with_ai',
    schemaVersion: 1,
    armStructure: null,
    loadPdfView: jest.fn(),
    retryPdfView: jest.fn(),
    ...overrides,
  };
}

/**
 * persistVerifyRelocateQuote は VerificationDeps & RelocateQuoteDeps（buildProvider /
 * loadApiKey も要る）を受け取る。他の verificationService 系関数は VerificationDeps のみで
 * 足りるため、既存の makeDeps() は変えず、この describe 専用の拡張ヘルパを別途持つ
 */
function makeRelocateDeps(
  overrides: Partial<VerificationDeps & { buildProvider: jest.Mock; loadApiKey: jest.Mock }> = {},
): VerificationDeps & { buildProvider: jest.Mock; loadApiKey: jest.Mock } {
  return {
    ...makeDeps(),
    loadApiKey: jest.fn().mockResolvedValue(null),
    buildProvider: jest.fn(),
    ...overrides,
  };
}

describe('persistVerifyRelocateQuote（issue #94）', () => {
  test.each(['relocated', 'not_found', 'cancelled'] as const)(
    '再特定に成功した場合だけダッシュボードのキャッシュを無効化する（%s）',
    async (status) => {
      const evidence = makeEvidence({ anchorStatus: 'failed', quote: null, page: null });
      const store = makeStore({ verify: { verification: makeVerificationData({ evidence: [evidence] }) } });
      const data = buildDashboard([], new Map());
      store.setState({ dashboard: { ...store.getState().dashboard, data } });
      relocateQuoteMock.mockResolvedValue(
        status === 'relocated'
          ? { status, evidence: makeEvidence({ evidenceId: 'ev-relocated', relocatedFrom: evidence.evidenceId }) }
          : { status },
      );

      expect(store.getState().dashboard.data).toBe(data);
      const outcome = await persistVerifyRelocateQuote(store, makeRelocateDeps(), evidence);
      expect(outcome.status).toBe(status);
      expect(store.getState().dashboard.data).toBe(status === 'relocated' ? null : data);
    },
  );

  test('spreadsheetId / driveFolderId / 対象項目 / 出所文書の extracted_texts を解決して relocateQuote へ委譲する', async () => {
    const evidence = makeEvidence({ anchorStatus: 'failed', quote: null, page: null });
    relocateQuoteMock.mockResolvedValue({
      status: 'relocated',
      evidence: makeEvidence({ evidenceId: 'ev-relocated', relocatedFrom: evidence.evidenceId }),
    });
    const store = makeStore({ verify: { verification: makeVerificationData({ evidence: [evidence] }) } });
    const outcome = await persistVerifyRelocateQuote(store, makeRelocateDeps(), evidence);
    expect(outcome.status).toBe('relocated');
    expect(relocateQuoteMock).toHaveBeenCalledWith(
      {
        spreadsheetId: 'sheet-1',
        driveFolderId: 'folder-1',
        evidence,
        field: expect.objectContaining({ fieldId: 'f-total' }),
        documentPages: [{ page: 1, text: 'a total of 120 patients' }],
      },
      expect.anything(),
    );
  });

  test('プロジェクト未選択・検証データ未読込では relocateQuote を呼ばず not_found を返す', async () => {
    const evidence = makeEvidence();
    const outcome1 = await persistVerifyRelocateQuote(
      makeStore({ withProject: false }),
      makeRelocateDeps(),
      evidence,
    );
    expect(outcome1).toEqual({
      status: 'not_found',
      message: 'プロジェクトまたは検証データが読み込まれていません',
    });
    const outcome2 = await persistVerifyRelocateQuote(
      makeStore({ verify: { verification: null } }),
      makeRelocateDeps(),
      evidence,
    );
    expect(outcome2.status).toBe('not_found');
    expect(relocateQuoteMock).not.toHaveBeenCalled();
  });

  test('対象項目・出所文書が見つからなければ relocateQuote を呼ばず not_found を返す', async () => {
    const evidence = makeEvidence({ fieldId: 'f-unknown' });
    const store = makeStore({ verify: { verification: makeVerificationData() } });
    const outcome = await persistVerifyRelocateQuote(store, makeRelocateDeps(), evidence);
    expect(outcome).toEqual({ status: 'not_found', message: '対象項目または出所文書が見つかりません' });
    expect(relocateQuoteMock).not.toHaveBeenCalled();

    const evidence2 = makeEvidence({ documentId: 'doc-unknown' });
    const outcome2 = await persistVerifyRelocateQuote(store, makeRelocateDeps(), evidence2);
    expect(outcome2.status).toBe('not_found');
    expect(relocateQuoteMock).not.toHaveBeenCalled();
  });
});

describe('setVerifyLayoutMode（issue #38）', () => {
  test('verify.layoutMode を楽観反映し、settingsStore（deps 注入）へ永続化する', async () => {
    const store = makeStore({});
    const saveVerifyLayoutMode = jest.fn().mockResolvedValue(undefined);
    await setVerifyLayoutMode(store, makeDeps({ saveVerifyLayoutMode }), 'list');
    expect(store.getState().verify.layoutMode).toBe('list');
    expect(saveVerifyLayoutMode).toHaveBeenCalledWith('list');
  });
});

describe('setVerifyPaneLayout（issue #193）', () => {
  test('verify.paneLayout を楽観反映し、settingsStore（deps 注入）へ永続化する', async () => {
    const store = makeStore({});
    const saveVerifyPaneLayout = jest.fn().mockResolvedValue(undefined);
    const layout = { formPaneHeight: 900, pdfPaneRatio: 0.65 };
    await setVerifyPaneLayout(store, makeDeps({ saveVerifyPaneLayout }), layout);
    expect(store.getState().verify.paneLayout).toEqual(layout);
    expect(saveVerifyPaneLayout).toHaveBeenCalledWith(layout);
  });
});

describe('担当セットによる検証対象', () => {
  function assignedStore(
    role: 'owner' | 'reviewer_with_ai' | 'reviewer_independent' | 'adjudicator',
  ) {
    const studies = ['study-1', 'study-2', 'cal', 'unassigned'].map((studyId, index) =>
      makeStudy({
        studyId,
        reviewSet: ['group-1', 'group-2', 'calibration', null][index] as string | null,
      }),
    );
    const documents = studies.map((study) =>
      makeDocument({ studyId: study.studyId, documentId: `doc-${study.studyId}` }),
    );
    const store = makeStore({ role, documents, studies });
    store.setState({
      reviewSets: {
        ...store.getState().reviewSets,
        sets: [
          {
            setId: 'group-1',
            studyIds: ['study-1'],
            reviewerEmails: [ME, 'other@example.com'],
            seed: null,
            updatedBy: ME,
            updatedAt: 't0',
          },
          { setId: 'calibration', studyIds: ['cal'], reviewerEmails: [], seed: null, updatedBy: ME, updatedAt: 't0' },
        ],
      },
    });
    readDocumentsMock.mockResolvedValue(documents);
    readStudiesMock.mockResolvedValue(studies);
    readEvidenceRowsMock.mockResolvedValue([]);
    readCompletedRunMetasMock.mockResolvedValue([
      makeCompletedRunMeta({ studyIds: studies.map((study) => study.studyId) }),
    ]);
    listSchemaVersionsMock.mockResolvedValue([makeSchemaVersion()]);
    return store;
  }
  test.each(['reviewer_with_ai', 'reviewer_independent', 'adjudicator'] as const)(
    '%s は本人のグループと calibration のみ',
    async (role) => {
      const store = assignedStore(role);
      await loadVerifyTargets(store, makeDeps());
      expect(store.getState().verify.targets?.map((target) => target.study.studyId)).toEqual([
        'study-1',
        'cal',
      ]);
      getCurrentUserEmailMock.mockResolvedValueOnce('nobody@example.com');
      await loadVerifyTargets(store, makeDeps(), { force: true });
      expect(store.getState().verify.targets?.map((target) => target.study.studyId)).toEqual([
        'cal',
      ]);
    },
  );
  test.each(['reviewer_with_ai', 'reviewer_independent', 'adjudicator'] as const)(
    '%s は require 通過後の並行読込失敗でも対象を出さない',
    async (role) => {
      const store = assignedStore(role);
      readAllDecisionsMock.mockImplementationOnce(async () => {
        store.setState({
          reviewSets: { ...store.getState().reviewSets, sets: null, error: '並行読込失敗' },
        });
        return [];
      });
      await loadVerifyTargets(store, makeDeps());
      expect(store.getState().verify.targets).toBeNull();
      expect(store.getState().verify.loadError).toBe('並行読込失敗');
    },
  );
  test('強制再読込はキャッシュより新しい Studies と Documents を使う', async () => {
    const store = assignedStore('reviewer_independent');
    await loadVerifyTargets(store, makeDeps());
    const next = makeStudy({ studyId: 'new', reviewSet: 'calibration' });
    readStudiesMock.mockResolvedValue([next]);
    readDocumentsMock.mockResolvedValue([makeDocument({ studyId: 'new' })]);
    await loadVerifyTargets(store, makeDeps(), { force: true });
    expect(store.getState().verify.targets?.map((target) => target.study.studyId)).toEqual(['new']);
  });
  test('キャッシュ済みの対象でも現在の担当外なら検証束を開かない', async () => {
    const store = assignedStore('reviewer_with_ai');
    await loadVerifyTargets(store, makeDeps());
    store.setState({
      reviewSets: {
        ...store.getState().reviewSets,
        sets: [{ ...store.getState().reviewSets.sets![0]!, reviewerEmails: ['other@example.com'] }],
      },
    });
    await openVerifyStudy(store, makeDeps(), 'study-1');
    expect(store.getState().verify.selectedStudyId).toBeNull();
    expect(store.getState().verify.verifyError).toContain('見つかりません');
    expect(getFileBinaryMock).not.toHaveBeenCalled();
  });
  test('検証束の読込中に担当が失われたら PDF を破棄して表示しない', async () => {
    const store = assignedStore('reviewer_with_ai');
    await loadVerifyTargets(store, makeDeps());
    jest.mocked(readArmStructuresByStudy).mockImplementationOnce(async () => {
      store.setState({ reviewSets: { ...store.getState().reviewSets, error: '並行読込失敗' } });
      return [];
    });
    await openVerifyStudy(store, makeDeps(), 'study-1');
    expect(store.getState().verify.verification).toBeNull();
    expect(store.getState().verify.selectedStudyId).toBeNull();
    expect(store.getState().verify.verifyError).toBe('並行読込失敗');
  });
  test('email を取得できなければグループの研究を開かない', async () => {
    const store = assignedStore('reviewer_with_ai');
    await loadVerifyTargets(store, makeDeps());
    getCurrentUserEmailMock.mockResolvedValueOnce(null);
    await openVerifyStudy(store, makeDeps(), 'study-1');
    expect(store.getState().verify.verifyError).toContain('見つかりません');
    expect(store.getState().verify.verification).toBeNull();
  });
  test('非 owner も担当内の study は開ける', async () => {
    const store = assignedStore('reviewer_with_ai');
    await loadVerifyTargets(store, makeDeps());
    await openVerifyStudy(store, makeDeps(), 'study-1');
    expect(store.getState().verify.verification).not.toBeNull();
  });
  test('owner の切り替えと集計用の全件指定', async () => {
    const store = assignedStore('owner');
    await loadVerifyTargets(store, makeDeps());
    expect(store.getState().verify.targets).toHaveLength(4);
    setVerifyAssignedOnly(store, true);
    expect(store.getState().verify.targets).toBeNull();
    await loadVerifyTargets(store, makeDeps());
    expect(store.getState().verify.targets).toHaveLength(2);
    const all = await readVerifyTargetMaterials(store, makeDeps(), 'sheet-1', {
      assignedOnly: false,
    });
    expect(all.materials).toHaveLength(4);
    setVerifyAssignedOnly(store, true);
    expect(store.getState().verify.targets).toHaveLength(2);
    setVerifyAssignedOnly(store, false);
    expect(store.getState().verify.assignedOnly).toBe(false);
    const reviewer = assignedStore('reviewer_with_ai');
    setVerifyAssignedOnly(reviewer, true);
    expect(reviewer.getState().verify.assignedOnly).toBe(false);
  });
  test('syncVerifyTargetProgress: 該当 study の進捗だけを書き換え、同値・未読込・不明 study では store を更新しない', () => {
    const other = makeTarget({ study: makeStudy({ studyId: 'study-2' }) });
    const store = makeStore({ verify: { targets: [makeTarget(), other] } });
    const listener = jest.fn();
    store.subscribe(listener);
    const progress = { decided: 1, total: 1, byTab: [] };
    syncVerifyTargetProgress(store, 'study-doc-1', progress);
    const targets = store.getState().verify.targets!;
    expect(targets).toEqual([expect.objectContaining({ progress }), other]);
    expect(targets[1]).toBe(other);
    expect(listener).toHaveBeenCalledTimes(1);
    syncVerifyTargetProgress(store, 'study-doc-1', { decided: 1, total: 1, byTab: [] });
    syncVerifyTargetProgress(store, 'missing', progress);
    expect(listener).toHaveBeenCalledTimes(1);
    // 要相談の件数だけが変わっても書き戻す（issue #425）
    syncVerifyTargetProgress(store, 'study-doc-1', { decided: 1, total: 1, byTab: [], consults: 1 });
    expect(store.getState().verify.targets![0]!.progress.consults).toBe(1);
    expect(listener).toHaveBeenCalledTimes(2);
    const unloaded = makeStore({ verify: { targets: null } });
    syncVerifyTargetProgress(unloaded, 'study-doc-1', progress);
    expect(unloaded.getState().verify.targets).toBeNull();
  });
  test.each(['reviewer_with_ai', 'reviewer_independent', 'adjudicator'] as const)(
    '%s のセット読込失敗はキャッシュ済み一覧も隠す',
    async (role) => {
      const store = assignedStore(role);
      store.setState({
        reviewSets: { ...store.getState().reviewSets, sets: null, error: 'セット読込失敗' },
        verify: { ...store.getState().verify, targets: [makeTarget()] },
      });
      await loadVerifyTargets(store, makeDeps());
      expect(store.getState().verify.targets).toBeNull();
      expect(store.getState().verify.loadError).toBe('セット読込失敗');
      expect(readEvidenceRowsMock).not.toHaveBeenCalled();
    },
  );
  test('owner の読込失敗と空の studyIds は従来の全件', async () => {
    const store = assignedStore('owner');
    store.setState({
      reviewSets: { ...store.getState().reviewSets, sets: null, error: 'セット読込失敗' },
    });
    await loadVerifyTargets(store, makeDeps());
    expect(store.getState().verify.targets).toHaveLength(4);
    const empty = assignedStore('reviewer_with_ai');
    empty.setState({
      documents: {
        ...empty.getState().documents,
        studies: empty
          .getState()
          .documents.studies!.map((study) => ({ ...study, reviewSet: null })),
      },
    });
    empty.setState({ reviewSets: { ...empty.getState().reviewSets, sets: empty.getState().reviewSets.sets!.map((set) => ({ ...set, studyIds: [] })) } });
    await loadVerifyTargets(empty, makeDeps());
    expect(empty.getState().verify.targets).toHaveLength(4);
  });
});

describe('引用履歴の読み込みと保存', () => {
  test('study・annotator・annotatorType が完全一致する行だけをパネルへ渡す', async () => {
    const own = quoteRow({ studyId: 'study-doc-1', annotator: ME });
    jest.mocked(readQuoteSetRows).mockResolvedValue([own,
      { ...own, studyId: 'other' }, { ...own, annotator: 'other' },
      { ...own, annotatorType: 'human_independent' }, { ...own, annotatorType: 'consensus' }]);
    const old = makeEvidence({ evidenceId: 'old', runId: 'old' });
    const latest = makeEvidence();
    const store = makeStore({ verify: { targets: [makeTarget({ quoteEvidence: [old, latest] })] } });
    await openVerifyStudy(store, makeDeps(), 'study-doc-1');
    expect(store.getState().verify.verification?.quoteSetRows).toEqual([own]);
    expect(store.getState().verify.verification?.quoteEvidence).toEqual([old, latest]);
    expect(readEvidenceRows).not.toHaveBeenCalled();
    expect(store.getState().verify.verification?.evidence).toEqual([latest]);
  });

  test('独立入力でも自分の同じモード・study の引用だけを読み、Evidence は読まない', async () => {
    const own = quoteRow({ studyId: 'study-doc-1', annotator: ME, annotatorType: 'human_independent', source: 'human' });
    jest.mocked(readQuoteSetRows).mockResolvedValue([own,
      { ...own, studyId: 'other' }, { ...own, annotator: 'other' },
      { ...own, annotatorType: 'human_with_ai' }, { ...own, annotatorType: 'consensus' }]);
    const store = makeStore({ role: 'reviewer_independent', documents: [makeDocument()],
      verify: { targets: [makeTarget({ evidence: [] })] } });
    await openVerifyStudy(store, makeDeps(), 'study-doc-1');
    expect(readQuoteSetRows).toHaveBeenCalledTimes(1);
    expect(readEvidenceRows).not.toHaveBeenCalled();
    expect(store.getState().verify.verification?.quoteSetRows).toEqual([own]);
    expect(store.getState().verify.verification?.quoteEvidence).toEqual([]);
  });

  test('同じシートへの保存は直列化し、失敗をそのまま返す', async () => {
    let finish!: () => void;
    jest.mocked(appendQuoteSetRows).mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    const store = makeStore({});
    const deps = makeDeps();
    const rows = [quoteRow()];
    const first = persistVerifyQuoteSet(store, deps, rows);
    const second = persistVerifyQuoteSet(store, deps, rows);
    await Promise.resolve();
    await Promise.resolve();
    expect(appendQuoteSetRows).toHaveBeenCalledTimes(1);
    finish();
    await Promise.all([first, second]);
    expect(appendQuoteSetRows).toHaveBeenCalledTimes(2);
    expect(appendQuoteSetRows).toHaveBeenLastCalledWith('sheet-1', rows, deps.google);
    const failure = new Error('保存失敗');
    jest.mocked(appendQuoteSetRows).mockRejectedValueOnce(failure);
    await expect(persistVerifyQuoteSet(store, deps, rows)).rejects.toBe(failure);
    await expect(persistVerifyQuoteSet(makeStore({ withProject: false }), deps, rows)).rejects.toThrow('プロジェクト');
  });
});

test('対象一覧で全 run の根拠を study ごとに保持し、study を開き直しても再取得しない', async () => {
  const old = makeEvidence({ evidenceId: 'old', runId: 'old' });
  const latest = makeEvidence();
  readEvidenceRowsMock.mockResolvedValue([old, latest, makeEvidence({ studyId: 'other' })]);
  const store = makeStore({ documents: [makeDocument()] });
  await loadVerifyTargets(store, makeDeps());
  expect(store.getState().verify.targets?.[0]?.quoteEvidence).toEqual([old, latest]);
  await openVerifyStudy(store, makeDeps(), 'study-doc-1');
  await openVerifyStudy(store, makeDeps(), 'study-doc-1');
  expect(readEvidenceRowsMock).toHaveBeenCalledTimes(1);
  expect(readQuoteSetRows).toHaveBeenCalledTimes(2);
  expect(store.getState().verify.verification?.quoteEvidence).toEqual([old, latest]);
});
