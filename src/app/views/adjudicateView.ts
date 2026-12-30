import { createSavingBadge } from '../ui/savingBadge';
import { resolveFetchedPricing } from '../fetchedPricing';
import { outcomeListCandidates } from '../../features/schema/outcomeListContext';
import { renderOutcomeCandidates, renderOutcomeSchemaNotice } from './outcomeListNotice';
import { renderAdjudicateQuotes } from './adjudicateQuotes';
// `#/adjudicate`: 裁定（S12。docs/design-independent-dual-review.md §6・§9 PR3・§13）。
// owner / adjudicator のみ到達可能（guards.ts）。状態: 読み込み中 / 失敗 / study 一覧
// （ゲート付き。両者の完了状況のみ表示し値・判定内訳は見せない）/ 裁定中（群構成突き合わせ →
// セル一覧）。
//
// issue #63 の追加分:
// - 3 人以上のレビュアー対応: human annotator が 3 名以上の study はペア選択セレクト
//   （.adjudicate__pair-select）で裁定する 2 名の組を選び、選択ペアのゲート達成時か途中で開いた研究で開始できる
// - arm 並べ替えマッピング: 群構成カードのマッピングテーブル（#adjudicate-arm-map）で
//   A の各群に対応する B の群を選ぶ（既定は名称一致 → 位置対応 → 残り物同士の自動対応）
// - PDF 参照ペイン（app/views/adjudicatePdfPane.ts）の Evidence 根拠ハイライト: セル一覧の
//   「根拠を表示」ボタン（AI 根拠があるセルのみ表示）をクリックすると、該当 Evidence の
//   出所文書へ切替え + ハイライトへジャンプする。あわせて各レビュアーの Decisions.note
//   （あれば）を A / B の値の横に表示する。オフラインキュー退避中の裁定書き込み件数
//   （検証側と共有する 'decisions' キュー）はヘッダにバナー表示する
import { formatKappa } from './dashboardAgreement';
import type { AgreementDisagreement, AgreementReport, FieldAgreement } from '../../features/adjudication/agreement';
import { unmappedBArms } from '../../features/adjudication/armMatch';
import { indexEvidenceByCellKey, type AdjudicationCell } from '../../features/adjudication/cellMatch';
import type { StudyGate } from '../../features/adjudication/gate';
import { entityKeyLabel } from '../../features/verification/cells';
import { canAskPaper } from '../../features/verification/chatAssist';
import { deriveCellStates, emptyCellState, type CellState } from '../../features/verification/cellState';
import { buildEnumCandidates, collectOtherValues } from '../../features/verification/enumOptions';
import { formatPilotRunDate } from '../ui/formatPilotRunDate';
import { t, type MessageKey } from '../../lib/i18n';
import { STUDY_ENTITY_KEY } from '../../utils/entityKey';
import type { AdjudicateStudyRow, AdjudicateWorking, AppState } from '../store';
import { el } from '../ui/dom';
import { headingWithHelp } from '../ui/helpButton';
import {
  focusAdjudicateEvidence,
  renderAdjudicatePdfPane,
  showAdjudicateCitation,
} from './adjudicatePdfPane';
import { renderAskPaperPanel } from './askPaperPanel';
import { renderAllowedValuesNote, renderEnumChoiceEditor } from './enumChoiceEditor';
import { renderMultiEnumChoiceEditor } from './multiEnumChoiceEditor';
import { formatMultiSelectForDisplay } from '../../domain/multiSelect';
import type { ViewContext } from './types';

type ChipStatus = 'match' | 'mismatch' | 'empty' | 'accept' | 'edit' | 'reject' | 'not_reported' | 'skipped';

// 表示言語に追従させるため、ラベルは描画時に t() で解決する（キー対応表のみ固定。issue #93）
const CHIP_LABEL_KEYS: Record<ChipStatus, MessageKey> = {
  match: 'adjudicate.chipMatch',
  mismatch: 'adjudicate.chipMismatch',
  empty: 'adjudicate.chipBothEmpty',
  accept: 'adjudicate.chipAccept',
  edit: 'adjudicate.chipEdit',
  reject: 'adjudicate.chipReject',
  not_reported: 'adjudicate.chipNotReported',
  skipped: 'adjudicate.chipSkipped',
};

function displayValue(value: string | null): string {
  return value === null ? t('adjudicate.valueNone') : value;
}

function chipStatus(cell: AdjudicationCell, consensusState: CellState, skipped: boolean): ChipStatus {
  if (skipped) {
    return 'skipped';
  }
  if (consensusState.status !== 'unverified') {
    return consensusState.status;
  }
  if (cell.bothEmpty) {
    return 'empty';
  }
  return cell.matches ? 'match' : 'mismatch';
}

// ---------------------------------------------------------------------------
// study 一覧（ゲート付き）
// ---------------------------------------------------------------------------

/** 両者の完了状況の表示文言（値・判定内訳は見せない = 盲検の継続） */
function gateProgressText(annotatorA: string, annotatorB: string, gate: StudyGate): string {
  return t('adjudicate.gateProgress', {
    a: annotatorA,
    aDecided: gate.progressA.decided,
    aTotal: gate.progressA.total,
    b: annotatorB,
    bDecided: gate.progressB.decided,
    bTotal: gate.progressB.total,
  });
}

function openButton(studyId: string, ctx: ViewContext): HTMLElement {
  const open = el('button', {
    className: 'adjudicate__open-button',
    text: t('adjudicate.open'),
    attributes: { type: 'button' },
  });
  open.addEventListener('click', () => ctx.adjudicate.onSelectStudy(studyId));
  return open;
}

