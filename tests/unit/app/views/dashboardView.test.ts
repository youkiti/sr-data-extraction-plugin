import { rateText } from '../../../../src/app/views/dashboardAgreement';
import { renderDashboardView } from '../../../../src/app/views/dashboardView';
import { createInitialState, type AppState } from '../../../../src/app/store';
import { setUiLanguage } from '../../../../src/lib/i18n';
import type { DashboardViewCallbacks, ViewContext } from '../../../../src/app/views/types';
import type { DashboardData } from '../../../../src/features/verification/dashboard';
import { buildComparisonCells } from '../../../../src/features/verification/aiHumanComparison';
import { makeField, makeEvidence, makeRun } from '../../features/verification/pilotMatrixFixtures';

function makeCtx(): { ctx: ViewContext; callbacks: jest.Mocked<DashboardViewCallbacks> } {
  const callbacks = {
    onReload: jest.fn(),
    onReloadUsage: jest.fn(),
    onSaveBudget: jest.fn(),
    onCalculateComparison: jest.fn(),
    onDownloadComparisonCsv: jest.fn(),
    onBudgetDraftChange: jest.fn(),
    onBudgetError: jest.fn(),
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
      dashboard: callbacks,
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

function makeData(overrides: Partial<DashboardData> = {}): DashboardData {
  return {
    sections: ['methods', 'outcomes'],
    rows: [
      {
        studyId: 'study-1',
        studyLabel: 'Smith 2020',
        warnings: { consistency: 0, outOfRange: 0, anchorFailed: 0, derivation: 0, firstCellKey: null },
        cells: [
          { section: 'methods', decided: 1, total: 2, entityKey: '-' },
          { section: 'outcomes', decided: 0, total: 3, entityKey: 'arm:1' },
        ],
        progress: { decided: 1, total: 5 },
        anchor: { numerator: 1, denominator: 4 },
        notReported: { numerator: 0, denominator: 5 },
      },
      {
        studyId: 'study 2', // URL エンコード確認用の空白入り ID
        studyLabel: 'Jones 2021',
        warnings: { consistency: 0, outOfRange: 0, anchorFailed: 0, derivation: 0, firstCellKey: null },
        cells: [null, { section: 'outcomes', decided: 0, total: 0, entityKey: null }],
        progress: { decided: 0, total: 0 },
        anchor: { numerator: 0, denominator: 0 },
        notReported: { numerator: 0, denominator: 0 },
      },
    ],
    totals: {
      progress: { decided: 1, total: 5 },
      anchor: { numerator: 1, denominator: 4 },
      notReported: { numerator: 0, denominator: 5 },
    },
    ...overrides,
  };
}

function makeState(patch: Partial<AppState['dashboard']> = {}): AppState {
  const state = createInitialState();
  state.currentProject = {
    projectId: 'p1',
    spreadsheetId: 's1',
    driveFolderId: 'f1',
    name: 'テスト SR',
  };
  state.dashboard = { ...state.dashboard, ...patch };
  return state;
}

describe('rateText', () => {

  test.each(['owner', 'adjudicator', 'reviewer_with_ai', 'reviewer_independent'] as const)(
    '人数列はオーナーだけに表示する: %s', (role) => {
      const state = makeState({ data: makeData() });
      state.role.role = role;
      state.adjudicate.rows = [{ study: { studyId: 'study-1', studyLabel: 'S1', reviewSet: null,
        registrationId: null, createdAt: 't0', createdBy: 'me', note: null },
        pair: { kind: 'waiting', annotators: ['me'] }, gate: null, openedAt: null, openingCounts: null, pairOptions: null,
        outsideAnnotators: [], annotatorProgress: [{ annotator: 'me', decided: 1, total: 1, complete: true }] }];
      const root = renderDashboardView(state, makeCtx().ctx);
      expect(root.textContent?.includes('検証済みの人数')).toBe(role === 'owner');
      const cells = root.querySelectorAll('.dashboard__completed-reviewers');
      expect(cells.length).toBe(role === 'owner' ? 2 : 0);
      if (role === 'owner') {
        expect(cells[0]?.textContent).toBe('1');
        expect(cells[0]?.querySelector('a')?.getAttribute('href')).toBe('#/adjudicate?study=study-1');
        expect(cells[1]?.textContent).toBe('—');
      }
    },
  );

  test.each(['loading', 'error'])('人数が読めないときは横棒: %s', (condition) => {
    const state = makeState({ data: makeData() });
    state.role.role = 'owner';
    state.adjudicate.loading = condition === 'loading';
    state.adjudicate.loadError = condition === 'error' ? '失敗' : null;
    const root = renderDashboardView(state, makeCtx().ctx);
    expect(root.querySelector('.dashboard__completed-reviewers')?.textContent).toBe('—');
    expect(root.querySelector('.dashboard__completed-reviewers a')).toBeNull();
  });

  test('画面の該当節へのヘルプリンクを表示する', () => {
    const { ctx } = makeCtx();
    const view = renderDashboardView(makeState(), ctx);
    expect(view.querySelector('[data-help="dashboard"]')).not.toBeNull();
  });
  test('分母 0 は「—」、それ以外は n / m（%）', () => {
    expect(rateText({ numerator: 0, denominator: 0 })).toBe('—');
    expect(rateText({ numerator: 1, denominator: 4 })).toBe('1 / 4（25%）');
  });
});

describe('renderDashboardView', () => {
  test('比較カードは owner / adjudicator の手動操作で読み込み、他のロールには見せない', () => {
    const { ctx, callbacks } = makeCtx();
    const state = makeState();
    for (const role of ['owner', 'adjudicator', null] as const) {
      state.role.role = role;
      const view = renderDashboardView(state, ctx);
      expect(view.querySelector('#dashboard-ai-compare')).not.toBeNull();
      (view.querySelector('#dashboard-ai-compare-calculate') as HTMLButtonElement).click();
    }
    expect(callbacks.onCalculateComparison).toHaveBeenCalledTimes(3);
    for (const role of ['reviewer_independent', 'reviewer_with_ai', 'unregistered'] as const) {
      state.role.role = role;
      expect(renderDashboardView(state, ctx).querySelector('#dashboard-ai-compare')).toBeNull();
    }
  });

  test('比較の読み込み中・失敗・0 件・通常と CSV を表示する', () => {
    const { ctx, callbacks } = makeCtx();
    const state = makeState();
    state.role.role = 'owner';
    state.dashboard.comparison.loading = true;
    let view = renderDashboardView(state, ctx);
    expect(view.querySelector('#dashboard-ai-compare-loading')).not.toBeNull();
    expect((view.querySelector('#dashboard-ai-compare-calculate') as HTMLButtonElement).disabled).toBe(true);
    state.dashboard.comparison = { loading: false, error: 'failed', data: null };
    expect(renderDashboardView(state, ctx).querySelector('#dashboard-ai-compare-error')?.getAttribute('role')).toBe('alert');
    state.dashboard.comparison = { loading: false, error: null, data: {
      cells: [], unextractedStudyIds: ['s'], noFinalStudyIds: ['s2'],
    } };
    view = renderDashboardView(state, ctx);
    expect(view.querySelector('#dashboard-ai-compare-empty')).not.toBeNull();
    expect(view.querySelector('#dashboard-ai-compare h4')).toBeNull();
    expect(view.querySelector('#dashboard-ai-compare table')).toBeNull();
    const data = buildComparisonCells({ studies: [{ studyId: 'study-1', studyLabel: '研究 1' }], fields: [makeField()], resultRows: [],
      studyRows: [{ studyId: 'study-1', annotator: 'h', annotatorType: 'human_with_ai', values: { sample_size_total: '120' },
        schemaVersion: 1, runId: null, updatedAt: 't' }], evidence: [makeEvidence()], runs: [makeRun()] });
    state.dashboard.comparison.data = data;
    view = renderDashboardView(state, ctx);
    expect(view.querySelector('#dashboard-ai-compare')?.textContent).toContain('独立の比較ではありません');
    expect(view.querySelector('[data-preserve-scroll="ai-compare-human_with_ai"]')?.textContent).toContain('100.0%');
    expect(view.querySelector('#dashboard-ai-compare-empty')).toBeNull();
    expect(view.querySelector('#dashboard-ai-compare caption')).toBeNull();
    expect(view.querySelector('#dashboard-ai-compare .dashboard__compare-scroll')?.hasAttribute('style')).toBe(false);
    expect(view.querySelector('#dashboard-ai-compare .dashboard__compare-scroll tbody')?.textContent).not.toContain(makeField().fieldId);
    expect(view.querySelector('#dashboard-ai-compare .dashboard__compare-scroll tbody th')?.textContent).toBe('全体');
    for (const kind of ['summary', 'cells']) {
      (view.querySelector(`#dashboard-ai-compare-${kind}-csv`) as HTMLButtonElement).click();
      expect(callbacks.onDownloadComparisonCsv).toHaveBeenCalledWith(kind);
    }
    data.cells[0]!.category = 'incomparable';
    data.cells[0]!.reason = 'human_unjudged';
    view = renderDashboardView(state, ctx);
    expect(view.querySelector('#dashboard-ai-compare-empty')).not.toBeNull();
    expect(view.querySelector('#dashboard-ai-compare h4')).toBeNull();
    expect(view.querySelector('#dashboard-ai-compare table')).toBeNull();
  });

  test('比較表の項目見出しは検証タブのレベル表示名と項目ラベルで区別する', () => {
    const { ctx } = makeCtx();
    const state = makeState();
    state.role.role = 'owner';
    const fields = [makeField(), ...(['arm', 'outcome_result', 'rob_domain'] as const).map((entityLevel) =>
      makeField({ fieldId: `uuid-${entityLevel}`, entityLevel }))];
    state.dashboard.comparison = { loading: false, error: null, data: buildComparisonCells({
      studies: [{ studyId: 'study-1', studyLabel: '研究 1' }], fields, resultRows: [],
      studyRows: [{ studyId: 'study-1', annotator: 'h', annotatorType: 'human_with_ai', values: { sample_size_total: '120' },
        schemaVersion: 1, runId: null, updatedAt: 't' }],
      evidence: fields.map((field) => makeEvidence({ fieldId: field.fieldId, entityKey: '-' })), runs: [makeRun()],
    }) };
    const view = renderDashboardView(state, ctx);
    const headings = [...view.querySelectorAll('#dashboard-ai-compare tbody th')].map((node) => node.textContent);
    for (const label of ['Study', '群（arm）', 'アウトカム', 'RoB']) {
      expect(headings).toContain(label);
      expect(headings).toContain(`${label}: ${makeField().fieldLabel}`);
    }
    expect(view.querySelector('#dashboard-ai-compare')?.textContent).not.toContain('uuid-');
  });
  test('読み込み中（data 未読込 / loading = true）は #dashboard-loading', () => {
    const { ctx } = makeCtx();
    const unloaded = renderDashboardView(makeState(), ctx);
    expect(unloaded.querySelector('#dashboard-loading')?.textContent).toContain(
      '進捗を読み込んでいます',
    );
    const loading = renderDashboardView(makeState({ data: makeData(), loading: true }), ctx);
    expect(loading.querySelector('#dashboard-loading')).not.toBeNull();
    expect(loading.querySelector('#dashboard-matrix')).toBeNull();
  });

  test('読み込み失敗は #dashboard-load-error + 再読み込み', () => {
    const { ctx, callbacks } = makeCtx();
    const root = renderDashboardView(makeState({ loadError: '権限がありません' }), ctx);
    const error = root.querySelector('#dashboard-load-error');
    expect(error?.getAttribute('role')).toBe('alert');
    expect(error?.textContent).toContain('権限がありません');
    (root.querySelector('#dashboard-reload') as HTMLButtonElement).click();
    expect(callbacks.onReload).toHaveBeenCalled();
  });

  test('0 件は #dashboard-empty + #/extract への導線', () => {
    const { ctx } = makeCtx();
    const root = renderDashboardView(
      makeState({ data: makeData({ rows: [], sections: [] }) }),
      ctx,
    );
    expect(root.querySelector('#dashboard-empty')?.textContent).toContain('まだ抽出がありません');
    expect(root.querySelector('#dashboard-empty a')?.getAttribute('href')).toBe('#/extract');
  });

  test('通常: サマリに検証進捗・anchor 失敗率・not_reported 率を出す', () => {
    const { ctx } = makeCtx();
    const root = renderDashboardView(makeState({ data: makeData() }), ctx);
    const summary = root.querySelector('#dashboard-summary');
    expect(summary?.textContent).toContain('検証進捗');
    expect(summary?.textContent).toContain('1 / 5（20%）');
    expect(summary?.querySelectorAll('dt')).toHaveLength(3);
    expect(root.querySelector('#dashboard-agreement')).toBeNull();
    expect(summary?.textContent).toContain('anchor 失敗率');
    expect(summary?.textContent).toContain('1 / 4（25%）');
    expect(summary?.textContent).toContain('not_reported 率');
    expect(summary?.textContent).toContain('0 / 5（0%）');
  });

  test('通常: マトリクスは行見出し = study_label、セル = ディープリンク付き判定数', () => {
    const { ctx } = makeCtx();
    const root = renderDashboardView(makeState({ data: makeData() }), ctx);
    const matrix = root.querySelector('#dashboard-matrix') as HTMLTableElement;
    const headers = [...matrix.querySelectorAll('thead th')].map((th) => th.textContent);
    expect(headers).toEqual([
      '研究',
      'methods',
      'outcomes',
      'anchor 失敗率',
      'not_reported 率',
      '検証済みの人数',
    ]);

    const row1 = matrix.querySelectorAll('tbody tr')[0] as HTMLTableRowElement;
    expect(row1.querySelector('th')?.textContent).toBe('Smith 2020（1 / 5）');
    const links = [...row1.querySelectorAll('a')];
    expect(links.map((a) => a.textContent)).toEqual(['1 / 2', '0 / 3']);
    expect(links[0]?.getAttribute('href')).toBe('#/verify?study=study-1&entity=-');
    expect(links[1]?.getAttribute('href')).toBe('#/verify?study=study-1&entity=arm%3A1');
    expect(links[0]?.getAttribute('aria-label')).toBe(
      '1 / 2: Smith 2020 の methods を検証（判定済み）',
    );
    expect([...row1.querySelectorAll('td.dashboard__rate')].map((td) => td.textContent))
      .toEqual(['1 / 4（25%）', '0 / 5（0%）']);
  });

  test('通常: スキーマに無い section とセル 0 件は「—」でリンクなし、率の分母 0 も「—」', () => {
    const { ctx } = makeCtx();
    const root = renderDashboardView(makeState({ data: makeData() }), ctx);
    const row2 = root.querySelectorAll('#dashboard-matrix tbody tr')[1] as HTMLTableRowElement;
    expect(row2.querySelectorAll('a')).toHaveLength(0);
    const cells = [...row2.querySelectorAll('td')].map((td) => td.textContent);
    // methods / outcomes / anchor / not_reported / 検証済みの人数
    expect(cells).toEqual(['—', '—', '—', '—', '—']);
    // 空白入り document_id の行見出し（リンクは無いが表示は保つ）
    expect(row2.querySelector('th')?.textContent).toBe('Jones 2021（0 / 0）');
  });
});

describe('renderDashboardView（表示言語 en。issue #93）', () => {
  afterEach(() => {
    setUiLanguage('ja');
  });

  test('見出し・サマリラベル・率の表記が en で描画される', () => {
    setUiLanguage('en');
    const { ctx } = makeCtx();
    const view = renderDashboardView(makeState({ data: makeData() }), ctx);
    expect(view.querySelector('h2')?.textContent).toBe('Dashboard');
    expect(view.querySelector('#dashboard-summary')?.textContent).toContain(
      'Verification progress',
    );
    // 率は en の半角括弧表記になる
    expect(rateText({ numerator: 1, denominator: 2 })).toBe('1 / 2 (50%)');
  });
});

test('担当進捗は数値順の全セットを列にし、担当外を横棒にする', () => {
  const { ctx } = makeCtx();
  const state = makeState({
    data: makeData(),
    reviewSetProgress: [
      { email: 'b@example.com', setId: 'group-10', done: 1, total: 2 },
      { email: 'a@example.com', setId: 'group-2', done: 0, total: 1 },
      { email: 'a@example.com', setId: 'calibration', done: 1, total: 1 },
    ],
  });
  state.reviewSets.sets = ['group-10', 'group-2', 'calibration', 'group-1'].map((setId) => ({
    setId,
    studyIds: ['study-1'],
    reviewerEmails: [],
    seed: '42',
    updatedBy: 'owner@example.com',
    updatedAt: 't0',
  }));
  const view = renderDashboardView(state, ctx);
  const table = view.querySelector('#dashboard-review-sets')!;
  expect([...table.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
    '担当者',
    'calibration',
    'group-1',
    'group-2',
    'group-10',
  ]);
  expect(
    [...table.querySelectorAll('tbody tr:first-child td')].map((td) => td.textContent),
  ).toEqual(['完了 1 / 担当 1', '—', '完了 0 / 担当 1', '—']);
  state.dashboard.data = makeData({ rows: [] });
  expect(renderDashboardView(state, ctx).querySelector('#dashboard-review-sets')).not.toBeNull();
  state.reviewSets.sets = null;
  state.dashboard.reviewSetProgress = [];
  expect(
    renderDashboardView(state, ctx).querySelector('#dashboard-review-sets tbody tr'),
  ).toBeNull();
});

describe('費用カードのロール制限', () => {
  test('owner は全状態で末尾に費用カードを持ち、非 owner は描画しない', () => {
    const { ctx } = makeCtx();
    const state = makeState();
    state.role.role = 'owner';
    expect(renderDashboardView(state, ctx).lastElementChild?.id).toBe('dashboard-usage');
    state.role.role = 'reviewer_with_ai';
    expect(renderDashboardView(state, ctx).querySelector('#dashboard-usage')).toBeNull();
  });
});

test('要相談一覧に現在値・メモ・判定者とセルへのリンクを表示する', () => {
  const data = makeData();
  const flag = {
    studyId: 'study-1', fieldId: 'f', entityKey: '-', annotator: 'me', annotatorType: 'human_with_ai' as const,
    decidedAt: 't1', decidedBy: 'me', schemaVersion: 1, action: 'flag_consult' as const, value: 'old', note: '相談メモ',
  };
  data.rows[0]!.consults = [{ fieldLabel: '項目', entityKey: '-', cellKey: '["f","-"]', value: '現在値', flag, hidden: false, own: true },
    { fieldLabel: '空値', entityKey: '-', cellKey: '["g","-"]', value: null, flag: { ...flag, note: null }, hidden: false, own: true }];
  const view = renderDashboardView(makeState({ data }), makeCtx().ctx);
  expect(view.querySelector('#dashboard-consults')?.textContent).toContain('現在値相談メモme');
  expect(view.querySelector('#dashboard-consults tbody a')?.getAttribute('href')).toBe('#/verify?study=study-1&entity=%5B%22f%22%2C%22-%22%5D');
  // 自分の印だけなら絞り込みも閲覧のみの注記も出さない
  expect(view.querySelector('#dashboard-consults-reviewer')).toBeNull();
  expect(view.querySelector('#dashboard-consults-others')).toBeNull();
});

describe('要相談一覧: オーナー・裁定者に出す他のレビュアーの印（issue #424）', () => {
  const flagOf = (annotator: string) => ({
    studyId: 'study-1', fieldId: 'f', entityKey: '-', annotator, annotatorType: 'human_with_ai' as const,
    decidedAt: 't1', decidedBy: annotator, schemaVersion: 1, action: 'flag_consult' as const, value: 'v', note: null,
  });
  function makeConsultData(): DashboardData {
    const data = makeData();
    data.rows[0]!.consults = [
      { fieldLabel: '項目', entityKey: '-', cellKey: '["f","-"]', value: 'A の値', flag: flagOf('a@example.com'), hidden: false, own: false },
      { fieldLabel: '項目', entityKey: '-', cellKey: '["f","-"]', value: '自分の値', flag: flagOf('me@example.com'), hidden: false, own: true },
    ];
    data.rows[1]!.consults = [
      { fieldLabel: '項目', entityKey: '-', cellKey: '["f","-"]', value: 'B の値', flag: flagOf('b@example.com'), hidden: false, own: false },
    ];
    return data;
  }
  const rowsOf = (view: HTMLElement) => [...view.querySelectorAll<HTMLTableRowElement>('#dashboard-consults tbody tr')];

  test('非表示の印では値とメモの両方を伏せる', () => {
    const data = makeConsultData();
    data.rows[0]!.consults![0]!.hidden = true;
    const view = renderDashboardView(makeState({ data }), makeCtx().ctx);
    const hidden = rowsOf(view)[0]!.querySelectorAll('.dashboard__consult-hidden');
    expect([...hidden].map((item) => item.textContent)).toEqual(['検証が終わるまで非表示', '検証が終わるまで非表示']);
    expect(view.textContent).not.toContain('A の値');
  });

  test('他人の印はリンクにせず担当者を添え、閲覧のみの注記を出す', () => {
    const view = renderDashboardView(makeState({ data: makeConsultData() }), makeCtx().ctx);
    const rows = rowsOf(view);
    expect(rows).toHaveLength(3);
    expect(rows[0]!.querySelector('a')).toBeNull();
    expect(rows[0]!.cells[0]!.textContent).toBe('Smith 2020 担当: a@example.com');
    expect(rows[0]!.cells[2]!.textContent).toBe('A の値');
    expect(rows[1]!.querySelector('a')?.textContent).toBe('Smith 2020');
    expect(view.querySelector('#dashboard-consults-others')?.textContent).toBe('他のレビュアーの印は閲覧のみです。値を直すのは担当者です。');
  });

  test('判定者で絞り込め、選んだ判定者は再描画でも保ち、いなくなれば「すべて」に戻る', () => {
    const view = renderDashboardView(makeState({ data: makeConsultData() }), makeCtx().ctx);
    const select = view.querySelector<HTMLSelectElement>('#dashboard-consults-reviewer')!;
    expect([...select.options].map((option) => option.textContent)).toEqual(['すべて', 'a@example.com', 'b@example.com', 'me@example.com']);
    expect(view.querySelector('label[for="dashboard-consults-reviewer"]')?.textContent).toBe('判定者で絞り込み ');
    select.value = 'b@example.com';
    select.dispatchEvent(new Event('change'));
    expect(rowsOf(view).map((row) => row.hidden)).toEqual([true, true, false]);
    const again = renderDashboardView(makeState({ data: makeConsultData() }), makeCtx().ctx);
    expect(again.querySelector<HTMLSelectElement>('#dashboard-consults-reviewer')!.value).toBe('b@example.com');
    expect(rowsOf(again).map((row) => row.hidden)).toEqual([true, true, false]);
    // 「すべて」に戻すと全部出る
    const againSelect = again.querySelector<HTMLSelectElement>('#dashboard-consults-reviewer')!;
    againSelect.value = '';
    againSelect.dispatchEvent(new Event('change'));
    expect(rowsOf(again).every((row) => !row.hidden)).toBe(true);
    // 絞り込み中の判定者の印が消えたら「すべて」に戻る
    againSelect.value = 'b@example.com';
    againSelect.dispatchEvent(new Event('change'));
    const data = makeConsultData();
    data.rows[1]!.consults = [];
    const after = renderDashboardView(makeState({ data }), makeCtx().ctx);
    expect(after.querySelector<HTMLSelectElement>('#dashboard-consults-reviewer')!.value).toBe('');
    expect(rowsOf(after).every((row) => !row.hidden)).toBe(true);
  });
});

describe('警告が残っている研究', () => {
  test('要相談の直後に種類別の件数と最初の警告へのリンクを出し、警告のない研究は省く', () => {
    const data = makeData();
    data.rows[1]!.warnings = {
      consistency: 2, outOfRange: 0, anchorFailed: 1, derivation: 3, firstCellKey: '["f","-"]',
    };
    const view = renderDashboardView(makeState({ data }), makeCtx().ctx);
    const section = view.querySelector('#dashboard-consults + #dashboard-warnings')!;
    expect(section.querySelector('h3')?.textContent).toContain('警告が残っている研究');
    expect(section.querySelector('#dashboard-warnings-note')?.textContent).toContain('未判定または承認済み');
    expect([...section.querySelectorAll('thead th')].map((th) => th.textContent))
      .toEqual(['研究', '整合性', '許容値外', '照合の失敗', '計算値の不一致']);
    expect([...section.querySelectorAll('tbody td')].map((td) => td.textContent))
      .toEqual(['Jones 2021', '2', '—', '1', '3']);
    expect(section.querySelector('tbody a')?.getAttribute('href'))
      .toBe('#/verify?study=study%202&entity=%5B%22f%22%2C%22-%22%5D');
  });

  test('全研究で警告がなければ表の代わりに案内を出す', () => {
    const view = renderDashboardView(makeState({ data: makeData() }), makeCtx().ctx);
    expect(view.querySelector('#dashboard-warnings table')).toBeNull();
    expect(view.querySelector('#dashboard-warnings-empty')?.textContent).toBe('警告が残っている研究はありません。');
  });

  test('研究順を保ち、独立入力では AI の列と AI の警告しかない研究を省く', () => {
    const data = makeData();
    data.rows[0]!.warnings = {
      consistency: 0, outOfRange: 0, anchorFailed: 1, derivation: 1, firstCellKey: '["f","-"]',
    };
    data.rows[1]!.warnings = {
      consistency: 0, outOfRange: 1, anchorFailed: 0, derivation: 0, firstCellKey: '["g","-"]',
    };
    const state = makeState({ data });
    const view = renderDashboardView(state, makeCtx().ctx);
    expect([...view.querySelectorAll('#dashboard-warnings tbody a')].map((a) => a.textContent))
      .toEqual(['Smith 2020', 'Jones 2021']);
    state.role.role = 'reviewer_independent';
    const section = renderDashboardView(state, makeCtx().ctx).querySelector('#dashboard-warnings')!;
    expect(section.querySelector('#dashboard-warnings-note')?.textContent).not.toContain('AI');
    expect([...section.querySelectorAll('thead th')].map((th) => th.textContent))
      .toEqual(['研究', '整合性', '許容値外']);
    expect([...section.querySelectorAll('tbody td')].map((td) => td.textContent))
      .toEqual(['Jones 2021', '—', '1']);
  });
});

function emptyAgreement(): NonNullable<AppState['dashboard']['agreement']> {
  return {
    mode: 'pair', rows: [], incompleteCount: 1, calibrationCount: 0, selectableCount: 0,
    openedStudies: [], excludedStudies: [], withAiStudyCount: 0,
    totals: {
      excludedAfterOpening: { aiHuman: 0, humanHuman: 0 },
      aiBefore: { accept: 0, decided: 0, edit: 0, reject: 0, notReported: 0, ownAccept: 0, ownDecided: 0 },
      aiAfter: { same: 0, compared: 0, different: 0, notReported: 0, unresolved: 0 },
      humanBefore: null, humanAfter: null,
    },
  };
}

test('進捗が 0 件なら集計済みの研究がある場合だけ案内の後に一致を表示する', () => {
  const agreement = emptyAgreement();
  agreement.mode = 'single';
  const state = makeState({ data: makeData({ rows: [], sections: [] }), reviewSetProgress: [], agreement });
  const render = () => renderDashboardView(state, makeCtx().ctx);
  expect(render().querySelector('#dashboard-agreement')).toBeNull();
  agreement.rows.push({ ...agreement.totals, opened: false, studyId: 's1', studyLabel: 'Smith 2020' });
  const view = render();
  expect(view.querySelector('#dashboard-progress')).toBeNull();
  expect(view.querySelector('#dashboard-review-sets + #dashboard-empty + #dashboard-agreement + #dashboard-ai-compare'))
    .not.toBeNull();
  expect(view.querySelector('#dashboard-agreement-studies')?.textContent).toContain('Smith 2020');
});

test('進捗と一致は既定で開き、個別に閉じた状態を再描画後も保つ', () => {
  const data = makeData();
  data.rows[1]!.excluded = true;
  const state = makeState({ data, reviewSetProgress: [], agreement: emptyAgreement() });
  const render = () => renderDashboardView(state, makeCtx().ctx);
  const view = render();
  expect([...view.querySelectorAll(':scope > section')].map((node) => node.id)).toEqual([
    'dashboard-progress', 'dashboard-agreement', 'dashboard-ai-compare', 'dashboard-usage',
  ]);
  expect(view.querySelector('#dashboard-progress[data-tour="export-data-progress"] #dashboard-review-sets + #dashboard-summary')).not.toBeNull();
  expect(view.querySelector('#dashboard-matrix .dashboard__row--excluded th')?.textContent).toContain('除外済み・集計外');
  expect(view.querySelectorAll('.dashboard__fold > details[open] + .help-button')).toHaveLength(2);
  expect(view.querySelectorAll('summary a')).toHaveLength(0);
  expect(view.querySelector('[data-help="dashboardProgress"]')?.getAttribute('href')).toContain('#dashboard-progress');
  expect(view.querySelector('[data-help="dashboardAgreement"]')?.getAttribute('href')).toContain('#dashboard-agreement');
  const toggle = (root: HTMLElement, id: string, open: boolean) => {
    const details = root.querySelector<HTMLDetailsElement>('#dashboard-' + id + ' details')!;
    details.open = open;
    details.dispatchEvent(new Event('toggle'));
  };
  toggle(view, 'progress', false);
  const next = render();
  expect(next.querySelector('#dashboard-progress details[open]')).toBeNull();
  expect(next.querySelector('#dashboard-agreement details[open]')).not.toBeNull();
  toggle(next, 'agreement', false);
  const closed = render();
  expect(closed.querySelectorAll('.dashboard__fold details[open]')).toHaveLength(0);
  toggle(closed, 'progress', true);
  toggle(closed, 'agreement', true);
});
