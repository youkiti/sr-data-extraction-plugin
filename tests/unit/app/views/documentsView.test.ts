// #/documents view の描画テスト（ui-states.md §3 / requirements.md §4.5 v0.10）。
// render は純粋関数のため、状態を組み立てて DOM を検証する。
// S3 グルーピング UI（study グループ・role select・統合候補バナー・統合ダイアログ）を網羅する
import { renderDocumentsView } from '../../../../src/app/views/documentsView';
import type { DocumentsViewCallbacks, ViewContext } from '../../../../src/app/views/types';
import {
  createInitialState,
  type AppState,
  type TiabHandoffState,
  type TiabImportState,
} from '../../../../src/app/store';
import type { DocumentRecord } from '../../../../src/domain/document';
import type { StudyRecord } from '../../../../src/domain/study';
import type { TiabImportPlan } from '../../../../src/features/documents/tiabReview';
import { setUiLanguage, t } from '../../../../src/lib/i18n';

test('取り込み後にプレビュー警告とファイル名を表示する', () => {
  const state = makeState();
  state.documents.previewFilenames = ['preview.pdf'];
  const { ctx } = makeCtx();
  const view = renderDocumentsView(state, ctx);
  const warning = view.querySelector('#documents-preview-warning');
  expect(warning?.getAttribute('role')).toBe('status');
  expect(warning?.textContent).toContain('preview.pdf');
  expect(warning?.textContent).toContain('結果の章が無いと AI は値を拾えません');
});

