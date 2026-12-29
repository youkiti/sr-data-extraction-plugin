// #/verify（S8 単独画面）のサービス層（v0.10 フェーズ 3 = study 単位）。
// - 検証対象一覧の読み込み: Evidence がある study を列挙し、表示 run（最新 run）の
//   Evidence・スキーマ項目・進捗チップ（判定済み n / 総セル m）を組み立てる。
//   ただし独立入力モード（reviewer_independent。design §5.1）は Evidence / ExtractionRuns を
//   一切読まず、Studies × 最新確定スキーマから対象一覧を組む（readIndependentVerifyTargetMaterials）
// - study の選択（?study= 直リンク / セレクタ切替）: verificationService.loadVerificationBundle
// - 判定・群構成確定の永続化: verificationService へ委譲
import { invalidateDashboard } from './dashboardService';
import type { QuoteSetRow } from '../../domain/quoteSet';
import { appendQuoteSetRows, readQuoteSetRows } from '../../features/verification/quoteSetRepository';
import { isConsultAction, type Decision } from '../../domain/decision';
import type { DocumentRecord } from '../../domain/document';
import type { Evidence } from '../../domain/evidence';
import { annotatorTypeForRole } from '../../domain/reviewer';
import type { StudyRecord } from '../../domain/study';
import type { ConfirmedArmStructure } from '../../domain/armStructure';
import { overlayConsistencyRoles } from '../../domain/consistencyRole';
import type { SchemaField } from '../../domain/schemaField';
import { readDocuments } from '../../features/documents/documentRepository';
import { readStudies } from '../../features/documents/studyRepository';
import { buildStudySelection } from '../../features/documents/studySelection';
import { readEvidenceRows } from '../../features/extraction/evidenceRepository';
import {
  pickLatestCompletedRunByStudy,
  readCompletedRunMetas,
  type CompletedRunMeta,
} from '../../features/extraction/runRepository';
import { getSchemaFieldsByVersion, listSchemaVersions } from '../../features/schema/schemaRepository';
import { readAllSchemaOutcomes } from '../../features/schema/schemaOutcomeRepository';
import { buildOutcomeListContext } from '../../features/schema/outcomeListContext';
import { applyOutcomeAliases } from '../../features/schema/applyOutcomeAliases';
import {
  latestArmStructure,
  readAllArmStructures,
} from '../../features/verification/armStructureRepository';
import { withChatAssistMarker } from '../../features/verification/chatAssist';
import { readAllDecisions } from '../../features/verification/decisionRepository';
import type { AgreementMaterials } from '../../features/adjudication/agreementStudies';
import { composeEvidenceByStudy } from '../../features/verification/composeEvidence';
export { composeEvidenceByStudy, type ComposedEvidenceByStudy } from '../../features/verification/composeEvidence';
import { verificationProgress } from '../../features/verification/progress';
import { getCurrentUserEmail } from '../../lib/google/identity';
import type { VerifyLayoutMode, VerifyPaneLayout } from '../../lib/storage/settingsStore';
import { nowIso8601 } from '../../utils/iso8601';
import type { Store, VerifyState, VerifyTarget } from '../store';
import { showToast } from '../ui/toast';
import { t } from '../../lib/i18n';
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
import {
  relocateQuote,
  type RelocateQuoteDeps,
  type RelocateQuoteOutcome,
} from './relocateQuoteService';
import { filterReviewSetStudies, requireReviewSets } from './reviewSetService';

function toMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** verify スライスだけを差し替える setState ヘルパ（他スライスは維持） */
function patchVerify(store: Store, patch: Partial<VerifyState>): void {
  store.setState({ verify: { ...store.getState().verify, ...patch } });
}

/** documents 一覧を解決する（documents スライスに読込済みならそれを使う） */
async function resolveDocuments(
  store: Store,
  deps: VerificationDeps,
  spreadsheetId: string,
  force = false,
): Promise<readonly DocumentRecord[]> {
  const cached = store.getState().documents.records;
  if (!force && cached !== null) return cached;
  const records = await readDocuments(spreadsheetId, deps.google);
  if (force) store.setState({ documents: { ...store.getState().documents, records } });
  return records;
}

