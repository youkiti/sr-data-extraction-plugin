// 一括抽出（S7）の実行: planRun の計画を消費し、バッチごとに
// 「プロンプト構築 → LLM 呼び出し → 応答検証 → quote アンカリング → Evidence 生成」を回す
// （requirements.md §4.3 / architecture.md「実行・進捗・partial_failure 処理」）。
// - LLMApiLog への記録は withLogging 済み provider を注入することで賄う（lib/llm/apiLogger.ts）
// - バッチ失敗（API エラー / 応答形式不正 / 本文取得失敗 / 保存失敗）と要素破棄（validateAiOutput
//   の rejected、引用上限超過を除く）はどちらも partial_failure。失敗したバッチを飛ばして残りは続行する
// - ExtractionRuns 行の作成・status/tokens の書き込み、ai annotator 行への転記（§4.3）は
//   呼び出し側（サービス層）の責務。本関数は素材（ExecuteRunResult）を返すだけ
// - Evidence の Sheets 書き込みは「バッチごとに即書き」ではなく、メモリバッファに貯めて
//   flushEveryNStudies（tier 連動。既定 5）study ごと **または** maxRowsPerFlush（既定 500）行
//   ごと（安全弁）＋ 全 study 完了時にまとめて appendEvidence する
//   （Sheets の書き込みクォータ 60 回/分/ユーザーに対する 429 対策。
//   docs/handoff-20260710-sheets-write-batching.md）
import { outcomeIdOfEntityKey } from '../schema/outcomeListContext';
import type { NormalizedPage } from '../../domain/anchor';
import type { DocumentRecord } from '../../domain/document';
import type { Evidence } from '../../domain/evidence';
import type {
  ArmCompletenessRunWarning,
  EvidenceRowCountRunWarning,
  RunStatus,
} from '../../domain/extractionRun';
import type { SchemaField } from '../../domain/schemaField';
import { LlmProviderError } from '../../lib/llm/LLMProvider';
import type {
  ChatMessage,
  ChatResponse,
  LLMProvider,
  LlmFailureKind,
  SentRequestSettings,
} from '../../lib/llm/LLMProvider';
import { generateUuid } from '../../utils/uuid';
import { anchorQuote } from '../anchoring/anchorQuote';
import { anchorQuoteSegments } from '../anchoring/anchorQuoteSegments';
import { normalizeText } from '../anchoring/normalizeText';
import { detectArmCompletenessWarning } from './armCompleteness';
import type { PlannedBatch, RunPlan } from './planRun';
import {
  buildExtractDataSystemPrompt,
  buildExtractDataUserContent,
  extractDataResponseSchema,
  hasDerivableField,
  parseExtractDataResponse,
  type ExtractDataDocument,
  type ExtractDataImagePage,
  type ExtractDataOutcomeListEntry,
  type ExtractDataPage,
} from './skills/extractData';
import type {
  RejectedAiItem,
  ValidateAiOutputResult,
  ValidatedAiItem,
} from './validateAiOutput';

/** 抽出は再現性優先で温度 0 に固定する */
export const EXTRACT_DATA_TEMPERATURE = 0;

/** 後続バッチのプロンプトと保持メモリが膨らみ続けないよう、初出順の先頭 100 件に限る。 */
export const MAX_KNOWN_OUTCOME_ENTITY_KEYS = 100;

export type BatchFailureReason =
  | 'load_failed' // 本文（extracted_texts）の取得失敗・空
  | 'api_error' // LLM 呼び出しの失敗（withRetry 消化後）
  | 'format_error' // 応答が JSON / 配列としてパースできない（AiOutputFormatError）
  | 'save_failed'; // Evidence 追記の失敗

/** バッチ単位の失敗。partial_failure の内訳として UI / ログに出す */
export interface BatchFailure {
  /** 失敗した抽出単位である study（バッチ = 1 study） */
  studyId: string;
  section: string | null;
  reason: BatchFailureReason;
  detail: string;
  /**
   * 応答検査で判別した失敗の種別（provider 境界で正規化済み。S7 の失敗行ヒント表示の素材。
   * reason は既存の分類のまま残し、種別は別フィールドで持つ）。
   * `reason='api_error'` で provider が `LlmProviderError.failureKind` を返したときだけ値を持つ。
   * それ以外（load_failed / format_error / save_failed、または failureKind が判別できなかった
   * api_error）は null（`ExtractStudyRow.failureKind`〔studyProgress.ts〕と同じ
   * 「不明は null」という表現に揃える。必須フィールドにすることで型上も欠落を許さない）
   */
  failureKind: LlmFailureKind | null;
}

/** validateAiOutput が破棄した要素に、どのバッチ由来かを付与したもの */
export interface RejectedBatchItem extends RejectedAiItem {
  studyId: string;
  section: string | null;
}

export interface RunProgress {
  totalBatches: number;
  /** 処理済みバッチ数（失敗したバッチも数える） */
  completedBatches: number;
  /** 直近に処理したバッチの study */
  studyId: string;
  section: string | null;
  /** 直近のバッチが失敗していればその内訳（S7 の study 単位進捗リストの素材）。成功なら null */
  failure: BatchFailure | null;
}

/** バッチ呼び出しで取得できた送信設定と成功応答モデル。 */
interface RunCallRecord {
  sentSettings: SentRequestSettings | null;
  responseModel: string | null;
}

