// #/pilot（S6）のサービス層。
// - パイロット実行: extractionService.runExtraction（runType = 'pilot'）を配線する
// - 検証データ束の組み立て / 判定・群構成の永続化は S8 と共有の verificationService へ委譲する
import { readCurrentOutcomeList } from './outcomeListService';
import { parseEntityKey } from '../../utils/entityKey';
import { isConsultAction, type Decision } from '../../domain/decision';
import { resolveFetchedPricing } from '../fetchedPricing';
import type { DocumentRecord } from '../../domain/document';
import type { Evidence } from '../../domain/evidence';
import { annotatorTypeForRole } from '../../domain/reviewer';
import type { SchemaField } from '../../domain/schemaField';
import { readDocuments } from '../../features/documents/documentRepository';
import { readStudies } from '../../features/documents/studyRepository';
import {
  buildExtractionCandidates,
  documentsForStudies,
  effectiveStudyIds,
  type StudySelectionItem,
} from '../../features/documents/studySelection';
import { makeLoadDocumentPages } from '../../features/documents/loadDocumentPages';
import { preparePreviewCheck, type PreviewCheck } from '../../features/documents/preparePreviewCheck';
import { makeLoadDocumentPageImages } from '../../features/documents/loadDocumentPageImages';
import { readEvidenceRows } from '../../features/extraction/evidenceRepository';
import {
  filterFieldsBySelection,
  resolveFieldIdsForRun,
  selectedFieldCount,
  toggleCollapsedSection,
  toggleFieldSection,
  toggleFieldSelection,
} from '../../features/extraction/fieldSelection';
import { defaultPilotStudyIds, usedPilotStudyIds } from '../../features/extraction/pilotSelection';
import { readPilotRuns } from '../../features/extraction/runRepository';
import { getSchemaFieldsByVersion } from '../../features/schema/schemaRepository';
import { ensureChildFolder } from '../../lib/google/drive';
import type { LLMProvider } from '../../lib/llm/LLMProvider';
import { missingApiKeyMessage, providerModelMismatchMessage } from '../../lib/llm/modelCatalog';
import { confirmAiDataConsent } from '../../lib/llm/aiDataConsent';
import {
  isRunBlockedByImageUnsupportedModel,
  resolveEffectivePageImages,
  resolveProviderConfig,
  type ProviderConfig,
  type ProviderResolutionDeps,
} from '../../lib/llm/providerFactory';
import type { RateLimitPolicy } from '../../lib/llm/rateLimitPolicy';
import type { VerifyLayoutMode, VerifyPaneLayout } from '../../lib/storage/settingsStore';
import { nowIso8601 } from '../../utils/iso8601';
import type { PilotState, Store } from '../store';
import { showToast } from '../ui/toast';
import { t } from '../../lib/i18n';
import { invalidateDashboard } from './dashboardService';
import { runExtraction } from './extractionService';
import { relocateQuote, type RelocateQuoteOutcome } from './relocateQuoteService';
import { resolveProtocol } from './schemaService';
import {
  foldDecisionWriteTokens,
  loadVerificationBundle,
  persistArmConfirmation,
  persistDecisionWrite,
  persistInstanceDeclarations,
  persistVerifyLayoutMode,
  persistVerifyPaneLayout,
  resultsCellKeyOf,
  withSpreadsheetWriteLock,
  type QueuedDecisionWrite,
  type VerificationDeps,
} from './verificationService';
import { invalidateVerifyTargets } from './verifyService';
import { emptyPilotMatrix, loadPilotMatrix } from './pilotMatrixService';

export interface PilotServiceDeps extends VerificationDeps, ProviderResolutionDeps {
  /** provider 生成（実行時は lib/llm/providerFactory.createProvider。テストは fake を注入） */
  buildProvider: (config: ProviderConfig) => LLMProvider;
  /** 実効レート制限ポリシー（429 対策）を解決する。runExtraction へそのまま渡す */
  resolveRateLimitPolicy?: () => Promise<RateLimitPolicy>;
}

function toMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** pilot スライスだけを差し替える setState ヘルパ（他スライスは維持） */
function patchPilot(store: Store, patch: Partial<PilotState>): void {
  if ('selectedStudyIds' in patch || 'model' in patch || 'selectedFieldIds' in patch || 'pageImages' in patch) {
    previewChecks.delete(store);
    patch.previewWarnings = [];
  }
  store.setState({ pilot: { ...store.getState().pilot, ...patch } });
}

const previewChecks = new WeakMap<Store, { key: string; check: PreviewCheck }>();

