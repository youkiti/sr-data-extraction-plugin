// planRun（一括抽出の実行計画）の単体テスト
// - バッチ分割: スキーマ全項目 1 バッチ ⇔ トークン予算超過時の section 単位分割
// - トークン概算: 文字数 ÷ 4 の目安、char_count 欠損時のフォールバック、entity_level 別の応答要素数
// - コスト概算: lib/llm/pricing の単価表との結線、未知モデルは null + 警告
// - pdf_native（handoff-scanned-pdf-native-highlight.md §7.4 PR2）: no_text_layer 文書は除外せず
//   画像入力（imageDocumentIds）としてバッチへ含める。トークン概算はテキスト文書ぶん（文字数 ÷ 4）と
//   画像文書ぶん（ページ数 × 画像トークン単価）を別建てで計算してから合算する
import type { DocumentRecord } from '../../../../src/domain/document';
import type { SchemaField } from '../../../../src/domain/schemaField';
import {
  APPROX_CHARS_PER_TOKEN,
  DEFAULT_RUN_TOKEN_BUDGET,
  DOCUMENT_SEPARATOR_CHARS,
  ENTITY_INSTANCE_ESTIMATE,
  FALLBACK_CHARS_PER_PAGE,
  FALLBACK_DOCUMENT_CHARS,
  FALLBACK_DOCUMENT_PAGES,
  FIELD_PROMPT_OVERHEAD_CHARS,
  OUTPUT_CHARS_PER_ITEM,
  DERIVATION_OUTPUT_CHARS_PER_ITEM,
  PROMPT_SCAFFOLD_CHARS,
  planRun,
} from '../../../../src/features/extraction/planRun';
import {
  APPROX_IMAGE_TOKENS_PER_PAGE,
  DEFAULT_THINKING_OUTPUT_MULTIPLIER,
  estimateCostUsd,
  resolveThinkingOutputMultiplier,
} from '../../../../src/lib/llm/pricing';
import {
  buildExtractDataUserPrompt,
  EXTRACT_DATA_ARM_COMPLETENESS_RULE,
  EXTRACT_DATA_OUTCOME_SOURCE_RULE,
  EXTRACT_DATA_DERIVED_VALUES_RULE,
} from '../../../../src/features/extraction/skills/extractData';

function makeField(
  overrides: Pick<SchemaField, 'fieldId' | 'fieldName'> & Partial<SchemaField>,
): SchemaField {
  return {
    maxQuotes: null,
    multiSelect: null,
    schemaVersion: 1,
    fieldIndex: 0,
    section: 'methods',
    fieldLabel: overrides.fieldName,
    entityLevel: 'study',
    dataType: 'text',
    unit: null,
    allowedValues: null,
    required: true,
    extractionInstruction: '',
    example: null,
    aiGenerated: true,
    note: null,
    ...overrides,
  };
}

test.each(['study', 'arm', 'outcome_result'] as const)('計算可能な項目の入力規則と全入力引用を概算する: %s', (entityLevel) => {
  const field = makeField({ fieldId: 'n', fieldName: 'n', dataType: 'integer', allowDerivation: true, entityLevel });
  const input = { documents: [makeDocument({ documentId: 'd' })], model: 'unknown' };
  const enabled = planRun({ ...input, fields: [field] });
  const disabled = planRun({ ...input, fields: [{ ...field, allowDerivation: false }] });
  const extraIn = (EXTRACT_DATA_DERIVED_VALUES_RULE.length + 2 + '  derivation: allowed\n'.length) / APPROX_CHARS_PER_TOKEN;
  expect(Math.abs(enabled.tokensInEstimate - disabled.tokensInEstimate - extraIn)).toBeLessThan(1);
  const extraOut = DERIVATION_OUTPUT_CHARS_PER_ITEM * ENTITY_INSTANCE_ESTIMATE[entityLevel] / APPROX_CHARS_PER_TOKEN;
  expect(Math.abs(enabled.tokensOutEstimate - disabled.tokensOutEstimate - extraOut)).toBeLessThan(1);
  expect(planRun({ ...input, fields: [field], budget: { maxOutputTokensPerCall: disabled.tokensOutEstimate } }).batches[0]!.overBudget).toBe(true);
});

function makeDocument(overrides: Partial<DocumentRecord> & { documentId: string }): DocumentRecord {
  return {
    // 既定は 1 文書 = 1 study（study_id は document_id と同値）
    studyId: overrides.documentId,
    documentRole: 'article',
    driveFileId: 'drive-1',
    sourceFileId: 'source-1',
    filename: 'smith2020.pdf',
    pmid: null,
    doi: null,
    textRef: 'https://drive.example/text.txt',
    textStatus: 'ok',
    pageCount: 8,
    charCount: 4_000,
    importedAt: '2026-07-01T00:00:00Z',
    importedBy: 'tester@example.com',
    note: null,
    excluded: false,
    exclusionReason: null,
    exclusionNote: null,
    excludedAt: null,
    ...overrides,
  };
}

// fieldId 'f_design'（8 文字）+ fieldName 'study_design'（12 文字）。補助情報なし
const STUDY_FIELD = makeField({ fieldId: 'f_design', fieldName: 'study_design' });

describe('全ページ画像の任意追加', () => {
  const text = makeDocument({ documentId: 'text', studyId: 's' });
  const scan = makeDocument({ documentId: 'scan', studyId: 's', textStatus: 'no_text_layer' });
  const base = { documents: [text], fields: [STUDY_FIELD], model: 'gemini-2.5-pro' };

  test('未選択は既存と同じ計画、選択すると本文と画像を合算する', () => {
    const off = planRun(base);
    expect(planRun({ ...base, pageImages: false })).toEqual(off);
    const on = planRun({ ...base, pageImages: true });
    expect(on.inputMode).toBe('text_with_page_images');
    expect(on.batches[0]!.augmentedImageDocumentIds).toEqual(['text']);
    expect(on.tokensInEstimate).toBeGreaterThan(off.tokensInEstimate + 8 * APPROX_IMAGE_TOKENS_PER_PAGE);
    expect(on.costEstimateUsd).toBeGreaterThan(off.costEstimateUsd!);
    const split = planRun({ ...base, pageImages: true, budget: { maxInputTokensPerCall: off.tokensInEstimate } });
    expect(split.batches[0]!.section).toBe('methods');
    expect(split.batches[0]!.overBudget).toBe(true);
  });

  test('混在時は併用を優先し、スキャンだけなら pdf_native を維持する', () => {
    const mixed = planRun({ ...base, documents: [text, scan], pageImages: true });
    expect(mixed.inputMode).toBe('text_with_page_images');
    expect(mixed.batches[0]!.imageDocumentIds).toEqual(['scan']);
    expect(mixed.batches[0]!.augmentedImageDocumentIds).toEqual(['text']);
    expect(planRun({ ...base, documents: [scan], pageImages: true })).toEqual(
      planRun({ ...base, documents: [scan] }),
    );
  });

  test('非対応では効かせず、対応不明では警告し接続方式の指定を優先する', () => {
    const unsupported = { ...base, model: 'deepseek/deepseek-v4-flash' };
    expect(planRun({ ...unsupported, pageImages: true })).toEqual(planRun(unsupported));
    const unknown = planRun({ ...unsupported, pageImages: true, providerOverride: 'openai_compatible' });
    expect(unknown.inputMode).toBe('text_with_page_images');
    expect(unknown.warnings).toContain(
      'モデル「deepseek/deepseek-v4-flash」が画像入力に対応しているか分かっていません（カタログ外）。追加で送るページ画像が読まれない可能性があります',
    );
    const unselected = planRun({ ...base, model: 'unknown', modelSelected: false, pageImages: true });
    expect(unselected.warnings.some((warning) => warning.includes('画像対応'))).toBe(false);
  });
});

