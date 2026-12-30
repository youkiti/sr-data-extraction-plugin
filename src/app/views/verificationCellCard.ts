// 検証セルカード（S6 / S8 共通の判定カード。requirements.md §4.2）。
// verificationForm.ts（リストモード）と verificationFocusCard.ts（issue #38 フォーカスモードの
// 詳細ストリップ）の双方から使う純 render を切り出したモジュール。renderCell 自体の見た目・挙動は
// 変更せず、参照する状態・ハンドラを実際に使う分だけへ最小化した型（CellCardModel /
// CellCardHandlers）を公開する — VerificationFormModel / VerificationFormHandlers は
// フィールドを維持したまま構造的にこの部分型を満たすため、呼び出し側の変更は不要
import { formatFieldValue } from '../../lib/formatFieldValue';
import type { Decision } from '../../domain/decision';
import type { CellQuote, ResolvedCellQuotes } from '../../domain/quoteSet';
import type { AnchorStatus } from '../../domain/anchor';
import type { Evidence } from '../../domain/evidence';
import { NOT_REPORTED_TOKEN } from '../../domain/annotation';
import { isMultiSelectField, splitPipeList } from '../../domain/multiSelect';
import { renderMultiEnumChoiceEditor } from './multiEnumChoiceEditor';
import type { VerificationCell } from '../../features/verification/cells';
import type { CellStatus } from '../../features/verification/cellState';
import { quoteKeyOf } from '../../features/verification/evidenceBundles';
import { derivedCellView, hasDerivationWarning, isCalculatedCell } from '../../features/verification/derivedCell';
import {
  isMermaidPreviewField,
  renderMermaid,
} from '../../features/verification/mermaidPreview';
import type { RobAlgorithmInfo } from '../../features/verification/robAlgorithm';
import type { UnanchoredReason } from '../../features/verification/unanchoredAccept';
import { collectOtherValues } from '../../features/verification/enumOptions';
import { getUiLanguage, t, type MessageKey } from '../../lib/i18n';
import { parseSignalingQuestion } from '../../lib/rob/parseSignalingQuestion';
import { SQ_TRANSLATIONS_JA } from '../../lib/rob/sqTranslationsJa';
import { el } from '../ui/dom';
import { renderAllowedValuesNote, renderEnumChoiceEditor } from './enumChoiceEditor';

/** セルに対応するハイライトの表示情報（0 件 = ハイライトなし → フォールバック UI） */
export interface CellHighlightInfo {
  matchCount: number;
  matchIndex: number;
}

/** 有効な引用とセル単位の保存状態。 */
export interface QuoteEditState extends ResolvedCellQuotes {
  evidence: Evidence[];
  saving: boolean;
  error: string | null;
}

/** renderCell が実際に参照する最小の状態 */
export interface CellCardModel {
  quoteEdit?: ReadonlyMap<string, QuoteEditState>;
  focusedCellKey: string | null;
  /** 値入力中のセル（edit = AI 値の修正 / reject = 棄却して手入力） */
  editing: { cellKey: string; action: 'edit' | 'reject' } | null;
  /** 判定済みブロック内で展開表示中のセル。null = 展開なし（フォーカスモードの詳細ストリップは常に null） */
  expandedDecidedKey: string | null;
  highlightInfo: ReadonlyMap<string, CellHighlightInfo>;
  /** テキスト層があるとき true（false なら「本文内を検索」を出さない） */
  canSearchText: boolean;
  /**
   * 検証パネルの入力モード（独立二重レビュー機能。design §5.2）。省略時は 'review'。
   * 'independent'（reviewer_independent）は Evidence quote・ハイライト・AI 値の表示・
   * accept / reject 操作を描画しない（AI 抽出を一切見せない盲検レビュー）
   */
  mode?: 'review' | 'independent';
  /**
   * 決定論的な数値整合性チェック（issue #65）の警告。cellKey → メッセージ一覧。
   * verificationPanel が judgment/state 変更のたびに collectConsistencyWarnings で再計算する
   */
  consistencyWarnings: ReadonlyMap<string, string[]>;
  /**
   * RoB 2 signaling question からのアルゴリズム提案（issue #61）。cellKey → 情報。
   * verificationPanel が judgment/state 変更のたびに collectRobAlgorithmInfo で再計算する。
   * rob_domain タブの judgement セル以外は該当エントリを持たない
   */
  robAlgorithmInfo: ReadonlyMap<string, RobAlgorithmInfo>;
  /**
   * relocate-quote（issue #94）: 「AI で再特定」ボタンを出すか。
   * options.onRelocateQuote が注入されていないパネル（そもそも配線していない画面）では
   * false になる。実際にボタンが出る条件はさらにセル側の anchor_status === 'failed' も要る
   * （renderQuote 参照）。省略時 false（既存フィクスチャの互換のため optional）
   */
  canRelocateQuote?: boolean;
  /**
   * relocate-quote の実行状態（issue #94）。cellKey → 'running'（実行中）/
   * 'not_found'（直近の再特定で見つからなかった）。値が無いセルは通常表示（ボタンのみ）。
   * 省略時は空扱い（既存フィクスチャの互換のため optional）
   */
  relocateStatus?: ReadonlyMap<string, 'running' | 'not_found'>;
  /**
   * flow 図（mermaid）の編集保存に伴う構文チェック警告（issue #109）。cellKey → 理由。
   * verificationPanel が保存時に parseMermaid で検査し、エラーのときだけ載せる
   * （警告表示のみで保存はブロックしない。ui-states.md §3）。省略時は空扱い
   */
  mermaidWarnings?: ReadonlyMap<string, string>;
  /**
   * enum 項目の「その他（自由入力）」候補（issue #254）。field_id → 過去入力値。
   * サービス層が buildEnumCandidates で作り（annotator × annotator_type 完全一致 = 盲検保護）、
   * verificationPanel が VerificationData からそのまま渡す。省略時は空扱い
   */
  enumCandidates?: ReadonlyMap<string, readonly string[]>;
  /**
   * 「許容値外」警告に `#/schema` 導線を出してよいか（issue #254）。owner のみ true。
   * 省略時 false = 導線を出さない（フェイルセーフ）
   */
  canEditSchema?: boolean;
  /** 自分のセルごとの有効な要相談イベント。値の判定とは独立。 */
  consultFlags?: ReadonlyMap<string, Decision>;
  /**
   * 「要相談」の初回案内を横に出すセル（issue #425）。null / 省略 = 出さない。
   * パネルが「初めて値を確定した」ときに直近判定セルのキーを入れ、閉じるまで付いて回る
   */
  consultHintCellKey?: string | null;
  /**
   * 要相談のメモ欄の書きかけ（issue #425）。cellKey → 入力中の文字。判定の保存や PDF の読込で
   * フォームが作り直されても、入力中のメモを失わないようにパネルが持つ。省略時は空扱い
   */
  consultNoteDrafts?: ReadonlyMap<string, string>;
  /**
   * 照合できなかった引用のセルで 1 回目の accept を受けたときの警告（issue #381）。
   * 対象セルと理由。もう一度 accept すると確定する。別のセルへ移る・他の判定で消える。
   * 省略時 null = 警告なし
   */
  unanchoredAcceptWarning?: { cellKey: string; reason: UnanchoredReason } | null;
}