export interface ExecuteRunDeps {
  /** withRetry / withLogging（purpose: extract_study）で包んだ provider を注入する */
  provider: LLMProvider;
  /** extracted_texts/{document_id}.txt を読み、ページ別テキストへ復元する */
  loadDocumentPages: (documentId: string) => Promise<ExtractDataPage[]>;
  /**
   * no_text_layer 文書、または本文と画像を併用する文書の全ページ画像を読み込む。
   * plan のいずれかのバッチが画像入力の文書を含むときのみ必須（冒頭の契約検証で確認する）
   */
  loadDocumentPageImages?: (documentId: string) => Promise<ExtractDataImagePage[]>;
  /**
   * Evidence タブへの追記（追記型・上書き禁止）。バッチごとではなく、
   * flushEveryNStudies study ぶん貯まったタイミング（+ 全 study 完了時）でまとめて呼ばれる
   * （429 対策。docs/handoff-20260710-sheets-write-batching.md）
   */
  appendEvidence: (rows: readonly Evidence[]) => Promise<void>;
  /** テスト時に差し替え可能な UUID 発番（evidence_id） */
  newUuid?: () => string;
  /** バッチ処理のたびに呼ばれる進捗通知（S7 の進捗表示用） */
  onProgress?: (progress: RunProgress) => void;
  /**
   * バッチ（= 1 study）を同時に何本まで走らせるか（スループット対策。既定 1 = 逐次）。
   * RateLimitPolicy.maxConcurrency をサービス層が渡す。2 以上で並行実行する
   * （docs/handoff-20260710-throughput.md §3）。
   */
  maxConcurrency?: number;
  /**
   * Evidence の書き込みを何 study ごとにまとめて appendEvidence するか（429 対策。
   * 既定 DEFAULT_FLUSH_EVERY_N_STUDIES = 5）。0 以下・小数を渡しても 1 以上の整数へ丸める
   * （docs/handoff-20260710-sheets-write-batching.md）
   */
  flushEveryNStudies?: number;
  /**
   * 1 回のフラッシュに書く Evidence 行数の上限（429 対策の安全弁。既定
   * DEFAULT_MAX_ROWS_PER_FLUSH = 500）。0 以下・小数を渡しても 1 以上の整数へ丸める。
   * flushEveryNStudies（study 数）だけだと 1 study あたりの抽出項目が多い場合にバッファが
   * 際限なく育ちうるため、行数でも発火条件を持たせる（docs/handoff-20260710-sheets-write-batching.md）
   */
  maxRowsPerFlush?: number;
  /** バッチ失敗の補助監査。全失敗種別を記録し、記録失敗は run を止めない。 */
  recordBatchFailure?: (failure: {
    studyId: string;
    section: string | null;
    kind: BatchFailureReason | 'all_items_rejected';
    detail: string;
  }) => Promise<void>;
  /**
   * arm completeness 警告の外部記録（issue #106。extractionService が LLMApiLog への
   * 追記を注入する）。補助的な監査記録のため、失敗しても run は止めない（握りつぶす）
   */
  recordArmWarning?: (warning: ArmCompletenessRunWarning) => Promise<void>;
}

/** flushEveryNStudies 省略時の既定値。extractionService.ts の既定注入にも使う */
export const DEFAULT_FLUSH_EVERY_N_STUDIES = 5;

/** maxRowsPerFlush 省略時の既定値 */
export const DEFAULT_MAX_ROWS_PER_FLUSH = 500;

export interface ExecuteRunInput {
  /** 当該スキーマ版のアウトカムの一覧。論文単位モードでは省略する。 */
  outcomeList?: readonly (ExtractDataOutcomeListEntry & { aliases?: readonly string[] })[];
  /** 呼び出し側が発番した ExtractionRuns.run_id */
  runId: string;
  plan: RunPlan;
  /** 当該 schema_version の抽出項目（plan.batches の fieldIds をここから解決する） */
  fields: readonly SchemaField[];
  /**
   * 抽出対象の文書メタ（plan.batches の documentIds をここから role / filename へ解決し、
   * プロンプトの連結見出し `=== Document i/N [role] filename ===` に使う）。
   * plan に現れる全 document_id を含むこと
   */
  documents: readonly DocumentRecord[];
  /** planRun へ渡したものと同じ補助コンテキスト */
  protocolContext?: string | null;
  /**
   * ArmStructures 確定済みの study の arm キー一覧（issue #106 の突合素材。
   * armCompleteness.confirmedArmKeysByStudy で組み立てて渡す）。未注入・未確定の study は
   * 応答内の自己整合のみでチェックする
   */
  confirmedArmKeysByStudy?: ReadonlyMap<string, readonly string[]>;
}

