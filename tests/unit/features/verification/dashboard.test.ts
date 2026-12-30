import {
  accuracyCategory,
  buildDashboard,
  type DashboardStudyInput,
} from '../../../../src/features/verification/dashboard';
import { buildTabModel } from '../../../../src/features/verification/cells';
import type { Decision } from '../../../../src/domain/decision';
import type { Evidence } from '../../../../src/domain/evidence';
import type { SchemaField } from '../../../../src/domain/schemaField';

const ME = 'me@example.com';

test('計算値は入力引用ごとに照合を数え、画像入力を除外し、未報告に数えない', () => {
  const derivation = { derivationId: 'calc', formula: 'v1+v2+v3',
    inputs: ['10', '20', '30'].map((value, index) => ({ id: `v${index + 1}`, label: '人数', value })) };
  const result = buildDashboard([makeInput({ evidence: [
    makeEvidence({ derivation, quoteSeq: 1, value: '60', anchorStatus: 'exact' }),
    makeEvidence({ derivation, quoteSeq: 2, value: '60', anchorStatus: 'failed' }),
    makeEvidence({ derivation, quoteSeq: 3, value: '60', anchorStatus: null }),
  ] })]);
  expect(result.totals.anchor).toEqual({ numerator: 1, denominator: 2 });
  expect(result.totals.notReported).toEqual({ numerator: 0, denominator: 1 });
});

test('断片のセルは anchor で断片数、not_reported でセル数として数える', () => {
  const input = makeInput({ evidence: [
    makeEvidence({ quoteSeq: 1, quote: 'Age, M (SD)', value: '46.53' }),
    makeEvidence({ quoteSeq: 2, quote: '46.53 (6.31)', value: '46.53', page: 5, anchorStatus: 'fuzzy' }),
    makeEvidence({ fieldId: 'other', quote: null, notReported: true, anchorStatus: null }),
  ] });
  const result = buildDashboard([input]);
  expect(result.totals.anchor).toEqual({ numerator: 0, denominator: 2 });
  expect(result.totals.notReported).toEqual({ numerator: 1, denominator: 2 });
});

test('anchor は引用全行、not_reported は複数引用セルを 1 件として数える', () => {
  const input = makeInput({ evidence: [
    makeEvidence({ quoteSeq: 1 }),
    makeEvidence({ quoteSeq: 2, anchorStatus: 'failed' }),
    makeEvidence({ quoteSeq: 3 }),
  ] });
  const result = buildDashboard([input]);
  expect(result.totals.anchor).toEqual({ numerator: 1, denominator: 3 });
  expect(result.totals.notReported).toEqual({ numerator: 0, denominator: 1 });
});

test('同じセル・同じ run の再特定前後の通常行を両方とも率に数える', () => {
  const input = makeInput({ evidence: [
    makeEvidence({ evidenceId: 'failed', anchorStatus: 'failed' }),
    makeEvidence({ evidenceId: 'relocated', relocatedFrom: 'failed', anchorStatus: 'exact' }),
  ] });
  const result = buildDashboard([input]);
  expect(result.totals.anchor).toEqual({ numerator: 1, denominator: 2 });
  expect(result.totals.notReported).toEqual({ numerator: 0, denominator: 2 });
});

test('旧 run の引用も anchor に数え、quoteSeq が 2 以上の not_reported は率から除く', () => {
  const input = makeInput({ evidence: [
    makeEvidence({ runId: 'old', quoteSeq: 3, anchorStatus: 'failed', notReported: true }),
    makeEvidence({ quoteSeq: 1, notReported: true, anchorStatus: null }),
    makeEvidence({ quoteSeq: 2, notReported: true, anchorStatus: null }),
  ] });
  const result = buildDashboard([input]);
  expect(result.totals.anchor).toEqual({ numerator: 1, denominator: 1 });
  expect(result.totals.notReported).toEqual({ numerator: 1, denominator: 1 });
});

function makeField(overrides: Partial<SchemaField> = {}): SchemaField {
  return {
    maxQuotes: null,
    multiSelect: null,
    schemaVersion: 1,
    fieldId: 'f-total',
    fieldIndex: 1,
    section: 'methods',
    fieldName: 'sample_size_total',
    fieldLabel: '総サンプルサイズ',
    entityLevel: 'study',
    dataType: 'integer',
    unit: null,
    allowedValues: null,
    required: true,
    extractionInstruction: '総 N を抽出',
    example: null,
    aiGenerated: false,
    note: null,
    ...overrides,
  };
}

