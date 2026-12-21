import { NOT_REPORTED_TOKEN } from '../../../../src/domain/annotation';
import { PRESET_CONSISTENCY_ROLES, type ConsistencyRole, type ConsistencyRoleGroup } from '../../../../src/domain/consistencyRole';
import type { Evidence } from '../../../../src/domain/evidence';
import type { FieldDataType, SchemaField } from '../../../../src/domain/schemaField';
import {
  checkGroupConsistency,
  collectConsistencyWarnings,
  collectConsistencyCoverage,
  countGroupConsistencyCoverage,
  hasConsistencyTargetFields,
  type ConsistencyWarning,
} from '../../../../src/features/verification/consistencyChecks';
import type { CellGroup, TabModel, VerificationCell } from '../../../../src/features/verification/cells';
import { cellKeyOf, emptyCellState, type CellState } from '../../../../src/features/verification/cellState';

const ENTITY_KEY = 'outcome:pain|arm:1';

function makeField(fieldName: string, dataType: FieldDataType): SchemaField {
  return {
    maxQuotes: null,
    multiSelect: null,
    schemaVersion: 1,
    fieldId: `f-${fieldName}`,
    fieldIndex: 1,
    section: 'outcomes',
    fieldName,
    fieldLabel: fieldName,
    entityLevel: 'outcome_result',
    dataType,
    unit: null,
    allowedValues: null,
    required: false,
    extractionInstruction: '',
    example: null,
    aiGenerated: false,
    note: null,
  };
}

function makeEvidence(fieldId: string, value: string): Evidence {
  return {
    quoteTheme: null,
    quoteSeq: null,
    section: null,
    evidenceId: `ev-${fieldId}`,
    runId: 'run-1',
    studyId: 'study-1',
    documentId: 'doc-1',
    fieldId,
    entityKey: ENTITY_KEY,
    value,
    notReported: value === NOT_REPORTED_TOKEN,
    quote: null,
    page: null,
    confidence: 'high',
    anchorStatus: null,
    bboxPage: null,
    bbox: null,
    relocatedFrom: null,
  };
}

/**
 * 手組みの VerificationCell。aiValue は Evidence.value（null は「AI 抽出なし」）、
 * stateValue を渡すと判定確定値（cell.state.value）を AI 値より優先させる。
 * entityKey は別グループ（別 outcome インスタンス）を作るときだけ明示する
 * （cellKeyOf は fieldId × entityKey で決まるため、同一 entityKey の使い回しは cellKey 衝突を招く）
 */
function makeCell(
  fieldName: string,
  dataType: FieldDataType,
  aiValue: string | null,
  stateValue?: string | null,
  entityKey: string = ENTITY_KEY,
): VerificationCell {
  const field = makeField(fieldName, dataType);
  const evidence = aiValue === null ? null : { ...makeEvidence(field.fieldId, aiValue), entityKey };
  const state: CellState =
    stateValue === undefined ? emptyCellState() : { status: 'edit', value: stateValue, stack: [] };
  return { cellKey: cellKeyOf(field.fieldId, entityKey), field, entityKey, evidence, quotes: [], state };
}

function group(cells: VerificationCell[]): CellGroup {
  return { heading: 'pain', cells };
}

/** cellKey の昇順でソートした警告（順不同の比較を簡単にする） */
function sortedByCellKey(warnings: ConsistencyWarning[]): ConsistencyWarning[] {
  return [...warnings].sort((a, b) => a.cellKey.localeCompare(b.cellKey));
}

