import { createQuoteAddBar, quoteAddReason as sharedQuoteAddReason, updateQuoteAddBar } from './quoteAddBar';
// 検証パネル（S8 の 2 ペイン UI 基盤。S6 パイロットへ埋め込み、S8 単独画面でも再利用する）。
// - 左ペイン: pdfViewer（根拠ハイライト + クリックで対応項目へフォーカス）
// - 右ペイン: verificationForm（判定チップ / 判定操作 / anchor failed フォールバック）
// - 判定はパネル内へ楽観反映し、永続化は onDecision コールバック（サービス層）へ委譲する
// - キーボードショートカット（ui-flow.md §7）はパネルが DOM に接続されている間だけ反応し、
//   入力フィールドにフォーカスがある間は発火しない（判定誤爆の防止。ui-states.md §4）
//
// ストア再描画（route render）とライフサイクルの整合は renderCachedVerificationPanel が取る:
// 同じ VerificationData 参照なら同一インスタンス（DOM / PDF canvas / 判定の楽観状態）を返し、
// データが差し替わったときだけ作り直す
import { createPilotOutcomeAdd } from './pilotOutcomeAdd';
import type { SchemaOutcomeEditorRow } from '../../features/schema/types';
import { outcomeListCandidates } from '../../features/schema/outcomeListContext';
import { renderOutcomeCandidates, renderOutcomeSchemaNotice } from './outcomeListNotice';
import { activeConsultFlags } from '../../features/verification/consultFlags';
import { isConsultHintSeen, markConsultHintSeen } from '../../lib/storage/consultHintStore';
import type { CellQuote, QuoteSetRow } from '../../domain/quoteSet';
import { isMultiSelectField } from '../../domain/multiSelect';
import { anchorQuote } from '../../features/anchoring/anchorQuote';
import { normalizeText } from '../../features/anchoring/normalizeText';
import { foldQuoteSets, quoteSetKeyOf, resolveCellQuotes, removeCellQuote, setCellQuoteTheme, buildQuoteSetRows, buildQuoteSetResetRow } from '../../features/verification/cellQuotes';
import { generateUuid } from '../../utils/uuid';
import type { QuoteEditState } from './verificationCellCard';
import { NOT_REPORTED_TOKEN } from '../../domain/annotation';
import type { ConfirmedArmStructure } from '../../domain/armStructure';
import type { Decision, DecisionAction } from '../../domain/decision';
import type { Evidence } from '../../domain/evidence';
import type { EntityLevel } from '../../domain/schemaField';
import type { TextLayerPage } from '../../domain/textLayer';
import {
  draftArms,
  isArmDependentLevel,
  needsArmConfirmation,
  type DraftArm,
} from '../../features/verification/armDraft';
import type { AnchoredCitation } from '../../features/verification/askPaper';
import {
  availableTabs,
  buildTabModel,
  entityInstances,
  entityKeyLabel,
  splitDecidedCells,
  type TabModel,
  type VerificationCell,
} from '../../features/verification/cells';
import {
  cellKeyOf,
  deriveCellStates,
  undoRevertValue,
  type CellState,
} from '../../features/verification/cellState';
import {
  collectConsistencyCoverage,
  collectConsistencyWarnings,
  hasConsistencyTargetFields,
} from '../../features/verification/consistencyChecks';
import { bundleEvidence, quoteKeyOf, cellKeyFromQuoteKey } from '../../features/verification/evidenceBundles';
import { derivedCellView, isCalculatedCell } from '../../features/verification/derivedCell';
import { seenEvidenceOf } from '../../features/verification/seenEvidence';
import { collectRobAlgorithmInfo } from '../../features/verification/robAlgorithm';
import {
  UNANCHORED_ACCEPT_NOTE_MARKER,
  DERIVATION_WARNING_ACCEPT_NOTE_MARKER,
  calculatedAcceptReason,
  unanchoredReasonOf,
  type AnchorCheckQuote,
  type UnanchoredReason,
} from '../../features/verification/unanchoredAccept';
import {
  buildFocusUnits,
  nextPendingCellInUnit,
  nextPendingUnit,
  unitOfCell,
  unitProgress,
  type FocusUnit,
} from '../../features/verification/focusUnits';
import {
  buildDocumentHighlights,
  buildStudyTextMatches,
  type EvidenceHighlight,
  type EvidenceTextMatch,
  type HighlightOccurrence,
} from '../../features/verification/highlights';
import {
  buildOutcomeDeclarationDecisions,
  buildRobEstimateDeclarationDecisions,
  robEstimateEntityKeyOf,
} from '../../features/verification/instanceDeclarations';
import {
  isMermaidPreviewField,
  parseMermaid,
} from '../../features/verification/mermaidPreview';
import { robDomainOptions } from '../../features/verification/robEstimateFields';
import { verificationProgress, type VerificationProgress } from '../../features/verification/progress';
import { findQuoteContext } from '../../features/verification/textContext';
import type {
  LoadedPdfView,
  VerificationData,
  VerificationDocumentView,
} from '../../features/verification/types';
import type { VerifyLayoutMode, VerifyPaneLayout } from '../../lib/storage/settingsStore';
import type { renderPdfPageToCanvas } from '../../lib/pdf/renderPage';
import { getUiLanguage, t, type UiLanguage } from '../../lib/i18n';
import { nowIso8601 } from '../../utils/iso8601';
import { nextOutcomeId, parseEntityKey } from '../../utils/entityKey';
import { documentRoleLabel } from '../ui/documentRoleLabel';
import { buildAskPaperHighlight } from '../ui/askPaperHighlight';
import { el } from '../ui/dom';
import { createPdfViewer, type PdfViewerHandle, type ViewerHighlight } from '../ui/pdfViewer';
import { createTextViewer, type TextViewerSnippet } from '../ui/textViewer';
import type { RelocateQuoteOutcome } from '../services/relocateQuoteService';
import type { VerificationFocusCardModel } from './verificationFocusCard';
import {
  renderVerificationForm,
  type CellHighlightInfo,
  type RobEstimateAddModel,
  type VerificationFormHandlers,
  type VerificationFormModel,
} from './verificationForm';

export type { RelocateQuoteOutcome } from '../services/relocateQuoteService';

export interface VerificationPanelOptions {
  /** パイロット埋め込みではスキーマ編集の案内を保留する。 */
  pilot?: boolean;
  /** 一覧モードのパイロットで表のデザインに追加する。 */
  onOutcomeAdd?: (row: SchemaOutcomeEditorRow) => Promise<void>;
  /** パネル内の最新進捗を画面上部の完了案内へ渡す。 */
  onProgressChange?: (progress: VerificationProgress) => void;
  data: VerificationData;
  /** 引用一覧の保存。未注入なら編集操作を出さない。 */
  onQuoteSetSave?: (rows: readonly QuoteSetRow[]) => Promise<void>;
  /** 判定 1 操作ごとに呼ばれる（永続化 + オフラインキュー退避はサービス層の責務） */
  onDecision: (decision: Decision) => void;
  /** 群構成の確定・改訂ごとに呼ばれる（ArmStructures への追記はサービス層の責務） */
  onArmConfirm?: (arms: readonly DraftArm[]) => void;
  /** AI が作らなかった entity インスタンスの宣言（Decisions 追記）はサービス層の責務 */
  onInstanceDeclare?: (decisions: readonly Decision[]) => void;
  /**
   * URL クエリ ?entity= のセル単位ディープリンク（ui-flow.md §3。S9 ダッシュボードのセルクリック）。
   * renderCachedVerificationPanel が値の変化を検知して focusEntity を呼ぶ
   */
  focusEntityKey?: string | null;
  /**
   * レイアウトモードの初期表示（issue #38。未指定は 'focus'）。読込はサービス層が
   * 検証データ束の読込時に settingsStore から行う（S6 / S8 で設定を共有）
   */
  layoutMode?: VerifyLayoutMode;
  /** トグル操作（`#verify-layout-toggle`）のたびに呼ばれる。永続化はサービス層の責務 */
  onLayoutModeChange?: (mode: VerifyLayoutMode) => void;
  /**
   * 2 ペインのサイズ調整の初期表示（issue #193。未指定は両方 null = 既定の見た目）。
   * layoutMode と同じく読込はサービス層が検証データ束の読込時に settingsStore から行う
   * （S6 / S8 で設定を共有する）
   */
  paneLayout?: VerifyPaneLayout;
  /**
   * スプリッタのドラッグ終了時（pointerup）・ダブルクリックリセット時に 1 回だけ呼ばれる
   * （ドラッグ中の毎フレーム呼び出しはしない。永続化はサービス層の責務）
   */
  onPaneLayoutChange?: (layout: VerifyPaneLayout) => void;
  /**
   * 「AI で再特定」ボタン（anchor failed のフォールバック。issue #94）。他のコールバックと違い
   * 結果を Promise で返す必要がある（実行中スピナー・成功時のハイライト即時反映・not_found の
   * 案内メッセージをパネル自身が local overlay として持つため。judgment/群構成と同じ「サービス層は
   * 永続化のみ・パネルが楽観反映を持つ」思想は保ちつつ、この操作だけは結果を待つ必要があるための
   * 意図的な例外）。未注入（S12 裁定等の他画面）ではボタン自体を出さない
   */
  onRelocateQuote?: (evidence: Evidence) => Promise<RelocateQuoteOutcome>;
  now?: () => string;
  /** テスト差し替え用（pdfViewer へ渡す） */
  renderPage?: typeof renderPdfPageToCanvas;
  /**
   * 保存の競合検出中（issue #64 のバナー表示中。issue #248）はフォームペインを
   * 読み取り専用にする（未指定 = false）。PDF ペイン（ズーム・文書切替・スクロール）は
   * 読むために必要なため対象外。renderCachedVerificationPanel がキャッシュ再利用時にも
   * 毎回 setReadOnly を呼び直して同期する
   */
  readOnly?: boolean;
  /**
   * 「要相談」の初回案内を閉じた記録の読み書き（issue #425。テスト差し替え用）。
   * 未指定は chrome.storage.local（consultHintStore）を data.annotator で引く
   */
  consultHint?: { isSeen(): Promise<boolean>; markSeen(): Promise<void> };
}

export interface VerificationPanelHandle {
  setProgressListener(listener: VerificationPanelOptions['onProgressChange']): void;
  root: HTMLElement;
  showCitationHighlight(citation: AnchoredCitation): void;
  /** 指定 entity のタブへ切替え、先頭セルへスクロール・フォーカスする（?entity= ディープリンク） */
  focusEntity(entityKey: string): void;
  /**
   * パネル全体（PDF ペインのツールバー＝ズームコントロール含む）とフォーカス中セルを
   * 可視域へスクロールする（新規パネルの初期表示用。issue #51）
   */
  scrollFocusedIntoView(): void;
  /**
   * ペインサイズ調整の aria-value* / basis を実測へ同期する（issue #193 レビュー指摘 P2）。
   * `createVerificationPanel` 内の初回 `applyPaneLayout()` はパネルがまだ document に未接続の
   * 時点で走るため、`getBoundingClientRect()` が 0 を返して実寸とずれた値が入る。また detach 中に
   * window resize が起きた場合も同様にゼロ寸法で測ってしまう。呼び出し側
   * （`renderCachedVerificationPanel`）が `scrollFocusedIntoView()` と同じ「接続後の microtask」
   * タイミングで、**新規生成時とキャッシュ再利用時の両方で**呼び直す
   */
  syncPaneLayoutMeasurements(): void;
  /**
   * フォームペインの読み取り専用状態を切替える（issue #248）。フォームペイン
   * （`.verify__pane--form`）配下の button / input / select / textarea をまとめて
   * disabled にし、ルートへ修飾クラス（`verify__pane--readonly`）を付ける。
   * PDF ペインは対象外。refreshForm でフォーム内容を作り直すたびにも直近の状態を
   * 再適用する（renderVerificationForm が返す新しい DOM は disabled 属性を持たないため）
   */
  setReadOnly(readOnly: boolean): void;
  dispose(): void;
}

/** cells 中の startIndex 以降で最初の未判定セル。末尾まで無ければ先頭へ回り込む。全て判定済みなら null */
function nextUndecidedKey(cells: readonly VerificationCell[], startIndex: number): string | null {
  for (let offset = 0; offset < cells.length; offset++) {
    const cell = cells[(startIndex + offset) % cells.length] as VerificationCell;
    if (cell.state.status === 'unverified') {
      return cell.cellKey;
    }
  }
  return null;
}

/** 初期・タブ切替時のフォーカス先。最初の未判定セル → 無ければ先頭セル → それも無ければ null */
function initialFocusKey(cells: readonly VerificationCell[]): string | null {
  return nextUndecidedKey(cells, 0) ?? cells[0]?.cellKey ?? null;
}

/**
 * ユニット内の最初のセル（null をスキップした先頭）。ユニットが空なら null（実データでは
 * 起こらない防御パス）。export はテスト専用（locateCellInUnit と同じ理由）
 */
export function firstCellKeyOfUnit(unit: FocusUnit): string | null {
  for (const row of unit.rows) {
    for (const cell of row.cells) {
      if (cell !== null) {
        return cell.cellKey;
      }
    }
  }
  return null;
}

/**
 * フォーカスモードの初期 / タブ切替時のフォーカス先: 未判定セルを含む最初のユニットの
 * 最初の未判定セル → 全て判定済みなら先頭ユニットの先頭セル → ユニットが無ければ null
 */
function initialFocusKeyForUnits(units: readonly FocusUnit[]): string | null {
  const unit = nextPendingUnit(units, null) ?? units[0] ?? null;
  if (unit === null) {
    return null;
  }
  return nextPendingCellInUnit(unit, null) ?? firstCellKeyOfUnit(unit);
}

/**
 * ユニット内でのセル位置（行 / 列インデックス）。見つからなければ null。
 * export はテスト専用（null セルを含むユニットは buildFocusUnits の防御パスでしか
 * 生成されず実データでは再現できないため、focusUnits.test.ts と同様に手組みの
 * FocusUnit を使って直接検証する）
 */
export function locateCellInUnit(unit: FocusUnit, cellKey: string): { row: number; col: number } | null {
  for (let row = 0; row < unit.rows.length; row++) {
    const cells = (unit.rows[row] as FocusUnit['rows'][number]).cells;
    for (let col = 0; col < cells.length; col++) {
      if (cells[col]?.cellKey === cellKey) {
        return { row, col };
      }
    }
  }
  return null;
}

/**
 * from の位置から axis 方向へ delta 分だけ移動し、null セルはスキップする（行 / 列とも同様に扱う。
 * ui-flow.md §7）。範囲外に出たら null（呼び出し側は現在位置に留まる = 「端で停止」）。
 * export はテスト専用（locateCellInUnit と同じ理由）
 */
export function stepUnitPosition(
  unit: FocusUnit,
  from: { row: number; col: number },
  axis: 'row' | 'col',
  delta: number,
): string | null {
  let row = from.row;
  let col = from.col;
  for (;;) {
    row += axis === 'row' ? delta : 0;
    col += axis === 'col' ? delta : 0;
    const rowCells = unit.rows[row]?.cells;
    if (row < 0 || row >= unit.rows.length || rowCells === undefined || col < 0 || col >= rowCells.length) {
      return null;
    }
    const cell = rowCells[col] ?? null;
    if (cell !== null) {
      return cell.cellKey;
    }
  }
}

// --- ペインサイズ調整（issue #193）の定数 -----------------------------------
// ui-flow.md §8: PDF ペイン最小 600px / 判定項目枠最小 360px（app.css の min-width と揃える）
const PDF_PANE_MIN_WIDTH = 600;
const FORM_PANE_MIN_WIDTH = 360;
/** ダブルクリックでの既定比率リセット先（既定 CSS の flex-basis 比 600:480 相当） */
const DEFAULT_PDF_PANE_RATIO = PDF_PANE_MIN_WIDTH / (PDF_PANE_MIN_WIDTH + 480);
/** 右ペイン高さの実用下限（settingsStore の MIN_FORM_PANE_HEIGHT と同値） */
const FORM_PANE_MIN_HEIGHT = 240;
/**
 * 右ペイン高さの絶対上限（settingsStore の MAX_FORM_PANE_HEIGHT と同値）。実効上限は
 * ビューポート基準の値との小さい方（`formHeightBounds()`）。settingsStore 側も同値でクランプする
 * ため、ここで揃えておかないと「DOM は 4200px・保存値は 4000px」の食い違いが起こり得る
 */
const FORM_PANE_MAX_HEIGHT = 4000;
/** 矢印キー 1 回あたりの調整量（比率は 2%、高さは 24px） */
const RATIO_KEYBOARD_STEP = 0.02;
const HEIGHT_KEYBOARD_STEP = 24;
/**
 * 左右スプリッタ自身の幅（app.css の `.verify__splitter--vertical { flex: 0 0 12px }` と同値）。
 * 実測できない（未接続 DOM 等）ときのフォールバックにのみ使う。比率の座標系は
 * 「panesEl 幅 − スプリッタ幅」であり、スプリッタ自身の幅を含めると flex-basis の合計が
 * panesEl の幅を超えて両ペインが shrink する（issue #193 レビュー指摘 R2）
 */
