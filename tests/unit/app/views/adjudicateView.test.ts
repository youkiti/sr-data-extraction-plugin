import { withSpreadsheetWriteLock } from '../../../../src/app/services/verificationService';
import { buildQuoteSetRows, aiCellQuotes } from '../../../../src/features/verification/cellQuotes';
import { bundleEvidence } from '../../../../src/features/verification/evidenceBundles';
import { makeAskTurn } from '../askPaperFixtures';
import { renderAdjudicateView } from '../../../../src/app/views/adjudicateView';
import { setUiLanguage, t } from '../../../../src/lib/i18n';
import { disposeAdjudicatePdfPaneCache } from '../../../../src/app/views/adjudicatePdfPane';
import * as adjudicatePdfPane from '../../../../src/app/views/adjudicatePdfPane';
import {
  createInitialState,
  type AdjudicateStudyRow,
  type AdjudicateWorking,
  type AppState,
} from '../../../../src/app/store';
import type { AdjudicateViewCallbacks, ViewContext } from '../../../../src/app/views/types';
import type { AgreementReport } from '../../../../src/features/adjudication/agreement';
import type { AdjudicationCell } from '../../../../src/features/adjudication/cellMatch';
import type { Evidence } from '../../../../src/domain/evidence';
import type { SchemaField } from '../../../../src/domain/schemaField';
import type { StudyRecord } from '../../../../src/domain/study';
import type { Decision } from '../../../../src/domain/decision';
import type { SchemaOutcome } from '../../../../src/domain/schemaOutcome';

test.each(['owner', 'adjudicator'] as const)('一覧モードの裁定は案内と AI の一覧外候補を欄外に出す: %s', (role) => {
  const { ctx } = makeCtx();
  const working = makeWorking({
    outcomeList: { schemaVersion: 2, outcomes: [{ outcomeId: 'pain' } as SchemaOutcome], currentIds: new Set(['pain']), aliasToId: new Map(), everIds: new Set(['pain']) },
  });
  working.quoteAiEvidence = [makeEvidence({ studyId: working.study.studyId, entityKey: 'outcome:candidate', quote: '候補の引用', page: null, anchorStatus: role === 'owner' ? null : 'exact' })];
  const state = makeState({ rows: [], working });
  state.role.role = role;
  const root = render(state, ctx);
  expect(root.querySelector(role === 'owner' ? '#adjudicate-outcome-schema-link' : '#adjudicate-outcome-schema-hint')).not.toBeNull();
  expect(root.querySelector('#adjudicate-outcome-candidates')?.textContent).toContain('candidate');
  root.querySelector<HTMLButtonElement>('#adjudicate-outcome-candidates button')!.click();
});

test('一覧モードでも候補が無ければ候補欄を出さない', () => {
  const { ctx } = makeCtx();
  const working = makeWorking({ outcomeList: { schemaVersion: 2, outcomes: [], currentIds: new Set(), aliasToId: new Map(), everIds: new Set() } });
  const root = render(makeState({ rows: [], working }), ctx);
  expect(root.querySelector('#adjudicate-outcome-candidates')).toBeNull();
});

test('裁定の一覧外候補の引用は出所文書の番号で開く', () => {
  const show = jest.spyOn(adjudicatePdfPane, 'showAdjudicateCitation').mockImplementation(() => undefined);
  const { ctx } = makeCtx();
  const working = makeWorking({ outcomeList: { schemaVersion: 1, outcomes: [], currentIds: new Set(), aliasToId: new Map(), everIds: new Set() } });
  working.documents = ['doc-first', 'doc-second'].map((documentId) => ({
    documentId, studyId: working.study.studyId, documentRole: 'article', driveFileId: 'pdf',
    sourceFileId: null, filename: `${documentId}.pdf`, pmid: null, doi: null, textRef: null,
    textStatus: 'ok', pageCount: 1, charCount: 100, importedAt: 't0', importedBy: 'owner@example.com',
    note: null, excluded: false, exclusionReason: null, exclusionNote: null, excludedAt: null,
  }));
  working.quoteAiEvidence = [makeEvidence({ studyId: working.study.studyId, documentId: 'doc-second', entityKey: 'outcome:candidate', quote: '引用' })];
  try {
    const root = render(makeState({ rows: [], working }), ctx);
    root.querySelector<HTMLButtonElement>('#adjudicate-outcome-candidates button')!.click();
    expect(show).toHaveBeenCalledWith(working, expect.objectContaining({ documentId: 'doc-second', documentIndex: 2 }));
  } finally {
    show.mockRestore();
  }
});

function makeCtx(): { ctx: ViewContext; callbacks: jest.Mocked<AdjudicateViewCallbacks> } {
  const callbacks: jest.Mocked<AdjudicateViewCallbacks> = {
    onSelectStudy: jest.fn(),
    onBackToList: jest.fn(),
    onOpenEarly: jest.fn(),
    onSelectPair: jest.fn(),
    onArmMappingChange: jest.fn(),
    onRetryLoad: jest.fn(),
    onArmDraftChange: jest.fn(),
    onArmDraftAdd: jest.fn(),
    onArmDraftRemove: jest.fn(),
    onConfirmArms: jest.fn(),
    onAcceptAllMatches: jest.fn(),
    onConsensusQuotesChange: jest.fn(),
    onChooseA: jest.fn(),
    onChooseB: jest.fn(),
    onCustomValue: jest.fn(),
    onNotReported: jest.fn(),
    onSkip: jest.fn(),
    onUnskip: jest.fn(),
    onUndo: jest.fn(),
    onToggleMismatchOnly: jest.fn(),
    onLoadAgreement: jest.fn(),
    onDownloadAgreementCsv: jest.fn(),
  };
  return {
    ctx: {
      home: {
        onReloadReviewSets: jest.fn(),
        onReloadAssignedProgress: jest.fn(),
        onSplitReviewSets: jest.fn(),
        onConfirmResplit: jest.fn(),
        onCancelResplit: jest.fn(),
        onSaveReviewSetEmails: jest.fn(),
        onAssignStudyReviewSet: jest.fn(),
        onReload: jest.fn(),
        onGrantFolderAccess: jest.fn(),
        onSkipMissingFiles: jest.fn(),
        onReloadReviewers: jest.fn(),
        onAddReviewer: jest.fn(),
        onConfirmReviewerChange: jest.fn(),
        onCancelReviewerChange: jest.fn(),
    onDismissReviewerBlocked: jest.fn(),
        onRevokeReviewer: jest.fn(),
        onCopyInvite: jest.fn(),
    onReshareReviewer: jest.fn(),
      },
      documents: {
        onUpdateMergeReviewSet: jest.fn(),
        onImport: jest.fn(),
        onImportFiles: jest.fn(),
        onReload: jest.fn(),
        onSaveStudyLabel: jest.fn(),
        onSaveRegistrationId: jest.fn(),
        onSaveDocumentRole: jest.fn(),
        onToggleStudySelection: jest.fn(),
        onOpenMerge: jest.fn(),
        onOpenMergeCandidate: jest.fn(),
        onIgnoreCandidate: jest.fn(),
        onPageRange: jest.fn(),
        onRespecifyPages: jest.fn(),
        onUpdateMergeLabel: jest.fn(),
        onUpdateMergeRegistration: jest.fn(),
        onConfirmMerge: jest.fn(),
        onCancelMerge: jest.fn(),
        onTiabOpen: jest.fn(),
        onTiabClose: jest.fn(),
        onTiabPreview: jest.fn(),
        onTiabApply: jest.fn(),
        onTiabGrantAccess: jest.fn(),
        onTiabHandoffImport: jest.fn(),
        onTiabHandoffDismiss: jest.fn(),
        onOpenExcludeStudy: jest.fn(),
        onOpenExcludeDocument: jest.fn(),
        onUpdateExclusionDialog: jest.fn(),
        onCancelExclusion: jest.fn(),
        onConfirmExclusion: jest.fn(),
        onRestoreStudy: jest.fn(),
        onRestoreDocument: jest.fn(),
      },
      protocol: {
        onSubmit: jest.fn(),
        onStartEdit: jest.fn(),
        onCancelEdit: jest.fn(),
        onSelectVersion: jest.fn(),
        onReload: jest.fn(),
      },
      schema: {
        onReload: jest.fn(),
        onToggleSample: jest.fn(),
        onChangeModel: jest.fn(),
        onRunDraft: jest.fn(),
        onEditRow: jest.fn(),
        onSuggestEnum: jest.fn(),
        onUpdateEnumSuggestion: jest.fn(),
        onApplyEnumSuggestion: jest.fn(),
        onCancelEnumSuggestion: jest.fn(),
        onAddOutcome: jest.fn(),
        onSetOutcomesPerRequest: jest.fn(),
        onEditOutcome: jest.fn(),
        onMoveOutcome: jest.fn(),
        onRestoreOutcome: jest.fn(),
        onRemoveOutcome: jest.fn(),
        onConfirmRemoveOutcome: jest.fn(),
        onCancelRemoveOutcome: jest.fn(),
        onAddRow: jest.fn(),
        onRemoveRow: jest.fn(),
        onMoveRow: jest.fn(),
        onSortBySection: jest.fn(),
        onInsertPreset: jest.fn(),
        onUpdatePresetDialog: jest.fn(),
        onConfirmPresetDialog: jest.fn(),
        onSkipPresetDialog: jest.fn(),
        onCancelPresetDialog: jest.fn(),
        onConfirm: jest.fn(),
        onCancelEditor: jest.fn(),
        onStartNewVersion: jest.fn(),
        onToggleRedraft: jest.fn(),
        onApplyRedraft: jest.fn(),
        onCancelRedraft: jest.fn(),
        onSelectConsultDocVersion: jest.fn(),
        onExportConsultDoc: jest.fn(),
        onSelectRevertVersion: jest.fn(),
        onStartRevert: jest.fn(),
        onSelectSchemaExportVersion: jest.fn(),
        onExportSchemaFile: jest.fn(),
        onImportSchemaFile: jest.fn(),
      },
      pilot: {
        onToggleStudy: jest.fn(),
        onChangeModel: jest.fn(),
        onToggleField: jest.fn(),
        onToggleFieldSection: jest.fn(),
        onToggleFieldSectionCollapse: jest.fn(),
        onTogglePageImages: jest.fn(),
        onRun: jest.fn(),
        onSelectRun: jest.fn(),
        onReloadHistory: jest.fn(),
        onSelectVerifyStudy: jest.fn(),
        onRetryVerifyLoad: jest.fn(),
        onDecision: jest.fn(),
        onArmConfirm: jest.fn(),
        onChangeLayoutMode: jest.fn(),
        onChangePaneLayout: jest.fn(),
        onReloadVerification: jest.fn(),
        onRelocateQuote: jest.fn(),
      },
      extract: {
        onToggleStudy: jest.fn(),
        onToggleAllStudies: jest.fn(),
        onChangeModel: jest.fn(),
        onToggleField: jest.fn(),
        onToggleFieldSection: jest.fn(),
        onToggleFieldSectionCollapse: jest.fn(),
        onTogglePageImages: jest.fn(),
        onRequestRun: jest.fn(),
        onConfirmRun: jest.fn(),
        onCancelConfirm: jest.fn(),
        onRetryStudy: jest.fn(),
        onReloadTargets: jest.fn(),
      },
      verify: {
        onNeedComparisonCounts: jest.fn(),
        onProgressChange: jest.fn(),
        onAssignedOnlyChange: jest.fn(),
        onQuoteSetSave: jest.fn().mockResolvedValue(undefined),
        onSelectStudy: jest.fn(),
        onRetryLoad: jest.fn(),
        onDecision: jest.fn(),
        onArmConfirm: jest.fn(),
        onChangeLayoutMode: jest.fn(),
        onChangePaneLayout: jest.fn(),
        onReloadVerification: jest.fn(),
        onRelocateQuote: jest.fn(),
      },
      dashboard: {
        onReload: jest.fn(),
        onReloadUsage: jest.fn(),
        onSaveBudget: jest.fn(),
        onCalculateComparison: jest.fn(),
        onDownloadComparisonCsv: jest.fn(),
        onBudgetDraftChange: jest.fn(),
        onBudgetError: jest.fn(),
      },
      export: {
        onSelectFormat: jest.fn(),
        onChangeDraft: jest.fn(),
        onGenerate: jest.fn(),
        onConfirmGenerate: jest.fn(),
        onCancelGenerate: jest.fn(),
        onDownload: jest.fn(),
        onReload: jest.fn(),
        onChangeMethodsLanguage: jest.fn(),
        onChangeMethodsWorkflow: jest.fn(),
        onCopyMethods: jest.fn(),
        onGenerateUsage: jest.fn(),
        onDownloadUsage: jest.fn(),
      },
      adjudicate: callbacks,
    },
    callbacks,
  };
}

