// extract-data skill のプロンプト管理（requirements.md §4.3）
// - プロンプトは sr-query-builder の skills 管理方式（TS 定数）で持ち、
//   明示版数 EXTRACT_DATA_PROMPT_VERSION を LLMApiLog に記録する（architecture.md §2.1）
// - 抽出対象論文は英語を主想定のため、プロンプト本文は英語（requirements.md §6）
// - LLM 呼び出し自体は executeRun 側の責務（lib/llm 移植後に配線）。ここは
//   「プロンプト構築 → 構造化出力スキーマ → 応答パース（validateAiOutput へ委譲）」の純粋関数のみ
import { isMultiSelectField, multiSelectConfigOf } from '../../../domain/multiSelect';
import { derivationAllowed } from '../../../domain/derivation';
import type { DocumentRole } from '../../../domain/document';
import type { EntityLevel, SchemaField } from '../../../domain/schemaField';
import type { ChatContentPart } from '../../../lib/llm/LLMProvider';
import {
  AiOutputFormatError,
  validateAiOutput,
  type ValidateAiOutputResult,
} from '../validateAiOutput';

/** LLMApiLog.purpose と対応づける skill 識別子 */
export const EXTRACT_DATA_SKILL_NAME = 'extract-data';

/**
 * プロンプト版数。プロンプト文言・スキーマを変えたら必ずインクリメントする。
 * v2（2026-07）: 複数文書の連結入力 + document_index を導入（v0.10 study / document モデル）
 * v3（2026-07-11）: pdf_native 入力（no_text_layer 文書のページ画像添付）に対応。
 *   システムプロンプトへスキャン文書向けの quote/page 規約を追記
 *   （handoff-scanned-pdf-native-highlight.md §7.4 PR2）
 * v4（2026-07-11）: box_2d（quote の bounding box）の取得に対応。requestBox=true 時のみ
 *   システムプロンプト / ユーザープロンプト / 応答スキーマへ box ルールを追加する
 *   （requestBox=false の経路は 1 文字も変わらない。handoff-scanned-pdf-native-highlight.md §7.4 PR3）
 * v5（2026-07-12）: プロバイダの暗黙 prefix キャッシュ（Gemini implicit caching 等）のため
 *   セクションを protocol → documents → fields → 規約 → 出力形式 へ並び替え、
 *   画像パートを Documents セクション直後（fields より前）へ移動（issue #89）。
 *   同一 study の全バッチで system + protocol + documents（+ 画像）が共有 prefix になる
 * v6（2026-07-13）: 小型モデル（flash-lite）の arm 単位 omission 対策として、arm レベル項目を
 *   含むバッチの suffix 末尾（Output format の後）へ completeness 強調を追記（issue #97）。
 *   prefix（protocol / documents / 画像）は不変更のためキャッシュヒットに影響しない
 * v7（2026-07-20）: 多言語文書対応の明示（issue #95 層 2）。quote / value の規約へ
 *   「原文の言語・文字体系のまま（翻訳・音写の禁止）」を明記（和文論文で quote が
 *   英訳・音写されるとアンカリング不能になるため）。システムプロンプトのみの変更で、
 *   同一 study 内の全バッチが共有する prefix 構造は不変のためキャッシュヒット率に影響しない
 * v8（2026-07-21）: 高精度読み取りモード（issue #176・input_mode = text_with_page_images）に
 *   対応。テキスト層のある文書にページ画像を併用添付できる mode: 'text_with_images' を
 *   ExtractDataDocument へ追加し、システムプロンプトへ「画像は表・図を正しく読むための補助であり、
 *   quote は必ず添付テキストから逐語で取ること（画像から見えた内容を要約・書き起こしただけの
 *   文言にしない）」の規約を追記した。requestBox は従来どおり mode: 'image'（no_text_layer の
 *   pdf_native）のときだけ true にでき、text_with_images では常に false のまま
 *   （quote の出所がテキストのため bbox 対応は対象外。executeRun 側の判定は不変更）。
 *   prefix（Protocol context + Documents + 画像）の構造は変わらないため既存バッチの
 *   キャッシュヒットには影響しない
 * v9（2026-07-29）: 高精度読み取りモード（issue #176）の不採用決定に伴い v8 の画像併用規約を
 *   撤去。出力プロンプトは v7 と同一内容に戻る（実 gold ベンチで効果が誤差範囲だったため。
 *   experiments/extraction-benchmark-real の REPORT-20260729 参照）
 * v10（2026-09-30）: max_quotes を持つ項目で複数箇所の引用と theme を返す（issue #275）。
 * v11（2026-10-04）: outcome_result の entity_key 規約に群の番号づけ（初出順・arm レベルと同じ番号・
 *   名前を書かない）を含めた。arm レベルの項目が無いバッチ（section 単位分割でできる
 *   outcome_result だけのバッチ等）にも番号づけの規則が出るようにするため（issue #293）。
 *   outcome_result の項目を含まないバッチのプロンプトは変わらない
 * v12（2026-10-04）: 複数選択で選択肢ごとの要素を返し、全要素に section を返す（issue #307）。
 * v13（2026-10-26）: 利用者の実データで序論の先行研究の記述がアウトカムに抽出されたため、
 *   outcome_result の出所をその研究自身の結果に限る規則を suffix 末尾へ追加。
 *   outcome_result の項目を含まないバッチのプロンプトは変わらない
 * v14（2026-11-09）: 本文と全ページ画像の併用を任意で選べるようにし、
 *   併用時だけ本文の逐語引用を優先し、画像だけの値には可視文字の書き起こしを認める。
 * v15（2026-11-10）: 同じ study の先行バッチで使った outcome_result の entity_key を
 *   suffix 末尾に渡し、同じアウトカム・群・時点では文字列をそのまま再利用させる。
 *   outcome_result の項目を含まないバッチと、study の最初のバッチのプロンプトは変わらない。
 * v16（2026-11-11）: 抄録をその研究自身の結果に含め、設計の項目は方法・抄録から抽出すると明示。
 * v17（2026-11-16）: アウトカムの一覧があるときだけ suffix に載せ、一覧の id を使わせる（issue #539）。
 * v18（2026-12-07）: 報告数値からの計算値と全入力の引用・式を扱う (issue #592)。
 * v19（2026-12-15）: 小分けの依頼では担当のアウトカムだけを求め、既知キーも担当分に絞る。
 */