/**
 * 初回表示では未使用のテキスト付き study を最大 3 件選び、皆無なら使用済みに戻す。
 * 選択未操作で履歴が後着したときだけ一度選び直す。モデル名は S5 の入力を引き継ぐ
 */
export function initPilotSelection(store: Store): void {
  const state = store.getState();
  if (state.pilot.model === '' && state.schema.model !== '') {
    patchPilot(store, { model: state.schema.model });
  }
  if (
    state.pilot.selectionTouched ||
    (state.pilot.selectionInitialized &&
      (state.pilot.history === null || state.pilot.selectionHistoryApplied)) ||
    state.documents.records === null ||
    state.documents.studies === null
  ) {
    return;
  }
  // ガードで documents.records / studies は非 null。除外文書は既定選択の候補から外す（issue #181）
  const defaults = defaultPilotStudyIds(
    buildExtractionCandidates(state.documents.studies, state.documents.records),
    usedPilotStudyIds(state.pilot.history ?? []),
  );
  patchPilot(store, {
    selectionInitialized: true,
    selectionHistoryApplied: state.pilot.history !== null,
    selectedStudyIds: defaults,
  });
}

/** 対象 study チェックボックスの切替（最大 3 study。超過は無視して案内） */
export function togglePilotStudy(store: Store, studyId: string, selected: boolean): void {
  patchPilot(store, { selectionTouched: true });
  const current = store.getState().pilot.selectedStudyIds;
  if (!selected) {
    patchPilot(store, { selectedStudyIds: current.filter((id) => id !== studyId) });
    return;
  }
  if (current.includes(studyId)) {
    return;
  }
  if (current.length >= 3) {
    showToast(t('pilot.toastMax3'));
    return;
  }
  patchPilot(store, { selectedStudyIds: [...current, studyId] });
}

export function setPilotModel(store: Store, model: string): void {
  patchPilot(store, { model: model.trim() });
}

/** 本文に全ページ画像を追加するか切り替える。 */
export function setPilotPageImages(store: Store, enabled: boolean): void {
  patchPilot(store, { pageImages: enabled });
}

/**
 * フィールド選択チェックリストを全選択へリセットする（A-4: 画面入場のたびに全選択へ戻す。
 * storage への永続化はしない）。bootstrap の `#/pilot` ルート入場時に呼ぶ
 */
export function resetPilotFieldSelection(store: Store): void {
  patchPilot(store, {
    selectedFieldIds: null,
    collapsedFieldSections: [],
    pageImages: false,
  });
}

/** フィールドチェックリストの単一項目切替 */
export function togglePilotField(store: Store, fieldId: string, selected: boolean): void {
  const { schema, pilot } = store.getState();
  const allFieldIds = (schema.currentFields ?? []).map((field) => field.fieldId);
  patchPilot(store, {
    selectedFieldIds: toggleFieldSelection(pilot.selectedFieldIds, allFieldIds, fieldId, selected),
  });
}

/** section 見出しの全選択 / 全解除トグル */
export function togglePilotFieldSection(
  store: Store,
  sectionFieldIds: readonly string[],
  selected: boolean,
): void {
  const { schema, pilot } = store.getState();
  const allFieldIds = (schema.currentFields ?? []).map((field) => field.fieldId);
  patchPilot(store, {
    selectedFieldIds: toggleFieldSection(
      pilot.selectedFieldIds,
      allFieldIds,
      sectionFieldIds,
      selected,
    ),
  });
}

/** section の折りたたみ切替 */
export function togglePilotFieldSectionCollapse(store: Store, section: string): void {
  const { pilot } = store.getState();
  patchPilot(store, {
    collapsedFieldSections: toggleCollapsedSection(pilot.collapsedFieldSections, section),
  });
}

/** documents 一覧を解決する（documents スライスに読込済みならそれを使う） */
async function resolveDocuments(
  store: Store,
  deps: PilotServiceDeps,
  spreadsheetId: string,
): Promise<readonly DocumentRecord[]> {
  const cached = store.getState().documents.records;
  return cached ?? (await readDocuments(spreadsheetId, deps.google));
}

/**
 * Studies 一覧（抽出候補。除外文書は対象から外す。issue #181）を解決する
 * （documents スライスに読込済みならそれを使う）
 */
