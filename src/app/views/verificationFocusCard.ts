// フォーカスモード（issue #38 段階B）: 検証ユニット 1 枚のカード描画（純 render）。
// verificationForm.ts の renderVerificationForm から layoutMode='focus' のときに呼ばれる。
// タブ行・進捗バー・群構成カード・アウトカム追加フォーム・ロック中タブの案内は呼び出し側
// （renderVerificationForm）が共通描画するため、ここではユニット単位の中身だけを描く:
//   1. ユニットヘッダ（位置 + 見出し）
//   2. マトリクス（<table>。行 = フィールド、列 = ユニットの列。セルはボタンでクリックすると
//      onFocusCell）
//   3. プリセット要約行（unit.summary が非 null のときだけ）
//   4. 詳細ストリップ（フォーカス中セル 1 件。verificationCellCard.renderCell をそのまま再利用し、
//      quote・判定操作・編集入力等をコピペ複製しない）
//   5. 直近判定バー（ユニットをまたいでも直近判定セルの undo を固定表示する）
import type { Decision } from '../../domain/decision';
import { NOT_REPORTED_TOKEN } from '../../domain/annotation';
import { formatFieldValue } from '../../lib/formatFieldValue';
import type { VerificationCell } from '../../features/verification/cells';
import type { FocusUnit, FocusUnitColumn, FocusUnitRow } from '../../features/verification/focusUnits';
import type { ConsistencyCoverage } from '../../features/verification/consistencyChecks';
import type { RobAlgorithmInfo } from '../../features/verification/robAlgorithm';
import { t } from '../../lib/i18n';
import { el } from '../ui/dom';
import {
  renderCell,
  renderConsultBadge,
  renderConsultButton,
  renderConsultHint,
  renderConsultNote,
  renderStatusChip,
  type CellCardHandlers,
  type CellCardModel,
  type CellHighlightInfo,
  type QuoteEditState,
} from './verificationCellCard';
import { allowedValuesWarningText, renderAllowedValuesBadge } from './enumChoiceEditor';
import type { UnanchoredReason } from '../../features/verification/unanchoredAccept';

/** renderVerificationFocusCard が要求するハンドラ集合（詳細ストリップ・マトリクスの双方で使う） */
export interface VerificationFocusCardHandlers extends CellCardHandlers {
  /**
   * ユニット送り（前 = -1 / 次 = 1）。ユニットヘッダの前後ボタン（issue #82）が呼ぶ。
   * verificationPanel の moveToAdjacentUnit と同じ着地ロジックを共有する（キーボード
   * Shift+J/K のマウス版であり、判定状況に関係なく隣接ユニットへ移動し、着地はそのユニットの
   * 最初の未判定セル → 無ければ先頭セル。端では停止＝折り返さない）
   */
  onMoveUnit(delta: number): void;
}

