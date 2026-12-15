// 抽出実行（S6 パイロット / S7 一括 / 再抽出）のサービス層。
// planRun → ExtractionRuns へ running 行を先行追記 → executeRun（Evidence 追記込み）→
// ai annotator 行への転記 → ExtractionRuns へ完了行を追記、までを 1 関数に束ねる
// （requirements.md §4.3 / architecture.md §2）。
// running 行を Evidence より先に書くことで「Evidence の run_id は必ず ExtractionRuns で
// 解決できる」不変条件を守る（途中で実行が死んでも running 行が残り、中断として検出できる）。
// ai annotator 行への転記（StudyData / ResultsData）は Evidence 保存後の別ステップのため、
// 転記だけが失敗しても LLM 呼び出しの成果（Evidence）を「中断」扱いで捨てないよう、
// StudyData / ResultsData は独立に try/catch し、完了行の追記まで必ず到達させる
// （転記失敗は完了行の status を partial_failure に落とし、LLMApiLog にも記録する）。
// LLM 呼び出しは withRetry(withLogging(createProvider(...))) で包み、
// 全呼び出し（リトライの各試行を含む）を LLMApiLog + Drive（logs/llm/）に残す
// Evidence の Sheets 書き込みは executeRun 側で N study ごと（+ 行数キャップ）にまとめられる
// （429 対策）。flushEveryNStudies は本サービス層から executeRun へ注入する。
// 値は tier 連動（レート制限ポリシーの flushEveryNStudies）を優先し、
// 未解決時のみ DEFAULT_FLUSH_EVERY_N_STUDIES へフォールバックする
// （docs/handoff-20260710-sheets-write-batching.md）
import { getToolVersion as defaultGetToolVersion } from '../../utils/toolVersion';
import type { ExtractionRun, PreviewPdfRunWarning, RunType, RunWarning } from '../../domain/extractionRun';
import type { ModelPricing } from '../../lib/llm/pricing';
import type { LlmProviderId } from '../../domain/llmApiLog';
import type { DocumentRecord } from '../../domain/document';
import type { SchemaField } from '../../domain/schemaField';
import { buildAiAnnotationRows, type AiAnnotationRows } from '../../features/extraction/aiAnnotationRows';
import {
  upsertResultsDataRows,
  upsertStudyDataRows,
} from '../../features/extraction/annotationRepository';
import {
  confirmedArmKeysByStudy,
  describeArmCompletenessWarning,
} from '../../features/extraction/armCompleteness';
import {
  appendEvidenceRows,
  ensureEvidenceBboxColumns,
} from '../../features/extraction/evidenceRepository';
import {
  DEFAULT_FLUSH_EVERY_N_STUDIES,
  executeRun,
  type ExecuteRunResult,
  type RunProgress,
} from '../../features/extraction/executeRun';
import { resolveOutcomeChunking } from '../../features/extraction/outcomeChunking';
import { planRun, type RunPlan, type RunTokenBudget } from '../../features/extraction/planRun';
import {
  appendExtractionRun,
  ensureRunOptionalColumns,
} from '../../features/extraction/runRepository';
import { readAllArmStructures } from '../../features/verification/armStructureRepository';
import { readAllSchemaOutcomes } from '../../features/schema/schemaOutcomeRepository';
import { listSchemaVersions } from '../../features/schema/schemaRepository';
import { buildOutcomeListContext } from '../../features/schema/outcomeListContext';
import { isOutcomeListMode } from '../../features/schema/schemaOutcomes';
import {
  EXTRACT_DATA_PROMPT_VERSION,
  type ExtractDataImagePage,
  type ExtractDataPage,
} from '../../features/extraction/skills/extractData';
import { getCurrentUserEmail, type ProfileDeps } from '../../lib/google/identity';
import { uploadTextFile } from '../../lib/google/drive';
import type { GoogleApiDeps } from '../../lib/google/types';
import { appendLlmApiLog, ensureLlmApiLogColumns } from '../../lib/llm/apiLogRepository';
import { withLogging } from '../../lib/llm/apiLogger';
import type { LLMProvider, ReasoningEffort } from '../../lib/llm/LLMProvider';
import { createProvider, type ProviderConfig } from '../../lib/llm/providerFactory';
import {
  applyRateLimitPolicy,
  UNLIMITED_POLICY,
  type RateLimitClockDeps,
  type RateLimitPolicy,
} from '../../lib/llm/rateLimitPolicy';
import { nowIso8601 } from '../../utils/iso8601';
import { generateUuid } from '../../utils/uuid';

function toMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export interface ExtractionServiceDeps {
  google: GoogleApiDeps;
  profile?: ProfileDeps;
  /** テスト用の拡張版取得。省略時は manifest を読む。 */
  getToolVersion?: () => string | null;
  /** BYOK の API キー（secretsStore から呼び出し側が解決して渡す） */
  apiKey: string;
  /** 明示設定時の接続方式。未指定は従来どおりモデル ID から解決 */
  provider?: LlmProviderId;
  /** OpenAI 互換 API の完全 URL */
  endpoint?: string;
  /**
   * Options の既定 reasoning effort（resolveProviderConfig が解決した値。未設定 = 省略 / null）。
   * schemaService 等と同じく provider の構築時に渡す（issue #381: 抽出だけ渡していなかった）
   */
  reasoningEffort?: ReasoningEffort | null;
  /**
   * extracted_texts/{document_id}.txt を読み、ページ別テキストへ復元する。
   * テキストファイルの保存形式は S3（文献取り込み）実装側で確定するため、ここでは注入に留める
   */
  loadDocumentPages: (documentId: string) => Promise<ExtractDataPage[]>;
  /**
   * no_text_layer 文書、または本文と画像を併用する文書の全ページ画像を読み込む。
   * 呼び出し側（pilotService /
   * extractService）が features/documents/loadDocumentPageImages.ts の
   * makeLoadDocumentPageImages で注入する。テキストのみの対象文献では executeRun 側が呼ばない
   */
  loadDocumentPageImages: (documentId: string) => Promise<ExtractDataImagePage[]>;
  /** テスト時に差し替え可能な provider 生成（既定は lib/llm/providerFactory.createProvider） */
  buildProvider?: (config: ProviderConfig) => LLMProvider;
  /**
   * 実効レート制限ポリシー（429 対策のスロットル + リトライ）を解決する。
   * 未注入なら UNLIMITED_POLICY（従来挙動: スロットル無し・リトライのみ）。
   * 本番は bootstrap が settingsStore.resolveRateLimitPolicy を注入する
   */
  resolveRateLimitPolicy?: () => Promise<RateLimitPolicy>;
  /** テスト時に throttle / retry のタイマーを仮想クロックへ差し替える */
  rateLimitClock?: RateLimitClockDeps;
  /** テスト時に差し替え可能な UUID 発番 / 現在時刻 */
  newUuid?: () => string;
  now?: () => string;
  /**
   * Evidence の書き込みを何 study ごとにまとめて Sheets へ appendEvidence するか
   * （429 対策。省略時は resolveRateLimitPolicy が解決した RateLimitPolicy.flushEveryNStudies
   * （tier 連動）を使い、それも無ければ DEFAULT_FLUSH_EVERY_N_STUDIES = 5。
   * ここで明示注入すればどちらより優先される（主にテスト用）。executeRun.ts へそのまま渡す。
   * docs/handoff-20260710-sheets-write-batching.md）
   */
  flushEveryNStudies?: number;
}

export interface RunExtractionParams {
  /** 実行前に検出したプレビュー版の警告。 */
  previewWarnings?: PreviewPdfRunWarning[];
  /** 本文に加えて全ページ画像を送る（既定 false）。 */
  pageImages?: boolean;
  fallbackPricing?: ModelPricing;
  spreadsheetId: string;
  /** logs/llm フォルダの Drive ID（LLMApiLog のフル payload 保存先） */
  logsLlmFolderId: string;
  runType: RunType;
  /**
   * 抽出対象の文献（テキスト層なしは pdf_native の画像入力として扱われる。
   * §7.4 PR2。除外はされず、その旨は plan.warnings に出る）
   */
  documents: readonly DocumentRecord[];
  /** 当該 schema_version の抽出項目 */
  fields: readonly SchemaField[];
  /** requested_model（既定モデルはベンチマーク確定まで固定しない。Q8） */
  model: string;
  protocolContext?: string | null;
  budget?: Partial<RunTokenBudget>;
  /**
   * run 単位のフィールド選択（issue #80 案 A）。**null = 全項目**（後方互換規約）。
   * 呼び出し側が「選択 = 版の全項目」のときも null を渡す（空配列は使わない）。
   * ExtractionRuns の running 行・完了行の両方に記録するのみで、本関数自身は
   * この値で params.fields を絞り込まない（絞り込み済みの fields を渡す設計は呼び出し側の責務。
   * フェーズ 1 時点では UI 未結線のため全呼び出し元が null を渡す）
   */
  fieldIds: string[] | null;
  /** S7 の進捗バー用コールバック */
  onProgress?: (progress: RunProgress) => void;
}