export const EXTRACT_DATA_PROMPT_VERSION = 19;

/** text_only モードで LLM へ渡すページ別本文（extracted_texts/{id}.txt 由来） */
export interface ExtractDataPage {
  /** 1-indexed ページ番号。プロンプト内の [PAGE n] マーカーになる */
  page: number;
  text: string;
}

/**
 * pdf_native モードで LLM へ添付するページ画像。
 * 型は features/documents/loadDocumentPageImages.ts の DocumentPageImage と同一形
 * （こちらは skill 側の呼称。定義の正典はローダ側で、ここは import して使う）
 */
export interface ExtractDataImagePage {
  /** 1-indexed ページ番号。画像ラベル `[Document i/N page p]` の p になる */
  page: number;
  mimeType: string;
  dataBase64: string;
}

/**
 * プロンプトへ連結する 1 文書（v0.10）。並び順（配列の添字 + 1）が document_index になる。
 * 同一 study の全文書をロール付き区切りで連結して 1 回で抽出する（§4.3）。
 * text_status = no_text_layer の文書は mode: 'image'（本文の代わりにページ画像を添付する
 * pdf_native 入力。handoff-scanned-pdf-native-highlight.md §7.4 PR2）
 */
export type ExtractDataDocument =
  | {
      role: DocumentRole;
      filename: string;
      mode: 'text_with_images';
      pages: readonly ExtractDataPage[];
      imagePages: readonly ExtractDataImagePage[];
    }
  | {
      /** 見出しに出すロール（DOCUMENT_ROLE_ORDER 順に並べるのは planRun / executeRun の責務） */
      role: DocumentRole;
      /** 見出しに出すファイル名（可読性のみ。突合には使わない） */
      filename: string;
      mode: 'text';
      /** 当該文書の本文（ページ順） */
      pages: readonly ExtractDataPage[];
    }
  | {
      role: DocumentRole;
      filename: string;
      mode: 'image';
      /** 当該文書のページ画像（ページ順） */
      imagePages: readonly ExtractDataImagePage[];
    };

/** プロンプトに載せるアウトカムの識別子と抽出のヒント。 */
export interface ExtractDataOutcomeListEntry {
  outcomeId: string;
  outcomeLabel: string;
  description: string | null;
  typicalTimepoints: string | null;
}

export interface ExtractDataPromptInput {
  /** 当該バッチで抽出する項目（同一 schema_version。分割は planRun の責務） */
  fields: readonly SchemaField[];
  /**
   * 同一 study の文書（document_index 順）。1 件でも複数でも可。
   * mode: 'image' の文書はプロンプト本文には注記だけを出し、実ページ画像は
   * buildExtractDataUserContent が ChatContentPart[] の画像パートとして別途添付する
   */
  documents: readonly ExtractDataDocument[];
  /** RQ・PICO 等の要約。項目の解釈を安定させる補助コンテキスト（省略可） */
  protocolContext?: string | null;
  /** 同じ study の先行バッチで検証済みの outcome_result のキー（出現順）。 */
  knownOutcomeEntityKeys?: readonly string[];
  /** 当該スキーマ版のアウトカムの一覧。論文単位モードでは省略する。 */
  outcomeList?: readonly ExtractDataOutcomeListEntry[];
  /** 小分けのバッチで executeRun が true にする。省略時と false は従来の文面を使う。 */
  outcomeListOnly?: boolean;
  /**
   * box_2d（quote の bounding box）の取得を要求するか。省略時 false。
   * true にできるのは「Gemini 系 provider」かつ「バッチに画像文書を含む」ときだけ
   * （判定は executeRun 側の責務。handoff-scanned-pdf-native-highlight.md §7.4 PR3）
   */
  requestBox?: boolean;
}

