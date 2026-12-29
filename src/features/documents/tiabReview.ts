// tiab-review 採用リスト取り込みの純ロジック（issue #68・requirements.md §4.5 / ※Q2）。
// tiab-review-plugin のシート構成（References / Decisions。tiab-review-plugin/src/lib/sheets-api.ts の
// REFERENCES_HEADERS / DECISIONS_HEADERS）を正とし、列位置はヘッダ行の列名から解決する
// （tiab 側の parseReferenceValues と同じ方式。列の追加・並び替えに耐える）。
// 最終判定 include の抽出 → study_label 生成 → 取り込み済み PDF との突き合わせ →
// 反映プラン（Studies 上書き + Documents 転記）の計算までを I/O なしで行う
import type { DocumentRecord } from '../../domain/document';
import type { StudyRecord } from '../../domain/study';
import { isRespecifyLeftover, isRespecifySource } from './respecifyPages';
import { readPageRangeNote } from './pageRange';

/** tiab-review References タブの 1 行（取り込みに使う列のみ） */
export interface TiabReference {
  refId: string;
  title: string;
  year: number | null;
  /** 「;」区切りの著者リスト（tiab の truncateAuthors 形式） */
  authors: string | null;
  doi: string | null;
  pmid: string | null;
  /** fulltext キャッシュ / OA 直リンクの URL（Drive の webViewLink を含む） */
  fulltextUrl: string | null;
  fulltextSet: string | null;
  relatedRefId: string | null;
  /** tiab-review で重複として除外済みなら残す側の ref_id。空は生きている文献 */
  duplicateOf: string | null;
}

export type TiabDecisionValue = 'include' | 'exclude' | 'maybe' | 'pending';
export type TiabScreeningPhase = 'tiab' | 'fulltext';

/** tiab-review Decisions タブの 1 行（集計に使う列のみ） */
export interface TiabDecision {
  refId: string;
  reviewerId: string;
  decision: TiabDecisionValue;
  decidedAt: string;
  /** screening_phase 列。空欄は 'tiab' 扱い（tiab 側の後方互換規約） */
  screeningPhase: TiabScreeningPhase;
  clientVersion: string | null;
}

/** 最終判定 include の抽出結果 */
export interface TiabAdoptedList {
  /** include 抽出に使った相（fulltext 相の判定が 1 件でもあれば fulltext、無ければ tiab） */
  phase: TiabScreeningPhase;
  includes: TiabReference[];
  totalReferences: number;
  /** 通常票の OR 合議なら採用になる件数 */
  orIncludeCount: number;
  /** OR では採用だが裁定で採用対象外になった文献 */
  adjudicationExcluded: TiabReference[];
  /** フルテキスト候補外のため採用から外した文献 */
  notCandidateExcluded: TiabReference[];
}

/** プレビュー 1 行（include 1 件）の反映状態 */
export type TiabPlanItemStatus = 'update' | 'already' | 'unmatched';

export interface TiabPlanItem {
  refId: string;
  title: string;
  /** 「著者 (year)」で生成した study_label */
  studyLabel: string;
  status: TiabPlanItemStatus;
  /** 突き合わせた PDF のファイル名（未紐付けは空配列） */
  matchedFilenames: string[];
}

/** 反映プラン（プレビュー = そのまま実行内容） */
export interface TiabImportPlan {
  phase: TiabScreeningPhase;
  totalReferences: number;
  /** 通常票の OR 合議なら採用になる件数 */
  orIncludeCount: number;
  /** OR では採用だが裁定で採用対象外になった文献 */
  adjudicationExcluded: TiabReference[];
  /** フルテキスト候補外のため採用から外した文献 */
  notCandidateExcluded: TiabReference[];
  includeCount: number;
  items: TiabPlanItem[];
  /** study_label を上書きする Studies 行（変更があるもののみ） */
  studyUpdates: StudyRecord[];
  /** pmid / doi を転記する Documents 行（変更があるもののみ） */
  documentUpdates: DocumentRecord[];
}

const DECISION_VALUES: readonly TiabDecisionValue[] = ['include', 'exclude', 'maybe', 'pending'];

/**
 * 入力（スプレッドシートの URL または ID）から spreadsheetId を取り出す。
 * URL は `/spreadsheets/d/{id}` から抽出し、ID 直指定は英数・ハイフン・アンダースコアのみ許容する。
 * 判別できない入力は null
 */
