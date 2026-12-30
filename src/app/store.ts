import type { LongPdf } from '../features/documents/findLongPdfs';
import type { PageRange, PageRangeError } from '../features/documents/pageRange';
import type { OutcomeListContext } from '../features/schema/outcomeListContext';
import type { QuoteSetRow } from '../domain/quoteSet';
import type { CriteriaState } from './services/acceptanceCriteriaService';
// メインビューの中央ストア（単方向フロー）。view は render(state) の純粋関数とし、
// 状態変更は必ず setState 経由で行う（architecture.md §2.2）
import type { ConfirmedArmStructure } from '../domain/armStructure';
import type { Decision } from '../domain/decision';
import type { PilotMatrixState } from './services/pilotMatrixService';
import type { DocumentRecord, ExclusionReason } from '../domain/document';
import type { LlmProviderId } from '../domain/llmApiLog';
import type { FetchedModelPricing } from '../lib/storage/settingsStore';
import type { ReviewSetRow } from '../domain/reviewSet';
import type { ReviewerSetProgress } from '../features/review/reviewSets';
import type { StudyRecord } from '../domain/study';
import type { Evidence } from '../domain/evidence';
import type { UsageSummary } from '../features/usage/aggregateUsage';
import type { ProjectBudget } from '../features/project/projectBudget';
import type { ExportFormat } from '../domain/exportLog';
import type { ArmCompletenessRunWarning, ExtractionRun } from '../domain/extractionRun';
import type { ProjectRole, ReviewerAssignment, ReviewerRole, ReviewMode } from '../domain/reviewer';
import type { AnnotatorPairResolution } from '../features/adjudication/pairResolution';
import type { AnnotatorProgressSummary, StudyGate } from '../features/adjudication/gate';
import type { AdjudicationCell } from '../features/adjudication/cellMatch';
import type { DraftArmRow } from '../features/adjudication/armMatch';
import type { AskPaperTurn, AskPaperSourceDocument } from '../features/verification/askPaper';
import type { AgreementReport, CalibrationPairAgreement } from '../features/adjudication/agreement';
import type { BuiltExport, ClassicExportFormat, ExportMaterials } from '../features/export/buildExport';
import type {
  MethodsFacts,
  MethodsLanguage,
  MethodsWorkflow,
} from '../features/export/methodsBoilerplate';
import type { BuiltRSet, RSetMaterials } from '../features/export/rset/buildRSet';
import type { ProjectRef } from '../domain/project';
import type { Protocol } from '../domain/protocol';
import type { SchemaField } from '../domain/schemaField';
import type { OutcomesPerRequest, SchemaVersion } from '../domain/schemaVersion';
import type { BatchFailure, RunProgress } from '../features/extraction/executeRun';
import type { FieldSelection, FieldSubsetBadge } from '../features/extraction/fieldSelection';
import type { ExtractStudyRow } from '../features/extraction/studyProgress';
import type { ProgressCounts } from '../features/project/progressCounts';
import type { TiabImportPlan } from '../features/documents/tiabReview';
import type { DashboardData } from '../features/verification/dashboard';
import type { LoadedPdfView } from '../features/verification/pdfViewCache';
import type { PresetDialogState } from '../features/schema/presets/prespecDialog';
import type { RedraftDiff, RedraftSelection, RevertSource } from '../features/schema/redraftDiff';
import type { SchemaImportSource } from '../features/schema/schemaTransfer';
import type { SchemaOutcome } from '../domain/schemaOutcome';
import type { OutcomeMigrationRow } from '../features/schema/outcomeMigration';
import type { OutcomeValidationError } from '../features/schema/schemaOutcomes';
import type { SchemaEditorRow, SchemaOutcomeEditorRow } from '../features/schema/types';
import type { FieldValidationError } from '../features/schema/validateField';
import type { VerificationProgress } from '../features/verification/progress';
import type { VerificationData } from '../features/verification/types';
import {
  DEFAULT_VERIFY_PANE_LAYOUT,
  type VerifyLayoutMode,
  type VerifyPaneLayout,
} from '../lib/storage/settingsStore';
import type { RouteHash } from './router';

// 定義は features/project/progressCounts.ts（Sheets 読み出しと同居）。従来の import 先を維持する
export type { ProgressCounts };

/** #/home + ガードが使う進捗カウントの読込状態（counts 本体は AppState.counts） */
export interface HomeState {
  assignedProgress: { done: number; total: number } | null;
  assignedProgressLoading: boolean;
  assignedProgressError: string | null;
  /** Sheets からの読込が完了したか（E2E seam の counts 注入時も true = 再読込しない） */
  countsLoaded: boolean;
  countsLoading: boolean;
  countsError: string | null;
}

/**
 * プロジェクトに対する実効ロールの解決状態（独立二重レビュー機能。
 * docs/design-independent-dual-review.md §1・§3.1）。bootstrap の起動シーケンスで
 * プロジェクト読込後に 1 回解決する（roleService.loadRole）。role = null は未解決（起動直後 /
 * プロジェクト未選択）を表し、ガード・ナビ描画は既定で 'owner' 相当（制限なし）として扱う
 */
export interface RoleState {
  role: ProjectRole | null;
  resolving: boolean;
  /** ロール解決自体の失敗（ネットワーク等）。unregistered はエラーではなくロール値で表現する */
  error: string | null;
  /**
   * 解決失敗の原因が drive.file のアクセス拒否（SheetsAccessDeniedError）か。
   * true のときロールエラー画面に「Google で許可する」導線を出す（issue #131）
   */
  accessDenied: boolean;
  /**
   * reviewer 系ロールのプロジェクトフォルダアクセス付与済みか（§7.2）。owner は不要なため
   * 常に true 扱いにする。付与前は #/verify 入場をガードで塞ぐ
   */
  folderAccessGranted: boolean;
  folderAccessChecking: boolean;
  folderAccessError: string | null;
  /**
   * 差分付与の不足件数（issue #141）。null = 未計算 / 非該当、0 = 不足なし、
   * n>0 = 未付与ファイルが n 件（Home に banner を出す）。
   * grantFolderAccess の一部選択後・checkMissingFileAccess の起動時差分検知で更新する
   */
  folderAccessMissingCount: number | null;
}

/** owner の「レビュアー管理」カード（Home。§7.1・§2.1）が使う入力 1 件分 */
export interface ReviewerFormInput {
  email: string;
  role: ReviewerRole;
  reviewMode: ReviewMode | null;
}