/**
 * システムプロンプト。quote の verbatim 必須化（言い換え禁止・最大 300 文字）と
 * not_reported / confidence の規約はアンカリング成功率・監査性に直結するため、
 * 文言を変える場合は EXTRACT_DATA_PROMPT_VERSION を上げる
 */
export const EXTRACT_DATA_SYSTEM_PROMPT = `
You are a meticulous data extraction assistant for a systematic review.
Extract the requested fields from the provided documents and return ONLY a JSON array — no markdown fences, no commentary.

The documents (see "## Documents") all report the SAME trial (e.g. the main article, its trial registration, a protocol paper, a conference abstract). Read them together as one study.

Rules:
- "quote": copy the supporting passage VERBATIM from the document text — character for character, exactly as it appears (including line-break artifacts), no paraphrasing, no ellipsis. Keep it in the document's original language and script — NEVER translate or transliterate (e.g. quote Japanese text in Japanese). At most 300 characters; choose the shortest passage that contains the reported value. Highlighting in the PDF viewer depends on an exact match.
- Never infer or guess values that are not explicitly stated; never compute except for a field marked "derivation: allowed", under the "Derived values" rules given with the fields. If NO document reports a field and no permitted calculation is possible, return the item with "not_reported": true, "value": null, "quote": null and "document_index": null.
- "value": report exactly as written in the document, in its original language and script. Do not convert units, do not round, do not translate or transliterate.
- "document_index": the 1-based number of the document (from the "=== Document i/N ... ===" headers) that your quote and page refer to. REQUIRED whenever "quote" is provided; set it to null only when "not_reported" is true or the item is calculated (its sources are in "derivation.inputs").
- "page": the 1-indexed page number within THAT document where the quote appears. Page boundaries are marked as [PAGE n] within each document.
- For a scanned document with no text layer (its "=== Document i/N ..." note says so): its pages are attached as images right after the Documents section, each labeled "Document i/N page p". "quote" must be a verbatim transcription of the text actually visible in that page image (character for character, no paraphrasing), and "page" must be the p shown in that image's label.
- When documents disagree on a value, prefer the main article, lower your "confidence", and take the quote from the document you actually read the value from.
- "confidence": self-assess each item as "high", "medium" or "low".
- "field_id" is the matching key: echo it exactly as listed. Never invent field_ids.
- Return at least one item for EVERY listed field and EVERY entity instance it applies to (see the entity_key rules).
- For a field with "max_quotes: N", when multiple original passages support the field, return up to N items for the same field_id and entity_key. Give each item's "theme" a short heading describing what that passage supports, and copy only that passage VERBATIM into "quote".
- For a field with "multi_select: true", return ONE item for EACH allowed value that applies, all with the same field_id and entity_key: put exactly one of the allowed values in "value" (never join several values in one item), and copy the passage that supports THAT value VERBATIM into "quote". A value listed in "exclusive_values" must be the only item for that field and entity. For a value listed in "free_text_values", put a short description of what it stands for in "theme"; otherwise set "theme" to null. If none of the allowed values is reported, return a single item with "not_reported": true.
- For every other field, return exactly one item per entity instance and set "theme" to null.
- "section": the heading of the section in which the quote appears, copied as written in the document (e.g. "Methods", "2.3 Data collection"). Use the nearest heading above the quote. Set it to null when "quote" is null or when no heading can be identified.
`.trim();

/**
 * box_2d（quote の bounding box）の追加ルール。requestBox=true のときだけ
 * システムプロンプトの末尾に足す（handoff-scanned-pdf-native-highlight.md §7.2）。
 * 幻覚 box 防止のため「位置特定できたときだけ返す・最も近い box を推測するのは禁止」を明記する
 */
const EXTRACT_DATA_BOX_RULES = `
Additional rule about "box_2d" (bounding box), for scanned documents only (those attached as page images):
- For an item whose quote comes from a scanned document, try to visually locate that exact quote in its page image. If — and only if — you can actually see and pinpoint it, return "box_2d": [ymin, xmin, ymax, xmax], 4 integers normalized to 0-1000 against that page image's height/width, with the origin at the image's top-left corner.
- If you cannot pinpoint the quote's location in the image, or the quote comes from a text (non-image) document, return "box_2d": null.
- NEVER guess or return the "closest" or "most likely" box when you are not sure of the exact location. A missing box (null) is always preferable to a wrong one — downstream highlighting trusts this box completely and cannot verify it.
`.trim();

