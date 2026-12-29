import {
  buildDashboard,
  type DashboardStudyInput,
} from '../../../../src/features/verification/dashboard';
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
  ] })], new Map());
  expect(result.totals.anchor).toEqual({ numerator: 1, denominator: 2 });
  expect(result.totals.notReported).toEqual({ numerator: 0, denominator: 1 });
});

test('断片のセルは anchor で断片数、not_reported でセル数として数える', () => {
  const input = makeInput({ evidence: [
    makeEvidence({ quoteSeq: 1, quote: 'Age, M (SD)', value: '46.53' }),
    makeEvidence({ quoteSeq: 2, quote: '46.53 (6.31)', value: '46.53', page: 5, anchorStatus: 'fuzzy' }),
    makeEvidence({ fieldId: 'other', quote: null, notReported: true, anchorStatus: null }),
  ] });
  const result = buildDashboard([input], new Map());
  expect(result.totals.anchor).toEqual({ numerator: 0, denominator: 2 });
  expect(result.totals.notReported).toEqual({ numerator: 1, denominator: 2 });
});

test('anchor は引用全行、not_reported は複数引用セルを 1 件として数える', () => {
  const input = makeInput({ evidence: [
    makeEvidence({ quoteSeq: 1 }),
    makeEvidence({ quoteSeq: 2, anchorStatus: 'failed' }),
    makeEvidence({ quoteSeq: 3 }),
  ] });
  const result = buildDashboard([input], new Map());
  expect(result.totals.anchor).toEqual({ numerator: 1, denominator: 3 });
  expect(result.totals.notReported).toEqual({ numerator: 0, denominator: 1 });
});

test('同じセル・同じ run の再特定前後の通常行を両方とも率に数える', () => {
  const input = makeInput({ evidence: [
    makeEvidence({ evidenceId: 'failed', anchorStatus: 'failed' }),
    makeEvidence({ evidenceId: 'relocated', relocatedFrom: 'failed', anchorStatus: 'exact' }),
  ] });
  const result = buildDashboard([input], new Map());
  expect(result.totals.anchor).toEqual({ numerator: 1, denominator: 2 });
  expect(result.totals.notReported).toEqual({ numerator: 0, denominator: 2 });
});

