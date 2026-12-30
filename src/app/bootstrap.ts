import { addPilotOutcome } from './services/pilotOutcomeService';
import { addEditorOutcome, setEditorOutcomesPerRequest, updateEditorOutcome, moveEditorOutcome, restoreEditorOutcome, requestRemoveEditorOutcome, confirmRemoveEditorOutcome, cancelRemoveEditorOutcome } from './services/schemaService';
import { updateOutcomeMigration, confirmOutcomeMigration } from './services/schemaService';
import { suggestEnum, updateEnumSuggestion, applyEnumSuggestion, cancelEnumSuggestion } from './services/schemaEnumService';
import { initGuide } from './guide';
import { loadCriteria, changeCriteriaDraft, saveCriteria, cancelCriteriaConfirmation, calculateCriteria } from './services/acceptanceCriteriaService';
import { saveConsensusQuotes } from './services/adjudicationService';
import { getPendingWriteCount, subscribePendingWrites } from './services/pendingWrites';
import { updateSavingBadges } from './ui/savingBadge';
// メインビューの起動配線: ストアのシード → ヘッダ / サイドバー描画 → ルーティング開始。
// E2E seam（test-strategy.md §2.1）: window.__E2E_PRELOADED_STATE__ があれば
// ストアのシードへ上書きマージする（本番動作には影響しない）
import { createInitialState, createStore, type AppState, type Store, type VerifyTarget } from './store';
import { studyQueryOf, fieldQueryOf, entityQueryOf, findRoute, normalizeHash, ROUTES, type RouteHash } from './router';
import { emptyPilotMatrix, loadPilotMatrix } from './services/pilotMatrixService';
import { focusSchemaField, focusSchemaOutcomes } from './views/schemaView';
import { guardRoute } from './guards';
import { showToast } from './ui/toast';
import { createChromeAiDataConsentGate } from './ui/aiDataConsentDialog';
import { captureScrollPositions, restoreScrollPositions } from './ui/preserveScroll';
import { captureFocusState, restoreFocusState } from './ui/preserveFocus';
import { createPressGate } from './ui/pressGate';
import { nowIso8601 } from '../utils/iso8601';
import { openEarlyDialog } from './ui/openEarlyDialog';
import type { ViewContext } from './views/types';
import {
  cancelExclusion,
  cancelMerge,
  confirmExclusion,
  confirmMerge,
  ignoreCandidate,
  importFromFiles,
  importFromPicker,
  loadDocuments,
  openExcludeDocument,
  openExcludeStudy,
  openMergeCandidate,
  openMergeDialog,
  restoreDocument,
  restoreStudy,
  saveDocumentRole,
  saveRegistrationId,
  saveStudyLabel,
  toggleStudySelection,
  updateExclusionDialog,
  updateMergeDialog,
  updatePageRangeDialog,
  type DocumentsServiceDeps,
} from './services/documentsService';
import { respecifyPages } from './services/respecifyPagesService';
import {
  applyTiabImport,
  closeTiabImport,
  dismissTiabHandoff,
  grantTiabSheetAccess,
  openTiabImport,
  previewTiabImport,
  runTiabHandoffImport,
} from './services/tiabImportService';
import {
  cancelEditProtocol,
  loadProtocols,
  selectProtocolVersion,
  startEditProtocol,
  submitProtocol,
  type ProtocolServiceDeps,
} from './services/protocolService';
import {
  addEditorRow,
  applyRedraft,
  cancelEditor,
  cancelRedraft,
  cancelRobPrespecDialog,
  confirmRobPrespecDialog,
  confirmSchema,
  insertSchemaPreset,
  loadSchema,
  moveEditorRow,
  removeEditorRow,
  runDraftSchema,
  setDraftModel,
  skipRobPrespecDialog,
  sortEditorRowsBySection,
  startEditorFromCurrent,
  selectRevertVersion,
  startRevertFromVersion,
  toggleRedraftSelection,
  toggleSampleDocument,
  updateEditorRow,
  updateRobPrespecDialog,
  type SchemaServiceDeps,
} from './services/schemaService';
import { exportSchemaConsultDoc, selectConsultDocVersion } from './services/schemaConsultDocService';
import { exportSchemaFile, importSchemaFile, selectSchemaExportVersion } from './services/schemaTransferService';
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
  setPilotModel,
  setPilotPageImages,
  setPilotPaneLayout,
  togglePilotField,
  togglePilotFieldSection,
  togglePilotFieldSectionCollapse,
  togglePilotStudy,
  type PilotServiceDeps,
} from './services/pilotService';
import {
  cancelExtractConfirm,
  initExtractSelection,
  loadExtractTargets,
  requestExtractRun,
  resetExtractFieldSelection,
  retryExtractStudy,
  runExtract,
  setExtractModel,
  setExtractPageImages,
  toggleAllExtractStudies,
  toggleExtractField,
  toggleExtractFieldSection,
  toggleExtractFieldSectionCollapse,
  toggleExtractStudy,
} from './services/extractService';
import {
  loadVerifyTargets,
  openVerifyStudy,
  persistVerifyArmConfirmation,
  persistVerifyDecision,
  persistVerifyQuoteSet,
  persistVerifyInstanceDeclarations,
  persistVerifyRelocateQuote,
  setVerifyLayoutMode,
  setVerifyPaneLayout,
  setVerifyAssignedOnly,
  syncVerifyTargetProgress,
} from './services/verifyService';
import { sendAskPaperQuestion } from './services/askPaperUiService';
import { loadAskPaperUsedStudyIds } from './services/askPaperMetadataService';
import { loadUsage, saveBudget } from './services/usageService';
import { generateUsageExport, downloadUsageExport } from './services/usageExportService';
import { loadDashboard, loadAiHumanComparison, downloadAiHumanComparisonCsv } from './services/dashboardService';
import {
  assignStudyReviewSet,
  cancelResplit,
  confirmResplit,
  loadReviewSets,
  reviewSetStudies,
  saveReviewSetEmails,
  splitReviewSets,
} from './services/reviewSetService';
import { loadAssignedProgress, loadProgressCounts } from './services/homeService';
import {
  acceptAllMatchingCells,
  addAdjudicateArmDraftRow,
  adjudicateCellChoice,
  adjudicateCellCustomValue,
  adjudicateCellNotReported,
  backToAdjudicateList,
  confirmAdjudicateArms,
  downloadAgreementCsv,
  loadAdjudicateTargets,
  loadAgreementReport,
  openAdjudicateStudy,
  openStudyForDiscussion,
  removeAdjudicateArmDraftRow,
  setAdjudicateArmMapping,
  setAdjudicateMismatchOnlyFilter,
  setAdjudicatePairSelection,
  skipAdjudicateCell,
  undoAdjudicateCell,
  unskipAdjudicateCell,
  updateAdjudicateArmDraftRow,
} from './services/adjudicationService';
import {
  cancelReviewerChange,
  dismissReviewerBlocked,
  confirmReviewerChange,
  copyReviewInvite,
  reshareReviewer,
  loadReviewers,
  requestAddReviewer,
  revokeReviewer,
} from './services/reviewerAdminService';
import {
  checkMissingFileAccess,
  grantFolderAccess,
  grantSpreadsheetAccess,
  loadRole,
  skipMissingFileAccess,
} from './services/roleService';
import {
  cancelExportWarning,
  changeMethodsLanguage,
  changeMethodsWorkflow,
  confirmExportGenerate,
  copyMethodsText,
  downloadExportResult,
  loadExportData,
  requestExportGenerate,
  selectExportFormat,
  setExportDraft,
} from './services/exportService';
import { createChromeGoogleApiDeps } from './services/factories';
import type { ProjectRole } from '../domain/reviewer';
import { readDocuments } from '../features/documents/documentRepository';
import { resolveActiveStudies } from '../features/documents/studyRepository';
import { isReviewSetsActive } from '../features/review/reviewSets';
import { loadCurrentProject } from '../features/project/projectStore';
import { extractDocxText } from '../lib/docx/extractDocxText';
import { BUILD_DATE, withDevSuffix } from '../build-info';
import { configureApiErrorLog } from '../lib/diagnostics/apiErrorLog';
import { createChromeProfileDeps, getCurrentUserEmail } from '../lib/google/identity';
import { createChromePickerDeps } from '../lib/google/picker';
import { createProvider } from '../lib/llm/providerFactory';
import { extractPdfPages, loadDisposablePdf } from '../lib/pdf/loadPdf';
import {
  loadAnthropicApiKey,
  loadAzureOpenAiApiKey,
  loadGeminiApiKey,
  loadOpenAiCompatibleApiKey,
  loadOpenRouterApiKey,
} from '../lib/storage/secretsStore';
import {
  loadLlmConnectionSettings,
  loadFetchedModelIds,
  loadFetchedModelPricing,
  onLlmConnectionSettingsChanged,
  loadDefaultModel,
  FACTORY_DEFAULT_MODEL,
  loadUiLanguage,
  resolveRateLimitPolicy,
} from '../lib/storage/settingsStore';
import { getUiLanguage, localizeDom, onUiLanguageChange, setUiLanguage, t } from '../lib/i18n';
import { applyPublicPageLanguage } from '../lib/publicPages';
import { el } from './ui/dom';

