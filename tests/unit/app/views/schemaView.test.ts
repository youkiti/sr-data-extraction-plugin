// #/schema view の描画テスト（ui-states.md §3 の各状態）。
// render は純粋関数のため、状態を組み立てて DOM を検証する
import { captureFocusState, restoreFocusState } from '../../../../src/app/ui/preserveFocus';
import { focusSchemaField, focusSchemaOutcomes, renderSchemaView } from '../../../../src/app/views/schemaView';
import type { Decision } from '../../../../src/domain/decision';
import { DTA_ARM_FIELD_REPLACEMENTS } from '../../../../src/features/schema/dtaArmFieldCheck';
import { updateEditorRow } from '../../../../src/app/services/schemaService';
import { createStore } from '../../../../src/app/store';

test.each(['integer', 'float', 'text', 'enum', 'boolean', 'date'] as const)('計算許可は数値型だけに表示し、既定 OFF と明示した ON を保持する: %s', (dataType) => {
  const { ctx, callbacks } = makeCtx();
  for (const allowDerivation of [undefined, true, false]) {
    const row = makeEditorRow({ dataType, allowDerivation });
    const root = renderSchemaView(makeState({ versions: [], editorRows: [row] }), ctx);
    const checkbox = root.querySelector<HTMLInputElement>('.schema__allow-derivation');
    if (dataType !== 'integer' && dataType !== 'float') {
      expect(checkbox).toBeNull();
      continue;
    }
    expect(checkbox!.checked).toBe(allowDerivation === true);
    checkbox!.checked = !checkbox!.checked;
    checkbox!.dispatchEvent(new Event('change'));
    expect(callbacks.onEditRow).toHaveBeenLastCalledWith(0, { allowDerivation: allowDerivation !== true });
    expect(checkbox!.parentElement!.textContent).toContain('本文の数値から計算してよい');
  }
});

test('計算許可を OFF にしたまま型を変えて戻せる', () => {
  const store = createStore(makeState({ versions: [], editorRows: [makeEditorRow({ dataType: 'integer', allowDerivation: false })] }));
  const { ctx, callbacks } = makeCtx();
  callbacks.onEditRow.mockImplementation((index, patch) => updateEditorRow(store, index, patch));
  updateEditorRow(store, 0, { dataType: 'text' });
  expect(renderSchemaView(store.getState(), ctx).querySelector('.schema__allow-derivation')).toBeNull();
  updateEditorRow(store, 0, { dataType: 'float' });
  expect(renderSchemaView(store.getState(), ctx).querySelector<HTMLInputElement>('.schema__allow-derivation')!.checked).toBe(false);
});

test.each(['ja', 'en'] as const)('DTA の警告から編集中のラベルと指示文だけを書き換える（%s）', (language) => {
  setUiLanguage(language);
  const rows = [
    makeEditorRow({ fieldName: 'tp', entityLevel: 'outcome_result', dataType: 'integer' }),
    makeEditorRow({ fieldName: 'arm_name', fieldLabel: '治療群名', entityLevel: 'outcome_result' }),
    makeEditorRow({ fieldName: 'arm_sample_size', fieldLabel: '群別解析対象者数', entityLevel: 'outcome_result', dataType: 'integer' }),
  ];
  const store = createStore(makeState({ versions: [], editorRows: rows }));
  const { ctx, callbacks } = makeCtx();
  callbacks.onEditRow.mockImplementation((index, patch) => updateEditorRow(store, index, patch));
  let view = renderSchemaView(store.getState(), ctx);
  expect(view.querySelector('#schema-dta-arm-warning')).not.toBeNull();
  expect(view.querySelectorAll('[data-dta-arm-row]')).toHaveLength(2);
  for (const [index, kind] of [[1, 'name'], [2, 'size']] as const) {
    view.querySelector<HTMLButtonElement>(`[data-dta-arm-row="${index}"]`)!.click();
    expect(store.getState().schema.editorRows![index]).toEqual({
      ...rows[index],
      fieldLabel: t(DTA_ARM_FIELD_REPLACEMENTS[kind].labelKey),
      extractionInstruction: kind === 'name'
        ? 'Extract the treatment group(s) whose participants contribute to this accuracy estimate, as reported (e.g., escitalopram, rTMS 10 Hz). If the estimate pools several arms, list each arm name separated by "; " (keep a combination arm such as "escitalopram + bupropion" as one name) and do not split the estimate by arm.'
        : DTA_ARM_FIELD_REPLACEMENTS.size.extractionInstruction,
    });
    view = renderSchemaView(store.getState(), ctx);
    expect(view.querySelector(`[data-dta-arm-row="${index}"]`)).toBeNull();
  }
  expect(store.getState().schema.editorOrigin).toBe('user_edit');
  expect(store.getState().schema.versions).toEqual([]);
  expect(view.querySelector('#schema-dta-arm-warning')).toBeNull();
  setUiLanguage('ja');
});

test('DTA の確定済み表示は対象項目と改訂案内を表示し、書き換えボタンを出さない', () => {
  const { ctx } = makeCtx();
  const view = renderSchemaView(makeState({
    versions: [makeVersion(1)],
    currentFields: [
      makeField({ fieldName: 'quadas3_bias', dataType: 'enum', multiSelect: { exclusiveValues: ['NA'], freeTextValues: ['Other'] } }),
      makeField({ fieldName: 'arm_name', fieldLabel: '治療群名', entityLevel: 'outcome_result', dataType: 'text' }),
      makeField({ fieldName: 'arm_sample_size', fieldLabel: '群別解析対象者数', entityLevel: 'outcome_result', dataType: 'integer' }),
    ],
  }), ctx);
  const warning = view.querySelector('#schema-dta-arm-warning')!;
  expect(Array.from(warning.querySelectorAll('li'), (item) => item.textContent?.trim())).toEqual([
    '治療群名 (arm_name)',
    '群別解析対象者数 (arm_sample_size)',
  ]);
  expect(warning.textContent).toContain('新しい版を作ってから書き換えられます。');
  expect(warning.querySelector('button')).toBeNull();
});

test('編集表だけにスクロール用の包みを付け、抽出指示の後続要素は欄の包みの外に置く', () => {
  const { ctx } = makeCtx();
  const editor = renderSchemaView(makeState({ versions: [], editorRows: [makeEditorRow()] }), ctx);
  const table = editor.querySelector('#schema-editor-table')!;
  expect(table.parentElement?.classList.contains('schema__table-wrap--editor')).toBe(true);
  expect(table.parentElement?.classList.contains('schema__table-wrap')).toBe(true);
  expect(table.parentElement?.getAttribute('data-preserve-scroll')).toBe('schema-editor');
  const instruction = table.querySelector<HTMLTextAreaElement>('.schema__cell-instruction')!;
  expect(instruction.parentElement?.className).toBe('schema__instruction-box');
  expect(instruction.rows).toBe(2);
  expect(instruction.parentElement?.children).toHaveLength(1);
  expect(instruction.parentElement?.nextElementSibling?.querySelector('.schema__suggest-enum')).not.toBeNull();
  expect(instruction.closest('td')?.querySelector('.schema__multi-quote')?.parentElement?.parentElement)
    .toBe(instruction.parentElement?.parentElement);

  const current = renderSchemaView(makeState({ versions: [makeVersion(1)], currentFields: [makeField()] }), ctx);
  const currentWrap = current.querySelector('#schema-current-table')!.parentElement!;
  expect(currentWrap.classList.contains('schema__table-wrap')).toBe(true);
  expect(currentWrap.classList.contains('schema__table-wrap--editor')).toBe(false);
  expect(currentWrap.hasAttribute('data-preserve-scroll')).toBe(false);
});

test.each([
  ['anthropic', true, false],
  ['gemini', false, true],
  [null, false, true],
  ['openai_compatible', false, false],
] as const)('接続方式 %s の候補・警告・実行可否', (provider, mismatch, hasGemini) => {
  const state = makeState({ versions: [], model: 'gemini-3.8-flash' }, { documents: [makeDocument()] });
  state.llmProviderOverride = provider;
  state.fetchedModelIds = { anthropic: ['custom-model'], gemini: ['custom-model'] };
  const { ctx } = makeCtx();
  const root = renderSchemaView(state, ctx);
  expect(root.querySelector('#schema-model-mismatch') !== null).toBe(mismatch);
  expect(root.querySelector<HTMLButtonElement>('#schema-draft-run')?.disabled).toBe(mismatch);
  expect(root.querySelector('#schema-model-listbox [role="option"][data-value="gemini-3.8-flash"]') !== null).toBe(hasGemini);
  expect(root.querySelector('#schema-model-listbox [role="option"][data-value="custom-model"]') !== null)
    .toBe(provider === 'anthropic' || provider === 'gemini');
  if (mismatch) {
    expect(root.querySelector('#schema-model-mismatch')?.textContent).toContain('モデルを選び直してください');
  }
});
import { emptyPilotMatrix } from '../../../../src/app/services/pilotMatrixService';
import { makeEvidence as matrixEvidence, makeDecision as matrixDecision, makeRun as matrixRun } from '../../features/verification/pilotMatrixFixtures';
import type { SchemaViewCallbacks, ViewContext } from '../../../../src/app/views/types';
import { createInitialState, type AppState } from '../../../../src/app/store';
import type { DocumentRecord } from '../../../../src/domain/document';

