// #/schema: スキーマデザイン（S5 / ui-states.md §3）。
// 状態: プロジェクト未選択 / 読み込み中 / 失敗 / ドラフト前（サンプル論文セレクタ + モデル入力）/
// ドラフト生成中（経過時間は store 管理）/ 編集中（表形式エディタ + 検証エラー +
// RoB プリセット事前設定ダイアログ〔issue #103〕）/
// 確定済み（現行版サマリ + 版履歴 + 新しい版を作る）。
// データは AppState.schema（schemaService が更新）から描く
import {
  CONSISTENCY_ROLES, PRESET_CONSISTENCY_ROLES, duplicateConsistencyRoles,
  type ConsistencyRole, type ConsistencyRoleGroup,
} from '../../domain/consistencyRole';
import { multiSelectConfigOf, splitPipeList } from '../../domain/multiSelect';
import type { EntityLevel, FieldDataType, SchemaField } from '../../domain/schemaField';
import type { SchemaVersion } from '../../domain/schemaVersion';
import { checkDtaArmFields, DTA_ARM_FIELD_REPLACEMENTS, type DtaArmFieldInput } from '../../features/schema/dtaArmFieldCheck';
import type { PresetDialogState } from '../../features/schema/presets/prespecDialog';
import type {
  RedraftAddedItem,
  RedraftAttributeChange,
  RedraftChangedItem,
  RedraftComparedKey,
  RedraftRemovedItem,
} from '../../features/schema/redraftDiff';
import type { Quadas3PrespecDialogState } from '../../features/schema/presets/quadas3Prespec';
import type { QuipsPrespecDialogState } from '../../features/schema/presets/quipsPrespec';
import type {
  Rob2Effect,
  RobPrespecDialogState,
} from '../../features/schema/presets/robPrespec';
import { toggleDeviationType } from '../../features/schema/presets/robPrespec';
import type {
  RobinsIBenefitHarm,
  RobinsIPrespecDialogState,
} from '../../features/schema/presets/robinsIPrespec';
import type {
  Rob2DeviationType,
  RobinsIEffect,
} from '../../features/schema/presets/robTemplates';
import { restorableOutcomes } from '../../features/schema/schemaOutcomes';
import { countJudgedCellsForOutcome } from '../../features/schema/schemaOutcomes';
import { migrationContext } from '../../features/schema/outcomeMigration';
import { applyOutcomeAliases } from '../../features/schema/applyOutcomeAliases';
import { isCsvImportSource } from '../../features/schema/schemaTransfer';
import type { SchemaEditorRow } from '../../features/schema/types';
import type { FieldValidationError } from '../../features/schema/validateField';
import { t, type MessageKey } from '../../lib/i18n';
import { el } from '../ui/dom';
import { headingWithHelp } from '../ui/helpButton';
import { buildModelCatalogForState, createModelSelect } from '../ui/modelSelect';
import {
  findProviderModelMismatch,
  providerModelMismatchMessage,
} from '../../lib/llm/modelCatalog';
import type { AppState, EnumSuggestion, RedraftReviewState, SchemaState } from '../store';
import type { ViewContext } from './types';
import { renderSchemaPilotMisses } from './pilotMatrixView';

/** 再描画のスクロール復元後に、リンク先の編集欄へ移動する。 */
export function focusSchemaField(doc: Document, fieldId: string): void {
  const target = [...doc.querySelectorAll<HTMLTextAreaElement>('[data-schema-field]')]
    .find((element) => element.dataset.schemaField === fieldId);
  if (target) {
    target.scrollIntoView?.({ block: 'center' });
    target.focus();
  }
}

const ENTITY_LEVELS: readonly EntityLevel[] = ['study', 'arm', 'outcome_result', 'rob_domain'];
const DATA_TYPES: readonly FieldDataType[] = ['text', 'integer', 'float', 'boolean', 'enum', 'date'];

// 表示言語に追従させるため、ラベルは描画時に t() で解決する（キー対応表のみ固定。issue #93）
/** data_type 列の凡例（表形式エディタのボタン下に常時表示） */
const DATA_TYPE_DESCRIPTION_KEYS: Record<FieldDataType, MessageKey> = {
  text: 'schema.dataTypeText',
  integer: 'schema.dataTypeInteger',
  float: 'schema.dataTypeFloat',
  boolean: 'schema.dataTypeBoolean',
  enum: 'schema.dataTypeEnum',
  date: 'schema.dataTypeDate',
};

const DATA_TYPE_LABEL_KEYS: Record<FieldDataType, MessageKey> = {
  text: 'schema.dataTypeLabelText',
  integer: 'schema.dataTypeLabelInteger',
  float: 'schema.dataTypeLabelFloat',
  boolean: 'schema.dataTypeLabelBoolean',
  enum: 'schema.dataTypeLabelEnum',
  date: 'schema.dataTypeLabelDate',
};

const CREATED_BY_TYPE_LABEL_KEYS: Record<SchemaVersion['createdByType'], MessageKey> = {
  ai_draft: 'schema.createdByAiDraft',
  user_edit: 'schema.createdByUserEdit',
  pilot_revision: 'schema.createdByPilotRevision',
};

/** 検証エラーの列名（field_name 等のコード用語はそのまま。和名列だけ翻訳する） */
function errorColumnLabel(column: FieldValidationError['column']): string {
  const keys: Partial<Record<FieldValidationError['column'], MessageKey>> = {
    max_quotes: 'schema.maxQuotes',
    multiSelect: 'schema.multiSelect',
    exclusiveValues: 'schema.exclusiveValues',
    freeTextValues: 'schema.freeTextValues',
    allowedValues: 'schema.colAllowedValues',
    extractionInstruction: 'schema.colExtractionInstruction',
  };
  const literals: Partial<Record<FieldValidationError['column'], string>> = {
    fieldName: 'field_name',
    fieldLabel: 'field_label',
    section: 'section',
  };
  const key = keys[column];
  return key !== undefined ? t(key) : (literals[column] as string);
}

function reloadButton(ctx: ViewContext): HTMLButtonElement {
  const button = el('button', {
    id: 'schema-reload',
    text: t('common.reload'),
    attributes: { type: 'button' },
  });
  button.addEventListener('click', () => ctx.schema.onReload());
  return button;
}

/**
 * サンプル論文セレクタ（1〜3 本）+ requested_model + 実行前エラー表示。
 * 0 版のドラフト前フォーム（renderDraftForm）と確定済み画面の再ドラフトカード
 * （renderRedraftForm。issue #197）で共有する。DOM id（`schema-sample-list` /
 * `schema-model` / `schema-draft-error`）が重複するため、両者は排他描画（renderBody の
 * 分岐）でしか使われない前提
 */
function renderSampleAndModelFields(state: AppState, ctx: ViewContext): HTMLElement[] {
  const { records } = state.documents;
  const { selectedDocumentIds, model, draftError } = state.schema;
  const children: HTMLElement[] = [];

  if (records === null) {
    children.push(el('p', { id: 'schema-documents-loading', text: t('schema.documentsLoading') }));
  } else if (records.length === 0) {
    children.push(
      el('p', {
        id: 'schema-documents-empty',
        text: t('schema.documentsEmpty'),
      }),
    );
  } else {
    const items = records.map((doc) => {
      const checkbox = el('input', { attributes: { type: 'checkbox' } });
      checkbox.checked = selectedDocumentIds.includes(doc.documentId);
      checkbox.disabled = doc.textRef === null;
      checkbox.addEventListener('change', () =>
        ctx.schema.onToggleSample(doc.documentId, checkbox.checked),
      );
      const labelChildren: (HTMLElement | string)[] = [checkbox, doc.filename];
      if (doc.textRef === null) {
        labelChildren.push(
          el('small', { className: 'schema__sample-note', text: t('schema.sampleNoTextLayer') }),
        );
      }
      return el('li', {}, [el('label', { className: 'schema__sample-option' }, labelChildren)]);
    });
    children.push(
      el('fieldset', { className: 'schema__samples' }, [
        el('legend', { text: t('schema.samplesLegend', { count: selectedDocumentIds.length }) }),
        el('ul', { id: 'schema-sample-list', className: 'schema__sample-list' }, items),
      ]),
    );
  }

  const modelSelect = createModelSelect(document, {
    groups: buildModelCatalogForState(state),
    id: 'schema-model',
    ariaLabel: t('schema.modelAria'),
    value: model,
    placeholderLabel: t('schema.modelPlaceholder'),
    onChange: (value) => ctx.schema.onChangeModel(value),
    className: 'schema__model-input',
  });
  children.push(
    el('div', { className: 'schema__field' }, [
      el('label', { text: t('schema.modelLabel'), attributes: { for: 'schema-model' } }),
      modelSelect,
      ...(findProviderModelMismatch(state.schema.model, state.llmProviderOverride) === null ? [] : [
        el('p', {
          id: 'schema-model-mismatch',
          className: 'schema__error',
          text: providerModelMismatchMessage(state.schema.model, state.llmProviderOverride!),
        }),
      ]),
    ]),
  );

  children.push(
    el('p', {
      id: 'schema-draft-error',
      className: 'schema__error',
      text: draftError ?? '',
      attributes: { 'aria-live': 'polite' },
    }),
  );

  return children;
}

/** ドラフト前: サンプル論文セレクタ（1〜3 本）+ requested_model + 実行ボタン */
function renderDraftForm(state: AppState, ctx: ViewContext): HTMLElement {
  const children: HTMLElement[] = [
    el('h3', { text: t('schema.draftTitle') }),
    el('p', {
      className: 'view__lead',
      text: t('schema.draftLead'),
    }),
    ...renderSampleAndModelFields(state, ctx),
  ];

  const runButton = el('button', {
    id: 'schema-draft-run',
    className: 'schema__primary',
    text: t('schema.draftTitle'),
    attributes: { type: 'button', 'data-tour': 'schema-draft' },
  });
  runButton.disabled = findProviderModelMismatch(state.schema.model, state.llmProviderOverride) !== null;
  runButton.addEventListener('click', () => ctx.schema.onRunDraft());
  children.push(el('div', { className: 'schema__actions' }, [runButton]));
  // 別のプロジェクトで書き出したスキーマから始める（issue #316）
  children.push(
    el('div', { id: 'schema-draft-import', className: 'schema__draft-import' }, [
      el('p', { className: 'view__lead', text: t('schema.transferDraftLead') }),
      ...renderSchemaImportField(state, ctx),
    ]),
  );

  return el('div', { id: 'schema-draft-form', className: 'schema__draft-form' }, children);
}

/**
 * 確定済み画面の再ドラフトカード（issue #197）: サンプル論文セレクタ・モデルセレクタは
 * renderSampleAndModelFields を再利用し、実行ボタンだけ別 id（#schema-redraft-run）を持つ
 */
function renderRedraftForm(state: AppState, ctx: ViewContext): HTMLElement {
  const children: HTMLElement[] = [
    el('h3', { text: t('schema.redraftTitle') }),
    el('p', {
      className: 'view__lead',
      text: t('schema.redraftLead'),
    }),
    ...renderSampleAndModelFields(state, ctx),
  ];

  const runButton = el('button', {
    id: 'schema-redraft-run',
    className: 'schema__primary',
    text: t('schema.redraftTitle'),
    attributes: { type: 'button' },
  });
  runButton.addEventListener('click', () => ctx.schema.onRunDraft());
  children.push(el('div', { className: 'schema__actions' }, [runButton]));

  return el('section', { id: 'schema-redraft-form', className: 'schema__redraft-form' }, children);
}