export interface VerificationFocusCardModel {
  quoteEdit?: ReadonlyMap<string, QuoteEditState>;
  /** 表示中のユニット（verificationPanel が focusedCellKey から解決する） */
  unit: FocusUnit;
  /** タブ内でのユニット位置（1 始まり） */
  unitIndex: number;
  /** タブの全ユニット数 */
  totalUnits: number;
  /** 未判定セルを含む残りユニット数（現在ユニットが未判定を含む場合も数える） */
  remainingUnits: number;
  focusedCellKey: string | null;
  /** 値入力中のセル（edit = AI 値の修正 / reject = 棄却して手入力） */
  editing: { cellKey: string; action: 'edit' | 'reject' } | null;
  highlightInfo: ReadonlyMap<string, CellHighlightInfo>;
  /** テキスト層があるとき true（false なら「本文内を検索」を出さない） */
  canSearchText: boolean;
  /** 直近判定セル（無ければ null）。ユニットをまたいで表示する固定バー用 */
  recentCell: VerificationCell | null;
  /**
   * 検証パネルの入力モード（独立二重レビュー機能。design §5.2）。省略時は 'review'。
   * 詳細ストリップ（renderCell）へそのまま渡す
   */
  mode?: 'review' | 'independent';
  /**
   * 決定論的な数値整合性チェック（issue #65）の警告。cellKey → メッセージ一覧。
   * マトリクスボタンのバッジ（renderMatrixDataCell）と詳細ストリップ（renderCell）の双方へ渡す
   */
  consistencyWarnings: ReadonlyMap<string, string[]>;
  consistencyCoverage: ReadonlyMap<string, ConsistencyCoverage>;
  /**
   * RoB 2 signaling question からのアルゴリズム提案（issue #61）。cellKey → 情報。
   * マトリクスボタンの不一致バッジ（renderMatrixDataCell）と詳細ストリップ（renderCell）の
   * 双方へ渡す
   */
  robAlgorithmInfo: ReadonlyMap<string, RobAlgorithmInfo>;
  /** relocate-quote（issue #94）: 「AI で再特定」ボタンを出すか。詳細ストリップ（renderCell）へそのまま渡す */
  canRelocateQuote?: boolean;
  /** relocate-quote の実行状態（issue #94）。cellKey → 'running' / 'not_found' */
  relocateStatus?: ReadonlyMap<string, 'running' | 'not_found'>;
  /**
   * flow 図（mermaid）の保存時構文チェック警告（issue #109）。cellKey → 理由。
   * 詳細ストリップ（renderCell）へそのまま渡す
   */
  mermaidWarnings?: ReadonlyMap<string, string>;
  /** enum 項目の「その他（自由入力）」候補（issue #254）。詳細ストリップ（renderCell）へそのまま渡す */
  enumCandidates?: ReadonlyMap<string, readonly string[]>;
  /** 「許容値外」警告に `#/schema` 導線を出してよいか（issue #254。owner のみ true） */
  canEditSchema?: boolean;
  /** 自分のセルごとの有効な要相談イベント。値の判定とは独立。 */
  consultFlags?: ReadonlyMap<string, Decision>;
  /**
   * 「要相談」の初回案内を出すセル（issue #425）。フォーカスモードでは直近判定バーの
   * トグルの横にだけ出す（詳細ストリップには渡さない。同じセルに 2 つ出るのを防ぐ）
   */
  consultHintCellKey?: string | null;
  /** 要相談のメモ欄の書きかけ（issue #425）。verificationCellCard.CellCardModel 参照 */
  consultNoteDrafts?: ReadonlyMap<string, string>;
  /** 照合できなかった引用のセルの accept 前の警告（issue #381）。verificationCellCard.CellCardModel 参照 */
  unanchoredAcceptWarning?: { cellKey: string; reason: UnanchoredReason } | null;
}

/**
 * セルの表示値（判定確定値 > AI 値 > 「—」）。renderAiSummary の表記に合わせ、
 * NOT_REPORTED_TOKEN は「未報告（NR）」に読み替える
 */
function displayValue(cell: VerificationCell): string {
  const raw = cell.state.value ?? (cell.evidence?.notReported ? NOT_REPORTED_TOKEN : cell.evidence?.value) ?? null;
  if (raw === null) {
    return '—';
  }
  if (raw === NOT_REPORTED_TOKEN) {
    return t('verify.aiNotReported', { token: NOT_REPORTED_TOKEN });
  }
  return formatFieldValue(cell.field, raw)!;
}

/**
 * ユニット送りボタン（issue #82: Shift+J/K のマウス版）。端（先頭 / 末尾）では disabled にし、
 * キーボードの「折り返さない」挙動と一致させる。aria-label / title にキーボードヒントを添える
 */
function renderUnitNavButton(
  direction: 'prev' | 'next',
  model: VerificationFocusCardModel,
  handlers: VerificationFocusCardHandlers,
): HTMLElement {
  const isPrev = direction === 'prev';
  const disabled = isPrev ? model.unitIndex <= 1 : model.unitIndex >= model.totalUnits;
  const shortcutHint = isPrev ? 'Shift+K' : 'Shift+J';
  const label = isPrev ? t('verify.focusPrevUnit') : t('verify.focusNextUnit');
  const navTitle = t('verify.focusNavTitle', { label, hint: shortcutHint });
  const button = el('button', {
    className: `focus-card__nav focus-card__nav--${direction}`,
    text: label,
    attributes: {
      type: 'button',
      'aria-label': navTitle,
      title: navTitle,
    },
  }) as HTMLButtonElement;
  button.disabled = disabled;
  button.addEventListener('click', () => handlers.onMoveUnit(isPrev ? -1 : 1));
  return button;
}