function makeStudy(overrides: Partial<StudyRecord> = {}): StudyRecord {
  return {
    studyId: 'study-1',
    reviewSet: null,
    studyLabel: 'Smith 2020',
    registrationId: null,
    createdAt: 't0',
    createdBy: 'owner@example.com',
    note: null,
    ...overrides,
  };
}

function makeField(overrides: Partial<SchemaField> = {}): SchemaField {
  return {
    maxQuotes: null,
    multiSelect: null,
    schemaVersion: 1,
    fieldId: 'f-1',
    fieldIndex: 1,
    section: 'population',
    fieldName: 'sample_size',
    fieldLabel: '総サンプルサイズ',
    entityLevel: 'study',
    dataType: 'text',
    unit: null,
    allowedValues: null,
    required: false,
    extractionInstruction: '',
    example: null,
    aiGenerated: false,
    note: null,
    ...overrides,
  };
}

function makeCell(overrides: Partial<AdjudicationCell> = {}): AdjudicationCell {
  return {
    cellKey: JSON.stringify(['f-1', '-']),
    field: makeField(),
    entityKey: '-',
    valueA: '120',
    valueB: '130',
    schemaVersionA: 1,
    schemaVersionB: 1,
    matches: false,
    bothEmpty: false,
    schemaVersionMismatch: false,
    noteA: null,
    noteB: null,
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
    studyId: 'study-1',
    documentId: 'doc-1',
    fieldId: 'f-1',
    entityKey: '-',
    value: '120',
    notReported: false,
    quote: '合計 120 例',
    page: 1,
    confidence: 'high',
    anchorStatus: 'exact',
    bboxPage: null,
    bbox: null,
    relocatedFrom: null,
    ...overrides,
  };
}

function makeRow(overrides: Partial<AdjudicateStudyRow> = {}): AdjudicateStudyRow {
  return {
    annotatorProgress: [],
    outsideAnnotators: [],
    study: makeStudy(),
    pair: { kind: 'ready', annotatorA: 'a@example.com', annotatorB: 'b@example.com' },
    gate: {
      progressA: { annotator: 'a@example.com', decided: 4, total: 4, complete: true },
      progressB: { annotator: 'b@example.com', decided: 4, total: 4, complete: true },
      ready: true,
    },
    openedAt: null, openingCounts: null,
    pairOptions: null,
    ...overrides,
  };
}

/** 3 名以上（selectable。issue #63）の study 行のフィクスチャ */
function makeSelectableRow(overrides: Partial<AdjudicateStudyRow> = {}): AdjudicateStudyRow {
  const gateReady = (a: string, b: string) => ({
    progressA: { annotator: a, decided: 4, total: 4, complete: true },
    progressB: { annotator: b, decided: 4, total: 4, complete: true },
    ready: true,
  });
  return {
    annotatorProgress: [],
    outsideAnnotators: [],
    study: makeStudy(),
    pair: { kind: 'selectable', annotators: ['a@example.com', 'b@example.com', 'c@example.com'] },
    gate: null,
    openedAt: null, openingCounts: null,
    pairOptions: [
      { annotatorA: 'a@example.com', annotatorB: 'b@example.com', gate: gateReady('a@example.com', 'b@example.com') },
      { annotatorA: 'a@example.com', annotatorB: 'c@example.com', gate: gateReady('a@example.com', 'c@example.com') },
      {
        annotatorA: 'b@example.com',
        annotatorB: 'c@example.com',
        gate: {
          progressA: { annotator: 'b@example.com', decided: 1, total: 4, complete: false },
          progressB: { annotator: 'c@example.com', decided: 4, total: 4, complete: true },
          ready: false,
        },
      },
    ],
    ...overrides,
  };
}