declare global {
  interface Window {
    __E2E_PRELOADED_STATE__?: Partial<AppState>;
  }
}

/**
 * 解決済みロール。プロジェクト選択済みでロール未確定（null）の間は roleBlockOf が先に
 * 全画面ブロックするため、null がここまで来るのはプロジェクト未選択セッションだけ
 * = 従来どおり 'owner'（制限なし）として扱う
 */
function roleOf(state: AppState): ProjectRole {
  return state.role.role ?? 'owner';
}

/** プロジェクト選択済みセッションでロールが確定していない間の全画面ブロック種別 */
type RoleBlock =
  | { kind: 'resolving' }
  | { kind: 'error'; message: string; accessDenied: boolean }
  | { kind: 'unregistered' };

/**
 * 盲検のフェイルクローズ判定（docs/design-independent-dual-review.md §3）。
 * プロジェクト選択済みなのにロールが確定していない（解決待ち / 解決失敗 / 未登録）間は、
 * reviewer かもしれないセッションへ owner 向けの UI・データ読込を開放しない（null = 通常表示）。
 * 一時的な読込エラーで owner 側へフォールバックしない = フェイルクローズがこの関数の要点
 */
function roleBlockOf(state: AppState): RoleBlock | null {
  if (state.currentProject === null) {
    return null; // プロジェクト未選択に盲検対象のデータはない（各ローダも project なしで no-op）
  }
  if (state.role.role === 'unregistered') {
    return { kind: 'unregistered' };
  }
  if (state.role.error !== null) {
    return { kind: 'error', message: state.role.error, accessDenied: state.role.accessDenied };
  }
  if (state.role.role === null) {
    return { kind: 'resolving' };
  }
  return null;
}

/**
 * 未登録（unregistered）の全画面ブロック（docs/design-independent-dual-review.md §1）。
 * 共有はされているが Reviewers にも Meta.created_by にも一致しない場合に、
 * 以降の読み込みを中断してこれだけを表示する
 */
function renderUnregisteredBlock(): HTMLElement {
  return el('section', { id: 'app-role-blocked', className: 'view view--role-blocked' }, [
    el('h2', { text: t('app.roleBlockedTitle') }),
    el('p', {
      attributes: { role: 'alert' },
      text: t('app.roleBlockedBody'),
    }),
  ]);
}

/** ロール解決待ちのプレースホルダ（盲検のフェイルクローズ: 確定前はどのルートも描画しない） */
function renderRoleResolvingBlock(): HTMLElement {
  return el('section', { id: 'app-role-resolving', className: 'view view--role-blocked' }, [
    el('p', { text: t('app.roleResolving') }),
  ]);
}

/**
 * ロール解決失敗の全画面ブロック。盲検のフェイルクローズ: 一時的な読込エラーで reviewer に
 * owner 向け UI（全ナビ + エクスポート等）を開放しないため、確認できるまで再試行のみを提供する
 */
function renderRoleErrorBlock(
  message: string,
  onRetry: () => void,
  onGrant: (() => void) | null,
): HTMLElement {
  const retry = el('button', {
    id: 'app-role-retry',
    text: t('common.retry'),
    attributes: { type: 'button' },
  });
  retry.addEventListener('click', onRetry);
  const children: HTMLElement[] = [
    el('h2', { text: t('app.roleErrorTitle') }),
    el('p', {
      attributes: { role: 'alert' },
      text: t('app.roleErrorBody', { reason: message }),
    }),
    el('p', { text: t('app.roleErrorNote') }),
  ];
  // アクセス拒否（drive.file 未許可の共有シート）のときだけ Picker 許可導線を出す（issue #131）
  if (onGrant !== null) {
    const grant = el('button', {
      id: 'app-role-grant',
      text: t('app.roleAccessGrant'),
      attributes: { type: 'button' },
    });
    grant.addEventListener('click', () => {
      // Picker タブが開いている間の二重起動を防ぐ（完了時は store パッチで作り直される）
      grant.disabled = true;
      onGrant();
    });
    children.push(grant);
  }
  children.push(retry);
  return el('section', { id: 'app-role-error', className: 'view view--role-blocked' }, children);
}

export async function seedState(win: Window): Promise<AppState> {
  const state = createInitialState();
  state.askPaper.model = (await loadDefaultModel()) ?? FACTORY_DEFAULT_MODEL;
  const storedProject = await loadCurrentProject();
  if (storedProject) {
    state.currentProject = storedProject;
  }
  // 接続方式と取得済み一覧を読み込み、起動後の設定変更は storage の通知で追従する。
  const connectionSettings = await loadLlmConnectionSettings();
  state.llmProviderOverride = connectionSettings.provider;
  state.fetchedModelIds = await loadFetchedModelIds();
  state.fetchedModelPricing = await loadFetchedModelPricing();
  const preloaded = win.__E2E_PRELOADED_STATE__;
  if (preloaded) {
    // ロールは通常メインビュー起動時に Sheets を読んで解決する（roleService.loadRole）。
    // E2E / 単体テストの既定は「プロジェクトが選択済みなら owner 視点で完結させる」
    // （home.countsLoaded と同じ考え方の seam）。reviewer シナリオを検証する spec は
    // role を明示注入して上書きする（下の `...(preloaded.role ?? {})` が勝つ）
    const mergedProject = preloaded.currentProject !== undefined ? preloaded.currentProject : state.currentProject;
    const defaultRole: AppState['role'] =
      mergedProject !== null
        ? { ...state.role, role: 'owner', resolving: false, error: null, folderAccessGranted: true }
        : state.role;
    // 担当セットも明示注入が無ければ未使用扱い。未解決ロールの起動テストは実ロードする。
    const defaultReviewSets: AppState['reviewSets'] =
      mergedProject !== null && preloaded.role?.role !== null
        ? { ...state.reviewSets, sets: [] }
        : state.reviewSets;
    // レビュアー一覧は明示注入が無ければ読込済み（0 件）として自動読込を抑止する。
    const defaultReviewers: AppState['reviewers'] =
      mergedProject !== null ? { ...state.reviewers, assignments: [] } : state.reviewers;
    return {
      ...state,
      ...preloaded,
      counts: { ...state.counts, ...(preloaded.counts ?? {}) },
      // counts を注入したテストは「読込済み」として扱い、起動時の Sheets 読込を行わない
      home: {
        ...state.home,
        countsLoaded: preloaded.counts !== undefined,
        ...(preloaded.home ?? {}),
      },
      role: { ...defaultRole, ...(preloaded.role ?? {}) },
      reviewers: { ...defaultReviewers, ...(preloaded.reviewers ?? {}) },
      reviewSets: { ...defaultReviewSets, ...(preloaded.reviewSets ?? {}) },
      documents: { ...state.documents, ...(preloaded.documents ?? {}) },
      protocol: { ...state.protocol, ...(preloaded.protocol ?? {}) },
      schema: { ...state.schema, ...(preloaded.schema ?? {}) },
      pilot: { ...state.pilot, ...(preloaded.pilot ?? {}) },
      extract: { ...state.extract, ...(preloaded.extract ?? {}) },
      verify: { ...state.verify, ...(preloaded.verify ?? {}) },
      askPaper: { ...state.askPaper, ...(preloaded.askPaper ?? {}) },
      dashboard: {
        ...state.dashboard,
        ...(preloaded.dashboard ?? {}),
        usage: { ...state.dashboard.usage, ...(preloaded.dashboard?.usage ?? {}) },
      },
      export: { ...state.export, ...(preloaded.export ?? {}) },
      adjudicate: { ...state.adjudicate, ...(preloaded.adjudicate ?? {}) },
    };
  }
  return state;
}