/** Studies 一覧を解決する（documents スライスに読込済みならそれを使う） */
async function resolveStudies(
  store: Store,
  deps: VerificationDeps,
  spreadsheetId: string,
  force = false,
): Promise<readonly StudyRecord[]> {
  const cached = store.getState().documents.studies;
  if (cached !== null && !force) return cached;
  const studies = await readStudies(spreadsheetId, deps.google);
  store.setState({ documents: { ...store.getState().documents, studies } });
  return studies;
}

/**
 * study ごとに「表示する run」の Evidence を選ぶ（v0.10: 抽出単位は study）。
 * Evidence はシート行順（= 追記順）なので、その study で最後に現れた run_id が最新 run。
 * ExtractionRuns に記録がない run（2 行プロトコル導入前に中断した実行の孤児 Evidence）は
 * スキーマ版を解決できないため対象外とし、既知 run の中の最新を採る（1 件もなければ
 * その study は「未抽出」扱い = 一覧に出ない。S7 の既定選択で再抽出できる）。
 *
 * study 単位（run 内の field 選択を区別しない）の「最新 run」判定のみが必要な用途
 * （adjudicationService の PDF ペインの根拠ハイライト索引）向けに残している。
 * S8 一覧 / S9 ダッシュボードの表示値は field_id 単位で run を選ぶ composeEvidenceByStudy
 * （issue #80）を使う
 */
export function latestRunEvidenceByStudy(
  evidence: readonly Evidence[],
  knownRunIds: ReadonlySet<string>,
): Map<string, { runId: string; evidence: Evidence[] }> {
  const known = evidence.filter((item) => knownRunIds.has(item.runId));
  const latestRun = new Map<string, string>();
  for (const item of known) {
    latestRun.set(item.studyId, item.runId);
  }
  const result = new Map<string, { runId: string; evidence: Evidence[] }>();
  for (const item of known) {
    if (latestRun.get(item.studyId) !== item.runId) {
      continue;
    }
    const entry = result.get(item.studyId) ?? { runId: item.runId, evidence: [] };
    entry.evidence.push(item);
    result.set(item.studyId, entry);
  }
  return result;
}

/** 検証対象 1 study ぶんの素材（一覧 = target、ダッシュボード集計は ownDecisions も使う） */
export interface VerifyTargetMaterial {
  target: VerifyTarget;
  /** 自分の annotator 行への判定のみ（cells.ts と同じ契約） */
  ownDecisions: Decision[];
  /**
   * 当該 study の全判定（全 annotator。ダッシュボードの要相談の一覧で、オーナー・裁定者に
   * 全レビュアーの印を出すための素材。issue #424）。独立入力モードの素材では持たない
   */
  studyDecisions?: Decision[];
  /** 自分が確定した群構成。未確定なら null */
  armStructure: ConfirmedArmStructure | null;
}

/** readVerifyTargetMaterials の戻り値（検証対象素材一式 + ダッシュボードの AI 精度算入判定用 run 情報） */
export interface VerifyTargetMaterialsResult {
  /** 絞り込み前の既読素材。独立入力モードでは返さない。 */
  agreementSource?: Omit<AgreementMaterials, 'fields' | 'sets'>;
  materials: VerifyTargetMaterial[];
  /**
   * run_id → started_at（完了 run のみ。started_at 未記録の旧プロトコル行は null）。
   * dashboard.ts の isAiAccuracyEligible がセル単位の AI 精度算入判定に使う（PR #190 レビュー対応）。
   * 独立入力モードは常に空 map（下記 readIndependentVerifyTargetMaterials 呼び出し側参照）
   */
  runStartedAt: Map<string, string | null>;
  /** 読込時の自分のメールアドレス（取得できなければ空文字。issue #424 で自分の印を見分ける） */
  annotator?: string;
}

/**
 * 独立入力モード（reviewer_independent）の検証対象素材（design §5.1）。
 * Evidence / ExtractionRuns を一切読まず、Studies（アクティブ study 全件）× 最新確定
 * SchemaVersions から一覧を組む（AI 抽出の有無・実施状況を見せない = Q-a）。
 * 確定済みスキーマが 1 つも無ければ空配列（画面側が「オーナーがスキーマを確定するまで…」の
 * 空状態メッセージを出す）
 */