/** 確定済み画面: 共同研究者との相談用ドキュメント（Google ドキュメント）の作成 */
function renderConsultDocSection(
  versions: readonly SchemaVersion[],
  latest: SchemaVersion,
  state: AppState,
  ctx: ViewContext,
): HTMLElement {
  const consultDoc = state.schema.consultDoc;
  const requested = consultDoc.version;
  // 選択中の版が一覧に無いときは最新版へ戻す（select に無い版を書き出さない）
  const selected =
    requested !== null && versions.some((version) => version.schemaVersion === requested)
      ? requested
      : latest.schemaVersion;
  const select = el('select', {
    id: 'schema-consult-version',
    attributes: { 'aria-label': t('schema.consultDocVersionLabel') },
  });
  for (const version of versions) {
    const option = el('option', {
      text: t('schema.consultDocVersionOption', { version: version.schemaVersion }),
      attributes: { value: String(version.schemaVersion) },
    });
    option.selected = version.schemaVersion === selected;
    select.append(option);
  }
  select.disabled = consultDoc.exporting;
  select.addEventListener('change', () => ctx.schema.onSelectConsultDocVersion(Number(select.value)));

  const button = el('button', {
    id: 'schema-consult-create',
    className: 'schema__primary',
    text: consultDoc.exporting ? t('schema.consultDocCreating') : t('schema.consultDocCreate'),
    attributes: { type: 'button' },
  });
  button.disabled = consultDoc.exporting;
  button.addEventListener('click', () => ctx.schema.onExportConsultDoc(selected));

  const children: HTMLElement[] = [
    el('h3', { text: t('schema.consultDocTitle') }),
    el('p', { className: 'view__lead', text: t('schema.consultDocLead') }),
    el('div', { className: 'schema__actions' }, [
      el('label', { text: t('schema.consultDocVersionLabel') }, [select]),
      button,
    ]),
  ];
  if (consultDoc.error !== null) {
    children.push(
      el('p', {
        id: 'schema-consult-error',
        className: 'schema__error',
        text: consultDoc.error,
        attributes: { role: 'alert' },
      }),
    );
  }
  if (consultDoc.link !== null) {
    children.push(
      el('p', { id: 'schema-consult-done', className: 'schema__status', attributes: { role: 'status' } }, [
        el('span', { text: `${t('schema.consultDocDone')} ` }),
        el('a', {
          id: 'schema-consult-link',
          text: t('schema.consultDocOpen'),
          attributes: { href: consultDoc.link, target: '_blank', rel: 'noopener' },
        }),
      ]),
    );
  }
  return el('section', { id: 'schema-consult-doc', className: 'schema__redraft-form schema__consult-doc' }, children);
}

/** JSON / CSV ファイルの読み込み欄（ドラフト前の画面と確定済み画面のカードで共有。issue #316・CSV は #469） */
function renderSchemaImportField(state: AppState, ctx: ViewContext): HTMLElement[] {
  const transfer = state.schema.transfer;
  const input = el('input', {
    id: 'schema-import-file',
    attributes: { type: 'file', accept: '.json,application/json,.csv,text/csv' },
  }) as HTMLInputElement;
  input.disabled = transfer.importing;
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file !== undefined) {
      ctx.schema.onImportSchemaFile(file);
    }
  });
  const children: HTMLElement[] = [
    el('label', { className: 'schema__field' }, [
      el('span', { text: transfer.importing ? t('schema.transferImporting') : t('schema.transferImportLabel') }),
      input,
    ]),
  ];
  if (transfer.importError !== null) {
    children.push(
      el('p', {
        id: 'schema-import-error',
        className: 'schema__error',
        text: transfer.importError,
        attributes: { role: 'alert' },
      }),
    );
  }
  return children;
}

/** 確定済み画面の「スキーマのファイル（JSON / CSV）」カード（issue #316・CSV は #469）: 書き出しと読み込み */
function renderTransferSection(
  versions: readonly SchemaVersion[],
  latest: SchemaVersion,
  state: AppState,
  ctx: ViewContext,
): HTMLElement {
  const transfer = state.schema.transfer;
  const requested = transfer.exportVersion;
  const selected =
    requested !== null && versions.some((version) => version.schemaVersion === requested)
      ? requested
      : latest.schemaVersion;
  const select = el('select', {
    id: 'schema-export-version',
    attributes: { 'aria-label': t('schema.transferExportLabel') },
  });
  for (const version of versions) {
    const option = el('option', {
      text: t('schema.consultDocVersionOption', { version: version.schemaVersion }),
      attributes: { value: String(version.schemaVersion) },
    });
    option.selected = version.schemaVersion === selected;
    select.append(option);
  }
  select.disabled = transfer.exporting;
  select.addEventListener('change', () => ctx.schema.onSelectSchemaExportVersion(Number(select.value)));
  const button = el('button', {
    id: 'schema-export-file',
    text: transfer.exporting ? t('schema.transferExporting') : t('schema.transferExport'),
    attributes: { type: 'button' },
  });
  button.disabled = transfer.exporting;
  button.addEventListener('click', () => ctx.schema.onExportSchemaFile(selected, 'json'));
  const csvButton = el('button', {
    id: 'schema-export-csv',
    text: transfer.exporting ? t('schema.transferExporting') : t('schema.transferExportCsv'),
    attributes: { type: 'button' },
  });
  csvButton.disabled = transfer.exporting;
  csvButton.addEventListener('click', () => ctx.schema.onExportSchemaFile(selected, 'csv'));

  const children: HTMLElement[] = [
    el('h3', { text: t('schema.transferTitle') }),
    el('p', { className: 'view__lead', text: t('schema.transferLead') }),
    el('div', { className: 'schema__actions' }, [
      el('label', { text: t('schema.transferExportLabel') }, [select]),
      button,
      csvButton,
    ]),
  ];
  if (transfer.exportError !== null) {
    children.push(
      el('p', {
        id: 'schema-export-error',
        className: 'schema__error',
        text: transfer.exportError,
        attributes: { role: 'alert' },
      }),
    );
  }
  children.push(...renderSchemaImportField(state, ctx));
  return el('section', { id: 'schema-transfer', className: 'schema__redraft-form schema__transfer' }, children);
}

/**
 * 確定済み画面の「前の版の内容に戻す」カード（issue #318）。過去の版（最新版以外）が
 * 1 つ以上あるときだけ出す。最新版から編集する操作は「新しい版を作る」が担うため選択肢に含めない
 */
function renderRevertSection(
  versions: readonly SchemaVersion[],
  state: AppState,
  ctx: ViewContext,
): HTMLElement | null {
  const older = versions.slice(1);
  const fallback = older[0];
  if (fallback === undefined) {
    return null;
  }
  const revertFrom = state.schema.revertFrom;
  const requested = revertFrom.version;
  const selected =
    requested !== null && older.some((version) => version.schemaVersion === requested)
      ? requested
      : fallback.schemaVersion;
  const select = el('select', {
    id: 'schema-revert-version',
    attributes: { 'aria-label': t('schema.revertVersionLabel') },
  });
  for (const version of older) {
    const option = el('option', {
      text: t('schema.consultDocVersionOption', { version: version.schemaVersion }),
      attributes: { value: String(version.schemaVersion) },
    });
    option.selected = version.schemaVersion === selected;
    select.append(option);
  }
  select.disabled = revertFrom.loading;
  select.addEventListener('change', () => ctx.schema.onSelectRevertVersion(Number(select.value)));

  const button = el('button', {
    id: 'schema-revert-start',
    text: revertFrom.loading ? t('schema.revertLoading') : t('schema.revertStart'),
    attributes: { type: 'button' },
  });
  button.disabled = revertFrom.loading;
  button.addEventListener('click', () => ctx.schema.onStartRevert(selected));

  const children: HTMLElement[] = [
    el('h3', { text: t('schema.revertTitle') }),
    el('p', { className: 'view__lead', text: t('schema.revertLead') }),
    el('div', { className: 'schema__actions' }, [
      el('label', { text: t('schema.revertVersionLabel') }, [select]),
      button,
    ]),
  ];
  if (revertFrom.error !== null) {
    children.push(
      el('p', {
        id: 'schema-revert-error',
        className: 'schema__error',
        text: revertFrom.error,
        attributes: { role: 'alert' },
      }),
    );
  }
  return el('section', { id: 'schema-revert', className: 'schema__redraft-form schema__revert' }, children);
}

/** ドラフト生成中: 経過時間つき進捗（store 管理のため他の再描画でも消えない） */
function renderDraftProgress(schema: SchemaState): HTMLElement {
  return el('p', {
    id: 'schema-draft-progress',
    className: 'schema__status',
    text: t('schema.draftProgress', { seconds: schema.draftElapsedSeconds }),
    attributes: { role: 'status' },
  });
}

function textCell(
  value: string,
  options: { ariaLabel: string; invalid?: boolean },
  onCommit: (value: string) => void,
): HTMLTableCellElement {
  const input = el('input', {
    className: 'schema__cell-input',
    attributes: { type: 'text', 'aria-label': options.ariaLabel },
  });
  input.value = value;
  if (options.invalid === true) {
    input.setAttribute('aria-invalid', 'true');
    input.classList.add('schema__cell-input--error');
  }
  input.addEventListener('change', () => onCommit(input.value));
  return el('td', {}, [input]);
}

function selectCell(
  values: readonly string[],
  current: string,
  ariaLabel: string,
  onCommit: (value: string) => void,
  label: (value: string) => string = (value) => value,
): HTMLTableCellElement {
  const select = el('select', { attributes: { 'aria-label': ariaLabel } });
  for (const value of values) {
    const option = el('option', { text: label(value), attributes: { value } });
    option.selected = value === current;
    select.append(option);
  }
  select.addEventListener('change', () => onCommit(select.value));
  return el('td', {}, [select]);
}

const emptyToNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());

const CONSISTENCY_ROLE_LABEL_KEYS: Record<ConsistencyRole, MessageKey> = {
  events: 'schema.consistencyRoleEvents',
  total: 'schema.consistencyRoleTotal',
  mean: 'schema.consistencyRoleMean',
  sd: 'schema.consistencyRoleSd',
  se: 'schema.consistencyRoleSe',
  ci_lower: 'schema.consistencyRoleCiLower',
  ci_upper: 'schema.consistencyRoleCiUpper',
  ci_level: 'schema.consistencyRoleCiLevel',
  median: 'schema.consistencyRoleMedian',
  q1: 'schema.consistencyRoleQ1',
  q3: 'schema.consistencyRoleQ3',
  min: 'schema.consistencyRoleMin',
  max: 'schema.consistencyRoleMax',
};

function roleLabel(role: ConsistencyRole): string {
  return t(CONSISTENCY_ROLE_LABEL_KEYS[role]);
}

function groupLabel(group: ConsistencyRoleGroup): string {
  return t(`schema.consistencyGroup${group ?? 0}`);
}

function renderConsistencyDuplicates(rows: readonly SchemaEditorRow[]): HTMLElement[] {
  const duplicates = duplicateConsistencyRoles(rows);
  if (duplicates.length === 0) return [];
  return [el('div', { id: 'schema-consistency-role-duplicates', attributes: { role: 'note' } },
    duplicates.map(({ role, group, fields }) => el('p', {
      text: t('schema.consistencyRoleDuplicate', {
        role: roleLabel(role), group: groupLabel(group), fields: fields.join(', '),
      }),
    })))];
}

