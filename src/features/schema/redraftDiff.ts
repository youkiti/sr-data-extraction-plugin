// S5「AI 再ドラフト」の差分ロジック（issue #197 Chunk A + レビュー反映 Chunk B）。
// プロトコル改訂後に AI へ表デザインを再ドラフトさせた結果（SchemaEditorRow[]）と、
// 現行スキーマ版（SchemaField[]）を突き合わせて差分を作る純粋関数群。
// DOM・store・ネットワークには一切依存しない（差分画面の描画・サービス配線は Chunk B）
import { formatConsistencyRole } from '../../domain/consistencyRole';
import { multiSelectConfigOf, splitPipeList } from '../../domain/multiSelect';
import type { MultiSelectConfig } from '../../domain/schemaField';
import type { SchemaField } from '../../domain/schemaField';
import type { SchemaEditorRow } from './types';

/**
 * 差分計算で比較する属性（fieldId / fieldName / aiGenerated は比較しない）。
 * note は「前の版に戻す」（issue #318）だけが比較する（note の RoB の事前設定などは AI が提案しない）
 */
export type RedraftComparedKey =
  | 'note'
  | 'section'
  | 'fieldLabel'
  | 'entityLevel'
  | 'dataType'
  | 'unit'
  | 'allowedValues'
  | 'required'
  | 'extractionInstruction'
  | 'multiSelect'
  | 'maxQuotes'
  | 'allowDerivation'
  | 'consistencyRole'
  | 'example';

/** 比較する順序（差分表示の列順に対応させる） */
const COMPARED_KEYS: readonly RedraftComparedKey[] = [
  'section',
  'fieldLabel',
  'entityLevel',
  'dataType',
  'unit',
  'allowedValues',
  'required',
  'extractionInstruction',
  'maxQuotes',
  'allowDerivation',
  'consistencyRole',
  'multiSelect',
  'example',
];

export interface RedraftAttributeChange {
  key: RedraftComparedKey;
  before: string | null;
  after: string | null;
}

export interface RedraftAddedItem {
  /** AI が提案した新規行（fieldId は null のまま） */
  row: SchemaEditorRow;
}
export interface RedraftChangedItem {
  /** 現行版の項目（fieldId を持つ） */
  current: SchemaField;
  /** AI 提案行（fieldId は null） */
  proposed: SchemaEditorRow;
  changes: RedraftAttributeChange[];
}
export interface RedraftRemovedItem {
  current: SchemaField;
}

/**
 * current 側 1 項目の分類結果（issue #197 レビュー反映）。
 * applyRedraftDiff はこの判別可能ユニオンを走査するだけで出力行を組み立てられるため、
 * field_name をキーにした Map の再構築・型アサーション・重複 field_name での取りこぼしが
 * まとめて解消される（旧 currentFieldOrder + 4 Map 方式の問題点）。
 * buildRedraftDiff / applyRedraftDiff のペアでのみ意味を持つ内部契約であり、
 * 差分画面の描画（Chunk B の schemaView.ts）は added / changed / removed / unchanged /
 * protectedFields を直接使い、このフィールドは参照しない想定
 */
export type RedraftEntry =
  | { kind: 'protected'; field: SchemaField }
  | { kind: 'unchanged'; field: SchemaField }
  | { kind: 'changed'; item: RedraftChangedItem }
  | { kind: 'removed'; item: RedraftRemovedItem };

export interface RedraftDiff {
  added: RedraftAddedItem[];
  changed: RedraftChangedItem[];
  removed: RedraftRemovedItem[];
  /** field_name 一致かつ全属性同一 */
  unchanged: SchemaField[];
  /** AI の提案対象外のため差分に出さず常時保持する行（RoB テンプレート由来） */
  protectedFields: SchemaField[];
  /**
   * 内部フィールド: applyRedraftDiff が「現行版の並び順を維持」するために使う、
   * current 配列を元の並び順のまま分類したエントリ列（protectedFields も含む全件）。
   * buildRedraftDiff / applyRedraftDiff のペアでのみ意味を持つ内部契約
   */
  readonly currentEntries: readonly RedraftEntry[];
  /**
   * ファイルからの読み込み（issue #316 / #469）だけが持つ: ファイルの項目の順（field_name を trim したもの）。
   * applyImportDiff はこの順に並べる。無ければ従来どおり最新版の並び順を保つ
   */
  readonly importOrder?: readonly string[];
  /** ファイルからの読み込みだけが持つ: 反映すると最新版から並び順が変わるか（差分承認画面の注記に使う） */
  readonly importOrderChanged?: boolean;
}