function studyLabelCell(row: AdjudicateStudyRow): HTMLElement {
  const cell = el('td', { className: 'adjudicate__list-label', text: row.study.studyLabel });
  if (row.openedAt !== null) {
    cell.append(el('div', {}, [el('span', {
      className: 'dashboard__excluded adjudicate__opened',
      text: t('adjudicate.opened', { date: formatPilotRunDate(row.openedAt) }),
    })]));
  }
  if (row.outsideAnnotators.length > 0)
    cell.append(
      el('p', {
        className: 'adjudicate__outside-note',
        text: t('adjudicate.outsideNote', { email: row.outsideAnnotators.join(', ') }),
      }),
    );
  return cell;
}

/** 3 名以上の study（issue #63）: 裁定する 2 名の組を選ぶセレクト + 選択ペアの完了状況 */
function renderSelectablePairRow(
  row: AdjudicateStudyRow,
  state: AppState,
  ctx: ViewContext,
): HTMLElement {
  const cells: HTMLElement[] = [studyLabelCell(row)];
  const options = row.pairOptions ?? [];
  const selection = state.adjudicate.pairSelections[row.study.studyId];
  const selectedIndex =
    selection === undefined
      ? -1
      : options.findIndex(
          (option) => option.annotatorA === selection.annotatorA && option.annotatorB === selection.annotatorB,
        );

  const select = el('select', {
    className: 'adjudicate__pair-select',
    attributes: { 'aria-label': t('adjudicate.pairSelectAria', { label: row.study.studyLabel }) },
  }) as HTMLSelectElement;
  select.append(el('option', { text: t('adjudicate.pairPlaceholder'), attributes: { value: '' } }));
  options.forEach((option, index) => {
    select.append(
      el('option', {
        text: `${option.annotatorA} × ${option.annotatorB}`,
        attributes: { value: String(index) },
      }),
    );
  });
  select.value = selectedIndex >= 0 ? String(selectedIndex) : '';
  select.addEventListener('change', () => {
    const option = select.value === '' ? undefined : options[Number(select.value)];
    ctx.adjudicate.onSelectPair(
      row.study.studyId,
      option === undefined ? null : { annotatorA: option.annotatorA, annotatorB: option.annotatorB },
    );
  });

  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;
  const statusChildren: HTMLElement[] = [select];
  statusChildren.push(
    selected !== undefined
      ? el('p', {
          className: 'adjudicate__pair-progress',
          text: gateProgressText(selected.annotatorA, selected.annotatorB, selected.gate),
        })
      : el('p', {
          className: 'adjudicate__pair-progress',
          text: t('adjudicate.pairNote'),
        }),
  );
  cells.push(el('td', {}, statusChildren));

  cells.push(
    selected !== undefined && (selected.gate.ready || row.openedAt !== null)
      ? el('td', {}, [openButton(row.study.studyId, ctx)]) : el('td', {}),
  );
  return el('tr', { className: 'adjudicate__list-row', attributes: { 'data-study-id': row.study.studyId } }, cells);
}

function renderListRow(row: AdjudicateStudyRow, state: AppState, ctx: ViewContext): HTMLElement {
  if (row.pair.kind === 'selectable') {
    return renderSelectablePairRow(row, state, ctx);
  }

  const cells: HTMLElement[] = [studyLabelCell(row)];

  if (row.pair.kind === 'waiting') {
    cells.push(
      el('td', { text: t('adjudicate.waiting') }),
      el('td', {}),
    );
    return el('tr', { className: 'adjudicate__list-row adjudicate__list-row--dimmed' }, cells);
  }

  const { gate } = row;
  const status = el('td', { text: gate === null ? '' : gateProgressText(row.pair.annotatorA, row.pair.annotatorB, gate) });
  cells.push(status);

  if (row.openingCounts) {
    status.append(el('br'), el('small', { text: t('adjudicate.waiting') }));
    const button = el('button', {
      className: 'adjudicate__open-early', text: t('adjudicate.openEarly'), attributes: { type: 'button' },
    });
    button.disabled = state.adjudicate.saving || state.adjudicate.agreementLoading;
    button.addEventListener('click', () => ctx.adjudicate.onOpenEarly(row.study.studyId));
    cells.push(el('td', {}, [button]));
  } else if (gate?.ready || row.openedAt !== null) {
    cells.push(el('td', {}, [openButton(row.study.studyId, ctx)]));
  } else {
    cells.push(el('td', {}));
    return el('tr', { className: 'adjudicate__list-row adjudicate__list-row--dimmed' }, cells);
  }
  return el('tr', { className: 'adjudicate__list-row', attributes: { 'data-study-id': row.study.studyId } }, cells);
}

function renderList(rows: readonly AdjudicateStudyRow[], state: AppState, ctx: ViewContext): HTMLElement {
  if (rows.length === 0) {
    return el('p', {
      id: 'adjudicate-empty',
      attributes: { 'data-tour': 'dual-review-studies' },
      text: t('adjudicate.emptyList'),
    });
  }
  const children: HTMLElement[] = [];
  // issue #117 ④: 3 名以上の study（ペア選択セレクトが出る行）が 1 件でもあるとき、
  // 選択がセッション内のみ（永続化なし）である旨を一覧の直上に明示する
  if (rows.some((row) => row.pair.kind === 'selectable')) {
    children.push(
      el('p', { className: 'adjudicate__pair-session-note', text: t('adjudicate.pairSessionNote') }),
    );
  }
  children.push(
    el('table', { id: 'adjudicate-list', className: 'adjudicate__list' }, [
      el('thead', {}, [
        el('tr', {}, [
          el('th', { text: t('adjudicate.headStudy') }),
          el('th', { text: t('adjudicate.headStatus') }),
          el('th', { text: t('adjudicate.headAction') }),
        ]),
      ]),
      el('tbody', {}, rows.map((row) => renderListRow(row, state, ctx))),
    ]),
  );
  return el('div', { className: 'adjudicate__list-wrap', attributes: { 'data-tour': 'dual-review-studies' } }, children);
}

