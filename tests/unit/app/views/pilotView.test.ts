import { withSpreadsheetWriteLock } from '../../../../src/app/services/verificationService';

test('ページ画像の選択を概算へ反映し、変更を通知する', () => {
  const off = render(makeState({ pilot: { model: 'gemini-2.5-pro', pageImages: false } }));
  const before = off.root.querySelector('#pilot-estimate')!.textContent;
  const on = render(makeState({ pilot: { model: 'gemini-2.5-pro', pageImages: true } }));
  expect(on.root.querySelector('#pilot-estimate')!.textContent).not.toBe(before);
  expect(planRunMock.mock.calls.at(-1)![0].pageImages).toBe(true);
  const box = on.root.querySelector<HTMLInputElement>('#pilot-page-images')!;
  expect(box.checked).toBe(true);
  box.checked = false;
  box.dispatchEvent(new Event('change'));
  expect(on.callbacks.onTogglePageImages).toHaveBeenCalledWith(false);
});
import { renderPilotView } from '../../../../src/app/views/pilotView';

test.each([
  ['anthropic', true, false],
  ['gemini', false, true],
  [null, false, true],
  ['openai_compatible', false, false],
] as const)('接続方式 %s の候補・警告・実行可否', (provider, mismatch, hasGemini) => {
  const state = makeState({ pilot: { model: 'gemini-3.8-flash' } });
  state.llmProviderOverride = provider;
  state.fetchedModelIds = { anthropic: ['custom-model'], gemini: ['custom-model'] };
  const { ctx } = makeCtx();
  const root = renderPilotView(state, ctx);
  expect(root.querySelector('#pilot-model-mismatch') !== null).toBe(mismatch);
  expect(root.querySelector<HTMLButtonElement>('#pilot-run')?.disabled).toBe(mismatch);
  expect(root.querySelector('#pilot-model-listbox [role="option"][data-value="gemini-3.8-flash"]') !== null).toBe(hasGemini);
  expect(root.querySelector('#pilot-model-listbox [role="option"][data-value="custom-model"]') !== null)
    .toBe(provider === 'anthropic' || provider === 'gemini');
  if (mismatch) {
    expect(root.querySelector('#pilot-model-mismatch')?.textContent).toContain('モデルを選び直してください');
  }
});
import { renderCachedVerificationPanel } from '../../../../src/app/views/verificationPanel';
import type { PilotViewCallbacks, ViewContext } from '../../../../src/app/views/types';
import { createInitialState, type AppState, type PilotState } from '../../../../src/app/store';
import type { DocumentRecord } from '../../../../src/domain/document';
import type { ExtractionRun } from '../../../../src/domain/extractionRun';
import type { SchemaField } from '../../../../src/domain/schemaField';
import type { StudyRecord } from '../../../../src/domain/study';
import { planRun, PROMPT_SCAFFOLD_CHARS } from '../../../../src/features/extraction/planRun';
import { setUiLanguage } from '../../../../src/lib/i18n';
import type { VerificationData } from '../../../../src/features/verification/types';

jest.mock('../../../../src/app/views/verificationPanel', () => ({
  renderCachedVerificationPanel: jest.fn(() => {
    const node = document.createElement('div');
    node.className = 'verify';
    return node;
  }),
}));
jest.mock('../../../../src/features/extraction/planRun', () => {
  const actual = jest.requireActual<typeof import('../../../../src/features/extraction/planRun')>(
    '../../../../src/features/extraction/planRun',
  );
  return { ...actual, planRun: jest.fn(actual.planRun) };
});

const renderPanelMock = renderCachedVerificationPanel as jest.MockedFunction<
  typeof renderCachedVerificationPanel
>;
const planRunMock = planRun as jest.MockedFunction<typeof planRun>;