function makeStudy(overrides: Partial<StudyRecord> = {}): StudyRecord {
  return {
    studyId: 'study-1',
    reviewSet: null,
    studyLabel: 'Smith 2020',
    registrationId: null,
    createdAt: '2026-07-02T00:00:00Z',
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

function makeCtx(): { ctx: ViewContext; callbacks: jest.Mocked<DocumentsViewCallbacks> } {
  const callbacks: jest.Mocked<DocumentsViewCallbacks> = {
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
      documents: callbacks,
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

function makeState(patch: Partial<AppState['documents']> = {}, withProject = true): AppState {
  const state = createInitialState();
  if (withProject) {
    state.currentProject = {
      projectId: 'p1',
      spreadsheetId: 's1',
      driveFolderId: 'f1',
      name: 'テスト SR',
    };
  }
  state.documents = { ...state.documents, ...patch };
  return state;
}

function mount(view: HTMLElement): HTMLElement {
  document.body.append(view);
  return view;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('renderDocumentsView', () => {

  test('画面の該当節へのヘルプリンクを表示する', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(makeState(), ctx);
    expect(view.querySelector('[data-help="documents"]')).not.toBeNull();
  });
  test('LLM 送信に関する注意書きを常時表示する（チェック UI は持たない）', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(makeState(), ctx);
    expect(view.textContent).toContain(
      '取り込んだ PDF の本文（スキャン PDF はページ画像）は、AI 機能を使うときに、設定した LLM API へ送られます',
    );
  });

  test('プロジェクト未選択: ボタンは無効・一覧 / バナー / ダイアログは描画しない', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(
      makeState({ records: [makeDoc()], studies: [makeStudy()] }, false),
      ctx,
    );
    expect((view.querySelector('#documents-import') as HTMLButtonElement).disabled).toBe(true);
    expect((view.querySelector('#documents-reload') as HTMLButtonElement).disabled).toBe(true);
    expect((view.querySelector('#documents-local-import') as HTMLButtonElement).disabled).toBe(true);
    expect(
      view.querySelector('#documents-dropzone')?.classList.contains('documents__dropzone--disabled'),
    ).toBe(true);
    expect(view.querySelector('#documents-loading')).toBeNull();
    expect(view.querySelector('#documents-list')).toBeNull();
    expect(view.querySelector('.documents__candidate')).toBeNull();
    expect(view.querySelector('#merge-dialog')).toBeNull();
  });

  test('未読込（records null）は読み込み中表示', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(makeState(), ctx);
    expect(view.querySelector('#documents-loading')?.textContent).toBe(
      '一覧を読み込んでいます…',
    );
  });

  test('records ありでも studies null なら読み込み中表示', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(makeState({ records: [makeDoc()], studies: null }), ctx);
    expect(view.querySelector('#documents-loading')).not.toBeNull();
  });

  test('再読込中（records / studies ありで loading）は読み込み中表示を出す', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(
      makeState({ records: [makeDoc()], studies: [makeStudy()], loading: true }),
      ctx,
    );
    expect(view.querySelector('#documents-loading')).not.toBeNull();
    expect(view.querySelector('#documents-list')).toBeNull();
  });

  test('読込失敗はエラーメッセージを表示する', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(makeState({ loadError: 'boom' }), ctx);
    expect(view.querySelector('#documents-load-error')?.textContent).toBe(
      '一覧を読み込めませんでした: boom',
    );
  });

  test('空状態（アクティブ study 0 件）は取り込みへの導線テキストを表示する', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(makeState({ records: [], studies: [] }), ctx);
    expect(view.querySelector('#documents-empty')?.textContent).toContain('まだ文献がありません');
  });

  test('取り込みボタン / 再読み込みボタンがコールバックを呼ぶ', () => {
    const { ctx, callbacks } = makeCtx();
    const view = renderDocumentsView(makeState({ records: [], studies: [] }), ctx);
    (view.querySelector('#documents-import') as HTMLButtonElement).click();
    (view.querySelector('#documents-reload') as HTMLButtonElement).click();
    expect(callbacks.onImport).toHaveBeenCalledTimes(1);
    expect(callbacks.onReload).toHaveBeenCalledTimes(1);
  });

  test('ローカル選択ボタンは隠しファイル入力を開き、input change で onImportFiles を呼ぶ', () => {
    const { ctx, callbacks } = makeCtx();
    const view = mount(renderDocumentsView(makeState({ records: [], studies: [] }), ctx));

    const input = view.querySelector('#documents-file-input') as HTMLInputElement;
    expect(input.hidden).toBe(true);
    expect(input.getAttribute('accept')).toBe('application/pdf');
    expect(input.multiple).toBe(true);

    const localButton = view.querySelector('#documents-local-import') as HTMLButtonElement;
    // ローカルであることを明示する文言（絵文字つき）
    expect(localButton.textContent).toBe('💻 PC からファイルを選択');
    const clickSpy = jest.spyOn(input, 'click');
    localButton.click();
    expect(clickSpy).toHaveBeenCalledTimes(1);

    const file = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
    expect(callbacks.onImportFiles).toHaveBeenCalledWith([file]);
    // 同じファイルを連続選択できるよう input.value をリセットする
    expect(input.value).toBe('');
  });

  test('input change でファイルが 0 件なら onImportFiles を呼ばない', () => {
    const { ctx, callbacks } = makeCtx();
    const view = mount(renderDocumentsView(makeState({ records: [], studies: [] }), ctx));
    const input = view.querySelector('#documents-file-input') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [], configurable: true });
    input.dispatchEvent(new Event('change'));
    expect(callbacks.onImportFiles).not.toHaveBeenCalled();
  });

  test('input change で files が null（未選択キャンセル）でも例外にならず呼ばない', () => {
    const { ctx, callbacks } = makeCtx();
    const view = mount(renderDocumentsView(makeState({ records: [], studies: [] }), ctx));
    const input = view.querySelector('#documents-file-input') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: null, configurable: true });
    input.dispatchEvent(new Event('change'));
    expect(callbacks.onImportFiles).not.toHaveBeenCalled();
  });

  test('ドロップゾーン: dragover/dragenter は preventDefault + ハイライト、dragleave で解除', () => {
    const { ctx } = makeCtx();
    const view = mount(renderDocumentsView(makeState({ records: [], studies: [] }), ctx));
    const zone = view.querySelector('#documents-dropzone') as HTMLElement;
    expect(zone.querySelector('.documents__dropzone-prompt')?.textContent).toBe(
      'PDF をここにドラッグ&ドロップ',
    );
    expect(zone.querySelector('.documents__dropzone-or')?.textContent).toBe('または');
    // ドロップゾーン内にローカル選択ボタン + 隠し input を集約する
    expect(zone.querySelector('#documents-local-import')).not.toBeNull();
    expect(zone.querySelector('#documents-file-input')).not.toBeNull();

    const overEvent = new Event('dragover', { cancelable: true });
    zone.dispatchEvent(overEvent);
    expect(overEvent.defaultPrevented).toBe(true);
    expect(zone.classList.contains('documents__dropzone--dragover')).toBe(true);

    zone.dispatchEvent(new Event('dragleave'));
    expect(zone.classList.contains('documents__dropzone--dragover')).toBe(false);

    const enterEvent = new Event('dragenter', { cancelable: true });
    zone.dispatchEvent(enterEvent);
    expect(enterEvent.defaultPrevented).toBe(true);
    expect(zone.classList.contains('documents__dropzone--dragover')).toBe(true);
  });

  test('ドロップゾーン: disabled 中の dragover/dragenter はハイライトしない（preventDefault のみ）', () => {
    const { ctx } = makeCtx();
    const view = mount(renderDocumentsView(makeState({ importing: true }), ctx));
    const zone = view.querySelector('#documents-dropzone') as HTMLElement;

    const overEvent = new Event('dragover', { cancelable: true });
    zone.dispatchEvent(overEvent);
    expect(overEvent.defaultPrevented).toBe(true);
    expect(zone.classList.contains('documents__dropzone--dragover')).toBe(false);

    const enterEvent = new Event('dragenter', { cancelable: true });
    zone.dispatchEvent(enterEvent);
    expect(zone.classList.contains('documents__dropzone--dragover')).toBe(false);
  });

  test('ドロップゾーン: dataTransfer が無い drop（ブラウザ既定動作以外の発火）は無視する', () => {
    const { ctx, callbacks } = makeCtx();
    const view = mount(renderDocumentsView(makeState({ records: [], studies: [] }), ctx));
    const zone = view.querySelector('#documents-dropzone') as HTMLElement;

    const dropEvent = new Event('drop', { cancelable: true });
    zone.dispatchEvent(dropEvent);

    expect(dropEvent.defaultPrevented).toBe(true);
    expect(callbacks.onImportFiles).not.toHaveBeenCalled();
  });

  test('ドロップゾーン: drop で dataTransfer.files を onImportFiles へ渡し preventDefault する', () => {
    const { ctx, callbacks } = makeCtx();
    const view = mount(renderDocumentsView(makeState({ records: [], studies: [] }), ctx));
    const zone = view.querySelector('#documents-dropzone') as HTMLElement;

    const file = new File(['x'], 'dropped.pdf', { type: 'application/pdf' });
    const dropEvent = new Event('drop', { cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', { value: { files: [file] } });
    zone.dispatchEvent(dropEvent);

    expect(dropEvent.defaultPrevented).toBe(true);
    expect(callbacks.onImportFiles).toHaveBeenCalledWith([file]);
    expect(zone.classList.contains('documents__dropzone--dragover')).toBe(false);
  });

  test('ドロップゾーン: importing || !hasProject の間は disabled クラス + ドロップ無視', () => {
    const { ctx, callbacks } = makeCtx();
    const view = mount(renderDocumentsView(makeState({ importing: true }), ctx));
    const zone = view.querySelector('#documents-dropzone') as HTMLElement;
    expect(zone.classList.contains('documents__dropzone--disabled')).toBe(true);

    const file = new File(['x'], 'dropped.pdf', { type: 'application/pdf' });
    const dropEvent = new Event('drop', { cancelable: true });
    Object.defineProperty(dropEvent, 'dataTransfer', { value: { files: [file] } });
    zone.dispatchEvent(dropEvent);

    expect(dropEvent.defaultPrevented).toBe(true); // ブラウザ既定動作（ファイルを開く）だけは常に防ぐ
    expect(callbacks.onImportFiles).not.toHaveBeenCalled();
  });

  test('取り込み中はボタンを無効化し、進捗行を 2 段階表示する', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(
      makeState({
        importing: true,
        importRows: [
          { key: 's1', filename: 'a.pdf', status: 'copy', detail: null },
          { key: 's2', filename: 'b.pdf', status: 'extract', detail: null },
          { key: 's3', filename: 'c.pdf', status: 'queued', detail: null },
          { key: 's4', filename: 'd.pdf', status: 'done', detail: null },
          { key: 's5', filename: 'e.pdf', status: 'failed', detail: 'コピーに失敗: x' },
          { key: 's6', filename: 'f.pdf', status: 'failed', detail: null },
          { key: 's7', filename: 'g.pdf', status: 'skipped', detail: '取り込み済みのためスキップ' },
        ],
      }),
      ctx,
    );
    expect((view.querySelector('#documents-import') as HTMLButtonElement).disabled).toBe(true);
    expect((view.querySelector('#documents-reload') as HTMLButtonElement).disabled).toBe(true);
    expect((view.querySelector('#documents-local-import') as HTMLButtonElement).disabled).toBe(true);
    const rows = Array.from(view.querySelectorAll('#documents-progress li'));
    expect(rows.map((row) => row.textContent)).toEqual([
      'a.pdfコピー中…',
      'b.pdfテキスト抽出中…',
      'c.pdf待機中',
      'd.pdf完了',
      'e.pdf失敗（コピーに失敗: x）',
      'f.pdf失敗',
      'g.pdfスキップ（取り込み済みのためスキップ）',
    ]);
    expect(rows[4]?.querySelector('.documents__progress-status--failed')).not.toBeNull();
    expect(rows[6]?.querySelector('.documents__progress-status--skipped')).not.toBeNull();
  });

  test('一覧: study グループごとに study_label / registration_id 入力・チェックボックス・文書行を描画する', () => {
    const { ctx } = makeCtx();
    const view = mount(
      renderDocumentsView(
        makeState({
          records: [
            makeDoc(),
            makeDoc({
              documentId: 'doc-2',
              studyId: 'study-2',
              documentRole: 'registration',
              filename: 'jones2021.pdf',
              textStatus: 'no_text_layer',
              textRef: null,
              pageCount: null,
            }),
          ],
          studies: [
            makeStudy(),
            makeStudy({ studyId: 'study-2', studyLabel: 'Jones 2021', registrationId: 'NCT999' }),
          ],
        }),
        ctx,
      ),
    );

    const groups = Array.from(view.querySelectorAll('.documents__study-group'));
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.getAttribute('data-study-id'))).toEqual(['study-1', 'study-2']);

    // study_label 入力（値）
    const labels = Array.from(
      view.querySelectorAll<HTMLInputElement>('.documents__label-input'),
    );
    expect(labels.map((i) => i.value)).toEqual(['Smith 2020', 'Jones 2021']);

    // registration_id 入力（null は空文字、値ありはそのまま）
    const regs = Array.from(
      view.querySelectorAll<HTMLInputElement>('.documents__registration-input'),
    );
    expect(regs.map((i) => i.value)).toEqual(['', 'NCT999']);

    // 統合対象チェックボックス
    const checks = Array.from(
      view.querySelectorAll<HTMLInputElement>('.documents__study-check'),
    );
    expect(checks).toHaveLength(2);
    expect(checks.every((c) => c.checked === false)).toBe(true);
    expect(checks[0]?.getAttribute('aria-label')).toBe('Smith 2020 を統合対象にする');

    // role select（値 = documentRole・選択肢 = 6 ロール）
    const selects = Array.from(
      view.querySelectorAll<HTMLSelectElement>('.documents__role-select'),
    );
    expect(selects).toHaveLength(2);
    expect(selects[0]?.value).toBe('article');
    expect(selects[1]?.value).toBe('registration');
    expect(selects[0]?.querySelectorAll('option')).toHaveLength(6);
    expect(
      Array.from(selects[0]?.querySelectorAll('option') ?? []).map((o) => o.getAttribute('value')),
    ).toEqual(['article', 'registration', 'protocol', 'abstract', 'supplement', 'other']);
    expect(selects[0]?.getAttribute('aria-label')).toBe('smith2020.pdf の document_role');

    // ファイル名
    const filenames = Array.from(view.querySelectorAll('.documents__doc-filename')).map(
      (n) => n.textContent,
    );
    expect(filenames).toEqual(['smith2020.pdf', 'jones2021.pdf']);

    // text_status バッジ（ok / no_text_layer + 注記）
    expect(view.querySelector('.documents__badge--ok')?.textContent).toBe('ok');
    expect(view.querySelector('.documents__badge--no_text_layer')?.textContent).toBe(
      'no_text_layer',
    );
    expect(view.querySelectorAll('.documents__badge-note')).toHaveLength(1);
    expect(view.querySelector('.documents__badge-note')?.textContent).toBe(
      'pdf_native 抽出・ハイライトは AI 推定（bbox）',
    );

    // ページ数（数値 / null → –）
    const doc1Cells = Array.from(
      groups[0]?.querySelectorAll('.documents__doc-row td') ?? [],
    );
    expect(doc1Cells[3]?.textContent).toBe('10');
    const doc2Cells = Array.from(
      groups[1]?.querySelectorAll('.documents__doc-row td') ?? [],
    );
    expect(doc2Cells[3]?.textContent).toBe('–');
  });

  test('統合ボタンは選択 2 件未満で無効', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(
      makeState({
        records: [makeDoc()],
        studies: [makeStudy()],
        selectedStudyIds: ['study-1'],
      }),
      ctx,
    );
    expect((view.querySelector('#documents-merge') as HTMLButtonElement).disabled).toBe(true);
  });

  test('統合ボタンは選択 2 件以上で有効・クリックで onOpenMerge を呼ぶ・選択済みはチェック済み', () => {
    const { ctx, callbacks } = makeCtx();
    const view = mount(
      renderDocumentsView(
        makeState({
          records: [makeDoc(), makeDoc({ documentId: 'doc-2', studyId: 'study-2' })],
          studies: [makeStudy(), makeStudy({ studyId: 'study-2', studyLabel: 'Jones 2021' })],
          selectedStudyIds: ['study-1', 'study-2'],
        }),
        ctx,
      ),
    );
    const merge = view.querySelector('#documents-merge') as HTMLButtonElement;
    expect(merge.disabled).toBe(false);
    merge.click();
    expect(callbacks.onOpenMerge).toHaveBeenCalledTimes(1);

    const checks = Array.from(
      view.querySelectorAll<HTMLInputElement>('.documents__study-check'),
    );
    expect(checks.every((c) => c.checked)).toBe(true);
  });

  test('インライン編集: study_label / registration_id / role select / チェックボックスが各コールバックを呼ぶ', () => {
    const { ctx, callbacks } = makeCtx();
    const view = mount(
      renderDocumentsView(makeState({ records: [makeDoc()], studies: [makeStudy()] }), ctx),
    );

    // study_label: change で確定
    const label = view.querySelector('.documents__label-input') as HTMLInputElement;
    label.value = 'Smith 2020a';
    label.dispatchEvent(new Event('change'));
    expect(callbacks.onSaveStudyLabel).toHaveBeenCalledWith('study-1', 'Smith 2020a');

    // Enter は blur へ寄せる / 他キーは無視（inlineInput の分岐）
    const blurSpy = jest.spyOn(label, 'blur');
    label.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    label.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    expect(blurSpy).toHaveBeenCalledTimes(1);

    // registration_id
    const reg = view.querySelector('.documents__registration-input') as HTMLInputElement;
    reg.value = 'NCT12345';
    reg.dispatchEvent(new Event('change'));
    expect(callbacks.onSaveRegistrationId).toHaveBeenCalledWith('study-1', 'NCT12345');

    // document_role
    const select = view.querySelector('.documents__role-select') as HTMLSelectElement;
    select.value = 'protocol';
    select.dispatchEvent(new Event('change'));
    expect(callbacks.onSaveDocumentRole).toHaveBeenCalledWith('doc-1', 'protocol');

    // 統合対象チェックボックス
    const check = view.querySelector('.documents__study-check') as HTMLInputElement;
    check.checked = true;
    check.dispatchEvent(new Event('change'));
    expect(callbacks.onToggleStudySelection).toHaveBeenCalledWith('study-1', true);
  });

  test('統合候補バナー: registration_id 一致の複数アクティブ study で表示し、各ボタンが対象 studyIds を渡す', () => {
    const { ctx, callbacks } = makeCtx();
    const view = mount(
      renderDocumentsView(
        makeState({
          records: [
            makeDoc({ documentId: 'doc-a', studyId: 'study-a' }),
            makeDoc({ documentId: 'doc-b', studyId: 'study-b' }),
          ],
          studies: [
            makeStudy({ studyId: 'study-a', studyLabel: 'A 2020', registrationId: 'NCT001' }),
            makeStudy({ studyId: 'study-b', studyLabel: 'B 2020', registrationId: 'NCT001' }),
          ],
        }),
        ctx,
      ),
    );
    const banner = view.querySelector('.documents__candidate');
    expect(banner).not.toBeNull();
    expect(banner?.getAttribute('data-registration')).toBe('NCT001');
    expect(banner?.getAttribute('role')).toBe('note');
    expect(banner?.textContent).toContain('同じ登録番号「NCT001」の試験が 2 件あります');

    (view.querySelector('.documents__candidate-merge') as HTMLButtonElement).click();
    expect(callbacks.onOpenMergeCandidate).toHaveBeenCalledWith(['study-a', 'study-b']);

    (view.querySelector('.documents__candidate-ignore') as HTMLButtonElement).click();
    expect(callbacks.onIgnoreCandidate).toHaveBeenCalledWith(['study-a', 'study-b']);
  });

  test('無視済みの統合候補（sorted-join キーが ignoredCandidateKeys にある）はバナーを出さない', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(
      makeState({
        records: [
          makeDoc({ documentId: 'doc-a', studyId: 'study-a' }),
          makeDoc({ documentId: 'doc-b', studyId: 'study-b' }),
        ],
        studies: [
          makeStudy({ studyId: 'study-a', registrationId: 'NCT001' }),
          makeStudy({ studyId: 'study-b', registrationId: 'NCT001' }),
        ],
        ignoredCandidateKeys: ['study-a|study-b'],
      }),
      ctx,
    );
    expect(view.querySelector('.documents__candidate')).toBeNull();
  });

  test('統合ダイアログ: role=alertdialog を描画し、入力が更新コールバックを呼ぶ', () => {
    const { ctx, callbacks } = makeCtx();
    const view = mount(
      renderDocumentsView(
        makeState({
          mergeDialog: {
            studyIds: ['study-a', 'study-b'],
            label: 'Smith 2020',
            registrationId: 'NCT001',
            hasExtractedData: false,
          },
        }),
        ctx,
      ),
    );
    const dialog = view.querySelector('#merge-dialog');
    expect(dialog?.getAttribute('role')).toBe('alertdialog');
    expect(dialog?.textContent).toContain('2 件の試験を 1 つにまとめます');

    const label = view.querySelector('#merge-label') as HTMLInputElement;
    expect(label.value).toBe('Smith 2020');
    label.value = '統合後ラベル';
    label.dispatchEvent(new Event('input'));
    expect(callbacks.onUpdateMergeLabel).toHaveBeenCalledWith('統合後ラベル');

    const reg = view.querySelector('#merge-registration') as HTMLInputElement;
    expect(reg.value).toBe('NCT001');
    reg.value = 'NCT002';
    reg.dispatchEvent(new Event('input'));
    expect(callbacks.onUpdateMergeRegistration).toHaveBeenCalledWith('NCT002');

    // hasExtractedData=false のとき警告・merging=false のとき有効
    expect(view.querySelector('#merge-warning')).toBeNull();
    expect((view.querySelector('#merge-confirm') as HTMLButtonElement).disabled).toBe(false);
    expect((view.querySelector('#merge-cancel') as HTMLButtonElement).disabled).toBe(false);

    (view.querySelector('#merge-confirm') as HTMLButtonElement).click();
    expect(callbacks.onConfirmMerge).toHaveBeenCalledTimes(1);
    (view.querySelector('#merge-cancel') as HTMLButtonElement).click();
    expect(callbacks.onCancelMerge).toHaveBeenCalledTimes(1);
  });

  test('統合ダイアログ: hasExtractedData で警告・merging でボタン無効・mergeError でアラート', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(
      makeState({
        mergeDialog: {
          studyIds: ['study-a', 'study-b'],
          label: 'Smith 2020',
          registrationId: 'NCT001',
          hasExtractedData: true,
        },
        merging: true,
        mergeError: '統合に失敗しました',
      }),
      ctx,
    );
    expect(view.querySelector('#merge-warning')?.getAttribute('role')).toBe('alert');
    expect(view.querySelector('#merge-warning')?.textContent).toContain('未抽出に戻ります');
    expect((view.querySelector('#merge-confirm') as HTMLButtonElement).disabled).toBe(true);
    expect((view.querySelector('#merge-cancel') as HTMLButtonElement).disabled).toBe(true);
    const error = view.querySelector('#merge-dialog .documents__error');
    expect(error?.getAttribute('role')).toBe('alert');
    expect(error?.textContent).toBe('統合に失敗しました');
  });
});

