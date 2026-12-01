import { bootstrap, mulberry32, quantile } from './bootstrap';
import { BOOTSTRAP } from './config';
import { candidatesFor, decimalText, matchesGold, sensitivity, type AnswerState, type ScoredValue } from './score';
import { cleanFootnotes } from './schema';
import type { EvalValue, UsableDocument } from './evaluationSet';
import type { EvaluationSet } from './io';
import type { RunRecord } from './runner';
import type { LedgerEntry } from './ledger';

export const ANALYSIS_MODELS = ['gemini-3.8-flash', 'claude-haiku-5-5', 'gpt-6.2-sol'];
export interface SavedValue {
  model: string; studyKey: string; rowId: string; field: string; label: EvalValue['label'];
  upstreamLabel?: EvalValue['upstreamLabel']; needsRecheck?: boolean; relabelled?: boolean;
  state: AnswerState; errorCategory: string | null;
}
export function reconstructRows(saved: SavedValue[]): ScoredValue[] {
  const items = new Map<string, Map<string, number>>();
  return saved.map((row) => {
    const key = `${row.model}\t${row.studyKey}`;
    const indices = items.get(key) ?? new Map<string, number>();
    items.set(key, indices);
    if (!indices.has(row.rowId)) indices.set(row.rowId, indices.size + 1);
    const [tier, reviewId] = row.studyKey.split('/');
    const [group, kind] = row.field.split('_');
    if (!reviewId || (group !== 'experimental' && group !== 'control') || !['cases', 'n', 'mean', 'sd'].includes(kind ?? '')) throw new Error('保存行の研究キーまたはフィールドが不正です');
    return { ...row, tier: tier as EvalValue['tier'], reviewId, itemIndex: indices.get(row.rowId)!, group,
      valueKind: kind === 'cases' ? 'events' : kind as EvalValue['valueKind'], gold: '', figureOnly: null,
      dataType: kind === 'cases' ? 'dichotomous' : 'unknown', provenance: 'unknown',
      answer: { state: row.state, value: null, candidates: [] } } as ScoredValue;
  });
}
const usable = (row: EvalValue, run: RunRecord) => candidatesFor(row, run.items).some((item) => item.notReported === true || (item.value !== null && item.value.trim() !== ''));
export function itemIndexMismatches(rows: ScoredValue[], runs: RunRecord[]): number {
  const byStudy = new Map(runs.map((run) => [run.studyKey, run]));
  return rows.filter((row) => {
    const run = byStudy.get(row.studyKey);
    // 失敗 run は候補が残っていても answerState と同じく利用不可とする。
    const returned = !!run && run.outcome === 'ok' && usable(row, run);
    return returned !== !['not_returned', 'run_failed', 'run_missing'].includes(row.answer.state);
  }).length;
}
export function breakdown(rows: ScoredValue[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const row of rows) if (row.errorCategory) result[row.errorCategory] = (result[row.errorCategory] ?? 0) + 1;
  return result;
}
export function compareInputHashes(actual: Record<string, string>, expected: Record<string, string>) {
  const isInput = (key: string) => key.startsWith('textlayer/') || key.startsWith('upstream/data/raw/') || key.includes('/numeric_tasks/');
  const a = new Set(Object.keys(actual).filter(isInput)), b = new Set(Object.keys(expected).filter(isInput));
  return { missing: [...b].filter((key) => !a.has(key)).length,
    extra: [...a].filter((key) => !b.has(key)).length,
    different: [...a].filter((key) => b.has(key) && actual[key] !== expected[key]).length };
}
export function compareReproduction(actual: unknown, expected: unknown, key = ''): { path: string; actual: unknown; expected: unknown }[] {
  if (typeof actual === 'number' && typeof expected === 'number' && Number.isFinite(actual) && Number.isFinite(expected) && Math.abs(actual - expected) <= 1e-12) return [];
  if (actual === expected) return [];
  if (actual !== null && expected !== null && typeof actual === 'object' && typeof expected === 'object') {
    const a = actual as Record<string, unknown>, b = expected as Record<string, unknown>;
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().flatMap((part) => compareReproduction(a[part], b[part], key ? `${key}.${part}` : part));
  }
  return [{ path: key, actual, expected }];
}
export function excludePilot(rowsByModel: Map<string, ScoredValue[]>, pilot: string[], expectedRemaining = 128): Map<string, ScoredValue[]> {
  if (pilot.length !== 10 || new Set(pilot).size !== 10) throw new Error('pilot は重複のない 10 研究である必要があります');
  return new Map([...rowsByModel].map(([model, rows]) => {
    const studies = new Set(rows.map((row) => row.studyKey));
    if (pilot.some((key) => !studies.has(key))) throw new Error(`pilot の研究がありません: ${model}`);
    const remaining = rows.filter((row) => !pilot.includes(row.studyKey));
    if (new Set(remaining.map((row) => row.studyKey)).size !== expectedRemaining) throw new Error(`pilot 除外後の研究数が ${expectedRemaining} ではありません: ${model}`);
    return [model, remaining];
  }));
}
export function pilotAnalysis(rowsByModel: Map<string, ScoredValue[]>, pilot: string[]) {
  const reduced = excludePilot(rowsByModel, pilot);
  const fullBootstrap = bootstrap(ANALYSIS_MODELS, rowsByModel, BOOTSTRAP);
  const reducedBootstrap = bootstrap(ANALYSIS_MODELS, reduced, BOOTSTRAP);
  return { excludedStudies: pilot, models: Object.fromEntries(ANALYSIS_MODELS.map((model) => [model, {
    all138: { ...sensitivity(rowsByModel.get(model)!), interval: fullBootstrap.models[model], difference: fullBootstrap.differences[model] ?? null },
    withoutPilot128: { ...sensitivity(reduced.get(model)!), interval: reducedBootstrap.models[model], difference: reducedBootstrap.differences[model] ?? null },
  }])), bootstrap138: fullBootstrap, bootstrap128: reducedBootstrap };
}
export function smokeCounts(rows: EvalValue[], run: RunRecord) {
  const requested = rows.filter((row) => row.studyKey === run.studyKey);
  const returned = requested.filter((row) => usable(row, run));
  return { model: run.model, studyKey: run.studyKey, requestedItems: new Set(requested.map((row) => row.itemIndex)).size,
    requestedValues: requested.length, returnedValues: returned.length, returnedItems: new Set(returned.map((row) => row.itemIndex)).size,
    rawItems: run.items.length, outcome: run.outcome, tokensOut: run.tokensOut };
}
export function distribution(values: number[]) {
  return { min: values.length ? Math.min(...values) : null, q1: quantile(values, 0.25), median: quantile(values, 0.5), q3: quantile(values, 0.75), max: values.length ? Math.max(...values) : null };
}
export function quartileBin(count: number, cuts: number[]): number {
  return cuts.findIndex((cut) => count <= cut) < 0 ? 3 : cuts.findIndex((cut) => count <= cut);
}
export function notReturnedAnalysis(rows: ScoredValue[], runs: RunRecord[], ledger: LedgerEntry[]) {
  const studies = [...new Set(rows.map((row) => row.studyKey))].map((studyKey) => {
    const selected = rows.filter((row) => row.studyKey === studyKey);
    const run = runs.find((run) => run.studyKey === studyKey)!;
    const notReturned = selected.filter((row) => row.answer.state === 'not_returned').length;
    return { studyKey, requested: selected.length, notReturned, proportion: run.outcome === 'ok' ? notReturned / selected.length : null, outcome: run.outcome };
  });
  const requested = studies.map((study) => study.requested);
  const cuts = [0.25, 0.5, 0.75].map((p) => quantile(requested, p)!);
  const bins = ['<= q1', '(q1, q2]', '(q2, q3]', '> q3'].map((label, index) => {
    const all = studies.filter((study) => quartileBin(study.requested, cuts) === index);
    const eligible = all.filter((study) => study.proportion !== null);
    const denominator = eligible.reduce((sum, study) => sum + study.requested, 0);
    return { label, studies: all.length, eligibleStudies: eligible.length, excludedRuns: all.length - eligible.length,
      requestedRange: { min: all.length ? Math.min(...all.map((study) => study.requested)) : null, max: all.length ? Math.max(...all.map((study) => study.requested)) : null },
      pooledProportion: denominator ? eligible.reduce((sum, study) => sum + study.notReturned, 0) / denominator : null,
      meanProportion: eligible.length ? eligible.reduce((sum, study) => sum + study.proportion!, 0) / eligible.length : null };
  });
  const hasMeasuredTokens = (run: RunRecord) => (run.costBasis === 'measured' || run.costBasis === 'measured_failure') && typeof run.tokensOut === 'number' && Number.isFinite(run.tokensOut);
  const limits = runs.map((run) => {
    const settings = run.sentSettings as { maxOutputTokens?: unknown } | null;
    const limit = run.model === 'gemini-3.8-flash' ? 65536 : run.model === 'gpt-6.2-sol' ? null : typeof settings?.maxOutputTokens === 'number' ? settings.maxOutputTokens : null;
    return { studyKey: run.studyKey, limit, source: run.model === 'gemini-3.8-flash' ? 'harness assumption (src/cost.ts)' : limit === null ? '未送信' : 'run.sentSettings.maxOutputTokens',
      nearLimit: limit !== null && hasMeasuredTokens(run) && run.tokensOut >= 0.9 * limit };
  });
  const ids = new Set(runs.map((run) => run.runId));
  return { requestedValues: distribution(requested), cutPoints: cuts, studies, bins,
    notReturnedProportions: distribution(studies.flatMap((study) => study.proportion === null ? [] : [study.proportion])),
    excludedRuns: studies.filter((study) => study.outcome !== 'ok').length,
    outputTokens: distribution(runs.filter(hasMeasuredTokens).map((run) => run.tokensOut)),
    unmeasuredTokenRuns: runs.filter((run) => !hasMeasuredTokens(run)).length,
    outputLimits: limits, nearLimitRuns: limits.filter((entry) => entry.nearLimit).length,
    outputLimitAttempts: ledger.filter((entry) => ids.has(entry.runId) && entry.model === runs[0]?.model && entry.failureClass === 'output_limit').length,
    everyValueReturned: studies.filter((study) => study.outcome === 'ok' && study.notReturned === 0).length,
    rejectedElements: runs.reduce((sum, run) => sum + run.rejected.length, 0), runsWithRejected: runs.filter((run) => run.rejected.length > 0).length };
}
export function footnoteCounts(set: Pick<EvaluationSet, 'studies' | 'values'>) {
  let totalItems = 0, digitItems = 0, attachedRows = 0, reportedRows = 0;
  for (const study of set.studies) for (const item of study.items) {
    totalItems++;
    if (!/\d/.test(cleanFootnotes(item.footnotes ?? ''))) continue;
    digitItems++;
    const rows = set.values.filter((row) => row.studyKey === study.studyKey && row.rowId === item.row_id);
    attachedRows += rows.length; reportedRows += rows.filter((row) => row.label === 'reported').length;
  }
  return { digitItems, totalItems, attachedRows, reportedRows };
}
const parsedNumber = (text: string | null) => {
  const normalized = decimalText(text);
  return normalized !== null && Number.isFinite(Number(normalized)) ? Number(normalized) : null;
};
export function numericOccurrences(gold: string, documents: UsableDocument[]) {
  const occurrences: { pmcid: string; page: number; index: number; text: string; token: string }[] = [];
  for (const document of documents) for (const page of document.pages) {
    for (const match of page.text.matchAll(/(?:(?<![\p{L}\p{N}.·⋅])[+\-−])?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:[.·⋅]\d+)?|[.·⋅]\d+)/gu)) {
      const token = match[0];
      if (matchesGold(token, gold)) occurrences.push({ pmcid: document.pmcid, page: page.page, index: match.index!, text: page.text, token });
    }
  }
  return occurrences;
}
export function sumOrDifference(target: EvalValue, rows: EvalValue[]): boolean {
  const gold = parsedNumber(target.gold);
  if (gold === null) return false;
  const numbers = rows.filter((row) => row.studyKey === target.studyKey && !(row.rowId === target.rowId && row.field === target.field))
    .map((row) => parsedNumber(row.gold)).filter((number): number is number => number !== null);
  const tolerance = 1e-9 * Math.max(1, Math.abs(gold));
  for (let i = 0; i < numbers.length; i++) for (let j = i + 1; j < numbers.length; j++) {
    if (Math.abs(numbers[i]! + numbers[j]! - gold) <= tolerance || Math.abs(Math.abs(numbers[i]! - numbers[j]!) - gold) <= tolerance) return true;
  }
  return false;
}
export function figureAnalysis(values: EvalValue[], documents: Map<string, UsableDocument[]>, rowsByModel: Map<string, ScoredValue[]>) {
  const key = (row: EvalValue) => `${row.studyKey}\t${row.rowId}\t${row.field}`;
  const matched = new Map([...rowsByModel].map(([model, rows]) => [model, new Set(rows.filter((row) => row.answer.state === 'match').map(key))]));
  const targets = values.filter((row) => row.figureOnly === true && row.label === 'reported').map((row) => {
    const occurrences = numericOccurrences(row.gold, documents.get(row.studyKey) ?? []);
    const category = occurrences.length ? 'text' : sumOrDifference(row, values) ? 'sum_or_difference' : 'neither';
    return { row, category, occurrences, matchedModels: [...matched].filter(([, keys]) => keys.has(key(row))).map(([model]) => model) };
  });
  const counts = (entries: typeof targets) => Object.fromEntries(['text', 'sum_or_difference', 'neither'].map((category) => [category, entries.filter((entry) => entry.category === category).length]));
  const calibration = values.filter((row) => row.figureOnly === false && row.label === 'reported' && !numericOccurrences(row.gold, documents.get(row.studyKey) ?? []).length);
  const hits = calibration.filter((row) => sumOrDifference(row, values)).length;
  const pool = [...new Map(targets.filter((entry) => entry.category === 'text' && entry.matchedModels.some((model) => ANALYSIS_MODELS.slice(0, 2).includes(model)))
    .map((entry) => [`${entry.row.rowId}\t${entry.row.field}`, entry])).values()].sort((a, b) => {
      for (const field of ['studyKey', 'rowId', 'field'] as const) if (a.row[field] !== b.row[field]) return a.row[field] < b.row[field] ? -1 : 1;
      return 0;
    });
  const random = mulberry32(20261201);
  const sampleSize = Math.min(10, pool.length);
  for (let i = 0; i < sampleSize; i++) {
    const j = i + Math.floor(random() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return { targetValues: targets.length, counts: counts(targets), models: Object.fromEntries([...rowsByModel.keys()].map((model) => [model, counts(targets.filter((entry) => entry.matchedModels.includes(model)))])),
    calibration: { eligible: calibration.length, hits, hitRate: calibration.length ? hits / calibration.length : null },
    contextSample: pool.slice(0, sampleSize).map((entry) => {
      const first = entry.occurrences[0]!;
      return { studyKey: entry.row.studyKey, rowId: entry.row.rowId, field: entry.row.field, gold: entry.row.gold, matchedModels: entry.matchedModels,
        pmcid: first.pmcid, page: first.page, matchingTokenOccurrences: entry.occurrences.length,
        context: first.text.slice(Math.max(0, first.index - 150), first.index + first.token.length + 150).replace(/\s+/g, ' ') };
    }) };
}
export const WRONG_RULES = {
  se_as_sd: 'SD、n > 0、|a − g / √n| ≤ 0.5 × 10^−dec(a) + 1e−9',
  power_of_ten: 'a と g が非ゼロ、k ∈ {−3, −2, −1, 1, 2, 3}、|a − g × 10^k| ≤ 1e−9 × |g × 10^k|',
  rounding: 'd = min(dec(a), dec(g))、|a − g| ≤ 0.5 × 10^−d + 1e−9',
  percent_for_count: 'events、n > 0、|a − 100 × g / n| ≤ 0.5 × 10^−dec(a) + 1e−9',
  other: '上記以外、または a / g を数値として解釈できない',
};
export function decimalPlaces(text: string): number {
  const normalized = text.trim().replace(/(?<=\d)[·⋅](?=\d)/g, '.').replace(/,/g, '');
  return normalized.split('.')[1]?.length ?? 0;
}
export function wrongValueRule(row: ScoredValue, rows: EvalValue[]): keyof typeof WRONG_RULES {
  const a = parsedNumber(row.answer.value), g = parsedNumber(row.gold);
  if (a === null || g === null) return 'other';
  const nRow = rows.find((other) => other.studyKey === row.studyKey && other.itemIndex === row.itemIndex && other.group === row.group && other.valueKind === 'n');
  const n = nRow ? parsedNumber(nRow.gold) : null;
  const da = decimalPlaces(row.answer.value!), dg = decimalPlaces(row.gold);
  const half = 0.5 * 10 ** -da + 1e-9;
  if (row.valueKind === 'sd' && n !== null && n > 0 && Math.abs(a - g / Math.sqrt(n)) <= half) return 'se_as_sd';
  if (a !== 0 && g !== 0 && [-3, -2, -1, 1, 2, 3].some((k) => Math.abs(a - g * 10 ** k) <= 1e-9 * Math.abs(g * 10 ** k))) return 'power_of_ten';
  if (Math.abs(a - g) <= 0.5 * 10 ** -Math.min(da, dg) + 1e-9) return 'rounding';
  if (row.valueKind === 'events' && n !== null && n > 0 && Math.abs(a - 100 * g / n) <= half) return 'percent_for_count';
  return 'other';
}
export function wrongValueAnalysis(rows: ScoredValue[]) {
  const targets = rows.filter((row) => row.errorCategory === '4_other');
  const counts = Object.fromEntries(Object.keys(WRONG_RULES).map((rule) => [rule, 0]));
  const byValueKind = Object.fromEntries(Object.keys(WRONG_RULES).map((rule) => [rule, { events: 0, n: 0, mean: 0, sd: 0 }]));
  for (const row of targets) { const rule = wrongValueRule(row, rows); counts[rule]!++; byValueKind[rule]![row.valueKind]++; }
  if (Object.values(counts).reduce((a, b) => a + b, 0) !== targets.length) throw new Error('誤値の細分類の合計が一致しません');
  return { total: targets.length, counts, byValueKind };
}