/** renderCell が実際に呼び出す最小のハンドラ集合 */
export interface CellCardHandlers {
  onQuoteRemove?(cellKey: string, quoteId: string): void;
  onQuoteTheme?(cellKey: string, quoteId: string, theme: string): void;
  onQuoteReset?(cellKey: string): void;
  onFocusCell(cellKey: string): void;
  onAccept(cellKey: string): void;
  onStartEdit(cellKey: string, action: 'edit' | 'reject'): void;
  onConfirmEdit(
    cellKey: string,
    action: 'edit' | 'reject',
    value: string,
    note: string | null,
  ): void;
  onCancelEdit(): void;
  onNotReported(cellKey: string): void;
  onUndo(cellKey: string): void;
  onConsultToggle?(cellKey: string, note: string | null): void;
  /** 印が付いたセルのメモを保存する（issue #425。flag_consult を同じ note で追記し直す） */
  onConsultNote?(cellKey: string, note: string | null): void;
  /** メモ欄の入力のたびに書きかけを渡す（issue #425。作り直しで消えないようパネルが保持する） */
  onConsultNoteDraft?(cellKey: string, value: string): void;
  /** 「要相談」の初回案内を閉じる（issue #425） */
  onConsultHintClose?(): void;
  /** セルキー（代表）または引用キーのハイライトへスクロール（f） */
  onJump(quoteKey: string): void;
  /** quote を PDF.js テキスト検索へ投入（anchor failed のフォールバック） */
  onSearchQuote(quote: string, quoteKey?: string): void;
  /** 「他 n 箇所に一致」の切替 */
  onCycleMatch(cellKey: string): void;
  /**
   * 「AI で再特定」ボタン（anchor failed のもう一つのフォールバック。issue #94）。
   * 実行中は呼び出し側（verificationPanel）がボタンを disabled にするため多重発火は起きない
   */
  onRelocateQuote(cellKey: string): void;
  /** 判定済みブロックの展開カードの「たたむ」（フォーカスモードの詳細ストリップでは発火しない） */
  onCollapseDecided(): void;
}

// 表示言語に追従させるため、ラベルは描画時に t() で解決する（キー対応表のみ固定。issue #93）
const STATUS_LABEL_KEYS: Record<CellStatus, MessageKey> = {
  unverified: 'verify.statusUnverified',
  accept: 'verify.statusAccept',
  edit: 'verify.statusEdit',
  reject: 'verify.statusReject',
  not_reported: 'verify.statusNotReported',
};

// 照合状態のバッジ（issue #381）。exact / normalized はどちらも「本文と一致」として同じ表示にする
const ANCHOR_LABEL_KEYS: Record<AnchorStatus, MessageKey> = {
  exact: 'verify.anchorMatched',
  normalized: 'verify.anchorMatched',
  fuzzy: 'verify.anchorFuzzy',
  failed: 'verify.anchorFailed',
};

export function renderStatusChip(status: CellStatus): HTMLElement {
  return el('span', {
    className: `verify__chip verify__chip--${status}`,
    text: t(STATUS_LABEL_KEYS[status]),
  });
}

const SQ_ANSWER_KEYS: Readonly<Record<string, MessageKey>> = {
  y: 'verify.sqAnswerY',
  py: 'verify.sqAnswerPy',
  pn: 'verify.sqAnswerPn',
  n: 'verify.sqAnswerN',
  ni: 'verify.sqAnswerNi',
  na: 'verify.sqAnswerNa',
};

/** 略号の意味はカードの表示だけに添え、保存値や文書の出力には使わない。 */
function formatCardValue(cell: VerificationCell, value: string | null): string | null {
  if (value !== null && parseSignalingQuestion(cell.field.extractionInstruction) !== null) {
    const key = Object.hasOwn(SQ_ANSWER_KEYS, value) ? SQ_ANSWER_KEYS[value] : undefined;
    if (key !== undefined) return t(key);
  }
  return formatFieldValue(cell.field, value);
}

function renderSqQuestion(cell: VerificationCell): HTMLElement | null {
  const sq = parseSignalingQuestion(cell.field.extractionInstruction);
  if (sq === null) return null;
  const children = [el('p', {
    className: 'verify__sq-question-original',
    attributes: { lang: 'en' },
    text: sq.question,
  })];
  const translation = SQ_TRANSLATIONS_JA[sq.question];
  if (getUiLanguage() === 'ja' && translation !== undefined) {
    children.push(el('p', {
      className: 'verify__sq-question-translation',
      attributes: { lang: 'ja' },
    }, [
      el('span', { text: translation }),
      el('small', { className: 'verify__sq-question-note', text: t('verify.sqReferenceTranslation') }),
    ]));
  }
  if (sq.condition !== null) {
    children.push(el('p', {
      className: 'verify__sq-question-condition',
      text: t('verify.sqCondition', { condition: sq.condition }),
    }));
  }
  return el('div', { className: 'verify__sq-question' }, children);
}

function renderAiSummary(cell: VerificationCell): HTMLElement {
  const { evidence } = cell;
  if (evidence === null) {
    return el('p', { className: 'verify__ai verify__ai--none', text: t('verify.aiNone') });
  }
  const parts: HTMLElement[] = [
    el('span', {
      className: 'verify__ai-value',
      text: evidence.notReported
        ? t('verify.aiNotReported', { token: NOT_REPORTED_TOKEN })
        : (formatCardValue(cell, evidence.value) ?? t('verify.aiValueNone')),
    }),
  ];
  if (isCalculatedCell({ evidence, quotes: cell.quotes })) {
    parts.push(el('span', { className: 'verify__badge verify__badge--calculated', text: t('verify.calculated') }));
  }
  if (evidence.confidence !== null) {
    parts.push(
      el('span', {
        className: `verify__badge verify__badge--confidence-${evidence.confidence}`,
        text: `confidence: ${evidence.confidence}`,
      }),
    );
  }
  if (evidence.anchorStatus !== null) {
    parts.push(
      el('span', {
        className: `verify__badge verify__badge--anchor-${evidence.anchorStatus}`,
        text: t(ANCHOR_LABEL_KEYS[evidence.anchorStatus]),
      }),
    );
  }
  return el('p', { className: 'verify__ai' }, [el('span', { text: 'AI: ' }), ...parts]);
}

