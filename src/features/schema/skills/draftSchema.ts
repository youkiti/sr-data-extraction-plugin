// draft-schema skill のプロンプト管理（requirements.md §4.3）
// - extract-data skill（features/extraction/skills/extractData.ts）と同じ構成:
//   プロンプト構築 → 構造化出力スキーマ → 応答パース の純粋関数のみ。LLM 呼び出しは
//   app/services/schemaService.ts が withRetry(withLogging(provider)) で配線する
// - 抽出対象論文は英語を主想定のため、プロンプト本文は英語（requirements.md §6）
import { z } from 'zod';
import type { EntityLevel, FieldDataType, SchemaField } from '../../../domain/schemaField';
import { reservedFieldNameReason } from '../validateField';
import type { SchemaEditorRow, SchemaOutcomeEditorRow } from '../types';

/** LLMApiLog.purpose（draft_schema）と対応づける skill 識別子 */
export const DRAFT_SCHEMA_SKILL_NAME = 'draft-schema';

/** プロンプト版数。プロンプト文言・スキーマを変えたら必ずインクリメントする */
export const DRAFT_SCHEMA_PROMPT_VERSION = 6;

/** サンプル論文 1 本ぶんのページ別本文（extracted_texts/{id}.txt 由来） */
export interface DraftSchemaSamplePaper {
  /** 表示名（study_label）。プロンプト内の見出しになる */
  label: string;
  pages: readonly { page: number; text: string }[];
}

export interface DraftSchemaPromptInput {
  /** プロトコル本文（Protocol.raw_text_inline または raw_protocols/ の退避テキスト） */
  protocolText: string;
  /** サンプル論文 1〜3 本（requirements.md §1.3） */
  samples: readonly DraftSchemaSamplePaper[];
}

/**
 * システムプロンプト。field_name の snake_case・entity_level の 3 レベル制約・
 * enum の許容値規約は後続の抽出品質と CSV 列名に直結するため、
 * 文言を変える場合は DRAFT_SCHEMA_PROMPT_VERSION を上げる
 *
 * 版数 2: プロトコルからレビュータイプ（介入比較 / DTA / 予後 / scoping）を推定し、
 * タイプに応じた entity_level 構成で提案するよう変更（従来は PICO・比較研究前提を強制し、
 * scoping review 等でも arm / outcome_result 項目を出しがちだった）。
 * DTA / 予後の結果インスタンスは arm セグメントなしの outcome_result として
 * 既存のエンティティモデルへそのまま格納できる（requirements.md §3.3）
 *
 * 版数 3: 件数集計・分類する項目は enum（unclear 必須、網羅できない場合は other も追加）、
 * 原文の引用や記述を保持する項目に限り text を提案する。
 *
 * 版数 4: レビュータイプにかかわらず、プロトコルとサンプル論文の本文から群比較・
 * 群別や結果別の数値データの有無を判断し、どちらもなければ study レベルだけで提案する。
 *
 * 版数 5: 初回ドラフトに、プロトコルに基づくアウトカムの一覧の案を追加する。
 *
 * 版数 6: 群別の結果に欠測項目を追加するかを尋ねる。
 *
 * 末尾の "Propose 10-40 fields" は AI が一度に提案する項目数の目安であり、
 * スキーマ全体の項目数上限ではない（issue #80）。ユーザーは表形式エディタで項目を
 * 自由に追加・編集でき、SchemaFields タブ・CSV エクスポートのいずれも項目数を制限しない
 */