const WIDTH_SPLITTER_FALLBACK_PX = 12;

export function createVerificationPanel(
  options: VerificationPanelOptions,
): VerificationPanelHandle {
  const { data } = options;
  let progressListener = options.onProgressChange;
  const now = options.now ?? nowIso8601;
  const needsOutcomeMigration = options.pilot && data.outcomeList == null
    && (data.outcomeMigrationRequired || [...data.evidence, ...data.decisions].some((row) => parseEntityKey(row.entityKey)?.level === 'outcome_result'));
  const outcomeAdd = options.pilot && data.canEditSchema && data.outcomeList != null && options.onOutcomeAdd
    ? createPilotOutcomeAdd(data.outcomeList, options.onOutcomeAdd) : null;
  // 独立入力モード（独立二重レビュー機能。design §5.2）: data.annotatorType から導出する
  // （panelMode は annotatorType の派生であり、パネル外から直接指定はしない）。
  // AI の引用・ハイライト・値・accept/reject 操作を一切描画しない
  const panelMode: 'review' | 'independent' =
    data.annotatorType === 'human_independent' ? 'independent' : 'review';
  // relocate-quote（issue #94）: options.onRelocateQuote が注入されているときだけボタンを出す
  // 人が追加した引用は再特定の対象にしない
  const canRelocateQuote = options.onRelocateQuote !== undefined;

  // --- パネル内状態 -------------------------------------------------------
  // 判定は自分の annotator 行への操作だけを畳み込む（他 annotator の判定は状態に影響しない）
  const ownDecisions: Decision[] = data.decisions.filter(
    (decision) => decision.annotator === data.annotator,
  );
  // relocate-quote（issue #94）で追記された Evidence（cellKey は失敗した元行と同じ）。
  // VerificationData が保持する元の evidence（下記 baseEvidence）は判定・群構成と同じく
  // パネル生存中は不変のスナップショットとして扱うため、ownDecisions と同じ
  // 「ローカルへ積んで後勝ちで重ねる」流儀で別配列に持つ
  // （bundleEvidence は配列の後ろほど新しいとみなす後勝ち畳み込みのため、
  // 元の evidence 配列の後ろへ連結するだけで対応する cellKey の元行を自動的に上書きできる）
  const relocatedEvidence: Evidence[] = [];
  const canEditQuotes = options.onQuoteSetSave !== undefined;
  let ownQuoteSets = canEditQuotes ? [...data.quoteSetRows] : [];
  const quoteEdit = new Map<string, QuoteEditState>();
  const quoteSaving = new Set<string>();
  const quoteErrors = new Map<string, string>();
  /** relocate-quote の実行状態（issue #94）。cellKey → 'running' / 'not_found' */
  const relocateStatus = new Map<string, 'running' | 'not_found'>();
  /**
   * flow 図（mermaid）の編集保存に伴う構文チェック警告（issue #109）。cellKey → 理由。
   * 保存はブロックしない（部分的なドラフトも保存できる）ため、判定自体は commit へ
   * そのまま流し、チェック結果だけを後から警告として重ねる
   */
  const mermaidWarnings = new Map<string, string>();
  /** VerificationData が保持する元の evidence 配列（パネル生存中は不変） */
  const baseEvidence: readonly Evidence[] = data.evidence;
  /** 元の evidence 配列 + relocatedEvidence（後勝ち畳み込み用に後ろへ連結）。呼び出しのたびに評価する */
  const currentEvidence = (): readonly Evidence[] =>
    relocatedEvidence.length === 0 ? baseEvidence : [...baseEvidence, ...relocatedEvidence];
  // テキストのみで再特定した出現位置（rects なし。study 全文書ぶんを一度だけ計算し、
  // PDF のロード状態に関係なく matchCount / ページ表示に使う。issue #28 案3）。
  // 表示用の配列・検索 Map とともに保持し、再特定と引用編集の反映時に作り直す
  let visibleEvidence: Evidence[] = [];
  let evidenceByKey = new Map<string, Evidence>();
  const evidenceByCell = new Map<string, Evidence>();
  const evidenceForKey = (key: string): Evidence | undefined =>
    evidenceByKey.get(key);
  const resolvedQuoteKey = (key: string): string => {
    const evidence = evidenceForKey(key);
    return evidence === undefined ? key : quoteKeyOf(evidence);
  };
  let selectedQuoteKey: string | null = null;
  let textMatches: EvidenceTextMatch[] = [];
  let textMatchByCell = new Map<string, EvidenceTextMatch>();
  function recomputeEvidence(): void {
    const bundles = bundleEvidence(panelMode === 'independent' ? [] : currentEvidence());
    quoteEdit.clear();
    const snapshots = foldQuoteSets(ownQuoteSets);
    const evidenceById = new Map([...(data.quoteEvidence ?? data.evidence), ...relocatedEvidence]
      .map((row) => [row.evidenceId, row]));
    visibleEvidence = [];
    const cellKeys = new Set(bundles.keys());
    for (const snapshotKey of snapshots.keys()) {
      const [, fieldId, entityKey] = JSON.parse(snapshotKey) as string[];
      cellKeys.add(cellKeyOf(fieldId!, entityKey!));
    }
    for (const key of quoteErrors.keys()) cellKeys.add(key);
    for (const key of cellKeys) {
      const bundle = bundles.get(key) ?? null;
      const [fieldId, entityKey] = JSON.parse(key) as [string, string];
      const original = bundle === null ? [] : bundle.quotes.length > 0 ? bundle.quotes : [bundle.evidence];
      if (!canEditQuotes) {
        visibleEvidence.push(...original);
        continue;
      }
      const resolved = resolveCellQuotes(bundle, snapshots.get(quoteSetKeyOf({
        studyId: data.study.studyId, fieldId, entityKey,
        annotator: data.annotator, annotatorType: data.annotatorType,
      })) ?? null, evidenceById);
      if (panelMode === 'independent') {
        resolved.quotes = resolved.quotes.filter((quote) => quote.source === 'human');
      }
      const evidence = resolved.edited ? resolved.quotes.map((quote, index): Evidence => ({
        ...quote, evidenceId: quote.evidenceId ?? quote.quoteId,
        runId: resolved.baseRunId ?? '', value: null, notReported: false, relocatedFrom: null,
        documentId: quote.documentId ?? '', quoteTheme: quote.theme, quoteSeq: index + 1,
      })) : original;
      if (resolved.edited || resolved.quotes.length > 0 || quoteErrors.has(key)) quoteEdit.set(key, {
        ...resolved, evidence, saving: quoteSaving.has(key), error: quoteErrors.get(key) ?? null,
      });
      visibleEvidence.push(...evidence);
    }
    for (const [key, bundle] of bundles) {
      evidenceByCell.set(key, bundle.evidence);
    }
    for (const evidence of panelMode === 'independent' ? [] : relocatedEvidence) {
      evidenceByCell.set(cellKeyOf(evidence.fieldId, evidence.entityKey), evidence);
    }
    evidenceByKey = new Map(visibleEvidence.map((item) => [quoteKeyOf(item), item]));
    for (const [key, evidence] of evidenceByCell) {
      evidenceByKey.set(key, evidence);
    }
    for (const [key, edited] of quoteEdit) {
      if (!edited.edited) continue;
      evidenceByKey.delete(key);
      if (edited.evidence.length > 0) evidenceByKey.set(key, edited.evidence[0]!);
    }
    textMatches = buildStudyTextMatches(data.documents, visibleEvidence);
    textMatchByCell = new Map(textMatches.map((m) => [m.quoteKey, m]));
  }
  recomputeEvidence();
  const fieldLabelById = new Map(data.fields.map((field) => [field.fieldId, field.fieldLabel]));
  /** 複数一致の表示中出現（quoteKey → occurrences の index）。未設定は selectedIndex */
  const matchSelection = new Map<string, number>();

  // --- 群構成（arm 確定ゲート。requirements.md §4.2 / ui-states.md §3） -----
  // 確定は判定と同じく楽観反映し、永続化は onArmConfirm へ委譲する
  const armRequired = needsArmConfirmation(data.fields);
  let armStructure: ConfirmedArmStructure | null = data.armStructure;
  let armEditing = armRequired && armStructure === null;
  let armRows: DraftArm[] =
    armStructure !== null
      ? armStructure.arms.map((arm) => ({ ...arm }))
      : draftArms(data.fields, currentEvidence());
  let armError: string | null = null;
  const armLocked = (): boolean => armRequired && armStructure === null;
  // ロックは群構成に依存するタブだけ（study / rob_domain は arm 未確定でも検証できる）
  const tabLocked = (tab: EntityLevel): boolean => armLocked() && isArmDependentLevel(tab);

  const tabs = availableTabs(data.fields);
  let activeTab: EntityLevel = tabs.find((tab) => !tabLocked(tab)) ?? tabs[0] ?? 'study';
  // --- レイアウトモード（フォーカス / リスト。issue #38） ------------------
  // 既定はフォーカス。初期値はサービス層が settingsStore から読んで options 経由で渡す
  let layoutMode: VerifyLayoutMode = options.layoutMode ?? 'focus';
  // --- ペインサイズ調整（issue #193） ---------------------------------------
  // ドラッグ中は自分の DOM の inline style（CSS カスタムプロパティ）だけを直接書き換え、
  // 永続化コールバック（onPaneLayoutChange）はドラッグ終了時 / キーボード操作 /
  // ダブルクリックリセットの確定時に 1 回だけ呼ぶ（store 更新は route 全体の再描画を
  // 引き起こすため、頻度を上げるとちらつく。ファイル冒頭コメント参照）
  let paneLayout: VerifyPaneLayout = {
    formPaneHeight: options.paneLayout?.formPaneHeight ?? null,
    pdfPaneRatio: options.paneLayout?.pdfPaneRatio ?? null,
  };
  let focusedCellKey: string | null = null;
  let editing: { cellKey: string; action: 'edit' | 'reject' } | null = null;
  // 照合できなかった引用のセルの 1 回目の accept で出す警告（issue #381）。もう一度 accept すると
  // 確定する。別のセルへ移る・他の判定・タブ切替で消す（quoteEdit などと同じくパネルのローカル状態）
  let unanchoredWarning: { cellKey: string; reason: UnanchoredReason } | null = null;
  let outcomeKeyDraft = nextOutcomeId(
    entityInstances('outcome_result', currentEvidence(), ownDecisions, { armStructure, outcomeList: data.outcomeList }),
  );
  let outcomeTimeDraft = '';
  let outcomeError: string | null = null;
  // estimate 別 RoB 評価の宣言フォーム（issue #109）。draft 空文字 = 先頭候補を選択中
  let robEstKeyDraft = '';
  let robEstDomainDraft = '';
  let robEstError: string | null = null;
  // 判定済みブロック（ui-states.md §3）: 直近判定の 1 件だけ元の位置へ残し、
  // それ以外の判定済みセルは下部ブロックへ送る。展開中セルは通常カードで描画する
  let recentDecidedKey: string | null = null;
  // 「要相談」の初回案内（issue #425）。consultHintSeen は記録の読込前 null。
  // 初めて値を確定したら consultHintVisible を立て、閉じるまで直近判定セルのトグルの横に出す
  const consultHintStore = options.consultHint ?? {
    isSeen: () => isConsultHintSeen(data.annotator),
    markSeen: () => markConsultHintSeen(data.annotator),
  };
  // 要相談のメモ欄の書きかけ（cellKey → 入力中の文字）。保存・印の付け外しで消す
  const consultNoteDrafts = new Map<string, string>();
  let consultHintSeen: boolean | null = null;
  let consultHintVisible = false;
  consultHintStore.isSeen().then(
    (seen) => { consultHintSeen = seen; },
    // 読めないときは出さない側に倒す（案内は補助のため、出し損ねても操作には影響しない）
    () => { consultHintSeen = true; },
  );
  function hideConsultHint(): void {
    if (consultHintSeen === true && !consultHintVisible) return;
    consultHintSeen = true;
    consultHintVisible = false;
    // 記録の失敗は無視する（次回また出るだけ）
    consultHintStore.markSeen().catch(() => undefined);
  }
  /** 現在の初回案内の対象セル（直近判定セル）。出していなければ null */
  function consultHintCellKey(): string | null {
    return consultHintVisible ? recentDecidedKey : null;
  }
  let expandedDecidedKey: string | null = null;

  const currentTabModel = (): TabModel =>
    buildTabModel(activeTab, data.fields, currentEvidence(), ownDecisions, { armStructure, outcomeList: data.outcomeList });

  /**
   * 「estimate 別の評価を追加」フォーム（issue #109・ui-states.md #/verify）の表示素材。
   * rob タブで、outcome_result インスタンスとテンプレート由来ドメインが 1 件以上あるときだけ表示
   * （インスタンス源は Evidence / Decisions / 宣言イベント = entityInstances をそのまま流用）
   */
  function robEstimateAddModel(): RobEstimateAddModel | null {
    if (activeTab !== 'rob_domain') {
      return null;
    }
    const estimateKeys = entityInstances('outcome_result', currentEvidence(), ownDecisions, {
      armStructure,
      outcomeList: data.outcomeList,
    });
    const domains = robDomainOptions(data.fields);
    if (estimateKeys.length === 0 || domains.length === 0) {
      return null;
    }
    const domainIds = domains.map((domain) => domain.id);
    return {
      estimateOptions: estimateKeys.map((key) => ({ key, label: entityKeyLabel(key) })),
      domainOptions: domains,
      selectedEstimate: estimateKeys.includes(robEstKeyDraft)
        ? robEstKeyDraft
        : (estimateKeys[0] as string),
      selectedDomain: domainIds.includes(robEstDomainDraft)
        ? robEstDomainDraft
        : (domainIds[0] as string),
      error: robEstError,
    };
  }

  /** 現在タブの表示順のセル（未判定 + 直近判定 → 判定済みブロック）。j / k の移動順（リストモード） */
  const displayCells = (): VerificationCell[] => {
    const { activeGroups, decided } = splitDecidedCells(currentTabModel().groups, recentDecidedKey);
    return [...activeGroups.flatMap((group) => group.cells), ...decided.map((entry) => entry.cell)];
  };

  // --- フォーカスモード（issue #38）: ユニット単位のナビゲーション -------------
  /** 指定タブのユニット列を組み立てる（focusUnits.buildFocusUnits を現在の armStructure で呼ぶ） */
  const focusUnitsOf = (tab: EntityLevel): FocusUnit[] =>
    buildFocusUnits(tab, buildTabModel(tab, data.fields, currentEvidence(), ownDecisions, { armStructure, outcomeList: data.outcomeList }), {
      armStructure,
    });

  /**
   * 初期・タブ切替時のフォーカス先をレイアウトモードに応じて解決する。
   * list: 最初の未判定セル（表示順）。focus: 最初の未判定ユニットの最初の未判定セル
   */
  function computeInitialFocusKey(tab: EntityLevel): string | null {
    if (layoutMode === 'list') {
      return initialFocusKey(
        buildTabModel(tab, data.fields, currentEvidence(), ownDecisions, { armStructure, outcomeList: data.outcomeList }).cells,
      );
    }
    return initialFocusKeyForUnits(focusUnitsOf(tab));
  }

  /**
   * フォーカスモードの詳細描画素材を組み立てる（refreshForm から呼ぶ）。
   * 現在ユニットは focusedCellKey から導出する（別個のユニット状態を持たない）。
   * cells が 0 件、または解決できないときは null（呼び出し側は空メッセージのみを出す）
   */
  function buildFocusCardModel(): VerificationFocusCardModel | null {
    const tabModel = currentTabModel();
    if (tabModel.cells.length === 0) {
      return null;
    }
    // tabModel.cells が 1 件以上あれば focusedCellKey は必ず非 null（computeInitialFocusKey /
    // focusCell が activeTab と同期して設定する）で、buildFocusUnits は必ず 1 件以上のユニットを
    // 作る（各タブビルダーは model.groups と 1:1 対応するため。focusUnits.ts の各 build*Units 参照）
    const units = focusUnitsOf(activeTab);
    const unit = unitOfCell(units, focusedCellKey as string) as FocusUnit;
    const unitIndex = units.findIndex((candidate) => candidate.unitKey === unit.unitKey) + 1;
    const remainingUnits = units.filter((candidate) => {
      const progress = unitProgress(candidate);
      return progress.decided < progress.total;
    }).length;
    const recentCell =
      recentDecidedKey === null
        ? null
        : (tabModel.cells.find((cell) => cell.cellKey === recentDecidedKey) ?? null);
    return {
      unit,
      unitIndex,
      totalUnits: units.length,
      remainingUnits,
      focusedCellKey,
      editing,
      highlightInfo: highlightInfo(),
      quoteEdit,
      canSearchText: activeDocument().extractedPages.some((page) => page.text !== ''),
      recentCell,
      mode: panelMode,
      consistencyWarnings: collectConsistencyWarnings(tabModel),
      consistencyCoverage: activeTab === 'outcome_result' ? collectConsistencyCoverage(tabModel) : new Map(),
      robAlgorithmInfo: collectRobAlgorithmInfo(tabModel),
      canRelocateQuote,
      relocateStatus,
      mermaidWarnings,
      // enum 項目の許容値チップ・許容値外警告（issue #254）
      enumCandidates: data.enumCandidates,
      canEditSchema: data.canEditSchema,
      consultFlags: new Map([...activeConsultFlags(ownDecisions).values()].map((flag) => [cellKeyOf(flag.fieldId, flag.entityKey), flag])),
      consultHintCellKey: consultHintCellKey(),
      consultNoteDrafts,
      unanchoredAcceptWarning: unanchoredWarning,
    };
  }

  /**
   * フォーカスモードのユニット内移動（j/k = 行、h/l = 列）。同じ列 / 行を維持し、
   * null セルはスキップ・端で停止する（ui-flow.md §7）
   */
  function moveFocusInUnit(axis: 'row' | 'col', delta: number): void {
    if (focusedCellKey === null) {
      return;
    }
    // 呼び出し時点の focusedCellKey は必ず現在タブのユニット内に存在する（不変条件。
    // computeInitialFocusKey / focusCell が activeTab と同期して設定するため。
    // buildFocusUnits は実データでは cell を取りこぼさない ── focusUnits.ts 冒頭のコメント参照）
    const unit = unitOfCell(focusUnitsOf(activeTab), focusedCellKey) as FocusUnit;
    const position = locateCellInUnit(unit, focusedCellKey) as { row: number; col: number };
    const nextKey = stepUnitPosition(unit, position, axis, delta);
    if (nextKey !== null) {
      focusCell(nextKey, { jump: true, domFocus: true });
    }
  }

  /**
   * フォーカスモードのユニット送り（Shift+J / Shift+K）。判定状況に関係なく隣接ユニットへ移動し、
   * 着地はそのユニットの最初の未判定セル → 無ければ先頭セル。端では停止する（折り返さない）
   */
  function moveToAdjacentUnit(delta: number): void {
    const units = focusUnitsOf(activeTab);
    const currentUnit = focusedCellKey === null ? null : unitOfCell(units, focusedCellKey);
    const currentIndex =
      currentUnit === null ? -1 : units.findIndex((candidate) => candidate.unitKey === currentUnit.unitKey);
    const unit = units[currentIndex + delta];
    if (unit === undefined) {
      return;
    }
    // 実データでは全ユニットが 1 件以上の非 null セルを持つため、いずれかは必ず見つかる
    const cellKey = nextPendingCellInUnit(unit, null) ?? (firstCellKeyOfUnit(unit) as string);
    focusCell(cellKey, { jump: true, domFocus: true });
  }

  /**
   * レイアウトモードを切替える（`#verify-layout-toggle`）。フォーカス中セルはそのまま保つ
   * （両モードとも同じ cellKey 概念のため、切替で作業位置を失わせない）。
   * パネルインスタンスは作り直さず、内部の再描画だけで即時反映する。
   * 呼び出し元（renderLayoutToggle）は常に現在モードの反対を渡すため、同値ガードは持たない
   */
  function setLayoutMode(mode: VerifyLayoutMode): void {
    layoutMode = mode;
    refreshForm();
    syncViewer();
    syncTextViewer();
    options.onLayoutModeChange?.(mode);
  }

  // --- 左ペイン（PDF ビューア + 文書切替タブ。v0.10 フェーズ 3 + issue #28 案3） -----
  // study 配下の文書は role 固定順に並ぶ。ビューアは 1 つだけ作り、setDocument で切替える
  // （描画競合の連番ガードを維持）。PDF は表示中の文書だけを data.loadPdfView で遅延読込し、
  // 解決するまでは読み込み中プレースホルダを出す（表示していない文書の PDF は読まない）
  let activeDocumentId = (data.documents[0] as VerificationDocumentView).document.documentId;

  const activeDocument = (): VerificationDocumentView =>
    data.documents.find(
      (view) => view.document.documentId === activeDocumentId,
    ) as VerificationDocumentView;

  let viewer: PdfViewerHandle | null = null;
  let viewerDocId: string | null = null;
  let citationHighlight: AnchoredCitation | null = null;
  /**
   * documentId ごとの矩形ハイライト（rects 実体化済み）。対象文書の textPages がロードされた
   * 時点で不変なので、applyLoadedPdf で 1 回だけ計算してメモ化する（syncViewer は判定・
   * フォーカス移動のたびに走るため、毎回のアンカリング再計算は性能退行になる）。
   * retry による読み直しも applyLoadedPdf を通るため、そのときはキャッシュが差し替わる
   */
  const rectHighlightsByDoc = new Map<string, EvidenceHighlight[]>();
  /**
   * documentId ごとのテキスト層ページ（rects 実体化に使った textPages。applyLoadedPdf で保存する）。
   * relocate-quote（issue #94）成功時、既に表示済みの文書ならここから読み直して
   * rectHighlightsByDoc へ新しいハイライトを追加する（PDF 未読込の文書は次回ロード時に
   * currentEvidence() から自然に反映されるため、ここに無くても実害はない）
   */
  const textPagesByDoc = new Map<string, readonly TextLayerPage[]>();
  /** 現在進行中のロードを無効化するための連番（文書切替のたびに進める） */
  let docLoadSeq = 0;
  /**
   * ロード解決後に一度だけ適用するハイライトジャンプ（f キー / 項目フォーカスの最中に
   * 文書切替が発生したときの「保留ジャンプ」。適用したら null に戻す）
   */
  let pendingJumpCellKey: string | null = null;
  let pendingQuoteSearch: string | null = null;

  function renderPdfLoadingPlaceholder(): HTMLElement {
    return el('p', {
      className: 'verify__pdf-loading',
      attributes: { role: 'status', 'aria-live': 'polite' },
      text: t('verify.pdfLoading'),
    });
  }

  /**
   * 表示中文書の PDF がロード済み（viewer が当該文書を指している）ならその場でハイライトへ
   * ジャンプし、ロード中・未着手なら「保留ジャンプ」として予約する（ロード解決後に 1 回だけ適用）
   */
  function focusHighlightNowOrPending(cellKey: string): void {
    // 論文への質問パネルの引用ハイライト（ask-paper:）は Evidence に対応しないため、引用の選択として扱わない
    if (!cellKey.startsWith('ask-paper:')) {
      selectedQuoteKey = resolvedQuoteKey(cellKey);
      ensureActiveDocumentForCell(cellKey);
      cellKey = selectedQuoteKey;
    }
    if (viewer !== null && viewerDocId === activeDocumentId) {
      viewer.focusHighlight(cellKey);
    } else {
      pendingJumpCellKey = cellKey;
    }
  }

  // 文書切替タブ（2 文書以上のときだけ出す）。role バッジ + ファイル名
  const docTabButtons = new Map<string, HTMLButtonElement>();
  let docTabsBar: HTMLElement | null = null;
  if (data.documents.length > 1) {
    const buttons = data.documents.map((view) => {
      const button = el('button', {
        className: 'verify__doc-tab',
        attributes: {
          type: 'button',
          role: 'tab',
          title: view.document.filename,
        },
      }) as HTMLButtonElement;
      button.append(
        el('span', {
          className: `verify__doc-role verify__doc-role--${view.document.documentRole}`,
          text: documentRoleLabel(view.document.documentRole),
        }),
        el('span', { className: 'verify__doc-filename', text: view.document.filename }),
      );
      button.addEventListener('click', () => setActiveDocument(view.document.documentId));
      docTabButtons.set(view.document.documentId, button);
      return button;
    });
    docTabsBar = el(
      'div',
      { className: 'verify__doc-tabs', attributes: { role: 'tablist', 'aria-label': t('verify.docTabsAria') } },
      buttons,
    );
  }

  // no_text_layer バナーの 2 種類の文言（§7.4 PR4）。bbox を持つ Evidence が 1 件でもある
  // 文書は「AI 推定ハイライトを表示中」、無ければ従来どおり「ハイライト検証は使えません」
  const NO_TEXT_LAYER_BANNER_TEXT = t('verify.noTextLayerBanner');
  const NO_TEXT_LAYER_BBOX_BANNER_TEXT = t('verify.noTextLayerBboxBanner');
  // bbox を持つ Evidence の出所文書 ID 集合（バナー出し分けに使う。study 全体で 1 回だけ計算する）
  const documentsWithBbox = new Set(
    currentEvidence()
      .filter((item) => item.bbox !== null && item.bboxPage !== null)
      .map((item) => item.documentId),
  );

  const noTextBanner = el('p', {
    className: 'verify__banner',
    text: NO_TEXT_LAYER_BANNER_TEXT,
  });

  // --- 左ペイン表示切替（PDF / 抽出テキスト。issue #28 案2） --------------
  // 表・段組み・脚注は PDF でしか確認できないため置き換えではなく切替。既定は PDF
  let viewMode: 'pdf' | 'text' = 'pdf';
  const textViewer = createTextViewer();

  function activeDocumentHasText(): boolean {
    return activeDocument().extractedPages.some((page) => page.text !== '');
  }

  const pdfModeButton = el('button', {
    className: 'verify__view-toggle-btn',
    text: 'PDF',
    attributes: { type: 'button', 'aria-pressed': 'true', 'data-tour': 'verify-basics-pdf' },
  }) as HTMLButtonElement;
  const textModeButton = el('button', {
    className: 'verify__view-toggle-btn',
    text: t('verify.viewText'),
    attributes: { type: 'button', 'aria-pressed': 'false' },
  }) as HTMLButtonElement;
  const viewToggleBar = el(
    'div',
    { className: 'verify__view-toggle', attributes: { role: 'group', 'aria-label': t('verify.viewToggleAria') } },
    [pdfModeButton, textModeButton],
  );
  const textModeNote = el('p', {
    className: 'verify__view-toggle-note',
    text: t('verify.noTextNote'),
  });

  const viewerBody = el('div', { className: 'verify__pdf-body' });
  // data-preserve-scroll: 右ペインと同じ枠でスクロール位置を退避・復元する（issue #192）
  const textViewerBody = el('div', {
    className: 'verify__text-body',
    attributes: { 'data-preserve-scroll': '' },
  }, [textViewer.root]);
  const leftChildren: HTMLElement[] = [];
  const quoteAddHost = el('div');
  let textSelection: { page: number; text: string } | null = null;
  let quoteAddCellKey: string | null = null;
  let quoteAddTheme = '';
  let quoteAddSection = '';
  if (docTabsBar !== null) {
    leftChildren.push(docTabsBar);
  }
  leftChildren.push(viewToggleBar, textModeNote, noTextBanner, quoteAddHost, viewerBody, textViewerBody);
  const leftPane = el('div', { className: 'verify__pane verify__pane--pdf' }, leftChildren);

  /**
   * 表示中文書に PDF がないときのエラーカード（再試行 + 再取り込み導線。ui-states.md §6）。
   * 再試行ボタンはキャッシュされた失敗結果を捨てて読み直す（features/verification/pdfViewCache.retry）
   */
  function pdfErrorCard(documentId: string, message: string | null): HTMLElement {
    const retryButton = el('button', {
      className: 'verify__pdf-retry',
      text: t('common.retry'),
      attributes: { type: 'button' },
    }) as HTMLButtonElement;
    retryButton.addEventListener('click', () => {
      void retryActiveDocumentPdf(documentId);
    });
    const link = el('a', { text: t('verify.openDocuments'), attributes: { href: '#/documents' } });
    return el('div', { className: 'verify__pdf-error', attributes: { role: 'alert' } }, [
      el('p', { text: t('verify.pdfOpenError', { reason: message ?? t('verify.pdfErrorUnknown') }) }),
      retryButton,
      link,
    ]);
  }

  /**
   * 表示中文書（documentId）の PDF ビューア素材をロードして反映する。呼び出し側は
   * 連番ガード（seq）済みであること。成功時は viewer を生成 / 差し替え、失敗時はエラーカードを出す
   */
  function applyLoadedPdf(documentId: string, loaded: LoadedPdfView): void {
    // 矩形ハイライトは textPages が確定したこの時点で 1 回だけ実体化してメモ化する
    // （retry の読み直しでもここを通り、当該文書のキャッシュが差し替わる）
    rectHighlightsByDoc.set(
      documentId,
      loaded.pdf === null
        ? []
        : buildDocumentHighlights(
            documentId,
            visibleEvidence.filter((item) => item.documentId === documentId),
            loaded.textPages,
          ),
    );
    // relocate-quote（issue #94）: 表示済み文書に対する再特定成功時、この textPages から
    // 差分ハイライトを追加できるよう保存しておく（recomputeRectHighlights 参照）
    textPagesByDoc.set(documentId, loaded.textPages);
    if (loaded.pdf !== null) {
      if (viewer === null) {
        viewer = createPdfViewer({
          document: loaded.pdf,
          pages: loaded.textPages,
          ...(canEditQuotes ? { onTextSelected: (selection: { page: number; text: string } | null) => {
            textSelection = selection;
            renderQuoteAdd();
          } } : {}),
          onHighlightClick: (id) => {
            // 論文への質問パネルの引用ハイライト（ask-paper:）はセルに対応しないため、フォーカスを動かさない
            if (id.startsWith('ask-paper:')) return;
            focusCell(cellKeyFromQuoteKey(id), { jump: false, domFocus: true, quoteKey: id });
            selectedQuoteKey = id;
            syncTextViewer(id);
            syncViewer();
          },
          renderPage: options.renderPage,
        });
      } else if (viewerDocId !== documentId) {
        viewer.setDocument(loaded.pdf, loaded.textPages);
      }
      viewerDocId = documentId;
      viewerBody.replaceChildren(viewer.root);
      if (pendingQuoteSearch !== null) {
        viewer.search(pendingQuoteSearch);
        pendingQuoteSearch = null;
      }
    } else {
      viewerBody.replaceChildren(pdfErrorCard(documentId, loaded.pdfError));
    }
    syncViewer();
    // 保留ジャンプ（ロード中に f キー等でジャンプ要求があった場合）を 1 回だけ適用する
    if (pendingJumpCellKey !== null) {
      const cellKey = pendingJumpCellKey;
      pendingJumpCellKey = null;
      if (viewer !== null && viewerDocId === documentId) {
        viewer.focusHighlight(cellKey);
      }
    }
  }

  function toErrorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
  }

  /**
   * relocate-quote（issue #94）成功時、対象文書の PDF が既にロード済みなら
   * rectHighlightsByDoc へ新しいハイライトを追加する（未ロードなら何もしない — 後で
   * loadActiveDocumentPdf / applyLoadedPdf が currentEvidence() から自然に反映するため）
   */
  function recomputeRectHighlights(documentId: string, newRow: Evidence): void {
    const pages = textPagesByDoc.get(documentId);
    if (pages === undefined) {
      return;
    }
    const added = buildDocumentHighlights(documentId, [newRow], pages);
    if (added.length === 0) {
      return;
    }
    // textPagesByDoc と rectHighlightsByDoc は applyLoadedPdf が常に同時にセットする
    // （どちらか片方だけが存在する状態は無い）ため、pages が取得できた時点で
    // rectHighlightsByDoc.get(documentId) も必ず存在する
    const existing = rectHighlightsByDoc.get(documentId) as EvidenceHighlight[];
    rectHighlightsByDoc.set(documentId, [...existing, ...added]);
  }

  /**
   * 「AI で再特定」ボタン（issue #94）。options.onRelocateQuote（サービス層。
   * relocateQuoteService.relocateQuote を包む）へ委譲し、結果を待って local overlay へ反映する。
   * 成功: Evidence 追記済みの新行をローカルへ積み、ハイライト・quote 表示を差し替えてジャンプする。
   * not_found: セルへ「見つかりませんでした」の案内を出し、従来の「本文内を検索」導線を残す
   */
  async function handleRelocateQuote(cellKey: string): Promise<void> {
    // handlers.onRelocateQuote はボタンが canRelocateQuote（= options.onRelocateQuote が
    // 注入済み）のときにしか描画されない（renderQuote 参照）ため、ここに来る時点で
    // options.onRelocateQuote は必ず定義済み。多重発火だけを実行中フラグで防ぐ
    const relocate = options.onRelocateQuote as NonNullable<VerificationPanelOptions['onRelocateQuote']>;
    if (relocateStatus.get(cellKey) === 'running') {
      return;
    }
    const evidence = evidenceForKey(cellKey);
    /* istanbul ignore if -- ボタンは cell.evidence（buildTabModel が currentEvidence() から
       導出）が非 null のセルにしか出ず、evidenceByCell も同じ currentEvidence() を単一の
       情報源として同期更新するため、実行時にここが undefined になることはない（防御のみ） */
    if (evidence === undefined) {
      return;
    }
    relocateStatus.set(cellKey, 'running');
    refreshForm();
    let outcome: RelocateQuoteOutcome;
    try {
      outcome = await relocate(evidence);
    } catch (err) {
      outcome = { status: 'not_found', message: toErrorMessage(err) };
    }
    if (outcome.status === 'relocated') {
      relocatedEvidence.push(outcome.evidence);
      recomputeEvidence();
      if (quoteEdit.get(cellKey)?.edited) {
        relocateStatus.delete(cellKey);
        refreshQuotes(cellKey);
        return;
      }
      recomputeRectHighlights(outcome.evidence.documentId, outcome.evidence);
      relocateStatus.delete(cellKey);
      refreshForm();
      syncViewer();
      // 成功時は根拠ハイライトへジャンプする（f キー / onJump と同じ経路。issue #94）
      if (viewMode === 'text') {
        syncTextViewer(cellKey);
      } else {
        focusHighlightNowOrPending(cellKey);
      }
      return;
    }
    if (outcome.status === 'cancelled') {
      // AI へ送る前の同意をキャンセルした（issue #381）: 実行前の表示へ戻す
      relocateStatus.delete(cellKey);
      refreshForm();
      return;
    }
    relocateStatus.set(cellKey, 'not_found');
    refreshForm();
  }

  /**
   * 表示中文書の PDF を遅延読込する（読み込み中プレースホルダ → 解決で viewer / エラーカード）。
   * 解決前に別文書へ切替わっていたら結果は破棄する（連番ガード。issue #28 案3の受入基準）
   */
  function loadActiveDocumentPdf(): void {
    const documentId = activeDocumentId;
    const seq = ++docLoadSeq;
    viewerBody.replaceChildren(renderPdfLoadingPlaceholder());
    data.loadPdfView(documentId).then(
      (loaded) => {
        if (seq === docLoadSeq) {
          applyLoadedPdf(documentId, loaded);
        }
      },
      (err: unknown) => {
        if (seq === docLoadSeq) {
          applyLoadedPdf(documentId, { pdf: null, pdfError: toErrorMessage(err), textPages: [] });
        }
      },
    );
  }

  /** PDF 読込失敗からの再試行（キャッシュを捨てて読み直す）。表示が切り替わっていたら何もしない */
  async function retryActiveDocumentPdf(documentId: string): Promise<void> {
    if (documentId !== activeDocumentId) {
      return;
    }
    const seq = ++docLoadSeq;
    viewerBody.replaceChildren(renderPdfLoadingPlaceholder());
    let loaded: LoadedPdfView;
    try {
      loaded = await data.retryPdfView(documentId);
    } catch (err) {
      loaded = { pdf: null, pdfError: toErrorMessage(err), textPages: [] };
    }
    if (seq === docLoadSeq) {
      applyLoadedPdf(documentId, loaded);
    }
  }

  /**
   * 表示切替ボタン + 各ペインの表示 / 非表示を現在の viewMode へ合わせる。
   * 表示中文書に抽出テキストが無ければテキストモードから自動で PDF モードへ戻す
   * （issue #28 案2 の受入基準: 抽出テキストがない文書では PDF 表示だけを利用できる）
   */
  function applyViewMode(): void {
    const hasText = activeDocumentHasText();
    if (viewMode === 'text' && !hasText) {
      viewMode = 'pdf';
    }
    pdfModeButton.classList.toggle('verify__view-toggle-btn--active', viewMode === 'pdf');
    pdfModeButton.setAttribute('aria-pressed', String(viewMode === 'pdf'));
    textModeButton.classList.toggle('verify__view-toggle-btn--active', viewMode === 'text');
    textModeButton.setAttribute('aria-pressed', String(viewMode === 'text'));
    textModeButton.disabled = !hasText;
    textModeButton.title = hasText ? '' : t('verify.noTextTitle');
    textModeNote.hidden = hasText;
    viewerBody.hidden = viewMode !== 'pdf';
    textViewerBody.hidden = viewMode !== 'text';
  }

  function setViewMode(mode: 'pdf' | 'text'): void {
    if (mode === viewMode) {
      return;
    }
    viewMode = mode;
    applyViewMode();
  }

  pdfModeButton.addEventListener('click', () => setViewMode('pdf'));
  textModeButton.addEventListener('click', () => setViewMode('text'));

  /**
   * 表示中文書に合わせて左ペインのタブ強調 / バナー / 表示切替を描き直す（PDF 本体は含まない）。
   * PDF ペインの内容（読み込み中 / viewer / エラーカード）は loadActiveDocumentPdf が非同期に描く
   */
  function renderActiveDocumentChrome(): void {
    const view = activeDocument();
    for (const [id, button] of docTabButtons) {
      const active = id === activeDocumentId;
      button.classList.toggle('verify__doc-tab--active', active);
      button.setAttribute('aria-selected', String(active));
    }
    const isNoTextLayer = view.document.textStatus === 'no_text_layer';
    noTextBanner.hidden = !isNoTextLayer;
    if (isNoTextLayer) {
      noTextBanner.textContent = documentsWithBbox.has(view.document.documentId)
        ? NO_TEXT_LAYER_BBOX_BANNER_TEXT
        : NO_TEXT_LAYER_BANNER_TEXT;
    }
    applyViewMode();
  }

  /** 表示中文書を切替える（タブクリック / 別文書由来のセルへのフォーカス）。PDF は遅延読込する */
  function setActiveDocument(documentId: string): void {
    if (documentId === activeDocumentId) {
      return;
    }
    activeDocumentId = documentId;
    pendingQuoteSearch = null;
    renderActiveDocumentChrome();
    loadActiveDocumentPdf();
    syncTextViewer();
  }

  /**
   * セルの Evidence の出所文書へ表示を切替える（Evidence なしの手入力セルは現状維持）。
   * 出所文書が study の documents に無い場合（データ不整合の防御）は切替えない。
   * 切替えを実行したら true を返す（初期マウント時の二重ロード回避に使う）
   */
  function ensureActiveDocumentForCell(cellKey: string): boolean {
    const evidence = evidenceForKey(cellKey);
    if (
      evidence !== undefined &&
      evidence.documentId !== activeDocumentId &&
      data.documents.some((view) => view.document.documentId === evidence.documentId)
    ) {
      setActiveDocument(evidence.documentId);
      return true;
    }
    return false;
  }

  // --- 右ペイン（フォーム） -----------------------------------------------
  // data-preserve-scroll: ストア再描画の detach → reattach でスクロールが先頭へ戻らない
  // ようにする（bootstrap の購読ハンドラが退避・復元する。issue #192）
  const formPane = el('div', {
    className: 'verify__pane verify__pane--form',
    attributes: { 'data-preserve-scroll': '' },
  });

  // --- 読み取り専用（issue #248）: 保存の競合検出中はフォームペインの操作を止める ---------
  // フォームペイン 1 箇所のチョークポイントで一括制御する（個々のボタン生成箇所は変更しない）。
  // refreshForm がフォーム内容を作り直すたびに disabled 属性が失われるため、そのつど再適用する。
  // 注意: フォームペインにはユニット送りボタンの端（issue #82）・relocate-quote 実行中
  // （issue #94）等、readOnly と無関係に元々 disabled な要素が混在する。読み取り専用解除時に
  // それらまで一律で有効化してしまわないよう、自分が disabled にした要素だけへ
  // data-readonly-disabled の印を付け、解除時はその印がある要素だけを戻す
  const READONLY_MARK = 'readonlyDisabled';
  let readOnlyState = options.readOnly ?? false;
  function applyReadOnlyState(): void {
    formPane.classList.toggle('verify__pane--readonly', readOnlyState);
    const controls = formPane.querySelectorAll<
      HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >('button, input, select, textarea');
    for (const control of controls) {
      if (readOnlyState) {
        if (!control.disabled) {
          control.dataset[READONLY_MARK] = 'true';
        }
        control.disabled = true;
        control.setAttribute('aria-disabled', 'true');
      } else if (control.dataset[READONLY_MARK] === 'true') {
        control.disabled = false;
        control.removeAttribute('aria-disabled');
        delete control.dataset[READONLY_MARK];
      }
    }
  }

  // --- ペインサイズ調整（issue #193）: スプリッタ 2 種 ---------------------
  // 左右比率（PDF ⇄ 判定項目枠）。ARIA window splitter パターン（role=separator +
  // aria-orientation + キーボード操作可能）。leftPane と formPane の間に挿入する
  const widthSplitter = el('div', {
    className: 'verify__splitter verify__splitter--vertical',
    attributes: {
      role: 'separator',
      'aria-orientation': 'vertical',
      'aria-label': t('verify.paneSplitterAria'),
      tabindex: '0',
    },
  });
  // 右ペインの高さ。設計方針: CSS の resize:vertical はキーボード操作・ARIA 属性を持てず
  // axe / キーボード操作の受け入れ条件を満たせないため不採用。左右スプリッタと同じ
  // ドラッグ＋キーボード操作の流儀に揃え、formPane の末尾に sticky 配置する
  // （overflow-y:auto なスクロール領域内で bottom:0 に固定し続ける。issue #193）
  const heightSplitter = el('div', {
    className: 'verify__splitter verify__splitter--horizontal',
    attributes: {
      role: 'separator',
      'aria-orientation': 'horizontal',
      'aria-label': t('verify.paneHeightSplitterAria'),
      tabindex: '0',
    },
  });

  const panesEl = el('div', { className: 'verify__panes' }, [leftPane, widthSplitter, formPane]);
  const root = el('div', { className: 'verify' }, [panesEl]);

  /**
   * スプリッタ自身の実測幅。CSS（`flex: 0 0 12px`）を変更したときに自動追従させるため、
   * 定数を決め打ちにせず実測する。未接続 DOM 等で測定できない（0 以下）ときだけ
   * `WIDTH_SPLITTER_FALLBACK_PX`（CSS の現在値と同値）へフォールバックする
   */
  function measuredSplitterWidth(): number {
    const width = widthSplitter.getBoundingClientRect().width;
    return width > 0 ? width : WIDTH_SPLITTER_FALLBACK_PX;
  }

  /**
   * 比率の座標系となる「スプリッタ自身の幅を除いた」panesEl の内容幅。flex-basis の % は
   * panesEl 全体の幅に対して解決されるため、PDF ペイン + 判定項目枠の 2 つの basis の合計を
   * この値に合わせないと、スプリッタの `flex: 0 0 12px` の分だけ余剰幅が負になり両ペインが
   * shrink する（issue #193 レビュー指摘 R2: 比率 0.55 前後で PDF ペインが約 6.6px 縮む
   * 症状の原因）。測定不能（コンテナ幅 0 以下、またはスプリッタ幅を引いた残りが 0 以下）
   * のときは null を返す（呼び出し側は防御的に扱う）
   */
  function usablePanesWidth(): number | null {
    const containerWidth = panesEl.getBoundingClientRect().width;
    if (containerWidth <= 0) {
      return null;
    }
    const usable = containerWidth - measuredSplitterWidth();
    return usable > 0 ? usable : null;
  }

  /**
   * 「いま画面に描かれている」PDF ペイン比率。表示（`applyPaneLayout` の basis / aria-valuenow）と
   * 操作の起点（ドラッグ開始・矢印キー）の**両方がこの 1 つの値を使う**（issue #193 レビュー指摘 P2-1）。
   *
   * 背景: 保存値 `paneLayout.pdfPaneRatio` は現在のコンテナ幅では min-width を満たせないことがあり、
   * 表示は再クランプされる（R3）。もし操作の起点だけが未クランプの保存値だと、
   * 保存 0.8 / 表示 0.7 のような乖離が生まれ、右へドラッグしても `(0.8-0.7)×usable幅` ぶん
   * 動かすまで見た目が変わらない不感帯ができる。
   *
   * そこで「表示と操作の起点を同じ式から導く」ことで、不感帯を構造的に発生させない:
   * - 保存値あり → 描画と同じ `clampPdfRatio(保存値)`（クランプ不能な防御パスは保存値そのまま）
   * - 保存値なし（既定 = basis 未設定）→ flex-grow で等分された実際の見た目を実測する
   *   （定数比 600:480 をそのまま既定値扱いすると広いビューポートで実際の描画比率とずれ、
   *   ドラッグ開始時にスプリッタがジャンプする。issue #193 レビュー指摘 F1）
   *
   * 保存値ありのときに実測を使わないのは、「測る → basis を書く → また測る」の
   * フィードバックループを避けるため（浮動小数点誤差の蓄積で値がドリフトし得る）。
   * 実測は basis が未設定＝測るしか手段がないときに限る
   */
  function currentPdfRatio(): number {
    if (paneLayout.pdfPaneRatio !== null) {
      return clampPdfRatio(paneLayout.pdfPaneRatio) ?? paneLayout.pdfPaneRatio;
    }
    const usableWidth = usablePanesWidth();
    if (usableWidth === null) {
      return DEFAULT_PDF_PANE_RATIO;
    }
    return leftPane.getBoundingClientRect().width / usableWidth;
  }

  /** 現在の paneLayout を DOM（CSS カスタムプロパティ + aria-value*）へ反映する。null は既定へ戻す */
  function applyPaneLayout(): void {
    // カスタムプロパティの更新を比率の測定（currentPdfRatio() 経由の displayRatio 算出）より
    // 先に行う（issue #193 レビュー指摘 P2-3(b)）。リセット直後（pdfPaneRatio === null）に
    // 旧 --verify-pdf-basis が残ったまま測定すると、レイアウトがまだ旧比率のままのため
    // 旧値を拾ってしまう（getBoundingClientRect は呼び出し時点の最新スタイルを強制的に
    // 反映してから幾何情報を返す＝先に削除しておけば正しい値が測れる）
    if (paneLayout.pdfPaneRatio === null) {
      panesEl.style.removeProperty('--verify-pdf-basis');
      panesEl.style.removeProperty('--verify-form-basis');
    }
    // 保存済み比率は現在のコンテナ幅では min-width を満たせなくなっていることがある
    // （ウィンドウリサイズ等。issue #193 レビュー指摘 R3 と同じ考え方を比率側にも適用する）。
    // 表示のたびに再クランプするが、保存値 paneLayout.pdfPaneRatio 自体は変えない。
    // 操作の起点と同じ currentPdfRatio() を使い、表示と操作を一致させる（P2-1）
    const displayRatio = currentPdfRatio();
    widthSplitter.setAttribute('aria-valuenow', String(Math.round(displayRatio * 100)));
    // aria-valuemin/max は実際に操作できる範囲（両ペインの min-width 由来）を通知する。
    // 測定不能なときだけ 0–100 の名目値にフォールバックする（issue #193 レビュー指摘 P2）。
    // Math.round は単調非減少なので、min ≤ valuenow ≤ max の関係は丸め後も崩れない
    const ratioBounds = pdfRatioBounds();
    widthSplitter.setAttribute('aria-valuemin', String(ratioBounds === null ? 0 : Math.round(ratioBounds.min * 100)));
    widthSplitter.setAttribute('aria-valuemax', String(ratioBounds === null ? 100 : Math.round(ratioBounds.max * 100)));
    if (paneLayout.pdfPaneRatio !== null) {
      // basis の合計をスプリッタ幅ぶん引いた残りに揃える（R2）: calc((100% - スプリッタ幅) * 比率）
      const splitterWidthPx = measuredSplitterWidth();
      panesEl.style.setProperty(
        '--verify-pdf-basis',
        `calc((100% - ${splitterWidthPx}px) * ${displayRatio})`,
      );
      panesEl.style.setProperty(
        '--verify-form-basis',
        `calc((100% - ${splitterWidthPx}px) * ${1 - displayRatio})`,
      );
    }
    if (paneLayout.formPaneHeight === null) {
      formPane.style.removeProperty('--verify-form-height');
      const measured = Math.round(formPane.getBoundingClientRect().height);
      // 実測値も aria-valuemin/max の範囲へ収めてから通知する（極端に低いビューポートで
      // 実測 < 下限になり、valuenow が範囲外になるのを防ぐ）
      heightSplitter.setAttribute(
        'aria-valuenow',
        String(clampFormHeight(measured > 0 ? measured : FORM_PANE_MIN_HEIGHT)),
      );
    } else {
      // 保存済み高さも同様に、現在のビューポートで再クランプしてから表示する（R3）。
      // clampFormHeight は必ず数値を返すため null フォールバックは不要
      const displayHeight = clampFormHeight(paneLayout.formPaneHeight);
      formPane.style.setProperty('--verify-form-height', `${displayHeight}px`);
      heightSplitter.setAttribute('aria-valuenow', String(displayHeight));
    }
    // 高さ側も実効範囲（ビューポート基準の上限）を通知する（issue #193 レビュー指摘 P2）。
    // 例: 高さ 720px の画面では上限 640px であり、4000px と通知すると
    // 「640px なのに ↓ が反応しない」理由が支援技術側から分からない
    const heightBounds = formHeightBounds();
    heightSplitter.setAttribute('aria-valuemin', String(heightBounds.min));
    heightSplitter.setAttribute('aria-valuemax', String(heightBounds.max));
  }
  applyPaneLayout();

  /**
   * ratio を、スプリッタ幅を除いたコンテナ幅（usablePanesWidth）から求めた min-width
   * 遵守の範囲へクランプする。測定できない（コンテナ幅 0 以下・両ペインの最小幅を同時に
   * 満たせないほど狭い）ときは null を返し、呼び出し側は調整を諦める（no-op。実データでは
   * 起こらない防御パス）
   */
  /**
   * 現在のコンテナ幅で実際に取り得る比率の範囲。両ペインの min-width が同時に満たせない
   * ほど狭い / 測定できないときは null（調整不能）。`clampPdfRatio` と `aria-valuemin/max` の
   * 両方がここを唯一の情報源にする（issue #193 レビュー指摘 P2: ARIA が常に 0–100 を
   * 通知していると、実際には上限で止まっているのに支援技術側は「まだ動かせる」と読める）
   */
  function pdfRatioBounds(): { min: number; max: number } | null {
    const usableWidth = usablePanesWidth();
    if (usableWidth === null) {
      return null;
    }
    const min = PDF_PANE_MIN_WIDTH / usableWidth;
    const max = 1 - FORM_PANE_MIN_WIDTH / usableWidth;
    return min < max ? { min, max } : null;
  }

  function clampPdfRatio(ratio: number): number | null {
    const bounds = pdfRatioBounds();
    if (bounds === null) {
      return null;
    }
    return Math.min(Math.max(ratio, bounds.min), bounds.max);
  }

  /**
   * 現在のビューポートで実際に取り得る高さの範囲（下限は実用下限、上限はビューポート基準と
   * 絶対上限の小さい方）。`clampFormHeight` と `aria-valuemin/max` の両方がここを使う。
   * defaultView は「ownerDocument に window が結び付いている」という不変条件（拡張機能は
   * 常に実タブ内で動く。単体テストの jsdom でも同様）に基づき、存在を前提にする
   */
  function formHeightBounds(): { min: number; max: number } {
    const viewportHeight = (root.ownerDocument.defaultView as Window).innerHeight;
    const max = Math.max(Math.min(viewportHeight - 80, FORM_PANE_MAX_HEIGHT), FORM_PANE_MIN_HEIGHT);
    return { min: FORM_PANE_MIN_HEIGHT, max };
  }

  /** 高さをウィンドウ内に収まる範囲へクランプする */
  function clampFormHeight(height: number): number {
    const bounds = formHeightBounds();
    return Math.min(Math.max(height, bounds.min), bounds.max);
  }

  /**
   * ウィンドウリサイズ時の再クランプ（issue #193 レビュー指摘 R3）。ユーザーが明示操作した
   * わけではないため、保存値（paneLayout.formPaneHeight / pdfPaneRatio）自体は書き換えず、
   * 現在のビューポート / コンテナ幅で再計算した見た目だけを applyPaneLayout() 経由で
   * DOM へ反映する（永続化しない）。狭い画面で自動的に縮んだ見た目は、広い画面へ戻したときに
   * 保存済みの元の値へ自然に復元される（保存値を書き換えると復元できなくなる）
   */
  function handleWindowResize(): void {
    applyPaneLayout();
  }
  const panelWindow = root.ownerDocument.defaultView;
  panelWindow?.addEventListener('resize', handleWindowResize);

  /**
   * ドラッグ終了 / キーボード操作 / ダブルクリックリセットの確定時に 1 回だけ呼ぶ永続化。
   * `splitterEl` は操作したスプリッタ要素（幅 / 高さ）。
   *
   * store patch を先に行う設計（かつ落とさない）理由: `onPaneLayoutChange` はサービス層の
   * store patch を同期的に発火させ、bootstrap のストア購読が route 全体を `replaceChildren`
   * で作り直す（キャッシュ済みパネルは detach → reattach される）。これを「保存経路では
   * ストアを再描画しない」設計にする案もあるが、`renderCachedVerificationPanel` はスライスの
   * paneLayout 値から新規パネルを作るため、patch を落とすと表示言語切替等でパネルが
   * 作り直されたときに調整値が既定へ戻ってしまう。よって patch は維持し、副作用（フォーカス
   * 喪失）側だけをここで打ち消す方針にする。`preserveScroll.ts` はスクロール位置しか救わない
   * ため、フォーカスがスプリッタ自身にあった場合はここで明示的に復元する（`refreshForm` の
   * hadFocus + preventScroll と同じ流儀）。これが無いと矢印キーでの連続調整が 1 回で
   * `<body>` へフォーカスが逃げ、2 回目以降効かなくなる（issue #193 レビュー指摘 F4）
   */
  function commitPaneLayout(next: VerifyPaneLayout, splitterEl: HTMLElement): void {
    paneLayout = next;
    applyPaneLayout();
    const doc = splitterEl.ownerDocument;
    const hadFocus = doc.activeElement === splitterEl;
    options.onPaneLayoutChange?.(paneLayout);
    if (hadFocus && doc.activeElement !== splitterEl) {
      splitterEl.focus({ preventScroll: true });
    }
  }

  // --- 左右スプリッタ: pointerdown → pointermove（ドラッグ中は DOM 直書き）→ pointerup（確定） ---
  let widthDragStartX: number | null = null;
  let widthDragStartRatio = 0;
  // ドラッグ中に実際に値が変わったかどうか。変化が無ければ pointerup で commit しない
  // （クリックだけ・ダブルクリック前の 2 組の pointerdown/pointerup で無駄な永続化を走らせないため）
  let widthDragChanged = false;
  widthSplitter.addEventListener('pointerdown', (event) => {
    widthDragStartX = event.clientX;
    widthDragStartRatio = currentPdfRatio();
    widthDragChanged = false;
    widthSplitter.setPointerCapture?.(event.pointerId);
  });
  widthSplitter.addEventListener('pointermove', (event) => {
    if (widthDragStartX === null) {
      return;
    }
    // スプリッタ幅を除いた幅（usablePanesWidth）で正規化した移動量を開始比率へ加算する。
    // 測定できない防御パスは clampPdfRatio 側の null 判定に委ね、ここでは 0 除算を避ける
    // ためだけに 1 とみなす（その場合 clampPdfRatio が null を返すため実際の値は使われない）
    const usableWidth = usablePanesWidth() ?? 1;
    const clamped = clampPdfRatio(widthDragStartRatio + (event.clientX - widthDragStartX) / usableWidth);
    if (clamped === null) {
      return;
    }
    // 比較対象は「いま描かれている比率」（currentPdfRatio）であり、未クランプの保存値ではない
    // （issue #193 レビュー指摘 P2）。保存 0.8 が現在の幅で 0.697 へ再クランプされて描かれている
    // ときに未クランプの 0.8 と比べると、見た目が 0.697 のまま動いていないのに「変化あり」と
    // 判定され、0.697 を保存して元の 0.8 を失う（広い画面へ戻しても復元されなくなる）。
    // 見た目が変わらないなら paneLayout（= 保存値）にも触らない
    if (clamped === currentPdfRatio()) {
      return;
    }
    widthDragChanged = true;
    paneLayout = { ...paneLayout, pdfPaneRatio: clamped };
    applyPaneLayout();
  });
  function endWidthDrag(event: PointerEvent): void {
    if (widthDragStartX === null) {
      return;
    }
    widthDragStartX = null;
    widthSplitter.releasePointerCapture?.(event.pointerId);
    if (widthDragChanged) {
      commitPaneLayout(paneLayout, widthSplitter);
    }
  }
  widthSplitter.addEventListener('pointerup', endWidthDrag);
  widthSplitter.addEventListener('pointercancel', endWidthDrag);
  widthSplitter.addEventListener('dblclick', () => {
    if (paneLayout.pdfPaneRatio !== null) {
      commitPaneLayout({ ...paneLayout, pdfPaneRatio: null }, widthSplitter);
    }
  });
  widthSplitter.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
      return;
    }
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? RATIO_KEYBOARD_STEP : -RATIO_KEYBOARD_STEP;
    const current = currentPdfRatio();
    const clamped = clampPdfRatio(current + delta);
    // 比較対象は保存値ではなく実効値（ドラッグ側と同じ理由。issue #193 レビュー指摘 P2）。
    // 上限に張り付いている状態でさらに → を押しても、保存値は書き換えない
    if (clamped !== null && clamped !== current) {
      commitPaneLayout({ ...paneLayout, pdfPaneRatio: clamped }, widthSplitter);
    }
  });

  // --- 高さスプリッタ: pointerdown → pointermove → pointerup ---------------
  let heightDragStartY: number | null = null;
  let heightDragStartHeight = 0;
  // widthDragChanged と同じ理由（クリック / ダブルクリックでの無駄な commit を防ぐ）
  let heightDragChanged = false;
  function heightSplitterHeight(): number {
    if (paneLayout.formPaneHeight !== null) {
      return clampFormHeight(paneLayout.formPaneHeight);
    }
    const measured = formPane.getBoundingClientRect().height;
    return clampFormHeight(measured > 0 ? measured : FORM_PANE_MIN_HEIGHT);
  }
  heightSplitter.addEventListener('pointerdown', (event) => {
    heightDragStartY = event.clientY;
    heightDragStartHeight = heightSplitterHeight();
    heightDragChanged = false;
    heightSplitter.setPointerCapture?.(event.pointerId);
  });
  heightSplitter.addEventListener('pointermove', (event) => {
    if (heightDragStartY === null) {
      return;
    }
    const next = clampFormHeight(heightDragStartHeight + (event.clientY - heightDragStartY));
    // 比率側と同じ理由（issue #193 レビュー指摘 P2）: 保存 1500px がビューポート上限 688px へ
    // 再クランプされて描かれているとき、未クランプの 1500 と比べると見た目が変わらないのに
    // 688 を保存して 1500 を失う。実効値（heightSplitterHeight）と比べ、変化がなければ触らない
    if (next === heightSplitterHeight()) {
      return;
    }
    heightDragChanged = true;
    paneLayout = { ...paneLayout, formPaneHeight: next };
    applyPaneLayout();
  });
  function endHeightDrag(event: PointerEvent): void {
    if (heightDragStartY === null) {
      return;
    }
    heightDragStartY = null;
    heightSplitter.releasePointerCapture?.(event.pointerId);
    if (heightDragChanged) {
      commitPaneLayout(paneLayout, heightSplitter);
    }
  }
  heightSplitter.addEventListener('pointerup', endHeightDrag);
  heightSplitter.addEventListener('pointercancel', endHeightDrag);
  heightSplitter.addEventListener('dblclick', () => {
    if (paneLayout.formPaneHeight !== null) {
      commitPaneLayout({ ...paneLayout, formPaneHeight: null }, heightSplitter);
    }
  });
  heightSplitter.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
      return;
    }
    event.preventDefault();
    const delta = event.key === 'ArrowDown' ? HEIGHT_KEYBOARD_STEP : -HEIGHT_KEYBOARD_STEP;
    const current = heightSplitterHeight();
    const next = clampFormHeight(current + delta);
    // 比較対象は保存値ではなく実効値（issue #193 レビュー指摘 P2）
    if (next !== current) {
      commitPaneLayout({ ...paneLayout, formPaneHeight: next }, heightSplitter);
    }
  });

  /**
   * matchCount / 選択出現は「テキストのみの再特定」（textMatches）を唯一の情報源にする。
   * PDF のロード状態に関係なく一貫した表示になる（issue #28 案3）。
   *
   * bbox セル（no_text_layer 文書の pdf_native run）の一致件数表示・フォーカス連動は
   * Evidence 自体を情報源にする（§7.4 PR4）— textMatches は extracted_texts 基準のため
   * テキスト層が無ければ 0 件のままだが、PDF ロード前でも件数表示を一貫させたい。
   * textMatch が既にある cellKey はアンカリング経由の一致を優先し、bbox 情報で上書きしない
   * （bbox とテキストアンカリングは別軸で両方持つ Evidence は通常ないが、防御的に優先順位を固定する）。
   * bbox は常に 1 出現（切替の概念が無い）ため matchIndex は常に 0
   */
  function highlightInfo(): Map<string, CellHighlightInfo> {
    const info = new Map<string, CellHighlightInfo>();
    for (const match of textMatches) {
      info.set(match.quoteKey, {
        matchCount: panelMode === 'independent' ? Math.min(1, match.occurrences.length) : match.occurrences.length,
        matchIndex: panelMode === 'independent' ? match.selectedIndex : matchSelection.get(match.quoteKey) ?? match.selectedIndex,
      });
    }
    for (const item of visibleEvidence) {
      if (item.bbox === null || item.bboxPage === null) {
        continue;
      }
      const cellKey = quoteKeyOf(item);
      if (!info.has(cellKey)) {
        info.set(cellKey, { matchCount: 1, matchIndex: 0 });
      }
    }
    return info;
  }

  /**
   * ビューアの矩形ハイライト（applyLoadedPdf がメモ化済みのものを読むだけ）。
   * 呼び出しは syncViewer 経由に限られ、そのガード（viewerDocId === activeDocumentId）が
   * 成り立つのは applyLoadedPdf でメモを書いた後だけなので、メモは必ず存在する（不変条件）。
   * states / kind / 選択出現の反映は呼び出しごとに行う（判定・切替で変わるため）
   */
  function viewerHighlights(): ViewerHighlight[] {
    const docHighlights = rectHighlightsByDoc.get(activeDocumentId) as EvidenceHighlight[];
    const states = deriveCellStates(ownDecisions);
    const highlights: ViewerHighlight[] = docHighlights.map((highlight) => {
      const [fieldId] = JSON.parse(highlight.cellKey) as [string, string];
      const status = states.get(highlight.cellKey)?.status ?? 'unverified';
      // ハイライトは evidence 由来のため対応する Evidence が必ず存在する
      const confidence = (evidenceForKey(highlight.quoteKey) as Evidence).confidence;
      const selected = panelMode === 'independent' ? highlight.selectedIndex : matchSelection.get(highlight.quoteKey) ?? highlight.selectedIndex;
      // matchSelection の剰余はテキストマッチ（extracted_texts 由来）の件数で取られている。
      // extracted_texts と PDF テキスト層は同一系で通常一致するが、万一件数がズレた場合
      // （取り込み後に Drive 上の PDF が差し替えられた等）の undefined 参照を防ぐため、
      // rect 側の occurrences 長でもクランプする（0 件は buildDocumentHighlights が除外済み）
      const index = selected % highlight.occurrences.length;
      return {
        id: highlight.quoteKey,
        label: fieldLabelById.get(fieldId) ?? fieldId,
        // 色分け: 検証済み = 緑 / low confidence = 橙 / 未検証 = 黄（requirements.md §5-4）
        kind:
          status !== 'unverified' ? 'verified' : confidence === 'low' ? 'low' : 'unverified',
        occurrence: highlight.occurrences[index] as HighlightOccurrence,
      };
    });
    // 画像入力は矩形を持たないページ移動先だけを登録する。
    for (const evidence of visibleEvidence) {
      if (evidence.documentId === activeDocumentId && evidence.derivation != null
        && evidence.anchorStatus === null && evidence.page !== null) {
        highlights.push({ id: quoteKeyOf(evidence), label: fieldLabelById.get(evidence.fieldId) ?? evidence.fieldId,
          kind: 'unverified', occurrence: { page: evidence.page, rects: [] } });
      }
    }
    if (citationHighlight !== null && citationHighlight.documentId === activeDocumentId) {
      const extra = buildAskPaperHighlight(
        citationHighlight,
        textPagesByDoc.get(activeDocumentId) as readonly TextLayerPage[],
      );
      if (extra !== null) highlights.push(extra);
    }
    return highlights;
  }

  /**
   * viewer インスタンスが表示中文書を指しているときだけハイライトを反映する。
   * 文書切替直後で viewer がまだ旧文書（または未生成）を指している間は何もしない
   * （applyLoadedPdf が新文書のロード解決後にあらためて呼ぶ）
   */
  function syncViewer(): void {
    if (viewer !== null && viewerDocId === activeDocumentId) {
      const focused = focusedCellKey === null || (quoteEdit.get(focusedCellKey)?.edited &&
        quoteEdit.get(focusedCellKey)!.quotes.length === 0) ? null : resolvedQuoteKey(focusedCellKey);
      viewer.setHighlights(viewerHighlights(), selectedQuoteKey ?? focused);
    }
  }

  /** 文書のファイル名 + role ラベル（抽出テキストビューの出所文書表示。issue #28 案2） */
  function documentLabelOf(view: VerificationDocumentView): string {
    return t('verify.documentLabel', {
      filename: view.document.filename,
      role: documentRoleLabel(view.document.documentRole),
    });
  }

  /**
   * 抽出テキストビューの表示を差し替える。既定は現在フォーカス中のセル（focusedCellKey）だが、
   * 「ハイライトへ移動」ボタン / f キー（onJump）は、フォーカスを動かさず指定セルの根拠だけを
   * 表示するため cellKey を明示的に渡せる（PDF モードの viewer.focusHighlight と同じ位置付け）
   */
  function syncTextViewer(cellKey: string | null = selectedQuoteKey ?? focusedCellKey): void {
    if (cellKey === null) {
      textViewer.setSnippet(null);
      return;
    }
    const evidence = evidenceForKey(cellKey);
    if (evidence === undefined || evidence.quote === null) {
      textViewer.setSnippet(null);
      return;
    }
    const view = data.documents.find(
      (candidate) => candidate.document.documentId === evidence.documentId,
    );
    if (view === undefined) {
      // データ不整合の防御（quote の出所文書が study の documents に無い）
      textViewer.setSnippet(null);
      return;
    }
    const documentLabel = documentLabelOf(view);
    const context = findQuoteContext(evidence, view.extractedPages);
    const snippet: TextViewerSnippet =
      context === null
        ? { documentLabel, quote: evidence.quote, located: null }
        : {
            documentLabel,
            quote: context.snippet.quote,
            located: {
              page: context.page,
              before: context.snippet.before,
              after: context.snippet.after,
            },
          };
    textViewer.setSnippet(snippet);
  }

  /** セルの DOM を引く。呼び出し側は描画済みの現在タブの cellKey のみ渡す（不変条件） */
  function findCellElement(cellKey: string): HTMLElement {
    return [...formPane.querySelectorAll<HTMLElement>('.verify__cell')].find(
      (node) => node.dataset['cellKey'] === cellKey,
    ) as HTMLElement;
  }

  function applyFocusClasses(): void {
    for (const node of formPane.querySelectorAll<HTMLElement>('.verify__cell')) {
      node.classList.toggle('verify__cell--focused', node.dataset['cellKey'] === focusedCellKey);
    }
  }

  /**
   * 現在タブのセルを引く。フォームのハンドラとキーボード操作は現在タブに存在する
   * cellKey しか渡さない（selectTab / focusCell がフォーカスを常にタブ内へ再設定する不変条件）
   */
  function findCell(cellKey: string): VerificationCell {
    return currentTabModel().cells.find((cell) => cell.cellKey === cellKey) as VerificationCell;
  }

  /** セルに表示している引用（人が編集した一覧があればそちら）。照合状態の警告に使う（issue #381） */
  function displayedQuotesOf(cell: VerificationCell): readonly AnchorCheckQuote[] {
    const edited = quoteEdit.get(cell.cellKey);
    if (edited?.edited) return edited.quotes;
    return cell.quotes.length > 0 ? cell.quotes : [cell.evidence as Evidence];
  }

  /** 警告を消す。表示中の警告は DOM から直接外す（再構築すると直後の click が取り消されるため） */
  function clearUnanchoredWarning(): void {
    if (unanchoredWarning === null) return;
    unanchoredWarning = null;
    formPane.querySelector('.verify__unanchored-warning')?.remove();
  }

  /** cellKey がどのタブに属するか（ビューアクリック時のタブ切替に使う） */
  function tabOfCell(cellKey: string): EntityLevel | null {
    for (const tab of tabs) {
      const model = buildTabModel(tab, data.fields, currentEvidence(), ownDecisions, {
        armStructure,
        outcomeList: data.outcomeList,
      });
      if (model.cells.some((cell) => cell.cellKey === cellKey)) {
        return tab;
      }
    }
    return null;
  }

  /** 追加行の arm_key（既存の `arm:数値` の最大 + 1。非数値キーは数えない） */
  function nextArmKey(): string {
    let max = 0;
    for (const arm of armRows) {
      const match = /^arm:(\d+)$/.exec(arm.armKey);
      if (match !== null) {
        max = Math.max(max, Number(match[1]));
      }
    }
    return `arm:${max + 1}`;
  }

  /** 引用の選択を破棄し、表示用の一覧から矩形とカードを作り直す。 */
  function refreshQuotes(cellKey: string): void {
    if (selectedQuoteKey !== null && cellKeyFromQuoteKey(selectedQuoteKey) === cellKey) {
      selectedQuoteKey = null;
    }
    for (const key of matchSelection.keys()) {
      if (cellKeyFromQuoteKey(key) === cellKey) matchSelection.delete(key);
    }
    recomputeEvidence();
    for (const [documentId, pages] of textPagesByDoc) {
      rectHighlightsByDoc.set(documentId, buildDocumentHighlights(documentId,
        visibleEvidence.filter((row) => row.documentId === documentId), pages));
    }
    refreshForm();
    syncViewer();
    syncTextViewer();
  }

  /** 対象セル・選択文字列・保存状態から追加できない理由を返す。 */
  function quoteAddReason(cell: VerificationCell | undefined): string | null {
    return sharedQuoteAddReason({ target: cell,
      busy: editing !== null || (cell !== undefined && quoteSaving.has(cell.cellKey)) || readOnlyState,
      text: textSelection!.text, documentId: activeDocumentId,
      quotes: cell === undefined ? [] : quoteEdit.get(cell.cellKey)?.quotes ?? [], theme: quoteAddTheme });
  }

  /** 入力欄は対象セルが変わったときだけ作り直し、フォーム更新から独立させる。 */
  function renderQuoteAdd(): void {
    if (textSelection === null) {
      quoteAddHost.replaceChildren();
      return;
    }
    const cell = currentTabModel().cells.find((item) => item.cellKey === focusedCellKey);
    if (panelMode !== 'independent' && cell?.evidence != null && isCalculatedCell({ evidence: cell.evidence, quotes: cell.quotes })) {
      quoteAddHost.replaceChildren();
      return;
    }
    if (quoteAddCellKey !== focusedCellKey || quoteAddHost.childElementCount === 0) {
      quoteAddCellKey = focusedCellKey;
      quoteAddTheme = '';
      quoteAddHost.replaceChildren(createQuoteAddBar({
        prefix: 'verify', target: cell, section: quoteAddSection,
        onTheme: (value) => { quoteAddTheme = value; renderQuoteAdd(); },
        onSection: (value) => { quoteAddSection = value; },
        onCancel: () => viewer!.clearSelection(),
        onConfirm: () => {
        if (textSelection === null || quoteAddReason(cell) !== null) return;
        const target = cell!;
        const match = anchorQuote(normalizeText(textSelection.text), activeDocument().extractedPages.map((page) =>
          ({ page: page.page, text: normalizeText(page.text) })), textSelection.page);
        const quote: CellQuote = {
          quoteId: generateUuid(), source: 'human', evidenceId: null, originAnnotator: null,
          studyId: data.study.studyId, fieldId: target.field.fieldId, entityKey: target.entityKey,
          documentId: activeDocumentId, quote: textSelection.text, page: match.page ?? textSelection.page,
          section: quoteAddSection.trim() || null,
          theme: isMultiSelectField(target.field) || target.field.maxQuotes !== null ? quoteAddTheme.trim() || null : null,
          anchorStatus: match.status, bboxPage: null, bbox: null, confidence: null,
        };
        void saveQuotes(target.cellKey, [...(quoteEdit.get(target.cellKey)?.quotes ?? []), quote]);
        viewer!.clearSelection();
        selectedQuoteKey = quoteKeyOf(quoteEdit.get(target.cellKey)!.evidence.at(-1)!);
        syncViewer();
        viewer!.focusHighlight(selectedQuoteKey);

        },
      }));
    }
    updateQuoteAddBar(quoteAddHost, 'verify', textSelection.text, quoteAddReason(cell));
  }

  /** 保存中はセル単位で操作を止め、失敗したスナップショットだけを取り消す。 */
  async function saveQuotes(cellKey: string, quotes: readonly CellQuote[] | null): Promise<void> {
    const cell = findCell(cellKey);
    if (panelMode !== 'independent' && cell?.evidence != null && isCalculatedCell({ evidence: cell.evidence, quotes: cell.quotes })) return;
    if (quoteSaving.has(cellKey)) return;
    const resolved = quoteEdit.get(cellKey);
    const [fieldId, entityKey] = JSON.parse(cellKey) as [string, string];
    const metadata = { setId: generateUuid(), savedAt: now(), savedBy: data.annotator,
      annotator: data.annotator, annotatorType: data.annotatorType, studyId: data.study.studyId,
      fieldId, entityKey, schemaVersion: data.schemaVersion, baseRunId: resolved?.baseRunId ?? null };
    const rows = quotes === null ? [buildQuoteSetResetRow(metadata)] : buildQuoteSetRows({ ...metadata, quotes });
    quoteSaving.add(cellKey);
    quoteErrors.delete(cellKey);
    ownQuoteSets.push(...rows);
    refreshQuotes(cellKey);
    try {
      await options.onQuoteSetSave!(rows);
    } catch {
      ownQuoteSets = ownQuoteSets.filter((row) => row.setId !== metadata.setId);
      quoteErrors.set(cellKey, t('verify.quoteSaveError'));
    } finally {
      quoteSaving.delete(cellKey);
      refreshQuotes(cellKey);
    }
  }

  const handlers: VerificationFormHandlers = {
    onQuoteRemove(cellKey, quoteId) {
      if (editing !== null) return;
      void saveQuotes(cellKey, removeCellQuote(quoteEdit.get(cellKey)!.quotes, quoteId));
    },
    onQuoteTheme(cellKey, quoteId, theme) {
      if (editing !== null) return;
      void saveQuotes(cellKey, setCellQuoteTheme(quoteEdit.get(cellKey)!.quotes, quoteId, theme));
    },
    onQuoteReset(cellKey) {
      if (editing !== null) return;
      void saveQuotes(cellKey, null);
    },
    // ロック中タブの排他は verificationForm 側が担う（disabled ボタンにはリスナを付けない）
    onSelectTab(tab) {
      unanchoredWarning = null;
      activeTab = tab;
      focusedCellKey = computeInitialFocusKey(tab);
      selectedQuoteKey = null;
      editing = null;
      refreshForm();
      syncViewer();
      syncTextViewer();
    },
    onFocusCell(cellKey) {
      focusCell(cellKey, { jump: true, domFocus: false });
    },
    onAccept(cellKey) {
      const cell = findCell(cellKey);
      if (cell.evidence === null) {
        return;
      }
      // 引用が本文で確かめられていないセルは、1 回目の accept では確定せず注意を出す（issue #381）。
      // 警告を経た accept は Decisions.note に印を付けて監査証跡で識別できるようにする
      const derived = derivedCellView({ evidence: cell.evidence, quotes: cell.quotes }, cell.field.dataType);
      const reason = derived.kind === 'none' ? unanchoredReasonOf(displayedQuotesOf(cell)) : calculatedAcceptReason(derived);
      if (reason !== null && unanchoredWarning?.cellKey !== cellKey) {
        unanchoredWarning = { cellKey, reason };
        focusedCellKey = cellKey;
        refreshForm();
        return;
      }
      commit(
        cell,
        'accept',
        cell.evidence.notReported ? NOT_REPORTED_TOKEN : cell.evidence.value,
        reason === null ? null : reason === 'derivation'
          ? DERIVATION_WARNING_ACCEPT_NOTE_MARKER : UNANCHORED_ACCEPT_NOTE_MARKER,
      );
    },
    onStartEdit(cellKey, action) {
      if (quoteSaving.size > 0) return;
      unanchoredWarning = null;
      editing = { cellKey, action };
      focusedCellKey = cellKey;
      selectedQuoteKey = null;
      refreshForm();
      // 値入力へ即フォーカス（e キーの操作感。ui-flow.md §7）。enum 項目は入力欄ではなく
      // 許容値チップ列が出るため、先頭チップを着地先にする（issue #254）
      // 縦方向だけ見える位置へ動かす（右ペインを手でスクロールしてカードが画面外でも入力欄を見せる）
      const editTarget = formPane.querySelector<HTMLElement>('.verify__edit-input, .verify__enum-chip');
      /* istanbul ignore else -- 編集は表示中のセルからしか始まらず、直前の refreshForm が
         そのセルへ入力欄か許容値チップを必ず描くため、null になることはない（防御のみ） */
      if (editTarget !== null) {
        showAndFocusCell(editTarget);
      }
    },
    onConfirmEdit(cellKey, action, value, note) {
      const cell = findCell(cellKey);
      editing = null;
      const trimmed = value.trim();
      const saved = trimmed === '' ? null : trimmed;
      commit(cell, action, saved, note);
      // flow 図（mermaid）の保存時構文チェック（issue #109）: 警告表示のみで保存はブロック
      // しない（commit を先に済ませてから非同期チェックの結果だけを重ねる）
      if (saved !== null && isMermaidPreviewField(cell.field.fieldName)) {
        void warnOnMermaidSyntax(cell.cellKey, saved);
      }
    },
    onCancelEdit() {
      editing = null;
      refreshForm();
    },
    onNotReported(cellKey) {
      commit(findCell(cellKey), 'not_reported', NOT_REPORTED_TOKEN);
    },
    onConsultToggle(cellKey, note) {
      toggleConsult(cellKey, note);
    },
    onConsultNote(cellKey, note) {
      // メモの保存は印を付け直す形で追記する（最後の印イベントを採る畳み込みのため印は残る）
      recordConsult(cellKey, 'flag_consult', note);
    },
    onConsultNoteDraft(cellKey, value) {
      consultNoteDrafts.set(cellKey, value);
    },
    onConsultHintClose() {
      hideConsultHint();
      refreshForm();
    },
    onUndo(cellKey) {
      const cell = findCell(cellKey);
      if (cell.state.stack.length === 0) {
        return;
      }
      commit(cell, 'undo', undoRevertValue(cell.state));
    },
    onJump(cellKey) {
      selectedQuoteKey = resolvedQuoteKey(cellKey);
      ensureActiveDocumentForCell(selectedQuoteKey);
      syncTextViewer(selectedQuoteKey);
      // 文書とスニペットは両モードで同期し、PDF モードではハイライトへ移動する。
      // 移動先文書は切替済みのため、移動処理内の文書確認では再ロードされない。
      if (viewMode === 'pdf') {
        focusHighlightNowOrPending(selectedQuoteKey);
      }
    },
    onSearchQuote(quote, quoteKey) {
      if (quoteKey !== undefined) {
        selectedQuoteKey = quoteKey;
        ensureActiveDocumentForCell(quoteKey);
        syncTextViewer(quoteKey);
        if (viewerDocId !== activeDocumentId) {
          pendingQuoteSearch = quote;
          return;
        }
      }
      viewer?.search(quote);
    },
    onCycleMatch(cellKey) {
      cellKey = resolvedQuoteKey(cellKey);
      selectedQuoteKey = cellKey;
      // 切替ボタンは matchCount > 1 のセルにしか出ないため、対応するテキストマッチが必ず存在する
      const match = textMatchByCell.get(cellKey) as EvidenceTextMatch;
      const current = matchSelection.get(cellKey) ?? match.selectedIndex;
      matchSelection.set(cellKey, (current + 1) % match.occurrences.length);
      refreshForm();
      syncViewer();
      focusHighlightNowOrPending(cellKey);
      syncTextViewer(cellKey);
    },
    onRelocateQuote(cellKey) {
      void handleRelocateQuote(cellKey);
    },
    onExpandDecided(cellKey) {
      // コンパクト行は判定操作ボタンを含まないため、click 発火後の再構築で安全に展開できる
      expandedDecidedKey = cellKey;
      focusedCellKey = cellKey;
      selectedQuoteKey = null;
      refreshForm();
      ensureActiveDocumentForCell(cellKey);
      syncViewer();
      focusHighlightNowOrPending(cellKey);
      syncTextViewer();
      const element = findCellElement(cellKey);
      showAndFocusCell(element);
    },
    onCollapseDecided() {
      expandedDecidedKey = null;
      refreshForm();
    },
    onArmNameChange(index, name) {
      // フォームは armRows から描画され、change は同一描画世代の index しか渡さない
      (armRows[index] as DraftArm).armName = name;
    },
    onArmAddRow() {
      armRows.push({ armKey: nextArmKey(), armName: '' });
      refreshForm();
    },
    onArmRemoveRow(index) {
      armRows.splice(index, 1);
      refreshForm();
    },
    onArmConfirm(singleArm = false) {
      if (singleArm) {
        armRows = [{ armKey: nextArmKey(), armName: t('verify.armSingleName') }];
      }
      const trimmed = armRows.map((arm) => ({ armKey: arm.armKey, armName: arm.armName.trim() }));
      if (trimmed.length === 0) {
        armError = t('verify.armErrorNeedOne');
        refreshForm();
        return;
      }
      if (trimmed.some((arm) => arm.armName === '')) {
        armError = t('verify.armErrorEmptyName');
        refreshForm();
        return;
      }
      // 楽観反映（判定と同じ流儀）。永続化はサービス層へ委譲する
      armStructure = { version: (armStructure?.version ?? 0) + 1, arms: trimmed };
      armRows = trimmed.map((arm) => ({ ...arm }));
      armEditing = false;
      armError = null;
      outcomeError = null;
      // 一覧モードでは確定で一覧のアウトカムの空セルが現れ、セル 0 件のタブに初めてセルができる。
      // フォーカス中のセルが今のタブに無ければ、初期のフォーカス先を求め直す
      if (!currentTabModel().cells.some((cell) => cell.cellKey === focusedCellKey)) {
        focusedCellKey = computeInitialFocusKey(activeTab);
      }
      refreshForm();
      options.onArmConfirm?.(trimmed);
    },
    onArmRevise() {
      // 確定済みカードにしか「改訂」は出ないため armStructure は非 null
      armRows = (armStructure as ConfirmedArmStructure).arms.map((arm) => ({ ...arm }));
      armEditing = true;
      armError = null;
      refreshForm();
    },
    onArmCancelRevise() {
      armRows = (armStructure as ConfirmedArmStructure).arms.map((arm) => ({ ...arm }));
      armEditing = false;
      armError = null;
      refreshForm();
    },
    onOutcomeKeyChange(value) {
      outcomeKeyDraft = value;
      outcomeError = null;
    },
    onOutcomeTimeChange(value) {
      outcomeTimeDraft = value;
      outcomeError = null;
    },
    onOutcomeAdd() {
      const outcomeId = outcomeKeyDraft.trim();
      const time = outcomeTimeDraft.trim();
      if (outcomeId === '') {
        outcomeError = t('verify.outcomeKeyRequired');
        refreshForm();
        return;
      }
      let declarations: Decision[];
      try {
        declarations = buildOutcomeDeclarationDecisions({
          studyId: data.study.studyId,
          outcomeId,
          time: time === '' ? null : time,
          arms: (armStructure as ConfirmedArmStructure).arms,
          annotator: data.annotator,
          annotatorType: data.annotatorType,
          schemaVersion: data.schemaVersion,
          decidedAt: now(),
        });
      } catch (err) {
        outcomeError = String(err);
        refreshForm();
        return;
      }
      const existing = new Set(
        entityInstances('outcome_result', currentEvidence(), ownDecisions, { armStructure, outcomeList: data.outcomeList }),
      );
      const duplicate = declarations.find((decision) => existing.has(decision.entityKey));
      if (duplicate !== undefined) {
        outcomeError = t('verify.outcomeDuplicate', { key: duplicate.entityKey });
        refreshForm();
        return;
      }
      ownDecisions.push(...declarations);
      outcomeKeyDraft = nextOutcomeId(
        entityInstances('outcome_result', currentEvidence(), ownDecisions, { armStructure, outcomeList: data.outcomeList }),
      );
      outcomeTimeDraft = '';
      outcomeError = null;
      activeTab = 'outcome_result';
      const firstEntityKey = declarations[0]!.entityKey;
      const nextModel = currentTabModel();
      // 宣言を ownDecisions に追加済みなので、直後のセルモデルには必ず同じ entity_key が現れる
      focusedCellKey = nextModel.cells.find((cell) => cell.entityKey === firstEntityKey)!.cellKey;
      selectedQuoteKey = null;
      editing = null;
      refreshForm();
      syncViewer();
      syncTextViewer();
      options.onInstanceDeclare?.(declarations);
    },
    onRobEstimateKeyChange(value) {
      robEstKeyDraft = value;
      robEstError = null;
    },
    onRobEstimateDomainChange(value) {
      robEstDomainDraft = value;
      robEstError = null;
    },
    onRobEstimateAdd() {
      const model = robEstimateAddModel();
      /* istanbul ignore if -- 追加ボタンはフォーム（model 非 null）内にしか描画されず、
         パネル内状態のインスタンス・ドメインは減らないため実行時に null にはならない
         （ui-states.md の「outcome_result インスタンス 0 件」ケースの防御） */
      if (model === null) {
        robEstError = t('verify.robEstNoOutcome');
        refreshForm();
        return;
      }
      // セレクタの選択値は entityInstances / robDomainOptions 由来のため必ず有効なキーになる
      const entityKey = robEstimateEntityKeyOf(model.selectedDomain, model.selectedEstimate);
      const existing = entityInstances('rob_domain', currentEvidence(), ownDecisions, { outcomeList: data.outcomeList });
      if (existing.includes(entityKey)) {
        robEstError = t('verify.robEstDuplicate', { key: entityKey });
        refreshForm();
        return;
      }
      const declarations = buildRobEstimateDeclarationDecisions({
        studyId: data.study.studyId,
        domainId: model.selectedDomain,
        outcomeKey: model.selectedEstimate,
        annotator: data.annotator,
        annotatorType: data.annotatorType,
        schemaVersion: data.schemaVersion,
        decidedAt: now(),
      });
      ownDecisions.push(...declarations);
      robEstError = null;
      const nextModel = currentTabModel();
      // 宣言を ownDecisions に追加済みなので、直後のセルモデルには必ず同じ entity_key が現れる
      focusedCellKey = nextModel.cells.find((cell) => cell.entityKey === entityKey)!.cellKey;
      selectedQuoteKey = null;
      editing = null;
      refreshForm();
      syncViewer();
      syncTextViewer();
      options.onInstanceDeclare?.(declarations);
    },
    onToggleLayoutMode(mode) {
      setLayoutMode(mode);
    },
    onMoveUnit(delta) {
      moveToAdjacentUnit(delta);
    },
  };

  function refreshForm(): void {
    renderQuoteAdd();
    const doc = root.ownerDocument;
    const hadFocus = formPane.contains(doc.activeElement);
    // 要相談のメモ欄に入力中なら、作り直した後も同じセルのメモ欄へフォーカスを戻す（issue #425）
    const active = doc.activeElement;
    const typingConsultKey = active instanceof HTMLInputElement && active.classList.contains('verify__consult-note')
      ? (active.dataset['cellKey'] as string) : null; // メモ欄は必ず data-cell-key を持つ（renderConsultNote）
    // フォームペイン全体を作り直すためスクロール位置が 0 へクランプされる。退避して復元する
    const savedScrollTop = formPane.scrollTop;
    const tabModel = currentTabModel();
    const model: VerificationFormModel = {
      tabs,
      activeTab,
      tabModel,
      focusedCellKey,
      editing,
      recentDecidedKey,
      expandedDecidedKey,
      highlightInfo: highlightInfo(),
      quoteEdit,
      // 「本文内を検索」は表示中文書に対して走る。フォーカスは出所文書へ切替わるため、
      // 表示中文書のテキスト層有無で出し分ける（v0.10 フェーズ 3。extracted_texts 基準）
      canSearchText: activeDocument().extractedPages.some((page) => page.text !== ''),
      armCard: armRequired
        ? {
            editing: armEditing,
            rows: armRows,
            confirmedVersion: armStructure?.version ?? null,
            error: armError,
            mode: panelMode,
          }
        : null,
      outcomeAdd:
        activeTab === 'outcome_result' && armStructure !== null && data.outcomeList == null && !needsOutcomeMigration
          ? { outcomeKey: outcomeKeyDraft, time: outcomeTimeDraft, error: outcomeError }
          : null,
      robEstimateAdd: robEstimateAddModel(),
      armLocked: armLocked(),
      progress: verificationProgress(data.fields, currentEvidence(), ownDecisions, { armStructure, outcomeList: data.outcomeList }),
      layoutMode,
      consistencyNotApplicable: activeTab === 'outcome_result' && !hasConsistencyTargetFields(tabModel),
      focusCard: layoutMode === 'focus' ? buildFocusCardModel() : null,
      mode: panelMode,
      // 決定論的な数値整合性チェック（issue #65）: 判定・編集のたびに refreshForm が
      // 呼ばれるためここで再計算する（古い警告のキャッシュ持ち越しを防ぐ）
      consistencyWarnings: collectConsistencyWarnings(tabModel),
      consistencyCoverage: activeTab === 'outcome_result' ? collectConsistencyCoverage(tabModel) : new Map(),
      // RoB 2 SQ アルゴリズム提案（issue #61）: 同じく判定・編集のたびに再計算する
      robAlgorithmInfo: collectRobAlgorithmInfo(tabModel),
      // relocate-quote（issue #94）: ボタン表示可否 + セルごとの実行状態
      canRelocateQuote,
      relocateStatus,
      // flow 図（mermaid）の保存時構文チェック警告（issue #109）
      mermaidWarnings,
      // enum 項目の許容値チップ・許容値外警告（issue #254）
      enumCandidates: data.enumCandidates,
      canEditSchema: data.canEditSchema,
      consultFlags: new Map([...activeConsultFlags(ownDecisions).values()].map((flag) => [cellKeyOf(flag.fieldId, flag.entityKey), flag])),
      consultHintCellKey: consultHintCellKey(),
      consultNoteDrafts,
      unanchoredAcceptWarning: unanchoredWarning,
    };
    progressListener?.(model.progress);
    // heightSplitter（issue #193）は refreshForm のたびに作り直される内容の末尾へ
    // 常に再付与する（sticky 配置で bottom:0 に固定され続ける）
    const form = renderVerificationForm(model, handlers);
      if (activeTab === 'outcome_result' && needsOutcomeMigration) {
        form.prepend(el('a', { text: t('schema.migrationLink'), attributes: { href: '#/schema?outcomes' } }));
      }
    if (activeTab === 'outcome_result' && data.outcomeList != null) {
      if (outcomeAdd !== null) {
        form.append(outcomeAdd.root);
      }
      if (!options.pilot) {
        form.prepend(renderOutcomeSchemaNotice('verify', data.canEditSchema === true));
      }
      if (panelMode !== 'independent') {
        const candidates = outcomeListCandidates(data.study.studyId, currentEvidence(), data.fields, data.outcomeList);
        if (candidates.length > 0) {
          form.append(renderOutcomeCandidates('verify', candidates,
            (evidence) => handlers.onJump(quoteKeyOf(evidence)), data.canEditSchema === true, options.pilot,
            outcomeAdd === null ? undefined : (candidate) => outcomeAdd.addCandidate(candidate.id, candidate.name ?? candidate.id,
              candidates.map((other) => other.id))));
        }
      }
    }
    formPane.replaceChildren(form, heightSplitter);
    formPane.scrollTop = savedScrollTop;
    applyReadOnlyState();
    const consultNote = typingConsultKey === null ? undefined
      : [...formPane.querySelectorAll<HTMLInputElement>('.verify__consult-note')]
        .find((input) => input.dataset['cellKey'] === typingConsultKey);
    if (consultNote !== undefined) {
      consultNote.focus({ preventScroll: true });
      consultNote.setSelectionRange(consultNote.value.length, consultNote.value.length);
    } else if (hadFocus && focusedCellKey !== null && editing === null && !tabLocked(activeTab)) {
      // 復元したスクロール位置を尊重しつつ（preventScroll）、フォーカスセルが画面外なら最小移動で見せる
      const element = findCellElement(focusedCellKey);
      showAndFocusCell(element, true);
    }
  }

  // 右列の要素（セル・編集欄）を縦方向だけ見える位置へ動かしてフォーカスする。狭い窓幅では
  // ページ全体が横にはみ出しているため、素の scrollIntoView / focus だとページごと横へ動き、
  // 左の PDF が隠れる（issue #366）。横位置はページ・右ペインとも呼ぶ前の値へ戻す
  function showAndFocusCell(element: HTMLElement, focusFirst = false): void {
    const page = element.ownerDocument.documentElement;
    const pageLeft = page.scrollLeft;
    const formLeft = formPane.scrollLeft;
    if (focusFirst) element.focus({ preventScroll: true });
    element.scrollIntoView?.({ block: 'nearest' });
    if (!focusFirst) element.focus({ preventScroll: true });
    page.scrollLeft = pageLeft;
    formPane.scrollLeft = formLeft;
  }

  /**
   * セルへフォーカスを移す。同一タブ内はフォーム再構築なしのクラス切替に留める
   * （focusin → 再構築だと直後の click がキャンセルされるため）
   */
  function focusCell(
    cellKey: string,
    behavior: { jump: boolean; domFocus: boolean; quoteKey?: string },
  ): void {
    if (cellKey === focusedCellKey) {
      return;
    }
    clearUnanchoredWarning();
    const tab = tabOfCell(cellKey);
    if (tab === null || tabLocked(tab)) {
      // ロック中のタブへはジャンプしない（ハイライトクリック経由。群構成の確定が先）
      return;
    }
    focusedCellKey = cellKey;
    selectedQuoteKey = behavior.quoteKey ?? null;
    // 判定済みブロックのコンパクト行へ着地するとき（ビューアクリック / j・k / ディープリンク）は
    // 展開して通常カードを見せる。コンパクト行は focusin リスナを持たないため、
    // ここでの再構築が click をキャンセルする経路は通常カードの focusin だけに限られ、
    // その場合は下の else（クラス切替のみ）を通る。判定済みブロックはリストモード限定の概念
    const target = buildTabModel(tab, data.fields, currentEvidence(), ownDecisions, {
      armStructure,
      outcomeList: data.outcomeList,
    }).cells.find((cell) => cell.cellKey === cellKey) as VerificationCell;
    const expand =
      layoutMode === 'list' &&
      target.state.status !== 'unverified' &&
      cellKey !== recentDecidedKey &&
      expandedDecidedKey !== cellKey;
    if (expand) {
      expandedDecidedKey = cellKey;
    }
    if (tab !== activeTab) {
      activeTab = tab;
      editing = null;
      refreshForm();
    } else if (layoutMode === 'focus' || expand) {
      // フォーカスモードは常に単一の詳細ストリップを再構築する必要があるため、
      // クラス切替（applyFocusClasses）だけでは新しいセルの内容を描けない
      refreshForm();
    } else {
      applyFocusClasses();
      renderQuoteAdd();
    }
    // 別文書由来のセルなら出所 PDF へ自動切替してからハイライトへ（v0.10 フェーズ 3）
    ensureActiveDocumentForCell(behavior.quoteKey ?? cellKey);
    syncViewer();
    syncTextViewer();
    if (behavior.jump) {
      // 項目フォーカス → 該当ハイライトへスクロール + 強調（requirements.md §4.2）
      focusHighlightNowOrPending(cellKey);
    }
    if (behavior.domFocus) {
      const element = findCellElement(cellKey);
      showAndFocusCell(element);
    }
  }

  /**
   * ?entity= ディープリンクの着地（ui-states.md §3 `#/verify`）。
   * entity の属するタブへ切替えて先頭セルへスクロール・フォーカスする。
   * 存在しない entity_key・ロック中のタブに属する entity は無視して通常表示のまま
   */
  function focusEntity(entityKey: string): void {
    for (const tab of tabs) {
      if (tabLocked(tab)) {
        continue;
      }
      const model = buildTabModel(tab, data.fields, currentEvidence(), ownDecisions, {
        armStructure,
        outcomeList: data.outcomeList,
      });
      const cell = model.cells.find((candidate) => candidate.entityKey === entityKey || candidate.cellKey === entityKey);
      if (cell === undefined) {
        continue;
      }
      if (cell.cellKey !== focusedCellKey) {
        focusCell(cell.cellKey, { jump: true, domFocus: true });
      } else {
        // 初期フォーカスと同一セル（study の先頭など）でもスクロール・フォーカスは行う
        const element = findCellElement(cell.cellKey);
        showAndFocusCell(element);
      }
      return;
    }
  }

  /**
   * flow 図（mermaid）の編集保存に伴う構文チェック（issue #109・ui-states.md §3）。
   * mermaid チャンクの遅延ロードを含むため非同期で走らせ、エラーのときだけ警告を貼って
   * フォームを描き直す（valid なら何も出さない。保存はどちらでも既に完了している）
   */
  async function warnOnMermaidSyntax(cellKey: string, source: string): Promise<void> {
    const result = await parseMermaid(source);
    if (result.valid) {
      return;
    }
    mermaidWarnings.set(cellKey, result.error);
    refreshForm();
  }

  /** 要相談の印イベントを追記する（値の判定スタックとは独立。issue #401 / #425） */
  function recordConsult(cellKey: string, action: 'flag_consult' | 'unflag_consult', note: string | null): void {
    const cell = findCell(cellKey);
    consultNoteDrafts.delete(cellKey);
    const decision: Decision = {
      decidedAt: now(), decidedBy: data.annotator, studyId: data.study.studyId,
      fieldId: cell.field.fieldId, entityKey: cell.entityKey, annotator: data.annotator,
      annotatorType: data.annotatorType, schemaVersion: data.schemaVersion,
      action, value: cell.state.value, note,
      ...seenEvidenceOf(panelMode === 'independent' ? { evidence: null, quotes: [] } : cell),
    };
    ownDecisions.push(decision);
    refreshForm();
    options.onDecision(decision);
  }

  function isConsultFlagged(cellKey: string): boolean {
    return [...activeConsultFlags(ownDecisions).values()]
      .some((flag) => cellKeyOf(flag.fieldId, flag.entityKey) === cellKey);
  }

  /** 要相談の付け外し（トグル・キー q 共通） */
  function toggleConsult(cellKey: string, note: string | null): void {
    // トグルを見つけて押したので、初回案内はもう要らない（issue #425）
    hideConsultHint();
    recordConsult(cellKey, isConsultFlagged(cellKey) ? 'unflag_consult' : 'flag_consult', note);
  }

  /**
   * キー q の対象セル（issue #425）。フォーカス中のセルが確定済みならそのセル、
   * 未検証なら直前に確定したセル。どちらも当てはまらなければ null
   */
  function consultKeyTarget(focused: string): string | null {
    const usable = (key: string): boolean => {
      const cell = currentTabModel().cells.find((candidate) => candidate.cellKey === key);
      return cell !== undefined && (cell.state.status !== 'unverified' || isConsultFlagged(key));
    };
    if (usable(focused)) return focused;
    if (recentDecidedKey !== null && usable(recentDecidedKey)) return recentDecidedKey;
    return null;
  }

  function commit(
    cell: VerificationCell,
    action: DecisionAction,
    value: string | null,
    note: string | null = null,
  ): void {
    if (isMermaidPreviewField(cell.field.fieldName)) {
      // mermaid 構文チェック警告は「直近に保存した値」に対する表示のため、次の判定
      // （undo・未報告・再編集を含む）で一旦消す（エラーが残る値なら onConfirmEdit 側の
      // 再チェックが貼り直す）
      mermaidWarnings.delete(cell.cellKey);
    }
    unanchoredWarning = null;
    const decision: Decision = {
      decidedAt: now(),
      decidedBy: data.annotator,
      studyId: data.study.studyId,
      fieldId: cell.field.fieldId,
      entityKey: cell.entityKey,
      annotator: data.annotator,
      annotatorType: data.annotatorType,
      schemaVersion: data.schemaVersion,
      action,
      value,
      note,
      ...seenEvidenceOf(panelMode === 'independent' ? { evidence: null, quotes: [] } : cell),
    };
    ownDecisions.push(decision);
    // 判定済みブロックの制御: 直近判定の 1 件だけ元の位置へ残す（見直し・戻す (z) 用）。
    // undo でセルがまだ判定済みのまま（判定が積み重なっている）なら展開を維持して連続 undo を可能にする
    if (action === 'undo') {
      recentDecidedKey = null;
      // undo を積んだ直後のため、このセルの状態エントリは必ず存在する
      const state = deriveCellStates(ownDecisions).get(cell.cellKey) as CellState;
      expandedDecidedKey = state.status === 'unverified' ? null : cell.cellKey;
    } else {
      recentDecidedKey = cell.cellKey;
      expandedDecidedKey = null;
      // 初めて値を確定したときに「要相談」の案内を出す（issue #425）。閉じるまで直近判定に付いて回る
      if (consultHintSeen === false) {
        consultHintVisible = true;
      }
    }
    // 判定後は次の未判定セルへ自動遷移する（j キーの手動送りを不要に）。
    // 全セル判定済み・undo（取り消し直後に同じセルで再判定するため）は現在セルに留まる
    let movedTo: string | null = null;
    if (action !== 'undo') {
      if (layoutMode === 'focus') {
        // 同一ユニット内の次の未判定セル → 無ければ次の未判定ユニットの最初の未判定セル。
        // cell は判定直前までフォーカスされていたセルのため、必ずどこかのユニットに属する
        const units = focusUnitsOf(activeTab);
        const currentUnit = unitOfCell(units, cell.cellKey) as FocusUnit;
        movedTo = nextPendingCellInUnit(currentUnit, cell.cellKey);
        if (movedTo === null) {
          const nextUnit = nextPendingUnit(units, currentUnit.unitKey);
          movedTo = nextUnit === null ? null : nextPendingCellInUnit(nextUnit, null);
        }
      } else {
        const cells = currentTabModel().cells;
        const currentIndex = cells.findIndex((candidate) => candidate.cellKey === cell.cellKey);
        movedTo = nextUndecidedKey(cells, currentIndex + 1);
      }
    }
    focusedCellKey = movedTo ?? cell.cellKey;
    selectedQuoteKey = null;
    refreshForm();
    syncViewer();
    syncTextViewer();
    if (movedTo !== null) {
      // PDF ハイライトも遷移先へ追従（f キーと同じ体験）+ セル DOM を可視化・フォーカス。
      // 遷移先が別文書由来なら出所 PDF へ切替えてから（v0.10 フェーズ 3）
      ensureActiveDocumentForCell(movedTo);
      focusHighlightNowOrPending(movedTo);
      const element = findCellElement(movedTo);
      showAndFocusCell(element);
    }
    options.onDecision(decision);
  }

  function moveFocus(delta: number): void {
    // 表示順（未判定 + 直近判定 → 判定済みブロック）で移動する
    const cells = displayCells();
    if (cells.length === 0) {
      return;
    }
    // フォーカス未設定（findIndex = -1）は delta によらず先頭へ寄せる（clamp で吸収）
    const index = cells.findIndex((cell) => cell.cellKey === focusedCellKey);
    const next = Math.min(Math.max(index + delta, 0), cells.length - 1);
    const cell = cells[next] as VerificationCell;
    focusCell(cell.cellKey, { jump: true, domFocus: true });
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (!root.isConnected || editing !== null || tabLocked(activeTab)) {
      return;
    }
    // 読み取り専用中（issue #248）はキーボードショートカットでも判定を続けられないようにする
    // （ボタンの disabled だけだと、キーボード操作は document 直付けのリスナのため素通りしてしまう）
    if (readOnlyState) {
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement
    ) {
      return;
    }
    // ペインサイズ調整スプリッタ（issue #193）にフォーカスがあるときは、そちら側の
    // 矢印キー操作（比率・高さ調整）を優先し、判定ショートカット（j/k/a/e 等）を誤爆させない
    if (target === widthSplitter || target === heightSplitter) {
      return;
    }
    if (event.shiftKey) {
      // フォーカスモードの Shift+J / Shift+K（前後ユニットへ移動）だけを許可する。
      // それ以外の Shift 併用（誤爆防止）は無視する
      if (layoutMode === 'focus' && (event.key === 'J' || event.key === 'K')) {
        event.preventDefault();
        moveToAdjacentUnit(event.key === 'J' ? 1 : -1);
      }
      return;
    }
    switch (event.key) {
      case 'j':
      case 'ArrowDown':
        event.preventDefault();
        if (layoutMode === 'focus') {
          moveFocusInUnit('row', 1);
        } else {
          moveFocus(1);
        }
        return;
      case 'k':
      case 'ArrowUp':
        event.preventDefault();
        if (layoutMode === 'focus') {
          moveFocusInUnit('row', -1);
        } else {
          moveFocus(-1);
        }
        return;
      case 'h':
      case 'ArrowLeft':
        if (layoutMode === 'focus') {
          event.preventDefault();
          moveFocusInUnit('col', -1);
        }
        return;
      case 'l':
      case 'ArrowRight':
        if (layoutMode === 'focus') {
          event.preventDefault();
          moveFocusInUnit('col', 1);
        }
        return;
      default:
        break;
    }
    if (focusedCellKey === null) {
      return;
    }
    // 押しっぱなしで警告を通過したり、次のセルへ判定を連続保存したりしないようにする
    if (event.repeat && ['a', 'e', 'x', 'n', 'z', 'q'].includes(event.key)) {
      return;
    }
    switch (event.key) {
      case 'a':
        event.preventDefault();
        // 独立入力モードは AI 値が無いため承認を無効化する（design §5.2）
        if (panelMode !== 'independent') {
          handlers.onAccept(focusedCellKey);
        }
        break;
      case 'e':
        event.preventDefault();
        handlers.onStartEdit(focusedCellKey, 'edit');
        break;
      case 'x':
        event.preventDefault();
        // 独立入力モードは AI 値が無いため棄却を無効化する（design §5.2）
        if (panelMode !== 'independent') {
          handlers.onStartEdit(focusedCellKey, 'reject');
        }
        break;
      case 'n':
        event.preventDefault();
        handlers.onNotReported(focusedCellKey);
        break;
      case 'z':
        event.preventDefault();
        // フォーカスモードは直近判定セルへ z を効かせる（ユニットをまたいでも undo できる）。
        // リストモードは従来どおりフォーカス中セルへ
        handlers.onUndo(layoutMode === 'focus' ? (recentDecidedKey ?? focusedCellKey) : focusedCellKey);
        break;
      case 'f':
        event.preventDefault();
        handlers.onJump(focusedCellKey);
        break;
      case 'q': {
        // 要相談の付け外し（issue #425）。確定済みのセルが無ければ何もしない
        event.preventDefault();
        const target = consultKeyTarget(focusedCellKey);
        if (target !== null) {
          toggleConsult(target, null);
        }
        break;
      }
      default:
        break;
    }
  }

  const ownerDoc = root.ownerDocument;
  ownerDoc.addEventListener('keydown', handleKeydown);

  focusedCellKey = computeInitialFocusKey(activeTab);
  // 初期フォーカスセルの出所文書を表示（study の先頭は通常 article。別文書なら切替）。
  // ensureActiveDocumentForCell が切替えた場合はその中で PDF ロードも始まっているため、
  // ここでの初期ロードは二重に始めない
  const switchedInitially =
    focusedCellKey !== null && ensureActiveDocumentForCell(focusedCellKey);
  if (!switchedInitially) {
    renderActiveDocumentChrome();
    loadActiveDocumentPdf();
  }
  refreshForm();
  syncViewer();
  syncTextViewer();

  return {
    root,
    setProgressListener(listener) {
      progressListener = listener;
      listener?.(verificationProgress(data.fields, currentEvidence(), ownDecisions, { armStructure, outcomeList: data.outcomeList }));
    },
    showCitationHighlight(citation) {
      if (
        panelMode === 'independent' ||
        citation.documentId === null ||
        !data.documents.some((view) => view.document.documentId === citation.documentId)
      )
        return;
      citationHighlight = citation;
      setViewMode('pdf');
      setActiveDocument(citation.documentId);
      syncViewer();
      focusHighlightNowOrPending(`ask-paper:${citation.documentId}`);
    },
    focusEntity,
    scrollFocusedIntoView() {
      // issue #51: #/pilot 埋め込み文脈ではパネルの手前に「過去のパイロット結果」「抽出が
      // 完了しました」等のコンテンツが並び、#/verify 単独画面よりスクロール距離が長くなりがち。
      // フォーカス中セル（フォームペイン側）だけを可視化すると、PDF ペインのツールバー
      // （ズームコントロール含む）が画面外に残ったままになり得るため、まずパネル全体の
      // 先頭（= 両ペインのツールバー行）を画面内へ入れてから、フォーカス中セルを微調整する
      const page = root.ownerDocument.documentElement;
      const pageLeft = page.scrollLeft;
      const formLeft = formPane.scrollLeft;
      root.scrollIntoView?.({ block: 'start' });
      const element = [...formPane.querySelectorAll<HTMLElement>('.verify__cell')].find(
        (node) => node.dataset['cellKey'] === focusedCellKey,
      );
      element?.scrollIntoView?.({ block: 'nearest' });
      page.scrollLeft = pageLeft;
      formPane.scrollLeft = formLeft;
    },
    syncPaneLayoutMeasurements() {
      applyPaneLayout();
    },
    setReadOnly(readOnly: boolean) {
      readOnlyState = readOnly;
      applyReadOnlyState();
      renderQuoteAdd();
    },
    dispose() {
      ownerDoc.removeEventListener('keydown', handleKeydown);
      // issue #193 レビュー指摘 R3: パネルは study 切替のたびに作り直される
      // （createVerificationPanel が毎回呼ばれる）ため、resize リスナを解除しないとリークする
      panelWindow?.removeEventListener('resize', handleWindowResize);
    },
  };
}