export interface ExecuteRunResult {
  runId: string;
  /** バッチ失敗・不正要素の破棄があれば partial_failure（引用上限超過は除く。§4.3） */
  status: Extract<RunStatus, 'done' | 'partial_failure'>;
  /** 保存済みの全 Evidence。ai annotator 行への転記（§4.3）の素材 */
  evidence: Evidence[];
  rejectedItems: RejectedBatchItem[];
  batchFailures: BatchFailure[];
  /**
   * arm completeness チェックの警告（issue #106）。**status には影響させない**
   * （warning に留める設計判断。ExtractionRuns.warnings への記録と S7/S8 表示の素材）
   */
  armWarnings: ArmCompletenessRunWarning[];
  /**
   * Evidence 行数不一致の警告（issue #247）。「バッファへ積んだ = 生成した Evidence 行数」と
   * 「実際に Sheets へ保存できた行数（= evidence.length）」を突き合わせ、不一致なら 1 件作る。
   * **status を決める要素ではない**（不一致時は通常 appendEvidence の throw により既に
   * `save_failed` で partial_failure になっている。あくまで監査記録の二重化）。一致していれば null
   */
  evidenceRowCountWarning: EvidenceRowCountRunWarning | null;
  /** 実測合計（ExtractionRuns.tokens_in/out）。プロバイダが一度も返さなければ null */
  tokensIn: number | null;
  tokensOut: number | null;
  /** API 応答の実モデル版を出現順に重複なしで連結する。 */
  modelVersion: string | null;
  temperature: string | null;
  reasoningEffort: string | null;
}

/** 実測トークンの合算。値が取れた呼び出しだけ足し込み、一度も取れなければ null のまま */
function addTokens(total: number | null, value: number | null): number | null {
  return value === null ? total : (total ?? 0) + value;
}

/** 各試行の既知の設定を出現順に連結する。null は未送信を表す。 */
function aggregateSettings(
  records: readonly RunCallRecord[],
  key: 'temperature' | 'reasoningEffort',
): string | null {
  const values = records.flatMap(({ sentSettings }) =>
    sentSettings === null ? [] : [String(sentSettings[key] ?? 'none')],
  );
  return [...new Set(values)].join(',') || null;
}

/** 成功応答のモデル版を出現順・重複なしで連結する。 */
function aggregateModels(records: readonly RunCallRecord[]): string | null {
  const models = records.flatMap(({ responseModel }) => responseModel === null ? [] : [responseModel]);
  return [...new Set(models)].join(',') || null;
}

/** partial_failure の detail に載せるプロバイダ応答本文の最大長（UI / Sheets 表示用に責め切り） */
export const MAX_FAILURE_DETAIL_BODY_CHARS = 500;

/**
 * バッチ失敗の detail 文字列。LlmProviderError なら Gemini が返した本文
 * （例: HTTP 400 の `INVALID_ARGUMENT` 理由）も含める。本文は表示用に責め切る
 * （完全な本文は withLogging が LLMApiLog / Drive の response.json に残す）
 */
function toDetail(err: unknown): string {
  if (err instanceof LlmProviderError) {
    const body = err.responseBody.trim();
    if (body.length === 0) {
      return err.message;
    }
    const truncated =
      body.length > MAX_FAILURE_DETAIL_BODY_CHARS
        ? `${body.slice(0, MAX_FAILURE_DETAIL_BODY_CHARS - 1)}…`
        : body;
    return `${err.message}: ${truncated}`;
  }
  return err instanceof Error ? err.message : String(err);
}

/**
 * 検証済み要素 → Evidence 行。quote があればこの時点でアンカリングを確定する（§5）。
 * normalizedPages が null（= document_index が画像入力の文書を指す。pdf_native）のときは
 * アンカリング対象がそもそも無い（テキスト層が無い）ため anchorStatus は null のまま保存する。
 *
 * bbox（§7.4 PR3）は quote/anchorStatus とは別軸: 出所文書が画像入力（pdf_native）で、
 * かつ box_2d の検証（validateBox）を通過し、かつ page ヒントがあるときだけ書く。
 * それ以外（テキスト文書由来・box 欠落・box 不正・page 欠落）は両方 null に落とす
 * （bbox は機械検証できないため、他条件は緩めず厳格に AND を取る）
 *
 * 引用全体の照合が failed の通常引用（quoteSeq なし）は断片照合（§5-2。issue #294）を試し、
 * 全断片が照合できたときだけ、全体の行の代わりに断片ごとの行（quoteSeq 付き）を返す
 */
function buildEvidenceRows(
  item: ValidatedAiItem,
  runId: string,
  studyId: string,
  documentId: string,
  normalizedPages: NormalizedPage[] | null,
  targetIsImage: boolean,
  allowSegmentAnchoring: boolean,
  uuid: () => string,
): Evidence[] {
  const anchorStatus =
    item.quote === null || normalizedPages === null
      ? null
      : anchorQuote(normalizeText(item.quote), normalizedPages, item.page).status;
  if (allowSegmentAnchoring && anchorStatus === 'failed') {
    const segments = anchorQuoteSegments(item.quote as string, normalizedPages as NormalizedPage[], item.page);
    if (segments !== null) {
      return segments.map((segment, index) => ({
        derivation: item.derivation,
        evidenceId: uuid(),
        runId,
        studyId,
        documentId,
        fieldId: item.fieldId,
        entityKey: item.entityKey,
        value: item.value,
        notReported: item.notReported,
        quote: segment.quote,
        page: segment.anchor.page,
        confidence: item.confidence,
        anchorStatus: segment.anchor.status,
        bboxPage: null,
        bbox: null,
        relocatedFrom: null,
        quoteTheme: null,
        quoteSeq: index + 1,
        section: item.section,
      }));
    }
  }
  const hasBbox = targetIsImage && item.box !== null && item.page !== null;
  return [{
    derivation: item.derivation,
    evidenceId: uuid(),
    runId,
    studyId,
    documentId,
    fieldId: item.fieldId,
    entityKey: item.entityKey,
    value: item.value,
    notReported: item.notReported,
    quote: item.quote,
    page: item.page,
    confidence: item.confidence,
    anchorStatus,
    bboxPage: hasBbox ? item.page : null,
    bbox: hasBbox ? item.box : null,
    // 通常抽出の行は relocate-quote（issue #94）由来ではないため常に null
    relocatedFrom: null,
    quoteTheme: item.quoteTheme,
    quoteSeq: item.quoteSeq,
    section: item.section,
  }];
}