export function parseTiabSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed === '') {
    return null;
  }
  const fromUrl = /\/spreadsheets\/d\/([\w-]+)/.exec(trimmed)?.[1];
  if (fromUrl !== undefined) {
    return fromUrl;
  }
  return /^[\w-]{20,}$/.test(trimmed) ? trimmed : null;
}

/** ヘッダ行から列名 → 列 index のマップを作る */
function headerIndex(header: readonly string[]): Map<string, number> {
  const map = new Map<string, number>();
  header.forEach((name, i) => {
    if (name !== '' && !map.has(name)) {
      map.set(name, i);
    }
  });
  return map;
}

function cellAt(row: readonly string[], index: number | undefined): string {
  if (index === undefined) {
    return '';
  }
  return (row[index] ?? '').trim();
}

function emptyToNull(value: string): string | null {
  return value === '' ? null : value;
}

/**
 * References タブの values を TiabReference[] へ変換する。
 * ref_id / title 列が無い場合は tiab-review のシートではないとみなして throw
 */
export function parseTiabReferences(values: readonly (readonly string[])[]): TiabReference[] {
  const header = values[0];
  if (header === undefined || !header.includes('ref_id') || !header.includes('title')) {
    throw new Error(
      'References タブに ref_id / title 列が見つかりません。tiab-review のスプレッドシートを指定してください',
    );
  }
  const index = headerIndex(header);
  const rows: TiabReference[] = [];
  for (const raw of values.slice(1)) {
    const refId = cellAt(raw, index.get('ref_id'));
    if (refId === '') {
      continue;
    }
    const yearText = cellAt(raw, index.get('year'));
    const year = /^\d{4}$/.test(yearText) ? Number(yearText) : null;
    rows.push({
      refId,
      title: cellAt(raw, index.get('title')),
      year,
      authors: emptyToNull(cellAt(raw, index.get('authors'))),
      doi: emptyToNull(cellAt(raw, index.get('doi'))),
      pmid: emptyToNull(cellAt(raw, index.get('pmid'))),
      fulltextUrl: emptyToNull(cellAt(raw, index.get('fulltext_url'))),
      fulltextSet: emptyToNull(cellAt(raw, index.get('fulltext_set'))),
      relatedRefId: emptyToNull(cellAt(raw, index.get('related_ref_id'))),
      duplicateOf: emptyToNull(cellAt(raw, index.get('duplicate_of'))),
    });
  }
  return rows;
}

/**
 * Decisions タブの values を TiabDecision[] へ変換する。
 * ref_id / reviewer_id / decision 列が無い場合は throw。decision が不正な行は読み飛ばす
 */
export function parseTiabDecisions(values: readonly (readonly string[])[]): TiabDecision[] {
  const header = values[0];
  if (
    header === undefined ||
    !header.includes('ref_id') ||
    !header.includes('reviewer_id') ||
    !header.includes('decision')
  ) {
    throw new Error(
      'Decisions タブに ref_id / reviewer_id / decision 列が見つかりません。tiab-review のスプレッドシートを指定してください',
    );
  }
  const index = headerIndex(header);
  const rows: TiabDecision[] = [];
  for (const raw of values.slice(1)) {
    const refId = cellAt(raw, index.get('ref_id'));
    const reviewerId = cellAt(raw, index.get('reviewer_id'));
    const decision = cellAt(raw, index.get('decision'));
    if (refId === '' || reviewerId === '' || !(DECISION_VALUES as readonly string[]).includes(decision)) {
      continue;
    }
    rows.push({
      refId,
      reviewerId,
      decision: decision as TiabDecisionValue,
      decidedAt: cellAt(raw, index.get('decided_at')),
      screeningPhase: cellAt(raw, index.get('screening_phase')) === 'fulltext' ? 'fulltext' : 'tiab',
      clientVersion: emptyToNull(cellAt(raw, index.get('client_version'))),
    });
  }
  return rows;
}