/** owner の「レビュアー管理」カードの状態 */
export interface ReviewersState {
  /** フォルダ共有状況。unchecked = 未確認、unknown = 権限一覧を読めなかった、checked = 確認済み。 */
  folderSharing:
    | { status: 'unchecked' | 'unknown' }
    | { status: 'checked'; emails: Set<string>; hasBroadAccess: boolean };
  /** シートとフォルダの共有し直しを実行中。 */
  resharing: boolean;
  /** 共有に失敗したメールアドレスと理由。 */
  shareErrors: Array<{ email: string; reason: string }>;
  /** email ごとに畳み込んだ現在の登録状態（revoked 含む）。null = 未読込 */
  assignments: ReviewerAssignment[] | null;
  loading: boolean;
  loadError: string | null;
  saving: boolean;
  saveError: string | null;
  /** モード変更確認ダイアログ（既存 reviewer のモードを変える送信時に表示）。null = 非表示 */
  confirmingChange: ReviewerFormInput | null;
  /** モード変更ブロック通知。作業済み email の実効 annotator_type を変える登録を拒否したときに表示。null = 非表示 */
  blockedChange: { email: string } | null;
}

/** 担当セットの読み込み・保存・再分割確認の状態 */
export interface ReviewSetsState {
  sets: ReviewSetRow[] | null;
  ignoredCount: number;
  loading: boolean;
  error: string | null;
  saving: boolean;
  saveError: string | null;
  confirmingResplit: { calibrationCount: number; groupCount: number } | null;
}

export interface PageRangeRow extends LongPdf {
  mode: 'all' | 'pages' | 'skip';
  input: string;
  error: PageRangeError | null;
}

export interface RespecifyDialog {
  documentId: string;
  filename: string;
  total: number;
  mode: 'keep' | 'drop';
  input: string;
  error: string | null;
}

export type RespecifyPagesAction =
  | { open: string }
  | { patch: Partial<Pick<RespecifyDialog, 'mode' | 'input'>> }
  | 'confirm'
  | 'cancel';

export type PageRangeAction =
  | { key: string; patch: Partial<Pick<PageRangeRow, 'mode' | 'input'>> }
  | 'confirm'
  | 'cancel';

/** 取り込み進捗 1 行の段階（ui-states.md §3「コピー → テキスト抽出の 2 段階表示」+ 前後の状態 + 重複スキップ〔issue #102〕） */
export type ImportRowStatus = 'check' | 'queued' | 'copy' | 'extract' | 'done' | 'failed' | 'skipped';

export interface ImportRow {
  /** 進捗行の突き合わせキー（Drive/ローカル共通。features/documents/importDocuments.ts の ImportSelection.key） */
  key: string;
  filename: string;
  status: ImportRowStatus;
  /** failed（失敗段階 + 理由）/ skipped（スキップ理由）のときの詳細。それ以外は null */
  detail: string | null;
}

/** 統合ダイアログ（S3 グルーピング。§4.5）の状態 */
export interface MergeDialogState {
  /** 未指定は統合元からの継承、null は明示的な未割当 */
  reviewSet?: string | null;
  /** 統合する study_id（2 件以上） */
  studyIds: string[];
  /** 統合後の study_label（編集可・既定 = 最初に取り込まれた study の値） */
  label: string;
  /** 統合後の registration_id（編集可） */
  registrationId: string;
  /** 対象 study のいずれかに抽出済みデータ（完了 run）があるか（警告文言の出し分け・§4.5） */
  hasExtractedData: boolean;
}

/** S3「tiab-review から採用リストを読み込む」カードの状態（issue #68・requirements.md §4.5 / ※Q2） */
export interface TiabImportState {
  /** カードの開閉（閉 = 導線ボタンのみ表示） */
  open: boolean;
  /** 直近プレビュー時の入力値（再描画でフォームを復元する） */
  sheetInput: string;
  /** tiab シートの読み込み + プレビュー計算中 */
  loading: boolean;
  error: string | null;
  /**
   * 直近エラーが drive.file 未許可（`SheetsAccessDeniedError`）か（issue #142）。
   * true のとき `#tiab-error` に「Google で許可する」（スプレッドシート Picker）導線を出す
   */
  accessDenied: boolean;
  keyClosed: boolean;
  /** 反映プラン（プレビュー = そのまま実行内容）。null = 未計算 */
  plan: TiabImportPlan | null;
  /** 「取り込みを実行」の反映中 */
  applying: boolean;
  /** 直近の実行結果サマリ（次のプレビューまで残す） */
  result: { studiesUpdated: number; documentsUpdated: number; unmatched: number } | null;
}

/** S3 の tiab-review 引き継ぎパネル（S1「tiab-review から引き継いで作成」からの継続。ui-states.md §3） */
export interface TiabHandoffState {
  /** tiab-review スプレッドシートの ID（S1 の Picker 選択で drive.file 付与済み） */
  tiabSheetId: string;
  /** fulltext 列挙 → Picker → 取り込み → 自動プレビューの一連の実行中 */
  running: boolean;
  error: string | null;
}

/** 文献除外ダイアログ（S3。issue #181）の状態。null = 非表示 */
export interface ExclusionDialogState {
  /** 除外の対象単位: study 単位 / 文書単位 */
  scope: 'study' | 'document';
  /** 対象 id（scope='study' なら study_id、'document' なら document_id） */
  targetId: string;
  /** 表示用ラベル（study_label または filename） */
  targetLabel: string;
  /** 除外理由。study scope は確定に必須（null のままは確定不可） */
  reason: ExclusionReason | null;
  /** 除外の自由記述メモ（任意） */
  note: string;
}

/** #/documents（S3）の画面状態 */
export interface DocumentsState {
  /** Documents タブの一覧。null = 未読込（画面表示時に読み込む） */
  records: DocumentRecord[] | null;
  /** Studies タブの一覧（作成順）。null = 未読込。グループ表示・統合の素材（§4.5） */
  studies: StudyRecord[] | null;
  /** 完了 run で抽出済みの study_id（統合時の「未抽出に戻る」警告の素材） */
  extractedStudyIds: string[];
  /** 無視した統合候補ペアのキー（storage.local から復元。再提案を抑止する §4.5） */
  ignoredCandidateKeys: string[];
  loading: boolean;
  loadError: string | null;
  importing: boolean;
  /** 直近の取り込みの進捗行（次の取り込み開始まで残す） */
  importRows: ImportRow[];
  pageRangeDialog?: { rows: PageRangeRow[]; choices?: Map<string, PageRange | null> };
  respecifyDialog?: RespecifyDialog;
  respecifying?: boolean;
  /** 直近の取り込みでプレビュー版の疑いがあったファイル名。 */
  previewFilenames?: string[];
  /** 統合のために選択中の study_id（2 件以上でダイアログを開ける） */
  selectedStudyIds: string[];
  /** 統合確認ダイアログ。null = 非表示 */
  mergeDialog: MergeDialogState | null;
  merging: boolean;
  mergeError: string | null;
  /** tiab-review 採用リスト取り込みカード（issue #68） */
  tiabImport: TiabImportState;
  /** tiab-review 引き継ぎパネル（※Q2）。null = 非表示 */
  tiabHandoff: TiabHandoffState | null;
  /** 文献除外ダイアログ（issue #181）。null = 非表示 */
  exclusionDialog: ExclusionDialogState | null;
  /** 除外・解除の書き込み中フラグ（二重送信防止） */
  excluding: boolean;
}