async function resolveStudies(
  store: Store,
  deps: PilotServiceDeps,
  spreadsheetId: string,
): Promise<StudySelectionItem[]> {
  const cachedStudies = store.getState().documents.studies;
  const studies = cachedStudies ?? (await readStudies(spreadsheetId, deps.google));
  const records = await resolveDocuments(store, deps, spreadsheetId);
  return buildExtractionCandidates(studies, records);
}

let pilotLocked = false;

/**
 * パイロット抽出を実行する（S6 の中核フロー）。
 * 完了後は最初の抽出済み文献の検証データを読み込み、埋め込み検証 UI へつなぐ
 */
export async function runPilot(store: Store, deps: PilotServiceDeps): Promise<void> {
  const state = store.getState();
  const project = state.currentProject;
  if (!project || state.pilot.running || pilotLocked) {
    return;
  }
  const fields = state.schema.currentFields;
  if (fields === null || fields.length === 0) {
    patchPilot(store, {
      runError: t('extraction.errNoSchema'),
    });
    return;
  }
  const { selectedStudyIds, model, selectedFieldIds } = state.pilot;
  // 除外済み study は候補から外して検証する（issue #181 PR レビュー対応）。
  // S6/S7 表示後に S3 で除外されると selectedStudyIds に除外済み ID が残るため
  const candidates = buildExtractionCandidates(
    state.documents.studies ?? [],
    state.documents.records ?? [],
  );
  const targetStudyIds = effectiveStudyIds(candidates, selectedStudyIds);
  if (targetStudyIds.length < 1 || targetStudyIds.length > 3) {
    patchPilot(store, { runError: t('pilot.errStudies') });
    return;
  }
  const allFieldIds = fields.map((field) => field.fieldId);
  if (selectedFieldCount(selectedFieldIds, allFieldIds) === 0) {
    patchPilot(store, { runError: t('extraction.errNoFields') });
    return;
  }
  if (model === '') {
    patchPilot(store, { runError: t('extraction.errNoModel') });
    return;
  }
  pilotLocked = true;
  try {
    const providerResolution = await resolveProviderConfig(model, deps);
    if (providerResolution.modelMismatch !== null) {
      patchPilot(store, { runError: providerModelMismatchMessage(model, providerResolution.provider) });
      return;
    }
    if (providerResolution.config === null) {
      patchPilot(store, { runError: missingApiKeyMessage(providerResolution.provider) });
      return;
    }
    // 選択サブセットで fields を絞り込む（全選択時は fieldIds: null。issue #80）。
    // 埋め込み検証 UI（runFields）は絞り込まず表のデザインの全項目のまま渡す（幽霊セルと同じ扱いで
    // 未抽出項目も人間が手動で判定できるようにするため。絞り込むのは LLM 呼び出し側の fields のみ）
    const fieldIds = resolveFieldIdsForRun(selectedFieldIds);
    const extractionFields = filterFieldsBySelection(fields, fieldIds);
    // 画像非対応モデルの実行ブロック（issue #191 レビュー対応）: extractService と同じ判定を
    // runExtraction 呼び出し前に行う。pilotView.ts には実行ボタンの disabled 表示（S7 と同等の
    // UI ガード）がまだ無いため、ここが唯一のガードになる
    const targetsForBlockCheck = documentsForStudies(candidates, targetStudyIds);
    if (
      isRunBlockedByImageUnsupportedModel(
        model,
        targetsForBlockCheck.some((doc) => doc.textStatus === 'no_text_layer'),
        providerResolution.provider,
      )
    ) {
      patchPilot(store, { runError: t('extraction.errImageUnsupportedModel', { model }) });
      return;
    }
    // AI へ送る前の同意（issue #381）。キャンセルなら画面を変えずに戻る
    if (!(await confirmAiDataConsent(deps, providerResolution.provider))) {
      return;
    }
    const previewKey = JSON.stringify([project.spreadsheetId, targetsForBlockCheck]);
    const pending = previewChecks.get(store);
    patchPilot(store, { checkingPreview: true });
    const previewCheck = pending?.key === previewKey
      ? pending.check
      : await preparePreviewCheck(targetsForBlockCheck, makeLoadDocumentPages(targetsForBlockCheck, deps.google));
    patchPilot(store, { checkingPreview: false });
    const latest = store.getState();
    const latestCandidates = buildExtractionCandidates(latest.documents.studies ?? [], latest.documents.records ?? []);
    const latestTargets = documentsForStudies(latestCandidates, effectiveStudyIds(latestCandidates, latest.pilot.selectedStudyIds));
    if (previewKey !== JSON.stringify([latest.currentProject?.spreadsheetId, latestTargets])) {
      return;
    }
    if (previewCheck.warnings.length > 0 && pending?.key !== previewKey) {
      previewChecks.set(store, { key: previewKey, check: previewCheck });
      patchPilot(store, { previewWarnings: previewCheck.warnings.map((warning) => warning.filename) });
      return;
    }
    previewChecks.delete(store);

    patchPilot(store, { running: true, runError: null, progress: null });
    // 選択 study の全文書を連結対象にする（study 単位抽出。§4.3）
    const selection = await resolveStudies(store, deps, project.spreadsheetId);
    const targets = documentsForStudies(selection, targetStudyIds);
    const { text: protocolContext } = await resolveProtocol(store, deps, project.spreadsheetId);

    // logs/llm フォルダを名前で解決（プロジェクト生成時に作成済み。Meta はトップフォルダ ID のみ保持）
    const logsFolder = await ensureChildFolder('logs', project.driveFolderId, deps.google);
    const llmFolder = await ensureChildFolder('llm', logsFolder.id, deps.google);

    const outcome = await runExtraction(
      {
        fallbackPricing: resolveFetchedPricing(store.getState(), model),
        spreadsheetId: project.spreadsheetId,
        logsLlmFolderId: llmFolder.id,
        runType: 'pilot',
        pageImages: resolveEffectivePageImages(state.pilot.pageImages, model, providerResolution.provider),
        documents: targets,
        previewWarnings: previewCheck.warnings,
        fields: extractionFields,
        model,
        protocolContext,
        fieldIds,
        onProgress: (progress) => patchPilot(store, { progress }),
      },
      {
        google: deps.google,
        apiKey: providerResolution.config.apiKey,
        profile: deps.profile,
        provider: providerResolution.config.provider,
        endpoint: providerResolution.config.endpoint,
        reasoningEffort: providerResolution.config.reasoningEffort,
        loadDocumentPages: previewCheck.loadDocumentPages,
        loadDocumentPageImages: makeLoadDocumentPageImages(targets, deps.google),
        buildProvider: deps.buildProvider,
        resolveRateLimitPolicy: deps.resolveRateLimitPolicy,
        newUuid: deps.newUuid,
        now: deps.now,
      },
    );

    // 進捗カウントへ反映（pilotRuns / evidenceRows / dataRows。ガードと #/home サマリの素材）。
    // dataRows は outcome.transferredRowCount（実際に Sheets へ書けた ai annotator 行数）を使う。
    // ここで buildAiAnnotationRows を呼び直さない: runExtraction 内で throw を握っても、
    // 呼び出し側の再計算が try/catch の外にあると同じ入力で再度 throw して runPilot の
    // catch へ落ち、専用の転記失敗文言が出せなくなる。加えて、ここは表のデザインの全項目
    // （fields）を渡していて runExtraction へ渡した extractionFields（run のサブセット）と
    // 食い違っていたため、この整理でその不整合も解消する
    const after = store.getState();
    store.setState({
      counts: {
        ...after.counts,
        pilotRuns: after.counts.pilotRuns + 1,
        evidenceRows: after.counts.evidenceRows + outcome.result.evidence.length,
        dataRows: after.counts.dataRows + outcome.transferredRowCount,
      },
      schema: { ...after.schema, migrationStale: true },
      pilot: {
        ...after.pilot,
        running: false,
        progress: null,
        run: outcome.run,
        matrix: emptyPilotMatrix(),
        runFields: [...fields],
        outcomeList: undefined,
        evidence: outcome.result.evidence,
        batchFailures: outcome.result.batchFailures,
        rejectedCount: outcome.result.rejectedItems.length,
        // 完了した run を履歴の先頭（最新）へ足し、自動読込済み扱いにする
        history: [outcome.run, ...(after.pilot.history ?? [])],
        historyInitialized: true,
        selectionTouched: false,
        selectionInitialized: false,
        selectionHistoryApplied: false,
        // ai 行への転記に失敗していれば既存の #pilot-run-error バナーへ出す（AI 抽出自体は
        // 成功しており Evidence は保存済みのため、study の抽出失敗と混同させない専用文言にする）
        runError:
          outcome.transferError === null
            ? null
            : t('extraction.transferErrorMessage', { reason: outcome.transferError }),
      },
    });
    initPilotSelection(store);
    // パイロット完了（done / partial_failure とも）でも #/verify・#/dashboard の読込済み
    // キャッシュを無効化する（PR #190 のレビュー対応。extractService と同じ理由）
    invalidateVerifyTargets(store);
    invalidateDashboard(store);
    if (outcome.transferError !== null) {
      // 転記失敗は toastDone / toastPartial とは別の専用トーストで知らせる
      // （「一部の study が失敗したので再試行」という誤解を避けるため）
      showToast(t('extraction.toastTransferFailed'));
    } else {
      showToast(
        outcome.run.status === 'done'
          ? t('pilot.toastDone', { n: outcome.result.evidence.length })
          : t('pilot.toastPartial'),
      );
    }
    // 最初の抽出 study を検証 UI に開く（配下の全文書を連結表示。v0.10 フェーズ 3）
    const firstStudyId = outcome.run.studyIds[0];
    if (firstStudyId !== undefined) {
      await loadPilotVerification(store, deps, firstStudyId);
    }
    if (store.getState().pilot.matrix?.runId !== outcome.run.runId) await loadPilotMatrix(store, deps);
  } catch (err) {
    previewChecks.delete(store);
    patchPilot(store, { running: false, progress: null, runError: toMessage(err) });
  } finally {
    if (store.getState().pilot.checkingPreview) {
      patchPilot(store, { checkingPreview: false });
    }
    pilotLocked = false;
  }
}