/**
 * テスト側で期待値を組み立てるための最小ミラー（1 バッチの入力トークン。テキスト文書ぶん）。
 * v0.10: 連結する各文書に見出し（DOCUMENT_SEPARATOR_CHARS）が付く。docChars は文書別の本文文字数の配列。
 * 画像文書ぶんは expectedImageTokens で別建てに計算し、この関数の戻り値へ加算する。
 * extraChars は arm レベル項目を含むバッチの completeness 強調ぶん（issue #97）等の追加文字数
 */
function expectedTokensIn(
  docCharsList: number | number[],
  fieldChars: number,
  protocolChars = 0,
  extraChars = 0,
): number {
  const list = Array.isArray(docCharsList) ? docCharsList : [docCharsList];
  const bodyChars = list.reduce((sum, chars) => sum + DOCUMENT_SEPARATOR_CHARS + chars, 0);
  return Math.ceil(
    (PROMPT_SCAFFOLD_CHARS + protocolChars + fieldChars + bodyChars + extraChars) /
      APPROX_CHARS_PER_TOKEN,
  );
}

/** 画像文書 1 件ぶんの入力トークン期待値（pdf_native）: ページ数 × 単価 + 見出しぶん */
function expectedImageTokens(pages: number): number {
  return pages * APPROX_IMAGE_TOKENS_PER_PAGE + DOCUMENT_SEPARATOR_CHARS / APPROX_CHARS_PER_TOKEN;
}

const STUDY_FIELD_CHARS = FIELD_PROMPT_OVERHEAD_CHARS + 'f_design'.length + 'study_design'.length;
/** study 1 項目ぶんの出力トークン（1 要素 × 300 文字 ÷ 4） */
const STUDY_TOKENS_OUT = Math.ceil(OUTPUT_CHARS_PER_ITEM / APPROX_CHARS_PER_TOKEN);

describe('planRun の入力検証', () => {
  it('抽出項目が空なら投げる', () => {
    expect(() =>
      planRun({ documents: [makeDocument({ documentId: 'd1' })], fields: [], model: 'gemini-2.5-pro' }),
    ).toThrow('抽出項目が 1 件も');
  });

  it('対象文献が空なら投げる', () => {
    expect(() => planRun({ documents: [], fields: [STUDY_FIELD], model: 'gemini-2.5-pro' })).toThrow(
      '対象文献が 1 件も',
    );
  });

  it('schema_version が混在していたら投げる', () => {
    const v2Field = makeField({ fieldId: 'f_other', fieldName: 'other', schemaVersion: 2 });
    expect(() =>
      planRun({
        documents: [makeDocument({ documentId: 'd1' })],
        fields: [STUDY_FIELD, v2Field],
        model: 'gemini-2.5-pro',
      }),
    ).toThrow('schema_version の項目が混在');
  });
});

describe('planRun のバッチ分割', () => {
  it('予算内なら 1 document = スキーマ全項目の 1 バッチ（section: null）', () => {
    const plan = planRun({
      documents: [makeDocument({ documentId: 'd1' })],
      fields: [STUDY_FIELD],
      model: 'gemini-2.5-pro',
    });
    expect(plan.schemaVersion).toBe(1);
    expect(plan.model).toBe('gemini-2.5-pro');
    expect(plan.batches).toHaveLength(1);
    expect(plan.batches[0]).toEqual({
      studyId: 'd1',
      documentIds: ['d1'],
      imageDocumentIds: [],
      section: null,
      fieldIds: ['f_design'],
      tokensInEstimate: expectedTokensIn(4_000, STUDY_FIELD_CHARS),
      tokensOutEstimate: STUDY_TOKENS_OUT,
      overBudget: false,
    });
    expect(plan.inputMode).toBe('text_only');
    expect(plan.warnings).toEqual([expect.stringContaining('思考（thinking）')]);
  });

  it('全項目バッチの fieldIds は fieldIndex 昇順に並ぶ', () => {
    const second = makeField({ fieldId: 'f_b', fieldName: 'field_b', fieldIndex: 2 });
    const first = makeField({ fieldId: 'f_a', fieldName: 'field_a', fieldIndex: 1 });
    const plan = planRun({
      documents: [makeDocument({ documentId: 'd1' })],
      fields: [second, first],
      model: 'gemini-2.5-pro',
    });
    expect(plan.batches[0]?.fieldIds).toEqual(['f_a', 'f_b']);
  });

  it('出力予算を超えると section 単位に分割する（section は fieldIndex の出現順）', () => {
    const m1 = makeField({ fieldId: 'f_m1', fieldName: 'm1', fieldIndex: 1, section: 'methods' });
    const o1 = makeField({ fieldId: 'f_o1', fieldName: 'o1', fieldIndex: 2, section: 'outcomes' });
    const m2 = makeField({ fieldId: 'f_m2', fieldName: 'm2', fieldIndex: 3, section: 'methods' });
    const plan = planRun({
      documents: [makeDocument({ documentId: 'd1' })],
      fields: [o1, m2, m1],
      model: 'gemini-2.5-pro',
      // 全項目一括（3 要素 = 225 トークン）は超過、section 単位（150 / 75）は収まる予算
      budget: { maxOutputTokensPerCall: 200 },
    });
    expect(plan.batches).toHaveLength(2);
    expect(plan.batches[0]).toMatchObject({
      studyId: 'd1',
      documentIds: ['d1'],
      section: 'methods',
      fieldIds: ['f_m1', 'f_m2'],
      overBudget: false,
    });
    expect(plan.batches[1]).toMatchObject({
      studyId: 'd1',
      documentIds: ['d1'],
      section: 'outcomes',
      fieldIds: ['f_o1'],
      overBudget: false,
    });
    expect(plan.warnings).toEqual([expect.stringContaining('思考（thinking）')]);
  });

  it('section 分割後も予算超過なら overBudget を立てて警告する', () => {
    const m1 = makeField({ fieldId: 'f_m1', fieldName: 'm1', fieldIndex: 1, section: 'methods' });
    const m2 = makeField({ fieldId: 'f_m2', fieldName: 'm2', fieldIndex: 2, section: 'methods' });
    const o1 = makeField({ fieldId: 'f_o1', fieldName: 'o1', fieldIndex: 3, section: 'outcomes' });
    const plan = planRun({
      documents: [makeDocument({ documentId: 'd1' })],
      fields: [m1, m2, o1],
      model: 'gemini-2.5-pro',
      // methods（150 トークン）は超過のまま、outcomes（75 トークン）は収まる予算
      budget: { maxOutputTokensPerCall: 100 },
    });
    expect(plan.batches).toHaveLength(2);
    expect(plan.batches[0]?.overBudget).toBe(true);
    expect(plan.batches[1]?.overBudget).toBe(false);
    expect(plan.warnings).toEqual([
      expect.stringContaining('思考（thinking）'),
      'section 分割後もトークン予算を超えるバッチが 1 件あります（応答の欠落・打ち切りに注意）',
    ]);
  });

  it('入力トークンが予算を超えても section 分割にフォールバックする', () => {
    // 既定予算 200,000 トークン（= 800,000 文字）を大きく超える本文
    const hugeDoc = makeDocument({ documentId: 'd1', charCount: 10_000_000 });
    const m1 = makeField({ fieldId: 'f_m1', fieldName: 'm1', fieldIndex: 1, section: 'methods' });
    const o1 = makeField({ fieldId: 'f_o1', fieldName: 'o1', fieldIndex: 2, section: 'outcomes' });
    const plan = planRun({
      documents: [hugeDoc],
      fields: [m1, o1],
      model: 'gemini-2.5-pro',
    });
    // 本文は各バッチへ重複投入されるため、どの section も入力超過のまま
    expect(plan.batches).toHaveLength(2);
    expect(plan.batches.every((batch) => batch.overBudget)).toBe(true);
    expect(plan.warnings).toEqual([
      expect.stringContaining('思考（thinking）'),
      'section 分割後もトークン予算を超えるバッチが 2 件あります（応答の欠落・打ち切りに注意）',
    ]);
  });
});

