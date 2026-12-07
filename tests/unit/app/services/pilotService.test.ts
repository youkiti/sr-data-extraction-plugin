import { readAllSchemaOutcomes } from '../../../../src/features/schema/schemaOutcomeRepository';
import { addPilotOutcome } from '../../../../src/app/services/pilotOutcomeService';
import { saveSchemaVersion } from '../../../../src/features/schema/saveSchemaVersion';
import { buildTabModel } from '../../../../src/features/verification/cells';
import type { SchemaOutcome } from '../../../../src/domain/schemaOutcome';
import type { SchemaVersion } from '../../../../src/domain/schemaVersion';
jest.mock('../../../../src/features/schema/schemaOutcomeRepository', () => ({ readAllSchemaOutcomes: jest.fn() }));
jest.mock('../../../../src/features/schema/saveSchemaVersion');
import { providerModelMismatchMessage } from '../../../../src/lib/llm/modelCatalog';
import {
  autoLoadLatestPilotRun,
  initPilotSelection,
  loadPilotHistory,
  loadPilotRun,
  loadPilotVerification,
  persistPilotArmConfirmation,
  persistPilotDecision,
  persistPilotInstanceDeclarations,
  persistPilotRelocateQuote,
  resetPilotFieldSelection,
  runPilot,
  setPilotLayoutMode,
  setPilotPaneLayout,
  setPilotModel,
  setPilotPageImages,
  togglePilotField,
  togglePilotFieldSection,
  togglePilotFieldSectionCollapse,
  togglePilotStudy,
  type PilotServiceDeps,
} from '../../../../src/app/services/pilotService';
import {
  resultsCellKeyOf,
  type QueuedDecisionWrite,
} from '../../../../src/app/services/verificationService';
import { persistVerifyDecision } from '../../../../src/app/services/verifyService';
import { runExtraction } from '../../../../src/app/services/extractionService';
import { installChromeMock } from '../../../setup/chrome-mock';
import { relocateQuote } from '../../../../src/app/services/relocateQuoteService';
import { loadSchema, resolveProtocol } from '../../../../src/app/services/schemaService';
import { createInitialState, createStore, type Store } from '../../../../src/app/store';
import type { Decision } from '../../../../src/domain/decision';
import type { DocumentRecord } from '../../../../src/domain/document';
import type { Evidence } from '../../../../src/domain/evidence';
import type { ExtractionRun } from '../../../../src/domain/extractionRun';
import type { SchemaField } from '../../../../src/domain/schemaField';
import type { StudyRecord } from '../../../../src/domain/study';
import { readDocuments } from '../../../../src/features/documents/documentRepository';
import { readStudies } from '../../../../src/features/documents/studyRepository';
import * as previewCheckModule from '../../../../src/features/documents/preparePreviewCheck';
import { readEvidenceRows } from '../../../../src/features/extraction/evidenceRepository';
import { readPilotRuns } from '../../../../src/features/extraction/runRepository';
import { getSchemaFieldsByVersion, listSchemaVersions } from '../../../../src/features/schema/schemaRepository';
import type { DisposablePdfDocument } from '../../../../src/features/documents/extractTextLayer';
import {
  AnnotationConflictError,
  readResultsDataRows,
  readStudyDataSheet,
  upsertResultsDataRows,
  upsertStudyDataRows,
} from '../../../../src/features/extraction/annotationRepository';
import {
  appendArmStructureVersion,
  readArmStructuresByStudy,
} from '../../../../src/features/verification/armStructureRepository';
import {
  appendDecisionRows,
  readAllDecisions,
} from '../../../../src/features/verification/decisionRepository';
import type { VerificationData } from '../../../../src/features/verification/types';
import { ensureChildFolder, getFileBinary, getFileText } from '../../../../src/lib/google/drive';
import { getCurrentUserEmail } from '../../../../src/lib/google/identity';
import type { OfflineQueue } from '../../../../src/lib/storage/offlineQueue';

// pilotService → makeLoadDocumentPageImages → lib/pdf/loadPdf 経由で
// pdfjs-dist（ESM 専用）が require されるのを防ぐ（bootstrap.test.ts と同じ対策。
// loadDocumentPageImages 自体の挙動は tests/unit/features/documents/loadDocumentPageImages.test.ts で検証済み）
jest.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: jest.fn(),
}));
jest.mock('../../../../src/app/services/extractionService', () => ({
  runExtraction: jest.fn(),
}));
jest.mock('../../../../src/app/services/schemaService', () => ({
  ...jest.requireActual('../../../../src/app/services/schemaService'),
  resolveProtocol: jest.fn(),
}));
jest.mock('../../../../src/app/services/relocateQuoteService', () => ({
  relocateQuote: jest.fn(),
}));
jest.mock('../../../../src/features/documents/documentRepository', () => ({
  readDocuments: jest.fn(),
}));
jest.mock('../../../../src/features/documents/studyRepository', () => ({
  // resolveActiveStudies / studyLabelMap は純粋関数なので実物を使う
  ...jest.requireActual('../../../../src/features/documents/studyRepository'),
  readStudies: jest.fn(),
}));
jest.mock('../../../../src/features/extraction/evidenceRepository', () => ({
  readEvidenceRows: jest.fn(),
}));
jest.mock('../../../../src/features/extraction/runRepository', () => ({
  readPilotRuns: jest.fn(),
}));
jest.mock('../../../../src/features/schema/schemaRepository', () => ({
  getSchemaFieldsByVersion: jest.fn(),
  listSchemaVersions: jest.fn(),
}));
jest.mock('../../../../src/features/extraction/annotationRepository', () => ({
  ...jest.requireActual('../../../../src/features/extraction/annotationRepository'),
  readResultsDataRows: jest.fn(),
  readStudyDataSheet: jest.fn(),
  upsertResultsDataRows: jest.fn(),
  upsertStudyDataRows: jest.fn(),
}));
jest.mock('../../../../src/features/verification/decisionRepository', () => ({
  appendDecisionRows: jest.fn(),
  readAllDecisions: jest.fn(),
}));
jest.mock('../../../../src/features/verification/armStructureRepository', () => ({
  // latestArmStructure は純粋関数なので実物を使う
  ...jest.requireActual('../../../../src/features/verification/armStructureRepository'),
  appendArmStructureVersion: jest.fn(),
  readArmStructuresByStudy: jest.fn(),
}));
jest.mock('../../../../src/lib/google/drive', () => ({
  ensureChildFolder: jest.fn(),
  getFileBinary: jest.fn(),
  getFileText: jest.fn(),
}));
jest.mock('../../../../src/lib/google/identity', () => ({
  getCurrentUserEmail: jest.fn(),
}));

const runExtractionMock = runExtraction as jest.MockedFunction<typeof runExtraction>;
const resolveProtocolMock = resolveProtocol as jest.MockedFunction<typeof resolveProtocol>;
const relocateQuoteMock = relocateQuote as jest.MockedFunction<typeof relocateQuote>;
const readDocumentsMock = readDocuments as jest.MockedFunction<typeof readDocuments>;
const readStudiesMock = readStudies as jest.MockedFunction<typeof readStudies>;
const readEvidenceRowsMock = readEvidenceRows as jest.MockedFunction<typeof readEvidenceRows>;
const readPilotRunsMock = readPilotRuns as jest.MockedFunction<typeof readPilotRuns>;
const getSchemaFieldsByVersionMock = getSchemaFieldsByVersion as jest.MockedFunction<
  typeof getSchemaFieldsByVersion
>;
const readStudyDataSheetMock = readStudyDataSheet as jest.MockedFunction<typeof readStudyDataSheet>;
const readResultsDataRowsMock = readResultsDataRows as jest.MockedFunction<typeof readResultsDataRows>;
const upsertStudyMock = upsertStudyDataRows as jest.MockedFunction<typeof upsertStudyDataRows>;
const upsertResultsMock = upsertResultsDataRows as jest.MockedFunction<
  typeof upsertResultsDataRows
>;
const appendDecisionsMock = appendDecisionRows as jest.MockedFunction<typeof appendDecisionRows>;
const readAllDecisionsMock = readAllDecisions as jest.MockedFunction<typeof readAllDecisions>;
const appendArmVersionMock = appendArmStructureVersion as jest.MockedFunction<
  typeof appendArmStructureVersion
>;
const readArmStructuresMock = readArmStructuresByStudy as jest.MockedFunction<
  typeof readArmStructuresByStudy
>;
const ensureChildFolderMock = ensureChildFolder as jest.MockedFunction<typeof ensureChildFolder>;
const getFileBinaryMock = getFileBinary as jest.MockedFunction<typeof getFileBinary>;
const getFileTextMock = getFileText as jest.MockedFunction<typeof getFileText>;
const getCurrentUserEmailMock = getCurrentUserEmail as jest.MockedFunction<
  typeof getCurrentUserEmail
>;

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

function makeRun(overrides: Partial<ExtractionRun> = {}): ExtractionRun {
  return {
    runId: 'run-1',
    runType: 'pilot',
    schemaVersion: 1,
    studyIds: ['study-doc-1'],
    provider: 'gemini',
    requestedModel: 'gemini-test',
    modelVersion: 'gemini-test-001',
    inputMode: 'text_only',
    status: 'done',
    startedAt: 't1',
    finishedAt: 't2',
    tokensIn: 100,
    tokensOut: 50,
    costEstimate: 0.01,
    fieldIds: null,
    warnings: null,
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
          { str: 'a total of 120', transform: [1, 0, 0, 1, 0, 700], width: 140, height: 10, hasEOL: false },
        ],
      }),
      cleanup: jest.fn(),
    }),
    destroy: jest.fn().mockResolvedValue(undefined),
  };
}