function renderEditorRow(
  row: SchemaEditorRow,
  index: number,
  rowCount: number,
  invalidColumns: ReadonlySet<string>,
  ctx: ViewContext,
  state: AppState,
): HTMLElement {
  const invalid = (column: FieldValidationError['column']): boolean =>
    invalidColumns.has(`${index}:${column}`);
  const edit = (patch: Partial<SchemaEditorRow>): void => ctx.schema.onEditRow(index, patch);

  const requiredCheckbox = el('input', {
    attributes: { type: 'checkbox', 'aria-label': t('schema.rowRequiredAria', { row: index + 1 }) },
  });
  requiredCheckbox.checked = row.required;
  requiredCheckbox.addEventListener('change', () => edit({ required: requiredCheckbox.checked }));

  const instruction = el('textarea', {
    className: 'schema__cell-instruction',
    attributes: { rows: '2', 'aria-label': t('schema.rowInstructionAria', { row: index + 1 }) },
  });
  instruction.value = row.extractionInstruction;
  if (row.fieldId !== null) instruction.dataset.schemaField = row.fieldId;
  if (invalid('extractionInstruction')) {
    instruction.setAttribute('aria-invalid', 'true');
    instruction.classList.add('schema__cell-input--error');
  }
  instruction.addEventListener('change', () => edit({ extractionInstruction: instruction.value }));

  const instructionChildren: HTMLElement[] = [
    el('div', { className: 'schema__instruction-box' }, [instruction]),
  ];
  if (row.dataType === 'integer' || row.dataType === 'float') {
    const checkbox = el('input', {
      className: 'schema__allow-derivation', attributes: { type: 'checkbox' },
    });
    checkbox.checked = row.allowDerivation === true;
    checkbox.addEventListener('change', () => edit({ allowDerivation: checkbox.checked }));
    instructionChildren.push(el('label', {}, [checkbox, t('schema.allowDerivation')]));

    const current = row.consistencyRole;
    const preset = PRESET_CONSISTENCY_ROLES.get(row.fieldName.trim());
    const roleSelect = el('select', {
      className: 'schema__consistency-role',
      attributes: { 'aria-label': t('schema.rowConsistencyRoleAria', { row: index + 1 }) },
    });
    roleSelect.append(new Option(!current && preset
      ? t('schema.consistencyRoleFromName', { role: roleLabel(preset) })
      : t('schema.consistencyRoleNone'), ''));
    for (const role of CONSISTENCY_ROLES) roleSelect.append(new Option(roleLabel(role), role));
    roleSelect.value = current?.role ?? '';
    roleSelect.addEventListener('change', () => {
      const role = roleSelect.value as ConsistencyRole | '';
      edit({ consistencyRole: role ? { role, group: current?.group ?? null } : null });
    });
    const controls = el('div', {}, [el('label', {}, [t('schema.consistencyRole'), roleSelect])]);
    if (current) {
      const groupSelect = el('select', {
        className: 'schema__consistency-group',
        attributes: { 'aria-label': t('schema.rowConsistencyGroupAria', { row: index + 1 }) },
      });
      for (const group of [null, 1, 2] as const) groupSelect.append(new Option(groupLabel(group), String(group ?? '')));
      groupSelect.value = String(current.group ?? '');
      groupSelect.addEventListener('change', () => {
        const group = groupSelect.value === '' ? null : Number(groupSelect.value) as 1 | 2;
        edit({ consistencyRole: { role: current.role, group } });
      });
      controls.append(groupSelect);
    }
    instructionChildren.push(controls);
  }
  if (row.fieldId !== null && row.fieldId === state.schema.pilotFieldId) {
    const misses = renderSchemaPilotMisses(state, row.fieldId);
    if (misses !== null) instructionChildren.push(misses);
  }
  if (row.dataType === 'text') {
    const suggest = el('button', {
      className: 'schema__suggest-enum', text: t('schema.enumSuggest'),
      attributes: { type: 'button', 'aria-label': t('schema.enumSuggestAria', { label: row.fieldLabel }) },
    });
    suggest.disabled = state.schema.enumSuggestion?.loading === true;
    suggest.addEventListener('click', () => ctx.schema.onSuggestEnum(index));
    // 直後の「複数の引用を許可」の文言を折らないよう、ボタンは 1 行に分ける
    instructionChildren.push(el('div', {}, [suggest]));
    const checkbox = el('input', {
      className: 'schema__multi-quote',
      attributes: { type: 'checkbox', 'aria-description': t('schema.multiQuoteHint') },
    });
    checkbox.checked = row.maxQuotes !== null;
    checkbox.addEventListener('change', () => edit({ maxQuotes: checkbox.checked ? 10 : null }));
    instructionChildren.push(el('label', { attributes: { title: t('schema.multiQuoteHint') } }, [checkbox, t('schema.multiQuote')]));
    if (row.maxQuotes !== null || invalid('max_quotes')) {
      const maximum = el('input', {
        className: 'schema__max-quotes',
        attributes: { type: 'number', min: '2', max: '20' },
      });
      maximum.disabled = row.maxQuotes === null;
      maximum.value = row.maxQuotes === null ? '' : String(row.maxQuotes);
      if (invalid('max_quotes')) {
        maximum.setAttribute('aria-invalid', 'true');
        maximum.classList.add('schema__cell-input--error');
      }
      maximum.addEventListener('change', () => edit({ maxQuotes: maximum.valueAsNumber }));
      instructionChildren.push(el('label', {}, [t('schema.maxQuotes'), maximum]));
    }
    if (row.maxQuotes !== null) {
      instructionChildren.push(el('p', { className: 'schema__multi-quote-hint', text: t('schema.multiQuoteHint') }));
    }
  }

  if (row.dataType === 'enum') {
    const checkbox = el('input', {
      className: 'schema__multi-select', attributes: { type: 'checkbox', 'aria-description': t('schema.multiSelectHint') },
    });
    checkbox.checked = row.multiSelect;
    if (invalid('multiSelect')) {
      checkbox.setAttribute('aria-invalid', 'true');
      checkbox.classList.add('schema__cell-input--error');
    }
    checkbox.addEventListener('change', () => {
      if (!checkbox.checked) {
        edit({ multiSelect: false, exclusiveValues: null, freeTextValues: null });
      } else if (!(row.exclusiveValues ?? '').trim() && !(row.freeTextValues ?? '').trim()) {
        const allowed = splitPipeList(row.allowedValues);
        edit({
          multiSelect: true,
          exclusiveValues: allowed.filter((value) => ['na', 'n/a', 'unclear'].includes(value.toLowerCase())).join('|') || null,
          freeTextValues: allowed.filter((value) => value.toLowerCase() === 'other').join('|') || null,
        });
      } else {
        edit({ multiSelect: true });
      }
    });
    instructionChildren.push(el('label', { attributes: { title: t('schema.multiSelectHint') } }, [checkbox, t('schema.multiSelect')]));
    for (const [column, className] of [
      ['exclusiveValues', 'schema__exclusive-values'],
      ['freeTextValues', 'schema__free-text-values'],
    ] as const) {
      if (!row.multiSelect && !invalid(column)) {
        continue;
      }
      const input = el('input', { className, attributes: { type: 'text' } });
      input.disabled = !row.multiSelect;
      input.value = row[column] ?? '';
      if (invalid(column)) {
        input.setAttribute('aria-invalid', 'true');
        input.classList.add('schema__cell-input--error');
      }
      input.addEventListener('change', () => edit({ [column]: emptyToNull(input.value) }));
      instructionChildren.push(el('label', {}, [t(`schema.${column}`), input]));
    }
    if (row.multiSelect) {
      instructionChildren.push(el('p', { className: 'schema__multi-quote-hint', text: t('schema.multiSelectHint') }));
    }
  }

  const removeButton = el('button', {
    className: 'schema__row-remove',
    text: t('schema.rowRemove'),
    attributes: { type: 'button', 'aria-label': t('schema.rowRemoveAria', { row: index + 1 }), title: t('schema.rowRemoveHint'), 'aria-description': t('schema.rowRemoveHint') },
  });
  removeButton.addEventListener('click', () => ctx.schema.onRemoveRow(index));

  const moveUpButton = el('button', {
    className: 'schema__row-move-up',
    text: t('schema.rowMoveUp'),
    attributes: {
      type: 'button',
      'aria-label': t('schema.rowMoveUpAria', { row: index + 1 }),
      'data-row-index': String(index),
      'data-preserve-focus': '',
    },
  });
  moveUpButton.disabled = index === 0;
  moveUpButton.addEventListener('click', () => {
    ctx.schema.onMoveRow(index, index - 1);
    focusMovedRow(index - 1, 'up');
  });

  const moveDownButton = el('button', {
    className: 'schema__row-move-down',
    text: t('schema.rowMoveDown'),
    attributes: {
      type: 'button',
      'aria-label': t('schema.rowMoveDownAria', { row: index + 1 }),
      'data-row-index': String(index),
      'data-preserve-focus': '',
    },
  });
  moveDownButton.disabled = index === rowCount - 1;
  moveDownButton.addEventListener('click', () => {
    ctx.schema.onMoveRow(index, index + 1);
    focusMovedRow(index + 1, 'down');
  });

  return el('tr', {}, [
    el('td', { className: 'schema__row-index', text: String(index + 1) }),
    textCell(
      row.section,
      { ariaLabel: t('schema.rowSectionAria', { row: index + 1 }), invalid: invalid('section') },
      (value) => edit({ section: value }),
    ),
    textCell(
      row.fieldName,
      { ariaLabel: t('schema.rowFieldNameAria', { row: index + 1 }), invalid: invalid('fieldName') },
      (value) => edit({ fieldName: value }),
    ),
    textCell(
      row.fieldLabel,
      { ariaLabel: t('schema.rowFieldLabelAria', { row: index + 1 }), invalid: invalid('fieldLabel') },
      (value) => edit({ fieldLabel: value }),
    ),
    selectCell(ENTITY_LEVELS, row.entityLevel, t('schema.rowEntityLevelAria', { row: index + 1 }), (value) =>
      edit({ entityLevel: value as EntityLevel }),
    ),
    selectCell(DATA_TYPES, row.dataType, t('schema.rowDataTypeAria', { row: index + 1 }), (value) =>
      edit({ dataType: value as FieldDataType, maxQuotes: value === 'text' ? row.maxQuotes : null,
        multiSelect: value === 'enum' ? row.multiSelect : false,
        exclusiveValues: value === 'enum' ? row.exclusiveValues : null,
        freeTextValues: value === 'enum' ? row.freeTextValues : null }),
      (value) => t(DATA_TYPE_LABEL_KEYS[value as FieldDataType]),
    ),
    textCell(row.unit ?? '', { ariaLabel: t('schema.rowUnitAria', { row: index + 1 }) }, (value) =>
      edit({ unit: emptyToNull(value) }),
    ),
    textCell(
      row.allowedValues ?? '',
      { ariaLabel: t('schema.rowAllowedValuesAria', { row: index + 1 }), invalid: invalid('allowedValues') },
      (value) => edit({ allowedValues: emptyToNull(value) }),
    ),
    el('td', { className: 'schema__row-required' }, [requiredCheckbox]),
    el('td', {}, instructionChildren),
    textCell(row.example ?? '', { ariaLabel: t('schema.rowExampleAria', { row: index + 1 }) }, (value) =>
      edit({ example: emptyToNull(value) }),
    ),
    el('td', {}, [moveUpButton, moveDownButton, removeButton]),
  ]);
}

/**
 * 移動ボタン押下後のフォーカス復帰（issue #230）。
 * store.setState は購読者を同期呼び出しするため（store.ts createStore 参照）、
 * onMoveRow の呼び出しが戻った時点で contentEl は再描画済みで、DOM から直接引ける。
 * 移動先が端で当該向きのボタンが disabled になる場合は逆向きのボタンへフォールバックする
 * （disabled 要素にはフォーカスが当たらないため）
 */
function focusMovedRow(newIndex: number, direction: 'up' | 'down'): void {
  const primarySelector = `[data-row-index="${newIndex}"].schema__row-move-${direction}`;
  const primary = document.querySelector<HTMLButtonElement>(primarySelector);
  if (primary !== null && !primary.disabled) {
    primary.focus();
    return;
  }
  const fallbackDirection = direction === 'up' ? 'down' : 'up';
  const fallback = document.querySelector<HTMLButtonElement>(
    `[data-row-index="${newIndex}"].schema__row-move-${fallbackDirection}`,
  );
  fallback?.focus();
}

/** deviation 種別チェックボックスの表示定義（公式 template の列挙順・原文併記） */
const DEVIATION_CHECKBOXES: readonly {
  id: string;
  type: Rob2DeviationType;
  labelKey: MessageKey;
}[] = [
  {
    id: 'schema-prespec-dev-non-protocol',
    type: 'non_protocol_interventions',
    labelKey: 'schema.prespecDevNonProtocol',
  },
  {
    id: 'schema-prespec-dev-implementation',
    type: 'implementation_failures',
    labelKey: 'schema.prespecDevImplementation',
  },
  {
    id: 'schema-prespec-dev-non-adherence',
    type: 'non_adherence',
    labelKey: 'schema.prespecDevNonAdherence',
  },
];

/** ダイアログ共通: テキスト入力（label + input。change で patch を送る） */
function prespecTextField(
  id: string,
  label: string,
  value: string,
  onCommit: (value: string) => void,
): HTMLElement {
  const input = el('input', {
    id,
    attributes: { type: 'text', 'aria-label': label },
  }) as HTMLInputElement;
  input.value = value;
  input.addEventListener('change', () => onCommit(input.value));
  return el('label', { className: 'schema__prespec-field' }, [el('span', { text: label }), input]);
}