test('選択した結果項目で自動分割でき、設定がオフのときだけ概算で勧める', () => {
  const fields = ['a', 'b'].map((fieldId) => makeField({ fieldId, entityLevel: 'outcome_result' }));
  const state = makeState({ fields: [...fields, makeField({ fieldId: 's', entityLevel: 'study' })] });
  const version = {
    schemaVersion: 1, parentVersion: null, protocolVersion: 1, createdByType: 'user_edit' as const,
    createdAt: '', createdBy: '', note: null,
  };
  state.schema.versions = [version];
  const suggestion = () => render(state).root.querySelector('#pilot-estimate p#pilot-outcome-chunking-suggestion.pilot__estimate-note');
  expect(suggestion()).toBeNull();
  const outcomes = Array.from({ length: 22 }, (_, i) => ({
    schemaVersion: 1, outcomeId: String(i), aliases: [], outcomeIndex: i + 1, outcomeLabel: String(i),
    description: null, typicalTimepoints: null, addedVia: 'schema_editor' as const, note: null,
  }));
  state.schema.currentOutcomes = outcomes.slice(0, 11);
  expect(suggestion()?.textContent).toContain('約 44 欄');
  expect(suggestion()?.textContent).toContain('依頼の数に応じて費用が増え');
  state.pilot.selectedFieldIds = ['a', 's'];
  expect(suggestion()).toBeNull();
  state.schema.currentOutcomes = outcomes.slice(0, 21);
  expect(suggestion()).toBeNull();
  state.schema.currentOutcomes = outcomes;
  expect(suggestion()?.textContent).toContain('約 44 欄');
  state.schema.currentOutcomes = outcomes.slice(0, 11);
  state.pilot.selectedFieldIds = null;
  state.schema.versions = [{ ...version, outcomesPerRequest: 0 }];
  expect(suggestion()?.textContent).toContain('約 44 欄');
  for (const outcomesPerRequest of ['auto', 2] as const) {
    state.schema.versions = [{ ...version, outcomesPerRequest }];
    expect(suggestion()).toBeNull();
  }
});

test('対象版で小分けがオンなら概算のバッチ数と追加件数に反映する', () => {
  const state = makeState({ fields: [makeField({ entityLevel: 'outcome_result' })] });
  state.schema.currentOutcomes = ['a', 'b', 'c'].map((outcomeId, i) => ({
    schemaVersion: 1, outcomeId, aliases: [], outcomeIndex: i + 1, outcomeLabel: outcomeId,
    description: null, typicalTimepoints: null, addedVia: 'schema_editor', note: null,
  }));
  const selector = '#pilot-estimate';
  expect(render(state).root.querySelector(selector)?.textContent).toContain('1 バッチ');
  state.schema.versions = [{
    schemaVersion: 1, parentVersion: null, protocolVersion: 1, createdByType: 'user_edit',
    createdAt: '', createdBy: '', note: null, outcomesPerRequest: 2,
  }];
  const estimate = render(state).root.querySelector(selector)?.textContent;
  expect(estimate).toContain('2 バッチ');
  expect(estimate).toContain('依頼を 1 件足しています');
});

test.each(['openrouter', 'openai_compatible'] as const)('取得単価による S6 概算: %s', (provider) => {
  const model = 'google/gemini-2.5-flash-lite';
  const state = makeState({
    pilot: { model },
    documents: [makeDocument({ charCount: 40_000 - PROMPT_SCAFFOLD_CHARS - 180 })],
    fields: [makeField({ fieldId: '', fieldName: '', extractionInstruction: '', allowDerivation: false })],
  });
  state.llmProviderOverride = provider;
  state.fetchedModelPricing = {
    openrouter: { [model]: { inputPerMillion: 0.1, outputPerMillion: 0.4, cachedInputPerMillion: 0.01 } },
  };
  const { root } = render(state);
  const estimate = root.querySelector('#pilot-estimate')!.textContent;
  if (provider === 'openrouter') {
    // 入力 10,000、本文出力 84。出力だけに実測最大の思考倍率を掛ける。
    expect(planRunMock.mock.results.at(-1)!.value.costEstimateUsd).toBeCloseTo(0.001069917233686559, 12);
    expect(estimate).toContain('$0.0011');
  } else {
    expect(estimate).toContain('概算不可');
  }
});