// ---------------------------------------------------------------------------
// 裁定中: 群構成の突き合わせ
// ---------------------------------------------------------------------------

/** B の群名のうち複数の群で重複しているものを集める（issue #117 ④の判定材料） */
function duplicateArmNames(armsB: readonly { armName: string }[]): Set<string> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const armB of armsB) {
    const name = armB.armName.trim();
    if (seen.has(name)) {
      duplicates.add(name);
    }
    seen.add(name);
  }
  return duplicates;
}

/** B の群名で選択肢を作る。同名の群が複数あると区別がつかないため、その名前だけ armKey を併記する（issue #117 ④） */
function armOptionLabel(armB: AdjudicateWorking['armsB'][number], duplicateNames: ReadonlySet<string>): string {
  if (!duplicateNames.has(armB.armName.trim())) {
    return armB.armName;
  }
  return t('adjudicate.armMapOptionWithKey', { name: armB.armName, key: armB.armKey });
}

/**
 * arm 並べ替えマッピングテーブル（issue #63）: 1 行 = A の群。「対応する B の群」セレクトで
 * 対応を手動変更できる（同じ B 群を選ぶと元の行の対応は service 側で自動解除される）。
 * B に同名の群が複数あるときは選択肢にキーを併記して区別する（issue #117 ④）
 */
function renderArmMappingTable(working: AdjudicateWorking, ctx: ViewContext): HTMLElement {
  const duplicateNames = duplicateArmNames(working.armsB);
  const rows = working.armsA.map((armA, index) => {
    const select = el('select', {
      className: 'adjudicate__arm-map-select',
      attributes: { 'aria-label': t('adjudicate.armMapAria', { name: armA.armName }) },
    }) as HTMLSelectElement;
    select.append(el('option', { text: t('adjudicate.armMapNone'), attributes: { value: '' } }));
    for (const armB of working.armsB) {
      select.append(
        el('option', { text: armOptionLabel(armB, duplicateNames), attributes: { value: armB.armKey } }),
      );
    }
    select.value = working.armMapping[index] ?? '';
    select.addEventListener('change', () => {
      ctx.adjudicate.onArmMappingChange(index, select.value === '' ? null : select.value);
    });
    return el('tr', {}, [el('td', { text: armA.armName }), el('td', {}, [select])]);
  });
  return el('table', { id: 'adjudicate-arm-map', className: 'adjudicate__arm-map' }, [
    el('thead', {}, [
      el('tr', {}, [
        el('th', { text: t('adjudicate.armMapHeadA') }),
        el('th', { text: t('adjudicate.armMapHeadB') }),
      ]),
    ]),
    el('tbody', {}, rows),
  ]);
}

function renderArmDraftEditor(working: AdjudicateWorking, ctx: ViewContext): HTMLElement {
  const rows = working.armDraft.map((row, index) => {
    const input = el('input', {
      className: 'adjudicate__arm-draft-input',
      attributes: { type: 'text', 'aria-label': t('adjudicate.armDraftNameAria', { n: index + 1 }) },
    }) as HTMLInputElement;
    input.value = row.armName;
    input.addEventListener('change', () => ctx.adjudicate.onArmDraftChange(index, input.value));
    const remove = el('button', {
      className: 'adjudicate__arm-draft-remove',
      text: t('verify.armRemove'),
      attributes: { type: 'button', 'aria-label': t('adjudicate.armDraftRemoveAria', { n: index + 1 }) },
    });
    remove.addEventListener('click', () => ctx.adjudicate.onArmDraftRemove(index));
    return el('div', { className: 'adjudicate__arm-draft-row' }, [input, remove]);
  });
  const add = el('button', {
    id: 'adjudicate-arm-add',
    text: t('verify.armAdd'),
    attributes: { type: 'button' },
  });
  add.addEventListener('click', () => ctx.adjudicate.onArmDraftAdd());
  const confirm = el('button', {
    id: 'adjudicate-arm-confirm',
    text: t('adjudicate.armConfirm'),
    attributes: { type: 'button' },
  });
  confirm.addEventListener('click', () => ctx.adjudicate.onConfirmArms(working.armDraft));
  return el('div', { className: 'adjudicate__arm-draft' }, [...rows, add, confirm]);
}

function renderArmCard(working: AdjudicateWorking, ctx: ViewContext): HTMLElement {
  if (working.consensusArmStructure !== null) {
    return el('section', { id: 'adjudicate-arm-card', className: 'adjudicate__arm-card' }, [
      el('h4', { text: t('adjudicate.armConfirmedTitle') }),
      el(
        'ul',
        { className: 'adjudicate__arm-confirmed' },
        working.consensusArmStructure.arms.map((arm) => el('li', { text: arm.armName })),
      ),
    ]);
  }
  const children: HTMLElement[] = [el('h4', { text: t('adjudicate.armMatchTitle') })];
  if (working.armsPending) {
    children.push(el('p', { text: t('adjudicate.armsPending') }));
    return el('section', { id: 'adjudicate-arm-card', className: 'adjudicate__arm-card' }, children);
  }
  if (working.armsA.length > 0) {
    children.push(renderArmMappingTable(working, ctx));
  }
  const unmapped = unmappedBArms(working.armsB, working.armMapping);
  if (unmapped.length > 0) {
    children.push(
      el('p', {
        className: 'adjudicate__arm-unmapped-note',
        text: t('adjudicate.armUnmappedNote', {
          names: unmapped.map((arm) => arm.armName).join(' / '),
        }),
      }),
    );
  }
  if (working.armsMatched) {
    children.push(
      el('p', { className: 'adjudicate__arm-match-note', text: t('adjudicate.armMatchNote') }),
    );
    const adopt = el('button', {
      id: 'adjudicate-arm-adopt',
      text: t('adjudicate.armAdopt'),
      attributes: { type: 'button' },
    });
    adopt.addEventListener('click', () => ctx.adjudicate.onConfirmArms(working.armDraft));
    children.push(adopt);
  } else {
    children.push(
      el('p', {
        className: 'adjudicate__arm-mismatch-note',
        attributes: { role: 'alert' },
        text: t('adjudicate.armMismatchNote'),
      }),
      renderArmDraftEditor(working, ctx),
    );
  }
  return el('section', { id: 'adjudicate-arm-card', className: 'adjudicate__arm-card' }, children);
}