/** ダイアログ共通: 複数行リスト入力（1 行 1 項目の textarea。change で patch を送る） */
function prespecListField(
  id: string,
  label: string,
  value: string,
  onCommit: (value: string) => void,
): HTMLElement {
  const input = el('textarea', {
    id,
    className: 'schema__prespec-list',
    attributes: { rows: '3', 'aria-label': label },
  }) as HTMLTextAreaElement;
  input.value = value;
  input.addEventListener('change', () => onCommit(input.value));
  return el('label', { className: 'schema__prespec-field' }, [el('span', { text: label }), input]);
}

/** ダイアログ共通: ラジオ 1 個（checked のときだけ onSelect を発火する） */
function prespecRadio(
  id: string,
  name: string,
  checked: boolean,
  label: string,
  onSelect: () => void,
): HTMLElement {
  const input = el('input', { id, attributes: { type: 'radio', name } }) as HTMLInputElement;
  input.checked = checked;
  input.addEventListener('change', () => {
    if (input.checked) {
      onSelect();
    }
  });
  return el('label', { className: 'schema__prespec-radio' }, [input, label]);
}

/** ダイアログ共通: 検証エラー表示 + 操作ボタン（確定 / スキップ〔軽量版のみ〕/ キャンセル）を追加する。
 * error はメッセージキーで受け取り、ここで t() を呼んで現在言語に解決する
 * （issue #126 項目3: エラー表示中に言語を切り替えても追従させるため） */
function appendPrespecFooter(
  children: HTMLElement[],
  error: MessageKey | null,
  showSkip: boolean,
  ctx: ViewContext,
): void {
  if (error !== null) {
    children.push(
      el('p', {
        id: 'schema-prespec-error',
        className: 'schema__error',
        attributes: { role: 'alert' },
        text: t(error),
      }),
    );
  }
  const confirmButton = el('button', {
    id: 'schema-prespec-confirm',
    className: 'schema__primary',
    text: t('schema.prespecConfirm'),
    attributes: { type: 'button' },
  });
  confirmButton.addEventListener('click', () => ctx.schema.onConfirmPresetDialog());
  const actions: HTMLElement[] = [confirmButton];
  if (showSkip) {
    const skipButton = el('button', {
      id: 'schema-prespec-skip',
      text: t('schema.prespecSkip'),
      attributes: { type: 'button' },
    });
    skipButton.addEventListener('click', () => ctx.schema.onSkipPresetDialog());
    actions.push(skipButton);
  }
  const cancelButton = el('button', {
    id: 'schema-prespec-cancel',
    text: t('common.cancel'),
    attributes: { type: 'button' },
  });
  cancelButton.addEventListener('click', () => ctx.schema.onCancelPresetDialog());
  actions.push(cancelButton);
  children.push(el('div', { className: 'schema__prespec-actions' }, actions));
}

/** ダイアログ共通: role=dialog のコンテナ */
function prespecDialogContainer(children: HTMLElement[]): HTMLElement {
  return el(
    'div',
    {
      id: 'schema-preset-dialog',
      className: 'schema__preset-dialog',
      attributes: { role: 'dialog', 'aria-labelledby': 'schema-preset-dialog-title' },
    },
    children,
  );
}

/**
 * RoB 2 の事前設定ダイアログ（issue #103 PR1。ui-states.md §3「プリセット事前設定ダイアログ」）。
 * rob2（軽量版）= 全項目任意 + 「スキップして挿入」あり / rob2_sq = effect of interest 必須。
 * ラベル・説明は表示言語（t()）、注入される Review context は英語（robPrespec.ts が生成）
 */
function renderRob2PresetDialog(dialog: RobPrespecDialogState, ctx: ViewContext): HTMLElement {
  const isSq = dialog.kind === 'rob2_sq';

  const textField = (
    id: string,
    label: string,
    value: string,
    key: 'experimental' | 'comparator' | 'outcome' | 'numericalResult',
  ): HTMLElement =>
    prespecTextField(id, label, value, (next) => ctx.schema.onUpdatePresetDialog({ [key]: next }));

  const effectRadio = (id: string, value: Rob2Effect | null, label: string): HTMLElement =>
    prespecRadio(id, 'schema-prespec-effect', dialog.effect === value, label, () =>
      ctx.schema.onUpdatePresetDialog({ effect: value }),
    );

  const children: HTMLElement[] = [
    el('h3', {
      id: 'schema-preset-dialog-title',
      text: isSq ? t('schema.prespecTitleSq') : t('schema.prespecTitle'),
    }),
    el('p', {
      className: 'view__lead',
      text: isSq ? t('schema.prespecLeadSq') : t('schema.prespecLead'),
    }),
    el('p', {
      id: 'schema-prespec-design',
      className: 'schema__prespec-design',
      text: t('schema.prespecDesign'),
    }),
    textField(
      'schema-prespec-experimental',
      t('schema.prespecExperimental'),
      dialog.experimental,
      'experimental',
    ),
    textField(
      'schema-prespec-comparator',
      t('schema.prespecComparator'),
      dialog.comparator,
      'comparator',
    ),
    textField(
      'schema-prespec-outcome',
      t('schema.prespecOutcome'),
      dialog.outcome,
      'outcome',
    ),
    textField(
      'schema-prespec-numerical-result',
      t('schema.prespecNumericalResult'),
      dialog.numericalResult,
      'numericalResult',
    ),
  ];

  const effectRadios: HTMLElement[] = [];
  if (!isSq) {
    effectRadios.push(effectRadio('schema-prespec-effect-none', null, t('schema.prespecEffectNone')));
  }
  effectRadios.push(
    effectRadio(
      'schema-prespec-effect-assignment',
      'assignment',
      t('schema.prespecEffectAssignment'),
    ),
    effectRadio(
      'schema-prespec-effect-adhering',
      'adhering',
      t('schema.prespecEffectAdhering'),
    ),
  );
  children.push(
    el('fieldset', { className: 'schema__prespec-effect' }, [
      el('legend', { text: isSq ? t('schema.prespecEffectLegendRequired') : t('schema.prespecEffectLegendOptional') }),
      ...effectRadios,
    ]),
  );

  if (dialog.effect === 'adhering') {
    const checkboxes = DEVIATION_CHECKBOXES.map((def) => {
      const checkbox = el('input', {
        id: def.id,
        attributes: { type: 'checkbox' },
      }) as HTMLInputElement;
      checkbox.checked = dialog.deviationTypes.includes(def.type);
      checkbox.addEventListener('change', () =>
        ctx.schema.onUpdatePresetDialog({
          deviationTypes: toggleDeviationType(dialog.deviationTypes, def.type, checkbox.checked),
        }),
      );
      return el('label', { className: 'schema__prespec-checkbox' }, [checkbox, t(def.labelKey)]);
    });
    children.push(
      el('fieldset', { id: 'schema-prespec-deviations', className: 'schema__prespec-deviations' }, [
        el('legend', { text: t('schema.prespecDeviationsLegend') }),
        ...checkboxes,
      ]),
    );
  }

  appendPrespecFooter(children, dialog.error, !isSq, ctx);
  return prespecDialogContainer(children);
}

/**
 * ROBINS-I の事前設定ダイアログ（issue #103 PR2。ui-states.md §3「プリセット事前設定ダイアログ」）。
 * robins_i（軽量版）= 全項目任意 + 「スキップして挿入」あり / robins_i_sq = effect of interest 必須
 * （選択で D4 の SQ セットが排他的に切り替わる）。target trial・outcome + benefit/harm・
 * confounding domains / co-interventions リスト（1 行 1 項目）を任意入力できる
 */
function renderRobinsIPresetDialog(
  dialog: RobinsIPrespecDialogState,
  ctx: ViewContext,
): HTMLElement {
  const isSq = dialog.kind === 'robins_i_sq';

  const textField = (
    id: string,
    label: string,
    value: string,
    key:
      | 'design'
      | 'participants'
      | 'experimental'
      | 'comparator'
      | 'outcome'
      | 'numericalResult',
  ): HTMLElement =>
    prespecTextField(id, label, value, (next) => ctx.schema.onUpdatePresetDialog({ [key]: next }));

  const effectRadio = (id: string, value: RobinsIEffect | null, label: string): HTMLElement =>
    prespecRadio(id, 'schema-prespec-ri-effect', dialog.effect === value, label, () =>
      ctx.schema.onUpdatePresetDialog({ effect: value }),
    );

  const benefitHarmRadio = (
    id: string,
    value: RobinsIBenefitHarm | null,
    label: string,
  ): HTMLElement =>
    prespecRadio(id, 'schema-prespec-ri-benefit-harm', dialog.benefitHarm === value, label, () =>
      ctx.schema.onUpdatePresetDialog({ benefitHarm: value }),
    );

  const children: HTMLElement[] = [
    el('h3', {
      id: 'schema-preset-dialog-title',
      text: isSq ? t('schema.prespecRobinsITitleSq') : t('schema.prespecRobinsITitle'),
    }),
    el('p', {
      className: 'view__lead',
      text: isSq ? t('schema.prespecRobinsILeadSq') : t('schema.prespecRobinsILead'),
    }),
    textField('schema-prespec-ri-design', t('schema.prespecRobinsIDesign'), dialog.design, 'design'),
    textField(
      'schema-prespec-ri-participants',
      t('schema.prespecRobinsIParticipants'),
      dialog.participants,
      'participants',
    ),
    textField(
      'schema-prespec-ri-experimental',
      t('schema.prespecRobinsIExperimental'),
      dialog.experimental,
      'experimental',
    ),
    textField(
      'schema-prespec-ri-comparator',
      t('schema.prespecRobinsIComparator'),
      dialog.comparator,
      'comparator',
    ),
    textField(
      'schema-prespec-ri-outcome',
      t('schema.prespecRobinsIOutcome'),
      dialog.outcome,
      'outcome',
    ),
    el('fieldset', { className: 'schema__prespec-effect' }, [
      el('legend', { text: t('schema.prespecBenefitHarmLegend') }),
      benefitHarmRadio('schema-prespec-ri-bh-none', null, t('schema.prespecEffectNone')),
      benefitHarmRadio(
        'schema-prespec-ri-bh-benefit',
        'benefit',
        t('schema.prespecBenefitHarmBenefit'),
      ),
      benefitHarmRadio('schema-prespec-ri-bh-harm', 'harm', t('schema.prespecBenefitHarmHarm')),
    ]),
  ];

  const effectRadios: HTMLElement[] = [];
  if (!isSq) {
    effectRadios.push(
      effectRadio('schema-prespec-ri-effect-none', null, t('schema.prespecEffectNone')),
    );
  }
  effectRadios.push(
    effectRadio(
      'schema-prespec-ri-effect-assignment',
      'assignment',
      t('schema.prespecRobinsIEffectAssignment'),
    ),
    effectRadio(
      'schema-prespec-ri-effect-adhering',
      'starting_adhering',
      t('schema.prespecRobinsIEffectStartingAdhering'),
    ),
  );
  children.push(
    textField(
      'schema-prespec-ri-numerical-result',
      t('schema.prespecRobinsINumericalResult'),
      dialog.numericalResult,
      'numericalResult',
    ),
    el('fieldset', { className: 'schema__prespec-effect' }, [
      el('legend', {
        text: isSq
          ? t('schema.prespecEffectLegendRequired')
          : t('schema.prespecEffectLegendOptional'),
      }),
      ...effectRadios,
    ]),
    prespecListField(
      'schema-prespec-ri-confounders',
      t('schema.prespecRobinsIConfounders'),
      dialog.confoundingDomains,
      (next) => ctx.schema.onUpdatePresetDialog({ confoundingDomains: next }),
    ),
    prespecListField(
      'schema-prespec-ri-cointerventions',
      t('schema.prespecRobinsICoInterventions'),
      dialog.coInterventions,
      (next) => ctx.schema.onUpdatePresetDialog({ coInterventions: next }),
    ),
  );

  appendPrespecFooter(children, dialog.error, !isSq, ctx);
  return prespecDialogContainer(children);
}

