// #/extract（S7）のサービス層（v0.10 study / document）。
// - 対象読み込み: ExtractionRuns から抽出済み study を引き（完了行のみ）、「未抽出の全 study」を既定選択にする
// - 一括実行: extractionService.runExtraction（runType = 'full'）を配線し、
//   study 単位の進捗（features/extraction/studyProgress）へ畳み込む。抽出は study の全文書を連結して 1 回
// - 失敗 study の再試行: runType = 'single_study' で当該 1 study のみ再実行する
import type { DocumentRecord } from '../../domain/document';
import { resolveFetchedPricing } from '../fetchedPricing';
import type { StudyRecord } from '../../domain/study';
import type { SchemaField } from '../../domain/schemaField';
import { readDocuments } from '../../features/documents/documentRepository';
import { readStudies } from '../../features/documents/studyRepository';
import {
  buildExtractionCandidates,
  documentsForStudies,
  effectiveStudyIds,
} from '../../features/documents/studySelection';
import { makeLoadDocumentPages } from '../../features/documents/loadDocumentPages';
import { preparePreviewCheck, type PreviewCheck } from '../../features/documents/preparePreviewCheck';
import { makeLoadDocumentPageImages } from '../../features/documents/loadDocumentPageImages';
import {
  filterFieldsBySelection,
  resolveFieldIdsForRun,
  selectedFieldCount,
  toggleCollapsedSection,
  toggleFieldSection,
  toggleFieldSelection,
  type FieldSubsetBadge,
} from '../../features/extraction/fieldSelection';
import {
  createStudyProgressTracker,
  type ExtractStudyRow,
} from '../../features/extraction/studyProgress';
import { resolveOutcomeChunkingFromSchemaState } from '../../features/extraction/outcomeChunking';
import { planRun } from '../../features/extraction/planRun';
import {
  readRunStudyCoverage,
  type CompletedRunStudySummary,
} from '../../features/extraction/runRepository';
import { getSchemaFieldsByVersion } from '../../features/schema/schemaRepository';
import { ensureChildFolder } from '../../lib/google/drive';
import type { GoogleApiDeps } from '../../lib/google/types';
import { missingApiKeyMessage, providerModelMismatchMessage } from '../../lib/llm/modelCatalog';
import { confirmAiDataConsent } from '../../lib/llm/aiDataConsent';
import {
  isRunBlockedByImageUnsupportedModel,
  resolveEffectivePageImages,
  resolveProviderConfig,
  type ProviderConfig,
} from '../../lib/llm/providerFactory';
import type { ExtractState, Store } from '../store';
import { showToast } from '../ui/toast';
import { t } from '../../lib/i18n';
import { runExtraction, type RunExtractionOutcome } from './extractionService';
import { resolveProtocol, type SchemaServiceDeps } from './schemaService';
import { loadExtractBudget } from './usageService';
import { invalidateDashboard } from './dashboardService';
import { invalidateVerifyTargets } from './verifyService';

/** S5 と同じ依存で足りる（google + loadApiKey + buildProvider。resolveProtocol も共用） */
export type ExtractServiceDeps = SchemaServiceDeps;

function toMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** extract スライスだけを差し替える setState ヘルパ（他スライスは維持） */
function patchExtract(store: Store, patch: Partial<ExtractState>): void {
  if ('selectedStudyIds' in patch || 'model' in patch || 'selectedFieldIds' in patch || 'pageImages' in patch) {
    previewChecks.delete(store);
    patch.previewWarnings = [];
    patch.confirming = false;
  }
  store.setState({ extract: { ...store.getState().extract, ...patch } });
}

const previewChecks = new WeakMap<Store, { key: string; check: PreviewCheck }>();

/** documents 一覧を解決する（documents スライスに読込済みならそれを使う） */
async function resolveDocuments(
  store: Store,
  google: GoogleApiDeps,
  spreadsheetId: string,
): Promise<readonly DocumentRecord[]> {
  const cached = store.getState().documents.records;
  return cached ?? (await readDocuments(spreadsheetId, google));
}