async function readIndependentVerifyTargetMaterials(
  store: Store,
  deps: VerificationDeps,
  spreadsheetId: string,
  force: boolean,
): Promise<VerifyTargetMaterial[]> {
  const documents = await resolveDocuments(store, deps, spreadsheetId, force);
  const studies = await resolveStudies(store, deps, spreadsheetId, force);
  const versions = await listSchemaVersions(spreadsheetId, deps.google);
  const latest = versions[0];
  if (latest === undefined) {
    return [];
  }
  const outcomeList = buildOutcomeListContext(await readAllSchemaOutcomes(spreadsheetId, deps.google), versions, latest.schemaVersion);
  const fields = await getSchemaFieldsByVersion(spreadsheetId, latest.schemaVersion, deps.google);
  const { decisions: allDecisions } = applyOutcomeAliases({ decisions: await readAllDecisions(spreadsheetId, deps.google) }, outcomeList);
  const allArmRows = await readAllArmStructures(spreadsheetId, deps.google);
  const annotator = (await getCurrentUserEmail(deps.profile)) ?? '';

  const materials: VerifyTargetMaterial[] = [];
  for (const item of buildStudySelection(
    filterReviewSetStudies(store, studies, documents, annotator, true),
    documents,
  )) {
    const ownDecisions = allDecisions.filter(
      (decision) => decision.studyId === item.study.studyId && decision.annotator === annotator,
    );
    const armStructure = latestArmStructure(
      allArmRows.filter((row) => row.studyId === item.study.studyId),
      annotator,
    );
    materials.push({
      target: {
        study: item.study,
        documents: item.documents,
        evidence: [],
        quoteEvidence: [],
        outcomeList,
        fields,
        schemaVersion: latest.schemaVersion,
        progress: verificationProgress(fields, [], ownDecisions, { armStructure, outcomeList }),
        // 独立入力モードは AI 抽出の情報を一切見せない（issue #106 の警告も出さない）
        armWarnings: [],
        // 独立入力モードは AI 抽出の有無・実施状況を一切見せない盲検レビューのため、
        // no_result バナー（AI 抽出結果なし）も出さず常に 'extracted' 固定にする
        aiExtractionStatus: 'extracted',
      },
      ownDecisions,
      armStructure,
    });
  }
  return materials;
}

/**
 * Evidence がある study、および「完了 run の対象だったが AI 抽出が全滅して Evidence が
 * 1 行も生成されなかった study（= AI 抽出結果なし）」の検証素材一式を読み込む
 * （S8 一覧と S9 ダッシュボードの共通素材）。
 * 進捗の分母・分子はセルモデル（features/verification/progress.ts）で数える。
 * study 内の文書は role 固定順 → 取り込み順で並べ、Evidence は全文書ぶんを渡す。
 *
 * 独立入力モード（role='reviewer_independent'）は Evidence 非依存の別経路
 * （readIndependentVerifyTargetMaterials）へ委譲する（design §5.1）。ダッシュボードは
 * owner 専用のため、独立入力モードの runStartedAt は空 map で構わない（実害なし）
 */