/**
 * QUADAS-3 の事前設定ダイアログ（issue #103 PR3）。Phase 1（synthesis question）+
 * Phase 2（ideal test accuracy trial の主要 component）を全項目任意で入力できる
 * （Phase 3〜4 は issue #109 のスコープ）。スキップ・全項目未入力は従来と同一の行
 */
function renderQuadas3PresetDialog(
  dialog: Quadas3PrespecDialogState,
  ctx: ViewContext,
): HTMLElement {
  const textField = (
    id: string,
    label: string,
    value: string,
    key:
      | 'population'
      | 'indexTest'
      | 'targetCondition'
      | 'intendedUsePopulation'
      | 'testRole'
      | 'referenceStandard'
      | 'analysisUnit',
  ): HTMLElement =>
    prespecTextField(id, label, value, (next) => ctx.schema.onUpdatePresetDialog({ [key]: next }));

  const children: HTMLElement[] = [
    el('h3', {
      id: 'schema-preset-dialog-title',
      text: t('schema.prespecQuadas3Title'),
    }),
    el('p', { className: 'view__lead', text: t('schema.prespecQuadas3Lead') }),
    textField(
      'schema-prespec-q3-population',
      t('schema.prespecQuadas3Population'),
      dialog.population,
      'population',
    ),
    textField(
      'schema-prespec-q3-index-test',
      t('schema.prespecQuadas3IndexTest'),
      dialog.indexTest,
      'indexTest',
    ),
    textField(
      'schema-prespec-q3-target-condition',
      t('schema.prespecQuadas3TargetCondition'),
      dialog.targetCondition,
      'targetCondition',
    ),
    textField(
      'schema-prespec-q3-intended-use',
      t('schema.prespecQuadas3IntendedUse'),
      dialog.intendedUsePopulation,
      'intendedUsePopulation',
    ),
    textField(
      'schema-prespec-q3-test-role',
      t('schema.prespecQuadas3TestRole'),
      dialog.testRole,
      'testRole',
    ),
    textField(
      'schema-prespec-q3-reference-standard',
      t('schema.prespecQuadas3ReferenceStandard'),
      dialog.referenceStandard,
      'referenceStandard',
    ),
    textField(
      'schema-prespec-q3-analysis-unit',
      t('schema.prespecQuadas3AnalysisUnit'),
      dialog.analysisUnit,
      'analysisUnit',
    ),
  ];

  appendPrespecFooter(children, dialog.error, true, ctx);
  return prespecDialogContainer(children);
}

/**
 * QUIPS の事前設定ダイアログ（issue #103 PR3）。原典に形式的な事前設定フェーズは無いが、
 * item 本文が参照する review 固有の定義（population / PF / outcome / LIST）を全項目任意で
 * 入力できる。スキップ・全項目未入力は従来と同一の行
 */
function renderQuipsPresetDialog(dialog: QuipsPrespecDialogState, ctx: ViewContext): HTMLElement {
  const children: HTMLElement[] = [
    el('h3', {
      id: 'schema-preset-dialog-title',
      text: t('schema.prespecQuipsTitle'),
    }),
    el('p', { className: 'view__lead', text: t('schema.prespecQuipsLead') }),
    prespecTextField(
      'schema-prespec-quips-population',
      t('schema.prespecQuipsPopulation'),
      dialog.population,
      (next) => ctx.schema.onUpdatePresetDialog({ population: next }),
    ),
    prespecTextField(
      'schema-prespec-quips-pf',
      t('schema.prespecQuipsPf'),
      dialog.prognosticFactor,
      (next) => ctx.schema.onUpdatePresetDialog({ prognosticFactor: next }),
    ),
    prespecTextField(
      'schema-prespec-quips-outcome',
      t('schema.prespecQuipsOutcome'),
      dialog.outcome,
      (next) => ctx.schema.onUpdatePresetDialog({ outcome: next }),
    ),
    prespecListField(
      'schema-prespec-quips-key-characteristics',
      t('schema.prespecQuipsKeyCharacteristics'),
      dialog.keyCharacteristics,
      (next) => ctx.schema.onUpdatePresetDialog({ keyCharacteristics: next }),
    ),
    prespecListField(
      'schema-prespec-quips-confounders',
      t('schema.prespecQuipsConfounders'),
      dialog.importantConfounders,
      (next) => ctx.schema.onUpdatePresetDialog({ importantConfounders: next }),
    ),
  ];

  appendPrespecFooter(children, dialog.error, true, ctx);
  return prespecDialogContainer(children);
}

/** プリセット事前設定ダイアログ（issue #103）: kind に応じてツール別レンダラへ振り分ける */
function renderPresetDialog(dialog: PresetDialogState, ctx: ViewContext): HTMLElement {
  switch (dialog.kind) {
    case 'rob2':
    case 'rob2_sq':
      return renderRob2PresetDialog(dialog, ctx);
    case 'robins_i':
    case 'robins_i_sq':
      return renderRobinsIPresetDialog(dialog, ctx);
    case 'quadas3':
      return renderQuadas3PresetDialog(dialog, ctx);
    case 'quips':
      return renderQuipsPresetDialog(dialog, ctx);
  }
}

/** 自由記述を選択肢に変えるための未反映の候補。 */
function renderEnumSuggestion(suggestion: EnumSuggestion, ctx: ViewContext): HTMLElement {
  const children: HTMLElement[] = [
    headingWithHelp('h3', t('schema.enumTitle', { label: suggestion.row.fieldLabel }), 'schema-enum'),
  ];
  const actions: HTMLElement[] = [];
  if (suggestion.loading) {
    children.push(el('p', { text: t('schema.enumLoading'), attributes: { role: 'status' } }));
  } else if (suggestion.values !== null) {
    const values = el('input', { id: 'schema-enum-values', attributes: { type: 'text' } });
    values.value = suggestion.values;
    values.addEventListener('input', () => ctx.schema.onUpdateEnumSuggestion({ values: values.value }));
    const append = el('input', { id: 'schema-enum-instruction', attributes: { type: 'checkbox' } });
    append.checked = suggestion.appendInstruction;
    append.addEventListener('change', () => ctx.schema.onUpdateEnumSuggestion({ appendInstruction: append.checked }));
    const apply = el('button', {
      id: 'schema-enum-apply', className: 'schema__primary', text: t('schema.enumApply'), attributes: { type: 'button' },
    });
    apply.addEventListener('click', () => ctx.schema.onApplyEnumSuggestion());
    children.push(
      el('label', { attributes: { for: values.id }, text: t('schema.enumValues') }), values,
      el('label', {}, [append, t('schema.enumAppendInstruction')]),
    );
    actions.push(apply);
  }
  if (suggestion.error !== null) {
    children.push(el('p', { className: 'schema__error', text: suggestion.error, attributes: { role: 'alert' } }));
  }
  const cancel = el('button', { id: 'schema-enum-cancel', text: t('common.cancel'), attributes: { type: 'button' } });
  cancel.addEventListener('click', () => ctx.schema.onCancelEnumSuggestion());
  actions.push(cancel);
  // 既存のフォームと同じく、ボタンは grid の 1 行に横並びで置く（直接置くと表の幅いっぱいに伸びる）
  children.push(el('div', { className: 'schema__actions' }, actions));
  return el('section', { id: 'schema-enum-suggestion', className: 'schema__redraft-form' }, children);
}

function renderDtaArmWarning(rows: readonly DtaArmFieldInput[], ctx: ViewContext, editable: boolean): HTMLElement[] {
  const matches = checkDtaArmFields(rows);
  if (matches.length === 0) {
    return [];
  }
  const children: HTMLElement[] = [el('p', { text: t('schema.dtaArmWarning') })];
  children.push(el('ul', {}, matches.map(({ index, row, kind }) => {
    const item = el('li', {}, [el('span', { text: `${row.fieldLabel} (${row.fieldName}) ` })]);
    if (editable) {
      const button = el('button', {
        text: t('schema.dtaArmRewrite'),
        attributes: { type: 'button', 'data-dta-arm-row': String(index) },
      });
      button.addEventListener('click', () => {
        const replacement = DTA_ARM_FIELD_REPLACEMENTS[kind];
        ctx.schema.onEditRow(index, {
          fieldLabel: t(replacement.labelKey),
          extractionInstruction: replacement.extractionInstruction,
        });
      });
      item.append(button);
    }
    return item;
  })));
  if (!editable) {
    children.push(el('p', { text: t('schema.dtaArmConfirmed') }));
  }
  return [el('div', {
    id: 'schema-dta-arm-warning',
    className: 'schema__stale-banner',
    attributes: { role: 'status' },
  }, children)];
}