/** Studies 一覧を解決する（documents スライスに読込済みならそれを使う） */
async function resolveStudies(
  store: Store,
  google: GoogleApiDeps,
  spreadsheetId: string,
): Promise<readonly StudyRecord[]> {
  const cached = store.getState().documents.studies;
  return cached ?? (await readStudies(spreadsheetId, google));
}

/**
 * ExtractionRuns の study カバレッジ（抽出済み = 完了行のみ / 中断 run の残り）を読み込む。
 * 既定選択（未抽出の全 study）・「抽出済み」バッジ・中断バナーの素材。
 * あわせて documents / studies を documents スライスへ読み込む（選択リスト表示のため）。
 * 中断 run の study は抽出済みに数えないため、そのまま既定選択に含まれて再開できる
 */
export async function loadExtractTargets(
  store: Store,
  deps: ExtractServiceDeps,
  options: { force?: boolean } = {},
): Promise<void> {
  const state = store.getState();
  const project = state.currentProject;
  if (!project || state.extract.loading) {
    return;
  }
  if (state.extract.extractedStudyIds !== null && options.force !== true) {
    void loadExtractBudget(store, deps);
    return;
  }
  patchExtract(store, { loading: true, loadError: null });
  try {
    const coverage = await readRunStudyCoverage(project.spreadsheetId, deps.google);
    const documents = await resolveDocuments(store, deps.google, project.spreadsheetId);
    const studies = await resolveStudies(store, deps.google, project.spreadsheetId);
    const fieldSubsetBadges = await loadFieldSubsetBadges(
      project.spreadsheetId,
      deps.google,
      coverage.latestCompletedRunByStudy,
    );
    void loadExtractBudget(store, deps);
    // 選択リスト表示のため documents スライスへも反映（未読込だったときのみ）
    const after = store.getState().documents;
    store.setState({
      documents: {
        ...after,
        records: after.records ?? [...documents],
        studies: after.studies ?? [...studies],
      },
    });
    patchExtract(store, {
      loading: false,
      extractedStudyIds: [...coverage.extracted],
      interruptedStudyIds: [...coverage.interrupted],
      fieldSubsetBadges,
    });
  } catch (err) {
    patchExtract(store, { loading: false, loadError: toMessage(err) });
  }
}

/**
 * S7 の「直近 run は n/m 項目」バッジ注記の素材（issue #80）。study_id ごとに、直近の完了 run が
 * サブセット（fieldIds ≠ null）だったときだけ { selected, total } を持つ
 * （全項目 run が直近だった study は注記なし = キーを持たない）。
 * latestByStudy は readRunStudyCoverage が ExtractionRuns を読んだついでに組み立てた値を渡す
 * （バッジ専用に同じタブをもう一度 GET しないため）
 */
async function loadFieldSubsetBadges(
  spreadsheetId: string,
  google: GoogleApiDeps,
  latestByStudy: ReadonlyMap<string, CompletedRunStudySummary>,
): Promise<Record<string, FieldSubsetBadge>> {
  const fieldsByVersion = new Map<number, SchemaField[]>();
  const badges: Record<string, FieldSubsetBadge> = {};
  for (const [studyId, run] of latestByStudy) {
    if (run.fieldIds === null) {
      continue;
    }
    let fields = fieldsByVersion.get(run.schemaVersion);
    if (fields === undefined) {
      fields = await getSchemaFieldsByVersion(spreadsheetId, run.schemaVersion, google);
      fieldsByVersion.set(run.schemaVersion, fields);
    }
    badges[studyId] = { selected: run.fieldIds.length, total: fields.length };
  }
  return badges;
}

/**
 * フィールド選択チェックリストを全選択へリセットする（A-4: 画面入場・対象再読込のたびに
 * 全選択へ戻す。storage への永続化はしない）。bootstrap の `#/extract` ルート入場時と
 * `onReloadTargets` の両方から呼ぶ
 */
export function resetExtractFieldSelection(store: Store): void {
  patchExtract(store, {
    selectedFieldIds: null,
    collapsedFieldSections: [],
    pageImages: false,
  });
}