function makeWorking(overrides: Partial<AdjudicateWorking> = {}): AdjudicateWorking {
  return {
    study: makeStudy(),
    askPaperDocuments: [],
    documents: [],
    annotatorA: 'a@example.com',
    annotatorB: 'b@example.com',
    fields: [makeField()],
    schemaVersion: 1,
    armsA: [],
    armsB: [],
    needsArmConfirmation: false,
    armMapping: [],
    armsMatched: true,
    consensusArmStructure: null,
    armDraft: [],
    cells: [makeCell()],
    consensusDecisions: [],
    evidence: [],
    skippedCellKeys: [],
    rebuildCells: jest.fn(() => []),
    quoteSetRows: [], quoteEvidence: [], quoteAiEvidence: [], annotatorTypeA: 'human_with_ai', annotatorTypeB: 'human_independent',
    quoteArmRemap: () => new Map(), quoteSaving: [], quoteErrors: [],
    loadPdfView: jest.fn().mockResolvedValue({ pdf: null, pdfError: 'テストでは PDF なし', textPages: [] }),
    retryPdfView: jest.fn().mockResolvedValue({ pdf: null, pdfError: 'テストでは PDF なし', textPages: [] }),
    disposePdf: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function makeAgreementReport(overrides: Partial<AgreementReport> = {}): AgreementReport {
  return {
    withAiStudyCount: 0,
    studyCount: 1,
    openedStudyCount: 0, afterOpeningCount: 0,
    incompleteStudyCount: 0,
    fields: [
      {
        fieldId: 'f-1',
        fieldName: 'sample_size',
        fieldLabel: '総サンプルサイズ',
        withAiPairCount: 0, pairCount: 10,
        agreementCount: 8,
        agreementRate: 0.8,
        kappa: 0.6,
      },
    ],
    overall: { withAiPairCount: 0, pairCount: 10, agreementCount: 8, agreementRate: 0.8, kappa: 0.6 },
    disagreements: [
      {
        studyId: 'study-1',
        studyLabel: 'Smith 2020',
        entityKey: '-',
        fieldId: 'f-1',
        fieldLabel: '総サンプルサイズ',
        valueA: '120',
        valueB: '130',
      },
    ],
    ...overrides,
  };
}

function makeState(patch: Partial<AppState['adjudicate']> = {}): AppState {
  const state = createInitialState();
  state.currentProject = { projectId: 'p1', spreadsheetId: 's1', driveFolderId: 'f1', name: 'テスト SR' };
  state.adjudicate = { ...state.adjudicate, ...patch };
  return state;
}

function render(state: AppState, ctx: ViewContext): HTMLElement {
  const root = renderAdjudicateView(state, ctx);
  document.body.replaceChildren(root);
  return root;
}

afterEach(() => {
  disposeAdjudicatePdfPaneCache();
  document.body.replaceChildren();
});

describe('renderAdjudicateView: 読み込み系状態', () => {

  test('画面の該当節へのヘルプリンクを表示する', () => {
    const { ctx } = makeCtx();
    const view = renderAdjudicateView(makeState(), ctx);
    expect(view.querySelector('[data-help="adjudicate"]')).not.toBeNull();
  });
  test('loadError は再試行ボタン付きで表示する', () => {
    const { ctx, callbacks } = makeCtx();
    const root = render(makeState({ loadError: 'boom' }), ctx);
    expect(root.querySelector('#adjudicate-error')?.textContent).toContain('boom');
    (root.querySelector('#adjudicate-retry') as HTMLButtonElement).click();
    expect(callbacks.onRetryLoad).toHaveBeenCalledTimes(1);
  });

  test('rows 未読込は読み込み中表示', () => {
    const { ctx } = makeCtx();
    const root = render(makeState({ rows: null }), ctx);
    expect(root.querySelector('#adjudicate-loading')).not.toBeNull();
  });

  test('rows 0 件は空状態メッセージ', () => {
    const { ctx } = makeCtx();
    const root = render(makeState({ rows: [] }), ctx);
    expect(root.querySelector('#adjudicate-empty')).not.toBeNull();
  });

  test('workingLoading 中は裁定データの読み込み中表示', () => {
    const { ctx } = makeCtx();
    const root = render(makeState({ rows: [makeRow()], workingLoading: true }), ctx);
    expect(root.querySelector('#adjudicate-working-loading')).not.toBeNull();
  });

  test('workingError（working=null）は一覧の上にエラーを出す', () => {
    const { ctx } = makeCtx();
    const root = render(makeState({ rows: [makeRow()], workingError: '対象外です' }), ctx);
    expect(root.querySelector('#adjudicate-working-error')?.textContent).toBe('対象外です');
    expect(root.querySelector('#adjudicate-list')).not.toBeNull();
  });
});

describe('renderAdjudicateView: study 一覧', () => {
  test('waiting / ready(未達) はディム表示され開始ボタンが無い', () => {
    const { ctx } = makeCtx();
    const rows: AdjudicateStudyRow[] = [
      makeRow({
        study: makeStudy({ studyId: 's-waiting', studyLabel: 'Waiting' }),
        pair: { kind: 'waiting', annotators: [] },
        gate: null,
      }),
      makeRow({
        study: makeStudy({ studyId: 's-notready', studyLabel: 'NotReady' }),
        gate: {
          progressA: { annotator: 'a@example.com', decided: 1, total: 4, complete: false },
          progressB: { annotator: 'b@example.com', decided: 4, total: 4, complete: true },
          ready: false,
        },
      }),
    ];
    const root = render(makeState({ rows }), ctx);
    const trs = root.querySelectorAll('#adjudicate-list tbody tr');
    expect(trs).toHaveLength(2);
    trs.forEach((tr) => {
      expect(tr.className).toContain('adjudicate__list-row--dimmed');
      expect(tr.querySelector('button')).toBeNull();
    });
    expect(root.textContent).toContain('両者の検証完了待ちです');
    expect(root.textContent).toContain('1/4');
  });

  test('selectable な行が無ければペア選択セッション注記は出さない（issue #117 ④）', () => {
    const { ctx } = makeCtx();
    const root = render(makeState({ rows: [makeRow()] }), ctx);
    expect(root.querySelector('.adjudicate__pair-session-note')).toBeNull();
  });

  test('selectable な行が 1 件でもあれば「ペア選択はセッション内のみ」の注記を一覧の直上に出す（issue #117 ④）', () => {
    const { ctx } = makeCtx();
    const root = render(makeState({ rows: [makeRow(), makeSelectableRow()] }), ctx);
    const note = root.querySelector('.adjudicate__pair-session-note');
    expect(note?.textContent).toBe(t('adjudicate.pairSessionNote'));
    // 注記は一覧テーブルより前（直上）に置かれる
    expect(note?.compareDocumentPosition(root.querySelector('#adjudicate-list') as Node)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  test('selectable（3 名以上）はディムせず、ペア選択セレクトを出す（未選択時は開始ボタン無し）', () => {
    const { ctx, callbacks } = makeCtx();
    const root = render(makeState({ rows: [makeSelectableRow()] }), ctx);
    const tr = root.querySelector('#adjudicate-list tbody tr') as HTMLElement;
    expect(tr.className).not.toContain('dimmed');
    expect(tr.querySelector('.adjudicate__open-button')).toBeNull();
    expect(tr.textContent).toContain('レビュアーが 3 名以上います');

    const select = tr.querySelector('.adjudicate__pair-select') as HTMLSelectElement;
    expect(select.value).toBe('');
    // プレースホルダ + 3 組
    expect(select.querySelectorAll('option')).toHaveLength(4);
    expect(select.querySelectorAll('option')[1]?.textContent).toBe('a@example.com × b@example.com');

    select.value = '1';
    select.dispatchEvent(new Event('change'));
    expect(callbacks.onSelectPair).toHaveBeenCalledWith('study-1', {
      annotatorA: 'a@example.com',
      annotatorB: 'c@example.com',
    });
  });

  test('selectable: プレースホルダへ戻すと onSelectPair(null) を呼ぶ', () => {
    const { ctx, callbacks } = makeCtx();
    const root = render(
      makeState({
        rows: [makeSelectableRow()],
        pairSelections: { 'study-1': { annotatorA: 'a@example.com', annotatorB: 'b@example.com' } },
      }),
      ctx,
    );
    const select = root.querySelector('.adjudicate__pair-select') as HTMLSelectElement;
    expect(select.value).toBe('0'); // 選択済みの組を復元
    select.value = '';
    select.dispatchEvent(new Event('change'));
    expect(callbacks.onSelectPair).toHaveBeenCalledWith('study-1', null);
  });

  test('selectable: ゲート達成の組を選択済みなら進捗 + 開始ボタンを出す', () => {
    const { ctx, callbacks } = makeCtx();
    const root = render(
      makeState({
        rows: [makeSelectableRow()],
        pairSelections: { 'study-1': { annotatorA: 'a@example.com', annotatorB: 'c@example.com' } },
      }),
      ctx,
    );
    const tr = root.querySelector('#adjudicate-list tbody tr') as HTMLElement;
    expect(tr.querySelector('.adjudicate__pair-progress')?.textContent).toContain('A（a@example.com）: 4/4');
    (tr.querySelector('.adjudicate__open-button') as HTMLButtonElement).click();
    expect(callbacks.onSelectStudy).toHaveBeenCalledWith('study-1');
  });

  test('selectable: ゲート未達の組を選択中は開始ボタンを出さない', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({
        rows: [makeSelectableRow()],
        pairSelections: { 'study-1': { annotatorA: 'b@example.com', annotatorB: 'c@example.com' } },
      }),
      ctx,
    );
    const tr = root.querySelector('#adjudicate-list tbody tr') as HTMLElement;
    expect(tr.textContent).toContain('1/4');
    expect(tr.querySelector('.adjudicate__open-button')).toBeNull();
  });

  test('selectable: 選択が pairOptions に無い（再読込で組が変わった等）は未選択として扱う', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({
        rows: [makeSelectableRow()],
        pairSelections: { 'study-1': { annotatorA: 'x@example.com', annotatorB: 'y@example.com' } },
      }),
      ctx,
    );
    const select = root.querySelector('.adjudicate__pair-select') as HTMLSelectElement;
    expect(select.value).toBe('');
    expect(root.querySelector('.adjudicate__open-button')).toBeNull();
  });

  test('selectable: pairOptions が null（想定外の不整合）でも空のセレクトで防御的に描画する', () => {
    const { ctx } = makeCtx();
    const root = render(makeState({ rows: [makeSelectableRow({ pairOptions: null })] }), ctx);
    const select = root.querySelector('.adjudicate__pair-select') as HTMLSelectElement;
    expect(select.querySelectorAll('option')).toHaveLength(1); // プレースホルダのみ
  });

  test('pair が ready でも gate が null（想定外の不整合）は状況欄を空にしてディム表示する（防御）', () => {
    const { ctx } = makeCtx();
    const root = render(makeState({ rows: [makeRow({ gate: null })] }), ctx);
    const tr = root.querySelector('#adjudicate-list tbody tr') as HTMLElement;
    expect(tr.className).toContain('adjudicate__list-row--dimmed');
    expect(tr.querySelectorAll('td')[1]?.textContent).toBe('');
  });

  test('ready な study は「裁定を開始」ボタンで onSelectStudy を呼ぶ', () => {
    const { ctx, callbacks } = makeCtx();
    const root = render(makeState({ rows: [makeRow()] }), ctx);
    const row = root.querySelector('[data-study-id="study-1"]') as HTMLElement;
    expect(row.className).not.toContain('dimmed');
    (row.querySelector('.adjudicate__open-button') as HTMLButtonElement).click();
    expect(callbacks.onSelectStudy).toHaveBeenCalledWith('study-1');
  });
});

describe('renderAdjudicateView: 裁定中（working）', () => {
  test('「一覧に戻る」で onBackToList を呼ぶ', () => {
    const { ctx, callbacks } = makeCtx();
    const root = render(makeState({ rows: [makeRow()], working: makeWorking() }), ctx);
    (root.querySelector('#adjudicate-back') as HTMLButtonElement).click();
    expect(callbacks.onBackToList).toHaveBeenCalledTimes(1);
  });

  test('needsArmConfirmation=false は群構成カードを出さない', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({ rows: [makeRow()], working: makeWorking({ needsArmConfirmation: false }) }),
      ctx,
    );
    expect(root.querySelector('#adjudicate-arm-card')).toBeNull();
  });

  test('群構成が一致していれば「このまま採用」で onConfirmArms(armDraft) を呼ぶ', () => {
    const { ctx, callbacks } = makeCtx();
    const draft = [{ armKey: 'arm:1', armName: '介入群' }];
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({
          needsArmConfirmation: true,
          armMapping: ['arm:1'],
          armsMatched: true,
          armsA: [{ armKey: 'arm:1', armName: '介入群' }],
          armsB: [{ armKey: 'arm:1', armName: '介入群' }],
          armDraft: draft,
        }),
      }),
      ctx,
    );
    expect(root.querySelector('#adjudicate-arm-card')).not.toBeNull();
    (root.querySelector('#adjudicate-arm-adopt') as HTMLButtonElement).click();
    expect(callbacks.onConfirmArms).toHaveBeenCalledWith(draft);
  });

  test('マッピングテーブル: セレクトが現在の対応を反映し、変更で onArmMappingChange を呼ぶ（issue #63）', () => {
    const { ctx, callbacks } = makeCtx();
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({
          needsArmConfirmation: true,
          armMapping: ['arm:2', 'arm:1'],
          armsMatched: true,
          armsA: [
            { armKey: 'arm:1', armName: '介入群' },
            { armKey: 'arm:2', armName: '対照群' },
          ],
          armsB: [
            { armKey: 'arm:1', armName: '対照群' },
            { armKey: 'arm:2', armName: '介入群' },
          ],
        }),
      }),
      ctx,
    );
    const selects = root.querySelectorAll<HTMLSelectElement>('#adjudicate-arm-map .adjudicate__arm-map-select');
    expect(selects).toHaveLength(2);
    expect(selects[0]?.value).toBe('arm:2');
    expect(selects[1]?.value).toBe('arm:1');
    // 「対応なし」+ B の 2 群
    expect(selects[0]?.querySelectorAll('option')).toHaveLength(3);

    const first = selects[0] as HTMLSelectElement;
    first.value = 'arm:1';
    first.dispatchEvent(new Event('change'));
    expect(callbacks.onArmMappingChange).toHaveBeenCalledWith(0, 'arm:1');

    first.value = '';
    first.dispatchEvent(new Event('change'));
    expect(callbacks.onArmMappingChange).toHaveBeenCalledWith(0, null);
  });

  test('マッピングテーブル: B に同名の群が複数あるときはキーを併記して区別する（issue #117 ④）', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({
          needsArmConfirmation: true,
          armMapping: ['arm:1'],
          armsMatched: false,
          armsA: [{ armKey: 'arm:1', armName: '介入群' }],
          armsB: [
            { armKey: 'arm:1', armName: '対照群' },
            { armKey: 'arm:2', armName: '対照群' },
          ],
        }),
      }),
      ctx,
    );
    const select = root.querySelector<HTMLSelectElement>('#adjudicate-arm-map .adjudicate__arm-map-select');
    const optionTexts = Array.from(select?.querySelectorAll('option') ?? []).map((opt) => opt.textContent);
    // 「対応なし」+ B の同名 2 群はキー併記で区別できる
    expect(optionTexts).toEqual([t('adjudicate.armMapNone'), '対照群（arm:1）', '対照群（arm:2）']);
  });

  test('マッピングテーブル: B の群名が重複していなければキーを併記しない', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({
          needsArmConfirmation: true,
          armMapping: ['arm:1'],
          armsMatched: true,
          armsA: [{ armKey: 'arm:1', armName: '介入群' }],
          armsB: [{ armKey: 'arm:1', armName: '介入群' }],
        }),
      }),
      ctx,
    );
    const select = root.querySelector<HTMLSelectElement>('#adjudicate-arm-map .adjudicate__arm-map-select');
    const optionTexts = Array.from(select?.querySelectorAll('option') ?? []).map((opt) => opt.textContent);
    expect(optionTexts).toEqual([t('adjudicate.armMapNone'), '介入群']);
  });

  test('マッピングテーブル: 対応づけられていない B の群は注記に列挙する', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({
          needsArmConfirmation: true,
          armMapping: ['arm:1'],
          armsMatched: false,
          armsA: [{ armKey: 'arm:1', armName: '介入群' }],
          armsB: [
            { armKey: 'arm:1', armName: '介入群' },
            { armKey: 'arm:2', armName: '第 3 群' },
          ],
          armDraft: [
            { armKey: 'arm:1', armName: '介入群' },
            { armKey: 'arm:2', armName: '第 3 群' },
          ],
        }),
      }),
      ctx,
    );
    expect(root.querySelector('.adjudicate__arm-unmapped-note')?.textContent).toContain('第 3 群');
  });

  test('A の群が 0 件ならマッピングテーブル自体を出さない', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({ needsArmConfirmation: true, armsMatched: true, armsA: [], armsB: [] }),
      }),
      ctx,
    );
    expect(root.querySelector('#adjudicate-arm-card')).not.toBeNull();
    expect(root.querySelector('#adjudicate-arm-map')).toBeNull();
  });

  test('群構成が不一致なら編集フォームを出し、追加・削除・確定・編集が発火する', () => {
    const { ctx, callbacks } = makeCtx();
    const draft = [
      { armKey: 'arm:1', armName: '介入群' },
      { armKey: 'arm:2', armName: '対照群' },
    ];
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({
          needsArmConfirmation: true,
          armMapping: ['arm:1'],
          armsMatched: false,
          armsA: [{ armKey: 'arm:1', armName: '介入群' }],
          armsB: [{ armKey: 'arm:1', armName: '対照群' }],
          armDraft: draft,
        }),
      }),
      ctx,
    );
    expect(root.textContent).toContain('一致しません');
    const inputs = root.querySelectorAll<HTMLInputElement>('.adjudicate__arm-draft-input');
    expect(inputs).toHaveLength(2);
    const firstInput = inputs[0] as HTMLInputElement;
    firstInput.value = '新名称';
    firstInput.dispatchEvent(new Event('change'));
    expect(callbacks.onArmDraftChange).toHaveBeenCalledWith(0, '新名称');

    (root.querySelector('#adjudicate-arm-add') as HTMLButtonElement).click();
    expect(callbacks.onArmDraftAdd).toHaveBeenCalledTimes(1);

    root.querySelectorAll<HTMLButtonElement>('.adjudicate__arm-draft-remove')[1]?.click();
    expect(callbacks.onArmDraftRemove).toHaveBeenCalledWith(1);

    (root.querySelector('#adjudicate-arm-confirm') as HTMLButtonElement).click();
    expect(callbacks.onConfirmArms).toHaveBeenCalledWith(draft);
  });

  test('群構成が確定済みなら確定済みカードを出す（編集 UI は出さない）', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({
          needsArmConfirmation: true,
          consensusArmStructure: { version: 1, arms: [{ armKey: 'arm:1', armName: '介入群（確定）' }] },
        }),
      }),
      ctx,
    );
    expect(root.querySelector('#adjudicate-arm-card')?.textContent).toContain('介入群（確定）');
    expect(root.querySelector('.adjudicate__arm-draft')).toBeNull();
  });

  test('セル一覧: 一致・不一致件数のサマリを表示する', () => {
    const { ctx } = makeCtx();
    const cells = [makeCell({ matches: true }), makeCell({ cellKey: 'k2', matches: false })];
    const root = render(
      makeState({ rows: [makeRow()], working: makeWorking({ cells }), mismatchOnlyFilter: false }),
      ctx,
    );
    expect(root.querySelector('#adjudicate-summary')?.textContent).toBe(
      '一致 1 件 / 不一致 1 件 / 両者とも未入力（比べられない） 0 件',
    );
  });

  test('両者とも空のセルは別のチップと件数で示し、「不一致のみ」でも表示する（issue #381）', () => {
    const { ctx } = makeCtx();
    const cells = [
      makeCell({ matches: true }),
      makeCell({ cellKey: 'k2', valueA: null, valueB: null, matches: false, bothEmpty: true }),
    ];
    const root = render(makeState({ rows: [makeRow()], working: makeWorking({ cells }) }), ctx);
    expect(root.querySelector('#adjudicate-summary')?.textContent).toBe(
      '一致 1 件 / 不一致 0 件 / 両者とも未入力（比べられない） 1 件',
    );
    const rows = root.querySelectorAll('#adjudicate-cells tbody tr');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.querySelector('.adjudicate__chip--empty')?.textContent).toBe('両者とも未入力');
  });

  test('「不一致のみ」フィルタの切替が発火する', () => {
    const { ctx, callbacks } = makeCtx();
    const root = render(makeState({ rows: [makeRow()], working: makeWorking() }), ctx);
    const checkbox = root.querySelector('#adjudicate-filter-mismatch') as HTMLInputElement;
    expect(checkbox.checked).toBe(true); // 既定 ON
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('change'));
    expect(callbacks.onToggleMismatchOnly).toHaveBeenCalledWith(false);
  });

  test('フィルタ ON で一致セルのみのときは「表示するセルがありません」', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({ cells: [makeCell({ matches: true })] }),
        mismatchOnlyFilter: true,
      }),
      ctx,
    );
    expect(root.querySelector('#adjudicate-cells-empty')).not.toBeNull();
  });

  test('「一致セルを一括採用」で onAcceptAllMatches を呼ぶ', () => {
    const { ctx, callbacks } = makeCtx();
    const root = render(makeState({ rows: [makeRow()], working: makeWorking() }), ctx);
    (root.querySelector('#adjudicate-accept-all') as HTMLButtonElement).click();
    expect(callbacks.onAcceptAllMatches).toHaveBeenCalledTimes(1);
  });

  test('未裁定セルの行: A / B 採用・第 3 の値・not_reported・スキップが発火する', () => {
    const { ctx, callbacks } = makeCtx();
    const cell = makeCell();
    const root = render(
      makeState({ rows: [makeRow()], working: makeWorking({ cells: [cell] }), mismatchOnlyFilter: false }),
      ctx,
    );
    (root.querySelector('.adjudicate__action--choose-a') as HTMLButtonElement).click();
    expect(callbacks.onChooseA).toHaveBeenCalledWith(cell.cellKey);
    (root.querySelector('.adjudicate__action--choose-b') as HTMLButtonElement).click();
    expect(callbacks.onChooseB).toHaveBeenCalledWith(cell.cellKey);

    const input = root.querySelector('.adjudicate__custom-input') as HTMLInputElement;
    input.value = '第 3 の値';
    (root.querySelector('.adjudicate__action--custom') as HTMLButtonElement).click();
    expect(callbacks.onCustomValue).toHaveBeenCalledWith(cell.cellKey, '第 3 の値');

    (root.querySelector('.adjudicate__action--not-reported') as HTMLButtonElement).click();
    expect(callbacks.onNotReported).toHaveBeenCalledWith(cell.cellKey);

    (root.querySelector('.adjudicate__action--skip') as HTMLButtonElement).click();
    expect(callbacks.onSkip).toHaveBeenCalledWith(cell.cellKey);
  });

  test('schema_version 不一致セルはバッジを出す', () => {
    const { ctx } = makeCtx();
    const cell = makeCell({ schemaVersionMismatch: true });
    const root = render(
      makeState({ rows: [makeRow()], working: makeWorking({ cells: [cell] }), mismatchOnlyFilter: false }),
      ctx,
    );
    expect(root.querySelector('.adjudicate__badge--schema-mismatch')).not.toBeNull();
  });

  test('未入力（null）の値は「（未入力）」と表示する', () => {
    const { ctx } = makeCtx();
    const cell = makeCell({ valueA: null, valueB: null });
    const root = render(
      makeState({ rows: [makeRow()], working: makeWorking({ cells: [cell] }), mismatchOnlyFilter: false }),
      ctx,
    );
    const tds = root.querySelectorAll('#adjudicate-cells tbody td');
    expect(tds[2]?.textContent).toBe('（未入力）');
    expect(tds[3]?.textContent).toBe('（未入力）');
  });

  test('consensus 判定済みのセルは確定値 + 取り消しボタンを出す（undo）', () => {
    const { ctx, callbacks } = makeCtx();
    const cell = makeCell();
    const decision = {
      decidedAt: 't1',
      decidedBy: 'judge@example.com',
      studyId: 'study-1',
      fieldId: 'f-1',
      entityKey: '-',
      annotator: 'consensus' as const,
      annotatorType: 'consensus' as const,
      schemaVersion: 1,
      action: 'edit' as const,
      value: '120',
      note: null,
    };
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({ cells: [cell], consensusDecisions: [decision] }),
        mismatchOnlyFilter: false,
      }),
      ctx,
    );
    expect(root.textContent).toContain('確定値: 120');
    (root.querySelector('.adjudicate__action--undo') as HTMLButtonElement).click();
    expect(callbacks.onUndo).toHaveBeenCalledWith(cell.cellKey);
  });

  test('スキップ済みのセルは「スキップを取り消す」ボタンを出す', () => {
    const { ctx, callbacks } = makeCtx();
    const cell = makeCell();
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({ cells: [cell], skippedCellKeys: [cell.cellKey] }),
        mismatchOnlyFilter: false,
      }),
      ctx,
    );
    (root.querySelector('.adjudicate__action--unskip') as HTMLButtonElement).click();
    expect(callbacks.onUnskip).toHaveBeenCalledWith(cell.cellKey);
  });

  test('群構成未確定の arm / outcome_result セルは操作をロックする', () => {
    const { ctx } = makeCtx();
    const armCell = makeCell({
      cellKey: 'arm-cell',
      field: makeField({ fieldId: 'f-arm', entityLevel: 'arm' }),
      entityKey: 'arm:1',
    });
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({ needsArmConfirmation: true, consensusArmStructure: null, cells: [armCell] }),
        mismatchOnlyFilter: false,
      }),
      ctx,
    );
    expect(root.querySelector('.adjudicate__locked-note')?.textContent).toContain('群構成の確定が必要です');
    expect(root.querySelector('.adjudicate__action--choose-a')).toBeNull();
  });

  test('rob_domain セルは群構成未確定でもロックされない', () => {
    const { ctx } = makeCtx();
    const robCell = makeCell({
      cellKey: 'rob-cell',
      field: makeField({ fieldId: 'f-rob', entityLevel: 'rob_domain' }),
      entityKey: 'rob:d1',
    });
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({ needsArmConfirmation: true, consensusArmStructure: null, cells: [robCell] }),
        mismatchOnlyFilter: false,
      }),
      ctx,
    );
    expect(root.querySelector('.adjudicate__locked-note')).toBeNull();
    expect(root.querySelector('.adjudicate__action--choose-a')).not.toBeNull();
  });

  // --- issue #63: PDF ペインの Evidence ハイライト + Decisions.note 表示 ------------------

  test('AI 根拠（Evidence）があるセルには「根拠を表示」ボタンを出す', () => {
    const { ctx } = makeCtx();
    const cell = makeCell();
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({ cells: [cell], evidence: [makeEvidence()] }),
        mismatchOnlyFilter: false,
      }),
      ctx,
    );
    const button = root.querySelector<HTMLButtonElement>('.adjudicate__evidence-button');
    expect(button).not.toBeNull();
    expect(button?.getAttribute('aria-label')).toBe('根拠を表示: 総サンプルサイズ の AI 根拠を PDF で表示');
  });

  test('AI 根拠（Evidence）が無いセルには「根拠を表示」ボタンを出さない（human_independent 由来等）', () => {
    const { ctx } = makeCtx();
    const cell = makeCell();
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({ cells: [cell], evidence: [] }),
        mismatchOnlyFilter: false,
      }),
      ctx,
    );
    expect(root.querySelector('.adjudicate__evidence-button')).toBeNull();
  });

  test('「根拠を表示」クリックは例外を投げない（PDF ペインへの委譲。文書未読込でも安全）', () => {
    const { ctx } = makeCtx();
    const cell = makeCell();
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({ cells: [cell], evidence: [makeEvidence()] }),
        mismatchOnlyFilter: false,
      }),
      ctx,
    );
    const button = root.querySelector<HTMLButtonElement>('.adjudicate__evidence-button') as HTMLButtonElement;
    expect(() => button.click()).not.toThrow();
  });

  test('A / B の値に note があれば横に表示する（誰の note か分かる形で）', () => {
    const { ctx } = makeCtx();
    const cell = makeCell({ noteA: 'Table 2 を採用', noteB: null });
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({ cells: [cell] }),
        mismatchOnlyFilter: false,
      }),
      ctx,
    );
    const notes = root.querySelectorAll('.adjudicate__cell-note');
    expect(notes).toHaveLength(1);
    expect(notes[0]?.textContent).toBe('A のメモ: Table 2 を採用');
  });

  test('note が両側とも無ければ note 表示を出さない', () => {
    const { ctx } = makeCtx();
    const cell = makeCell({ noteA: null, noteB: null });
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({ cells: [cell] }),
        mismatchOnlyFilter: false,
      }),
      ctx,
    );
    expect(root.querySelector('.adjudicate__cell-note')).toBeNull();
  });

  test('オフラインキュー退避中（queuedWrites > 0）はバナーを表示する（issue #63）', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({ rows: [makeRow()], working: makeWorking(), queuedWrites: 2 }),
      ctx,
    );
    expect(root.querySelector('#adjudicate-queued')?.textContent).toBe('オフライン: 2 件キュー中');
  });

  test('queuedWrites=0 のときはバナーを表示しない', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({ rows: [makeRow()], working: makeWorking(), queuedWrites: 0 }),
      ctx,
    );
    expect(root.querySelector('#adjudicate-queued')).toBeNull();
  });
});

