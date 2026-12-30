import { withSpreadsheetWriteLock } from '../../../../src/app/services/verificationService';
import { makeAskTurn } from '../askPaperFixtures';
import { renderVerifyView } from '../../../../src/app/views/verifyView';
import { disposeVerificationPanelCache } from '../../../../src/app/views/verificationPanel';
import { createInitialState, type AppState, type VerifyTarget } from '../../../../src/app/store';
import { setUiLanguage } from '../../../../src/lib/i18n';
import type { ViewContext, VerifyViewCallbacks } from '../../../../src/app/views/types';
import type { DocumentRecord } from '../../../../src/domain/document';
import type { SchemaField } from '../../../../src/domain/schemaField';
import type { StudyRecord } from '../../../../src/domain/study';
import type { VerificationData } from '../../../../src/features/verification/types';

function makeCtx(): { ctx: ViewContext; callbacks: jest.Mocked<VerifyViewCallbacks> } {
  const callbacks = {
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
    onInstanceDeclare: jest.fn(),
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
      verify: callbacks,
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
      adjudicate: {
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
      },
    },
    callbacks,
  };
}

function makeDocument(overrides: Partial<DocumentRecord> = {}): DocumentRecord {
  return {
    documentId: 'doc-1',
    studyId: 'study-1',
    documentRole: 'article',
    driveFileId: 'drive-1',
    sourceFileId: 'src-1',
    filename: 'smith2020.pdf',
    pmid: null,
    doi: null,
    textRef: 'ref',
    textStatus: 'ok',
    pageCount: 2,
    charCount: 1000,
    importedAt: 't0',
    importedBy: 'me@example.com',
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
    studyId: 'study-1',
    reviewSet: null,
    studyLabel: 'Smith 2020',
    registrationId: null,
    createdAt: 't0',
    createdBy: 'me@example.com',
    note: null,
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

function makeTarget(overrides: Partial<VerifyTarget> = {}): VerifyTarget {
  return {
    quoteEvidence: [],
    study: makeStudy(),
    documents: [makeDocument()],
    evidence: [],
    fields: [makeField()],
    schemaVersion: 1,
    progress: { decided: 1, total: 4, byTab: [] },
    armWarnings: [],
    aiExtractionStatus: 'extracted',
    ...overrides,
  };
}

function makeVerification(): VerificationData {
  return {
    quoteSetRows: [],
    study: makeStudy(),
    documents: [{ document: makeDocument(), extractedPages: [], extractedTextError: null }],
    loadPdfView: async () => ({ pdf: null, pdfError: 'テストでは PDF なし', textPages: [] }),
    retryPdfView: async () => ({ pdf: null, pdfError: 'テストでは PDF なし', textPages: [] }),
    fields: [makeField()],
    evidence: [],
    decisions: [],
    annotator: 'me@example.com',
    annotatorType: 'human_with_ai',
    schemaVersion: 1,
    armStructure: null,
  };
}

function makeCompletedVerification(): VerificationData {
  const data = makeVerification();
  data.decisions = [{ decidedAt: 't1', decidedBy: data.annotator, studyId: data.study.studyId,
    fieldId: 'f-total', entityKey: '-', annotator: data.annotator, annotatorType: 'human_with_ai',
    schemaVersion: 1, action: 'accept', value: '10', note: null }];
  return data;
}

function makeState(
  patch: Partial<AppState['verify']> = {},
  options: { role?: AppState['role']['role'] } = {},
): AppState {
  const state = createInitialState();
  state.currentProject = {
    projectId: 'p1',
    spreadsheetId: 's1',
    driveFolderId: 'f1',
    name: 'テスト SR',
  };
  state.verify = { ...state.verify, ...patch };
  if (options.role !== undefined) {
    state.role = { ...state.role, role: options.role };
  }
  return state;
}

function render(state: AppState, ctx: ViewContext): HTMLElement {
  const root = renderVerifyView(state, ctx);
  document.body.replaceChildren(root);
  return root;
}

afterEach(() => {
  disposeVerificationPanelCache();
  document.body.replaceChildren();
});

describe('renderVerifyView', () => {

  test.each(['needed', 'rows', 'loading', 'error'])(
    '完了通知後の人数読込は必要時だけ一度予約する: %s', async (condition) => {
      const state = makeState({ targets: [makeTarget()], selectedStudyId: 'study-1',
        verification: makeVerification() }, { role: 'owner' });
      if (condition === 'rows') state.adjudicate.rows = [];
      if (condition === 'loading') state.adjudicate.loading = true;
      if (condition === 'error') state.adjudicate.loadError = '失敗';
      const { ctx, callbacks } = makeCtx();
      const root = render(state, ctx);
      expect(callbacks.onNeedComparisonCounts).not.toHaveBeenCalled();
      (root.querySelector('.verify__action--not-reported') as HTMLButtonElement).click();
      (root.querySelector('.verify__action--undo') as HTMLButtonElement).click();
      (root.querySelector('.verify__action--not-reported') as HTMLButtonElement).click();
      expect(callbacks.onNeedComparisonCounts).not.toHaveBeenCalled();
      await Promise.resolve();
      expect(callbacks.onNeedComparisonCounts).toHaveBeenCalledTimes(condition === 'needed' ? 1 : 0);
      expect(root.querySelector('#verify-comparison-loading')?.textContent ?? null).toBe(
        condition === 'loading' ? 'ほかのレビュアーの検証状況を確認しています…' : null,
      );
    },
  );

  test.each(['owner', 'reviewer_with_ai'] as const)(
    'パネルの判定でセレクタの進捗を一覧へ書き戻す（値が変わったときだけ）: %s', async (role) => {
      const state = makeState({ targets: [makeTarget({ progress: { decided: 0, total: 1, byTab: [] } })],
        selectedStudyId: 'study-1', verification: makeVerification() }, { role });
      const { ctx, callbacks } = makeCtx();
      const root = render(state, ctx);
      await Promise.resolve();
      expect(callbacks.onProgressChange).not.toHaveBeenCalled();
      (root.querySelector('.verify__action--not-reported') as HTMLButtonElement).click();
      expect(callbacks.onProgressChange).not.toHaveBeenCalled();
      await Promise.resolve();
      expect(callbacks.onProgressChange).toHaveBeenCalledWith(
        'study-1',
        expect.objectContaining({ decided: 1, total: 1 }),
      );
    },
  );

  test('要相談の印の件数だけが変わっても一覧へ書き戻す（issue #425）', async () => {
    // 一覧の進捗を「判定後」と同じ 1 / 1 にしておき、印の件数だけが差になるようにする
    const state = makeState({ targets: [makeTarget({ progress: { decided: 1, total: 1, byTab: [] } })],
      selectedStudyId: 'study-1', verification: makeVerification() });
    const { ctx, callbacks } = makeCtx();
    const root = render(state, ctx);
    (root.querySelector('.verify__action--not-reported') as HTMLButtonElement).click();
    await Promise.resolve();
    expect(callbacks.onProgressChange).not.toHaveBeenCalledWith('study-1', expect.objectContaining({ decided: 1, consults: 1 }));
    callbacks.onProgressChange.mockClear();
    (root.querySelector('.verify__action--consult') as HTMLButtonElement).click();
    await Promise.resolve();
    expect(callbacks.onProgressChange).toHaveBeenCalledWith(
      'study-1',
      expect.objectContaining({ decided: 1, total: 1, consults: 1 }),
    );
  });

  test('一覧の進捗が古ければ、初回描画の時点で最新値へ書き戻す', async () => {
    const state = makeState({ targets: [makeTarget()], selectedStudyId: 'study-1',
      verification: makeVerification() });
    const { ctx, callbacks } = makeCtx();
    render(state, ctx);
    await Promise.resolve();
    expect(callbacks.onProgressChange).toHaveBeenCalledWith(
      'study-1',
      expect.objectContaining({ decided: 0, total: 1 }),
    );
  });

  test('最後の判定と取り消しで完了案内が更新され、再描画でも維持される', () => {
    const state = makeState({ targets: [makeTarget()], selectedStudyId: 'study-1',
      verification: makeVerification() }, { role: 'owner' });
    const { ctx } = makeCtx();
    let root = render(state, ctx);
    expect(root.querySelector('#verify-check-conflicts')).toBeNull();
    (root.querySelector('.verify__action--not-reported') as HTMLButtonElement).click();
    expect(root.querySelector('#verify-check-conflicts')).not.toBeNull();
    root = render(state, ctx);
    expect(root.querySelector('#verify-check-conflicts')).not.toBeNull();
    (root.querySelector('.verify__action--undo') as HTMLButtonElement).click();
    expect(root.querySelector('#verify-check-conflicts')).toBeNull();
  });

  test.each(['owner', 'adjudicator', 'reviewer_with_ai', 'reviewer_independent', null] as const)(
    '比較への案内と完了ボタンの権限: %s', (role) => {
      const state = makeState({ targets: [makeTarget({ progress: { decided: 1, total: 1, byTab: [] } })],
        selectedStudyId: 'study-1', verification: makeCompletedVerification() }, { role });
      const root = render(state, makeCtx().ctx);
      const allowed = role === 'owner' || role === 'adjudicator';
      expect(root.querySelector('#verify-comparison-note') !== null).toBe(allowed);
      expect(root.querySelector('#verify-check-conflicts') !== null).toBe(allowed);
      expect(root.querySelector('#verify-other-completed')).toBeNull();
      if (allowed) {
        expect(root.querySelector('#verify-comparison-note a')?.getAttribute('href')).toBe('#/adjudicate');
        (root.querySelector('#verify-check-conflicts') as HTMLButtonElement).click();
        expect(window.location.hash).toBe('#/adjudicate?study=study-1');
      }
    },
  );

  test.each([0, 1])('完了人数は自分を除外する: %s', (others) => {
    const state = makeState({ targets: [makeTarget({ progress: { decided: 1, total: 1, byTab: [] } })],
      selectedStudyId: 'study-1', verification: makeCompletedVerification() }, { role: 'owner' });
    state.adjudicate.rows = [{ study: makeStudy(), pair: { kind: 'waiting', annotators: [] },
      gate: null, openedAt: null, openingCounts: null, pairOptions: null, outsideAnnotators: [], annotatorProgress: [
        { annotator: 'me@example.com', decided: 1, total: 1, complete: true },
        { annotator: 'other@example.com', decided: others, total: 1, complete: others === 1 },
      ] }];
    const root = render(state, makeCtx().ctx);
    expect(root.querySelector('#verify-other-completed')?.textContent).toBe(others === 0
      ? 'ほかに検証を終えた人はまだいません' : 'ほかに 1 名が検証済みです');
  });

  test.each(['loading', 'error', 'missing', 'no-verification', 'different-study'])(
    '人数が取得できない場合も完了ボタンは残す: %s', (condition) => {
      const state = makeState({ targets: [makeTarget({ progress: { decided: 1, total: 1, byTab: [] } })],
        selectedStudyId: 'study-1', verification: makeCompletedVerification() }, { role: 'owner' });
      state.adjudicate.rows = [{ study: makeStudy(), pair: { kind: 'waiting', annotators: [] },
        gate: null, openedAt: null, openingCounts: null, pairOptions: null, outsideAnnotators: [], annotatorProgress: [] }];
      if (condition === 'loading') state.adjudicate.loading = true;
      if (condition === 'error') state.adjudicate.loadError = '失敗';
      if (condition === 'missing') state.adjudicate.rows = [];
      if (condition === 'no-verification') state.verify.verification = null;
      if (condition === 'different-study') state.verify.verification!.study = makeStudy({ studyId: 'other' });
      const root = render(state, makeCtx().ctx);
      expect(root.querySelector('#verify-other-completed')).toBeNull();
      expect(root.querySelector('#verify-check-conflicts')).not.toBeNull();
    },
  );

  test.each([{ decided: 0, total: 0 }, { decided: 0, total: 1 }])(
    '未完了・総数ゼロではボタンを出さない: %j', (progress) => {
      const state = makeState({ targets: [makeTarget({ progress: { ...progress, byTab: [] } })],
        selectedStudyId: 'study-1' }, { role: 'owner' });
      expect(render(state, makeCtx().ctx).querySelector('#verify-check-conflicts')).toBeNull();
    },
  );

  test('画面の該当節へのヘルプリンクを表示する', () => {
    const { ctx } = makeCtx();
    const view = renderVerifyView(makeState(), ctx);
    expect(view.querySelector('[data-help="verify"]')).not.toBeNull();
  });
  test('一覧読み込み中（targets 未読込）は #verify-loading', () => {
    const { ctx } = makeCtx();
    const root = render(makeState(), ctx);
    expect(root.querySelector('#verify-loading')?.textContent).toContain(
      '検証対象を読み込んでいます',
    );
  });

  test('loading = true でも読み込み中表示', () => {
    const { ctx } = makeCtx();
    const root = render(makeState({ targets: [makeTarget()], loading: true }), ctx);
    expect(root.querySelector('#verify-loading')).not.toBeNull();
    expect(root.querySelector('#verify-study')).toBeNull();
  });

  test('一覧読み込み失敗は #verify-error + 再試行', () => {
    const { ctx, callbacks } = makeCtx();
    const root = render(makeState({ loadError: '権限がありません' }), ctx);
    const error = root.querySelector('#verify-error');
    expect(error?.getAttribute('role')).toBe('alert');
    expect(error?.textContent).toContain('権限がありません');
    (root.querySelector('#verify-retry') as HTMLButtonElement).click();
    expect(callbacks.onRetryLoad).toHaveBeenCalled();
  });

  test('抽出済み研究が 0 件なら空状態 + 再読込ボタン（PR #190: 抽出前に開いてキャッシュされた空一覧の手動再読込導線）', () => {
    const { ctx, callbacks } = makeCtx();
    const root = render(makeState({ targets: [] }), ctx);
    expect(root.querySelector('#verify-empty')?.textContent).toContain(
      'AI 抽出済みの研究がありません',
    );
    (root.querySelector('#verify-empty-reload') as HTMLButtonElement).click();
    expect(callbacks.onRetryLoad).toHaveBeenCalled();
  });

  test('独立入力モード（reviewer_independent）: 対象 0 件は AI 抽出前提ではない空状態メッセージ', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({ targets: [] }, { role: 'reviewer_independent' }),
      ctx,
    );
    expect(root.querySelector('#verify-empty')?.textContent).toContain(
      'オーナーが表のデザイン（スキーマ）を確定するまで',
    );
    expect(root.querySelector('#verify-empty')?.textContent).not.toContain('AI 抽出');
  });

  test('独立入力モード（reviewer_independent）: 冒頭の説明文が AI 抽出前提ではない文言になる', () => {
    const { ctx } = makeCtx();
    const root = render(makeState({}, { role: 'reviewer_independent' }), ctx);
    expect(root.querySelector('.view__lead')?.textContent).toContain('AI 抽出は行われません');
  });

  test('通常: セレクタに進捗チップ付きの選択肢を出し、切替でコールバックを呼ぶ', () => {
    const { ctx, callbacks } = makeCtx();
    const targets = [
      makeTarget(),
      makeTarget({
        study: makeStudy({ studyId: 'study-2', studyLabel: 'Jones 2021' }),
        documents: [makeDocument({ documentId: 'doc-2', studyId: 'study-2', filename: 'jones2021.pdf' })],
        progress: { decided: 0, total: 2, byTab: [], consults: 2 },
      }),
    ];
    const root = render(makeState({ targets, selectedStudyId: 'study-2' }), ctx);
    const select = root.querySelector('#verify-study') as HTMLSelectElement;
    // セレクタのラベルは study_label（Studies 由来・v0.10 フェーズ 3）。
    // 要相談の印があれば件数を足し、0 件なら出さない（issue #425）
    expect([...select.options].map((option) => option.textContent)).toEqual([
      'Smith 2020（判定済み 1 / 4）',
      'Jones 2021（判定済み 0 / 2・要相談 2）',
    ]);
    expect(select.value).toBe('study-2');
    select.value = 'study-1';
    select.dispatchEvent(new Event('change'));
    expect(callbacks.onSelectStudy).toHaveBeenCalledWith('study-1');
  });

  test('AI 抽出結果なし（no_result）: セレクタのラベルに印が付き、選択中は #verify-no-ai-result バナーを出す', () => {
    const { ctx } = makeCtx();
    const targets = [
      makeTarget({
        study: makeStudy({ studyId: 'study-2', studyLabel: 'Jones 2021' }),
        documents: [makeDocument({ documentId: 'doc-2', studyId: 'study-2' })],
        progress: { decided: 0, total: 2, byTab: [] },
        aiExtractionStatus: 'no_result',
      }),
    ];
    const root = render(makeState({ targets, selectedStudyId: 'study-2' }), ctx);
    const select = root.querySelector('#verify-study') as HTMLSelectElement;
    expect(select.options[0]?.textContent).toBe('Jones 2021［AI 抽出結果なし］（判定済み 0 / 2）');
    const banner = root.querySelector('#verify-no-ai-result');
    expect(banner?.getAttribute('role')).toBe('status');
    expect(banner?.textContent).toContain('AI 抽出結果がありません');
    expect(banner?.textContent).toContain('値は手入力で記録できます');
    // 正直な制限の明記: rob_domain タブが入力できない旨
    expect(banner?.textContent).toContain('RoB（rob_domain）タブは AI 抽出結果がないと');
  });

  test('AI 抽出結果あり（extracted）の study 選択中は #verify-no-ai-result バナーを出さない', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({ targets: [makeTarget()], selectedStudyId: 'study-1' }),
      ctx,
    );
    expect(root.querySelector('#verify-no-ai-result')).toBeNull();
  });

  test('検証データ読み込み中は #verify-doc-loading、オフラインキューは #verify-queued', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({ targets: [makeTarget()], verifyLoading: true, queuedDecisions: 2 }),
      ctx,
    );
    expect(root.querySelector('#verify-doc-loading')).not.toBeNull();
    expect(root.querySelector('#verify-queued')?.textContent).toBe('オフライン: 2 件キュー中');
  });

  test('?study= 不正などの verifyError はセレクタと併せて表示する', () => {
    const { ctx } = makeCtx();
    const root = render(
      makeState({ targets: [makeTarget()], verifyError: 'study study-9 が見つかりません' }),
      ctx,
    );
    expect(root.querySelector('#verify-study')).not.toBeNull();
    expect(root.querySelector('#verify-error')?.textContent).toContain('study-9');
  });

  test('arm 欠落警告（issue #106）: 選択中 study の armWarnings をセレクタ直下の黄バナーに出す（項目ラベルで表示）', () => {
    const { ctx } = makeCtx();
    const target = makeTarget({
      fields: [makeField({ fieldId: 'f-arm', fieldLabel: '群のサンプルサイズ' })],
      armWarnings: [
        {
          kind: 'arm_completeness',
          studyId: 'study-1',
          section: null,
          expectedArmKeys: ['arm:1', 'arm:2'],
          missingItems: [
            { armKey: 'arm:2', fieldId: 'f-arm' },
            { armKey: 'arm:2', fieldId: 'f-unknown' }, // 表示 run のスキーマに無い id は素通し
          ],
        },
        {
          kind: 'arm_completeness',
          studyId: 'study-1',
          section: 'population',
          expectedArmKeys: ['arm:3'],
          missingItems: [{ armKey: 'arm:3', fieldId: 'f-arm' }],
        },
      ],
    });
    const root = render(makeState({ targets: [target], selectedStudyId: 'study-1' }), ctx);
    const banner = root.querySelector('#verify-arm-completeness-warning');
    expect(banner?.getAttribute('role')).toBe('status');
    expect(banner?.textContent).toContain('群（arm）の欠落の可能性が検出されています');
    const items = [...(banner?.querySelectorAll('li') ?? [])].map((li) => li.textContent);
    expect(items).toEqual([
      'arm:2 × 群のサンプルサイズ、arm:2 × f-unknown が AI 応答に含まれていませんでした',
      '（section: population）arm:3 × 群のサンプルサイズ が AI 応答に含まれていませんでした',
    ]);
  });

  test('arm 欠落警告: シート保存時に切り詰められた警告（truncated）は「（他 n 件省略）」を添える', () => {
    const { ctx } = makeCtx();
    const target = makeTarget({
      fields: [makeField({ fieldId: 'f-arm', fieldLabel: '群のサンプルサイズ' })],
      armWarnings: [
        {
          kind: 'arm_completeness',
          studyId: 'study-1',
          section: null,
          expectedArmKeys: ['arm:1', 'arm:2'],
          missingItems: [{ armKey: 'arm:2', fieldId: 'f-arm' }],
          truncated: true,
          missingItemsTotal: 42,
        },
        {
          // 防御的分岐: truncated だが総件数が欠けた警告（壊れたセル由来）は省略表記を付けない
          kind: 'arm_completeness',
          studyId: 'study-1',
          section: null,
          expectedArmKeys: ['arm:3'],
          missingItems: [{ armKey: 'arm:3', fieldId: 'f-arm' }],
          truncated: true,
        },
      ],
    });
    const root = render(makeState({ targets: [target], selectedStudyId: 'study-1' }), ctx);
    const items = [
      ...(root.querySelector('#verify-arm-completeness-warning')?.querySelectorAll('li') ?? []),
    ].map((li) => li.textContent);
    expect(items).toEqual([
      'arm:2 × 群のサンプルサイズ（他 41 件省略） が AI 応答に含まれていませんでした',
      'arm:3 × 群のサンプルサイズ が AI 応答に含まれていませんでした',
    ]);
  });

  test('arm 欠落警告: study 未選択・警告なしの study 選択中はバナーを出さない', () => {
    const { ctx } = makeCtx();
    const warned = makeTarget({
      armWarnings: [
        {
          kind: 'arm_completeness',
          studyId: 'study-1',
          section: null,
          expectedArmKeys: ['arm:1'],
          missingItems: [{ armKey: 'arm:1', fieldId: 'f-arm' }],
        },
      ],
    });
    // 未選択（selectedStudyId = null）では警告持ちの target があっても出さない
    const unselected = render(makeState({ targets: [warned], selectedStudyId: null }), ctx);
    expect(unselected.querySelector('#verify-arm-completeness-warning')).toBeNull();
    // 警告なしの study を選択中も出さない
    const clean = render(
      makeState({ targets: [makeTarget()], selectedStudyId: 'study-1' }),
      ctx,
    );
    expect(clean.querySelector('#verify-arm-completeness-warning')).toBeNull();
  });

  test('検証データ読込済みなら 2 ペインパネルを埋め込み、判定がコールバックへ届く', () => {
    const { ctx, callbacks } = makeCtx();
    const verification = makeVerification();
    const root = render(
      makeState({
        targets: [makeTarget()],
        selectedStudyId: 'study-1',
        verification,
      }),
      ctx,
    );
    expect(root.querySelector('.verify__panes')).not.toBeNull();
    // 判定（Evidence なしセルの未報告）が onDecision へ委譲される
    (root.querySelector('.verify__action--not-reported') as HTMLButtonElement).click();
    expect(callbacks.onDecision).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'not_reported', studyId: 'study-1' }),
    );
  });

  test('レイアウトモードは verify スライスからパネルへ渡り、トグルが onChangeLayoutMode へ委譲される（issue #38）', () => {
    const { ctx, callbacks } = makeCtx();
    const verification = makeVerification();
    const root = render(
      makeState({
        targets: [makeTarget()],
        selectedStudyId: 'study-1',
        verification,
        layoutMode: 'list',
      }),
      ctx,
    );
    const toggle = root.querySelector<HTMLButtonElement>('#verify-layout-toggle');
    expect(toggle?.textContent).toBe('フォーカス表示に切替'); // list スライス値がパネルへ渡っている
    toggle?.click();
    expect(callbacks.onChangeLayoutMode).toHaveBeenCalledWith('focus');
  });

  test('ペインサイズ調整（issue #193）は verify スライスからパネルへ渡り、ドラッグ確定が onChangePaneLayout へ委譲される', () => {
    const { ctx, callbacks } = makeCtx();
    const verification = makeVerification();
    const root = render(
      makeState({
        targets: [makeTarget()],
        selectedStudyId: 'study-1',
        verification,
        paneLayout: { formPaneHeight: 900, pdfPaneRatio: 0.6 },
      }),
      ctx,
    );
    const panes = root.querySelector<HTMLElement>('.verify__panes');
    // panesEl / widthSplitter を stub していないため比率はクランプ対象外（保存値をそのまま使う）。
    // basis はスプリッタ幅（未測定時のフォールバック 12px）を除いた座標系（issue #193 レビュー指摘 R2）
    expect(panes?.style.getPropertyValue('--verify-pdf-basis')).toBe('calc((100% - 12px) * 0.6)');
    const splitter = root.querySelector<HTMLElement>('.verify__splitter--vertical');
    (panes as HTMLElement).getBoundingClientRect = jest.fn(
      () =>
        ({ width: 1200, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect,
    );
    // issue #193 レビュー指摘 P2-1: ドラッグ開始比率は「いま描かれている比率」= clampPdfRatio(保存値)
    // を使う。leftPane 側も保存比率（0.6）相当の幅で stub し、実測経路を通る場合（basis 未設定）でも
    // 同じ起点になるようにしておく
    const leftPane = root.querySelector<HTMLElement>('.verify__pane--pdf');
    (leftPane as HTMLElement).getBoundingClientRect = jest.fn(
      () =>
        ({
          width: 0.6 * (1200 - 12),
          height: 0,
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect,
    );
    splitter?.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, bubbles: true }));
    splitter?.dispatchEvent(new MouseEvent('pointermove', { clientX: 160, bubbles: true }));
    splitter?.dispatchEvent(new MouseEvent('pointerup', { clientX: 160, bubbles: true }));
    // widthSplitter 自身は stub していないため、幅は 12px フォールバック（issue #193 R2）
    expect(callbacks.onChangePaneLayout).toHaveBeenCalledWith(
      expect.objectContaining({ pdfPaneRatio: 0.6 + 60 / (1200 - 12) }),
    );
  });

  test('deepLinkEntityKey（?entity=）がパネルへ渡り、該当タブへ切替える', async () => {
    const { ctx } = makeCtx();
    const verification: VerificationData = {
      ...makeVerification(),
      fields: [
        makeField(),
        makeField({ fieldId: 'f-arm-n', fieldName: 'arm_n', entityLevel: 'arm' }),
      ],
      evidence: [
        {
          quoteTheme: null,
          quoteSeq: null,
          section: null,
          evidenceId: 'ev-arm',
          runId: 'run-1',
          studyId: 'study-1',
          documentId: 'doc-1',
          fieldId: 'f-arm-n',
          entityKey: 'arm:1',
          value: '50',
          notReported: false,
          quote: null,
          page: null,
          confidence: null,
          anchorStatus: null,
          bboxPage: null,
          bbox: null,
          relocatedFrom: null,
        },
      ],
      // ディープリンク先の arm タブが使えるよう群構成は確定済みにする
      armStructure: { version: 1, arms: [{ armKey: 'arm:1', armName: '介入群' }] },
    };
    const root = render(
      makeState({
        targets: [makeTarget()],
        selectedStudyId: 'study-1',
        verification,
        deepLinkEntityKey: 'arm:1',
      }),
      ctx,
    );
    await Promise.resolve(); // focusEntity は DOM 接続後の microtask で適用される
    expect(root.querySelector('.verify__tab--active')?.textContent).toBe('群（arm）');
  });

  test('群構成の確定が onArmConfirm へ委譲される', () => {
    const { ctx, callbacks } = makeCtx();
    const verification: VerificationData = {
      ...makeVerification(),
      fields: [
        makeField(),
        makeField({ fieldId: 'f-arm-n', fieldName: 'arm_n', entityLevel: 'arm' }),
      ],
      evidence: [
        {
          quoteTheme: null,
          quoteSeq: null,
          section: null,
          evidenceId: 'ev-arm',
          runId: 'run-1',
          studyId: 'study-1',
          documentId: 'doc-1',
          fieldId: 'f-arm-n',
          entityKey: 'arm:1',
          value: '50',
          notReported: false,
          quote: null,
          page: null,
          confidence: null,
          anchorStatus: null,
          bboxPage: null,
          bbox: null,
          relocatedFrom: null,
        },
      ],
    };
    const root = render(
      makeState({ targets: [makeTarget()], selectedStudyId: 'study-1', verification }),
      ctx,
    );
    const input = root.querySelector('.verify__arm-name') as HTMLInputElement;
    input.value = '介入群';
    input.dispatchEvent(new Event('change'));
    (root.querySelector('#verify-arm-confirm') as HTMLButtonElement).click();
    expect(callbacks.onArmConfirm).toHaveBeenCalledWith([{ armKey: 'arm:1', armName: '介入群' }]);
  });

  test('保存の競合検出バナー（issue #64）: conflictMessage 非 null で表示し、再読み込みが onReloadVerification へ委譲される', () => {
    const { ctx, callbacks } = makeCtx();
    const verification = makeVerification();
    const root = render(
      makeState({
        targets: [makeTarget()],
        selectedStudyId: 'study-1',
        verification,
        conflictMessage: '読み込み後に別の場所で更新されています。再読み込みしてから判定し直してください',
      }),
      ctx,
    );
    const banner = root.querySelector('#verify-conflict-warning');
    expect(banner?.getAttribute('role')).toBe('alert');
    expect(banner?.textContent).toContain('読み込み後に別の場所で更新されています');
    (root.querySelector('#verify-conflict-reload') as HTMLButtonElement).click();
    expect(callbacks.onReloadVerification).toHaveBeenCalledTimes(1);
  });

  // issue #248 案 C: バナー表示中はフォームペインを読み取り専用にし、判定を続けられなくする
  test('保存の競合検出バナー表示中はフォームペインが読み取り専用になり、PDF ペインは操作可能なまま', () => {
    const { ctx } = makeCtx();
    const verification = makeVerification();
    const root = render(
      makeState({
        targets: [makeTarget()],
        selectedStudyId: 'study-1',
        verification,
        conflictMessage: '読み込み後に別の場所で更新されています。再読み込みしてから判定し直してください',
      }),
      ctx,
    );
    const formPane = root.querySelector('.verify__pane--form');
    expect(formPane?.classList.contains('verify__pane--readonly')).toBe(true);
    const formControl = formPane?.querySelector<HTMLButtonElement>('button');
    expect(formControl?.disabled).toBe(true);
    const pdfControl = root.querySelector<HTMLButtonElement>('.verify__pane--pdf button');
    expect(pdfControl?.disabled).toBe(false);
  });

  test('conflictMessage が null ならバナーを表示せず、フォームペインも読み取り専用にしない', () => {
    const { ctx } = makeCtx();
    const verification = makeVerification();
    const root = render(
      makeState({ targets: [makeTarget()], selectedStudyId: 'study-1', verification }),
      ctx,
    );
    expect(root.querySelector('#verify-conflict-warning')).toBeNull();
    expect(
      root.querySelector('.verify__pane--form')?.classList.contains('verify__pane--readonly'),
    ).toBe(false);
  });

  test('アウトカム追加宣言が onInstanceDeclare へ委譲される', () => {
    const { ctx, callbacks } = makeCtx();
    const outcomeField = makeField({
      fieldId: 'f-out-event',
      fieldIndex: 2,
      section: 'outcomes',
      fieldName: 'event_count',
      fieldLabel: 'イベント数',
      entityLevel: 'outcome_result',
    });
    const verification: VerificationData = {
      ...makeVerification(),
      fields: [outcomeField],
      armStructure: { version: 1, arms: [{ armKey: 'arm:1', armName: '介入群' }] },
    };
    const root = render(
      makeState({ targets: [makeTarget()], selectedStudyId: 'study-1', verification }),
      ctx,
    );
    (root.querySelector('#verify-outcome-add-button') as HTMLButtonElement).click();
    expect(callbacks.onInstanceDeclare).toHaveBeenCalledWith([
      expect.objectContaining({
        fieldId: '__entity_instance__',
        entityKey: 'outcome:outcome_1|arm:1',
      }),
    ]);
  });
});