describe('planRun の outcome_result 集約', () => {
  const fields = [
    makeField({ fieldId: 'estimate', fieldName: 'estimate', fieldIndex: 6, section: 'risk_of_bias_quadas3', entityLevel: 'outcome_result' }),
    makeField({ fieldId: 'study', fieldName: 'design', fieldIndex: 0, section: 'identification' }),
    makeField({ fieldId: 'result', fieldName: 'result', fieldIndex: 4, section: 'outcomes', entityLevel: 'outcome_result' }),
    makeField({ fieldId: 'group', fieldName: 'group', fieldIndex: 2, section: 'intervention', entityLevel: 'outcome_result' }),
    makeField({ fieldId: 'rob', fieldName: 'judgement', fieldIndex: 5, section: 'risk_of_bias_quadas3', entityLevel: 'rob_domain' }),
    makeField({ fieldId: 'arm', fieldName: 'arm', fieldIndex: 3, section: 'intervention', entityLevel: 'arm' }),
    makeField({ fieldId: 'population', fieldName: 'population', fieldIndex: 1, section: 'risk_of_bias_quadas3' }),
  ];
  const input = { documents: [makeDocument({ documentId: 'd1' })], fields, model: 'unknown' };

  it('散在する結果項目を最初の section に順番どおり集め、他レベルは元の section に残す', () => {
    const plan = planRun({ ...input, budget: { maxOutputTokensPerCall: 1_300 } });
    expect(plan.batches.map(({ section, fieldIds, overBudget }) => ({ section, fieldIds, overBudget }))).toEqual([
      { section: 'identification', fieldIds: ['study'], overBudget: false },
      { section: 'risk_of_bias_quadas3', fieldIds: ['population', 'rob'], overBudget: false },
      { section: 'intervention', fieldIds: ['group', 'arm', 'result', 'estimate'], overBudget: false },
    ]);
  });

  it('予算内なら結果項目が複数 section にあっても全項目 1 バッチのまま', () => {
    const plan = planRun(input);
    expect(plan.batches).toHaveLength(1);
    expect(plan.batches[0]).toMatchObject({
      section: null,
      fieldIds: ['study', 'population', 'group', 'arm', 'result', 'rob', 'estimate'],
      overBudget: false,
    });
  });

  it('集約したバッチだけが予算超過でも分割せず警告する', () => {
    const plan = planRun({ ...input, budget: { maxOutputTokensPerCall: 700 } });
    expect(plan.batches.map((batch) => batch.overBudget)).toEqual([false, false, true]);
    expect(plan.batches[2]).toMatchObject({
      section: 'intervention',
      fieldIds: ['group', 'arm', 'result', 'estimate'],
      tokensOutEstimate: Math.ceil(14 * OUTPUT_CHARS_PER_ITEM / APPROX_CHARS_PER_TOKEN),
    });
    expect(plan.warnings).toContain('section 分割後もトークン予算を超えるバッチが 1 件あります（応答の欠落・打ち切りに注意）');
  });

  it('結果項目が無いときは section の初出順と項目順を保つ', () => {
    const plan = planRun({
      ...input,
      fields: fields.filter((field) => field.entityLevel !== 'outcome_result'),
      budget: { maxOutputTokensPerCall: 200 },
    });
    expect(plan.batches.map(({ section, fieldIds, overBudget }) => ({ section, fieldIds, overBudget }))).toEqual([
      { section: 'identification', fieldIds: ['study'], overBudget: false },
      { section: 'risk_of_bias_quadas3', fieldIds: ['population', 'rob'], overBudget: false },
      { section: 'intervention', fieldIds: ['arm'], overBudget: false },
    ]);
  });
});