// ---------------------------------------------------------------------------
// 裁定中: セル一覧
// ---------------------------------------------------------------------------

/** A / B の値セルの中身（値 + note があれば note 表示。issue #63） */
function valueCellChildren(value: string, note: string | null, side: 'A' | 'B'): Array<HTMLElement | string> {
  const children: Array<HTMLElement | string> = [value];
  if (note !== null) {
    children.push(
      el('p', { className: 'adjudicate__cell-note', text: t('adjudicate.sideNote', { side, note }) }),
    );
  }
  return children;
}

/**
 * enum 項目の選択 UI（issue #254）に必要な、行をまたいで共通の素材。
 * renderCellSection が 1 度だけ組み立てて各行へ配る（行ごとに judgments を舐め直さない）
 */
interface AdjudicateEnumContext {
  /** field_id → 過去の consensus 値（A/B 採用を含む。design §6.4 の規則） */
  candidates: ReadonlyMap<string, readonly string[]>;
  /** 「許容値外」警告に `#/schema` 導線を出してよいか（owner のみ。adjudicator は不可） */
  canEditSchema: boolean;
}

function renderCellRow(
  cell: AdjudicationCell,
  working: AdjudicateWorking,
  consensusStates: Map<string, CellState>,
  armLocked: boolean,
  quoteLocked: boolean,
  hasEvidence: boolean,
  enumContext: AdjudicateEnumContext,
  ctx: ViewContext,
): HTMLElement {
  const consensusState = consensusStates.get(cell.cellKey) ?? emptyCellState();
  const skipped = working.skippedCellKeys.includes(cell.cellKey);
  const status = chipStatus(cell, consensusState, skipped);
  const heading = cell.entityKey === STUDY_ENTITY_KEY ? cell.field.section : entityKeyLabel(cell.entityKey);

  const fieldChildren: Array<HTMLElement | string> = [
    el('span', { className: 'adjudicate__cell-label', text: cell.field.fieldLabel }),
  ];
  if (cell.schemaVersionMismatch) {
    fieldChildren.push(
      el('span', {
        className: 'adjudicate__badge adjudicate__badge--schema-mismatch',
        text: t('adjudicate.schemaMismatchBadge'),
      }),
    );
  }
  if (hasEvidence) {
    // issue #63: AI の Evidence があるセルのみ「根拠を表示」を出す（human_independent 由来・
    // not_reported 等で quote が無いセルはボタン無し = 従来どおりハイライト非表示）
    const evidenceButton = el('button', {
      className: 'adjudicate__evidence-button',
      text: t('adjudicate.showEvidence'),
      attributes: {
        type: 'button',
        'aria-label': t('adjudicate.showEvidenceAria', { label: cell.field.fieldLabel }),
      },
    });
    evidenceButton.addEventListener('click', () => focusAdjudicateEvidence(working, cell.cellKey));
    fieldChildren.push(evidenceButton);
  }

  const quotes = renderAdjudicateQuotes(cell, working, quoteLocked ||
    (armLocked && (cell.field.entityLevel === 'arm' || cell.field.entityLevel === 'outcome_result')), ctx.adjudicate);
  if (quotes !== null) fieldChildren.push(quotes);

  const row: HTMLElement[] = [
    el('td', { text: heading }),
    el('td', {}, fieldChildren),
    el('td', {}, valueCellChildren(displayValue(formatMultiSelectForDisplay(cell.field, cell.valueA)), cell.noteA, 'A')),
    el('td', {}, valueCellChildren(displayValue(formatMultiSelectForDisplay(cell.field, cell.valueB)), cell.noteB, 'B')),
    el(
      'td',
      {},
      [el('span', { className: `adjudicate__chip adjudicate__chip--${status}`, text: t(CHIP_LABEL_KEYS[status]) })],
    ),
  ];

  const isLocked =
    armLocked && (cell.field.entityLevel === 'arm' || cell.field.entityLevel === 'outcome_result');
  const actionsCell = el('td', { className: 'adjudicate__cell-actions' });
  if (isLocked) {
    actionsCell.append(el('span', { className: 'adjudicate__locked-note', text: t('adjudicate.lockedNote') }));
  } else if (consensusState.status !== 'unverified') {
    const undo = el('button', {
      className: 'adjudicate__action adjudicate__action--undo',
      text: t('adjudicate.undo'),
      attributes: {
        type: 'button',
        'aria-label': t('adjudicate.undoAria', { label: cell.field.fieldLabel }),
      },
    });
    undo.addEventListener('click', () => ctx.adjudicate.onUndo(cell.cellKey));
    actionsCell.append(
      el('span', {
        className: 'adjudicate__current-value',
        text: t('verify.decidedValue', { value: displayValue(formatMultiSelectForDisplay(cell.field, consensusState.value)) }),
      }),
      undo,
    );
    // 許容値外の警告（issue #254・形態 A）。裁定済みセルは <td> 直下のため <a> を置ける
    const enumNote = renderAllowedValuesNote(
      cell.field,
      consensusState.value,
      enumContext.canEditSchema,
    );
    if (enumNote !== null) {
      actionsCell.append(enumNote);
    }
  } else if (skipped) {
    const unskip = el('button', {
      className: 'adjudicate__action adjudicate__action--unskip',
      text: t('adjudicate.unskip'),
      attributes: { type: 'button' },
    });
    unskip.addEventListener('click', () => ctx.adjudicate.onUnskip(cell.cellKey));
    actionsCell.append(unskip);
  } else {
    const chooseA = el('button', {
      className: 'adjudicate__action adjudicate__action--choose-a',
      text: t('adjudicate.chooseA'),
      attributes: {
        type: 'button',
        'aria-label': t('adjudicate.chooseAAria', { label: cell.field.fieldLabel }),
      },
    });
    chooseA.addEventListener('click', () => ctx.adjudicate.onChooseA(cell.cellKey));
    const chooseB = el('button', {
      className: 'adjudicate__action adjudicate__action--choose-b',
      text: t('adjudicate.chooseB'),
      attributes: {
        type: 'button',
        'aria-label': t('adjudicate.chooseBAria', { label: cell.field.fieldLabel }),
      },
    });
    chooseB.addEventListener('click', () => ctx.adjudicate.onChooseB(cell.cellKey));
    // 「第 3 の値」の入力欄。enum 項目は検証画面と同じ許容値チップ UI に差し替える
    // （issue #254）。enum でなければ null が返るので従来の自由入力へ落ちる。
    // 編集モードから抜ける概念が無い画面のため onCancel は渡さない（キャンセルボタンを出さない）
    const customAriaLabel = t('adjudicate.customAria', { label: cell.field.fieldLabel });
    const enumEditor = renderMultiEnumChoiceEditor({
      field: cell.field,
      currentValue: null,
      confirmLabel: t('verify.editConfirmIndependent'),
      onConfirm: (value) => ctx.adjudicate.onCustomValue(cell.cellKey, value),
    })?.element ?? renderEnumChoiceEditor({
      field: cell.field,
      currentValue: null,
      candidates: collectOtherValues(
        cell.field,
        enumContext.candidates.get(cell.field.fieldId) ?? [],
      ),
      ariaLabel: customAriaLabel,
      confirmLabel: t('verify.editConfirmIndependent'),
      onConfirm: (value) => ctx.adjudicate.onCustomValue(cell.cellKey, value),
    });
    const customNodes: HTMLElement[] = [];
    if (enumEditor === null) {
      const customInput = el('input', {
        className: 'adjudicate__custom-input',
        attributes: { type: 'text', 'aria-label': customAriaLabel },
      }) as HTMLInputElement;
      const customConfirm = el('button', {
        className: 'adjudicate__action adjudicate__action--custom',
        text: t('verify.editConfirmIndependent'),
        attributes: { type: 'button' },
      });
      customConfirm.addEventListener('click', () =>
        ctx.adjudicate.onCustomValue(cell.cellKey, customInput.value),
      );
      customNodes.push(customInput, customConfirm);
    } else {
      customNodes.push(enumEditor);
    }
    const notReported = el('button', {
      className: 'adjudicate__action adjudicate__action--not-reported',
      text: t('verify.statusNotReported'),
      attributes: { type: 'button' },
    });
    notReported.addEventListener('click', () => ctx.adjudicate.onNotReported(cell.cellKey));
    const skip = el('button', {
      className: 'adjudicate__action adjudicate__action--skip',
      text: t('adjudicate.skip'),
      attributes: { type: 'button' },
    });
    skip.addEventListener('click', () => ctx.adjudicate.onSkip(cell.cellKey));
    actionsCell.append(chooseA, chooseB, ...customNodes, notReported, skip);
  }
  row.push(actionsCell);
  return el('tr', { className: `adjudicate__cell-row adjudicate__cell-row--${status}` }, row);
}