/**
 * これまでのパイロット結果の履歴を読み込む（S6 初回表示 + エラー再読込）。
 * 読込済み（history 非 null）は force 指定がない限り no-op（他サービスの load* と同じ規約）
 */
export async function loadPilotHistory(
  store: Store,
  deps: PilotServiceDeps,
  options: { force?: boolean } = {},
): Promise<void> {
  const state = store.getState();
  const project = state.currentProject;
  if (!project || state.pilot.historyLoading) {
    return;
  }
  if (state.pilot.history !== null && options.force !== true) {
    return;
  }
  patchPilot(store, { historyLoading: true, historyError: null });
  try {
    const history = await readPilotRuns(project.spreadsheetId, deps.google);
    patchPilot(store, { historyLoading: false, history });
    initPilotSelection(store);
  } catch (err) {
    patchPilot(store, { historyLoading: false, historyError: toMessage(err) });
  }
}

/**
 * 起動後に最新のパイロット結果を一度だけ自動読込する（既存データがあれば「最初から」にしない）。
 * 履歴未読込・読込失敗（history === null）のときは初期化フラグを立てず、再読込でやり直せるようにする。
 * このセッションで既に run を持っている（実行直後など）ときは上書きしない
 */
export async function autoLoadLatestPilotRun(
  store: Store,
  deps: PilotServiceDeps,
): Promise<void> {
  const { pilot } = store.getState();
  if (pilot.historyInitialized || pilot.history === null) {
    return;
  }
  patchPilot(store, { historyInitialized: true });
  const latest = pilot.history[0];
  if (latest === undefined || pilot.run !== null) {
    return;
  }
  await loadPilotRun(store, deps, latest.runId);
}