/** 編集中: 表形式エディタ + 検証エラー + プリセット挿入 + 版として確定 */
function renderEditor(
  rows: readonly SchemaEditorRow[],
  schema: SchemaState,
  ctx: ViewContext,
  state: AppState,
): HTMLElement {
  const invalidColumns = new Set(
    schema.editorErrors.map((error) => `${error.index}:${error.column}`),
  );

  const header = el('tr', {}, [
    el('th', { text: '#' }),
    el('th', { text: 'section' }),
    el('th', { text: 'field_name' }),
    el('th', { text: 'field_label' }),
    el('th', { text: 'entity_level' }),
    el('th', { text: 'data_type' }),
    el('th', { text: t('schema.headUnit') }),
    el('th', { text: t('schema.headAllowedValues') }),
    el('th', { text: t('schema.headRequired'), attributes: { title: t('schema.requiredHint') } }),
    el('th', { text: t('schema.headInstruction') }),
    el('th', { text: t('schema.headExample') }),
    el('th', { text: t('schema.headActions') }),
  ]);
  const table = el('table', { id: 'schema-editor-table', className: 'schema__table' }, [
    el('thead', {}, [header]),
    el(
      'tbody',
      {},
      rows.flatMap((row, index) => {
        const rendered = [renderEditorRow(row, index, rows.length, invalidColumns, ctx, state)];
        const suggestion = schema.enumSuggestion;
        if (suggestion?.row === row) {
          rendered.push(el('tr', {}, [
            el('td', { attributes: { colspan: String(header.children.length) } }, [
              renderEnumSuggestion(suggestion, ctx),
            ]),
          ]));
        }
        return rendered;
      }),
    ),
  ]);

  const addRowButton = el('button', {
    id: 'schema-add-row',
    text: t('schema.addRow'),
    attributes: { type: 'button' },
  });
  addRowButton.addEventListener('click', () => ctx.schema.onAddRow());
  const sortBySectionButton = el('button', {
    id: 'schema-sort-by-section',
    text: t('schema.sortBySection'),
    attributes: { type: 'button' },
  });
  sortBySectionButton.disabled = rows.length < 2;
  sortBySectionButton.addEventListener('click', () => ctx.schema.onSortBySection());
  const presetBinary = el('button', {
    id: 'schema-preset-binary',
    text: t('schema.presetBinary'),
    attributes: { type: 'button' },
  });
  presetBinary.addEventListener('click', () => ctx.schema.onInsertPreset('binary'));
  const presetContinuous = el('button', {
    id: 'schema-preset-continuous',
    text: t('schema.presetContinuous'),
    attributes: { type: 'button' },
  });
  presetContinuous.addEventListener('click', () => ctx.schema.onInsertPreset('continuous'));
  const presetRob2 = el('button', {
    id: 'schema-preset-rob2',
    text: t('schema.presetRob2'),
    attributes: { type: 'button' },
  });
  presetRob2.addEventListener('click', () => ctx.schema.onInsertPreset('rob2'));
  const presetRob2Sq = el('button', {
    id: 'schema-preset-rob2-sq',
    text: t('schema.presetRob2Sq'),
    attributes: { type: 'button' },
  });
  presetRob2Sq.addEventListener('click', () => ctx.schema.onInsertPreset('rob2_sq'));
  const presetRobinsI = el('button', {
    id: 'schema-preset-robins-i',
    text: t('schema.presetRobinsI'),
    attributes: { type: 'button' },
  });
  presetRobinsI.addEventListener('click', () => ctx.schema.onInsertPreset('robins_i'));
  const presetRobinsISq = el('button', {
    id: 'schema-preset-robins-i-sq',
    text: t('schema.presetRobinsISq'),
    attributes: { type: 'button' },
  });
  presetRobinsISq.addEventListener('click', () => ctx.schema.onInsertPreset('robins_i_sq'));
  const presetQuadas3 = el('button', {
    id: 'schema-preset-quadas3',
    text: t('schema.presetQuadas3'),
    attributes: { type: 'button' },
  });
  presetQuadas3.addEventListener('click', () => ctx.schema.onInsertPreset('quadas3'));
  const presetQuips = el('button', {
    id: 'schema-preset-quips',
    text: t('schema.presetQuips'),
    attributes: { type: 'button' },
  });
  presetQuips.addEventListener('click', () => ctx.schema.onInsertPreset('quips'));

  const errorItems = schema.editorErrors.map((error) =>
    el('li', {
      text: t('schema.editorError', {
        row: error.index + 1,
        column: errorColumnLabel(error.column),
        message: error.message,
      }),
    }),
  );

  const noteInput = el('input', {
    id: 'schema-note',
    className: 'schema__note-input',
    attributes: {
      type: 'text',
      placeholder: t('schema.notePlaceholder'),
      'aria-label': t('schema.noteAria'),
    },
  }) as HTMLInputElement;
  // 「前の版に戻す」（issue #318）・ファイルからの読み込み（issue #316）でエディタへ入ったときは、
  // 版の履歴で経緯が分かるよう改訂理由を初期入力する（利用者は書き換えられる）
  noteInput.value = schema.editorNoteDefault ?? '';
  const confirmButton = el('button', {
    id: 'schema-confirm',
    className: 'schema__primary schema__confirm',
    text: schema.confirming ? t('schema.confirming') : t('schema.confirm'),
    attributes: { type: 'button', 'data-tour': 'schema-confirm' },
  });
  confirmButton.disabled = schema.confirming || schema.editorErrors.length > 0 || schema.editorOutcomeErrors.length > 0 || schema.outcomeRemoval !== null || schema.pendingOutcomeRemovals !== null;
  confirmButton.addEventListener('click', () => ctx.schema.onConfirm(noteInput.value));
  const cancelButton = el('button', {
    id: 'schema-editor-cancel',
    text: t('common.cancel'),
    attributes: { type: 'button' },
  });
  cancelButton.disabled = schema.confirming;
  cancelButton.addEventListener('click', () => ctx.schema.onCancelEditor());

  const dataTypeHelp = el('div', { id: 'schema-datatype-help', className: 'schema__datatype-help' }, [
    el('span', { className: 'schema__datatype-help-title', text: t('schema.dataTypeHelpTitle') }),
    el(
      'ul',
      { className: 'schema__datatype-help-list' },
      DATA_TYPES.map((type) =>
        el('li', {}, [el('code', { text: type }), ` = ${t(DATA_TYPE_DESCRIPTION_KEYS[type])}`]),
      ),
    ),
  ]);

  const children: HTMLElement[] = [
    el('h3', { text: t('schema.editorTitle', { count: rows.length }) }),
    el('div', { className: 'schema__editor-actions' }, [
      addRowButton,
      sortBySectionButton,
      presetBinary,
      presetContinuous,
      presetRob2,
      presetRob2Sq,
      presetRobinsI,
      presetRobinsISq,
      presetQuadas3,
      presetQuips,
    ]),
  ];
  // RoB プリセット事前設定ダイアログ（issue #103）: プリセットボタン直下に挿す
  if (schema.presetDialog !== null) {
    children.push(renderPresetDialog(schema.presetDialog, ctx));
  }
  children.push(
    dataTypeHelp,
    ...renderDtaArmWarning(rows, ctx, true),
    ...renderConsistencyDuplicates(rows),
    el('p', { className: 'schema__editor-hint schema__sample-note', text: t('schema.requiredHint') }),
    el('div', {
      className: 'schema__table-wrap schema__table-wrap--editor',
      attributes: { 'data-preserve-scroll': 'schema-editor' },
    }, [table]),
  );
  if (rows.some((row) => row.entityLevel === 'outcome_result') || schema.editorOutcomes.length > 0 || schema.editorOutcomeErrors.length > 0) {
    children.push(renderOutcomeEditor(schema, ctx));
  }
  if (errorItems.length > 0) {
    children.push(
      el('ul', { id: 'schema-editor-errors', className: 'schema__editor-errors' }, errorItems),
    );
  }
  children.push(
    el('p', {
      id: 'schema-confirm-error',
      className: 'schema__error',
      text: schema.draftError ?? '',
      attributes: { 'aria-live': 'polite' },
    }),
    el('div', { className: 'schema__actions' }, [noteInput, confirmButton, cancelButton]),
  );
  const pending = schema.pendingOutcomeRemovals;
  if (pending !== null) {
    const details: HTMLElement[] = [];
    if (pending.loading) {
      details.push(el('p', { text: t('schema.outcomeLoading') }));
    } else if (pending.error !== null) {
      details.push(
        el('p', { className: 'schema__error', text: pending.error }),
        outcomeButton(t('schema.outcomeRetry'), () => ctx.schema.onConfirm(noteInput.value)),
      );
    } else {
      details.push(
        el('p', { text: t('schema.outcomeRemovalsLead') }),
        el('ul', {}, pending.items.map((item) => el('li', { text: t('schema.outcomeRemovalItem', item) }))),
        outcomeButton(t('schema.outcomeRemovalsConfirm'), () => ctx.schema.onConfirm(noteInput.value, true)),
      );
    }
    details.push(outcomeButton(t('common.cancel'), () => ctx.schema.onCancelRemoveOutcome()));
    children.push(el('div', { id: 'schema-outcome-removals-confirm', attributes: { role: 'alert' } }, details));
  }
  return el('div', { id: 'schema-editor', className: 'schema__editor' }, children);
}

function renderCurrentFieldRow(field: SchemaField): HTMLElement {
  let typeText: string = field.dataType;
  if (field.consistencyRole && (field.dataType === 'integer' || field.dataType === 'float')) {
    const { role, group } = field.consistencyRole;
    typeText += ' — ' + (group === null
      ? t('schema.consistencyRoleSummary', { role: roleLabel(role) })
      : t('schema.consistencyRoleGroupSummary', { role: roleLabel(role), group: groupLabel(group) }));
  } else if (field.dataType === 'enum' && multiSelectConfigOf(field) !== null) {
    typeText += ` — ${t('schema.multiSelect')}`;
  } else if (field.maxQuotes !== null) {
    typeText += ` — ${t('schema.multiQuoteSummary', { max: field.maxQuotes })}`;
  }
  return el('tr', {}, [
    el('td', { text: String(field.fieldIndex) }),
    el('td', { text: field.section }),
    el('td', { text: field.fieldName }),
    el('td', { text: field.fieldLabel }),
    el('td', { text: field.entityLevel }),
    el('td', { text: typeText }),
    el('td', { text: field.required ? t('schema.requiredYes') : '—' }),
  ]);
}

/**
 * 確定済み: 現行版の読み取り専用サマリ + 版履歴 + 「新しい版を作る」+ 再ドラフト導線。
 * schema / latestProtocolVersion は state から導出できるため引数に取らない
 * （コマンダーレビュー対応: 6 引数中 2 つが state と重複していた）
 */
function renderConfirmed(
  latest: SchemaVersion,
  versions: readonly SchemaVersion[],
  state: AppState,
  ctx: ViewContext,
): HTMLElement {
  const schema = state.schema;
  const latestProtocolVersion = state.protocol.records?.[0]?.version ?? null;
  const fields = schema.currentFields ?? [];

  const children: HTMLElement[] = [];
  children.push(...renderDtaArmWarning(fields, ctx, false));
  const meta = t('schema.currentMeta', {
    version: latest.schemaVersion,
    createdByType: t(CREATED_BY_TYPE_LABEL_KEYS[latest.createdByType]),
    protocolVersion: latest.protocolVersion,
    createdAt: latest.createdAt,
    createdBy: latest.createdBy,
  });
  children.push(
    el('p', { id: 'schema-current-meta', className: 'schema__current-meta', text: meta }),
  );
  // このスキーマ版が古いプロトコルに基づいているときの注意バナー（issue #197 Chunk A）。
  // 最新プロトコル版が未読込（null）のときは判定できないため出さない
  if (latestProtocolVersion !== null && latest.protocolVersion < latestProtocolVersion) {
    children.push(
      el('p', {
        id: 'schema-stale-protocol',
        className: 'schema__stale-banner',
        text: t('schema.staleProtocol', {
          schemaProtocolVersion: latest.protocolVersion,
          latestProtocolVersion,
        }),
        attributes: { role: 'status' },
      }),
    );
  }
  if (latest.note !== null) {
    children.push(el('p', { className: 'schema__current-note', text: t('schema.currentNote', { note: latest.note }) }));
  }

  const header = el('tr', {}, [
    el('th', { text: '#' }),
    el('th', { text: 'section' }),
    el('th', { text: 'field_name' }),
    el('th', { text: 'field_label' }),
    el('th', { text: 'entity_level' }),
    el('th', { text: 'data_type' }),
    el('th', { text: t('schema.headRequired') }),
  ]);
  children.push(
    el('div', { className: 'schema__table-wrap' }, [
      el('table', { id: 'schema-current-table', className: 'schema__table' }, [
        el('thead', {}, [header]),
        el('tbody', {}, fields.map(renderCurrentFieldRow)),
      ]),
    ]),
  );

  if ((schema.currentOutcomes?.length ?? 0) > 0 || fields.some((field) => field.entityLevel === 'outcome_result')) {
    children.push(renderOutcomeSummary(schema, latest.schemaVersion));
  }
  const newVersionButton = el('button', {
    id: 'schema-new-version',
    className: 'schema__primary',
    text: t('schema.newVersion'),
    attributes: { type: 'button' },
  });
  newVersionButton.addEventListener('click', () => ctx.schema.onStartNewVersion());
  children.push(el('div', { className: 'schema__actions' }, [newVersionButton, reloadButton(ctx)]));

  // 再ドラフト導線（issue #197）: 版履歴の手前に置く
  children.push(renderRedraftForm(state, ctx));

  children.push(renderConsultDocSection(versions, latest, state, ctx));
  children.push(renderTransferSection(versions, latest, state, ctx));

  const revertSection = renderRevertSection(versions, state, ctx);
  if (revertSection !== null) {
    children.push(revertSection);
  }

  if (versions.length > 1) {
    const items = versions.map((version) =>
      el('li', {
        text:
          `v${version.schemaVersion}(${t(CREATED_BY_TYPE_LABEL_KEYS[version.createdByType])} / ` +
          `${version.createdAt}${
            version.parentVersion === null
              ? ''
              : t('schema.historyDerived', { parent: version.parentVersion })
          })`,
      }),
    );
    children.push(
      el('div', { className: 'schema__history' }, [
        el('h3', { text: t('schema.historyTitle') }),
        el('ul', { id: 'schema-history', className: 'schema__history-list' }, items),
      ]),
    );
  }

  return el('div', { id: 'schema-confirmed', className: 'schema__confirmed' }, children);
}

/** 差分承認画面: 1 項目の要約（field_label（field_name）/ entity_level / data_type） */
function redraftItemSummary(row: {
  fieldLabel: string;
  fieldName: string;
  entityLevel: EntityLevel;
  dataType: FieldDataType;
}): string {
  return t('schema.redraftItemSummary', {
    fieldLabel: row.fieldLabel,
    fieldName: row.fieldName,
    entityLevel: row.entityLevel,
    dataType: row.dataType,
  });
}

/**
 * 差分承認画面: 変更属性名の表示ラベル（コード用語の列はそのまま、和名列だけ翻訳する。
 * errorColumnLabel と同じ方針）
 */