/** 裁定で保持している AI 引用から一覧外の候補を欄外に表示する。 */
function outcomeCandidateSection(working: AdjudicateWorking, canEditSchema: boolean): HTMLElement[] {
  if (working.outcomeList == null) {
    return [];
  }
  const candidates = outcomeListCandidates(working.study.studyId, working.quoteAiEvidence, working.fields, working.outcomeList);
  if (candidates.length === 0) {
    return [];
  }
  return [renderOutcomeCandidates('adjudicate', candidates, (evidence) => showAdjudicateCitation(working, {
    documentIndex: working.documents.findIndex((document) => document.documentId === evidence.documentId) + 1,
    documentId: evidence.documentId,
    quote: evidence.quote!,
    page: evidence.page,
    anchorStatus: evidence.anchorStatus ?? 'failed',
    anchoredPage: evidence.page,
    highlightable: evidence.anchorStatus !== null && evidence.anchorStatus !== 'failed',
  }), canEditSchema)];
}

function renderCellSection(state: AppState, ctx: ViewContext, working: AdjudicateWorking): HTMLElement {
  const consensusStates = deriveCellStates(working.consensusDecisions);
  // issue #63: セルごとに「根拠を表示」ボタンを出すかどうかの判定に使う（AI の Evidence があるか）
  const evidenceIndex = indexEvidenceByCellKey(working.evidence);
  // enum 項目の「その他」候補（issue #254）。裁定画面の候補は **過去の consensus 値**とする —
  // A/B 採用（buildChoiceWrite）と第 3 の値（buildCustomValueWrite）はどちらも action='edit' を
  // 書くため、consensus_source を持たない古い行では第 3 の値だけを厳密には識別できない（design §6.4）
  const enumContext: AdjudicateEnumContext = {
    candidates: buildEnumCandidates(working.consensusDecisions, 'consensus', 'consensus'),
    // `#/schema` は owner のみ到達可能（guards.ts）。adjudicator には導線を出さない
    canEditSchema: (state.role.role ?? 'owner') === 'owner',
  };
  const mismatchOnly = state.adjudicate.mismatchOnlyFilter;
  const armLocked = working.needsArmConfirmation && working.consensusArmStructure === null;
  // 両者とも空のセルは比べられないため一致にも不一致にも数えず、件数を別に出す（issue #381）。
  // 裁定者が見るべきセルとして「不一致のみ表示」では表示する（一括採用の対象外のため、
  // 隠すと個別の裁定〔未報告・第 3 の値・スキップ〕の機会がなくなる）
  const matchCount = working.cells.filter((cell) => cell.matches).length;
  const bothEmptyCount = working.cells.filter((cell) => cell.bothEmpty).length;
  const mismatchCount = working.cells.length - matchCount - bothEmptyCount;

  const filterCheckbox = el('input', {
    id: 'adjudicate-filter-mismatch',
    attributes: { type: 'checkbox', 'data-tour': 'dual-review-mismatch' },
  }) as HTMLInputElement;
  filterCheckbox.checked = mismatchOnly;
  filterCheckbox.addEventListener('change', () => ctx.adjudicate.onToggleMismatchOnly(filterCheckbox.checked));

  const bulkAccept = el('button', {
    id: 'adjudicate-accept-all',
    text: t('adjudicate.bulkAccept'),
    attributes: { type: 'button' },
  });
  bulkAccept.addEventListener('click', () => ctx.adjudicate.onAcceptAllMatches());

  const visibleCells = mismatchOnly ? working.cells.filter((cell) => !cell.matches) : working.cells;

  const body =
    visibleCells.length === 0
      ? el('p', { id: 'adjudicate-cells-empty', text: t('adjudicate.cellsEmpty') })
      : el('table', { id: 'adjudicate-cells', className: 'adjudicate__cells' }, [
          el('thead', {}, [
            el('tr', {}, [
              el('th', { text: t('adjudicate.headSection') }),
              el('th', { text: t('adjudicate.headField') }),
              el('th', { text: 'A' }),
              el('th', { text: 'B' }),
              el('th', { text: t('adjudicate.headState') }),
              el('th', { text: t('adjudicate.headDecision') }),
            ]),
          ]),
          el(
            'tbody',
            {},
            visibleCells.map((cell) =>
              renderCellRow(
                cell,
                working,
                consensusStates,
                armLocked,
                state.adjudicate.saving,
                evidenceIndex.has(cell.cellKey),
                enumContext,
                ctx,
              ),
            ),
          ),
        ]);

  return el('div', { className: 'adjudicate__panes' }, [
    el('div', { className: 'adjudicate__pane--pdf' }, [renderAdjudicatePdfPane(working, ctx.adjudicate, state.adjudicate.saving)]),
    el('div', { className: 'adjudicate__pane--cells' }, [
      ...(working.outcomeList == null ? [] : [renderOutcomeSchemaNotice('adjudicate', enumContext.canEditSchema)]),
      el('div', { className: 'adjudicate__cells-toolbar' }, [
        el('label', { className: 'adjudicate__filter-label' }, [
          filterCheckbox,
          ` ${t('adjudicate.filterMismatch')}`,
        ]),
        bulkAccept,
      ]),
      el('p', {
        id: 'adjudicate-summary',
        text: t('adjudicate.summaryLine', { match: matchCount, mismatch: mismatchCount, empty: bothEmptyCount }),
      }),
      body,
      ...outcomeCandidateSection(working, enumContext.canEditSchema),
    ]),
  ]);
}