export async function readVerifyTargetMaterials(
  store: Store,
  deps: VerificationDeps,
  spreadsheetId: string,
  options: { assignedOnly?: boolean; force?: boolean } = {},
): Promise<VerifyTargetMaterialsResult> {
  await requireReviewSets(store, deps);
  const role = store.getState().role.role ?? 'owner';
  if (role === 'reviewer_independent') {
    const materials = await readIndependentVerifyTargetMaterials(
      store,
      deps,
      spreadsheetId,
      options.force === true,
    );
    return { materials, runStartedAt: new Map() };
  }
  const documents = await resolveDocuments(store, deps, spreadsheetId, options.force);
  const studies = await resolveStudies(store, deps, spreadsheetId, options.force);
  const outcomes = await readAllSchemaOutcomes(spreadsheetId, deps.google);
  let versions = outcomes.length === 0 ? undefined : await listSchemaVersions(spreadsheetId, deps.google);
  const outcomeList = versions ? buildOutcomeListContext(outcomes, versions, versions[0]?.schemaVersion ?? 0) : null;
  const allEvidence = await readEvidenceRows(spreadsheetId, deps.google);
  const completedRuns = await readCompletedRunMetas(spreadsheetId, deps.google);
  const { decisions: allDecisions } = applyOutcomeAliases({ decisions: await readAllDecisions(spreadsheetId, deps.google) }, outcomeList);
  const allArmRows = await readAllArmStructures(spreadsheetId, deps.google);
  const annotator = (await getCurrentUserEmail(deps.profile)) ?? '';

  // field_id 単位で「表示する run」を選び Evidence を合成する（issue #80。サブセット run が
  // 最新でも、対象外の field は過去 run の Evidence が透けて見え続ける）
  const byStudy = composeEvidenceByStudy(allEvidence, completedRuns, outcomeList);
  // study_id ごとの「その study を含む最新の完了 run」（S7 バッジ注記と同じ関数・同じ並び規約を
  // 再利用する。CompletedRunMeta は CompletedRunStudySummary のスーパーセットのためそのまま渡せる）。
  // Evidence が 1 行も無い study が「そもそも完了 run の対象外（未抽出）」なのか「対象だったが
  // 全滅（AI 抽出結果なし）」なのかを見分けるために使う
  const latestCompletedRunByStudy = pickLatestCompletedRunByStudy(completedRuns);
  const fieldsByVersion = new Map<number, SchemaField[]>();
  const materials: VerifyTargetMaterial[] = [];
  // アクティブ study を作成順で。配下文書は role 固定順 → 取り込み順（buildStudySelection）
  for (const item of buildStudySelection(
    filterReviewSetStudies(
      store,
      studies,
      documents,
      annotator,
      role !== 'owner' || (options.assignedOnly ?? store.getState().verify.assignedOnly),
    ),
    documents,
  )) {
    const entry = byStudy.get(item.study.studyId);
    // entry が無い（Evidence が 1 行も無い。孤児 Evidence のみ含む場合を含む）study のうち、
    // 完了 run の対象に一度も含まれていないものは、従来どおり「未抽出」として一覧から除外する。
    // 除外が確定するこの時点より前に decisions / armStructure の filter を走らせない
    // （study 数・Decisions 行数が多い実プロジェクトで、除外される study ぶんの無駄な計算を防ぐ）
    const latestRun = entry === undefined ? latestCompletedRunByStudy.get(item.study.studyId) : undefined;
    if (entry === undefined && latestRun === undefined) {
      continue;
    }

    const studyDecisions = allDecisions.filter((decision) => decision.studyId === item.study.studyId);
    const ownDecisions = studyDecisions.filter((decision) => decision.annotator === annotator);
    const armStructure = latestArmStructure(
      allArmRows.filter((row) => row.studyId === item.study.studyId),
      annotator,
    );

    // entry の有無から表示に使う値だけを決める。fields の解決と materials.push は
    // 下の 1 箇所にまとめる（将来 aiExtractionStatus に 'partial' 等を足すときも 1 箇所で済む）。
    // entry === undefined のときは、完了 run の対象だったのに Evidence が 1 行も生成されなかった
    // = AI 抽出結果なし（latestRun は上の guard により必ず解決済み）
    const schemaVersion = entry !== undefined ? entry.schemaVersion : (latestRun as CompletedRunMeta).schemaVersion;
    const evidence = entry?.evidence ?? [];
    // 直近 run の arm completeness 警告（issue #106。S8 バナーの素材）。no_result には無い
    const armWarnings = entry?.armWarnings ?? [];
    const aiExtractionStatus: VerifyTarget['aiExtractionStatus'] =
      entry !== undefined ? 'extracted' : 'no_result';

    let fields = fieldsByVersion.get(schemaVersion);
    if (fields === undefined) {
      versions ??= await listSchemaVersions(spreadsheetId, deps.google);
      const latestVersion = versions[0]?.schemaVersion;
      fields = await getSchemaFieldsByVersion(spreadsheetId, schemaVersion, deps.google);
      if (latestVersion !== undefined && latestVersion !== schemaVersion) {
        let latestFields = fieldsByVersion.get(latestVersion);
        if (latestFields === undefined) {
          latestFields = await getSchemaFieldsByVersion(spreadsheetId, latestVersion, deps.google);
          fieldsByVersion.set(latestVersion, latestFields);
        }
        fields = overlayConsistencyRoles(fields, latestFields);
      }
      fieldsByVersion.set(schemaVersion, fields);
    }
    materials.push({
      target: {
        study: item.study,
        documents: item.documents,
        evidence,
        quoteEvidence: allEvidence.filter((row) => row.studyId === item.study.studyId),
        outcomeList,
        fields,
        schemaVersion,
        progress: verificationProgress(fields, evidence, ownDecisions, { armStructure, outcomeList }),
        armWarnings,
        aiExtractionStatus,
      },
      ownDecisions,
      studyDecisions,
      armStructure,
    });
  }
  // Sheets の GET を追加せず、既読の completedRuns から run_id → started_at map を作るだけ
  // （dashboard.ts のセル単位 AI 精度判定に使う。PR #190 レビュー対応）
  const runStartedAt = new Map(completedRuns.map((meta) => [meta.runId, meta.startedAt]));
  const visible = new Set(
    filterReviewSetStudies(
      store,
      studies,
      documents,
      annotator,
      role !== 'owner' || (options.assignedOnly ?? store.getState().verify.assignedOnly),
    ).map((study) => study.studyId),
  );
  return {
    materials: materials.filter((material) => visible.has(material.target.study.studyId)),
    runStartedAt,
    agreementSource: { studies, documents, decisions: allDecisions, armRows: allArmRows, evidenceByStudy: byStudy, outcomeList },
    annotator,
  };
}