test('項目編集欄の参考情報とクエリ先フォーカス', () => {
  const field = makeField({ fieldId: 'f-1' });
  const state = makeState({ versions: [], editorRows: [makeEditorRow({ fieldId: field.fieldId })], pilotFieldId: 'f-1' });
  state.pilot = { ...state.pilot, run: matrixRun(), runFields: [field], evidence: [matrixEvidence()],
    matrix: { ...emptyPilotMatrix(), runId: 'run-1', decisions: [matrixDecision({ action: 'edit', value: '99', note: '表 2' })] } };
  const { ctx } = makeCtx();
  document.body.replaceChildren(renderSchemaView(state, ctx));
  expect(document.querySelector('.schema__pilot-misses')?.textContent).toContain('120 → 99 (表 2)');
  const target = document.querySelector<HTMLTextAreaElement>('[data-schema-field]')!;
  target.scrollIntoView = jest.fn();
  focusSchemaField(document, 'f-1');
  expect(document.activeElement).toBe(target);
  expect(target.scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
  focusSchemaField(document, 'missing');
  state.pilot.matrix = undefined;
  document.body.replaceChildren(renderSchemaView(state, ctx));
  expect(document.querySelector('.schema__pilot-misses')).toBeNull();
  focusSchemaField(document, 'f-1');
  document.body.replaceChildren();
});
import type { Protocol } from '../../../../src/domain/protocol';
import type { SchemaField } from '../../../../src/domain/schemaField';
import type { SchemaVersion } from '../../../../src/domain/schemaVersion';
import type { PresetDialogState } from '../../../../src/features/schema/presets/prespecDialog';
import {
  createRobPrespecDialogState,
  type RobPrespecDialogState,
} from '../../../../src/features/schema/presets/robPrespec';
import {
  createRobinsIPrespecDialogState,
  type RobinsIPrespecDialogState,
} from '../../../../src/features/schema/presets/robinsIPrespec';
import { createQuadas3PrespecDialogState } from '../../../../src/features/schema/presets/quadas3Prespec';
import { createQuipsPrespecDialogState } from '../../../../src/features/schema/presets/quipsPrespec';
import { setUiLanguage, t } from '../../../../src/lib/i18n';
import type { SchemaEditorRow } from '../../../../src/features/schema/types';
import {
  buildImportDiff,
  buildRedraftDiff,
  buildRevertDiff,
  defaultRedraftSelection,
  defaultRevertSelection,
} from '../../../../src/features/schema/redraftDiff';

function makeCtx(): { ctx: ViewContext; callbacks: jest.Mocked<SchemaViewCallbacks> } {
  const callbacks = {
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
    onEditOutcomeMigration: jest.fn(),
    onConfirmOutcomeMigration: jest.fn(),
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
      schema: callbacks,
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

function makeState(
  patch: Partial<AppState['schema']> = {},
  options: {
    withProject?: boolean;
    documents?: DocumentRecord[] | null;
    protocolRecords?: Protocol[] | null;
  } = {},
): AppState {
  const state = createInitialState();
  if (options.withProject !== false) {
    state.currentProject = {
      projectId: 'p1',
      spreadsheetId: 's1',
      driveFolderId: 'f1',
      name: 'テスト SR',
    };
  }
  if (options.documents !== undefined) {
    state.documents = { ...state.documents, records: options.documents };
  }
  if (options.protocolRecords !== undefined) {
    state.protocol = { ...state.protocol, records: options.protocolRecords };
  }
  state.schema = { ...state.schema, ...patch };
  return state;
}

function makeProtocol(overrides: Partial<Protocol> = {}): Protocol {
  return {
    version: 1,
    frameworkType: 'pico',
    researchQuestion: 'RQ',
    inclusionCriteria: null,
    exclusionCriteria: null,
    studyDesign: null,
    blockCount: 0,
    combinationExpression: '',
    sourceType: 'manual',
    sourceFilename: null,
    rawTextRef: null,
    rawTextPreview: null,
    rawTextInline: 'text',
    createdAt: '2026-07-01T00:00:00Z',
    createdBy: 'tester@example.com',
    ...overrides,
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
    textRef: 'https://drive.google.com/file/d/txt-1/view',
    textStatus: 'ok',
    pageCount: 2,
    charCount: 4000,
    importedAt: '2026-07-01T00:00:00Z',
    importedBy: 'tester@example.com',
    note: null,
    excluded: false,
    exclusionReason: null,
    exclusionNote: null,
    excludedAt: null,
    ...overrides,
  };
}

function makeEditorRow(overrides: Partial<SchemaEditorRow> = {}): SchemaEditorRow {
  return {
    maxQuotes: null,
    multiSelect: false,
    exclusiveValues: null,
    freeTextValues: null,
    fieldId: null,
    section: 'methods',
    fieldName: 'study_design',
    fieldLabel: '研究デザイン',
    entityLevel: 'study',
    dataType: 'text',
    unit: null,
    allowedValues: null,
    required: true,
    extractionInstruction: 'Report the design.',
    example: null,
    aiGenerated: true,
    note: null,
    ...overrides,
  };
}

function makeVersion(schemaVersion: number, overrides: Partial<SchemaVersion> = {}): SchemaVersion {
  return {
    schemaVersion,
    parentVersion: null,
    protocolVersion: 1,
    createdByType: 'ai_draft',
    createdAt: `2026-07-0${schemaVersion}T00:00:00Z`,
    createdBy: 'tester@example.com',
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
    section: 'methods',
    fieldName: 'study_design',
    fieldLabel: '研究デザイン',
    entityLevel: 'study',
    dataType: 'text',
    unit: null,
    allowedValues: null,
    required: true,
    extractionInstruction: 'Report the design.',
    example: null,
    aiGenerated: true,
    note: null,
    ...overrides,
  };
}

describe('renderSchemaView', () => {

  test('画面の該当節へのヘルプリンクを表示する', () => {
    const { ctx } = makeCtx();
    const view = renderSchemaView(makeState(), ctx);
    expect(view.querySelector('[data-help="schema"]')).not.toBeNull();
  });
  test('プロジェクト未選択: 見出しと案内のみ', () => {
    const { ctx } = makeCtx();
    const view = renderSchemaView(makeState({}, { withProject: false }), ctx);
    expect(view.querySelector('h2')?.textContent).toBe('表のデザイン');
    expect(view.querySelector('#schema-no-project')).not.toBeNull();
    expect(view.querySelector('#schema-draft-form')).toBeNull();
    // 見出し直下の説明文はプロジェクト未選択時も常時表示（issue #31）
    expect(view.querySelector('.heading-with-help:has(> h2) + .view__lead')?.textContent).toContain(
      'これを設計する工程を表のデザインと呼んでいます。',
    );
  });

  test('読み込み中（versions = null / loading）: ローディング表示', () => {
    const { ctx } = makeCtx();
    expect(renderSchemaView(makeState(), ctx).querySelector('#schema-loading')).not.toBeNull();
    expect(
      renderSchemaView(makeState({ versions: [], loading: true }), ctx).querySelector(
        '#schema-loading',
      ),
    ).not.toBeNull();
  });

  test('読み込み失敗: エラー文言 + 再読み込み', () => {
    const { ctx, callbacks } = makeCtx();
    const view = renderSchemaView(makeState({ loadError: '403' }), ctx);
    expect(view.querySelector('#schema-load-error')?.textContent).toContain('403');
    (view.querySelector('#schema-reload') as HTMLButtonElement).click();
    expect(callbacks.onReload).toHaveBeenCalledTimes(1);
  });

  describe('ドラフト前（versions = []）', () => {
    test('文献一覧の読み込み中 / 空を案内する', () => {
      const { ctx } = makeCtx();
      const loading = renderSchemaView(makeState({ versions: [] }, { documents: null }), ctx);
      expect(loading.querySelector('#schema-documents-loading')).not.toBeNull();

      const empty = renderSchemaView(makeState({ versions: [] }, { documents: [] }), ctx);
      expect(empty.querySelector('#schema-documents-empty')?.textContent).toContain(
        'まだ文献がありません',
      );
    });

    test('サンプル論文セレクタ: 選択状態・テキスト層なしの無効化・切替コールバック', () => {
      const { ctx, callbacks } = makeCtx();
      const docs = [
        makeDocument(),
        makeDocument({ documentId: 'doc-2', studyId: 'study-2', textRef: null }),
      ];
      const view = renderSchemaView(
        makeState({ versions: [], selectedDocumentIds: ['doc-1'] }, { documents: docs }),
        ctx,
      );
      expect(view.querySelector('.schema__samples legend')?.textContent).toContain('1 / 3 本選択中');
      const checkboxes = view.querySelectorAll<HTMLInputElement>(
        '#schema-sample-list input[type="checkbox"]',
      );
      expect(checkboxes[0]?.checked).toBe(true);
      expect(checkboxes[1]?.disabled).toBe(true);
      expect(view.textContent).toContain('テキスト層なしのため選択不可');

      checkboxes[0]!.checked = false;
      checkboxes[0]!.dispatchEvent(new Event('change'));
      expect(callbacks.onToggleSample).toHaveBeenCalledWith('doc-1', false);
    });

    test('モデル入力・実行ボタン・エラー表示が配線されている', () => {
      const { ctx, callbacks } = makeCtx();
      const view = renderSchemaView(
        makeState(
          { versions: [], model: 'gemini-test', draftError: 'API キーが未設定です' },
          { documents: [makeDocument()] },
        ),
        ctx,
      );
      // 単価表にないモデルも入力欄にそのまま復元される。
      const model = view.querySelector('#schema-model') as HTMLInputElement;
      expect(model.value).toBe('gemini-test');
      model.value = 'gemini-2.0-flash';
      model.dispatchEvent(new Event('change'));
      expect(callbacks.onChangeModel).toHaveBeenCalledWith('gemini-2.0-flash');

      expect(view.querySelector('#schema-draft-error')?.textContent).toBe('API キーが未設定です');
      (view.querySelector('#schema-draft-run') as HTMLButtonElement).click();
      expect(callbacks.onRunDraft).toHaveBeenCalledTimes(1);
    });
  });

  test('ドラフト生成中: 経過時間つきの進捗を表示する', () => {
    const { ctx } = makeCtx();
    const view = renderSchemaView(
      makeState({ versions: [], drafting: true, draftElapsedSeconds: 12 }),
      ctx,
    );
    expect(view.querySelector('#schema-draft-progress')?.textContent).toBe(
      'AI が表のデザインをドラフトしています…（12 秒経過）',
    );
  });

  describe('編集中（editorRows != null）', () => {
    test('data_type の凡例（型ごとの説明 + 例）をボタン下に表示する', () => {
      const { ctx } = makeCtx();
      const view = renderSchemaView(
        makeState({ versions: [], editorRows: [makeEditorRow()] }),
        ctx,
      );
      const help = view.querySelector('#schema-datatype-help');
      expect(help?.textContent).toContain('data_type の種類');
      expect(help?.textContent).toContain('text = 自由記述の文字列（例: プラセボ対照）');
      expect(help?.textContent).toContain('integer = 整数（例: 120）');
      expect(help?.textContent).toContain('float = 小数を含む数値（例: 12.5）');
      expect(help?.textContent).toContain('boolean = はい / いいえの 2 値（例: TRUE）');
      expect(help?.textContent).toContain('「許容値」列に | 区切りで指定');
      expect(help?.textContent).toContain('date = 日付（例: 2024-01-15）');
    });

    test('行の各セルが値を持ち、change で onEditRow に patch を渡す', () => {
      const { ctx, callbacks } = makeCtx();
      const view = renderSchemaView(
        makeState({
          versions: [],
          editorRows: [makeEditorRow({ unit: 'mg/day', example: '120' })],
        }),
        ctx,
      );
      const nameInput = view.querySelector(
        'input[aria-label="1 行目の field_name"]',
      ) as HTMLInputElement;
      expect(nameInput.value).toBe('study_design');
      nameInput.value = 'design_type';
      nameInput.dispatchEvent(new Event('change'));
      expect(callbacks.onEditRow).toHaveBeenCalledWith(0, { fieldName: 'design_type' });

      const unitInput = view.querySelector(
        'input[aria-label="1 行目の単位"]',
      ) as HTMLInputElement;
      unitInput.value = '  ';
      unitInput.dispatchEvent(new Event('change'));
      expect(callbacks.onEditRow).toHaveBeenCalledWith(0, { unit: null });

      const levelSelect = view.querySelector(
        'select[aria-label="1 行目の entity_level"]',
      ) as HTMLSelectElement;
      expect(levelSelect.value).toBe('study');
      levelSelect.value = 'arm';
      levelSelect.dispatchEvent(new Event('change'));
      expect(callbacks.onEditRow).toHaveBeenCalledWith(0, { entityLevel: 'arm' });

      const typeSelect = view.querySelector(
        'select[aria-label="1 行目の data_type"]',
      ) as HTMLSelectElement;
      typeSelect.value = 'enum';
      typeSelect.dispatchEvent(new Event('change'));
      expect(callbacks.onEditRow).toHaveBeenCalledWith(0, { dataType: 'enum', maxQuotes: null, multiSelect: false, exclusiveValues: null, freeTextValues: null });

      const requiredCheckbox = view.querySelector(
        'input[aria-label="1 行目の必須"]',
      ) as HTMLInputElement;
      expect(requiredCheckbox.checked).toBe(true);
      requiredCheckbox.checked = false;
      requiredCheckbox.dispatchEvent(new Event('change'));
      expect(callbacks.onEditRow).toHaveBeenCalledWith(0, { required: false });

      const instruction = view.querySelector(
        'textarea[aria-label="1 行目の抽出指示"]',
      ) as HTMLTextAreaElement;
      instruction.value = 'Updated.';
      instruction.dispatchEvent(new Event('change'));
      expect(callbacks.onEditRow).toHaveBeenCalledWith(0, { extractionInstruction: 'Updated.' });

      const exampleInput = view.querySelector(
        'input[aria-label="1 行目の例"]',
      ) as HTMLInputElement;
      exampleInput.value = '例';
      exampleInput.dispatchEvent(new Event('change'));
      expect(callbacks.onEditRow).toHaveBeenCalledWith(0, { example: '例' });

      const allowedInput = view.querySelector(
        'input[aria-label="1 行目の許容値"]',
      ) as HTMLInputElement;
      allowedInput.value = 'a|b';
      allowedInput.dispatchEvent(new Event('change'));
      expect(callbacks.onEditRow).toHaveBeenCalledWith(0, { allowedValues: 'a|b' });

      const sectionInput = view.querySelector(
        'input[aria-label="1 行目の section"]',
      ) as HTMLInputElement;
      sectionInput.value = 'outcomes';
      sectionInput.dispatchEvent(new Event('change'));
      expect(callbacks.onEditRow).toHaveBeenCalledWith(0, { section: 'outcomes' });

      const labelInput = view.querySelector(
        'input[aria-label="1 行目の field_label"]',
      ) as HTMLInputElement;
      labelInput.value = '表示名';
      labelInput.dispatchEvent(new Event('change'));
      expect(callbacks.onEditRow).toHaveBeenCalledWith(0, { fieldLabel: '表示名' });
    });

    test('行削除・行追加・プリセット挿入・キャンセルが配線されている', () => {
      const { ctx, callbacks } = makeCtx();
      const view = renderSchemaView(
        makeState({ versions: [], editorRows: [makeEditorRow()] }),
        ctx,
      );
      (view.querySelector('button[aria-label="1 行目を削除"]') as HTMLButtonElement).click();
      expect(callbacks.onRemoveRow).toHaveBeenCalledWith(0);
      (view.querySelector('#schema-add-row') as HTMLButtonElement).click();
      expect(callbacks.onAddRow).toHaveBeenCalledTimes(1);
      (view.querySelector('#schema-preset-binary') as HTMLButtonElement).click();
      expect(callbacks.onInsertPreset).toHaveBeenCalledWith('binary');
      (view.querySelector('#schema-preset-continuous') as HTMLButtonElement).click();
      expect(callbacks.onInsertPreset).toHaveBeenCalledWith('continuous');
      (view.querySelector('#schema-preset-rob2') as HTMLButtonElement).click();
      expect(callbacks.onInsertPreset).toHaveBeenCalledWith('rob2');
      (view.querySelector('#schema-preset-rob2-sq') as HTMLButtonElement).click();
      expect(callbacks.onInsertPreset).toHaveBeenCalledWith('rob2_sq');
      (view.querySelector('#schema-preset-robins-i') as HTMLButtonElement).click();
      expect(callbacks.onInsertPreset).toHaveBeenCalledWith('robins_i');
      (view.querySelector('#schema-preset-robins-i-sq') as HTMLButtonElement).click();
      expect(callbacks.onInsertPreset).toHaveBeenCalledWith('robins_i_sq');
      (view.querySelector('#schema-preset-quadas3') as HTMLButtonElement).click();
      expect(callbacks.onInsertPreset).toHaveBeenCalledWith('quadas3');
      (view.querySelector('#schema-preset-quips') as HTMLButtonElement).click();
      expect(callbacks.onInsertPreset).toHaveBeenCalledWith('quips');
      (view.querySelector('#schema-editor-cancel') as HTMLButtonElement).click();
      expect(callbacks.onCancelEditor).toHaveBeenCalledTimes(1);
    });

    test('↑/↓ ボタンが描画され、先頭行の↑・末尾行の↓が disabled になる（issue #230）', () => {
      const { ctx } = makeCtx();
      const view = renderSchemaView(
        makeState({
          versions: [],
          editorRows: [
            makeEditorRow({ fieldName: 'a' }),
            makeEditorRow({ fieldName: 'b' }),
            makeEditorRow({ fieldName: 'c' }),
          ],
        }),
        ctx,
      );
      const upButtons = Array.from(
        view.querySelectorAll<HTMLButtonElement>('.schema__row-move-up'),
      );
      const downButtons = Array.from(
        view.querySelectorAll<HTMLButtonElement>('.schema__row-move-down'),
      );
      for (const button of [...upButtons, ...downButtons]) {
        expect(button.hasAttribute('data-preserve-focus')).toBe(true);
      }
      expect(upButtons).toHaveLength(3);
      expect(downButtons).toHaveLength(3);
      expect(upButtons.map((button) => button.disabled)).toEqual([true, false, false]);
      expect(downButtons.map((button) => button.disabled)).toEqual([false, false, true]);
    });

    test('↑/↓ の click で onMoveRow が正しい引数で呼ばれる（issue #230）', () => {
      const { ctx, callbacks } = makeCtx();
      const view = renderSchemaView(
        makeState({
          versions: [],
          editorRows: [
            makeEditorRow({ fieldName: 'a' }),
            makeEditorRow({ fieldName: 'b' }),
            makeEditorRow({ fieldName: 'c' }),
          ],
        }),
        ctx,
      );
      const upButtons = view.querySelectorAll<HTMLButtonElement>('.schema__row-move-up');
      const downButtons = view.querySelectorAll<HTMLButtonElement>('.schema__row-move-down');
      upButtons[1]?.click();
      expect(callbacks.onMoveRow).toHaveBeenCalledWith(1, 0);
      downButtons[1]?.click();
      expect(callbacks.onMoveRow).toHaveBeenCalledWith(1, 2);
    });

    test('「section でまとめる」: 描画・rows.length < 2 で disabled・click で onSortBySection（issue #230）', () => {
      const { ctx: singleRowCtx } = makeCtx();
      const singleRowView = renderSchemaView(
        makeState({ versions: [], editorRows: [makeEditorRow()] }),
        singleRowCtx,
      );
      const disabledButton = singleRowView.querySelector(
        '#schema-sort-by-section',
      ) as HTMLButtonElement;
      expect(disabledButton.disabled).toBe(true);

      const { ctx, callbacks } = makeCtx();
      const view = renderSchemaView(
        makeState({
          versions: [],
          editorRows: [makeEditorRow({ fieldName: 'a' }), makeEditorRow({ fieldName: 'b' })],
        }),
        ctx,
      );
      const button = view.querySelector('#schema-sort-by-section') as HTMLButtonElement;
      expect(button.disabled).toBe(false);
      button.click();
      expect(callbacks.onSortBySection).toHaveBeenCalledTimes(1);
    });

    describe('移動後のフォーカス復帰（issue #230。bootstrap.ts の画面全体再描画に備える）', () => {
      test('端でない移動: 移動先の行の同じ向きのボタンへフォーカスする', () => {
        const { ctx } = makeCtx();
        const view = renderSchemaView(
          makeState({
            versions: [],
            editorRows: [
              makeEditorRow({ fieldName: 'a' }),
              makeEditorRow({ fieldName: 'b' }),
              makeEditorRow({ fieldName: 'c' }),
            ],
          }),
          ctx,
        );
        document.body.append(view);
        try {
          const downButtons = view.querySelectorAll<HTMLButtonElement>('.schema__row-move-down');
          downButtons[0]?.click(); // 0 行目を下へ（0→1）。移動先の 1 行目の下へは disabled ではない
          const expected = view.querySelector('[data-row-index="1"].schema__row-move-down');
          expect(expected).not.toBeNull();
          expect(document.activeElement).toBe(expected);
        } finally {
          view.remove();
        }
      });

      test('端での移動: 移動先で当該向きが disabled のときは逆向きへフォールバックする', () => {
        const { ctx } = makeCtx();
        const view = renderSchemaView(
          makeState({
            versions: [],
            editorRows: [
              makeEditorRow({ fieldName: 'a' }),
              makeEditorRow({ fieldName: 'b' }),
              makeEditorRow({ fieldName: 'c' }),
            ],
          }),
          ctx,
        );
        document.body.append(view);
        try {
          const upButtons = view.querySelectorAll<HTMLButtonElement>('.schema__row-move-up');
          upButtons[1]?.click(); // 1 行目を上へ（1→0）。移動先の 0 行目の上へは disabled なので下へへフォールバック
          const expected = view.querySelector('[data-row-index="0"].schema__row-move-down');
          expect(expected).not.toBeNull();
          expect(document.activeElement).toBe(expected);
        } finally {
          view.remove();
        }
      });
    });

    describe('RoB プリセット事前設定ダイアログ（issue #103。ui-states.md §3）', () => {
      function makeDialog(patch: Partial<RobPrespecDialogState> = {}): RobPrespecDialogState {
        return { ...createRobPrespecDialogState('rob2', null), ...patch };
      }

      function renderWithDialog(
        dialog: PresetDialogState | null,
      ): { view: HTMLElement; callbacks: jest.Mocked<SchemaViewCallbacks> } {
        const { ctx, callbacks } = makeCtx();
        const view = renderSchemaView(
          makeState({ versions: [], editorRows: [makeEditorRow()], presetDialog: dialog }),
          ctx,
        );
        return { view, callbacks };
      }

      test('presetDialog が null なら描画しない', () => {
        const { view } = renderWithDialog(null);
        expect(view.querySelector('#schema-preset-dialog')).toBeNull();
      });

      test('rob2（軽量版）: 任意の見出し・design 固定表示・「指定しない」ラジオ + スキップあり、ボタンが配線されている', () => {
        const { view, callbacks } = renderWithDialog(makeDialog());
        const dialog = view.querySelector('#schema-preset-dialog') as HTMLElement;
        expect(dialog.getAttribute('role')).toBe('dialog');
        expect(dialog.getAttribute('aria-labelledby')).toBe('schema-preset-dialog-title');
        expect(view.querySelector('#schema-preset-dialog-title')?.textContent).toBe(
          'RoB 2 テンプレートの事前設定（任意）',
        );
        expect(view.querySelector('#schema-prespec-design')?.textContent).toContain(
          'individually-randomized parallel-group trial',
        );
        expect(view.querySelector('#schema-prespec-design')?.textContent).toContain('別版');
        expect(view.querySelector('#schema-prespec-effect-none')).not.toBeNull();
        (view.querySelector('#schema-prespec-confirm') as HTMLButtonElement).click();
        expect(callbacks.onConfirmPresetDialog).toHaveBeenCalledTimes(1);
        (view.querySelector('#schema-prespec-skip') as HTMLButtonElement).click();
        expect(callbacks.onSkipPresetDialog).toHaveBeenCalledTimes(1);
        (view.querySelector('#schema-prespec-cancel') as HTMLButtonElement).click();
        expect(callbacks.onCancelPresetDialog).toHaveBeenCalledTimes(1);
      });

      test('rob2_sq: スキップと「指定しない」ラジオが無く、effect は必須表記', () => {
        const { view } = renderWithDialog({
          ...createRobPrespecDialogState('rob2_sq', null),
        });
        expect(view.querySelector('#schema-preset-dialog-title')?.textContent).toBe(
          'RoB 2（SQ 完全版）の事前設定',
        );
        expect(view.querySelector('#schema-prespec-skip')).toBeNull();
        expect(view.querySelector('#schema-prespec-effect-none')).toBeNull();
        expect(view.querySelector('.schema__prespec-effect legend')?.textContent).toContain(
          '必須',
        );
      });

      test('テキスト入力の change が onUpdatePresetDialog に配線されている', () => {
        const { view, callbacks } = renderWithDialog(makeDialog({ experimental: '既定値' }));
        const experimental = view.querySelector(
          '#schema-prespec-experimental',
        ) as HTMLInputElement;
        expect(experimental.value).toBe('既定値');
        experimental.value = 'CBT-I';
        experimental.dispatchEvent(new Event('change'));
        expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ experimental: 'CBT-I' });
        const comparator = view.querySelector('#schema-prespec-comparator') as HTMLInputElement;
        comparator.value = 'waitlist';
        comparator.dispatchEvent(new Event('change'));
        expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ comparator: 'waitlist' });
        const outcome = view.querySelector('#schema-prespec-outcome') as HTMLInputElement;
        outcome.value = 'SOL';
        outcome.dispatchEvent(new Event('change'));
        expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ outcome: 'SOL' });
        const numericalResult = view.querySelector(
          '#schema-prespec-numerical-result',
        ) as HTMLInputElement;
        numericalResult.value = 'Table 2';
        numericalResult.dispatchEvent(new Event('change'));
        expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({
          numericalResult: 'Table 2',
        });
      });

      test('effect ラジオの選択が onUpdatePresetDialog に配線されている（未選択への change は無視）', () => {
        const { view, callbacks } = renderWithDialog(makeDialog());
        const assignment = view.querySelector(
          '#schema-prespec-effect-assignment',
        ) as HTMLInputElement;
        assignment.checked = true;
        assignment.dispatchEvent(new Event('change'));
        expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ effect: 'assignment' });
        const adhering = view.querySelector('#schema-prespec-effect-adhering') as HTMLInputElement;
        adhering.checked = true;
        adhering.dispatchEvent(new Event('change'));
        expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ effect: 'adhering' });
        const none = view.querySelector('#schema-prespec-effect-none') as HTMLInputElement;
        none.checked = true;
        none.dispatchEvent(new Event('change'));
        expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ effect: null });
        // checked = false の change（ラジオ切替の解除側）は無視する
        callbacks.onUpdatePresetDialog.mockClear();
        assignment.checked = false;
        assignment.dispatchEvent(new Event('change'));
        expect(callbacks.onUpdatePresetDialog).not.toHaveBeenCalled();
      });

      test('deviation 種別チェックは adhering 選択時のみ表示され、トグルが配線されている', () => {
        const { view: withoutAdhering } = renderWithDialog(makeDialog({ effect: 'assignment' }));
        expect(withoutAdhering.querySelector('#schema-prespec-deviations')).toBeNull();

        const { view, callbacks } = renderWithDialog(
          makeDialog({ effect: 'adhering', deviationTypes: ['non_protocol_interventions'] }),
        );
        const fieldset = view.querySelector('#schema-prespec-deviations') as HTMLElement;
        expect(fieldset.querySelector('legend')?.textContent).toContain('最低 1 つ必須');
        const nonProtocol = view.querySelector('#schema-prespec-dev-non-protocol') as HTMLInputElement;
        expect(nonProtocol.checked).toBe(true);
        nonProtocol.checked = false;
        nonProtocol.dispatchEvent(new Event('change'));
        expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ deviationTypes: [] });
        const nonAdherence = view.querySelector(
          '#schema-prespec-dev-non-adherence',
        ) as HTMLInputElement;
        expect(nonAdherence.checked).toBe(false);
        nonAdherence.checked = true;
        nonAdherence.dispatchEvent(new Event('change'));
        expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({
          deviationTypes: ['non_protocol_interventions', 'non_adherence'],
        });
        expect(view.querySelector('#schema-prespec-dev-implementation')).not.toBeNull();
      });

      describe('ROBINS-I ダイアログ（issue #103 PR2）', () => {
        function makeRobinsIDialog(
          patch: Partial<RobinsIPrespecDialogState> = {},
        ): RobinsIPrespecDialogState {
          return { ...createRobinsIPrespecDialogState('robins_i', null), ...patch };
        }

        test('robins_i（軽量版）: 任意の見出し・スキップ + 「指定しない」ラジオあり、各項目が描画される', () => {
          const { view, callbacks } = renderWithDialog(makeRobinsIDialog());
          expect(view.querySelector('#schema-preset-dialog-title')?.textContent).toBe(
            'ROBINS-I テンプレートの事前設定（任意）',
          );
          expect(view.querySelector('#schema-prespec-skip')).not.toBeNull();
          expect(view.querySelector('#schema-prespec-ri-effect-none')).not.toBeNull();
          for (const id of [
            'schema-prespec-ri-design',
            'schema-prespec-ri-participants',
            'schema-prespec-ri-experimental',
            'schema-prespec-ri-comparator',
            'schema-prespec-ri-outcome',
            'schema-prespec-ri-numerical-result',
            'schema-prespec-ri-confounders',
            'schema-prespec-ri-cointerventions',
            'schema-prespec-ri-bh-none',
            'schema-prespec-ri-bh-benefit',
            'schema-prespec-ri-bh-harm',
          ]) {
            expect(view.querySelector(`#${id}`)).not.toBeNull();
          }
          (view.querySelector('#schema-prespec-skip') as HTMLButtonElement).click();
          expect(callbacks.onSkipPresetDialog).toHaveBeenCalledTimes(1);
        });

        test('robins_i_sq: スキップと「指定しない」ラジオが無く、effect は必須表記', () => {
          const { view } = renderWithDialog({
            ...createRobinsIPrespecDialogState('robins_i_sq', null),
          });
          expect(view.querySelector('#schema-preset-dialog-title')?.textContent).toBe(
            'ROBINS-I（SQ 完全版）の事前設定',
          );
          expect(view.querySelector('#schema-prespec-skip')).toBeNull();
          expect(view.querySelector('#schema-prespec-ri-effect-none')).toBeNull();
        });

        test('テキスト / リスト入力の change が onUpdatePresetDialog に配線されている', () => {
          const { view, callbacks } = renderWithDialog(
            makeRobinsIDialog({ participants: '既定値' }),
          );
          const participants = view.querySelector(
            '#schema-prespec-ri-participants',
          ) as HTMLInputElement;
          expect(participants.value).toBe('既定値');
          participants.value = 'adults';
          participants.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ participants: 'adults' });
          const design = view.querySelector('#schema-prespec-ri-design') as HTMLInputElement;
          design.value = 'individually randomized';
          design.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({
            design: 'individually randomized',
          });
          const confounders = view.querySelector(
            '#schema-prespec-ri-confounders',
          ) as HTMLTextAreaElement;
          confounders.value = 'age\nseverity';
          confounders.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({
            confoundingDomains: 'age\nseverity',
          });
          const coInterventions = view.querySelector(
            '#schema-prespec-ri-cointerventions',
          ) as HTMLTextAreaElement;
          coInterventions.value = 'co-drug B';
          coInterventions.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({
            coInterventions: 'co-drug B',
          });
          const experimental = view.querySelector(
            '#schema-prespec-ri-experimental',
          ) as HTMLInputElement;
          experimental.value = 'drug A';
          experimental.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ experimental: 'drug A' });
          const comparator = view.querySelector(
            '#schema-prespec-ri-comparator',
          ) as HTMLInputElement;
          comparator.value = 'usual care';
          comparator.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ comparator: 'usual care' });
          const outcome = view.querySelector('#schema-prespec-ri-outcome') as HTMLInputElement;
          outcome.value = 'mortality';
          outcome.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ outcome: 'mortality' });
          const numericalResult = view.querySelector(
            '#schema-prespec-ri-numerical-result',
          ) as HTMLInputElement;
          numericalResult.value = 'RR = 1.52 (95% CI 0.83 to 2.77)';
          numericalResult.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({
            numericalResult: 'RR = 1.52 (95% CI 0.83 to 2.77)',
          });
        });

        test('effect / benefit-harm ラジオの選択が onUpdatePresetDialog に配線されている', () => {
          const { view, callbacks } = renderWithDialog(makeRobinsIDialog());
          const assignment = view.querySelector(
            '#schema-prespec-ri-effect-assignment',
          ) as HTMLInputElement;
          assignment.checked = true;
          assignment.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ effect: 'assignment' });
          const adhering = view.querySelector(
            '#schema-prespec-ri-effect-adhering',
          ) as HTMLInputElement;
          adhering.checked = true;
          adhering.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({
            effect: 'starting_adhering',
          });
          const none = view.querySelector('#schema-prespec-ri-effect-none') as HTMLInputElement;
          none.checked = true;
          none.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ effect: null });
          const benefit = view.querySelector('#schema-prespec-ri-bh-benefit') as HTMLInputElement;
          benefit.checked = true;
          benefit.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ benefitHarm: 'benefit' });
          const harm = view.querySelector('#schema-prespec-ri-bh-harm') as HTMLInputElement;
          harm.checked = true;
          harm.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ benefitHarm: 'harm' });
          const bhNone = view.querySelector('#schema-prespec-ri-bh-none') as HTMLInputElement;
          bhNone.checked = true;
          bhNone.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ benefitHarm: null });
        });

        test('検証エラーは共通の #schema-prespec-error（role="alert"）に表示される', () => {
          const { view } = renderWithDialog(
            makeRobinsIDialog({
              kind: 'robins_i_sq',
              error: 'schema.prespecErrRobinsIEffectRequired',
            }),
          );
          const error = view.querySelector('#schema-prespec-error') as HTMLElement;
          expect(error.getAttribute('role')).toBe('alert');
          expect(error.textContent).toContain('effect of interest');
        });
      });

      describe('QUADAS-3 / QUIPS ダイアログ（issue #103 PR3）', () => {
        test('quadas3: 任意の見出し・スキップあり・Phase 1〜2 の 7 項目が描画され change が配線されている', () => {
          const { view, callbacks } = renderWithDialog(createQuadas3PrespecDialogState(null));
          expect(view.querySelector('#schema-preset-dialog-title')?.textContent).toBe(
            'QUADAS-3 テンプレートの事前設定（任意）',
          );
          expect(view.querySelector('#schema-prespec-skip')).not.toBeNull();
          for (const id of [
            'schema-prespec-q3-population',
            'schema-prespec-q3-index-test',
            'schema-prespec-q3-target-condition',
            'schema-prespec-q3-intended-use',
            'schema-prespec-q3-test-role',
            'schema-prespec-q3-reference-standard',
            'schema-prespec-q3-analysis-unit',
          ]) {
            expect(view.querySelector(`#${id}`)).not.toBeNull();
          }
          const population = view.querySelector('#schema-prespec-q3-population') as HTMLInputElement;
          population.value = 'adults';
          population.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ population: 'adults' });
          const indexTest = view.querySelector('#schema-prespec-q3-index-test') as HTMLInputElement;
          indexTest.value = 'D-dimer';
          indexTest.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ indexTest: 'D-dimer' });
          const targetCondition = view.querySelector(
            '#schema-prespec-q3-target-condition',
          ) as HTMLInputElement;
          targetCondition.value = 'DVT';
          targetCondition.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ targetCondition: 'DVT' });
          const intendedUse = view.querySelector('#schema-prespec-q3-intended-use') as HTMLInputElement;
          intendedUse.value = 'primary care';
          intendedUse.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({
            intendedUsePopulation: 'primary care',
          });
          const testRole = view.querySelector('#schema-prespec-q3-test-role') as HTMLInputElement;
          testRole.value = 'triage';
          testRole.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ testRole: 'triage' });
          const referenceStandard = view.querySelector(
            '#schema-prespec-q3-reference-standard',
          ) as HTMLInputElement;
          referenceStandard.value = 'ultrasonography';
          referenceStandard.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({
            referenceStandard: 'ultrasonography',
          });
          const analysisUnit = view.querySelector('#schema-prespec-q3-analysis-unit') as HTMLInputElement;
          analysisUnit.value = 'per patient';
          analysisUnit.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ analysisUnit: 'per patient' });
        });

        test('quips: 任意の見出し・スキップあり・5 項目（LIST は textarea）が描画され change が配線されている', () => {
          const { view, callbacks } = renderWithDialog(createQuipsPrespecDialogState(null));
          expect(view.querySelector('#schema-preset-dialog-title')?.textContent).toBe(
            'QUIPS テンプレートの事前設定（任意）',
          );
          expect(view.querySelector('#schema-prespec-skip')).not.toBeNull();
          const population = view.querySelector('#schema-prespec-quips-population') as HTMLInputElement;
          population.value = 'adults';
          population.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ population: 'adults' });
          const pf = view.querySelector('#schema-prespec-quips-pf') as HTMLInputElement;
          pf.value = 'FAB';
          pf.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ prognosticFactor: 'FAB' });
          const outcome = view.querySelector('#schema-prespec-quips-outcome') as HTMLInputElement;
          outcome.value = 'disability';
          outcome.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({ outcome: 'disability' });
          const keyCharacteristics = view.querySelector(
            '#schema-prespec-quips-key-characteristics',
          ) as HTMLTextAreaElement;
          keyCharacteristics.value = 'age\nsex';
          keyCharacteristics.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({
            keyCharacteristics: 'age\nsex',
          });
          const confounders = view.querySelector(
            '#schema-prespec-quips-confounders',
          ) as HTMLTextAreaElement;
          confounders.value = 'baseline severity';
          confounders.dispatchEvent(new Event('change'));
          expect(callbacks.onUpdatePresetDialog).toHaveBeenCalledWith({
            importantConfounders: 'baseline severity',
          });
        });
      });

      test('検証エラーは role="alert" で表示し、エラーなしなら要素を出さない', () => {
        const { view: withoutError } = renderWithDialog(makeDialog());
        expect(withoutError.querySelector('#schema-prespec-error')).toBeNull();
        const { view } = renderWithDialog(makeDialog({ error: 'schema.prespecErrEffectRequired' }));
        const error = view.querySelector('#schema-prespec-error') as HTMLElement;
        expect(error.getAttribute('role')).toBe('alert');
        expect(error.textContent).toContain('effect of interest');
      });
    });

    test('検証エラー: エラー一覧 + 該当セルの aria-invalid + 確定ボタン無効化', () => {
      const { ctx } = makeCtx();
      const view = renderSchemaView(
        makeState({
          versions: [],
          editorRows: [makeEditorRow({ fieldName: 'NG name' })],
          editorErrors: [
            { index: 0, column: 'fieldName', message: 'field_name は snake_case にしてください' },
          ],
        }),
        ctx,
      );
      expect(view.querySelector('#schema-editor-errors')?.textContent).toContain(
        '1 行目 field_name',
      );
      const nameInput = view.querySelector(
        'input[aria-label="1 行目の field_name"]',
      ) as HTMLInputElement;
      expect(nameInput.getAttribute('aria-invalid')).toBe('true');
      expect((view.querySelector('#schema-confirm') as HTMLButtonElement).disabled).toBe(true);
    });

    test('抽出指示のエラーは textarea を強調する', () => {
      const { ctx } = makeCtx();
      const view = renderSchemaView(
        makeState({
          versions: [],
          editorRows: [makeEditorRow({ extractionInstruction: '' })],
          editorErrors: [
            { index: 0, column: 'extractionInstruction', message: '抽出指示は必須です' },
          ],
        }),
        ctx,
      );
      const instruction = view.querySelector(
        'textarea[aria-label="1 行目の抽出指示"]',
      ) as HTMLTextAreaElement;
      expect(instruction.getAttribute('aria-invalid')).toBe('true');
    });

    test('版として確定: note を渡し、確定中はボタンを無効化・文言変更する', () => {
      const { ctx, callbacks } = makeCtx();
      const view = renderSchemaView(
        makeState({ versions: [], editorRows: [makeEditorRow()] }),
        ctx,
      );
      const note = view.querySelector('#schema-note') as HTMLInputElement;
      note.value = '初版';
      (view.querySelector('#schema-confirm') as HTMLButtonElement).click();
      expect(callbacks.onConfirm).toHaveBeenCalledWith('初版');

      const confirming = renderSchemaView(
        makeState({ versions: [], editorRows: [makeEditorRow()], confirming: true }),
        ctx,
      );
      const button = confirming.querySelector('#schema-confirm') as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(button.textContent).toBe('確定しています…');
      expect(
        (confirming.querySelector('#schema-editor-cancel') as HTMLButtonElement).disabled,
      ).toBe(true);
    });

    test('確定エラー（draftError）をエディタ内に表示する', () => {
      const { ctx } = makeCtx();
      const view = renderSchemaView(
        makeState({ versions: [], editorRows: [makeEditorRow()], draftError: 'append failed' }),
        ctx,
      );
      expect(view.querySelector('#schema-confirm-error')?.textContent).toBe('append failed');
    });
  });

  describe('確定済み（versions >= 1・エディタ非表示）', () => {
    test('現行版のメタ・改訂理由・項目テーブルを表示する', () => {
      const { ctx, callbacks } = makeCtx();
      const view = renderSchemaView(
        makeState({
          versions: [makeVersion(1, { note: '初版', createdByType: 'user_edit' })],
          currentFields: [makeField(), makeField({ fieldId: 'f-2', fieldName: 'country', fieldIndex: 2, required: false })],
        }),
        ctx,
      );
      expect(view.querySelector('#schema-current-meta')?.textContent).toContain('現行版: v1');
      expect(view.querySelector('#schema-current-meta')?.textContent).toContain('手動編集');
      expect(view.textContent).toContain('改訂理由: 初版');
      const rows = view.querySelectorAll('#schema-current-table tbody tr');
      expect(rows).toHaveLength(2);
      expect(rows[0]?.textContent).toContain('study_design');
      expect(rows[0]?.textContent).toContain('必須');
      expect(rows[1]?.textContent).toContain('—');

      (view.querySelector('#schema-new-version') as HTMLButtonElement).click();
      expect(callbacks.onStartNewVersion).toHaveBeenCalledTimes(1);
      (view.querySelector('#schema-reload') as HTMLButtonElement).click();
      expect(callbacks.onReload).toHaveBeenCalledTimes(1);
    });

    test('版履歴は 2 版以上のときだけ表示し、派生元を含める', () => {
      const { ctx } = makeCtx();
      // currentFields 未読込（null）でもテーブルは空で崩れない
      const single = renderSchemaView(makeState({ versions: [makeVersion(1)] }), ctx);
      expect(single.querySelector('#schema-history')).toBeNull();
      expect(single.querySelectorAll('#schema-current-table tbody tr')).toHaveLength(0);

      const multi = renderSchemaView(
        makeState({
          versions: [makeVersion(2, { parentVersion: 1 }), makeVersion(1)],
          currentFields: [],
        }),
        ctx,
      );
      const items = multi.querySelectorAll('#schema-history li');
      expect(items).toHaveLength(2);
      expect(items[0]?.textContent).toContain('v1 から派生');
    });

    test('陳腐化バナー: スキーマ版の protocolVersion が最新プロトコル版より古いときだけ表示する（issue #197）', () => {
      const { ctx } = makeCtx();
      const view = renderSchemaView(
        makeState(
          { versions: [makeVersion(1, { protocolVersion: 1 })] },
          { protocolRecords: [makeProtocol({ version: 2 })] },
        ),
        ctx,
      );
      const banner = view.querySelector('#schema-stale-protocol');
      expect(banner).not.toBeNull();
      expect(banner?.getAttribute('role')).toBe('status');
      expect(banner?.textContent).toContain('Protocol v1');
      expect(banner?.textContent).toContain('v2');
    });

    test('陳腐化バナー: 同一版なら表示しない', () => {
      const { ctx } = makeCtx();
      const view = renderSchemaView(
        makeState(
          { versions: [makeVersion(1, { protocolVersion: 2 })] },
          { protocolRecords: [makeProtocol({ version: 2 })] },
        ),
        ctx,
      );
      expect(view.querySelector('#schema-stale-protocol')).toBeNull();
    });

    test('陳腐化バナー: プロトコル未読込（records === null）なら表示しない', () => {
      const { ctx } = makeCtx();
      const view = renderSchemaView(
        makeState({ versions: [makeVersion(1, { protocolVersion: 1 })] }, { protocolRecords: null }),
        ctx,
      );
      expect(view.querySelector('#schema-stale-protocol')).toBeNull();
    });

    test('陳腐化バナー: プロトコル 0 版（records = []、records[0] === undefined）なら表示しない', () => {
      const { ctx } = makeCtx();
      const view = renderSchemaView(
        makeState({ versions: [makeVersion(1, { protocolVersion: 1 })] }, { protocolRecords: [] }),
        ctx,
      );
      expect(view.querySelector('#schema-stale-protocol')).toBeNull();
    });

    test('再ドラフトカード（issue #197）: サンプル論文セレクタ・モデルセレクタを共有し、実行ボタンが onRunDraft に配線されている', () => {
      const { ctx, callbacks } = makeCtx();
      const view = renderSchemaView(
        makeState(
          { versions: [makeVersion(1)], model: 'gemini-test' },
          { documents: [makeDocument()] },
        ),
        ctx,
      );
      expect(view.querySelector('#schema-redraft-form')).not.toBeNull();
      expect(view.querySelector('#schema-redraft-form h3')?.textContent).toBe(
        '新しいプロトコルで AI に再ドラフトさせる',
      );
      // サンプル論文セレクタ・モデルセレクタは renderDraftForm と共有ウィジェット（同一 id）
      expect(view.querySelector('#schema-sample-list')).not.toBeNull();
      const model = view.querySelector('#schema-model') as HTMLInputElement;
      expect(model.value).toBe('gemini-test');
      (view.querySelector('#schema-redraft-run') as HTMLButtonElement).click();
      expect(callbacks.onRunDraft).toHaveBeenCalledTimes(1);
      // 版履歴の手前に置かれる（版履歴は versions.length > 1 のときだけ出るため、ここは history 無し）
      expect(view.querySelector('#schema-history')).toBeNull();
    });

    describe('相談用ドキュメント', () => {
      const consult = (patch: Partial<AppState['schema']['consultDoc']> = {}) =>
        makeState({
          versions: [makeVersion(2), makeVersion(1)],
          currentFields: [makeField()],
          consultDoc: { version: null, exporting: false, error: null, link: null, ...patch },
        });

      test('既定は最新版を選択し、ボタンで選択版の作成を依頼する', () => {
        const { ctx, callbacks } = makeCtx();
        const view = renderSchemaView(consult(), ctx);
        const select = view.querySelector('#schema-consult-version') as HTMLSelectElement;
        expect([...select.options].map((option) => option.textContent)).toEqual(['v2', 'v1']);
        expect(select.value).toBe('2');
        expect(view.querySelector('#schema-consult-doc h3')?.textContent).toBe('共同研究者との相談用ドキュメント');
        expect(view.querySelector('#schema-consult-error')).toBeNull();
        expect(view.querySelector('#schema-consult-done')).toBeNull();
        (view.querySelector('#schema-consult-create') as HTMLButtonElement).click();
        expect(callbacks.onExportConsultDoc).toHaveBeenCalledWith(2);
        select.value = '1';
        select.dispatchEvent(new Event('change'));
        expect(callbacks.onSelectConsultDocVersion).toHaveBeenCalledWith(1);
      });

      test('選択中の版が一覧に無ければ最新版へ戻し、そのボタンは最新版を依頼する', () => {
        const { ctx, callbacks } = makeCtx();
        const view = renderSchemaView(consult({ version: 9 }), ctx);
        expect((view.querySelector('#schema-consult-version') as HTMLSelectElement).value).toBe('2');
        (view.querySelector('#schema-consult-create') as HTMLButtonElement).click();
        expect(callbacks.onExportConsultDoc).toHaveBeenCalledWith(2);
      });

      test('選択済みの版を反映し、作成中は無効化して文言を変える', () => {
        const { ctx, callbacks } = makeCtx();
        const view = renderSchemaView(consult({ version: 1, exporting: true }), ctx);
        expect((view.querySelector('#schema-consult-version') as HTMLSelectElement).value).toBe('1');
        expect((view.querySelector('#schema-consult-version') as HTMLSelectElement).disabled).toBe(true);
        const button = view.querySelector('#schema-consult-create') as HTMLButtonElement;
        expect(button.disabled).toBe(true);
        expect(button.textContent).toBe('作成中…');
        expect(callbacks.onExportConsultDoc).not.toHaveBeenCalled();
      });

      test('失敗は role=alert、成功は新しいタブで開くリンクを出す', () => {
        const { ctx } = makeCtx();
        const failed = renderSchemaView(consult({ error: '権限がありません' }), ctx);
        const alert = failed.querySelector('#schema-consult-error');
        expect(alert?.getAttribute('role')).toBe('alert');
        expect(alert?.textContent).toBe('権限がありません');
        const done = renderSchemaView(consult({ link: 'https://docs.google.com/document/d/x' }), ctx);
        const link = done.querySelector('#schema-consult-link') as HTMLAnchorElement;
        expect(link.getAttribute('href')).toBe('https://docs.google.com/document/d/x');
        expect(link.getAttribute('target')).toBe('_blank');
        expect(link.getAttribute('rel')).toBe('noopener');
      });
    });
  });

  describe('差分承認画面（issue #197。redraft !== null）', () => {
    const protectedField = makeField({
      fieldId: 'f-protected',
      fieldName: 'rob2_judgement',
      entityLevel: 'rob_domain',
      section: 'risk_of_bias',
    });
    const changedField = makeField({
      fieldId: 'f-changed',
      fieldName: 'sample_size',
      fieldLabel: 'サンプルサイズ',
      unit: null,
      required: false,
    });
    const removedField = makeField({ fieldId: 'f-removed', fieldName: 'old_field' });

    function buildDiff() {
      const changedRow = makeEditorRow({
        fieldName: 'sample_size',
        fieldLabel: 'サンプルサイズ',
        unit: 'mg',
        required: true,
      });
      const addedRow = makeEditorRow({ fieldName: 'country', fieldLabel: '対象国' });
      return buildRedraftDiff(
        [protectedField, changedField, removedField],
        [changedRow, addedRow],
      );
    }

    function renderReview(patchSelection?: (selection: ReturnType<typeof defaultRedraftSelection>) => void) {
      const { ctx, callbacks } = makeCtx();
      const diff = buildDiff();
      const selection = defaultRedraftSelection(diff);
      patchSelection?.(selection);
      const view = renderSchemaView(makeState({ versions: [makeVersion(1)], redraft: { diff, selection } }), ctx);
      return { view, callbacks, diff, selection };
    }

    test('renderBody は redraft !== null のときエディタより優先して差分承認画面を描画する', () => {
      const { view } = renderReview();
      expect(view.querySelector('#schema-redraft-review')).not.toBeNull();
      expect(view.querySelector('#schema-editor')).toBeNull();
    });

    test('サマリ行: 追加 / 変更 / 削除候補 / 変更なし / 保持の件数を表示する', () => {
      const { view } = renderReview();
      expect(view.querySelector('#schema-redraft-summary')?.textContent).toBe(
        '追加 1 件 / 変更 1 件 / 削除候補 1 件 / 変更なし 0 件 / 保持 1 件',
      );
    });

    test('追加: 既定でチェック済み・要約を表示し、change で onToggleRedraft(added, ...) を呼ぶ', () => {
      const { view, callbacks } = renderReview();
      const checkbox = view.querySelector(
        '#schema-redraft-added input[type="checkbox"]',
      ) as HTMLInputElement;
      expect(checkbox.checked).toBe(true);
      expect(checkbox.getAttribute('data-kind')).toBe('added');
      expect(checkbox.getAttribute('data-field-name')).toBe('country');
      expect(view.querySelector('#schema-redraft-added')?.textContent).toContain('対象国（country）');
      checkbox.checked = false;
      checkbox.dispatchEvent(new Event('change'));
      expect(callbacks.onToggleRedraft).toHaveBeenCalledWith('added', 'country', false);
    });

    test('追加 0 件: 「追加はありません」の案内文を出す（一覧は出さない）', () => {
      const { ctx } = makeCtx();
      const diff = buildRedraftDiff([], []);
      const view = renderSchemaView(
        makeState({
          versions: [makeVersion(1)],
          redraft: { diff, selection: defaultRedraftSelection(diff) },
        }),
        ctx,
      );
      expect(view.querySelector('#schema-redraft-added')?.textContent).toBe('追加はありません');
      expect(view.querySelector('#schema-redraft-added ul')).toBeNull();
    });

    test('変更: 既定でチェック済み・属性ごとの差分（null は「—」）を表示し、change で onToggleRedraft(changed, ...) を呼ぶ', () => {
      const { view, callbacks } = renderReview();
      const li = view.querySelector('#schema-redraft-changed li') as HTMLElement;
      expect(li.textContent).toContain('サンプルサイズ（sample_size）');
      const changes = Array.from(li.querySelectorAll('.schema__redraft-changes li')).map(
        (node) => node.textContent,
      );
      expect(changes).toEqual(
        expect.arrayContaining(['単位: — → mg', '必須: false → true']),
      );
      const checkbox = li.querySelector('input[type="checkbox"]') as HTMLInputElement;
      expect(checkbox.checked).toBe(true);
      checkbox.checked = false;
      checkbox.dispatchEvent(new Event('change'));
      expect(callbacks.onToggleRedraft).toHaveBeenCalledWith('changed', 'sample_size', false);
    });

    test('削除候補: 既定で未チェック・注意書きを常時表示し、change で onToggleRedraft(removed, ...) を呼ぶ', () => {
      const { view, callbacks } = renderReview();
      expect(view.querySelector('#schema-redraft-removed-note')?.textContent).toContain(
        'チェックした項目だけが削除されます',
      );
      const checkbox = view.querySelector(
        '#schema-redraft-removed input[type="checkbox"]',
      ) as HTMLInputElement;
      expect(checkbox.checked).toBe(false);
      expect(view.querySelector('#schema-redraft-removed')?.textContent).toContain('old_field');
      checkbox.checked = true;
      checkbox.dispatchEvent(new Event('change'));
      expect(callbacks.onToggleRedraft).toHaveBeenCalledWith('removed', 'old_field', true);
    });

    test('削除候補 0 件: 「削除候補はありません」の案内文だけを出す（注意書きは出さない）', () => {
      const { ctx } = makeCtx();
      const diff = buildRedraftDiff([], []);
      const view = renderSchemaView(
        makeState({
          versions: [makeVersion(1)],
          redraft: { diff, selection: defaultRedraftSelection(diff) },
        }),
        ctx,
      );
      expect(view.querySelector('#schema-redraft-removed-note')).toBeNull();
      expect(view.querySelector('#schema-redraft-removed')?.textContent).toBe('削除候補はありません');
      expect(view.querySelector('#schema-redraft-removed ul')).toBeNull();
    });

    test('変更なし: 件数だけを表示する（一覧は出さない）', () => {
      const { view } = renderReview();
      expect(view.querySelector('#schema-redraft-unchanged')?.textContent).toBe('変更なし: 0 件');
      expect(view.querySelector('#schema-redraft-unchanged ul')).toBeNull();
    });

    test('保持（RoB テンプレート）: 1 件以上なら件数 + 注記を表示する', () => {
      const { view } = renderReview();
      expect(view.querySelector('#schema-redraft-protected')?.textContent).toContain(
        'リスク・オブ・バイアス評価のテンプレート項目(1 件)',
      );
    });

    test('保持（RoB テンプレート）: 0 件なら表示しない', () => {
      const { ctx } = makeCtx();
      const diff = buildRedraftDiff(
        [makeField({ fieldName: 'kept' })],
        [makeEditorRow({ fieldName: 'kept' })],
      );
      const view = renderSchemaView(
        makeState({
          versions: [makeVersion(1)],
          redraft: { diff, selection: defaultRedraftSelection(diff) },
        }),
        ctx,
      );
      expect(view.querySelector('#schema-redraft-protected')).toBeNull();
    });

    test('計算許可の変更は日本語の属性名で表示する', () => {
      const { ctx } = makeCtx();
      // AI の再ドラフトは計算の許可を現行版から引き継ぐので、差が出る「前の版に戻す」の差分で確かめる
      const diff = buildRevertDiff(
        [makeField({ fieldId: 'f-1', fieldName: 'total', dataType: 'integer', allowDerivation: false })],
        [makeField({ fieldId: 'f-1', fieldName: 'total', dataType: 'integer', allowDerivation: true })],
      );
      const view = renderSchemaView(makeState({ versions: [makeVersion(1)],
        redraft: { diff, selection: defaultRedraftSelection(diff) } }), ctx);
      expect(view.querySelector('.schema__redraft-changes')?.textContent)
        .toContain('本文の数値から計算してよい');
    });

    test('反映 / キャンセルのボタンが配線されている', () => {
      const { view, callbacks } = renderReview();
      (view.querySelector('#schema-redraft-apply') as HTMLButtonElement).click();
      expect(callbacks.onApplyRedraft).toHaveBeenCalledTimes(1);
      (view.querySelector('#schema-redraft-cancel') as HTMLButtonElement).click();
      expect(callbacks.onCancelRedraft).toHaveBeenCalledTimes(1);
    });

    test('属性ラベル: section / field_label / entity_level / data_type はコード用語のまま表示し、null への変化も「—」表示する', () => {
      const { ctx } = makeCtx();
      const current = makeField({
        fieldId: 'f-multi',
        fieldName: 'multi',
        section: 'methods',
        fieldLabel: '旧ラベル',
        entityLevel: 'study',
        dataType: 'text',
        unit: 'mg',
        required: false,
      });
      const proposed = makeEditorRow({
        fieldName: 'multi',
        section: 'outcomes',
        fieldLabel: '新ラベル',
        entityLevel: 'arm',
        dataType: 'date',
        unit: null,
        required: false,
      });
      const diff = buildRedraftDiff([current], [proposed]);
      const view = renderSchemaView(
        makeState({
          versions: [makeVersion(1)],
          redraft: { diff, selection: defaultRedraftSelection(diff) },
        }),
        ctx,
      );
      const lines = Array.from(view.querySelectorAll('.schema__redraft-changes li')).map(
        (node) => node.textContent,
      );
      expect(lines).toEqual([
        'section: methods → outcomes',
        'field_label: 旧ラベル → 新ラベル',
        'entity_level: study → arm',
        'data_type: text → date',
        '単位: mg → —',
      ]);
    });

    test('selection にキーが無い項目は既定 false（未チェック）にフォールバックする', () => {
      const { ctx } = makeCtx();
      const diff = buildDiff();
      const emptySelection = { added: {}, changed: {}, removed: {} };
      const view = renderSchemaView(
        makeState({ versions: [makeVersion(1)], redraft: { diff, selection: emptySelection } }),
        ctx,
      );
      const checkboxes = view.querySelectorAll<HTMLInputElement>(
        '#schema-redraft-added input, #schema-redraft-changed input, #schema-redraft-removed input',
      );
      for (const checkbox of Array.from(checkboxes)) {
        expect(checkbox.checked).toBe(false);
      }
    });
  });
});