/** 比較対象の属性をエディタ表示用の文字列へ変換する（boolean は 'true'/'false'、null はそのまま） */
type ComparableSource = Pick<
  SchemaField,
  | 'note'
  | 'section'
  | 'fieldLabel'
  | 'entityLevel'
  | 'dataType'
  | 'unit'
  | 'allowedValues'
  | 'required'
  | 'extractionInstruction'
  | 'multiSelect'
  | 'maxQuotes'
  | 'allowDerivation'
  | 'consistencyRole'
  | 'example'
>;

function stringifyAttr(key: RedraftComparedKey, source: ComparableSource): string | null {
  switch (key) {
    case 'note':
      return source.note;
    case 'section':
      // saveSchemaVersion.ts は保存時に section を trim する。current 側（＝保存済みの現行版）は
      // 既に trim 済みだが、AI 提案（proposed）は trim 前のままここに渡ってくるため、
      // trim せずに比較すると前後の空白の差だけで「変更あり」に化けてしまう。
      // 比較は「保存後の値どうし」を突き合わせる規約として、ここで trim してから行う
      return source.section.trim();
    case 'fieldLabel':
      // section と同じ理由（saveSchemaVersion.ts が fieldLabel も trim して保存する）
      return source.fieldLabel.trim();
    case 'entityLevel':
      return source.entityLevel;
    case 'dataType':
      return source.dataType;
    case 'unit':
      return source.unit;
    case 'allowedValues':
      // saveSchemaVersion.ts は enum 以外の allowedValues を保存時に破棄する
      // （`row.dataType === 'enum' ? row.allowedValues : null`）。比較もこの規約に合わせないと、
      // 「AI 提案が非 enum なのに allowed_values を返した」だけで実際には保存後は消える値の
      // 差分が「変更あり」に化けてしまう
      return source.dataType === 'enum' ? source.allowedValues : null;
    case 'required':
      return source.required ? 'true' : 'false';
    case 'extractionInstruction':
      // section / fieldLabel と同じ理由（saveSchemaVersion.ts が trim して保存する）
      return source.extractionInstruction.trim();
    case 'multiSelect': {
      const config = multiSelectConfigOf(source);
      return source.dataType === 'enum' && config !== null
        ? `exclusive_values=${config.exclusiveValues.join('|')}; free_text_values=${config.freeTextValues.join('|')}` : '';
    }
    case 'maxQuotes':
      return source.maxQuotes === null ? null : String(source.maxQuotes);
    case 'consistencyRole':
      return formatConsistencyRole(source.consistencyRole);
    case 'allowDerivation':
      return String(source.allowDerivation === true);
    case 'example':
      return source.example;
  }
}

/**
 * current 側の項目が「保護行」か判定する。RoB テンプレート由来の項目は
 * draft-schema skill の system prompt が "Do not include risk-of-bias domains." と
 * 明示しており AI は絶対に提案しないため、差分（added/changed/removed）の対象から
 * 除外し常に維持する。除外しないとプリセット行が数十件まるごと
 * 「削除候補」として並んでしまい、承認 UI が使い物にならなくなる
 */
function isProtectedField(field: SchemaField): boolean {
  return field.entityLevel === 'rob_domain' || field.section.trim().startsWith('risk_of_bias');
}

function computeChanges(
  current: ComparableSource,
  proposed: ComparableSource,
  keys: readonly RedraftComparedKey[] = COMPARED_KEYS,
): RedraftAttributeChange[] {
  const changes: RedraftAttributeChange[] = [];
  for (const key of keys) {
    const before = stringifyAttr(key, current);
    const after = stringifyAttr(key, proposed);
    if (before !== after) {
      changes.push({ key, before, after });
    }
  }
  return changes;
}