describe('checkGroupConsistency', () => {
  describe('値の解決（優先順・スキップ条件）', () => {
    test('判定確定値（state.value）が AI 抽出値より優先して評価される', () => {
      // AI 値は 5（矛盾しない）だが、人間が 20 に修正しているので 20 で評価する
      const events = makeCell('outcome_events', 'integer', '5', '20');
      const total = makeCell('outcome_total', 'integer', '12');
      const warnings = checkGroupConsistency(group([events, total]));
      expect(warnings).toHaveLength(2);
      expect(warnings.every((w) => w.message.includes('20'))).toBe(true);
    });

    test('AI 値・判定ともに値なし（null）のセルはスキップする', () => {
      const events = makeCell('outcome_events', 'integer', null);
      const total = makeCell('outcome_total', 'integer', '12');
      expect(checkGroupConsistency(group([events, total]))).toEqual([]);
    });

    test('NOT_REPORTED（NR）は値なしとして扱いスキップする', () => {
      const events = makeCell('outcome_events', 'integer', NOT_REPORTED_TOKEN);
      const total = makeCell('outcome_total', 'integer', '12');
      expect(checkGroupConsistency(group([events, total]))).toEqual([]);
    });

    test('数値としてパースできない文字列（テキスト・範囲表記）はスキップする', () => {
      const events = makeCell('outcome_events', 'integer', 'about 12');
      const total = makeCell('outcome_total', 'integer', '5');
      expect(checkGroupConsistency(group([events, total]))).toEqual([]);
    });

    test('指数表記もパース対象外としてスキップする', () => {
      const events = makeCell('outcome_events', 'integer', '1e2');
      const total = makeCell('outcome_total', 'integer', '5');
      expect(checkGroupConsistency(group([events, total]))).toEqual([]);
    });

    test('フィールド自体が group に無ければスキップする', () => {
      const total = makeCell('outcome_total', 'integer', '5');
      expect(checkGroupConsistency(group([total]))).toEqual([]);
    });
  });

  describe('B1: outcome_events ≤ outcome_total', () => {
    test('違反: events > total', () => {
      const events = makeCell('outcome_events', 'integer', '13');
      const total = makeCell('outcome_total', 'integer', '12');
      const warnings = checkGroupConsistency(group([events, total]));
      expect(warnings).toHaveLength(2);
      expect(warnings.map((w) => w.cellKey).sort()).toEqual([events.cellKey, total.cellKey].sort());
      expect(warnings.every((w) => w.message.includes('を超えています'))).toBe(true);
      // 両セルに同一メッセージが付く（1 つの違反 = 関与した全セルへ同じメッセージ）
      expect(warnings[0]?.message).toBe(warnings[1]?.message);
    });

    test('適合: events ≤ total', () => {
      const events = makeCell('outcome_events', 'integer', '10');
      const total = makeCell('outcome_total', 'integer', '12');
      expect(checkGroupConsistency(group([events, total]))).toEqual([]);
    });

    test('境界: events === total は違反ではない', () => {
      const events = makeCell('outcome_events', 'integer', '12');
      const total = makeCell('outcome_total', 'integer', '12');
      expect(checkGroupConsistency(group([events, total]))).toEqual([]);
    });

    test('整数フィールドは丸めなしの正確値で比較する（events=13 > total=12 は必ず違反）', () => {
      // dataType が float なら区間の重なりで許容されうる差でも、integer は区間幅 0 のため必ず検出する
      const events = makeCell('outcome_events', 'integer', '13');
      const total = makeCell('outcome_total', 'integer', '12');
      expect(checkGroupConsistency(group([events, total]))).toHaveLength(2);
    });
  });

  describe('B2: outcome_events ≥ 0、outcome_total ≥ 0', () => {
    test('events が負なら警告する', () => {
      const events = makeCell('outcome_events', 'integer', '-3');
      const warnings = checkGroupConsistency(group([events]));
      expect(warnings).toEqual([{ cellKey: events.cellKey, message: expect.stringContaining('負の値') }]);
    });

    test('total が負なら警告する', () => {
      const total = makeCell('outcome_total', 'integer', '-1');
      const warnings = checkGroupConsistency(group([total]));
      expect(warnings).toEqual([{ cellKey: total.cellKey, message: expect.stringContaining('負の値') }]);
    });

    test('0 以上は適合', () => {
      const events = makeCell('outcome_events', 'integer', '0');
      const total = makeCell('outcome_total', 'integer', '0');
      expect(checkGroupConsistency(group([events, total]))).toEqual([]);
    });
  });

  describe('C1 と B2_total: outcome_sd ≥ 0、outcome_se ≥ 0、outcome_n ≥ 0', () => {
    test('sd が負なら警告する', () => {
      const sd = makeCell('outcome_sd', 'float', '-1.2');
      expect(checkGroupConsistency(group([sd]))).toEqual([
        { cellKey: sd.cellKey, message: expect.stringContaining('負の値') },
      ]);
    });

    test('se が負なら警告する', () => {
      const se = makeCell('outcome_se', 'float', '-0.5');
      expect(checkGroupConsistency(group([se]))).toEqual([
        { cellKey: se.cellKey, message: expect.stringContaining('負の値') },
      ]);
    });

    test('n が負なら警告する', () => {
      const n = makeCell('outcome_n', 'integer', '-5');
      expect(checkGroupConsistency(group([n]))).toEqual([
        { cellKey: n.cellKey, message: expect.stringContaining('負の値') },
      ]);
    });

    test('sd/se/n が非負なら適合', () => {
      const sd = makeCell('outcome_sd', 'float', '1.1');
      const se = makeCell('outcome_se', 'float', '0.3');
      const n = makeCell('outcome_n', 'integer', '20');
      expect(checkGroupConsistency(group([sd, se, n]))).toEqual([]);
    });
  });

  describe('C2: outcome_se < outcome_sd（n が存在して n ≥ 2 のときのみ）', () => {
    test('丸め境界: sd="1.0"（区間 [0.95,1.05]）と se="1.05"（区間 [1.045,1.055]）は矛盾しない', () => {
      // lo(se)=1.045 ≤ hi(sd)=1.05 なので警告しない（丸めで説明できる見かけの矛盾）
      const sd = makeCell('outcome_sd', 'float', '1.0');
      const se = makeCell('outcome_se', 'float', '1.05');
      const n = makeCell('outcome_n', 'integer', '4');
      expect(checkGroupConsistency(group([sd, se, n]))).toEqual([]);
    });

    test('se="1.2" は区間が重ならず矛盾する', () => {
      const sd = makeCell('outcome_sd', 'float', '1.0');
      const se = makeCell('outcome_se', 'float', '1.2');
      const n = makeCell('outcome_n', 'integer', '4');
      const warnings = sortedByCellKey(checkGroupConsistency(group([sd, se, n])));
      expect(warnings.map((w) => w.cellKey)).toEqual([se.cellKey, sd.cellKey].sort());
      expect(warnings[0]?.message).toContain('標準誤差');
    });

    test('n が存在しない場合は適用しない', () => {
      const sd = makeCell('outcome_sd', 'float', '1.0');
      const se = makeCell('outcome_se', 'float', '5.0');
      expect(checkGroupConsistency(group([sd, se]))).toEqual([]);
    });

    test('n < 2 の場合は適用しない（n=1 では SE = SD の定義上そもそも比較対象外）', () => {
      const sd = makeCell('outcome_sd', 'float', '1.0');
      const se = makeCell('outcome_se', 'float', '5.0');
      const n = makeCell('outcome_n', 'integer', '1');
      expect(checkGroupConsistency(group([sd, se, n]))).toEqual([]);
    });
  });

  describe('C3: outcome_ci_lower ≤ outcome_ci_upper', () => {
    test('違反: 下限 > 上限', () => {
      const lower = makeCell('outcome_ci_lower', 'float', '5.7');
      const upper = makeCell('outcome_ci_upper', 'float', '4.7');
      expect(checkGroupConsistency(group([lower, upper]))).toHaveLength(2);
    });

    test('適合: 下限 ≤ 上限', () => {
      const lower = makeCell('outcome_ci_lower', 'float', '4.7');
      const upper = makeCell('outcome_ci_upper', 'float', '5.7');
      expect(checkGroupConsistency(group([lower, upper]))).toEqual([]);
    });
  });

  describe('C4: outcome_ci_lower ≤ outcome_mean ≤ outcome_ci_upper（3 値そろったとき）', () => {
    test('違反: mean が下限を下回る', () => {
      const lower = makeCell('outcome_ci_lower', 'float', '4.7');
      const mean = makeCell('outcome_mean', 'float', '4.0');
      const upper = makeCell('outcome_ci_upper', 'float', '5.7');
      const warnings = checkGroupConsistency(group([lower, mean, upper]));
      expect(warnings.map((w) => w.cellKey).sort()).toEqual([lower.cellKey, mean.cellKey].sort());
    });

    test('違反: mean が上限を上回る', () => {
      const lower = makeCell('outcome_ci_lower', 'float', '4.7');
      const mean = makeCell('outcome_mean', 'float', '6.0');
      const upper = makeCell('outcome_ci_upper', 'float', '5.7');
      const warnings = checkGroupConsistency(group([lower, mean, upper]));
      expect(warnings.map((w) => w.cellKey).sort()).toEqual([mean.cellKey, upper.cellKey].sort());
    });

    test('適合: 下限 ≤ mean ≤ 上限', () => {
      const lower = makeCell('outcome_ci_lower', 'float', '4.7');
      const mean = makeCell('outcome_mean', 'float', '5.2');
      const upper = makeCell('outcome_ci_upper', 'float', '5.7');
      expect(checkGroupConsistency(group([lower, mean, upper]))).toEqual([]);
    });

    test('3 値のうち 1 つでも欠けていれば適用しない（mean のみ・CI なし）', () => {
      const mean = makeCell('outcome_mean', 'float', '100');
      const upper = makeCell('outcome_ci_upper', 'float', '5.7');
      // 下限が無いため C4 は不成立（C3 も下限がないため不成立）。何も警告しない
      expect(checkGroupConsistency(group([mean, upper]))).toEqual([]);
    });
  });

  describe('C5: outcome_q1 ≤ outcome_median ≤ outcome_q3（3 値そろったとき）', () => {
    test('違反: median が q1 を下回る', () => {
      const q1 = makeCell('outcome_q1', 'float', '3.8');
      const median = makeCell('outcome_median', 'float', '3.0');
      const q3 = makeCell('outcome_q3', 'float', '6.1');
      const warnings = checkGroupConsistency(group([q1, median, q3]));
      expect(warnings.map((w) => w.cellKey).sort()).toEqual([q1.cellKey, median.cellKey].sort());
    });

    test('違反: median が q3 を上回る', () => {
      const q1 = makeCell('outcome_q1', 'float', '3.8');
      const median = makeCell('outcome_median', 'float', '7.0');
      const q3 = makeCell('outcome_q3', 'float', '6.1');
      const warnings = checkGroupConsistency(group([q1, median, q3]));
      expect(warnings.map((w) => w.cellKey).sort()).toEqual([median.cellKey, q3.cellKey].sort());
    });

    test('適合: q1 ≤ median ≤ q3', () => {
      const q1 = makeCell('outcome_q1', 'float', '3.8');
      const median = makeCell('outcome_median', 'float', '4.9');
      const q3 = makeCell('outcome_q3', 'float', '6.1');
      expect(checkGroupConsistency(group([q1, median, q3]))).toEqual([]);
    });

    test('3 値そろわなければ適用しない（q3 なし）', () => {
      const q1 = makeCell('outcome_q1', 'float', '3.8');
      const median = makeCell('outcome_median', 'float', '100');
      expect(checkGroupConsistency(group([q1, median]))).toEqual([]);
    });
  });

  describe('C6: min/max との整合性', () => {
    test('違反: min > q1', () => {
      const min = makeCell('outcome_min', 'float', '4.0');
      const q1 = makeCell('outcome_q1', 'float', '3.8');
      expect(checkGroupConsistency(group([min, q1]))).toHaveLength(2);
    });

    test('違反: q3 > max', () => {
      // 丸め許容幅（±0.05）を超える差を付けて、区間演算でも矛盾する組み合わせにする
      const q3 = makeCell('outcome_q3', 'float', '9.8');
      const max = makeCell('outcome_max', 'float', '9.4');
      expect(checkGroupConsistency(group([q3, max]))).toHaveLength(2);
    });

    test('違反: median が min〜max の範囲外（3 値そろったときだけ適用）', () => {
      const min = makeCell('outcome_min', 'float', '1.2');
      const median = makeCell('outcome_median', 'float', '20');
      const max = makeCell('outcome_max', 'float', '9.4');
      const warnings = checkGroupConsistency(group([min, median, max]));
      expect(warnings.map((w) => w.cellKey).sort()).toEqual([max.cellKey, median.cellKey].sort());
    });

    test('median のみで min/max が無ければ C6 の当該部分は適用しない', () => {
      const median = makeCell('outcome_median', 'float', '20');
      expect(checkGroupConsistency(group([median]))).toEqual([]);
    });

    test('違反: mean が min〜max の範囲外（3 値そろったときだけ適用）', () => {
      const min = makeCell('outcome_min', 'float', '1.2');
      const mean = makeCell('outcome_mean', 'float', '-5');
      const max = makeCell('outcome_max', 'float', '9.4');
      const warnings = checkGroupConsistency(group([min, mean, max]));
      expect(warnings.map((w) => w.cellKey).sort()).toEqual([mean.cellKey, min.cellKey].sort());
    });

    test('違反: min > max', () => {
      const min = makeCell('outcome_min', 'float', '10');
      const max = makeCell('outcome_max', 'float', '9.4');
      expect(checkGroupConsistency(group([min, max]))).toHaveLength(2);
    });

    test('適合: min ≤ q1、q3 ≤ max、min ≤ median ≤ max、min ≤ mean ≤ max、min ≤ max がすべて成立', () => {
      const min = makeCell('outcome_min', 'float', '1.2');
      const q1 = makeCell('outcome_q1', 'float', '3.8');
      const median = makeCell('outcome_median', 'float', '4.9');
      const q3 = makeCell('outcome_q3', 'float', '6.1');
      const max = makeCell('outcome_max', 'float', '9.4');
      const mean = makeCell('outcome_mean', 'float', '5.2');
      expect(checkGroupConsistency(group([min, q1, median, q3, max, mean]))).toEqual([]);
    });
  });

  describe('C7: 0 < outcome_ci_level < 100（正確値比較）', () => {
    test('違反: 0 以下', () => {
      const level = makeCell('outcome_ci_level', 'float', '0');
      expect(checkGroupConsistency(group([level]))).toEqual([
        { cellKey: level.cellKey, message: expect.stringContaining('0 〜 100') },
      ]);
    });

    test('違反: 100 以上', () => {
      const level = makeCell('outcome_ci_level', 'float', '100');
      expect(checkGroupConsistency(group([level]))).toHaveLength(1);
    });

    test('適合: 95', () => {
      const level = makeCell('outcome_ci_level', 'float', '95');
      expect(checkGroupConsistency(group([level]))).toEqual([]);
    });
  });
});

