import type { SchemaField } from '../../../domain/schemaField';
import { schemaFieldToEditorRow } from '../redraftDiff';
import type { SchemaEditorRow } from '../types';

const common = {
  fieldId: null,
  section: 'outcomes',
  entityLevel: 'outcome_result',
  unit: null,
  required: false,
  example: null, // 例示した値に抽出が偏るのを避ける
  aiGenerated: true,
  note: null,
  maxQuotes: null,
  allowDerivation: false,
  multiSelect: false,
  exclusiveValues: null,
  freeTextValues: null,
} as const;

export const MISSING_DATA_FIELDS: readonly SchemaEditorRow[] = [
  {
    ...common,
    fieldName: 'outcome_missing_handling',
    fieldLabel: '欠測への対応',
    dataType: 'enum',
    allowedValues: 'complete_case|locf|bocf|multiple_imputation|other_imputation|likelihood_no_imputation|missing_as_event|missing_as_non_event|no_missing|other|unclear',
    extractionInstruction: [
      'How participants with missing outcome data were handled in the very numbers extracted in this same row (same outcome, arm and timepoint), such as the mean, SD, event count and N. Look in the statistical methods, the results, and table or figure footnotes. A statement in this study\'s Methods that covers this analysis is sufficient support, even if the results do not repeat it.',
      'Choose one: complete_case = only participants with observed data were analysed, without imputation; locf = last observation carried forward; bocf = baseline observation carried forward; multiple_imputation = multiple imputation; other_imputation = any other imputation (e.g. mean or regression imputation); likelihood_no_imputation = a likelihood-based method without explicit imputation (e.g. a mixed model for repeated measures); missing_as_event = participants with missing data were counted as having the event; missing_as_non_event = participants with missing data were counted as not having the event; no_missing = the article states that no data were missing for this result; other = a stated method not listed here; unclear = the article describes how missing data were handled, but which method applies to this result cannot be determined.',
      'The extracted numbers and the between-group comparison can differ: when the numbers in this row are observed summaries of the participants who provided data, choose complete_case even if the article used a mixed model, another likelihood-based model or imputation only for the between-group effect. Choose likelihood_no_imputation only when the numbers in this row are themselves estimates from such a model (e.g. least-squares or adjusted means). Ignore methods for missing items within a questionnaire (e.g. replacing an unanswered item with the scale mean); they are not the handling of participants with missing outcome data. If the article does not show how participants with missing data were handled for these numbers, mark it not_reported. Never infer the method from the words "intention-to-treat" or "full analysis set" alone.',
      'Do not report a method that was used only in another analysis of the same outcome, such as a sensitivity analysis. Quote one continuous passage that shows the handling; never join separate passages with an ellipsis.',
      'Use the same entity_key as the result values in this row, repeat the value for every arm it applies to, and never create a row only for this field.',
    ].join(' '),
  },
  {
    ...common,
    fieldName: 'outcome_missing_n',
    fieldLabel: '欠測の人数（群ごと）',
    dataType: 'integer',
    allowedValues: null,
    extractionInstruction: [
      'Number of participants in this arm whose data for this outcome were missing at the timepoint of this row, for the analysis that produced the result values extracted in this same row. Count them even if their values were imputed.',
      'Report only a number that the article states explicitly in the text, a table, a figure or the participant flow diagram. Never calculate it, for example by subtracting the number analysed from the number randomised or from a percentage.',
      'Do not use an overall number of dropouts or losses to follow-up unless the article states that those participants had no data for this outcome at this timepoint. If this row holds a change from baseline, use the number for the timepoint of that change.',
      'Enter 0 only when the article states that no data were missing. Mark it not_reported when the article gives no such number or when this row is not specific to one arm.',
      'Use the same entity_key as the result values in this row, and never create a row only for this field.',
    ].join(' '),
  },
];

function isMissingDataField({ fieldName }: { fieldName: string }): boolean {
  return MISSING_DATA_FIELDS.some((field) => field.fieldName === fieldName.trim());
}

export function addMissingDataFields(rows: readonly SchemaEditorRow[], include: boolean): SchemaEditorRow[] {
  if (!include) return [...rows];
  const result = rows.filter((row) => !isMissingDataField(row));
  const last = result.map((row) => row.entityLevel).lastIndexOf('outcome_result');
  if (last === -1) return [...rows];
  // 抽出はセクション単位でも依頼が分かれるため、結果の項目と同じ依頼に入るようセクションをそろえる。
  const { section } = result[last]!;
  result.splice(last + 1, 0, ...MISSING_DATA_FIELDS.map((row) => ({ ...row, section })));
  return result;
}

export function keepCurrentMissingDataFields(
  rows: readonly SchemaEditorRow[],
  currentFields: readonly SchemaField[],
): SchemaEditorRow[] {
  // 再ドラフトで利用者の編集や削除を取り消さない。
  return [
    ...rows.filter((row) => !isMissingDataField(row)),
    ...currentFields.filter(isMissingDataField).map(schemaFieldToEditorRow),
  ];
}
