import type { Derivation } from '../../../../src/domain/derivation';
import { bundleEvidence, type EvidenceBundle } from '../../../../src/features/verification/evidenceBundles';
import { derivedCellView, hasDerivationWarning, bundleQuoteFailed } from '../../../../src/features/verification/derivedCell';
import { calculatedAcceptReason } from '../../../../src/features/verification/unanchoredAccept';
import { buildPilotMatrix } from '../../../../src/features/verification/pilotMatrix';
import { classifyComparisonCell } from '../../../../src/features/verification/aiHumanComparison';
import { resolveCellQuotes } from '../../../../src/features/verification/cellQuotes';
import { makeEvidence, makeField } from './pilotMatrixFixtures';

const derivation: Derivation = { derivationId: 'calc', formula: 'v1+v2',
  inputs: [{ id: 'v1', label: 'A', value: '10' }, { id: 'v2', label: 'B', value: '2' }] };
function bundle(): EvidenceBundle {
  const quotes = derivation.inputs.map((_, index) => makeEvidence({
    evidenceId: `e${index}`, derivation, quoteSeq: index + 1, value: '12',
  }));
  return { evidence: quotes[0]!, quotes };
}

test('完全な束を再計算し、入力を代入する', () => {
  const view = derivedCellView(bundle(), 'integer');
  expect(view).toMatchObject({ kind: 'ok', comparison: 'match', substitutedFormula: '10+2',
    evaluation: { ok: true, result: 12 }, anyInputFailed: false, anyInputUnchecked: false });
  expect(hasDerivationWarning(view)).toBe(false);
  expect(calculatedAcceptReason(view)).toBeNull();
  const rows = bundle().quotes;
  expect(derivedCellView([...bundleEvidence(rows).values()][0]!, 'integer').kind).toBe('ok');
  rows[1]!.derivation = { inputs: derivation.inputs, formula: derivation.formula, derivationId: derivation.derivationId };
  expect(derivedCellView({ evidence: rows[0]!, quotes: rows }, 'integer').kind).toBe('ok');
});

test('通常・破損・欠落・異なる run / 計算記録 / 入力順の束を区別する', () => {
  expect(derivedCellView({ evidence: makeEvidence(), quotes: [] }, 'integer')).toEqual({ kind: 'none' });
  expect(calculatedAcceptReason({ kind: 'none' })).toBeNull();
  const cases = [
    { evidence: makeEvidence({ derivationBroken: true }), quotes: [] },
    { evidence: makeEvidence(), quotes: bundle().quotes },
    { ...bundle(), quotes: bundle().quotes.slice(0, 1) },
    ...[
      { derivationBroken: true }, { runId: 'other' }, { quoteSeq: 3 }, { derivation: null },
      { derivation: { ...derivation, derivationId: 'other' } },
      { derivation: { ...derivation, formula: 'v1-v2' } },
    ].map((patch) => ({ ...bundle(), quotes: [bundle().quotes[0]!, { ...bundle().quotes[1]!, ...patch }] })),
  ];
  for (const value of cases) {
    const view = derivedCellView(value, 'integer');
    expect(view).toEqual({ kind: 'broken' });
    expect(hasDerivationWarning(view)).toBe(true);
    expect(calculatedAcceptReason(view)).toBe('derivation');
  }
});

test('最新 run に入力が欠けている場合、古い run の入力で補完しない', () => {
  const old = bundle().quotes;
  const latest = { ...old[0]!, runId: 'new' };
  const b = [...bundleEvidence([...old, latest]).values()][0]!;
  expect(b.quotes).toEqual([latest]);
  expect(derivedCellView(b, 'integer')).toEqual({ kind: 'broken' });
  const broken = makeEvidence({ derivationBroken: true });
  expect([...bundleEvidence([...old, broken]).values()][0]!.evidence).toBe(broken);
  expect(derivedCellView({ evidence: makeEvidence(), quotes: [broken] }, 'integer')).toEqual({ kind: 'broken' });
});

