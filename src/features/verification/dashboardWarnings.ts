// S9 ダッシュボードの「警告が残っている研究」の集計（issue #625、ui-states.md §5「警告が残っている研究」）。
// 自分の行のセルモデルから、S8 と同じ判定で警告の種類ごとにセルを数える。LLM は使わない
import type { TabModel, VerificationCell } from './cells';
import { collectConsistencyWarnings } from './consistencyChecks';
import { derivedCellView } from './derivedCell';
import { isOutOfAllowedValues } from './enumOptions';
import { calculatedAcceptReason, unanchoredReasonOf, type UnanchoredReason } from './unanchoredAccept';

export interface DashboardWarnings {
  consistency: number;
  outOfRange: number;
  anchorFailed: number;
  derivation: number;
  firstCellKey: string | null;
}

/** 判定画面の承認時と同じ振り分け。引用は差し替え前の AI のものを使う。 */
function aiWarning(cell: VerificationCell): UnanchoredReason | null {
  const { evidence, quotes, state } = cell;
  if (evidence === null || (state.status !== 'unverified' && state.status !== 'accept')) return null;
  const derived = derivedCellView({ evidence, quotes }, cell.field.dataType);
  return derived.kind === 'none'
    ? unanchoredReasonOf(quotes.length > 0 ? quotes : [evidence])
    : calculatedAcceptReason(derived);
}

/** 自分の検証フォームの順に、警告の種類ごとにセルを数える。 */
export function collectDashboardWarnings(tabs: readonly TabModel[]): DashboardWarnings {
  const counts: DashboardWarnings = {
    consistency: 0, outOfRange: 0, anchorFailed: 0, derivation: 0, firstCellKey: null,
  };
  for (const tab of tabs) {
    const warnings = collectConsistencyWarnings(tab);
    for (const cell of tab.cells) {
      const consistency = warnings.has(cell.cellKey);
      const outOfRange = cell.state.value !== null && isOutOfAllowedValues(cell.field, cell.state.value);
      const reason = aiWarning(cell);
      if (consistency) counts.consistency += 1;
      if (outOfRange) counts.outOfRange += 1;
      if (reason === 'failed') counts.anchorFailed += 1;
      if (reason === 'derivation') counts.derivation += 1;
      if (consistency || outOfRange || reason === 'failed' || reason === 'derivation') {
        counts.firstCellKey ??= cell.cellKey;
      }
    }
  }
  return counts;
}
