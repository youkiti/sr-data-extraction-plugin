import path from 'node:path';
import { readdir } from 'node:fs/promises';
import { TIERS, type Tier } from './config';
import type { Study, TaskItem, Page, ReviewContext, UsableDocument } from './evaluationSet';
import { readJson, sha256 } from './io';
import { FIELD_ORDER } from './schema';
import { isObject, renderRules, validateRuleSet, type RuleSet } from './rulesQuestionnaire';

export type Role = 'practice' | 'score';
export type Condition = 'A' | 'B' | 'C';
export interface RuleTask {
  review: string; stem: string; study: string; license: Tier; role: Role;
  documents: { pmcid: string }[]; context: ReviewContext; items: TaskItem[];
  gold: Study['task']['gold'];
}
export interface RuleText { docId: string; pdfSha256: string; pages: Page[] }
export interface RulesFile {
  status: 'draft' | 'final';
  reviews: Record<string, { B: RuleSet; C: RuleSet }>;
}
export interface LoadedTask { study: Study; docs: UsableDocument[]; hashes: Record<string, string>; role: Role }

export function rulesRoot() {
  const root = process.env.BENCH_RULES_ROOT?.trim();
  if (!root || !path.isAbsolute(root)) throw new Error('BENCH_RULES_ROOT に絶対パスを指定してください');
  return root;
}

// 配列の順序は保ち、オブジェクトのキー順だけをそろえる。
export function digest(value: unknown) {
  return sha256(JSON.stringify(value, (_, v: unknown) => isObject(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v));
}

export async function loadRules(root: string, file = path.join(root, 'rules.json')): Promise<RulesFile> {
  const value = await readJson<unknown>(file);
  if (!isObject(value) || (value.status !== 'draft' && value.status !== 'final') || !isObject(value.reviews))
    throw new Error('規則ファイルの形式が不正です');
  for (const pair of Object.values(value.reviews)) {
    if (!isObject(pair)) throw new Error('条件別の規則がありません');
    validateRuleSet(pair.B);
    validateRuleSet(pair.C);
  }
  return value as unknown as RulesFile;
}

const nonempty = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
const safeId = (v: unknown) => nonempty(v) && /^[A-Za-z0-9_-]+$/.test(v);
export async function loadTasks(root: string, role: Role): Promise<LoadedTask[]> {
  const dir = path.join(root, 'tasks');
  const tasks: LoadedTask[] = [];
  for (const file of (await readdir(dir)).filter(f => f.endsWith('.json')).sort()) {
    const taskPath = path.join(dir, file);
    const t = await readJson<RuleTask>(taskPath);
    if (!t || !safeId(t.stem) || file !== t.stem + '.json' || !nonempty(t.review) || !nonempty(t.study) ||
      !TIERS.includes(t.license) || !['practice', 'score'].includes(t.role) || !Array.isArray(t.documents) ||
      !isObject(t.context) || t.context.rules_text !== undefined || !isObject(t.gold) ||
      !Array.isArray(t.items) || !t.items.length) throw new Error('課題の形式が不正です');
    const { timing_rules, outcome_definitions } = t.context;
    if ((timing_rules !== undefined && (!Array.isArray(timing_rules) || timing_rules.some(s => typeof s !== 'string'))) ||
      (outcome_definitions !== undefined && typeof outcome_definitions !== 'string')) throw new Error('課題の背景情報が不正です');
    for (const item of t.items) {
      if (!item || !nonempty(item.row_id) || !nonempty(item.data_type) || !Array.isArray(item.fields) || !item.fields.length ||
        !isObject(t.gold[item.row_id]) || item.fields.some(f => !FIELD_ORDER.some(id => id === f) || !nonempty(t.gold[item.row_id]?.[f])))
        throw new Error('項目の欄または正解が不正です');
    }
    const hashes: Record<string, string> = { ['tasks/' + file]: digest(t) };
    const docs: UsableDocument[] = [];
    for (const doc of t.documents) {
      if (!safeId(doc?.pmcid)) throw new Error('文書 ID が不正です');
      const name = `texts/${doc.pmcid}.json`;
      const text = await readJson<RuleText>(path.join(root, name));
      if (!text || !nonempty(text.docId) || !nonempty(text.pdfSha256) || !Array.isArray(text.pages) ||
        text.pages.some(p => !p || !Number.isInteger(p.page) || p.page < 1 || typeof p.text !== 'string'))
        throw new Error('文書の形式が不正です');
      hashes[name] = digest(text);
      if (text.pages.some(p => p.text.trim())) docs.push({ pmcid: doc.pmcid, pages: text.pages, pdf_path: null });
    }
    if (!docs.length) throw new Error('本文がありません');
    const task = { tier: t.license, pmcid: t.review, study_id: t.study, items: t.items, gold: t.gold,
      documents: t.documents.map(({ pmcid }) => ({ pmcid, pdf_path: null })) };
    if (t.role === role) tasks.push({ docs, hashes, role, study: { taskPath, task, tier: t.license, stem: t.stem,
      reviewId: t.review, studyKey: `rules/${t.review}/${t.stem}`, context: t.context, items: t.items } });
  }
  return tasks.sort((a, b) => a.study.stem.localeCompare(b.study.stem));
}

export function withCondition(study: Study, condition: Condition, rules: RulesFile): Study {
  if (condition === 'A') return study;
  const set = rules.reviews[study.reviewId]?.[condition];
  if (!set) throw new Error('対象レビューの規則がありません');
  const text = renderRules(set);
  return { ...study, context: text ? { ...study.context, rules_text: text } : study.context };
}

export interface RunSource {
  rulesHash: string; files: Record<string, string>; version: number; commit: string | null;
  n: number; reask: boolean; modelId: string; apiModel: string; slug: string;
}

export function assertRunSources(sources: Record<string, RunSource>,
  expected: Record<string, Pick<RunSource, 'rulesHash' | 'files' | 'version'>>) {
  let first: RunSource | undefined;
  for (const [id, target] of Object.entries(expected)) {
    const source = sources[id];
    if (!source) throw new Error(id + ' の入力記録がありません');
    if (source.rulesHash !== target.rulesHash) throw new Error(id + ' の規則が一致しません');
    if (!source.files || digest(source.files) !== digest(target.files)) throw new Error(id + ' の課題または本文が一致しません');
    if (source.version !== target.version) throw new Error(id + ' のプロンプト版数が一致しません');
    first ??= source;
    for (const key of ['n', 'reask', 'modelId', 'apiModel', 'slug'] as const) {
      if (source[key] == null || source[key] !== first[key]) throw new Error(id + ' の実行設定が一致しません ' + key);
    }
  }
}