/**
 * 履歴の特定 run を読み込んで結果サマリ + 埋め込み検証 UI を復元する（S6「履歴から選択」）。
 * Evidence を当該 run で絞り、run の schema_version の項目を解決してから最初の文献の検証を開く
 */
export async function loadPilotRun(
  store: Store,
  deps: PilotServiceDeps,
  runId: string,
): Promise<void> {
  const state = store.getState();
  const project = state.currentProject;
  if (!project || state.pilot.running || state.pilot.loadingRunId !== null) {
    return;
  }
  const run = state.pilot.history?.find((candidate) => candidate.runId === runId);
  if (run === undefined) {
    patchPilot(store, { historyError: t('pilot.errRunNotFound', { id: runId }) });
    return;
  }
  // 表示中の PDF を破棄してから読み込む（pdfjs のメモリ解放）
  await state.pilot.verification?.disposePdf?.();
  patchPilot(store, {
    loadingRunId: runId,
    historyError: null,
    runError: null,
    run: null,
    matrix: emptyPilotMatrix(),
    runFields: null,
    outcomeList: undefined,
    evidence: null,
    // 履歴 run はバッチ失敗の内訳を再構成できないため空にする（サマリは run.status で表示）
    batchFailures: [],
    rejectedCount: 0,
    verifyStudyId: null,
    verification: null,
    verifyLoading: false,
    verifyError: null,
    studyValues: null,
  });
  try {
    const allEvidence = await readEvidenceRows(project.spreadsheetId, deps.google);
    const fields = await getSchemaFieldsByVersion(
      project.spreadsheetId,
      run.schemaVersion,
      deps.google,
    );
    patchPilot(store, {
      loadingRunId: null,
      run,
      runFields: fields,
      evidence: allEvidence.filter((item) => item.runId === runId),
    });
    // run は study 単位（studyIds）。最初の study を検証 UI に開く（配下の全文書を連結表示）
    const firstStudyId = run.studyIds[0];
    if (firstStudyId !== undefined) {
      await loadPilotVerification(store, deps, firstStudyId, allEvidence);
    }
    if (store.getState().pilot.matrix?.runId !== run.runId) await loadPilotMatrix(store, deps);
  } catch (err) {
    patchPilot(store, { loadingRunId: null, historyError: toMessage(err) });
  }
}