/**
 * システムプロンプトを組み立てる。requestBox=false は EXTRACT_DATA_SYSTEM_PROMPT と
 * 完全一致（画像併用が無い経路は 1 文字も変えない）。box と画像併用の規則は該当時だけ足す。
 */
export function buildExtractDataSystemPrompt(requestBox: boolean, pageImages = false): string {
  const base = requestBox
    ? `${EXTRACT_DATA_SYSTEM_PROMPT}\n\n${EXTRACT_DATA_BOX_RULES}`
    : EXTRACT_DATA_SYSTEM_PROMPT;
  return pageImages ? `${base}\n\n${EXTRACT_DATA_PAGE_IMAGES_RULE}` : base;
}

/** 本文とページ画像を併用する文書があるときだけ追加する引用規約。 */
export const EXTRACT_DATA_PAGE_IMAGES_RULE = `
For documents provided as both text and page images:
- If the reported value also appears in the supplied text, copy the supporting quote VERBATIM from that text so it can be matched for highlighting.
- Only when the value is absent from the supplied text and is visible solely in an attached page image (such as a figure), transcribe the supporting visible text exactly as the quote, in its original language and script. Set "page" to the p in that image's "Document i/N page p" label.
- Never infer or guess an unreadable value. Follow the existing not_reported rules when the value cannot be read. Do not return box_2d for these documents.
`.trim();

/** entity_key の構成規約（requirements.md §3.3 / utils/entityKey.ts と同一規則） */
const ENTITY_KEY_RULES: Record<EntityLevel, string> = {
  study: '- study level: "entity_key" is always "-" (one instance per article).',
  arm: '- arm level: identify every study arm (group), number them in order of first appearance, and use "arm:1", "arm:2", ... Keep the same numbering consistent across all arm-level and outcome-level items.',
  outcome_result:
    '- outcome_result level: use "outcome:<slug>", appending "|arm:<n>" when the value is arm-specific and "|time:<token>" when a timepoint applies (e.g. "outcome:mortality|arm:1|time:30d"). <n> is the arm NUMBER, never the arm\'s name: number the study arms (groups) 1, 2, ... in order of first appearance in the documents, and use the same number for the same arm in every item (the same numbering as the arm-level keys "arm:1", "arm:2", ...). <slug> is a short lowercase snake_case name; never use "|" or ":" inside segment values; reuse the identical slug for the same outcome across fields.',
  rob_domain: '- rob_domain level: use "rob:<domain_id>" (e.g. "rob:domain_1").',
};

/** ENTITY_KEY_RULES の出力順（study → arm → outcome_result → rob_domain） */
const ENTITY_LEVEL_ORDER: readonly EntityLevel[] = ['study', 'arm', 'outcome_result', 'rob_domain'];

/**
 * arm レベル項目の omission 対策（issue #97）。プロンプト v5（PR #91）でセクション順を
 * protocol → documents → fields → 規約 → 出力形式 へ並び替えた結果、小型モデル
 * （gemini-3.1-flash-lite）で 2 つ目以降の arm の項目を書き落とす確率的な欠落が観測された
 * （項目正確度 62.1% → ≈54.2%）。
 * - なぜ suffix 末尾か: suffix（Fields to extract 以降）はバッチごとに変わる部分で、
 *   プロバイダの暗黙 prefix キャッシュ対象には元々含まれない。ここに追記しても
 *   prefix（Protocol context + Documents + 画像）のキャッシュヒットには影響しない
 * - なぜ条件付きか: arm レベル項目が無いバッチ（study / outcome_result / rob_domain のみ）には
 *   無関係な強調文がノイズになるため、ENTITY_KEY_RULES の presentLevels 出し分けと同じ方針で
 *   「バッチに arm レベル項目が含まれるときだけ」追加する
 *
 * export しているのは planRun のトークン概算（estimateBatch）が同じ条件で .length を
 * 加算し、見積りとプロンプト実体の同期を保つため
 */
export const EXTRACT_DATA_ARM_COMPLETENESS_RULE = `
## Completeness check (arm-level fields)

Before returning, verify your JSON array is COMPLETE for arm-level fields: for EVERY arm-level field listed under "## Fields to extract", return at least one item for EVERY arm that appears in the documents ("arm:1", "arm:2", ...). If the study has A arms and this batch lists F arm-level fields, your array must contain at least A x F arm-level items (plus the items for other levels); additional items are allowed only for fields with max_quotes (up to that limit per field and arm) and for fields with multi_select (one per applicable allowed value). Do NOT stop after the first arm; arms 2, 3, ... require the same complete set of items as arm 1.
`.trim();