function renderDerivation(cell: VerificationCell): HTMLElement | null {
  if (cell.evidence === null) return null;
  const view = derivedCellView({ evidence: cell.evidence, quotes: cell.quotes }, cell.field.dataType);
  if (view.kind === 'none') return null;
  const children: HTMLElement[] = [];
  if (view.kind === 'broken') {
    children.push(el('p', { text: t('verify.derivationBroken') }));
  } else {
    children.push(el('p', { text: t('verify.derivationFormula', {
      formula: view.derivation.formula, substituted: view.substitutedFormula,
      result: view.evaluation.ok ? String(view.evaluation.result) : '—',
    }) }));
    if (!view.evaluation.ok) {
      children.push(el('p', { text: t('verify.derivationError', { error: view.evaluation.error }) }));
    } else if (view.comparison !== 'match') {
      children.push(el('p', { text: t('verify.derivationMismatch') }));
    }
    if (view.anyInputFailed) children.push(el('p', { text: t('verify.derivationInputFailed') }));
  }
  return el('div', {
    className: `verify__derivation${hasDerivationWarning(view) ? ' verify__derivation--warning' : ''}`,
    attributes: { role: 'note' },
  }, children);
}

/**
 * 決定論的な数値整合性チェック（issue #65）の警告一覧。LLM を使わない第 3 の独立検証系であり、
 * 判定操作は増やさない情報提示のみ。該当メッセージが無ければ null（描画しない）
 */
function renderConsistencyWarnings(cell: VerificationCell, model: CellCardModel): HTMLElement | null {
  const messages = model.consistencyWarnings.get(cell.cellKey);
  if (messages === undefined || messages.length === 0) {
    return null;
  }
  return el(
    'div',
    { className: 'verify__consistency-warnings', attributes: { role: 'note' } },
    messages.map((message) => el('p', { className: 'verify__consistency-warning', text: `⚠ ${message}` })),
  );
}

/**
 * RoB 2 signaling question からのアルゴリズム提案（issue #61）。判定操作は増やさない情報提示のみ:
 * 1. 提案チップ（suggestion があれば常に表示）
 * 2. 不一致警告（#65 の `.verify__consistency-warnings` と同じ見た目・パターン。mismatch のときだけ）
 * 3. AI 判定・未確認バッジ（aiUnconfirmed のときだけ。人間がまだ 1 度も判定していない AI 抽出値の明示）
 * 該当情報が 1 つも無ければ null（描画しない）
 */
function renderRobAlgorithmInfo(cell: VerificationCell, model: CellCardModel): HTMLElement | null {
  const info = model.robAlgorithmInfo.get(cell.cellKey);
  if (info === undefined) {
    return null;
  }
  const children: HTMLElement[] = [];
  if (info.suggestion !== null) {
    children.push(
      el('p', {
        className: 'verify__rob-suggestion',
        text: t('verify.robSuggestion', { suggestion: info.suggestion as string }),
      }),
    );
  }
  if (info.suggestion !== null && info.suggestionUsesUnverifiedAi) {
    children.push(el('p', {
      className: 'verify__rob-suggestion-unverified',
      text: t('verify.robSuggestionUnverified'),
    }));
  }
  if (info.mismatch) {
    children.push(
      el(
        'div',
        { className: 'verify__rob-mismatch-warnings', attributes: { role: 'note' } },
        [
          el('p', {
            className: 'verify__rob-mismatch-warning',
            text: t('verify.robMismatch', {
              suggestion: info.suggestion as string,
              current: String(info.currentValue),
            }),
          }),
        ],
      ),
    );
  }
  if (info.aiUnconfirmed) {
    children.push(
      el('p', {
        className: 'verify__rob-unconfirmed',
        text: t('verify.robUnconfirmed'),
      }),
    );
  }
  if (children.length === 0) {
    return null;
  }
  return el('div', { className: 'verify__rob-algorithm' }, children);
}

/**
 * 独立入力モードで AI 値の代わりに出す抽出指示（design §5.2: 「フィールドのラベル +
 * extraction_instruction（何を抽出するかの定義はスキーマ由来であり AI 出力ではないため表示可）」）
 */
function renderExtractionInstruction(cell: VerificationCell): HTMLElement {
  return el('p', {
    className: 'verify__instruction',
    text: cell.field.extractionInstruction,
  });
}

/**
 * with_ai レビューのセルカードに追加する抽出指示の折りたたみ（issue #81）。
 * 独立入力モードは常時表示（上の renderExtractionInstruction）のため対象外。
 * ネイティブ `<details>`/`<summary>` を使い、既定は畳んだ状態（open 属性なし）。
 * 開閉状態はブラウザが自前で管理するため（判定操作の handlers 経由ではない）、
 * 再描画のたびに畳んだ状態へ戻る
 */
function renderExtractionInstructionToggle(cell: VerificationCell): HTMLElement {
  return el('details', { className: 'verify__instruction-toggle' }, [
    el('summary', { text: t('verify.instructionToggle') }),
    el('p', {
      className: 'verify__instruction',
      text: cell.field.extractionInstruction,
    }),
  ]);
}

/**
 * flow 図（mermaid）プレビューの対象ソース（issue #109）。フォーカスモードのマトリクスと同じ
 * 「判定確定値 > AI 値」の優先順で表示値を解決する。独立入力モードは AI 値を見せない原則の
 * とおり人間の入力値（判定確定値）だけを対象にする。値なし・未報告トークンは null
 * （プレビュートグル自体を出さない = 描画できるソースがあるときだけの UI）
 */
function mermaidSourceOf(cell: VerificationCell, mode: 'review' | 'independent'): string | null {
  const aiValue =
    mode === 'independent' || cell.evidence === null || cell.evidence.notReported
      ? null
      : cell.evidence.value;
  const source = cell.state.value ?? aiValue;
  return source === null || source === NOT_REPORTED_TOKEN ? null : source;
}