function makeEvidence(overrides: Partial<Evidence> = {}): Evidence {
  return {
    quoteTheme: null,
    quoteSeq: null,
    section: null,
    evidenceId: 'ev-1',
    runId: 'run-1',
    studyId: 'study-1',
    documentId: 'doc-1',
    fieldId: 'f-total',
    entityKey: '-',
    value: '120',
    notReported: false,
    quote: 'a total of 120',
    page: 1,
    confidence: 'high',
    anchorStatus: 'exact',
    bboxPage: null,
    bbox: null,
    relocatedFrom: null,
    ...overrides,
  };
}

function makeDecision(overrides: Partial<Decision> = {}): Decision {
  return {
    decidedAt: 't1',
    decidedBy: ME,
    studyId: 'study-1',
    fieldId: 'f-total',
    entityKey: '-',
    annotator: ME,
    annotatorType: 'human_with_ai',
    schemaVersion: 1,
    action: 'accept',
    value: '120',
    note: null,
    ...overrides,
  };
}

const FIELDS: SchemaField[] = [
  makeField(), // methods（study）
  makeField({ fieldId: 'f-country', fieldIndex: 2, section: 'identification', fieldName: 'country' }),
  makeField({
    fieldId: 'f-arm-n',
    fieldIndex: 3,
    section: 'outcomes',
    fieldName: 'arm_n',
    entityLevel: 'arm',
  }),
];

function makeInput(overrides: Partial<DashboardStudyInput> = {}): DashboardStudyInput {
  return {
    studyId: 'study-1',
    studyLabel: 'Smith 2020',
    fields: FIELDS,
    evidence: [
      makeEvidence(),
      makeEvidence({
      quoteTheme: null,
      quoteSeq: null, evidenceId: 'ev-2', fieldId: 'f-country', anchorStatus: 'failed' }),
      makeEvidence({
        quoteTheme: null,
        quoteSeq: null,
        section: null,
        evidenceId: 'ev-3',
        fieldId: 'f-arm-n',
        entityKey: 'arm:1',
        notReported: true,
        quote: null,
        anchorStatus: null,
      }),
    ],
    ownDecisions: [makeDecision()],
    ...overrides,
  };
}