/**
 * verify スライスの読込済みキャッシュを無効化する（抽出完了処理から呼ぶ。PR #190 のレビュー対応）。
 * PR #190 で #/verify の入場ガードを「確定スキーマ ≥ 1 かつ document ≥ 1」へ緩和した結果、
 * 抽出前に #/verify を開くと `targets: []` がキャッシュされ、その後 #/pilot・#/extract で抽出しても
 * `loadVerifyTargets`（`targets !== null` で早期 return）が再読込しないまま残ってしまう
 * （再入場してもページ再読み込みまで空一覧が残る）。抽出完了のたびにキャッシュを破棄し、
 * 次回 #/verify 入場時の既存の読込経路（force なしの自然な再読込）に委ねる。
 * `loading` / `queuedDecisions` / `layoutMode` / `paneLayout` / `deepLinkEntityKey` は
 * 抽出の成否と無関係なので触らない（queuedDecisions はオフラインキュー件数、
 * layoutMode / paneLayout は設定由来のため）
 */
export function invalidateVerifyTargets(store: Store): void {
  // 表示中 PDF を解放してから状態を破棄する（pdfjs のメモリ解放。openVerifyStudy と同じ流儀）。
  // 抽出完了処理を PDF 解放の完了で足止めしないよう fire-and-forget にする
  void store.getState().verify.verification?.disposePdf?.();
  patchVerify(store, {
    targets: null,
    selectedStudyId: null,
    verification: null,
    verifyError: null,
    loadError: null,
    studyValues: null,
    studyRowUpdatedAt: null,
    resultsRowUpdatedAt: {},
    conflictMessage: null,
  });
}

/** 検証対象一覧を読み込む（S8 の初期表示） */
export async function loadVerifyTargets(
  store: Store,
  deps: VerificationDeps,
  options: { force?: boolean } = {},
): Promise<void> {
  const state = store.getState();
  const project = state.currentProject;
  if (!project || state.verify.loading) {
    return;
  }
  patchVerify(store, { loading: true, loadError: null });
  try {
    await requireReviewSets(store, deps);
    if (store.getState().verify.targets !== null && options.force !== true) {
      patchVerify(store, { loading: false });
      return;
    }
    const { materials } = await readVerifyTargetMaterials(
      store,
      deps,
      project.spreadsheetId,
      options,
    );
    patchVerify(store, { loading: false, targets: materials.map((material) => material.target) });
  } catch (err) {
    patchVerify(store, { loading: false, targets: null, loadError: toMessage(err) });
  }
}