/** app 実行時のサービス依存（documents / protocol / schema / pilot の各サービス）。テストは fake を注入する */
export type AppDeps = DocumentsServiceDeps & ProtocolServiceDeps & SchemaServiceDeps & PilotServiceDeps;

/** Chrome ランタイムから AppDeps を組み立てる既定実装 */
export function createChromeAppDeps(): AppDeps {
  const google = createChromeGoogleApiDeps();
  return {
    google,
    profile: createChromeProfileDeps(),
    picker: createChromePickerDeps(google),
    loadPdf: loadDisposablePdf,
    extractPdfPages,
    extractDocxText,
    loadApiKey: (provider) => {
      if (provider === 'local_llm') {
        return Promise.resolve(null);
      }
      if (provider === 'openrouter') {
        return loadOpenRouterApiKey();
      }
      if (provider === 'openai_compatible') {
        return loadOpenAiCompatibleApiKey();
      }
      if (provider === 'anthropic') {
        return loadAnthropicApiKey();
      }
      if (provider === 'azure_openai') {
        return loadAzureOpenAiApiKey();
      }
      return loadGeminiApiKey();
    },
    loadLlmConnectionSettings,
    buildProvider: createProvider,
    resolveRateLimitPolicy,
    // AI へ送る前の告知と同意（issue #381）。LLM を呼ぶ全サービスがこの deps を受け取る
    ensureAiDataConsent: createChromeAiDataConsentGate(document),
  };
}

/**
 * ApiErrorLog.app_version（issue #249）の既定取得実装。
 * chrome 拡張ランタイム上でのみ値を返し、それ以外（jest / 一部 E2E 環境）では空文字にする
 * （app/services/exportService.ts の defaultGetToolVersion と同じガード方式）
 */
function currentAppVersion(): string {
  if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getManifest === 'function') {
    return chrome.runtime.getManifest().version;
  }
  return '';
}