describe('buildDashboard', () => {
  test('空入力は空のマトリクスと 0 分母の totals を返す', () => {
    const data = buildDashboard([]);
    expect(data.sections).toEqual([]);
    expect(data.rows).toEqual([]);
    expect(data.totals).toEqual({
      progress: { decided: 0, total: 0 },
      anchor: { numerator: 0, denominator: 0 },
      notReported: { numerator: 0, denominator: 0 },
    });
  });

  test('section 列はタブ順 → field_index 順の初出順（arm タブの section は study の後）', () => {
    const data = buildDashboard([makeInput()]);
    expect(data.sections).toEqual(['methods', 'identification', 'outcomes']);
  });

  test('同一 document 内の重複 section は 1 列にまとめる', () => {
    const data = buildDashboard([
      makeInput({
        fields: [
          makeField(),
          makeField({ fieldId: 'f-design', fieldIndex: 4, fieldName: 'design' }), // 同じ methods
        ],
        evidence: [makeEvidence()],
        ownDecisions: [],
      }),
    ]);
    expect(data.sections).toEqual(['methods']);
    expect(data.rows[0]?.cells[0]).toMatchObject({ section: 'methods', total: 2 });
  });

  test('セルは判定済み / 総セルを数え、先頭セルの entity_key をディープリンク先に持つ', () => {
    const data = buildDashboard([makeInput()]);
    const row = data.rows[0];
    expect(row?.studyLabel).toBe('Smith 2020');
    expect(row?.cells).toEqual([
      { section: 'methods', decided: 1, total: 1, entityKey: '-' },
      { section: 'identification', decided: 0, total: 1, entityKey: '-' },
      { section: 'outcomes', decided: 0, total: 1, entityKey: 'arm:1' },
    ]);
    expect(row?.progress).toEqual({ decided: 1, total: 3 });
  });

  test('他の判定者が修正していても自分の未判定セルの警告を数える', () => {
    const input = makeInput({
      reviewerDecisions: [makeDecision({ fieldId: 'f-country', annotator: 'other', action: 'edit' })],
    });
    const data = buildDashboard([input]);
    expect(data.rows[0]?.warnings).toEqual({
      consistency: 0, outOfRange: 0, anchorFailed: 1, derivation: 0, firstCellKey: '["f-country","-"]',
    });
  });

  test('anchor 失敗率の分母は anchor_status 非 null、not_reported 率の分母は Evidence 総数', () => {
    const data = buildDashboard([makeInput()]);
    const row = data.rows[0];
    // ev-1 = exact / ev-2 = failed / ev-3 = null（アンカリング対象外）
    expect(row?.anchor).toEqual({ numerator: 1, denominator: 2 });
    expect(row?.notReported).toEqual({ numerator: 1, denominator: 3 });
  });

  test('arm インスタンスが無い section はセル 0 件（entity_key = null）になる', () => {
    const data = buildDashboard(
      [makeInput({ evidence: [makeEvidence()], ownDecisions: [] })],
    );
    expect(data.rows[0]?.cells[2]).toEqual({
      section: 'outcomes',
      decided: 0,
      total: 0,
      entityKey: null,
    });
  });

  test('armStructure があれば Evidence なし arm も section の分母に含める', () => {
    const data = buildDashboard([
      makeInput({
        evidence: [makeEvidence()],
        ownDecisions: [],
        armStructure: { version: 1, arms: [{ armKey: 'arm:1', armName: '介入群' }] },
      }),
    ]);
    expect(data.rows[0]?.cells[2]).toEqual({
      section: 'outcomes',
      decided: 0,
      total: 1,
      entityKey: 'arm:1',
    });
    expect(data.totals.progress).toEqual({ decided: 0, total: 3 });
  });

  test('AI 抽出結果がなくても手入力を進捗に含める', () => {
    const data = buildDashboard([makeInput({ evidence: [] })]);
    expect(data.totals.progress).toEqual({ decided: 1, total: 2 });
  });

  test('スキーマが異なる study 間では section の和集合を取り、無い section は null', () => {
    const doc2 = makeInput({
      studyId: 'study-2',
      studyLabel: 'Jones 2021',
      fields: [
        makeField({ fieldId: 'f-design', section: 'design', fieldName: 'design' }),
        makeField({ fieldId: 'f-country', fieldIndex: 2, section: 'identification', fieldName: 'country' }),
      ],
      evidence: [makeEvidence({ documentId: 'doc-2', fieldId: 'f-design' })],
      ownDecisions: [],
    });
    const data = buildDashboard([makeInput(), doc2]);
    expect(data.sections).toEqual(['methods', 'identification', 'outcomes', 'design']);
    const row2 = data.rows[1];
    expect(row2?.cells[0]).toBeNull(); // methods は doc-2 のスキーマに無い
    expect(row2?.cells[2]).toBeNull(); // outcomes も無い
    expect(row2?.cells[3]).toMatchObject({ section: 'design', total: 1 });
    expect(data.totals.progress).toEqual({ decided: 1, total: 5 });
    expect(data.totals.anchor).toEqual({ numerator: 1, denominator: 3 });
    expect(data.totals.notReported).toEqual({ numerator: 1, denominator: 4 });
  });
});

test('要相談一覧は現在値・メモ・判定者を持ち、解除で消え、進捗は変わらない', () => {
  const value = makeDecision();
  const flag = makeDecision({ action: 'flag_consult', decidedAt: 't2', note: '相談メモ' });
  const baseline = buildDashboard([makeInput({ ownDecisions: [value] })]);
  const marked = buildDashboard([makeInput({ ownDecisions: [value, flag,
    makeDecision({ action: 'flag_consult', fieldId: 'deleted', decidedAt: 't3' })] })]);
  expect(marked.totals).toEqual(baseline.totals);
  expect(marked.rows[0]?.consults).toEqual([{ fieldLabel: '総サンプルサイズ', cellKey: '["f-total","-"]', entityKey: '-', value: '120', flag, hidden: false, own: true }]);
  const cleared = buildDashboard([makeInput({ ownDecisions: [value, flag, { ...flag, action: 'unflag_consult', decidedAt: 't4' }] })]);
  expect(cleared.rows[0]?.consults).toEqual([]);
  expect(cleared.totals).toEqual(baseline.totals);
  const undone = buildDashboard([makeInput({ ownDecisions: [value, flag, { ...value, action: 'undo', decidedAt: 't3' }] })]);
  expect(undone.rows[0]?.consults?.[0]?.value).toBeNull();
});