/** 有効な TiAb Run に属するバッチ実行の判定者 ID を選ぶ */
export function selectActiveTiabLlmIds(
  runValues: readonly (readonly string[])[],
  executionValues: readonly (readonly string[])[],
): Set<string> {
  const runIndex = headerIndex(runValues[0] ?? []);
  const executionIndex = headerIndex(executionValues[0] ?? []);
  if (
    !['run_id', 'is_active', 'status', 'created_at'].every((name) => runIndex.has(name)) ||
    !['execution_id', 'execution_type', 'run_id'].every((name) => executionIndex.has(name))
  ) {
    return new Set();
  }
  const activeRun = runValues.slice(1)
    .filter((row) => cellAt(row, runIndex.get('is_active')).toLowerCase() === 'true' &&
      cellAt(row, runIndex.get('status')) !== 'pending')
    .sort((a, b) => new Date(cellAt(b, runIndex.get('created_at'))).getTime() -
      new Date(cellAt(a, runIndex.get('created_at'))).getTime())[0];
  if (activeRun === undefined) {
    return new Set();
  }
  const runId = cellAt(activeRun, runIndex.get('run_id'));
  return new Set(executionValues.slice(1)
    .filter((row) => cellAt(row, executionIndex.get('execution_type')) === 'batch_screening' &&
      cellAt(row, executionIndex.get('run_id')) === runId)
    .map((row) => cellAt(row, executionIndex.get('execution_id'))));
}

/**
 * Drive の閲覧リンク（webViewLink / open?id= 形式）からファイル ID を取り出す。
 * Drive 以外の URL・不正な URL は null（tiab-review drive-api.ts の extractDriveFileId を移植）
 */
export function extractDriveFileId(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.hostname !== 'drive.google.com' && parsed.hostname !== 'drive.usercontent.google.com') {
    return null;
  }
  const fromPath = /\/file\/d\/([\w-]+)/.exec(parsed.pathname)?.[1];
  if (fromPath !== undefined) {
    return fromPath;
  }
  const idParam = parsed.searchParams.get('id');
  return idParam !== null && /^[\w-]+$/.test(idParam) ? idParam : null;
}

/**
 * 著者リスト（「;」区切り）から第一著者の姓を推定する。
 * - "Smith, John" 形式（RIS AU / PubMed FAU）: カンマ前を姓とする
 * - "Smith JP" 形式（末尾がイニシャル）: 末尾トークンを除いた部分を姓とする
 * - "John Smith" 形式: 末尾トークンを姓とする
 */
function firstAuthorFamilyName(authors: string | null): string | null {
  if (authors === null) {
    return null;
  }
  // split(separator, 1).join('') は先頭要素の取り出し（noUncheckedIndexedAccess の分岐を作らない）
  const first = authors.split(';', 1).join('').trim();
  if (first === '') {
    return null;
  }
  if (first.includes(',')) {
    const family = first.split(',', 1).join('').trim();
    return family === '' ? null : family;
  }
  const tokens = first.split(/\s+/);
  const last = tokens.slice(-1).join('');
  if (tokens.length === 1) {
    return last;
  }
  if (/^[A-Z]{1,3}\.?$/.test(last)) {
    // "Smith JP" のような省略イニシャル形式は姓が先頭側
    return tokens.slice(0, -1).join(' ');
  }
  return last;
}

/**
 * 「著者 (year)」形式の study_label を生成する。
 * 著者が無ければタイトル先頭 40 字、それも無ければ ref_id 先頭 8 桁へフォールバック
 */
export function buildTiabStudyLabel(ref: TiabReference): string {
  const family = firstAuthorFamilyName(ref.authors);
  const title = ref.title.trim();
  const base = family ?? (title === '' ? ref.refId.slice(0, 8) : title.slice(0, 40));
  return ref.year === null ? base : `${base} (${ref.year})`;
}

/** フルテキスト候補プールの票主体と必要票数 */
export interface FulltextPoolRule {
  version: 1;
  voters: string[];
  threshold: number;
}

/** プロジェクト全体のフルテキスト候補設定 */
export interface TiabCandidateConfig {
  fulltextPoolRule: FulltextPoolRule | null;
  fulltextAssignmentStatus: 'configured' | 'none';
  activeTiabLlmIds: ReadonlySet<string>;
}

/** Config のプール規則を解析し、不正な値は規則なしにする */
export function parseFulltextPoolRule(json: string): FulltextPoolRule | null {
  try {
    const parsed = JSON.parse(json) as Partial<FulltextPoolRule> | null;
    if (
      parsed &&
      Array.isArray(parsed.voters) &&
      parsed.voters.every((v) => typeof v === 'string') &&
      typeof parsed.threshold === 'number' &&
      parsed.threshold >= 1
    ) {
      return { version: 1, voters: parsed.voters, threshold: parsed.threshold };
    }
    return null;
  } catch {
    return null;
  }
}