// ---------------------------------------------------------------------------
// ストア再描画との整合（view は純粋関数のまま、パネルの生存期間だけここで管理する）
// ---------------------------------------------------------------------------

let cachedPanel: {
  data: VerificationData;
  /**
   * パネル生成時の表示言語（issue #93）。言語切替では VerificationData の参照が変わらず、
   * さらに #/verify 再入場は bootstrap の alreadyShown ガードで再読込しないため、参照比較だけでは
   * キャッシュ済み DOM（判定ボタン・タブ・バナー・左ペインのツールバー等）が旧言語のまま残る。
   * 生成時言語をスタンプし、現在言語と異なればキャッシュを破棄して作り直す
   */
  language: UiLanguage;
  handle: VerificationPanelHandle;
  /** 適用済みの ?entity=（同じ値の再描画でフォーカスを奪い直さないための記録） */
  appliedFocusEntity: string | null;
} | null = null;

/**
 * 同じ VerificationData 参照 + 同じ表示言語に対しては同一パネル（DOM / 判定の楽観状態）を返す。
 * データが差し替わった・表示言語が切り替わったら古いパネルを破棄して作り直す。
 * focusEntityKey は値が変わったときだけ focusEntity を呼ぶ（ストア再描画では発火しない）
 */
export function renderCachedVerificationPanel(options: VerificationPanelOptions): HTMLElement {
  const focusEntityKey = options.focusEntityKey ?? null;
  if (
    cachedPanel === null ||
    cachedPanel.data !== options.data ||
    cachedPanel.language !== getUiLanguage()
  ) {
    cachedPanel?.handle.dispose();
    const handle = createVerificationPanel(options);
    cachedPanel = {
      data: options.data,
      language: getUiLanguage(),
      handle,
      appliedFocusEntity: null,
    };
    if (focusEntityKey === null) {
      // ?entity= 指定時は下の focusEntity 適用に任せる。未指定時のみ初期フォーカスセルを可視化する。
      // render 時点ではパネルが DOM 未接続のため、接続後（microtask）にスクロールする
      queueMicrotask(() => {
        if (cachedPanel?.handle === handle) {
          handle.scrollFocusedIntoView();
        }
      });
    }
  }
  // ペインサイズ調整の aria-value* / basis を実測へ同期する（issue #193 レビュー指摘 P2）。
  // 新規生成時とキャッシュ再利用時の**両方**で必要になるため、if の外（毎回通る場所）に置く:
  // - 新規生成時: createVerificationPanel 内の初回 applyPaneLayout() は DOM 未接続の時点で走るため、
  //   getBoundingClientRect() が 0 を返して実寸とずれた値（高さの実用下限 240 等）が入る
  // - キャッシュ再利用時: #/verify → 別ルート → ウィンドウリサイズ → #/verify と戻ると、
  //   detach 中の resize ハンドラがゼロ寸法を測って aria-valuenow="240" 等を書き込む。
  //   その後は同じキャッシュを返すだけなので、ここで呼び直さないとずれが残り続ける
  // タイミングは scrollFocusedIntoView と同じ「呼び出し側が root を接続し終えた後の microtask」
  const syncTarget = cachedPanel.handle;
  syncTarget.setProgressListener(options.onProgressChange);
  queueMicrotask(() => {
    if (cachedPanel?.handle === syncTarget) {
      syncTarget.syncPaneLayoutMeasurements();
    }
  });
  // 読み取り専用状態（issue #248）: syncPaneLayoutMeasurements と異なり DOM 接続を要さない
  // 属性の付け外しのため、microtask を挟まず毎回同期で反映する（新規生成時はコンストラクタ内の
  // 初回 refreshForm で既に options.readOnly が適用済みだが、キャッシュ再利用時は
  // このパスでしか状態が更新されないため、if の外（毎回通る場所）に置く）
  syncTarget.setReadOnly(options.readOnly ?? false);
  if (focusEntityKey !== cachedPanel.appliedFocusEntity) {
    cachedPanel.appliedFocusEntity = focusEntityKey;
    if (focusEntityKey !== null) {
      // render 時点ではパネルが DOM 未接続（スクロール・フォーカス不能）のため、
      // 呼び出し側が接続し終えた後（microtask）に適用する
      const handle = cachedPanel.handle;
      queueMicrotask(() => {
        if (cachedPanel?.handle === handle) {
          handle.focusEntity(focusEntityKey);
        }
      });
    }
  }
  return cachedPanel.handle.root;
}

/** テスト・プロジェクト切替時の後始末 */
export function disposeVerificationPanelCache(): void {
  cachedPanel?.handle.dispose();
  cachedPanel = null;
}

/** 表示中の検証パネルへ質問の一時引用を渡す。別 study の古いコールバックは無視する。 */
export function showVerificationCitation(studyId: string, citation: AnchoredCitation): void {
  if (cachedPanel?.data.study.studyId === studyId)
    cachedPanel.handle.showCitationHighlight(citation);
}