/**
 * AI 再ドラフト結果（drafted）と現行スキーマ版（current）を突き合わせて差分を作る。
 * 突き合わせキーは field_name（前後の空白を trim。大文字小文字は区別する = snake_case
 * 強制済みのため）。current に同名 field が複数あっても（SchemaFields タブの直読みなので
 * 理論上ありうる）取りこぼさない — 各 current 項目を 1 件ずつ独立に分類し、drafted 側の
 * 対応行は先着 1 件にしか消費させない（2 件目以降は removed 扱いになる）
 */
export function buildRedraftDiff(
  current: readonly SchemaField[],
  drafted: readonly SchemaEditorRow[],
): RedraftDiff {
  const protectedNames = new Set<string>();
  for (const field of current) {
    if (isProtectedField(field)) {
      protectedNames.add(field.fieldName.trim());
    }
  }

  // drafted 内の重複 field_name は先頭の 1 件を採用する（parseDraftSchemaResponse 側で
  // 重複が残りうるための防御）。保護行と同名の AI 提案はここで捨てる（重複ではなく除外）
  const draftedByName = new Map<string, SchemaEditorRow>();
  const seenDraftedNames = new Set<string>();
  for (const row of drafted) {
    const name = row.fieldName.trim();
    if (seenDraftedNames.has(name)) {
      continue;
    }
    seenDraftedNames.add(name);
    if (protectedNames.has(name)) {
      continue;
    }
    draftedByName.set(name, row);
  }

  const protectedFields: SchemaField[] = [];
  const changed: RedraftChangedItem[] = [];
  const removed: RedraftRemovedItem[] = [];
  const unchanged: SchemaField[] = [];
  const currentEntries: RedraftEntry[] = [];

  for (const field of current) {
    if (isProtectedField(field)) {
      protectedFields.push(field);
      currentEntries.push({ kind: 'protected', field });
      continue;
    }
    const name = field.fieldName.trim();
    const proposed = draftedByName.get(name);
    if (proposed === undefined) {
      const item: RedraftRemovedItem = { current: field };
      removed.push(item);
      currentEntries.push({ kind: 'removed', item });
      continue;
    }
    // 現行版とマッチした AI 提案は「added」候補から除く（added に残るのは未消費分のみ）。
    // 同名の current が複数ある場合、2 件目以降はこの delete 済みのため必ず removed になる
    draftedByName.delete(name);
    const maxQuotes = proposed.dataType === 'text' ? field.maxQuotes : null;
    const allowed = splitPipeList(proposed.allowedValues);
    const config = multiSelectConfigOf(field);
    const multiSelect = proposed.dataType === 'enum' && config !== null ? {
      exclusiveValues: config.exclusiveValues.filter((value) => allowed.includes(value)),
      freeTextValues: config.freeTextValues.filter((value) => allowed.includes(value)),
    } : null;
    const patch = {
      consistencyRole: field.consistencyRole ?? null,
      allowDerivation: field.allowDerivation === true,
      maxQuotes,
      multiSelect: multiSelect !== null,
      exclusiveValues: multiSelect?.exclusiveValues.join('|') || null,
      freeTextValues: multiSelect?.freeTextValues.join('|') || null,
    };
    const inherited = formatConsistencyRole(proposed.consistencyRole) === formatConsistencyRole(patch.consistencyRole)
      && proposed.allowDerivation === patch.allowDerivation && proposed.maxQuotes === patch.maxQuotes && proposed.multiSelect === patch.multiSelect
      && proposed.exclusiveValues === patch.exclusiveValues && proposed.freeTextValues === patch.freeTextValues
      ? proposed : { ...proposed, ...patch };
    const rowChanges = computeChanges(field, { ...inherited, multiSelect });
    if (rowChanges.length > 0) {
      const item: RedraftChangedItem = { current: field, proposed: inherited, changes: rowChanges };
      changed.push(item);
      currentEntries.push({ kind: 'changed', item });
    } else {
      unchanged.push(field);
      currentEntries.push({ kind: 'unchanged', field });
    }
  }

  // 残った draftedByName は current に無い新規提案（drafted の出現順を維持する Map の性質を利用）
  const added: RedraftAddedItem[] = Array.from(draftedByName.values()).map((row) => ({ row }));

  return { added, changed, removed, unchanged, protectedFields, currentEntries };
}