/** 起動配線を行い、後続の画面実装（services 層）が使うストアを返す */
export async function bootstrapApp(
  win: Window,
  deps: AppDeps = createChromeAppDeps(),
): Promise<Store | null> {
  const doc = win.document;
  const statusEl = doc.getElementById('app-status');
  const contextEl = doc.getElementById('app-context');
  const navEl = doc.getElementById('app-nav');
  const contentEl = doc.getElementById('app-content');
  const titleButton = doc.getElementById('app-title');
  const openPopupButton = doc.getElementById('app-open-popup');
  if (!statusEl || !contextEl || !navEl || !contentEl || !titleButton || !openPopupButton) {
    return null;
  }

  // dev ビルドではヘッダーのアプリ名にも manifest 名と同じ「 (dev)」を付ける
  titleButton.textContent = withDevSuffix(titleButton.textContent);

  // アプリ名の下にビルド日を表示する（要素が無い環境では何もしない）
  const buildDateEl = doc.getElementById('app-build-date');
  if (buildDateEl) {
    buildDateEl.textContent = `build ${BUILD_DATE}`;
  }

  // 表示言語（issue #93）: 最初の描画より前に保存値を反映し、静的 HTML
  // （設定リンク・ナビの aria-label 等の data-i18n 属性）と <html lang> / タイトルを解決する
  setUiLanguage(await loadUiLanguage());
  const applyStaticI18n = (): void => {
    doc.documentElement.lang = getUiLanguage();
    // タブタイトルにも dev サフィックスを付け、ストア版と dev 版をタブ上で区別できるようにする
    doc.title = withDevSuffix(t('app.documentTitle'));
    localizeDom(doc);
    // 公開ページ（ヘルプ）も同じ言語で開くよう href へ ?lang= を反映する
    applyPublicPageLanguage(doc, getUiLanguage());
  };
  applyStaticI18n();

  const store = createStore(await seedState(win));
  const unsubscribeLlmConnection = onLlmConnectionSettingsChanged(() => {
    void Promise.all([loadLlmConnectionSettings(), loadFetchedModelIds(), loadFetchedModelPricing()])
      .then(([settings, fetchedModelIds, fetchedModelPricing]) => {
        store.setState({ llmProviderOverride: settings.provider, fetchedModelIds, fetchedModelPricing });
      });
  });
  win.addEventListener('unload', unsubscribeLlmConnection, { once: true });

  // API 失敗の診断ログ（issue #249）: プロジェクト選択済みなら記録先を設定する。
  // 未設定（プロジェクト未選択）でも lib/diagnostics/apiErrorLog 側がローカルへ積むだけで
  // フラッシュをスキップするだけなので壊れない
  const seededProject = store.getState().currentProject;
  if (seededProject) {
    configureApiErrorLog({
      spreadsheetId: seededProject.spreadsheetId,
      loggedBy: (await getCurrentUserEmail(deps.profile)) ?? '',
      appVersion: currentAppVersion(),
      google: deps.google,
    });
  }

  let currentHash: RouteHash = '#/home';
  let adjudicateTargetsStale = false;
  // 防御の多重化: 直近にガード評価したロール（ロールが確定・変化したときだけ現在ルートを再ガードする）
  let lastGuardedRole: ProjectRole | null = null;

  // view のユーザー操作をサービス層へ委譲するコンテキスト（views/types.ts）
  const viewContext: ViewContext = {
    askPaper: {
      onSend: (params) => {
        void sendAskPaperQuestion(store, deps, params);
      },
    },
    home: {
      onReload: () => {
        void loadProgressCounts(store, deps, { force: true });
      },
      onGrantFolderAccess: () => {
        void grantFolderAccess(store, deps);
      },
      onSkipMissingFiles: () => {
        void skipMissingFileAccess(store, deps);
      },
      onReloadReviewers: () => {
        void loadReviewers(store, deps, { force: true });
      },
      onAddReviewer: (input) => {
        void requestAddReviewer(store, deps, input);
      },
      onConfirmReviewerChange: () => {
        void confirmReviewerChange(store, deps);
      },
      onCancelReviewerChange: () => {
        cancelReviewerChange(store);
      },
      onDismissReviewerBlocked: () => {
        dismissReviewerBlocked(store);
      },
      onRevokeReviewer: (email) => {
        void revokeReviewer(store, deps, email);
      },
      onCopyInvite: (email) => {
        void copyReviewInvite(store, deps, email);
      },
      onReshareReviewer: (email) => {
        void reshareReviewer(store, deps, email);
      },
      onReloadReviewSets: () => {
        void loadReviewSets(store, deps, { force: true });
        void loadDocuments(store, deps, { force: true });
      },
      onReloadAssignedProgress: () => {
        void loadReviewSets(store, deps, { force: true }).then(() =>
          loadAssignedProgress(store, deps),
        );
      },
      onSplitReviewSets: (input) => {
        void splitReviewSets(store, deps, input);
      },
      onConfirmResplit: () => {
        void confirmResplit(store, deps);
      },
      onCancelResplit: () => {
        cancelResplit(store);
      },
      onSaveReviewSetEmails: (setId, emails) => {
        void saveReviewSetEmails(store, deps, setId, emails);
      },
      onAssignStudyReviewSet: (studyId, setId) => {
        void assignStudyReviewSet(store, deps, studyId, setId);
      },
    },
    documents: {
      onImport: () => {
        void importFromPicker(store, deps);
      },
      onImportFiles: (files) => {
        void importFromFiles(store, deps, files);
      },
      onReload: () => {
        void loadDocuments(store, deps, { force: true });
      },
      onSaveStudyLabel: (studyId, label) => {
        void saveStudyLabel(store, deps, studyId, label);
      },
      onSaveRegistrationId: (studyId, registrationId) => {
        void saveRegistrationId(store, deps, studyId, registrationId);
      },
      onSaveDocumentRole: (documentId, role) => {
        void saveDocumentRole(store, deps, documentId, role);
      },
      onToggleStudySelection: (studyId, selected) => {
        toggleStudySelection(store, studyId, selected);
      },
      onOpenMerge: () => {
        openMergeDialog(store);
      },
      onOpenMergeCandidate: (studyIds) => {
        openMergeCandidate(store, studyIds);
      },
      onIgnoreCandidate: (studyIds) => {
        void ignoreCandidate(store, deps, studyIds);
      },
      onRespecifyPages: (action) => {
        void respecifyPages(store, deps, action);
        if (typeof action === 'object' && 'open' in action) doc.getElementById('respecify-input')?.focus();
      },
      onPageRange: (action) => updatePageRangeDialog(store, action),
      onUpdateMergeLabel: (label) => {
        updateMergeDialog(store, { label });
      },
      onUpdateMergeRegistration: (registrationId) => {
        updateMergeDialog(store, { registrationId });
      },
      onUpdateMergeReviewSet: (reviewSet) => {
        updateMergeDialog(store, { reviewSet });
      },
      onConfirmMerge: () => {
        void confirmMerge(store, deps);
      },
      onCancelMerge: () => {
        cancelMerge(store);
      },
      onTiabOpen: () => {
        openTiabImport(store);
      },
      onTiabClose: () => {
        closeTiabImport(store);
      },
      onTiabPreview: (sheetInput) => {
        void previewTiabImport(store, deps, sheetInput);
      },
      onTiabApply: () => {
        void applyTiabImport(store, deps);
      },
      onTiabGrantAccess: () => {
        void grantTiabSheetAccess(store, deps);
      },
      onTiabHandoffImport: () => {
        void runTiabHandoffImport(store, deps);
      },
      onTiabHandoffDismiss: () => {
        void dismissTiabHandoff(store);
      },
      onOpenExcludeStudy: (studyId) => {
        openExcludeStudy(store, studyId);
      },
      onOpenExcludeDocument: (documentId) => {
        openExcludeDocument(store, documentId);
      },
      onUpdateExclusionDialog: (patch) => {
        updateExclusionDialog(store, patch);
      },
      onCancelExclusion: () => {
        cancelExclusion(store);
      },
      onConfirmExclusion: () => {
        void confirmExclusion(store, deps);
      },
      onRestoreStudy: (studyId) => {
        void restoreStudy(store, deps, studyId);
      },
      onRestoreDocument: (documentId) => {
        void restoreDocument(store, deps, documentId);
      },
    },
    protocol: {
      onSubmit: (input) => {
        void submitProtocol(store, deps, input);
      },
      onStartEdit: () => {
        startEditProtocol(store);
      },
      onCancelEdit: () => {
        cancelEditProtocol(store);
      },
      onSelectVersion: (version) => {
        selectProtocolVersion(store, version);
      },
      onReload: () => {
        void loadProtocols(store, deps, { force: true });
      },
    },
    schema: {
      onReload: () => {
        void loadSchema(store, deps, { force: true });
      },
      onToggleSample: (documentId, selected) => {
        toggleSampleDocument(store, documentId, selected);
      },
      onChangeModel: (model) => {
        setDraftModel(store, model);
      },
      onRunDraft: () => {
        void runDraftSchema(store, deps);
      },
      onSuggestEnum: (index) => { void suggestEnum(store, index, deps); },
      onUpdateEnumSuggestion: (patch) => { updateEnumSuggestion(store, patch); },
      onApplyEnumSuggestion: () => { applyEnumSuggestion(store); },
      onCancelEnumSuggestion: () => { cancelEnumSuggestion(store); },
      onEditRow: (index, patch) => {
        updateEditorRow(store, index, patch);
      },
      onAddOutcome: () => addEditorOutcome(store),
      onEditOutcomeMigration: (id, patch) => updateOutcomeMigration(store, id, patch),
      onConfirmOutcomeMigration: (acknowledge) => {
        void confirmOutcomeMigration(store, deps, acknowledge);
      },
      onSetOutcomesPerRequest: (size) => setEditorOutcomesPerRequest(store, size),
      onEditOutcome: (index, patch) => updateEditorOutcome(store, index, patch),
      onMoveOutcome: (from, to) => moveEditorOutcome(store, from, to),
      onRestoreOutcome: (id) => restoreEditorOutcome(store, id),
      onRemoveOutcome: (index) => {
        void requestRemoveEditorOutcome(store, deps, index);
      },
      onConfirmRemoveOutcome: () => confirmRemoveEditorOutcome(store),
      onCancelRemoveOutcome: () => cancelRemoveEditorOutcome(store),
      onAddRow: () => {
        addEditorRow(store);
      },
      onRemoveRow: (index) => {
        removeEditorRow(store, index);
      },
      onMoveRow: (from, to) => {
        moveEditorRow(store, from, to);
      },
      onSortBySection: () => {
        sortEditorRowsBySection(store);
      },
      onInsertPreset: (kind) => {
        insertSchemaPreset(store, kind);
      },
      onUpdatePresetDialog: (patch) => {
        updateRobPrespecDialog(store, patch);
      },
      onConfirmPresetDialog: () => {
        confirmRobPrespecDialog(store);
      },
      onSkipPresetDialog: () => {
        skipRobPrespecDialog(store);
      },
      onCancelPresetDialog: () => {
        cancelRobPrespecDialog(store);
      },
      onConfirm: (note, acknowledgeRemovals) => {
        void confirmSchema(store, deps, note, acknowledgeRemovals);
      },
      onCancelEditor: () => {
        cancelEditor(store);
      },
      onStartNewVersion: () => {
        startEditorFromCurrent(store);
      },
      onToggleRedraft: (kind, fieldName, selected) => {
        toggleRedraftSelection(store, kind, fieldName, selected);
      },
      onApplyRedraft: () => {
        applyRedraft(store);
      },
      onCancelRedraft: () => {
        cancelRedraft(store);
      },
      onSelectConsultDocVersion: (version) => {
        selectConsultDocVersion(store, version);
      },
      onExportConsultDoc: (version) => {
        void exportSchemaConsultDoc(store, deps, version);
      },
      onSelectRevertVersion: (version) => {
        selectRevertVersion(store, version);
      },
      onStartRevert: (version) => {
        void startRevertFromVersion(store, deps, version);
      },
      onSelectSchemaExportVersion: (version) => {
        selectSchemaExportVersion(store, version);
      },
      onExportSchemaFile: (version, format) => {
        void exportSchemaFile(store, deps, version, format);
      },
      onImportSchemaFile: (file) => {
        void importSchemaFile(store, file);
      },
    },
    pilot: {
      onOutcomeAdd: (row) => addPilotOutcome(store, deps, row),
      onCriteriaDraft: (draft) => changeCriteriaDraft(store, draft),
      onConfirmCriteria: (confirmed) => { void saveCriteria(store, deps, confirmed); },
      onCancelCriteria: () => cancelCriteriaConfirmation(store),
      onCalculateCriteria: () => { void calculateCriteria(store, deps); },
      onReloadCriteria: () => { void loadCriteria(store, deps); },
      onRetryMatrix: () => { void loadPilotMatrix(store, deps); },
      onSortMatrix: () => {
        const pilot = store.getState().pilot;
        store.setState({ pilot: { ...pilot, matrix: { ...(pilot.matrix ?? emptyPilotMatrix()), sortByMisses: !pilot.matrix?.sortByMisses } } });
      },
      onToggleStudy: (studyId, selected) => {
        togglePilotStudy(store, studyId, selected);
      },
      onChangeModel: (model) => {
        setPilotModel(store, model);
      },
      onToggleField: (fieldId, selected) => {
        togglePilotField(store, fieldId, selected);
      },
      onToggleFieldSection: (fieldIds, selected) => {
        togglePilotFieldSection(store, fieldIds, selected);
      },
      onToggleFieldSectionCollapse: (section) => {
        togglePilotFieldSectionCollapse(store, section);
      },
      onTogglePageImages: (enabled) => {
        setPilotPageImages(store, enabled);
      },
      onRun: () => {
        void runPilot(store, deps);
      },
      onSelectRun: (runId) => {
        void loadPilotRun(store, deps, runId);
      },
      onReloadHistory: () => {
        void loadPilotHistory(store, deps, { force: true }).then(() =>
          autoLoadLatestPilotRun(store, deps),
        );
      },
      onSelectVerifyStudy: (studyId) => {
        void loadPilotVerification(store, deps, studyId);
      },
      onRetryVerifyLoad: () => {
        const studyId = store.getState().pilot.verifyStudyId;
        if (studyId !== null) {
          void loadPilotVerification(store, deps, studyId);
        }
      },
      onDecision: (decision) => {
        adjudicateTargetsStale = true;
        void persistPilotDecision(store, deps, decision);
      },
      onArmConfirm: (arms) => {
        adjudicateTargetsStale = true;
        void persistPilotArmConfirmation(store, deps, arms);
      },
      onInstanceDeclare: (decisions) => {
        adjudicateTargetsStale = true;
        void persistPilotInstanceDeclarations(store, deps, decisions);
      },
      onRelocateQuote: (evidence) => persistPilotRelocateQuote(store, deps, evidence),
      onChangeLayoutMode: (mode) => {
        void setPilotLayoutMode(store, deps, mode);
      },
      onChangePaneLayout: (layout) => {
        void setPilotPaneLayout(store, deps, layout);
      },
      onReloadVerification: () => {
        // 保存の競合検出バナー（issue #64）の「再読み込み」: 埋め込み検証中の study を読み直す
        const studyId = store.getState().pilot.verifyStudyId;
        if (studyId !== null) {
          void loadPilotVerification(store, deps, studyId);
        }
      },
    },
    extract: {
      onToggleStudy: (studyId, selected) => {
        toggleExtractStudy(store, studyId, selected);
      },
      onToggleAllStudies: (unextractedStudyIds, selected) => {
        toggleAllExtractStudies(store, unextractedStudyIds, selected);
      },
      onChangeModel: (model) => {
        setExtractModel(store, model);
      },
      onToggleField: (fieldId, selected) => {
        toggleExtractField(store, fieldId, selected);
      },
      onToggleFieldSection: (fieldIds, selected) => {
        toggleExtractFieldSection(store, fieldIds, selected);
      },
      onToggleFieldSectionCollapse: (section) => {
        toggleExtractFieldSectionCollapse(store, section);
      },
      onTogglePageImages: (enabled) => {
        setExtractPageImages(store, enabled);
      },
      onRequestRun: () => {
        void requestExtractRun(store, deps);
      },
      onConfirmRun: () => {
        void runExtract(store, deps);
      },
      onCancelConfirm: () => {
        cancelExtractConfirm(store);
      },
      onRetryStudy: (studyId) => {
        void retryExtractStudy(store, deps, studyId);
      },
      onReloadTargets: () => {
        void loadDocuments(store, deps, { force: true });
        void loadExtractTargets(store, deps, { force: true });
        resetExtractFieldSelection(store);
      },
    },
    verify: {
      onNeedComparisonCounts: () => { void loadAdjudicateTargets(store, deps); },
      onProgressChange: (studyId, progress) => syncVerifyTargetProgress(store, studyId, progress),
      onQuoteSetSave: (rows) => persistVerifyQuoteSet(store, deps, rows),
      onAssignedOnlyChange: (value) => {
        setVerifyAssignedOnly(store, value);
        void syncVerifyRoute();
      },
      onSelectStudy: (studyId) => {
        // hash 書き換え → hashchange → syncVerifyRoute の一本道（直リンクと同じ経路を通す）
        win.location.hash = `#/verify?study=${encodeURIComponent(studyId)}`;
      },
      onRetryLoad: () => {
        void loadReviewSets(store, deps, { force: true })
          .then(() => loadVerifyTargets(store, deps, { force: true }))
          .then(() => syncVerifyRoute());
      },
      onDecision: (decision) => {
        adjudicateTargetsStale = true;
        void persistVerifyDecision(store, deps, decision);
      },
      onArmConfirm: (arms) => {
        adjudicateTargetsStale = true;
        void persistVerifyArmConfirmation(store, deps, arms);
      },
      onInstanceDeclare: (decisions) => {
        adjudicateTargetsStale = true;
        void persistVerifyInstanceDeclarations(store, deps, decisions);
      },
      onRelocateQuote: (evidence) => persistVerifyRelocateQuote(store, deps, evidence),
      onChangeLayoutMode: (mode) => {
        void setVerifyLayoutMode(store, deps, mode);
      },
      onChangePaneLayout: (layout) => {
        void setVerifyPaneLayout(store, deps, layout);
      },
      onReloadVerification: () => {
        // 保存の競合検出バナー（issue #64）の「再読み込み」: 表示中 study を読み直す
        const studyId = store.getState().verify.selectedStudyId;
        if (studyId !== null) {
          void openVerifyStudy(store, deps, studyId);
        }
      },
    },
    dashboard: {
      onCalculateComparison: () => {
        void loadAiHumanComparison(store, deps);
      },
      onDownloadComparisonCsv: (kind) => {
        downloadAiHumanComparisonCsv(store, deps, kind);
      },
      onBudgetDraftChange: (value) => {
        const dashboard = store.getState().dashboard;
        store.setState({
          dashboard: {
            ...dashboard,
            usage: { ...dashboard.usage, budgetDraft: value, budgetError: null },
          },
        });
      },
      onBudgetError: (reason) => {
        const dashboard = store.getState().dashboard;
        store.setState({
          dashboard: {
            ...dashboard,
            usage: { ...dashboard.usage, budgetError: reason },
          },
        });
      },
      onReloadUsage: () => {
        void loadUsage(store, deps, { force: true });
      },
      onSaveBudget: (value) => {
        void saveBudget(store, deps, value);
      },
      onReload: () => {
        void loadDashboard(store, deps, { force: true });
        void loadUsage(store, deps, { force: true });
      },
    },
    export: {
      onGenerateUsage: () => {
        void generateUsageExport(store, deps);
      },
      onDownloadUsage: () => {
        downloadUsageExport(store);
      },
      onChangeDraft: (draft) => {
        setExportDraft(store, draft);
      },
      onSelectFormat: (format) => {
        selectExportFormat(store, format);
      },
      onGenerate: () => {
        void requestExportGenerate(store, deps);
      },
      onConfirmGenerate: () => {
        void confirmExportGenerate(store, deps);
      },
      onCancelGenerate: () => {
        cancelExportWarning(store);
      },
      onDownload: () => {
        downloadExportResult(store);
      },
      onReload: () => {
        void loadExportData(store, deps, { force: true });
      },
      onChangeMethodsLanguage: (language) => {
        changeMethodsLanguage(store, language);
      },
      onChangeMethodsWorkflow: (workflow) => {
        changeMethodsWorkflow(store, workflow);
      },
      onCopyMethods: () => {
        void copyMethodsText(store, deps);
      },
    },
    adjudicate: {
      onOpenEarly: async (studyId) => {
        const row = store.getState().adjudicate.rows?.find((item) => item.study.studyId === studyId);
        if (!row?.openingCounts) return;
        const result = await openEarlyDialog(doc, {
          studyLabel: row.study.studyLabel, counts: row.openingCounts, now: deps.now ?? nowIso8601,
        });
        if (result && await openStudyForDiscussion(store, deps, studyId, result.openedAt)) {
          viewContext.adjudicate.onSelectStudy(studyId);
        }
      },
      onSelectStudy: (studyId) => {
        const hash = `#/adjudicate?study=${encodeURIComponent(studyId)}`;
        if (win.location.hash === hash) {
          // 直リンクからペアを選んだ場合は hashchange が発生しないため直接開く。
          void openAdjudicateStudy(store, deps, studyId);
        } else {
          win.location.hash = hash;
        }
      },
      onSelectPair: (studyId, pair) => {
        setAdjudicatePairSelection(store, studyId, pair);
      },
      onBackToList: () => {
        backToAdjudicateList(store);
        win.location.hash = '#/adjudicate';
      },
      onRetryLoad: () => {
        void loadReviewSets(store, deps, { force: true }).then(() =>
          loadAdjudicateTargets(store, deps, { force: true }),
        );
      },
      onArmMappingChange: (index, bArmKey) => {
        setAdjudicateArmMapping(store, index, bArmKey);
      },
      onArmDraftChange: (index, armName) => {
        updateAdjudicateArmDraftRow(store, index, armName);
      },
      onArmDraftAdd: () => {
        addAdjudicateArmDraftRow(store);
      },
      onArmDraftRemove: (index) => {
        removeAdjudicateArmDraftRow(store, index);
      },
      onConfirmArms: (arms) => {
        void confirmAdjudicateArms(store, deps, arms);
      },
      onAcceptAllMatches: () => {
        void acceptAllMatchingCells(store, deps);
      },
      onConsensusQuotesChange: (cellKey, quotes) => {
        void saveConsensusQuotes(store, deps, cellKey, quotes);
      },
      onChooseA: (cellKey) => {
        void adjudicateCellChoice(store, deps, cellKey, 'A');
      },
      onChooseB: (cellKey) => {
        void adjudicateCellChoice(store, deps, cellKey, 'B');
      },
      onCustomValue: (cellKey, value) => {
        void adjudicateCellCustomValue(store, deps, cellKey, value);
      },
      onNotReported: (cellKey) => {
        void adjudicateCellNotReported(store, deps, cellKey);
      },
      onSkip: (cellKey) => {
        skipAdjudicateCell(store, cellKey);
      },
      onUnskip: (cellKey) => {
        unskipAdjudicateCell(store, cellKey);
      },
      onUndo: (cellKey) => {
        void undoAdjudicateCell(store, deps, cellKey);
      },
      onToggleMismatchOnly: (value) => {
        setAdjudicateMismatchOnlyFilter(store, value);
      },
      onLoadAgreement: () => {
        void loadAgreementReport(store, deps);
      },
      onDownloadAgreementCsv: (kind) => {
        downloadAgreementCsv(store, deps, kind);
      },
    },
  };

  /**
   * #/verify の表示同期: 一覧を読み込み、?study=（なければ選択済み or 先頭）を開く。
   * セレクタ切替も hash 書き換え経由でここへ合流する（ui-states.md §3 の URL 同期）。
   * ?entity=（S9 ダッシュボードのセル単位ディープリンク）は verify スライスへ写し、
   * 検証パネルが該当タブへの切替 + 先頭セルへのスクロール・フォーカスとして消費する
   */
  const syncVerifyRoute = async (): Promise<void> => {
    const entity = entityQueryOf(win.location.hash);
    if (entity !== store.getState().verify.deepLinkEntityKey) {
      store.setState({
        verify: { ...store.getState().verify, deepLinkEntityKey: entity },
      });
    }
    await loadVerifyTargets(store, deps);
    await loadAskPaperUsedStudyIds(store, deps);
    const verify = store.getState().verify;
    const targets = verify.targets;
    if (targets === null || targets.length === 0) {
      return;
    }
    let desired =
      studyQueryOf(win.location.hash) ??
      verify.selectedStudyId ??
      (targets[0] as VerifyTarget).study.studyId;
    const state = store.getState();
    const assigned = state.role.role !== 'owner' || state.verify.assignedOnly;
    const sets = state.reviewSets.sets ?? [];
    if (
      assigned &&
      isReviewSetsActive(
        resolveActiveStudies(
          await reviewSetStudies(store, deps),
          state.documents.records ?? await readDocuments(state.currentProject!.spreadsheetId, deps.google),
        ),
        sets,
      ) &&
      !targets.some((target) => target.study.studyId === desired)
    ) {
      desired = (targets[0] as VerifyTarget).study.studyId;
      const entityQuery = entity !== null ? `&entity=${encodeURIComponent(entity)}` : '';
      win.history.replaceState(
        null,
        '',
        `#/verify?study=${encodeURIComponent(desired)}${entityQuery}`,
      );
    }
    // 担当セットの確認中に URL の研究が変わったら、後から来た同期に表示を任せる。
    const current = studyQueryOf(win.location.hash);
    if (current !== null && current !== desired) return;
    // 読み込み中の再入は openVerifyStudy 側の verifyLoading ガードが弾く
    const alreadyShown =
      desired === verify.selectedStudyId &&
      (verify.verification !== null || verify.verifyError !== null);
    if (!alreadyShown) {
      await openVerifyStudy(store, deps, desired);
    }
    // 初回入場（?study= 無し）は既定 study を URL へ書き戻し、リロード・共有・戻る操作で
    // 同じ study へ着地できるようにする。replaceState は hashchange を発火しないため
    // 再入ループにならず履歴も汚さない（セル単位ディープリンクの ?entity= は保つ）
    if (studyQueryOf(win.location.hash) === null) {
      const entityQuery = entity !== null ? `&entity=${encodeURIComponent(entity)}` : '';
      win.history.replaceState(
        null,
        '',
        `#/verify?study=${encodeURIComponent(desired)}${entityQuery}`,
      );
    }
  };

  const loadCurrentAdjudicateTargets = async (): Promise<void> => {
    if (adjudicateTargetsStale) {
      if (getPendingWriteCount() > 0) {
        store.setState({ adjudicate: { ...store.getState().adjudicate, loading: true } });
        await new Promise<void>((resolve) => {
          const unsubscribe = subscribePendingWrites(() => {
            if (getPendingWriteCount() === 0) {
              unsubscribe();
              resolve();
            }
          });
        });
        store.setState({ adjudicate: { ...store.getState().adjudicate, loading: false } });
      }
      adjudicateTargetsStale = false;
      return loadAdjudicateTargets(store, deps, { force: true });
    }
    return loadAdjudicateTargets(store, deps);
  };

  /**
   * `#/adjudicate` の表示同期: study 一覧を読み込み、`?study=` があれば裁定作業データを開く
   * （openAdjudicateStudy 側がペア未確定・ゲート未達を検知して workingError へ案内文言を入れる）。
   * `?study=` が無い場合は一覧表示のまま留まる（#/verify と異なり「先頭 study を自動選択」はしない
   * — 一覧のゲート状況を見て裁定者が選ぶのが自然な導線のため）
   */
  const syncAdjudicateRoute = async (): Promise<void> => {
    await loadCurrentAdjudicateTargets();
    await loadAskPaperUsedStudyIds(store, deps);
    const desired = studyQueryOf(win.location.hash);
    if (desired !== null && desired !== store.getState().adjudicate.selectedStudyId) {
      await openAdjudicateStudy(store, deps, desired);
    }
  };

  const renderHeader = (state: AppState): void => {
    if (state.currentProject) {
      // プロジェクト名自体をプロジェクト選択ページへの同一タブ遷移リンクにする
      const link = doc.createElement('a');
      link.className = 'app__status-link';
      link.href = '../popup/popup.html';
      link.title = t('app.switchProject');
      link.textContent = t('app.statusProject', { name: state.currentProject.name });
      statusEl.replaceChildren(link);
      openPopupButton.hidden = true;
    } else {
      // 状態 A（ui-states.md §3）: 未選択メッセージ + プロジェクト選択ページへ戻る導線を出す
      statusEl.textContent = t('app.statusNoProject');
      openPopupButton.hidden = false;
    }
  };

  const renderNav = (state: AppState): void => {
    // 盲検のフェイルクローズ: ロール未確定・解決失敗・未登録の間はナビ自体を出さない
    if (roleBlockOf(state) !== null) {
      navEl.replaceChildren();
      return;
    }
    const role = roleOf(state);
    // reviewer 系ロールは Home と検証だけを表示する（ディムではなく非表示。design §3・§3.1）。
    // adjudicator はこれに加えて #/adjudicate も表示する（owner は既定で adjudicator を兼務するため
    // ROUTES 全件に #/adjudicate が含まれる）
    const visibleRoutes = ROUTES.filter((route) => {
      if (role === 'owner') {
        return true;
      }
      if (route.hash === '#/home' || route.hash === '#/verify') {
        return true;
      }
      return route.hash === '#/adjudicate' && role === 'adjudicator';
    });
    const items = visibleRoutes.map((route) => {
      const guard = guardRoute(route.hash, state, role);
      const link = doc.createElement('a');
      link.href = route.hash;
      link.dataset.tour = `nav-${route.hash.slice(2)}`;
      link.textContent = route.label;
      link.className = 'app__nav-link';
      if (route.hash === currentHash) {
        link.classList.add('app__nav-link--current');
        link.setAttribute('aria-current', 'page');
      }
      if (!guard.allowed) {
        // 状態 B（ui-states.md §3): ディム表示 + クリック時はトーストで案内し遷移しない
        link.classList.add('app__nav-link--dimmed');
        link.setAttribute('aria-disabled', 'true');
        link.addEventListener('click', (event) => {
          event.preventDefault();
          showToast(guard.message, doc);
        });
      }
      const item = doc.createElement('li');
      item.append(link);
      return item;
    });
    navEl.replaceChildren(...items);
  };

  const renderRoute = (): void => {
    const state = store.getState();
    const block = roleBlockOf(state);
    if (block !== null) {
      // 盲検のフェイルクローズ: ロールが確定するまでどのルートも描画しない（design §1・§3）
      if (block.kind === 'unregistered') {
        contentEl.replaceChildren(renderUnregisteredBlock());
        contextEl.textContent = t('app.roleBlockedTitle');
      } else if (block.kind === 'error') {
        contentEl.replaceChildren(
          renderRoleErrorBlock(block.message, retryRole, block.accessDenied ? grantRole : null),
        );
        contextEl.textContent = t('app.roleErrorTitle');
      } else {
        contentEl.replaceChildren(renderRoleResolvingBlock());
        contextEl.textContent = t('app.roleCheckingContext');
      }
      return;
    }
    const route = findRoute(currentHash);
    contentEl.replaceChildren(route.render(state, viewContext));
    contextEl.textContent = t('app.contextShowing', { screen: route.label });
  };

  const handleHashChange = (): void => {
    // 盲検のフェイルクローズ: ロール未確定・解決失敗・未登録の間はルート処理（ローダ発火）を行わない
    if (roleBlockOf(store.getState()) !== null) {
      renderRoute();
      renderNav(store.getState());
      return;
    }
    const target = normalizeHash(win.location.hash);
    const guard = guardRoute(target, store.getState(), roleOf(store.getState()));
    if (!guard.allowed) {
      showToast(guard.message, doc);
      win.location.hash = currentHash;
      return;
    }
    if (guard.warning) {
      showToast(guard.warning, doc);
    }
    // #/options へ入る直前のルートを記録する（B. 設定画面の「戻る」改善）。
    // #/options 自体への遷移でのみ更新し、それ以外のステップ間遷移では触らない。
    // setState は購読経由で全再描画を同期発火するため、currentHash を先に新ルートへ
    // 進めてから記録する — 逆順だと退出元ビューの無駄な再構築が 1 回走る
    const previous = currentHash;
    currentHash = target;
    if (target === '#/options' && previous !== '#/options') {
      store.setState({ settingsReturnHash: previous });
    }
    renderRoute();
    renderNav(store.getState());
    if (currentHash === '#/home') {
      // 起動時に読めなかった場合の再入場リトライ（読込済みなら loadProgressCounts 側で no-op。
      // reviewer 系ロールには homeService 側のガードで呼ばれない）
      void loadProgressCounts(store, deps);
      // owner のレビュアー管理カード（reviewer 系ロールには reviewerAdminService 側のガードでも守る）
      void loadReviewers(store, deps);
      void loadAssignedProgress(store, deps);
      const state = store.getState();
      if (
        state.role.role === 'owner' &&
        (state.documents.records === null || state.documents.studies === null)
      ) {
        void loadDocuments(store, deps, { force: state.documents.records !== null });
      }
    }
    if (currentHash === '#/documents') {
      // 初回表示時に一覧を読み込む（読込済みなら loadDocuments 側で no-op）
      void loadDocuments(store, deps);
    }
    if (currentHash === '#/protocol') {
      // 初回表示時に全 version を読み込む（読込済みなら loadProtocols 側で no-op）
      void loadProtocols(store, deps);
    }
    if (currentHash === '#/schema') {
      // スキーマ一覧に加え、ドラフトフォームが使う文献一覧・プロトコルも先読みする
      void loadSchema(store, deps).then(() => {
        if (currentHash !== '#/schema') return;
        const field = fieldQueryOf(win.location.hash);
        const schema = store.getState().schema;
        if (field !== null && schema.currentFields?.some((item) => item.fieldId === field)) {
          if (schema.editorRows === null) startEditorFromCurrent(store);
          store.setState({ schema: { ...store.getState().schema, pilotFieldId: field } });
          focusSchemaField(doc, field);
        } else {
          store.setState({ schema: { ...schema, pilotFieldId: null } });
        }
        if (new URLSearchParams(win.location.hash.split('?')[1]).has('outcomes')) {
          focusSchemaOutcomes(doc);
        }
      });
      void loadDocuments(store, deps);
      void loadProtocols(store, deps);
    }
    if (currentHash === '#/pilot') {
      // フィールド選択チェックリスト（issue #80）は画面入場のたびに全選択へリセットする（A-4）
      resetPilotFieldSelection(store);
      // 文献 + スキーマ + パイロット履歴の読込後に、既定選択（テキスト層ありの先頭 3 本）を
      // 一度だけ適用し、既存のパイロット結果があれば最新 run を一度だけ自動読込する
      void Promise.all([
        loadDocuments(store, deps),
        loadSchema(store, deps),
        loadPilotHistory(store, deps),
        loadCriteria(store, deps),
      ]).then(() => {
        initPilotSelection(store);
        void autoLoadLatestPilotRun(store, deps);
      });
    }
    if (currentHash === '#/extract') {
      // フィールド選択チェックリスト（issue #80）は画面入場のたびに全選択へリセットする（A-4）
      resetExtractFieldSelection(store);
      // 文献 + スキーマ + 抽出済み document の読込後に既定選択（未抽出の全件）を一度だけ適用する
      void Promise.all([
        loadDocuments(store, deps),
        loadSchema(store, deps),
        loadExtractTargets(store, deps),
      ]).then(() => {
        initExtractSelection(store);
      });
    }
    if (currentHash === '#/verify') {
      // 一覧読込 → ?doc=（なければ先頭）の検証データ読込。セレクタ切替も同じ経路
      void syncVerifyRoute();
    }
    if (currentHash === '#/dashboard') {
      // このルートは guardRoute が owner のみに許可する。
      // 初回表示時に集計を読み込む（読込済みなら loadDashboard 側で no-op）
      void loadDashboard(store, deps).then(() => loadCurrentAdjudicateTargets());
      void loadUsage(store, deps);
    }
    if (currentHash === '#/export') {
      // 初回表示時に素材を読み込んで 3 形式の CSV を構築（読込済みなら loadExportData 側で no-op）
      void loadExportData(store, deps);
    }
    if (currentHash === '#/adjudicate') {
      // 一覧読込 → ?study=（あれば）の裁定データ読込。セレクタ切替も同じ経路
      void syncAdjudicateRoute();
    }
  };

  /**
   * 初期ルーティング + 進捗カウントの起動時読込（ロール確定後 / 再試行成功後の合流点）。
   * counts の読込は loadProgressCounts 側でも no-op 判定される（プロジェクト未選択 /
   * countsLoaded / reviewer 系ロール）
   */
  const startRouting = async (): Promise<void> => {
    if (roleBlockOf(store.getState()) !== null) {
      handleHashChange();
      return;
    }
    await loadReviewSets(store, deps);
    // 起動時の不足検知も、担当セットの読込完了後に開始する。
    void checkMissingFileAccess(store, deps);
    handleHashChange();
    // 盲検のフェイルクローズ: ロールを確認できないまま counts（Decisions 総数等）を読まない
    if (roleBlockOf(store.getState()) === null) {
      void loadProgressCounts(store, deps);
    }
  };

  /** ロール解決失敗画面の「再試行」。解決できたら初期ルーティングをやり直す */
  const retryRole = (): void => {
    void loadRole(store, deps).then(() => {
      if (roleBlockOf(store.getState()) === null) {
        void startRouting();
      }
    });
  };

  /** アクセス許可誘導（issue #131）: Picker 許可 → 再解決。解決できたら初期ルーティングをやり直す */
  const grantRole = (): void => {
    void grantSpreadsheetAccess(store, deps).then(() => {
      if (roleBlockOf(store.getState()) === null) {
        void startRouting();
      }
    });
  };

  // 表示言語の切替（Options の #ui-language。issue #93）: 静的 HTML を新言語で解決し直し、
  // ストア再描画（空パッチ）でヘッダ / ナビ / 表示中ルートを即時に切り替える（リロード不要）
  onUiLanguageChange(() => {
    applyStaticI18n();
    store.setState({});
  });

  titleButton.addEventListener('click', () => {
    win.location.hash = '#/home';
  });
  // #app-open-popup はプロジェクト選択ページ（popup.html）への同一タブ遷移アンカー
  // （app.html 側の href="../popup/popup.html"）。JS の配線は不要
  win.addEventListener('hashchange', handleHashChange);
  subscribePendingWrites(() => updateSavingBadges(doc));
  win.addEventListener('beforeunload', (event) => {
    if (getPendingWriteCount() > 0) {
      event.preventDefault();
      event.returnValue = 'saving';
    }
  });
  const pressGate = createPressGate(doc, renderAll);
  store.subscribe((state) => {
    // 防御の多重化（盲検のフェイルクローズ）: ロールが確定・変化したタイミングで現在ルートを
    // 再ガードし、不許可になっていたら描画前に #/home へ退避する（セッション中のロール変化への備え）
    const block = roleBlockOf(state);
    const effectiveRole = block === null ? roleOf(state) : null;
    if (effectiveRole !== null && effectiveRole !== lastGuardedRole) {
      lastGuardedRole = effectiveRole;
      const guard = guardRoute(currentHash, state, effectiveRole);
      if (!guard.allowed) {
        showToast(guard.message, doc);
        currentHash = '#/home';
        win.location.hash = '#/home';
      }
    }
    // 保存の競合を検出したら、押下中でも次の判定が保存される前に読み取り専用へ切り替える
    const conflicted = state.verify.conflictMessage !== null || state.pilot.conflictMessage !== null;
    if (block === null && !conflicted && pressGate.defer()) return;
    renderAll();
  });

  function renderAll(): void {
    const state = store.getState();
    // ストア更新の再描画は route 全体を replaceChildren で作り直すため、ページ全体
    // （documentElement）のスクロール位置が一旦 0 へクランプされる。ナビゲーション
    // （hashchange）と違い同一画面の部分更新なので、退避して復元する（例: パイロットの
    // 論文チェック・モデル選択・判定操作のたびに一覧の先頭へ戻ってしまうのを防ぐ）。
    // 内側のスクロールコンテナ（data-preserve-scroll。検証パネルの右ペイン・PDF ペイン等）も
    // detach → reattach で 0 にリセットされるため、同じ枠で退避・復元する（issue #192）。
    // 同じ理由でフォーカス中のテキスト入力も作り直されるため、入力途中の値・キャレット位置・
    // フォーカスも同じ枠で退避・復元する（issue #232。復元後の scrollIntoView 副作用を
    // 下段のスクロール復元で打ち消すため、フォーカス復元を先に行う）
    const focusSnapshot = captureFocusState(doc);
    const scrollTop = doc.documentElement.scrollTop;
    const scrollLeft = doc.documentElement.scrollLeft;
    const innerScrolls = captureScrollPositions(doc);
    renderHeader(state);
    renderNav(state);
    renderRoute();
    restoreFocusState(doc, focusSnapshot);
    doc.documentElement.scrollTop = scrollTop;
    doc.documentElement.scrollLeft = scrollLeft;
    restoreScrollPositions(innerScrolls);
  }

  renderHeader(store.getState());
  // 盲検のフェイルクローズ: プロジェクト選択済みの実セッションでは、ロールを解決し終える
  // まで初期ルーティング（ルートローダ発火）を行わない — reviewer の直リンクで owner 向けの
  // データ（エクスポートの audit プレビュー・進捗カウント等）が読み込まれるのを防ぐ。
  // E2E seam でロール注入済み / プロジェクト未選択なら待ちは発生しない
  if (roleBlockOf(store.getState())?.kind === 'resolving') {
    renderNav(store.getState());
    renderRoute();
    await loadRole(store, deps);
  }
  await startRouting();
  void initGuide({ store, win, doc }).catch(error => console.warn('[guide] 起動に失敗:', error));
  return store;
}