describe('renderSchemaView（表示言語 en。issue #93）', () => {
  afterEach(() => {
    setUiLanguage('ja');
  });

  test('見出し・リード・ドラフトフォームが en で描画される', () => {
    setUiLanguage('en');
    const { ctx } = makeCtx();
    const view = renderSchemaView(makeState({ versions: [] }, { documents: [] }), ctx);
    expect(view.querySelector('h2')?.textContent).toBe('Table design');
    expect(view.textContent).toContain('the table design');
    expect(view.querySelector('#schema-documents-empty')?.textContent).toBe(
      'No documents yet. Import PDFs on the Documents screen first.',
    );
    expect(view.querySelector('#schema-draft-run')?.textContent).toBe(
      'Have AI draft the table design',
    );
  });

  test('エディタの検証エラー（和名列）が en で描画される', () => {
    setUiLanguage('en');
    const { ctx } = makeCtx();
    const view = renderSchemaView(
      makeState({
        versions: [],
        editorRows: [makeEditorRow({ allowedValues: '' })],
        editorErrors: [{ index: 0, column: 'allowedValues', message: 'ng' }],
      }),
      ctx,
    );
    expect(view.querySelector('#schema-editor-errors')?.textContent).toBe(
      'Row 1, Allowed values: ng',
    );
  });

  test('事前設定ダイアログの検証エラーは表示言語に追従する（issue #126 項目3）', () => {
    // state には MessageKey（'schema.prespecErrEffectRequired'）を保持し、描画時に
    // 現在言語で t() 解決する。エラーを set した後で言語を切り替えても、再描画すれば
    // 新しい言語の文言になることを確認する（旧実装は t() 解決済み文字列を state に
    // 保存していたため、この再描画でも ja のまま残っていた）
    const { ctx } = makeCtx();
    const dialog = {
      ...createRobPrespecDialogState('rob2_sq', null),
      error: 'schema.prespecErrEffectRequired' as const,
    };

    setUiLanguage('ja');
    const jaView = renderSchemaView(
      makeState({ versions: [], editorRows: [makeEditorRow()], presetDialog: dialog }),
      ctx,
    );
    expect(jaView.querySelector('#schema-prespec-error')?.textContent).toBe(
      'effect of interest（assignment / adhering）を選択してください',
    );

    setUiLanguage('en');
    const enView = renderSchemaView(
      makeState({ versions: [], editorRows: [makeEditorRow()], presetDialog: dialog }),
      ctx,
    );
    expect(enView.querySelector('#schema-prespec-error')?.textContent).toBe(
      'Select the effect of interest (assignment / adhering)',
    );
  });
});

