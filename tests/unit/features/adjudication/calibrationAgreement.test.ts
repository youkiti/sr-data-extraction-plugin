// calibration の全ペア一致度を、通常の一致度レポートと同じ規則で検証する。
import type { Decision } from '../../../../src/domain/decision';
import { buildAdjudicationCells } from '../../../../src/features/adjudication/cellMatch';
import {
  buildAgreementReport,
  computeCalibrationAgreement,
  type CalibrationAgreementInput,
} from '../../../../src/features/adjudication/agreement';
import { decision, field, study } from '../review/reviewSetFixtures';

function studyRow(annotator: string, studyId: string, value: string | null): Decision {
  return decision({ annotator, studyId, value });
}
function resultRow(annotator: string, studyId: string, value: string): Decision {
  return decision({ annotator, studyId, value, fieldId: 'arm-field', entityKey: 'arm:1', annotatorType: 'human_independent' });
}
const a = 'a@example.com';
const b = 'b@example.com';
const c = 'c@example.com';
const empty: CalibrationAgreementInput = {
  sets: [{ setId: 'calibration', studyIds: ['s1', 's2'], reviewerEmails: [], seed: null, updatedBy: 'owner', updatedAt: 't0' }],
  studies: [],
  fields: [field()],
  armRows: [],
  evidenceByStudy: new Map(),
  outcomeList: null,
  decisions: [],
};

describe('calibration の全ペア一致度', () => {
  test('検証を終えていない組の study は集計から外す（issue #381）', () => {
    const studies = [
      study({ studyId: 's1', reviewSet: 'calibration' }),
      study({ studyId: 's2', reviewSet: 'calibration' }),
    ];
    const rows = [studyRow(a, 's1', '日本'), studyRow(b, 's1', '日本'), studyRow(a, 's2', '米国'), studyRow(b, 's2', '日本')];
    const result = computeCalibrationAgreement({
      ...empty,
      studies,
      decisions: [...rows.slice(0, 3), decision({ annotator: b, studyId: 's2', action: 'flag_consult' })],
    });
    expect(result.map(({ studyCount, agreementRate }) => ({ studyCount, agreementRate }))).toEqual([
      { studyCount: 1, agreementRate: 1 },
    ]);
  });

  test('3 名なら 3 ペアを昇順で返し、共存した study をプールして一致率と κ を算出する', () => {
    const studies = [
      study({ studyId: 's1', reviewSet: 'calibration' }),
      study({ studyId: 's2', reviewSet: 'calibration' }),
    ];
    const rows = [
      studyRow(c, 's1', '日本'),
      studyRow(b, 's1', '日本'),
      studyRow(a, 's1', '日本'),
      studyRow(a, 's2', '米国'),
      studyRow(b, 's2', '日本'),
      studyRow(c, 's2', '米国'),
    ];
    const input = { ...empty, studies, decisions: rows };
    const result = computeCalibrationAgreement(input);
    expect(result.map((pair) => pair.report.withAiStudyCount)).toEqual([2, 2, 2]);
    expect(result.map((pair) => pair.report.overall.withAiPairCount)).toEqual([2, 2, 2]);
    expect(
      result.map(({ annotatorA, annotatorB, studyCount, agreementRate, kappa }) => ({
        annotatorA,
        annotatorB,
        studyCount,
        agreementRate,
        kappa,
      })),
    ).toEqual([
      { annotatorA: a, annotatorB: b, studyCount: 2, agreementRate: 0.5, kappa: 0 },
      { annotatorA: a, annotatorB: c, studyCount: 2, agreementRate: 1, kappa: 1 },
      { annotatorA: b, annotatorB: c, studyCount: 2, agreementRate: 0.5, kappa: 0 },
    ]);
    const currentRow = (studyId: string, annotator: string) => ({
      studyId, annotator, annotatorType: 'human_with_ai' as const, schemaVersion: 1,
      runId: null, updatedAt: 't0',
      values: { country: rows.find((r) => r.studyId === studyId && r.annotator === annotator)!.value },
    });
    const expected = buildAgreementReport(
      input.fields,
      studies.map((s) => ({
        studyId: s.studyId,
        studyLabel: s.studyLabel,
        bothWithAi: true,
        cells: buildAdjudicationCells(
          input.fields,
          currentRow(s.studyId, a),
          currentRow(s.studyId, b),
          [],
          [],
        ),
      })),
    );
    expect(result[0]?.report).toEqual(expected);
  });

  test('2 名の study と long 行・判定履歴を使い、共存しないペアと対象外の行を除く', () => {
    const studies = [
      study({ studyId: 's1', reviewSet: 'calibration' }),
      study({ studyId: 's2', reviewSet: 'calibration' }),
      study({ studyId: 'solo', reviewSet: 'calibration' }),
      study({ studyId: 'empty', reviewSet: 'calibration' }),
      study({ studyId: 'group', reviewSet: 'group-1' }),
      study({ studyId: 'unassigned' }),
    ];
    const input = {
      ...empty,
      studies,
      fields: [field(), field({ fieldId: 'arm-field', fieldName: 'count', entityLevel: 'arm' })],
      decisions: [
        studyRow(a, 's1', ' 日本 '),
        studyRow(b, 's1', '日本'),
        { ...studyRow('ai', 's1', '無視'), annotatorType: 'ai' as const },
        { ...studyRow('consensus', 's1', '無視'), annotatorType: 'consensus' as const },
        studyRow('別人', 'group', '無視'),
        studyRow(c, 'solo', '日本'),
        resultRow(a, 's2', '10'), resultRow(b, 's2', '10'),
        decision({ annotator: a, studyId: 's2', value: null }),
        decision({ annotator: b, studyId: 's2', value: null }),
      ],
    };
    const result = computeCalibrationAgreement(input);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      annotatorA: a,
      annotatorB: b,
      studyCount: 2,
      agreementRate: 1,
      kappa: 1,
    });
    expect(result[0]?.report.overall.pairCount).toBe(2);
  });

  test('共通 study の数をペアごとに数え、未入力セルは一致率の分母から除く', () => {
    const input = {
      ...empty,
      studies: [
        study({ studyId: 's1', reviewSet: 'calibration' }),
        study({ studyId: 's2', reviewSet: 'calibration' }),
      ],
      decisions: [
        studyRow(a, 's1', '日本'),
        studyRow(b, 's1', '日本'),
        studyRow(c, 's1', null),
        studyRow(b, 's2', '米国'),
        studyRow(c, 's2', '米国'),
      ],
    };
    expect(
      computeCalibrationAgreement(input).map(
        ({ annotatorA, annotatorB, studyCount, agreementRate, kappa }) => ({
          annotatorA,
          annotatorB,
          studyCount,
          agreementRate,
          kappa,
        }),
      ),
    ).toEqual([
      { annotatorA: a, annotatorB: b, studyCount: 1, agreementRate: 1, kappa: null },
      { annotatorA: a, annotatorB: c, studyCount: 1, agreementRate: null, kappa: null },
      { annotatorA: b, annotatorB: c, studyCount: 2, agreementRate: 1, kappa: null },
    ]);
  });

  test('完了後の訂正は較正の一致率に反映しない', () => {
    const input = {
      ...empty,
      studies: [study({ reviewSet: 'calibration' })],
      decisions: [
        studyRow(a, 's1', '古い値'),
        studyRow(b, 's1', '日本'),
        { ...studyRow(a, 's1', '日本'), decidedAt: 't1' },
      ],
    };
    expect(computeCalibrationAgreement(input)[0]?.agreementRate).toBe(0);
  });

  test('共通 study のない annotator はペアを作らず、calibration がなければ空配列', () => {
    expect(computeCalibrationAgreement(empty)).toEqual([]);
    expect(
      computeCalibrationAgreement({
        ...empty,
        studies: [study({ reviewSet: 'group-1' })],
        sets: [],
        decisions: [studyRow(a, 's1', '日本'), studyRow(b, 's1', '日本')],
      }),
    ).toEqual([]);
    expect(
      computeCalibrationAgreement({
        ...empty,
        studies: [
          study({ reviewSet: 'calibration' }),
          study({ studyId: 's2', reviewSet: 'calibration' }),
        ],
        decisions: [studyRow(a, 's1', '日本'), studyRow(b, 's2', '米国')],
      }),
    ).toEqual([]);
  });
});

