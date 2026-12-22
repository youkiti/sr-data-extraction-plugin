// 決定論的な数値整合性チェック（issue #65）。
// AI と人間は同じ表を同じに読み違えうる（誤りが相関する）ため、LLM を一切使わない
// 純ロジックの機械的整合性チェックを「第 3 の独立検証系」として効かせる。
// 数値制約（events ≤ total 等）に違反するセルへ検証画面でバッジ表示するだけの情報提示であり、
// 判定操作を増やしたりブロックしたりはしない（automation bias 対策の既存動作は不変更）。
//
// --- 許容幅の設計（報告精度の区間演算方式）------------------------------------
// 報告値はその報告精度へ丸められた値であるため、報告どおりの数値をそのまま比較すると
// 丸めに起因する見かけの矛盾（例: 平均 5.15 が四捨五入で "5.2"、CI 下限が四捨五入で
// "5.1" となり、本来矛盾しない 2 値が字面上だけ矛盾して見える）を誤検出してしまう。
// これを原理的に排除するため、値を「真値の区間」として扱う区間演算を採用する:
//   - dataType === 'float' のフィールド値 v（小数 d 桁で報告）は
//     真値区間 [v − 0.5×10⁻ᵈ, v + 0.5×10⁻ᵈ] として扱う
//     （例: "5.2" → [5.15, 5.25]、"12" → [11.5, 12.5]）
//   - dataType === 'integer' のフィールド（イベント数・例数などの計数値）は
//     丸めのない正確値として扱う（区間幅 0）
//   - 制約 a ≤ b の違反は「区間同士でも矛盾する場合のみ」= lo(a) > hi(b) のときだけ警告する。
//     丸めで説明できる見かけの矛盾は警告しない（誤検出を原理的に排除する設計）
import { NOT_REPORTED_TOKEN } from '../../domain/annotation';
import { effectiveConsistencyRole, type ConsistencyRole, type ConsistencyRoleGroup } from '../../domain/consistencyRole';
import type { FieldDataType } from '../../domain/schemaField';
import type { CellGroup, TabModel, VerificationCell } from './cells';

/** 1 件の整合性チェック違反。関与した全セルの cellKey へ同じメッセージが付く */
export interface ConsistencyWarning {
  cellKey: string;
  message: string;
}

/** 真値区間 [lo, hi]。dataType === 'integer' は lo === hi（丸めなし） */
interface Interval {
  lo: number;
  hi: number;
}

/** trim 後にこの形式へ完全一致する文字列だけを数値として扱う（誤検出防止。指数表記・範囲表記等は対象外） */
const NUMERIC_PATTERN = /^[+-]?\d+(\.\d+)?$/;

/** 数値解決済みのフィールド（cell 本体 + 表示用の値 + 比較用の区間） */
interface ResolvedField {
  cell: VerificationCell;
  /** メッセージ表示用のフィールドラベル（cell.field.fieldLabel） */
  label: string;
  /** メッセージ表示用の生値（trim 済み・報告どおりの文字列） */
  raw: string;
  /** 正確な数値（C7 の厳密比較・C2 の n ≥ 2 判定に使う） */
  value: number;
  interval: Interval;
}

/**
 * セルの現在値を解決する（判定確定値 > AI 抽出値。focusUnits.ts の resolvedCellValue と同じ優先順）。
 * null・NOT_REPORTED_TOKEN は「値なし」として扱う
 */
function resolveCellRawValue(cell: VerificationCell): string | null {
  const raw = cell.state.value ?? cell.evidence?.value ?? null;
  if (raw === null || raw === NOT_REPORTED_TOKEN) {
    return null;
  }
  return raw;
}