/** store ごとの検証データ束の読み込みの通し番号（後から始めた読み込みだけを画面へ反映する） */
const verifyLoadSeq = new WeakMap<Store, number>();

/**
 * 埋め込み検証 UI のデータ束を読み込む（study 切替を含む。v0.10 フェーズ 3 = study 単位）。
 * study 配下の全文書を連結して開き、根拠クリックで出所 PDF へ切替わる。
 * PDF の読み込み失敗は verifyError にせず pdfError として持ち、フォーム側の検証は続行できる。
 * 読み込み中の表示は最初の await より前に出す。前の study のパネルが PDF の破棄や Studies の解決を
 * 待つ間も操作できると、その間の操作（レイアウトの切替など）が新しいパネルで失われるため
 */
export async function loadPilotVerification(
  store: Store,
  deps: PilotServiceDeps,
  studyId: string,
  allEvidence?: Evidence[],
): Promise<void> {
  const state = store.getState();
  const project = state.currentProject;
  const { run, runFields, evidence } = state.pilot;
  if (!project || run === null || runFields === null || evidence === null) {
    return;
  }
  const seq = (verifyLoadSeq.get(store) ?? 0) + 1;
  verifyLoadSeq.set(store, seq);
  const isStale = (): boolean => verifyLoadSeq.get(store) !== seq;
  const previous = state.pilot.verification;
  patchPilot(store, {
    verifyLoading: true,
    verifyError: null,
    verifyStudyId: studyId,
    verification: null,
    studyValues: null,
    // 楽観ロックのトークン・競合バナーもデータ束読込のたびにリセットする（issue #64）
    studyRowUpdatedAt: null,
    resultsRowUpdatedAt: {},
    conflictMessage: null,
  });
  // 前の study の PDF を破棄してから読み込む（pdfjs のメモリ解放）
  await previous?.disposePdf?.();
  try {
    const selection = await resolveStudies(store, deps, project.spreadsheetId);
    const item = selection.find((candidate) => candidate.study.studyId === studyId);
    if (item === undefined) {
      throw new Error(t('pilot.errStudyNotFound', { id: studyId }));
    }
    const outcomeList = state.pilot.outcomeList === undefined
      ? await readCurrentOutcomeList(project.spreadsheetId, deps.google)
      : state.pilot.outcomeList;
    patchPilot(store, { outcomeList });
    const bundle = await loadVerificationBundle(
      {
        spreadsheetId: project.spreadsheetId,
        study: item.study,
        documents: item.documents,
        fields: runFields,
        outcomeList,
        quoteSetRows: [],
        quoteEvidence: [],
        evidence: evidence.filter((row) => row.studyId === studyId),
        schemaVersion: run.schemaVersion,
        annotatorType: annotatorTypeForRole(state.role.role ?? 'owner'),
        // 「許容値外」警告の `#/schema` 導線は owner だけに出す（issue #254）
        canEditSchema: (state.role.role ?? 'owner') === 'owner',
      },
      deps,
    );
    await loadPilotMatrix(store, deps, {
      decisions: bundle.allDecisions, annotator: bundle.verification.annotator, evidence: allEvidence,
    });
    const hasOutcomeKeys = (rows: readonly { entityKey: string }[]): boolean =>
      rows.some((row) => parseEntityKey(row.entityKey)?.level === 'outcome_result');
    // プロジェクト全体の Evidence で判定する。論文を切り替えるたびに Evidence タブを読み直さないよう、
    // 全件を渡されていない読み込みでは、前に開いた論文での判定結果を使い回す
    const previousRequired = state.pilot.verification?.outcomeMigrationRequired;
    bundle.verification.outcomeMigrationRequired = outcomeList === null
      && (hasOutcomeKeys(bundle.allDecisions) || (allEvidence !== undefined
        ? hasOutcomeKeys(allEvidence)
        : previousRequired ?? hasOutcomeKeys(await readEvidenceRows(project.spreadsheetId, deps.google))));
    if (isStale()) {
      // 読み込み中に別の study へ切り替えられた。古い束は表示せずに捨てる
      await bundle.verification.disposePdf?.();
      return;
    }
    patchPilot(store, {
      verifyLoading: false,
      verification: bundle.verification,
      studyValues: bundle.studyValues,
      layoutMode: bundle.layoutMode,
      paneLayout: bundle.paneLayout,
      studyRowUpdatedAt: bundle.studyRowUpdatedAt,
      resultsRowUpdatedAt: bundle.resultsRowUpdatedAt,
    });
  } catch (err) {
    if (isStale()) {
      return;
    }
    patchPilot(store, { verifyLoading: false, verifyError: toMessage(err) });
    await loadPilotMatrix(store, deps);
  }
}

