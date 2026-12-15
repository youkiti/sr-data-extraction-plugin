// extract-data skill（プロンプト管理）の単体テスト
// - プロンプト構築: 項目定義の条件付き行・entity_key 規約の出し分け・複数文書のロール付き連結
// - pdf_native: 画像文書（mode: 'image'）のプロンプト注記 + buildExtractDataUserContent の
//   画像パート構築（handoff-scanned-pdf-native-highlight.md §7.4 PR2）
// - 応答パース: フェンス剥がし + JSON 不正の AiOutputFormatError + validateAiOutput への委譲（document_index 込み）
import type { DocumentRole } from '../../../../../src/domain/document';
import type { SchemaField } from '../../../../../src/domain/schemaField';
import type { ChatContentPart } from '../../../../../src/lib/llm/LLMProvider';
import {
  buildExtractDataSystemPrompt,
  buildExtractDataUserContent,
  buildExtractDataUserPrompt,
  extractDataResponseSchema,
  parseExtractDataResponse,
  EXTRACT_DATA_ARM_COMPLETENESS_RULE,
  EXTRACT_DATA_OUTCOME_SOURCE_RULE,
  EXTRACT_DATA_DERIVED_VALUES_RULE,
  hasDerivableField,
  EXTRACT_DATA_PROMPT_VERSION,
  EXTRACT_DATA_RESPONSE_SCHEMA,
  EXTRACT_DATA_SKILL_NAME,
  EXTRACT_DATA_SYSTEM_PROMPT,
  type ExtractDataDocument,
  type ExtractDataImagePage,
} from '../../../../../src/features/extraction/skills/extractData';
import { AiOutputFormatError } from '../../../../../src/features/extraction/validateAiOutput';