describe('renderAdjudicateView: レビュアー間一致度カード（issue #66）', () => {
  test('未計算: 説明文 + 「一致度を計算」ボタンを出し、クリックで onLoadAgreement を呼ぶ', () => {
    const { ctx, callbacks } = makeCtx();
    const root = render(makeState({ rows: [makeRow()] }), ctx);
    expect(root.querySelector('#adjudicate-agreement-card')).not.toBeNull();
    expect(root.querySelector('#agreement-load')).not.toBeNull();
    expect(root.querySelector('#agreement-table')).toBeNull();
    (root.querySelector('#agreement-load') as HTMLButtonElement).click();
    expect(callbacks.onLoadAgreement).toHaveBeenCalledTimes(1);
  });

  test('計算中: ローディング文言のみ表示しボタンは出さない', () => {
    const { ctx } = makeCtx();
    const root = render(makeState({ rows: [makeRow()], agreementLoading: true }), ctx);
    expect(root.querySelector('#agreement-loading')).not.toBeNull();
    expect(root.querySelector('#agreement-load')).toBeNull();
  });

  test('失敗: role="alert" のエラー文言 + 再試行用の「一致度を計算」ボタンを出す', () => {
    const { ctx, callbacks } = makeCtx();
    const root = render(makeState({ rows: [makeRow()], agreementError: 'network boom' }), ctx);
    const error = root.querySelector('#agreement-error');
    expect(error?.getAttribute('role')).toBe('alert');
    expect(error?.textContent).toContain('network boom');
    (root.querySelector('#agreement-load') as HTMLButtonElement).click();
    expect(callbacks.onLoadAgreement).toHaveBeenCalledTimes(1);
  });

  test('対象なし: 計算済み（studyCount=0）はエラー扱いにせず role="alert" を付けない', () => {
    const { ctx } = makeCtx();
    const emptyReport = makeAgreementReport({ studyCount: 0, fields: [], overall: { withAiPairCount: 0, pairCount: 0, agreementCount: 0, agreementRate: null, kappa: null }, disagreements: [] });
    const root = render(makeState({ rows: [makeRow()], agreement: emptyReport }), ctx);
    const notice = root.querySelector('#agreement-error');
    expect(notice).not.toBeNull();
    expect(notice?.hasAttribute('role')).toBe(false);
    expect(root.querySelector('#agreement-table')).toBeNull();
  });

  test('表示: サマリ・項目別テーブル・不一致一覧・CSV ボタンを表示する', () => {
    const { ctx, callbacks } = makeCtx();
    const root = render(makeState({ rows: [makeRow()], agreement: makeAgreementReport() }), ctx);
    expect(root.querySelector('#agreement-summary-line')?.textContent).toBe(
      '対象研究 1 件（相談前の判定で計算）・全体一致率 80.0%・全体 κ 0.60',
    );
    expect(root.querySelector('.adjudicate__agreement-note')?.textContent).toContain('後から判定を直しても');
    const fieldRow = root.querySelector('#agreement-table tbody tr');
    expect(fieldRow?.textContent).toContain('総サンプルサイズ');
    expect(fieldRow?.textContent).toContain('10');
    expect(fieldRow?.textContent).toContain('8 (80.0%)');
    expect(fieldRow?.textContent).toContain('0.60');

    const disagreementRow = root.querySelector('#agreement-disagreements tbody tr');
    expect(disagreementRow?.textContent).toContain('Smith 2020');
    expect(disagreementRow?.textContent).toContain('120');
    expect(disagreementRow?.textContent).toContain('130');

    (root.querySelector('#agreement-csv-summary') as HTMLButtonElement).click();
    expect(callbacks.onDownloadAgreementCsv).toHaveBeenCalledWith('summary');
    (root.querySelector('#agreement-csv-disagreements') as HTMLButtonElement).click();
    expect(callbacks.onDownloadAgreementCsv).toHaveBeenCalledWith('disagreements');
  });

  test('κ が null の項目は「—」表示（一致率が算出できる場合）', () => {
    const { ctx } = makeCtx();
    const report = makeAgreementReport({
      fields: [
        {
          fieldId: 'f-1',
          fieldName: 'sample_size',
          fieldLabel: '総サンプルサイズ',
          withAiPairCount: 0, pairCount: 3,
          agreementCount: 3,
          agreementRate: 1,
          kappa: null,
        },
      ],
    });
    const root = render(makeState({ rows: [makeRow()], agreement: report }), ctx);
    const fieldRow = root.querySelector('#agreement-table tbody tr');
    expect(fieldRow?.textContent).toContain('—');
  });

  test('対象セル 0 件の項目は一致率・κ とも「—」表示', () => {
    const { ctx } = makeCtx();
    const report = makeAgreementReport({
      fields: [
        {
          fieldId: 'f-2',
          fieldName: 'unused',
          fieldLabel: '未使用項目',
          withAiPairCount: 0, pairCount: 0,
          agreementCount: 0,
          agreementRate: null,
          kappa: null,
        },
      ],
    });
    const root = render(makeState({ rows: [makeRow()], agreement: report }), ctx);
    const fieldRow = root.querySelector('#agreement-table tbody tr');
    expect(fieldRow?.textContent).not.toContain('0 (—)');
    expect(fieldRow?.textContent).toContain('—');
  });

  test('不一致セルが 0 件のときは一覧の代わりに空メッセージを出す', () => {
    const { ctx } = makeCtx();
    const report = makeAgreementReport({ disagreements: [] });
    const root = render(makeState({ rows: [makeRow()], agreement: report }), ctx);
    expect(root.querySelector('#agreement-disagreements-empty')?.textContent).toBe('不一致セルはありません。');
    expect(root.querySelector('#agreement-disagreements')).toBeNull();
  });

  test('比べたセルが 0 件なら「比べられるセルがありません」と出し、未完了の研究数を示す（issue #381）', () => {
    const { ctx } = makeCtx();
    const report = makeAgreementReport({
      disagreements: [],
      incompleteStudyCount: 3,
      overall: { withAiPairCount: 0, pairCount: 0, agreementCount: 0, agreementRate: null, kappa: null },
    });
    const root = render(makeState({ rows: [makeRow()], agreement: report }), ctx);
    expect(root.querySelector('#agreement-disagreements-empty')?.textContent).toBe(
      '比べられるセルがありません（2 名とも値を入れたセルがありません）。',
    );
    expect(root.querySelector('#adjudicate-agreement-incomplete')?.textContent).toContain('3 件');
    const none = render(makeState({ rows: [makeRow()], agreement: makeAgreementReport() }), ctx);
    expect(none.querySelector('#adjudicate-agreement-incomplete')).toBeNull();
  });

  test('未入力の値は「未入力」と表示する（A 側・B 側どちらも）', () => {
    const { ctx } = makeCtx();
    const report = makeAgreementReport({
      disagreements: [
        {
          studyId: 'study-1',
          studyLabel: 'Smith 2020',
          entityKey: 'arm:1',
          fieldId: 'f-arm',
          fieldLabel: '群名',
          valueA: null,
          valueB: '介入群',
        },
        {
          studyId: 'study-1',
          studyLabel: 'Smith 2020',
          entityKey: 'arm:2',
          fieldId: 'f-arm',
          fieldLabel: '群名',
          valueA: '対照群',
          valueB: null,
        },
      ],
    });
    const root = render(makeState({ rows: [makeRow()], agreement: report }), ctx);
    const rows = root.querySelectorAll('#agreement-disagreements tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('未入力');
    expect(rows[1]?.textContent).toContain('未入力');
  });
});

describe('renderAdjudicateView（表示言語 en。issue #93）', () => {
  afterEach(() => {
    setUiLanguage('ja');
  });

  test('見出し・空一覧・一致度カードが en で描画される', () => {
    setUiLanguage('en');
    const ctx = makeCtx().ctx;
    const root = render(makeState({ rows: [] }), ctx);
    expect(root.querySelector('h2')?.textContent).toBe('Resolve conflicts');
    expect(root.querySelector('#adjudicate-empty')?.textContent).toContain(
      'No studies to adjudicate.',
    );
    expect(root.querySelector('#adjudicate-agreement-card h3')?.textContent).toBe(
      'Inter-reviewer agreement',
    );
  });
});

describe('enum 項目の第 3 の値 UI（issue #254）', () => {
  const ENUM_FIELD: Partial<SchemaField> = {
    fieldId: 'f-rob',
    fieldLabel: 'D1 判定',
    dataType: 'enum',
    allowedValues: 'low|some_concerns|high',
  };

  function makeEnumCell(overrides: Partial<AdjudicationCell> = {}): AdjudicationCell {
    return makeCell({
      cellKey: JSON.stringify(['f-rob', '-']),
      field: makeField(ENUM_FIELD),
      valueA: 'low',
      valueB: 'high',
      ...overrides,
    });
  }

  function makeConsensusDecision(value: string): Decision {
    return {
      decidedAt: '2026-08-11T00:00:00.000Z',
      decidedBy: 'adjudicator@example.com',
      studyId: 'study-1',
      fieldId: 'f-rob',
      entityKey: 'other',
      annotator: 'consensus',
      annotatorType: 'consensus',
      schemaVersion: 1,
      action: 'edit',
      value,
      note: null,
    };
  }

  test('enum 項目は自由入力ではなく許容値チップ列を出し、クリックで onCustomValue を呼ぶ', () => {
    const { ctx, callbacks } = makeCtx();
    const cell = makeEnumCell();
    const root = render(
      makeState({ rows: [makeRow()], working: makeWorking({ cells: [cell] }), mismatchOnlyFilter: false }),
      ctx,
    );
    expect(root.querySelector('.adjudicate__custom-input')).toBeNull();
    (root.querySelectorAll('.verify__enum-chip')[1] as HTMLButtonElement).click();
    expect(callbacks.onCustomValue).toHaveBeenCalledWith(cell.cellKey, 'some_concerns');
  });

  test('複数選択の第三の値は未選択で開始し、A・B と裁定値を整形表示する', () => {
    const { ctx, callbacks } = makeCtx();
    const cell = makeEnumCell({ field: makeField({ ...ENUM_FIELD,
      multiSelect: { exclusiveValues: [], freeTextValues: [] } }), valueA: 'low|high', valueB: 'low|some_concerns' });
    const state = makeState({ rows: [makeRow()], working: makeWorking({ cells: [cell] }), mismatchOnlyFilter: false });
    const root = render(state, ctx);
    expect(root.textContent).toContain('low | high');
    expect(root.textContent).toContain('low | some_concerns');
    expect(root.querySelectorAll('[aria-pressed="true"]')).toHaveLength(0);
    expect(root.querySelector('.verify__edit-cancel')).toBeNull();
    const chips = [...root.querySelectorAll<HTMLButtonElement>('.verify__enum-chip')];
    chips.find((chip) => chip.querySelector('.verify__enum-chip-value')?.textContent === 'low')!.click();
    chips.find((chip) => chip.querySelector('.verify__enum-chip-value')?.textContent === 'high')!.click();
    expect(callbacks.onCustomValue).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('.verify__edit-confirm')!.click();
    expect(callbacks.onCustomValue).toHaveBeenCalledWith(cell.cellKey, 'low|high');
    const decided = { ...makeConsensusDecision('low|high'), entityKey: cell.entityKey };
    const resolved = render(makeState({ rows: [makeRow()], working: makeWorking({ cells: [cell], consensusDecisions: [decided] }), mismatchOnlyFilter: false }), ctx);
    expect(resolved.querySelector('.adjudicate__current-value')!.textContent).toContain('low | high');
  });

  test('編集モードの概念が無い画面のためキャンセルボタンを出さない', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({ cells: [makeEnumCell()] }),
        mismatchOnlyFilter: false,
      }),
      ctx,
    );
    expect(root.querySelector('.verify__edit-cancel')).toBeNull();
  });

  test('「その他」の候補は過去の consensus 値のうち許容値外だけ（design §6.4）', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({
          cells: [makeEnumCell()],
          // 'low' は許容値内なので候補に出さない
          consensusDecisions: [makeConsensusDecision('low'), makeConsensusDecision('low risk')],
        }),
        mismatchOnlyFilter: false,
      }),
      ctx,
    );
    (root.querySelector('.verify__enum-chip--other') as HTMLButtonElement).click();
    const listId = (root.querySelector('.verify__edit-input') as HTMLInputElement).getAttribute(
      'list',
    ) as string;
    const options = [
      ...(root.querySelector(`#${listId}`) as HTMLElement).querySelectorAll('option'),
    ].map((option) => option.value);
    expect(options).toEqual(['low risk']);
  });

  test('裁定済みセルの確定値が許容値外なら role=note の警告を出す（owner には `#/schema` 導線）', () => {
    const { ctx } = makeCtx();
    const cell = makeEnumCell();
    const decided: Decision = { ...makeConsensusDecision('low risk'), entityKey: cell.entityKey };
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({ cells: [cell], consensusDecisions: [decided] }),
        mismatchOnlyFilter: false,
      }),
      ctx,
    );
    const note = root.querySelector('.verify__enum-out-of-range');
    expect(note?.getAttribute('role')).toBe('note');
    expect(note?.querySelector('a')?.getAttribute('href')).toBe('#/schema');
  });

  test('裁定済みセルの確定値が許容値内なら警告を出さない', () => {
    const { ctx } = makeCtx();
    const cell = makeEnumCell();
    const decided: Decision = { ...makeConsensusDecision('high'), entityKey: cell.entityKey };
    const root = render(
      makeState({
        rows: [makeRow()],
        working: makeWorking({ cells: [cell], consensusDecisions: [decided] }),
        mismatchOnlyFilter: false,
      }),
      ctx,
    );
    expect(root.querySelector('.verify__enum-out-of-range')).toBeNull();
  });

  test('enum 以外の項目は従来どおり自由入力のまま', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({ rows: [makeRow()], working: makeWorking({ cells: [makeCell()] }), mismatchOnlyFilter: false }),
      ctx,
    );
    expect(root.querySelector('.adjudicate__custom-input')).not.toBeNull();
    expect(root.querySelector('.verify__enum-choices')).toBeNull();
  });
});