// 文献除外機能（issue #181）
describe('renderDocumentsView: 文献除外機能', () => {
  test('アクティブ文書ありの study: 除外ボタンを表示し、クリックで onOpenExcludeStudy(studyId) を呼ぶ', () => {
    const { ctx, callbacks } = makeCtx();
    const view = mount(
      renderDocumentsView(makeState({ records: [makeDoc()], studies: [makeStudy()] }), ctx),
    );
    const button = view.querySelector('.documents__exclude-study') as HTMLButtonElement;
    expect(button).not.toBeNull();
    expect(button.textContent).toBe('この study を除外');
    expect(view.querySelector('.documents__restore-study')).toBeNull();
    expect(view.querySelector('.documents__all-excluded-note')).toBeNull();

    button.click();
    expect(callbacks.onOpenExcludeStudy).toHaveBeenCalledWith('study-1');
  });

  test('全文書除外済みの study: 除外ボタンの代わりに解除ボタン + 全除外注記を表示し、アクティブテーブルは出さない', () => {
    const { ctx, callbacks } = makeCtx();
    const view = mount(
      renderDocumentsView(
        makeState({
          records: [makeDoc({ excluded: true, exclusionReason: 'duplicate' })],
          studies: [makeStudy()],
        }),
        ctx,
      ),
    );
    expect(view.querySelector('.documents__exclude-study')).toBeNull();
    const restore = view.querySelector('.documents__restore-study') as HTMLButtonElement;
    expect(restore).not.toBeNull();
    expect(restore.textContent).toBe('study の除外を解除');
    expect(view.querySelector('.documents__all-excluded-note')?.textContent).toContain(
      'すべて除外されています',
    );
    // アクティブ文書テーブル自体を出さない（除外済みのみ）
    expect(view.querySelector('.documents__docs-table:not(.documents__docs-table--excluded)')).toBeNull();

    restore.click();
    expect(callbacks.onRestoreStudy).toHaveBeenCalledWith('study-1');
  });

  test('アクティブ文書行に除外ボタンを表示し、クリックで onOpenExcludeDocument(documentId) を呼ぶ', () => {
    const { ctx, callbacks } = makeCtx();
    const view = mount(
      renderDocumentsView(makeState({ records: [makeDoc()], studies: [makeStudy()] }), ctx),
    );
    const button = view.querySelector('.documents__exclude-doc') as HTMLButtonElement;
    expect(button).not.toBeNull();
    expect(button.textContent).toBe('除外');
    button.click();
    expect(callbacks.onOpenExcludeDocument).toHaveBeenCalledWith('doc-1');
  });

  test('除外済みは既定折りたたみの details に件数付きで表示し、活動中の文書とは分けて出す', () => {
    const { ctx } = makeCtx();
    const view = mount(
      renderDocumentsView(
        makeState({
          records: [
            makeDoc({ documentId: 'doc-1', filename: 'active.pdf' }),
            makeDoc({
              documentId: 'doc-2',
              filename: 'excluded.pdf',
              excluded: true,
              exclusionReason: 'duplicate',
            }),
          ],
          studies: [makeStudy()],
        }),
        ctx,
      ),
    );
    const details = view.querySelector('.documents__excluded') as HTMLDetailsElement;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')?.textContent).toBe('除外済み (1)');
    // アクティブ側の filename には excluded.pdf は出ない
    expect(
      Array.from(view.querySelectorAll('.documents__docs-table:not(.documents__docs-table--excluded) .documents__doc-filename')).map((n) => n.textContent),
    ).toEqual(['active.pdf']);
    expect(details.querySelector('.documents__doc-filename')?.textContent).toBe('excluded.pdf');
    expect(details.querySelector('.documents__doc-reason')?.textContent).toBe('重複');
  });

  test('除外理由未入力の除外済み文書は「理由未入力」を表示し、解除ボタンで onRestoreDocument(documentId) を呼ぶ', () => {
    const { ctx, callbacks } = makeCtx();
    const view = mount(
      renderDocumentsView(
        makeState({
          records: [
            makeDoc({ documentId: 'doc-1', excluded: true, exclusionReason: null }),
          ],
          studies: [makeStudy()],
        }),
        ctx,
      ),
    );
    expect(view.querySelector('.documents__doc-reason')?.textContent).toBe('理由未入力');
    const restore = view.querySelector('.documents__restore-doc') as HTMLButtonElement;
    expect(restore.textContent).toBe('解除');
    restore.click();
    expect(callbacks.onRestoreDocument).toHaveBeenCalledWith('doc-1');
  });

  test('除外済み一覧はメモ（exclusionNote）を表示する（issue #181 PR レビュー対応）', () => {
    const { ctx } = makeCtx();
    const view = mount(
      renderDocumentsView(
        makeState({
          records: [
            makeDoc({
              documentId: 'doc-1',
              excluded: true,
              exclusionReason: 'duplicate',
              exclusionNote: '別コホートの重複報告',
            }),
          ],
          studies: [makeStudy()],
        }),
        ctx,
      ),
    );
    expect(view.querySelector('.documents__doc-note')?.textContent).toBe('別コホートの重複報告');
  });

  test('exclusionNote が null の除外済み文書は「–」を表示する', () => {
    const { ctx } = makeCtx();
    const view = mount(
      renderDocumentsView(
        makeState({
          records: [
            makeDoc({
              documentId: 'doc-1',
              excluded: true,
              exclusionReason: 'duplicate',
              exclusionNote: null,
            }),
          ],
          studies: [makeStudy()],
        }),
        ctx,
      ),
    );
    expect(view.querySelector('.documents__doc-note')?.textContent).toBe('–');
  });

  test('exclusionDialog が null なら描画しない', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(makeState({ records: [makeDoc()], studies: [makeStudy()] }), ctx);
    expect(view.querySelector('#exclusion-dialog')).toBeNull();
  });

  test('除外ダイアログ（study scope）: タイトル・本文・ヒント文を表示し、理由未選択で確定ボタンが無効', () => {
    const { ctx, callbacks } = makeCtx();
    const view = mount(
      renderDocumentsView(
        makeState({
          exclusionDialog: {
            scope: 'study',
            targetId: 'study-1',
            targetLabel: 'Smith 2020',
            reason: null,
            note: '',
          },
        }),
        ctx,
      ),
    );
    const dialog = view.querySelector('#exclusion-dialog');
    expect(dialog?.getAttribute('role')).toBe('alertdialog');
    expect(dialog?.getAttribute('aria-labelledby')).toBe('exclusion-dialog-title');
    expect(view.querySelector('#exclusion-dialog-title')?.textContent).toBe(
      'study を抽出候補から除外しますか？',
    );
    expect(dialog?.textContent).toContain('「Smith 2020」を抽出候補から除外します。');
    expect(view.querySelector('#exclusion-reason-hint')?.textContent).toBe(
      'study 単位の除外は理由の選択が必須です。',
    );
    expect((view.querySelector('#exclusion-confirm') as HTMLButtonElement).disabled).toBe(true);

    const select = view.querySelector('#exclusion-reason') as HTMLSelectElement;
    expect(select.value).toBe('');
    const options = Array.from(select.querySelectorAll('option'));
    expect(options.map((o) => o.getAttribute('value'))).toEqual([
      '',
      'ineligible',
      'duplicate',
      'mis_imported',
      'on_hold',
      'other',
    ]);
    expect(options[0]?.textContent).toBe('（理由を選択）');
    expect(options[2]?.textContent).toBe('重複');

    select.value = 'duplicate';
    select.dispatchEvent(new Event('change'));
    expect(callbacks.onUpdateExclusionDialog).toHaveBeenCalledWith({ reason: 'duplicate' });

    const note = view.querySelector('#exclusion-note') as HTMLTextAreaElement;
    note.value = '重複のため';
    note.dispatchEvent(new Event('input'));
    expect(callbacks.onUpdateExclusionDialog).toHaveBeenCalledWith({ note: '重複のため' });

    (view.querySelector('#exclusion-cancel') as HTMLButtonElement).click();
    expect(callbacks.onCancelExclusion).toHaveBeenCalledTimes(1);
  });

  test('除外ダイアログ（study scope）: 理由選択済みなら確定ボタンが有効になり、クリックで onConfirmExclusion を呼ぶ', () => {
    const { ctx, callbacks } = makeCtx();
    const view = mount(
      renderDocumentsView(
        makeState({
          exclusionDialog: {
            scope: 'study',
            targetId: 'study-1',
            targetLabel: 'Smith 2020',
            reason: 'duplicate',
            note: '',
          },
        }),
        ctx,
      ),
    );
    const confirm = view.querySelector('#exclusion-confirm') as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    const select = view.querySelector('#exclusion-reason') as HTMLSelectElement;
    expect(select.value).toBe('duplicate');
    confirm.click();
    expect(callbacks.onConfirmExclusion).toHaveBeenCalledTimes(1);

    // 選択を空へ戻すと reason: null で通知する
    select.value = '';
    select.dispatchEvent(new Event('change'));
    expect(callbacks.onUpdateExclusionDialog).toHaveBeenCalledWith({ reason: null });
  });

  test('除外ダイアログ（document scope）: タイトルが文書向けで、理由未選択でも確定ボタンは有効', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(
      makeState({
        exclusionDialog: {
          scope: 'document',
          targetId: 'doc-1',
          targetLabel: 'smith2020.pdf',
          reason: null,
          note: '',
        },
      }),
      ctx,
    );
    expect(view.querySelector('#exclusion-dialog-title')?.textContent).toBe(
      '文書を抽出候補から除外しますか？',
    );
    expect(view.querySelector('#exclusion-reason-hint')).toBeNull();
    expect((view.querySelector('#exclusion-confirm') as HTMLButtonElement).disabled).toBe(false);
  });

  test('除外ダイアログ: excluding 中は確定・キャンセルの両方を無効化する', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(
      makeState({
        exclusionDialog: {
          scope: 'document',
          targetId: 'doc-1',
          targetLabel: 'smith2020.pdf',
          reason: null,
          note: '',
        },
        excluding: true,
      }),
      ctx,
    );
    expect((view.querySelector('#exclusion-confirm') as HTMLButtonElement).disabled).toBe(true);
    expect((view.querySelector('#exclusion-cancel') as HTMLButtonElement).disabled).toBe(true);
  });
});