describe('複数引用と複数選択の補助欄の表示', () => {
  test.each(['text', 'enum'] as const)('%s は ON のときだけ補助欄と説明文を出す', (dataType) => {
    const { ctx } = makeCtx();
    const checkboxSelector = dataType === 'text' ? '.schema__multi-quote' : '.schema__multi-select';
    const inputSelectors = dataType === 'text'
      ? ['.schema__max-quotes']
      : ['.schema__exclusive-values', '.schema__free-text-values'];
    const hint = t(dataType === 'text' ? 'schema.multiQuoteHint' : 'schema.multiSelectHint');
    for (const enabled of [false, true, false]) {
      const view = renderSchemaView(makeState({
        versions: [],
        editorRows: [makeEditorRow({ dataType, maxQuotes: dataType === 'text' && enabled ? 10 : null, multiSelect: dataType === 'enum' && enabled })],
      }), ctx);
      const checkbox = view.querySelector<HTMLInputElement>(checkboxSelector)!;
      expect(checkbox.checked).toBe(enabled);
      expect(checkbox.closest('label')?.title).toBe(hint);
      expect(checkbox.getAttribute('aria-description')).toBe(hint);
      const paragraph = view.querySelector('p.schema__multi-quote-hint');
      if (enabled) {
        expect(paragraph?.textContent).toBe(hint);
        for (const selector of inputSelectors) {
          const input = view.querySelector<HTMLInputElement>(selector)!;
          expect(input.closest('label')).not.toBeNull();
          expect(input.disabled).toBe(false);
        }
      } else {
        expect(paragraph).toBeNull();
        for (const selector of inputSelectors) {
          expect(view.querySelector(selector)).toBeNull();
        }
        expect(checkbox.closest('td')?.children).toHaveLength(dataType === 'text' ? 3 : 2);
      }
    }
  });

  test.each([
    ['text', 'max_quotes', '.schema__max-quotes'],
    ['enum', 'exclusiveValues', '.schema__exclusive-values'],
    ['enum', 'freeTextValues', '.schema__free-text-values'],
  ] as const)('OFF の %s でも %s のエラー欄を表示する', (dataType, column, selector) => {
    const { ctx } = makeCtx();
    const view = renderSchemaView(makeState({
      versions: [],
      editorRows: [makeEditorRow({ dataType, maxQuotes: null, multiSelect: false, exclusiveValues: 'NA', freeTextValues: 'Other' })],
      editorErrors: [{ index: 0, column, message: '不正な設定です' }],
    }), ctx);
    const input = view.querySelector<HTMLInputElement>(selector)!;
    expect(input.closest('label')).not.toBeNull();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.classList.contains('schema__cell-input--error')).toBe(true);
    expect(view.querySelectorAll('.schema__max-quotes, .schema__exclusive-values, .schema__free-text-values')).toHaveLength(1);
    expect(view.querySelector('p.schema__multi-quote-hint')).toBeNull();
    expect(view.querySelector('#schema-editor-errors')?.textContent).toContain('不正な設定です');
  });
});