/**
 * outcome_result レベル項目の出所を、その研究自身の結果に限定する規則。
 * 利用者の実データで、序論の先行研究の記述がアウトカムに抽出されたため追加する。
 * - なぜ suffix 末尾か: suffix はバッチごとに変わる部分で、ここへの追記は
 *   prefix（Protocol context + Documents + 画像）のキャッシュヒットに影響しない
 * - なぜ条件付きか: outcome_result の無いバッチでは無関係な規則がノイズになるため、
 *   presentLevels に outcome_result が含まれるときだけ追加する
 *
 * export しているのは planRun のトークン概算（estimateBatch）が同じ条件で .length を
 * 加算し、見積りとプロンプト実体の同期を保つため
 */
export const EXTRACT_DATA_OUTCOME_SOURCE_RULE = `
## Source of outcome findings (outcome_result-level fields)

For outcome_result-level fields, extract only findings supported by this study's own results: what this study measured, observed or reported about its own participants or data. Do NOT extract statements from the Introduction or Background, findings attributed to previous studies or cited literature, or interpretations and speculations that this study's own results do not support, even when they name the same outcome or use the same terms. If an outcome appears only in such statements, do not create an outcome_result entity for it; if a listed outcome_result field has no support in this study's own results, return it with "not_reported": true. The Abstract and any results summary of this study count as this study's own results. Fields that describe how an outcome or test was defined or measured (for example the index test, reference standard, measurement scale, timing, threshold or target condition) are not findings: extract them from this study's Methods or Abstract even when no Results section is present.
`.trim();

/** 1 項目ぶんの定義ブロック。null / 空の補助情報は行ごと省略する */
export function hasDerivableField(fields: readonly SchemaField[]): boolean {
  return fields.some(derivationAllowed);
}

/** 計算規則はバッチ依存の suffix にだけ追加し、概算でも同じ定数を使う。 */
export const EXTRACT_DATA_DERIVED_VALUES_RULE = `
## Derived values

Calculate only for fields marked "derivation: allowed", only when no document states the value directly: a stated value always wins. A field's own instruction forbidding calculation overrides this section.
Inputs must describe the same study, arm, outcome, timepoint and analysis population as the field, and fully determine the result. Do not calculate when reported numbers leave ambiguity (for example a rounded percentage without a denominator for the same analysis population).
Examples: events = round(percentage / 100 * the group's analysed n), when both are reported for that group; total n = sum of sizes of non-overlapping groups; SD = SE * sqrt(n), using the SE of that group's own mean and that group's n; SD = sqrt(n) * (upper - lower) / 3.92 from that group's own 95% CI of the mean for large samples. Cochrane Handbook 6.5.2.2 requires a t value for small samples: when n < 60, do not calculate from that CI.
Never estimate a mean or SD from a median, IQR or range. Never derive a group's SD from a CI of a between-group difference. Never use assumptions, typical values or other studies. If any needed input is not reported, do not calculate; the not_reported rule applies.
A calculated item has "value" = the result, "quote", "page", "section" and "document_index" = null, and "derivation" = { "formula", "inputs" }.
"formula" is an arithmetic expression over input ids v1, v2, ... in input order, numeric constants, + - * / ( ), sqrt(x), round(x) and round(x, d), with integer d in 0..10. Rounding is half away from zero. Each input must be used. An integer field's formula must produce a whole number (use round(...) where needed).
"inputs" contains one object per reported number used: { "id": "v1", "label": "<what the number is>", "value": "<the number exactly as written>", "quote": "<verbatim, <=300 chars, same rules as quote>", "page": <1-indexed> | null, "section": "<section heading>" | null, "document_index": <1-based document number> }. Use at most 20 inputs and at most 500 characters for the formula. Every item that is not calculated has "derivation": null.
`.trim();

function renderField(field: SchemaField): string {
  const lines = [
    `- field_id: ${field.fieldId}`,
    `  field_name: ${field.fieldName}`,
    `  entity_level: ${field.entityLevel}`,
    `  data_type: ${field.dataType}`,
  ];
  if (derivationAllowed(field)) lines.push('  derivation: allowed');
  if (field.maxQuotes !== null) {
    lines.push(`  max_quotes: ${field.maxQuotes}`);
  }
  if (field.unit !== null) {
    lines.push(`  unit: ${field.unit} (report the value as written even if the article uses a different unit)`);
  }
  if (field.allowedValues !== null) {
    const constraint = isMultiSelectField(field)
      ? `(each item's "value" must be exactly one of these)` : '("value" must be one of these)';
    lines.push(`  allowed_values: ${field.allowedValues} ${constraint}`);
    const config = multiSelectConfigOf(field);
    if (config !== null && isMultiSelectField(field)) {
      lines.push('  multi_select: true');
      if (config.exclusiveValues.length > 0) {
        lines.push(`  exclusive_values: ${config.exclusiveValues.join('|')}`);
      }
      if (config.freeTextValues.length > 0) {
        lines.push(`  free_text_values: ${config.freeTextValues.join('|')}`);
      }
    }
  }
  if (field.extractionInstruction !== '') {
    lines.push(`  instruction: ${field.extractionInstruction}`);
  }
  if (field.example !== null) {
    lines.push(`  example: ${field.example}`);
  }
  return lines.join('\n');
}