/** store ごとの検証データ束の読み込みの通し番号（後から始めた読み込みだけを画面へ反映する） */
const verifyLoadSeq = new WeakMap<Store, number>();

/**
 * study を選択して検証データ束を読み込む（?study= 直リンク / セレクタ切替の両方が通る経路）。
 * 存在しない study_id は verifyError にして一覧から選び直せる状態を保つ
 * 読み込み中の表示は最初の await より前に出す。前の study のパネルが待機中も操作できると、
 * その間の操作（レイアウトの切替など）が新しいパネルで失われるため。
 * 読み込みが重なったときは、最後に選んだ研究だけを画面へ反映する。
 */
export async function openVerifyStudy(
  store: Store,
  deps: VerificationDeps,
  studyId: string,
): Promise<void> {
  const state = store.getState();
  const project = state.currentProject;
  const targets = state.verify.targets;
  if (!project || targets === null
    || (state.verify.verifyLoading && state.verify.selectedStudyId === studyId)) {
    return;
  }
  const target = targets.find((candidate) => candidate.study.studyId === studyId);
  if (target === undefined) {
    patchVerify(store, { verifyError: `study ${studyId} が見つかりません` });
    return;
  }
  const seq = (verifyLoadSeq.get(store) ?? 0) + 1;
  verifyLoadSeq.set(store, seq);
  const isStale = (): boolean => verifyLoadSeq.get(store) !== seq;
  const previous = state.verify.verification;
  const checkVisibility = async (): Promise<void> => {
    if ((store.getState().role.role ?? 'owner') === 'owner') return;
    await requireReviewSets(store, deps);
    const studies = await resolveStudies(store, deps, project.spreadsheetId);
    const documents = await resolveDocuments(store, deps, project.spreadsheetId);
    const email = (await getCurrentUserEmail(deps.profile)) ?? '';
    if (
      !filterReviewSetStudies(store, studies, documents, email, true).some(
        (study) => study.studyId === studyId,
      )
    )
      throw new Error(`study ${studyId} が見つかりません`);
  };
  patchVerify(store, {
    verifyLoading: true,
    verifyError: null,
    selectedStudyId: studyId,
    verification: null,
    studyValues: null,
    // 楽観ロックのトークン・競合バナーもデータ束読込のたびにリセットする（issue #64）
    studyRowUpdatedAt: null,
    resultsRowUpdatedAt: {},
    conflictMessage: null,
  });
  // 前の study の PDF を破棄してから読み込む（pdfjs のメモリ解放）
  try {
    await previous?.disposePdf?.();
  } catch {
    // メモリ解放の失敗は新しい研究の表示に影響しないため、読み込みを続ける。
  }
  try {
    try {
      await checkVisibility();
    } catch (error) {
      if (isStale()) return;
      patchVerify(store, { selectedStudyId: null, verification: null });
      throw error;
    }
    const bundle = await loadVerificationBundle(
      {
        spreadsheetId: project.spreadsheetId,
        study: target.study,
        documents: target.documents,
        fields: target.fields,
        outcomeList: target.outcomeList,
        evidence: target.evidence,
        quoteEvidence: target.quoteEvidence,
        quoteSetRows: await readQuoteSetRows(project.spreadsheetId, deps.google),
        schemaVersion: target.schemaVersion,
        annotatorType: annotatorTypeForRole(state.role.role ?? 'owner'),
        // 「許容値外」警告の `#/schema` 導線は owner だけに出す（issue #254。reviewer 系
        // ロールは guards.ts が `#/home` / `#/verify` 以外を弾くため死んだリンクになる）
        canEditSchema: (state.role.role ?? 'owner') === 'owner',
      },
      deps,
    );
    try {
      await checkVisibility();
    } catch (error) {
      await bundle.verification.disposePdf?.();
      if (isStale()) return;
      patchVerify(store, { selectedStudyId: null, verification: null });
      throw error;
    }
    if (isStale()) {
      // 後から選んだ study を上書きせず、使わなくなった PDF を破棄する
      await bundle.verification.disposePdf?.();
      return;
    }
    patchVerify(store, {
      verifyLoading: false,
      verification: bundle.verification,
      studyValues: bundle.studyValues,
      layoutMode: bundle.layoutMode,
      paneLayout: bundle.paneLayout,
      studyRowUpdatedAt: bundle.studyRowUpdatedAt,
      resultsRowUpdatedAt: bundle.resultsRowUpdatedAt,
    });
  } catch (err) {
    if (isStale()) return;
    patchVerify(store, { verifyLoading: false, verifyError: toMessage(err) });
  }
}