/**
 * 「図をプレビュー」トグル（issue #109・ui-states.md §3「flow 図（mermaid）プレビュー」）。
 * 予約 field_name（MERMAID_PREVIEW_FIELD_NAMES）のセルにだけ出す。mermaid チャンクの
 * 遅延ロードを兼ねて描画は開いたとき（toggle）に 1 回だけ行い、構文エラーは
 * `.verify__mermaid-error` の表示へフォールバックする（ソーステキスト = セルの値表示は
 * 従来どおり残る）。instruction toggle（issue #81）と同じくネイティブ `<details>` を使い、
 * 再描画のたびに畳んだ状態へ戻る
 */
function renderMermaidPreviewToggle(
  cell: VerificationCell,
  model: CellCardModel,
): HTMLElement | null {
  if (!isMermaidPreviewField(cell.field.fieldName)) {
    return null;
  }
  const source = mermaidSourceOf(cell, model.mode ?? 'review');
  if (source === null) {
    return null;
  }
  const preview = el('div', {
    className: 'verify__mermaid-preview',
    text: t('verify.mermaidRendering'),
  });
  const details = el('details', { className: 'verify__mermaid-toggle' }, [
    el('summary', { text: t('verify.mermaidToggle') }),
    preview,
  ]);
  let requested = false;
  details.addEventListener('toggle', () => {
    if (!details.open || requested) {
      return;
    }
    requested = true;
    void renderMermaid(source, preview).then((result) => {
      if (!result.ok) {
        preview.replaceChildren(
          el('p', {
            className: 'verify__mermaid-error',
            text: t('verify.mermaidError', { reason: result.error }),
          }),
        );
        return;
      }
      // mermaid が生成する SVG は graphics-document ロールを持つ一方アクセシブルネームを
      // 持たない（axe: svg-img-alt）ため、項目ラベルを名前として与える
      preview.querySelector('svg')?.setAttribute('aria-label', cell.field.fieldLabel);
    });
  });
  return details;
}

/**
 * 編集保存時の mermaid 構文チェック警告（issue #109）。#65 の整合性チェックと同じ
 * 「判定操作を増やさない情報提示のみ」のパターン。該当警告が無ければ null
 */
function renderMermaidWarning(cell: VerificationCell, model: CellCardModel): HTMLElement | null {
  const reason = model.mermaidWarnings?.get(cell.cellKey);
  if (reason === undefined) {
    return null;
  }
  return el('p', {
    className: 'verify__mermaid-warning',
    attributes: { role: 'note' },
    text: t('verify.mermaidSaveWarning', { reason }),
  });
}

/** 引用の編集操作を、引用元の表示と同じ一覧へ付ける。 */
function renderQuoteControls(
  cell: VerificationCell, quote: CellQuote, handlers: CellCardHandlers, disabled: boolean,
): HTMLElement[] {
  const controls: HTMLElement[] = [];
  if (quote.source === 'human') controls.push(el('span', {
    className: 'verify__quote-source', text: t('verify.quoteSourceHuman'),
  }));
  const remove = el('button', {
    className: 'verify__quote-remove', text: t('verify.quoteRemove'),
    attributes: { type: 'button', 'aria-label': t('verify.quoteRemoveAria'), 'data-tour': 'verify-basics-quote-remove' },
  });
  remove.disabled = disabled;
  remove.addEventListener('click', () => handlers.onQuoteRemove!(cell.cellKey, quote.quoteId));
  controls.push(remove);
  if (isMultiSelectField(cell.field)) {
    const select = el('select', { className: 'verify__quote-theme-select',
      attributes: { 'aria-label': t('verify.quoteThemeAria') } });
    const values = splitPipeList(cell.field.allowedValues);
    const theme = quote.theme ?? '';
    if (!values.includes(theme)) values.push(theme);
    for (const value of values) select.append(el('option', { text: value, attributes: { value } }));
    select.value = theme;
    select.disabled = disabled;
    select.addEventListener('change', () => handlers.onQuoteTheme!(cell.cellKey, quote.quoteId, select.value));
    controls.push(select);
  } else if (cell.field.maxQuotes !== null) {
    const input = el('input', { className: 'verify__quote-theme-input',
      attributes: { type: 'text', 'aria-label': t('verify.quoteThemeAria') } });
    input.value = quote.theme ?? '';
    input.disabled = disabled;
    input.addEventListener('change', () => handlers.onQuoteTheme!(cell.cellKey, quote.quoteId, input.value));
    controls.push(input);
  }
  return controls;
}

function renderQuote(
  cell: VerificationCell, model: CellCardModel, handlers: CellCardHandlers,
): HTMLElement | null {
  if (model.mode !== 'independent' && cell.evidence !== null && isCalculatedCell({ evidence: cell.evidence, quotes: cell.quotes })) {
    return renderQuoteContent(cell, model, handlers);
  }
  const state = model.quoteEdit?.get(cell.cellKey);
  if (model.mode === 'independent' && (state === undefined || state.quotes.length === 0)) {
    return state?.error ? el('p', { className: 'verify__quote-error', text: state.error,
      attributes: { role: 'alert' } }) : null;
  }
  if (state === undefined) return renderQuoteContent(cell, model, handlers);
  const disabled = state.saving || model.editing !== null;
  const displayCell = state.edited ? { ...cell, quotes: state.evidence } : cell;
  const content = state.edited && state.quotes.length === 0
    ? el('p', { className: 'verify__quote-empty', text: t('verify.quoteAllRemoved') })
    : renderQuoteContent(displayCell, model, handlers);
  if (content === null) return state.error === null ? null : el('p', {
    className: 'verify__quote-error', text: state.error, attributes: { role: 'alert' },
  });
  const rows = displayCell.quotes.length > 0
    ? [...content.querySelectorAll<HTMLElement>('.verify__quotes-item')] : [content];
  state.quotes.forEach((quote, index) => {
    rows[index]!.append(...renderQuoteControls(cell, quote, handlers, disabled));
  });
  const children = [content];
  if (state.edited && model.mode !== 'independent') {
    const reset = el('button', { className: 'verify__quote-reset', text: t('verify.quoteReset'),
      attributes: { type: 'button' } });
    reset.disabled = disabled;
    reset.addEventListener('click', () => handlers.onQuoteReset!(cell.cellKey));
    children.push(reset);
  }
  if (state.newerAiAvailable && model.mode !== 'independent') children.push(el('p', { className: 'verify__quote-newer',
    text: t('verify.quoteNewerAi'), attributes: { role: 'note' } }));
  if (state.error !== null) children.push(el('p', { className: 'verify__quote-error',
    text: state.error, attributes: { role: 'alert' } }));
  return el('div', {}, children);
}