function renderWorking(state: AppState, ctx: ViewContext, working: AdjudicateWorking): HTMLElement {
  const back = el('button', {
    id: 'adjudicate-back',
    text: t('adjudicate.back'),
    attributes: { type: 'button' },
  });
  back.addEventListener('click', () => ctx.adjudicate.onBackToList());

  const headerActions: HTMLElement[] = [];
  if (state.adjudicate.queuedWrites > 0) {
    // issue #63: 検証側と共有する 'decisions' オフラインキューへ退避中の裁定書き込み件数
    headerActions.push(
      el('span', {
        id: 'adjudicate-queued',
        className: 'adjudicate__queued',
        text: t('verify.queued', { n: state.adjudicate.queuedWrites }),
      }),
    );
  }
  headerActions.push(createSavingBadge('adjudicate-saving'));
  headerActions.push(back);

  const children: HTMLElement[] = [
    el('div', { className: 'adjudicate__working-header' }, [
      el('h3', { text: working.study.studyLabel }),
      el('div', { className: 'adjudicate__working-header-actions' }, headerActions),
    ]),
  ];
  if (working.needsArmConfirmation) {
    children.push(renderArmCard(working, ctx));
  }
  children.push(renderCellSection(state, ctx, working));
  if (canAskPaper(state.role.role)) {
    children.push(
      renderAskPaperPanel(
        state.askPaper,
        {
          fallbackPricing: resolveFetchedPricing(state, state.askPaper.model ?? ''),
          spreadsheetId: state.currentProject?.spreadsheetId ?? '',
          studyId: working.study.studyId,
          documents: working.askPaperDocuments,
          fields: working.fields,
        },
        ctx.askPaper,
        (citation) => showAdjudicateCitation(working, citation),
      ),
    );
  }
  return el('div', { id: 'adjudicate-working', className: 'adjudicate__working' }, children);
}

// ---------------------------------------------------------------------------
// レビュアー間一致度レポート（issue #66。一覧画面のみ・オンデマンド計算）
// ---------------------------------------------------------------------------