describe('renderVerifyView（表示言語 en。issue #93）', () => {
  afterEach(() => {
    setUiLanguage('ja');
  });

  test('見出し・空状態が en で描画される', () => {
    setUiLanguage('en');
    const { ctx } = makeCtx();
    const view = renderVerifyView(makeState({ targets: [] }), ctx);
    expect(view.querySelector('h2')?.textContent).toBe('Verification');
    expect(view.querySelector('#verify-empty')?.textContent).toBe(
      'No AI-extracted studies. Run an extraction first on the Pilot or Full extraction screen.',
    );
  });
});

describe('キャリブレーションのセレクタ表示', () => {
  afterEach(() => setUiLanguage('ja'));

  test.each(['owner', 'reviewer_with_ai', 'reviewer_independent', 'adjudicator'] as const)(
    '%s: キャリブレーションを安定順で先頭に表示し、対象配列と選択を保持する', (role) => {
      const { ctx, callbacks } = makeCtx();
      const targets = ['group-a', 'cal-a', 'group-b', 'cal-b'].map((studyId) => makeTarget({
        study: makeStudy({ studyId, studyLabel: studyId, reviewSet: 'group-1' }),
        documents: [makeDocument({ studyId, excluded: true })],
        aiExtractionStatus: studyId.endsWith('b') ? 'no_result' : 'extracted',
      }));
      const state = makeState({ targets, selectedStudyId: 'group-a' }, { role });
      state.documents.studies = targets.map((target) => target.study);
      state.documents.records = targets.flatMap((target) => target.documents);
      state.reviewSets.sets = [{
        setId: 'calibration', studyIds: ['cal-b', 'cal-a'], reviewerEmails: [], seed: null,
        updatedBy: 'owner@example.com', updatedAt: 't0',
      }];
      for (const language of ['ja', 'en'] as const) {
        setUiLanguage(language);
        const select = render(state, ctx).querySelector('#verify-study') as HTMLSelectElement;
        expect([...select.options].map((option) => option.value)).toEqual([
          'cal-a', 'cal-b', 'group-a', 'group-b',
        ]);
        expect([...select.options].map((option) => option.textContent)).toEqual(language === 'ja' ? [
          'cal-a［キャリブレーション］（判定済み 1 / 4）',
          'cal-b［キャリブレーション］［AI 抽出結果なし］（判定済み 1 / 4）',
          'group-a（判定済み 1 / 4）',
          'group-b［AI 抽出結果なし］（判定済み 1 / 4）',
        ] : [
          'cal-a [Calibration] (1 / 4 decided)',
          'cal-b [Calibration] [No AI result] (1 / 4 decided)',
          'group-a (1 / 4 decided)',
          'group-b [No AI result] (1 / 4 decided)',
        ]);
        expect(select.value).toBe('group-a');
        select.value = 'cal-b';
        select.dispatchEvent(new Event('change'));
        expect(callbacks.onSelectStudy).toHaveBeenLastCalledWith('cal-b');
        expect(state.verify.selectedStudyId).toBe('group-a');
        expect(state.verify.targets).toBe(targets);
        expect(targets.map((target) => target.study.studyId)).toEqual([
          'group-a', 'cal-a', 'group-b', 'cal-b',
        ]);
      }
    },
  );

  test.each([null, []])('セット未読込または未使用ならラベルと順序を変えない: %j', (sets) => {
    const { ctx } = makeCtx();
    const targets = [makeTarget(), makeTarget({
      study: makeStudy({ studyId: 'cal', studyLabel: 'Calibration study', reviewSet: 'calibration' }),
      documents: [makeDocument({ studyId: 'cal' })],
      aiExtractionStatus: 'no_result',
    })];
    const state = makeState({ targets, selectedStudyId: 'study-1' });
    state.reviewSets.sets = sets;
    const select = render(state, ctx).querySelector('#verify-study') as HTMLSelectElement;
    expect([...select.options].map((option) => option.value)).toEqual(['study-1', 'cal']);
    expect([...select.options].map((option) => option.textContent)).toEqual([
      'Smith 2020（判定済み 1 / 4）',
      'Calibration study［AI 抽出結果なし］（判定済み 1 / 4）',
    ]);
  });
});