/** 数値 value の真値区間を dataType に応じて算出する（integer は幅 0） */
function toInterval(value: number, raw: string, dataType: FieldDataType): Interval {
  if (dataType === 'integer') {
    return { lo: value, hi: value };
  }
  const dotIndex = raw.indexOf('.');
  const decimals = dotIndex === -1 ? 0 : raw.length - dotIndex - 1;
  const halfUnit = 0.5 * 10 ** -decimals;
  return { lo: value - halfUnit, hi: value + halfUnit };
}

type RoleCells = Map<ConsistencyRole, VerificationCell>;

/** 群・役割ごとに値のある最初のセルを採用し、全て空なら先頭を残す。役割のない行も群なしの対象外として数える。 */
function partitionCells(group: CellGroup): Map<ConsistencyRoleGroup, RoleCells> {
  const partitions = new Map<ConsistencyRoleGroup, RoleCells>([[null, new Map()], [1, new Map()], [2, new Map()]]);
  for (const cell of group.cells) {
    const assignment = effectiveConsistencyRole(cell.field);
    if (!assignment) continue;
    const cells = partitions.get(assignment.group)!;
    const first = cells.get(assignment.role);
    if (!first || (!resolveCellRawValue(first)?.trim() && resolveCellRawValue(cell)?.trim())) {
      cells.set(assignment.role, cell);
    }
  }
  for (const [key, cells] of partitions) {
    if (cells.size === 0) partitions.delete(key);
  }
  if (partitions.size === 0) partitions.set(null, new Map());
  return partitions;
}