/** レポートとして計算はできたが表示するものが無い（ready ペア 0 件 or 確定スキーマの項目 0 件） */
function isAgreementReportEmpty(report: AgreementReport): boolean {
  return report.studyCount === 0 || report.fields.length === 0;
}

function formatAgreementPercent(rate: number | null): string {
  return rate === null ? '—' : `${(rate * 100).toFixed(1)}%`;
}

function renderAgreementFieldRow(field: FieldAgreement): HTMLElement {
  return el('tr', {}, [
    el('td', { text: field.fieldLabel }),
    el('td', { text: String(field.pairCount) }),
    // 比べたセルが 0 件の項目は一致数も「—」にする（0 件一致と読めないように。issue #381）
    el('td', {
      text:
        field.pairCount === 0
          ? '—'
          : `${field.agreementCount} (${formatAgreementPercent(field.agreementRate)})`,
    }),
    el('td', { text: formatKappa(field.kappa) }),
  ]);
}

function renderAgreementDisagreementRow(item: AgreementDisagreement): HTMLElement {
  return el('tr', {}, [
    el('td', { text: item.studyLabel }),
    el('td', { text: item.entityKey }),
    el('td', { text: item.fieldLabel }),
    el('td', { text: item.valueA ?? t('adjudicate.valueMissing') }),
    el('td', { text: item.valueB ?? t('adjudicate.valueMissing') }),
  ]);
}

function renderAgreementDisagreements(report: AgreementReport): HTMLElement {
  const { disagreements } = report;
  if (disagreements.length === 0) {
    // 比べたセルが 0 件なら「不一致なし」ではなく「比べられるセルがない」と出す（issue #381）
    return el('p', {
      id: 'agreement-disagreements-empty',
      text: t(report.overall.pairCount === 0 ? 'adjudicate.noComparableCells' : 'adjudicate.disagreementsEmpty'),
    });
  }
  return el('div', { id: 'agreement-disagreements', className: 'adjudicate__agreement-disagreements' }, [
    el('table', {}, [
      el('thead', {}, [
        el('tr', {}, [
          el('th', { text: t('adjudicate.headStudy') }),
          el('th', { text: 'entity_key' }),
          el('th', { text: t('adjudicate.headField') }),
          el('th', { text: 'A' }),
          el('th', { text: 'B' }),
        ]),
      ]),
      el('tbody', {}, disagreements.map(renderAgreementDisagreementRow)),
    ]),
  ]);
}

function renderAgreementResult(report: AgreementReport, ctx: ViewContext): HTMLElement {
  const summaryCsvButton = el('button', {
    id: 'agreement-csv-summary',
    text: t('adjudicate.agreementCsvSummary'),
    attributes: { type: 'button' },
  });
  summaryCsvButton.addEventListener('click', () => ctx.adjudicate.onDownloadAgreementCsv('summary'));
  const disagreementsCsvButton = el('button', {
    id: 'agreement-csv-disagreements',
    text: t('adjudicate.agreementCsvDisagreements'),
    attributes: { type: 'button' },
  });
  disagreementsCsvButton.addEventListener('click', () => ctx.adjudicate.onDownloadAgreementCsv('disagreements'));

  return el('div', { className: 'adjudicate__agreement-result' }, [
    el('p', {
      id: 'agreement-summary-line',
      text: t('adjudicate.agreementSummaryLine', {
        n: report.studyCount,
        rate: formatAgreementPercent(report.overall.agreementRate),
        kappa: formatKappa(report.overall.kappa),
      }),
    }),
    el('table', { id: 'agreement-table', className: 'adjudicate__agreement-table' }, [
      el('thead', {}, [
        el('tr', {}, [
          el('th', { text: t('adjudicate.headField') }),
          el('th', { text: t('adjudicate.agreementHeadCells') }),
          el('th', { text: t('adjudicate.agreementHeadAgreement') }),
          el('th', { text: 'κ' }),
        ]),
      ]),
      el('tbody', {}, report.fields.map(renderAgreementFieldRow)),
    ]),
    el('h4', { text: t('adjudicate.disagreementsTitle') }),
    renderAgreementDisagreements(report),
    el('div', { className: 'adjudicate__agreement-actions' }, [summaryCsvButton, disagreementsCsvButton]),
    ...(report.openedStudyCount > 0 ? [el('p', {
      id: 'adjudicate-agreement-opened', className: 'view__notice',
      text: t('adjudicate.agreementOpened', { n: report.openedStudyCount, m: report.afterOpeningCount }),
    })] : []),
    el('p', {
      className: 'adjudicate__agreement-note',
      text: t('adjudicate.agreementTiming'),
    }),
    el('p', {
      className: 'adjudicate__agreement-note',
      text: t('adjudicate.agreementNote1'),
    }),
    el('p', {
      className: 'adjudicate__agreement-note',
      text: t('adjudicate.agreementNote2'),
    }),
  ]);
}