/** #/protocol（S4）の画面状態 */
export interface ProtocolState {
  /** Protocol タブの全 version（降順）。null = 未読込（画面表示時に読み込む） */
  records: Protocol[] | null;
  loading: boolean;
  loadError: string | null;
  saving: boolean;
  /** 保存・パース失敗の文言（フォームのエラー領域に表示） */
  saveError: string | null;
  /** 既存版があるときに再入力フォームを開いているか（読み取り専用 ↔ フォームの分岐） */
  editing: boolean;
  /** 読み取り専用表示で選択中の版。null = 最新 */
  selectedVersion: number | null;
  /** 保存中・保存失敗の再描画でフォーム本文を復元するための下書き（手入力のみ） */
  draftText: string;
}

/**
 * AI 再ドラフトの差分承認画面の素材（issue #197）。
 * diff = buildRedraftDiff の結果、selection = チェック状態（既定は defaultRedraftSelection）
 */
export interface RedraftReviewState {
  diff: RedraftDiff;
  selection: RedraftSelection;
  /**
   * 「前の版に戻す」（issue #318）の差分のときの戻し元。未設定 = AI 再ドラフトの差分。
   * 反映時の並び順（戻し元の版の順）と、確定時の parent_version に使う
   */
  revert?: RevertSource;
  /** ファイルから読み込む差分（issue #316 / CSV は #469）のときの読み込み元。未設定 = 読み込みではない */
  imported?: SchemaImportSource;
  importedOutcomesPerRequest?: OutcomesPerRequest | null;
  importedOutcomes?: SchemaOutcomeEditorRow[] | null;
}

/** 確定済み画面の「スキーマのファイル（JSON）」カードの状態（issue #316） */
export interface SchemaTransferState {
  /** 書き出す版。null = 最新版（既定） */
  exportVersion: number | null;
  exporting: boolean;
  exportError: string | null;
  importing: boolean;
  importError: string | null;
}

/** 確定済み画面の「前の版の内容に戻す」カードの状態（issue #318） */
export interface RevertFromState {
  /** 選択中の戻し元の版。null = 未選択（最新の 1 つ前の版を既定にする） */
  version: number | null;
  /** 戻し元の版の項目を読み込み中 */
  loading: boolean;
  error: string | null;
}

export interface EnumSuggestion {
  /** 行の移動には追従し、編集・削除後の古い候補は適用しない。 */
  row: SchemaEditorRow;
  loading: boolean;
  values: string | null;
  appendInstruction: boolean;
  error: string | null;
}

/** #/schema（S5）の画面状態 */
export interface SchemaState {
  allOutcomes: SchemaOutcome[] | null;
  currentOutcomes: SchemaOutcome[] | null;
  currentOutcomesSourceVersion: number | null;
  editorOutcomes: SchemaOutcomeEditorRow[];
  editorOutcomeErrors: OutcomeValidationError[];
  outcomeRemoval: { index: number; loading: boolean; error: string | null; counts: { cells: number; studies: number } | null } | null;
  acknowledgedRemovedOutcomeIds: string[];
  pendingOutcomeRemovals: {
    loading: boolean;
    error: string | null;
    items: { outcomeId: string; outcomeLabel: string; cells: number; studies: number }[];
  } | null;
  outcomeDecisions: Decision[] | null;
  /** 抽出・インスタンス宣言の保存後は移行素材だけを再読込する。未設定は false。 */
  migrationStale?: boolean;
  /** 論文単位モードから一覧を作るための候補と衝突の素材。 */
  outcomeMigration?: { rows: OutcomeMigrationRow[]; evidence: Evidence[]; decisions: Decision[]; confirmingExclusions: boolean } | null;
  /** 自由記述から選択肢への変換案（未反映の下書き）。 */
  enumSuggestion?: EnumSuggestion | null;
  /** パイロットから移動した項目。通常の入場時は未設定。 */
  pilotFieldId?: string | null;
  /** SchemaVersions タブの全版（降順）。null = 未読込 */
  versions: SchemaVersion[] | null;
  /** 最新版（versions[0]）の項目。確定済みサマリに使う */
  currentFields: SchemaField[] | null;
  loading: boolean;
  loadError: string | null;
  /** ドラフト生成の実行状態。経過時間も store で持ち再描画に耐える（ui-states.md §3） */
  drafting: boolean;
  draftElapsedSeconds: number;
  draftError: string | null;
  /** ドラフトフォームの選択状態（サンプル論文 1〜3 本 + requested_model） */
  selectedDocumentIds: string[];
  model: string;
  /** エディタ行。null = エディタ非表示 */
  editorRows: SchemaEditorRow[] | null;
  editorErrors: FieldValidationError[];
  /** 確定時の created_by_type（AI ドラフト直後 = ai_draft。人が触ったら user_edit） */
  editorOrigin: 'ai_draft' | 'user_edit';
  /**
   * 確定時の parent_version。null = 最新版（versions[0]）から派生する通常の改訂。
   * 「前の版に戻す」（issue #318）でエディタへ入ったときだけ戻し元の版が入る
   */
  editorParentVersion: number | null;
  /** 「前の版に戻す」で開いたときの戻し元の項目。それ以外は null */
  editorSourceFields: SchemaField[] | null;
  editorOutcomesPerRequest: OutcomesPerRequest | null;
  /**
   * エディタの改訂理由（#schema-note）の初期値。null = 空。
   * 「前の版に戻す」（issue #318）・ファイルからの読み込み（issue #316）でエディタへ入ったときに入る
   */
  editorNoteDefault: string | null;
  confirming: boolean;
  /** RoB プリセット事前設定ダイアログ（issue #103。ui-states.md §3）。null = 非表示 */
  presetDialog: PresetDialogState | null;
  /**
   * AI 再ドラフトの差分承認画面（issue #197）。null = 非表示。
   * 現行版があるときの再ドラフト結果はエディタへ直行せずここへ入り、
   * ユーザーが追加 / 変更 / 削除を承認してからエディタへ流し込む
   */
  redraft: RedraftReviewState | null;
  /** 確定済み画面の「共同研究者との相談用ドキュメント」作成の状態 */
  consultDoc: ConsultDocState;
  /** 確定済み画面の「前の版の内容に戻す」の状態（issue #318） */
  revertFrom: RevertFromState;
  /** 確定済み画面の「スキーマのファイル（JSON）」の状態（issue #316） */
  transfer: SchemaTransferState;
}