/** 同じ群の役割から値を解決する。セル不在・値なし・数値として読めない場合は null。 */
function resolveField(cells: RoleCells, role: ConsistencyRole): ResolvedField | null {
  const cell = cells.get(role);
  if (cell === undefined) {
    return null;
  }
  const raw = resolveCellRawValue(cell);
  if (raw === null) {
    return null;
  }
  const trimmed = raw.trim();
  if (!NUMERIC_PATTERN.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  return {
    cell,
    label: cell.field.fieldLabel,
    raw: trimmed,
    value,
    interval: toInterval(value, trimmed, cell.field.dataType),
  };
}

/** a・b の両方に同じメッセージの警告を付与する（1 つの違反 = 関与した全セルへ同じメッセージ） */
function pushPairWarning(
  warnings: ConsistencyWarning[],
  a: ResolvedField,
  b: ResolvedField,
  message: string,
): void {
  warnings.push({ cellKey: a.cell.cellKey, message });
  warnings.push({ cellKey: b.cell.cellKey, message });
}

/** a ≤ b の違反（lo(a) > hi(b)）だけを警告する。a・b のどちらかが未解決なら何もしない */
function checkLe(warnings: ConsistencyWarning[], a: ResolvedField | null, b: ResolvedField | null): void {
  if (a === null || b === null) {
    return;
  }
  if (a.interval.lo > b.interval.hi) {
    pushPairWarning(warnings, a, b, `${a.label} (${a.raw}) が${b.label} (${b.raw}) を超えています`);
  }
}

/** field ≥ 0 の違反（区間の hi < 0）だけを警告する */
function checkNonNegative(warnings: ConsistencyWarning[], field: ResolvedField | null): void {
  if (field === null) {
    return;
  }
  if (field.interval.hi < 0) {
    warnings.push({ cellKey: field.cell.cellKey, message: `${field.label} (${field.raw}) が負の値です` });
  }
}

/**
 * 1 entity インスタンス（CellGroup）内の整合性チェック。関与する値が全て存在・
 * パース可能なときだけ各ルールを適用する（値なし・非数値・フィールド不在は自動的にスキップされる）
 */
export function checkGroupConsistency(group: CellGroup): ConsistencyWarning[] {
  return [...partitionCells(group).values()].flatMap(checkPartition);
}

function checkPartition(cells: RoleCells): ConsistencyWarning[] {
  const warnings: ConsistencyWarning[] = [];

  const events = resolveField(cells, 'events');
  const total = resolveField(cells, 'total');
  const mean = resolveField(cells, 'mean');
  const sd = resolveField(cells, 'sd');
  const se = resolveField(cells, 'se');
  const ciLower = resolveField(cells, 'ci_lower');
  const ciUpper = resolveField(cells, 'ci_upper');
  const ciLevel = resolveField(cells, 'ci_level');
  const median = resolveField(cells, 'median');
  const q1 = resolveField(cells, 'q1');
  const q3 = resolveField(cells, 'q3');
  const min = resolveField(cells, 'min');
  const max = resolveField(cells, 'max');

  // B1: events ≤ total
  checkLe(warnings, events, total);
  // B2: events ≥ 0、total ≥ 0
  checkNonNegative(warnings, events);
  checkNonNegative(warnings, total);

  // C1: sd ≥ 0、se ≥ 0
  checkNonNegative(warnings, sd);
  checkNonNegative(warnings, se);

  // C2: se < sd（n が存在して n ≥ 2 のときのみ。数学的に SE = SD/√n < SD。
  // 違反 = lo(se) > hi(sd)。丸めで説明できる境界一致（例: sd=1.0, se=1.05）は警告しない）
  if (se !== null && sd !== null && total !== null && total.value >= 2 && se.interval.lo > sd.interval.hi) {
    pushPairWarning(
      warnings,
      se,
      sd,
      `標準誤差 (${se.raw}) が標準偏差 (${sd.raw}) 以上です（n=${total.raw} のとき標準誤差は標準偏差より小さくなるはずです）`,
    );
  }

  // C3: ci_lower ≤ ci_upper
  checkLe(warnings, ciLower, ciUpper);

  // C4: ci_lower ≤ mean ≤ ci_upper（3 値そろったときだけ適用）
  if (ciLower !== null && mean !== null && ciUpper !== null) {
    checkLe(warnings, ciLower, mean);
    checkLe(warnings, mean, ciUpper);
  }

  // C5: q1 ≤ median ≤ q3（3 値そろったときだけ適用）
  if (q1 !== null && median !== null && q3 !== null) {
    checkLe(warnings, q1, median);
    checkLe(warnings, median, q3);
  }

  // C6: min ≤ q1、q3 ≤ max（各 2 値のみで判定）+
  //     min ≤ median ≤ max、min ≤ mean ≤ max（各 3 値そろったときだけ適用）+ min ≤ max
  checkLe(warnings, min, q1);
  checkLe(warnings, q3, max);
  if (min !== null && median !== null && max !== null) {
    checkLe(warnings, min, median);
    checkLe(warnings, median, max);
  }
  if (min !== null && mean !== null && max !== null) {
    checkLe(warnings, min, mean);
    checkLe(warnings, mean, max);
  }
  checkLe(warnings, min, max);

  // C7: 0 < ci_level < 100（正確値比較でよい。区間演算は不要）
  if (ciLevel !== null && (ciLevel.value <= 0 || ciLevel.value >= 100)) {
    warnings.push({
      cellKey: ciLevel.cell.cellKey,
      message: `${ciLevel.label} (${ciLevel.raw}) は 0 〜 100 の範囲で報告してください`,
    });
  }

  return warnings;
}

/**
 * 同じ群の役割で判定した警告を、タブ全体で cellKey → メッセージ列へ集約する。
 */
export function collectConsistencyWarnings(model: TabModel): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const group of model.groups) {
    for (const warning of checkGroupConsistency(group)) {
      const messages = result.get(warning.cellKey);
      if (messages === undefined) {
        result.set(warning.cellKey, [warning.message]);
      } else {
        messages.push(warning.message);
      }
    }
  }
  return result;
}