/** persistPilotRelocateQuote のテスト用最小 VerificationData（issue #94） */
function makeVerificationData(overrides: Partial<VerificationData> = {}): VerificationData {
  return {
    quoteSetRows: [],
    study: {
      studyId: 'study-doc-1',
      reviewSet: null,
      studyLabel: 'Smith 2020',
      registrationId: null,
      createdAt: 't0',
      createdBy: ME,
      note: null,
    },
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

function makeDeps(overrides: Partial<PilotServiceDeps> = {}): PilotServiceDeps {
  return {
    google: { fetch: jest.fn(), getAccessToken: jest.fn() },
    profile: { getProfileUserInfo: jest.fn() } as unknown as PilotServiceDeps['profile'],
    loadApiKey: jest.fn().mockResolvedValue('api-key'),
    buildProvider: jest.fn(),
    loadPdf: jest.fn().mockResolvedValue(makePdf()),
    decisionQueue: makeQueue(),
    newUuid: () => 'uuid-1',
    now: () => 't-now',
    ...overrides,
  };
}

/** documents から一意 study を導出する（テスト用の既定 studies） */
function studiesFor(documents: readonly DocumentRecord[]): StudyRecord[] {
  const ids = [...new Set(documents.map((d) => d.studyId))];
  return ids.map((studyId) => ({
    studyId,
    reviewSet: null,
    studyLabel: `label-${studyId}`,
    registrationId: null,
    createdAt: 't0',
    createdBy: ME,
    note: null,
  }));
}

function makeStore(patch: {
  withProject?: boolean;
  documents?: DocumentRecord[] | null;
  studies?: StudyRecord[] | null;
  fields?: SchemaField[] | null;
  pilot?: Partial<ReturnType<typeof createInitialState>['pilot']>;
  schemaModel?: string;
}): Store {
  const state = createInitialState();
  if (patch.withProject !== false) {
    state.currentProject = {
      projectId: 'p1',
      spreadsheetId: 'sheet-1',
      driveFolderId: 'folder-1',
      name: 'テスト SR',
    };
  }
  const records = patch.documents ?? null;
  const studies =
    patch.studies !== undefined ? patch.studies : records === null ? null : studiesFor(records);
  state.documents = { ...state.documents, records, studies };
  state.schema = {
    ...state.schema,
    currentFields: patch.fields ?? null,
    model: patch.schemaModel ?? '',
  };
  state.pilot = { ...state.pilot, ...(patch.pilot ?? {}) };
  return createStore(state);
}

function toastTexts(): string[] {
  return Array.from(document.querySelectorAll('.toast')).map((node) => node.textContent ?? '');
}

beforeEach(() => {
  jest.mocked(listSchemaVersions).mockResolvedValue([]);
  jest.mocked(readAllSchemaOutcomes).mockResolvedValue([]);
  document.body.innerHTML = '';
  resolveProtocolMock.mockResolvedValue({
    protocol: { version: 1 } as never,
    text: 'PROTOCOL TEXT',
  });
  ensureChildFolderMock.mockImplementation(async (name: string) => ({
    id: `${name}-id`,
    webViewLink: `https://drive.example/${name}`,
  }));
  readAllDecisionsMock.mockResolvedValue([]);
  readEvidenceRowsMock.mockResolvedValue([]);
  readStudiesMock.mockResolvedValue([]);
  readStudyDataSheetMock.mockResolvedValue({ fieldNames: [], rows: [] });
  readResultsDataRowsMock.mockResolvedValue([]);
  readArmStructuresMock.mockResolvedValue([]);
  getFileBinaryMock.mockResolvedValue(new ArrayBuffer(8));
  getFileTextMock.mockResolvedValue('');
  getCurrentUserEmailMock.mockResolvedValue(ME);
});

describe('initPilotSelection', () => {
  test('テキスト層のある先頭 3 study を既定選択し、S5 のモデル入力を引き継ぐ', () => {
    const docs = [
      makeDocument({ documentId: 'd1' }),
      makeDocument({ documentId: 'd2', textStatus: 'no_text_layer' }),
      makeDocument({ documentId: 'd3' }),
      makeDocument({ documentId: 'd4' }),
      makeDocument({ documentId: 'd5' }),
    ];
    const store = makeStore({ documents: docs, schemaModel: 'gemini-from-s5' });
    initPilotSelection(store);
    expect(store.getState().pilot.selectedStudyIds).toEqual(['study-d1', 'study-d3', 'study-d4']);
    expect(store.getState().pilot.model).toBe('gemini-from-s5');
    expect(store.getState().pilot.selectionInitialized).toBe(true);
  });

  test('既に初期化済み・文献未読込のときは何もしない', () => {
    const initializedStore = makeStore({
      documents: [makeDocument()],
      pilot: { selectionInitialized: true, selectedStudyIds: [] },
    });
    initPilotSelection(initializedStore);
    expect(initializedStore.getState().pilot.selectedStudyIds).toEqual([]);

    const unloadedStore = makeStore({ documents: null });
    initPilotSelection(unloadedStore);
    expect(unloadedStore.getState().pilot.selectionInitialized).toBe(false);
  });

  test('ユーザーが入力済みのモデル名は上書きしない', () => {
    const store = makeStore({
      documents: [makeDocument()],
      schemaModel: 'gemini-from-s5',
      pilot: { model: 'user-model' },
    });
    initPilotSelection(store);
    expect(store.getState().pilot.model).toBe('user-model');
  });

  test('除外文書は既定選択の候補から外れる（issue #181。全除外 study は候補ごと消え、一部除外は残る）', () => {
    const docs = [
      makeDocument({ documentId: 'd1' }), // 除外なし
      makeDocument({ documentId: 'd2', excluded: true, exclusionReason: 'duplicate' }), // study 丸ごと除外
      makeDocument({ documentId: 'd3' }),
    ];
    const store = makeStore({ documents: docs });
    initPilotSelection(store);
    expect(store.getState().pilot.selectedStudyIds).toEqual(['study-d1', 'study-d3']);
  });
});

describe('togglePilotStudy / setPilotModel', () => {
  test('ページ画像の選択は画面再入場のリセットで外れる', () => {
    const store = makeStore({});
    expect(store.getState().pilot.pageImages).toBe(false);
    setPilotPageImages(store, true);
    expect(store.getState().pilot.pageImages).toBe(true);
    resetPilotFieldSelection(store);
    expect(store.getState().pilot.pageImages).toBe(false);
  });
  test('選択・解除・重複追加・4 件目の拒否', () => {
    const store = makeStore({ pilot: { selectedStudyIds: ['s1', 's2'] } });
    togglePilotStudy(store, 's3', true);
    expect(store.getState().pilot.selectedStudyIds).toEqual(['s1', 's2', 's3']);
    togglePilotStudy(store, 's3', true); // 重複は無視
    expect(store.getState().pilot.selectedStudyIds).toEqual(['s1', 's2', 's3']);
    togglePilotStudy(store, 's4', true); // 4 件目はトーストで拒否
    expect(store.getState().pilot.selectedStudyIds).toEqual(['s1', 's2', 's3']);
    togglePilotStudy(store, 's2', false);
    expect(store.getState().pilot.selectedStudyIds).toEqual(['s1', 's3']);
  });

  test('モデル名は trim して保存する', () => {
    const store = makeStore({});
    setPilotModel(store, '  gemini-x  ');
    expect(store.getState().pilot.model).toBe('gemini-x');
  });
});

describe('resetPilotFieldSelection / togglePilotField / togglePilotFieldSection / togglePilotFieldSectionCollapse（issue #80）', () => {
  const fields = [
    makeField({ fieldId: 'f-1', section: 'methods' }),
    makeField({ fieldId: 'f-2', section: 'methods' }),
    makeField({ fieldId: 'f-3', section: 'results' }),
  ];

  test('resetPilotFieldSelection: 選択・折りたたみを既定へ戻す', () => {
    const store = makeStore({
      fields,
      pilot: {
        selectedFieldIds: ['f-1'],
        collapsedFieldSections: ['methods'],
      },
    });
    resetPilotFieldSelection(store);
    expect(store.getState().pilot.selectedFieldIds).toBeNull();
    expect(store.getState().pilot.collapsedFieldSections).toEqual([]);
  });

  test('togglePilotField: 単一項目の選択解除・追加', () => {
    const store = makeStore({ fields, pilot: { selectedFieldIds: null } });
    togglePilotField(store, 'f-2', false);
    expect(store.getState().pilot.selectedFieldIds?.sort()).toEqual(['f-1', 'f-3']);
    togglePilotField(store, 'f-2', true);
    expect(store.getState().pilot.selectedFieldIds).toBeNull();
  });

  test('togglePilotFieldSection: section 単位の全選択 / 全解除', () => {
    const store = makeStore({ fields, pilot: { selectedFieldIds: null } });
    togglePilotFieldSection(store, ['f-1', 'f-2'], false);
    expect(store.getState().pilot.selectedFieldIds).toEqual(['f-3']);
    togglePilotFieldSection(store, ['f-1', 'f-2'], true);
    expect(store.getState().pilot.selectedFieldIds).toBeNull();
  });

  test('togglePilotFieldSectionCollapse: 折りたたみの切替', () => {
    const store = makeStore({ fields, pilot: { collapsedFieldSections: [] } });
    togglePilotFieldSectionCollapse(store, 'methods');
    expect(store.getState().pilot.collapsedFieldSections).toEqual(['methods']);
    togglePilotFieldSectionCollapse(store, 'methods');
    expect(store.getState().pilot.collapsedFieldSections).toEqual([]);
  });

  test('togglePilotField / togglePilotFieldSection: スキーマ未読込（null）でも落ちない（防御分岐）', () => {
    const store = makeStore({ fields: null, pilot: { selectedFieldIds: null } });
    togglePilotField(store, 'f-1', false);
    expect(store.getState().pilot.selectedFieldIds).toBeNull();
    togglePilotFieldSection(store, ['f-1'], true);
    expect(store.getState().pilot.selectedFieldIds).toBeNull();
  });
});

describe('runPilot: 事前バリデーション', () => {
  test('プロジェクト未選択・実行中は何もしない', async () => {
    const noProject = makeStore({ withProject: false });
    await runPilot(noProject, makeDeps());
    expect(runExtractionMock).not.toHaveBeenCalled();

    const running = makeStore({ pilot: { running: true } });
    await runPilot(running, makeDeps());
    expect(runExtractionMock).not.toHaveBeenCalled();
  });

  test('スキーマ未読込（null / 空）はエラー文言を出す', async () => {
    for (const fields of [null, [] as SchemaField[]]) {
      const store = makeStore({ fields });
      await runPilot(store, makeDeps());
      expect(store.getState().pilot.runError).toContain('確定済みの表のデザインを読み込めていません');
    }
  });

  test('対象 0 本・モデル未入力・API キー未設定はエラー文言を出す', async () => {
    const noSelection = makeStore({ fields: [makeField()], pilot: { selectedStudyIds: [] } });
    await runPilot(noSelection, makeDeps());
    expect(noSelection.getState().pilot.runError).toContain('対象 study を 1〜3 件');

    const noFieldsSelected = makeStore({
      fields: [makeField()],
      documents: [makeDocument()],
      pilot: { selectedStudyIds: ['study-doc-1'], selectedFieldIds: [] },
    });
    await runPilot(noFieldsSelected, makeDeps());
    expect(noFieldsSelected.getState().pilot.runError).toContain('抽出項目を 1 つ以上選択してください');

    const noModel = makeStore({
      fields: [makeField()],
      documents: [makeDocument()],
      pilot: { selectedStudyIds: ['study-doc-1'], model: '' },
    });
    await runPilot(noModel, makeDeps());
    expect(noModel.getState().pilot.runError).toContain('モデルを選択してください');

    const noKey = makeStore({
      fields: [makeField()],
      documents: [makeDocument()],
      pilot: { selectedStudyIds: ['study-doc-1'], model: 'gemini-test' },
    });
    await runPilot(noKey, makeDeps({ loadApiKey: jest.fn().mockResolvedValue(null) }));
    expect(noKey.getState().pilot.runError).toContain('Gemini API キーが未設定です');
  });
});

describe('runPilot: 実行', () => {
  test('接続方式とモデルが食い違う場合は抽出を開始せず案内する', async () => {
    const store = makeReadyStore();
    store.setState({ pilot: { ...store.getState().pilot, model: 'gemini-2.5-pro' } });
    const deps = makeDeps({
      loadLlmConnectionSettings: async () => ({
        provider: 'anthropic', openAiCompatibleEndpoint: null, azureOpenAiEndpoint: null, localLlmEndpoint: null,
      }),
    });
    await runPilot(store, deps);
    expect(store.getState().pilot.runError).toBe(providerModelMismatchMessage('gemini-2.5-pro', 'anthropic'));
    expect(runExtractionMock).not.toHaveBeenCalled();
    expect(deps.buildProvider).not.toHaveBeenCalled();
  });

  test.each([true, false, 'consentError', 'runError'])('同意待ちの再操作を止め、終了時にロックを解除する: %s', async (outcome) => {
    const store = makeReadyStore();
    const before = store.getState();
    let resolveConsent!: (value: boolean) => void;
    let rejectConsent!: (error: Error) => void;
    const ensureAiDataConsent = jest.fn(() => new Promise<boolean>((resolve, reject) => {
      resolveConsent = resolve;
      rejectConsent = reject;
    }));
    if (outcome === 'runError') runExtractionMock.mockRejectedValueOnce(new Error('抽出失敗'));
    const deps = makeDeps({ ensureAiDataConsent });
    const pending = runPilot(store, deps);
    expect(store.getState().pilot.running).toBe(false);
    while (!resolveConsent) await Promise.resolve();
    expect(store.getState()).toBe(before);
    await runPilot(store, deps);
    expect(ensureAiDataConsent).toHaveBeenCalledTimes(1);
    expect(runExtractionMock).not.toHaveBeenCalled();
    if (outcome === 'consentError') rejectConsent(new Error('同意確認失敗'));
    else resolveConsent(outcome !== false);
    await pending;
    expect(runExtractionMock).toHaveBeenCalledTimes(outcome === true || outcome === 'runError' ? 1 : 0);
    expect(store.getState().pilot.running).toBe(false);
    if (outcome === false) expect(store.getState()).toBe(before);
    ensureAiDataConsent.mockResolvedValue(false);
    await runPilot(store, deps);
    expect(ensureAiDataConsent).toHaveBeenCalledTimes(2);
  });

  test('AI へ送る前の同意（issue #381）をキャンセルしたら抽出を始めず、画面も変えない', async () => {
    const store = makeReadyStore();
    const ensureAiDataConsent = jest.fn().mockResolvedValue(false);
    const before = store.getState().pilot;
    await runPilot(store, makeDeps({ ensureAiDataConsent }));
    expect(ensureAiDataConsent).toHaveBeenCalledWith('gemini');
    expect(runExtractionMock).not.toHaveBeenCalled();
    expect(store.getState().pilot).toEqual(before);
  });

  function makeReadyStore(): Store {
    return makeStore({
      documents: [makeDocument(), makeDocument({ documentId: 'doc-2' })],
      fields: [makeField()],
      pilot: { selectedStudyIds: ['study-doc-1'], model: 'gemini-test' },
    });
  }

  test('プレビュー版は実行前に警告し、再実行の確認では本文を再取得しない', async () => {
    const store = makeReadyStore();
    getFileTextMock.mockClear().mockResolvedValue('本文\nPREVIEW\f本文\nPREVIEW');
    const ensureAiDataConsent = jest.fn(async () => {
      expect(getFileTextMock).not.toHaveBeenCalled();
      return true;
    });
    const deps = makeDeps({ ensureAiDataConsent });
    await runPilot(store, deps);
    expect(ensureAiDataConsent).toHaveBeenCalledTimes(1);
    expect(store.getState().pilot.previewWarnings?.[0]).toContain('smith2020.pdf');
    expect(runExtractionMock).not.toHaveBeenCalled();
    const before = store.getState();
    await runPilot(store, { ...deps, ensureAiDataConsent: jest.fn().mockResolvedValue(false) });
    expect(store.getState()).toBe(before);
    expect(getFileTextMock).toHaveBeenCalledTimes(1);
    ensureAiDataConsent.mockResolvedValue(true);
    runExtractionMock.mockImplementationOnce(async (params, injected) => {
      expect(params.previewWarnings?.[0]?.filename).toBe('smith2020.pdf');
      await injected.loadDocumentPages('doc-1');
      expect(getFileTextMock).toHaveBeenCalledTimes(1);
      return makeOutcome({ studyIds: [] });
    });
    await runPilot(store, deps);
    expect(runExtractionMock).toHaveBeenCalledTimes(1);
  });

  test.each(['selection', 'project', 'documents'])('本文確認中に対象が変わったら警告せず実行もしない: %s', async (change) => {
    let finish!: (text: string) => void;
    let started!: () => void;
    const loading = new Promise<void>((resolve) => {
      started = resolve;
    });
    getFileTextMock.mockImplementationOnce(() => new Promise((resolve) => {
      finish = resolve;
      started();
    }));
    const store = makeReadyStore();
    const ensureAiDataConsent = jest.fn().mockResolvedValue(true);
    const request = runPilot(store, makeDeps({ ensureAiDataConsent }));
    await loading;
    expect(ensureAiDataConsent).toHaveBeenCalledTimes(1);
    if (change === 'selection') {
      togglePilotStudy(store, 'study-doc-1', false);
      togglePilotStudy(store, 'study-doc-2', true);
    } else if (change === 'project') {
      store.setState({ currentProject: null });
    } else {
      store.setState({ documents: { ...store.getState().documents, studies: null, records: null } });
    }
    finish('本文\nPREVIEW\f本文\nPREVIEW');
    await request;
    expect(store.getState().pilot.checkingPreview).toBe(false);
    expect(store.getState().pilot.running).toBe(false);
    expect(store.getState().pilot.previewWarnings ?? []).toEqual([]);
    expect(runExtractionMock).not.toHaveBeenCalled();
  });

  test('同意を取り消したら本文確認をせず、画面の状態を保持する', async () => {
    const store = makeReadyStore();
    const before = store.getState();
    getFileTextMock.mockClear();
    await runPilot(store, makeDeps({ ensureAiDataConsent: jest.fn().mockResolvedValue(false) }));
    expect(getFileTextMock).not.toHaveBeenCalled();
    expect(store.getState()).toBe(before);
  });

  test('本文確認自体が失敗しても確認中の状態とロックを解除する', async () => {
    const store = makeReadyStore();
    const check = jest.spyOn(previewCheckModule, 'preparePreviewCheck')
      .mockRejectedValueOnce(new Error('本文確認失敗'));
    try {
      await runPilot(store, makeDeps());
      expect(store.getState().pilot.checkingPreview).toBe(false);
      expect(store.getState().pilot.runError).toBe('本文確認失敗');
      expect(runExtractionMock).not.toHaveBeenCalled();
      await runPilot(store, makeDeps({ ensureAiDataConsent: jest.fn().mockResolvedValue(false) }));
      expect(check).toHaveBeenCalledTimes(1);
    } finally {
      check.mockRestore();
    }
  });

  test('本文確認中の状態を保持し、読込失敗でも実行へ進む', async () => {
    let fail!: (error: Error) => void;
    let started!: () => void;
    const loading = new Promise<void>((resolve) => {
      started = resolve;
    });
    getFileTextMock.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      fail = reject;
      started();
    }));
    const store = makeReadyStore();
    runExtractionMock.mockResolvedValueOnce(makeOutcome());
    const request = runPilot(store, makeDeps());
    await loading;
    expect(store.getState().pilot.checkingPreview).toBe(true);
    fail(new Error('本文読込失敗'));
    await request;
    expect(store.getState().pilot.checkingPreview).toBe(false);
    expect(runExtractionMock).toHaveBeenCalled();
  });

  test('プレビュー確認中に対象を変えたら改めて確認する', async () => {
    const store = makeReadyStore();
    getFileTextMock.mockResolvedValue('本文\nPREVIEW\f本文\nPREVIEW');
    const deps = makeDeps();
    await runPilot(store, deps);
    togglePilotStudy(store, 'study-doc-1', false);
    togglePilotStudy(store, 'study-doc-2', true);
    await runPilot(store, deps);
    expect(runExtractionMock).not.toHaveBeenCalled();
    expect(store.getState().pilot.previewWarnings).toHaveLength(1);
  });

  function makeOutcome(
    overrides: {
      status?: 'done' | 'partial_failure';
      studyIds?: string[];
      evidence?: Evidence[];
      transferError?: string | null;
      transferredRowCount?: number;
    } = {},
  ) {
    const status = overrides.status ?? 'done';
    return {
      run: makeRun({ status, studyIds: overrides.studyIds ?? ['study-doc-1'] }),
      transferError: overrides.transferError ?? null,
      // 既定 1: makeEvidence() 1 件（entity_level=study の f-total）が StudyData 1 行へ転記される想定
      transferredRowCount: overrides.transferredRowCount ?? 1,
      plan: {
        schemaVersion: 1,
        model: 'gemini-test',
        batches: [],
        inputMode: 'text_only' as const,
        tokensInEstimate: 100,
        tokensOutEstimate: 10,
        thinkingOutputMultiplier: 1,
        costEstimateUsd: 0.01,
        warnings: [],
      },
      result: {
        runId: 'run-1',
        status,
        evidence: overrides.evidence ?? [makeEvidence()],
        rejectedItems: [],
        batchFailures:
          status === 'partial_failure'
            ? [
                {
                  studyId: 'study-doc-1',
                  section: null,
                  reason: 'api_error' as const,
                  detail: '500',
                  failureKind: null,
                },
              ]
            : [],
        armWarnings: [],
        evidenceRowCountWarning: null,
        tokensIn: 100,
        tokensOut: 50,
        modelVersion: 'gemini-test-001',
      temperature: null,
      reasoningEffort: null,
      },
    };
  }

  test('完了したパイロットの使用済み study を外し、未使用の study を既定選択する', async () => {
    const documents = ['s1', 's2', 's3', 's4'].map((studyId) =>
      makeDocument({ documentId: studyId, studyId }),
    );
    const store = makeStore({ documents, fields: [makeField()], pilot: { model: 'gemini-test' } });
    initPilotSelection(store);
    expect(store.getState().pilot.selectedStudyIds).toEqual(['s1', 's2', 's3']);
    togglePilotStudy(store, 's1', true);
    runExtractionMock.mockResolvedValue(makeOutcome({ studyIds: ['s1', 's2', 's3'] }));
    await runPilot(store, makeDeps());
    expect(store.getState().pilot.selectedStudyIds).toEqual(['s4']);
    expect(store.getState().pilot.selectionTouched).toBe(false);
    expect(store.getState().pilot.selectionHistoryApplied).toBe(true);
  });

  test('Options の reasoning effort を runExtraction の依存へ渡す（issue #381）', async () => {
    const chromeMock = installChromeMock();
    chromeMock.storage.local.data['settings.defaultReasoningEffort'] = 'low';
    const store = makeReadyStore();
    runExtractionMock.mockResolvedValue(makeOutcome());
    await runPilot(store, makeDeps());
    expect(runExtractionMock.mock.calls[0]?.[1].reasoningEffort).toBe('low');
    delete chromeMock.storage.local.data['settings.defaultReasoningEffort'];
  });

  test('パイロット完了後に S5 を開くとキャッシュした版の移行候補を更新する', async () => {
    const store = makeReadyStore();
    const deps = makeDeps();
    store.setState({ schema: { ...store.getState().schema, versions: [{ schemaVersion: 1 } as SchemaVersion] } });
    runExtractionMock.mockResolvedValue(makeOutcome());
    await runPilot(store, deps);
    expect(store.getState().schema.migrationStale).toBe(true);
    readEvidenceRowsMock.mockResolvedValue([makeEvidence({ entityKey: 'outcome:pain' })]);
    await loadSchema(store, deps);
    expect(store.getState().schema.outcomeMigration?.rows).toEqual([expect.objectContaining({ id: 'pain' })]);
    expect(store.getState().schema.migrationStale).toBe(false);
  });

  test('ページ画像の明示選択を runExtraction へ渡す', async () => {
    const store = makeReadyStore();
    setPilotPageImages(store, true);
    runExtractionMock.mockResolvedValue(makeOutcome());
    await runPilot(store, makeDeps());
    expect(runExtractionMock.mock.calls[0]![0].pageImages).toBe(true);
  });

  test('非対応モデルへの変更後は追加画像を効かせない', async () => {
    const store = makeReadyStore();
    setPilotModel(store, 'deepseek/deepseek-v4-flash');
    setPilotPageImages(store, true);
    runExtractionMock.mockResolvedValue(makeOutcome());
    await runPilot(store, makeDeps());
    expect(runExtractionMock.mock.calls[0]![0].pageImages).toBe(false);
  });

  test('runExtraction を pilot 設定で呼び、counts と run 結果を反映して検証データを読み込む', async () => {
    const store = makeReadyStore();
    runExtractionMock.mockResolvedValue(makeOutcome());
    await runPilot(store, makeDeps());

    expect(runExtractionMock).toHaveBeenCalledTimes(1);
    const [params] = runExtractionMock.mock.calls[0] as unknown as [
      Parameters<typeof runExtraction>[0],
    ];
    expect(params).toMatchObject({
      spreadsheetId: 'sheet-1',
      logsLlmFolderId: 'llm-id',
      runType: 'pilot',
      model: 'gemini-test',
      protocolContext: 'PROTOCOL TEXT',
      // 全選択（既定）時は fieldIds: null で渡す（issue #80）
      fieldIds: null,
    });
    expect(params.documents.map((doc) => doc.documentId)).toEqual(['doc-1']);
    // pdf_native（handoff-scanned-pdf-native-highlight.md §7.4 PR2）経路のため
    // loadDocumentPageImages も executeRun へ渡せるよう runExtraction へ注入する
    const runDeps = runExtractionMock.mock.calls[0]?.[1];
    expect(typeof runDeps?.loadDocumentPageImages).toBe('function');

    const state = store.getState();
    expect(state.counts).toMatchObject({ pilotRuns: 1, evidenceRows: 1, dataRows: 1 });
    expect(state.pilot.running).toBe(false);
    expect(state.pilot.run?.runId).toBe('run-1');
    expect(state.pilot.runFields).toEqual([makeField()]);
    expect(state.pilot.evidence).toEqual([makeEvidence()]);
    // 完了後に最初の study の検証データが読み込まれる（配下の全文書を連結表示）
    expect(state.pilot.verifyStudyId).toBe('study-doc-1');
    expect(state.pilot.verification).not.toBeNull();
    expect(state.pilot.verification?.annotator).toBe(ME);
    // v0.10 study/document モデル: 文書の軽量素材（extractedPages）は bundle 組み立て時に持つ。
    // PDF バイナリは読まれておらず（issue #28 案3）、loadPdfView を呼んで初めて取得できる
    expect(state.pilot.verification?.documents[0]?.extractedPages).toEqual([]);
    expect(getFileBinaryMock).not.toHaveBeenCalled();
    const loaded = await state.pilot.verification?.loadPdfView('doc-1');
    expect(loaded?.pdf).not.toBeNull();
    expect(getFileBinaryMock).toHaveBeenCalledTimes(1);
  });

  test('ai 行への転記が失敗した場合: runError に転記失敗の文言を出し、toastDone/toastPartial ではなく専用トーストを出す', async () => {
    const store = makeReadyStore();
    runExtractionMock.mockResolvedValue(
      makeOutcome({ transferError: 'StudyData 書き込み失敗' }),
    );
    await runPilot(store, makeDeps());

    const state = store.getState();
    // AI 抽出自体は成功しているため run・evidence 等は通常どおり反映される
    expect(state.pilot.running).toBe(false);
    expect(state.pilot.run?.runId).toBe('run-1');
    expect(state.pilot.runError).toContain('StudyData 書き込み失敗');
    expect(state.pilot.runError).toContain('Evidence は保存済みです');
    const texts = toastTexts();
    expect(texts).toHaveLength(1);
    expect(texts[0]).not.toContain('パイロット抽出が完了しました');
    expect(texts[0]).not.toContain('パイロット抽出が部分的に失敗しました');
    expect(texts[0]).toContain('転記');
  });

  test('除外文書は抽出対象から外れる（issue #181）: 除外 study を選択していても対象文書が渡らない', async () => {
    const store = makeStore({
      documents: [
        makeDocument({ documentId: 'doc-1', excluded: true, exclusionReason: 'duplicate' }),
        makeDocument({ documentId: 'doc-2' }),
      ],
      fields: [makeField()],
      pilot: { selectedStudyIds: ['study-doc-1', 'study-doc-2'], model: 'gemini-test' },
    });
    runExtractionMock.mockResolvedValue(makeOutcome());
    await runPilot(store, makeDeps());

    const [params] = runExtractionMock.mock.calls[0] as unknown as [
      Parameters<typeof runExtraction>[0],
    ];
    // study-doc-1（除外済み文書のみ）は候補から消えるため対象に含まれない
    expect(params.documents.map((doc) => doc.documentId)).toEqual(['doc-2']);
  });

  // 画像非対応モデルの実行ブロック（issue #191 レビュー対応: extractService と同型の欠落）。
  // pilotView.ts には実行ボタンの disabled 表示がまだ無いため、ここが唯一のガードになる
  describe('画像非対応モデルの実行ブロック', () => {
    test('画像入力（no_text_layer）文書 + 実測 unsupported モデルは run を開始せず runError を出す', async () => {
      const store = makeStore({
        documents: [makeDocument({ documentId: 'doc-1', textStatus: 'no_text_layer' })],
        fields: [makeField()],
        pilot: { selectedStudyIds: ['study-doc-1'], model: 'qwen/qwen3-235b-a22b-2507' },
      });
      await runPilot(store, makeDeps());
      expect(store.getState().pilot.runError).toContain('qwen/qwen3-235b-a22b-2507');
      expect(store.getState().pilot.runError).toContain('画像入力');
      expect(store.getState().pilot.running).toBe(false);
      expect(runExtractionMock).not.toHaveBeenCalled();
    });

    test('画像入力文書が無ければ unsupported モデルでもブロックしない', async () => {
      const store = makeStore({
        documents: [makeDocument({ documentId: 'doc-1' })],
        fields: [makeField()],
        pilot: { selectedStudyIds: ['study-doc-1'], model: 'qwen/qwen3-235b-a22b-2507' },
      });
      runExtractionMock.mockResolvedValue(makeOutcome());
      await runPilot(store, makeDeps());
      expect(runExtractionMock).toHaveBeenCalledTimes(1);
    });

    test('unknown（カタログ外）モデルはブロックしない', async () => {
      const store = makeStore({
        documents: [makeDocument({ documentId: 'doc-1', textStatus: 'no_text_layer' })],
        fields: [makeField()],
        pilot: { selectedStudyIds: ['study-doc-1'], model: 'mystery-model' },
      });
      runExtractionMock.mockResolvedValue(makeOutcome());
      await runPilot(store, makeDeps());
      expect(runExtractionMock).toHaveBeenCalledTimes(1);
    });
  });

  test('サブセット選択時は絞った fields + 選択 field_ids を runExtraction へ渡す。埋め込み検証 UI の runFields は絞り込まない（issue #80）', async () => {
    const fields = [makeField({ fieldId: 'f-1' }), makeField({ fieldId: 'f-2' })];
    const store = makeStore({
      documents: [makeDocument()],
      fields,
      pilot: { selectedStudyIds: ['study-doc-1'], model: 'gemini-test', selectedFieldIds: ['f-2'] },
    });
    runExtractionMock.mockResolvedValue(makeOutcome({ evidence: [makeEvidence({ fieldId: 'f-2' })] }));
    await runPilot(store, makeDeps());
    const [params] = runExtractionMock.mock.calls[0] as unknown as [
      Parameters<typeof runExtraction>[0],
    ];
    expect(params.fieldIds).toEqual(['f-2']);
    expect(params.fields.map((field) => field.fieldId)).toEqual(['f-2']);
    // 埋め込み検証 UI（runFields）は全項目のまま。人間が未抽出項目も手動判定できるようにするため
    expect(store.getState().pilot.runFields?.map((field) => field.fieldId)).toEqual(['f-1', 'f-2']);
  });

  test('保存した OpenAI 互換接続をパイロット抽出へ渡す', async () => {
    const store = makeReadyStore();
    runExtractionMock.mockResolvedValue(makeOutcome());
    await runPilot(
      store,
      makeDeps({
        loadLlmConnectionSettings: async () => ({
          provider: 'openai_compatible',
          openAiCompatibleEndpoint: 'https://llm.example/v1/chat/completions',
          azureOpenAiEndpoint: null, localLlmEndpoint: null,
        }),
        loadApiKey: jest.fn().mockResolvedValue('custom-key'),
      }),
    );
    const runDeps = runExtractionMock.mock.calls[0]?.[1];
    expect(runDeps).toMatchObject({
      apiKey: 'custom-key',
      provider: 'openai_compatible',
      endpoint: 'https://llm.example/v1/chat/completions',
    });
  });

  test('進捗コールバックが pilot.progress を更新する', async () => {
    const store = makeReadyStore();
    let observed: unknown = null;
    runExtractionMock.mockImplementation(async (params) => {
      params.onProgress?.({ totalBatches: 2, completedBatches: 1, studyId: 'study-doc-1', section: null, failure: null });
      observed = store.getState().pilot.progress;
      return makeOutcome();
    });
    await runPilot(store, makeDeps());
    expect(observed).toEqual({
      totalBatches: 2,
      completedBatches: 1,
      studyId: 'study-doc-1',
      section: null,
      failure: null,
    });
    expect(store.getState().pilot.progress).toBeNull();
  });

  test('partial_failure はバッチ失敗の内訳を保持する', async () => {
    const store = makeReadyStore();
    runExtractionMock.mockResolvedValue(makeOutcome({ status: 'partial_failure' }));
    await runPilot(store, makeDeps());
    expect(store.getState().pilot.batchFailures).toHaveLength(1);
    expect(store.getState().pilot.run?.status).toBe('partial_failure');
  });

  test('完了した run を履歴の先頭へ足し、historyInitialized を立てる', async () => {
    const existing = makeRun({ runId: 'run-0' });
    const store = makeStore({
      documents: [makeDocument()],
      fields: [makeField()],
      pilot: {
        selectedStudyIds: ['study-doc-1'],
        model: 'gemini-test',
        history: [existing],
        historyInitialized: false,
      },
    });
    runExtractionMock.mockResolvedValue(makeOutcome());
    await runPilot(store, makeDeps());
    const { pilot } = store.getState();
    expect(pilot.history?.map((run) => run.runId)).toEqual(['run-1', 'run-0']);
    expect(pilot.historyInitialized).toBe(true);
  });

  test('履歴未読込（null）のときは新 run だけの履歴になる', async () => {
    const store = makeReadyStore();
    runExtractionMock.mockResolvedValue(makeOutcome());
    await runPilot(store, makeDeps());
    expect(store.getState().pilot.history?.map((run) => run.runId)).toEqual(['run-1']);
  });

  test('documents / studies が未読込（documents スライス未読込）なら、実行前の候補照合（issue #181 PR レビュー対応）で対象 0 件扱いとなりエラーになる', async () => {
    // S6/S7 は通常 documents スライスを読み込んでから study を選択させるため、
    // documents スライス未読込のまま selectedStudyIds が入っている状態は本来起こらないが、
    // 起きた場合でも「候補との積集合」の検証で弾かれることを確認する（readDocuments/readStudies を
    // 呼んで実行してしまわない）
    const store = makeStore({
      documents: null,
      studies: null,
      fields: [makeField()],
      pilot: { selectedStudyIds: ['study-doc-1'], model: 'gemini-test' },
    });
    runExtractionMock.mockResolvedValue(makeOutcome());
    await runPilot(store, makeDeps());
    expect(readDocumentsMock).not.toHaveBeenCalled();
    expect(readStudiesMock).not.toHaveBeenCalled();
    expect(runExtractionMock).not.toHaveBeenCalled();
    expect(store.getState().pilot.run).toBeNull();
    expect(store.getState().pilot.runError).toContain('対象 study を 1〜3 件選択してください');
  });

  test('抽出対象が空（studyIds なし）なら検証読み込みをスキップする', async () => {
    const store = makeReadyStore();
    runExtractionMock.mockResolvedValue(makeOutcome({ studyIds: [], evidence: [] }));
    await runPilot(store, makeDeps());
    expect(store.getState().pilot.verification).toBeNull();
    expect(readAllDecisionsMock).not.toHaveBeenCalled();
  });

  test('実行の失敗は runError に落ちる', async () => {
    const store = makeReadyStore();
    runExtractionMock.mockReset();
    runExtractionMock.mockRejectedValue(new Error('LLM 呼び出し失敗'));
    await runPilot(store, makeDeps());
    expect(store.getState().pilot).toMatchObject({
      running: false,
      progress: null,
      runError: 'LLM 呼び出し失敗',
    });
  });

  test('Error 以外の throw は文字列化して runError に出す', async () => {
    const store = makeReadyStore();
    runExtractionMock.mockReset();
    runExtractionMock.mockRejectedValue('壊れた応答');
    await runPilot(store, makeDeps());
    expect(store.getState().pilot.runError).toBe('壊れた応答');
  });

  test('now 未注入でも ISO 時刻で転記時刻を作る（既定の nowIso8601）', async () => {
    const store = makeReadyStore();
    runExtractionMock.mockResolvedValue(makeOutcome());
    await runPilot(store, makeDeps({ now: undefined }));
    expect(store.getState().pilot.run?.runId).toBe('run-1');
  });

  // PR #190 のレビュー対応: 抽出前に #/verify・#/dashboard を開いてキャッシュされた
  // 空一覧・空集計が、パイロット完了後も再読込されず残ってしまう問題への対処
  describe('verify / dashboard キャッシュの無効化（PR #190）', () => {
    function seedCaches(store: Store): void {
      store.setState({
        verify: { ...store.getState().verify, targets: [], loadError: '前回のエラー' },
        dashboard: {
          ...store.getState().dashboard,
          data: {
            sections: [],
            rows: [],
            totals: {
              progress: { decided: 0, total: 0 },
              accuracy: { accept: 0, edit: 0, reject: 0, notReported: 0, decided: 0 },
              anchor: { numerator: 0, denominator: 0 },
              notReported: { numerator: 0, denominator: 0 },
            },
          },
        },
      });
    }

    test('done: verify.targets / dashboard.data を null に戻す', async () => {
      const store = makeReadyStore();
      seedCaches(store);
      runExtractionMock.mockResolvedValue(makeOutcome({ status: 'done' }));
      await runPilot(store, makeDeps());
      expect(store.getState().verify.targets).toBeNull();
      expect(store.getState().dashboard.data).toBeNull();
    });

    test('partial_failure でも同様に無効化する', async () => {
      const store = makeReadyStore();
      seedCaches(store);
      runExtractionMock.mockResolvedValue(makeOutcome({ status: 'partial_failure' }));
      await runPilot(store, makeDeps());
      expect(store.getState().verify.targets).toBeNull();
      expect(store.getState().dashboard.data).toBeNull();
    });

    test('実行例外（catch）では無効化しない', async () => {
      const store = makeReadyStore();
      seedCaches(store);
      runExtractionMock.mockRejectedValue(new Error('boom'));
      await runPilot(store, makeDeps());
      expect(store.getState().verify.targets).toEqual([]);
      expect(store.getState().dashboard.data).not.toBeNull();
    });
  });
});