/**
 * 文献のロード結果（document 単位で 1 回だけロードし、study / バッチ間で使い回す）。
 * text_status = no_text_layer の文書はページ画像（pdf_native）としてロードするため、
 * 本文ページの代わりに imagePages を持つ（normalizedPages が無い = アンカリング不可）
 */
type LoadedDocument =
  | { kind: 'ok'; mode: 'text_with_images'; pages: ExtractDataPage[]; normalizedPages: NormalizedPage[]; imagePages: ExtractDataImagePage[] }
  | { kind: 'ok'; mode: 'text'; pages: ExtractDataPage[]; normalizedPages: NormalizedPage[] }
  | { kind: 'ok'; mode: 'image'; imagePages: ExtractDataImagePage[] }
  | { kind: 'error'; detail: string };

/** 連結対象として実際にロードできた 1 文書（document_index 順に並ぶ） */
type ResolvedDocument =
  | {
      documentId: string;
      role: ExtractDataDocument['role'];
      filename: string;
      mode: 'text_with_images';
      pages: ExtractDataPage[];
      normalizedPages: NormalizedPage[];
      imagePages: ExtractDataImagePage[];
    }
  | {
      documentId: string;
      role: ExtractDataDocument['role'];
      filename: string;
      mode: 'text';
      pages: ExtractDataPage[];
      normalizedPages: NormalizedPage[];
    }
  | {
      documentId: string;
      role: ExtractDataDocument['role'];
      filename: string;
      mode: 'image';
      imagePages: ExtractDataImagePage[];
    };

/** フラッシュ待ちの Evidence バッファ 1 件（生成元バッチのメタ情報を持たせ、
 *  フラッシュ失敗時にどのバッチを save_failed にすべきか分かるようにする） */
interface PendingFlushItem {
  batch: PlannedBatch;
  rows: Evidence[];
}

/**
 * plan.batches を study 単位のグループへまとめる（study の初出順・グループ内はバッチ順を保つ）。
 *
 * これがワーカープールへ流す単位である理由: plan.batches は planRun が study ごとに
 * section バッチを連続で push した study-major 順の平坦な配列なので、そのまま
 * runWithConcurrency へ渡すと maxConcurrency ≥ 2 のときに**同一 study の section バッチが
 * 同時に発火する**。同一 study のバッチは system + protocol + 本文という巨大な共通
 * プレフィックスを共有しており（extractData.ts のセクション順は issue #89 でこの共有を
 * 狙って並べ替えた）、同時に飛ばすと 1 本目がプロバイダのプロンプトキャッシュを
 * 書き終える前に他が到達して全部 cold miss になる。study 単位で配って**グループ内は逐次**
 * にすれば、2 本目以降がキャッシュヒットする一方、並列度は study 数で決まるため
 * 跨 study のスループット（docs/handoff-20260710-throughput.md の狙い）は落ちない。
 */
export function groupBatchesByStudy(
  batches: readonly PlannedBatch[],
): readonly (readonly PlannedBatch[])[] {
  const groups = new Map<string, PlannedBatch[]>();
  for (const batch of batches) {
    const group = groups.get(batch.studyId);
    if (group === undefined) {
      groups.set(batch.studyId, [batch]);
    } else {
      group.push(batch);
    }
  }
  return [...groups.values()];
}

/**
 * items を最大 limit 本まで同時に worker へ流すワーカープール。
 * limit=1 なら 1 本のワーカーが index 順に逐次処理する（＝ for...of と同一挙動）。
 * worker は失敗も自身で握りつぶす前提（processBatch はバッチ失敗として記録し throw しない）。
 */
async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let nextIndex = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= items.length) {
        return;
      }
      await worker(items[index] as T);
    }
  });
  await Promise.all(runners);
}