test('担当外判定は ready と waiting の行に注記する', () => {
  const { ctx } = makeCtx();
  const state = makeState({
    rows: [
      makeRow({ outsideAnnotators: ['c@example.com', 'd@example.com'] }),
      makeRow({ pair: { kind: 'waiting', annotators: [] }, outsideAnnotators: ['c@example.com'] }),
    ],
  });
  const view = renderAdjudicateView(state, ctx);
  expect(view.querySelectorAll('.adjudicate__outside-note')).toHaveLength(2);
  expect(view.textContent).toContain(
    '担当外の判定（c@example.com, d@example.com）は裁定と一致度から除外しています',
  );
});
test('AI を見た研究がある場合だけ独立の一致ではない注意を出し、較正にも件数を添える', () => {
  const { ctx } = makeCtx();
  const report = makeAgreementReport({ withAiStudyCount: 2 });
  const state = makeState({ rows: [makeRow()], agreement: report, calibrationAgreement: [{
    annotatorA: 'a', annotatorB: 'b', studyCount: 3, agreementRate: 1, kappa: null, report,
  }] });
  const view = renderAdjudicateView(state, ctx);
  expect(view.querySelector('p.view__notice#adjudicate-agreement-with-ai')?.textContent)
    .toBe(t('adjudicate.agreementWithAi', { n: 2 }));
  expect(view.querySelector('#adjudicate-calibration-agreement tbody td')?.textContent)
    .toBe('3' + t('adjudicate.calibrationWithAi', { n: 2 }));
  expect(renderAdjudicateView(makeState({ agreement: makeAgreementReport() }), ctx)
    .querySelector('#adjudicate-agreement-with-ai')).toBeNull();
});