/** 差分画面のチェック状態。キーは added=field_name / changed=field_name / removed=field_name */
export interface RedraftSelection {
  added: Record<string, boolean>;
  changed: Record<string, boolean>;
  removed: Record<string, boolean>;
}

/**
 * 既定の選択状態。added / changed は AI 提案を採用（true）、
 * removed は削除しない（false）— 既存項目がユーザーの明示的承認なしに消えないことが
 * issue #197 の受け入れ条件のため
 */
export function defaultRedraftSelection(diff: RedraftDiff): RedraftSelection {
  const added: Record<string, boolean> = {};
  for (const item of diff.added) {
    added[item.row.fieldName.trim()] = true;
  }
  const changed: Record<string, boolean> = {};
  for (const item of diff.changed) {
    changed[item.current.fieldName.trim()] = true;
  }
  const removed: Record<string, boolean> = {};
  for (const item of diff.removed) {
    removed[item.current.fieldName.trim()] = false;
  }
  return { added, changed, removed };
}

export function schemaFieldToEditorRow(field: SchemaField): SchemaEditorRow {
  return {
    fieldId: field.fieldId,
    section: field.section,
    fieldName: field.fieldName,
    fieldLabel: field.fieldLabel,
    entityLevel: field.entityLevel,
    dataType: field.dataType,
    unit: field.unit,
    allowedValues: field.allowedValues,
    required: field.required,
    extractionInstruction: field.extractionInstruction,
    example: field.example,
    aiGenerated: field.aiGenerated,
    note: field.note,
    maxQuotes: field.maxQuotes,
    consistencyRole: field.consistencyRole ?? null,
    allowDerivation: field.allowDerivation === true,
    multiSelect: multiSelectConfigOf(field) !== null,
    exclusiveValues: multiSelectConfigOf(field)?.exclusiveValues.join('|') || null,
    freeTextValues: multiSelectConfigOf(field)?.freeTextValues.join('|') || null,
  };
}

/**
 * 選択状態に基づき差分を適用し、エディタ行の配列を返す。
 * - 現行版の並び順を維持する（currentEntries を先頭から走査し、added は末尾へ追記）
 * - field_id の継承がこの機能の肝（requirements.md §3.2）: field_name 一致で
 *   必ず既存 fieldId を引き継ぐ
 */
export function applyRedraftDiff(diff: RedraftDiff, selection: RedraftSelection): SchemaEditorRow[] {
  const rows: SchemaEditorRow[] = [];
  for (const entry of diff.currentEntries) {
    switch (entry.kind) {
      case 'protected':
      case 'unchanged':
        rows.push(schemaFieldToEditorRow(entry.field));
        break;
      case 'changed': {
        const name = entry.item.current.fieldName.trim();
        const approved = selection.changed[name] ?? false;
        rows.push(
          approved
            ? {
                ...entry.item.proposed,
                fieldId: entry.item.current.fieldId,
                note: entry.item.current.note,
                aiGenerated: true,
              }
            : schemaFieldToEditorRow(entry.item.current),
        );
        break;
      }
      case 'removed': {
        const name = entry.item.current.fieldName.trim();
        const approvedRemoval = selection.removed[name] ?? false;
        if (!approvedRemoval) {
          rows.push(schemaFieldToEditorRow(entry.item.current));
        }
        break;
      }
    }
  }

  for (const item of diff.added) {
    const name = item.row.fieldName.trim();
    if (selection.added[name] ?? false) {
      rows.push({ ...item.row });
    }
  }

  return rows;
}

function sortedEntries(record: Record<string, boolean>): string {
  return Object.keys(record)
    .sort()
    .map((key) => `${key}:${String(record[key])}`)
    .join('|');
}

/**
 * selection が defaultRedraftSelection(diff) と完全一致するかを判定する。
 * Chunk B が created_by_type を ai_draft（pristine）/ user_edit（既定から 1 つでも
 * 変更）に振り分けるために使う
 */
export function isRedraftSelectionPristine(diff: RedraftDiff, selection: RedraftSelection): boolean {
  const defaults = defaultRedraftSelection(diff);
  return (
    sortedEntries(selection.added) === sortedEntries(defaults.added) &&
    sortedEntries(selection.changed) === sortedEntries(defaults.changed) &&
    sortedEntries(selection.removed) === sortedEntries(defaults.removed)
  );
}