/** 本文に全ページ画像を追加するか切り替える。 */
export function setExtractPageImages(store: Store, enabled: boolean): void {
  patchExtract(store, { pageImages: enabled });
}

/** フィールドチェックリストの単一項目切替 */
export function toggleExtractField(store: Store, fieldId: string, selected: boolean): void {
  const { schema, extract } = store.getState();
  const allFieldIds = (schema.currentFields ?? []).map((field) => field.fieldId);
  patchExtract(store, {
    selectedFieldIds: toggleFieldSelection(extract.selectedFieldIds, allFieldIds, fieldId, selected),
  });
}

/** section 見出しの全選択 / 全解除トグル */
export function toggleExtractFieldSection(
  store: Store,
  sectionFieldIds: readonly string[],
  selected: boolean,
): void {
  const { schema, extract } = store.getState();
  const allFieldIds = (schema.currentFields ?? []).map((field) => field.fieldId);
  patchExtract(store, {
    selectedFieldIds: toggleFieldSection(
      extract.selectedFieldIds,
      allFieldIds,
      sectionFieldIds,
      selected,
    ),
  });
}

/** section の折りたたみ切替 */
export function toggleExtractFieldSectionCollapse(store: Store, section: string): void {
  const { extract } = store.getState();
  patchExtract(store, {
    collapsedFieldSections: toggleCollapsedSection(extract.collapsedFieldSections, section),
  });
}

/**
 * 初回表示時の既定選択: まだ一度も抽出されていない全 study（ui-states.md §3）。
 * pdf_native 対応（handoff-scanned-pdf-native-highlight.md §7.4 PR2）によりテキスト層が無い
 * study もページ画像で抽出できるため、hasTextLayer では絞り込まない。
 * モデル名は S6 / S5 の入力があれば引き継ぐ。一度初期化したら再実行しない
 */
export function initExtractSelection(store: Store): void {
  const state = store.getState();
  const { extract, documents } = state;
  if (
    extract.selectionInitialized ||
    documents.records === null ||
    documents.studies === null ||
    extract.extractedStudyIds === null
  ) {
    return;
  }
  const extracted = new Set(extract.extractedStudyIds);
  // ガードで documents.records / studies は非 null。除外文書は既定選択の候補から外す（issue #181）
  const defaults = buildExtractionCandidates(documents.studies, documents.records)
    .filter((item) => !extracted.has(item.study.studyId))
    .map((item) => item.study.studyId);
  patchExtract(store, {
    selectionInitialized: true,
    selectedStudyIds: defaults,
    model: extract.model === '' ? state.pilot.model || state.schema.model : extract.model,
  });
}

/** 対象 study チェックボックスの切替（上限なし。抽出済みの再抽出も選択可） */
export function toggleExtractStudy(store: Store, studyId: string, selected: boolean): void {
  const current = store.getState().extract.selectedStudyIds;
  if (!selected) {
    patchExtract(store, { selectedStudyIds: current.filter((id) => id !== studyId) });
    return;
  }
  if (!current.includes(studyId)) {
    patchExtract(store, { selectedStudyIds: [...current, studyId] });
  }
}

/**
 * study 選択の一括トグル（issue #180）。
 * selected=true: 未抽出 study をまとめて選択する（個別に選んだ抽出済み study の選択は維持）。
 * selected=false: 全 study の選択を一括解除する。
 */
export function toggleAllExtractStudies(
  store: Store,
  unextractedStudyIds: readonly string[],
  selected: boolean,
): void {
  if (!selected) {
    patchExtract(store, { selectedStudyIds: [] });
    return;
  }
  const current = store.getState().extract.selectedStudyIds;
  const merged = [...current];
  for (const studyId of unextractedStudyIds) {
    if (!merged.includes(studyId)) {
      merged.push(studyId);
    }
  }
  patchExtract(store, { selectedStudyIds: merged });
}

export function setExtractModel(store: Store, model: string): void {
  patchExtract(store, { model: model.trim() });
}

/**
 * 「一括抽出を実行」: 入力を検証し、実行確認カード（#extract-confirm）を開く。
 * 実行自体は confirmExtractRun が行う（確認を経ずに実行は始まらない — ui-states.md §3）
 */