function renderQuoteContent(
  cell: VerificationCell,
  model: CellCardModel,
  handlers: CellCardHandlers,
): HTMLElement | null {
  if (cell.quotes.length > 0) {
    return el('div', { className: 'verify__quote' }, [
      el('p', { text: t('verify.quotesCount', { n: cell.quotes.length }) }),
      el('ol', { className: 'verify__quotes' }, cell.quotes.map((evidence) =>
        el('li', { className: 'verify__quotes-item' }, [
          ...(evidence.derivation != null || cell.field.maxQuotes !== null || isMultiSelectField(cell.field) ? [el('strong', {
            className: 'verify__quotes-theme',
            text: evidence.derivation != null && evidence.quoteSeq !== null
              && evidence.derivation.inputs[evidence.quoteSeq - 1] !== undefined
              ? ((input) => `${input.id} ${input.label}: ${input.value}`)(evidence.derivation.inputs[evidence.quoteSeq - 1]!)
              : evidence.quoteTheme ?? t('verify.noTheme'),
          })] : []),
          renderSingleQuote({ ...cell, cellKey: quoteKeyOf(evidence), evidence }, model, handlers),
        ]),
      )),
    ]);
  }
  if (cell.evidence === null || cell.evidence.quote === null) {
    return null;
  }
  return renderSingleQuote(cell, model, handlers);
}

function renderSingleQuote(
  cell: VerificationCell,
  model: CellCardModel,
  handlers: CellCardHandlers,
): HTMLElement {
  // 呼び出し元で根拠の存在を確認済み。
  const evidence = cell.evidence!;
  const info = model.highlightInfo.get(cell.cellKey);
  const anchored = info !== undefined && info.matchCount > 0;
  const children: Array<HTMLElement | string> = [
    el('blockquote', { className: 'verify__quote-text', text: evidence.quote ?? '' }),
  ];
  if (evidence.section !== null) {
    children.push(el('span', {
      className: 'verify__quote-section', text: t('verify.quoteSection', { section: evidence.section }),
    }));
  }
  if (anchored || (evidence.derivation != null && evidence.anchorStatus === null && evidence.page !== null)) {
    const jumpButton = el('button', {
      className: 'verify__quote-jump',
      text: t(evidence.quoteSeq === null ? 'verify.jumpToHighlight' : 'verify.quoteJump'),
      attributes: { type: 'button' },
    });
    jumpButton.addEventListener('click', () => handlers.onJump(cell.cellKey));
    children.push(jumpButton);
    if (info !== undefined && info.matchCount > 1) {
      const cycleButton = el('button', {
        className: 'verify__quote-cycle',
        text: t('verify.cycleMatch', {
          others: info.matchCount - 1,
          index: info.matchIndex + 1,
          total: info.matchCount,
        }),
        attributes: { type: 'button' },
      });
      cycleButton.addEventListener('click', () => handlers.onCycleMatch(cell.cellKey));
      children.push(cycleButton);
    }
  } else {
    children.push(
      el('span', { className: 'verify__quote-unanchored', text: t(evidence.quoteSeq === null ? 'verify.unanchored' : 'verify.quoteNotLocated') }),
    );
    if (model.canSearchText) {
      const quoteText = evidence.quote ?? '';
      const searchButton = el('button', {
        className: 'verify__quote-search',
        text: t('verify.searchInText'),
        attributes: { type: 'button' },
      });
      searchButton.addEventListener('click', () => {
        if (evidence.quoteSeq === null) {
          handlers.onSearchQuote(quoteText);
        } else {
          handlers.onSearchQuote(quoteText, cell.cellKey);
        }
      });
      children.push(searchButton);
    }
    // 「AI で再特定」（issue #94）: anchor_status が実際に 'failed' のセルにのみ出す
    // （unanchored 分岐は理論上それ以外の理由でも通りうるため、ボタンの対象は明示的に絞る）
    if (model.canRelocateQuote === true && evidence.anchorStatus === 'failed' && evidence.quoteSeq === null) {
      const status = model.relocateStatus?.get(cell.cellKey);
      const relocateButton = el('button', {
        className: 'verify__quote-relocate',
        text: status === 'running' ? t('verify.relocating') : t('verify.relocate'),
        attributes: { type: 'button' },
      }) as HTMLButtonElement;
      relocateButton.disabled = status === 'running';
      relocateButton.addEventListener('click', () => handlers.onRelocateQuote(cell.cellKey));
      children.push(relocateButton);
      if (status === 'not_found') {
        children.push(
          el('p', {
            className: 'verify__quote-relocate-not-found',
            attributes: { role: 'status' },
            text: t('verify.relocateNotFound'),
          }),
        );
      }
    }
  }
  return el('div', { className: 'verify__quote' }, children);
}

/**
 * 編集欄の初期値。edit は現在値（未検証なら AI 値）から修正し、reject は白紙から手入力する（§4.2）。
 * 独立入力モードは AI 値を一切見せないため、確定値が無ければ空欄から始める（design §5.2）
 */
function editorInitialValue(
  cell: VerificationCell,
  action: 'edit' | 'reject',
  mode: 'review' | 'independent',
): string | null {
  if (action !== 'edit') {
    return null;
  }
  const aiValue = mode === 'independent' ? null : (cell.evidence?.value ?? null);
  return cell.state.value ?? aiValue;
}

/** 確定ボタンの文言（独立入力モードは「AI 値の修正」ではなく「自分で値を入力する」ため言い換える） */
function confirmLabelOf(action: 'edit' | 'reject', mode: 'review' | 'independent'): string {
  if (mode === 'independent') {
    return t('verify.editConfirmIndependent');
  }
  return action === 'edit' ? t('verify.editConfirm') : t('verify.rejectConfirm');
}