describe('planRun のトークン概算', () => {
  it.each([false, true])('outcome_result を含むバッチだけ出所の規則ぶんを加算する（arm の併用: %s）', (withArm) => {
    const outcomeField = makeField({ fieldId: 'f_o', fieldName: 'o', entityLevel: 'outcome_result' });
    const baseFields = withArm
      ? [makeField({ fieldId: 'f_a', fieldName: 'a', entityLevel: 'arm' })]
      : [STUDY_FIELD];
    for (const includeOutcome of [false, true]) {
      const fields = includeOutcome ? [...baseFields, outcomeField] : baseFields;
      const plan = planRun({
        documents: [makeDocument({ documentId: 'd1' })],
        fields,
        model: 'gemini-2.5-pro',
      });
      const fieldChars = fields.reduce(
        (sum, field) => sum + FIELD_PROMPT_OVERHEAD_CHARS + field.fieldId.length + field.fieldName.length,
        0,
      );
      const extraChars = (withArm ? EXTRACT_DATA_ARM_COMPLETENESS_RULE.length + 2 : 0)
        + (includeOutcome ? EXTRACT_DATA_OUTCOME_SOURCE_RULE.length + 2 : 0);
      expect(plan.batches[0]?.tokensInEstimate).toBe(expectedTokensIn(4_000, fieldChars, 0, extraChars));
    }
  });

  it('entity_level ごとの応答要素数の目安を出力トークンに反映する', () => {
    const fields = [
      makeField({ fieldId: 'f_s', fieldName: 's', fieldIndex: 1, entityLevel: 'study' }),
      makeField({ fieldId: 'f_a', fieldName: 'a', fieldIndex: 2, entityLevel: 'arm' }),
      makeField({ fieldId: 'f_o', fieldName: 'o', fieldIndex: 3, entityLevel: 'outcome_result' }),
      makeField({ fieldId: 'f_r', fieldName: 'r', fieldIndex: 4, entityLevel: 'rob_domain' }),
    ];
    const plan = planRun({
      documents: [makeDocument({ documentId: 'd1' })],
      fields,
      model: 'gemini-2.5-pro',
    });
    const items =
      ENTITY_INSTANCE_ESTIMATE.study +
      ENTITY_INSTANCE_ESTIMATE.arm +
      ENTITY_INSTANCE_ESTIMATE.outcome_result +
      ENTITY_INSTANCE_ESTIMATE.rob_domain;
    expect(plan.batches[0]?.tokensOutEstimate).toBe(
      Math.ceil((items * OUTPUT_CHARS_PER_ITEM) / APPROX_CHARS_PER_TOKEN),
    );
  });

  it('unit / allowed_values / instruction / example の文字数を入力トークンに反映する', () => {
    const richField = makeField({
      fieldId: 'f_dose',
      fieldName: 'dose',
      unit: 'mg/day',
      allowedValues: 'low|high',
      extractionInstruction: 'Extract the daily dose.',
      example: '50 mg/day',
    });
    const richChars =
      FIELD_PROMPT_OVERHEAD_CHARS +
      'f_dose'.length +
      'dose'.length +
      'mg/day'.length +
      'low|high'.length +
      'Extract the daily dose.'.length +
      '50 mg/day'.length;
    const plan = planRun({
      documents: [makeDocument({ documentId: 'd1' })],
      fields: [richField],
      model: 'gemini-2.5-pro',
    });
    expect(plan.batches[0]?.tokensInEstimate).toBe(expectedTokensIn(4_000, richChars));
  });

  it('arm レベル項目を含むバッチは completeness 強調ぶんの文字数を入力トークンへ加算する（issue #97: buildSuffixSections の追記と概算を同期）', () => {
    const armField = makeField({ fieldId: 'f_arm_n', fieldName: 'arm_n', entityLevel: 'arm' });
    const armChars = FIELD_PROMPT_OVERHEAD_CHARS + 'f_arm_n'.length + 'arm_n'.length;
    const plan = planRun({
      documents: [makeDocument({ documentId: 'd1' })],
      fields: [armField],
      model: 'gemini-2.5-pro',
    });
    // + 2 はセクション結合の '\n\n' ぶん（estimateBatch の armCompletenessChars と同じ式）
    expect(plan.batches[0]?.tokensInEstimate).toBe(
      expectedTokensIn(4_000, armChars, 0, EXTRACT_DATA_ARM_COMPLETENESS_RULE.length + 2),
    );
  });

  it('protocolContext の文字数を入力トークンに加算する', () => {
    const protocolContext = 'x'.repeat(400);
    const plan = planRun({
      documents: [makeDocument({ documentId: 'd1' })],
      fields: [STUDY_FIELD],
      model: 'gemini-2.5-pro',
      protocolContext,
    });
    expect(plan.batches[0]?.tokensInEstimate).toBe(expectedTokensIn(4_000, STUDY_FIELD_CHARS, 400));
  });

  it('char_count 欠損時は page_count × 目安文字数で概算し、警告を出す', () => {
    const doc = makeDocument({ documentId: 'd1', charCount: null, pageCount: 5 });
    const plan = planRun({ documents: [doc], fields: [STUDY_FIELD], model: 'gemini-2.5-pro' });
    expect(plan.batches[0]?.tokensInEstimate).toBe(
      expectedTokensIn(5 * FALLBACK_CHARS_PER_PAGE, STUDY_FIELD_CHARS),
    );
    expect(plan.warnings).toEqual([
      expect.stringContaining('思考（thinking）'),
      '文字数が未取得の文献 1 件は既定値で概算しています',
    ]);
  });

  it('char_count / page_count とも欠損時は既定文字数で概算する', () => {
    const doc = makeDocument({ documentId: 'd1', charCount: null, pageCount: null });
    const plan = planRun({ documents: [doc], fields: [STUDY_FIELD], model: 'gemini-2.5-pro' });
    expect(plan.batches[0]?.tokensInEstimate).toBe(
      expectedTokensIn(FALLBACK_DOCUMENT_CHARS, STUDY_FIELD_CHARS),
    );
  });

  it('複数文献のトークン概算はバッチ合計になる', () => {
    const plan = planRun({
      documents: [
        makeDocument({ documentId: 'd1', charCount: 4_000 }),
        makeDocument({ documentId: 'd2', charCount: 8_000 }),
      ],
      fields: [STUDY_FIELD],
      model: 'gemini-2.5-pro',
    });
    expect(plan.tokensInEstimate).toBe(
      expectedTokensIn(4_000, STUDY_FIELD_CHARS) + expectedTokensIn(8_000, STUDY_FIELD_CHARS),
    );
    expect(plan.tokensOutEstimate).toBe(STUDY_TOKENS_OUT * 2);
  });
});