export async function requestExtractRun(store: Store, deps: ExtractServiceDeps): Promise<void> {
  const { extract, schema, documents, currentProject } = store.getState();
  if (extract.running || extract.checkingPreview || extract.retryingStudyId !== null) {
    return;
  }
  if (schema.currentFields === null || schema.currentFields.length === 0) {
    patchExtract(store, {
      runError: t('extraction.errNoSchema'),
    });
    return;
  }
  // 除外済み study は候補から外して検証する（issue #181 PR レビュー対応）。
  // S6/S7 表示後に S3 で除外されると selectedStudyIds に除外済み ID が残るため
  const candidates = buildExtractionCandidates(documents.studies ?? [], documents.records ?? []);
  if (effectiveStudyIds(candidates, extract.selectedStudyIds).length === 0) {
    patchExtract(store, { runError: t('extract.errNoStudies') });
    return;
  }
  const allFieldIds = schema.currentFields.map((field) => field.fieldId);
  if (selectedFieldCount(extract.selectedFieldIds, allFieldIds) === 0) {
    patchExtract(store, { runError: t('extraction.errNoFields') });
    return;
  }
  if (extract.model === '') {
    patchExtract(store, { runError: t('extraction.errNoModel') });
    return;
  }
  const providerResolution = await resolveProviderConfig(extract.model, deps);
  if (providerResolution.modelMismatch !== null) {
    patchExtract(store, { runError: providerModelMismatchMessage(extract.model, providerResolution.provider) });
    return;
  }
  if (providerResolution.config === null) {
    patchExtract(store, { runError: missingApiKeyMessage(providerResolution.provider) });
    return;
  }
  // 画像非対応モデルの実行ブロック: extractView.ts の実行ボタン disabled は起動時に読み込んだ
  // 接続方式スナップショット（state.llmProviderOverride）で判定するが、ここは実際に解決済みの
  // provider（接続方式 override を反映済み）で二重に確認する（defense in depth）
  const targets = documentsForStudies(candidates, effectiveStudyIds(candidates, extract.selectedStudyIds));
  if (
    isRunBlockedByImageUnsupportedModel(
      extract.model,
      targets.some((doc) => doc.textStatus === 'no_text_layer'),
      providerResolution.provider,
    )
  ) {
    patchExtract(store, {
      runError: t('extraction.errImageUnsupportedModel', { model: extract.model }),
    });
    return;
  }
  previewChecks.delete(store);
  const previewKey = JSON.stringify([currentProject?.spreadsheetId, targets]);
  patchExtract(store, { checkingPreview: true });
  try {
    const check = await preparePreviewCheck(targets, makeLoadDocumentPages(targets, deps.google));
    const latest = store.getState();
    const latestCandidates = buildExtractionCandidates(latest.documents.studies ?? [], latest.documents.records ?? []);
    const latestTargets = documentsForStudies(latestCandidates, effectiveStudyIds(latestCandidates, latest.extract.selectedStudyIds));
    if (previewKey !== JSON.stringify([latest.currentProject?.spreadsheetId, latestTargets])) {
      return;
    }
    previewChecks.set(store, { key: previewKey, check });
    patchExtract(store, {
      runError: null,
      confirming: true,
      previewWarnings: check.warnings.map((warning) => warning.filename),
    });
  } finally {
    patchExtract(store, { checkingPreview: false });
  }
}

export function cancelExtractConfirm(store: Store): void {
  previewChecks.delete(store);
  patchExtract(store, { confirming: false, previewWarnings: [] });
}