/** checkGroupConsistency の判定順。複数の比較をまとめて行う規則も 1 件と数える。 */
export const CONSISTENCY_RULES = [
  { id: 'B1', roles: ['events', 'total'] },
  { id: 'B2_events', roles: ['events'] },
  { id: 'B2_total', roles: ['total'] },
  { id: 'C1_sd', roles: ['sd'] },
  { id: 'C1_se', roles: ['se'] },
  { id: 'C2', roles: ['se', 'sd', 'total'] },
  { id: 'C3', roles: ['ci_lower', 'ci_upper'] },
  { id: 'C4', roles: ['ci_lower', 'mean', 'ci_upper'] },
  { id: 'C5', roles: ['q1', 'median', 'q3'] },
  { id: 'C6_min_q1', roles: ['min', 'q1'] },
  { id: 'C6_q3_max', roles: ['q3', 'max'] },
  { id: 'C6_median', roles: ['min', 'median', 'max'] },
  { id: 'C6_mean', roles: ['min', 'mean', 'max'] },
  { id: 'C6_min_max', roles: ['min', 'max'] },
  { id: 'C7', roles: ['ci_level'] },
] as const;

/**
 * 規則ごとの適用の状況（issue #624）。applied = 使う項目が全部あり全部が数値、
 * not_applicable = 使う項目のどれかがグループに無い、insufficient = 空・NR・数値として読めない値がある
 */
export type ConsistencyRuleStatus = 'applied' | 'not_applicable' | 'insufficient';

/** CellGroup 1 つぶんの整合性チェックの適用の状況。S8（#624）と S9（#625）が共有する */
export interface ConsistencyCoverage {
  rules: Array<{ id: string; group: ConsistencyRoleGroup; status: ConsistencyRuleStatus }>;
  applied: number;
  notApplicable: number;
  insufficient: number;
  unreadableFields: Array<{ cellKey: string; fieldName: string; label: string; raw: string }>;
}

export function countGroupConsistencyCoverage(group: CellGroup): ConsistencyCoverage {
  const rules: ConsistencyCoverage['rules'] = [];
  const counts = { applied: 0, not_applicable: 0, insufficient: 0 };
  const unreadable = new Map<string, ConsistencyCoverage['unreadableFields'][number]>();
  for (const [arm, cells] of partitionCells(group)) {
    const numeric = new Map<ConsistencyRole, boolean>();
    for (const [role, cell] of cells) {
      numeric.set(role, NUMERIC_PATTERN.test(resolveCellRawValue(cell)?.trim() ?? ''));
    }
    const insufficient = new Set<ConsistencyRole>();
    for (const { id, roles } of CONSISTENCY_RULES) {
      let status: ConsistencyRuleStatus;
      if (roles.some((role) => !numeric.has(role))) {
        status = 'not_applicable';
      } else if (roles.every((role) => numeric.get(role))) {
        // C2 は n が 2 未満でも前提条件を判定できたので適用に含める。
        status = 'applied';
      } else {
        status = 'insufficient';
        for (const role of roles) insufficient.add(role);
      }
      counts[status]++;
      rules.push({ id, group: arm, status });
    }
    for (const [role, cell] of cells) {
      if (!insufficient.has(role) || numeric.get(role)) continue;
      const raw = resolveCellRawValue(cell)?.trim();
      if (raw) {
        const { cellKey, field: { fieldName, fieldLabel } } = cell;
        unreadable.set(cellKey, { cellKey, fieldName, label: fieldLabel, raw });
      }
    }
  }
  return {
    rules,
    applied: counts.applied,
    notApplicable: counts.not_applicable,
    insufficient: counts.insufficient,
    unreadableFields: [...unreadable.values()],
  };
}

export function collectConsistencyCoverage(model: TabModel): Map<string, ConsistencyCoverage> {
  const result = new Map<string, ConsistencyCoverage>();
  for (const group of model.groups) {
    const first = group.cells[0];
    if (first !== undefined) {
      result.set(first.entityKey, countGroupConsistencyCoverage(group));
    }
  }
  return result;
}

export function hasConsistencyTargetFields(model: TabModel): boolean {
  return model.cells.some((cell) => effectiveConsistencyRole(cell.field) !== null);
}