function makeField(
  overrides: Pick<SchemaField, 'fieldId' | 'fieldName' | 'entityLevel' | 'dataType'> &
    Partial<SchemaField>,
): SchemaField {
  return {
    maxQuotes: null,
    multiSelect: null,
    schemaVersion: 1,
    fieldIndex: 0,
    section: 'methods',
    fieldLabel: overrides.fieldName,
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

const STUDY_FIELD = makeField({
  fieldId: 'f_design',
  fieldName: 'study_design',
  entityLevel: 'study',
  dataType: 'text',
});

const ARM_FIELD = makeField({
  allowDerivation: true,
  fieldId: 'f_arm_n',
  fieldName: 'sample_size_arm',
  entityLevel: 'arm',
  dataType: 'integer',
});

test('計算規則と応答キーは許可した数値項目があるバッチだけに出す', () => {
  const documents: ExtractDataDocument[] = [{ role: 'article', filename: 'a.pdf', mode: 'text', pages: [{ page: 1, text: 'n=24' }] }];
  const allowed = buildExtractDataUserPrompt({ fields: [ARM_FIELD], documents });
  expect(hasDerivableField([ARM_FIELD])).toBe(true);
  expect(allowed).toContain('  derivation: allowed');
  expect(allowed).toContain(EXTRACT_DATA_DERIVED_VALUES_RULE);
  expect(allowed).toContain('"derivation": {');
  const disabled = buildExtractDataUserPrompt({ fields: [{ ...ARM_FIELD, allowDerivation: false }, STUDY_FIELD], documents });
  expect(disabled).not.toContain('derivation: allowed');
  expect(disabled).not.toContain('## Derived values');
  expect(disabled).not.toContain('"derivation":');
  expect(extractDataResponseSchema()).toBe(EXTRACT_DATA_RESPONSE_SCHEMA);
});

const OUTCOME_FIELD = makeField({
  fieldId: 'f_mortality',
  fieldName: 'mortality_n',
  entityLevel: 'outcome_result',
  dataType: 'integer',
});

const ROB_FIELD = makeField({
  fieldId: 'f_rob_rand',
  fieldName: 'rob_randomization',
  entityLevel: 'rob_domain',
  dataType: 'enum',
  allowedValues: 'low|some_concerns|high',
});

const PAGES = [
  { page: 1, text: 'A randomized controlled trial of 120 patients.' },
  { page: 2, text: 'Mortality at 30 days was 12% vs 18%.' },
];

function makeDoc(
  overrides: Partial<{ role: DocumentRole; filename: string; pages: typeof PAGES }> = {},
): ExtractDataDocument {
  return {
    role: 'article' as DocumentRole,
    filename: 'smith2020.pdf',
    mode: 'text',
    pages: PAGES,
    ...overrides,
  };
}

const IMAGE_PAGES: ExtractDataImagePage[] = [
  { page: 1, mimeType: 'image/png', dataBase64: 'QUJD' },
  { page: 2, mimeType: 'image/png', dataBase64: 'REVG' },
];

function makeImageDoc(
  overrides: Partial<{ role: DocumentRole; filename: string; imagePages: ExtractDataImagePage[] }> = {},
): ExtractDataDocument {
  return {
    role: 'supplement' as DocumentRole,
    filename: 'scan.pdf',
    mode: 'image',
    imagePages: IMAGE_PAGES,
    ...overrides,
  };
}

const DOCS = [makeDoc()];

describe('アウトカムの一覧', () => {
  const outcomeList = [
    { outcomeId: 'mortality', outcomeLabel: '全死亡', description: 'All-cause death', typicalTimepoints: '30d|90d' },
    { outcomeId: 'pain', outcomeLabel: '疼痛', description: null, typicalTimepoints: null },
  ];

  const previous = 'Findings for outcomes not in this list may be returned with a new snake_case outcome id.\n\n';
  const restricted = 'Return findings only for the outcomes in this list. Do not return any other outcome, even when the article reports it.\n\n';

  test('小分けの指定で一覧外の規則だけを替え、false と省略では従来の文面を保つ', () => {
    const input = { fields: [OUTCOME_FIELD], documents: DOCS, outcomeList };
    const before = buildExtractDataUserContent(input);
    const after = buildExtractDataUserContent({ ...input, outcomeListOnly: true }) as string;
    expect(before).toContain(previous);
    expect(buildExtractDataUserContent({ ...input, outcomeListOnly: false })).toBe(before);
    expect(after).toContain(restricted);
    expect(after).not.toContain(previous);
    expect(after.replace(restricted, previous)).toBe(before);
  });

  test('画像文書でも小分けの指定で一覧外の規則だけを替える', () => {
    const input = { fields: [OUTCOME_FIELD], documents: [makeImageDoc()], outcomeList };
    const before = buildExtractDataUserContent(input);
    const after = buildExtractDataUserContent({ ...input, outcomeListOnly: true }) as ChatContentPart[];
    expect(buildExtractDataUserContent({ ...input, outcomeListOnly: false })).toEqual(before);
    expect(after.some((part) => part.type === 'text' && part.text.includes(restricted))).toBe(true);
    expect(after.map((part) => part.type === 'text'
      ? { ...part, text: part.text.replace(restricted, previous) }
      : part)).toEqual(before);
  });

  test('一覧が空か outcome_result がなければ小分けを指定しても変わらない', () => {
    for (const documents of [DOCS, [makeImageDoc()]]) {
      for (const input of [
        { fields: [OUTCOME_FIELD], documents, outcomeList: [] },
        { fields: [STUDY_FIELD], documents, outcomeList },
      ]) {
        expect(buildExtractDataUserContent({ ...input, outcomeListOnly: true })).toEqual(buildExtractDataUserContent(input));
      }
    }
  });

  test('出所規則と既知キーの間に一覧・id・時点・一覧外の規則を載せる', () => {
    const input = { fields: [OUTCOME_FIELD], documents: DOCS, knownOutcomeEntityKeys: ['outcome:mortality|time:30d'] };
    const before = buildExtractDataUserPrompt(input);
    const after = buildExtractDataUserPrompt({ ...input, outcomeList });
    const start = after.indexOf('## Outcome list');
    const end = after.indexOf('## Outcome entities already identified');
    expect(after.slice(0, start).trimEnd().endsWith(EXTRACT_DATA_OUTCOME_SOURCE_RULE)).toBe(true);
    expect(after.slice(start, end)).toContain('outcome:<outcome_id>');
    expect(after.slice(start, end)).toContain('|time:<token>');
    expect(after.slice(start, end)).toContain('new snake_case outcome id');
    expect(after.slice(start, end)).toContain('do not fix or restrict the timepoints');
    expect(after.slice(start, end)).toContain('- outcome_id: mortality; label: 全死亡; description: All-cause death; typical timepoints (reference only): 30d|90d');
    expect(after.slice(start, end)).toContain('- outcome_id: pain; label: 疼痛\n');
    expect(after.slice(0, start) + after.slice(end)).toBe(before);
  });

  test('空の一覧や outcome_result の無いバッチは文字列も画像入力も変えない', () => {
    for (const fields of [[STUDY_FIELD], [OUTCOME_FIELD]]) {
      for (const documents of [DOCS, [makeImageDoc()]]) {
        const input = { fields, documents };
        expect(buildExtractDataUserContent({ ...input, outcomeList: [] })).toEqual(buildExtractDataUserContent(input));
        if (fields[0] === STUDY_FIELD) {
          expect(buildExtractDataUserContent({ ...input, outcomeList })).toEqual(buildExtractDataUserContent(input));
        } else {
          expect(JSON.stringify(buildExtractDataUserContent({ ...input, outcomeList }))).toContain('## Outcome list');
        }
      }
    }
  });
});

describe('先行バッチの outcome_result キー', () => {
  const keys = ['outcome:mortality|arm:2|time:30d', 'outcome:mortality|arm:1|time:30d'];
  const heading = '## Outcome entities already identified';

  test('既存の出所規則の後に初出順の一覧と再利用規約を追加する', () => {
    const input = { fields: [OUTCOME_FIELD], documents: DOCS };
    const before = buildExtractDataUserPrompt(input);
    const after = buildExtractDataUserPrompt({ ...input, knownOutcomeEntityKeys: keys });
    expect(after.startsWith(`${before}\n\n${heading}`)).toBe(true);
    expect(after).toContain('reuse that entity_key exactly, character for character');
    expect(after).toContain('Create a new entity_key under the existing rules only');
    expect(after.endsWith(keys.join('\n'))).toBe(true);
    expect(before.endsWith(EXTRACT_DATA_OUTCOME_SOURCE_RULE)).toBe(true);
    expect(buildExtractDataUserPrompt({ ...input, knownOutcomeEntityKeys: [] })).toBe(before);
    expect(before).not.toContain(heading);
  });

  test('outcome_result 項目が無いバッチの文字列を変えない', () => {
    const input = { fields: [STUDY_FIELD, ARM_FIELD, ROB_FIELD], documents: DOCS };
    const before = buildExtractDataUserPrompt(input);
    expect(buildExtractDataUserPrompt({ ...input, knownOutcomeEntityKeys: keys })).toBe(before);
    expect(before).not.toContain(heading);
  });

  test('画像経路でも prefix を保ち、末尾の suffix テキストだけに追加する', () => {
    const input = { fields: [OUTCOME_FIELD], documents: [makeImageDoc()] };
    const before = buildExtractDataUserContent(input) as ChatContentPart[];
    const after = buildExtractDataUserContent({ ...input, knownOutcomeEntityKeys: keys }) as ChatContentPart[];
    expect(after.slice(0, -1)).toEqual(before.slice(0, -1));
    const suffix = after[after.length - 1] as { type: 'text'; text: string };
    expect(suffix.type).toBe('text');
    expect(suffix.text).toContain(`${EXTRACT_DATA_OUTCOME_SOURCE_RULE}\n\n${heading}`);
    expect(suffix.text.endsWith(keys.join('\n'))).toBe(true);
  });
});

describe('本文とページ画像の併用', () => {
  const doc: ExtractDataDocument = {
    role: 'article', filename: 'flow.pdf', mode: 'text_with_images', pages: PAGES, imagePages: IMAGE_PAGES,
  };

  test('本文を保ち、文書順・ページ順のラベル付きで画像を添付する', () => {
    const content = buildExtractDataUserContent({ fields: [STUDY_FIELD], documents: [makeDoc(), doc, makeImageDoc()] }) as ChatContentPart[];
    expect(content[0]).toEqual(expect.objectContaining({ text: expect.stringContaining(PAGES[0]!.text) }));
    expect(content[0]).toEqual(expect.objectContaining({ text: expect.stringContaining('both text and page images') }));
    expect(content[1]).toEqual({ type: 'text', text: '[Document 2/3 page 1]' });
    expect(content[3]).toEqual({ type: 'text', text: '[Document 2/3 page 2]' });
    expect(content[5]).toEqual({ type: 'text', text: '[Document 3/3 page 1]' });
  });

  test('併用時だけ本文引用優先と画像だけの逐語書き起こし規約を追加する', () => {
    expect(buildExtractDataSystemPrompt(false, false)).toBe(EXTRACT_DATA_SYSTEM_PROMPT);
    expect(buildExtractDataSystemPrompt(true, false)).toBe(buildExtractDataSystemPrompt(true));
    const system = buildExtractDataSystemPrompt(false, true);
    expect(system).toContain('If the reported value also appears in the supplied text');
    expect(system).toContain('transcribe the supporting visible text exactly');
    expect(system).toContain('Never infer or guess an unreadable value');
    expect(system).toContain('Do not return box_2d');
    expect(buildExtractDataSystemPrompt(true, true)).toContain('bounding box');
  });

  test('併用文書の本文または画像が空なら拒否する', () => {
    expect(() => buildExtractDataUserPrompt({ fields: [STUDY_FIELD], documents: [{ ...doc, pages: [] }] })).toThrow('本文ページ');
    expect(() => buildExtractDataUserContent({ fields: [STUDY_FIELD], documents: [{ ...doc, imagePages: [] }] })).toThrow('ページ画像');
  });
});

describe('extract-data skill 定数', () => {
  it('skill 名とプロンプト版数を公開する（LLMApiLog 記録用）', () => {
    expect(EXTRACT_DATA_SKILL_NAME).toBe('extract-data');
    // 小分けの依頼では担当のアウトカムだけを求める。
    expect(EXTRACT_DATA_PROMPT_VERSION).toBe(19);
  });

  it('システムプロンプトに verbatim quote の規約（300 文字上限）と document_index の規約を含む', () => {
    expect(EXTRACT_DATA_SYSTEM_PROMPT).toContain('VERBATIM');
    expect(EXTRACT_DATA_SYSTEM_PROMPT).toContain('300 characters');
    expect(EXTRACT_DATA_SYSTEM_PROMPT).toContain('"not_reported": true');
    expect(EXTRACT_DATA_SYSTEM_PROMPT).toContain('"document_index"');
    expect(EXTRACT_DATA_SYSTEM_PROMPT).toContain('SAME trial');
  });

  it('システムプロンプトに quote / value を原文の言語・文字体系のまま返す規約（翻訳・音写の禁止）を含む（issue #95 層 2）', () => {
    expect(EXTRACT_DATA_SYSTEM_PROMPT).toContain(
      "Keep it in the document's original language and script — NEVER translate or transliterate",
    );
    expect(EXTRACT_DATA_SYSTEM_PROMPT).toContain(
      'report exactly as written in the document, in its original language and script',
    );
  });

  it('システムプロンプトにスキャン文書（画像添付）向けの quote / page 規約を含む', () => {
    expect(EXTRACT_DATA_SYSTEM_PROMPT).toContain('scanned document with no text layer');
    expect(EXTRACT_DATA_SYSTEM_PROMPT).toContain('verbatim transcription');
  });

  it('構造化出力スキーマは応答 10 キー（theme・section 込み）すべてを required にする', () => {
    const items = EXTRACT_DATA_RESPONSE_SCHEMA['items'] as Record<string, unknown>;
    expect(items['required']).toEqual([
      'field_id',
      'entity_key',
      'value',
      'not_reported',
      'quote',
      'theme',
      'page',
      'section',
      'document_index',
      'confidence',
    ]);
  });
});

describe('buildExtractDataSystemPrompt（box_2d ルール。§7.4 PR3）', () => {
  it('requestBox=false は EXTRACT_DATA_SYSTEM_PROMPT と完全一致する（text_only 経路は 1 文字も変えない）', () => {
    expect(buildExtractDataSystemPrompt(false)).toBe(EXTRACT_DATA_SYSTEM_PROMPT);
  });

  it('requestBox=true は box ルールを末尾に追記する', () => {
    const prompt = buildExtractDataSystemPrompt(true);
    expect(prompt.startsWith(EXTRACT_DATA_SYSTEM_PROMPT)).toBe(true);
    expect(prompt).toContain('box_2d');
    expect(prompt).toContain('scanned document');
    // 幻覚 box 防止: 位置特定できたときだけ返す・最も近い box の推測は禁止、を明示する
    expect(prompt).toContain('only if');
    expect(prompt).toMatch(/NEVER guess/);
  });
});

describe('extractDataResponseSchema（box_2d 込みスキーマ。§7.4 PR3）', () => {
  it('requestBox=false は EXTRACT_DATA_RESPONSE_SCHEMA をそのまま返す', () => {
    expect(extractDataResponseSchema(false)).toBe(EXTRACT_DATA_RESPONSE_SCHEMA);
  });

  it('requestBox=true は box_2d（4 要素固定長配列 | null）を追加した新オブジェクトを返す', () => {
    const schema = extractDataResponseSchema(true);
    expect(schema).not.toBe(EXTRACT_DATA_RESPONSE_SCHEMA); // 既存定数は変更しない
    const items = schema['items'] as Record<string, unknown>;
    const properties = items['properties'] as Record<string, unknown>;
    expect(properties['box_2d']).toEqual({
      type: ['array', 'null'],
      items: { type: 'integer' },
      minItems: 4,
      maxItems: 4,
    });
    expect(items['required']).toEqual([
      'field_id',
      'entity_key',
      'value',
      'not_reported',
      'quote',
      'theme',
      'page',
      'section',
      'document_index',
      'confidence',
      'box_2d',
    ]);
    // 既存定数は 1 文字も変わっていない（副作用のない純粋関数であること）
    expect(EXTRACT_DATA_RESPONSE_SCHEMA['items']).not.toHaveProperty(
      'properties.box_2d',
    );
  });
});

describe('buildExtractDataUserPrompt', () => {
  it('抄録の結果と設計項目の出所の補足は outcome_result を含むバッチだけに追加する', () => {
    const clarification = "The Abstract and any results summary of this study count as this study's own results. Fields that describe how an outcome or test was defined or measured (for example the index test, reference standard, measurement scale, timing, threshold or target condition) are not findings: extract them from this study's Methods or Abstract even when no Results section is present.";
    const outcomePrompt = buildExtractDataUserPrompt({ fields: [OUTCOME_FIELD], documents: DOCS });
    expect(outcomePrompt).toContain(`return it with "not_reported": true. ${clarification}`);
    for (const field of [STUDY_FIELD, ARM_FIELD]) {
      const prompt = buildExtractDataUserPrompt({ fields: [field], documents: DOCS });
      expect(prompt).not.toContain(clarification);
    }
  });

  it.each([
    { fields: [OUTCOME_FIELD] },
    { fields: [ARM_FIELD, OUTCOME_FIELD] },
  ])('outcome_result の出所の規則を suffix 末尾へ全文追加する（$fields）', ({ fields }) => {
    const prompt = buildExtractDataUserPrompt({ fields, documents: DOCS });
    expect(prompt).toContain('## Source of outcome findings (outcome_result-level fields)');
    expect(prompt.endsWith(`\n\n${EXTRACT_DATA_OUTCOME_SOURCE_RULE}`)).toBe(true);
    expect(prompt.indexOf(EXTRACT_DATA_OUTCOME_SOURCE_RULE)).toBeGreaterThan(
      prompt.indexOf('## Output format'),
    );
    if (fields.includes(ARM_FIELD)) {
      expect(prompt).toContain(
        `${EXTRACT_DATA_ARM_COMPLETENESS_RULE}\n\n${EXTRACT_DATA_OUTCOME_SOURCE_RULE}`,
      );
    }
  });

  it.each([STUDY_FIELD, ARM_FIELD])('outcome_result の無いバッチには出所の規則を追加しない（$entityLevel）', (field) => {
    const prompt = buildExtractDataUserPrompt({ fields: [field], documents: DOCS });
    expect(prompt).not.toContain('## Source of outcome findings');
    expect(prompt).not.toContain(EXTRACT_DATA_OUTCOME_SOURCE_RULE);
  });

  it('抽出項目が空なら投げる', () => {
    expect(() => buildExtractDataUserPrompt({ fields: [], documents: DOCS })).toThrow(
      '抽出項目が 1 件も',
    );
  });

  it('文書が空なら投げる', () => {
    expect(() => buildExtractDataUserPrompt({ fields: [STUDY_FIELD], documents: [] })).toThrow(
      '文書が 1 件も',
    );
  });

  it('本文ページが 1 件も無い文書が含まれると投げる', () => {
    expect(() =>
      buildExtractDataUserPrompt({
        fields: [STUDY_FIELD],
        documents: [makeDoc({ pages: [] })],
      }),
    ).toThrow('本文ページが 1 件も無い文書');
  });

  it('ページ画像が 1 件も無い画像文書が含まれると投げる（pdf_native）', () => {
    expect(() =>
      buildExtractDataUserPrompt({
        fields: [STUDY_FIELD],
        documents: [makeImageDoc({ imagePages: [] })],
      }),
    ).toThrow('ページ画像が 1 件も無い文書');
  });

  it('画像文書（mode: image）は本文の代わりに画像添付の注記を出す（pdf_native）', () => {
    const prompt = buildExtractDataUserPrompt({
      fields: [STUDY_FIELD],
      documents: [makeImageDoc()],
    });
    expect(prompt).toContain('=== Document 1/1 [supplement] scan.pdf ===');
    expect(prompt).toContain('scanned PDF with no text layer');
    expect(prompt).toContain('Document 1/1 page p');
    // 画像文書には本文（[PAGE n]）を出さない
    expect(prompt).not.toContain('[PAGE');
  });

  it('study 項目のみの最小構成: field_id・study 規約・ページマーカー・出力形式を含む', () => {
    const prompt = buildExtractDataUserPrompt({ fields: [STUDY_FIELD], documents: DOCS });
    expect(prompt).toContain('- field_id: f_design');
    expect(prompt).toContain('  field_name: study_design');
    expect(prompt).toContain('  entity_level: study');
    expect(prompt).toContain('  data_type: text');
    expect(prompt).toContain('- study level: "entity_key" is always "-"');
    expect(prompt).toContain('[PAGE 1]\nA randomized controlled trial of 120 patients.');
    expect(prompt).toContain('[PAGE 2]\nMortality at 30 days was 12% vs 18%.');
    expect(prompt).toContain('## Output format');
    // 単一文書の見出し（1/1）
    expect(prompt).toContain('=== Document 1/1 [article] smith2020.pdf ===');
    expect(prompt).toContain('One document is provided.');
    // 補助情報が未設定の項目には該当行を出さない
    expect(prompt).not.toContain('unit:');
    expect(prompt).not.toContain('allowed_values:');
    expect(prompt).not.toContain('instruction:');
    expect(prompt).not.toContain('example:');
    // バッチに存在しない entity_level の規約は提示しない
    expect(prompt).not.toContain('- arm level:');
    expect(prompt).not.toContain('- outcome_result level:');
    expect(prompt).not.toContain('- rob_domain level:');
    // protocolContext 未指定ならセクションごと省略
    expect(prompt).not.toContain('## Protocol context');
    // requestBox 未指定（既定 false）は出力形式に box_2d を出さない
    expect(prompt).not.toContain('box_2d');
  });

  it('requestBox=true は出力形式の要素定義に box_2d を追記する（§7.4 PR3）', () => {
    const prompt = buildExtractDataUserPrompt({
      fields: [STUDY_FIELD],
      documents: DOCS,
      requestBox: true,
    });
    expect(prompt).toContain('"box_2d": [ymin, xmin, ymax, xmax] | null');
  });

  it('複数文書はロール付きの区切りで document_index 順に連結する', () => {
    const prompt = buildExtractDataUserPrompt({
      fields: [STUDY_FIELD],
      documents: [
        makeDoc({ role: 'article', filename: 'main.pdf' }),
        makeDoc({ role: 'registration', filename: 'NCT01.pdf', pages: [{ page: 1, text: 'NCT01234567' }] }),
      ],
    });
    expect(prompt).toContain('2 documents from the same trial');
    expect(prompt).toContain('=== Document 1/2 [article] main.pdf ===');
    expect(prompt).toContain('=== Document 2/2 [registration] NCT01.pdf ===');
    // 出力形式に document_index の範囲を明示
    expect(prompt).toContain('"document_index": <1..2>');
    // 並びは入力順（article → registration）
    expect(prompt.indexOf('main.pdf')).toBeLessThan(prompt.indexOf('NCT01.pdf'));
  });

  it('unit / allowed_values / instruction / example を設定した項目は行として描画する', () => {
    const field = makeField({
      maxQuotes: null,
      multiSelect: null,
      fieldId: 'f_dose',
      fieldName: 'dose',
      entityLevel: 'arm',
      dataType: 'float',
      unit: 'mg/day',
      allowedValues: 'low|high',
      extractionInstruction: 'Extract the daily maintenance dose.',
      example: '50 mg/day',
    });
    const prompt = buildExtractDataUserPrompt({ fields: [field], documents: DOCS });
    expect(prompt).toContain('  unit: mg/day (report the value as written');
    expect(prompt).toContain('  allowed_values: low|high ("value" must be one of these)');
    expect(prompt).toContain('  instruction: Extract the daily maintenance dose.');
    expect(prompt).toContain('  example: 50 mg/day');
  });

  it('protocolContext があれば先頭セクションとして含める', () => {
    const prompt = buildExtractDataUserPrompt({
      fields: [STUDY_FIELD],
      documents: DOCS,
      protocolContext: 'RQ: Does drug X reduce mortality?',
    });
    expect(prompt).toContain('## Protocol context\n\nRQ: Does drug X reduce mortality?');
    // protocol は Documents より前（さらに Fields より前）
    expect(prompt.indexOf('## Protocol context')).toBeLessThan(prompt.indexOf('## Documents'));
    expect(prompt.indexOf('## Protocol context')).toBeLessThan(prompt.indexOf('## Fields to extract'));
  });

  it('セクションは protocol → documents → fields → entity_key rules → 出力形式 の順に並ぶ（issue #89: 暗黙 prefix キャッシュ対応）', () => {
    const prompt = buildExtractDataUserPrompt({
      fields: [STUDY_FIELD],
      documents: DOCS,
      protocolContext: 'RQ: Does drug X reduce mortality?',
    });
    const protocolPos = prompt.indexOf('## Protocol context');
    const documentsPos = prompt.indexOf('## Documents');
    const fieldsPos = prompt.indexOf('## Fields to extract');
    const rulesPos = prompt.indexOf('## entity_key rules');
    const outputPos = prompt.indexOf('## Output format');
    expect(protocolPos).toBeGreaterThan(-1);
    expect(documentsPos).toBeGreaterThan(-1);
    expect(fieldsPos).toBeGreaterThan(-1);
    expect(rulesPos).toBeGreaterThan(-1);
    expect(outputPos).toBeGreaterThan(-1);
    expect(protocolPos).toBeLessThan(documentsPos);
    expect(documentsPos).toBeLessThan(fieldsPos);
    expect(fieldsPos).toBeLessThan(rulesPos);
    expect(rulesPos).toBeLessThan(outputPos);
  });

  it('protocolContext が無いバッチでも documents → fields → entity_key rules → 出力形式 の順は保たれる', () => {
    const prompt = buildExtractDataUserPrompt({ fields: [STUDY_FIELD], documents: DOCS });
    const documentsPos = prompt.indexOf('## Documents');
    const fieldsPos = prompt.indexOf('## Fields to extract');
    const rulesPos = prompt.indexOf('## entity_key rules');
    const outputPos = prompt.indexOf('## Output format');
    expect(documentsPos).toBeLessThan(fieldsPos);
    expect(fieldsPos).toBeLessThan(rulesPos);
    expect(rulesPos).toBeLessThan(outputPos);
  });

  it('protocolContext が空白のみなら省略する', () => {
    const prompt = buildExtractDataUserPrompt({
      fields: [STUDY_FIELD],
      documents: DOCS,
      protocolContext: '   ',
    });
    expect(prompt).not.toContain('## Protocol context');
  });

  it('項目は fieldIndex 順に並べ、存在する entity_level の規約を規定順で提示する', () => {
    // 共通 fixture に fieldIndex だけ上書きして並び替えを検証する
    const outcomeField = { ...OUTCOME_FIELD, fieldIndex: 2 };
    const armField = { ...ARM_FIELD, fieldIndex: 1 };
    const robField = { ...ROB_FIELD, fieldIndex: 3 };
    const prompt = buildExtractDataUserPrompt({
      fields: [robField, outcomeField, armField],
      documents: DOCS,
    });
    // fieldIndex 昇順（arm → outcome → rob）
    const armPos = prompt.indexOf('- field_id: f_arm_n');
    const outcomePos = prompt.indexOf('- field_id: f_mortality');
    const robPos = prompt.indexOf('- field_id: f_rob_rand');
    expect(armPos).toBeGreaterThan(-1);
    expect(armPos).toBeLessThan(outcomePos);
    expect(outcomePos).toBeLessThan(robPos);
    // entity_key 規約は study なし・arm / outcome_result / rob_domain ありの出し分け
    expect(prompt).not.toContain('- study level:');
    expect(prompt).toContain('- arm level:');
    expect(prompt).toContain('- outcome_result level:');
    expect(prompt).toContain('- rob_domain level:');
    expect(prompt.indexOf('- arm level:')).toBeLessThan(prompt.indexOf('- outcome_result level:'));
  });

  it('arm レベル項目を含むバッチは suffix 末尾に completeness 強調セクションを追記する（issue #97: flash-lite の arm omission 対策）', () => {
    const prompt = buildExtractDataUserPrompt({ fields: [ARM_FIELD], documents: DOCS });
    const outputPos = prompt.indexOf('## Output format');
    const completenessPos = prompt.indexOf('## Completeness check (arm-level fields)');
    expect(outputPos).toBeGreaterThan(-1);
    expect(completenessPos).toBeGreaterThan(-1);
    // Output format セクションより後ろ = プロンプトの末尾に来る
    expect(completenessPos).toBeGreaterThan(outputPos);
    expect(prompt.trimEnd().endsWith('arms 2, 3, ... require the same complete set of items as arm 1.')).toBe(
      true,
    );
    expect(prompt).toContain('"arm:1", "arm:2"');
  });

  it('study / outcome_result / rob_domain のみのバッチには completeness セクションを追記しない（arm 項目が無いバッチへのノイズ回避）', () => {
    const prompt = buildExtractDataUserPrompt({
      fields: [STUDY_FIELD, OUTCOME_FIELD, ROB_FIELD],
      documents: DOCS,
    });
    expect(prompt).not.toContain('## Completeness check');
  });

  it('prefix（Protocol context + Documents）は arm レベル項目の有無に関わらず 1 文字も変わらない（issue #97: suffix 末尾追記が prefix キャッシュに影響しないことの確認）', () => {
    const prefixOf = (prompt: string) => prompt.slice(0, prompt.indexOf('## Fields to extract'));
    const withStudyOnly = buildExtractDataUserPrompt({ fields: [STUDY_FIELD], documents: DOCS });
    const withArm = buildExtractDataUserPrompt({ fields: [ARM_FIELD], documents: DOCS });
    expect(prefixOf(withArm)).toBe(prefixOf(withStudyOnly));
  });
});

describe('buildExtractDataUserContent（pdf_native）', () => {
  it('画像文書が 1 件も無ければ buildExtractDataUserPrompt の文字列と完全一致する（既存テスト保護）', () => {
    const input = { fields: [STUDY_FIELD], documents: DOCS };
    expect(buildExtractDataUserContent(input)).toBe(buildExtractDataUserPrompt(input));
  });

  it('画像文書があれば [prefix 本文, ラベル, 画像, ラベル, 画像, ..., suffix 本文] の配列を返す（issue #89: 画像は Documents 直後 = fields より前）', () => {
    const input = { fields: [STUDY_FIELD], documents: [makeDoc(), makeImageDoc()] };
    const content = buildExtractDataUserContent(input);
    expect(Array.isArray(content)).toBe(true);
    const parts = content as ChatContentPart[];

    // 先頭は prefix（Documents までを含む text パート）
    expect(parts[0]).toMatchObject({ type: 'text' });
    const prefixText = (parts[0] as { text: string }).text;
    expect(prefixText).toContain('## Documents');
    expect(prefixText).not.toContain('## Fields to extract');

    // 画像は文書順 → ページ順。各画像の直前にラベル（実際の document_index / total / page 番号）
    expect(parts.slice(1, -1)).toEqual([
      { type: 'text', text: '[Document 2/2 page 1]' },
      { type: 'image', mimeType: 'image/png', dataBase64: 'QUJD' },
      { type: 'text', text: '[Document 2/2 page 2]' },
      { type: 'image', mimeType: 'image/png', dataBase64: 'REVG' },
    ]);

    // 末尾は suffix（Fields to extract 以降を含む text パート）
    const suffixPart = parts[parts.length - 1];
    expect(suffixPart).toMatchObject({ type: 'text' });
    const suffixText = (suffixPart as { text: string }).text;
    expect(suffixText).toContain('## Fields to extract');
    expect(suffixText).toContain('## Output format');
    expect(suffixText).not.toContain('## Documents');

    // 不変条件: prefix + '\n\n' + suffix は buildExtractDataUserPrompt の全文と一致する
    expect(`${prefixText}\n\n${suffixText}`).toBe(buildExtractDataUserPrompt(input));
  });

  it('複数の画像文書がある場合、文書順（document_index）→ ページ順で画像パートを並べる', () => {
    const secondImageDoc = makeImageDoc({
      role: 'other',
      filename: 'scan2.pdf',
      imagePages: [{ page: 1, mimeType: 'image/png', dataBase64: 'WFla' }],
    });
    const input = { fields: [STUDY_FIELD], documents: [makeImageDoc(), secondImageDoc] };
    const content = buildExtractDataUserContent(input);
    const parts = content as ChatContentPart[];
    // 1 番目の text パートは prefix（Documents までの本文）、最後は suffix（Fields 以降の本文）。
    // 間は 1 番目の画像文書のページ → 2 番目の画像文書のページ
    expect(parts.slice(1, -1)).toEqual([
      { type: 'text', text: '[Document 1/2 page 1]' },
      { type: 'image', mimeType: 'image/png', dataBase64: 'QUJD' },
      { type: 'text', text: '[Document 1/2 page 2]' },
      { type: 'image', mimeType: 'image/png', dataBase64: 'REVG' },
      { type: 'text', text: '[Document 2/2 page 1]' },
      { type: 'image', mimeType: 'image/png', dataBase64: 'WFla' },
    ]);
    // 不変条件は複数画像文書でも成り立つ
    const prefixText = (parts[0] as { text: string }).text;
    const suffixText = (parts[parts.length - 1] as { text: string }).text;
    expect(`${prefixText}\n\n${suffixText}`).toBe(buildExtractDataUserPrompt(input));
  });

  it('画像文書 + arm レベル項目のバッチでは末尾の suffix text パートに completeness セクションを含む（issue #97）', () => {
    const input = { fields: [ARM_FIELD], documents: [makeDoc(), makeImageDoc()] };
    const content = buildExtractDataUserContent(input) as ChatContentPart[];
    const suffixPart = content[content.length - 1] as { type: string; text: string };
    expect(suffixPart.type).toBe('text');
    expect(suffixPart.text).toContain('## Completeness check (arm-level fields)');
    expect(suffixPart.text.trimEnd().endsWith('arms 2, 3, ... require the same complete set of items as arm 1.')).toBe(
      true,
    );
    // prefix（画像より前の text パート）には現れない
    const prefixText = (content[0] as { text: string }).text;
    expect(prefixText).not.toContain('## Completeness check');
  });
});

describe('parseExtractDataResponse', () => {
  const VALID_ITEM = {
    field_id: 'f_design',
    entity_key: '-',
    value: 'RCT',
    not_reported: false,
    quote: 'A randomized controlled trial of 120 patients.',
    page: 1,
    document_index: 1,
    confidence: 'high',
  };

  it('素の JSON 配列を validateAiOutput に委譲して返す', () => {
    const result = parseExtractDataResponse(JSON.stringify([VALID_ITEM]), [STUDY_FIELD], 1);
    expect(result.items).toHaveLength(1);
    expect(result.rejected).toHaveLength(0);
    expect(result.items[0]?.fieldId).toBe('f_design');
    expect(result.items[0]?.confidence).toBe('high');
    expect(result.items[0]?.documentIndex).toBe(1);
  });

  it('```json フェンスで包まれた応答も剥がしてパースする', () => {
    const fenced = '```json\n' + JSON.stringify([VALID_ITEM]) + '\n```';
    const result = parseExtractDataResponse(fenced, [STUDY_FIELD], 1);
    expect(result.items).toHaveLength(1);
  });

  it('言語指定なしのフェンスも剥がす', () => {
    const fenced = '```\n' + JSON.stringify([VALID_ITEM]) + '\n```';
    const result = parseExtractDataResponse(fenced, [STUDY_FIELD], 1);
    expect(result.items).toHaveLength(1);
  });

  it('JSON としてパースできない応答は AiOutputFormatError', () => {
    expect(() => parseExtractDataResponse('not a json', [STUDY_FIELD], 1)).toThrow(
      AiOutputFormatError,
    );
    expect(() => parseExtractDataResponse('not a json', [STUDY_FIELD], 1)).toThrow(
      'JSON としてパースできません',
    );
  });

  it('配列でない JSON は validateAiOutput 側の AiOutputFormatError', () => {
    expect(() => parseExtractDataResponse('{}', [STUDY_FIELD], 1)).toThrow(AiOutputFormatError);
  });

  it('未知の field_id は rejected として返る（validateAiOutput の規則がそのまま効く）', () => {
    const result = parseExtractDataResponse(
      JSON.stringify([{ ...VALID_ITEM, field_id: 'f_unknown' }]),
      [STUDY_FIELD],
      1,
    );
    expect(result.items).toHaveLength(0);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]?.reason).toBe('unknown_field_id');
  });

  it('document_index の範囲外は rejected（documentCount を渡してそのまま検証される）', () => {
    const result = parseExtractDataResponse(
      JSON.stringify([{ ...VALID_ITEM, document_index: 3 }]),
      [STUDY_FIELD],
      2,
    );
    expect(result.items).toHaveLength(0);
    expect(result.rejected[0]?.reason).toBe('invalid_document_index');
  });
});

