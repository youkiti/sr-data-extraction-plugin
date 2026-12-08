import type { Derivation } from '../../domain/derivation';
import type { FieldDataType } from '../../domain/schemaField';
import { compareDerivedValue, evaluateDerivation, parseSingleNumber } from '../extraction/derivation/formula';
import type { EvidenceBundle } from './evidenceBundles';

export type DerivedCellView =
  | { kind: 'none' }
  | { kind: 'broken' }
  | { kind: 'ok'; derivation: Derivation; substitutedFormula: string;
      evaluation: ReturnType<typeof evaluateDerivation>;
      comparison: 'match' | 'mismatch' | 'not_numeric';
      anyInputFailed: boolean; anyInputUnchecked: boolean };

/** 計算の入力引用は、人が編集した引用一覧とは分けて扱う。 */
export function isCalculatedCell(bundle: EvidenceBundle): boolean {
  return bundle.evidence.derivation != null || bundle.evidence.derivationBroken === true
    || bundle.quotes.some((row) => row.derivation != null || row.derivationBroken === true);
}

function signature(derivation: Derivation): string {
  return JSON.stringify([derivation.derivationId, derivation.formula,
    derivation.inputs.map((input) => [input.id, input.label, input.value])]);
}

/** 同じ run の全入力と、各行が持つ計算記録の一致を確認する。 */
export function derivedCellView(bundle: EvidenceBundle, dataType: FieldDataType): DerivedCellView {
  if (!isCalculatedCell(bundle)) return { kind: 'none' };
  const { evidence, quotes } = bundle;
  const derivation = evidence.derivation;
  if (derivation == null || evidence.derivationBroken === true
    || quotes.length !== derivation.inputs.length
    || quotes.some((row, index) => row.derivationBroken === true
      || row.quote === null || row.quote.trim() === ''
      || row.runId !== evidence.runId || row.quoteSeq !== index + 1
      || row.derivation == null || signature(row.derivation) !== signature(derivation))) {
    return { kind: 'broken' };
  }
  const evaluation = evaluateDerivation(derivation.formula, derivation.inputs);
  const values = new Map(derivation.inputs.map((input) => [input.id,
    String(parseSingleNumber(input.value)?.value ?? input.value)]));
  return {
    kind: 'ok', derivation, evaluation,
    substitutedFormula: derivation.formula.replace(/\bv\d+\b/g, (id) => {
      const value = values.get(id) ?? id;
      return value.startsWith('-') ? `(${value})` : value;
    }),
    comparison: evaluation.ok ? compareDerivedValue(evaluation.result, evidence.value ?? '', dataType) : 'mismatch',
    anyInputFailed: quotes.some((row) => row.anchorStatus === 'failed'),
    anyInputUnchecked: quotes.some((row) => row.anchorStatus === null),
  };
}

export function hasDerivationWarning(view: DerivedCellView): boolean {
  return view.kind === 'broken' || (view.kind === 'ok'
    && (!view.evaluation.ok || view.comparison !== 'match' || view.anyInputFailed));
}

/** 通常セルは全件失敗、計算セルは入力のいずれかの失敗で数える。 */
export function bundleQuoteFailed(bundle: EvidenceBundle): boolean {
  const quotes = bundle.quotes.length > 0 ? bundle.quotes : [bundle.evidence];
  return isCalculatedCell(bundle) ? quotes.some((row) => row.anchorStatus === 'failed')
    : quotes.every((row) => row.anchorStatus === 'failed');
}