/**
 * 検証パネルのレイアウトモードを切替える（`#verify-layout-toggle`。パネル側は楽観反映済み）。
 * store へ反映しつつ settingsStore へ永続化する（S6 / S8 で設定を共有）
 */
export async function setVerifyLayoutMode(
  store: Store,
  deps: VerificationDeps,
  mode: VerifyLayoutMode,
): Promise<void> {
  patchVerify(store, { layoutMode: mode });
  await persistVerifyLayoutMode(mode, deps);
}

/**
 * 検証パネルの 2 ペインのサイズ調整（issue #193）を永続化する。パネル側がスプリッタの
 * ドラッグ終了時（pointerup）に 1 回だけ呼ぶ（ドラッグ中は呼ばない。パネル側のコメント参照）
 */
export async function setVerifyPaneLayout(
  store: Store,
  deps: VerificationDeps,
  layout: VerifyPaneLayout,
): Promise<void> {
  patchVerify(store, { paneLayout: layout });
  await persistVerifyPaneLayout(layout, deps);
}

/**
 * 検証パネルの判定 1 操作を永続化する（pilotService.persistPilotDecision の S8 版）。
 * パネル側は楽観更新済みのため、失敗時はオフラインキューへ退避して後で再送する
 */
export async function persistVerifyDecision(
  store: Store,
  deps: VerificationDeps,
  decision: Decision,
): Promise<void> {
  const state = store.getState();
  const project = state.currentProject;
  if (!project) {
    return;
  }
  const target = state.verify.targets?.find(
    (candidate) => candidate.study.studyId === decision.studyId,
  );
  const field = target?.fields.find((candidate) => candidate.fieldId === decision.fieldId);
  if (field === undefined) {
    showToast(t('verify.errFieldNotInSchema', { id: decision.fieldId }));
    return;
  }
  let studyValues: Record<string, string | null> | null = null;
  if (field.entityLevel === 'study' && !isConsultAction(decision.action)) {
    studyValues = { ...(state.verify.studyValues ?? {}), [field.fieldName]: decision.value };
    patchVerify(store, { studyValues });
  }
  const write: QueuedDecisionWrite = {
    decision: state.askPaper.usedStudyIds.includes(decision.studyId)
      ? { ...decision, note: withChatAssistMarker(decision.note) }
      : decision,
    fieldName: field.fieldName,
    entityLevel: field.entityLevel,
    studyValues,
  };
  // 楽観ロックの期待値の読み取り → 保存 → 結果反映を丸ごと排他区間にする（キー = spreadsheetId。
  // withSpreadsheetWriteLock 参照）。期待値の読み取りを排他の外に出すと、直列化で順番待ちして
  // いる間に先行書き込みでシート側の updated_at が進んでしまい、自分が握っている古いトークンで
  // 偽の競合（AnnotationConflictError）になる。studyValues の楽観反映と早期 return は
  // 排他の外のままでよい（JS は単一スレッドのため getState → patchVerify の同期区間は
  // アトミックで、連続操作でも後続は先行分を含んだ studyValues を作れる）
  await withSpreadsheetWriteLock(project.spreadsheetId, async () => {
    const current = store.getState().verify;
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
    if (result.status === 'queued') {
      patchVerify(store, { queuedDecisions: store.getState().verify.queuedDecisions + 1 });
    } else if (result.status === 'conflict') {
      patchVerify(store, { conflictMessage: result.message });
    } else {
      const latest = store.getState().verify;
      const folded = foldDecisionWriteTokens(result.written, {
        studyRowUpdatedAt: latest.studyRowUpdatedAt,
        resultsRowUpdatedAt: latest.resultsRowUpdatedAt,
      });
      patchVerify(store, {
        queuedDecisions: result.remainingCount,
        studyRowUpdatedAt: folded.studyRowUpdatedAt,
        resultsRowUpdatedAt: folded.resultsRowUpdatedAt,
      });
    }
  });
}