/**
 * 「前の版に戻す」（issue #318）で比較する属性。note（事前設定）の違いも差分に出す。
 * field_name は比較しない（戻さない）: StudyData は項目名の列に値を持ち、書き出しも項目名で
 * 値を引くため、名前を旧名へ戻すと旧名の列に残った古い値が警告なく出てしまう。
 * 共通する項目は最新版の field_name のまま、ほかの設定だけを戻し元に合わせる
 */
const REVERT_COMPARED_KEYS: readonly RedraftComparedKey[] = [...COMPARED_KEYS, 'note'];

/** 戻し元の項目の設定を、最新版の field_name のままエディタ行にする（共通する項目用） */
function revertedRow(source: SchemaField, current: SchemaField): SchemaEditorRow {
  return { ...schemaFieldToEditorRow(source), fieldName: current.fieldName };
}

/** 「前の版に戻す」の戻し元（差分承認画面の状態に持たせ、反映時の並び順に使う） */
export interface RevertSource {
  sourceVersion: number;
  sourceFields: readonly SchemaField[];
}

/**
 * 戻し元の版（source）と最新版（current）の差分を作る（issue #318）。
 * 突き合わせキーは field_id（版をまたいで同じ項目を追跡する ID。requirements.md §3.2）。
 * - current にも source にもある項目: 属性が違えば changed、同じなら unchanged
 * - current にだけある項目（後の版で足した項目）: removed
 * - source にだけある項目（後の版で消した項目）: added（field_id は戻し元のまま）
 * RoB テンプレート由来の項目も通常の項目として扱う（戻すときは RoB の行も戻し元に合わせる）
 */
export function buildRevertDiff(
  current: readonly SchemaField[],
  source: readonly SchemaField[],
): RedraftDiff {
  const sourceById = new Map(source.map((field) => [field.fieldId, field]));
  const currentIds = new Set(current.map((field) => field.fieldId));
  const changed: RedraftChangedItem[] = [];
  const removed: RedraftRemovedItem[] = [];
  const unchanged: SchemaField[] = [];
  const currentEntries: RedraftEntry[] = [];
  for (const field of current) {
    const sourceField = sourceById.get(field.fieldId);
    if (sourceField === undefined) {
      const item: RedraftRemovedItem = { current: field };
      removed.push(item);
      currentEntries.push({ kind: 'removed', item });
      continue;
    }
    const changes = computeChanges(field, sourceField, REVERT_COMPARED_KEYS);
    if (changes.length > 0) {
      const item: RedraftChangedItem = { current: field, proposed: revertedRow(sourceField, field), changes };
      changed.push(item);
      currentEntries.push({ kind: 'changed', item });
    } else {
      unchanged.push(field);
      currentEntries.push({ kind: 'unchanged', field });
    }
  }
  const added: RedraftAddedItem[] = source
    .filter((field) => !currentIds.has(field.fieldId))
    .map((field) => ({ row: schemaFieldToEditorRow(field) }));
  return { added, changed, removed, unchanged, protectedFields: [], currentEntries };
}

/**
 * 「前の版に戻す」の既定の選択。戻すことが目的なので、追加・変更・削除をすべて採用する
 * （AI 再ドラフトと違い、削除候補も既定で削除する。issue #318 の決定事項）
 */
export function defaultRevertSelection(diff: RedraftDiff): RedraftSelection {
  const all = (names: readonly string[]): Record<string, boolean> =>
    Object.fromEntries(names.map((name) => [name.trim(), true]));
  return {
    added: all(diff.added.map((item) => item.row.fieldName)),
    changed: all(diff.changed.map((item) => item.current.fieldName)),
    removed: all(diff.removed.map((item) => item.current.fieldName)),
  };
}

/**
 * 「前の版に戻す」の選択を適用してエディタ行を返す（issue #318）。
 * - 並び順は戻し元の版に合わせる。採用しなかった変更は最新版の値のまま同じ位置に置く
 * - 共通する項目の field_name は最新版のまま（REVERT_COMPARED_KEYS のコメント参照）
 * - 削除しなかった項目（後の版で足した項目）は末尾に最新版の値で残す
 * - field_id・note・ai_generated は採用した側の値をそのまま使う（note には RoB の事前設定が入る）
 */
