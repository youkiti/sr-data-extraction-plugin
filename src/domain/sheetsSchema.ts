// Google Sheets の 20 タブ定義。
// 実 I/O は lib/google/sheets.ts 側で行う。
// Meta / Protocol / LLMApiLog は sr-query-builder のスキーマを流用（ProtocolBlocks は持たない）。
// v0.10 で study / document を分離: Studies を新設し、データ行のキーを document_id → study_id へ改名。
// Evidence だけは quote の出所を特定するため document_id を保持したまま study_id を併記する。
// Reviewers は独立二重レビュー機能（docs/design-independent-dual-review.md §2.1）でロール割り当てを
// 追記する置き場。旧プロジェクトにはタブが無いため、書き込み時に自動作成する（reviewerRepository.ts）。
// ReviewSets は担当セットと担当者の追記型タブ。旧プロジェクトでは初回書き込み時に作成する。
// ApiErrorLog（issue #249）は Google API 失敗の診断ログの置き場。旧プロジェクトにはタブが無いため
// 書き込み時に自動作成する（Reviewers と同じパターン）。lib/ は features/ を import できないため、
// 実 I/O は features/ 側のリポジトリではなく lib/diagnostics/apiErrorLog.ts に置く（下記コメント参照）

export const SHEET_TABS = [
  'Meta',
  'Protocol',
  'Studies',
  'Documents',
  'SchemaVersions',
  'SchemaFields',
  'SchemaOutcomes',
  'ExtractionRuns',
  'StudyData',
  'ResultsData',
  'ArmStructures',
  'Evidence',
  'Decisions',
  'LLMApiLog',
  'ExportLog',
  'Reviewers',
  'ReviewSets',
  'QuoteSets',
  'ApiErrorLog',
  'AcceptanceCriteria',
] as const;

export type SheetTabName = (typeof SHEET_TABS)[number];

/**
 * StudyData（wide）の固定列。この後ろにスキーマの entity_level = study 項目の
 * field_name 列を動的に追加する（追加のみ。削除・改名はしない。改名は field_id で追跡）
 */
export const STUDY_DATA_FIXED_HEADERS = [
  'study_id',
  'annotator',
  'annotator_type',
  'schema_version',
  'run_id',
  'updated_at',
] as const;

/** 初回予算保存時だけ Meta の末尾へ追加する。未設定の新規プロジェクトは旧クライアントでも開ける */
export const META_BUDGET_COLUMNS = ['budget_usd', 'budget_updated_by', 'budget_updated_at'] as const;

/**
 * 各タブのヘッダー行（列名）定義。スプレッドシート初期化時にここから書き込む。
 * StudyData は固定列のみ（値列は buildStudyDataHeader で動的生成）。
 */