test('calibration は本体が空でも全ペアの一致度を表示する', () => {
  const { ctx } = makeCtx();
  const report = makeAgreementReport();
  const state = makeState({
    rows: [makeRow()],
    agreement: report,
    agreementOutsideCount: 2,
    calibrationAgreement: [
      {
        annotatorA: 'a@example.com',
        annotatorB: 'b@example.com',
        studyCount: 2,
        agreementRate: 0.75,
        kappa: 0.5,
        report,
      },
      {
        annotatorA: 'a@example.com',
        annotatorB: 'c@example.com',
        studyCount: 1,
        agreementRate: null,
        kappa: null,
        report,
      },
    ],
  });
  let view = renderAdjudicateView(state, ctx);
  expect(view.querySelector('#adjudicate-agreement-outside')?.textContent).toContain('2 件');
  const cells = [...view.querySelectorAll('#adjudicate-calibration-agreement tbody td')].map(
    (td) => td.textContent,
  );
  expect(cells).toEqual(['2', '75.0%', '0.50', '1', '—', '—']);
  state.adjudicate.agreement = makeAgreementReport({
    studyCount: 0,
    fields: [],
    overall: { withAiPairCount: 0, pairCount: 0, agreementCount: 0, agreementRate: null, kappa: null },
  });
  view = renderAdjudicateView(state, ctx);
  expect(view.querySelector('#adjudicate-calibration-agreement')).not.toBeNull();
  state.adjudicate.calibrationAgreement = [];
  state.adjudicate.agreementOutsideCount = 0;
  view = renderAdjudicateView(state, ctx);
  expect(view.querySelector('#adjudicate-calibration-agreement')).toBeNull();
  expect(view.querySelector('#adjudicate-agreement-outside')).toBeNull();
});