/** TiAb 票の票主体キーを作る（人物と LLM 実行を区別する） */
function voterKeyOf(d: TiabDecision): string | null {
  const reviewerId = d.reviewerId.trim();
  if (!reviewerId) {
    return null;
  }
  if (reviewerId.startsWith('llm:')) {
    return reviewerId;
  }
  const version = d.clientVersion;
  const isHuman = version !== null && (version === '0.1.0' || version.includes('-human'));
  if (version?.includes('-ml') && !isHuman) {
    return `ml:${reviewerId}`;
  }
  return `human:${reviewerId}`;
}

/** 選択された票主体の最新 TiAb include 票を数える */
export function countIncludeVotes(decisions: readonly TiabDecision[], rule: FulltextPoolRule): number {
  const selected = new Set(rule.voters);
  const latest = new Map<string, TiabDecision>();
  for (const d of decisions) {
    if (d.screeningPhase !== 'tiab') {
      continue;
    }
    const key = voterKeyOf(d);
    if (!key || !selected.has(key)) {
      continue;
    }
    const personKey = key.startsWith('llm:') ? key : `person:${d.reviewerId.trim()}`;
    const existing = latest.get(personKey);
    if (!existing || d.decidedAt > existing.decidedAt) {
      latest.set(personKey, d);
    }
  }
  let votes = 0;
  for (const d of latest.values()) {
    if (d.decision === 'include') {
      votes++;
    }
  }
  return votes;
}

/** tiab-review と同じ規則でプロジェクト全体のフルテキスト候補を判定する */
export function isProjectFulltextCandidateRef(input: {
  ref: TiabReference;
  decisions: readonly TiabDecision[];
  config: TiabCandidateConfig;
}): boolean {
  const { ref, decisions, config } = input;
  if ((ref.relatedRefId || '').trim() !== '') {
    return true;
  }
  if (config.fulltextAssignmentStatus === 'configured' && (ref.fulltextSet || '').trim() !== '') {
    return true;
  }
  if (config.fulltextPoolRule) {
    return countIncludeVotes(decisions, config.fulltextPoolRule) >= config.fulltextPoolRule.threshold;
  }
  return decisions.some((d) => d.screeningPhase === 'tiab' && d.decision === 'include');
}

/** (phase, refId, reviewerId) ごとに decided_at 最新の判定へ畳み込むキー */
function latestKey(d: TiabDecision): string {
  return `${d.screeningPhase} ${d.refId} ${d.reviewerId}`;
}

/**
 * 最終判定 include の Reference を抽出する。
 * - 判定は (相, 文献, 判定者) ごとに decided_at 最新の 1 件へ畳み込む（tiab の「最新判定のみ有効」規約）
 * - `llm:` 判定者は fulltext 相の採用ラウンド（Config.fulltext_ai_active_round）のみ集計する
 *   （TiAb 相の OR 合議では LLM 判定を集計しない。全文候補の判定には有効な Run の判定のみ使う）
 * - fulltext 相は最新の裁定票を優先し、裁定票がなければ通常票の OR 合議。
 *   fulltext 相の有効判定または裁定票が 1 件でもあれば fulltext 相を使い、
 *   無ければ TiAb 相の OR 合議で include を決める
 */