/**
 * 群構成の確定を永続化する（パネル側は楽観反映済み。失敗はトーストのみ）
 */
export async function persistVerifyArmConfirmation(
  store: Store,
  deps: VerificationDeps,
  arms: readonly { armKey: string; armName: string }[],
): Promise<void> {
  const state = store.getState();
  const project = state.currentProject;
  const verification = state.verify.verification;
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
 * outcome_result などの「人間が追加した entity インスタンス」を Decisions へ追記する。
 * ResultsData は実際のセル判定時に upsert される。
 */
export async function persistVerifyInstanceDeclarations(
  store: Store,
  deps: VerificationDeps,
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
 * `#/verify` 単独画面の「AI で再特定」ボタン（issue #94）。relocateQuoteService.relocateQuote へ
 * 委譲する薄いラッパ（pilotService.persistPilotRelocateQuote の #/verify 版）。store から
 * spreadsheetId / Drive フォルダ / 対象項目 / 出所文書の extracted_texts を解決する
 */
export async function persistVerifyRelocateQuote(
  store: Store,
  deps: VerificationDeps & RelocateQuoteDeps,
  evidence: Evidence,
): Promise<RelocateQuoteOutcome> {
  const state = store.getState();
  const project = state.currentProject;
  const verification = state.verify.verification;
  if (!project || verification === null) {
    return { status: 'not_found', message: 'プロジェクトまたは検証データが読み込まれていません' };
  }
  const field = verification.fields.find((candidate) => candidate.fieldId === evidence.fieldId);
  const documentView = verification.documents.find(
    (view) => view.document.documentId === evidence.documentId,
  );
  if (field === undefined || documentView === undefined) {
    return { status: 'not_found', message: '対象項目または出所文書が見つかりません' };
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
  // S9 の警告一覧・anchor 失敗率の集計で再特定後の Evidence を読み直すため（issue #625）
  if (outcome.status === 'relocated') {
    invalidateDashboard(store);
  }
  return outcome;
}

/** owner の検証一覧を担当分だけに切り替え、URL 同期で対象を選び直せる状態にする */
export function setVerifyAssignedOnly(store: Store, value: boolean): void {
  const state = store.getState();
  if (state.role.role !== 'owner' || state.verify.assignedOnly === value) return;
  invalidateVerifyTargets(store);
  patchVerify(store, { assignedOnly: value });
}

/**
 * 検証パネル内の最新進捗を一覧（study セレクタの「判定済み n / m」）へ書き戻す。
 * 一覧の progress は読込時点の値のため、判定のたびに反映しないと再読込まで 0 / m のまま残る。
 * パネルは描画のたびに同じ値を通知するので、値が変わらなければ store を更新しない（再描画ループ防止）
 */
export function syncVerifyTargetProgress(
  store: Store,
  studyId: string,
  progress: VerifyTarget['progress'],
): void {
  const targets = store.getState().verify.targets;
  const target = targets?.find((candidate) => candidate.study.studyId === studyId);
  if (
    targets === null ||
    target === undefined ||
    (target.progress.decided === progress.decided && target.progress.total === progress.total &&
      (target.progress.consults ?? 0) === (progress.consults ?? 0))
  ) {
    return;
  }
  patchVerify(store, {
    targets: targets.map((candidate) => (candidate === target ? { ...candidate, progress } : candidate)),
  });
}

/** 引用一覧を排他制御下で追記し、失敗をパネルへ返す。 */
export async function persistVerifyQuoteSet(
  store: Store, deps: VerificationDeps, rows: readonly QuoteSetRow[],
): Promise<void> {
  const project = store.getState().currentProject;
  if (!project) throw new Error('プロジェクトが選択されていません');
  await withSpreadsheetWriteLock(project.spreadsheetId, () =>
    appendQuoteSetRows(project.spreadsheetId, rows, deps.google));
}
