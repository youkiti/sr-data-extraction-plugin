// #/documents: 文献取り込み・グルーピング（S3 / ui-states.md §3 / requirements.md §4.5）。
// PDF の外部送信先（LLM API のみ）の注意書きは常時表示（requirements.md §1.5）。
// v0.10: study 単位のグループ表示（配下文書に role バッジ + text_status）、study_label /
// registration_id / role のインライン編集、統合候補バナー、統合ダイアログ（§4.5）。
// ローカル取り込み（D&D + ファイル選択ダイアログ）を Drive Picker に加えて提供する。
// 状態: 読み込み中 / 失敗 / 空 / 取り込み中（進捗行）/ 一覧（試験ごとのグループ）
import {
  DOCUMENT_ROLE_ORDER,
  EXCLUSION_REASON_ORDER,
  type DocumentRecord,
  type DocumentRole,
  type ExclusionReason,
  type TextStatus,
} from '../../domain/document';
import { resolveRespecifiedPages } from '../../features/documents/respecifyPages';
import { LONG_PDF_PAGE_THRESHOLD } from '../../features/documents/pageRange';
import type { StudyRecord } from '../../domain/study';
import type {
  TiabImportPlan,
  TiabPlanItemStatus,
  TiabScreeningPhase,
} from '../../features/documents/tiabReview';
import { isReviewSetsActive, inheritReviewSet, reviewSetForStudy } from '../../features/review/reviewSets';
import { resolveActiveStudies } from '../../features/documents/studyRepository';
import { t, type MessageKey } from '../../lib/i18n';
import { activeStudyGroups, isDocumentsBusy, visibleMergeCandidates } from '../services/documentsService';
import { el } from '../ui/dom';
import { headingWithHelp } from '../ui/helpButton';
import type {
  AppState,
  ExclusionDialogState,
  ImportRow,
  ImportRowStatus,
  MergeDialogState,
  PageRangeRow,
  RespecifyDialog,
  TiabHandoffState,
  TiabImportState,
} from '../store';
import type { ViewContext } from './types';

// 表示言語に追従させるため、ラベルは描画時に t() で解決する（キー対応表のみ固定。issue #93）
const IMPORT_ROW_LABEL_KEYS: Record<ImportRowStatus, MessageKey> = {
  check: 'documents.importStatusCheck',
  queued: 'documents.importStatusQueued',
  copy: 'documents.importStatusCopy',
  extract: 'documents.importStatusExtract',
  done: 'documents.importStatusDone',
  failed: 'documents.importStatusFailed',
  skipped: 'documents.importStatusSkipped',
};

/** include 抽出に使った相の表示名（ui-states.md §3） */
const TIAB_PHASE_LABEL_KEYS: Record<TiabScreeningPhase, MessageKey> = {
  fulltext: 'documents.tiabPhaseFulltext',
  tiab: 'documents.tiabPhaseTiab',
};

/** プレビュー行の状態バッジ文言 */
const TIAB_STATUS_LABEL_KEYS: Record<TiabPlanItemStatus, MessageKey> = {
  update: 'documents.tiabStatusUpdate',
  already: 'documents.tiabStatusAlready',
  unmatched: 'documents.tiabStatusUnmatched',
};

const TEXT_STATUS_NOTE_KEYS: Partial<Record<TextStatus, MessageKey>> = {
  no_text_layer: 'documents.textStatusNoteNoTextLayer',
};

const ROLE_LABEL_KEYS: Record<DocumentRole, MessageKey> = {
  article: 'documents.roleArticle',
  registration: 'documents.roleRegistration',
  protocol: 'documents.roleProtocol',
  abstract: 'documents.roleAbstract',
  supplement: 'documents.roleSupplement',
  other: 'documents.roleOther',
};

/** 除外理由の表示ラベル（表示言語に追従。issue #181 / issue #93 と同じ方式） */
const EXCLUSION_REASON_LABEL_KEYS: Record<ExclusionReason, MessageKey> = {
  ineligible: 'documents.reasonIneligible',
  duplicate: 'documents.reasonDuplicate',
  mis_imported: 'documents.reasonMisImported',
  on_hold: 'documents.reasonOnHold',
  other: 'documents.reasonOther',
};

/** ローカル選択ボタン + 隠しファイル入力（ボタン click で input を open）。ドロップゾーン内に置く */
function renderLocalImportControls(
  ctx: ViewContext,
  disabled: boolean,
): { button: HTMLButtonElement; input: HTMLInputElement } {
  const input = el('input', {
    id: 'documents-file-input',
    className: 'documents__file-input',
    attributes: { type: 'file', accept: 'application/pdf', multiple: 'true' },
  }) as HTMLInputElement;
  input.hidden = true;
  input.disabled = disabled;
  input.addEventListener('change', () => {
    const files = Array.from(input.files ?? []);
    input.value = ''; // 同じファイルを連続選択できるようリセット
    if (files.length > 0) {
      ctx.documents.onImportFiles(files);
    }
  });

  const button = el('button', {
    id: 'documents-local-import',
    className: 'documents__local-import',
    text: t('documents.localImport'),
    attributes: { type: 'button' },
  });
  button.disabled = disabled;
  button.addEventListener('click', () => input.click());

  return { button, input };
}

/**
 * ローカル PDF のドロップゾーン（D&D）。標準的なアップロード UI として、案内文 +「または」+
 * 「PC からファイルを選択」ボタン + 隠し input を内側に集約する（ボタン click と D&D は干渉しない）。
 * ハイライト（dragover/dragenter で付与、dragleave / drop で解除）は次回 render でリセットされる
 * transient DOM 状態で、view の純粋 render 原則は崩さない。
 * disabled 中は preventDefault のみ行いドロップを無視する（importing || !hasProject）
 */