/** 相談用ドキュメント（Google ドキュメント）作成の画面状態 */
export interface ConsultDocState {
  /** 選択中のスキーマ版。null = 最新版（既定） */
  version: number | null;
  exporting: boolean;
  error: string | null;
  /** 作成済みドキュメントの webViewLink。null = 未作成 */
  link: string | null;
}

/** #/pilot（S6）の画面状態。run の結果と埋め込み検証 UI の素材はタブのセッション内で保持する */
export interface PilotState {
  checkingPreview: boolean;
  /** 実行前に確認したプレビュー版の疑いがあるファイル名。 */
  previewWarnings?: string[];
  /** 全ページ画像の追加送信。画面に入るたびに false へ戻す。 */
  pageImages: boolean;
  criteria?: CriteriaState;
  /** 完了 run の表示時に初期化する、保存しない集計素材。 */
  matrix?: PilotMatrixState;
  /** 対象 study の選択。未使用のテキスト付き study を最大 3 件優先する */
  selectedStudyIds: string[];
  /** 既定選択を一度だけ行うためのフラグ（ユーザーの選択解除を上書きしない） */
  selectionInitialized: boolean;
  /** 利用者が対象 study の選択を操作したか（既定選択の上書き防止） */
  selectionTouched: boolean;
  /** 履歴到着後の既定選び直しを一度だけ行う */
  selectionHistoryApplied: boolean;
  model: string;
  running: boolean;
  progress: RunProgress | null;
  runError: string | null;
  /** 直近のパイロット run（完了後に埋め込み検証 UI と再パイロット導線を出す） */
  run: ExtractionRun | null;
  /** 直近 run に使ったスキーマ項目（判定保存時の field_name / entity_level 解決に使う） */
  runFields: SchemaField[] | null;
  /** 現行のアウトカムの一覧。論文単位モードは null。 */
  outcomeList?: OutcomeListContext | null;
  /** 直近 run の全 Evidence（文献切替時の検証素材。Sheets を読み直さない） */
  evidence: Evidence[] | null;
  batchFailures: BatchFailure[];
  rejectedCount: number;
  /**
   * これまでのパイロット run（完了行のみ・新しい順）。null = 未読込（画面表示時に読み込む）。
   * 「履歴から選択」「既存データの自動読込」の素材（S6）
   */
  history: ExtractionRun[] | null;
  historyLoading: boolean;
  historyError: string | null;
  /** 起動後に最新 run を一度だけ自動読込するためのフラグ（selectionInitialized と同じ運用） */
  historyInitialized: boolean;
  /** 履歴から読み込み中の run_id（履歴項目のスピナー + 二重起動防止）。null = なし */
  loadingRunId: string | null;
  /** 埋め込み検証 UI で表示中の study */
  verifyStudyId: string | null;
  verification: VerificationData | null;
  verifyLoading: boolean;
  verifyError: string | null;
  /** 表示中文献の自分の StudyData 行の values（判定保存時の全量上書きの素材） */
  studyValues: Record<string, string | null> | null;
  /** オフラインキューへ退避した判定書き込みの件数 */
  queuedDecisions: number;
  /**
   * 検証パネルのレイアウトモード（フォーカス / リスト。issue #38）。settingsStore 由来で
   * 検証データ束の読込時に読み直す（S6 / S8 で共有する設定）。既定は 'focus'
   */
  layoutMode: VerifyLayoutMode;
  /**
   * 検証パネルの 2 ペインのサイズ調整（issue #193）。settingsStore 由来で検証データ束の
   * 読込時に読み直す（S6 / S8 で共有する設定）。既定は未設定（{ formPaneHeight: null,
   * pdfPaneRatio: null }= 既定の見た目）
   */
  paneLayout: VerifyPaneLayout;
  /** 自分の StudyData 行の updated_at（楽観ロックの期待値。issue #64） */
  studyRowUpdatedAt: string | null;
  /** 自分の ResultsData 行のセルキー別 updated_at（楽観ロックの期待値。issue #64） */
  resultsRowUpdatedAt: Record<string, string>;
  /** 保存の競合検出バナー（#verify-conflict-warning）の文言。null = 非表示（issue #64） */
  conflictMessage: string | null;
  /**
   * run 単位のフィールド選択（issue #80）。null = 全選択（既定）。
   * 画面入場のたびに全選択へリセットする（storage への永続化はしない）
   */
  selectedFieldIds: FieldSelection;
  /** 折りたたみ中の section 名（既定は全展開 = 空配列） */
  collapsedFieldSections: string[];
}