function redraftAttrLabel(key: RedraftComparedKey): string {
  const keys: Partial<Record<RedraftComparedKey, MessageKey>> = {
    multiSelect: 'schema.multiSelect',
    allowDerivation: 'schema.allowDerivation',
    consistencyRole: 'schema.consistencyRole',
    unit: 'schema.headUnit',
    allowedValues: 'schema.colAllowedValues',
    required: 'schema.headRequired',
    extractionInstruction: 'schema.colExtractionInstruction',
    example: 'schema.headExample',
  };
  const literals: Partial<Record<RedraftComparedKey, string>> = {
    section: 'section',
    fieldLabel: 'field_label',
    entityLevel: 'entity_level',
    dataType: 'data_type',
    maxQuotes: 'max_quotes',
    note: 'note',
  };
  const messageKey = keys[key];
  return messageKey !== undefined ? t(messageKey) : (literals[key] as string);
}

/** note（RoB の事前設定の JSON が入る）の差分表示の上限文字数。超えた分は「…」で省く */
const NOTE_PREVIEW_LENGTH = 80;

function changeValueText(change: RedraftAttributeChange, value: string | null): string {
  if (value === null) {
    return '—';
  }
  return change.key === 'note' && value.length > NOTE_PREVIEW_LENGTH
    ? `${value.slice(0, NOTE_PREVIEW_LENGTH)}…`
    : value;
}

/** 差分承認画面: 変更項目 1 件の属性別差分リスト（属性名: before → after。null は「—」表示） */
function renderRedraftChangeList(changes: readonly RedraftAttributeChange[]): HTMLElement {
  return el(
    'ul',
    { className: 'schema__redraft-changes' },
    changes.map((change) =>
      el('li', {
        text: t('schema.redraftChangeLine', {
          label: redraftAttrLabel(change.key),
          before: changeValueText(change, change.before),
          after: changeValueText(change, change.after),
        }),
      }),
    ),
  );
}

/** 差分承認画面: 追加候補（既定チェック済み。0 件は案内文のみ） */
function renderRedraftAdded(
  items: readonly RedraftAddedItem[],
  selection: Record<string, boolean>,
  ctx: ViewContext,
): HTMLElement {
  if (items.length === 0) {
    return el('p', { id: 'schema-redraft-added', text: t('schema.redraftAddedEmpty') });
  }
  const rows = items.map((item) => {
    const fieldName = item.row.fieldName.trim();
    const checkbox = el('input', {
      className: 'schema__redraft-check',
      attributes: { type: 'checkbox', 'data-kind': 'added', 'data-field-name': fieldName },
    }) as HTMLInputElement;
    checkbox.checked = selection[fieldName] ?? false;
    checkbox.addEventListener('change', () =>
      ctx.schema.onToggleRedraft('added', fieldName, checkbox.checked),
    );
    return el('li', {}, [el('label', {}, [checkbox, redraftItemSummary(item.row)])]);
  });
  return el('ul', { id: 'schema-redraft-added', className: 'schema__redraft-list' }, rows);
}

/** 差分承認画面: 変更候補（既定チェック済み。属性ごとの差分を併記） */
function renderRedraftChanged(
  items: readonly RedraftChangedItem[],
  selection: Record<string, boolean>,
  ctx: ViewContext,
): HTMLElement {
  const rows = items.map((item) => {
    const fieldName = item.current.fieldName.trim();
    const checkbox = el('input', {
      className: 'schema__redraft-check',
      attributes: { type: 'checkbox', 'data-kind': 'changed', 'data-field-name': fieldName },
    }) as HTMLInputElement;
    checkbox.checked = selection[fieldName] ?? false;
    checkbox.addEventListener('change', () =>
      ctx.schema.onToggleRedraft('changed', fieldName, checkbox.checked),
    );
    const heading = el('span', {
      text: t('schema.redraftItemHeading', { fieldLabel: item.current.fieldLabel, fieldName }),
    });
    return el('li', {}, [el('label', {}, [checkbox, heading]), renderRedraftChangeList(item.changes)]);
  });
  return el('ul', { id: 'schema-redraft-changed', className: 'schema__redraft-list' }, rows);
}

/**
 * 差分承認画面: 削除候補（既定は未チェック = 削除しない）。
 * 削除候補が 1 件以上あるときだけ注意書き（#schema-redraft-removed-note）+ 一覧を出す。
 * 0 件のときは renderRedraftAdded と同じ形で「削除候補はありません」の案内文だけを出す
 * （コマンダーレビュー対応: 消すものが無い差分でも赤いエラー表示が出ていた不具合を修正）
 */
function renderRedraftRemoved(
  items: readonly RedraftRemovedItem[],
  selection: Record<string, boolean>,
  ctx: ViewContext,
  noteKey: MessageKey,
): HTMLElement[] {
  if (items.length === 0) {
    return [el('p', { id: 'schema-redraft-removed', text: t('schema.redraftRemovedEmpty') })];
  }
  const note = el('p', {
    id: 'schema-redraft-removed-note',
    className: 'schema__redraft-note',
    text: t(noteKey),
  });
  const rows = items.map((item) => {
    const fieldName = item.current.fieldName.trim();
    const checkbox = el('input', {
      className: 'schema__redraft-check',
      attributes: { type: 'checkbox', 'data-kind': 'removed', 'data-field-name': fieldName },
    }) as HTMLInputElement;
    checkbox.checked = selection[fieldName] ?? false;
    checkbox.addEventListener('change', () =>
      ctx.schema.onToggleRedraft('removed', fieldName, checkbox.checked),
    );
    return el('li', {}, [el('label', {}, [checkbox, redraftItemSummary(item.current)])]);
  });
  const list = el('ul', { id: 'schema-redraft-removed', className: 'schema__redraft-list' }, rows);
  return [note, list];
}

/**
 * 差分承認画面（issue #197）: AI 再ドラフト結果と現行版の差分を提示し、
 * 追加 / 変更 / 削除の承認を経てからエディタへ反映する
 */
function renderRedraftReview(redraft: RedraftReviewState, ctx: ViewContext): HTMLElement {
  const { diff, selection, revert, imported } = redraft;
  const counts = {
    added: diff.added.length,
    changed: diff.changed.length,
    removed: diff.removed.length,
    unchanged: diff.unchanged.length,
  };
  // 「前の版に戻す」（issue #318）の差分は、同じ部品を見出しと説明だけ替えて使う
  const heading =
    imported !== undefined
      ? {
          title: t('schema.importReviewTitle'),
          summary: t('schema.importSummary', counts),
          added: t('schema.importAddedTitle'),
          changed: t('schema.importChangedTitle'),
          removed: t('schema.importRemovedTitle'),
          removedNote: 'schema.importRemovedNote' as MessageKey,
        }
      : revert === undefined
      ? {
          title: t('schema.redraftReviewTitle'),
          summary: t('schema.redraftSummary', { ...counts, protectedCount: diff.protectedFields.length }),
          added: t('schema.redraftAddedTitle'),
          changed: t('schema.redraftChangedTitle'),
          removed: t('schema.redraftRemovedTitle'),
          removedNote: 'schema.redraftRemovedNote' as MessageKey,
        }
      : {
          title: t('schema.revertReviewTitle', { version: revert.sourceVersion }),
          summary: t('schema.revertSummary', counts),
          added: t('schema.revertAddedTitle'),
          changed: t('schema.revertChangedTitle'),
          removed: t('schema.revertRemovedTitle'),
          removedNote: 'schema.revertRemovedNote' as MessageKey,
        };

  const children: HTMLElement[] = [
    el('h3', { text: heading.title }),
    ...(imported === undefined
      ? []
      : [
          el('p', {
            id: 'schema-import-source',
            text: isCsvImportSource(imported)
              ? t('schema.importCsvSource', { fileName: imported.fileName })
              : t('schema.importSource', {
                  projectName: imported.projectName,
                  version: imported.schemaVersion,
                  exportedAt: imported.exportedAt.slice(0, 10),
                }),
          }),
          ...(diff.importOrderChanged === true
            ? [el('p', { id: 'schema-import-order-changed', text: t('schema.importOrderChanged') })]
            : []),
        ]),
    el('p', { id: 'schema-redraft-summary', text: heading.summary }),
    el('h4', { text: heading.added }),
    renderRedraftAdded(diff.added, selection.added, ctx),
    el('h4', { text: heading.changed }),
    renderRedraftChanged(diff.changed, selection.changed, ctx),
    el('h4', { text: heading.removed }),
    ...renderRedraftRemoved(diff.removed, selection.removed, ctx, heading.removedNote),
    el('p', {
      id: 'schema-redraft-unchanged',
      text: t('schema.redraftUnchangedCount', { count: diff.unchanged.length }),
    }),
  ];

  // 保持（RoB テンプレート）: 0 件なら出さない
  if (diff.protectedFields.length > 0) {
    children.push(
      el('p', {
        id: 'schema-redraft-protected',
        text: t('schema.redraftProtectedNote', { count: diff.protectedFields.length }),
      }),
    );
  }

  const applyButton = el('button', {
    id: 'schema-redraft-apply',
    className: 'schema__primary',
    text: t('schema.redraftApply'),
    attributes: { type: 'button' },
  });
  applyButton.addEventListener('click', () => ctx.schema.onApplyRedraft());
  const cancelButton = el('button', {
    id: 'schema-redraft-cancel',
    text: t('schema.redraftCancel'),
    attributes: { type: 'button' },
  });
  cancelButton.addEventListener('click', () => ctx.schema.onCancelRedraft());
  children.push(el('div', { className: 'schema__actions' }, [applyButton, cancelButton]));

  return el('section', { id: 'schema-redraft-review', className: 'schema__redraft-review' }, children);
}

function renderBody(state: AppState, ctx: ViewContext): HTMLElement {
  const { schema } = state;
  if (schema.loadError !== null) {
    return el('div', {}, [
      el('p', {
        id: 'schema-load-error',
        className: 'schema__error',
        text: t('schema.loadError', { reason: schema.loadError }),
      }),
      el('div', { className: 'schema__actions' }, [reloadButton(ctx)]),
    ]);
  }
  if (schema.versions === null || schema.loading) {
    return el('p', { id: 'schema-loading', text: t('schema.loading') });
  }
  if (schema.drafting) {
    return renderDraftProgress(schema);
  }
  // 差分承認画面（issue #197）はエディタと併存しない（redraft はエディタへ反映するまで
  // editorRows を書き換えない。applyRedraft / cancelRedraft のいずれかで redraft は null に戻る）
  if (schema.redraft !== null) {
    return renderRedraftReview(schema.redraft, ctx);
  }
  if (schema.editorRows !== null) {
    return renderEditor(schema.editorRows, schema, ctx, state);
  }
  const latest = schema.versions[0];
  if (latest === undefined) {
    return renderDraftForm(state, ctx);
  }
  return renderConfirmed(latest, schema.versions, state, ctx);
}

export function renderSchemaView(state: AppState, ctx: ViewContext): HTMLElement {
  const children: HTMLElement[] = [
    headingWithHelp('h2', t('app.navSchema'), 'schema'),
    el('p', {
      className: 'view__lead',
      text: t('schema.lead'),
    }),
  ];
  if (state.currentProject === null) {
    children.push(
      el('p', {
        id: 'schema-no-project',
        className: 'view__notice',
        text: t('common.noProject'),
      }),
    );
  } else {
    children.push(renderBody(state, ctx));
    if (state.schema.outcomeMigration) {
      children.push(renderOutcomeMigration(state.schema, ctx));
    }
  }
  return el('section', { className: 'view view--schema' }, children);
}

/** 一覧へのリンクではエディタを開かず、現在表示中の欄へ移動する。 */
export function focusSchemaOutcomes(doc: Document): void {
  const target = doc.getElementById('schema-outcome-migration') ?? doc.getElementById('schema-outcomes') ?? doc.getElementById('schema-outcomes-summary');
  target?.scrollIntoView?.({ block: 'start' });
}

function outcomeButton(text: string, action: () => void, disabled = false): HTMLButtonElement {
  const button = el('button', { text, attributes: { type: 'button' } });
  button.disabled = disabled;
  button.addEventListener('click', action);
  return button;
}