function renderDropzone(ctx: ViewContext, disabled: boolean): HTMLElement {
  const { button, input } = renderLocalImportControls(ctx, disabled);
  const zone = el('div', { id: 'documents-dropzone', className: 'documents__dropzone' }, [
    el('p', { className: 'documents__dropzone-prompt', text: t('documents.dropPrompt') }),
    el('p', { className: 'documents__dropzone-or', text: t('documents.dropOr') }),
    button,
    input,
  ]);
  if (disabled) {
    zone.classList.add('documents__dropzone--disabled');
  }
  const highlight = (): void => {
    if (!disabled) {
      zone.classList.add('documents__dropzone--dragover');
    }
  };
  const unhighlight = (): void => {
    zone.classList.remove('documents__dropzone--dragover');
  };
  zone.addEventListener('dragover', (event) => {
    event.preventDefault();
    highlight();
  });
  zone.addEventListener('dragenter', (event) => {
    event.preventDefault();
    highlight();
  });
  zone.addEventListener('dragleave', () => {
    unhighlight();
  });
  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    unhighlight();
    if (disabled) {
      return;
    }
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length > 0) {
      ctx.documents.onImportFiles(files);
    }
  });
  return zone;
}

function renderProgress(rows: ImportRow[]): HTMLElement {
  const items = rows.map((row) => {
    // detail は failed（失敗段階 + 理由）と skipped（重複スキップの理由。issue #102）で非 null
    const statusText =
      row.detail !== null
        ? `${t(IMPORT_ROW_LABEL_KEYS[row.status])}（${row.detail}）`
        : t(IMPORT_ROW_LABEL_KEYS[row.status]);
    return el('li', { className: 'documents__progress-row' }, [
      el('span', { className: 'documents__progress-filename', text: row.filename }),
      el('span', {
        className: `documents__progress-status documents__progress-status--${row.status}`,
        text: statusText,
      }),
    ]);
  });
  return el('div', { className: 'documents__progress' }, [
    el('h3', { text: t('documents.progressTitle') }),
    el('ul', { id: 'documents-progress', className: 'documents__progress-list' }, items),
  ]);
}

function renderStatusBadge(status: TextStatus): HTMLElement {
  const badge = el('span', {
    className: `documents__badge documents__badge--${status}`,
    text: status,
  });
  const noteKey = TEXT_STATUS_NOTE_KEYS[status];
  if (noteKey === undefined) {
    return badge;
  }
  return el('span', {}, [
    badge,
    el('small', { className: 'documents__badge-note', text: t(noteKey) }),
  ]);
}

/** テキスト入力のインライン編集（Enter / blur で確定を 1 経路にする） */
function inlineInput(
  value: string,
  ariaLabel: string,
  className: string,
  onCommit: (value: string) => void,
): HTMLInputElement {
  const input = el('input', {
    className,
    attributes: { type: 'text', 'aria-label': ariaLabel },
  }) as HTMLInputElement;
  input.value = value;
  input.addEventListener('change', () => onCommit(input.value));
  input.addEventListener('keydown', (event) => {
    if ((event as KeyboardEvent).key === 'Enter') {
      input.blur();
    }
  });
  return input;
}

function renderRoleSelect(doc: DocumentRecord, ctx: ViewContext): HTMLSelectElement {
  const select = el('select', {
    className: 'documents__role-select',
    attributes: { 'aria-label': t('documents.roleSelectAria', { filename: doc.filename }) },
  }) as HTMLSelectElement;
  for (const role of DOCUMENT_ROLE_ORDER) {
    select.append(
      el('option', { text: t(ROLE_LABEL_KEYS[role]), attributes: { value: role } }),
    );
  }
  select.value = doc.documentRole;
  select.addEventListener('change', () => {
    ctx.documents.onSaveDocumentRole(doc.documentId, select.value as DocumentRole);
  });
  return select;
}

function renderDocumentRow(doc: DocumentRecord, state: AppState, ctx: ViewContext): HTMLElement {
  const change = el('button', {
    className: 'documents__respecify-doc',
    text: t('documents.respecifyButton'),
    attributes: { type: 'button', 'aria-label': t('documents.respecifyAria', { filename: doc.filename }) },
  });
  const busy = isDocumentsBusy(state.documents);
  const unavailable = doc.pageCount === null || doc.pageCount < 2;
  change.disabled = busy || unavailable;
  change.addEventListener('click', () => ctx.documents.onRespecifyPages({ open: doc.documentId }));
  const exclude = el('button', {
    className: 'documents__exclude-doc',
    text: t('documents.excludeDocumentButton'),
    attributes: {
      type: 'button',
      'aria-label': t('documents.excludeDocumentAria', { filename: doc.filename }),
    },
  });
  exclude.addEventListener('click', () => ctx.documents.onOpenExcludeDocument(doc.documentId));
  const actions = el('td', {}, [el('div', { className: 'documents__doc-actions' }, [change, exclude])]);
  if (!busy && unavailable) {
    actions.append(el('small', {
      text: t(doc.pageCount === null ? 'documents.respecifyUnknownPages' : 'documents.respecifyOnePage'),
    }));
  }
  return el('tr', { className: 'documents__doc-row' }, [
    el('td', {}, [renderRoleSelect(doc, ctx)]),
    el('td', { className: 'documents__doc-filename', text: doc.filename }),
    el('td', {}, [renderStatusBadge(doc.textStatus)]),
    el('td', { text: doc.pageCount === null ? '–' : String(doc.pageCount) }),
    actions,
  ]);
}

/** 除外理由の表示ラベル（理由未入力は案内文言。issue #181） */
function excludedReasonLabel(reason: ExclusionReason | null): string {
  return reason === null ? t('documents.excludedReasonUnset') : t(EXCLUSION_REASON_LABEL_KEYS[reason]);
}