describe('planRun の study 単位グルーピング（v0.10）', () => {
  it('同一 study の複数文書は 1 バッチに連結し、documentIds は role 固定順 → 取り込み順', () => {
    // 取り込み順は registration(order0) → article(order1) だが、role 順で article が先に来る
    const plan = planRun({
      documents: [
        makeDocument({
          documentId: 'reg',
          studyId: 's1',
          documentRole: 'registration',
          charCount: 1_000,
        }),
        makeDocument({
          documentId: 'art',
          studyId: 's1',
          documentRole: 'article',
          charCount: 2_000,
        }),
      ],
      fields: [STUDY_FIELD],
      model: 'gemini-2.5-pro',
    });
    expect(plan.batches).toHaveLength(1);
    expect(plan.batches[0]?.studyId).toBe('s1');
    expect(plan.batches[0]?.documentIds).toEqual(['art', 'reg']);
    expect(plan.batches[0]?.imageDocumentIds).toEqual([]);
    // 入力トークンは 2 文書の本文 + 見出しの合計
    expect(plan.batches[0]?.tokensInEstimate).toBe(
      expectedTokensIn([2_000, 1_000], STUDY_FIELD_CHARS),
    );
  });

  it('study 内の no_text_layer 文書は除外せず、画像入力（imageDocumentIds）として連結する（pdf_native）', () => {
    const plan = planRun({
      documents: [
        makeDocument({ documentId: 'art', studyId: 's1', documentRole: 'article', charCount: 2_000 }),
        makeDocument({
          documentId: 'scan',
          studyId: 's1',
          documentRole: 'supplement',
          textStatus: 'no_text_layer',
          textRef: null,
          pageCount: 3,
        }),
      ],
      fields: [STUDY_FIELD],
      model: 'gemini-2.5-pro',
    });
    expect(plan.batches).toHaveLength(1);
    // documentIds は role 固定順（article → supplement）のまま no_text_layer 文書も含む
    expect(plan.batches[0]?.documentIds).toEqual(['art', 'scan']);
    expect(plan.batches[0]?.imageDocumentIds).toEqual(['scan']);
    expect(plan.inputMode).toBe('pdf_native');
    // テキスト文書ぶん（本文 2,000 文字）と画像文書ぶん（3 ページ）を別建てで合算する
    expect(plan.batches[0]?.tokensInEstimate).toBe(
      expectedTokensIn([2_000], STUDY_FIELD_CHARS) + expectedImageTokens(3),
    );
  });

  it('全文書が no_text_layer の study も除外せず、画像入力のみのバッチを作る', () => {
    const plan = planRun({
      documents: [
        makeDocument({
          documentId: 'a',
          studyId: 's1',
          textStatus: 'no_text_layer',
          textRef: null,
          pageCount: 2,
        }),
        makeDocument({ documentId: 'b', studyId: 's2', charCount: 3_000 }),
      ],
      fields: [STUDY_FIELD],
      model: 'gemini-2.5-pro',
    });
    expect(plan.batches).toHaveLength(2);
    const s1Batch = plan.batches.find((batch) => batch.studyId === 's1');
    const s2Batch = plan.batches.find((batch) => batch.studyId === 's2');
    expect(s1Batch?.documentIds).toEqual(['a']);
    expect(s1Batch?.imageDocumentIds).toEqual(['a']);
    expect(s1Batch?.tokensInEstimate).toBe(expectedTokensIn([], STUDY_FIELD_CHARS) + expectedImageTokens(2));
    expect(s2Batch?.documentIds).toEqual(['b']);
    expect(s2Batch?.imageDocumentIds).toEqual([]);
    expect(plan.inputMode).toBe('pdf_native');
  });

  it('DOCUMENT_ROLE_ORDER に無いロールは末尾へ並べる（未知が先・防御的フォールバック）', () => {
    const plan = planRun({
      documents: [
        makeDocument({
          documentId: 'unknown',
          studyId: 's1',
          documentRole: 'weird' as DocumentRecord['documentRole'],
          charCount: 1_000,
        }),
        makeDocument({ documentId: 'art', studyId: 's1', documentRole: 'article', charCount: 2_000 }),
      ],
      fields: [STUDY_FIELD],
      model: 'gemini-2.5-pro',
    });
    expect(plan.batches[0]?.documentIds).toEqual(['art', 'unknown']);
  });

  it('未知ロールが複数あっても末尾へ取り込み順で並べる（比較の全方向を網羅）', () => {
    const plan = planRun({
      documents: [
        makeDocument({ documentId: 'art', studyId: 's1', documentRole: 'article', charCount: 2_000 }),
        makeDocument({
          documentId: 'wa',
          studyId: 's1',
          documentRole: 'weird-a' as DocumentRecord['documentRole'],
          charCount: 1_000,
        }),
        makeDocument({
          documentId: 'wb',
          studyId: 's1',
          documentRole: 'weird-b' as DocumentRecord['documentRole'],
          charCount: 1_000,
        }),
      ],
      fields: [STUDY_FIELD],
      model: 'gemini-2.5-pro',
    });
    expect(plan.batches[0]?.documentIds).toEqual(['art', 'wa', 'wb']);
  });
});

describe('planRun の画像文書のトークン概算（pdf_native）', () => {
  it('FALLBACK_DOCUMENT_PAGES は FALLBACK_DOCUMENT_CHARS / FALLBACK_CHARS_PER_PAGE（= 10）', () => {
    expect(FALLBACK_DOCUMENT_PAGES).toBe(10);
    expect(FALLBACK_DOCUMENT_PAGES).toBe(FALLBACK_DOCUMENT_CHARS / FALLBACK_CHARS_PER_PAGE);
  });

  it('page_count がある画像文書はページ数 × APPROX_IMAGE_TOKENS_PER_PAGE + 見出しぶんで概算する', () => {
    const plan = planRun({
      documents: [
        makeDocument({
          documentId: 'd1',
          textStatus: 'no_text_layer',
          textRef: null,
          pageCount: 7,
          charCount: null,
        }),
      ],
      fields: [STUDY_FIELD],
      model: 'gemini-2.5-pro',
    });
    expect(plan.batches[0]?.tokensInEstimate).toBe(
      expectedTokensIn([], STUDY_FIELD_CHARS) + expectedImageTokens(7),
    );
    // 画像文書は char_count を使わないため「文字数が未取得」の警告は出さない
    expect(plan.warnings).not.toContain('文字数が未取得の文献 1 件は既定値で概算しています');
  });

  it('page_count 欠損の画像文書は FALLBACK_DOCUMENT_PAGES で概算する', () => {
    const plan = planRun({
      documents: [
        makeDocument({
          documentId: 'd1',
          textStatus: 'no_text_layer',
          textRef: null,
          pageCount: null,
          charCount: null,
        }),
      ],
      fields: [STUDY_FIELD],
      model: 'gemini-2.5-pro',
    });
    expect(plan.batches[0]?.tokensInEstimate).toBe(
      expectedTokensIn([], STUDY_FIELD_CHARS) + expectedImageTokens(FALLBACK_DOCUMENT_PAGES),
    );
  });

  it('study 内で text + image が混在する場合、テキスト分と画像分を別建てで合算する', () => {
    const plan = planRun({
      documents: [
        makeDocument({ documentId: 'art', studyId: 's1', documentRole: 'article', charCount: 5_000 }),
        makeDocument({
          documentId: 'scan',
          studyId: 's1',
          documentRole: 'supplement',
          textStatus: 'no_text_layer',
          textRef: null,
          pageCount: 4,
        }),
      ],
      fields: [STUDY_FIELD],
      model: 'gemini-2.5-pro',
    });
    expect(plan.batches[0]?.tokensInEstimate).toBe(
      expectedTokensIn([5_000], STUDY_FIELD_CHARS) + expectedImageTokens(4),
    );
  });
});