function renderUnitHeader(
  model: VerificationFocusCardModel,
  handlers: VerificationFocusCardHandlers,
): HTMLElement {
  const positionRow = el('div', { className: 'focus-card__position-row' }, [
    renderUnitNavButton('prev', model, handlers),
    el('p', {
      id: 'verify-focus-position',
      className: 'focus-card__position',
      text: t('verify.focusPosition', {
        index: model.unitIndex,
        total: model.totalUnits,
        remaining: model.remainingUnits,
      }),
    }),
    renderUnitNavButton('next', model, handlers),
  ]);
  return el('div', { className: 'focus-card__header' }, [
    positionRow,
    el('h4', { className: 'focus-card__heading', text: model.unit.heading }),
  ]);
}

function renderMatrixDataCell(
  cell: VerificationCell | null,
  column: FocusUnitColumn,
  fieldLabel: string,
  model: VerificationFocusCardModel,
  handlers: VerificationFocusCardHandlers,
): HTMLElement {
  if (cell === null) {
    return el('td', { className: 'focus-card__matrix-cell focus-card__matrix-cell--empty' }, [
      el('span', { text: '—' }),
    ]);
  }
  const value = displayValue(cell);
  const warnings = model.consistencyWarnings.get(cell.cellKey) ?? [];
  const baseLabel = `${fieldLabel} × ${column.label}: ${value}`;
  const trailing: HTMLElement[] = [renderStatusChip(cell.state.status)];
  const attributes: Record<string, string> = { type: 'button', 'aria-label': baseLabel };
  if (model.consultFlags?.has(cell.cellKey) === true) {
    // 要相談の札（issue #425）。ボタンは aria-label を明示しているため読み上げ名にも足す
    trailing.push(renderConsultBadge());
    attributes['aria-label'] = `${baseLabel}${t('verify.consultAriaSuffix')}`;
  }
  const titleParts: string[] = [];
  if (warnings.length > 0) {
    // 決定論的な数値整合性チェック（issue #65）: バッジ + aria-label / title に警告文を含める
    // （判定操作は増やさない情報提示のみ）
    trailing.push(
      el('span', {
        className: 'verify__consistency-badge',
        attributes: { 'aria-hidden': 'true' },
        text: '⚠',
      }),
    );
    attributes['aria-label'] = `${attributes['aria-label']}${t('verify.consistencyAriaSuffix', { warnings: warnings.join('。') })}`;
    titleParts.push(...warnings);
  }
  const robInfo = model.robAlgorithmInfo.get(cell.cellKey);
  if (robInfo?.mismatch === true) {
    // RoB 2 アルゴリズム提案との不一致（issue #61）: #65 と同じバッジパターンを踏襲する
    trailing.push(
      el('span', {
        className: 'verify__rob-badge',
        attributes: { 'aria-hidden': 'true' },
        text: '⚠',
      }),
    );
    const robMessage = t('verify.robMismatch', {
      suggestion: robInfo.suggestion as string,
      current: String(robInfo.currentValue),
    }).replace(/^⚠ /, '');
    attributes['aria-label'] = `${attributes['aria-label']}${t('verify.robAriaSuffix', { message: robMessage })}`;
    titleParts.push(robMessage);
  }
  // 許容値外の警告（issue #254・形態 B）。#65 / #61 と同じバッジ + aria-label / title のパターン
  const enumWarning = allowedValuesWarningText(cell.field, cell.state.value);
  if (enumWarning !== null) {
    trailing.push(renderAllowedValuesBadge());
    const enumMessage = enumWarning.replace(/^⚠ /, '');
    attributes['aria-label'] =
      `${attributes['aria-label']}${t('verify.enumAriaSuffix', { message: enumMessage })}`;
    titleParts.push(enumMessage);
  }
  if (titleParts.length > 0) {
    attributes['title'] = titleParts.join('\n');
  }
  // 隣接する span の表示文字を、DOM にない空白を挟まず名前の先頭へ含める。
  const visibleTrailing = trailing.filter((item) => item.getAttribute('aria-hidden') !== 'true')
    .map((item) => item.textContent).join('');
  attributes['aria-label'] = `${value}${visibleTrailing}: ${attributes['aria-label']}`;
  const button = el(
    'button',
    { className: 'focus-card__matrix-btn', attributes },
    [
      el('span', { className: 'focus-card__matrix-value', text: value }),
      el('span', { className: 'focus-card__matrix-trailing' }, trailing),
    ],
  );
  if (cell.cellKey === model.focusedCellKey) {
    button.classList.add('focus-card__matrix-btn--focused');
  }
  button.addEventListener('click', () => handlers.onFocusCell(cell.cellKey));
  return el('td', { className: 'focus-card__matrix-cell' }, [button]);
}