/** 除外済み文書 1 行（ファイル名 / ロール / 除外理由 / 解除ボタン） */
function renderExcludedDocumentRow(doc: DocumentRecord, ctx: ViewContext): HTMLElement {
  const restore = el('button', {
    className: 'documents__restore-doc',
    text: t('documents.restoreDocumentButton'),
    attributes: {
      type: 'button',
      'aria-label': t('documents.restoreDocumentAria', { filename: doc.filename }),
    },
  });
  restore.addEventListener('click', () => ctx.documents.onRestoreDocument(doc.documentId));
  return el('tr', { className: 'documents__doc-row documents__doc-row--excluded' }, [
    el('td', { className: 'documents__doc-filename', text: doc.filename }),
    el('td', { text: t(ROLE_LABEL_KEYS[doc.documentRole]) }),
    el('td', { className: 'documents__doc-reason', text: excludedReasonLabel(doc.exclusionReason) }),
    el('td', {
      className: 'documents__doc-note',
      text: doc.exclusionNote === null ? '–' : doc.exclusionNote,
    }),
    el('td', {}, [restore]),
  ]);
}

/** 除外済み文書の折りたたみセクション（既定折りたたみ。issue #181） */
function renderExcludedSection(excludedDocs: DocumentRecord[], ctx: ViewContext): HTMLElement {
  const table = el(
    'table',
    { className: 'documents__docs-table documents__docs-table--excluded' },
    [
      el('thead', {}, [
        el('tr', {}, [
          el('th', { text: t('documents.headFilename') }),
          el('th', { text: t('documents.headRole') }),
          el('th', { text: t('documents.headReason') }),
          el('th', { text: t('documents.headNote') }),
          el('th', { text: t('documents.headActions') }),
        ]),
      ]),
      el('tbody', {}, excludedDocs.map((doc) => renderExcludedDocumentRow(doc, ctx))),
    ],
  );
  return el('details', { className: 'documents__excluded' }, [
    el('summary', { text: t('documents.excludedSectionSummary', { n: excludedDocs.length }) }),
    table,
  ]);
}

function renderStudyGroup(
  study: StudyRecord,
  documents: DocumentRecord[],
  state: AppState,
  ctx: ViewContext,
): HTMLElement {
  const checkbox = el('input', {
    className: 'documents__study-check',
    attributes: {
      type: 'checkbox',
      'aria-label': t('documents.mergeTargetAria', { label: study.studyLabel }),
    },
  }) as HTMLInputElement;
  checkbox.checked = state.documents.selectedStudyIds.includes(study.studyId);
  checkbox.addEventListener('change', () =>
    ctx.documents.onToggleStudySelection(study.studyId, checkbox.checked),
  );

  const labelInput = inlineInput(
    study.studyLabel,
    t('documents.studyLabelAria', { label: study.studyLabel }),
    'documents__label-input',
    (value) => ctx.documents.onSaveStudyLabel(study.studyId, value),
  );
  const regInput = inlineInput(
    study.registrationId ?? '',
    t('documents.registrationIdAria', { label: study.studyLabel }),
    'documents__registration-input',
    (value) => ctx.documents.onSaveRegistrationId(study.studyId, value),
  );

  // 抽出候補からの除外（issue #181）: アクティブ文書が 1 件以上あれば study 単位の除外ボタン、
  // 全文書が除外済みなら代わりに study 単位の除外解除ボタンを出す
  const activeDocs = documents.filter((doc) => !doc.excluded);
  const excludedDocs = documents.filter((doc) => doc.excluded);
  let exclusionToggle: HTMLButtonElement;
  if (activeDocs.length > 0) {
    exclusionToggle = el('button', {
      className: 'documents__exclude-study',
      text: t('documents.excludeStudyButton'),
      attributes: {
        type: 'button',
        'aria-label': t('documents.excludeStudyAria', { label: study.studyLabel }),
      },
    });
    exclusionToggle.addEventListener('click', () => ctx.documents.onOpenExcludeStudy(study.studyId));
  } else {
    exclusionToggle = el('button', {
      className: 'documents__restore-study',
      text: t('documents.restoreStudyButton'),
      attributes: {
        type: 'button',
        'aria-label': t('documents.restoreStudyAria', { label: study.studyLabel }),
      },
    });
    exclusionToggle.addEventListener('click', () => ctx.documents.onRestoreStudy(study.studyId));
  }

  const bodyChildren: HTMLElement[] = [];
  if (activeDocs.length > 0) {
    bodyChildren.push(
      el('table', { className: 'documents__docs-table' }, [
        el('thead', {}, [
          el('tr', {}, [
            el('th', { text: t('documents.headRole') }),
            el('th', { text: t('documents.headFilename') }),
            el('th', { text: t('documents.headTextStatus') }),
            el('th', { text: t('documents.headPages') }),
            el('th', { text: t('documents.headActions') }),
          ]),
        ]),
        el('tbody', {}, activeDocs.map((doc) => renderDocumentRow(doc, state, ctx))),
      ]),
    );
  } else {
    bodyChildren.push(
      el('p', {
        className: 'documents__all-excluded-note',
        text: t('documents.allDocsExcludedNote'),
      }),
    );
  }
  if (excludedDocs.length > 0) {
    bodyChildren.push(renderExcludedSection(excludedDocs, ctx));
  }

  return el(
    'div',
    { className: 'documents__study-group', attributes: { 'data-study-id': study.studyId } },
    [
      el('div', { className: 'documents__study-head' }, [
        el('label', { className: 'documents__study-select' }, [
          checkbox,
          el('span', { text: t('documents.mergeTarget') }),
        ]),
        el('label', { className: 'documents__study-field' }, [
          el('span', { text: 'study_label: ' }),
          labelInput,
        ]),
        el('label', { className: 'documents__study-field' }, [
          el('span', { text: 'registration_id: ' }),
          regInput,
        ]),
        exclusionToggle,
      ]),
      ...bodyChildren,
    ],
  );
}