test.each([
  ['v1/0+v2', '12', 'division_by_zero'],
  ['v1+v2', '13', null],
  ['v1+v2', 'text', null],
] as const)('評価不能・不一致・数値でない AI 値: %s %s', (formula, value, error) => {
  const b = bundle();
  b.evidence = { ...b.evidence, value };
  b.quotes = b.quotes.map((row) => ({ ...row, derivation: { ...derivation, formula } }));
  b.evidence.derivation = b.quotes[0]!.derivation;
  const view = derivedCellView(b, 'float');
  expect(view.kind).toBe('ok');
  if (view.kind !== 'ok') throw new Error('計算記録が必要');
  expect(view.comparison).toBe(value === 'text' ? 'not_numeric' : 'mismatch');
  if (error !== null) expect(view.evaluation).toEqual({ ok: false, error });
  expect(hasDerivationWarning(view)).toBe(true);
  expect(calculatedAcceptReason(view)).toBe('derivation');
});

test('符号・百分率を正規化して代入し、不正な入力も表示用に保持する', () => {
  for (const value of ['−2', '20%', 'invalid']) {
    const d = { ...derivation, inputs: [{ ...derivation.inputs[0]!, value }, derivation.inputs[1]!] };
    const quotes = bundle().quotes.map((row) => ({ ...row, derivation: d }));
    const view = derivedCellView({ evidence: quotes[0]!, quotes }, 'float');
    expect(view.kind === 'ok' && view.substitutedFormula).toBe(`${value === '−2' ? '(-2)' : value === '20%' ? '20' : value}+2`);
  }
  const quotes = bundle().quotes.map((row) => ({ ...row, derivation: { ...derivation, formula: 'v3' } }));
  expect(derivedCellView({ evidence: quotes[0]!, quotes }, 'float')).toMatchObject({ substitutedFormula: 'v3' });
  expect(derivedCellView({ ...bundle(), evidence: { ...bundle().evidence, value: null } }, 'float'))
    .toMatchObject({ comparison: 'not_numeric' });
});

test.each([null, 'exact', 'failed'] as const)('画像入力は未照合、いずれかの入力失敗は計算警告: %s', (anchorStatus) => {
  const b = bundle();
  b.quotes[1] = { ...b.quotes[1]!, anchorStatus };
  const view = derivedCellView(b, 'integer');
  expect(view).toMatchObject({ anyInputFailed: anchorStatus === 'failed', anyInputUnchecked: anchorStatus === null });
  expect(calculatedAcceptReason(view)).toBe(anchorStatus === 'failed' ? 'derivation' : anchorStatus === null ? 'unchecked' : null);
  b.quotes[1]!.quote = null;
  expect(derivedCellView(b, 'integer')).toMatchObject({ anyInputUnchecked: false });
  b.quotes[1]!.quote = ' ';
  expect(derivedCellView(b, 'integer')).toMatchObject({ anyInputUnchecked: false });
});

test.each([false, true])('通常は全件失敗、計算値はいずれか失敗で集計する: %s', (calculated) => {
  for (const statuses of [['exact', 'failed'], ['failed', 'failed'], ['exact', null]] as const) {
    const quotes = bundle().quotes.map((row, index) => ({ ...row,
      derivation: calculated ? derivation : null, anchorStatus: statuses[index]! }));
    const b = { evidence: quotes[0]!, quotes };
    const failed = calculated ? statuses.includes('failed' as never) : statuses.every((s) => s === 'failed');
    expect(bundleQuoteFailed(b)).toBe(failed);
    expect(buildPilotMatrix(['study-1'], [makeField()], quotes, [])[0]!.cells[0]!.status)
      .toBe(failed ? 'failed' : 'unverified');
    expect(classifyComparisonCell(makeField(), '13', b, true).missingQuote).toBe(failed);
  }
  expect(bundleQuoteFailed({ evidence: makeEvidence({ anchorStatus: 'failed' }), quotes: [] })).toBe(true);
});

test('計算セルは古い引用編集スナップショットより AI 入力を優先する', () => {
  const b = bundle();
  const resolved = resolveCellQuotes(b, { kind: 'empty', setId: 'human', rows: [],
    baseRunId: 'old', savedAt: 't', savedBy: 'me' }, new Map());
  expect(resolved.edited).toBe(false);
  expect(resolved.quotes.map((row) => row.evidenceId)).toEqual(b.quotes.map((row) => row.evidenceId));
});