export function applyRevertDiff(
  diff: RedraftDiff,
  selection: RedraftSelection,
  source: readonly SchemaField[],
): SchemaEditorRow[] {
  const changedById = new Map(diff.changed.map((item) => [item.current.fieldId, item]));
  const unchangedById = new Map(diff.unchanged.map((field) => [field.fieldId, field]));
  const rows: SchemaEditorRow[] = [];
  for (const field of source) {
    const changedItem = changedById.get(field.fieldId);
    const unchangedCurrent = unchangedById.get(field.fieldId);
    if (changedItem !== undefined) {
      const approved = selection.changed[changedItem.current.fieldName.trim()] ?? false;
      rows.push(approved ? changedItem.proposed : schemaFieldToEditorRow(changedItem.current));
    } else if (unchangedCurrent !== undefined) {
      rows.push(revertedRow(field, unchangedCurrent));
    } else if (selection.added[field.fieldName.trim()] ?? false) {
      // 戻し元にだけある項目（後の版で消した項目）。名前も ID も戻し元のまま
      rows.push(schemaFieldToEditorRow(field));
    }
  }
  for (const item of diff.removed) {
    if (!(selection.removed[item.current.fieldName.trim()] ?? false)) {
      rows.push(schemaFieldToEditorRow(item.current));
    }
  }
  return rows;
}

/** エディタ行の複数選択の設定を SchemaField と同じ形にする（比較用） */
function rowMultiSelect(row: SchemaEditorRow): MultiSelectConfig | null {
  return row.dataType === 'enum' && row.multiSelect
    ? { exclusiveValues: splitPipeList(row.exclusiveValues), freeTextValues: splitPipeList(row.freeTextValues) }
    : null;
}

/**
 * ファイルから読み込んだスキーマ（imported）と最新版（current）の差分を作る（issue #316）。
 * 突き合わせは field_name（ファイルの field_id は使わない。AI 再ドラフトと同じ規則）。
 * - 同名の項目: note（事前設定）も含めて比べ、違えば changed（採用すると最新版の field_id を引き継ぐ）
 * - 最新版にだけある項目: removed（既定は残す）
 * - ファイルにだけある項目: added（確定時に新しい field_id が振られる）
 * RoB テンプレート由来の項目も通常の項目として比べる（ファイルの RoB 設定を持ち込めるようにする）
 */
export function buildImportDiff(
  current: readonly SchemaField[],
  imported: readonly SchemaEditorRow[],
): RedraftDiff {
  const importedByName = new Map<string, SchemaEditorRow>();
  for (const row of imported) {
    const name = row.fieldName.trim();
    if (!importedByName.has(name)) {
      importedByName.set(name, row);
    }
  }
  const changed: RedraftChangedItem[] = [];
  const removed: RedraftRemovedItem[] = [];
  const unchanged: SchemaField[] = [];
  const currentEntries: RedraftEntry[] = [];
  for (const field of current) {
    const name = field.fieldName.trim();
    const importedRow = importedByName.get(name);
    const row = importedRow === undefined ? undefined : {
      ...importedRow,
      consistencyRole: importedRow.consistencyRole === undefined ? field.consistencyRole ?? null : importedRow.consistencyRole,
      allowDerivation: importedRow.allowDerivation ?? field.allowDerivation ?? false,
    };
    if (row === undefined) {
      const item: RedraftRemovedItem = { current: field };
      removed.push(item);
      currentEntries.push({ kind: 'removed', item });
      continue;
    }
    importedByName.delete(name);
    const changes = computeChanges(field, { ...row, multiSelect: rowMultiSelect(row) }, REVERT_COMPARED_KEYS);
    if (changes.length > 0) {
      const item: RedraftChangedItem = { current: field, proposed: { ...row, fieldId: field.fieldId }, changes };
      changed.push(item);
      currentEntries.push({ kind: 'changed', item });
    } else {
      unchanged.push(field);
      currentEntries.push({ kind: 'unchanged', field });
    }
  }
  const addedNames = new Set(importedByName.keys());
  const added: RedraftAddedItem[] = Array.from(importedByName.values()).map((row) => ({
    row: { ...row, fieldId: null, allowDerivation: row.allowDerivation ?? false, consistencyRole: row.consistencyRole ?? null },
  }));
  const importOrder = Array.from(new Set(imported.map((row) => row.fieldName.trim())));
  return {
    added,
    changed,
    removed,
    unchanged,
    protectedFields: [],
    currentEntries,
    importOrder,
    importOrderChanged: isImportOrderChanged(current, importOrder, addedNames),
  };
}