/** tiab プレビューの一覧テーブル + サマリ + 実行ボタン（ui-states.md §3「同・プレビュー」） */
function renderTiabPlan(plan: TiabImportPlan, tiab: TiabImportState, ctx: ViewContext, respecifying: boolean): HTMLElement[] {
  const counts: Record<TiabPlanItemStatus, number> = { update: 0, already: 0, unmatched: 0 };
  for (const item of plan.items) {
    counts[item.status] += 1;
  }
  const children: HTMLElement[] = [
    el('p', {
      id: 'tiab-summary',
      className: 'documents__tiab-summary',
      text: t('documents.tiabSummary', {
        include: plan.includeCount,
        phase: t(TIAB_PHASE_LABEL_KEYS[plan.phase]),
        total: plan.totalReferences,
        update: counts.update,
        already: counts.already,
        unmatched: counts.unmatched,
      }),
    }),
  ];
  children.push(
    el('p', { id: 'tiab-or-summary', text: t('documents.tiabOrSummary', { n: plan.orIncludeCount }) }),
  );
  if (plan.adjudicationExcluded.length > 0) {
    children.push(el('div', { id: 'tiab-adjudication-warning', attributes: { role: 'alert' } }, [
      el('p', { text: t('documents.tiabAdjudicationWarning') }),
      el('ul', { id: 'tiab-adjudication-excluded' }, plan.adjudicationExcluded.map((ref) =>
        el('li', { text: ref.title }),
      )),
      el('p', { text: t('documents.tiabExistingStudies') }),
    ]));
  }
  if (plan.notCandidateExcluded.length > 0) {
    children.push(el('div', { id: 'tiab-not-candidate-warning', attributes: { role: 'alert' } }, [
      el('p', { text: t('documents.tiabNotCandidateWarning', { n: plan.notCandidateExcluded.length }) }),
      el('ul', { id: 'tiab-not-candidate-excluded' }, plan.notCandidateExcluded.map((ref) =>
        el('li', { text: ref.title }),
      )),
    ]));
  }
  if (plan.items.length === 0) {
    children.push(
      el('p', {
        id: 'tiab-plan-empty',
        text: t('documents.tiabPlanEmpty'),
      }),
    );
    return children;
  }
  const table = el('table', { id: 'tiab-plan', className: 'documents__tiab-table' }, [
    el('thead', {}, [
      el('tr', {}, [
        el('th', { text: t('documents.tiabHeadReference') }),
        el('th', { text: t('documents.tiabHeadLabel') }),
        el('th', { text: t('documents.tiabHeadMatched') }),
        el('th', { text: t('documents.tiabHeadStatus') }),
      ]),
    ]),
    el(
      'tbody',
      {},
      plan.items.map((item) =>
        el('tr', { className: 'documents__tiab-row' }, [
          el('td', { className: 'documents__tiab-title', text: item.title }),
          el('td', { text: item.studyLabel }),
          el('td', {
            text: item.matchedFilenames.length === 0 ? '—' : item.matchedFilenames.join(', '),
          }),
          el('td', {}, [
            el('span', {
              className: `documents__tiab-status documents__tiab-status--${item.status}`,
              text: t(TIAB_STATUS_LABEL_KEYS[item.status]),
            }),
          ]),
        ]),
      ),
    ),
  ]);
  children.push(el('div', { className: 'documents__tiab-table-wrap' }, [table]));

  const apply = el('button', {
    id: 'tiab-apply',
    className: 'documents__tiab-apply',
    text: tiab.applying ? t('documents.tiabApplying') : t('documents.tiabApply'),
    attributes: { type: 'button' },
  });
  apply.disabled =
    respecifying || tiab.applying || (plan.studyUpdates.length === 0 && plan.documentUpdates.length === 0);
  apply.addEventListener('click', () => ctx.documents.onTiabApply());
  children.push(el('div', { className: 'documents__tiab-actions' }, [apply]));
  return children;
}

/**
 * tiab-review 引き継ぎパネル（S1 #popup-tiab-handoff からの継続。ui-states.md §3）。
 * chrome.storage.local の tiabHandoff が現在のプロジェクトを指すときだけ、tiab カード導線の
 * 上に表示する（documentsService.loadDocuments が一覧読込時に同期する）。
 * 「include の PDF をまとめて取り込む」で fulltext 列挙 → Picker → 取り込み → 自動プレビューの
 * 一連を実行し、「この案内を閉じる」で storage の引き継ぎ状態を破棄してパネルを消す
 */
function renderTiabHandoffPanel(handoff: TiabHandoffState, state: AppState, ctx: ViewContext): HTMLElement {
  const importButton = el('button', {
    id: 'tiab-handoff-import',
    text: t('documents.tiabHandoffImport'),
    attributes: { type: 'button' },
  }) as HTMLButtonElement;
  // runTiabHandoffImport のガード（取り込み中・tiab カードの読込 / 反映中は no-op）と
  // 揃える — ガードだけだと「押せるのに何も起きない」ボタンになる
  importButton.disabled =
    handoff.running ||
    state.documents.respecifying === true ||
    state.documents.importing ||
    state.documents.tiabImport.loading ||
    state.documents.tiabImport.applying;
  importButton.addEventListener('click', () => ctx.documents.onTiabHandoffImport());

  const dismissButton = el('button', {
    id: 'tiab-handoff-dismiss',
    text: t('documents.tiabHandoffDismiss'),
    attributes: { type: 'button' },
  }) as HTMLButtonElement;
  dismissButton.disabled = handoff.running;
  dismissButton.addEventListener('click', () => ctx.documents.onTiabHandoffDismiss());

  const children: HTMLElement[] = [
    el('h3', { text: t('documents.tiabHandoffTitle') }),
    el('p', { className: 'view__lead', text: t('documents.tiabHandoffLead') }),
    el('div', { className: 'documents__tiab-actions' }, [importButton, dismissButton]),
  ];
  if (handoff.running) {
    children.push(
      el('p', {
        id: 'tiab-handoff-running',
        attributes: { role: 'status' },
        text: t('documents.tiabHandoffRunning'),
      }),
    );
  }
  if (handoff.error !== null) {
    children.push(
      el('p', {
        id: 'tiab-handoff-error',
        className: 'documents__error',
        attributes: { role: 'alert' },
        text: handoff.error,
      }),
    );
  }
  return el('section', { id: 'documents-tiab-handoff', className: 'documents__tiab' }, children);
}