test('オーナー・裁定者向けには全レビュアーの印を、印を付けた人の値で、項目 → entity → 判定者の順に出す（issue #424）', () => {
  const A = 'a@example.com';
  const B = 'b@example.com';
  const reviewerDecisions = [
    // 自分（オーナー）の値と印
    makeDecision({ value: '999' }),
    makeDecision({ action: 'flag_consult', decidedAt: 't2', note: '自分のメモ' }),
    // レビュアー A（AI を見ながら）: 群の項目と総 N に印
    makeDecision({ annotator: A, decidedBy: A, value: '120' }),
    makeDecision({ annotator: A, decidedBy: A, action: 'flag_consult', decidedAt: 't2', note: 'A のメモ' }),
    makeDecision({ annotator: A, decidedBy: A, fieldId: 'f-arm-n', entityKey: 'arm:2', value: '30' }),
    makeDecision({ annotator: A, decidedBy: A, fieldId: 'f-arm-n', entityKey: 'arm:2', action: 'flag_consult', decidedAt: 't2' }),
    makeDecision({ annotator: A, decidedBy: A, fieldId: 'f-arm-n', entityKey: 'arm:1', value: '50' }),
    makeDecision({ annotator: A, decidedBy: A, fieldId: 'f-arm-n', entityKey: 'arm:1', action: 'flag_consult', decidedAt: 't2' }),
    // レビュアー B（独立入力）: 印を付けてから外した
    makeDecision({ annotator: B, decidedBy: B, annotatorType: 'human_independent', value: '118' }),
    makeDecision({ annotator: B, decidedBy: B, annotatorType: 'human_independent', action: 'flag_consult', decidedAt: 't2' }),
    makeDecision({ annotator: B, decidedBy: B, annotatorType: 'human_independent', action: 'unflag_consult', decidedAt: 't3' }),
    // 裁定（consensus）の印は対象外
    makeDecision({ annotator: 'consensus', annotatorType: 'consensus', action: 'flag_consult', decidedAt: 't2' }),
  ];
  const data = buildDashboard([makeInput({ ownDecisions: reviewerDecisions.slice(0, 2), reviewerDecisions, revealOthers: true, self: ME })]);
  const consults = data.rows[0]?.consults ?? [];
  expect(consults.map((cell) => [cell.cellKey, cell.flag.annotator, cell.value, cell.flag.note, cell.own])).toEqual([
    ['["f-total","-"]', A, '120', 'A のメモ', false],
    ['["f-total","-"]', ME, '999', '自分のメモ', true],
    ['["f-arm-n","arm:1"]', A, '50', null, false],
    ['["f-arm-n","arm:2"]', A, '30', null, false],
  ]);
  // 自分のメールアドレスが分からなければ、どの印も自分のものとして扱わない
  const masked = buildDashboard([makeInput({ reviewerDecisions, self: ME })]).rows[0]!.consults!;
  expect(masked[0]).toMatchObject({ hidden: true, value: null, flag: { note: null, value: null } });
  expect(masked[1]).toMatchObject({ hidden: false, value: '999', flag: { note: '自分のメモ' } });
  expect(reviewerDecisions[3]?.note).toBe('A のメモ');
  const unknown = buildDashboard([makeInput({ reviewerDecisions })]);
  expect(unknown.rows[0]?.consults?.every((cell) => !cell.own)).toBe(true);
});

test('全除外の行は残し、進捗・根拠・報告なしの合計からは外す', () => {
  const included = makeInput();
  const excluded = makeInput({ studyId: 'excluded', excluded: true });
  const data = buildDashboard([included, excluded]);
  expect(data.rows).toHaveLength(2);
  expect(data.rows[1]?.excluded).toBe(true);
  expect(data.totals).toEqual(buildDashboard([included]).totals);
});

describe('accuracyCategory', () => {
  function category(decisions: Decision[], evidence: Evidence[], startedAt: string | null = null) {
    const cell = buildTabModel('study', [makeField()], evidence, decisions, {}).cells[0]!;
    return accuracyCategory(cell, new Map([['run-1', startedAt]]));
  }

  test('未判定・取り消し・手入力と、抽出開始以前の判定を除く', () => {
    const decision = makeDecision();
    const ai = [makeEvidence()];
    expect(category([], ai)).toBeNull();
    expect(category([decision, makeDecision({ action: 'undo', decidedAt: 't2' })], ai)).toBeNull();
    expect(category([decision], [])).toBeNull();
    expect(category([decision], ai, 't2')).toBeNull();
    expect(category([decision], ai, 't1')).toBeNull();
    expect(category([decision], ai, 't0')).toBe('accept');
    expect(category([decision], [makeEvidence({ runId: 'unknown' })])).toBe('accept');
  });

  test('判定種別を返し、両者が報告なしなら承認に数える', () => {
    const nr = makeDecision({ action: 'not_reported', value: null });
    expect(category([nr], [makeEvidence({ notReported: true, value: null })])).toBe('accept');
    expect(category([nr], [makeEvidence()])).toBe('notReported');
    expect(category([makeDecision({ action: 'edit' })], [makeEvidence()])).toBe('edit');
    expect(category([makeDecision({ action: 'reject' })], [makeEvidence()])).toBe('reject');
  });
});