function renderEditor(
  cell: VerificationCell,
  action: 'edit' | 'reject',
  handlers: CellCardHandlers,
  mode: 'review' | 'independent',
  model: CellCardModel,
): HTMLElement {
  // mermaid プレビュー対象フィールド（quadas3_flow_diagram 等）だけ複数行 textarea にする
  // （issue #170）。改行を保つ必要があるのはこのフィールド限定のため、それ以外は 1 行 input を
  // 現状維持する（Enter 確定を含め挙動を変えない）
  const noteInput = el('input', {
    className: 'verify__note-input',
    attributes: {
      type: 'text',
      'aria-label': t('verify.noteAria'),
      placeholder: t('verify.notePlaceholder'),
    },
  });
  const noteValue = (): string | null => noteInput.value.trim() || null;
  const isMultiline = isMermaidPreviewField(cell.field.fieldName);
  const ariaLabel = t('verify.editValueAria', { label: cell.field.fieldLabel });
  if (!isMultiline) {
    const multiEditor = renderMultiEnumChoiceEditor({
      field: cell.field,
      currentValue: editorInitialValue(cell, action, mode),
      confirmLabel: confirmLabelOf(action, mode),
      onConfirm: (value) => handlers.onConfirmEdit(cell.cellKey, action, value, noteValue()),
      onCancel: () => handlers.onCancelEdit(),
    });
    if (multiEditor !== null) {
      noteInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && (event.isComposing || event.keyCode === 229)) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          multiEditor.confirm();
        } else if (event.key === 'Escape') {
          event.stopPropagation();
          handlers.onCancelEdit();
        }
      });
      return el('div', {}, [noteInput, multiEditor.element]);
    }
    // enum 項目は許容値チップ列（issue #254）。**mermaid 分岐の後**に置くことで、
    // S5 で dataType を自由に変えられる（validateField は mermaid 予約名 + enum の併存を
    // 禁じていない）状況でも issue #170 の複数行編集を保護する。
    // enum でない・許容値が取れない項目では null が返るので従来の 1 行 input へ落ちる
    const enumEditor = renderEnumChoiceEditor({
      field: cell.field,
      currentValue: editorInitialValue(cell, action, mode),
      candidates: collectOtherValues(
        cell.field,
        model.enumCandidates?.get(cell.field.fieldId) ?? [],
      ),
      ariaLabel,
      confirmLabel: confirmLabelOf(action, mode),
      onConfirm: (value) => handlers.onConfirmEdit(cell.cellKey, action, value, noteValue()),
      onCancel: () => handlers.onCancelEdit(),
    });
    if (enumEditor !== null) {
      noteInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && (event.isComposing || event.keyCode === 229)) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          const input = enumEditor.querySelector<HTMLInputElement>('.verify__edit-input');
          // チップ未選択の Enter では値を確定しない（既定選択を置かない）。
          if (input !== null) {
            handlers.onConfirmEdit(cell.cellKey, action, input.value, noteValue());
          }
        } else if (event.key === 'Escape') {
          event.stopPropagation();
          handlers.onCancelEdit();
        }
      });
      return el('div', {}, [noteInput, enumEditor]);
    }
  }
  // ヒント段落と textarea を aria-describedby で関連付ける固定 id。cellKey（cellKeyOf が返す
  // JSON 文字列。entity_key 由来の空白を含みうる）は空白区切りの ID 参照リストである
  // aria-describedby と相性が悪いため使わない。編集中セルは常に 1 件のため固定 id で足りる
  const hintId = 'verify-edit-hint';
  const input = isMultiline
    ? el('textarea', {
        className: 'verify__edit-input verify__edit-input--multiline',
        attributes: { rows: '6', 'aria-label': ariaLabel, 'aria-describedby': hintId },
      })
    : el('input', {
        className: 'verify__edit-input',
        attributes: { type: 'text', 'aria-label': ariaLabel },
      });
  input.value = editorInitialValue(cell, action, mode) ?? '';
  // 独立入力モードは「AI 値の修正」ではなく「自分で値を入力する」ため文言を言い換える
  // （reject は独立入力モードでは到達しない操作。renderActions が棄却ボタンを出さない）
  const confirmButton = el('button', {
    className: 'verify__edit-confirm',
    text: confirmLabelOf(action, mode),
    attributes: { type: 'button' },
  });
  confirmButton.addEventListener('click', () =>
    handlers.onConfirmEdit(cell.cellKey, action, input.value, noteValue()),
  );
  const cancelButton = el('button', {
    className: 'verify__edit-cancel',
    text: t('common.cancel'),
    attributes: { type: 'button' },
  });
  cancelButton.addEventListener('click', () => handlers.onCancelEdit());
  // input / textarea の union 型のままだと addEventListener のオーバーロード解決が効かず
  // listener 引数が Event に弱まるため、HTMLElement 型の変数経由で購読する
  const keyTarget: HTMLElement = input;
  keyTarget.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.isComposing || event.keyCode === 229)) return;
    if (isMultiline) {
      // textarea は Enter 単独で改行を許す（preventDefault しない）。確定は
      // Ctrl+Enter / Cmd(Meta)+Enter のみ。Escape は 1 行 input と同じくキャンセル
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        handlers.onConfirmEdit(cell.cellKey, action, input.value, noteValue());
      } else if (event.key === 'Escape') {
        handlers.onCancelEdit();
      }
      return;
    }
    if (event.key === 'Enter') {
      handlers.onConfirmEdit(cell.cellKey, action, input.value, noteValue());
    } else if (event.key === 'Escape') {
      handlers.onCancelEdit();
    }
  });
  noteInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.isComposing || event.keyCode === 229)) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      handlers.onConfirmEdit(cell.cellKey, action, input.value, noteValue());
    } else if (event.key === 'Escape') {
      event.stopPropagation();
      handlers.onCancelEdit();
    }
  });
  // 確定方法が Enter 単独から Ctrl+Enter に変わるため操作ヒントを textarea 直後に出す
  // （issue #170）。aria-describedby で textarea と紐付けた読み上げ順に合わせ、
  // DOM 順も [textarea, ヒント, ボタン] にする（flex-wrap により見た目もその順で改行される）
  const children: HTMLElement[] = isMultiline
    ? [input, el('p', { className: 'verify__edit-hint', id: hintId, text: t('verify.editMultilineHint') }), confirmButton, cancelButton]
    : [input, confirmButton, cancelButton];
  return el('div', { className: 'verify__editor' }, [noteInput, ...children]);
}

/** 独立入力モードの「入力 (e)」ボタン（承認・棄却は AI 値が無いため出さない。design §5.2） */
function renderEditButton(cell: VerificationCell, handlers: CellCardHandlers, label: string, disabled = false): HTMLElement {
  const edit = el('button', {
    className: 'verify__action verify__action--edit',
    text: label,
    attributes: { type: 'button' },
  });
  edit.disabled = disabled;
  edit.addEventListener('click', () => handlers.onStartEdit(cell.cellKey, 'edit'));
  return edit;
}