test('裁定中の質問パネルは本文素材を渡し、引用をPDFペインへ渡す', () => {
  const { ctx } = makeCtx();
  ctx.askPaper = { onSend: jest.fn() };
  const state = makeState({ rows: [], working: makeWorking() });
  state.role.role = 'adjudicator';
  state.askPaper.conversations['study-1'] = [makeAskTurn()];
  const root = render(state, ctx);
  expect(root.querySelector('#ask-paper')).not.toBeNull();
  (root.querySelector('.ask-paper__citation') as HTMLButtonElement).click();
  const input = root.querySelector('#ask-paper-input') as HTMLTextAreaElement;
  input.value = '何人？';
  input.dispatchEvent(new Event('input'));
  (root.querySelector('#ask-paper-send') as HTMLButtonElement).click();
  expect(ctx.askPaper.onSend).toHaveBeenCalledWith(
    expect.objectContaining({ studyId: 'study-1', documents: [], fields: expect.any(Array) }),
  );
});

test('プロジェクト未選択の描画でも裁定中の質問パネルは空の参照で安全に組み立てる', () => {
  const { ctx } = makeCtx();
  const state = makeState({ rows: [], working: makeWorking() });
  state.role.role = 'adjudicator';
  state.currentProject = null;
  expect(render(state, ctx).querySelector('#ask-paper')).not.toBeNull();
});

describe('最終の根拠', () => {
  function withQuotes(overrides: Partial<AdjudicateWorking> = {}): AdjudicateWorking {
    const evidence = makeEvidence();
    return makeWorking({ evidence: [evidence], quoteEvidence: [evidence], quoteAiEvidence: [evidence], ...overrides });
  }
  function snapshot(working: AdjudicateWorking, empty = false) {
    return buildQuoteSetRows({ setId: 'chosen', savedAt: 'now', savedBy: 'judge', annotator: 'consensus',
      annotatorType: 'consensus', studyId: working.study.studyId, fieldId: 'f-1', entityKey: '-',
      schemaVersion: 1, baseRunId: null,
      quotes: empty ? [] : aiCellQuotes([...bundleEvidence(working.evidence).values()][0]!) });
  }
  test('未裁定でも採用でき、両者にある引用は A の出所で保存する', () => {
    const { ctx, callbacks } = makeCtx();
    const working = withQuotes({ annotatorTypeB: 'human_with_ai' });
    const root = render(makeState({ rows: [makeRow()], working }), ctx);
    expect(root.querySelectorAll('.adjudicate__quote')).toHaveLength(1);
    expect(root.querySelector('.adjudicate__quote-owner')?.textContent).toBe('A・B');
    expect(root.querySelector('.adjudicate__quotes-status')?.textContent).toBe(t('adjudicate.quotesNotChosen'));
    root.querySelector<HTMLInputElement>('.adjudicate__quote-adopt')!.click();
    expect(callbacks.onConsensusQuotesChange).toHaveBeenCalledWith(working.cells[0]!.cellKey,
      [expect.objectContaining({ quoteId: working.evidence[0]!.evidenceId, originAnnotator: working.annotatorA })]);
    expect(callbacks.onChooseA).not.toHaveBeenCalled();
    expect(callbacks.onChooseB).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('.adjudicate__quote-jump')!.click();
  });
  test('採用解除と空の最終一覧、保存エラーを表示する', () => {
    const { ctx, callbacks } = makeCtx();
    const working = withQuotes();
    working.quoteSetRows = snapshot(working);
    const root = render(makeState({ rows: [makeRow()], working }), ctx);
    expect(root.querySelector<HTMLInputElement>('.adjudicate__quote-adopt')!.checked).toBe(true);
    root.querySelector<HTMLInputElement>('.adjudicate__quote-adopt')!.click();
    expect(callbacks.onConsensusQuotesChange).toHaveBeenCalledWith(working.cells[0]!.cellKey, []);
    working.quoteSetRows = snapshot(working, true);
    working.quoteErrors = [working.cells[0]!.cellKey];
    const empty = render(makeState({ rows: [makeRow()], working }), ctx);
    expect(empty.textContent).toContain('最終の根拠 0 件');
    expect(empty.querySelector('.adjudicate__quote-error')?.getAttribute('role')).toBe('alert');
  });
  test('裁定者の引用は別一覧で表示し削除できる。引用が空のセルにはブロックを出さない', () => {
    const { ctx, callbacks } = makeCtx();
    const working = withQuotes();
    working.quoteSetRows = snapshot(working).map((row) => ({ ...row, quoteId: 'human', quote: 'Added quote',
      source: 'human', theme: 'Theme', section: 'Results', anchorStatus: null }));
    const root = render(makeState({ rows: [makeRow()], working }), ctx);
    expect(root.textContent).toContain(t('adjudicate.quotesAddedByAdjudicator'));
    expect(root.textContent).toContain('Theme');
    expect(root.textContent).toContain('Results');
    expect(root.textContent).toContain(t('verify.quoteSection', { section: 'Results' }));
    expect(root.textContent).toContain('p.1');
    root.querySelector<HTMLButtonElement>('.adjudicate__quote-remove')!.click();
    expect(callbacks.onConsensusQuotesChange).toHaveBeenCalledWith(working.cells[0]!.cellKey, []);
    expect(render(makeState({ rows: [makeRow()], working: makeWorking() }), ctx).querySelector('.adjudicate__quotes')).toBeNull();
  });
  test.each([null, 'failed'] as const)('照合不能（%s）はジャンプを出さない', (anchorStatus) => {
    const { ctx } = makeCtx();
    const working = withQuotes();
    working.quoteSetRows = snapshot(working).map((row) => ({
      ...row, annotator: working.annotatorA, annotatorType: 'human_with_ai', anchorStatus, page: null,
    }));
    expect(render(makeState({ rows: [makeRow()], working }), ctx).querySelector('.adjudicate__quote-jump')).toBeNull();
  });
  test('保存中・群構成未確定は編集できず、表示は残る', () => {
    const { ctx } = makeCtx();
    const working = withQuotes();
    working.quoteSaving = [working.cells[0]!.cellKey];
    let root = render(makeState({ rows: [makeRow()], working }), ctx);
    expect(root.querySelector<HTMLInputElement>('.adjudicate__quote-adopt')!.disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('.adjudicate__quote-add-target')!.disabled).toBe(true);
    root = render(makeState({ rows: [makeRow()], working, saving: true }), ctx);
    expect(root.querySelector<HTMLInputElement>('.adjudicate__quote-adopt')!.disabled).toBe(true);
    working.quoteSaving = [];
    working.needsArmConfirmation = true;
    working.cells[0]!.field = makeField({ entityLevel: 'arm' });
    root = render(makeState({ rows: [makeRow()], working }), ctx);
    expect(root.querySelector<HTMLInputElement>('.adjudicate__quote-adopt')!.disabled).toBe(true);
  });
  test('PDF 追加対象は一つだけ、再押下で解除し再描画でも保持する', () => {
    const { ctx } = makeCtx();
    const working = withQuotes();
    working.cells.push({ ...working.cells[0]!, cellKey: 'second' });
    let root = render(makeState({ rows: [makeRow()], working }), ctx);
    let buttons = root.querySelectorAll<HTMLButtonElement>('.adjudicate__quote-add-target');
    buttons[0]!.click();
    expect(buttons[0]!.getAttribute('aria-pressed')).toBe('true');
    buttons[1]!.click();
    expect(buttons[0]!.getAttribute('aria-pressed')).toBe('false');
    root = render(makeState({ rows: [makeRow()], working }), ctx);
    buttons = root.querySelectorAll<HTMLButtonElement>('.adjudicate__quote-add-target');
    expect(buttons[1]!.getAttribute('aria-pressed')).toBe('true');
    buttons[1]!.click();
    expect(buttons[1]!.getAttribute('aria-pressed')).toBe('false');
  });
  test('未完了 study の一覧には引用情報を表示しない', () => {
    const { ctx } = makeCtx();
    const root = render(makeState({ rows: [makeRow()], working: null }), ctx);
    expect(root.querySelector('.adjudicate__quotes')).toBeNull();
    expect(root.querySelector('.adjudicate__quote')).toBeNull();
  });
});