function renderMatrixRow(
  row: FocusUnitRow,
  columns: readonly FocusUnitColumn[],
  model: VerificationFocusCardModel,
  handlers: VerificationFocusCardHandlers,
): HTMLElement {
  const cells = row.cells.map((cell, index) =>
    renderMatrixDataCell(cell, columns[index] as FocusUnitColumn, row.field.fieldLabel, model, handlers),
  );
  return el('tr', {}, [
    el('th', { attributes: { scope: 'row' }, text: row.field.fieldLabel }),
    ...cells,
  ]);
}

function renderMatrix(
  model: VerificationFocusCardModel,
  handlers: VerificationFocusCardHandlers,
): HTMLElement {
  const headerRow = el('tr', {}, [
    el('th', { className: 'focus-card__matrix-colhead', attributes: { scope: 'col' }, text: t('verify.focusItemHead') }),
    ...model.unit.columns.map((column) =>
      el('th', { className: 'focus-card__matrix-colhead', attributes: { scope: 'col' }, text: column.label }),
    ),
  ]);
  const bodyRows = model.unit.rows.map((row) => renderMatrixRow(row, model.unit.columns, model, handlers));
  return el('table', { id: 'verify-focus-matrix', className: 'focus-card__matrix' }, [
    el('thead', {}, [headerRow]),
    el('tbody', {}, bodyRows),
  ]);
}

/** unit の行から cellKey に一致するセルを探す（フォーカス中セルの詳細表示用） */
function findUnitCell(unit: FocusUnit, cellKey: string | null): VerificationCell | null {
  if (cellKey === null) {
    return null;
  }
  for (const row of unit.rows) {
    for (const cell of row.cells) {
      if (cell !== null && cell.cellKey === cellKey) {
        return cell;
      }
    }
  }
  return null;
}

/**
 * 整合性チェックの適用の状況の 1 行（issue #624）。一覧モードのグループ見出しの直下と、
 * フォーカスモードの詳細ストリップで共有する。適用 + 材料不足が 0 件（全規則が対象外）なら null
 */
export function renderConsistencyCoverage(coverage: ConsistencyCoverage | undefined): HTMLElement | null {
  if (coverage === undefined || coverage.applied + coverage.insufficient === 0) {
    return null;
  }
  const { applied, insufficient, unreadableFields } = coverage;
  let text: string;
  if (applied === 0) {
    text = t('verify.consistencyCoveragePending', { n: insufficient });
  } else {
    text = t('verify.consistencyCoverageApplied', { applied });
    if (insufficient > 0) {
      text += t('verify.consistencyCoverageInsufficient', { n: insufficient });
    }
  }
  const line = el('p', { className: 'verify__consistency-coverage', text });
  for (const { label, raw } of unreadableFields) {
    line.append(' ', el('span', { text: t('verify.consistencyCoverageUnreadable', { label, raw }) }));
  }
  return line;
}

/**
 * 詳細ストリップ: フォーカス中セル 1 件を、既存のセルカード描画（verificationCellCard.renderCell）
 * をそのまま再利用して表示する。判定済みブロックの概念を持たないため expandedDecidedKey は常に null
 * （「たたむ」ボタンは出さない）
 */