// tiab-review 採用リスト取り込みカード（issue #68・ui-states.md §3）
describe('renderDocumentsView: tiab-review 取り込みカード', () => {
  function tiabState(patch: Partial<TiabImportState> = {}): TiabImportState {
    return {
      open: true,
      sheetInput: '',
      loading: false,
      error: null,
      accessDenied: false,
      keyClosed: false,
      plan: null,
      applying: false,
      result: null,
      ...patch,
    };
  }

  function makePlan(overrides: Partial<TiabImportPlan> = {}): TiabImportPlan {
    return {
      phase: 'fulltext',
      totalReferences: 3,
      includeCount: 2,
      orIncludeCount: 2,
      adjudicationExcluded: [],
      notCandidateExcluded: [],
      items: [
        {
          refId: 'r1',
          title: 'T1',
          studyLabel: 'Smith (2020)',
          status: 'update',
          matchedFilenames: ['smith2020.pdf'],
        },
        {
          refId: 'r2',
          title: 'T2',
          studyLabel: 'Doe (2021)',
          status: 'unmatched',
          matchedFilenames: [],
        },
      ],
      studyUpdates: [makeStudy({ studyLabel: 'Smith (2020)' })],
      documentUpdates: [],
      ...overrides,
    };
  }

  test('ページの作り直し中は候補からの統合と tiab の反映も無効にする', () => {
    const { ctx } = makeCtx();
    const state = makeState({
      respecifying: true, tiabImport: tiabState({ plan: makePlan() }),
      studies: [makeStudy({ registrationId: 'NCT01234567' }),
        makeStudy({ studyId: 'other', registrationId: 'NCT01234567' })],
      records: [makeDoc(), makeDoc({ documentId: 'other-doc', studyId: 'other' })],
    });
    const view = renderDocumentsView(state, ctx);
    expect(view.querySelector<HTMLButtonElement>('.documents__candidate-merge')?.disabled).toBe(true);
    expect(view.querySelector<HTMLButtonElement>('#tiab-apply')?.disabled).toBe(true);
  });

  test('キー未開封は状態メッセージだけを表示し、採用リストと件数と警告を出さない', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(makeState({ tiabImport: tiabState({ keyClosed: true, plan: makePlan() }) }), ctx);
    expect(view.querySelector('#tiab-key-closed')?.getAttribute('role')).toBe('status');
    expect(view.querySelector('#tiab-key-closed')?.textContent).toBe(t('documents.tiabKeyClosed'));
    for (const id of ['tiab-error', 'tiab-summary', 'tiab-or-summary', 'tiab-plan', 'tiab-apply', 'tiab-adjudication-warning', 'tiab-not-candidate-warning']) {
      expect(view.querySelector('#' + id)).toBeNull();
    }
  });

  test('閉: 導線ボタンのみ表示し、クリックで onTiabOpen（取り込み中は disabled）', () => {
    const { ctx, callbacks } = makeCtx();
    const view = renderDocumentsView(makeState(), ctx);
    const open = view.querySelector('#documents-tiab-open') as HTMLButtonElement;
    expect(open).not.toBeNull();
    expect(view.querySelector('#documents-tiab')).toBeNull();
    open.click();
    expect(callbacks.onTiabOpen).toHaveBeenCalledTimes(1);

    const importing = renderDocumentsView(makeState({ importing: true }), ctx);
    expect((importing.querySelector('#documents-tiab-open') as HTMLButtonElement).disabled).toBe(true);
  });

  test('プロジェクト未選択なら導線ボタン自体を出さない', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(makeState({}, false), ctx);
    expect(view.querySelector('#documents-tiab-open')).toBeNull();
  });

  test('開: 入力 + プレビュー / 閉じるボタン。プレビューは入力値を渡し、閉じるは onTiabClose', () => {
    const { ctx, callbacks } = makeCtx();
    const view = renderDocumentsView(
      makeState({ tiabImport: tiabState({ sheetInput: 'restored' }) }),
      ctx,
    );
    const input = view.querySelector('#tiab-sheet-input') as HTMLInputElement;
    expect(input.value).toBe('restored');
    input.value = 'https://docs.google.com/spreadsheets/d/abc/edit';
    (view.querySelector('#tiab-preview') as HTMLButtonElement).click();
    expect(callbacks.onTiabPreview).toHaveBeenCalledWith(
      'https://docs.google.com/spreadsheets/d/abc/edit',
    );
    (view.querySelector('#tiab-close') as HTMLButtonElement).click();
    expect(callbacks.onTiabClose).toHaveBeenCalledTimes(1);
  });

  test('読み込み中: #tiab-loading を表示しボタンを無効化する', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(makeState({ tiabImport: tiabState({ loading: true }) }), ctx);
    expect(view.querySelector('#tiab-loading')?.textContent).toBe(
      'tiab-review のシートを読み込んでいます…',
    );
    expect((view.querySelector('#tiab-preview') as HTMLButtonElement).disabled).toBe(true);
    expect((view.querySelector('#tiab-close') as HTMLButtonElement).disabled).toBe(true);
  });

  test('エラー: role=alert のインラインエラーを表示する（accessDenied でなければ許可ボタンは出さない）', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(
      makeState({ tiabImport: tiabState({ error: 'タブが見つかりません' }) }),
      ctx,
    );
    const error = view.querySelector('#tiab-error');
    expect(error?.getAttribute('role')).toBe('alert');
    expect(error?.textContent).toBe('タブが見つかりません');
    expect(view.querySelector('#tiab-grant-access')).toBeNull();
  });

  // アクセス拒否からの Picker 許可導線（issue #142・selectProject 側 #130 とトンマナを揃える）
  test('エラー: accessDenied なら「Google で許可する」ボタンを表示し、クリックで disabled 化 + onTiabGrantAccess', () => {
    const { ctx, callbacks } = makeCtx();
    const view = renderDocumentsView(
      makeState({
        tiabImport: tiabState({
          error: 'このスプレッドシートを開く権限がまだありません（共有シートの場合は Picker での許可が必要です）',
          accessDenied: true,
        }),
      }),
      ctx,
    );
    const grant = view.querySelector('#tiab-grant-access') as HTMLButtonElement;
    expect(grant).not.toBeNull();
    expect(grant.textContent).toBe('Google で許可する');
    expect(grant.disabled).toBe(false);
    grant.click();
    expect(grant.disabled).toBe(true);
    expect(callbacks.onTiabGrantAccess).toHaveBeenCalledTimes(1);
  });

  test('プレビュー: サマリ + 一覧テーブル + 状態バッジ + 実行ボタン（クリックで onTiabApply）', () => {
    const { ctx, callbacks } = makeCtx();
    const view = renderDocumentsView(makeState({ tiabImport: tiabState({ plan: makePlan() }) }), ctx);
    expect(view.querySelector('#tiab-summary')?.textContent).toBe(
      '裁定を反映した採用件数（取り込む件数）2 件（全文スクリーニングの判定・全 3 件中）: 反映 1 件 / 適用済み 0 件 / PDF 未取り込み 1 件',
    );
    const rows = view.querySelectorAll('#tiab-plan tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('Smith (2020)');
    expect(rows[0]?.textContent).toContain('smith2020.pdf');
    expect(rows[0]?.querySelector('.documents__tiab-status--update')?.textContent).toBe('反映');
    expect(rows[1]?.textContent).toContain('—');
    expect(rows[1]?.querySelector('.documents__tiab-status--unmatched')?.textContent).toBe(
      'PDF 未取り込み',
    );
    const apply = view.querySelector('#tiab-apply') as HTMLButtonElement;
    expect(apply.disabled).toBe(false);
    apply.click();
    expect(callbacks.onTiabApply).toHaveBeenCalledTimes(1);
  });

  test('裁定との差分を表示しても反映でき、タイトルはテキストとして表示する', () => {
    const { ctx, callbacks } = makeCtx();
    const plan = makePlan({
      orIncludeCount: 3,
      adjudicationExcluded: [{
        refId: 'excluded', title: '<b>裁定で除外</b>', year: null,
        authors: null, doi: null, pmid: null, fulltextUrl: null, fulltextSet: null, relatedRefId: null, duplicateOf: null,
      }],
    });
    const view = renderDocumentsView(makeState({ tiabImport: tiabState({ plan }) }), ctx);
    expect(view.querySelector('#tiab-or-summary')?.textContent).toBe('OR 合議なら採用になる件数: 3 件');
    expect(view.querySelector('#tiab-adjudication-warning')?.getAttribute('role')).toBe('alert');
    expect(view.querySelector('#tiab-adjudication-excluded li')?.textContent).toBe('<b>裁定で除外</b>');
    expect(view.querySelector('#tiab-adjudication-excluded b')).toBeNull();
    expect(view.querySelector('#tiab-adjudication-warning')?.lastElementChild?.textContent).toContain(
      '既存の study は自動除外されません',
    );
    const apply = view.querySelector('#tiab-apply') as HTMLButtonElement;
    expect(apply.disabled).toBe(false);
    apply.click();
    expect(callbacks.onTiabApply).toHaveBeenCalledTimes(1);
  });

  test('裁定反映後が 0 件でも差分を表示し、件数一致なら警告を出さない', () => {
    const { ctx } = makeCtx();
    const empty = makePlan({ items: [], includeCount: 0, adjudicationExcluded: [{
      refId: 'r', title: 'Excluded', year: null, authors: null, doi: null, pmid: null,
      fulltextUrl: null, fulltextSet: null, relatedRefId: null, duplicateOf: null,
    }] });
    const view = renderDocumentsView(makeState({ tiabImport: tiabState({ plan: empty }) }), ctx);
    expect(view.querySelector('#tiab-adjudication-warning')).not.toBeNull();
    const equal = renderDocumentsView(makeState({ tiabImport: tiabState({ plan: makePlan() }) }), ctx);
    expect(equal.querySelector('#tiab-adjudication-warning')).toBeNull();
    expect(equal.textContent).not.toContain('既存の study は自動除外されません');
    expect(equal.querySelector('#tiab-or-summary')).not.toBeNull();
  });

  test('候補外の警告は裁定と別に件数・題名を示し、取り込みを妨げない', () => {
    const { ctx } = makeCtx();
    const plan = makePlan({ orIncludeCount: 3, notCandidateExcluded: [{
      refId: 'r', title: '<b>候補外</b>', year: null, authors: null, doi: null, pmid: null,
      fulltextUrl: null, fulltextSet: null, relatedRefId: null, duplicateOf: null,
    }] });
    const view = renderDocumentsView(makeState({ tiabImport: tiabState({ plan }) }), ctx);
    expect(view.querySelector('#tiab-not-candidate-warning')?.getAttribute('role')).toBe('alert');
    expect(view.querySelector('#tiab-not-candidate-warning')?.textContent).toContain('1 件');
    expect(view.querySelector('#tiab-not-candidate-excluded li')?.textContent).toBe('<b>候補外</b>');
    expect(view.querySelector('#tiab-not-candidate-excluded b')).toBeNull();
    expect(view.querySelector('#tiab-adjudication-warning')).toBeNull();
    expect((view.querySelector('#tiab-apply') as HTMLButtonElement).disabled).toBe(false);
    const empty = renderDocumentsView(makeState({ tiabImport: tiabState({ plan: makePlan() }) }), ctx);
    expect(empty.querySelector('#tiab-not-candidate-warning')).toBeNull();
  });

  test('プレビュー: TiAb 相のサマリ表記・反映 0 件は実行ボタンを無効化する', () => {
    const { ctx } = makeCtx();
    const plan = makePlan({
      phase: 'tiab',
      studyUpdates: [],
      documentUpdates: [],
      items: [
        {
          refId: 'r1',
          title: 'T1',
          studyLabel: 'Smith (2020)',
          status: 'already',
          matchedFilenames: ['smith2020.pdf'],
        },
      ],
      includeCount: 1,
    });
    const view = renderDocumentsView(makeState({ tiabImport: tiabState({ plan }) }), ctx);
    expect(view.querySelector('#tiab-summary')?.textContent).toContain(
      'タイトル・抄録スクリーニングの判定',
    );
    expect(view.querySelector('.documents__tiab-status--already')?.textContent).toBe('適用済み');
    expect((view.querySelector('#tiab-apply') as HTMLButtonElement).disabled).toBe(true);
  });

  test('プレビュー: include 0 件は案内のみ（テーブル・実行ボタンなし）', () => {
    const { ctx } = makeCtx();
    const plan = makePlan({ items: [], includeCount: 0, studyUpdates: [], documentUpdates: [] });
    const view = renderDocumentsView(makeState({ tiabImport: tiabState({ plan }) }), ctx);
    expect(view.querySelector('#tiab-plan-empty')?.textContent).toContain(
      'include の文献が見つかりませんでした',
    );
    expect(view.querySelector('#tiab-plan')).toBeNull();
    expect(view.querySelector('#tiab-apply')).toBeNull();
  });

  test('反映中: 実行ボタンが「反映しています…」で disabled', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(
      makeState({ tiabImport: tiabState({ plan: makePlan(), applying: true }) }),
      ctx,
    );
    const apply = view.querySelector('#tiab-apply') as HTMLButtonElement;
    expect(apply.textContent).toBe('反映しています…');
    expect(apply.disabled).toBe(true);
  });

  test('結果: role=status で件数サマリを表示する（未紐付け 0 件なら注記なし）', () => {
    const { ctx } = makeCtx();
    const withUnmatched = renderDocumentsView(
      makeState({
        tiabImport: tiabState({ result: { studiesUpdated: 2, documentsUpdated: 3, unmatched: 1 } }),
      }),
      ctx,
    );
    const result = withUnmatched.querySelector('#tiab-result');
    expect(result?.getAttribute('role')).toBe('status');
    expect(result?.textContent).toBe(
      'study_label 2 件を更新し、DOI / PMID を 3 文書に転記しました（PDF 未取り込み 1 件）',
    );

    const noUnmatched = renderDocumentsView(
      makeState({
        tiabImport: tiabState({ result: { studiesUpdated: 1, documentsUpdated: 0, unmatched: 0 } }),
      }),
      ctx,
    );
    expect(noUnmatched.querySelector('#tiab-result')?.textContent).toBe(
      'study_label 1 件を更新し、DOI / PMID を 0 文書に転記しました',
    );
  });
});