describe('collectConsistencyWarnings', () => {
  test('複数グループの警告を cellKey → メッセージ列へ集約する', () => {
    const otherEntityKey = 'outcome:mortality|arm:1';
    const events1 = makeCell('outcome_events', 'integer', '13');
    const total1 = makeCell('outcome_total', 'integer', '12');
    const events2 = makeCell('outcome_events', 'integer', '3', undefined, otherEntityKey);
    const total2 = makeCell('outcome_total', 'integer', '5', undefined, otherEntityKey);
    const model: TabModel = {
      groups: [group([events1, total1]), { heading: 'other', cells: [events2, total2] }],
      cells: [events1, total1, events2, total2],
    };
    const result = collectConsistencyWarnings(model);
    expect(result.size).toBe(2);
    expect(result.get(events1.cellKey)).toEqual([expect.stringContaining('を超えています')]);
    expect(result.get(total1.cellKey)).toEqual(result.get(events1.cellKey));
    expect(result.has(events2.cellKey)).toBe(false);
    expect(result.has(total2.cellKey)).toBe(false);
  });

  test('1 セルに複数の違反があれば全メッセージが並ぶ', () => {
    // events が負（B2 違反）かつ total を超過（B1 違反）の 2 重違反
    const events = makeCell('outcome_events', 'integer', '-5');
    const total = makeCell('outcome_total', 'integer', '-10');
    const model: TabModel = { groups: [group([events, total])], cells: [events, total] };
    const messages = collectConsistencyWarnings(model).get(events.cellKey);
    expect(messages).toHaveLength(2);
    expect(messages?.some((m) => m.includes('負の値'))).toBe(true);
    expect(messages?.some((m) => m.includes('を超えています'))).toBe(true);
  });

  test('違反が無ければ空の Map', () => {
    const events = makeCell('outcome_events', 'integer', '3');
    const total = makeCell('outcome_total', 'integer', '5');
    const model: TabModel = { groups: [group([events, total])], cells: [events, total] };
    expect(collectConsistencyWarnings(model)).toEqual(new Map());
  });

  test('study タブ等、outcome_* フィールドを持たないタブは自然に空になる（entity_level の絞り込み不要）', () => {
    const unrelated = makeCell('sample_size_total', 'integer', '9999999');
    const model: TabModel = {
      groups: [{ heading: 'methods', cells: [unrelated] }],
      cells: [unrelated],
    };
    expect(collectConsistencyWarnings(model)).toEqual(new Map());
  });
});