function renderDetailStrip(
  model: VerificationFocusCardModel,
  handlers: VerificationFocusCardHandlers,
): HTMLElement {
  const cell = findUnitCell(model.unit, model.focusedCellKey);
  if (cell === null) {
    return el('p', {
      id: 'verify-focus-detail',
      className: 'focus-card__detail-empty',
      text: t('verify.focusDetailEmpty'),
    });
  }
  const cellCardModel: CellCardModel = {
    quoteEdit: model.quoteEdit,
    focusedCellKey: model.focusedCellKey,
    editing: model.editing,
    expandedDecidedKey: null,
    highlightInfo: model.highlightInfo,
    canSearchText: model.canSearchText,
    mode: model.mode,
    consistencyWarnings: model.consistencyWarnings,
    robAlgorithmInfo: model.robAlgorithmInfo,
    canRelocateQuote: model.canRelocateQuote,
    relocateStatus: model.relocateStatus,
    mermaidWarnings: model.mermaidWarnings,
    // CellCardModel はフィールドごとの明示コピーのため、モデル追加時はここへの配線が要る
    // （「renderCell 再利用で自動追随」は描画ロジックだけの話。issue #254 レビュー指摘）
    enumCandidates: model.enumCandidates,
    canEditSchema: model.canEditSchema,
    consultFlags: model.consultFlags,
    consultNoteDrafts: model.consultNoteDrafts,
    // 初回案内は直近判定バー側に出す。直近判定セルをこのストリップで開いているときだけここに出す
    consultHintCellKey: model.recentCell?.cellKey === model.focusedCellKey ? model.consultHintCellKey : null,
    unanchoredAcceptWarning: model.unanchoredAcceptWarning,
  };
  const coverage = renderConsistencyCoverage(model.consistencyCoverage.get(cell.entityKey));
  // 整合性チェックの適用の状況（issue #624）は、一覧モードの見出し直下と揃えてセルカードの前に置く
  return el('div', { id: 'verify-focus-detail', className: 'focus-card__detail' }, [
    ...(coverage === null ? [] : [coverage]),
    renderCell(cell, cellCardModel, handlers),
  ]);
}

/**
 * 直近判定バー。ユニットをまたいでも直近判定セルへ z（戻す）を効かせるための固定表示
 * （requirements: 「ユニットをまたいでも直近判定セルに効く」）。直近判定が無ければ null
 */
function renderRecentBar(
  model: VerificationFocusCardModel,
  handlers: VerificationFocusCardHandlers,
): HTMLElement[] {
  const cell = model.recentCell;
  if (cell === null) {
    return [];
  }
  const undoButton = el('button', {
    className: 'focus-card__recent-undo',
    text: t('verify.actionUndo'),
    attributes: { type: 'button' },
  });
  undoButton.disabled = cell.state.stack.length === 0;
  undoButton.addEventListener('click', () => handlers.onUndo(cell.cellKey));
  const barChildren: HTMLElement[] = [
    el('span', { className: 'focus-card__recent-label-lead', text: t('verify.recentLead') }),
    renderStatusChip(cell.state.status),
    el('span', { className: 'focus-card__recent-label', text: cell.field.fieldLabel }),
    el('span', { className: 'focus-card__recent-value', text: `= ${displayValue(cell)}` }),
    undoButton,
  ];
  // 確定するとフォーカスは次のセルへ移るため、確定したばかりのセルの「要相談」を
  // この帯からも付け外せるようにする（issue #425）。メモ欄・初回案内も帯の直下に出す
  const extras: HTMLElement[] = [];
  // 直近判定セルを詳細ストリップでも開いている（全セル判定済みで留まった等）ときは、
  // 同じトグル・メモ欄が 2 つ並ばないよう詳細ストリップ側だけに出す
  if (handlers.onConsultToggle !== undefined && cell.cellKey !== model.focusedCellKey) {
    barChildren.push(renderConsultButton(cell, model, handlers.onConsultToggle));
    for (const node of [
      renderConsultHint(cell, model, handlers.onConsultHintClose),
      renderConsultNote(cell, model, handlers),
    ]) {
      if (node !== null) extras.push(node);
    }
  }
  const bar = el(
    'div',
    {
      id: 'verify-focus-recent',
      className: 'focus-card__recent',
      attributes: { role: 'status', 'aria-live': 'polite' },
    },
    barChildren,
  );
  return [bar, ...extras];
}

export function renderVerificationFocusCard(
  model: VerificationFocusCardModel,
  handlers: VerificationFocusCardHandlers,
): HTMLElement {
  const children: HTMLElement[] = [renderUnitHeader(model, handlers), renderMatrix(model, handlers)];
  if (model.unit.summary !== null) {
    children.push(
      el('p', { className: 'focus-card__summary', text: t('verify.focusSummary', { summary: model.unit.summary }) }),
    );
  }
  children.push(renderDetailStrip(model, handlers));
  children.push(...renderRecentBar(model, handlers));
  return el('section', { id: 'verify-focus-card', className: 'focus-card' }, children);
}