export const DRAFT_SCHEMA_SYSTEM_PROMPT = `
You are an experienced systematic review methodologist designing a data extraction schema (coding sheet).
Read the review protocol and the sample articles, then propose the extraction fields and outcome list and return ONLY a JSON object with "fields" and "outcomes" arrays and an "include_missing_data_fields" boolean — no markdown fences, no commentary.

Rules:
- "field_name": a unique snake_case identifier (lowercase letters, digits, underscores; must start with a letter). It becomes a CSV column name.
- "field_label": a short human-readable label in Japanese.
- "section": one of "identification", "methods", "population", "intervention", "outcomes", or another short lowercase group name.
- "entity_level": "study" for once-per-article fields (design, country, total N), "arm" for per-group fields (arm name, intervention detail, group N), "outcome_result" for fields repeated per result instance (per-outcome-per-timepoint results, per-index-test accuracy data, per-prognostic-factor effect estimates). Never use any other level.
- "data_type": one of "text", "integer", "float", "boolean", "enum", "date".
- Use "enum" for fields that will be counted or classified by category in the results table (e.g. study design, data collection method, setting, participant type).
- "allowed_values": ONLY when data_type is "enum" — the permitted values joined by "|" (e.g. "rct|quasi_rct|observational|other|unclear"). Every enum must include "unclear"; also include "other" when the listed categories may not cover all cases. Otherwise null.
- Use "text" only for fields where quotations or descriptions should be preserved as written (e.g. intervention details or the wording of definitions).
- "unit": the expected unit (e.g. "mg/day") or null. Values are extracted as reported; units are never converted.
- "required": true for fields essential to the review question; extraction must report not_reported explicitly for them.
- "extraction_instruction": a concrete instruction in English telling the extractor exactly what to look for and how to report it.
- "example": a realistic example value as it would appear in an article, or null.
- Choose entity levels from the study designs and data needed for the review, using both the protocol and the full text of the sample articles, regardless of the review type's name. If there are neither between-group comparisons nor per-group or per-result numeric data (such as N, event counts, means or effect estimates), do not create any "arm" or "outcome_result" fields; propose all fields at the "study" level. This applies, for example, to qualitative studies, cross-sectional surveys and concept synthesis, even when the review is not called scoping or mapping. Represent multiple domains or themes with study-level enum fields for categories or text fields for descriptions, rather than separate result instances. A study-level total N alone does not require "arm" or "outcome_result" fields.
- First infer the review type from the protocol and sample articles, then cover the protocol's key concepts at the entity levels that fit the actual comparisons and numeric data:
  - Intervention (comparative) reviews: identification and methods fields, population fields, arm-level intervention fields, and outcome_result fields for every protocol-defined outcome (for binary outcomes: events and totals per arm; for continuous: mean, SD and N per arm).
  - Diagnostic test accuracy reviews: study-level fields for the target condition, setting, index test and reference standard details; outcome_result fields repeated per index test for TP, FP, FN, TN and reported sensitivity/specificity, plus a positivity-threshold field when thresholds vary. Use "arm" only when the protocol actually compares participant groups.
  - Prognosis reviews: study-level cohort and follow-up fields; outcome_result fields repeated per prognostic factor and outcome (and timepoint when reported) for the reported effect estimates (HR, OR, RR, ...) with their confidence intervals and adjustment variables. Use "arm" only when the studies define distinct exposure groups.
  - Scoping or mapping reviews: chart the concepts the protocol lists as "study" level fields, following the study-design and data rule above.
  - Other review types (prevalence, qualitative, ...): choose the closest structure above; prefer "study" level when in doubt.
- Propose 10-40 fields. Do not include risk-of-bias domains.
- "include_missing_data_fields": true when the review extracts results per group (e.g. intervention reviews comparing arms) and you propose outcome_result fields for them; false when you propose no outcome_result fields, and for diagnostic test accuracy, scoping or mapping reviews. When true, the application itself adds two fixed outcome_result fields: how missing outcome data were handled, and the number of participants with missing data per arm. In that case do not propose outcome_result fields of your own for these two purposes. Other missing-data items that the protocol asks for (e.g. reasons for dropout) are still proposed as usual.
- Whenever proposing outcome_result fields, also propose an outcome list for every review type: one protocol-defined outcome per row for intervention reviews, one index test per row for diagnostic test accuracy reviews, and one prognostic-factor/outcome pair per row for prognosis reviews. Use the corresponding result-instance unit for other review types.
- Outcome ids name result instances, whereas outcome_result field_name values name columns of values; they are distinct. Each "outcome_id" must follow the same snake_case rule as field_name, be unique within the list, and contain at most 64 characters.
- Each outcome has "outcome_label" (a short Japanese display name), "description" (a string or null), and "typical_timepoints" (a string or null, e.g. "30d|90d"). Typical timepoints are reference values separated by "|", never fixed constraints.
- Return an empty outcomes array if the protocol does not determine the list, or if there are no outcome_result fields. For a redraft of an existing schema, do not propose outcomes; return an empty outcomes array and let the application retain the current list.
`.trim();

/**
 * ユーザープロンプトを組み立てる。samples は 1〜3 本（requirements.md §1.3）を強制する
 */