/** 抽出 1 回ぶんの共通実行（full / single_study）。進捗を studyRows へ畳み込む */
async function performRun(
  store: Store,
  deps: ExtractServiceDeps,
  params: {
    spreadsheetId: string;
    driveFolderId: string;
    runType: 'full' | 'single_study';
    /** 抽出する study_id 群（進捗トラッカーの分母） */
    studyIds: readonly string[];
    /** studyIds の配下文書すべて（連結・アンカリングの対象） */
    targets: readonly DocumentRecord[];
    /** 選択サブセットで絞り込んだ fields（全選択時は schema.currentFields の全件。issue #80） */
    fields: readonly SchemaField[];
    /** ExtractionRuns へ記録する run 単位のフィールド選択（全選択時は null。issue #80） */
    fieldIds: string[] | null;
    model: string;
    providerConfig: ProviderConfig;
    pageImages: boolean;
    onStudyRows: (rows: ExtractStudyRow[]) => void;
  },
): Promise<RunExtractionOutcome> {
  const key = JSON.stringify([params.spreadsheetId, params.targets]);
  const pending = previewChecks.get(store);
  previewChecks.delete(store);
  const previewCheck = pending?.key === key
    ? pending.check
    : await preparePreviewCheck(params.targets, makeLoadDocumentPages(params.targets, deps.google));
  const { text: protocolContext } = await resolveProtocol(store, deps, params.spreadsheetId);

  // 進捗リストの分母（study 別バッチ数）を実行前に計画しておく。
  // runExtraction は内部で再計画するが、同一入力なら計画は一致する（extractionService の契約）
  const plan = planRun({
    outcomeChunking: resolveOutcomeChunkingFromSchemaState(store.getState().schema, params.fields),
    fallbackPricing: resolveFetchedPricing(store.getState(), params.model),
    documents: params.targets,
    fields: params.fields,
    model: params.model,
    protocolContext,
    pageImages: params.pageImages,
    providerOverride: params.providerConfig.provider,
  });
  const tracker = createStudyProgressTracker(params.studyIds, plan.batches);
  params.onStudyRows(tracker.rows());

  // logs/llm フォルダを名前で解決（プロジェクト生成時に作成済み。Meta はトップフォルダ ID のみ保持）
  const logsFolder = await ensureChildFolder('logs', params.driveFolderId, deps.google);
  const llmFolder = await ensureChildFolder('llm', logsFolder.id, deps.google);

  const outcome = await runExtraction(
    {
      fallbackPricing: resolveFetchedPricing(store.getState(), params.model),
      spreadsheetId: params.spreadsheetId,
      logsLlmFolderId: llmFolder.id,
      runType: params.runType,
      pageImages: params.pageImages,
      documents: params.targets,
      previewWarnings: previewCheck.warnings,
      fields: params.fields,
      model: params.model,
      protocolContext,
      fieldIds: params.fieldIds,
      onProgress: (progress) => {
        tracker.onProgress(progress);
        patchExtract(store, { progress });
        params.onStudyRows(tracker.rows());
      },
    },
    {
      google: deps.google,
      apiKey: params.providerConfig.apiKey,
      profile: deps.profile,
      provider: params.providerConfig.provider,
      endpoint: params.providerConfig.endpoint,
      reasoningEffort: params.providerConfig.reasoningEffort,
      loadDocumentPages: previewCheck.loadDocumentPages,
      loadDocumentPageImages: makeLoadDocumentPageImages(params.targets, deps.google),
      buildProvider: deps.buildProvider,
      resolveRateLimitPolicy: deps.resolveRateLimitPolicy,
      newUuid: deps.newUuid,
      now: deps.now,
    },
  );

  // 進捗カウントへ反映（evidenceRows / dataRows。ガードと #/home サマリの素材）。
  // dataRows は outcome.transferredRowCount（実際に Sheets へ書けた ai annotator 行数）を使う。
  // ここで buildAiAnnotationRows を呼び直さない: runExtraction 内で throw を握っても、
  // 呼び出し側の再計算が try/catch の外にあると同じ入力で再度 throw して runExtract の
  // catch へ落ち、専用の転記失敗文言が出せなくなる
  const after = store.getState();
  store.setState({
    schema: { ...after.schema, migrationStale: true },
    counts: {
      ...after.counts,
      evidenceRows: after.counts.evidenceRows + outcome.result.evidence.length,
      dataRows: after.counts.dataRows + outcome.transferredRowCount,
    },
  });
  // 実行済み run の対象 study は以後「抽出済み」（既定選択・バッジの素材を更新）
  const extracted = new Set(after.extract.extractedStudyIds ?? []);
  for (const studyId of params.studyIds) {
    extracted.add(studyId);
  }
  patchExtract(store, { extractedStudyIds: [...extracted] });
  return outcome;
}