/**
 * 1 文書ぶんの連結ブロック（`=== Document i/N [role] filename ===` + ページ本文）。
 * mode: 'image' の文書は本文の代わりに画像添付の注記だけを出す。実ページ画像は
 * buildExtractDataUserContent がこのプロンプトの後ろへ ChatContentPart[] として添付する
 */
function renderDocument(doc: ExtractDataDocument, index: number, total: number): string {
  const header = `=== Document ${index}/${total} [${doc.role}] ${doc.filename} ===`;
  if (doc.mode === 'image') {
    return (
      `${header}\n\n` +
      'This document is a scanned PDF with no text layer. Its pages are attached as images ' +
      `right after this Documents section, labeled "Document ${index}/${total} page p".`
    );
  }
  const body = doc.pages.map((page) => `[PAGE ${page.page}]\n${page.text}`).join('\n\n');
  const note = doc.mode === 'text_with_images'
    ? `\n\nThis document is provided as both text and page images. All pages are attached after the Documents section, labeled "Document ${index}/${total} page p".`
    : '';
  return `${header}\n\n${body}${note}`;
}

/** buildExtractDataUserPrompt / buildExtractDataUserContent 共通の入力検証 */
function assertValidPromptInput(input: ExtractDataPromptInput): void {
  if (input.fields.length === 0) {
    throw new Error('extract-data skill に抽出項目が 1 件も渡されていません');
  }
  if (input.documents.length === 0) {
    throw new Error('extract-data skill に文書が 1 件も渡されていません');
  }
  if (input.documents.some((doc) => doc.mode !== 'image' && doc.pages.length === 0)) {
    throw new Error('extract-data skill に本文ページが 1 件も無い文書が含まれています');
  }
  if (input.documents.some((doc) => doc.mode !== 'text' && doc.imagePages.length === 0)) {
    throw new Error('extract-data skill にページ画像が 1 件も無い文書が含まれています');
  }
}

/**
 * プロンプト前半（バッチ間で変わらない部分）のセクション群: Protocol context（省略可）→ Documents。
 * 同一 study の全バッチ（fields だけが異なる）でここが一致するため、プロバイダの暗黙 prefix
 * キャッシュ（Gemini implicit caching / OpenAI 系 automatic prompt caching）の対象になる（issue #89）。
 * 文書は入力順（= document_index 順）にロール付き区切りで連結する（§4.3 v0.10）
 */
function buildPrefixSections(input: ExtractDataPromptInput): string[] {
  const sections: string[] = [];

  const protocol = input.protocolContext?.trim() ?? '';
  if (protocol !== '') {
    sections.push(`## Protocol context\n\n${protocol}`);
  }

  const total = input.documents.length;
  const intro =
    total === 1
      ? 'One document is provided.'
      : `${total} documents from the same trial are provided, in this order. Use "document_index" to say which one each quote comes from.`;
  const body = input.documents
    .map((doc, i) => renderDocument(doc, i + 1, total))
    .join('\n\n');
  sections.push(`## Documents\n\n${intro}\n\n${body}`);

  return sections;
}

/**
 * プロンプト後半（バッチごとに変わる部分）のセクション群: Fields to extract → entity_key rules →
 * Output format → arm の Completeness check → outcome_result の Source of outcome findings → アウトカムの一覧 → 既知の outcome キー。
 * 末尾の各規則は、そのレベルの項目を含むバッチだけに追加する。
 * fields は fieldIndex 順に並べ、entity_key 規約は当該バッチに現れる entity_level のぶんだけ提示する
 */