/** #/extract（S7）の画面状態。run の結果はタブのセッション内で保持する */
export interface ExtractState {
  checkingPreview: boolean;
  /** 実行前に確認したプレビュー版の疑いがあるファイル名。 */
  previewWarnings?: string[];
  /** 全ページ画像の追加送信。画面に入るたびに false へ戻す。 */
  pageImages: boolean;
  /** 再試行で引き継ぐ直近 run の画像選択。 */
  lastRunPageImages: boolean;
  /** 予算警告用の全 purpose の累積費用。未読込・読込失敗は null */
  budget: { budgetUsd: number | null; spentUsd: number; unknownPriceCalls: number } | null;
  /** 対象 study の選択。初回表示時に「未抽出の全件」を既定選択する（ui-states.md §3・v0.10） */
  selectedStudyIds: string[];
  /** 既定選択を一度だけ行うためのフラグ（ユーザーの選択解除を上書きしない） */
  selectionInitialized: boolean;
  model: string;
  /** ExtractionRuns 由来の抽出済み study_id（完了行のみ）。null = 未読込（画面表示時に読み込む） */
  extractedStudyIds: string[] | null;
  /**
   * 中断された run（running 行のみで完了行がない）に含まれ、まだ再抽出されていない
   * study_id。中断バナーの素材（extractedStudyIds と同時に読み込む）
   */
  interruptedStudyIds: string[] | null;
  loading: boolean;
  loadError: string | null;
  /** 実行確認カード（#extract-confirm）を表示中か */
  confirming: boolean;
  running: boolean;
  /** 実行中〜完了後の study 単位進捗（1 行 = 1 study） */
  studyRows: ExtractStudyRow[];
  progress: RunProgress | null;
  runError: string | null;
  /** 直近の full run（完了後にサマリ + 検証導線を出す） */
  run: ExtractionRun | null;
  /** 直近 run の応答要素の破棄件数（partial_failure バナーに併記） */
  rejectedCount: number;
  /**
   * 直近 run の arm completeness 警告（issue #106。`#extract-arm-warnings` の素材）。
   * 再試行（single_study run）は当該 study の警告を差し替える
   */
  armWarnings: ArmCompletenessRunWarning[];
  /** 再試行（single_study run）実行中の study_id。null = なし */
  retryingStudyId: string | null;
  /**
   * run 単位のフィールド選択（issue #80）。null = 全選択（既定）。
   * 画面入場・対象再読込のたびに全選択へリセットする（storage への永続化はしない）
   */
  selectedFieldIds: FieldSelection;
  /** 折りたたみ中の section 名（既定は全展開 = 空配列） */
  collapsedFieldSections: string[];
  /**
   * 直近実行時に実際に使った fieldIds（A-2: 失敗 study の再試行〔retryExtractStudy〕が
   * 元 run と同じ選択を引き継ぐための保持値）。performRun 呼び出し前に確定させ、
   * 成功・失敗にかかわらず保持する。まだ一度も実行していなければ null（= 全項目相当）
   */
  lastRunFieldIds: string[] | null;
  /**
   * study_id → 直近の完了 run がサブセット（fieldIds ≠ null）だったときの
   * { selected, total }（S7 の「抽出済み」バッジ注記の素材。issue #80）。
   * 全項目 run が直近だった study はキー自体を持たない
   */
  fieldSubsetBadges: Record<string, FieldSubsetBadge>;
}

/** #/verify（S8）の一覧 1 study ぶんの検証素材（Evidence がある study のみ。v0.10 フェーズ 3） */
export interface VerifyTarget {
  /** 引用の参照解決用に保持する、この study の全 run の根拠 */
  quoteEvidence: Evidence[];
  study: StudyRecord;
  /** study 配下の文書（role 固定順 → 取り込み順） */
  documents: DocumentRecord[];
  /** 表示する run（当該 study の最新 run）の全文書ぶんの Evidence */
  evidence: Evidence[];
  /** 表示する run の schema_version の全項目 */
  fields: SchemaField[];
  /** 現行のアウトカムの一覧。論文単位モードは null。 */
  outcomeList?: OutcomeListContext | null;
  schemaVersion: number;
  /** セレクタの進捗チップ（判定済み n / 総セル m） */
  progress: VerificationProgress;
  /**
   * 表示する run の当該 study ぶんの arm completeness 警告（issue #106。
   * `#verify-arm-completeness-warning` の素材）。独立入力モードでは常に空配列
   */
  armWarnings: ArmCompletenessRunWarning[];
  /**
   * AI 抽出結果の有無。'no_result' = 完了 run（status = done / partial_failure）の対象
   * だったのに Evidence が 1 行も生成されなかった study（応答の途中打ち切り・空応答等に
   * よる抽出全滅）。値を人手入力で記録できるよう一覧・検証画面には表示するが、AI 根拠が
   * 無いことを明示するバナーを出す。union 型にしているのは将来 'partial'（一部項目のみ
   * 抽出結果あり）を足せる余地を残すため。独立入力モードは常に 'extracted' 固定
   * （AI 抽出の実施状況を一切見せない盲検レビューのため）
   */
  aiExtractionStatus: 'extracted' | 'no_result';
}

/** #/verify（S8）の画面状態 */
export interface VerifyState {
  assignedOnly: boolean;
  /** 検証対象一覧。null = 未読込（画面表示時に読み込む） */
  targets: VerifyTarget[] | null;
  loading: boolean;
  loadError: string | null;
  /** 表示中の study（URL クエリ ?study= と同期する） */
  selectedStudyId: string | null;
  /** URL クエリ ?entity= のセル単位ディープリンク（S9 ダッシュボードのセルクリック）。null = なし */
  deepLinkEntityKey: string | null;
  verification: VerificationData | null;
  verifyLoading: boolean;
  verifyError: string | null;
  /** 表示中文献の自分の StudyData 行の values（判定保存時の全量上書きの素材） */
  studyValues: Record<string, string | null> | null;
  /** オフラインキューへ退避した判定書き込みの件数 */
  queuedDecisions: number;
  /** 検証パネルのレイアウトモード（issue #38）。settingsStore 由来。既定は 'focus' */
  layoutMode: VerifyLayoutMode;
  /**
   * 検証パネルの 2 ペインのサイズ調整（issue #193）。settingsStore 由来。既定は未設定
   * （{ formPaneHeight: null, pdfPaneRatio: null } = 既定の見た目）
   */
  paneLayout: VerifyPaneLayout;
  /** 自分の StudyData 行の updated_at（楽観ロックの期待値。issue #64） */
  studyRowUpdatedAt: string | null;
  /** 自分の ResultsData 行のセルキー別 updated_at（楽観ロックの期待値。issue #64） */
  resultsRowUpdatedAt: Record<string, string>;
  /** 保存の競合検出バナー（#verify-conflict-warning）の文言。null = 非表示（issue #64） */
  conflictMessage: string | null;
}

/** #/export（S10）の直近の生成結果（結果カードの素材。次の生成開始まで残す） */
export interface ExportResultInfo {
  format: ClassicExportFormat;
  filename: string;
  /** Drive の webViewLink（ExportLog.file_ref と同値） */
  fileRef: string;
  rowCount: number;
  exportedAt: string;
  /** ローカル保存用の CSV 本文（Drive に保存したものと同一内容を保持する） */
  csv: string;
}

/** #/export（S10）の R セット生成完了カードの素材（issue #60。8 ファイルを保存したサブフォルダ単位） */
export interface RSetResultInfo {
  /** 保存先サブフォルダ（`exports/rset_{YYYYMMDD-HHMMSS}/`）の webViewLink */
  folderRef: string;
  folderName: string;
  exportedAt: string;
  /** Drive へ保存した内容と同一（ファイル一覧・行数・issues 件数・ローカル保存の素材を兼ねる） */
  built: BuiltRSet;
}