describe('loadPilotVerification', () => {
  function makeRanStore(): Store {
    return makeStore({
      documents: [makeDocument(), makeDocument({ documentId: 'doc-2', driveFileId: 'drive-2' })],
      fields: [makeField()],
      pilot: {
        run: makeRun({ studyIds: ['study-doc-1', 'study-doc-2'] }),
        runFields: [makeField()],
        evidence: [
          makeEvidence(),
          makeEvidence({ evidenceId: 'ev-2', studyId: 'study-doc-2', documentId: 'doc-2' }),
        ],
      },
    });
  }

  test('一覧への追加の保存中から読み込み状態を保ち、別の論文にも空セルを出す', async () => {
    const store = makeRanStore();
    const field = makeField({ entityLevel: 'outcome_result', fieldName: 'outcome_name' });
    const outcome: SchemaOutcome = { schemaVersion: 1, outcomeIndex: 1, outcomeId: 'pain', outcomeLabel: '痛み',
      aliases: [], description: null, typicalTimepoints: null, addedVia: 'schema_editor', note: null };
    jest.mocked(readAllSchemaOutcomes).mockResolvedValue([outcome]);
    jest.mocked(listSchemaVersions).mockResolvedValue([{ schemaVersion: 1 } as SchemaVersion]);
    jest.mocked(getSchemaFieldsByVersion).mockResolvedValue([field]);
    readArmStructuresMock.mockImplementation(async (_spreadsheetId, studyId) => [{ studyId, version: 1,
      armKey: 'arm:1', armName: '全体', annotator: ME, annotatorType: 'human_with_ai', confirmedAt: 't1', note: null }]);
    store.setState({ role: { ...store.getState().role, role: 'owner' },
      pilot: { ...store.getState().pilot, runFields: [field], evidence: [] } });
    const deps = makeDeps();
    await loadPilotVerification(store, deps, 'study-doc-1');
    jest.mocked(saveSchemaVersion).mockImplementation(async (params) => {
      expect(store.getState().pilot.verifyLoading).toBe(true);
      return { version: { schemaVersion: 2 } as SchemaVersion, fields: [field],
        outcomes: params.outcomes.map((row, index) => ({ ...outcome, ...row, schemaVersion: 2, outcomeIndex: index + 1 })) };
    });
    await addPilotOutcome(store, deps, { outcomeId: 'sleep_quality', outcomeLabel: '睡眠', aliases: [],
      description: null, typicalTimepoints: null, addedVia: 'pilot_verify', note: null, idLocked: false, idEdited: false });
    await loadPilotVerification(store, deps, 'study-doc-2');
    const data = store.getState().pilot.verification!;
    const model = buildTabModel('outcome_result', data.fields, data.evidence, data.decisions,
      { outcomeList: data.outcomeList, armStructure: data.armStructure });
    expect(model.cells.find((cell) => cell.entityKey === 'outcome:sleep_quality|arm:1'))
      .toMatchObject({ state: { status: 'unverified', value: null }, evidence: null });
    expect(store.getState().pilot.verifyLoading).toBe(false);
  });

  test('ほかの研究だけに既存のキーがあっても移行が必要になる', async () => {
    readEvidenceRowsMock.mockResolvedValue([makeEvidence({ studyId: 'outside', entityKey: 'outcome:old' })]);
    const store = makeRanStore();
    await loadPilotVerification(store, makeDeps(), 'study-doc-1');
    expect(store.getState().pilot.verification?.outcomeMigrationRequired).toBe(true);
  });

  test('論文を切り替えても移行の判定のために Evidence タブを読み直さない', async () => {
    readEvidenceRowsMock.mockResolvedValue([makeEvidence({ studyId: 'outside', entityKey: 'outcome:old' })]);
    const store = makeRanStore();
    await loadPilotVerification(store, makeDeps(), 'study-doc-1');
    const reads = readEvidenceRowsMock.mock.calls.length;
    await loadPilotVerification(store, makeDeps(), 'study-doc-2');
    expect(readEvidenceRowsMock.mock.calls.length).toBe(reads);
    expect(store.getState().pilot.verification?.outcomeMigrationRequired).toBe(true);
  });

  test('埋め込み検証は現行一覧を共有し、study 切替で読み直さない', async () => {
    jest.mocked(readAllSchemaOutcomes).mockResolvedValue([{ aliases: [] as string[], schemaVersion: 2, outcomeId: 'pain' } as SchemaOutcome]);
    jest.mocked(listSchemaVersions).mockResolvedValue([{ schemaVersion: 2 } as SchemaVersion]);
    const store = makeRanStore();
    await loadPilotVerification(store, makeDeps(), 'study-doc-1');
    await loadPilotVerification(store, makeDeps(), 'study-doc-2');
    expect(store.getState().pilot.verification?.outcomeList?.currentIds).toEqual(new Set(['pain']));
    expect(readAllSchemaOutcomes).toHaveBeenCalledTimes(1);
    expect(listSchemaVersions).toHaveBeenCalledTimes(1);
  });

  test('一覧キャッシュを無効化した後は検証中の同じ論文でも現行一覧を読み直す', async () => {
    jest.mocked(readAllSchemaOutcomes).mockResolvedValue([{ aliases: [] as string[], schemaVersion: 2, outcomeId: 'pain' } as SchemaOutcome]);
    jest.mocked(listSchemaVersions).mockResolvedValue([{ schemaVersion: 2 } as SchemaVersion]);
    const store = makeRanStore();
    const deps = makeDeps();
    await loadPilotVerification(store, deps, 'study-doc-1');
    expect(store.getState().pilot.verifyStudyId).toBe('study-doc-1');
    expect(store.getState().pilot.verification?.outcomeList?.currentIds).toEqual(new Set(['pain']));

    store.setState({ pilot: { ...store.getState().pilot, outcomeList: undefined } });
    jest.mocked(readAllSchemaOutcomes).mockResolvedValue([{ aliases: [] as string[], schemaVersion: 3, outcomeId: 'sleep' } as SchemaOutcome]);
    jest.mocked(listSchemaVersions).mockResolvedValue([{ schemaVersion: 3 } as SchemaVersion]);
    await loadPilotVerification(store, deps, 'study-doc-1');

    expect(store.getState().pilot.verification?.outcomeList?.currentIds).toEqual(new Set(['sleep']));
    expect(store.getState().pilot.outcomeList?.schemaVersion).toBe(3);
    expect(readAllSchemaOutcomes).toHaveBeenCalledTimes(2);
    expect(listSchemaVersions).toHaveBeenCalledTimes(2);
  });

  test('run 未実行・プロジェクト未選択のときは何もしない', async () => {
    await loadPilotVerification(makeStore({ withProject: false }), makeDeps(), 'study-doc-1');
    await loadPilotVerification(makeStore({}), makeDeps(), 'study-doc-1');
    expect(readAllDecisionsMock).not.toHaveBeenCalled();
  });

  test('study が見つからないときは verifyError', async () => {
    const store = makeRanStore();
    await loadPilotVerification(store, makeDeps(), 'study-9');
    expect(store.getState().pilot.verifyError).toContain('study-9 が見つかりません');
  });

  test('documents / studies が未読込（documents スライス未読込）のときは readDocuments / readStudies で解決してから検証データ束を組み立てる', async () => {
    const store = makeStore({
      documents: null,
      studies: null,
      fields: [makeField()],
      pilot: {
        run: makeRun({ studyIds: ['study-doc-1'] }),
        runFields: [makeField()],
        evidence: [makeEvidence()],
      },
    });
    readDocumentsMock.mockResolvedValue([makeDocument()]);
    readStudiesMock.mockResolvedValue([
      {
        studyId: 'study-doc-1',
        reviewSet: null,
        studyLabel: 'label',
        registrationId: null,
        createdAt: 't0',
        createdBy: ME,
        note: null,
      },
    ]);
    await loadPilotVerification(store, makeDeps(), 'study-doc-1');
    expect(readDocumentsMock).toHaveBeenCalledWith('sheet-1', expect.anything());
    expect(readStudiesMock).toHaveBeenCalledWith('sheet-1', expect.anything());
    expect(store.getState().pilot.verifyError).toBeNull();
    expect(store.getState().pilot.verification?.study.studyId).toBe('study-doc-1');
  });

  test('検証データ束を組み立てる（当該 study の Evidence だけ / StudyData の自分の行）', async () => {
    const store = makeRanStore();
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
    await loadPilotVerification(store, makeDeps(), 'study-doc-1');
    const { pilot } = store.getState();
    expect(pilot.verifyLoading).toBe(false);
    expect(pilot.verification?.evidence.map((item) => item.evidenceId)).toEqual(['ev-1']);
    expect(pilot.verification?.documents.map((doc) => doc.document.documentId)).toEqual(['doc-1']);
    expect(pilot.studyValues).toEqual({ sample_size_total: '100' });
    // bundle 組み立て時点では PDF を読まない（issue #28 案3）。loadPdfView で初めて取得できる
    expect(getFileBinaryMock).not.toHaveBeenCalled();
    const loaded = await pilot.verification?.loadPdfView('doc-1');
    expect(loaded?.pdfError).toBeNull();
    // ビューア用ドキュメントは元 PDF のページをそのまま返す
    await expect(loaded?.pdf?.getPage(1)).resolves.toBeDefined();
    // レイアウトモードは検証データ束の読込時に settingsStore から読む（issue #38。未設定は既定 focus）
    expect(pilot.layoutMode).toBe('focus');
    // 楽観ロックのトークン（issue #64）は bundle の値をそのまま反映する
    expect(pilot.studyRowUpdatedAt).toBe('t0');
  });

  test('データ束読込のたびに楽観ロックのトークン・競合バナーをリセットしてから読み直す（issue #64）', async () => {
    const store = makeRanStore();
    store.setState({
      pilot: {
        ...store.getState().pilot,
        studyRowUpdatedAt: 'stale',
        resultsRowUpdatedAt: { stale: 'stale' },
        conflictMessage: '前回の競合メッセージ',
      },
    });
    await loadPilotVerification(store, makeDeps(), 'study-doc-1');
    const { pilot } = store.getState();
    expect(pilot.conflictMessage).toBeNull();
    expect(pilot.studyRowUpdatedAt).toBeNull(); // 自分の行が無いので null
    expect(pilot.resultsRowUpdatedAt).toEqual({});
  });

  test('自分の StudyData 行が無ければ空 values から始める。email 不明は空文字 annotator', async () => {
    const store = makeRanStore();
    getCurrentUserEmailMock.mockResolvedValue(null);
    await loadPilotVerification(store, makeDeps(), 'study-doc-1');
    expect(store.getState().pilot.studyValues).toEqual({});
    expect(store.getState().pilot.verification?.annotator).toBe('');
  });

  test('PDF の読み込み失敗は pdfError に留め、フォーム検証は続行できる', async () => {
    const store = makeRanStore();
    getFileBinaryMock.mockRejectedValue(new Error('404 not found'));
    await loadPilotVerification(store, makeDeps(), 'study-doc-1');
    const { verification } = store.getState().pilot;
    const loaded = await verification?.loadPdfView('doc-1');
    expect(loaded?.pdf).toBeNull();
    expect(loaded?.pdfError).toBe('404 not found');
    expect(loaded?.textPages).toEqual([]);
    expect(store.getState().pilot.verifyError).toBeNull();
  });

  test('Decisions の読み込み失敗は verifyError', async () => {
    const store = makeRanStore();
    readAllDecisionsMock.mockRejectedValue(new Error('権限がありません'));
    await loadPilotVerification(store, makeDeps(), 'study-doc-1');
    expect(store.getState().pilot.verifyError).toBe('権限がありません');
    expect(store.getState().pilot.verifyLoading).toBe(false);
  });

  test('study 切替時は前の PDF を破棄する（disposePdf）', async () => {
    const store = makeRanStore();
    const pdf = makePdf();
    const deps = makeDeps({ loadPdf: jest.fn().mockResolvedValue(pdf) });
    await loadPilotVerification(store, deps, 'study-doc-1');
    // 表示中文書の PDF を読み込む（bundle 組み立て自体は PDF を読まないため明示的に読み込む）
    await store.getState().pilot.verification?.loadPdfView('doc-1');
    expect(pdf.destroy).not.toHaveBeenCalled();
    await loadPilotVerification(store, deps, 'study-doc-2');
    expect(pdf.destroy).toHaveBeenCalledTimes(1);
    expect(store.getState().pilot.verifyStudyId).toBe('study-doc-2');
  });

  // 最初の study の Decisions 読み込みを止めておき、その間に別の study へ切り替える
  async function startHeldLoad(store: ReturnType<typeof makeRanStore>): Promise<{
    first: Promise<void>;
    release: (rows: Decision[]) => void;
    fail: (error: Error) => void;
  }> {
    let release: ((rows: Decision[]) => void) | undefined;
    let fail: ((error: Error) => void) | undefined;
    readAllDecisionsMock.mockImplementationOnce(() => new Promise<Decision[]>((resolve, reject) => {
      release = resolve;
      fail = reject;
    }));
    const first = loadPilotVerification(store, makeDeps(), 'study-doc-1');
    // 前の study のパネルを操作できる隙間を残さない（PDF の破棄・Studies の解決より前に読み込み中にする）
    expect(store.getState().pilot.verifyLoading).toBe(true);
    expect(store.getState().pilot.verifyStudyId).toBe('study-doc-1');
    expect(store.getState().pilot.verification).toBeNull();
    for (let i = 0; i < 100 && release === undefined; i += 1) {
      await Promise.resolve();
    }
    return { first, release: release as (rows: Decision[]) => void, fail: fail as (error: Error) => void };
  }

  test('読み込み中に別の study へ切り替えると、先に始めた読み込みの結果は反映しない', async () => {
    const store = makeRanStore();
    const held = await startHeldLoad(store);
    await loadPilotVerification(store, makeDeps(), 'study-doc-2');
    held.release([]);
    await held.first;
    const { pilot } = store.getState();
    expect(pilot.verifyStudyId).toBe('study-doc-2');
    expect(pilot.verifyLoading).toBe(false);
    expect(pilot.verification?.documents.map((doc) => doc.document.documentId)).toEqual(['doc-2']);
  });

  test('先に始めた読み込みが後から失敗しても、切り替え後の表示に verifyError を出さない', async () => {
    const store = makeRanStore();
    const held = await startHeldLoad(store);
    await loadPilotVerification(store, makeDeps(), 'study-doc-2');
    held.fail(new Error('権限がありません'));
    await held.first;
    const { pilot } = store.getState();
    expect(pilot.verifyError).toBeNull();
    expect(pilot.verification?.documents.map((doc) => doc.document.documentId)).toEqual(['doc-2']);
  });
});

