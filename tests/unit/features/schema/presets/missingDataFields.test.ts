import {
  addMissingDataFields,
  keepCurrentMissingDataFields,
  MISSING_DATA_FIELDS,
} from '../../../../../src/features/schema/presets/missingDataFields';
import { OUTCOME_TEMPLATE_BINARY } from '../../../../../src/features/schema/presets/outcomeTemplates';
import { schemaFieldToEditorRow } from '../../../../../src/features/schema/redraftDiff';
import { validateEditorRows } from '../../../../../src/features/schema/validateField';
import { makeField } from '../../export/rset/testHelpers';

const events = OUTCOME_TEMPLATE_BINARY[0]!;
const total = OUTCOME_TEMPLATE_BINARY[1]!;
const study = { ...events, fieldName: 'design', entityLevel: 'study' as const };
const arm = { ...events, fieldName: 'group_size', entityLevel: 'arm' as const };
const duplicates = [
  { ...study, fieldName: ' outcome_missing_handling ' },
  { ...events, fieldName: 'outcome_missing_n' },
];

test('欠測項目の定義と抽出時の制約', () => {
  expect(validateEditorRows(MISSING_DATA_FIELDS)).toEqual([]);
  expect(MISSING_DATA_FIELDS.map((row) => row.fieldName)).toEqual(['outcome_missing_handling', 'outcome_missing_n']);
  const handling = MISSING_DATA_FIELDS[0]!;
  expect(handling.allowedValues).toBe('complete_case|locf|bocf|multiple_imputation|other_imputation|likelihood_no_imputation|missing_as_event|missing_as_non_event|no_missing|other|unclear');
  expect(handling.extractionInstruction).toContain('intention-to-treat');
  expect(handling.extractionInstruction).toContain('sensitivity analysis');
  // 抽出プロンプトの「結果に裏付けが無ければ not_reported」の規則で、Methods だけの記載が落ちるのを防ぐ
  expect(handling.extractionInstruction).toContain("A statement in this study's Methods that covers this analysis is sufficient support");
  expect(MISSING_DATA_FIELDS[1]!.extractionInstruction).toContain('Never calculate');
  for (const row of MISSING_DATA_FIELDS) {
    expect(row.extractionInstruction).toContain('not_reported');
    expect(row).toMatchObject({ example: null, required: false, aiGenerated: true, allowDerivation: false });
    expect(row).not.toHaveProperty('consistencyRole');
  }
});

test('初回は同名の提案を除き、最後の結果の直後に固定項目のコピーを挿入する', () => {
  const rows = [events, ...duplicates, study, total, arm, study];
  const before = rows.map((row) => ({ ...row }));
  const result = addMissingDataFields(rows, true);
  expect(result).toEqual([events, study, total, ...MISSING_DATA_FIELDS, arm, study]);
  expect(result[3]).not.toBe(MISSING_DATA_FIELDS[0]);
  expect(result[4]).not.toBe(MISSING_DATA_FIELDS[1]);
  expect(rows).toEqual(before);
});

test('追加する項目のセクションを、直前の結果の項目にそろえる', () => {
  const result = addMissingDataFields([events, { ...total, section: 'results' }, arm], true);
  expect(result.slice(2, 4).map((row) => row.section)).toEqual(['results', 'results']);
});

test('追加指定がないか、欠測以外の結果がなければ元の行を保つ', () => {
  expect(addMissingDataFields([events, ...duplicates], false)).toEqual([events, ...duplicates]);
  expect(addMissingDataFields([study, arm], true)).toEqual([study, arm]);
  expect(addMissingDataFields(duplicates, true)).toEqual(duplicates);
});

test('再ドラフトは削除を尊重し、編集済みの項目を現行順で末尾に残す', () => {
  const rows = [...duplicates, events];
  const current = MISSING_DATA_FIELDS.map((row) => makeField({
    ...row, fieldName: ' ' + row.fieldName + ' ', fieldId: row.fieldName, multiSelect: null, fieldLabel: '編集済み',
  })).reverse();
  const before = current.map((field) => ({ ...field }));
  for (const kept of [[], current.slice(0, 1), current]) {
    expect(keepCurrentMissingDataFields(rows, [makeField(), ...kept])).toEqual([
      events, ...kept.map(schemaFieldToEditorRow),
    ]);
  }
  expect(current).toEqual(before);
  expect(rows).toEqual([...duplicates, events]);
});