/** #/export（S10）の画面状態 */
export interface ExportState {
  draft: boolean;
  materials: ExportMaterials | null;
  /** 使用量 CSV は形式選択と独立した生成状態を持つ */
  usage: {
    generating: boolean;
    error: string | null;
    result: { filename: string; fileRef: string; csv: string } | null;
  } | null;
  /** 選択中の形式（`r_set` を含む） */
  format: Exclude<ExportFormat, 'usage'>;
  /** 従来 3 形式の構築結果。null = 未読込（画面表示時に読み込む） */
  built: Record<ClassicExportFormat, BuiltExport> | null;
  /**
   * R セット（issue #60）の素材。generateExport が正確な exported_at で
   * export_manifest.json を再構築するために保持する（built はプレビュー表示用の 1 回目の構築）
   */
  rSetMaterials: RSetMaterials | null;
  /** R セットの構築結果（読込時に構築。サマリ・プレビュー表示に使う） */
  rSet: BuiltRSet | null;
  /** built / rSet の構築に使った最新確定版（ExportLog.schema_version） */
  schemaVersion: number | null;
  loading: boolean;
  loadError: string | null;
  /** 未検証セル残存の警告ダイアログ（#export-warning）を表示中か */
  confirmingWarning: boolean;
  generating: boolean;
  generateError: string | null;
  result: ExportResultInfo | null;
  /** R セットの生成完了カードの素材 */
  rSetResult: RSetResultInfo | null;
  /** Methods 文案カード（docs/methods-boilerplate.md）の実績値。null = 未読込（loadExportData 成功時に設定） */
  methodsFacts: MethodsFacts | null;
  /** Methods 文案カードの言語タブ。既定 English（§4: 投稿論文の主想定言語） */
  methodsLanguage: MethodsLanguage;
  /** Methods 文案カードのワークフロートグル。既定 単一レビュアー（§4） */
  methodsWorkflow: MethodsWorkflow;
}

/**
 * 3 名以上の study（pair.kind === 'selectable'）で選択できる 2 名の組（issue #63）。
 * 一覧読込時に全組合せぶんのゲートを事前計算して持つ
 */
export interface AdjudicatePairOption {
  annotatorA: string;
  annotatorB: string;
  gate: StudyGate;
}

/** `#/adjudicate`（S12。docs/design-independent-dual-review.md §6）一覧 1 study ぶんの行 */
export interface AdjudicateStudyRow {
  /** 途中で開いた時刻（UTC ISO）。開いていなければ null */
  openedAt: string | null;
  /** 指定時刻に開いたときの、2 人とも判定済みのセル数と残り。途中で開けない研究は null */
  openingCounts: ((openedAt: string) => { usable: number; rest: number }) | null;
  annotatorProgress: AnnotatorProgressSummary[];
  outsideAnnotators: string[];
  study: StudyRecord;
  pair: AnnotatorPairResolution;
  /** pair.kind === 'ready' のときのみ非 null */
  gate: StudyGate | null;
  /** pair.kind === 'selectable'（3 名以上。issue #63）のときのみ非 null: 選択可能な 2 名の組一覧 */
  pairOptions: AdjudicatePairOption[] | null;
}

/**
 * 裁定中の 1 study ぶんの作業データ（study 切替のたびに作り直す）。
 * PDF ビューア素材は VerificationData と同様に遅延読込のフックとして持つ
 * （features/verification/pdfViewCache の LRU キャッシュを内部に閉じ込める）
 */
export interface AdjudicateWorking {
  /** 項目ごとの最新の完了 run から合成した、未編集レビュアー用の AI 引用。 */
  quoteAiEvidence: Evidence[];
  quoteSetRows: QuoteSetRow[];
  quoteEvidence: Evidence[];
  annotatorTypeA: 'human_with_ai' | 'human_independent';
  annotatorTypeB: 'human_with_ai' | 'human_independent';
  /** セル突き合わせと共通の、衝突を退避した B → 正準キー辞書。 */
  quoteArmRemap(): ReadonlyMap<string, string>;
  /** 型混在時はセルの現在値の行を優先する。 */
  quoteTypesForCell?(fieldId: string, entityKey: string, remap: ReadonlyMap<string, string>): {
    annotatorTypeA: 'human_with_ai' | 'human_independent';
    annotatorTypeB: 'human_with_ai' | 'human_independent';
  };
  quoteSaving: string[];
  quoteErrors: string[];
  study: StudyRecord;
  /** study 配下の文書（role 固定順 → 取り込み順） */
  documents: DocumentRecord[];
  /** 文書本文と定義だけを質問パネルに渡すための軽量素材 */
  askPaperDocuments: AskPaperSourceDocument[];
  annotatorA: string;
  annotatorB: string;
  /** 突き合わせに使う表のデザイン（最新確定版）の全項目 */
  fields: SchemaField[];
  /** 現行のアウトカムの一覧。論文単位モードは null。 */
  outcomeList?: OutcomeListContext | null;
  schemaVersion: number;
  armsA: readonly { armKey: string; armName: string }[];
  armsB: readonly { armKey: string; armName: string }[];
  /** 群構成が必要なスキーマか（arm / outcome_result 項目の有無） */
  needsArmConfirmation: boolean;
  /** 途中で開いた研究で、群構成をまだ確定していない人がいる（そろうまで群の対応を決められない） */
  armsPending?: boolean;
  /**
   * A の各群（index 順）に対応する B の armKey（null = 対応なし。issue #63 の並べ替えマッピング）。
   * 既定は名称一致 → 位置対応 → 残り物同士の自動対応。consensus 群構成の確定後は変更不可
   */
  armMapping: (string | null)[];
  /** マッピング適用後に本数・対応名称が完全一致するか（§6.2・§13） */
  armsMatched: boolean;
  /** 確定済みの consensus 群構成。null = 未確定（arm / outcome_result セルはロック） */
  consensusArmStructure: ConfirmedArmStructure | null;
  /** 群構成確定カードの編集用ドラフト（未確定時のみ画面が使う） */
  armDraft: DraftArmRow[];
  /** 両 annotator の現在値を突き合わせたセル一覧（study 切替時に 1 度だけ計算するスナップショット） */
  cells: AdjudicationCell[];
  /** consensus 自身の判定履歴（study 内）。セルの裁定状態はこれを畳み込んで導出する */
  consensusDecisions: Decision[];
  /**
   * study 配下の全文書ぶんの AI 根拠（表示する run のもの。issue #63）。
   * 裁定 PDF ペインの根拠ハイライトの情報源。human_independent 由来のセル（AI 抽出なし）は
   * 対応する Evidence が無い（features/adjudication/cellMatch.ts の indexEvidenceByCellKey 参照）
   */
  evidence: Evidence[];
  /** スキップしたセル（セッション内のみ。永続化しない。key = cellKeyOf(fieldId, entityKey)） */
  skippedCellKeys: string[];
  /**
   * マッピング変更時にセル突き合わせを再計算する（issue #63）。生素材（両者の行・Decisions）は
   * クロージャに閉じ込め、remap（B の armKey → 正準 armKey 辞書）だけを受け取る
   */
  rebuildCells(remap: ReadonlyMap<string, string>): AdjudicationCell[];
  /** documentId 1 件ぶんの PDF ビューア素材を遅延読込する（features/verification/pdfViewCache 経由） */
  loadPdfView(documentId: string): Promise<LoadedPdfView>;
  retryPdfView(documentId: string): Promise<LoadedPdfView>;
  disposePdf(): Promise<void>;
}