describe('複数引用の設定 UI', () => {
  test('チェックの ON/OFF、件数変更と空入力を更新値として渡す', () => {
    const { ctx, callbacks } = makeCtx();
    const render = (maxQuotes: number | null) => renderSchemaView(makeState({
      versions: [], editorRows: [makeEditorRow({ maxQuotes })],
    }), ctx);
    const off = render(null);
    expect(off.querySelector('.schema__max-quotes')).toBeNull();
    const check = off.querySelector('.schema__multi-quote') as HTMLInputElement;
    check.checked = true;
    check.dispatchEvent(new Event('change'));
    expect(callbacks.onEditRow).toHaveBeenLastCalledWith(0, { maxQuotes: 10 });
    const on = render(10);
    const maximum = on.querySelector('.schema__max-quotes') as HTMLInputElement;
    expect(maximum.disabled).toBe(false);
    expect([maximum.min, maximum.max, maximum.value]).toEqual(['2', '20', '10']);
    for (const value of ['12', '21', '2.5', '']) {
      maximum.value = value;
      maximum.dispatchEvent(new Event('change'));
      expect(callbacks.onEditRow).toHaveBeenLastCalledWith(0, { maxQuotes: value === '' ? NaN : Number(value) });
    }
    const uncheck = on.querySelector('.schema__multi-quote') as HTMLInputElement;
    uncheck.checked = false;
    uncheck.dispatchEvent(new Event('change'));
    expect(callbacks.onEditRow).toHaveBeenLastCalledWith(0, { maxQuotes: null });
    expect(on.querySelector('.schema__multi-quote-hint')?.textContent).toContain('抽出指示');
  });
  test('text 以外では非表示にし、型変更で設定を解除する', () => {
    const { ctx, callbacks } = makeCtx();
    const view = renderSchemaView(makeState({ versions: [], editorRows: [makeEditorRow({ maxQuotes: 12 })] }), ctx);
    const select = view.querySelector('select[aria-label="1 行目の data_type"]') as HTMLSelectElement;
    select.value = 'text';
    select.dispatchEvent(new Event('change'));
    expect(callbacks.onEditRow).toHaveBeenLastCalledWith(0, { dataType: 'text', maxQuotes: 12, multiSelect: false, exclusiveValues: null, freeTextValues: null });
    select.value = 'integer';
    select.dispatchEvent(new Event('change'));
    expect(callbacks.onEditRow).toHaveBeenLastCalledWith(0, { dataType: 'integer', maxQuotes: null, multiSelect: false, exclusiveValues: null, freeTextValues: null });
    const nonText = renderSchemaView(makeState({ versions: [], editorRows: [makeEditorRow({ dataType: 'integer' })] }), ctx);
    expect(nonText.querySelector('.schema__multi-quote')).toBeNull();
  });
  test('上限エラーを既存の検証表示へ渡し、確定済みテーブルにも上限を表示する', () => {
    const { ctx } = makeCtx();
    const view = renderSchemaView(makeState({ versions: [], editorRows: [makeEditorRow({ maxQuotes: 21 })],
      editorErrors: [{ index: 0, column: 'max_quotes', message: '最大件数が不正です' }],
    }), ctx);
    expect(view.querySelector('.schema__max-quotes')?.getAttribute('aria-invalid')).toBe('true');
    expect(view.querySelector('#schema-editor-errors')?.textContent).toContain('最大件数が不正です');
    const confirmed = renderSchemaView(makeState({ versions: [makeVersion(1)], currentFields: [makeField({ maxQuotes: 12 })] }), ctx);
    expect(confirmed.textContent).toContain('複数の引用（最大 12）');
  });
});