// 同意待ちを含め、一括抽出と再試行を相互に排他する。
let extractionLocked = false;

/**
 * 一括抽出を実行する（S7 の中核フロー。確認カードの「実行する」から呼ばれる）
 */
export async function runExtract(store: Store, deps: ExtractServiceDeps): Promise<void> {
  const state = store.getState();
  const project = state.currentProject;
  const fields = state.schema.currentFields;
  if (
    !project ||
    state.extract.running ||
    extractionLocked ||
    state.extract.retryingStudyId !== null ||
    fields === null
  ) {
    return;
  }
  extractionLocked = true;
  try {
    const providerResolution = await resolveProviderConfig(state.extract.model, deps);
    if (providerResolution.modelMismatch !== null) {
      patchExtract(store, {
        confirming: false,
        runError: providerModelMismatchMessage(state.extract.model, providerResolution.provider),
      });
      return;
    }
    if (providerResolution.config === null) {
      patchExtract(store, {
        confirming: false,
        runError: missingApiKeyMessage(providerResolution.provider),
      });
      return;
    }
    // 画像非対応モデルの実行ブロック: 確認カードを開いたまま裏でモデルを変更されるケースの
    // defense in depth（requestExtractRun と同じ判定を、実際に解決済みの provider で再確認する）
    const candidatesForBlockCheck = buildExtractionCandidates(
      state.documents.studies ?? [],
      state.documents.records ?? [],
    );
    const targetsForBlockCheck = documentsForStudies(
      candidatesForBlockCheck,
      effectiveStudyIds(candidatesForBlockCheck, state.extract.selectedStudyIds),
    );
    if (
      isRunBlockedByImageUnsupportedModel(
        state.extract.model,
        targetsForBlockCheck.some((doc) => doc.textStatus === 'no_text_layer'),
        providerResolution.provider,
      )
    ) {
      patchExtract(store, {
        confirming: false,
        runError: t('extraction.errImageUnsupportedModel', { model: state.extract.model }),
      });
      return;
    }
    // AI へ送る前の同意（issue #381）。キャンセルなら確認カードも開いたままにする
    if (!(await confirmAiDataConsent(deps, providerResolution.provider))) {
      return;
    }
    // 選択サブセットで fields を絞り込む（全選択時は fieldIds: null。issue #80）。
    // performRun 呼び出し前に lastRunFieldIds を確定させる = 成功・失敗にかかわらず
    // 再試行（retryExtractStudy）が同じ選択を引き継げる（A-2）
    const fieldIds = resolveFieldIdsForRun(state.extract.selectedFieldIds);
    const runFields = filterFieldsBySelection(fields, fieldIds);
    const pageImages = resolveEffectivePageImages(state.extract.pageImages, state.extract.model, providerResolution.provider);
    patchExtract(store, {
      confirming: false,
      running: true,
      runError: null,
      progress: null,
      run: null,
      rejectedCount: 0,
      armWarnings: [],
      studyRows: [],
      lastRunFieldIds: fieldIds,
      lastRunPageImages: pageImages,
    });
    const records = await resolveDocuments(store, deps.google, project.spreadsheetId);
    const studies = await resolveStudies(store, deps.google, project.spreadsheetId);
    // 除外文書は抽出対象から外す（issue #181）
    const candidates = buildExtractionCandidates(studies, records);
    // 選択済み study_id を候補との積集合に絞る（issue #181 PR レビュー対応）。確認カードを
    // 開いた後、実行するボタンを押すまでの間に別タブ等で候補から外れた study があっても、
    // 検証・件数表示・進捗・実行のすべてで一致した対象になるようにする
    const studyIds = effectiveStudyIds(candidates, state.extract.selectedStudyIds);
    if (studyIds.length === 0) {
      patchExtract(store, { running: false, runError: t('extract.errNoStudies') });
      return;
    }
    const targets = documentsForStudies(candidates, studyIds);
    const outcome = await performRun(store, deps, {
      spreadsheetId: project.spreadsheetId,
      driveFolderId: project.driveFolderId,
      runType: 'full',
      pageImages,
      studyIds,
      targets,
      fields: runFields,
      fieldIds,
      model: state.extract.model,
      providerConfig: providerResolution.config,
      onStudyRows: (rows) => patchExtract(store, { studyRows: rows }),
    });
    patchExtract(store, {
      running: false,
      progress: null,
      run: outcome.run,
      rejectedCount: outcome.result.rejectedItems.length,
      // arm completeness 警告（issue #106。#extract-arm-warnings の素材）
      armWarnings: outcome.result.armWarnings,
      // ai 行への転記に失敗していれば既存の #extract-run-error バナーへ出す（AI 抽出自体は
      // 成功しており Evidence は保存済みのため、study の抽出失敗と混同させない専用文言にする）
      runError:
        outcome.transferError === null
          ? null
          : t('extraction.transferErrorMessage', { reason: outcome.transferError }),
    });
    // 抽出完了（done / partial_failure とも）で #/verify・#/dashboard の読込済みキャッシュを
    // 無効化する（PR #190 のレビュー対応）。抽出前に開いていて空一覧のままキャッシュされていても、
    // 再入場時に既存の読込経路（force なし）が自然に最新化する
    invalidateVerifyTargets(store);
    invalidateDashboard(store);
    void loadExtractBudget(store, deps);
    if (outcome.transferError !== null) {
      // 転記失敗は toastDone / toastPartial とは別の専用トーストで知らせる
      // （「一部の study が失敗したので再試行」という誤解を避けるため）
      showToast(t('extraction.toastTransferFailed'));
    } else {
      showToast(
        outcome.run.status === 'done'
          ? t('extract.toastDone', { n: outcome.result.evidence.length })
          : t('extract.toastPartial'),
      );
    }
  } catch (err) {
    patchExtract(store, { running: false, progress: null, runError: toMessage(err) });
  } finally {
    if (!store.getState().extract.confirming) {
      previewChecks.delete(store);
    }
    extractionLocked = false;
  }
}