function buildSuffixSections(input: ExtractDataPromptInput): string[] {
  const sections: string[] = [];

  const fields = [...input.fields].sort((a, b) => a.fieldIndex - b.fieldIndex);
  sections.push(`## Fields to extract\n\n${fields.map(renderField).join('\n')}`);

  const presentLevels = new Set(fields.map((field) => field.entityLevel));
  const rules = ENTITY_LEVEL_ORDER.filter((level) => presentLevels.has(level)).map(
    (level) => ENTITY_KEY_RULES[level],
  );
  sections.push(`## entity_key rules\n\n${rules.join('\n')}`);

  const total = input.documents.length;
  const outputFormatFields =
    `{ "field_id": "<as listed>", "entity_key": "<per the rules>", "value": "<as reported>" | null, ` +
    `"theme": "<short heading>" | null, "not_reported": true | false, "quote": "<verbatim, <=300 chars>" | null, "page": <1-indexed> | null, "section": "<section heading>" | null, ` +
    `"document_index": <1..${total}> | null, "confidence": "high" | "medium" | "low"` +
    (input.requestBox === true ? `, "box_2d": [ymin, xmin, ymax, xmax] | null` : '') +
    (hasDerivableField(fields) ? ', "derivation": { "formula": "<expression>", "inputs": [<reported inputs>] } | null' : '') +
    ' }';
  sections.push(`## Output format\n\nReturn a JSON array. Each element must be:\n${outputFormatFields}`);
  if (hasDerivableField(fields)) sections.push(EXTRACT_DATA_DERIVED_VALUES_RULE);

  // arm レベル項目を含むバッチだけ、suffix 末尾へ completeness 強調を追記する（issue #97）
  if (presentLevels.has('arm')) {
    sections.push(EXTRACT_DATA_ARM_COMPLETENESS_RULE);
  }
  if (presentLevels.has('outcome_result')) {
    sections.push(EXTRACT_DATA_OUTCOME_SOURCE_RULE);
    if (input.outcomeList !== undefined && input.outcomeList.length > 0) {
      sections.push(
        '## Outcome list\n\n' +
        'For outcomes in this list, always use the exact outcome_id in "outcome:<outcome_id>" when constructing entity_key. ' +
        'Append "|time:<token>" according to the timepoint reported in the article. ' +
        'Typical timepoints are reference hints only; they do not fix or restrict the timepoints. ' +
        (input.outcomeListOnly === true
          ? 'Return findings only for the outcomes in this list. Do not return any other outcome, even when the article reports it.\n\n'
          : 'Findings for outcomes not in this list may be returned with a new snake_case outcome id.\n\n') +
        input.outcomeList.map((outcome) => [
          `- outcome_id: ${outcome.outcomeId}; label: ${outcome.outcomeLabel}`,
          ...(outcome.description ? [`description: ${outcome.description}`] : []),
          ...(outcome.typicalTimepoints ? [`typical timepoints (reference only): ${outcome.typicalTimepoints}`] : []),
        ].join('; ')).join('\n'),
      );
    }
    if (input.knownOutcomeEntityKeys !== undefined && input.knownOutcomeEntityKeys.length > 0) {
      sections.push(
        '## Outcome entities already identified\n\n' +
        'The following entity_key strings have already been used when extracting other field groups from this article. ' +
        'When a value belongs to the same result (the same outcome, arm and timepoint) as one of these entities, reuse that entity_key exactly, character for character. ' +
        'Create a new entity_key under the existing rules only for a result, arm or timepoint that does not match any of these entities.\n\n' +
        input.knownOutcomeEntityKeys.join('\n'),
      );
    }
  }

  return sections;
}

/**
 * ユーザープロンプトを組み立てる。セクション順は Protocol context（省略可）→ Documents →
 * Fields to extract → entity_key rules → Output format（issue #89: buildPrefixSections /
 * buildSuffixSections への分割は「documents（バッチ間不変）」と「fields ほか（バッチ間で変わる）」を
 * 分け、プロバイダの暗黙 prefix キャッシュを効かせるため）。
 * 常に `[...buildPrefixSections(input), ...buildSuffixSections(input)].join('\n\n')` と等価
 */
export function buildExtractDataUserPrompt(input: ExtractDataPromptInput): string {
  assertValidPromptInput(input);
  return [...buildPrefixSections(input), ...buildSuffixSections(input)].join('\n\n');
}

/**
 * ユーザープロンプトを LLMProvider へそのまま渡せる形（string | ChatContentPart[]）に組み立てる。
 * - 画像文書（mode: 'image'）が 1 件も無ければ buildExtractDataUserPrompt の文字列をそのまま返す
 *   （text_only の既存経路と完全一致。呼び出し側はどちらの戻り値も ChatMessage.content にそのまま渡せる）
 * - 画像文書があれば、prefix（Protocol context + Documents）の text パートに続けて
 *   「文書順 → ページ順」で画像パートを並べ、末尾に suffix（Fields to extract 以降）の text パートを置く。
 *   各画像の直前に `[Document i/N page p]` のラベル（text パート）を置く
 *   （画像だけでは LLM がどの文書 / ページの画像かを見失うため。i/N/p は実際の値に展開する）。
 *   画像がバッチ間で変わらない Documents セクション直後に来るため、fields より前にあり
 *   prefix キャッシュの対象に含まれる（issue #89）
 */