describe('複数選択の項目設定', () => {
  test.each([
    [' A | NA | n/a | Unclear | OTHER ', 'NA|n/a|Unclear', 'OTHER'],
    ['A|B', null, null],
    [null, null, null],
  ])('ON の初期入力: %p', (allowedValues, exclusiveValues, freeTextValues) => {
    const { ctx, callbacks } = makeCtx();
    const view = renderSchemaView(makeState({ versions: [], editorRows: [makeEditorRow({ dataType: 'enum', allowedValues })] }), ctx);
    expect(view.querySelector('.schema__exclusive-values')).toBeNull();
    const checkbox = view.querySelector<HTMLInputElement>('.schema__multi-select')!;
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));
    expect(callbacks.onEditRow).toHaveBeenLastCalledWith(0, { multiSelect: true, exclusiveValues, freeTextValues });
  });
  test.each([{ exclusiveValues: 'NA' }, { freeTextValues: 'Other' }])('既存入力は ON 時に上書きしない: %p', (patch) => {
    const { ctx, callbacks } = makeCtx();
    const view = renderSchemaView(makeState({ versions: [], editorRows: [makeEditorRow({ dataType: 'enum', ...patch })] }), ctx);
    const checkbox = view.querySelector<HTMLInputElement>('.schema__multi-select')!;
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));
    expect(callbacks.onEditRow).toHaveBeenLastCalledWith(0, { multiSelect: true });
  });
  test('OFF・入力変更・型変更・検証エラー・確定済み要約', () => {
    const { ctx, callbacks } = makeCtx();
    const row = makeEditorRow({ dataType: 'enum', multiSelect: true, exclusiveValues: 'NA', freeTextValues: 'Other' });
    const view = renderSchemaView(makeState({ versions: [], editorRows: [row], editorErrors:
      (['multiSelect', 'exclusiveValues', 'freeTextValues'] as const).map((column) => ({ index: 0, column, message: '不正' })),
    }), ctx);
    for (const name of ['multi-select', 'exclusive-values', 'free-text-values']) {
      const input = view.querySelector<HTMLInputElement>(`.schema__${name}`)!;
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(input.classList.contains('schema__cell-input--error')).toBe(true);
      expect(input.disabled).toBe(false);
    }
    for (const [name, column] of [['exclusive-values', 'exclusiveValues'], ['free-text-values', 'freeTextValues']]) {
      const input = view.querySelector<HTMLInputElement>(`.schema__${name}`)!;
      input.value = ' A ';
      input.dispatchEvent(new Event('change'));
      expect(callbacks.onEditRow).toHaveBeenLastCalledWith(0, { [column!]: 'A' });
    }
    const checkbox = view.querySelector<HTMLInputElement>('.schema__multi-select')!;
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('change'));
    expect(callbacks.onEditRow).toHaveBeenLastCalledWith(0, { multiSelect: false, exclusiveValues: null, freeTextValues: null });
    const select = view.querySelector<HTMLSelectElement>('select[aria-label="行 1 data_type"]')
      ?? view.querySelectorAll<HTMLSelectElement>('tbody select')[1]!;
    select.value = 'enum';
    select.dispatchEvent(new Event('change'));
    expect(callbacks.onEditRow).toHaveBeenLastCalledWith(0, { dataType: 'enum', maxQuotes: null, multiSelect: true, exclusiveValues: 'NA', freeTextValues: 'Other' });
    select.value = 'text';
    select.dispatchEvent(new Event('change'));
    expect(callbacks.onEditRow).toHaveBeenLastCalledWith(0, { dataType: 'text', maxQuotes: null, multiSelect: false, exclusiveValues: null, freeTextValues: null });
    const confirmed = renderSchemaView(makeState({ versions: [makeVersion(1)], currentFields: [makeField({ dataType: 'enum', multiSelect: { exclusiveValues: [], freeTextValues: [] } })] }), ctx);
    expect(confirmed.textContent).toContain('enum — 複数選択');
  });
});

// 「前の版の内容に戻す」（issue #318）
describe('前の版の内容に戻す（issue #318）', () => {
  const revertState = (patch: Partial<AppState['schema']['revertFrom']> = {}, versions = [makeVersion(3), makeVersion(2), makeVersion(1)]) =>
    makeState({
      versions,
      currentFields: [makeField()],
      revertFrom: { version: null, loading: false, error: null, ...patch },
    });

  test('版が 1 つだけならカードを出さない', () => {
    const { ctx } = makeCtx();
    const view = renderSchemaView(revertState({}, [makeVersion(1)]), ctx);
    expect(view.querySelector('#schema-revert')).toBeNull();
  });

  test('最新版を除く過去の版を並べ、既定は 1 つ前の版。選択とボタンを親へ伝える', () => {
    const { ctx, callbacks } = makeCtx();
    const view = renderSchemaView(revertState(), ctx);
    expect(view.querySelector('#schema-revert h3')?.textContent).toBe('前の版の内容に戻す');
    const select = view.querySelector('#schema-revert-version') as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual(['v2', 'v1']);
    expect(select.value).toBe('2');
    (view.querySelector('#schema-revert-start') as HTMLButtonElement).click();
    expect(callbacks.onStartRevert).toHaveBeenCalledWith(2);
    select.value = '1';
    select.dispatchEvent(new Event('change'));
    expect(callbacks.onSelectRevertVersion).toHaveBeenCalledWith(1);
    expect(view.querySelector('#schema-revert-error')).toBeNull();
  });

  test('選択済みの版を反映し、一覧に無い版（最新版を含む）は既定に戻す', () => {
    const { ctx, callbacks } = makeCtx();
    const chosen = renderSchemaView(revertState({ version: 1 }), ctx);
    expect((chosen.querySelector('#schema-revert-version') as HTMLSelectElement).value).toBe('1');
    const latest = renderSchemaView(revertState({ version: 3 }), ctx);
    expect((latest.querySelector('#schema-revert-version') as HTMLSelectElement).value).toBe('2');
    (latest.querySelector('#schema-revert-start') as HTMLButtonElement).click();
    expect(callbacks.onStartRevert).toHaveBeenCalledWith(2);
  });

  test('読み込み中は無効化して文言を変え、失敗は role=alert で出す', () => {
    const { ctx } = makeCtx();
    const loading = renderSchemaView(revertState({ version: 1, loading: true }), ctx);
    const button = loading.querySelector('#schema-revert-start') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe('読み込み中…');
    expect((loading.querySelector('#schema-revert-version') as HTMLSelectElement).disabled).toBe(true);
    const failed = renderSchemaView(revertState({ error: '読めません' }), ctx);
    const alert = failed.querySelector('#schema-revert-error');
    expect(alert?.getAttribute('role')).toBe('alert');
    expect(alert?.textContent).toBe('読めません');
  });

  test('差分承認画面は戻す用の見出しと説明で出し、note の差（長い note は省略）も示す', () => {
    const current = [
      makeField({ fieldId: 'f-1', fieldName: 'new_name', note: null }),
      makeField({ fieldId: 'f-later', fieldName: 'added_later' }),
    ];
    const source = [makeField({ fieldId: 'f-1', fieldName: 'old_name', note: 'n'.repeat(100) })];
    const diff = buildRevertDiff(current, source);
    const { ctx } = makeCtx();
    const view = renderSchemaView(
      makeState({
        versions: [makeVersion(2), makeVersion(1)],
        currentFields: current,
        redraft: { diff, selection: defaultRevertSelection(diff), revert: { sourceVersion: 1, sourceFields: source } },
      }),
      ctx,
    );
    expect(view.querySelector('#schema-redraft-review h3')?.textContent).toBe('v1 に戻す差分を確認');
    expect(view.querySelector('#schema-redraft-summary')?.textContent).toBe(
      '戻し元にだけある項目 0 件 / 変更 1 件 / 最新版にだけある項目 1 件 / 変更なし 0 件',
    );
    expect(view.querySelector('#schema-redraft-removed-note')?.textContent).toContain('書き出しには出なくなります');
    expect((view.querySelector('#schema-redraft-removed input') as HTMLInputElement).checked).toBe(true);
    const lines = [...view.querySelectorAll('.schema__redraft-changes li')].map((li) => li.textContent);
    expect(lines).toEqual([`note: — → ${'n'.repeat(80)}…`]);
  });

  test('戻してエディタへ入ったときは改訂理由を初期入力する（通常の改訂は空のまま）', () => {
    const { ctx, callbacks } = makeCtx();
    const reverted = renderSchemaView(
      makeState({ versions: [makeVersion(2), makeVersion(1)], editorRows: [makeEditorRow()], editorParentVersion: 1, editorNoteDefault: 'v1 の内容に戻す' }),
      ctx,
    );
    const note = reverted.querySelector('#schema-note') as HTMLInputElement;
    expect(note.value).toBe('v1 の内容に戻す');
    (reverted.querySelector('#schema-confirm') as HTMLButtonElement).click();
    expect(callbacks.onConfirm).toHaveBeenCalledWith('v1 の内容に戻す');
    const normal = renderSchemaView(makeState({ versions: [makeVersion(1)], editorRows: [makeEditorRow()] }), ctx);
    expect((normal.querySelector('#schema-note') as HTMLInputElement).value).toBe('');
  });
});

// スキーマのファイル（JSON。issue #316 / CSV は #469）
describe('スキーマのファイル（issue #316）', () => {
  const transferState = (patch: Partial<AppState['schema']['transfer']> = {}) =>
    makeState({
      versions: [makeVersion(2), makeVersion(1)],
      currentFields: [makeField()],
      transfer: { exportVersion: null, exporting: false, exportError: null, importing: false, importError: null, ...patch },
    });

  test('確定済み画面のカード: 既定は最新版。版の選択・書き出しを親へ伝え、エラーは出さない', () => {
    const { ctx, callbacks } = makeCtx();
    const view = renderSchemaView(transferState(), ctx);
    expect(view.querySelector('#schema-transfer h3')?.textContent).toBe('スキーマのファイル（JSON / CSV）');
    const select = view.querySelector('#schema-export-version') as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual(['v2', 'v1']);
    expect(select.value).toBe('2');
    (view.querySelector('#schema-export-file') as HTMLButtonElement).click();
    expect(callbacks.onExportSchemaFile).toHaveBeenCalledWith(2, 'json');
    const csvButton = view.querySelector('#schema-export-csv') as HTMLButtonElement;
    expect(csvButton.textContent).toBe('CSV を書き出す');
    csvButton.click();
    expect(callbacks.onExportSchemaFile).toHaveBeenCalledWith(2, 'csv');
    select.value = '1';
    select.dispatchEvent(new Event('change'));
    expect(callbacks.onSelectSchemaExportVersion).toHaveBeenCalledWith(1);
    expect(view.querySelector('#schema-export-error')).toBeNull();
    expect(view.querySelector('#schema-import-error')).toBeNull();
  });

  test('選択済みの版を反映し、一覧に無い版は最新版に戻す', () => {
    const { ctx, callbacks } = makeCtx();
    const chosen = renderSchemaView(transferState({ exportVersion: 1 }), ctx);
    expect((chosen.querySelector('#schema-export-version') as HTMLSelectElement).value).toBe('1');
    const missing = renderSchemaView(transferState({ exportVersion: 9 }), ctx);
    (missing.querySelector('#schema-export-file') as HTMLButtonElement).click();
    expect(callbacks.onExportSchemaFile).toHaveBeenCalledWith(2, 'json');
  });

  test('書き出し中・読み込み中は無効化して文言を変え、失敗は role=alert で出す', () => {
    const { ctx } = makeCtx();
    const busy = renderSchemaView(transferState({ exporting: true, importing: true }), ctx);
    const button = busy.querySelector('#schema-export-file') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe('書き出し中…');
    const csvButton = busy.querySelector('#schema-export-csv') as HTMLButtonElement;
    expect([csvButton.disabled, csvButton.textContent]).toEqual([true, '書き出し中…']);
    expect((busy.querySelector('#schema-export-version') as HTMLSelectElement).disabled).toBe(true);
    expect((busy.querySelector('#schema-import-file') as HTMLInputElement).disabled).toBe(true);
    expect(busy.textContent).toContain('読み込み中…');
    const failed = renderSchemaView(transferState({ exportError: '書けません', importError: '読めません' }), ctx);
    expect(failed.querySelector('#schema-export-error')?.getAttribute('role')).toBe('alert');
    expect(failed.querySelector('#schema-export-error')?.textContent).toBe('書けません');
    expect(failed.querySelector('#schema-import-error')?.textContent).toBe('読めません');
  });

  test('ファイルを選ぶと親へ渡し、選ばずに閉じたときは何もしない', () => {
    const { ctx, callbacks } = makeCtx();
    const view = renderSchemaView(transferState(), ctx);
    const input = view.querySelector('#schema-import-file') as HTMLInputElement;
    expect(input.getAttribute('accept')).toBe('.json,application/json,.csv,text/csv');
    input.dispatchEvent(new Event('change'));
    expect(callbacks.onImportSchemaFile).not.toHaveBeenCalled();
    const file = new File(['{}'], 'schema.json', { type: 'application/json' });
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change'));
    expect(callbacks.onImportSchemaFile).toHaveBeenCalledWith(file);
  });

  test('ドラフト前の画面にも読み込み欄を出す', () => {
    const { ctx } = makeCtx();
    const view = renderSchemaView(makeState({ versions: [] }), ctx);
    expect(view.querySelector('#schema-draft-import #schema-import-file')).not.toBeNull();
    expect(view.querySelector('#schema-draft-import')?.textContent).toContain('別のプロジェクトで書き出したスキーマ');
  });

  test('差分承認画面は読み込み用の見出し・出所・説明で出す', () => {
    const current = [makeField({ fieldId: 'f-1', fieldName: 'only_latest' })];
    const diff = buildImportDiff(current, [makeEditorRow({ fieldName: 'from_file' })]);
    const { ctx } = makeCtx();
    const view = renderSchemaView(
      makeState({
        versions: [makeVersion(1)],
        currentFields: current,
        redraft: {
          diff,
          selection: defaultRedraftSelection(diff),
          imported: {
            projectName: '別の SR',
            schemaVersion: 4,
            exportedAt: '2026-09-30T00:00:00Z',
            exportedBy: 'a',
            extractPromptVersion: 12,
            appVersion: null,
          },
        },
      }),
      ctx,
    );
    expect(view.querySelector('#schema-redraft-review h3')?.textContent).toBe('ファイルから読み込む差分を確認');
    expect(view.querySelector('#schema-import-source')?.textContent).toBe('ファイル: 別の SR の v4（2026-09-30）');
    expect(view.querySelector('#schema-redraft-summary')?.textContent).toBe(
      'ファイルにだけある項目 1 件 / 変更 0 件 / 最新版にだけある項目 1 件 / 変更なし 0 件',
    );
    expect(view.querySelector('#schema-redraft-removed-note')?.textContent).toContain('既定では残します');
    expect((view.querySelector('#schema-redraft-removed input') as HTMLInputElement).checked).toBe(false);
    expect(view.querySelector('#schema-import-order-changed')).toBeNull();
  });

  test('CSV からの差分承認画面は、ファイル名を出し、並び順が変わるときはそう示す（issue #469）', () => {
    const current = [makeField({ fieldId: 'f-a', fieldName: 'a' }), makeField({ fieldId: 'f-b', fieldName: 'b' })];
    const diff = buildImportDiff(current, [makeEditorRow({ fieldName: 'b' }), makeEditorRow({ fieldName: 'a' })]);
    const { ctx } = makeCtx();
    const view = renderSchemaView(
      makeState({
        versions: [makeVersion(1)],
        currentFields: current,
        redraft: { diff, selection: defaultRedraftSelection(diff), imported: { kind: 'csv', fileName: 'guideline.csv' } },
      }),
      ctx,
    );
    expect(view.querySelector('#schema-import-source')?.textContent).toBe('ファイル: guideline.csv（CSV）');
    expect(view.querySelector('#schema-import-order-changed')?.textContent).toBe('項目の並び順は、ファイルの行の順に変わります。');
  });
});

test.each(['ja', 'en'] as const)('データ型を説明付きで表示し保存値は維持する %s', (language) => {
  setUiLanguage(language);
  const row = makeEditorRow();
  const state = makeState({ versions: [], editorRows: [row] });
  const { ctx, callbacks } = makeCtx();
  const view = renderSchemaView(state, ctx);
  const select = view.querySelectorAll<HTMLSelectElement>('#schema-editor-table tbody tr select')[1]!;
  expect([...select.options].map((option) => option.value)).toEqual(['text', 'integer', 'float', 'boolean', 'enum', 'date']);
  expect(select.querySelector('option[value="enum"]')!.textContent)
    .toBe(language === 'ja' ? '選択肢（enum）' : 'Choice list (enum)');
  expect(select.querySelector('option[value="text"]')!.textContent)
    .toBe(language === 'ja' ? '自由記述（text）' : 'Free text (text)');
  (view.querySelector('.schema__suggest-enum') as HTMLButtonElement).click();
  expect(callbacks.onSuggestEnum).toHaveBeenCalledWith(0);
  setUiLanguage('ja');
});