/**
 * 失敗した study 1 件を再抽出する（run_type = 'single_study'。ui-states.md §3 の「再試行」）。
 * 対象行だけを実行中表示に差し替え、完了後にその行の結果で置き換える
 */
export async function retryExtractStudy(
  store: Store,
  deps: ExtractServiceDeps,
  studyId: string,
): Promise<void> {
  const state = store.getState();
  const project = state.currentProject;
  const fields = state.schema.currentFields;
  if (
    !project ||
    state.extract.running ||
    extractionLocked ||
    state.extract.retryingStudyId !== null ||
    fields === null
  ) {
    return;
  }
  // 対象行を差し替えるヘルパ（他の行の結果表示は維持する）
  const replaceRow = (row: ExtractStudyRow): void => {
    patchExtract(store, {
      studyRows: store
        .getState()
        .extract.studyRows.map((current) => (current.studyId === studyId ? row : current)),
    });
  };
  // A-2: 元 run と同じ field 選択を引き継ぐ（現在のチェックリスト選択ではなく
  // lastRunFieldIds = 直近実行時に実際に使った値を使う）
  const fieldIds = state.extract.lastRunFieldIds;
  const runFields = filterFieldsBySelection(fields, fieldIds);
  extractionLocked = true;
  try {
    const providerResolution = await resolveProviderConfig(state.extract.model, deps);
    if (providerResolution.modelMismatch !== null) {
      patchExtract(store, { runError: providerModelMismatchMessage(state.extract.model, providerResolution.provider) });
      return;
    }
    if (providerResolution.config === null) {
      patchExtract(store, { runError: missingApiKeyMessage(providerResolution.provider) });
      return;
    }
    // 対象文書の解決（画像非対応モデルの実行ブロック判定にも使うため、running プレースホルダを
    // 出す前に行う。issue #191 レビュー対応: モデルを画像非対応モデルへ切り替えて再試行すると
    // 既知の 404 を踏む問題を防ぐ。失敗行の表示〔failureKind・detail〕は変更しないまま返す）
    const records = await resolveDocuments(store, deps.google, project.spreadsheetId);
    const studies = await resolveStudies(store, deps.google, project.spreadsheetId);
    // 除外文書は再試行の対象からも外す（issue #181）
    const targets = documentsForStudies(buildExtractionCandidates(studies, records), [studyId]);
    if (targets.length === 0) {
      throw new Error(t('extraction.errStudyDocsNotFound', { id: studyId }));
    }
    if (
      isRunBlockedByImageUnsupportedModel(
        state.extract.model,
        targets.some((doc) => doc.textStatus === 'no_text_layer'),
        providerResolution.provider,
      )
    ) {
      patchExtract(store, {
        runError: t('extraction.errImageUnsupportedModel', { model: state.extract.model }),
      });
      return;
    }
    // AI へ送る前の同意（issue #381）。キャンセルなら失敗行の表示を変えずに戻る
    if (!(await confirmAiDataConsent(deps, providerResolution.provider))) {
      return;
    }
    patchExtract(store, { retryingStudyId: studyId, runError: null, lastRunFieldIds: fieldIds });
    // 再計画前のプレースホルダ（バッチ数はまだ不明 = 0/0。onStudyRows が実数で置き換える）
    replaceRow({
      studyId,
      status: 'running',
      completedBatches: 0,
      totalBatches: 0,
      detail: null,
      failureKind: null,
    });
    const outcome = await performRun(store, deps, {
      spreadsheetId: project.spreadsheetId,
      driveFolderId: project.driveFolderId,
      runType: 'single_study',
      pageImages: state.extract.lastRunPageImages,
      studyIds: [studyId],
      targets,
      fields: runFields,
      fieldIds,
      model: state.extract.model,
      providerConfig: providerResolution.config,
      onStudyRows: (rows) => {
        // 単一 study run（studyIds = [studyId]）なので必ず 1 行。
        // 計画時の queued は行差し替えでは「実行中」として見せる
        const row = rows[0] as ExtractStudyRow;
        replaceRow(row.status === 'queued' ? { ...row, status: 'running' } : row);
      },
    });
    patchExtract(store, {
      retryingStudyId: null,
      rejectedCount: store.getState().extract.rejectedCount + outcome.result.rejectedItems.length,
      // 当該 study の arm completeness 警告を再試行の結果で差し替える（issue #106）
      armWarnings: [
        ...store.getState().extract.armWarnings.filter((warning) => warning.studyId !== studyId),
        ...outcome.result.armWarnings,
      ],
      // ai 行への転記に失敗していれば既存の #extract-run-error バナーへ出す（runExtract と同じ扱い）
      runError:
        outcome.transferError === null
          ? null
          : t('extraction.transferErrorMessage', { reason: outcome.transferError }),
    });
    // 再試行の完了（done / partial_failure とも）でも同様に無効化する（PR #190 のレビュー対応）
    invalidateVerifyTargets(store);
    invalidateDashboard(store);
    void loadExtractBudget(store, deps);
    if (outcome.transferError !== null) {
      // 転記失敗は toastRetryDone / toastRetryPartial とは別の専用トーストで知らせる
      showToast(t('extraction.toastTransferFailed'));
    } else {
      showToast(
        outcome.run.status === 'done'
          ? t('extract.toastRetryDone')
          : t('extract.toastRetryPartial'),
      );
    }
  } catch (err) {
    replaceRow({
      studyId,
      status: 'failed',
      completedBatches: 0,
      totalBatches: 0,
      detail: toMessage(err),
      // ここは再計画・文書解決・performRun 呼び出し自体の例外（バッチ単位の LLM 応答検査を
      // 経由しない）のため、failureKind は判別できない（不明のまま null）
      failureKind: null,
    });
    patchExtract(store, { retryingStudyId: null, runError: toMessage(err) });
  } finally {
    extractionLocked = false;
  }
}