export function buildExtractDataUserContent(
  input: ExtractDataPromptInput,
): string | ChatContentPart[] {
  assertValidPromptInput(input);
  const prefixSections = buildPrefixSections(input);
  const suffixSections = buildSuffixSections(input);
  const hasImageDocument = input.documents.some((doc) => doc.mode !== 'text');
  if (!hasImageDocument) {
    return [...prefixSections, ...suffixSections].join('\n\n');
  }
  const total = input.documents.length;
  const parts: ChatContentPart[] = [{ type: 'text', text: prefixSections.join('\n\n') }];
  input.documents.forEach((doc, i) => {
    if (doc.mode === 'text') {
      return;
    }
    const docIndex = i + 1;
    for (const image of doc.imagePages) {
      parts.push({ type: 'text', text: `[Document ${docIndex}/${total} page ${image.page}]` });
      parts.push({ type: 'image', mimeType: image.mimeType, dataBase64: image.dataBase64 });
    }
  });
  parts.push({ type: 'text', text: suffixSections.join('\n\n') });
  return parts;
}

/**
 * 構造化出力（constrained decoding）用の JSON Schema。
 * LLMProvider の ChatOptions.responseSchema に渡す想定（標準 JSON Schema 方言。
 * プロバイダ実装が各社方言へ変換する）。validateAiOutput と同じ形状を制約する
 */
export const EXTRACT_DATA_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      field_id: { type: 'string' },
      entity_key: { type: 'string' },
      value: { type: ['string', 'null'] },
      not_reported: { type: 'boolean' },
      quote: { type: ['string', 'null'] },
      theme: { type: ['string', 'null'] },
      page: { type: ['integer', 'null'] },
      section: { type: ['string', 'null'] },
      document_index: { type: ['integer', 'null'] },
      confidence: { type: ['string', 'null'], enum: ['high', 'medium', 'low', null] },
    },
    required: [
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
    ],
    additionalProperties: false,
  },
};

/**
 * 構造化出力スキーマを bbox 要求と計算許可に応じて組み立てる。
 * 両方 false（既定）なら既存の定数をそのまま返す。
 * 有効な場合だけ box_2d / derivation と required を追加した新しいオブジェクトを返す。
 */
export function extractDataResponseSchema(requestBox = false, derivation = false): Record<string, unknown> {
  if (!requestBox && !derivation) {
    return EXTRACT_DATA_RESPONSE_SCHEMA;
  }
  const baseItems = EXTRACT_DATA_RESPONSE_SCHEMA['items'] as Record<string, unknown>;
  const baseProperties = baseItems['properties'] as Record<string, unknown>;
  const baseRequired = baseItems['required'] as string[];
  return {
    ...EXTRACT_DATA_RESPONSE_SCHEMA,
    items: {
      ...baseItems,
      properties: {
        ...baseProperties,
        ...(requestBox ? { box_2d: {
          type: ['array', 'null'],
          items: { type: 'integer' },
          minItems: 4,
          maxItems: 4,
        } } : {}),
        ...(derivation ? { derivation: {
          type: ['object', 'null'],
          properties: {
            formula: { type: 'string' },
            inputs: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' }, label: { type: 'string' }, value: { type: 'string' },
                  quote: { type: 'string' }, page: { type: ['integer', 'null'] },
                  section: { type: ['string', 'null'] }, document_index: { type: 'integer' },
                },
                required: ['id', 'label', 'value', 'quote', 'page', 'section', 'document_index'],
                additionalProperties: false,
              },
            },
          },
          required: ['formula', 'inputs'],
          additionalProperties: false,
        } } : {}),
      },
      required: [...baseRequired, ...(requestBox ? ['box_2d'] : []), ...(derivation ? ['derivation'] : [])],
    },
  };
}

/** 構造化出力を要求しても markdown フェンスで包むモデルがあるため防御的に剥がす */
function stripJsonFence(text: string): string {
  const trimmed = text.trim();
  const match = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/.exec(trimmed);
  return match?.[1] ?? trimmed;
}

/**
 * LLM 応答テキストをパースして validateAiOutput（zod 検証 + confidence=low 強制 + document_index 検証）へ
 * 委譲する。JSON としてパースできない応答は AiOutputFormatError（バッチ全体の失敗として executeRun が扱う）。
 *
 * @param documentCount 当該バッチでプロンプトに連結した文書数（document_index の範囲検証に使う）
 */
export function parseExtractDataResponse(
  text: string,
  fields: readonly SchemaField[],
  documentCount: number,
  uuid?: () => string,
): ValidateAiOutputResult {
  let raw: unknown;
  try {
    raw = JSON.parse(stripJsonFence(text));
  } catch (error) {
    throw new AiOutputFormatError(`AI 応答が JSON としてパースできません: ${String(error)}`);
  }
  return validateAiOutput(raw, fields, documentCount, uuid);
}