test('候補カードの生成中・編集・エラー・キャンセルを描画する', () => {
  setUiLanguage('ja');
  const row = makeEditorRow();
  const state = makeState({ versions: [], editorRows: [row], enumSuggestion: {
    row, loading: true, values: null, appendInstruction: true, error: null,
  } });
  const { ctx, callbacks } = makeCtx();
  let view = renderSchemaView(state, ctx);
  expect(view.querySelector('#schema-enum-suggestion [role="status"]')!.textContent).toContain('提案');
  expect(view.querySelector<HTMLButtonElement>('.schema__suggest-enum')!.disabled).toBe(true);
  expect(view.querySelector('#schema-enum-values')).toBeNull();
  state.schema.enumSuggestion = { row, loading: false, values: 'a|unclear|other',
    appendInstruction: true, error: '候補が不正' };
  view = renderSchemaView(state, ctx);
  const input = view.querySelector<HTMLInputElement>('#schema-enum-values')!;
  expect(input.value).toBe('a|unclear|other');
  input.value = 'b|unclear|other';
  input.dispatchEvent(new Event('input'));
  expect(callbacks.onUpdateEnumSuggestion).toHaveBeenCalledWith({ values: 'b|unclear|other' });
  const append = view.querySelector<HTMLInputElement>('#schema-enum-instruction')!;
  append.checked = false;
  append.dispatchEvent(new Event('change'));
  expect(callbacks.onUpdateEnumSuggestion).toHaveBeenCalledWith({ appendInstruction: false });
  expect(view.querySelector('#schema-enum-suggestion [role="alert"]')!.textContent).toBe('候補が不正');
  expect(view.querySelector('[data-help="schema-enum"]')).not.toBeNull();
  (view.querySelector('#schema-enum-apply') as HTMLButtonElement).click();
  expect(callbacks.onApplyEnumSuggestion).toHaveBeenCalled();
  (view.querySelector('#schema-enum-cancel') as HTMLButtonElement).click();
  expect(callbacks.onCancelEnumSuggestion).toHaveBeenCalled();
  state.schema.enumSuggestion = { ...state.schema.enumSuggestion, values: null };
  view = renderSchemaView(state, ctx);
  expect(view.querySelector('#schema-enum-apply')).toBeNull();
});


test.each([0, 1, 2])('候補パネルを対象行の直下で全列にわたり表示する: 行 %s', (index) => {
  const rows = Array.from({ length: 3 }, () => makeEditorRow());
  const row = rows[index]!;
  const state = makeState({ versions: [], editorRows: rows, enumSuggestion: {
    row, loading: false, values: 'interview|unclear|other', appendInstruction: true, error: null,
  } });
  const { ctx } = makeCtx();
  const view = renderSchemaView(state, ctx);
  const renderedRows = view.querySelectorAll('#schema-editor-table tbody > tr');
  const panel = view.querySelector('#schema-enum-suggestion')!;
  const panelRow = panel.closest('tr')!;
  expect(renderedRows).toHaveLength(4);
  expect(renderedRows[index + 1]).toBe(panelRow);
  expect(panelRow.previousElementSibling).toBe(renderedRows[index]);
  expect(panelRow.children).toHaveLength(1);
  expect(panel.closest('td')!.colSpan).toBe(view.querySelectorAll('#schema-editor-table thead th').length);
  // 同じ属性でも、対象とは別の行オブジェクトには候補を付けない。
  state.schema.enumSuggestion = { ...state.schema.enumSuggestion!, row: { ...row } };
  expect(renderSchemaView(state, ctx).querySelector('#schema-enum-suggestion')).toBeNull();
  state.schema.enumSuggestion = { ...state.schema.enumSuggestion, row };
  state.schema.editorRows = [...rows.filter((item) => item !== row), row];
  const movedView = renderSchemaView(state, ctx);
  expect(movedView.querySelector('#schema-enum-suggestion')!.closest('tr'))
    .toBe(movedView.querySelector('#schema-editor-table tbody > tr:last-child'));
});

test.each(['ja', 'en'] as const)('必須と削除の説明を %s で表示する', (language) => {
  setUiLanguage(language);
  try {
    const state = makeState({ versions: [], editorRows: [makeEditorRow()] });
    const { ctx } = makeCtx();
    const root = renderSchemaView(state, ctx);
    const required = root.querySelectorAll('#schema-editor-table th')[8]!;
    expect(required.getAttribute('title')).toContain(language === 'ja' ? '外しても列は残ります' : 'Unchecking keeps the column');
    const hint = root.querySelector<HTMLParagraphElement>('p.schema__editor-hint')!;
    expect(hint.textContent).toBe(required.getAttribute('title'));
    expect(hint.classList.contains('schema__sample-note')).toBe(true);
    expect(hint.hidden).toBe(false);
    expect(root.querySelector('#schema-editor-table')!.parentElement!.previousElementSibling).toBe(hint);
    const remove = root.querySelector('.schema__row-remove')!;
    expect(remove.getAttribute('title')).toBe(language === 'ja' ? 'この項目を表から外す' : 'Remove this item from the table');
    expect(remove.getAttribute('aria-description')).toBe(remove.getAttribute('title'));
  } finally {
    setUiLanguage('ja');
  }
});

const viewOutcome = {
  schemaVersion: 1, aliases: [], outcomeIndex: 1, outcomeId: 'mortality', outcomeLabel: '全死亡',
  description: '定義', typicalTimepoints: '30d|90d', addedVia: 'schema_editor' as const, note: null,
};
const viewOutcomeRow = {
  aliases: [], outcomeId: 'mortality', outcomeLabel: '全死亡', description: null, typicalTimepoints: null,
  addedVia: 'schema_editor' as const, note: null, idLocked: true, idEdited: false,
};

test('移行カードは選択・名称・まとめ先と衝突を表示し、除外の確認を経て確定する', () => {
  const { ctx, callbacks } = makeCtx();
  const migration: NonNullable<AppState['schema']['outcomeMigration']> = {
    rows: [
      { id: 'pain', newId: null, label: '痛み', selected: true, target: null, studies: 1, judgedCells: 1 },
      { id: 'old', newId: null, label: '旧名', selected: true, target: 'pain', studies: 1, judgedCells: 1 },
      { id: 'excluded', newId: null, label: '除外', selected: false, target: null, studies: 1, judgedCells: 1 },
    ],
    evidence: [], decisions: [{ studyId: 's', annotator: 'a', fieldId: 'f', entityKey: 'outcome:excluded', action: 'edit', value: '1', decidedAt: 't' } as Decision],
    confirmingExclusions: true,
  };
  const state = makeState({ versions: [makeVersion(1)], currentFields: [makeField({ entityLevel: 'outcome_result' })],
    outcomeMigration: migration, editorOutcomeErrors: [{ index: -1, message: '入力を確認' }] });
  const root = renderSchemaView(state, ctx);
  document.body.append(root);
  const card = root.querySelector<HTMLElement>('#schema-outcome-migration')!;
  card.scrollIntoView = jest.fn();
  focusSchemaOutcomes(document);
  expect(card.scrollIntoView).toHaveBeenCalled();
  root.querySelector<HTMLAnchorElement>('#schema-outcomes-summary a[href="#/schema?outcomes"]')!.click();
  const selected = card.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  selected.checked = false;
  selected.dispatchEvent(new Event('change'));
  const name = card.querySelector<HTMLInputElement>('input[type="text"]')!;
  name.value = '疼痛';
  name.dispatchEvent(new Event('change'));
  const target = card.querySelectorAll<HTMLSelectElement>('select')[1]!;
  target.value = '';
  target.dispatchEvent(new Event('change'));
  target.value = 'pain';
  target.dispatchEvent(new Event('change'));
  expect(callbacks.onEditOutcomeMigration).toHaveBeenCalledWith('old', { target: 'pain' });
  expect(card.textContent).toContain('判定済みのセルが 1 個（1 本の論文）');
  expect(card.textContent).toContain('入力を確認');
  card.querySelector<HTMLButtonElement>('button:not(.help-button)')?.click();
  Array.from(card.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'この内容で一覧を作る')!.click();
  expect(callbacks.onConfirmOutcomeMigration).toHaveBeenCalledWith(true);
  const editor = renderSchemaView({ ...state, schema: { ...state.schema, editorRows: [makeEditorRow({ entityLevel: 'outcome_result' })] } }, ctx);
  expect(editor.querySelector('#schema-outcome-add')).toBeNull();
  expect(editor.querySelector('#schema-outcomes a')).not.toBeNull();
  expect(renderSchemaView({ ...state, schema: { ...state.schema, outcomeMigration: { ...migration, confirmingExclusions: false } } }, ctx).querySelector('#schema-outcome-migration')).not.toBeNull();
});

test('移行の新しい id と行エラーを表示し、確定前に入力のフォーカスを外す', () => {
  const { ctx, callbacks } = makeCtx();
  const migration: NonNullable<AppState['schema']['outcomeMigration']> = {
    rows: [
      { id: 'excluded', newId: 'outcome_excluded', label: '除外', selected: false, target: null, studies: 1, judgedCells: 0 },
      { id: 'old', newId: 'outcome_old', label: '別名', selected: true, target: 'pain', studies: 1, judgedCells: 0 },
      { id: '6mwt_change', newId: 'outcome_6mwt_change', label: '歩行', selected: true, target: null, studies: 1, judgedCells: 0 },
      { id: 'pain', newId: null, label: '痛み', selected: true, target: null, studies: 1, judgedCells: 0 },
    ], evidence: [], decisions: [], confirmingExclusions: false,
  };
  const state = makeState({ versions: [makeVersion(1)], currentFields: [makeField({ entityLevel: 'outcome_result' })],
    outcomeMigration: migration, editorOutcomeErrors: [{ index: 0, message: '行のエラー' }, { index: -1, message: '一覧のエラー' }] });
  const root = renderSchemaView(state, ctx);
  document.body.replaceChildren(root);
  const card = root.querySelector<HTMLElement>('#schema-outcome-migration')!;
  const input = card.querySelector<HTMLInputElement>('[aria-label="新しい id 6mwt_change"]')!;
  expect(card.querySelectorAll('[aria-label^="新しい id "]')).toHaveLength(1);
  expect(input.value).toBe('outcome_6mwt_change');
  expect(input.parentElement!.nextElementSibling!.textContent).toBe('行のエラー');
  expect(card.querySelector('select option[value="6mwt_change"]')!.textContent).toBe('outcome_6mwt_change');
  input.value = 'walking';
  input.dispatchEvent(new Event('change'));
  expect(callbacks.onEditOutcomeMigration).toHaveBeenCalledWith('6mwt_change', { newId: 'walking' });
  const confirm = Array.from(card.querySelectorAll('button')).find((button) => button.textContent === 'この内容で一覧を作る')!;
  expect(confirm.previousElementSibling!.textContent).toBe('一覧のエラー');
  const down = new MouseEvent('mousedown', { cancelable: true });
  confirm.dispatchEvent(down);
  expect(down.defaultPrevented).toBe(true);
  const order: string[] = [];
  input.addEventListener('blur', () => order.push('blur'));
  (callbacks.onConfirmOutcomeMigration as jest.Mock).mockImplementation(() => { order.push('confirm'); });
  input.focus();
  confirm.click();
  expect(order).toEqual(['blur', 'confirm']);
  confirm.click();
  expect(order).toEqual(['blur', 'confirm', 'confirm']);
  const outside = document.createElement('input');
  document.body.append(outside);
  outside.focus();
  confirm.click();
  expect(document.activeElement).toBe(outside);
  expect(order).toEqual(['blur', 'confirm', 'confirm', 'confirm']);
  for (const patch of [{ selected: false }, { target: 'pain' }]) {
    const changed = renderSchemaView({ ...state, schema: { ...state.schema, outcomeMigration: {
      ...migration, rows: migration.rows.map((row) => row.id === '6mwt_change' ? { ...row, ...patch } : row),
    } } }, ctx);
    expect(changed.querySelector('[aria-label="新しい id 6mwt_change"]')).toBeNull();
  }
  const withoutCallbacks = renderSchemaView(state, { ...ctx, schema: { ...ctx.schema,
    onEditOutcomeMigration: undefined, onConfirmOutcomeMigration: undefined } });
  withoutCallbacks.querySelector<HTMLInputElement>('[aria-label="新しい id 6mwt_change"]')!.dispatchEvent(new Event('change'));
  Array.from(withoutCallbacks.querySelectorAll<HTMLButtonElement>('#schema-outcome-migration button'))
    .find((button) => button.textContent === 'この内容で一覧を作る')!.click();
  const busy = renderSchemaView({ ...state, schema: { ...state.schema, confirming: true } }, ctx);
  expect(busy.querySelector<HTMLInputElement>('[aria-label="新しい id 6mwt_change"]')!.disabled).toBe(true);
});

test('アウトカムの編集欄は対象項目か一覧があるときだけ出し、各操作を配線する', () => {
  const { ctx, callbacks } = makeCtx();
  expect(renderSchemaView(makeState({ versions: [], editorRows: [makeEditorRow()] }), ctx).querySelector('#schema-outcomes')).toBeNull();
  const state = makeState({
    versions: [makeVersion(1)], editorRows: [makeEditorRow()], allOutcomes: [viewOutcome, { ...viewOutcome, outcomeId: 'pain' }],
    editorOutcomes: [viewOutcomeRow, { ...viewOutcomeRow, outcomeId: 'pain', outcomeLabel: '疼痛', idLocked: false }],
    editorOutcomeErrors: [{ index: 1, message: '行のエラー' }, { index: -1, message: '一覧のエラー' }],
  });
  const root = renderSchemaView(state, ctx);
  expect(root.querySelector('[data-help="schema-outcomes"]')).not.toBeNull();
  const ids = root.querySelectorAll<HTMLInputElement>('.schema__outcome-id');
  expect(ids[0]?.readOnly).toBe(true);
  expect(ids[1]?.readOnly).toBe(false);
  for (const [selector, key] of [
    ['.schema__outcome-label', 'outcomeLabel'], ['.schema__outcome-id', 'outcomeId'],
    ['.schema__outcome-description', 'description'], ['.schema__outcome-timepoints', 'typicalTimepoints'],
  ]) {
    const input = root.querySelector<HTMLInputElement>(selector!)!;
    input.value = 'edited';
    input.dispatchEvent(new Event('change'));
    expect(callbacks.onEditOutcome).toHaveBeenCalledWith(0, { [key!]: 'edited' });
  }
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('#schema-outcomes button'));
  buttons.find((button) => button.textContent === '下へ')!.click();
  expect(callbacks.onMoveOutcome).toHaveBeenCalledWith(0, 1);
  buttons.filter((button) => button.textContent === '上へ')[1]!.click();
  expect(callbacks.onMoveOutcome).toHaveBeenCalledWith(1, 0);
  root.querySelector<HTMLButtonElement>('.schema__outcome-remove')!.click();
  expect(callbacks.onRemoveOutcome).toHaveBeenCalledWith(0);
  root.querySelector<HTMLButtonElement>('#schema-outcome-add')!.click();
  expect(callbacks.onAddOutcome).toHaveBeenCalled();
  expect(root.textContent).toContain('以前の版で外した id');
  expect(root.textContent).toContain('行のエラー');
  expect(root.textContent).toContain('一覧のエラー');
  expect(root.querySelector<HTMLButtonElement>('#schema-confirm')?.disabled).toBe(true);
});

test('全版の一覧が null の編集欄では過去の id の案内と復元候補を出さない', () => {
  const { ctx } = makeCtx();
  const root = renderSchemaView(makeState({
    versions: [makeVersion(1)], editorRows: [makeEditorRow()], allOutcomes: null,
    editorOutcomes: [{ ...viewOutcomeRow, idLocked: false }],
  }), ctx);
  expect(root.querySelector('.schema__outcome-id')).not.toBeNull();
  expect(root.textContent).not.toContain('以前の版で外した id');
  expect(root.querySelector('#schema-outcome-restore')).toBeNull();
});

test('復元候補は最終版を表示し、選択した id を渡す', () => {
  const { ctx, callbacks } = makeCtx();
  const root = renderSchemaView(makeState({
    versions: [makeVersion(1)], editorRows: [makeEditorRow({ entityLevel: 'outcome_result' })],
    allOutcomes: [viewOutcome], editorOutcomes: [],
  }), ctx);
  const select = root.querySelector<HTMLSelectElement>('#schema-outcome-restore')!;
  expect(select.textContent).toContain('mortality — 全死亡 (v1)');
  Array.from(root.querySelectorAll<HTMLButtonElement>('#schema-outcomes button')).find((button) => button.textContent === '戻す')!.click();
  expect(callbacks.onRestoreOutcome).toHaveBeenCalledWith('mortality');
});

