import type { TabModel, VerificationCell } from '../../../../src/features/verification/cells';
import { cellKeyOf, emptyCellState } from '../../../../src/features/verification/cellState';
import { collectDashboardWarnings } from '../../../../src/features/verification/dashboardWarnings';
import { makeEvidence, makeField } from './pilotMatrixFixtures';

const none = { consistency: 0, outOfRange: 0, anchorFailed: 0, derivation: 0, firstCellKey: null };

function cell(fieldName: string, value: string): VerificationCell {
  const field = makeField({ fieldId: fieldName, fieldName });
  const evidence = makeEvidence({ fieldId: fieldName, value });
  return {
    field, evidence, quotes: [], entityKey: '-', cellKey: cellKeyOf(fieldName, '-'), state: emptyCellState(),
  };
}

function tab(...cells: VerificationCell[]): TabModel {
  return { cells, groups: [{ heading: '結果', cells }] };
}

test('整合性の違反に関わる各セルを数え、タブ順とグループ順で最初の警告へ移る', () => {
  const events = cell('outcome_events', '20');
  const total = cell('outcome_total', '12');
  const later = cell('later', '1');
  later.evidence = makeEvidence({ anchorStatus: 'failed' });
  const first = tab(cell('other', '1'));
  const second = tab(events, total);
  const model = { groups: [...first.groups, ...second.groups], cells: [...first.cells, ...second.cells] };
  expect(collectDashboardWarnings([tab(cell('start', '2')), model, tab(later)])).toEqual({
    ...none, consistency: 2, anchorFailed: 1, firstCellKey: events.cellKey,
  });
});

test('許容値外は未判定の AI 値を除き、承認後は照合の失敗と両方に数える', () => {
  const choice = cell('choice', 'C');
  choice.field = makeField({ fieldId: 'choice', dataType: 'enum', allowedValues: 'A|B' });
  expect(collectDashboardWarnings([tab(choice)])).toEqual(none);
  choice.state = { ...emptyCellState(), status: 'accept', value: 'C' };
  expect(collectDashboardWarnings([tab(choice)])).toEqual({ ...none, outOfRange: 1, firstCellKey: choice.cellKey });
  choice.quotes = [makeEvidence(), makeEvidence({ anchorStatus: 'failed' })];
  expect(collectDashboardWarnings([tab(choice)])).toEqual({
    ...none, outOfRange: 1, anchorFailed: 1, firstCellKey: choice.cellKey,
  });
});

test.each(['edit', 'reject', 'not_reported'] as const)('%s の後は AI の照合失敗を数えない', (status) => {
  const edited = cell('edited', '1');
  edited.evidence = makeEvidence({ anchorStatus: 'failed' });
  edited.state = { ...emptyCellState(), status, value: '2' };
  expect(collectDashboardWarnings([tab(edited)])).toEqual(none);
});

test('照合していない引用と AI 根拠のないセルは警告に含めない', () => {
  const unchecked = cell('scan', '1');
  unchecked.evidence = makeEvidence({ anchorStatus: null, quote: '1' });
  const manual = cell('manual', '2');
  manual.evidence = null;
  expect(collectDashboardWarnings([tab(unchecked, manual)])).toEqual(none);
});

test('計算値の入力引用が見つからないときは計算値の不一致だけに数える', () => {
  const calculated = cell('sum', '12');
  const derivation = { derivationId: 'calc', formula: 'v1+v2',
    inputs: [{ id: 'v1', label: 'A', value: '10' }, { id: 'v2', label: 'B', value: '2' }] };
  calculated.quotes = derivation.inputs.map((_, index) => makeEvidence({
    fieldId: 'sum', derivation, quoteSeq: index + 1, value: '12', anchorStatus: index === 0 ? 'exact' : 'failed',
  }));
  calculated.evidence = calculated.quotes[0]!;
  expect(collectDashboardWarnings([tab(calculated)])).toEqual({
    ...none, derivation: 1, firstCellKey: calculated.cellKey,
  });
});

test('プリセット名がなくても役割を設定した表の整合性違反を数える', () => {
  const cases = cell('cases', '12');
  const n = cell('n', '10');
  cases.field = { ...cases.field, dataType: 'integer', consistencyRole: { role: 'events', group: 1 } };
  n.field = { ...n.field, dataType: 'integer', consistencyRole: { role: 'total', group: 1 } };
  expect(collectDashboardWarnings([tab(cases, n)]).consistency).toBe(2);
});