export interface RunExtractionOutcome {
  /** ExtractionRuns へ追記済みの行 */
  run: ExtractionRun;
  /** 実行に使った計画（コスト概算・入力形式・warnings を含む） */
  plan: RunPlan;
  /** バッチ失敗・要素破棄の内訳と保存済み Evidence（S7 の結果表示用） */
  result: ExecuteRunResult;
  /**
   * ai annotator 行への転記（StudyData / ResultsData）で発生したエラー（S6/S7 バナー用）。
   * 転記が全部成功、または buildAiAnnotationRows 以降に到達しなかった場合は null。
   * AI 抽出自体（Evidence）は保存済みのため、run を「中断」へは転落させない（§4.3）
   */
  transferError: string | null;
  /**
   * 実際に Sheets へ書き込めた ai annotator 行数（StudyData + ResultsData の合計）。
   * upsertStudyDataRows / upsertResultsDataRows が成功したぶんだけ加算し、
   * 失敗した（＝書けなかった）行は数えない。buildAiAnnotationRows が throw した場合は 0。
   * 呼び出し側（S6/S7 の進捗カウント dataRows）はこの値を使い、転記結果を自前で
   * 再計算しない（再計算すると try/catch の外で buildAiAnnotationRows が再度 throw し得るため）
   */
  transferredRowCount: number;
}

/**
 * 一括抽出を実行する。開始時に status='running'、完了時に確定 status
 * （done / partial_failure）の 2 行を同じ run_id で ExtractionRuns へ追記し
 * （2 行プロトコル。§4.3）、Evidence の値を `ai` annotator 行へ転記する。
 *
 * 事前のコスト概算だけが必要な場合（実行確認 UI）は planRun を直接使う。
 * 本関数は内部で再計画するため、確認画面の概算と実行時の計画は同一入力なら一致する
 */