describe('整合性チェックの適用状況', () => {
  test('14 項目が数値なら n が 1 でも C2 を含めて 15 規則を適用する', () => {
    const cells = [...PRESET_CONSISTENCY_ROLES.keys()].map((name) => makeCell(name, 'integer', ' 1 '));
    const result = countGroupConsistencyCoverage(group(cells));
    expect(result).toMatchObject({ applied: 15, insufficient: 0, notApplicable: 0, unreadableFields: [] });
    expect(result.rules).toHaveLength(15);
    expect(result.rules).toContainEqual({ group: null, id: 'C2', status: 'applied' });
  });

  test('項目が欠ければ対象外。空欄と未報告は材料不足にだけ数える', () => {
    const result = countGroupConsistencyCoverage(group([
      makeCell('outcome_events', 'integer', null),
      makeCell('outcome_total', 'integer', '10', NOT_REPORTED_TOKEN),
      makeCell('outcome_sd', 'float', '  '),
      makeCell('outcome_se', 'float', '文字', ' +2.5 '),
    ]));
    expect(result).toMatchObject({ applied: 1, insufficient: 5, notApplicable: 9, unreadableFields: [] });
    expect(result.rules).toContainEqual({ group: null, id: 'B1', status: 'insufficient' });
    // C2 も解析対象数の役割を参照するため、outcome_total があれば対象になる（#628）。
    expect(result.rules).toContainEqual({ group: null, id: 'C2', status: 'insufficient' });
    expect(result.rules).toContainEqual({ group: null, id: 'C1_se', status: 'applied' });
  });

  test('数値でない平均値を使う規則がすべて対象外なら、平均値を名指ししない', () => {
    const result = countGroupConsistencyCoverage(group([
      makeCell('outcome_sd', 'float', '2'),
      makeCell('outcome_mean', 'float', '1e3'),
    ]));
    expect(result).toMatchObject({ applied: 1, insufficient: 0, unreadableFields: [] });
    expect(result.rules).toContainEqual({ group: null, id: 'C1_sd', status: 'applied' });
  });

  test('総数を数値として読めずに 2 規則が材料不足なら、総数を 1 回だけ示す', () => {
    const total = makeCell('outcome_total', 'integer', '1e3');
    const result = countGroupConsistencyCoverage(group([total, makeCell('outcome_events', 'integer', '2')]));
    expect(result).toMatchObject({ applied: 1, insufficient: 2 });
    expect(result.rules).toContainEqual({ group: null, id: 'B1', status: 'insufficient' });
    expect(result.rules).toContainEqual({ group: null, id: 'B2_total', status: 'insufficient' });
    expect(result.unreadableFields).toEqual([
      { cellKey: total.cellKey, fieldName: 'outcome_total', label: 'outcome_total', raw: '1e3' },
    ]);
  });

  test('数値でない値は複数規則に使われてもセル順に 1 回ずつ示す', () => {
    const total = makeCell('outcome_total', 'integer', ' 1e3 ');
    const events = makeCell('outcome_events', 'integer', '2', ' 不明 ');
    const result = countGroupConsistencyCoverage(group([
      total, makeCell('other', 'text', '除外'), events, total,
    ]));
    expect(result).toMatchObject({ applied: 0, insufficient: 3, notApplicable: 12 });
    expect(result.unreadableFields).toEqual([
      { cellKey: total.cellKey, fieldName: 'outcome_total', label: 'outcome_total', raw: '1e3' },
      { cellKey: events.cellKey, fieldName: 'outcome_events', label: 'outcome_events', raw: '不明' },
    ]);
  });

  test('空のグループを飛ばし、各行の entityKey で引ける。項目名は完全一致で調べる', () => {
    const other = makeCell('outcome_sd_alt', 'float', '3');
    const sd = makeCell('outcome_sd', 'float', '2', undefined, 'outcome:pain|arm:2');
    const model = { groups: [group([]), group([other]), group([sd])], cells: [other, sd] };
    const coverage = collectConsistencyCoverage(model);
    expect([...coverage.keys()]).toEqual([ENTITY_KEY, sd.entityKey]);
    expect(coverage.get(ENTITY_KEY)?.notApplicable).toBe(15);
    expect(coverage.get(sd.entityKey)?.applied).toBe(1);
    expect(hasConsistencyTargetFields(model)).toBe(true);
    expect(hasConsistencyTargetFields({ groups: [group([other])], cells: [other] })).toBe(false);
  });
});