// tiab-review 引き継ぎパネル（S1 #popup-tiab-handoff からの継続。ui-states.md §3 / ※Q2）
describe('renderDocumentsView: tiab-review 引き継ぎパネル', () => {
  function handoffState(patch: Partial<TiabHandoffState> = {}): TiabHandoffState {
    return { tiabSheetId: 'tiab-sheet-xyz', running: false, error: null, ...patch };
  }

  test('tiabHandoff が null（既定）ならパネルを描画しない', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(
      makeState({ records: [makeDoc()], studies: [makeStudy()] }),
      ctx,
    );
    expect(view.querySelector('#documents-tiab-handoff')).toBeNull();
  });

  test('通常表示: 見出し・リード・両ボタンが活性でクリックが各コールバックを呼ぶ（tiab カードより上に描画）', () => {
    const { ctx, callbacks } = makeCtx();
    const view = renderDocumentsView(makeState({ tiabHandoff: handoffState() }), ctx);

    const panel = view.querySelector('#documents-tiab-handoff');
    expect(panel).not.toBeNull();
    expect(panel?.querySelector('h3')?.textContent).toBe('tiab-review 引き継ぎの続き');

    // tiab カード（#documents-tiab-open）より前に描画される
    const children = Array.from(view.children);
    const handoffIndex = children.findIndex((c) => c.id === 'documents-tiab-handoff');
    const cardIndex = children.findIndex((c) => c.querySelector('#documents-tiab-open') !== null);
    expect(handoffIndex).toBeGreaterThanOrEqual(0);
    expect(cardIndex).toBeGreaterThan(handoffIndex);

    const importButton = view.querySelector('#tiab-handoff-import') as HTMLButtonElement;
    const dismissButton = view.querySelector('#tiab-handoff-dismiss') as HTMLButtonElement;
    expect(importButton.disabled).toBe(false);
    expect(dismissButton.disabled).toBe(false);
    expect(view.querySelector('#tiab-handoff-running')).toBeNull();
    expect(view.querySelector('#tiab-handoff-error')).toBeNull();

    importButton.click();
    expect(callbacks.onTiabHandoffImport).toHaveBeenCalledTimes(1);
    dismissButton.click();
    expect(callbacks.onTiabHandoffDismiss).toHaveBeenCalledTimes(1);
  });

  test('running 中: 両ボタンを disabled にし role=status の実行中表示を出す', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(
      makeState({ tiabHandoff: handoffState({ running: true }) }),
      ctx,
    );
    expect((view.querySelector('#tiab-handoff-import') as HTMLButtonElement).disabled).toBe(true);
    expect((view.querySelector('#tiab-handoff-dismiss') as HTMLButtonElement).disabled).toBe(true);
    const running = view.querySelector('#tiab-handoff-running');
    expect(running?.getAttribute('role')).toBe('status');
    expect(running?.textContent).toBe('tiab-review の fulltext を確認しています…');
  });

  test('通常取り込み中（documents.importing）は import ボタンだけ disabled にする（dismiss は活性のまま）', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(
      makeState({ tiabHandoff: handoffState(), importing: true }),
      ctx,
    );
    expect((view.querySelector('#tiab-handoff-import') as HTMLButtonElement).disabled).toBe(true);
    expect((view.querySelector('#tiab-handoff-dismiss') as HTMLButtonElement).disabled).toBe(false);
  });

  test('tiab カードの読込中（tiabImport.loading）は import ボタンだけ disabled にする（runTiabHandoffImport のガードと揃える）', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(
      makeState({
        tiabHandoff: handoffState(),
        tiabImport: { ...createInitialState().documents.tiabImport, loading: true },
      }),
      ctx,
    );
    expect((view.querySelector('#tiab-handoff-import') as HTMLButtonElement).disabled).toBe(true);
    expect((view.querySelector('#tiab-handoff-dismiss') as HTMLButtonElement).disabled).toBe(false);
  });

  test('tiab カードの反映中（tiabImport.applying）は import ボタンだけ disabled にする（runTiabHandoffImport のガードと揃える）', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(
      makeState({
        tiabHandoff: handoffState(),
        tiabImport: { ...createInitialState().documents.tiabImport, applying: true },
      }),
      ctx,
    );
    expect((view.querySelector('#tiab-handoff-import') as HTMLButtonElement).disabled).toBe(true);
    expect((view.querySelector('#tiab-handoff-dismiss') as HTMLButtonElement).disabled).toBe(false);
  });

  test('エラーあり: role=alert でエラー文言を表示する（パネル自体は残る）', () => {
    const { ctx } = makeCtx();
    const view = renderDocumentsView(
      makeState({ tiabHandoff: handoffState({ error: 'include に Drive 上の fulltext PDF が見つかりませんでした' }) }),
      ctx,
    );
    const error = view.querySelector('#tiab-handoff-error');
    expect(error?.getAttribute('role')).toBe('alert');
    expect(error?.textContent).toBe('include に Drive 上の fulltext PDF が見つかりませんでした');
    expect((view.querySelector('#tiab-handoff-import') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('renderDocumentsView（表示言語 en。issue #93）', () => {
  afterEach(() => {
    setUiLanguage('ja');
  });

  test('見出し・注意書き・進捗ラベル・role option が en で描画される', () => {
    setUiLanguage('en');
    const { ctx } = makeCtx();
    const view = renderDocumentsView(
      makeState({
        records: [makeDoc()],
        studies: [makeStudy()],
        importRows: [{ key: 'k1', filename: 'a.pdf', status: 'done', detail: null }],
      }),
      ctx,
    );
    expect(view.querySelector('h2')?.textContent).toBe('Document import & grouping');
    expect(view.textContent).toContain(
      "When you use the AI features, the text of imported PDFs (page images for scanned PDFs) is sent to the LLM API you configured. The only other external destination is your own Google Drive / Sheets. Check the publisher's terms of use and the provider's terms.",
    );
    expect(view.querySelector('#documents-import')?.textContent).toBe(
      'Choose PDFs / a folder from Drive',
    );
    expect(view.querySelector('.documents__progress-status')?.textContent).toBe('Done');
    expect(
      view.querySelector('.documents__role-select option[value="article"]')?.textContent,
    ).toBe('Main article');
  });

  test('統合ダイアログ・読み込みエラーも en で描画される', () => {
    setUiLanguage('en');
    const { ctx } = makeCtx();
    const dialogView = renderDocumentsView(
      makeState({
        records: [makeDoc()],
        studies: [makeStudy()],
        mergeDialog: {
          studyIds: ['study-1', 'study-2'],
          label: 'Smith 2020',
          registrationId: '',
          hasExtractedData: true,
        },
      }),
      ctx,
    );
    expect(dialogView.querySelector('#merge-dialog-title')?.textContent).toBe(
      'Merge these studies?',
    );
    expect(dialogView.querySelector('#merge-warning')?.textContent).toContain('Re-extraction');

    const errorView = renderDocumentsView(makeState({ loadError: 'HTTP 500' }), ctx);
    expect(errorView.querySelector('#documents-load-error')?.textContent).toBe(
      'Failed to load the list: HTTP 500',
    );
  });

  // 除外理由ラベルも role option（documents.roleArticle 等）と同じ i18n 経由にした（issue #181 修正）
  test('除外理由ラベル（除外済みセクション + 除外ダイアログの select）も en で描画される', () => {
    setUiLanguage('en');
    const { ctx } = makeCtx();
    const excludedView = renderDocumentsView(
      makeState({
        records: [makeDoc({ excluded: true, exclusionReason: 'duplicate' })],
        studies: [makeStudy()],
      }),
      ctx,
    );
    expect(excludedView.querySelector('.documents__doc-reason')?.textContent).toBe('Duplicate');

    const dialogView = renderDocumentsView(
      makeState({
        exclusionDialog: {
          scope: 'study',
          targetId: 'study-1',
          targetLabel: 'Smith 2020',
          reason: null,
          note: '',
        },
      }),
      ctx,
    );
    const select = dialogView.querySelector('#exclusion-reason') as HTMLSelectElement;
    const options = Array.from(select.querySelectorAll('option'));
    expect(options.map((o) => o.textContent)).toEqual([
      '(Select a reason)',
      'Determined ineligible',
      'Duplicate',
      'Imported by mistake',
      'On hold',
      'Other (add free text)',
    ]);
  });
});

describe('統合時の担当セット選択', () => {
  function fixture() {
    const state = makeState({
      records: [makeDoc(), makeDoc({ documentId: 'doc-2', studyId: 'study-2' })],
      studies: [
        makeStudy({ reviewSet: 'group-2' }),
        makeStudy({ studyId: 'study-2', reviewSet: 'group-1' }),
      ],
      mergeDialog: {
        studyIds: ['study-2', 'study-1'],
        label: '統合',
        registrationId: '',
        hasExtractedData: false,
      },
    });
    state.reviewSets.sets = ['group-1', 'group-2'].map((setId) => ({
      setId,
      studyIds: [setId === 'group-1' ? 'study-2' : 'study-1'],
      reviewerEmails: [],
      seed: null,
      updatedBy: 'owner@example.com',
      updatedAt: 't0',
    }));
    return state;
  }
  test('最初に取り込まれたセットを既定にし、選択・解除をコールバックへ渡す', () => {
    const { ctx, callbacks } = makeCtx();
    const state = fixture();
    const view = renderDocumentsView(state, ctx);
    const select = view.querySelector('#merge-review-set') as HTMLSelectElement;
    expect(select.value).toBe('group-2');
    expect([...select.options].map((option) => option.value)).toEqual(['', 'group-2', 'group-1']);
    select.value = 'group-1';
    select.dispatchEvent(new Event('change'));
    expect(callbacks.onUpdateMergeReviewSet).toHaveBeenCalledWith('group-1');
    select.value = '';
    select.dispatchEvent(new Event('change'));
    expect(callbacks.onUpdateMergeReviewSet).toHaveBeenLastCalledWith(null);
    state.documents.mergeDialog!.reviewSet = null;
    state.documents.merging = true;
    const cleared = renderDocumentsView(state, ctx).querySelector(
      '#merge-review-set',
    ) as HTMLSelectElement;
    expect(cleared.value).toBe('');
    expect(cleared.disabled).toBe(true);
  });
  test('同じ値・未有効・すべて未割当なら選択欄を出さない', () => {
    const { ctx } = makeCtx();
    const state = fixture();
    state.reviewSets.sets![0]!.studyIds = [];
    state.reviewSets.sets![1]!.studyIds = ['study-1', 'study-2'];
    expect(renderDocumentsView(state, ctx).querySelector('#merge-review-set')).toBeNull();
    state.documents.studies![1]!.reviewSet = null;
    state.reviewSets.sets = [];
    expect(renderDocumentsView(state, ctx).querySelector('#merge-review-set')).toBeNull();
    state.reviewSets.sets = [
      {
        setId: 'group-2',
        studyIds: [],
        reviewerEmails: [],
        seed: null,
        updatedBy: 'owner@example.com',
        updatedAt: 't0',
      },
    ];
    state.documents.studies![0]!.reviewSet = null;
    expect(renderDocumentsView(state, ctx).querySelector('#merge-review-set')).toBeNull();
  });
  test('元セットに null・空文字があっても未割当の選択肢を重複させない', () => {
    const { ctx } = makeCtx();
    const state = fixture();
    state.documents.studies![1]!.reviewSet = null;
    state.reviewSets.sets![0]!.studyIds = [];
    expect(
      renderDocumentsView(state, ctx).querySelectorAll('#merge-review-set option'),
    ).toHaveLength(2);
    state.documents.studies![1]!.reviewSet = '';
    expect(
      renderDocumentsView(state, ctx).querySelectorAll('#merge-review-set option'),
    ).toHaveLength(2);
  });
});

test('確認中の進捗・ページ指定の初期値・行別エラー・操作を表示する', () => {
  const { ctx, callbacks } = makeCtx();
  const state = makeState({
    importing: true,
    importRows: [{ key: 'd', filename: 'd.pdf', status: 'check', detail: null }],
    pageRangeDialog: { rows: [
      { key: 'a', filename: 'a.pdf', total: 21, mode: 'all', input: '', error: null },
      { key: 'b', filename: 'b.pdf', total: 22, mode: 'pages', input: 'x', error: 'format' },
      { key: 'c', filename: 'c.pdf', total: 23, mode: 'pages', input: '24', error: 'bounds' },
    ] },
  });
  const view = renderDocumentsView(state, ctx);
  expect(view.textContent).toContain('ページ数を確認中…');
  const dialog = view.querySelector('#page-range-dialog')!;
  expect(dialog.getAttribute('role')).toBe('alertdialog');
  expect(dialog.textContent).toContain('a.pdf（全 21 ページ）');
  expect(dialog.querySelector<HTMLInputElement>('#page-range-0-all')?.checked).toBe(true);
  expect(dialog.querySelector<HTMLInputElement>('#page-range-0-input')?.disabled).toBe(true);
  expect(dialog.querySelector('#page-range-1-error')?.textContent).toContain('1-2, 5');
  expect(dialog.querySelector('#page-range-2-error')?.textContent).toContain('1〜23');
  dialog.querySelector('#page-range-0-pages')!.dispatchEvent(new Event('change'));
  expect(callbacks.onPageRange).toHaveBeenCalledWith({ key: 'a', patch: { mode: 'pages' } });
  const input = dialog.querySelector<HTMLInputElement>('#page-range-1-input')!;
  expect(input.disabled).toBe(false);
  expect(input.value).toBe('x');
  input.value = '1-2';
  input.dispatchEvent(new Event('input'));
  expect(callbacks.onPageRange).toHaveBeenCalledWith({ key: 'b', patch: { input: '1-2' } });
  dialog.querySelector<HTMLButtonElement>('#page-range-confirm')!.click();
  dialog.querySelector<HTMLButtonElement>('#page-range-cancel')!.click();
  expect(callbacks.onPageRange).toHaveBeenCalledWith('confirm');
  expect(callbacks.onPageRange).toHaveBeenCalledWith('cancel');
});

describe('ページの指定し直し', () => {
  const respecifyDialog = {
    documentId: 'doc-1', filename: 'smith2020.pdf', total: 10, input: '3-4,6-10',
    mode: 'drop' as const, error: null,
  };

  test('操作列は使用可否と理由を表示し、除外済みの行にはボタンを出さない', () => {
    const { ctx, callbacks } = makeCtx();
    const state = makeState({
      studies: [makeStudy()],
      records: [makeDoc(), makeDoc({ pageCount: 1 }), makeDoc({ pageCount: null }), makeDoc({ excluded: true })],
    });
    const view = renderDocumentsView(state, ctx);
    const buttons = view.querySelectorAll<HTMLButtonElement>('.documents__respecify-doc');
    expect(Array.from(buttons, (b) => b.disabled)).toEqual([false, true, true]);
    expect(buttons[0]?.getAttribute('aria-label')).toContain('smith2020.pdf');
    buttons[0]!.click();
    expect(callbacks.onRespecifyPages).toHaveBeenCalledWith({ open: 'doc-1' });
    expect(view.textContent).toContain(t('documents.respecifyOnePage'));
    expect(view.textContent).toContain(t('documents.respecifyUnknownPages'));
    expect(view.querySelector('.documents__excluded .documents__respecify-doc')).toBeNull();
    state.documents.importing = true;
    const busy = renderDocumentsView(state, ctx);
    expect(busy.querySelector('.documents__respecify-doc:enabled')).toBeNull();
    expect(busy.textContent).not.toContain(t('documents.respecifyOnePage'));
  });

  test('抽出済みの警告と外す指定のプレビューを表示し、入力とボタンを配線する', () => {
    const { ctx, callbacks } = makeCtx();
    const state = makeState({
      respecifyDialog, studies: [makeStudy()], records: [makeDoc()], extractedStudyIds: ['study-1'],
    });
    const view = mount(renderDocumentsView(state, ctx));
    expect(view.querySelector('#respecify-warning')?.textContent).toBe(t('documents.respecifyWarning'));
    expect(view.querySelector('#respecify-preview')?.textContent).toContain('1-2, 5（3 ページ）');
    view.querySelector<HTMLInputElement>('#respecify-mode-keep')!.click();
    const input = view.querySelector<HTMLInputElement>('#respecify-input')!;
    input.value = '2';
    input.dispatchEvent(new Event('input'));
    view.querySelector<HTMLButtonElement>('#respecify-confirm')!.click();
    view.querySelector<HTMLButtonElement>('#respecify-cancel')!.click();
    expect(callbacks.onRespecifyPages.mock.calls).toEqual([
      [{ patch: { mode: 'keep' } }], [{ patch: { input: '2' } }], ['confirm'], ['cancel'],
    ]);
    state.documents.extractedStudyIds = [];
    state.documents.respecifyDialog = { ...respecifyDialog, input: '', error: '入力エラー' };
    const invalid = renderDocumentsView(state, ctx);
    expect(invalid.querySelector('#respecify-preview')?.textContent).toBe('');
    expect(invalid.querySelector('#respecify-warning')).toBeNull();
    expect(invalid.querySelector('#respecify-error')?.textContent).toBe('入力エラー');
    expect(invalid.querySelector('#respecify-input')?.getAttribute('aria-describedby')).toContain('respecify-error');
    expect(invalid.querySelector('#respecify-input')?.getAttribute('aria-invalid')).toBe('true');
    state.documents.records = null;
    expect(renderDocumentsView(state, ctx).querySelector('#respecify-warning')).toBeNull();
  });

  test('作り直し中は一覧・確認欄・取り込みの操作を無効にする', () => {
    const { ctx } = makeCtx();
    const state = makeState({
      respecifyDialog, respecifying: true,
      studies: [makeStudy(), makeStudy({ studyId: 'study-2' })],
      records: [makeDoc(), makeDoc({ studyId: 'study-2', excluded: true })],
      tiabHandoff: { tiabSheetId: 'sheet', running: false, error: null },
    });
    state.documents.tiabImport = { ...state.documents.tiabImport, open: true };
    const view = renderDocumentsView(state, ctx);
    expect(view.querySelector('#respecify-confirm')?.textContent).toBe(t('documents.respecifyRunning'));
    // select を無効にしても jsdom は中の option を :enabled に数えるので、操作部だけを見る
    const enabled = [...view.querySelectorAll<HTMLInputElement>(['#documents-list', '#respecify-dialog', '#documents-dropzone']
      .map((area) => ['input', 'select', 'button'].map((tag) => `${area} ${tag}`).join()).join())]
      .filter((control) => !control.disabled);
    expect(enabled).toEqual([]);
    for (const id of ['documents-import', 'documents-reload', 'tiab-handoff-import', 'tiab-preview']) {
      expect(view.querySelector<HTMLButtonElement>('#' + id)?.disabled).toBe(true);
    }
  });
});