describe('planRun のコスト概算と画像入力（pdf_native）の警告', () => {
  it('Haiku の長い入力の段は合計でなくバッチごとに選ぶ', () => {
    const input = { fields: [STUDY_FIELD], model: 'claude-haiku-5-5' };
    const plan = planRun({ ...input, documents: [
      makeDocument({ documentId: 'a', charCount: 240_000 }),
      makeDocument({ documentId: 'b', charCount: 240_000 }),
    ] });
    expect(plan.batches).toHaveLength(2);
    expect(plan.tokensInEstimate).toBeGreaterThan(100_000);
    const baseCost = plan.batches.reduce((sum, batch) => {
      expect(batch.tokensInEstimate).toBeLessThan(100_000);
      return sum + (batch.tokensInEstimate * 0.1 + batch.tokensOutEstimate * plan.thinkingOutputMultiplier * 0.5) / 1e6;
    }, 0);
    expect(plan.costEstimateUsd).toBeCloseTo(baseCost, 12);
    const long = planRun({ ...input, documents: [makeDocument({ documentId: 'a', charCount: 440_000 })] });
    expect(long.batches).toHaveLength(1);
    expect(long.tokensInEstimate).toBeGreaterThan(100_000);
    expect(long.costEstimateUsd).toBeCloseTo(
      (long.tokensInEstimate * 0.5 + long.tokensOutEstimate * long.thinkingOutputMultiplier * 2.5) / 1e6, 12,
    );
  });

  it('単価表にあるモデルは合計トークンからコストを概算する', () => {
    const plan = planRun({
      documents: [makeDocument({ documentId: 'd1' })],
      fields: [STUDY_FIELD],
      model: 'gemini-2.5-pro',
    });
    expect(plan.costEstimateUsd).toBe(
      estimateCostUsd(
        'gemini-2.5-pro',
        plan.tokensInEstimate,
        plan.tokensOutEstimate * resolveThinkingOutputMultiplier('gemini-2.5-pro'),
      ),
    );
    expect(plan.costEstimateUsd).toBeGreaterThan(0);
  });

  it('単価表に無いモデルはコスト null + 警告', () => {
    const plan = planRun({
      documents: [makeDocument({ documentId: 'd1' })],
      fields: [STUDY_FIELD],
      model: 'unknown-model',
    });
    expect(plan.costEstimateUsd).toBeNull();
    expect(plan.warnings).toEqual(['モデル「unknown-model」は単価表に無いためコストを概算できません']);
  });

  it('画像入力が無ければ inputMode は text_only で pdf_native の警告も出さない', () => {
    const plan = planRun({
      documents: [makeDocument({ documentId: 'd1' })],
      fields: [STUDY_FIELD],
      model: 'gemini-2.5-pro',
    });
    expect(plan.inputMode).toBe('text_only');
    expect(plan.warnings).toEqual([expect.stringContaining('思考（thinking）')]);
  });

  it('テキスト層がない文献は画像入力として含め、pdf_native の警告を出す（対象外にはしない）', () => {
    const plan = planRun({
      documents: [
        makeDocument({ documentId: 'd1' }),
        makeDocument({
          documentId: 'd2',
          textStatus: 'no_text_layer',
          textRef: null,
          pageCount: 4,
        }),
      ],
      fields: [STUDY_FIELD],
      model: 'gemini-2.5-pro',
    });
    expect(plan.batches).toHaveLength(2);
    expect(plan.batches.find((b) => b.studyId === 'd1')?.imageDocumentIds).toEqual([]);
    expect(plan.batches.find((b) => b.studyId === 'd2')?.imageDocumentIds).toEqual(['d2']);
    expect(plan.inputMode).toBe('pdf_native');
    expect(plan.warnings).toEqual([
      expect.stringContaining('思考（thinking）'),
      'テキスト層がない文献 1 件はページ画像として LLM へ送信します（pdf_native。画像トークンぶんコストが増えます）',
    ]);
  });

  it('全文献が no_text_layer でも「対象外」にはせず、1 study 1 バッチとして画像入力で計画する', () => {
    const plan = planRun({
      documents: [
        makeDocument({
          documentId: 'd1',
          textStatus: 'no_text_layer',
          textRef: null,
          pageCount: 5,
        }),
      ],
      fields: [STUDY_FIELD],
      model: 'gemini-2.5-pro',
    });
    expect(plan.batches).toHaveLength(1);
    expect(plan.batches[0]?.imageDocumentIds).toEqual(['d1']);
    expect(plan.tokensInEstimate).toBeGreaterThan(0);
    expect(plan.inputMode).toBe('pdf_native');
    expect(plan.warnings).toEqual([
      expect.stringContaining('思考（thinking）'),
      'テキスト層がない文献 1 件はページ画像として LLM へ送信します（pdf_native。画像トークンぶんコストが増えます）',
    ]);
  });
});

describe('planRun の画像対応不明モデルの警告（B: 画像非対応モデルの実行ブロック）', () => {
  it('画像入力を含むバッチで画像対応が unknown（カタログ外）のモデルなら警告を 1 件足す', () => {
    const plan = planRun({
      documents: [
        makeDocument({ documentId: 'd1', textStatus: 'no_text_layer', textRef: null, pageCount: 3 }),
      ],
      fields: [STUDY_FIELD],
      model: 'mystery-model',
    });
    expect(plan.warnings).toContain(
      'モデル「mystery-model」が画像入力に対応しているか分かっていません（カタログ外）。テキスト層のない文献が正しく読めない可能性があります',
    );
  });

  it('modelSelected: false（モデル未選択の代入値）なら unknown 警告を出さない', () => {
    // extractView.ts の renderEstimate はモデル未選択時に model: 'unknown' という文字列を
    // 代入して呼ぶ経路があるため、その代入値を「画像対応が不明なモデル」と誤検出しないことを確認する
    const plan = planRun({
      documents: [
        makeDocument({ documentId: 'd1', textStatus: 'no_text_layer', textRef: null, pageCount: 3 }),
      ],
      fields: [STUDY_FIELD],
      model: 'unknown',
      modelSelected: false,
    });
    expect(plan.warnings).not.toContain(
      'モデル「unknown」が画像入力に対応しているか分かっていません（カタログ外）。テキスト層のない文献が正しく読めない可能性があります',
    );
  });

  it('画像入力が無ければ unknown モデルでも警告を出さない（単価表の警告とは独立）', () => {
    const plan = planRun({
      documents: [makeDocument({ documentId: 'd1' })],
      fields: [STUDY_FIELD],
      model: 'mystery-model',
    });
    expect(plan.warnings).toEqual([
      'モデル「mystery-model」は単価表に無いためコストを概算できません',
    ]);
  });
});

describe('既定トークン予算', () => {
  it('入力 200,000 / 出力 8,000 トークンを既定とする', () => {
    expect(DEFAULT_RUN_TOKEN_BUDGET).toEqual({
      maxInputTokensPerCall: 200_000,
      maxOutputTokensPerCall: 8_000,
    });
  });
});