function renderAgreementCard(state: AppState, ctx: ViewContext): HTMLElement {
  const { adjudicate } = state;
  // 一覧画面（h2 のみ）の直下に置くカードのため h3 から始める（working 側の群構成カードは
  // h3〔study 名〕配下の h4 だが、こちらは一覧画面に h3 が無いのでカード見出し自体を h3 にする）
  const children: HTMLElement[] = [el('h3', { text: t('adjudicate.agreementTitle') })];

  if (adjudicate.agreementLoading) {
    children.push(el('p', { id: 'agreement-loading', text: t('adjudicate.agreementLoading') }));
    return el('section', { id: 'adjudicate-agreement-card', className: 'adjudicate__agreement-card', attributes: { 'data-tour': 'dual-review-agreement' } }, children);
  }

  if (adjudicate.agreementOutsideCount > 0)
    children.push(
      el('p', {
        id: 'adjudicate-agreement-outside',
        className: 'view__notice',
        text: t('adjudicate.agreementOutside', { n: adjudicate.agreementOutsideCount }),
      }),
    );
  if (adjudicate.agreement !== null && adjudicate.agreement.incompleteStudyCount > 0)
    children.push(
      el('p', {
        id: 'adjudicate-agreement-incomplete',
        className: 'view__notice',
        text: t('adjudicate.agreementIncomplete', { n: adjudicate.agreement.incompleteStudyCount }),
      }),
    );
  if (adjudicate.agreement !== null && adjudicate.agreement.withAiStudyCount > 0)
    children.push(
      el('p', {
        id: 'adjudicate-agreement-with-ai',
        className: 'view__notice',
        text: t('adjudicate.agreementWithAi', { n: adjudicate.agreement.withAiStudyCount }),
      }),
    );
  if (adjudicate.calibrationAgreement !== null && adjudicate.calibrationAgreement.length > 0) {
    children.push(
      el(
        'table',
        { id: 'adjudicate-calibration-agreement', className: 'adjudicate__agreement-table' },
        [
          el('caption', { text: t('adjudicate.calibrationTitle') }),
          el('thead', {}, [
            el('tr', {}, [
              el('th', { text: t('adjudicate.calibrationPair') }),
              el('th', { text: t('adjudicate.calibrationStudies') }),
              el('th', { text: t('adjudicate.agreementHeadAgreement') }),
              el('th', { text: 'κ' }),
            ]),
          ]),
          el(
            'tbody',
            {},
            adjudicate.calibrationAgreement.map((pair) =>
              el('tr', {}, [
                el('th', {
                  text: `${pair.annotatorA} / ${pair.annotatorB}`,
                  attributes: { scope: 'row' },
                }),
                el('td', { text: String(pair.studyCount) + (pair.report.withAiStudyCount > 0
                  ? t('adjudicate.calibrationWithAi', { n: pair.report.withAiStudyCount }) : '') +
                  (pair.report.openedStudyCount > 0
                    ? t('adjudicate.calibrationOpened', { n: pair.report.openedStudyCount }) : '') }),
                el('td', { text: formatAgreementPercent(pair.agreementRate) }),
                el('td', { text: formatKappa(pair.kappa) }),
              ]),
            ),
          ),
        ],
      ),
    );
  }

  if (adjudicate.agreement !== null) {
    if (isAgreementReportEmpty(adjudicate.agreement)) {
      children.push(
        el('p', {
          id: 'agreement-error',
          text: t('adjudicate.agreementEmpty'),
        }),
      );
    } else {
      children.push(renderAgreementResult(adjudicate.agreement, ctx));
      return el('section', { id: 'adjudicate-agreement-card', className: 'adjudicate__agreement-card', attributes: { 'data-tour': 'dual-review-agreement' } }, children);
    }
  } else if (adjudicate.agreementError !== null) {
    children.push(
      el('p', {
        id: 'agreement-error',
        attributes: { role: 'alert' },
        text: t('adjudicate.agreementError', { reason: adjudicate.agreementError }),
      }),
    );
  } else {
    children.push(
      el('p', {
        className: 'view__lead',
        text: t('adjudicate.agreementLead'),
      }),
    );
  }

  const loadButton = el('button', {
    id: 'agreement-load',
    text: t('adjudicate.agreementLoad'),
    attributes: { type: 'button' },
  });
  loadButton.disabled = adjudicate.saving;
  loadButton.addEventListener('click', () => ctx.adjudicate.onLoadAgreement());
  children.push(loadButton);
  return el('section', { id: 'adjudicate-agreement-card', className: 'adjudicate__agreement-card', attributes: { 'data-tour': 'dual-review-agreement' } }, children);
}

// ---------------------------------------------------------------------------

export function renderAdjudicateView(state: AppState, ctx: ViewContext): HTMLElement {
  const { adjudicate } = state;
  const children: HTMLElement[] = [
    headingWithHelp('h2', t('app.navAdjudicate'), 'adjudicate'),
    el('p', {
      className: 'view__lead',
      text: t('adjudicate.lead'),
    }),
  ];

  if (adjudicate.loadError !== null) {
    const retry = el('button', {
      id: 'adjudicate-retry',
      text: t('common.retry'),
      attributes: { type: 'button' },
    });
    retry.addEventListener('click', () => ctx.adjudicate.onRetryLoad());
    children.push(
      el('p', {
        id: 'adjudicate-error',
        className: 'adjudicate__error',
        attributes: { role: 'alert' },
        text: t('adjudicate.loadError', { reason: adjudicate.loadError }),
      }),
      retry,
    );
    return el('section', { className: 'view view--adjudicate' }, children);
  }

  if (adjudicate.rows === null || adjudicate.loading) {
    children.push(el('p', { id: 'adjudicate-loading', text: t('adjudicate.loading') }));
    return el('section', { className: 'view view--adjudicate' }, children);
  }

  if (adjudicate.working !== null) {
    children.push(renderWorking(state, ctx, adjudicate.working));
    return el('section', { className: 'view view--adjudicate' }, children);
  }

  if (adjudicate.workingLoading) {
    children.push(el('p', { id: 'adjudicate-working-loading', text: t('adjudicate.workingLoading') }));
    return el('section', { className: 'view view--adjudicate' }, children);
  }

  if (adjudicate.workingError !== null) {
    children.push(
      el('p', {
        id: 'adjudicate-working-error',
        className: 'adjudicate__error',
        attributes: { role: 'alert' },
        text: adjudicate.workingError,
      }),
    );
  }

  children.push(renderList(adjudicate.rows, state, ctx));
  children.push(renderAgreementCard(state, ctx));
  return el('section', { className: 'view view--adjudicate' }, children);
}