export async function runExtraction(
  params: RunExtractionParams,
  deps: ExtractionServiceDeps,
): Promise<RunExtractionOutcome> {
  const uuid = deps.newUuid ?? generateUuid;
  const now = deps.now ?? nowIso8601;

  const allOutcomes = await readAllSchemaOutcomes(params.spreadsheetId, deps.google);
  const versions = isOutcomeListMode(allOutcomes) ? await listSchemaVersions(params.spreadsheetId, deps.google) : [];
  const schemaVersion = params.fields[0]?.schemaVersion;
  const outcomeContext = schemaVersion === undefined ? null : buildOutcomeListContext(allOutcomes, versions, schemaVersion);
  // no_text_layer 文書も pdf_native（画像入力）としてバッチ化されるため、
  // documents / fields が 1 件以上であれば plan.batches は必ず 1 件以上になる
  // （空ならその時点で planRun 自身が throw する。§7.4 PR2 で「全文献対象外」の分岐は解消済み）
  const plan = planRun({
    outcomeChunking: resolveOutcomeChunking(
      versions.find((version) => version.schemaVersion === schemaVersion), outcomeContext?.outcomes,
    ),
    fallbackPricing: params.fallbackPricing,
    documents: params.documents,
    fields: params.fields,
    model: params.model,
    protocolContext: params.protocolContext,
    budget: params.budget,
    pageImages: params.pageImages,
    providerOverride: deps.provider,
  });

  plan.warnings.push(...(params.previewWarnings ?? []).map((warning) => warning.message));
  const baseProvider = (deps.buildProvider ?? createProvider)({
    apiKey: deps.apiKey,
    model: params.model,
    provider: deps.provider,
    endpoint: deps.endpoint,
    reasoningEffort: deps.reasoningEffort,
  });
  // 429 対策: レート制限ポリシーに従い withRetry(withThrottle(withLogging(...))) で包む。
  // throttle が RPM 間隔でバッチ連射を間引き、retry が 429/5xx を（サーバ提示の retryDelay も
  // 尊重して）指数バックオフで再送する（docs/requirements.md §4.3）
  const policy = await (deps.resolveRateLimitPolicy ?? (async () => UNLIMITED_POLICY))();
  const runId = uuid();
  const provider = applyRateLimitPolicy(
    withLogging(baseProvider, 'extract_study', {
      uploadJson: async ({ filename, content }) => {
        const file = await uploadTextFile(
          {
            name: filename,
            content,
            parentId: params.logsLlmFolderId,
            mimeType: 'application/json',
          },
          deps.google,
        );
        return { webViewLink: file.webViewLink };
      },
      appendLogEntry: (entry) => appendLlmApiLog(params.spreadsheetId, entry, deps.google),
      runId,
      promptVersion: EXTRACT_DATA_PROMPT_VERSION,
      newUuid: deps.newUuid,
      now: deps.now,
    }),
    policy,
    deps.rateLimitClock,
  );

  const startedAt = now();
  // 実際に実行対象となる study（1 バッチ = 1 study だが section 分割で同一 study が
  // 複数バッチになりうるため一意化する）。no_text_layer 文書もページ画像で抽出対象になる
  // ため除外されない（pdf_native。handoff-scanned-pdf-native-highlight.md §7.4 PR2）
  const studyIds = [...new Set(plan.batches.map((batch) => batch.studyId))];
  let executedBy: string | null = null;
  if (deps.profile) {
    try {
      executedBy = await getCurrentUserEmail(deps.profile);
    } catch {
      // 実行者を取得できなくても抽出は続行し、空欄で記録する。
    }
  }
  const extensionVersion = (deps.getToolVersion ?? defaultGetToolVersion)();
  const runBase = {
    executedBy,
    promptVersion: EXTRACT_DATA_PROMPT_VERSION,
    extensionVersion,
    runId,
    runType: params.runType,
    schemaVersion: plan.schemaVersion,
    studyIds,
    provider: baseProvider.providerId,
    requestedModel: params.model,
    // 併用文書があれば text_with_page_images を優先した、計画時の入力方式。
    inputMode: plan.inputMode,
    startedAt,
    costEstimate: plan.costEstimateUsd,
    fieldIds: params.fieldIds,
  };
  // Evidence タブのヘッダを bbox 5 列込みへ拡張する（既存プロジェクトの後方互換移行。
  // §7.4 PR3）。running 行より前に行う: これを怠ると旧ヘッダ（12 列）のまま
  // appendEvidenceRows が 17 列を追記してしまい、列がずれた壊れた行になる
  await ensureEvidenceBboxColumns(params.spreadsheetId, deps.google);
  // ExtractionRuns タブのヘッダを field_ids / warnings 込みへ拡張する（既存プロジェクトの
  // 後方互換移行。issue #80 / #106）。running 行より前に行う
  // （bbox 列と同じ理由: 怠ると旧ヘッダのまま列がずれる）
  await ensureRunOptionalColumns(params.spreadsheetId, deps.google);
  await ensureLlmApiLogColumns(params.spreadsheetId, deps.google);

  // arm completeness 警告（issue #106）の説明文用: field_id → field_name の解決表
  const fieldNameById = new Map(params.fields.map((field) => [field.fieldId, field.fieldName]));
  // arm completeness チェック（issue #106）の突合素材: ArmStructures 確定済み study の
  // arm キー一覧。warning 専用の補助情報のため、読み出しに失敗しても run は止めず
  // 「確定なし」（応答内の自己整合のみでチェック）として続行する
  let confirmedArmKeys: Map<string, string[]> | undefined;
  try {
    confirmedArmKeys = confirmedArmKeysByStudy(
      await readAllArmStructures(params.spreadsheetId, deps.google),
    );
  } catch {
    confirmedArmKeys = undefined;
  }

  // running 行の先行追記（2 行プロトコルの 1 行目）。この追記が失敗したら
  // Evidence を 1 行も書かずに中断するため、孤児 Evidence は生まれない
  await appendExtractionRun(
    params.spreadsheetId,
    {
      ...runBase,
      modelVersion: null,
      temperature: null,
      reasoningEffort: null,
      status: 'running',
      finishedAt: null,
      tokensIn: null,
      tokensOut: null,
      warnings: params.previewWarnings?.length ? params.previewWarnings : null,
    },
    deps.google,
  );

  const result = await executeRun(
    {
      runId,
      plan,
      fields: params.fields,
      documents: params.documents,
      protocolContext: params.protocolContext,
      confirmedArmKeysByStudy: confirmedArmKeys,
      outcomeList: outcomeContext?.outcomes,
    },
    {
      provider,
      loadDocumentPages: deps.loadDocumentPages,
      loadDocumentPageImages: deps.loadDocumentPageImages,
      appendEvidence: (rows) => appendEvidenceRows(params.spreadsheetId, rows, deps.google),
      newUuid: deps.newUuid,
      onProgress: params.onProgress,
      // 並列化のスループット対策: ポリシーの同時実行数でバッチを並行させる（既定 1 = 逐次）
      maxConcurrency: policy.maxConcurrency,
      // Sheets 書き込みの 429 対策: N study ごと + 全 study 完了時にまとめて appendEvidence する。
      // 優先順は 明示注入（deps.flushEveryNStudies）> tier のポリシー値 > 最終フォールバック
      flushEveryNStudies:
        deps.flushEveryNStudies ?? policy.flushEveryNStudies ?? DEFAULT_FLUSH_EVERY_N_STUDIES,
      recordBatchFailure: (failure) =>
        appendLlmApiLog(
          params.spreadsheetId,
          {
            logId: uuid(),
            timestamp: now(),
            provider: baseProvider.providerId,
            model: params.model,
            purpose: 'extract_study',
            promptRef: '',
            responseRef: '',
            promptSummary: `[batch_failed] run ${runId}`,
            tokensIn: null,
            tokensOut: null,
            cachedTokensIn: null,
            runId,
            studyId: failure.studyId,
            section: failure.section,
            promptVersion: null,
            thoughtsTokensOut: null,
            responseModel: null,
            sentSettings: null,
            latencyMs: null,
            costEstimateUsd: null,
            error: `バッチ失敗（${failure.kind}）: ${failure.detail}`,
          },
          deps.google,
        ),
      // arm completeness 警告（issue #106）を LLMApiLog へも残す（エラー列に「警告」明記。
      // フル payload は無い = prompt_ref / response_ref は空。監査時の一次手掛かり用）
      recordArmWarning: (warning) =>
        appendLlmApiLog(
          params.spreadsheetId,
          {
            logId: uuid(),
            timestamp: now(),
            provider: baseProvider.providerId,
            model: params.model,
            purpose: 'extract_study',
            promptRef: '',
            responseRef: '',
            promptSummary: `[arm_completeness] run ${runId}`,
            tokensIn: null,
            tokensOut: null,
            cachedTokensIn: null,
            runId,
            studyId: warning.studyId,
            section: warning.section,
            promptVersion: null,
            thoughtsTokensOut: null,
            responseModel: null,
            sentSettings: null,
            latencyMs: null,
            costEstimateUsd: null,
            error: `警告（arm_completeness）: ${describeArmCompletenessWarning(warning, fieldNameById)}`,
          },
          deps.google,
        ),
    },
  );

  // ai annotator 行への転記（§4.3）。Evidence は executeRun 内で既に保存済みのため、
  // 転記が失敗しても後続の完了行追記まで必ず到達させる（転記失敗で LLM 呼び出しの成果
  //〔Evidence〕まで「中断」扱いにして捨てるのは損失が大きすぎるため）。
  // StudyData / ResultsData の転記は独立に試行し、両方のエラーメッセージを集める
  const transferErrors: string[] = [];
  let transfer: AiAnnotationRows | null = null;
  let transferredRowCount = 0;
  try {
    transfer = buildAiAnnotationRows(result.evidence, params.fields, {
      runId,
      schemaVersion: plan.schemaVersion,
      updatedAt: now(),
    });
  } catch (err) {
    // 転記素材そのものが作れない（Evidence に未知の field_id がある等）ため、
    // StudyData / ResultsData のどちらも試みようがない。このエラー 1 件だけを扱う
    transferErrors.push(toMessage(err));
  }
  if (transfer !== null) {
    try {
      await upsertStudyDataRows(params.spreadsheetId, transfer.studyRows, deps.google);
      transferredRowCount += transfer.studyRows.length;
    } catch (err) {
      transferErrors.push(toMessage(err));
    }
    try {
      await upsertResultsDataRows(params.spreadsheetId, transfer.resultsRows, deps.google, {
        newUuid: deps.newUuid,
      });
      transferredRowCount += transfer.resultsRows.length;
    } catch (err) {
      transferErrors.push(toMessage(err));
    }
  }
  const transferError = transferErrors.length === 0 ? null : transferErrors.join(' / ');
  if (transferError !== null) {
    // 転記失敗を LLMApiLog へ 1 行残す（recordArmWarning と同じ流儀）。
    // このログ書き込み自体の失敗で run を止めない（完了行の成立を優先する最終安全弁）
    try {
      await appendLlmApiLog(
        params.spreadsheetId,
        {
          logId: uuid(),
          timestamp: now(),
          provider: baseProvider.providerId,
          model: params.model,
          purpose: 'extract_study',
          promptRef: '',
          responseRef: '',
          promptSummary: `[transfer_failed] run ${runId}`,
          tokensIn: null,
          tokensOut: null,
          cachedTokensIn: null,
          runId,
          studyId: null,
          section: null,
          promptVersion: null,
          thoughtsTokensOut: null,
          responseModel: null,
          sentSettings: null,
          latencyMs: null,
          costEstimateUsd: null,
          error: `転記失敗: ${transferError}`,
        },
        deps.google,
      );
    } catch {
      // ログ書き込みの失敗も無視する（完了行の成立を最優先する。上の warnings 再試行と同じ方針）
    }
  }

  // 完了行の追記（2 行プロトコルの 2 行目。読み手はこの行の有無で完了 / 中断を判別する）。
  // 転記に 1 件でも失敗があれば partial_failure へ落とす（executeRun が既に partial_failure
  // ならそのまま。転記が全部成功していれば executeRun の status をそのまま使う）
  // 警告は arm completeness（issue #106）+ Evidence 行数不一致（issue #247）を連結する
  // （null = 警告なし。空配列は使わない既存規約を守る）。
  // evidence_row_count を先頭に置く理由: warningsToCell（runRepository.ts）はセルサイズ超過時に
  // 末尾から警告を切り詰めるため、実データ欠損を示すこの警告を必ず残す（arm_completeness が
  // 大量に出て末尾から落ちても evidence_row_count は生き残る）
  const warnings: RunWarning[] = [
    ...(result.evidenceRowCountWarning === null ? [] : [result.evidenceRowCountWarning]),
    ...(params.previewWarnings ?? []),
    ...result.armWarnings,
  ];
  const run: ExtractionRun = {
    ...runBase,
    modelVersion: result.modelVersion,
    temperature: result.temperature,
    reasoningEffort: result.reasoningEffort,
    status: transferError === null ? result.status : 'partial_failure',
    finishedAt: now(),
    tokensIn: result.tokensIn,
    tokensOut: result.tokensOut,
    warnings: warnings.length === 0 ? null : warnings,
  };
  try {
    await appendExtractionRun(params.spreadsheetId, run, deps.google);
  } catch (err) {
    if (run.warnings === null) {
      throw err;
    }
    // warnings 付きの完了行が書けない場合（想定外のセルサイズ超過等）は warnings なしで
    // 1 回だけ再試行する。完了行が書けないと run 全体が「中断」扱いへ転落し flush 済み
    // Evidence が S8/S9 から不可視化されるため、「警告の記録失敗で run を止めない」方針の
    // 最終安全弁として完了行の成立を優先する（issue #106 レビュー対応。
    // 通常サイズは runRepository.warningsToCell の切り詰めで収まる）
    const fallback: ExtractionRun = { ...run, warnings: null };
    await appendExtractionRun(params.spreadsheetId, fallback, deps.google);
    return { run: fallback, plan, result, transferError, transferredRowCount };
  }

  return { run, plan, result, transferError, transferredRowCount };
}