describe('planRun の思考出力倍率（issue #261）', () => {
  it.each(['gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-3.1-flash-lite'])(
    '%s の思考倍率はコストにのみ適用し、本文トークンと分割は変えない',
    (model) => {
      const input = {
        documents: [makeDocument({ documentId: 'd1' })],
        fields: [STUDY_FIELD],
        budget: { maxOutputTokensPerCall: STUDY_TOKENS_OUT },
      };
      const plan = planRun({ ...input, model });
      const baseline = planRun({ ...input, model: 'gemini-3.1-flash-lite' });
      const multiplier = resolveThinkingOutputMultiplier(model);
      expect(plan.thinkingOutputMultiplier).toBe(multiplier);
      expect(plan.tokensOutEstimate).toBe(STUDY_TOKENS_OUT);
      expect(plan.batches).toEqual(baseline.batches);
      expect(plan.batches).toHaveLength(1);
      expect(plan.batches[0]?.overBudget).toBe(false);
      expect(plan.costEstimateUsd).toBe(
        estimateCostUsd(model, plan.tokensInEstimate, STUDY_TOKENS_OUT * multiplier),
      );
      if (multiplier > 1) {
        expect(plan.warnings).toEqual([
          '思考（thinking）トークンを見込み、コスト概算では出力トークンに ' +
            `×${multiplier.toFixed(2)} を掛けています` +
            '（表示の出力トークン数は応答本文ぶんのみ）',
        ]);
      } else {
        expect(plan.warnings).toEqual([]);
      }
    },
  );

  it('単価表に無いモデルは既定倍率を持つが、思考の警告は出さない', () => {
    const plan = planRun({
      documents: [makeDocument({ documentId: 'd1' })],
      fields: [STUDY_FIELD],
      model: 'unknown-model',
    });
    expect(plan.thinkingOutputMultiplier).toBe(DEFAULT_THINKING_OUTPUT_MULTIPLIER);
    expect(plan.costEstimateUsd).toBeNull();
    expect(plan.warnings).toEqual([
      'モデル「unknown-model」は単価表に無いためコストを概算できません',
    ]);
  });
});

test('複数引用では出力を上限件数ぶん見積もり、入力にも設定行を含める', () => {
  const input = { documents: [makeDocument({ documentId: 'd' })], fields: [STUDY_FIELD], model: 'gemini-2.5-pro' };
  const single = planRun(input);
  const multi = planRun({ ...input, fields: [{ ...STUDY_FIELD, maxQuotes: 10 }] });
  expect(multi.tokensOutEstimate).toBe(Math.ceil(OUTPUT_CHARS_PER_ITEM * 10 / APPROX_CHARS_PER_TOKEN));
  expect(multi.tokensInEstimate).toBeGreaterThan(single.tokensInEstimate);
});

describe('section 分割されたアウトカムバッチのプロンプト', () => {
  it('既定の出力予算を超えたスキーマでも outcome_result だけのバッチに番号づけ規約を含める', () => {
    const fields = [
      makeField({ fieldId: 'study', fieldName: 'design', section: 'identification' }),
      makeField({ fieldId: 'arm', fieldName: 'group', entityLevel: 'arm', section: 'intervention' }),
      ...Array.from({ length: 26 }, (_, index) => makeField({
        fieldId: `outcome_${index}`,
        fieldName: `result_${index}`,
        fieldIndex: index + 2,
        entityLevel: 'outcome_result',
        section: 'outcomes',
      })),
    ];
    // study 1 + arm 2 + outcome_result 26 × 4 = 107 要素、8,025 トークン。
    const plan = planRun({
      documents: [makeDocument({ documentId: 'doc' })], fields, model: 'unknown',
    });
    expect(plan.tokensOutEstimate).toBe(8_962);
    expect(plan.tokensOutEstimate).toBeGreaterThan(DEFAULT_RUN_TOKEN_BUDGET.maxOutputTokensPerCall);
    expect(plan.batches.map((batch) => batch.section)).toEqual(['identification', 'intervention', 'outcomes']);
    const batch = plan.batches.find((candidate) => candidate.section === 'outcomes')!;
    const outcomeFields = fields.filter((field) => batch.fieldIds.includes(field.fieldId));
    expect(outcomeFields).toHaveLength(26);
    expect(batch.fieldIds).toEqual(outcomeFields.map((field) => field.fieldId));
    expect(outcomeFields.every((field) => field.entityLevel === 'outcome_result')).toBe(true);
    const prompt = buildExtractDataUserPrompt({
      fields: outcomeFields,
      documents: [{ role: 'article', filename: 'trial.pdf', mode: 'text', pages: [{ page: 1, text: 'Trial' }] }],
    });
    expect(prompt).toContain("<n> is the arm NUMBER, never the arm's name");
    expect(prompt).toContain('in order of first appearance');
  });
});


test.each([
  { exclusiveValues: [], freeTextValues: [] },
  { exclusiveValues: ['None'], freeTextValues: ['Other'] },
  { exclusiveValues: ['Students', 'Other', 'None'], freeTextValues: [] },
])('複数選択の追加定義行と応答要素数を概算する %p', (multiSelect) => {
  const field = makeField({ fieldId: 'multi', fieldName: 'participants', dataType: 'enum', allowedValues: 'Students|Other|None', multiSelect });
  const documents = [makeDocument({ documentId: 'd' })];
  const actual = planRun({ fields: [field], documents, model: 'unknown' });
  const extra = '  multi_select: true\n'.length
    + (multiSelect.exclusiveValues.length ? `  exclusive_values: ${multiSelect.exclusiveValues.join('|')}\n`.length : 0)
    + (multiSelect.freeTextValues.length ? `  free_text_values: ${multiSelect.freeTextValues.join('|')}\n`.length : 0);
  const chars = PROMPT_SCAFFOLD_CHARS + FIELD_PROMPT_OVERHEAD_CHARS + field.fieldId.length + field.fieldName.length
    + field.allowedValues!.length + DOCUMENT_SEPARATOR_CHARS + documents[0]!.charCount! + extra;
  expect(actual.tokensInEstimate).toBe(Math.ceil(chars / APPROX_CHARS_PER_TOKEN));
  expect(actual.tokensOutEstimate).toBe(Math.ceil(Math.max(1, 3 - multiSelect.exclusiveValues.length) * OUTPUT_CHARS_PER_ITEM / APPROX_CHARS_PER_TOKEN));
  expect(OUTPUT_CHARS_PER_ITEM).toBe(335);
});