describe('setPilotLayoutMode（issue #38）', () => {
  test('pilot.layoutMode を楽観反映し、settingsStore（deps 注入）へ永続化する', async () => {
    const store = makeStore({});
    const saveVerifyLayoutMode = jest.fn().mockResolvedValue(undefined);
    await setPilotLayoutMode(store, makeDeps({ saveVerifyLayoutMode }), 'list');
    expect(store.getState().pilot.layoutMode).toBe('list');
    expect(saveVerifyLayoutMode).toHaveBeenCalledWith('list');
  });
});

describe('setPilotPaneLayout（issue #193）', () => {
  test('pilot.paneLayout を楽観反映し、settingsStore（deps 注入）へ永続化する', async () => {
    const store = makeStore({});
    const saveVerifyPaneLayout = jest.fn().mockResolvedValue(undefined);
    const layout = { formPaneHeight: 900, pdfPaneRatio: 0.65 };
    await setPilotPaneLayout(store, makeDeps({ saveVerifyPaneLayout }), layout);
    expect(store.getState().pilot.paneLayout).toEqual(layout);
    expect(saveVerifyPaneLayout).toHaveBeenCalledWith(layout);
  });
});

describe('persistPilotDecision', () => {
  function makeVerifyingStore(fields: SchemaField[] = [makeField()]): Store {
    return makeStore({
      fields,
      pilot: {
        run: makeRun(),
        runFields: fields,
        evidence: [makeEvidence()],
        studyValues: { country: 'Japan' },
      },
    });
  }

  test.each(['flag_consult', 'unflag_consult'] as const)('要相談 %s は値を変更せず保存し一覧素材を無効化する', async (action) => {
    const store = makeVerifyingStore();
    const before = store.getState().pilot.studyValues;
    const deps = makeDeps();
    await persistPilotDecision(store, deps, makeDecision({ action, value: '値を変えない' }));
    expect(upsertStudyMock).not.toHaveBeenCalled();
    expect(upsertResultsMock).not.toHaveBeenCalled();
    expect(appendDecisionsMock).toHaveBeenCalledWith('sheet-1', [expect.objectContaining({ action })], deps.google);
    expect(store.getState().pilot.studyValues).toEqual(before);
    expect(store.getState().dashboard.data).toBeNull();
    expect(store.getState().export.built).toBeNull();
  });

  test('プロジェクト未選択は何もしない', async () => {
    await persistPilotDecision(makeStore({ withProject: false }), makeDeps(), makeDecision());
    expect(appendDecisionsMock).not.toHaveBeenCalled();
  });

  test('スキーマに無い field_id はトーストだけ出して保存しない', async () => {
    const store = makeVerifyingStore();
    await persistPilotDecision(store, makeDeps(), makeDecision({ fieldId: 'f-ghost' }));
    expect(appendDecisionsMock).not.toHaveBeenCalled();
    expect(upsertStudyMock).not.toHaveBeenCalled();
  });

  test('study 項目: values 全量スナップショットで StudyData を upsert → Decisions 追記', async () => {
    const store = makeVerifyingStore();
    const deps = makeDeps();
    const decision = makeDecision();
    await persistPilotDecision(store, deps, decision);
    expect(upsertStudyMock).toHaveBeenCalledWith(
      'sheet-1',
      [
        {
          studyId: 'study-doc-1',
          annotator: ME,
          annotatorType: 'human_with_ai',
          schemaVersion: 1,
          runId: null,
          updatedAt: 't-now',
          values: { country: 'Japan', sample_size_total: '120' },
          // pilot.studyRowUpdatedAt 未設定（既定 null）＝「行がまだ無い」ことを期待する（issue #64）
          expectedUpdatedAt: null,
        },
      ],
      deps.google,
    );
    expect(appendDecisionsMock).toHaveBeenCalledWith('sheet-1', [decision], deps.google);
    expect(store.getState().pilot.studyValues).toEqual({
      country: 'Japan',
      sample_size_total: '120',
    });
    // 成功時は退避分を flush して残数を反映する
    expect(deps.decisionQueue?.flush).toHaveBeenCalled();
    expect(store.getState().pilot.queuedDecisions).toBe(0);
  });

  test('arm / outcome 項目: ResultsData を upsert（NR は value null + not_reported）', async () => {
    const armField = makeField({ fieldId: 'f-arm-n', fieldName: 'arm_n', entityLevel: 'arm' });
    const store = makeVerifyingStore([armField]);
    const deps = makeDeps();
    await persistPilotDecision(
      store,
      deps,
      makeDecision({ fieldId: 'f-arm-n', entityKey: 'arm:1', action: 'not_reported', value: 'NR' }),
    );
    expect(upsertResultsMock).toHaveBeenCalledWith(
      'sheet-1',
      [
        expect.objectContaining({
          studyId: 'study-doc-1',
          fieldId: 'f-arm-n',
          entityKey: 'arm:1',
          value: null,
          notReported: true,
        }),
      ],
      deps.google,
      { newUuid: deps.newUuid },
    );
    // studyValues は変わらない
    expect(store.getState().pilot.studyValues).toEqual({ country: 'Japan' });
  });

  test('studyValues 未読込（null）でも当該項目だけのスナップショットで保存する', async () => {
    const store = makeStore({
      fields: [makeField()],
      pilot: { run: makeRun(), runFields: [makeField()], evidence: [], studyValues: null },
    });
    await persistPilotDecision(store, makeDeps(), makeDecision());
    expect(upsertStudyMock).toHaveBeenCalledWith(
      'sheet-1',
      [expect.objectContaining({ values: { sample_size_total: '120' } })],
      expect.anything(),
    );
  });

  test('通常値の ResultsData 書き込みは value をそのまま送る', async () => {
    const armField = makeField({ fieldId: 'f-arm-n', fieldName: 'arm_n', entityLevel: 'arm' });
    const store = makeVerifyingStore([armField]);
    await persistPilotDecision(
      store,
      makeDeps(),
      makeDecision({ fieldId: 'f-arm-n', entityKey: 'arm:1', value: '50' }),
    );
    expect(upsertResultsMock).toHaveBeenCalledWith(
      'sheet-1',
      [expect.objectContaining({ value: '50', notReported: false })],
      expect.anything(),
      expect.anything(),
    );
  });

  test('保存失敗はオフラインキューへ退避し、件数とトーストを出す', async () => {
    const store = makeVerifyingStore();
    const deps = makeDeps();
    upsertStudyMock.mockRejectedValueOnce(new Error('offline'));
    const decision = makeDecision();
    await persistPilotDecision(store, deps, decision);
    expect(deps.decisionQueue?.enqueue).toHaveBeenCalledWith(
      'sheet-1',
      ME,
      expect.objectContaining({
        decision,
        fieldName: 'sample_size_total',
        entityLevel: 'study',
      }),
    );
    expect(store.getState().pilot.queuedDecisions).toBe(1);
    expect(deps.decisionQueue?.flush).not.toHaveBeenCalled();
  });

  test('flush の再送は保存経路を通し、残数を queuedDecisions へ反映する', async () => {
    const store = makeVerifyingStore();
    const deps = makeDeps();
    const queue = deps.decisionQueue as jest.Mocked<OfflineQueue<QueuedDecisionWrite>>;
    queue.flush.mockImplementation(async (_sheet, _email, save) => {
      await save({
        decision: makeDecision({ decidedAt: 't-old' }),
        fieldName: 'sample_size_total',
        entityLevel: 'study',
        studyValues: { sample_size_total: '99' },
      });
      return { flushedCount: 1, remainingCount: 2 };
    });
    await persistPilotDecision(store, deps, makeDecision());
    // 現在の判定 1 回 + 再送 1 回
    expect(upsertStudyMock).toHaveBeenCalledTimes(2);
    expect(appendDecisionsMock).toHaveBeenCalledTimes(2);
    expect(store.getState().pilot.queuedDecisions).toBe(2);
  });

  test('decisionQueue 未注入なら共有キューで動く（空キューの flush は no-op）', async () => {
    const store = makeVerifyingStore();
    const deps = makeDeps({ decisionQueue: undefined });
    await persistPilotDecision(store, deps, makeDecision());
    expect(appendDecisionsMock).toHaveBeenCalledTimes(1);
    expect(store.getState().pilot.queuedDecisions).toBe(0);
  });

  describe('楽観ロック（issue #64）', () => {
    test('study 項目は pilot.studyRowUpdatedAt を期待値として upsert へ渡す', async () => {
      const store = makeStore({
        fields: [makeField()],
        pilot: {
          run: makeRun(),
          runFields: [makeField()],
          evidence: [],
          studyValues: { country: 'Japan' },
          studyRowUpdatedAt: 't-study-0',
        },
      });
      await persistPilotDecision(store, makeDeps(), makeDecision());
      expect(upsertStudyMock).toHaveBeenCalledWith(
        'sheet-1',
        [expect.objectContaining({ expectedUpdatedAt: 't-study-0' })],
        expect.anything(),
      );
    });

    test('非 study 項目は resultsRowUpdatedAt のセルキーから期待値を解決する（無ければ null）', async () => {
      const armField = makeField({ fieldId: 'f-arm-n', fieldName: 'arm_n', entityLevel: 'arm' });
      const store = makeStore({
        fields: [armField],
        pilot: {
          run: makeRun(),
          runFields: [armField],
          evidence: [],
          resultsRowUpdatedAt: { [resultsCellKeyOf('arm:1', 'f-arm-n')]: 't-cell-0' },
        },
      });
      await persistPilotDecision(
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

      await persistPilotDecision(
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
      const deps = makeDeps();
      await persistPilotDecision(store, deps, makeDecision());
      expect(store.getState().pilot.conflictMessage).toBe(conflict.message);
      expect(store.getState().pilot.queuedDecisions).toBe(0);
      expect(deps.decisionQueue?.enqueue).not.toHaveBeenCalled();
    });

    test('保存成功時は studyRowUpdatedAt を進める（study 項目）', async () => {
      const store = makeStore({
        fields: [makeField()],
        pilot: {
          run: makeRun(),
          runFields: [makeField()],
          evidence: [],
          studyValues: { country: 'Japan' },
          studyRowUpdatedAt: 't-study-0',
        },
      });
      const decision = makeDecision({ decidedAt: 't-study-1' });
      await persistPilotDecision(store, makeDeps(), decision);
      expect(store.getState().pilot.studyRowUpdatedAt).toBe('t-study-1');
    });

    test('保存成功時は resultsRowUpdatedAt のセルキーを進める（非 study 項目）', async () => {
      const armField = makeField({ fieldId: 'f-arm-n', fieldName: 'arm_n', entityLevel: 'arm' });
      const store = makeStore({
        fields: [armField],
        pilot: { run: makeRun(), runFields: [armField], evidence: [] },
      });
      const decision = makeDecision({
        fieldId: 'f-arm-n',
        entityKey: 'arm:1',
        value: '50',
        decidedAt: 't-cell-1',
      });
      await persistPilotDecision(store, makeDeps(), decision);
      expect(store.getState().pilot.resultsRowUpdatedAt).toEqual({
        [resultsCellKeyOf('arm:1', 'f-arm-n')]: 't-cell-1',
      });
    });
  });
});

describe('S6 / S8 の直列化（persistPilotDecision は verifyService.persistVerifyDecision と同じキー空間を共有する）', () => {
  /** #/verify（S8）側の最小の判定可能ストア（同じ spreadsheetId 'sheet-1' × study-doc-1） */
  function makeVerifyStore(): Store {
    const state = createInitialState();
    state.currentProject = {
      projectId: 'p1',
      spreadsheetId: 'sheet-1',
      driveFolderId: 'folder-1',
      name: 'テスト SR',
    };
    state.verify = {
      ...state.verify,
      targets: [
        {
          study: {
            studyId: 'study-doc-1',
            reviewSet: null,
            studyLabel: 'label-study-doc-1',
            registrationId: null,
            createdAt: 't0',
            createdBy: ME,
            note: null,
          },
          documents: [makeDocument()],
          evidence: [makeEvidence()],
          fields: [makeField()],
          schemaVersion: 1,
          progress: { decided: 0, total: 1, byTab: [] },
          armWarnings: [],
          quoteEvidence: [],
          aiExtractionStatus: 'extracted',
        },
      ],
      selectedStudyId: 'study-doc-1',
      studyValues: { country: 'Japan' },
    };
    return createStore(state);
  }

  function makePilotStore(): Store {
    return makeStore({
      fields: [makeField()],
      pilot: {
        run: makeRun(),
        runFields: [makeField()],
        evidence: [makeEvidence()],
        studyValues: { country: 'Japan' },
      },
    });
  }

  test('S8（persistVerifyDecision）の保存中は S6（persistPilotDecision）が待たされ、S8 の決着後に始まる', async () => {
    const verifyStore = makeVerifyStore();
    const pilotStore = makePilotStore();
    const order: string[] = [];
    const gate = deferred<void>();
    upsertStudyMock.mockImplementationOnce(async () => {
      order.push('verify-start');
      await gate.promise;
      order.push('verify-end');
    });
    upsertStudyMock.mockImplementationOnce(async () => {
      order.push('pilot-start');
    });

    const verifyPromise = persistVerifyDecision(
      verifyStore,
      makeDeps(),
      makeDecision({ decidedAt: 't-verify' }),
    );
    const pilotPromise = persistPilotDecision(
      pilotStore,
      makeDeps(),
      makeDecision({ decidedAt: 't-pilot' }),
    );

    // S8 が gate で止まっている間は S6 の保存（upsertStudyDataRows 呼び出し）はまだ始まらない
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(['verify-start']);

    gate.resolve();
    await verifyPromise;
    await pilotPromise;
    expect(order).toEqual(['verify-start', 'verify-end', 'pilot-start']);
  });
});

describe('キュー項目のキー関数', () => {
  test('id は判定時刻 × field × entity、ソートキーは判定時刻', async () => {
    const { decisionWriteId, decisionWriteSortKey } = await import(
      '../../../../src/app/services/verificationService'
    );
    const item: QueuedDecisionWrite = {
      decision: makeDecision({ decidedAt: 't1', fieldId: 'f-x', entityKey: 'arm:1' }),
      fieldName: 'x',
      entityLevel: 'arm',
      studyValues: null,
    };
    expect(decisionWriteId(item)).toBe('t1|f-x|arm:1');
    expect(decisionWriteSortKey(item)).toBe('t1');
  });
});

describe('persistPilotArmConfirmation', () => {
  function makeVerificationStore(): Store {
    const store = makeStore({
      documents: [makeDocument()],
      fields: [makeField()],
      pilot: {
        run: makeRun(),
        runFields: [makeField()],
        evidence: [makeEvidence()],
      },
    });
    return store;
  }

  test('検証データ表示中は ArmStructures へ新 version を追記する', async () => {
    const store = makeVerificationStore();
    const deps = makeDeps();
    await loadPilotVerification(store, deps, 'study-doc-1');
    appendArmVersionMock.mockResolvedValue({
      version: 1,
      arms: [{ armKey: 'arm:1', armName: '介入群' }],
    });
    await persistPilotArmConfirmation(store, deps, [{ armKey: 'arm:1', armName: '介入群' }]);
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

  test('now 未注入は既定の nowIso8601 で確定時刻を作る', async () => {
    const store = makeVerificationStore();
    const deps = makeDeps({ now: undefined });
    await loadPilotVerification(store, deps, 'study-doc-1');
    appendArmVersionMock.mockResolvedValue({ version: 1, arms: [] });
    await persistPilotArmConfirmation(store, deps, [{ armKey: 'arm:1', armName: 'A' }]);
    const input = appendArmVersionMock.mock.calls.at(-1)?.[1];
    expect(input?.confirmedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  test('保存失敗はトーストのみで throw しない', async () => {
    const store = makeVerificationStore();
    const deps = makeDeps();
    await loadPilotVerification(store, deps, 'study-doc-1');
    appendArmVersionMock.mockRejectedValue(new Error('offline'));
    await expect(
      persistPilotArmConfirmation(store, deps, [{ armKey: 'arm:1', armName: 'A' }]),
    ).resolves.toBeUndefined();
    // Error 以外の throw も文字列化してトーストする
    appendArmVersionMock.mockRejectedValue('壊れた応答');
    await expect(
      persistPilotArmConfirmation(store, deps, [{ armKey: 'arm:1', armName: 'A' }]),
    ).resolves.toBeUndefined();
  });

  test('プロジェクト未選択・検証データ未読込は何もしない', async () => {
    appendArmVersionMock.mockClear();
    await persistPilotArmConfirmation(makeStore({ withProject: false }), makeDeps(), []);
    await persistPilotArmConfirmation(makeStore({}), makeDeps(), []);
    expect(appendArmVersionMock).not.toHaveBeenCalled();
  });

  test('検証データ束には自分の確定済み群構成（最新 version）が入る', async () => {
    const store = makeVerificationStore();
    readArmStructuresMock.mockResolvedValue([
      {
        studyId: 'study-doc-1',
        version: 1,
        armKey: 'arm:1',
        armName: '旧名',
        annotator: ME,
        annotatorType: 'human_with_ai',
        confirmedAt: 't0',
        note: null,
      },
      {
        studyId: 'study-doc-1',
        version: 2,
        armKey: 'arm:1',
        armName: '介入群',
        annotator: ME,
        annotatorType: 'human_with_ai',
        confirmedAt: 't1',
        note: null,
      },
      {
        studyId: 'study-doc-1',
        version: 9,
        armKey: 'arm:1',
        armName: '他人の確定',
        annotator: 'other@example.com',
        annotatorType: 'human_with_ai',
        confirmedAt: 't2',
        note: null,
      },
    ]);
    await loadPilotVerification(store, makeDeps(), 'study-doc-1');
    expect(store.getState().pilot.verification?.armStructure).toEqual({
      version: 2,
      arms: [{ armKey: 'arm:1', armName: '介入群' }],
    });
  });
});

describe('persistPilotInstanceDeclarations', () => {
  test('予約 Decision を Decisions へ追記し、ResultsData は更新しない', async () => {
    const decision = makeDecision({
      fieldId: '__entity_instance__',
      entityKey: 'outcome:mortality|arm:1',
      action: 'edit',
      value: 'outcome:mortality|arm:1',
      note: 'outcome_instance_declared',
    });
    const store = makeStore({});
    await persistPilotInstanceDeclarations(store, makeDeps(), [decision]);
    expect(store.getState().schema.migrationStale).toBe(true);
    expect(appendDecisionsMock).toHaveBeenCalledWith('sheet-1', [decision], expect.anything());
    expect(upsertResultsMock).not.toHaveBeenCalled();
  });

  test('プロジェクト未選択なら何もしない', async () => {
    await persistPilotInstanceDeclarations(makeStore({ withProject: false }), makeDeps(), [
      makeDecision({ fieldId: '__entity_instance__' }),
    ]);
    expect(appendDecisionsMock).not.toHaveBeenCalled();
  });
});

describe('persistPilotRelocateQuote（issue #94）', () => {
  test('spreadsheetId / driveFolderId / 対象項目 / 出所文書の extracted_texts を解決して relocateQuote へ委譲する', async () => {
    const evidence = makeEvidence({ anchorStatus: 'failed', quote: null, page: null });
    relocateQuoteMock.mockResolvedValue({
      status: 'relocated',
      evidence: makeEvidence({ evidenceId: 'ev-relocated', relocatedFrom: evidence.evidenceId }),
    });
    const store = makeStore({ pilot: { verification: makeVerificationData({ evidence: [evidence] }) } });
    const outcome = await persistPilotRelocateQuote(store, makeDeps(), evidence);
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

  test('再特定できた根拠を run の Evidence の末尾へ足す（見つからない・run の Evidence 未読込では足さない）', async () => {
    const evidence = makeEvidence({ anchorStatus: 'failed', quote: null, page: null });
    const relocated = makeEvidence({ evidenceId: 'ev-relocated', relocatedFrom: evidence.evidenceId });
    const verification = makeVerificationData({ evidence: [evidence] });

    relocateQuoteMock.mockResolvedValue({ status: 'relocated', evidence: relocated });
    const store = makeStore({ pilot: { verification, evidence: [evidence] } });
    await persistPilotRelocateQuote(store, makeDeps(), evidence);
    expect(store.getState().pilot.evidence).toEqual([evidence, relocated]);

    const unloaded = makeStore({ pilot: { verification, evidence: null } });
    await persistPilotRelocateQuote(unloaded, makeDeps(), evidence);
    expect(unloaded.getState().pilot.evidence).toBeNull();

    relocateQuoteMock.mockResolvedValue({ status: 'not_found' });
    const notFound = makeStore({ pilot: { verification, evidence: [evidence] } });
    await persistPilotRelocateQuote(notFound, makeDeps(), evidence);
    expect(notFound.getState().pilot.evidence).toEqual([evidence]);
  });

  test('プロジェクト未選択・検証データ未読込では relocateQuote を呼ばず not_found を返す', async () => {
    const evidence = makeEvidence();
    const outcome1 = await persistPilotRelocateQuote(
      makeStore({ withProject: false }),
      makeDeps(),
      evidence,
    );
    expect(outcome1).toEqual({
      status: 'not_found',
      message: 'プロジェクトまたは検証データが読み込まれていません',
    });
    const outcome2 = await persistPilotRelocateQuote(
      makeStore({ pilot: { verification: null } }),
      makeDeps(),
      evidence,
    );
    expect(outcome2.status).toBe('not_found');
    expect(relocateQuoteMock).not.toHaveBeenCalled();
  });

  test('対象項目・出所文書が見つからなければ relocateQuote を呼ばず not_found を返す', async () => {
    const evidence = makeEvidence({ fieldId: 'f-unknown' });
    const store = makeStore({ pilot: { verification: makeVerificationData() } });
    const outcome = await persistPilotRelocateQuote(store, makeDeps(), evidence);
    expect(outcome).toEqual({ status: 'not_found', message: '対象項目または出所文書が見つかりません' });
    expect(relocateQuoteMock).not.toHaveBeenCalled();

    const evidence2 = makeEvidence({ documentId: 'doc-unknown' });
    const outcome2 = await persistPilotRelocateQuote(store, makeDeps(), evidence2);
    expect(outcome2.status).toBe('not_found');
    expect(relocateQuoteMock).not.toHaveBeenCalled();
  });
});

describe('loadPilotHistory', () => {
  test('履歴を読み込んで history へ格納する', async () => {
    const store = makeStore({});
    readPilotRunsMock.mockResolvedValue([makeRun({ runId: 'run-1' })]);
    await loadPilotHistory(store, makeDeps());
    expect(readPilotRunsMock).toHaveBeenCalledWith('sheet-1', expect.anything());
    expect(store.getState().pilot.history?.map((run) => run.runId)).toEqual(['run-1']);
    expect(store.getState().pilot.historyLoading).toBe(false);
  });

  test('プロジェクト未選択 / 読込中は何もしない', async () => {
    await loadPilotHistory(makeStore({ withProject: false }), makeDeps());
    await loadPilotHistory(makeStore({ pilot: { historyLoading: true } }), makeDeps());
    expect(readPilotRunsMock).not.toHaveBeenCalled();
  });

  test('読込済み（history 非 null）は force がなければ再読込しない', async () => {
    const store = makeStore({ pilot: { history: [] } });
    await loadPilotHistory(store, makeDeps());
    expect(readPilotRunsMock).not.toHaveBeenCalled();
    readPilotRunsMock.mockResolvedValue([makeRun()]);
    await loadPilotHistory(store, makeDeps(), { force: true });
    expect(readPilotRunsMock).toHaveBeenCalledTimes(1);
    expect(store.getState().pilot.history).toHaveLength(1);
  });

  test('読み込み失敗は historyError に落とす', async () => {
    const store = makeStore({});
    readPilotRunsMock.mockRejectedValue(new Error('403'));
    await loadPilotHistory(store, makeDeps());
    expect(store.getState().pilot.historyError).toBe('403');
    expect(store.getState().pilot.historyLoading).toBe(false);
  });
});

describe('loadPilotRun', () => {
  const HIST_RUN = makeRun({ runId: 'run-1', studyIds: ['study-doc-1'], schemaVersion: 1 });

  function makeHistoryStore(pilot: Partial<ReturnType<typeof createInitialState>['pilot']> = {}): Store {
    return makeStore({ documents: [makeDocument()], pilot: { history: [HIST_RUN], ...pilot } });
  }

  test('プロジェクト未選択 / 実行中 / 別 run 読込中は何もしない', async () => {
    await loadPilotRun(makeStore({ withProject: false, pilot: { history: [HIST_RUN] } }), makeDeps(), 'run-1');
    await loadPilotRun(makeHistoryStore({ running: true }), makeDeps(), 'run-1');
    await loadPilotRun(makeHistoryStore({ loadingRunId: 'other' }), makeDeps(), 'run-1');
    expect(readEvidenceRowsMock).not.toHaveBeenCalled();
  });

  test('履歴に無い run_id は historyError（読込は起こさない）', async () => {
    const store = makeHistoryStore();
    await loadPilotRun(store, makeDeps(), 'ghost');
    expect(store.getState().pilot.historyError).toContain('run ghost が履歴に見つかりません');
    expect(readEvidenceRowsMock).not.toHaveBeenCalled();
  });

  test('Evidence を当該 run で絞り、schema 項目を解決して検証を開く', async () => {
    const store = makeHistoryStore();
    readEvidenceRowsMock.mockResolvedValue([
      makeEvidence({ evidenceId: 'ev-1', runId: 'run-1' }),
      makeEvidence({ evidenceId: 'ev-2', runId: 'run-other' }),
    ]);
    getSchemaFieldsByVersionMock.mockResolvedValue([makeField()]);
    await loadPilotRun(store, makeDeps(), 'run-1');
    const { pilot } = store.getState();
    expect(getSchemaFieldsByVersionMock).toHaveBeenCalledWith('sheet-1', 1, expect.anything());
    expect(pilot.run?.runId).toBe('run-1');
    expect(pilot.runFields).toEqual([makeField()]);
    expect(pilot.evidence?.map((item) => item.evidenceId)).toEqual(['ev-1']);
    expect(pilot.loadingRunId).toBeNull();
    expect(pilot.batchFailures).toEqual([]);
    expect(pilot.verifyStudyId).toBe('study-doc-1');
    expect(pilot.verification).not.toBeNull();
  });

  test('studyIds が空の run は検証読み込みをスキップする', async () => {
    const emptyRun = makeRun({ runId: 'run-empty', studyIds: [] });
    const store = makeStore({ documents: [makeDocument()], pilot: { history: [emptyRun] } });
    readEvidenceRowsMock.mockResolvedValue([]);
    getSchemaFieldsByVersionMock.mockResolvedValue([]);
    await loadPilotRun(store, makeDeps(), 'run-empty');
    expect(store.getState().pilot.run?.runId).toBe('run-empty');
    expect(store.getState().pilot.verification).toBeNull();
    expect(readAllDecisionsMock).not.toHaveBeenCalled();
  });

  test('読み込み失敗は historyError に落とし loadingRunId を戻す', async () => {
    const store = makeHistoryStore();
    readEvidenceRowsMock.mockRejectedValue(new Error('Evidence 読込失敗'));
    await loadPilotRun(store, makeDeps(), 'run-1');
    expect(store.getState().pilot.historyError).toBe('Evidence 読込失敗');
    expect(store.getState().pilot.loadingRunId).toBeNull();
  });

  test('読み込み前に表示中 PDF を破棄する（disposePdf）', async () => {
    const disposePdf = jest.fn().mockResolvedValue(undefined);
    const store = makeHistoryStore({
      verification: { disposePdf } as unknown as VerificationData,
    });
    readEvidenceRowsMock.mockResolvedValue([]);
    getSchemaFieldsByVersionMock.mockResolvedValue([makeField()]);
    await loadPilotRun(store, makeDeps(), 'run-1');
    expect(disposePdf).toHaveBeenCalledTimes(1);
  });
});

describe('autoLoadLatestPilotRun', () => {
  const LATEST = makeRun({ runId: 'run-1', studyIds: ['study-doc-1'] });

  test('historyInitialized 済み / history 未読込は何もしない', async () => {
    const initialized = makeStore({
      documents: [makeDocument()],
      pilot: { history: [LATEST], historyInitialized: true },
    });
    await autoLoadLatestPilotRun(initialized, makeDeps());
    expect(readEvidenceRowsMock).not.toHaveBeenCalled();

    const unloaded = makeStore({ documents: [makeDocument()], pilot: { history: null } });
    await autoLoadLatestPilotRun(unloaded, makeDeps());
    expect(unloaded.getState().pilot.historyInitialized).toBe(false);
    expect(readEvidenceRowsMock).not.toHaveBeenCalled();
  });

  test('空の履歴は初期化フラグだけ立てて読み込まない', async () => {
    const store = makeStore({ documents: [makeDocument()], pilot: { history: [] } });
    await autoLoadLatestPilotRun(store, makeDeps());
    expect(store.getState().pilot.historyInitialized).toBe(true);
    expect(readEvidenceRowsMock).not.toHaveBeenCalled();
  });

  test('既に run を持つときは初期化だけで上書きしない', async () => {
    const store = makeStore({
      documents: [makeDocument()],
      pilot: { history: [LATEST], run: makeRun({ runId: 'session-run' }) },
    });
    await autoLoadLatestPilotRun(store, makeDeps());
    expect(store.getState().pilot.historyInitialized).toBe(true);
    expect(store.getState().pilot.run?.runId).toBe('session-run');
    expect(readEvidenceRowsMock).not.toHaveBeenCalled();
  });

  test('最新 run を自動読込する', async () => {
    const store = makeStore({ documents: [makeDocument()], pilot: { history: [LATEST] } });
    readEvidenceRowsMock.mockResolvedValue([makeEvidence({ runId: 'run-1' })]);
    getSchemaFieldsByVersionMock.mockResolvedValue([makeField()]);
    await autoLoadLatestPilotRun(store, makeDeps());
    expect(store.getState().pilot.historyInitialized).toBe(true);
    expect(store.getState().pilot.run?.runId).toBe('run-1');
    expect(readEvidenceRowsMock).toHaveBeenCalled();
  });
});

test('履歴到着後は未操作の既定選択を一度だけ未使用 study に選び直す', async () => {
  const docs = [makeDocument({ documentId: 'd1' }), makeDocument({ documentId: 'd2' })];
  const store = makeStore({ documents: docs });
  initPilotSelection(store);
  const usedId = store.getState().pilot.selectedStudyIds[0]!;
  readPilotRunsMock.mockResolvedValue([makeRun({ studyIds: [usedId] })]);
  await loadPilotHistory(store, makeDeps());
  expect(store.getState().pilot.selectedStudyIds).toEqual([docs[1]!.studyId]);
  expect(store.getState().pilot.selectionHistoryApplied).toBe(true);
  readPilotRunsMock.mockResolvedValue([]);
  await loadPilotHistory(store, makeDeps(), { force: true });
  expect(store.getState().pilot.selectedStudyIds).toEqual([docs[1]!.studyId]);
  const touched = makeStore({ documents: docs });
  initPilotSelection(touched);
  togglePilotStudy(touched, usedId, false);
  readPilotRunsMock.mockResolvedValue([]);
  await loadPilotHistory(touched, makeDeps());
  expect(touched.getState().pilot.selectedStudyIds).toEqual([docs[1]!.studyId]);
});

test('選択が初期化済み・操作済みでも後着したスキーマのモデルを空欄へ引き継ぐ', () => {
  const store = makeStore({ documents: [makeDocument()] });
  initPilotSelection(store);
  togglePilotStudy(store, 'study-doc-1', false);
  store.setState({ schema: { ...store.getState().schema, model: 'late-model' } });
  initPilotSelection(store);
  expect(store.getState().pilot.model).toBe('late-model');
  expect(store.getState().pilot.selectedStudyIds).toEqual([]);
  store.setState({ schema: { ...store.getState().schema, model: 'another-model' } });
  initPilotSelection(store);
  expect(store.getState().pilot.model).toBe('late-model');
});