test('ON の項目だけ max_quotes を指示し、theme を両応答スキーマで要求する', () => {
  const field = makeField({ fieldId: 'f', fieldName: 'themes', entityLevel: 'study', dataType: 'text', maxQuotes: 12 });
  const prompt = buildExtractDataUserPrompt({ fields: [field], documents: [makeDoc()] });
  expect(prompt).toContain('max_quotes: 12');
  expect(prompt).toContain('"theme"');
  expect(buildExtractDataUserPrompt({ fields: [{ ...field, maxQuotes: null }], documents: [makeDoc()] }))
    .not.toContain('max_quotes:');
  for (const box of [false, true]) {
    const schema = extractDataResponseSchema(box).items as { properties: Record<string, unknown>; required: string[] };
    expect(schema.properties.theme).toEqual({ type: ['string', 'null'] });
    expect(schema.required).toContain('theme');
  }
});

describe('バッチごとの群の番号づけ規約', () => {
  it('outcome_result だけでも番号づけを示し、arm 専用の規則と完全性確認は含めない', () => {
    const prompt = buildExtractDataUserPrompt({ fields: [OUTCOME_FIELD], documents: DOCS });
    expect(prompt).toContain("<n> is the arm NUMBER, never the arm's name");
    expect(prompt).toContain('in order of first appearance');
    expect(prompt).not.toContain('- arm level:');
    expect(prompt).not.toContain('Completeness check');
  });

  it.each([
    {
      name: 'study のみ',
      fields: [STUDY_FIELD],
      rules: '- study level: "entity_key" is always "-" (one instance per article).',
    },
    {
      name: 'arm のみ',
      fields: [ARM_FIELD],
      rules: '- arm level: identify every study arm (group), number them in order of first appearance, and use "arm:1", "arm:2", ... Keep the same numbering consistent across all arm-level and outcome-level items.',
    },
    {
      name: 'study と arm',
      fields: [STUDY_FIELD, ARM_FIELD],
      rules: '- study level: "entity_key" is always "-" (one instance per article).\n- arm level: identify every study arm (group), number them in order of first appearance, and use "arm:1", "arm:2", ... Keep the same numbering consistent across all arm-level and outcome-level items.',
    },
  ])('$name の entity_key 規約は従来の文面と完全一致する', ({ fields, rules }) => {
    const prompt = buildExtractDataUserPrompt({ fields, documents: DOCS });
    const section = prompt.split('## entity_key rules\n\n')[1]?.split('\n\n## ')[0];
    expect(section).toBe(rules);
  });
});