/**
 * 読み込みを反映すると並び順が変わるか。両方にある項目の相対順が違う、または
 * ファイルにだけある項目が両方にある項目より前に来る（＝末尾への追加では済まない）とき true
 */
function isImportOrderChanged(
  current: readonly SchemaField[],
  importOrder: readonly string[],
  addedNames: ReadonlySet<string>,
): boolean {
  const inFile = new Set(importOrder);
  const currentCommon = current.map((field) => field.fieldName.trim()).filter((name) => inFile.has(name));
  const fileCommon = importOrder.filter((name) => !addedNames.has(name));
  if (currentCommon.some((name, index) => fileCommon[index] !== name)) {
    return true;
  }
  // 末尾に付く追加分を除いても、まだファイルにだけある項目が残っていれば途中に挟まっている
  const withoutTrailingAdded = [...importOrder];
  while (withoutTrailingAdded.length > 0 && addedNames.has(withoutTrailingAdded[withoutTrailingAdded.length - 1] as string)) {
    withoutTrailingAdded.pop();
  }
  return withoutTrailingAdded.some((name) => addedNames.has(name));
}

/**
 * 読み込みの選択を適用してエディタ行を返す（issue #316 / #469）。
 * - 並び順はファイルの項目の順（diff.importOrder）に合わせる。削除を採用しなかった項目（ファイルに無いが
 *   残す項目）は、最新版で直前にあったファイルにもある項目の後ろに置く（前に何も無ければ先頭）
 * - 採用した変更はファイルの設定（note を含む）で最新版の field_id を引き継ぐ
 */
export function applyImportDiff(diff: RedraftDiff, selection: RedraftSelection): SchemaEditorRow[] {
  const inCurrentOrder = applyImportDiffInCurrentOrder(diff, selection);
  if (diff.importOrder === undefined) {
    return inCurrentOrder;
  }
  // 最新版の順の行を、ファイルにある項目（両方にある項目・採用した追加）と、その後ろに付く残す項目へ分ける
  const fileNames = new Set(diff.importOrder);
  const byName = new Map<string, SchemaEditorRow>();
  const trailing = new Map<string, SchemaEditorRow[]>();
  let anchor = '';
  for (const row of inCurrentOrder) {
    const name = row.fieldName.trim();
    if (fileNames.has(name)) {
      byName.set(name, row);
      if (row.fieldId !== null) {
        anchor = name;
      }
      continue;
    }
    trailing.set(anchor, [...(trailing.get(anchor) ?? []), row]);
  }
  const rows: SchemaEditorRow[] = [...(trailing.get('') ?? [])];
  for (const name of diff.importOrder) {
    const row = byName.get(name);
    if (row !== undefined) {
      rows.push(row, ...(trailing.get(name) ?? []));
    }
  }
  return rows;
}

/** 読み込みの選択を適用し、最新版の並び順のまま（追加分は末尾）の行を返す（#316 の当初の挙動） */
function applyImportDiffInCurrentOrder(diff: RedraftDiff, selection: RedraftSelection): SchemaEditorRow[] {
  const rows: SchemaEditorRow[] = [];
  for (const entry of diff.currentEntries) {
    if (entry.kind === 'changed') {
      const approved = selection.changed[entry.item.current.fieldName.trim()] ?? false;
      rows.push(approved ? { ...entry.item.proposed } : schemaFieldToEditorRow(entry.item.current));
    } else if (entry.kind === 'removed') {
      if (!(selection.removed[entry.item.current.fieldName.trim()] ?? false)) {
        rows.push(schemaFieldToEditorRow(entry.item.current));
      }
    } else {
      // buildImportDiff は protected を作らないため、ここに来るのは unchanged だけ
      rows.push(schemaFieldToEditorRow(entry.field));
    }
  }
  for (const item of diff.added) {
    if (selection.added[item.row.fieldName.trim()] ?? false) {
      rows.push({ ...item.row });
    }
  }
  return rows;
}