test.each([false, true])(
  '保存した群対応で逆順の群を比較する（判定メモあり=%s）',
  (withNote) => {
    const results = [
      resultRow(a, 's1', '10'),
      { ...resultRow(a, 's1', '20'), entityKey: 'arm:2' },
      resultRow(b, 's1', '20'),
      { ...resultRow(b, 's1', '10'), entityKey: 'arm:2' },
      resultRow(c, 's1', '10'),
      { ...resultRow(c, 's1', '20'), entityKey: 'arm:2' },
    ];
    const input = {
      ...empty,
      studies: [study({ reviewSet: 'calibration' })],
      fields: [field({ fieldId: 'arm-field', entityLevel: 'arm' })],
      decisions: results.map((row) => ({ ...row, note: withNote ? 'メモ' : null })),
    };
    expect(computeCalibrationAgreement(input)[0]?.agreementRate).toBe(0);
    const mapped = {
      ...input,
      armRemaps: new Map([
        [
          's1',
          {
            annotatorA: a,
            annotatorB: b,
            remap: new Map([
              ['arm:1', 'arm:2'],
              ['arm:2', 'arm:1'],
            ]),
          },
        ],
      ]),
    };
    expect(computeCalibrationAgreement(mapped).map((pair) => pair.agreementRate)).toEqual([
      1, 1, 0,
    ]);
    expect(
      computeCalibrationAgreement({
        ...mapped,
        armRemaps: new Map([['s1', { ...mapped.armRemaps.get('s1')!, annotatorA: 'unknown' }]]),
      })[0]?.agreementRate,
    ).toBe(0);
    expect(
      computeCalibrationAgreement({
        ...mapped,
        armRemaps: new Map([
          ['s1', { annotatorA: b, annotatorB: a, remap: mapped.armRemaps.get('s1')!.remap }],
        ]),
      })[0]?.agreementRate,
    ).toBe(1);
  },
);


test('Studies の担当列が group でも calibration の所属記録で集計する', () => {
  const input = { ...empty, studies: [study({ reviewSet: 'group-9' })], decisions: [studyRow(a, 's1', '日本'), studyRow(b, 's1', '日本')] };
  expect(computeCalibrationAgreement(input)[0]?.agreementRate).toBe(1);
  expect(computeCalibrationAgreement({ ...input, sets: [] })).toEqual([]);
});