test('抽出前の見積もりは現在日時で Gemini Flash の単価を選ぶ', () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-12-31T23:59:59.999Z'));
  try {
    const input = { documents: [makeDocument({ documentId: 'd1' })], fields: [STUDY_FIELD], model: 'gemini-3.8-flash' };
    const before = planRun(input);
    jest.setSystemTime(new Date('2027-01-01T00:00:00Z'));
    const after = planRun(input);
    expect(before.costEstimateUsd).toBeGreaterThan(0);
    expect(after.costEstimateUsd).toBeCloseTo(before.costEstimateUsd! * 2, 12);
  } finally {
    jest.useRealTimers();
  }
});

describe('アウトカムを小分けで聞く', () => {
  const result = makeField({ fieldId: 'value', fieldName: 'value', entityLevel: 'outcome_result', section: '結果', fieldIndex: 1 });
  const unit = { ...result, fieldId: 'unit', fieldName: 'unit', section: '別の節', fieldIndex: 2 };
  const base = { documents: [makeDocument({ documentId: 's' })], fields: [unit, STUDY_FIELD, result], model: 'gemini-2.5-pro' };
  const outcomeChunking = { outcomesPerRequest: 2, outcomeIds: ['a', 'b', 'c', 'd', 'e'] };

  test('オフ、一覧が指定件数以下、対象項目なしなら計画は変わらない', () => {
    const original = planRun(base);
    expect(planRun({ ...base, outcomeChunking: null })).toEqual(original);
    for (const outcomesPerRequest of [0, 1.5]) {
      expect(planRun({ ...base, outcomeChunking: { ...outcomeChunking, outcomesPerRequest } })).toEqual(original);
    }
    for (const outcomeIds of [[], ['a'], ['a', 'b']]) {
      expect(planRun({ ...base, outcomeChunking: { ...outcomeChunking, outcomeIds } })).toEqual(original);
    }
    const study = { ...base, fields: [STUDY_FIELD] };
    expect(planRun({ ...study, outcomeChunking })).toEqual(planRun(study));
  });

  test('自動では結果項目だけで分割を決め、警告にも実際の件数を使う', () => {
    const auto = { outcomesPerRequest: 'auto' as const, outcomeIds: Array.from('abcdefghij') };
    expect(planRun({ ...base, outcomeChunking: auto })).toEqual(planRun(base));
    const outcomeIds = [...auto.outcomeIds, 'k'];
    const plan = planRun({ ...base, outcomeChunking: { ...auto, outcomeIds } });
    expect(plan.batches.map((batch) => batch.outcomeIds)).toEqual([
      undefined, ['a', 'b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i'], ['j', 'k'],
    ]);
    expect(plan.warnings).toContain('アウトカムを 3 件ずつ小分けで聞く設定のため、依頼を 4 件足しています（費用はそのぶん増えます）');
  });

  test.each([false, true])('自動分割の出力は末尾も割り当て件数と 2 群で見積もる（計算可 %s）', (allowDerivation) => {
    const outcomeIds = Array.from({ length: 27 }, (_, i) => String(i));
    const input = {
      ...base,
      fields: [makeField({ fieldId: 'n', fieldName: 'n', entityLevel: 'outcome_result', dataType: 'integer', allowDerivation })],
    };
    const plan = planRun({ ...input, outcomeChunking: { outcomesPerRequest: 'auto', outcomeIds } });
    const chars = OUTPUT_CHARS_PER_ITEM + (allowDerivation ? DERIVATION_OUTPUT_CHARS_PER_ITEM : 0);
    const outputs = plan.batches.map((batch) => batch.tokensOutEstimate);
    expect(outputs).toEqual([6, 6, 6, 6, 3].map((count) => Math.ceil(count * 2 * chars / APPROX_CHARS_PER_TOKEN)));
    expect(outputs[0]).toBeGreaterThan(outputs[4]!);

    const fixed = planRun({ ...input, outcomeChunking: { outcomesPerRequest: 3, outcomeIds } });
    const unsplit = planRun(input);
    expect(fixed.batches.map((batch) => batch.tokensOutEstimate)).toEqual(Array(9).fill(unsplit.tokensOutEstimate));
    expect(outputs[0]).toBeGreaterThan(fixed.batches[0]!.tokensOutEstimate);
  });

  test('通常項目の後に全結果項目を繰り返し、費用とトークンを加算する', () => {
    const original = planRun(base);
    const plan = planRun({ ...base, outcomeChunking });
    expect(original.batches).toHaveLength(1);
    expect(plan.batches.map((batch) => batch.outcomeIds)).toEqual([undefined, ['a', 'b'], ['c', 'd'], ['e']]);
    expect(plan.batches[0]).toMatchObject({ section: null, fieldIds: [STUDY_FIELD.fieldId] });
    for (const batch of plan.batches.slice(1)) {
      expect(batch).toMatchObject({ section: '結果', fieldIds: ['value', 'unit'], overBudget: false });
    }
    expect(plan.warnings).toContain('アウトカムを 2 件ずつ小分けで聞く設定のため、依頼を 3 件足しています（費用はそのぶん増えます）');
    expect(plan.tokensInEstimate).toBeGreaterThan(original.tokensInEstimate);
    expect(plan.tokensOutEstimate).toBeGreaterThan(original.tokensOutEstimate);
    expect(plan.costEstimateUsd).toBeGreaterThan(original.costEstimateUsd!);
    const only = planRun({ ...base, fields: [result], outcomeChunking });
    expect(only.batches).toHaveLength(3);
    expect(only.tokensInEstimate).toBe(3 * only.batches[0]!.tokensInEstimate);
  });

  test('通常項目が節で分かれ、結果項目が通常項目と同じ節にあれば依頼は 2 件から 5 件に増える', () => {
    const input = {
      ...base, budget: { maxInputTokensPerCall: 1 },
      fields: [...base.fields, { ...STUDY_FIELD, fieldId: 'other', section: '結果' }],
    };
    expect(planRun(input).batches).toHaveLength(2);
    const plan = planRun({ ...input, outcomeChunking });
    expect(plan.batches).toHaveLength(5);
    expect(plan.warnings.join(' ')).toContain('依頼を 3 件足しています');
  });

  test('予算超過時も研究ごとに通常項目を節で分けてから結果を並べる', () => {
    const plan = planRun({
      ...base, outcomeChunking, budget: { maxInputTokensPerCall: 1 },
      documents: [...base.documents, makeDocument({ documentId: 't' })],
      fields: [...base.fields, { ...STUDY_FIELD, fieldId: 'other', section: 'other' }],
    });
    expect(plan.batches.map((batch) => batch.studyId)).toEqual(['s', 's', 's', 's', 's', 't', 't', 't', 't', 't']);
    expect(plan.batches.slice(0, 5).map((batch) => batch.section)).toEqual(['methods', 'other', '結果', '結果', '結果']);
    expect(plan.batches.every((batch) => batch.overBudget)).toBe(true);
    expect(plan.warnings.join(' ')).toContain('依頼を 4 件足しています');
  });
});