test.each(['loading', 'error', 'counts', 'empty'] as const)('外す確認の各状態を表示する: %s', (mode) => {
  const { ctx, callbacks } = makeCtx();
  const removal = { index: 0, loading: mode === 'loading', error: mode === 'error' ? 'offline' : null, counts: mode === 'counts' ? { cells: 4, studies: 2 } : null };
  const root = renderSchemaView(makeState({
    versions: [makeVersion(1)], editorRows: [makeEditorRow()], editorOutcomes: [viewOutcomeRow], outcomeRemoval: removal,
  }), ctx);
  const alert = root.querySelector<HTMLElement>('.schema__outcome-remove-confirm')!;
  expect(alert.getAttribute('role')).toBe('alert');
  const buttons = Array.from(alert.querySelectorAll<HTMLButtonElement>('button'));
  if (mode === 'loading') {
    expect(root.querySelector<HTMLButtonElement>('.schema__outcome-remove')?.disabled).toBe(true);
    expect(alert.textContent).toContain('確認しています');
  } else if (mode === 'error') {
    expect(alert.textContent).toContain('offline');
    buttons.find((button) => button.textContent === 'もう一度')!.click();
    expect(callbacks.onRemoveOutcome).toHaveBeenCalledWith(0);
  } else if (mode === 'counts') {
    expect(alert.textContent).toContain('4 個（2 本の論文）');
    buttons.find((button) => button.textContent === '外す')!.click();
    expect(callbacks.onConfirmRemoveOutcome).toHaveBeenCalled();
  }
  buttons.find((button) => button.textContent === t('common.cancel'))!.click();
  expect(callbacks.onCancelRemoveOutcome).toHaveBeenCalled();
});

test('確定済みサマリは一覧・未作成の文言・欠けた版の警告を表示する', () => {
  const { ctx } = makeCtx();
  const fields = [makeField({ entityLevel: 'outcome_result' })];
  const empty = renderSchemaView(makeState({ versions: [makeVersion(2)], currentFields: fields }), ctx);
  expect(empty.querySelector('#schema-outcomes-summary')?.textContent).toContain('アウトカムの一覧はまだありません');
  expect(empty.querySelector('#schema-outcomes-missing')).toBeNull();
  for (const source of [1, 2]) {
    const root = renderSchemaView(makeState({ versions: [makeVersion(2)], currentFields: fields, currentOutcomes: [viewOutcome], currentOutcomesSourceVersion: source }), ctx);
    expect(root.querySelector('#schema-outcomes-summary')?.textContent).toContain('全死亡');
    expect(root.querySelector('#schema-outcomes-missing') !== null).toBe(source === 1);
  }
  const nulls = renderSchemaView(makeState({ versions: [makeVersion(2)], currentFields: [], currentOutcomes: [{ ...viewOutcome, description: null, typicalTimepoints: null }], currentOutcomesSourceVersion: 2 }), ctx);
  expect(nulls.querySelector('#schema-outcomes-summary')).not.toBeNull();
});

test('一覧へのスクロールは編集中の欄を優先する', () => {
  document.body.innerHTML = '<section id="schema-outcomes-summary"></section>';
  const summary = document.getElementById('schema-outcomes-summary')!;
  summary.scrollIntoView = jest.fn();
  focusSchemaOutcomes(document);
  expect(summary.scrollIntoView).toHaveBeenCalled();
  const editor = document.createElement('section');
  editor.id = 'schema-outcomes';
  editor.scrollIntoView = jest.fn();
  document.body.append(editor);
  focusSchemaOutcomes(document);
  expect(editor.scrollIntoView).toHaveBeenCalled();
  document.body.innerHTML = '';
  focusSchemaOutcomes(document);
});

test.each(['ja', 'en'] as const)('アウトカムの全入力欄は行ごとに一意で、再描画しても二行目の入力値を保つ: %s', (language) => {
  setUiLanguage(language);
  const { ctx } = makeCtx();
  const state = makeState({
    versions: [makeVersion(1)], editorRows: [makeEditorRow()],
    editorOutcomes: [viewOutcomeRow, { ...viewOutcomeRow, outcomeId: 'pain', outcomeLabel: '疼痛' }],
  });
  document.body.replaceChildren(renderSchemaView(state, ctx));
  const inputs = document.querySelectorAll<HTMLInputElement>('#schema-outcomes .schema__table input');
  expect(inputs).toHaveLength(8);
  expect(new Set(Array.from(inputs, (input) => input.getAttribute('aria-label'))).size).toBe(8);
  const second = document.querySelectorAll<HTMLInputElement>('.schema__outcome-label')[1]!;
  second.focus();
  second.value = '入力途中の疼痛';
  second.setSelectionRange(2, 4);
  const snapshot = captureFocusState(document);
  document.body.replaceChildren(renderSchemaView(state, ctx));
  restoreFocusState(document, snapshot);
  const labels = document.querySelectorAll<HTMLInputElement>('.schema__outcome-label');
  expect(labels[0]!.value).toBe('全死亡');
  expect(labels[1]!.value).toBe('入力途中の疼痛');
  expect(document.activeElement).toBe(labels[1]);
  expect(labels[1]!.selectionStart).toBe(2);
  document.body.replaceChildren();
  setUiLanguage('ja');
});

test.each(['loading', 'error', 'ready'] as const)('確定前の削除確認は件数・再試行・取消を表示し、改訂理由を渡す: %s', (mode) => {
  const { ctx, callbacks } = makeCtx();
  const root = renderSchemaView(makeState({
    versions: [makeVersion(1)], editorRows: [makeEditorRow()], editorOutcomes: [viewOutcomeRow],
    editorNoteDefault: '一覧を見直す',
    pendingOutcomeRemovals: {
      loading: mode === 'loading', error: mode === 'error' ? 'offline' : null,
      items: [{ outcomeId: 'mortality', outcomeLabel: '全死亡', cells: 3, studies: 2 }],
    },
  }), ctx);
  const alert = root.querySelector('#schema-outcome-removals-confirm')!;
  expect(alert.getAttribute('role')).toBe('alert');
  expect(root.querySelector<HTMLButtonElement>('#schema-confirm')!.disabled).toBe(true);
  const buttons = alert.querySelectorAll<HTMLButtonElement>('button');
  if (mode === 'loading') {
    expect(alert.textContent).toContain('判定済みのセルを確認しています');
  } else if (mode === 'error') {
    expect(alert.textContent).toContain('offline');
    buttons[0]!.click();
    expect(callbacks.onConfirm).toHaveBeenCalledWith('一覧を見直す');
  } else {
    expect(alert.querySelector('li')!.textContent).toBe('全死亡（mortality）: 判定済みのセルが 3 個（2 本の論文）');
    buttons[0]!.click();
    expect(callbacks.onConfirm).toHaveBeenCalledWith('一覧を見直す', true);
  }
  buttons[buttons.length - 1]!.click();
  expect(callbacks.onCancelRemoveOutcome).toHaveBeenCalled();
});

test('小分けを切り替える前にアウトカムの入力を確定する', () => {
  const { ctx, callbacks } = makeCtx();
  const root = renderSchemaView(makeState({
    versions: [], editorRows: [makeEditorRow({ entityLevel: 'outcome_result' })], editorOutcomes: [viewOutcomeRow],
  }), ctx);
  document.body.replaceChildren(root);
  const input = root.querySelector<HTMLInputElement>('.schema__outcome-label')!;
  const checkbox = root.querySelector<HTMLInputElement>('#schema-outcomes-chunked')!;
  const label = root.querySelector<HTMLLabelElement>('label[for="schema-outcomes-chunked"]')!;
  const order: string[] = [];
  input.addEventListener('blur', () => {
    order.push('blur');
    checkbox.checked = false;
  });
  (callbacks.onSetOutcomesPerRequest as jest.Mock).mockImplementation(() => { order.push('change'); });
  for (const target of [checkbox, label]) {
    input.focus();
    const down = new MouseEvent('mousedown', { cancelable: true });
    target.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    target.click();
    expect(callbacks.onSetOutcomesPerRequest).toHaveBeenLastCalledWith('auto');
  }
  expect(order).toEqual(['blur', 'change', 'blur', 'change']);
  const outside = document.createElement('input');
  document.body.append(outside);
  outside.focus();
  checkbox.click();
  expect(document.activeElement).toBe(outside);
  checkbox.focus();
  checkbox.click();
  expect(document.activeElement).toBe(checkbox);
});

test('小分けは一覧が空の間と確定中に無効で、操作で auto と null を渡す', () => {
  setUiLanguage('ja');
  const { ctx, callbacks } = makeCtx();
  const editor = { versions: [], editorRows: [makeEditorRow({ entityLevel: 'outcome_result' })] };
  const empty = renderSchemaView(makeState(editor), ctx);
  const selector = '#schema-outcomes-chunked';
  expect(empty.querySelector<HTMLInputElement>(selector)!.disabled).toBe(true);
  expect(empty.querySelector('#schema-outcomes-chunked-disabled')).not.toBeNull();
  const rows = { ...editor, editorOutcomes: [viewOutcomeRow] };
  const root = renderSchemaView(makeState(rows), ctx);
  expect(root.querySelector('#schema-outcomes-chunked-disabled')).toBeNull();
  expect(root.querySelector('#schema-outcomes-chunked-hint')?.textContent).toContain('アウトカムが多いとさらに増えます');
  expect(root.querySelector('#schema-outcomes-chunked-hint')?.textContent).toContain('約 3〜6 倍');
  const checkbox = root.querySelector<HTMLInputElement>(selector)!;
  expect(checkbox.checked).toBe(false);
  expect(checkbox.disabled).toBe(false);
  document.body.replaceChildren(root);
  checkbox.click();
  expect(callbacks.onSetOutcomesPerRequest).toHaveBeenCalledWith('auto');
  checkbox.click();
  expect(callbacks.onSetOutcomesPerRequest).toHaveBeenLastCalledWith(null);
  const busy = renderSchemaView(makeState({ ...rows, editorOutcomesPerRequest: 2, confirming: true }), ctx);
  expect(busy.querySelector<HTMLInputElement>(selector)!.checked).toBe(true);
  expect(busy.querySelector<HTMLInputElement>(selector)!.disabled).toBe(true);
});

test('確定済みの一覧があるときだけ現行版の小分け設定を表示する', () => {
  setUiLanguage('ja');
  const { ctx } = makeCtx();
  const base = { versions: [makeVersion(2)], currentFields: [makeField({ entityLevel: 'outcome_result' })] };
  const selector = '#schema-outcomes-chunked-status';
  expect(renderSchemaView(makeState(base), ctx).querySelector(selector)).toBeNull();
  const listed = { ...base, currentOutcomes: [viewOutcome], currentOutcomesSourceVersion: 1 };
  expect(renderSchemaView(makeState(listed), ctx).querySelector(selector)?.textContent).toBe('アウトカムを小分けで聞く: オフ');
  const versions = [{ ...makeVersion(2), outcomesPerRequest: 2 }, makeVersion(1)];
  expect(renderSchemaView(makeState({ ...listed, versions }), ctx).querySelector(selector)?.textContent)
    .toBe('アウトカムを小分けで聞く: オン（2 件ずつ）');
  const auto = [{ ...makeVersion(2), outcomesPerRequest: 'auto' as const }];
  expect(renderSchemaView(makeState({ ...listed, versions: auto }), ctx).querySelector(selector)?.textContent)
    .toBe('アウトカムを小分けで聞く: オン（欄の数に応じて自動）');
});

test('役割は数値型だけに表示し、未設定なら項目名由来の役割を示す', () => {
  const { ctx, callbacks } = makeCtx();
  const editorRows = [
    makeEditorRow({ fieldName: ' outcome_events ', dataType: 'integer' }),
    makeEditorRow({ fieldName: 'custom', dataType: 'float' }),
    makeEditorRow({ fieldName: 'text', dataType: 'text', consistencyRole: { role: 'mean', group: 1 } }),
  ];
  const root = renderSchemaView(makeState({ versions: [], editorRows }), ctx);
  const roles = root.querySelectorAll<HTMLSelectElement>('.schema__consistency-role');
  expect(roles).toHaveLength(2);
  expect(roles[0]!.options).toHaveLength(14);
  expect(roles[0]!.options[0]?.text).toBe('項目名から（イベント数）');
  expect(roles[1]!.options[0]?.text).toBe('なし');
  expect(roles[1]!.getAttribute('aria-label')).toContain('2 行目');
  expect(root.querySelector('.schema__consistency-group')).toBeNull();
  expect(root.querySelector('#schema-consistency-role-duplicates')).toBeNull();
  roles[1]!.value = 'mean';
  roles[1]!.dispatchEvent(new Event('change'));
  expect(callbacks.onEditRow).toHaveBeenCalledWith(1, { consistencyRole: { role: 'mean', group: null } });
});

test('役割を変更すると群を保持し、未設定へ戻すと群を消す。群だけの変更では役割を保持する', () => {
  const { ctx, callbacks } = makeCtx();
  const editorRows = [
    makeEditorRow({ dataType: 'float', consistencyRole: { role: 'mean', group: 1 } }),
    makeEditorRow({ fieldName: 'outcome_n', dataType: 'integer' }),
    makeEditorRow({ fieldName: 'size', dataType: 'integer', consistencyRole: { role: 'total', group: null } }),
  ];
  const root = renderSchemaView(makeState({ versions: [], editorRows }), ctx);
  const note = root.querySelector('#schema-consistency-role-duplicates[role="note"]');
  expect(note?.textContent).toContain('チェックは、値のある項目のうち表の上にあるものを使います');
  expect(note?.textContent).toContain('（群なし）: outcome_n, size');
  const groups = root.querySelectorAll<HTMLSelectElement>('.schema__consistency-group');
  expect(groups).toHaveLength(2);
  expect(groups[0]!.getAttribute('aria-label')).toContain('1 行目');
  expect(groups[0]!.value).toBe('1');
  expect(groups[1]!.value).toBe('');
  for (const group of [2, null] as const) {
    groups[0]!.value = String(group ?? '');
    groups[0]!.dispatchEvent(new Event('change'));
    expect(callbacks.onEditRow).toHaveBeenLastCalledWith(0, { consistencyRole: { role: 'mean', group } });
  }
  const role = root.querySelector<HTMLSelectElement>('.schema__consistency-role')!;
  expect(role.value).toBe('mean');
  role.value = 'sd';
  role.dispatchEvent(new Event('change'));
  expect(callbacks.onEditRow).toHaveBeenLastCalledWith(0, { consistencyRole: { role: 'sd', group: 1 } });
  role.value = '';
  role.dispatchEvent(new Event('change'));
  expect(callbacks.onEditRow).toHaveBeenLastCalledWith(0, { consistencyRole: null });
});

test('確定版の型には明示した役割だけを表示し、群なしは省略する', () => {
  const { ctx } = makeCtx();
  const currentFields = [
    makeField({ dataType: 'float', consistencyRole: { role: 'mean', group: 2 } }),
    makeField({ dataType: 'integer', consistencyRole: { role: 'events', group: null } }),
    makeField({ dataType: 'integer', fieldName: 'outcome_sd' }),
    makeField({ dataType: 'text', consistencyRole: { role: 'sd', group: 1 } }),
  ];
  const root = renderSchemaView(makeState({ versions: [makeVersion(1)], currentFields }), ctx);
  const types = [...root.querySelectorAll('td')].map((cell) => cell.textContent);
  expect(types).toEqual(expect.arrayContaining(['float — 整合性: 平均（群 2）', 'integer — 整合性: イベント数', 'integer', 'text']));
  expect(root.textContent).not.toContain('整合性: 標準偏差');
});