function renderNotReportedButton(cell: VerificationCell, handlers: CellCardHandlers): HTMLElement {
  const notReported = el('button', {
    className: 'verify__action verify__action--not-reported',
    text: t('verify.actionNotReported'),
    attributes: { type: 'button' },
  });
  notReported.addEventListener('click', () => handlers.onNotReported(cell.cellKey));
  return notReported;
}

function renderUndoButton(cell: VerificationCell, handlers: CellCardHandlers): HTMLElement {
  const undo = el('button', {
    className: 'verify__action verify__action--undo',
    text: t('verify.actionUndo'),
    attributes: { type: 'button' },
  });
  undo.disabled = cell.state.stack.length === 0;
  undo.addEventListener('click', () => handlers.onUndo(cell.cellKey));
  return undo;
}

/**
 * 「要相談 (q)」トグル（issue #425）。判定ボタンの列に同じ大きさで並べる。
 * 未検証セルでは押せない（理由は title で示す）。undo 後にも残る印は外せるよう押せるままにする
 */
export function renderConsultButton(
  cell: VerificationCell,
  model: Pick<CellCardModel, 'consultFlags'>,
  onConsultToggle: (cellKey: string, note: string | null) => void,
): HTMLElement {
  const flagged = model.consultFlags?.has(cell.cellKey) === true;
  const attributes: Record<string, string> = {
    type: 'button',
    'aria-pressed': String(flagged),
    'data-tour': 'verify-basics-consult',
  };
  const disabled = cell.state.status === 'unverified' && !flagged;
  if (disabled) {
    attributes['title'] = t('verify.consultDisabledTitle');
  }
  const button = el('button', {
    className: `verify__action verify__action--consult${flagged ? ' verify__action--consult-on' : ''}`,
    text: t('verify.actionConsult'),
    attributes,
  });
  button.disabled = disabled;
  // メモは印が付いた後にメモ欄から保存する。トグル自体は印の付け外しだけを行う
  button.addEventListener('click', () => onConsultToggle(cell.cellKey, null));
  return button;
}

/** 印が付いたセルのメモ欄（issue #425）。印が無ければ null */
export function renderConsultNote(
  cell: VerificationCell,
  model: Pick<CellCardModel, 'consultFlags' | 'consultNoteDrafts'>,
  handlers: Pick<CellCardHandlers, 'onConsultNote' | 'onConsultNoteDraft'>,
): HTMLElement | null {
  const flag = model.consultFlags?.get(cell.cellKey);
  const onConsultNote = handlers.onConsultNote;
  if (flag === undefined || onConsultNote === undefined) {
    return null;
  }
  const note = el('input', {
    className: 'verify__consult-note',
    attributes: { type: 'text', 'aria-label': t('verify.consultNote'), placeholder: t('verify.consultNote') },
  });
  // 作り直し後にフォーカスを戻す目印（verificationPanel.refreshForm）
  note.dataset['cellKey'] = cell.cellKey;
  note.value = model.consultNoteDrafts?.get(cell.cellKey) ?? flag.note ?? '';
  note.addEventListener('input', () => handlers.onConsultNoteDraft?.(cell.cellKey, note.value));
  const save = (): void => {
    const value = note.value.trim() || null;
    if (value !== flag.note) {
      onConsultNote(cell.cellKey, value);
    }
  };
  note.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    save();
  });
  const saveButton = el('button', {
    className: 'verify__consult-save',
    text: t('verify.consultNoteSave'),
    attributes: { type: 'button' },
  });
  // 押下中にボタンが付け直されると click だけが届かないことがある。
  // ボタンの外で離した・取り消された押下を後の操作へ持ち越さないよう、押すたびに離す側まで見届ける
  let pressed = false;
  saveButton.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    pressed = true;
    const doc = saveButton.ownerDocument;
    const finish = (end: Event): void => {
      doc.removeEventListener('pointerup', finish, true);
      doc.removeEventListener('pointercancel', finish, true);
      if (end.type !== 'pointerup' || end.target !== saveButton) {
        pressed = false;
        return;
      }
      setTimeout(() => {
        if (!pressed) return;
        pressed = false;
        save();
      }, 0);
    };
    doc.addEventListener('pointerup', finish, true);
    doc.addEventListener('pointercancel', finish, true);
  });
  saveButton.addEventListener('click', () => {
    pressed = false;
    save();
  });
  return el('div', { className: 'verify__consult' }, [note, saveButton]);
}

/** 「要相談」の初回案内の吹き出し（issue #425）。対象セルでなければ null */
export function renderConsultHint(
  cell: VerificationCell,
  model: Pick<CellCardModel, 'consultHintCellKey'>,
  onClose: (() => void) | undefined,
): HTMLElement | null {
  if (onClose === undefined || model.consultHintCellKey == null || model.consultHintCellKey !== cell.cellKey) {
    return null;
  }
  const close = el('button', {
    className: 'verify__consult-hint-close',
    text: t('verify.consultHintClose'),
    attributes: { type: 'button' },
  });
  close.addEventListener('click', () => onClose());
  return el('div', { className: 'verify__consult-hint', attributes: { role: 'status' } }, [
    el('span', { text: t('verify.consultHint') }),
    close,
  ]);
}

/** 印のあるセルに状態バッジと並べて出す札（issue #425）。色だけに頼らず文字を出す */
export function renderConsultBadge(): HTMLElement {
  return el('span', { className: 'verify__consult-badge', text: t('verify.consult') });
}

/** 判定ボタンの列 + その下のメモ欄・案内（要相談の配線が無い画面では列だけ） */
function renderActionArea(
  cell: VerificationCell,
  handlers: CellCardHandlers,
  mode: 'review' | 'independent',
  model: CellCardModel,
): HTMLElement[] {
  const actions = renderActions(cell, handlers, mode, model);
  const onConsultToggle = handlers.onConsultToggle;
  if (onConsultToggle === undefined) {
    return [actions];
  }
  actions.append(renderConsultButton(cell, model, onConsultToggle));
  const extras = [
    renderConsultHint(cell, model, handlers.onConsultHintClose),
    renderConsultNote(cell, model, handlers),
  ].filter((node): node is HTMLElement => node !== null);
  return [actions, ...extras];
}