/**
 * tiab-review 採用リスト取り込みカード（issue #68・requirements.md §4.5 / ※Q2）。
 * 閉: 導線ボタンのみ。開: URL / ID 入力 + プレビュー（include 抽出 + 突き合わせ結果）+ 実行
 */
function renderTiabCard(state: AppState, ctx: ViewContext): HTMLElement {
  const tiab = state.documents.tiabImport;
  if (!tiab.open) {
    const open = el('button', {
      id: 'documents-tiab-open',
      className: 'documents__tiab-open',
      text: t('documents.tiabOpen'),
      attributes: { type: 'button' },
    });
    open.disabled = state.documents.importing;
    open.addEventListener('click', () => ctx.documents.onTiabOpen());
    return el('div', { className: 'documents__tiab' }, [open]);
  }

  const busy = tiab.loading || tiab.applying;

  const input = el('input', {
    id: 'tiab-sheet-input',
    className: 'documents__tiab-input',
    attributes: {
      type: 'text',
      'aria-label': t('documents.tiabSheetAria'),
      placeholder: t('documents.tiabSheetPlaceholder'),
    },
  }) as HTMLInputElement;
  input.value = tiab.sheetInput;

  const preview = el('button', {
    id: 'tiab-preview',
    text: t('documents.tiabPreview'),
    attributes: { type: 'button' },
  });
  preview.disabled = busy || state.documents.respecifying === true;
  preview.addEventListener('click', () => ctx.documents.onTiabPreview(input.value));

  const close = el('button', {
    id: 'tiab-close',
    text: t('documents.tiabClose'),
    attributes: { type: 'button' },
  });
  close.disabled = busy;
  close.addEventListener('click', () => ctx.documents.onTiabClose());

  const children: HTMLElement[] = [
    el('h3', { text: t('documents.tiabOpen') }),
    el('p', {
      className: 'view__lead',
      text: t('documents.tiabLead'),
    }),
    el('div', { className: 'documents__tiab-form' }, [input, preview, close]),
  ];
  if (tiab.loading) {
    children.push(el('p', { id: 'tiab-loading', text: t('documents.tiabLoading') }));
  }
  if (tiab.keyClosed) {
    children.push(el('p', {
      id: 'tiab-key-closed', attributes: { role: 'status' }, text: t('documents.tiabKeyClosed'),
    }));
  } else if (tiab.error !== null) {
    children.push(
      el('p', {
        id: 'tiab-error',
        className: 'documents__error',
        attributes: { role: 'alert' },
        text: tiab.error,
      }),
    );
    // drive.file 未許可（403/404）からの Picker 許可導線（issue #142。#app-role-grant と同じトンマナ）
    if (tiab.accessDenied) {
      const grant = el('button', {
        id: 'tiab-grant-access',
        text: t('app.roleAccessGrant'),
        attributes: { type: 'button' },
      }) as HTMLButtonElement;
      grant.addEventListener('click', () => {
        // Picker タブが開いている間の二重起動を防ぐ（完了時は store パッチで作り直される）
        grant.disabled = true;
        ctx.documents.onTiabGrantAccess();
      });
      children.push(grant);
    }
  }
  if (!tiab.keyClosed && tiab.plan !== null) {
    children.push(...renderTiabPlan(tiab.plan, tiab, ctx, state.documents.respecifying === true));
  }
  if (tiab.result !== null) {
    const suffix =
      tiab.result.unmatched > 0
        ? t('documents.tiabResultUnmatched', { n: tiab.result.unmatched })
        : '';
    children.push(
      el('p', {
        id: 'tiab-result',
        className: 'documents__tiab-result',
        attributes: { role: 'status' },
        text: t('documents.tiabResult', {
          studies: tiab.result.studiesUpdated,
          documents: tiab.result.documentsUpdated,
          unmatchedSuffix: suffix,
        }),
      }),
    );
  }
  return el('section', { id: 'documents-tiab', className: 'documents__tiab' }, children);
}

/** 統合候補バナー（registration_id 一致のアクティブ study が複数。§4.5） */
function renderCandidateBanners(state: AppState, ctx: ViewContext): HTMLElement[] {
  return visibleMergeCandidates(state.documents).map((candidate) => {
    const mergeButton = el('button', {
      className: 'documents__candidate-merge',
      attributes: { type: 'button' },
      text: t('documents.merge'),
    });
    mergeButton.disabled = state.documents.respecifying === true;
    mergeButton.addEventListener('click', () =>
      ctx.documents.onOpenMergeCandidate(candidate.studyIds),
    );
    const ignoreButton = el('button', {
      className: 'documents__candidate-ignore',
      attributes: { type: 'button' },
      text: t('documents.candidateIgnore'),
    });
    ignoreButton.addEventListener('click', () =>
      ctx.documents.onIgnoreCandidate(candidate.studyIds),
    );
    return el(
      'div',
      {
        className: 'documents__candidate',
        attributes: { role: 'note', 'data-registration': candidate.registrationId },
      },
      [
        el('p', {
          text: t('documents.candidateBody', {
            registrationId: candidate.registrationId,
            count: candidate.studyIds.length,
          }),
        }),
        el('div', { className: 'documents__candidate-actions' }, [mergeButton, ignoreButton]),
      ],
    );
  });
}