test('owner の担当のみ切り替えは有効時だけ出し、空一覧からも解除できる', () => {
  const { ctx, callbacks } = makeCtx();
  const target = makeTarget({ study: makeStudy({ reviewSet: 'group-1' }) });
  const state = makeState({ targets: [target] }, { role: 'owner' });
  state.reviewSets.sets = [
    {
      setId: 'group-1',
      studyIds: ['study-1'],
      reviewerEmails: [],
      seed: null,
      updatedBy: 'owner@example.com',
      updatedAt: 't0',
    },
  ];
  let view = renderVerifyView(state, ctx);
  const toggle = view.querySelector('#verify-assigned-only') as HTMLInputElement;
  expect(toggle.checked).toBe(false);
  expect(toggle.parentElement?.textContent).toBe('自分の担当のみ');
  toggle.checked = true;
  toggle.dispatchEvent(new Event('change'));
  expect(callbacks.onAssignedOnlyChange).toHaveBeenCalledWith(true);
  state.verify.targets = [];
  state.verify.assignedOnly = true;
  state.documents.studies = [target.study];
  state.documents.records = [makeDocument()];
  view = renderVerifyView(state, ctx);
  expect((view.querySelector('#verify-assigned-only') as HTMLInputElement).checked).toBe(true);
  expect(view.querySelector('#verify-empty')).not.toBeNull();
  state.role.role = 'reviewer_with_ai';
  expect(renderVerifyView(state, ctx).querySelector('#verify-assigned-only')).toBeNull();
  state.role.role = 'owner';
  state.documents.studies = [makeStudy()];
  state.reviewSets.sets![0]!.studyIds = [];
  expect(renderVerifyView(state, ctx).querySelector('#verify-assigned-only')).toBeNull();
});