export function buildDraftSchemaUserPrompt(input: DraftSchemaPromptInput): string {
  if (input.protocolText.trim() === '') {
    throw new Error('draft-schema skill にプロトコル本文が渡されていません');
  }
  if (input.samples.length < 1 || input.samples.length > 3) {
    throw new Error(
      `draft-schema skill のサンプル論文は 1〜3 本です（指定: ${input.samples.length} 本）`,
    );
  }
  const sections: string[] = [`## Review protocol\n\n${input.protocolText.trim()}`];
  for (const sample of input.samples) {
    const body = sample.pages.map((page) => `[PAGE ${page.page}]\n${page.text}`).join('\n\n');
    sections.push(`## Sample article: ${sample.label}\n\n${body}`);
  }
  sections.push(
    `## Output format\n\nReturn { "fields": [...], "outcomes": [...], "include_missing_data_fields": true | false }. Each fields element must be:\n` +
      `{ "section": "<group>", "field_name": "<snake_case>", "field_label": "<日本語の表示名>", ` +
      `"entity_level": "study" | "arm" | "outcome_result", ` +
      `"data_type": "text" | "integer" | "float" | "boolean" | "enum" | "date", ` +
      `"unit": "<unit>" | null, "allowed_values": "<v1|v2|...>" | null, "required": true | false, ` +
      `"extraction_instruction": "<instruction in English>", "example": "<example>" | null }\n` +
      `Each outcomes element must be: { "outcome_id": "<snake_case>", "outcome_label": "<日本語の表示名>", ` +
      `"description": "<description>" | null, "typical_timepoints": "<30d|90d>" | null }`,
  );
  return sections.join('\n\n');
}

/**
 * 構造化出力（constrained decoding）用の JSON Schema。
 * LLMProvider の ChatOptions.responseSchema に渡す（標準 JSON Schema 方言）
 */
const draftedFieldsResponseSchema = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      section: { type: 'string' },
      field_name: { type: 'string' },
      field_label: { type: 'string' },
      entity_level: { type: 'string', enum: ['study', 'arm', 'outcome_result'] },
      data_type: { type: 'string', enum: ['text', 'integer', 'float', 'boolean', 'enum', 'date'] },
      unit: { type: ['string', 'null'] },
      allowed_values: { type: ['string', 'null'] },
      required: { type: 'boolean' },
      extraction_instruction: { type: 'string' },
      example: { type: ['string', 'null'] },
    },
    required: [
      'section',
      'field_name',
      'field_label',
      'entity_level',
      'data_type',
      'unit',
      'allowed_values',
      'required',
      'extraction_instruction',
      'example',
    ],
    additionalProperties: false,
  },
};

export const DRAFT_SCHEMA_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    fields: draftedFieldsResponseSchema,
    outcomes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          outcome_id: { type: 'string' },
          outcome_label: { type: 'string' },
          description: { type: ['string', 'null'] },
          typical_timepoints: { type: ['string', 'null'] },
        },
        required: ['outcome_id', 'outcome_label', 'description', 'typical_timepoints'],
        additionalProperties: false,
      },
    },
    include_missing_data_fields: { type: 'boolean' },
  },
  required: ['fields', 'outcomes', 'include_missing_data_fields'],
  additionalProperties: false,
};

/** AI 応答が期待形式でないときの失敗（ドラフト全体の失敗として扱う） */
export class DraftSchemaFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DraftSchemaFormatError';
  }
}

const draftedFieldSchema = z.object({
  section: z.string().min(1),
  field_name: z.string().min(1),
  field_label: z.string().min(1),
  entity_level: z.enum(['study', 'arm', 'outcome_result']),
  data_type: z.enum(['text', 'integer', 'float', 'boolean', 'enum', 'date']),
  unit: z.string().nullable(),
  allowed_values: z.string().nullable(),
  required: z.boolean(),
  extraction_instruction: z.string().min(1),
  example: z.string().nullable(),
});

const draftedArraySchema = z.array(draftedFieldSchema).min(1);

const draftedResponseSchema = z.object({
  fields: draftedArraySchema,
  outcomes: z.array(z.unknown()),
  include_missing_data_fields: z.unknown().optional(),
});

const draftedOutcomeSchema = z.object({
  outcome_id: z.string().regex(/^[a-z][a-z0-9_]*$/).max(64),
  outcome_label: z.string().trim().min(1),
  description: z.string().nullable(),
  typical_timepoints: z.string().nullable(),
});

/** 構造化出力を要求しても markdown フェンスで包むモデルがあるため防御的に剥がす */
function stripJsonFence(text: string): string {
  const trimmed = text.trim();
  const match = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/.exec(trimmed);
  return match?.[1] ?? trimmed;
}