function renderRespecifyDialog(data: RespecifyDialog, state: AppState, ctx: ViewContext): HTMLElement {
  const { filename, total, mode, input, error } = data;
  const running = state.documents.respecifying === true;
  const dialog = el('div', {
    id: 'respecify-dialog',
    className: 'documents__merge-dialog documents__respecify-dialog',
    attributes: { role: 'alertdialog', 'aria-labelledby': 'respecify-title' },
  }, [
    el('h3', { id: 'respecify-title', text: t('documents.respecifyButton') }),
    el('p', { text: t('documents.pageFile', { filename, n: total }) }),
  ]);
  const group = el('fieldset', { className: 'documents__page-range' }, [
    el('legend', { text: t('documents.respecifyMode') }),
  ]);
  for (const choice of ['keep', 'drop'] as const) {
    const radio = el('input', {
      id: `respecify-mode-${choice}`,
      attributes: { type: 'radio', name: 'respecify-mode', value: choice },
    });
    radio.checked = choice === mode;
    radio.disabled = running;
    radio.addEventListener('change', () => ctx.documents.onRespecifyPages({ patch: { mode: choice } }));
    group.append(el('label', {}, [radio, t(choice === 'keep' ? 'documents.respecifyKeep' : 'documents.respecifyDrop')]));
  }
  const field = el('input', {
    id: 'respecify-input',
    attributes: { type: 'text', 'aria-describedby': 'respecify-hint' },
  });
  field.value = input;
  field.disabled = running;
  field.addEventListener('input', () => ctx.documents.onRespecifyPages({ patch: { input: field.value } }));
  const range = resolveRespecifiedPages(input, total, mode);
  dialog.append(
    group,
    el('label', { attributes: { for: field.id }, text: t('documents.respecifyInput') }),
    field,
    el('p', { id: 'respecify-hint', text: t('documents.respecifyHint') }),
    el('p', {
      id: 'respecify-preview', attributes: { role: 'status' },
      text: typeof range === 'string' ? '' : t('documents.respecifyPreview', {
        pages: range.label.replaceAll(',', ', '), kept: range.count, dropped: total - range.count,
      }),
    }),
  );
  if (error) {
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', 'respecify-hint respecify-error');
    dialog.append(el('p', {
      id: 'respecify-error', className: 'documents__error', attributes: { role: 'alert' }, text: error,
    }));
  }
  const doc = state.documents.records?.find((row) => row.documentId === data.documentId);
  if (doc && state.documents.extractedStudyIds.includes(doc.studyId)) {
    dialog.append(el('p', {
      id: 'respecify-warning', className: 'documents__respecify-warning', text: t('documents.respecifyWarning'),
    }));
  }
  const confirm = el('button', {
    id: 'respecify-confirm', attributes: { type: 'button' },
    text: t(running ? 'documents.respecifyRunning' : 'documents.respecifyConfirm'),
  });
  const cancel = el('button', { id: 'respecify-cancel', attributes: { type: 'button' }, text: t('common.cancel') });
  confirm.disabled = cancel.disabled = running;
  confirm.addEventListener('click', () => ctx.documents.onRespecifyPages('confirm'));
  cancel.addEventListener('click', () => ctx.documents.onRespecifyPages('cancel'));
  dialog.append(el('div', { className: 'documents__merge-actions' }, [confirm, cancel]));
  return dialog;
}

function renderPageRangeDialog(rows: PageRangeRow[], ctx: ViewContext): HTMLElement {
  const dialog = el('div', {
    id: 'page-range-dialog',
    className: 'documents__merge-dialog',
    attributes: { role: 'alertdialog', 'aria-labelledby': 'page-range-title' },
  }, [
    el('h3', { id: 'page-range-title', text: t('documents.pageTitle') }),
    el('p', { text: t('documents.pageBody', { n: LONG_PDF_PAGE_THRESHOLD }) }),
  ]);
  const labels = { all: 'documents.pageAll', pages: 'documents.pageSelect', skip: 'documents.pageSkip' } as const;
  rows.forEach(({ key, filename, total, mode, input, error }, index) => {
    const id = `page-range-${index}`;
    const group = el('fieldset', { className: 'documents__page-range' }, [
      el('legend', { text: t('documents.pageFile', { filename, n: total }) }),
    ]);
    for (const choice of ['all', 'pages', 'skip'] as const) {
      const radio = el('input', {
        id: `${id}-${choice}`,
        attributes: { type: 'radio', name: id, value: choice },
      });
      radio.checked = choice === mode;
      radio.addEventListener('change', () => ctx.documents.onPageRange({ key, patch: { mode: choice } }));
      group.append(el('label', {}, [radio, t(labels[choice])]));
    }
    const field = el('input', {
      id: `${id}-input`,
      attributes: { type: 'text', placeholder: '1-2, 5', 'aria-label': t('documents.pageInput', { filename }) },
    });
    field.value = input;
    field.disabled = mode !== 'pages';
    field.addEventListener('input', () => ctx.documents.onPageRange({ key, patch: { input: field.value } }));
    group.append(field);
    if (error) {
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute('aria-describedby', `${id}-error`);
      group.append(el('p', {
        id: `${id}-error`,
        className: 'documents__error',
        attributes: { role: 'alert' },
        text: error === 'format' ? t('documents.pageFormat') : t('documents.pageBounds', { n: total }),
      }));
    }
    dialog.append(group);
  });
  const confirm = el('button', { id: 'page-range-confirm', attributes: { type: 'button' }, text: t('documents.pageConfirm') });
  const cancel = el('button', { id: 'page-range-cancel', attributes: { type: 'button' }, text: t('common.cancel') });
  confirm.addEventListener('click', () => ctx.documents.onPageRange('confirm'));
  cancel.addEventListener('click', () => ctx.documents.onPageRange('cancel'));
  dialog.append(el('div', { className: 'documents__merge-actions' }, [confirm, cancel]));
  return dialog;
}