function renderActions(
  cell: VerificationCell,
  handlers: CellCardHandlers,
  mode: 'review' | 'independent',
  model: CellCardModel,
): HTMLElement {
  if (mode === 'independent') {
    // 独立入力モード（design §5.2）: 承認 / 棄却は AI 値が無いため出さない。
    // 「入力」「未報告」「戻す」の 3 操作のみ（キーボード a / x の無効化はパネル側で行う）
    return el('div', { className: 'verify__actions' }, [
      renderEditButton(cell, handlers, t('verify.actionInput')),
      renderNotReportedButton(cell, handlers),
      renderUndoButton(cell, handlers),
    ]);
  }
  const accept = el('button', {
    className: 'verify__action verify__action--accept',
    text: t('verify.actionAccept'),
    attributes: { type: 'button' },
  });
  accept.disabled = cell.evidence === null;
  accept.addEventListener('click', () => handlers.onAccept(cell.cellKey));

  const quoteSaving = [...(model.quoteEdit?.values() ?? [])].some((state) => state.saving);
  const reject = el('button', {
    className: 'verify__action verify__action--reject',
    text: t('verify.actionReject'),
    attributes: { type: 'button' },
  });
  reject.disabled = quoteSaving;
  reject.addEventListener('click', () => handlers.onStartEdit(cell.cellKey, 'reject'));

  return el('div', { className: 'verify__actions', attributes: { 'data-tour': 'verify-basics-decide' } }, [
    accept,
    renderEditButton(cell, handlers, t('verify.actionEdit'), quoteSaving),
    reject,
    renderNotReportedButton(cell, handlers),
    renderUndoButton(cell, handlers),
  ]);
}

/**
 * セル 1 件ぶんのカード（ヘッダ + AI 値 + 確定値 + quote + 判定操作 or 編集フォーム）。
 * リストモードの通常カード・判定済みブロックの展開カード・フォーカスモードの詳細ストリップの
 * いずれからも同じ見た目・挙動で使う（issue #38: コピペ複製せず共有する）
 */
export function renderCell(
  cell: VerificationCell,
  model: CellCardModel,
  handlers: CellCardHandlers,
): HTMLElement {
  const headerChildren: HTMLElement[] = [
    el('span', { className: 'verify__cell-label', text: cell.field.fieldLabel }),
    el('code', { className: 'verify__cell-name', text: cell.field.fieldName }),
    renderStatusChip(cell.state.status),
  ];
  if (model.consultFlags?.has(cell.cellKey) === true) {
    headerChildren.push(renderConsultBadge());
  }
  if (cell.cellKey === model.expandedDecidedKey) {
    // 判定済みブロック内の展開カードにだけ「たたむ」を出す
    const collapseButton = el('button', {
      className: 'verify__decided-collapse',
      text: t('verify.collapse'),
      attributes: { type: 'button' },
    });
    collapseButton.addEventListener('click', () => handlers.onCollapseDecided());
    headerChildren.push(collapseButton);
  }
  const header = el('div', { className: 'verify__cell-header' }, headerChildren);
  const mode = model.mode ?? 'review';
  // 独立入力モード（design §5.2）: AI 値・AI の引用は一切描画しない
  // （出所文書の分岐に依らず、mode で明示的にゲートする）。代わりにスキーマ由来の
  // extraction_instruction を出す（AI 出力ではないため表示してよい）
  const children: HTMLElement[] = [header];
  const sqQuestion = renderSqQuestion(cell);
  if (sqQuestion !== null) children.push(sqQuestion);
  children.push(mode === 'independent' ? renderExtractionInstruction(cell) : renderAiSummary(cell));
  if (mode === 'review') {
    const derivation = renderDerivation(cell);
    if (derivation !== null) children.push(derivation);
    // with_ai レビューは AI 値が主表示のため、抽出指示は既定で畳んだ折りたたみとして併記する
    // （issue #81）。独立入力モードは既に extraction_instruction を常時表示しているため対象外
    children.push(renderExtractionInstructionToggle(cell));
  }
  const consistencyWarnings = renderConsistencyWarnings(cell, model);
  if (consistencyWarnings !== null) {
    children.push(consistencyWarnings);
  }
  const robAlgorithmInfo = renderRobAlgorithmInfo(cell, model);
  if (robAlgorithmInfo !== null) {
    children.push(robAlgorithmInfo);
  }
  if (cell.state.status !== 'unverified') {
    children.push(
      el('p', {
        className: 'verify__current-value',
        text: t('verify.decidedValue', { value: formatCardValue(cell, cell.state.value) ?? t('verify.valueEmpty') }),
      }),
    );
  }
  // 許容値外の警告（issue #254・形態 A）。確定値だけを対象にする（AI 値は判定前の情報であり、
  // 人の確定値ではないため警告しない）。保存はブロックせず情報提示のみ
  const enumNote = renderAllowedValuesNote(
    cell.field,
    cell.state.value,
    model.canEditSchema === true,
  );
  if (enumNote !== null) {
    children.push(enumNote);
  }
  const quote = renderQuote(cell, model, handlers);
  if (quote !== null) {
    children.push(quote);
  }
  // flow 図（mermaid）の描画プレビュー + 保存時構文チェック警告（issue #109）。
  // 独立入力モードでも人間の入力値に対して同じプレビューが機能する（ui-states.md §3）
  const mermaidToggle = renderMermaidPreviewToggle(cell, model);
  if (mermaidToggle !== null) {
    children.push(mermaidToggle);
  }
  const mermaidWarning = renderMermaidWarning(cell, model);
  if (mermaidWarning !== null) {
    children.push(mermaidWarning);
  }
  if (model.editing !== null && model.editing.cellKey === cell.cellKey) {
    children.push(renderEditor(cell, model.editing.action, handlers, mode, model));
  } else {
    const warning = model.unanchoredAcceptWarning;
    if (mode === 'review' && warning != null && warning.cellKey === cell.cellKey) {
      children.push(el('p', {
        className: 'verify__unanchored-warning',
        attributes: { role: 'alert' },
        text: t(warning.reason === 'derivation' ? 'verify.derivationAcceptWarning'
          : warning.reason === 'failed' ? 'verify.unanchoredAcceptFailed' : 'verify.unanchoredAcceptUnchecked'),
      }));
    }
    children.push(...renderActionArea(cell, handlers, mode, model));
  }
  const node = el('div', { className: 'verify__cell', attributes: { tabindex: '-1' } }, children);
  node.dataset['cellKey'] = cell.cellKey;
  if (cell.cellKey === model.focusedCellKey) {
    node.classList.add('verify__cell--focused');
  }
  node.addEventListener('focusin', () => {
    if (cell.cellKey !== model.focusedCellKey) {
      handlers.onFocusCell(cell.cellKey);
    }
  });
  return node;
}