function renderOutcomeEditor(schema: SchemaState, ctx: ViewContext): HTMLElement {
  if (schema.outcomeMigration) {
    return el('section', { id: 'schema-outcomes' }, [migrationLink()]);
  }
  const children: HTMLElement[] = [
    headingWithHelp('h3', t('schema.outcomeTitle'), 'schema-outcomes'),
    el('p', { text: t('schema.outcomeLead') }),
    el('p', { text: t('schema.outcomeTimepointsHint') }),
  ];
  const columns = [
    ['outcomeId', 'id', 'schema.outcomeId'],
    ['outcomeLabel', 'label', 'schema.outcomeLabel'],
    ['description', 'description', 'schema.outcomeDescription'],
    ['typicalTimepoints', 'timepoints', 'schema.outcomeTimepoints'],
  ] as const;
  const body: HTMLElement[] = [];
  schema.editorOutcomes.forEach((row, index) => {
    const removal = schema.outcomeRemoval?.index === index ? schema.outcomeRemoval : null;
    const busy = schema.confirming || schema.outcomeRemoval?.loading === true;
    const cells: HTMLElement[] = columns.map(([key, classSuffix, label]) => {
      const input = el('input', {
        className: `schema__outcome-${classSuffix}`,
        attributes: { type: 'text', 'aria-label': t('schema.outcomeCellAria', { label: t(label), row: index + 1 }) },
      });
      input.value = row[key] ?? '';
      input.readOnly = key === 'outcomeId' && row.idLocked;
      input.disabled = busy;
      input.addEventListener('change', () => ctx.schema.onEditOutcome(index, { [key]: input.value }));
      return el('td', {}, [input]);
    });
    const remove = outcomeButton(t('schema.outcomeRemove'), () => ctx.schema.onRemoveOutcome(index), busy);
    remove.className = 'schema__outcome-remove';
    cells.push(el('td', {}, [
      outcomeButton(t('schema.outcomeUp'), () => ctx.schema.onMoveOutcome(index, index - 1), busy || index === 0),
      outcomeButton(t('schema.outcomeDown'), () => ctx.schema.onMoveOutcome(index, index + 1), busy || index === schema.editorOutcomes.length - 1),
      remove,
    ]));
    body.push(el('tr', {}, cells));
    const details: HTMLElement[] = [];
    if (!row.idLocked && (schema.allOutcomes ?? []).some((old) => old.outcomeId === row.outcomeId.trim())) {
      details.push(el('p', { text: t('schema.outcomeReuse') }));
    }
    details.push(...schema.editorOutcomeErrors.filter((error) => error.index === index).map((error) =>
      el('p', { className: 'schema__error', text: error.message }),
    ));
    if (removal !== null) {
      const confirmChildren: HTMLElement[] = [];
      if (removal.loading) {
        confirmChildren.push(el('p', { text: t('schema.outcomeLoading') }));
      } else if (removal.error !== null) {
        confirmChildren.push(
          el('p', { className: 'schema__error', text: removal.error }),
          outcomeButton(t('schema.outcomeRetry'), () => ctx.schema.onRemoveOutcome(index)),
        );
      } else if (removal.counts !== null) {
        confirmChildren.push(
          el('p', { text: t('schema.outcomeRemoveConfirm', removal.counts) }),
          outcomeButton(t('schema.outcomeRemove'), () => ctx.schema.onConfirmRemoveOutcome()),
        );
      }
      confirmChildren.push(outcomeButton(t('common.cancel'), () => ctx.schema.onCancelRemoveOutcome()));
      details.push(el('div', { className: 'schema__outcome-remove-confirm', attributes: { role: 'alert' } }, confirmChildren));
    }
    if (details.length > 0) {
      body.push(el('tr', {}, [el('td', { attributes: { colspan: '5' } }, details)]));
    }
  });
  children.push(el('div', { className: 'schema__table-wrap' }, [el('table', { className: 'schema__table' }, [
    el('thead', {}, [el('tr', {}, [...columns.map(([, , label]) => el('th', { text: t(label) })), el('th', { text: t('schema.headActions') })])]),
    el('tbody', {}, body),
  ])]));
  children.push(...schema.editorOutcomeErrors.filter((error) => error.index < 0).map((error) => el('p', { className: 'schema__error', text: error.message })));
  const add = outcomeButton(t('schema.outcomeAdd'), () => ctx.schema.onAddOutcome(), schema.confirming);
  add.id = 'schema-outcome-add';
  children.push(add);
  const restorable = restorableOutcomes(schema.allOutcomes ?? [], schema.editorOutcomes.map((row) => row.outcomeId));
  if (restorable.length > 0) {
    const select = el('select', { id: 'schema-outcome-restore', attributes: { 'aria-label': t('schema.outcomeRestoreSelect') } }, restorable.map((row) =>
      el('option', { text: `${row.outcomeId} — ${row.outcomeLabel} (v${row.schemaVersion})`, attributes: { value: row.outcomeId } }),
    ));
    select.disabled = schema.confirming;
    children.push(select, outcomeButton(t('schema.outcomeRestore'), () => ctx.schema.onRestoreOutcome(select.value), schema.confirming));
  }
  const chunked = el('input', {
    id: 'schema-outcomes-chunked',
    attributes: { type: 'checkbox', 'aria-describedby': 'schema-outcomes-chunked-hint' },
  });
  chunked.checked = schema.editorOutcomesPerRequest !== null;
  chunked.disabled = schema.confirming || schema.editorOutcomes.length === 0;
  const label = el('label', { attributes: { for: chunked.id }, text: t('schema.outcomeChunked') });
  chunked.addEventListener('mousedown', (event) => event.preventDefault());
  label.addEventListener('mousedown', (event) => event.preventDefault());
  chunked.addEventListener('change', () => {
    const next = chunked.checked;
    const focused = document.activeElement;
    if (focused instanceof HTMLInputElement && focused.type === 'text' && section.contains(focused)) {
      focused.blur();
    }
    ctx.schema.onSetOutcomesPerRequest(next ? 'auto' : null);
  });
  children.push(
    chunked,
    label,
    el('p', { id: 'schema-outcomes-chunked-hint', text: t('schema.outcomeChunkedHint') }),
  );
  if (schema.editorOutcomes.length === 0) {
    children.push(el('p', { id: 'schema-outcomes-chunked-disabled', text: t('schema.outcomeChunkedDisabled') }));
  }
  const section = el('section', { id: 'schema-outcomes' }, children);
  return section;
}

function renderOutcomeSummary(schema: SchemaState, version: number): HTMLElement {
  const outcomes = schema.currentOutcomes ?? [];
  const children: HTMLElement[] = [headingWithHelp('h3', t('schema.outcomeTitle'), 'schema-outcomes')];
  if (outcomes.length === 0) {
    children.push(el('p', { text: t('schema.outcomeEmpty') }));
    if (schema.outcomeMigration) {
      children.push(migrationLink());
    }
  } else {
    children.push(el('table', { className: 'schema__table' }, [
      el('thead', {}, [el('tr', {}, ['schema.outcomeLabel', 'schema.outcomeId', 'schema.outcomeDescription', 'schema.outcomeTimepoints'].map((key) => el('th', { text: t(key as MessageKey) })))]),
      el('tbody', {}, outcomes.map((row) => el('tr', {}, [row.outcomeLabel, row.outcomeId, row.description ?? '', row.typicalTimepoints ?? ''].map((text) => el('td', { text }))))),
    ]));
    const size = schema.versions?.[0]?.outcomesPerRequest;
    children.push(el('p', {
      id: 'schema-outcomes-chunked-status',
      text: size === 'auto'
        ? t('schema.outcomeChunkedStatusAuto')
        : size == null ? t('schema.outcomeChunkedStatusOff') : t('schema.outcomeChunkedStatusOn', { n: size }),
    }));
    if (schema.currentOutcomesSourceVersion !== version) {
      children.push(el('p', {
        id: 'schema-outcomes-missing', attributes: { role: 'status' },
        text: t('schema.outcomeMissing', { version, source: schema.currentOutcomesSourceVersion! }),
      }));
    }
  }
  return el('section', { id: 'schema-outcomes-summary' }, children);
}

function migrationLink(): HTMLElement {
  const link = el('a', { text: t('schema.migrationLink'), attributes: { href: '#/schema?outcomes' } });
  link.addEventListener('click', () => document.getElementById('schema-outcome-migration')?.scrollIntoView());
  return link;
}

function renderOutcomeMigration(schema: SchemaState, ctx: ViewContext): HTMLElement {
  const migration = schema.outcomeMigration!;
  const children: HTMLElement[] = [headingWithHelp('h3', t('schema.migrationTitle'), 'schema-outcome-migration')];
  let outcomeIndex = 0;
  for (const row of migration.rows) {
    const selected = el('input', { attributes: { type: 'checkbox', 'aria-label': row.id } });
    selected.checked = row.selected;
    selected.disabled = schema.confirming;
    selected.addEventListener('change', () => ctx.schema.onEditOutcomeMigration?.(row.id, { selected: selected.checked }));
    const label = el('input', { attributes: { type: 'text', 'aria-label': `${t('schema.outcomeLabel')} ${row.id}` } });
    label.value = row.label;
    label.disabled = schema.confirming;
    label.addEventListener('change', () => ctx.schema.onEditOutcomeMigration?.(row.id, { label: label.value }));
    const target = el('select', { attributes: { 'aria-label': `${t('schema.migrationTarget')} ${row.id}` } }, [
      el('option', { text: t('schema.migrationNone'), attributes: { value: '' } }),
      ...migration.rows.filter((other) => other.id !== row.id && other.selected && other.target === null).map((other) =>
        el('option', { text: other.newId ?? other.id, attributes: { value: other.id } })),
    ]);
    target.value = row.target ?? '';
    target.disabled = schema.confirming || migration.rows.some((other) => other.target === row.id);
    target.addEventListener('change', () => ctx.schema.onEditOutcomeMigration?.(row.id, { target: target.value || null }));
    const line = el('div', {}, [selected, el('span', { text: row.id }), label,
      el('span', { text: t('schema.migrationStudies', { n: row.studies }) }),
      el('span', { text: t('schema.migrationJudged', { n: row.judgedCells }) }), target]);
    if (row.selected && row.target === null && row.newId !== null) {
      const input = el('input', { attributes: { type: 'text', 'aria-label': `${t('schema.migrationNewId')} ${row.id}` } });
      input.value = row.newId;
      input.disabled = schema.confirming;
      input.addEventListener('change', () => ctx.schema.onEditOutcomeMigration?.(row.id, { newId: input.value }));
      line.append(input, el('p', { text: t('schema.migrationNewIdHint') }));
    }
    children.push(line);
    if (row.selected && row.target === null) {
      children.push(...schema.editorOutcomeErrors.filter((error) => error.index === outcomeIndex)
        .map((error) => el('p', { className: 'schema__error', text: error.message })));
      outcomeIndex += 1;
    }
  }
  const { collisionCount } = applyOutcomeAliases(migration, migrationContext(migration.rows));
  children.push(el('p', { attributes: { role: 'status' }, text: t('schema.migrationCollision', { n: collisionCount }) }));
  if (migration.confirmingExclusions) {
    const excluded = migration.rows.filter((row) => !row.selected && row.target === null);
    const cells = excluded.reduce((sum, row) => sum + row.judgedCells, 0);
    const studies = [...new Set(migration.decisions.map((row) => row.studyId))].filter((id) => excluded.some((row) =>
      countJudgedCellsForOutcome(migration.decisions.filter((decision) => decision.studyId === id), row.id).cells > 0)).length;
    children.push(el('p', { attributes: { role: 'alert' }, text: t('schema.migrationExcluded', { n: cells, m: studies }) }));
  }
  children.push(...schema.editorOutcomeErrors.filter((error) => error.index < 0).map((error) => el('p', { className: 'schema__error', text: error.message })));
  const confirm = outcomeButton(t('schema.migrationConfirm'), () => {
    const focused = document.activeElement;
    if (focused instanceof HTMLInputElement && card.contains(focused)) {
      focused.blur();
    }
    ctx.schema.onConfirmOutcomeMigration?.(migration.confirmingExclusions);
  }, schema.confirming);
  confirm.addEventListener('mousedown', (event) => event.preventDefault());
  children.push(confirm);
  const card = el('section', { id: 'schema-outcome-migration' }, children);
  return card;
}