/**
 * 検証パネルのレイアウトモードを切替える（`#verify-layout-toggle`。パネル側は楽観反映済み）。
 * store へ反映しつつ settingsStore へ永続化する（S6 / S8 で設定を共有）
 */
export async function setPilotLayoutMode(
  store: Store,
  deps: PilotServiceDeps,
  mode: VerifyLayoutMode,
): Promise<void> {
  patchPilot(store, { layoutMode: mode });
  await persistVerifyLayoutMode(mode, deps);
}

/**
 * 検証パネルの 2 ペインのサイズ調整（issue #193）を永続化する。パネル側がスプリッタの
 * ドラッグ終了時（pointerup）に 1 回だけ呼ぶ（ドラッグ中は呼ばない。パネル側のコメント参照）
 */
export async function setPilotPaneLayout(
  store: Store,
  deps: PilotServiceDeps,
  layout: VerifyPaneLayout,
): Promise<void> {
  patchPilot(store, { paneLayout: layout });
  await persistVerifyPaneLayout(layout, deps);
}

/**
 * 検証パネルの判定 1 操作を永続化する（requirements.md §4.2「判定ごとに即時書き込み」）。
 * パネル側は楽観更新済みのため、失敗時はオフラインキューへ退避して後で再送する
 */
export async function persistPilotDecision(
  store: Store,
  deps: PilotServiceDeps,
  decision: Decision,
): Promise<void> {
  const state = store.getState();
  const project = state.currentProject;
  if (!project) {
    return;
  }
  const field = state.pilot.runFields?.find(
    (candidate: SchemaField) => candidate.fieldId === decision.fieldId,
  );
  if (field === undefined) {
    showToast(t('verify.errFieldNotInSchema', { id: decision.fieldId }));
    return;
  }
  let studyValues: Record<string, string | null> | null = null;
  if (field.entityLevel === 'study' && !isConsultAction(decision.action)) {
    studyValues = { ...(state.pilot.studyValues ?? {}), [field.fieldName]: decision.value };
    patchPilot(store, { studyValues });
  }
  const write: QueuedDecisionWrite = {
    decision,
    fieldName: field.fieldName,
    entityLevel: field.entityLevel,
    studyValues,
  };
  // 楽観ロックの期待値の読み取り → 保存 → 結果反映を丸ごと排他区間にする（キー = spreadsheetId。
  // verifyService.persistVerifyDecision と同じキー空間（verificationService.withSpreadsheetWriteLock）
  // を共有し、S6 / S8 の同時実行も直列化する。期待値の読み取りを排他の外に出すと、直列化で
  // 順番待ちしている間に先行書き込みでシート側の updated_at が進んでしまい、自分が握っている
  // 古いトークンで偽の競合（AnnotationConflictError）になる。studyValues の楽観反映と早期 return は
  // 排他の外のままでよい（JS は単一スレッドのため getState → patchPilot の同期区間はアトミックで、
  // 連続操作でも後続は先行分を含んだ studyValues を作れる）
  await withSpreadsheetWriteLock(project.spreadsheetId, async () => {
    const current = store.getState().pilot;
    // 楽観ロックの期待値（issue #64）: study 項目は自分の StudyData 行の updated_at、
    // それ以外は自分の該当 ResultsData セルの updated_at（無ければ「行が無い」を期待）
    const expectedUpdatedAt =
      field.entityLevel === 'study'
        ? current.studyRowUpdatedAt
        : (current.resultsRowUpdatedAt[resultsCellKeyOf(decision.entityKey, decision.fieldId)] ??
          null);
    const result = await persistDecisionWrite(project.spreadsheetId, write, deps, expectedUpdatedAt);
    invalidateDashboard(store);
    store.setState({ export: { ...store.getState().export, built: null, rSetMaterials: null } });
    if (result.status !== 'conflict') {
      const matrix = store.getState().pilot.matrix ?? emptyPilotMatrix();
      patchPilot(store, { matrix: { ...matrix, decisions: [...matrix.decisions, decision] } });
    }
    if (result.status === 'queued') {
      patchPilot(store, { queuedDecisions: store.getState().pilot.queuedDecisions + 1 });
    } else if (result.status === 'conflict') {
      patchPilot(store, { conflictMessage: result.message });
    } else {
      const latest = store.getState().pilot;
      const folded = foldDecisionWriteTokens(result.written, {
        studyRowUpdatedAt: latest.studyRowUpdatedAt,
        resultsRowUpdatedAt: latest.resultsRowUpdatedAt,
      });
      patchPilot(store, {
        queuedDecisions: result.remainingCount,
        studyRowUpdatedAt: folded.studyRowUpdatedAt,
        resultsRowUpdatedAt: folded.resultsRowUpdatedAt,
      });
    }
  });
}

