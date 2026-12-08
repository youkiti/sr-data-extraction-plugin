import type { SchemaField } from './schemaField';

export interface Derivation {
  derivationId: string;
  formula: string;
  inputs: { id: string; label: string; value: string }[];
}

export type DerivationCell =
  | { kind: 'none' }
  | { kind: 'ok'; derivation: Derivation }
  | { kind: 'broken' };

export function serializeDerivation(derivation: Derivation): string {
  return JSON.stringify(derivation);
}

/** 空欄と壊れた記録を区別し、壊れた記録を直接記載値として扱わない。 */
export function parseDerivationCell(text: string): DerivationCell {
  if (text.trim() === '') return { kind: 'none' };
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null) return { kind: 'broken' };
    const d = value as Record<string, unknown>;
    if (typeof d.derivationId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(d.derivationId)
      || typeof d.formula !== 'string' || d.formula.trim() === ''
      || !Array.isArray(d.inputs) || d.inputs.length === 0 || d.inputs.length > 20
      || !d.inputs.every((input: unknown, index: number) => {
        if (typeof input !== 'object' || input === null) return false;
        const i = input as Record<string, unknown>;
        return i.id === `v${index + 1}` && typeof i.label === 'string' && i.label.trim() !== ''
          && typeof i.value === 'string' && i.value.trim() !== '';
      })) return { kind: 'broken' };
    return { kind: 'ok', derivation: value as Derivation };
  } catch {
    return { kind: 'broken' };
  }
}

export function derivationAllowed(field: Pick<SchemaField, 'dataType' | 'allowDerivation'>): boolean {
  return (field.dataType === 'integer' || field.dataType === 'float') && field.allowDerivation !== false;
}