test.each(['owner', 'reviewer_with_ai', 'adjudicator', 'reviewer_independent'] as const)(
  '質問パネルは許可ロールにだけDOMを生成する: %s',
  (role) => {
    const { ctx } = makeCtx();
    ctx.askPaper = { onSend: jest.fn() };
    const bundle = makeVerification();
    const state = makeState(
      { targets: [makeTarget()], selectedStudyId: 'study-1', verification: bundle },
      { role },
    );
    state.askPaper.conversations['study-1'] = [makeAskTurn()];
    const root = render(state, ctx);
    expect(root.querySelectorAll('#ask-paper')).toHaveLength(
      role === 'reviewer_independent' ? 0 : 1,
    );
    if (role !== 'reviewer_independent') {
      (root.querySelector('.ask-paper__citation') as HTMLButtonElement).click();
      const input = root.querySelector('textarea#ask-paper-input') as HTMLTextAreaElement;
      input.value = '何人？';
      input.dispatchEvent(new Event('input'));
      (root.querySelector('#ask-paper-send') as HTMLButtonElement).click();
      expect(ctx.askPaper.onSend).toHaveBeenCalledWith(
        expect.objectContaining({
          studyId: bundle.study.studyId,
          fields: bundle.fields,
          documents: expect.any(Array),
        }),
      );
    }
  },
);

test('プロジェクト未選択の描画でも質問パネルは空の参照で安全に組み立てる', () => {
  const { ctx } = makeCtx();
  const state = makeState(
    { targets: [makeTarget()], selectedStudyId: 'study-1', verification: makeVerification() },
    { role: 'owner' },
  );
  state.currentProject = null;
  expect(render(state, ctx).querySelector('#ask-paper')).not.toBeNull();
});


test('保存バッジは 0 件で隠れ、再描画時の未決着件数を表示する', async () => {
  const draw = () => render(makeState({ targets: [makeTarget()] }), makeCtx().ctx);
  expect(draw().querySelector<HTMLElement>('#verify-saving')!.hidden).toBe(true);
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  const write = withSpreadsheetWriteLock('badge-test', () => promise);
  try {
    const badge = draw().querySelector<HTMLElement>('#verify-saving')!;
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe('保存中（1 件）');
    expect(badge.getAttribute('role')).toBe('status');
  } finally {
    resolve();
    await write;
  }
  expect(draw().querySelector<HTMLElement>('#verify-saving')!.hidden).toBe(true);
});