/** 統合確認ダイアログ（role=alertdialog。§4.5） */
function renderMergeDialog(dialog: MergeDialogState, state: AppState, ctx: ViewContext): HTMLElement {
  const labelInput = el('input', {
    id: 'merge-label',
    attributes: { type: 'text', 'aria-label': t('documents.mergeLabelLabel') },
  }) as HTMLInputElement;
  labelInput.value = dialog.label;
  labelInput.addEventListener('input', () => ctx.documents.onUpdateMergeLabel(labelInput.value));

  const regInput = el('input', {
    id: 'merge-registration',
    attributes: { type: 'text', 'aria-label': t('documents.mergeRegistrationLabel') },
  }) as HTMLInputElement;
  regInput.value = dialog.registrationId;
  regInput.addEventListener('input', () =>
    ctx.documents.onUpdateMergeRegistration(regInput.value),
  );

  const children: HTMLElement[] = [
    el('h3', { id: 'merge-dialog-title', text: t('documents.mergeDialogTitle') }),
    el('p', { text: t('documents.mergeDialogBody', { count: dialog.studyIds.length }) }),
    el('label', {}, [el('span', { text: `${t('documents.mergeLabelLabel')}: ` }), labelInput]),
    el('label', {}, [el('span', { text: `${t('documents.mergeRegistrationLabel')}: ` }), regInput]),
  ];
  const studies = state.documents.studies ?? [];
  const sourceStudies = studies.filter((study) => dialog.studyIds.includes(study.studyId));
  const reviewSets = state.reviewSets.sets ?? [];
  const active = resolveActiveStudies(studies, state.documents.records ?? []);
  if (
    isReviewSetsActive(active, reviewSets) &&
    new Set(sourceStudies.map((study) => reviewSetForStudy(study, reviewSets))).size > 1
  ) {
    const select = el('select', { id: 'merge-review-set' }) as HTMLSelectElement;
    const sets = [
      ...new Set(
        sourceStudies
          .map((study) => reviewSetForStudy(study, reviewSets))
          .filter((setId): setId is string => setId !== null && setId !== ''),
      ),
    ];
    select.append(
      el('option', { text: t('reviewSets.unassigned'), attributes: { value: '' } }),
      ...sets.map((setId) => el('option', { text: setId, attributes: { value: setId } })),
    );
    select.value = inheritReviewSet(sourceStudies, dialog.reviewSet, reviewSets) ?? '';
    select.disabled = state.documents.merging;
    select.addEventListener('change', () =>
      ctx.documents.onUpdateMergeReviewSet(select.value === '' ? null : select.value),
    );
    children.push(el('label', {}, [el('span', { text: t('documents.mergeReviewSet') }), select]));
  }

  if (dialog.hasExtractedData) {
    children.push(
      el('p', {
        id: 'merge-warning',
        className: 'documents__merge-warning',
        attributes: { role: 'alert' },
        text: t('documents.mergeWarning'),
      }),
    );
  }
  if (state.documents.mergeError !== null) {
    children.push(
      el('p', { className: 'documents__error', attributes: { role: 'alert' }, text: state.documents.mergeError }),
    );
  }
  const confirm = el('button', {
    id: 'merge-confirm',
    attributes: { type: 'button' },
    text: t('documents.merge'),
  });
  confirm.addEventListener('click', () => ctx.documents.onConfirmMerge());
  const cancel = el('button', {
    id: 'merge-cancel',
    attributes: { type: 'button' },
    text: t('common.cancel'),
  });
  cancel.addEventListener('click', () => ctx.documents.onCancelMerge());
  if (state.documents.merging) {
    confirm.disabled = true;
    cancel.disabled = true;
  }
  children.push(el('div', { className: 'documents__merge-actions' }, [confirm, cancel]));
  return el(
    'div',
    {
      id: 'merge-dialog',
      className: 'documents__merge-dialog',
      attributes: { role: 'alertdialog', 'aria-labelledby': 'merge-dialog-title' },
    },
    children,
  );
}