test.each([
  { exclusiveValues: [], freeTextValues: [] },
  { exclusiveValues: ['None'], freeTextValues: ['Other'] },
])('複数選択の定義行を出し分ける %p', (multiSelect) => {
  const prompt = buildExtractDataUserPrompt({ fields: [{ ...STUDY_FIELD, dataType: 'enum', allowedValues: 'Students|Other|None', multiSelect }],
    documents: [{ role: 'article', filename: 'paper', mode: 'text', pages: [{ page: 1, text: 'text' }] }] });
  expect(prompt).toContain(`  allowed_values: Students|Other|None (each item's "value" must be exactly one of these)\n  multi_select: true`);
  expect(prompt.includes('  exclusive_values: None')).toBe(multiSelect.exclusiveValues.length > 0);
  expect(prompt.includes('  free_text_values: Other')).toBe(multiSelect.freeTextValues.length > 0);
});

test('通常項目の定義ブロックは従来の文字列と一致する', () => {
  const prompt = buildExtractDataUserPrompt({ fields: [{ ...STUDY_FIELD, dataType: 'enum', allowedValues: 'RCT|Other',
    unit: 'unit', extractionInstruction: 'instruction', example: 'RCT' }],
    documents: [{ role: 'article', filename: 'paper', mode: 'text', pages: [{ page: 1, text: 'text' }] }] });
  expect(prompt.split('## Fields to extract\n\n')[1]?.split('\n\n')[0]).toBe([
    '- field_id: f_design', '  field_name: study_design', '  entity_level: study', '  data_type: enum',
    '  unit: unit (report the value as written even if the article uses a different unit)',
    '  allowed_values: RCT|Other ("value" must be one of these)', '  instruction: instruction', '  example: RCT',
  ].join('\n'));
});

test.each([false, true])('section は構造化出力で必須にする（box=%p）', (box) => {
  const schema = extractDataResponseSchema(box).items as { properties: Record<string, unknown>; required: string[] };
  expect(schema.properties.section).toEqual({ type: ['string', 'null'] });
  expect(schema.required[schema.required.indexOf('page') + 1]).toBe('section');
});