function assigned(name: string, value: string, role: ConsistencyRole, arm: ConsistencyRoleGroup = null,
  dataType: FieldDataType = 'integer'): VerificationCell {
  const cell = makeCell(name, dataType, value);
  cell.field.consistencyRole = { role, group: arm };
  return cell;
}

test.each([null, '  ', NOT_REPORTED_TOKEN])('総数が空（%s）なら連続アウトカムの人数で C2 を判定する', (empty) => {
  const cells = group([
    makeCell('outcome_total', 'integer', empty), makeCell('outcome_n', 'integer', '50'),
    makeCell('outcome_se', 'float', '3.0'), makeCell('outcome_sd', 'float', '2.0'),
  ]);
  const warnings = checkGroupConsistency(cells);
  expect(warnings).toHaveLength(2);
  expect(warnings[0]?.message).toContain('n=50');
  const coverage = countGroupConsistencyCoverage(cells);
  expect(coverage.rules).toContainEqual({ group: null, id: 'C2', status: 'applied' });
  expect(coverage.rules).toContainEqual({ group: null, id: 'B2_total', status: 'applied' });
});

test('同じ役割が全て空なら材料不足として数える', () => {
  const cells = group([makeCell('outcome_total', 'integer', ' '), makeCell('outcome_n', 'integer', null)]);
  expect(countGroupConsistencyCoverage(cells).rules)
    .toContainEqual({ group: null, id: 'B2_total', status: 'insufficient' });
});

