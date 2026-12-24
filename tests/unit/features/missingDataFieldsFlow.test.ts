import { buildAuditCsv } from '../../../src/features/export/buildAuditCsv';
import { buildResultsLongCsv } from '../../../src/features/export/buildResultsLongCsv';
import { buildStudyWideCsv } from '../../../src/features/export/buildStudyWideCsv';
import { parseCsv } from '../../../src/features/export/parseCsv';
import { buildDataDictionaryCsv } from '../../../src/features/export/rset/buildDataDictionaryCsv';
import { buildMaCsv } from '../../../src/features/export/rset/buildMaCsv';
import { expectedOutcomeCells, resolveOutcomesPerRequest } from '../../../src/features/extraction/outcomeChunking';
import { validateAiOutput } from '../../../src/features/extraction/validateAiOutput';
import { MISSING_DATA_FIELDS } from '../../../src/features/schema/presets/missingDataFields';
import { OUTCOME_TEMPLATE_BINARY } from '../../../src/features/schema/presets/outcomeTemplates';
import { buildTabModel } from '../../../src/features/verification/cells';
import { checkGroupConsistency, countGroupConsistencyCoverage } from '../../../src/features/verification/consistencyChecks';
import { isOutOfAllowedValues, parseAllowedValues } from '../../../src/features/verification/enumOptions';
import {
  makeDecision, makeEvidence, makeField, makeResultsDataRow, makeStudy, makeStudyDataRow,
} from './export/rset/testHelpers';

const fields = [...OUTCOME_TEMPLATE_BINARY, ...MISSING_DATA_FIELDS].map((row, fieldIndex) =>
  makeField({ ...row, fieldIndex, fieldId: 'f-' + row.fieldName, multiSelect: null }),
);
const binary = fields.slice(0, 2);
const studies = [makeStudy()];
const values = ['3', '12', 'locf', '15'];
const raw = fields.map((field, index) => ({
  field_id: field.fieldId,
  entity_key: 'outcome:mortality|arm:1',
  value: field.dataType === 'integer' ? Number(values[index]) : values[index],
  quote: 'Reported value: ' + values[index],
  page: 1,
  document_index: 1,
  not_reported: false,
  confidence: 'high',
}));

function extract() {
  const { items, rejected } = validateAiOutput(raw, fields, 1);
  expect(rejected).toEqual([]);
  return items.map(({ fieldId, entityKey, value, quote }) =>
    makeEvidence({ evidenceId: 'ev-' + fieldId, fieldId, entityKey, value, quote }),
  );
}

test('引用付きの欠測対応と欠測人数を抽出し、検証セルに値と選択肢を渡す', () => {
  const evidence = extract();
  expect(evidence.map((item) => item.quote)).toEqual(raw.map((item) => item.quote));
  const { cells } = buildTabModel('outcome_result', fields, evidence, []);
  expect(cells.map((cell) => cell.evidence?.value)).toEqual(values);
  expect(parseAllowedValues(cells[2]!.field)).toEqual(MISSING_DATA_FIELDS[0]!.allowedValues!.split('|'));
  expect(parseAllowedValues(cells[3]!.field)).toBeNull();
});

test('選択肢にない欠測対応は、ほかの単一選択の項目と同じく検証画面の許容値外の判定にかかる', () => {
  const handling = fields[2]!;
  expect(isOutOfAllowedValues(handling, 'unknown_method')).toBe(true);
  expect(isOutOfAllowedValues(handling, 'locf')).toBe(false);
});

function columnByField(csv: string, column: string) {
  const [header, ...rows] = parseCsv(csv);
  return Object.fromEntries(rows.map((row) => [row[header!.indexOf('field_name')]!, row[header!.indexOf(column)]]));
}

test('結果 long と監査 CSV に値を出力し、study wide では仕様どおり outcome_result を対象外にする', () => {
  const evidence = extract();
  const results = evidence.map(({ fieldId, entityKey, value }) =>
    makeResultsDataRow({ resultId: 'r-' + fieldId, fieldId, entityKey, value }),
  );
  const decisions = evidence.map(({ fieldId, entityKey, value }) => makeDecision({ fieldId, entityKey, value }));
  const runs = [{ runId: 'run-1', schemaVersion: 1, startedAt: '2026-07-01T00:00:00Z' }];
  const audit = buildAuditCsv(studies, decisions, evidence, runs, fields);
  const expected = Object.fromEntries(fields.map((field, i) => [field.fieldName, values[i]]));
  expect(columnByField(buildResultsLongCsv(studies, results, fields).csv, 'value')).toEqual(expected);
  expect(columnByField(audit.csv, 'decision_value')).toEqual(expected);
  expect(columnByField(audit.csv, 'ai_value')).toEqual(expected);
  const studyRows = [makeStudyDataRow()];
  expect(buildStudyWideCsv(studies, studyRows, fields).csv).toEqual(buildStudyWideCsv(studies, studyRows, []).csv);
});

test('R セットでは値と状態の末尾 2 列だけが増え、辞書に欠測対応の選択肢が載る', () => {
  const results = fields.map(({ fieldId }, i) => makeResultsDataRow({ fieldId, resultId: 'r-' + fieldId, value: values[i]! }));
  const before = buildMaCsv(studies, results.slice(0, 2), [], [], [], binary);
  const after = buildMaCsv(studies, results, [], [], [], fields);
  for (const key of ['csv', 'statusCsv'] as const) {
    const rows = parseCsv(after[key]);
    expect(rows[0]?.slice(-2)).toEqual(['outcome_missing_handling', 'outcome_missing_n']);
    expect(rows[1]?.slice(-2)).toEqual(key === 'csv' ? ['locf', '15'] : ['verified', 'verified']);
    expect(rows.map((row) => row.slice(0, -2))).toEqual(parseCsv(before[key]));
  }
  const dictionary = columnByField(buildDataDictionaryCsv(fields).csv, 'allowed_values');
  expect(dictionary.outcome_missing_handling).toBe(MISSING_DATA_FIELDS[0]!.allowedValues);
});

test('欠測人数が分母より大きくても整合性の集計は変わらず、イベント数の超過だけを警告する', () => {
  const evidence = extract();
  const group = buildTabModel('outcome_result', fields, evidence, []).groups[0]!;
  const before = buildTabModel('outcome_result', binary, evidence.slice(0, 2), []).groups[0]!;
  expect(checkGroupConsistency(group)).toEqual([]);
  expect(countGroupConsistencyCoverage(group)).toEqual(countGroupConsistencyCoverage(before));
  const invalid = evidence.map((item, i) => i === 0 ? { ...item, value: '13' } : item);
  const warnings = checkGroupConsistency(buildTabModel('outcome_result', fields, invalid, []).groups[0]!);
  expect(warnings.map((warning) => warning.cellKey).sort()).toEqual(group.cells.slice(0, 2).map((cell) => cell.cellKey).sort());
});

test('自動分割の見積もりはアウトカムごとに 2 項目 × 2 群増える', () => {
  const chunking = { outcomesPerRequest: 'auto' as const, outcomeIds: Array.from({ length: 6 }, (_, i) => 'outcome_' + i) };
  expect(expectedOutcomeCells(fields.length, 1) - expectedOutcomeCells(binary.length, 1)).toBe(4);
  expect(resolveOutcomesPerRequest(chunking, binary.length)).toBeNull();
  expect(resolveOutcomesPerRequest(chunking, fields.length)).toBe(1);
});