export function resolveAdoptedReferences(
  references: readonly TiabReference[],
  decisions: readonly TiabDecision[],
  activeFulltextAiRound: string | null,
  candidateConfig: TiabCandidateConfig = {
    fulltextPoolRule: null, fulltextAssignmentStatus: 'none', activeTiabLlmIds: new Set(),
  },
): TiabAdoptedList {
  const aliveReferences = references.filter((ref) => ref.duplicateOf === null);
  const aliveIds = new Set(aliveReferences.map((ref) => ref.refId));
  const adjudications = new Map<string, TiabDecision>();
  const latest = new Map<string, TiabDecision>();
  for (const decision of decisions) {
    if (!aliveIds.has(decision.refId)) {
      continue;
    }
    if (decision.screeningPhase === 'fulltext' && decision.reviewerId.startsWith('adjudication:')) {
      const previous = adjudications.get(decision.refId);
      if (previous === undefined || decision.decidedAt > previous.decidedAt) {
        adjudications.set(decision.refId, decision);
      }
      continue;
    }
    const key = latestKey(decision);
    const existing = latest.get(key);
    if (existing === undefined || decision.decidedAt > existing.decidedAt) {
      latest.set(key, decision);
    }
  }

  const candidateDecisions = new Map<string, TiabDecision[]>();
  for (const decision of latest.values()) {
    if (decision.screeningPhase !== 'tiab' ||
      (decision.reviewerId.startsWith('llm:') && !candidateConfig.activeTiabLlmIds.has(decision.reviewerId))) {
      continue;
    }
    const refDecisions = candidateDecisions.get(decision.refId);
    if (refDecisions === undefined) {
      candidateDecisions.set(decision.refId, [decision]);
    } else {
      refDecisions.push(decision);
    }
  }

  // 有効判定（pending・無効 LLM を除く）を相ごとに refId → 判定値集合へ集約
  const byPhase: Record<TiabScreeningPhase, Map<string, Set<TiabDecisionValue>>> = {
    tiab: new Map(),
    fulltext: new Map(),
  };
  let hasFulltextDecision = adjudications.size > 0;
  for (const decision of latest.values()) {
    if (decision.decision === 'pending') {
      continue;
    }
    if (decision.reviewerId.startsWith('llm:')) {
      if (decision.screeningPhase !== 'fulltext' || decision.reviewerId !== activeFulltextAiRound) {
        continue;
      }
    }
    if (decision.screeningPhase === 'fulltext') {
      hasFulltextDecision = true;
    }
    const map = byPhase[decision.screeningPhase];
    const set = map.get(decision.refId);
    if (set === undefined) {
      map.set(decision.refId, new Set([decision.decision]));
    } else {
      set.add(decision.decision);
    }
  }

  const phase: TiabScreeningPhase = hasFulltextDecision ? 'fulltext' : 'tiab';
  const effective = byPhase[phase];
  const orIncludes = aliveReferences.filter((ref) => effective.get(ref.refId)?.has('include') === true);
  const adopted = aliveReferences.filter((ref) => {
    const adjudication = phase === 'fulltext' ? adjudications.get(ref.refId) : undefined;
    return adjudication === undefined
      ? effective.get(ref.refId)?.has('include') === true
      : adjudication.decision === 'include';
  });
  const adoptedIds = new Set(adopted.map((ref) => ref.refId));
  const adjudicationExcluded = orIncludes.filter((ref) => !adoptedIds.has(ref.refId));
  const notCandidateExcluded: TiabReference[] = [];
  const includes = adopted.filter((ref) => {
    if (phase === 'fulltext' && !isProjectFulltextCandidateRef({
      ref,
      decisions: candidateDecisions.get(ref.refId) ?? [],
      config: candidateConfig,
    })) {
      notCandidateExcluded.push(ref);
      return false;
    }
    return true;
  });
  return {
    phase, includes, totalReferences: aliveReferences.length, orIncludeCount: orIncludes.length,
    adjudicationExcluded, notCandidateExcluded,
  };
}

/**
 * DOI の URL プレフィクス（https://doi.org/ / http://dx.doi.org/ 等）を剥がす。
 * tiab の RIS パーサは ` [doi]` サフィックスしか剥がさないため、URL 形式の DOI が
 * References に入り得る。照合・転記の両方でこの正規化を通す
 */
function stripDoiUrlPrefix(doi: string): string {
  return doi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');
}

/** DOI の同値比較（URL プレフィクス除去 + 大文字小文字無視） */
function doiEquals(a: string, b: string): boolean {
  return stripDoiUrlPrefix(a).toLowerCase() === stripDoiUrlPrefix(b).toLowerCase();
}