/**
 * 埋め込み検証パネルの群構成確定を永続化し、次回読み込み用に楽観結果をスライスへ反映する。
 * パネル側は確定を楽観反映済みのため、失敗時はトーストのみ（verificationService 側で表示）
 */
export async function persistPilotArmConfirmation(
  store: Store,
  deps: PilotServiceDeps,
  arms: readonly { armKey: string; armName: string }[],
): Promise<void> {
  const state = store.getState();
  const project = state.currentProject;
  const verification = state.pilot.verification;
  if (!project || verification === null) {
    return;
  }
  await persistArmConfirmation(
    project.spreadsheetId,
    {
      studyId: verification.study.studyId,
      arms,
      annotator: verification.annotator,
      annotatorType: verification.annotatorType,
      confirmedAt: (deps.now ?? nowIso8601)(),
    },
    deps,
  );
}

/**
 * 埋め込み検証パネルで人間が追加した entity インスタンスを Decisions へ追記する。
 * ResultsData は各セルの判定時に保存する。
 */
export async function persistPilotInstanceDeclarations(
  store: Store,
  deps: PilotServiceDeps,
  decisions: readonly Decision[],
): Promise<void> {
  const project = store.getState().currentProject;
  if (!project) {
    return;
  }
  await persistInstanceDeclarations(project.spreadsheetId, decisions, deps);
  store.setState({ schema: { ...store.getState().schema, migrationStale: true } });
}

/**
 * 埋め込み検証パネルの「AI で再特定」ボタン（issue #94）。relocateQuoteService.relocateQuote へ
 * 委譲する薄いラッパで、store から spreadsheetId / Drive フォルダ / 対象項目 / 出所文書の
 * extracted_texts を解決するだけの責務を持つ（LLM 呼び出し・アンカリング・Evidence 追記の
 * 実体は relocateQuoteService 側）。verificationPanel.ts はこの戻り値を await して
 * ローカルの楽観反映（ハイライト差し替え・ジャンプ）を行う
 */
export async function persistPilotRelocateQuote(
  store: Store,
  deps: PilotServiceDeps,
  evidence: Evidence,
): Promise<RelocateQuoteOutcome> {
  const state = store.getState();
  const project = state.currentProject;
  const verification = state.pilot.verification;
  if (!project || verification === null) {
    return { status: 'not_found', message: t('pilot.relocateNotLoaded') };
  }
  const field = verification.fields.find((candidate) => candidate.fieldId === evidence.fieldId);
  const documentView = verification.documents.find(
    (view) => view.document.documentId === evidence.documentId,
  );
  if (field === undefined || documentView === undefined) {
    return { status: 'not_found', message: t('pilot.relocateNoTarget') };
  }
  const outcome = await relocateQuote(
    {
      spreadsheetId: project.spreadsheetId,
      driveFolderId: project.driveFolderId,
      evidence,
      field,
      documentPages: documentView.extractedPages,
    },
    deps,
  );
  // 再特定できた根拠を run の Evidence にも足す（項目 × 論文マトリクスが、検証パネルと同じく
  // 最新の根拠でアンカリングの成否を判定できるようにする。同じセルは後ろの行が優先される）
  const runEvidence = store.getState().pilot.evidence;
  if (outcome.status === 'relocated' && runEvidence !== null) {
    patchPilot(store, { evidence: [...runEvidence, outcome.evidence] });
  }
  return outcome;
}