export async function executeRun(
  input: ExecuteRunInput,
  deps: ExecuteRunDeps,
): Promise<ExecuteRunResult> {
  // 契約検証: plan と fields の対応が取れない呼び出しはバグなので実行前に throw
  if (input.fields.some((field) => field.schemaVersion !== input.plan.schemaVersion)) {
    throw new Error('executeRun に plan と異なる schema_version の項目が渡されています');
  }
  const fieldById = new Map(input.fields.map((field) => [field.fieldId, field]));
  const documentById = new Map(input.documents.map((doc) => [doc.documentId, doc]));
  for (const batch of input.plan.batches) {
    for (const fieldId of batch.fieldIds) {
      if (!fieldById.has(fieldId)) {
        throw new Error(`plan の field_id "${fieldId}" が fields に見つかりません`);
      }
    }
    for (const documentId of batch.documentIds) {
      if (!documentById.has(documentId)) {
        throw new Error(`plan の document_id "${documentId}" が documents に見つかりません`);
      }
    }
  }
  // 契約検証: 画像のみ・本文と画像の併用のどちらも画像ローダが必須。
  const augmentedIds = new Set(input.plan.batches.flatMap((batch) => batch.augmentedImageDocumentIds ?? []));
  const hasImageDocuments = augmentedIds.size > 0 || input.plan.batches.some((batch) => batch.imageDocumentIds.length > 0);
  if (hasImageDocuments && deps.loadDocumentPageImages === undefined) {
    throw new Error(
      'plan に画像入力（pdf_native）の文書が含まれていますが loadDocumentPageImages が注入されていません',
    );
  }

  const uuid = deps.newUuid ?? generateUuid;
  const evidence: Evidence[] = [];
  const rejectedItems: RejectedBatchItem[] = [];
  const batchFailures: BatchFailure[] = [];
  const armWarnings: ArmCompletenessRunWarning[] = [];
  // Evidence 行数不一致の警告（issue #247）用: バッファへ push した Evidence 行の累計
  // （= 生成した行数。フラッシュの成否に関わらず数える）。run 終了時に evidence.length
  // （= 実際に保存できた行数）と突き合わせる
  let generatedEvidenceRowCount = 0;
  // 進行中の Promise をキャッシュする（値ではなく Promise を持つことで、並行実行時に
  // 同一 document を複数バッチが同時に miss しても loadDocumentPages を 1 回に抑える）
  const loadedDocuments = new Map<string, Promise<LoadedDocument>>();
  let tokensIn: number | null = null;
  let tokensOut: number | null = null;
  const localCallRecords: RunCallRecord[] = [];
  let completedBatches = 0;

  /**
   * 1 文書を（未ロードなら）ロードしてキャッシュする。同一 document は 1 回だけロードする。
   * text_status = no_text_layer の文書はページ画像（pdf_native）としてロードする。
   * loadDocumentPageImages の cast は安全: 画像文書を含む plan には冒頭の契約検証で
   * loadDocumentPageImages の注入を保証済み（このヘルパはその documentId に対してしか呼ばれない）
   */
  const loadDocument = (documentId: string): Promise<LoadedDocument> => {
    const cached = loadedDocuments.get(documentId);
    if (cached !== undefined) {
      return cached;
    }
    const doc = documentById.get(documentId) as DocumentRecord;
    const isImage = doc.textStatus === 'no_text_layer';
    const loading = (async (): Promise<LoadedDocument> => {
      try {
        if (isImage) {
          const loadImages = deps.loadDocumentPageImages as NonNullable<
            ExecuteRunDeps['loadDocumentPageImages']
          >;
          const imagePages = await loadImages(documentId);
          return imagePages.length === 0
            ? {
                kind: 'error',
                detail: 'ページ画像が 0 件です（loadDocumentPageImages の取得結果が空）',
              }
            : { kind: 'ok', mode: 'image', imagePages };
        }
        const pages = await deps.loadDocumentPages(documentId);
        if (augmentedIds.has(documentId) && pages.length > 0) {
          const imagePages = await deps.loadDocumentPageImages!(documentId);
          if (imagePages.length === 0) {
            return { kind: 'error', detail: 'ページ画像が 0 件です（loadDocumentPageImages の取得結果が空）' };
          }
          return {
            kind: 'ok',
            mode: 'text_with_images',
            pages,
            imagePages,
            normalizedPages: pages.map((page) => ({ page: page.page, text: normalizeText(page.text) })),
          };
        }
        return pages.length === 0
          ? { kind: 'error', detail: '本文ページが 0 件です（extracted_texts の取得結果が空）' }
          : {
              kind: 'ok',
              mode: 'text',
              pages,
              normalizedPages: pages.map((page) => ({
                page: page.page,
                text: normalizeText(page.text),
              })),
            };
      } catch (err) {
        return { kind: 'error', detail: toDetail(err) };
      }
    })();
    loadedDocuments.set(documentId, loading);
    return loading;
  };

  const recordBatchFailure = async (
    batch: PlannedBatch,
    kind: BatchFailureReason | 'all_items_rejected',
    detail: string,
  ): Promise<void> => {
    try {
      await deps.recordBatchFailure?.({
        studyId: batch.studyId,
        section: batch.section,
        kind,
        detail,
      });
    } catch {
      // 補助監査の失敗は抽出結果や進捗の通知を妨げない。
    }
  };
  const failBatch = async (
    batch: PlannedBatch,
    reason: BatchFailureReason,
    detail: string,
    failureKind: LlmFailureKind | null = null,
  ): Promise<BatchFailure> => {
    const failure: BatchFailure = {
      studyId: batch.studyId,
      section: batch.section,
      reason,
      detail,
      failureKind,
    };
    batchFailures.push(failure);
    await recordBatchFailure(batch, reason, detail);
    return failure;
  };
  const reportProgress = (batch: PlannedBatch, failure: BatchFailure | null = null): void => {
    completedBatches += 1;
    deps.onProgress?.({
      totalBatches: input.plan.batches.length,
      completedBatches,
      studyId: batch.studyId,
      section: batch.section,
      failure,
    });
  };

  // Evidence 書き込みのバッファ + フラッシュ（429 対策。バッチごとに即書きせず、
  // flushEveryNStudies study 分たまるか全 study 完了時にまとめて deps.appendEvidence する）。
  // 0 以下・小数を渡されても 1 以上の整数に丸める（maxConcurrency の丸めと同じ考え方）
  const flushEveryNStudies = Math.max(
    1,
    Math.floor(deps.flushEveryNStudies ?? DEFAULT_FLUSH_EVERY_N_STUDIES),
  );
  // 1 フラッシュあたりの行数上限（安全弁）。同じく 1 以上の整数に丸める
  const maxRowsPerFlush = Math.max(
    1,
    Math.floor(deps.maxRowsPerFlush ?? DEFAULT_MAX_ROWS_PER_FLUSH),
  );
  let buffer: PendingFlushItem[] = [];
  // 「フラッシュ中」を示すガード。null 以外なら誰かが既にフラッシュを実行中
  let flushPromise: Promise<void> | null = null;

  const distinctStudyCount = (items: readonly PendingFlushItem[]): number =>
    new Set(items.map((item) => item.batch.studyId)).size;
  const totalRowCount = (items: readonly PendingFlushItem[]): number =>
    items.reduce((sum, item) => sum + item.rows.length, 0);

  /**
   * バッファの中身を実際に Sheets へ書く。
   * 成功: rows を evidence へ積み、含まれる全バッチを成功として reportProgress する。
   * 失敗: 握りつぶさず、含まれる全バッチを save_failed の BatchFailure として記録・報告する
   *（S7 の再試行で拾えるようにする。automation bias 対策 = 保存できていないのに「済み」に見せない）
   */
  const performFlush = async (items: readonly PendingFlushItem[]): Promise<void> => {
    const rows = items.flatMap((item) => item.rows);
    try {
      await deps.appendEvidence(rows);
    } catch (err) {
      const detail = toDetail(err);
      for (const item of items) {
        reportProgress(item.batch, await failBatch(item.batch, 'save_failed', detail));
      }
      return;
    }
    evidence.push(...rows);
    for (const item of items) {
      reportProgress(item.batch);
    }
  };

  /**
   * 閾値（flushEveryNStudies 件の study、または maxRowsPerFlush 行のどちらか先に達した方）に
   * 達していればバッファを drain してフラッシュする。既に他の呼び出しがフラッシュ中なら何もしない
   * （このタイミングで貯まっている分は、後続バッチの push が次回の閾値判定を行うか、全バッチ完了後の
   * flushRemaining で拾われる）。
   *
   * 行数キャップは「発火トリガー」であって、1 フラッシュを厳密に maxRowsPerFlush 行以下へ
   * 分割するものではない（1 study が maxRowsPerFlush 行を超えていても、その study 単位では
   * 割らない）。push のたびに毎回この条件を再評価するため、バッファは
   * 「キャップ + 直近に push された 1 study ぶん」程度で頭打ちになる
   *
   * 二重フラッシュ防止: 「flushPromise の確認 → buffer の drain → flushPromise のセット」は
   * 途中に await を挟まない同期区間で完結する（JS はシングルスレッドなので、この区間の途中に
   * 他の呼び出しが割り込むことはない）。そのため、複数バッチが同時に閾値到達を検知しても、
   * 実際に drain してフラッシュを開始できるのは必ず 1 呼び出しだけになる
   */
  const maybeFlush = async (): Promise<void> => {
    const thresholdReached =
      distinctStudyCount(buffer) >= flushEveryNStudies || totalRowCount(buffer) >= maxRowsPerFlush;
    if (flushPromise !== null || !thresholdReached) {
      return;
    }
    const toFlush = buffer;
    buffer = [];
    const promise = performFlush(toFlush).finally(() => {
      flushPromise = null;
    });
    flushPromise = promise;
    await promise;
  };

  /**
   * 全バッチ処理後の締めのフラッシュ（「全 study 完了時にまとめて書く」）。
   * processBatch は毎回 maybeFlush を await してから返るため（下記）、ここに来る時点で
   * 進行中のフラッシュは存在しない。閾値未満のまま run が終わった端数だけをここで書く
   */
  const flushRemaining = async (): Promise<void> => {
    if (buffer.length > 0) {
      const toFlush = buffer;
      buffer = [];
      await performFlush(toFlush);
    }
  };

  // 1 バッチ（= 1 study）の処理。共有アキュムレータ（evidence / tokens など）を書き込むが、
  // JS は単一スレッドなので各 await 間の同期ブロックは競合しない。加算・push は可換で、
  // 並行実行の設定・モデルは、応答が返った順に記録する。
  const processBatch = async (batch: PlannedBatch, knownOutcomeEntityKeys: Set<string>): Promise<void> => {
    // study の全文書を document_index 順にロードする。ロードできた文書だけを連結対象にし、
    // その順序が document_index（1 始まり）になる。1 件もロードできなければバッチ失敗
    const resolved: ResolvedDocument[] = [];
    let firstLoadError: string | null = null;
    // 並行 miss を Promise キャッシュへ集約するため、全文書のロードを先にまとめて起票する
    const loadedList = await Promise.all(
      batch.documentIds.map((documentId) => loadDocument(documentId)),
    );
    batch.documentIds.forEach((documentId, index) => {
      const loaded = loadedList[index] as LoadedDocument;
      if (loaded.kind === 'ok') {
        const doc = documentById.get(documentId) as DocumentRecord;
        resolved.push({
          ...loaded,
          documentId,
          role: doc.documentRole,
          filename: doc.filename,
        });
      } else {
        firstLoadError ??= loaded.detail;
      }
    });
    if (resolved.length === 0) {
      reportProgress(
        batch,
        await failBatch(batch, 'load_failed', firstLoadError ?? '本文を取得できる文書がありません'),
      );
      return;
    }

    const batchFields = batch.fieldIds.map((fieldId) => fieldById.get(fieldId) as SchemaField);
    const outcomeFieldIds = new Set(
      batchFields.filter((field) => field.entityLevel === 'outcome_result').map((field) => field.fieldId),
    );
    const { outcomeIds } = batch;
    const outcomeList = outcomeIds === undefined
      ? input.outcomeList
      : input.outcomeList?.filter((row) => outcomeIds.includes(row.outcomeId));
    const allowed = outcomeIds === undefined ? undefined : new Set<string | null>(outcomeIds);
    let promptKeys: string[] | undefined;
    if (allowed !== undefined) {
      for (const row of outcomeList ?? []) {
        for (const alias of row.aliases ?? []) {
          allowed.add(alias);
        }
      }
      promptKeys = [...knownOutcomeEntityKeys].filter((key) => allowed.has(outcomeIdOfEntityKey(key)));
    } else {
      promptKeys = outcomeFieldIds.size > 0 ? [...knownOutcomeEntityKeys] : undefined;
    }
    const promptDocuments: ExtractDataDocument[] = resolved.map((doc) =>
      doc.mode === 'image'
        ? { role: doc.role, filename: doc.filename, mode: 'image', imagePages: doc.imagePages }
        : doc.mode === 'text_with_images'
          ? { role: doc.role, filename: doc.filename, mode: 'text_with_images', pages: doc.pages, imagePages: doc.imagePages }
          : { role: doc.role, filename: doc.filename, mode: 'text', pages: doc.pages },
    );
    // box_2d（bbox）は Gemini 系 provider ＋ 画像入力文書を含むバッチのときだけ要求する
    // （handoff-scanned-pdf-native-highlight.md §7.4 PR3。OpenRouter 等の他 provider は
    // box grounding の可否が不明なため初期対象に含めない）
    const requestBox =
      deps.provider.providerId === 'gemini' && resolved.some((doc) => doc.mode === 'image');
    const messages: ChatMessage[] = [
      { role: 'system', content: buildExtractDataSystemPrompt(requestBox, resolved.some((doc) => doc.mode === 'text_with_images')) },
      {
        role: 'user',
        content: buildExtractDataUserContent({
          fields: batchFields,
          documents: promptDocuments,
          protocolContext: input.protocolContext,
          outcomeList,
          requestBox,
          outcomeListOnly: outcomeIds !== undefined,
          knownOutcomeEntityKeys: promptKeys,
        }),
      },
    ];

    let response: ChatResponse;
    try {
      response = await deps.provider.chat(messages, {
        logContext: { studyId: batch.studyId, section: batch.section },
        temperature: EXTRACT_DATA_TEMPERATURE,
        responseSchema: extractDataResponseSchema(requestBox, hasDerivableField(batchFields)),
      });
    } catch (err) {
      // failureKind は provider が構造化フィールドから判別できたときだけ持つ
      // （LlmProviderError 以外・不明時は null。BatchFailure のコメント参照）
      const failureKind = err instanceof LlmProviderError ? err.failureKind : null;
      localCallRecords.push({
        sentSettings: err instanceof LlmProviderError ? err.sentSettings : null,
        responseModel: null,
      });
      if (err instanceof LlmProviderError && err.usage !== null) {
        tokensIn = addTokens(tokensIn, err.usage.tokensIn);
        tokensOut = addTokens(tokensOut, err.usage.tokensOut);
      }
      reportProgress(batch, await failBatch(batch, 'api_error', toDetail(err), failureKind));
      return;
    }
    tokensIn = addTokens(tokensIn, response.tokensIn);
    tokensOut = addTokens(tokensOut, response.tokensOut);
    localCallRecords.push({
      sentSettings: response.sentSettings ?? null,
      responseModel: response.responseModel ?? null,
    });

    let validated: ValidateAiOutputResult;
    try {
      validated = parseExtractDataResponse(response.text, batchFields, resolved.length, uuid);
    } catch (err) {
      reportProgress(batch, await failBatch(batch, 'format_error', toDetail(err)));
      return;
    }
    let { items, rejected } = validated;
    if (allowed !== undefined) {
      const inScope = (fieldId: string, entityKey: string) =>
        !outcomeFieldIds.has(fieldId) || allowed.has(outcomeIdOfEntityKey(entityKey));
      items = items.filter((item) => inScope(item.fieldId, item.entityKey));
      rejected = rejected.filter(({ raw }) => {
        if (typeof raw !== 'object' || raw === null) return true;
        const { field_id, entity_key } = raw as Record<string, unknown>;
        return typeof field_id !== 'string' || typeof entity_key !== 'string' || inScope(field_id, entity_key);
      });
    }
    for (const item of items) {
      if (knownOutcomeEntityKeys.size >= MAX_KNOWN_OUTCOME_ENTITY_KEYS) {
        break;
      }
      if (outcomeFieldIds.has(item.fieldId)) {
        knownOutcomeEntityKeys.add(item.entityKey);
      }
    }
    for (const item of rejected) {
      rejectedItems.push({ ...item, studyId: batch.studyId, section: batch.section });
    }
    if (validated.items.length === 0 && rejected.length > 0) {
      // 要素破棄の状態・進捗は変えず、成果のない呼出を費用集計の補助監査へ残す。
      await recordBatchFailure(
        batch,
        'all_items_rejected',
        `応答要素をすべて破棄しました（${rejected.length} 件）`,
      );
    }

    // arm completeness チェック（issue #106）: 応答内の自己整合（arm:n が出現するのに
    // 項目が揃っていない）+ ArmStructures 確定 arm との突合で欠落を機械検出する。
    // 「真の arm 数」は事前に既知でないため過検出（単群試験・正当な not_reported 等）の
    // リスクがあり、partial_failure には倒さず **warning に留める**（記録 + UI 表示のみ）
    const armWarning = detectArmCompletenessWarning({
      studyId: batch.studyId,
      section: batch.section,
      items,
      fields: batchFields,
      confirmedArmKeys: input.confirmedArmKeysByStudy?.get(batch.studyId) ?? null,
    });
    if (armWarning !== null) {
      armWarnings.push(armWarning);
      try {
        await deps.recordArmWarning?.(armWarning);
      } catch {
        // 警告の外部記録（LLMApiLog）は補助的な監査記録のため、失敗しても run を止めない
      }
    }

    // 同じセルの通常項目は最後の応答だけを断片化し、代表値と引用の出所を揃える。
    const lastNormalItemIndex = new Map<string, number>();
    items.forEach((item, index) => {
      if (item.quoteSeq === null) {
        lastNormalItemIndex.set(JSON.stringify([item.fieldId, item.entityKey]), index);
      }
    });

    // document_index（1..resolved.length）が指す文書でアンカリングし、その documentId を Evidence に書く。
    // 画像入力（pdf_native）の文書にはテキスト層が無いため normalizedPages が無く、anchorStatus は null になる
    const rows = items.flatMap((item, index) => {
      const target = resolved[item.documentIndex - 1] as ResolvedDocument;
      return buildEvidenceRows(
        item,
        input.runId,
        batch.studyId,
        target.documentId,
        target.mode !== 'image' ? target.normalizedPages : null,
        target.mode === 'image',
        lastNormalItemIndex.get(JSON.stringify([item.fieldId, item.entityKey])) === index,
        uuid,
      );
    });
    if (rows.length === 0) {
      // 保存する行が無ければバッファに積まず、その場で成功として報告する
      reportProgress(batch);
      return;
    }
    // 実際の Sheets 書き込みはバッファへ貯めてまとめて行う（429 対策）。
    // 成功/失敗の reportProgress はフラッシュ確定後に行う（「保存できた」ことの通知にするため。
    // フラッシュ失敗時に「成功」を報告してしまうと study 単位進捗が誤って done になる）
    buffer.push({ batch, rows });
    generatedEvidenceRowCount += rows.length;
    await maybeFlush();
  };

  // maxConcurrency=1 なら逐次（従来と同一挙動 = 回帰の砦）、2 以上でバッチを並行実行する
  const concurrency = Math.max(1, Math.floor(deps.maxConcurrency ?? 1));
  // ワーカーへ配る単位は「1 バッチ」ではなく「1 study のバッチ列」。同一 study 内を
  // 逐次にしてプロンプトキャッシュのヒットを保つ（groupBatchesByStudy の JSDoc 参照）
  await runWithConcurrency(
    groupBatchesByStudy(input.plan.batches),
    concurrency,
    async (batchesOfStudy) => {
      const knownOutcomeEntityKeys = new Set<string>();
      for (const batch of batchesOfStudy) {
        await processBatch(batch, knownOutcomeEntityKeys);
      }
    },
  );
  // 全バッチ処理後、閾値未満のまま残っていた分をまとめて書く（全 study 完了時のフラッシュ）
  await flushRemaining();

  // Evidence 行数不一致の警告（issue #247）。一致していれば null
  const evidenceRowCountWarning: EvidenceRowCountRunWarning | null =
    generatedEvidenceRowCount === evidence.length
      ? null
      : {
          kind: 'evidence_row_count',
          expectedRows: generatedEvidenceRowCount,
          savedRows: evidence.length,
        };

  return {
    runId: input.runId,
    // arm completeness 警告（armWarnings）は status に影響させない（issue #106 の設計判断:
    // 過検出リスクを許容する warning に留め、partial_failure = 再試行対象とは区別する）
    status:
      batchFailures.length === 0 && rejectedItems.every((item) => (item.reason === 'quote_limit' || item.reason === 'duplicate_option')) ? 'done' : 'partial_failure',
    evidence,
    rejectedItems,
    batchFailures,
    armWarnings,
    evidenceRowCountWarning,
    tokensIn,
    tokensOut,
    modelVersion: aggregateModels(localCallRecords),
    temperature: aggregateSettings(localCallRecords, 'temperature'),
    reasoningEffort: aggregateSettings(localCallRecords, 'reasoningEffort'),
  };
}