test('旧 run の引用も anchor に数え、quoteSeq が 2 以上の not_reported は率から除く', () => {
  const input = makeInput({ evidence: [
    makeEvidence({ runId: 'old', quoteSeq: 3, anchorStatus: 'failed', notReported: true }),
    makeEvidence({ quoteSeq: 1, notReported: true, anchorStatus: null }),
    makeEvidence({ quoteSeq: 2, notReported: true, anchorStatus: null }),
  ] });
  const result = buildDashboard([input], new Map());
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

// 既定の runStartedAt。「run_id が map に無い」フォールバック（isAiAccuracyEligible）と同じ挙動
// になるため、run timing 自体を検証しないテストはこれを渡せば従来どおり常に算入される
const EMPTY_RUN_STARTED_AT = new Map<string, string | null>();

describe('buildDashboard', () => {
  test('空入力は空のマトリクスと 0 分母の totals を返す', () => {
    const data = buildDashboard([], EMPTY_RUN_STARTED_AT);
    expect(data.sections).toEqual([]);
    expect(data.rows).toEqual([]);
    expect(data.totals).toEqual({
      progress: { decided: 0, total: 0 },
      accuracy: { accept: 0, edit: 0, reject: 0, notReported: 0, decided: 0 },
      anchor: { numerator: 0, denominator: 0 },
      notReported: { numerator: 0, denominator: 0 },
    });
  });

  test('section 列はタブ順 → field_index 順の初出順（arm タブの section は study の後）', () => {
    const data = buildDashboard([makeInput()], EMPTY_RUN_STARTED_AT);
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
    ], EMPTY_RUN_STARTED_AT);
    expect(data.sections).toEqual(['methods']);
    expect(data.rows[0]?.cells[0]).toMatchObject({ section: 'methods', total: 2 });
  });

  test('セルは判定済み / 総セルを数え、先頭セルの entity_key をディープリンク先に持つ', () => {
    const data = buildDashboard([makeInput()], EMPTY_RUN_STARTED_AT);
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
    const data = buildDashboard([input], EMPTY_RUN_STARTED_AT);
    expect(data.rows[0]?.warnings).toEqual({
      consistency: 0, outOfRange: 0, anchorFailed: 1, derivation: 0, firstCellKey: '["f-country","-"]',
    });
  });

  test('anchor 失敗率の分母は anchor_status 非 null、not_reported 率の分母は Evidence 総数', () => {
    const data = buildDashboard([makeInput()], EMPTY_RUN_STARTED_AT);
    const row = data.rows[0];
    // ev-1 = exact / ev-2 = failed / ev-3 = null（アンカリング対象外）
    expect(row?.anchor).toEqual({ numerator: 1, denominator: 2 });
    expect(row?.notReported).toEqual({ numerator: 1, denominator: 3 });
  });

  test('arm インスタンスが無い section はセル 0 件（entity_key = null）になる', () => {
    const data = buildDashboard(
      [makeInput({ evidence: [makeEvidence()], ownDecisions: [] })],
      EMPTY_RUN_STARTED_AT,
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
    ], EMPTY_RUN_STARTED_AT);
    expect(data.rows[0]?.cells[2]).toEqual({
      section: 'outcomes',
      decided: 0,
      total: 1,
      entityKey: 'arm:1',
    });
    expect(data.totals.progress).toEqual({ decided: 0, total: 3 });
  });

  test('AI 精度は判定済みセルを人の判定種別で分類する（undo 反映後の現在状態基準）', () => {
    const data = buildDashboard(
      [
        makeInput({
          ownDecisions: [
            makeDecision(), // f-total を accept
            makeDecision({ fieldId: 'f-country', action: 'edit', value: 'Japan' }),
            makeDecision({
              fieldId: 'f-arm-n',
              entityKey: 'arm:1',
              action: 'not_reported',
              value: null,
            }),
          ],
        }),
      ],
      EMPTY_RUN_STARTED_AT,
    );
    // f-arm-n は AI も「報告なし」と出していたため、人の not_reported は AI と一致 = 承認に数える（issue #381）
    expect(data.rows[0]?.accuracy).toEqual({
      accept: 2,
      edit: 1,
      reject: 0,
      notReported: 0,
      decided: 3,
    });
    expect(data.totals.accuracy).toEqual({
      accept: 2,
      edit: 1,
      reject: 0,
      notReported: 0,
      decided: 3,
    });
  });

  test('AI が値を出していたセルの not_reported 判定だけを報告なし（過剰抽出）に数える', () => {
    const data = buildDashboard(
      [
        makeInput({
          ownDecisions: [makeDecision({ action: 'not_reported', value: null })],
        }),
      ],
      EMPTY_RUN_STARTED_AT,
    );
    expect(data.rows[0]?.accuracy).toEqual({
      accept: 0,
      edit: 0,
      reject: 0,
      notReported: 1,
      decided: 1,
    });
  });

  test('AI 抽出結果なし（Evidence 0 件）の study は進捗マトリクスに含めるが、AI 精度内訳には加算しない（新ルールでも同じ結果になることの回帰確認）', () => {
    const data = buildDashboard(
      [
        makeInput({
          evidence: [], // 抽出結果なし = Evidence 0 件 → 全セルの cell.evidence が null になる
          ownDecisions: [
            makeDecision(), // f-total を手入力で accept 相当に確定
            makeDecision({ fieldId: 'f-country', action: 'edit', value: 'Japan' }),
          ],
        }),
      ],
      EMPTY_RUN_STARTED_AT,
    );
    // 進捗マトリクス（decided/total）には通常どおり算入する（evidence が空 + armStructure 未指定
    // のため outcomes〔arm〕セクションは 0 セル。study 項目 2 件のみが対象になる）
    expect(data.rows[0]?.progress).toEqual({ decided: 2, total: 2 });
    expect(data.totals.progress).toEqual({ decided: 2, total: 2 });
    // AI 根拠が無い手入力を「AI を修正した」と数えない = AI 精度内訳は 0 のまま
    expect(data.rows[0]?.accuracy).toEqual({
      accept: 0,
      edit: 0,
      reject: 0,
      notReported: 0,
      decided: 0,
    });
    expect(data.totals.accuracy).toEqual({
      accept: 0,
      edit: 0,
      reject: 0,
      notReported: 0,
      decided: 0,
    });
  });

  test('undo で取り消したセルは AI 精度の母数から外れる', () => {
    const data = buildDashboard(
      [
        makeInput({
          ownDecisions: [
            makeDecision({ decidedAt: 't1', action: 'reject', value: null }),
            makeDecision({ decidedAt: 't2', action: 'undo', value: null }),
          ],
        }),
      ],
      EMPTY_RUN_STARTED_AT,
    );
    expect(data.rows[0]?.accuracy).toEqual({
      accept: 0,
      edit: 0,
      reject: 0,
      notReported: 0,
      decided: 0,
    });
  });

  describe('run started_at に基づくセル単位の AI 精度算入判定（PR #190 レビュー対応）', () => {
    test('判定の decidedAt が表示 run の started_at 以前 → 進捗には数えるが AI 精度には算入しない', () => {
      // no_result（Evidence 0 件）の間に手入力した判定を想定: decidedAt が再抽出成功後の
      // run（started_at='2026-07-20T00:00:00Z'）より前
      const data = buildDashboard(
        [
          makeInput({
            ownDecisions: [makeDecision({ decidedAt: '2026-07-19T00:00:00Z' })],
          }),
        ],
        new Map([['run-1', '2026-07-20T00:00:00Z']]),
      );
      expect(data.rows[0]?.progress).toEqual({ decided: 1, total: 3 });
      expect(data.rows[0]?.accuracy).toEqual({
        accept: 0,
        edit: 0,
        reject: 0,
        notReported: 0,
        decided: 0,
      });
    });

    test('判定の decidedAt が表示 run の started_at より後 → AI 精度にも算入する', () => {
      const data = buildDashboard(
        [
          makeInput({
            ownDecisions: [makeDecision({ decidedAt: '2026-07-21T00:00:00Z' })],
          }),
        ],
        new Map([['run-1', '2026-07-20T00:00:00Z']]),
      );
      expect(data.rows[0]?.accuracy).toEqual({
        accept: 1,
        edit: 0,
        reject: 0,
        notReported: 0,
        decided: 1,
      });
    });

    test('started_at が null の run（旧プロトコル）は「最古」扱いで常に算入する', () => {
      const data = buildDashboard(
        [
          makeInput({
            ownDecisions: [makeDecision({ decidedAt: '2000-01-01T00:00:00Z' })], // どんなに古い判定でも
          }),
        ],
        new Map([['run-1', null]]),
      );
      expect(data.rows[0]?.accuracy).toEqual({
        accept: 1,
        edit: 0,
        reject: 0,
        notReported: 0,
        decided: 1,
      });
    });

    test('Evidence が無いセルへの判定（手入力）は run timing に関わらず AI 精度から除外する', () => {
      const data = buildDashboard(
        [
          makeInput({
            evidence: [], // 全セル evidence なし
            ownDecisions: [makeDecision({ decidedAt: '2099-01-01T00:00:00Z' })], // 十分後の判定でも
          }),
        ],
        new Map([['run-1', '2026-07-20T00:00:00Z']]),
      );
      expect(data.rows[0]?.accuracy).toEqual({
        accept: 0,
        edit: 0,
        reject: 0,
        notReported: 0,
        decided: 0,
      });
    });

    test('Evidence の runId が runStartedAt map に無い場合も従来どおり算入する（防御的フォールバック）', () => {
      const data = buildDashboard(
        [
          makeInput({
            ownDecisions: [makeDecision({ decidedAt: '2000-01-01T00:00:00Z' })],
          }),
        ],
        new Map([['run-other', '2026-07-20T00:00:00Z']]), // 'run-1'（Evidence の runId）は map に無い
      );
      expect(data.rows[0]?.accuracy).toEqual({
        accept: 1,
        edit: 0,
        reject: 0,
        notReported: 0,
        decided: 1,
      });
    });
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
    const data = buildDashboard([makeInput(), doc2], EMPTY_RUN_STARTED_AT);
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

test('要相談一覧は現在値・メモ・判定者を持ち、解除で消え、進捗と精度は変わらない', () => {
  const value = makeDecision();
  const flag = makeDecision({ action: 'flag_consult', decidedAt: 't2', note: '相談メモ' });
  const baseline = buildDashboard([makeInput({ ownDecisions: [value] })], new Map());
  const marked = buildDashboard([makeInput({ ownDecisions: [value, flag,
    makeDecision({ action: 'flag_consult', fieldId: 'deleted', decidedAt: 't3' })] })], new Map());
  expect(marked.totals).toEqual(baseline.totals);
  expect(marked.rows[0]?.consults).toEqual([{ fieldLabel: '総サンプルサイズ', cellKey: '["f-total","-"]', entityKey: '-', value: '120', flag, own: true }]);
  const cleared = buildDashboard([makeInput({ ownDecisions: [value, flag, { ...flag, action: 'unflag_consult', decidedAt: 't4' }] })], new Map());
  expect(cleared.rows[0]?.consults).toEqual([]);
  expect(cleared.totals).toEqual(baseline.totals);
  const undone = buildDashboard([makeInput({ ownDecisions: [value, flag, { ...value, action: 'undo', decidedAt: 't3' }] })], new Map());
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
  const data = buildDashboard([makeInput({ ownDecisions: reviewerDecisions.slice(0, 2), reviewerDecisions, self: ME })], new Map());
  const consults = data.rows[0]?.consults ?? [];
  expect(consults.map((cell) => [cell.cellKey, cell.flag.annotator, cell.value, cell.flag.note, cell.own])).toEqual([
    ['["f-total","-"]', A, '120', 'A のメモ', false],
    ['["f-total","-"]', ME, '999', '自分のメモ', true],
    ['["f-arm-n","arm:1"]', A, '50', null, false],
    ['["f-arm-n","arm:2"]', A, '30', null, false],
  ]);
  // 自分のメールアドレスが分からなければ、どの印も自分のものとして扱わない
  const unknown = buildDashboard([makeInput({ reviewerDecisions })], new Map());
  expect(unknown.rows[0]?.consults?.every((cell) => !cell.own)).toBe(true);
});

test('全除外の行は残し、進捗・根拠・報告なしの合計からは外す', () => {
  const included = makeInput();
  const excluded = makeInput({ studyId: 'excluded', excluded: true });
  const data = buildDashboard([included, excluded], new Map());
  expect(data.rows).toHaveLength(2);
  expect(data.rows[1]?.excluded).toBe(true);
  expect(data.totals).toEqual(buildDashboard([included], new Map()).totals);
});