/** `#/adjudicate`（S12）の画面状態 */
export interface AdjudicateState {
  /** 現行のアウトカムの一覧。論文単位モードは null。 */
  outcomeList?: OutcomeListContext | null;
  agreementOutsideCount: number;
  calibrationAgreement: CalibrationPairAgreement[] | null;
  /** study 一覧（ゲート付き）。null = 未読込 */
  rows: AdjudicateStudyRow[] | null;
  loading: boolean;
  loadError: string | null;
  /** URL クエリ ?study= と同期する選択中 study */
  selectedStudyId: string | null;
  working: AdjudicateWorking | null;
  workingLoading: boolean;
  /** 一覧に戻らず画面内に表示するエラー（対象外 study の選択・裁定不可等） */
  workingError: string | null;
  /** 書き込み中フラグ（二重送信防止。失敗はトーストのみで状態維持） */
  saving: boolean;
  /**
   * 検証側（verificationService）と共有する 'decisions' オフラインキューへ退避中の
   * 裁定書き込み件数（issue #63）。0 より大きいと画面にオフラインバナーを出す。
   * キューは spreadsheetId × userEmail 単位で検証・裁定の書き込みを一括管理するため、
   * この画面以外（#/verify・#/pilot）由来の退避分も合算されうる
   */
  queuedWrites: number;
  /** セル一覧の「不一致のみ」フィルタ（既定 ON。§6.4） */
  mismatchOnlyFilter: boolean;
  /**
   * 3 名以上の study（selectable）で裁定者が選んだ 2 名（studyId → 組。issue #63）。
   * セッション内のみで永続化しない。選択が pairOptions に無い（force 再読込で組が変わった等）
   * 場合は未選択として扱う
   */
  pairSelections: Record<string, { annotatorA: string; annotatorB: string }>;
  /**
   * レビュアー間一致度レポート（issue #66）。null = 未計算（画面入場時には自動読込しない
   * オンデマンド計算。Sheets 読み出しを増やさないため）。読込成功時は対象が 0 件でも
   * 空のレポート（studyCount=0）を入れる = 「対象なし」は agreementError ではなく
   * この空レポートで表現する
   */
  agreement: AgreementReport | null;
  agreementLoading: boolean;
  /** 読み込み失敗時の案内文言（role="alert" で表示）。対象なしはここではなく agreement 側で表す */
  agreementError: string | null;
}

/** #/dashboard（S9）の画面状態 */
export interface DashboardState {
  agreement: import('../features/adjudication/agreementOverview').AgreementOverview | null;
  comparison: {
    loading: boolean;
    error: string | null;
    data: import('../features/verification/aiHumanComparison').ComparisonReport | null;
  };
  reviewSetProgress: ReviewerSetProgress[] | null;
  /** 費用と予算は検証進捗と独立して読み込む */
  usage: {
    summary: UsageSummary | null;
    budget: ProjectBudget | null;
    loading: boolean;
    loadError: string | null;
    budgetSaving: boolean;
    budgetError: string | null;
    /** 未編集なら null。再描画でも入力下書きを保持する。 */
    budgetDraft: string | null;
  };
  /** 集計結果。null = 未読込（画面表示時に読み込む） */
  data: DashboardData | null;
  loading: boolean;
  loadError: string | null;
}

/** 論文への質問。会話はタブ内のみ、利用済み study の識別子はローカル保存から復元する。 */
export interface AskPaperState {
  conversations: Record<string, AskPaperTurn[]>;
  sending: boolean;
  error: string | null;
  usedStudyIds: string[];
  /** Options から解決した概算用のモデル。未解決時は null */
  model: string | null;
}

export interface AppState {
  currentProject: ProjectRef | null;
  counts: ProgressCounts;
  home: HomeState;
  /** プロジェクトに対する実効ロールの解決状態（独立二重レビュー機能） */
  role: RoleState;
  /** owner の「レビュアー管理」カード（Home）の状態 */
  reviewers: ReviewersState;
  reviewSets: ReviewSetsState;
  documents: DocumentsState;
  protocol: ProtocolState;
  schema: SchemaState;
  pilot: PilotState;
  extract: ExtractState;
  verify: VerifyState;
  askPaper: AskPaperState;
  dashboard: DashboardState;
  export: ExportState;
  /** `#/adjudicate`（S12）の画面状態 */
  adjudicate: AdjudicateState;
  /**
   * #/options へ入る直前のルート（settingsView の「戻る」リンク先）。
   * bootstrap の handleHashChange が #/options 遷移時にのみ更新する。null = 記録なし
   * （直接 #/options を開いた等）で #/home へ戻す（B. 設定画面の「戻る」改善）
   */
  settingsReturnHash: RouteHash | null;
  /**
   * 保存済み LLM 接続方式の override（Options で設定。`loadLlmConnectionSettings().provider`）。
   * null = 未設定（モデル名からの provider 推定 `resolveProviderId` に従う）。
   * bootstrap 起動時に読み込み、設定保存時の storage 通知に追従する。
   * 画像非対応モデルの実行ブロック判定（`isRunBlockedByImageUnsupportedModel`）の
   * UI 描画（disabled 表示）で、モデル名推定だけでは openai_compatible 接続時に
   * 誤判定する問題（issue #191 レビュー対応）を防ぐ。
   * 実行直前の authoritative な判定はサービス層が毎回 `resolveProviderConfig` で行うため、
   * ここは UI 描画専用の非同期スナップショットで足りる
   */
  llmProviderOverride: LlmProviderId | null;
  fetchedModelIds: Partial<Record<LlmProviderId, readonly string[]>>;
  fetchedModelPricing: FetchedModelPricing;
}

export type StateListener = (state: AppState) => void;

export interface Store {
  getState(): AppState;
  setState(patch: Partial<AppState>): void;
  subscribe(listener: StateListener): () => void;
}