test('人数が空なら後の総数で B1 を判定する', () => {
  const events = makeCell('outcome_events', 'integer', '12');
  const total = makeCell('outcome_total', 'integer', '10');
  const cells = group([makeCell('outcome_n', 'integer', '20', NOT_REPORTED_TOKEN), total, events]);
  expect(checkGroupConsistency(cells).map((warning) => warning.cellKey)).toEqual([events.cellKey, total.cellKey]);
});

test('同じ役割に値が複数あれば最初の値を使い、プリセット名より明示指定を優先する', () => {
  const events = assigned('or_events', '9', 'events');
  const total = assigned('or_n', '8', 'total');
  const cells = [events, total, assigned('or_mean', '4', 'mean', null, 'float'),
    assigned('or_sd', '1', 'sd', null, 'float'), assigned('other', '20', 'total')];
  expect(hasConsistencyTargetFields({ cells, groups: [group(cells)] })).toBe(true);
  expect(checkGroupConsistency(group(cells)).map((w) => w.cellKey)).toEqual([events.cellKey, total.cellKey]);
  const overridden = assigned('outcome_events', '8', 'total');
  expect(checkGroupConsistency(group([events, overridden]))).toHaveLength(2);
  const text = assigned('custom', '-5', 'events', null, 'text');
  expect(checkGroupConsistency(group([text]))).toEqual([]);
  expect(checkGroupConsistency(group([assigned('outcome_events', '20', 'total', null, 'text'), total]))).toHaveLength(2);
  const empty = countGroupConsistencyCoverage(group([text]));
  expect(empty.rules).toHaveLength(15);
  expect(empty.rules.every((rule) => rule.group === null && rule.status === 'not_applicable')).toBe(true);
});