/**
 * StudyData の固定列名、outcome_result 行の ma.csv・study 行の tab1.csv キー列名との衝突を
 * 共通の予約名判定で検出し、保存時の手戻りを防ぐためパース段階で自動リネームする。
 * ただし ma.csv・tab1.csv のキー列名は、現行版と名前・レベルが同じなら維持する。
 * 命名規則: "<name>_reported" を第一候補とし、既存の field_name（他の衝突リネーム結果を
 * 含む）とさらに重複する場合は "<name>_reported_2"、"_3" ... と連番で一意になるまで試す
 */
function resolveReservedFieldNameCollisions(
  rows: SchemaEditorRow[],
  existingFields: readonly Pick<SchemaField, 'fieldName' | 'entityLevel'>[],
): SchemaEditorRow[] {
  const usedNames = new Set([...rows, ...existingFields].map((row) => row.fieldName));
  return rows.map((row) => {
    const reason = reservedFieldNameReason(row.fieldName, row.entityLevel);
    if (reason === null || (reason !== 'study_data' && existingFields.some(
      (field) => field.fieldName === row.fieldName && field.entityLevel === row.entityLevel,
    ))) {
      return row;
    }
    let candidate = `${row.fieldName}_reported`;
    let suffix = 2;
    while (usedNames.has(candidate)) {
      candidate = `${row.fieldName}_reported_${suffix}`;
      suffix += 1;
    }
    usedNames.add(candidate);
    return { ...row, fieldName: candidate };
  });
}

/**
 * LLM 応答テキストをパースしてスキーマエディタの行（SchemaEditorRow）へ変換する。
 * fieldId は null（確定時に採番）・aiGenerated は true 固定。
 * 一覧の形式違反・重複した id の行は捨て、結果の項目が無ければ一覧を空にする。
 * JSON / 形式エラーは DraftSchemaFormatError
 */
export function parseDraftSchemaResponse(
  text: string,
  existingFields: readonly Pick<SchemaField, 'fieldName' | 'entityLevel'>[] = [],
): { rows: SchemaEditorRow[]; outcomes: SchemaOutcomeEditorRow[]; includeMissingDataFields: boolean } {
  let raw: unknown;
  try {
    raw = JSON.parse(stripJsonFence(text));
  } catch (error) {
    throw new DraftSchemaFormatError(`AI 応答が JSON としてパースできません: ${String(error)}`);
  }
  const result = draftedResponseSchema.safeParse(Array.isArray(raw) ? { fields: raw, outcomes: [] } : raw);
  if (!result.success) {
    throw new DraftSchemaFormatError(
      `AI 応答が表のデザインドラフトの形式に合いません: ${result.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join(' / ')}`,
    );
  }
  const rows = result.data.fields.map((item) => ({
    fieldId: null,
    section: item.section,
    fieldName: item.field_name,
    fieldLabel: item.field_label,
    entityLevel: item.entity_level as EntityLevel,
    dataType: item.data_type as FieldDataType,
    unit: item.unit,
    allowedValues: item.allowed_values,
    required: item.required,
    extractionInstruction: item.extraction_instruction,
    example: item.example,
    aiGenerated: true,
    note: null,
    maxQuotes: null,
    allowDerivation: false,
    multiSelect: false,
    exclusiveValues: null,
    freeTextValues: null,
  }));
  const outcomes: SchemaOutcomeEditorRow[] = [];
  const seen = new Set<string>();
  if (rows.some((row) => row.entityLevel === 'outcome_result')) {
    for (const rawOutcome of result.data.outcomes) {
      const outcome = draftedOutcomeSchema.safeParse(rawOutcome);
      if (!outcome.success || seen.has(outcome.data.outcome_id)) {
        continue;
      }
      const item = outcome.data;
      seen.add(item.outcome_id);
      outcomes.push({
        outcomeId: item.outcome_id,
        outcomeLabel: item.outcome_label,
        description: item.description,
        typicalTimepoints: item.typical_timepoints,
        aliases: [],
        addedVia: 'ai_draft',
        idLocked: false,
        idEdited: false,
        note: null,
      });
    }
  }
  return {
    rows: resolveReservedFieldNameCollisions(rows, existingFields),
    outcomes,
    includeMissingDataFields: result.data.include_missing_data_fields === true,
  };
}