export const SHEET_HEADERS: Record<SheetTabName, readonly string[]> = {
  SchemaOutcomes: ['schema_version', 'outcome_index', 'outcome_id', 'outcome_label', 'description', 'typical_timepoints', 'added_via', 'note', 'aliases'],
  AcceptanceCriteria: [
    // 保存済みの版を読むため保存名は維持する。表示名は偽陽性 / 偽陰性 / 誤分類。
    'version', 'confirmed_at', 'confirmed_by', 'comparator', 'entity_levels', 'min_accuracy',
    'max_fabrication_rate', 'max_omission_rate', 'max_wrong_value_rate', 'min_compared_cells', 'pilot_runs_before', 'note',
  ],
  Meta: [
    'project_id',
    'project_title',
    'spreadsheet_id',
    'drive_folder_id',
    'schema_version',
    'created_at',
    'created_by',
  ],
  Protocol: [
    'version',
    'framework_type',
    'research_question',
    'inclusion_criteria',
    'exclusion_criteria',
    'study_design',
    'block_count',
    'combination_expression',
    'source_type',
    'source_filename',
    'raw_text_ref',
    'raw_text_preview',
    'raw_text_inline',
    'created_at',
    'created_by',
  ],
  Studies: [
    'study_id',
    'study_label',
    'registration_id',
    'created_at',
    'created_by',
    'note',
    // 旧プロジェクトでは欠落を許容する末尾の任意列
    'review_set',
  ],
  Documents: [
    'document_id',
    'study_id',
    'document_role',
    'drive_file_id',
    'source_file_id',
    'filename',
    'pmid',
    'doi',
    'text_ref',
    'text_status',
    'page_count',
    'char_count',
    'imported_at',
    'imported_by',
    'note',
    // 文献除外機能（issue #181）。既存プロジェクトはこの 4 列を持たないため、末尾に追加し
    // 読み書き側で後方互換を取る（evidenceRepository の bbox 列と同じ方式。
    // documentRepository.ts の ensureDocumentExclusionColumns / fetchDocuments 参照）
    'excluded',
    'exclusion_reason',
    'exclusion_note',
    'excluded_at',
  ],
  SchemaVersions: [
    'schema_version',
    'parent_version',
    'protocol_version',
    'created_by_type',
    'created_at',
    'created_by',
    'note',
    // 既存プロジェクトはこの列を持たないため末尾に追加し、読み書き側で後方互換を取る
    'outcomes_per_request',
  ],
  SchemaFields: [
    'schema_version',
    'field_id',
    'field_index',
    'section',
    'field_name',
    'field_label',
    'entity_level',
    'data_type',
    'unit',
    'allowed_values',
    'required',
    'extraction_instruction',
    'example',
    'ai_generated',
    'note',
    'max_quotes',
    'multi_select',
    'exclusive_values',
    'free_text_values',
    'allow_derivation',
    // 数値の整合性チェックの役割。旧版の列なし・空欄は未設定。
    'consistency_role',
  ],
  ExtractionRuns: [
    'run_id',
    'run_type',
    'schema_version',
    'study_ids',
    'provider',
    'requested_model',
    'model_version',
    'input_mode',
    'status',
    'started_at',
    'finished_at',
    'tokens_in',
    'tokens_out',
    'cost_estimate',
    // run 単位のフィールド選択（issue #80）。カンマ区切り、空 = 全項目（後方互換規約）。
    // 既存プロジェクトはこの列を持たないため、末尾に追加し読み書き側で後方互換を取る
    // （evidenceRepository の bbox 列と同じ方式。runRepository.ts の
    // ensureRunOptionalColumns / readRunRows 参照）
    'field_ids',
    // run 単位の警告（issue #106: arm completeness チェック）。RunWarning[] の JSON、
    // 空 = 警告なし。field_ids と同じ後方互換方式（末尾追加・読み書き側で許容）
    'warnings',
    'executed_by',
    'temperature',
    'reasoning_effort',
    'prompt_version',
    'extension_version',
  ],
  StudyData: STUDY_DATA_FIXED_HEADERS,
  ResultsData: [
    'result_id',
    'study_id',
    'field_id',
    'annotator',
    'annotator_type',
    'schema_version',
    'entity_key',
    'run_id',
    'value',
    'not_reported',
    'updated_at',
  ],
  ArmStructures: [
    'study_id',
    'version',
    'arm_key',
    'arm_name',
    'annotator',
    'annotator_type',
    'confirmed_at',
    'note',
  ],
  Evidence: [
    'evidence_id',
    'run_id',
    'study_id',
    'field_id',
    'document_id',
    'entity_key',
    'value',
    'not_reported',
    'quote',
    'page',
    'confidence',
    'anchor_status',
    // pdf_native（画像入力）の box_2d 由来（handoff-scanned-pdf-native-highlight.md §7.4 PR3）。
    // 既存プロジェクトはこの 5 列を持たないため、末尾に追加し読み書き側で後方互換を取る
    'bbox_page',
    'bbox_ymin',
    'bbox_xmin',
    'bbox_ymax',
    'bbox_xmax',
    // relocate-quote skill（issue #94）で再特定した行の出所（元 evidence_id）。既存プロジェクトは
    // この列を持たないため、bbox 列と同じ後方互換パターン（末尾追加・読み書き側で許容）を取る
    'relocated_from',
    'quote_theme',
    'quote_seq',
    'section',
    'source_log_id',
    'source_model',
    'source_prompt_version',
    'derivation',
  ],
  Decisions: [
    'decided_at',
    'decided_by',
    'study_id',
    'field_id',
    'entity_key',
    'annotator',
    'annotator_type',
    'schema_version',
    'action',
    'value',
    'note',
    'seen_evidence_ids',
    'seen_ai_value',
    'consensus_source',
    'adopted_ai_accept',
    'app_version',
  ],
  LLMApiLog: [
    'log_id',
    'timestamp',
    'provider',
    'model',
    'purpose',
    'prompt_ref',
    'response_ref',
    'prompt_summary',
    'tokens_in',
    'tokens_out',
    'latency_ms',
    'cost_estimate_usd',
    'error',
    // 後付け列（プロンプトキャッシュのヒット計測）。既存プロジェクトのシートには
    // この列が無いが、追記型のタブなので新しい行にだけ値が入る（旧行は空 = 不明）
    'cached_tokens_in',
    // 後付け列（実行・study の文脈と使用量の内訳）。旧行は空 = 不明
    'run_id',
    'study_id',
    'section',
    'prompt_version',
    'thoughts_tokens_out',
    'response_model',
    'sent_settings',
  ],
  ExportLog: [
    'export_id',
    'format',
    'schema_version',
    'study_count',
    'file_ref',
    'exported_at',
    'exported_by',
    'is_draft',
  ],
  Reviewers: ['email', 'role', 'review_mode', 'assigned_by', 'assigned_at'],
  ReviewSets: ['set_id', 'reviewer_emails', 'seed', 'updated_by', 'updated_at', 'study_ids'],
  QuoteSets: [
    'set_id', 'saved_at', 'saved_by', 'annotator', 'annotator_type',
    'study_id', 'field_id', 'entity_key', 'schema_version', 'kind', 'seq',
    'quote_id', 'source', 'evidence_id', 'origin_annotator', 'document_id',
    'quote', 'page', 'section', 'theme', 'anchor_status', 'base_run_id',
  ],
  // Google API 失敗の診断ログ（issue #249）。詳細は domain/apiErrorLog.ts / lib/diagnostics/apiErrorLog.ts
  ApiErrorLog: [
    'log_id',
    'occurred_at',
    'logged_by',
    'context',
    'api',
    'http_status',
    'message',
    'study_id',
    'document_id',
    'retry_count',
    'app_version',
  ],
};

/**
 * StudyData の実ヘッダー行を生成する（固定列 + study レベル項目の field_name 列）。
 * 固定列との衝突・field_name の重複はスキーマ不整合としてエラーにする
 */
export function buildStudyDataHeader(fieldNames: readonly string[]): string[] {
  const seen = new Set<string>(STUDY_DATA_FIXED_HEADERS);
  const header: string[] = [...STUDY_DATA_FIXED_HEADERS];
  for (const name of fieldNames) {
    if (seen.has(name)) {
      throw new Error(`StudyData の列名が重複しています: "${name}"`);
    }
    seen.add(name);
    header.push(name);
  }
  return header;
}