test('群ごとに違反と適用状況を求め、別群の値を比較しない', () => {
  const a = assigned('experimental_cases', '19', 'events', 1);
  const b = assigned('experimental_n', '20', 'total', 1);
  const c = assigned('control_cases', '12', 'events', 2);
  const d = assigned('control_n', '10', 'total', 2);
  const both = group([c, a, d, b]);
  expect(checkGroupConsistency(both).map((w) => w.cellKey)).toEqual([c.cellKey, d.cellKey]);
  expect(checkGroupConsistency(group([a, d]))).toEqual([]);
  const coverage = countGroupConsistencyCoverage(both);
  expect(coverage).toMatchObject({ applied: 6, insufficient: 0, notApplicable: 24 });
  expect(coverage.rules.map((rule) => rule.group)).toEqual([...Array(15).fill(1), ...Array(15).fill(2)]);
  const bad = assigned('bad', '不明', 'total', 2);
  const missing = countGroupConsistencyCoverage(group([a, b, c, bad, d]));
  expect(missing).toMatchObject({ applied: 4, insufficient: 2, notApplicable: 24 });
  expect(missing.unreadableFields.map((field) => field.cellKey)).toEqual([bad.cellKey]);
  expect(countGroupConsistencyCoverage(group([c, a, makeCell('outcome_n', 'integer', '2')])).rules[0]?.group).toBeNull();
});

test('人数の名前がどちらでも C2 に使い、非負の規則は一度だけ数える', () => {
  for (const name of ['outcome_n', 'outcome_total']) {
    const cells = group([makeCell(name, 'integer', '4'), makeCell('outcome_sd', 'float', '1.0'),
      makeCell('outcome_se', 'float', '2.0')]);
    expect(checkGroupConsistency(cells)).toHaveLength(2);
    expect(countGroupConsistencyCoverage(cells).applied).toBe(4);
  }
});