function makeCtx(): { ctx: ViewContext; callbacks: jest.Mocked<PilotViewCallbacks> } {
  const callbacks = {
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
      pilot: callbacks,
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
    pageCount: 10,
    charCount: 30000,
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

function makeField(overrides: Partial<SchemaField> = {}): SchemaField {
  return {
    allowDerivation: true,
    maxQuotes: null,
    multiSelect: null,
    schemaVersion: 1,
    fieldId: 'f-1',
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

function makeRun(overrides: Partial<ExtractionRun> = {}): ExtractionRun {
  return {
    runId: 'run-1',
    runType: 'pilot',
    schemaVersion: 1,
    studyIds: ['study-1'],
    provider: 'gemini',
    requestedModel: 'gemini-test',
    modelVersion: null,
    inputMode: 'text_only',
    status: 'done',
    startedAt: 't1',
    finishedAt: 't2',
    tokensIn: null,
    tokensOut: null,
    costEstimate: null,
    fieldIds: null,
    warnings: null,
    ...overrides,
  };
}

function makeStudy(studyId: string, label = `試験-${studyId}`): StudyRecord {
  return {
    studyId,
    reviewSet: null,
    studyLabel: label,
    registrationId: null,
    createdAt: 't0',
    createdBy: 'me',
    note: null,
  };
}

function studiesFor(documents: readonly DocumentRecord[]): StudyRecord[] {
  return [...new Set(documents.map((d) => d.studyId))].map((id) => makeStudy(id));
}

test('パイロットの実行前警告と続行の案内を表示する', () => {
  const state = makeState({ pilot: { previewWarnings: ['preview.pdf'] } });
  const { ctx } = makeCtx();
  const root = renderPilotView(state, ctx);
  expect(root.querySelector('#pilot-estimate')?.textContent).toContain('preview.pdf');
  expect(root.querySelector('#pilot-estimate')?.textContent).toContain('もう一度');
});

test('英語表示ではパイロットのプレビュー警告を英語にする', () => {
  const state = makeState({ pilot: { previewWarnings: ['preview.pdf'] } });
  const { ctx } = makeCtx();
  setUiLanguage('en');
  try {
    const root = renderPilotView(state, ctx);
    expect(root.querySelector('#pilot-estimate')?.textContent).toContain('“preview.pdf” may be a preview copy rather than the full text.');
    expect(root.querySelector('#pilot-estimate')?.textContent).toContain('AI cannot extract values if the results chapter is missing.');
  } finally {
    setUiLanguage('ja');
  }
});

test('本文確認中は実行ボタンを無効にし確認中の文言を表示する', () => {
  const state = makeState({ pilot: { checkingPreview: true } });
  const { ctx } = makeCtx();
  const root = renderPilotView(state, ctx);
  const button = root.querySelector<HTMLButtonElement>('#pilot-run')!;
  expect(button.disabled).toBe(true);
  expect(button.textContent).toBe('本文を確認しています…');
  button.click();
  expect(ctx.pilot.onRun).not.toHaveBeenCalled();
});

function makeState(options: {
  documents?: DocumentRecord[] | null;
  studies?: StudyRecord[] | null;
  documentsLoading?: boolean;
  documentsError?: string | null;
  fields?: SchemaField[] | null;
  pilot?: Partial<PilotState>;
} = {}): AppState {
  const state = createInitialState();
  state.currentProject = {
    projectId: 'p1',
    spreadsheetId: 's1',
    driveFolderId: 'f1',
    name: 'テスト SR',
  };
  const records = options.documents === undefined ? [makeDocument()] : options.documents;
  const studies =
    options.studies !== undefined
      ? options.studies
      : records === null
        ? null
        : studiesFor(records);
  state.documents = {
    ...state.documents,
    records,
    studies,
    loading: options.documentsLoading ?? false,
    loadError: options.documentsError ?? null,
  };
  state.schema = {
    ...state.schema,
    currentFields: options.fields === undefined ? [makeField()] : options.fields,
  };
  state.pilot = {
    ...state.pilot,
    selectedStudyIds: ['study-1'],
    model: 'gemini-test',
    ...(options.pilot ?? {}),
  };
  return state;
}

function render(state: AppState, ctxPair = makeCtx()) {
  const root = renderPilotView(state, ctxPair.ctx);
  document.body.replaceChildren(root);
  return { root, ...ctxPair };
}

describe('未実行（setup）', () => {

  test('画面の該当節へのヘルプリンクを表示する', () => {
    const { ctx } = makeCtx();
    const view = renderPilotView(makeState(), ctx);
    expect(view.querySelector('[data-help="pilot"]')).not.toBeNull();
  });
  test('文献一覧の読み込み中・失敗・空の状態表示', () => {
    const loading = render(makeState({ documents: null }));
    expect(loading.root.querySelector('#pilot-documents-loading')).not.toBeNull();

    const loadingFlag = render(makeState({ documentsLoading: true }));
    expect(loadingFlag.root.querySelector('#pilot-documents-loading')).not.toBeNull();

    const failed = render(makeState({ documentsError: '403' }));
    expect(failed.root.querySelector('#pilot-documents-error')?.textContent).toContain('403');

    const empty = render(makeState({ documents: [] }));
    expect(empty.root.querySelector('#pilot-documents-empty')).not.toBeNull();
  });

  test('study セレクタ: 選択状態・テキスト層なし study も選択可（pdf_native 注記）・切替コールバック', () => {
    const { root, callbacks } = render(
      makeState({
        documents: [
          makeDocument({ documentId: 'doc-1', studyId: 'study-1' }),
          makeDocument({
            documentId: 'doc-2',
            studyId: 'study-2',
            filename: 'b.pdf',
            textStatus: 'no_text_layer',
          }),
        ],
      }),
    );
    const boxes = root.querySelectorAll<HTMLInputElement>('#pilot-documents input');
    expect(boxes[0]?.checked).toBe(true);
    expect(boxes[1]?.checked).toBe(false);
    // pdf_native 対応によりテキスト層なし study も選択可（無効化しない）
    expect(boxes[1]?.disabled).toBe(false);
    expect(root.querySelector('.pilot__doc-note')?.textContent).toContain(
      'テキスト層なし: ページ画像を LLM へ送信して抽出します',
    );
    boxes[0]!.checked = false;
    boxes[0]!.dispatchEvent(new Event('change'));
    expect(callbacks.onToggleStudy).toHaveBeenCalledWith('study-1', false);
    boxes[1]!.checked = true;
    boxes[1]!.dispatchEvent(new Event('change'));
    expect(callbacks.onToggleStudy).toHaveBeenCalledWith('study-2', true);
  });

  test('モデル選択の変更と実行ボタン', () => {
    const { root, callbacks } = render(makeState());
    const model = root.querySelector<HTMLInputElement>('#pilot-model');
    model!.value = 'gemini-2.0-flash';
    model!.dispatchEvent(new Event('change'));
    expect(callbacks.onChangeModel).toHaveBeenCalledWith('gemini-2.0-flash');
    root.querySelector<HTMLButtonElement>('#pilot-run')?.click();
    expect(callbacks.onRun).toHaveBeenCalled();
  });

  test('対象項目チェックリスト: 選択・section 全選択/全解除・折りたたみのコールバック配線（issue #80）', () => {
    const fields = [
      makeField({ fieldId: 'f-1', section: 'methods', fieldLabel: '対象年齢', fieldName: 'age' }),
      makeField({ fieldId: 'f-2', section: 'results', fieldLabel: '死亡率', fieldName: 'mortality' }),
    ];
    const { root, callbacks } = render(makeState({ fields }));
    expect(root.querySelector('#pilot-fields')).not.toBeNull();

    const checkbox = root.querySelector<HTMLInputElement>('.pilot__field-checkbox');
    checkbox!.checked = false;
    checkbox!.dispatchEvent(new Event('change'));
    expect(callbacks.onToggleField).toHaveBeenCalledWith('f-1', false);

    root.querySelector<HTMLButtonElement>('.pilot__field-section-toggle')?.click();
    expect(callbacks.onToggleFieldSection).toHaveBeenCalledWith(['f-1'], false);

    root.querySelector<HTMLButtonElement>('.pilot__field-collapse')?.click();
    expect(callbacks.onToggleFieldSectionCollapse).toHaveBeenCalledWith('methods');
  });

  test('対象項目チェックリスト: スキーマ未読込・空のときは出さない', () => {
    for (const fields of [null, [] as SchemaField[]]) {
      const { root } = render(makeState({ fields }));
      expect(root.querySelector('#pilot-fields')).toBeNull();
    }
  });

  test('選択 0 件は実行ボタンを disabled にする', () => {
    const { root } = render(makeState({ pilot: { selectedFieldIds: [] } }));
    expect(root.querySelector<HTMLButtonElement>('#pilot-run')?.disabled).toBe(true);
    expect(root.querySelector('#pilot-field-error')).not.toBeNull();
  });

  test('コスト概算: 対象項目 0 件は案内文（issue #80）', () => {
    const { root } = render(makeState({ pilot: { selectedFieldIds: [] } }));
    expect(root.querySelector('#pilot-estimate')?.textContent).toBe(
      'コスト概算: 対象項目を選択すると表示されます',
    );
  });

  test('コスト概算: 未選択・スキーマ未読込では案内文', () => {
    const noSelection = render(makeState({ pilot: { selectedStudyIds: [] } }));
    expect(noSelection.root.querySelector('#pilot-estimate')?.textContent).toContain(
      '対象 study を選択すると表示されます',
    );
    const noFields = render(makeState({ fields: null }));
    expect(noFields.root.querySelector('#pilot-estimate')?.textContent).toContain(
      '対象 study を選択すると表示されます',
    );
    const emptyFields = render(makeState({ fields: [] }));
    expect(emptyFields.root.querySelector('#pilot-estimate')?.textContent).toContain(
      '対象 study を選択すると表示されます',
    );
  });

  test('コスト概算: 単価表にないモデルは「概算不可」+ トークン数を表示', () => {
    const { root } = render(makeState());
    const estimate = root.querySelector('#pilot-estimate');
    expect(estimate?.textContent).toContain('概算不可（単価表にないモデル）');
    expect(estimate?.textContent).toContain('1 バッチ');
    expect(estimate?.textContent).toContain('プロトコル本文ぶんは概算に含まれません');
  });

  test('コスト概算: 単価表にあるモデルは金額、warnings も表示', () => {
    const { root } = render(
      makeState({
        documents: [
          makeDocument({ documentId: 'doc-1', studyId: 'study-1' }),
          makeDocument({ documentId: 'doc-2', studyId: 'study-2', textStatus: 'no_text_layer' }),
        ],
        pilot: { selectedStudyIds: ['study-1', 'study-2'], model: 'gemini-2.5-pro' },
      }),
    );
    const estimate = root.querySelector('#pilot-estimate');
    expect(estimate?.textContent).toMatch(/コスト概算: \$\d/);
    expect(estimate?.textContent).toContain('注意:');
  });

  test('コスト概算: モデル未入力は unknown 扱いで計算する', () => {
    const { root } = render(makeState({ pilot: { model: '' } }));
    expect(root.querySelector('#pilot-estimate')?.textContent).toContain('概算不可');
  });

  test('コスト概算: モデル未選択 + テキスト層なし文献選択時は unknown 警告を出さない（レビュー指摘）', () => {
    const { root } = render(
      makeState({
        documents: [
          makeDocument({ documentId: 'doc-scan', studyId: 'study-1', textStatus: 'no_text_layer' }),
        ],
        pilot: { selectedStudyIds: ['study-1'], model: '' },
      }),
    );
    const estimate = root.querySelector('#pilot-estimate');
    // ダミーのモデル名 'unknown' を「画像対応が不明なモデルが選ばれている」と誤検出しない
    expect(estimate?.textContent).not.toContain('画像入力に対応しているか分かっていません');
    // pdf_native（画像入力）自体の warning は引き続き出る
    expect(estimate?.textContent).toContain('注意:');
  });

  test('コスト概算: planRun の失敗は文言に落とす（Error / 非 Error）', () => {
    planRunMock.mockImplementationOnce(() => {
      throw new Error('壊れた入力');
    });
    const first = render(makeState());
    expect(first.root.querySelector('#pilot-estimate')?.textContent).toContain(
      'コスト概算を計算できません: 壊れた入力',
    );
    planRunMock.mockImplementationOnce(() => {
      throw '文字列エラー';
    });
    const second = render(makeState());
    expect(second.root.querySelector('#pilot-estimate')?.textContent).toContain('文字列エラー');
  });

  test('実行エラーがあれば alert 文言を出す', () => {
    const { root } = render(makeState({ pilot: { runError: 'API キー未設定' } }));
    expect(root.querySelector('#pilot-run-error')?.textContent).toBe('API キー未設定');
  });
});

describe('実行中', () => {
  test('progress 未着は準備中、着信後はバッチ進捗（section あり / なし）', () => {
    const preparing = render(makeState({ pilot: { running: true, progress: null } }));
    expect(preparing.root.querySelector('.pilot__progress-text')?.textContent).toBe('実行準備中…');
    expect(preparing.root.querySelector('#pilot-run')).toBeNull(); // setup は出さない

    const noSection = render(
      makeState({
        pilot: {
          running: true,
          progress: { totalBatches: 4, completedBatches: 1, studyId: 'study-1', section: null, failure: null },
        },
      }),
    );
    // % を併記し、study は study_label で表示する（v0.10）
    expect(noSection.root.querySelector('.pilot__progress-text')?.textContent).toBe(
      '1 / 4 バッチ完了（25% / 直近: 試験-study-1）',
    );
    const bar = noSection.root.querySelector<HTMLProgressElement>('#pilot-progress');
    expect(bar?.max).toBe(4);
    expect(bar?.value).toBe(1);

    const withSection = render(
      makeState({
        pilot: {
          running: true,
          progress: {
            totalBatches: 4,
            completedBatches: 2,
            studyId: 'study-1',
            section: 'methods',
            failure: null,
          },
        },
      }),
    );
    expect(withSection.root.querySelector('.pilot__progress-text')?.textContent).toContain(
      '試験-study-1 / methods',
    );

    // Studies 未読込（null）+ 未知 study は id 表示 / 総バッチ数 0 は 0% 表示
    const unknownStudy = render(
      makeState({
        studies: null,
        pilot: {
          running: true,
          progress: { totalBatches: 0, completedBatches: 0, studyId: 'study-x', section: null, failure: null },
        },
      }),
    );
    expect(unknownStudy.root.querySelector('.pilot__progress-text')?.textContent).toBe(
      '0 / 0 バッチ完了（0% / 直近: study-x）',
    );
  });
});

describe('完了（サマリ + 埋め込み検証）', () => {
  function makeVerification(): VerificationData {
    return { document: makeDocument(), quoteSetRows: [] } as unknown as VerificationData;
  }

  test('done は完了文言 + 再パイロット導線', () => {
    const { root } = render(makeState({ pilot: { run: makeRun() } }));
    expect(root.querySelector('#pilot-run-done')).not.toBeNull();
    expect(root.querySelector('#pilot-revise-schema')?.getAttribute('href')).toBe('#/schema');
  });

  test('partial_failure は失敗の内訳（破棄件数あり / なし）', () => {
    const failures = [
      {
        studyId: 'study-1',
        section: 'results',
        reason: 'api_error' as const,
        detail: '500',
        failureKind: null,
      },
      {
        studyId: 'study-1',
        section: null,
        reason: 'format_error' as const,
        detail: 'JSON',
        failureKind: null,
      },
    ];
    const withRejected = render(
      makeState({
        pilot: {
          run: makeRun({ status: 'partial_failure' }),
          batchFailures: failures,
          rejectedCount: 2,
        },
      }),
    );
    const items = withRejected.root.querySelectorAll('#pilot-partial-failure li');
    expect(items).toHaveLength(3);
    expect(items[0]?.textContent).toBe('試験-study-1 / results: api_error（500）');
    expect(items[1]?.textContent).toBe('試験-study-1: format_error（JSON）');
    expect(items[2]?.textContent).toBe('応答要素の破棄: 2 件');

    const noRejected = render(
      makeState({
        pilot: { run: makeRun({ status: 'partial_failure' }), batchFailures: failures },
      }),
    );
    expect(noRejected.root.querySelectorAll('#pilot-partial-failure li')).toHaveLength(2);
  });

  test('検証研究セレクタ: run.studyIds から studies を引いて study_label で列挙・切替', () => {
    const { root, callbacks } = render(
      makeState({
        documents: [
          makeDocument(),
          makeDocument({ documentId: 'doc-9', studyId: 'study-9', filename: 'jones2021.pdf' }),
        ],
        pilot: {
          run: makeRun({ studyIds: ['study-1', 'study-9'] }),
          verifyStudyId: 'study-1',
        },
      }),
    );
    const select = root.querySelector<HTMLSelectElement>('#pilot-verify-study');
    const options = select?.querySelectorAll('option');
    // option text = study_label（Studies 由来）、value = study_id（v0.10 フェーズ 3）
    expect(options?.[0]?.textContent).toBe('試験-study-1');
    expect(options?.[1]?.textContent).toBe('試験-study-9');
    expect(select?.value).toBe('study-1');
    select!.value = 'study-9';
    select!.dispatchEvent(new Event('change'));
    expect(callbacks.onSelectVerifyStudy).toHaveBeenCalledWith('study-9');
  });

  test('研究一覧が null ならセレクタは空（option なし）。verifyStudyId 未設定でも安全', () => {
    const { root } = render(
      makeState({
        documents: null,
        studies: null,
        pilot: { run: makeRun(), verifyStudyId: null },
      }),
    );
    expect(root.querySelector('#pilot-verify-study')).not.toBeNull();
    expect(root.querySelector('#pilot-verify-study option')).toBeNull();
  });

  test('オフラインキュー件数のチップ', () => {
    const { root } = render(
      makeState({ pilot: { run: makeRun(), queuedDecisions: 3 } }),
    );
    expect(root.querySelector('#pilot-queued')?.textContent).toBe('オフライン: 3 件キュー中');
    const none = render(makeState({ pilot: { run: makeRun(), queuedDecisions: 0 } }));
    expect(none.root.querySelector('#pilot-queued')).toBeNull();
  });

  test('検証データの読み込み中・失敗（再試行）・成功（パネル埋め込み）', () => {
    const loading = render(makeState({ pilot: { run: makeRun(), verifyLoading: true } }));
    expect(loading.root.querySelector('#pilot-verify-loading')).not.toBeNull();

    const failed = render(
      makeState({ pilot: { run: makeRun(), verifyError: '読み込み失敗' } }),
    );
    expect(failed.root.querySelector('#pilot-verify-error')?.textContent).toContain('読み込み失敗');
    failed.root.querySelector<HTMLButtonElement>('#pilot-verify-retry')?.click();
    expect(failed.callbacks.onRetryVerifyLoad).toHaveBeenCalled();

    const verification = makeVerification();
    const ok = render(
      makeState({ pilot: { run: makeRun(), verification, layoutMode: 'list' } }),
    );
    expect(ok.root.querySelector('.verify')).not.toBeNull();
    const options = renderPanelMock.mock.calls[0]?.[0];
    expect(options?.data).toBe(verification);
    // レイアウトモードは pilot スライスから渡り、トグルは ctx.pilot.onChangeLayoutMode へ委譲される（issue #38）
    expect(options?.layoutMode).toBe('list');
    options?.onLayoutModeChange?.('focus');
    expect(ok.callbacks.onChangeLayoutMode).toHaveBeenCalledWith('focus');
    // ペインサイズ調整（issue #193）は pilot スライスから渡り、確定は ctx.pilot.onChangePaneLayout へ委譲される
    expect(options?.paneLayout).toEqual({ formPaneHeight: null, pdfPaneRatio: null });
    const paneLayout = { formPaneHeight: 900, pdfPaneRatio: 0.6 };
    options?.onPaneLayoutChange?.(paneLayout);
    expect(ok.callbacks.onChangePaneLayout).toHaveBeenCalledWith(paneLayout);
    // onDecision は ctx.pilot.onDecision へ委譲される
    const decision = { fieldId: 'f-1' } as never;
    options?.onDecision(decision);
    expect(ok.callbacks.onDecision).toHaveBeenCalledWith(decision);
    const declarations = [{ fieldId: '__entity_instance__' }] as never;
    options?.onInstanceDeclare?.(declarations);
    expect(ok.callbacks.onInstanceDeclare).toHaveBeenCalledWith(declarations);
  });

  test('保存の競合検出バナー（issue #64）: conflictMessage 非 null で表示し、再読み込みが onReloadVerification へ委譲される', () => {
    const verification = makeVerification();
    const { root, callbacks } = render(
      makeState({
        pilot: {
          run: makeRun(),
          verification,
          conflictMessage: '読み込み後に別の場所で更新されています。再読み込みしてから判定し直してください',
        },
      }),
    );
    const banner = root.querySelector('#verify-conflict-warning');
    expect(banner?.getAttribute('role')).toBe('alert');
    expect(banner?.textContent).toContain('読み込み後に別の場所で更新されています');
    (root.querySelector('#verify-conflict-reload') as HTMLButtonElement).click();
    expect(callbacks.onReloadVerification).toHaveBeenCalledTimes(1);
    // issue #248 案 C: バナー表示中はパネルへ readOnly: true が渡る
    const options = renderPanelMock.mock.calls[0]?.[0];
    expect(options?.readOnly).toBe(true);
  });

  test('conflictMessage が null ならバナーを表示せず、パネルへ readOnly: false が渡る', () => {
    const verification = makeVerification();
    const { root } = render(makeState({ pilot: { run: makeRun(), verification } }));
    expect(root.querySelector('#verify-conflict-warning')).toBeNull();
    const options = renderPanelMock.mock.calls[0]?.[0];
    expect(options?.readOnly).toBe(false);
  });

  test('run が無ければサマリ・検証セクションは出さない', () => {
    const { root } = render(makeState());
    expect(root.querySelector('.pilot__summary')).toBeNull();
    expect(root.querySelector('.pilot__verify')).toBeNull();
  });

  test('partial_failure で内訳が空（履歴読込）なら案内文を 1 行出す', () => {
    const { root } = render(
      makeState({
        pilot: { run: makeRun({ status: 'partial_failure' }), batchFailures: [], rejectedCount: 0 },
      }),
    );
    const items = root.querySelectorAll('#pilot-partial-failure li');
    expect(items).toHaveLength(1);
    expect(items[0]?.textContent).toContain('失敗の内訳は保存されていません');
  });
});

describe('過去のパイロット結果（履歴）', () => {
  test('履歴未読込・空のときはセクションを出さない', () => {
    expect(render(makeState()).root.querySelector('.pilot__history')).toBeNull();
    const empty = render(makeState({ pilot: { history: [] } }));
    expect(empty.root.querySelector('.pilot__history')).toBeNull();
  });

  test('読み込み中の表示', () => {
    const { root } = render(makeState({ pilot: { historyLoading: true } }));
    expect(root.querySelector('#pilot-history-loading')).not.toBeNull();
  });

  test('読み込み失敗 + 再読み込みの配線', () => {
    const { root, callbacks } = render(makeState({ pilot: { historyError: '403' } }));
    expect(root.querySelector('#pilot-history-error')?.textContent).toContain('403');
    root.querySelector<HTMLButtonElement>('#pilot-history-reload')?.click();
    expect(callbacks.onReloadHistory).toHaveBeenCalled();
  });

  test('履歴一覧: 日時 / モデル / 試験数 / status ラベル + 選択の配線', () => {
    const { root, callbacks } = render(
      makeState({
        pilot: {
          history: [
            makeRun({
              runId: 'run-2',
              requestedModel: 'gemini-2.5-pro',
              studyIds: ['d1', 'd2'],
              finishedAt: 't-b',
              status: 'partial_failure',
            }),
            makeRun({ runId: 'run-1', finishedAt: null, startedAt: 't-a', status: 'done' }),
          ],
        },
      }),
    );
    const items = root.querySelectorAll('#pilot-history li');
    expect(items).toHaveLength(2);
    expect(items[0]?.querySelector('.pilot__history-when')?.textContent).toBe('t-b');
    expect(items[0]?.querySelector('.pilot__history-model')?.textContent).toBe('gemini-2.5-pro');
    expect(items[0]?.querySelector('.pilot__history-docs')?.textContent).toBe('2 試験');
    expect(items[0]?.querySelector('.pilot__history-status')?.textContent).toBe('一部失敗');
    // finished_at が無ければ started_at にフォールバック
    expect(items[1]?.querySelector('.pilot__history-when')?.textContent).toBe('t-a');
    expect(items[1]?.querySelector('.pilot__history-status')?.textContent).toBe('完了');

    root.querySelectorAll<HTMLButtonElement>('.pilot__history-open')[0]?.click();
    expect(callbacks.onSelectRun).toHaveBeenCalledWith('run-2');
  });

  test('日時が全く無い run は「(日時不明)」、未知 status はそのまま出す', () => {
    const { root } = render(
      makeState({
        pilot: {
          history: [makeRun({ startedAt: null, finishedAt: null, status: 'running' })],
        },
      }),
    );
    expect(root.querySelector('.pilot__history-when')?.textContent).toBe('(日時不明)');
    expect(root.querySelector('.pilot__history-status')?.textContent).toBe('running');
  });

  test('表示中の run は無効化 + 「表示中」+ aria-current', () => {
    const current = makeRun({ runId: 'run-1' });
    const { root } = render(makeState({ pilot: { history: [current], run: current } }));
    const item = root.querySelector('#pilot-history li');
    expect(item?.getAttribute('aria-current')).toBe('true');
    expect(item?.querySelector<HTMLButtonElement>('.pilot__history-open')?.disabled).toBe(true);
    expect(item?.querySelector('.pilot__history-current')?.textContent).toBe('表示中');
  });

  test('読み込み中は全項目を無効化し、対象行に「読み込み中…」を出す', () => {
    const { root } = render(
      makeState({
        pilot: {
          history: [makeRun({ runId: 'run-1' }), makeRun({ runId: 'run-2' })],
          loadingRunId: 'run-1',
        },
      }),
    );
    const buttons = root.querySelectorAll<HTMLButtonElement>('.pilot__history-open');
    expect(buttons[0]?.disabled).toBe(true);
    expect(buttons[1]?.disabled).toBe(true);
    expect(root.querySelector('.pilot__history-note')?.textContent).toBe('読み込み中…');
  });

  test('新規実行フォームは「新規パイロット」見出しで出す', () => {
    const { root } = render(makeState({ pilot: { history: [makeRun()] } }));
    const headings = Array.from(root.querySelectorAll('h3')).map((h) => h.textContent);
    expect(headings).toContain('過去のパイロット結果');
    expect(headings).toContain('新規パイロット');
    expect(root.querySelector('.pilot__setup')).not.toBeNull();
  });
});

describe('renderPilotView（表示言語 en。issue #93）', () => {
  afterEach(() => {
    setUiLanguage('ja');
  });

  test('見出し・実行ボタン・空状態が en で描画される', () => {
    setUiLanguage('en');
    const { root } = render(makeState());
    expect(root.querySelector('h2')?.textContent).toBe('Pilot extraction');
    expect(root.querySelector('#pilot-run')?.textContent).toBe('Run pilot extraction');

    const empty = render(makeState({ documents: [] }));
    expect(empty.root.querySelector('#pilot-documents-empty')?.textContent).toBe(
      'No studies yet. Import documents first on the Documents screen.',
    );
  });
});

test('履歴の使用済みと改訂使用 study をバッジで表示する', () => {
  const state = makeState({
    pilot: {
      run: makeRun({ runId: 'new', startedAt: 't3' }),
      history: [makeRun({ startedAt: 't1' })],
    },
  });
  state.schema.versions = [
    {
      schemaVersion: 2,
      parentVersion: 1,
      protocolVersion: 1,
      createdByType: 'pilot_revision',
      createdAt: 't2',
      createdBy: 'me',
      note: null,
    },
  ];
  const { root } = render(state);
  expect(root.querySelector('.pilot__study-used')?.textContent).toBe('過去のパイロットで使用');
  expect(root.querySelector('.pilot__study-revision-used')?.textContent).toBe('改訂に使った論文');
});


test('保存バッジは 0 件で隠れ、再描画時の未決着件数を表示する', async () => {
  const draw = () => render(makeState({ pilot: { run: makeRun() } })).root;
  expect(draw().querySelector<HTMLElement>('#pilot-saving')!.hidden).toBe(true);
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  const write = withSpreadsheetWriteLock('badge-test', () => promise);
  try {
    const badge = draw().querySelector<HTMLElement>('#pilot-saving')!;
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe('保存中（1 件）');
    expect(badge.getAttribute('role')).toBe('status');
  } finally {
    resolve();
    await write;
  }
  expect(draw().querySelector<HTMLElement>('#pilot-saving')!.hidden).toBe(true);
});