export function createInitialState(): AppState {
  return {
    currentProject: null,
    counts: {
      documents: 0,
      protocolVersions: 0,
      schemaVersions: 0,
      pilotRuns: 0,
      evidenceRows: 0,
      dataRows: 0,
    },
    home: {
      assignedProgress: null,
      assignedProgressLoading: false,
      assignedProgressError: null,
      countsLoaded: false,
      countsLoading: false,
      countsError: null,
    },
    role: {
      role: null,
      resolving: false,
      error: null,
      accessDenied: false,
      folderAccessGranted: false,
      folderAccessChecking: false,
      folderAccessError: null,
      folderAccessMissingCount: null,
    },
    reviewSets: {
      sets: null,
      ignoredCount: 0,
      loading: false,
      error: null,
      saving: false,
      saveError: null,
      confirmingResplit: null,
    },
    reviewers: {
      folderSharing: { status: 'unchecked' },
      resharing: false,
      shareErrors: [],
      assignments: null,
      loading: false,
      loadError: null,
      saving: false,
      saveError: null,
      confirmingChange: null,
      blockedChange: null,
    },
    documents: {
      records: null,
      studies: null,
      extractedStudyIds: [],
      ignoredCandidateKeys: [],
      loading: false,
      loadError: null,
      importing: false,
      importRows: [],
      selectedStudyIds: [],
      mergeDialog: null,
      merging: false,
      mergeError: null,
      tiabImport: {
        open: false,
        sheetInput: '',
        loading: false,
        error: null,
        accessDenied: false,
        keyClosed: false,
        plan: null,
        applying: false,
        result: null,
      },
      tiabHandoff: null,
      exclusionDialog: null,
      excluding: false,
    },
    protocol: {
      records: null,
      loading: false,
      loadError: null,
      saving: false,
      saveError: null,
      editing: false,
      selectedVersion: null,
      draftText: '',
    },
    schema: {
      allOutcomes: null,
      currentOutcomes: null,
      currentOutcomesSourceVersion: null,
      editorOutcomes: [],
      editorOutcomeErrors: [],
      outcomeRemoval: null,
      acknowledgedRemovedOutcomeIds: [],
      pendingOutcomeRemovals: null,
      outcomeDecisions: null,
      versions: null,
      currentFields: null,
      loading: false,
      loadError: null,
      drafting: false,
      draftElapsedSeconds: 0,
      draftError: null,
      selectedDocumentIds: [],
      model: '',
      editorRows: null,
      editorErrors: [],
      editorOrigin: 'user_edit',
      editorParentVersion: null,
      editorSourceFields: null,
      editorOutcomesPerRequest: null,
      editorNoteDefault: null,
      confirming: false,
      presetDialog: null,
      redraft: null,
      consultDoc: { version: null, exporting: false, error: null, link: null },
      revertFrom: { version: null, loading: false, error: null },
      transfer: { exportVersion: null, exporting: false, exportError: null, importing: false, importError: null },
    },
    pilot: {
      checkingPreview: false,
      pageImages: false,
      selectedStudyIds: [],
      selectionInitialized: false,
      selectionTouched: false,
      selectionHistoryApplied: false,
      model: '',
      running: false,
      progress: null,
      runError: null,
      run: null,
      runFields: null,
      evidence: null,
      batchFailures: [],
      rejectedCount: 0,
      history: null,
      historyLoading: false,
      historyError: null,
      historyInitialized: false,
      loadingRunId: null,
      verifyStudyId: null,
      verification: null,
      verifyLoading: false,
      verifyError: null,
      studyValues: null,
      queuedDecisions: 0,
      layoutMode: 'focus',
      paneLayout: DEFAULT_VERIFY_PANE_LAYOUT,
      studyRowUpdatedAt: null,
      resultsRowUpdatedAt: {},
      conflictMessage: null,
      selectedFieldIds: null,
      collapsedFieldSections: [],
    },
    extract: {
      checkingPreview: false,
      pageImages: false,
      lastRunPageImages: false,
      budget: null,
      selectedStudyIds: [],
      selectionInitialized: false,
      model: '',
      extractedStudyIds: null,
      interruptedStudyIds: null,
      loading: false,
      loadError: null,
      confirming: false,
      running: false,
      studyRows: [],
      progress: null,
      runError: null,
      run: null,
      rejectedCount: 0,
      armWarnings: [],
      retryingStudyId: null,
      selectedFieldIds: null,
      collapsedFieldSections: [],
      lastRunFieldIds: null,
      fieldSubsetBadges: {},
    },
    askPaper: { conversations: {}, sending: false, error: null, usedStudyIds: [], model: null },
    verify: {
      assignedOnly: false,
      targets: null,
      loading: false,
      loadError: null,
      selectedStudyId: null,
      deepLinkEntityKey: null,
      verification: null,
      verifyLoading: false,
      verifyError: null,
      studyValues: null,
      queuedDecisions: 0,
      layoutMode: 'focus',
      paneLayout: DEFAULT_VERIFY_PANE_LAYOUT,
      studyRowUpdatedAt: null,
      resultsRowUpdatedAt: {},
      conflictMessage: null,
    },
    dashboard: {
      agreement: null,
      comparison: { loading: false, error: null, data: null },
      reviewSetProgress: null,
      usage: {
        summary: null,
        budget: null,
        loading: false,
        loadError: null,
        budgetSaving: false,
        budgetError: null,
        budgetDraft: null,
      },
      data: null,
      loading: false,
      loadError: null,
    },
    adjudicate: {
      agreementOutsideCount: 0,
      calibrationAgreement: null,
      rows: null,
      loading: false,
      loadError: null,
      selectedStudyId: null,
      working: null,
      workingLoading: false,
      workingError: null,
      saving: false,
      queuedWrites: 0,
      mismatchOnlyFilter: true,
      pairSelections: {},
      agreement: null,
      agreementLoading: false,
      agreementError: null,
    },
    export: {
      draft: false,
      materials: null,
      usage: null,
      format: 'study_wide',
      built: null,
      rSetMaterials: null,
      rSet: null,
      schemaVersion: null,
      loading: false,
      loadError: null,
      confirmingWarning: false,
      generating: false,
      generateError: null,
      result: null,
      rSetResult: null,
      methodsFacts: null,
      methodsLanguage: 'en',
      methodsWorkflow: 'single',
    },
    settingsReturnHash: null,
    llmProviderOverride: null,
    fetchedModelIds: {},
    fetchedModelPricing: {},
  };
}

export function createStore(initial: AppState = createInitialState()): Store {
  let state = initial;
  const listeners = new Set<StateListener>();
  return {
    getState: () => state,
    setState(patch) {
      state = { ...state, ...patch };
      for (const listener of listeners) {
        listener(state);
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