test('セル単位で解決された型が study の既定型より優先される', () => {
  const { ctx } = makeCtx();
  const working = makeWorking({ evidence: [makeEvidence()], quoteAiEvidence: [makeEvidence()],
    quoteTypesForCell: () => ({ annotatorTypeA: 'human_independent', annotatorTypeB: 'human_with_ai' }) });
  const root = render(makeState({ rows: [makeRow()], working }), ctx);
  expect(root.querySelector('.adjudicate__quote-owner')?.textContent).toBe('B');
});


test('保存バッジは 0 件で隠れ、再描画時の未決着件数を表示する', async () => {
  const draw = () => render(makeState({ rows: [makeRow()], working: makeWorking() }), makeCtx().ctx);
  expect(draw().querySelector<HTMLElement>('#adjudicate-saving')!.hidden).toBe(true);
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  const write = withSpreadsheetWriteLock('badge-test', () => promise);
  try {
    const badge = draw().querySelector<HTMLElement>('#adjudicate-saving')!;
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe('保存中（1 件）');
    expect(badge.getAttribute('role')).toBe('status');
  } finally {
    resolve();
    await write;
  }
  expect(draw().querySelector<HTMLElement>('#adjudicate-saving')!.hidden).toBe(true);
});

describe('二重レビューのツアー対象', () => {
  test.each([
    { rows: [] },
    { rows: [makeRow({ pair: { kind: 'waiting', annotators: [] }, gate: null })] },
    { rows: [makeRow()] },
  ])('文献一覧または空状態を対象にする: %j', ({ rows }) => {
    const { ctx } = makeCtx();
    const root = render(makeState({ rows }), ctx);
    const target = root.querySelector('[data-tour="dual-review-studies"]');
    expect(target).not.toBeNull();
    expect(target).toBe(root.querySelector(rows.length === 0 ? '#adjudicate-empty' : '.adjudicate__list-wrap'));
    if (rows.some(row => row.gate?.ready)) {
      expect(target?.querySelector('.adjudicate__open-button')).not.toBeNull();
    }
  });

  test.each([
    { agreement: null },
    { agreementLoading: true },
    { agreement: makeAgreementReport() },
  ])('一致度の計算前・計算中・計算後もカード全体を対象にする: %j', patch => {
    const { ctx } = makeCtx();
    const root = render(makeState({ rows: [], ...patch }), ctx);
    const target = root.querySelector('[data-tour="dual-review-agreement"]');
    expect(target).toBe(root.querySelector('#adjudicate-agreement-card'));
    expect(target).not.toBeNull();
    expect(root.querySelectorAll('[data-tour="dual-review-agreement"]')).toHaveLength(1);
    expect(target?.querySelector(patch.agreement ? '#agreement-table' : patch.agreementLoading ? '#agreement-loading' : '#agreement-load')).not.toBeNull();
  });
});

test('両者が開始し検証中の研究だけ途中で開ける。保存中は無効', () => {
  const { ctx, callbacks } = makeCtx();
  const row = makeRow({ openingCounts: () => ({ usable: 1, rest: 3 }) });
  row.gate!.ready = false;
  Object.assign(row.gate!.progressA, { decided: 1, complete: false });
  const rows = [row, makeRow(), makeSelectableRow(), makeRow({ pair: { kind: 'waiting', annotators: ['a'] }, gate: null })];
  const root = render(makeState({ rows }), ctx);
  const buttons = root.querySelectorAll<HTMLButtonElement>('.adjudicate__open-early');
  expect(buttons).toHaveLength(1);
  const button = buttons[0]!;
  expect(button.closest('tr')!.className).not.toContain('dimmed');
  expect(button.closest('tr')!.querySelector('small')?.textContent).toBe('両者の検証完了待ちです');
  button.click();
  expect(callbacks.onOpenEarly).toHaveBeenCalledWith('study-1');
  expect(render(makeState({ rows, saving: true }), ctx).querySelector<HTMLButtonElement>('.adjudicate__open-early')!.disabled)
    .toBe(true);
});

test('一致度の計算中は途中で開けず、保存中は計算ボタンが無効になる', () => {
  const { ctx } = makeCtx();
  const row = makeRow({ openingCounts: () => ({ usable: 0, rest: 1 }) });
  row.gate!.ready = false;
  const rows = [row];
  const loading = render(makeState({ rows, agreementLoading: true }), ctx);
  expect(loading.querySelector<HTMLButtonElement>('.adjudicate__open-early')?.disabled).toBe(true);
  const saving = render(makeState({ rows, saving: true }), ctx);
  expect(saving.querySelector<HTMLButtonElement>('#agreement-load')?.disabled).toBe(true);
});

test('片方の群構成が未確定なら群のカードには見出しと案内だけを出す', () => {
  const { ctx } = makeCtx();
  const working = makeWorking({ needsArmConfirmation: true, armsPending: true,
    armsA: [{ armKey: 'arm:1', armName: '介入群' }], armMapping: [null] });
  const root = render(makeState({ rows: [makeRow()], working }), ctx);
  const card = root.querySelector('#adjudicate-arm-card')!;
  expect(card.children).toHaveLength(2);
  expect(card.querySelector('h4')?.textContent).toBe('群構成の突き合わせ');
  expect(card.querySelector('p')?.textContent)
    .toBe('2 人とも群構成を確定するまで、群の対応は決められません。確定した後に、この研究を開き直してください。');
  expect(card.querySelector('table, button, input, select')).toBeNull();
});

test('途中で開いた日時を表示し、検証途中でもペアが決まれば裁定できる', () => {
  const { ctx } = makeCtx();
  const openedAt = '2026-12-30T12:00:00.000Z';
  const row = makeRow({ openedAt });
  row.gate!.ready = false;
  Object.assign(row.gate!.progressA, { decided: 1, complete: false });
  for (const study of [row, makeSelectableRow({ openedAt })]) {
    const root = render(makeState({ rows: [study],
      pairSelections: { 'study-1': { annotatorA: 'b@example.com', annotatorB: 'c@example.com' } },
    }), ctx);
    expect(root.querySelector('.adjudicate__list-label')?.textContent)
      .toContain('途中で開いた（' + new Intl.DateTimeFormat('ja', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(openedAt)) + '）');
    expect(root.querySelector('.adjudicate__open-button')).not.toBeNull();
    expect(root.querySelector('.adjudicate__open-early')).toBeNull();
  }
});

test('途中で開いた研究と除外数を示し、較正表にも研究数を添える', () => {
  const { ctx } = makeCtx();
  const report = makeAgreementReport({ openedStudyCount: 1, afterOpeningCount: 5 });
  const root = render(makeState({ rows: [makeRow()], agreement: report, calibrationAgreement: [{
    annotatorA: 'a', annotatorB: 'b', studyCount: 3, agreementRate: 1, kappa: null, report,
  }] }), ctx);
  expect(root.querySelector('#adjudicate-agreement-opened')?.textContent)
    .toBe('途中で開いた 1 件の研究は、開いた時点の判定で計算しています。途中で開いた後の判定 5 セルは含みません。');
  expect(root.querySelector('#adjudicate-calibration-agreement tbody td')?.textContent).toContain('（途中で開いた 1 件を含む）');
});
