import type { SchemaField } from '../../../src/domain/schemaField';
import type { ExtractDataOutcomeListEntry } from '../../../src/features/extraction/skills/extractData';
import type { ReviewContext, Study, TaskItem } from './evaluationSet';

export const FIELD_ORDER = ['experimental_cases', 'experimental_n', 'experimental_mean', 'experimental_sd',
  'control_cases', 'control_n', 'control_mean', 'control_sd'] as const;

export const CANDIDATE_INSTRUCTION = 'If the article reports this value at more than one time point, return one item for every reported time point, each with its own quote, and do not choose among them. Return more than one item only for different time points, not for different groups, doses or analysis sets. If the item itself names a time point or period, return only values measured in it. Write the time segment of entity_key as a number and a unit (min, h, d, w, mo or y), for example time:24h, time:12w or time:6mo. For a value measured at the end of the intervention, write end_of_intervention, followed by the time since the start if stated, for example time:end_of_intervention_12w. For a value measured after the intervention ended, write the time since the end, for example time:follow_up_6mo.';

export function buildFields(items: TaskItem[], candidates = false): SchemaField[] {
  const needed = new Set(items.flatMap((item) => item.fields));
  return FIELD_ORDER.flatMap((field, index) => {
    if (!needed.has(field)) return [];
    const group = field.startsWith('experimental_') ? 'experimental' : 'control';
    const kind = field.split('_')[1];
    const noun = kind === 'cases' ? 'Number of participants with the event' : kind === 'n' ? 'Number of participants analysed' :
      kind === 'mean' ? 'Mean' : 'Standard deviation';
    return [{ schemaVersion: 1, fieldId: field, fieldName: field, fieldIndex: index, section: 'outcomes',
      fieldLabel: `${noun} in the ${group} group`, entityLevel: 'outcome_result', dataType: 'float',
      unit: null, allowedValues: null, required: true,
      extractionInstruction: `${noun} in the ${group} group, for the outcome named in entity_key. Report the number exactly as written in the article, without converting units or rounding. If it is not stated, it may be calculated only under the "Derived values" rules.` + (candidates ? ` ${CANDIDATE_INSTRUCTION}` : ''),
      example: null, aiGenerated: false, note: null, maxQuotes: null, multiSelect: null,
      // 版数 18 の評価（docs/evaluation-plan.md §14）は計算を許す条件で流した。issue #600 で本番の既定が
      // OFF になったため、当時のリクエストを再現するよう明示する
      allowDerivation: true }];
  });
}
export function cleanFootnotes(text: string): string {
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
  return text.replace(/<\/?[A-Za-z][^>]*>/g, ' ').replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot);|&#39;/gi, (match, code: string | undefined) => {
    const key = code ?? '#39';
    if (entities[key]) return entities[key];
    const n = key.toLowerCase().startsWith('#x') ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match;
  }).replace(/\s+/g, ' ').trim();
}
export function buildOutcomeList(items: TaskItem[], offset = 0): ExtractDataOutcomeListEntry[] {
  return items.map((item, i) => ({ outcomeId: `o${offset + i + 1}`,
    outcomeLabel: (item.analysis_name ?? '') + (item.subgroup?.trim() ? ` - ${item.subgroup}` : ''),
    description: [
      item.analysis_group_name?.trim() ? `Comparison: ${item.analysis_group_name}` : '',
      `Experimental group: ${item.experimental_group_label?.trim() || item.experimental_intervention?.trim() || 'the intervention named first in the comparison'}`,
      `Control group: ${item.control_group_label?.trim() || item.control_intervention?.trim() || 'the intervention named second in the comparison'}`,
      item.outcome?.trim() ? `Outcome: ${item.outcome}` : '',
      `Data type: ${item.data_type}`,
      cleanFootnotes(item.footnotes ?? '') ? `Review note: ${cleanFootnotes(item.footnotes ?? '')}` : '',
    ].filter(Boolean).join(' | '), typicalTimepoints: null }));
}
export function resolveContext(contexts: (ReviewContext | null | undefined)[]): ReviewContext | null {
  const present = contexts.filter((context): context is ReviewContext => context != null);
  const canonical = (context: ReviewContext) => JSON.stringify({ timing_rules: context.timing_rules ?? [], outcome_definitions: context.outcome_definitions ?? '' });
  if (present.some((context) => canonical(context) !== canonical(present[0]!))) throw new Error('同じレビューの review_context が一致しません');
  return present[0] ?? null;
}
export function protocolContext(context: ReviewContext | null): string | null {
  const parts = [context?.timing_rules?.length ? `Timing rules from the review:\n${context.timing_rules.join('\n')}` : '',
    context?.outcome_definitions?.trim() ? `Outcome definitions from the review:\n${context.outcome_definitions}` : '', context?.rules_text?.trim()];
  return parts.filter(Boolean).join('\n') || null;
}
export function schemaInput(study: Study, candidates = false) {
  return { fields: buildFields(study.items, candidates), outcomeList: buildOutcomeList(study.items), protocolContext: protocolContext(study.context) };
}

export function chunkSchemaInput(study: Study, slice: TaskItem[], offset: number, candidates = false) {
  return { fields: buildFields(slice, candidates), outcomeList: buildOutcomeList(slice, offset), protocolContext: protocolContext(study.context) };
}