function countFileIds(ids: readonly (string | null)[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const id of ids) {
    if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/** ref と document の突き合わせ（(1) fulltext の Drive ID (2) ファイル名タグ (3) DOI / PMID） */
function matchesReference(
  ref: TiabReference,
  doc: DocumentRecord,
  fulltextFileId: string | null,
  oneToOne: boolean,
): boolean {
  if (
    fulltextFileId !== null && doc.sourceFileId === fulltextFileId &&
    (oneToOne || readPageRangeNote(doc.note) === null)
  ) {
    return true;
  }
  if (doc.filename.includes(`[${ref.refId.slice(0, 8)}]`)) {
    return true;
  }
  if (ref.doi !== null && doc.doi !== null && doiEquals(doc.doi, ref.doi)) {
    return true;
  }
  return ref.pmid !== null && doc.pmid !== null && doc.pmid === ref.pmid;
}

/**
 * include の Reference を取り込み済み study / document と突き合わせ、反映プランを計算する。
 * - study_label: 突き合わせた最初の文書の study へ「著者 (year)」を上書き。同一 study へは
 *   「最初に触れた ref」が先勝ちで確定する（ラベルが既に一致していても claim する —
 *   後続 ref の別ラベルによる上書き・再実行時の A→B→A 振動を防ぎ、再実行は全件「適用済み」へ収束する）
 * - pmid / doi: 突き合わせた全文書へ転記（tiab 側に値がある列のみ。DOI は URL プレフィクスを
 *   剥がした形へ正規化して転記。既存値と同じなら何もしない）
 * - 変更が 1 つも無い include は「適用済み」、文書が見つからない include は「PDF 未取り込み」
 * - 1 文書は 1 Reference にのみ紐付く（先勝ち。二重紐付けを防ぐ）
 */
export function planTiabImport(params: {
  adopted: TiabAdoptedList;
  studies: readonly StudyRecord[];
  documents: readonly DocumentRecord[];
}): TiabImportPlan {
  const { adopted, studies } = params;
  const documents = params.documents.filter((doc) => !isRespecifySource(doc) && !isRespecifyLeftover(doc));
  const studyById = new Map(studies.map((study) => [study.studyId, study]));
  const claimed = new Set<string>();
  /** ラベル確定済み（先勝ち）の study_id。更新の有無に関係なく最初に触れた ref が claim する */
  const claimedStudies = new Set<string>();
  const scheduledStudies = new Map<string, StudyRecord>();
  const scheduledDocs = new Map<string, DocumentRecord>();
  const items: TiabPlanItem[] = [];

  // 先にタグなどで対応が決まった文書も含め、原本が一対一かを判定する。
  const references = adopted.includes.map((ref) => ({
    ref,
    fulltextFileId: ref.fulltextUrl === null ? null : extractDriveFileId(ref.fulltextUrl),
  }));
  const refCounts = countFileIds(references.map(({ fulltextFileId }) => fulltextFileId));
  const docCounts = countFileIds(documents.map((doc) => doc.sourceFileId));

  for (const { ref, fulltextFileId } of references) {
    const studyLabel = buildTiabStudyLabel(ref);
    const oneToOne = fulltextFileId !== null && refCounts.get(fulltextFileId) === 1 && docCounts.get(fulltextFileId) === 1;
    const matched = documents.filter(
      (doc) => !claimed.has(doc.documentId) && matchesReference(ref, doc, fulltextFileId, oneToOne),
    );
    const firstMatched = matched[0];
    if (firstMatched === undefined) {
      items.push({ refId: ref.refId, title: ref.title, studyLabel, status: 'unmatched', matchedFilenames: [] });
      continue;
    }
    let changed = false;
    for (const doc of matched) {
      // claimed により 1 文書は 1 ref にしか処理されないため、doc を直接基準にできる
      claimed.add(doc.documentId);
      const nextPmid = ref.pmid ?? doc.pmid;
      const nextDoi = ref.doi === null ? doc.doi : stripDoiUrlPrefix(ref.doi);
      if (nextPmid !== doc.pmid || nextDoi !== doc.doi) {
        scheduledDocs.set(doc.documentId, { ...doc, pmid: nextPmid, doi: nextDoi });
        changed = true;
      }
    }
    const study = studyById.get(firstMatched.studyId);
    if (study !== undefined && !claimedStudies.has(study.studyId)) {
      claimedStudies.add(study.studyId);
      if (study.studyLabel !== studyLabel) {
        scheduledStudies.set(study.studyId, { ...study, studyLabel });
        changed = true;
      }
    }
    items.push({
      refId: ref.refId,
      title: ref.title,
      studyLabel,
      status: changed ? 'update' : 'already',
      matchedFilenames: matched.map((doc) => doc.filename),
    });
  }

  return {
    phase: adopted.phase,
    totalReferences: adopted.totalReferences,
    includeCount: adopted.includes.length,
    orIncludeCount: adopted.orIncludeCount,
    adjudicationExcluded: adopted.adjudicationExcluded,
    notCandidateExcluded: adopted.notCandidateExcluded,
    items,
    studyUpdates: [...scheduledStudies.values()],
    documentUpdates: [...scheduledDocs.values()],
  };
}