/** 文献除外ダイアログ（role=alertdialog。§4.5 / issue #181） */
function renderExclusionDialog(
  dialog: ExclusionDialogState,
  state: AppState,
  ctx: ViewContext,
): HTMLElement {
  const titleKey: MessageKey =
    dialog.scope === 'study'
      ? 'documents.exclusionDialogTitleStudy'
      : 'documents.exclusionDialogTitleDocument';

  const reasonSelect = el('select', {
    id: 'exclusion-reason',
    attributes: { 'aria-label': t('documents.exclusionReasonLabel') },
  }) as HTMLSelectElement;
  reasonSelect.append(
    el('option', {
      text: t('documents.exclusionReasonPlaceholder'),
      attributes: { value: '' },
    }),
  );
  for (const reason of EXCLUSION_REASON_ORDER) {
    reasonSelect.append(
      el('option', { text: t(EXCLUSION_REASON_LABEL_KEYS[reason]), attributes: { value: reason } }),
    );
  }
  reasonSelect.value = dialog.reason ?? '';
  reasonSelect.addEventListener('change', () => {
    ctx.documents.onUpdateExclusionDialog({
      reason: reasonSelect.value === '' ? null : (reasonSelect.value as ExclusionReason),
    });
  });

  const noteInput = el('textarea', {
    id: 'exclusion-note',
    attributes: { 'aria-label': t('documents.exclusionNoteLabel') },
  }) as HTMLTextAreaElement;
  noteInput.value = dialog.note;
  noteInput.addEventListener('input', () =>
    ctx.documents.onUpdateExclusionDialog({ note: noteInput.value }),
  );

  const children: HTMLElement[] = [
    el('h3', { id: 'exclusion-dialog-title', text: t(titleKey) }),
    el('p', { text: t('documents.exclusionDialogBody', { label: dialog.targetLabel }) }),
    el('label', {}, [
      el('span', { text: `${t('documents.exclusionReasonLabel')}: ` }),
      reasonSelect,
    ]),
    el('label', {}, [el('span', { text: `${t('documents.exclusionNoteLabel')}: ` }), noteInput]),
  ];
  if (dialog.scope === 'study') {
    children.push(
      el('p', {
        id: 'exclusion-reason-hint',
        className: 'documents__exclusion-hint',
        text: t('documents.exclusionReasonRequiredHint'),
      }),
    );
  }

  const confirm = el('button', {
    id: 'exclusion-confirm',
    attributes: { type: 'button' },
    text: t('documents.exclusionConfirm'),
  }) as HTMLButtonElement;
  confirm.disabled =
    state.documents.excluding || (dialog.scope === 'study' && dialog.reason === null);
  confirm.addEventListener('click', () => ctx.documents.onConfirmExclusion());
  const cancel = el('button', {
    id: 'exclusion-cancel',
    attributes: { type: 'button' },
    text: t('common.cancel'),
  }) as HTMLButtonElement;
  cancel.disabled = state.documents.excluding;
  cancel.addEventListener('click', () => ctx.documents.onCancelExclusion());
  children.push(el('div', { className: 'documents__exclusion-actions' }, [confirm, cancel]));

  return el(
    'div',
    {
      id: 'exclusion-dialog',
      className: 'documents__exclusion-dialog',
      attributes: { role: 'alertdialog', 'aria-labelledby': 'exclusion-dialog-title' },
    },
    children,
  );
}

function renderList(state: AppState, ctx: ViewContext): HTMLElement {
  const { records, studies, loading, loadError } = state.documents;
  if (loadError !== null) {
    return el('p', {
      id: 'documents-load-error',
      className: 'documents__error',
      text: t('documents.loadError', { reason: loadError }),
    });
  }
  if (records === null || studies === null || loading) {
    return el('p', { id: 'documents-loading', text: t('documents.loading') });
  }
  const groups = activeStudyGroups(studies, records);
  if (groups.length === 0) {
    return el('p', {
      id: 'documents-empty',
      text: t('documents.empty'),
    });
  }
  const mergeButton = el('button', {
    id: 'documents-merge',
    className: 'documents__merge-open',
    text: t('documents.mergeOpen'),
    attributes: { type: 'button' },
  });
  mergeButton.disabled = state.documents.selectedStudyIds.length < 2;
  mergeButton.addEventListener('click', () => ctx.documents.onOpenMerge());

  return el('div', { id: 'documents-list', className: 'documents__list' }, [
    el('div', { className: 'documents__list-actions' }, [mergeButton]),
    ...groups.map((group) => renderStudyGroup(group.study, group.documents, state, ctx)),
  ]);
}

export function renderDocumentsView(state: AppState, ctx: ViewContext): HTMLElement {
  const { importing, importRows, mergeDialog, exclusionDialog } = state.documents;
  const hasProject = state.currentProject !== null;

  const disabled = importing || state.documents.respecifying === true || !hasProject;

  const importButton = el('button', {
    id: 'documents-import',
    className: 'documents__import',
    text: t('documents.importDrive'),
    attributes: { type: 'button', 'data-tour': 'documents-import' },
  });
  importButton.disabled = disabled;
  importButton.addEventListener('click', () => ctx.documents.onImport());

  const reloadButton = el('button', {
    id: 'documents-reload',
    className: 'documents__reload',
    text: t('common.reloadList'),
    attributes: { type: 'button' },
  });
  reloadButton.disabled = disabled;
  reloadButton.addEventListener('click', () => ctx.documents.onReload());

  const children: HTMLElement[] = [
    headingWithHelp('h2', t('documents.title'), 'documents'),
    el('p', {
      className: 'view__notice',
      text: t('documents.notice'),
    }),
    el('p', {
      className: 'view__lead',
      text: t('documents.lead'),
    }),
    el('div', { className: 'documents__actions' }, [importButton, reloadButton]),
    renderDropzone(ctx, disabled),
  ];
  if (state.documents.pageRangeDialog) {
    children.push(renderPageRangeDialog(state.documents.pageRangeDialog.rows, ctx));
  }
  if (importRows.length > 0) {
    children.push(renderProgress(importRows));
  }
  const previewFilenames = state.documents.previewFilenames ?? [];
  if (previewFilenames.length > 0) {
    children.push(el('div', {
      id: 'documents-preview-warning',
      attributes: { role: 'status' },
    }, [
      el('p', { text: t('documents.previewWarning') }),
      el('ul', {}, previewFilenames.map((filename) => el('li', { text: filename }))),
    ]));
  }
  if (hasProject) {
    if (state.documents.tiabHandoff !== null) {
      children.push(renderTiabHandoffPanel(state.documents.tiabHandoff, state, ctx));
    }
    children.push(renderTiabCard(state, ctx));
    children.push(...renderCandidateBanners(state, ctx));
    if (mergeDialog !== null) {
      children.push(renderMergeDialog(mergeDialog, state, ctx));
    }
    if (exclusionDialog !== null) {
      children.push(renderExclusionDialog(exclusionDialog, state, ctx));
    }
    if (state.documents.respecifyDialog) {
      children.push(renderRespecifyDialog(state.documents.respecifyDialog, state, ctx));
    }
    const list = renderList(state, ctx);
    if (state.documents.respecifying) {
      for (const control of list.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input, select, button')) {
        control.disabled = true;
      }
    }
    children.push(list);
  }
  return el('section', { className: 'view view--documents' }, children);
}
