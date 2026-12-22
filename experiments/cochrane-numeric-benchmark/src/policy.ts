import { normalizeText } from '../../../src/features/anchoring/normalizeText';
import { parseEntityKey } from '../../../src/utils/entityKey';
import type { Study, TaskItem } from './evaluationSet';
import type { RunRecord, ScoringItem } from './runner';
import { candidateValues, candidatesFor, matchesGold, type ScoredValue } from './score';
import { resolveContext } from './schema';

const picks = ['closest', 'latest', 'earliest', 'end_of_intervention', 'none'] as const;
export interface Rule {
  minDays: number | null; maxDays: number | null; targetDays: number | null;
  pick: typeof picks[number]; basis: string | null;
}
export function policyKey(item: TaskItem): string {
  return JSON.stringify([item.analysis_name ?? '', item.outcome ?? '']);
}

export function checkPolicyKeys(reviewId: string, studies: Study[], rules: Record<string, Rule>) {
  const keys = new Set(studies.filter((study) => study.reviewId === reviewId)
    .flatMap((study) => study.items.map(policyKey)));
  const missing = [...keys].filter((key) => !Object.hasOwn(rules, key)).length;
  if (missing) throw new Error(`${reviewId} の規則が ${missing} 件欠落しています`);
}

const units: Record<string, number> = {
  min: 1 / 1440, mins: 1 / 1440, minute: 1 / 1440, minutes: 1 / 1440,
  h: 1 / 24, hr: 1 / 24, hrs: 1 / 24, hour: 1 / 24, hours: 1 / 24,
  d: 1, day: 1, days: 1, w: 7, wk: 7, wks: 7, week: 7, weeks: 7,
  m: 30.4375, mo: 30.4375, mos: 30.4375, month: 30.4375, months: 30.4375,
  y: 365.25, yr: 365.25, yrs: 365.25, year: 365.25, years: 365.25,
};
const unit = Object.keys(units).join('|');
const number = String.raw`\d+(?:\.\d+)?`;
const separator = String.raw`\s*-?\s*`;
const range = String.raw`\s*(?:[-–—]|to)\s*`;
// 範囲の左端を読み飛ばし、単位が前にある場合も右端を読む。
const timePattern = new RegExp(String.raw`\b(?:${number}(?:\s*(?:${unit}))?${range})?(${number})${separator}(${unit})\b|\b(${unit})${separator}(?:${number}${range})?(${number})\b`, 'g');

const numberWords = 'one two three four five six seven eight nine ten eleven twelve'.split(' ');
const wordPattern = new RegExp('\\b(' + numberWords.join('|') + ')\\b', 'g');
function normalizeTime(label: string): string {
  return label.toLowerCase().replace(/_/g, ' ').trim()
    .replace(wordPattern, (word) => String(numberWords.indexOf(word) + 1));
}

export function isEndOfIntervention(label: string | null): boolean {
  if (!label) return false;
  const text = normalizeTime(label).replace(/[-\s]+/g, ' ').trim();
  if (/\b(?:before|after|since|from|follow)\b.*\b(?:end|completion) of\b/.test(text)) return false;
  if (/\b(?:eot|(?:end|completion) of (?:the )?(?:treatment|intervention|therapy|training|program(?:me)?))\b/.test(text)) return true;
  return !/\d/.test(text) &&
    /^(?:immediate(?:ly)? )?(?:post (?:treatment|intervention|therapy|training|test)|post(?:treatment|intervention|test)|after (?:the )?(?:treatment|intervention|therapy|training))$/.test(text);
}

export function parseTimeDays(label: string | null): number | null {
  if (!label) return null;
  const text = normalizeTime(label);
  if (!/\d/.test(text) && /^(baseline|immediately|day of )/.test(text)) return 0;
  let days: number | null = null;
  for (const match of text.matchAll(timePattern)) {
    const value = Number(match[1] ?? match[4]) * units[(match[2] ?? match[3])!]!;
    if (!Number.isFinite(value) || (days !== null && days !== value)) return null;
    days = value;
  }
  return days;
}

export type SelectionStatus = 'single' | 'no_rule' | 'unparsed_time' | 'empty_window' | 'tie' | 'other_axis' | 'selected';
function isAfterEnd(label: string): boolean {
  if (isEndOfIntervention(label)) return false;
  const text = normalizeTime(label).replace(/[-\s]+/g, ' ');
  return /\bfollow ?up\b/.test(text) ||
    /\b(?:post ?|(?:after|since|from) (?:the )?(?:(?:end|completion) of (?:the )?)?)(?:treatment|intervention|therapy|training|program(?:me)?|test|eot)\b/.test(text);
}

export function selectCandidates(items: ScoringItem[], rule: Rule | null): { status: SelectionStatus; items: ScoringItem[] } {
  const { usable, distinct } = candidateValues(items);
  if (distinct.length < 2) return { status: 'single', items };
  if (!rule || rule.pick === 'none') return { status: 'no_rule', items };
  const arms = new Set<string>();
  const values = new Map<string, string>();
  const timed = usable.map((item) => {
    const entity = parseEntityKey(item.entityKey);
    const outcome = entity?.level === 'outcome_result' ? entity : null;
    if (outcome?.arm) arms.add(outcome.arm);
    return { item, label: outcome?.time ?? '' };
  });
  if (arms.size > 1) return { status: 'other_axis', items };
  for (const { item, label } of timed) {
    const previous = values.get(label);
    if (previous !== undefined && !matchesGold(item.value!, previous)) return { status: 'other_axis', items };
    values.set(label, item.value!);
  }
  function choose(chosen: ScoringItem[]) {
    if (!chosen.length) return { status: 'empty_window' as const, items };
    if (candidateValues(chosen).distinct.length > 1) return { status: 'other_axis' as const, items };
    return { status: 'selected' as const, items: chosen };
  }
  if (rule.pick === 'end_of_intervention') {
    return choose(timed.filter(({ label }) => isEndOfIntervention(label)).map(({ item }) => item));
  }
  if (new Set(timed.map(({ label }) => isAfterEnd(label))).size > 1) return { status: 'unparsed_time', items };
  const groups = new Map<number, ScoringItem[]>();
  for (const { item, label } of timed) {
    // 介入終了直後でも、開始からの日数が 0 とは限らない。
    const days = label && !/\d/.test(normalizeTime(label)) && isEndOfIntervention(label) ? null : parseTimeDays(label);
    if (days === null) return { status: 'unparsed_time', items };
    if ((rule.minDays !== null && days < rule.minDays * 0.95) ||
        (rule.maxDays !== null && days > rule.maxDays * 1.05)) continue;
    groups.set(days, [...(groups.get(days) ?? []), item]);
  }
  if (!groups.size) return { status: 'empty_window', items };
  const rank = (days: number) => rule.pick === 'closest' ? Math.abs(days - rule.targetDays!) :
    rule.pick === 'latest' ? -days : days;
  const times = [...groups.keys()].sort((a, b) => rank(a) - rank(b));
  if (rule.pick === 'closest' && times.length > 1) {
    // 時間や分を日数にした際の丸め誤差だけで同距離の候補を選ばない。
    const [a, b] = [times[0]!, times[1]!];
    const tolerance = Number.EPSILON * Math.max(a, b, rule.targetDays!) * 2;
    if (Math.abs(rank(a) - rank(b)) <= tolerance) return { status: 'tie', items };
  }
  return choose(groups.get(times[0]!)!);
}

export function applyPolicy(run: RunRecord, study: Study, rules: Record<string, Rule>) {
  const statuses = new Map<string, SelectionStatus>();
  const removed = new Set<ScoringItem>();
  study.items.forEach((item, i) => {
    for (const field of new Set(item.fields)) {
      const candidates = candidatesFor({ itemIndex: i + 1, field }, run.items);
      const result = selectCandidates(candidates, rules[policyKey(item)] ?? null);
      statuses.set(`o${i + 1}:${field}`, result.status);
      for (const candidate of candidates) if (!result.items.includes(candidate)) removed.add(candidate);
    }
  });
  return { run: { ...run, items: run.items.filter((item) => !removed.has(item)) }, statuses };
}

export function selectionMetrics(rows: ScoredValue[], before: Map<string, RunRecord>, statuses: SelectionStatus[]) {
  const counts = () => ({ single: 0, no_rule: 0, unparsed_time: 0, empty_window: 0, tie: 0, other_axis: 0, selected: 0 });
  const summary = { all: counts(), reported: counts(), anyCandidateMatch: 0, multiple: 0,
    multipleWithGold: 0, multipleWithGoldSelected: 0, multipleSelectedWrong: 0 };
  rows.forEach((row, i) => {
    const status = statuses[i]!;
    summary.all[status]++;
    if (row.label !== 'reported') return;
    summary.reported[status]++;
    if (row.answer.state === 'run_failed') return;
    const { usable } = candidateValues(candidatesFor(row, before.get(row.studyKey)!.items));
    const hit = usable.some((item) => matchesGold(item.value!, row.gold));
    if (hit) summary.anyCandidateMatch++;
    if (status === 'single') return;
    summary.multiple++;
    if (hit) summary.multipleWithGold++;
    if (hit && row.answer.state === 'match') summary.multipleWithGoldSelected++;
    if (row.answer.state === 'wrong_value') summary.multipleSelectedWrong++;
  });
  return summary;
}

const nullableDays = { type: ['number', 'null'] };
export const policySchema = {
  type: 'array', items: {
    type: 'object', additionalProperties: false,
    properties: { id: { type: 'string' }, minDays: nullableDays, maxDays: nullableDays, targetDays: nullableDays,
      pick: { type: 'string', enum: picks }, basis: { type: ['string', 'null'] } },
    required: ['id', 'minDays', 'maxDays', 'targetDays', 'pick', 'basis'],
  },
};
const system = [
  'Using only the supplied systematic review text, decide which time point to use for each item when a paper reports several.',
  'Prioritize timing in the item name, then the outcome definition, then the overall timing rules.',
  'Return a JSON array with one rule per id. Set inclusive minDays and maxDays for the permitted window and targetDays for the target. Use null for unspecified bounds or targets.',
  'Use days (7 per week, 30.4375 per month, 365.25 per year). Pick latest or earliest as specified. Use closest only when the target can be expressed in days.',
  'If the review defines timing relative to the end of the intervention (at the end, immediately afterwards, or the closest time point after the intervention), set pick to end_of_intervention and minDays, maxDays and targetDays to null.',
  'If timing cannot be determined, do not guess. Set pick to none and basis to null.',
  'Otherwise copy the decisive sentence or item name verbatim from the supplied text into basis (at most 1,000 characters).',
].join(' ');

export function policyRequest(studies: Study[]) {
  const context = resolveContext(studies.map((study) => study.context));
  const unique = new Map(studies.flatMap((study) => study.items.map((item) => [policyKey(item), item] as const)));
  const requested = [...unique].map(([key, item], i) => ({ id: `p${i + 1}`, key,
    analysis_name: item.analysis_name ?? '', outcome: item.outcome ?? '' }));
  const sourceText = ['Timing rules:', ...(context?.timing_rules ?? []), 'Outcome definitions:', context?.outcome_definitions ?? '',
    'Items:', ...requested.map(({ id, analysis_name, outcome }) => `${id}\nanalysis_name: ${analysis_name}\noutcome: ${outcome}`)].join('\n');
  const messages = [{ role: 'system' as const, content: system }, { role: 'user' as const, content: sourceText }];
  return { messages, requested, sourceText };
}

const none: Rule = { pick: 'none', minDays: null, maxDays: null, targetDays: null, basis: null };
function isRule(value: unknown): value is Rule {
  if (!value || typeof value !== 'object') return false;
  const rule = value as Rule;
  return Object.keys(value).every((key) => policySchema.items.required.includes(key)) &&
    picks.includes(rule.pick) && (rule.basis === null || typeof rule.basis === 'string' && rule.basis.length <= 1000) &&
    [rule.minDays, rule.maxDays, rule.targetDays].every((n) => n === null || Number.isFinite(n) && (rule.pick === 'end_of_intervention' || n >= 0)) &&
    (rule.pick === 'end_of_intervention' || rule.minDays === null || rule.maxDays === null || rule.minDays <= rule.maxDays) &&
    (rule.pick !== 'closest' || rule.targetDays !== null);
}

export function validateRules(raw: unknown, requested: { id: string; key: string }[], sourceText: string) {
  if (!Array.isArray(raw) || raw.some((entry) => typeof entry?.id !== 'string')) {
    throw new Error('規則の応答は id 付きの配列で返してください');
  }
  const rules: Record<string, Rule> = {};
  const invalid = { missing: 0, invalid_shape: 0, basis_not_found: 0 };
  const source = normalizeText(sourceText);
  for (const { id, key } of requested) {
    const matches = raw.filter((entry) => entry?.id === id);
    const entry: unknown = matches[0];
    rules[key] = { ...none };
    if (!matches.length) { invalid.missing++; continue; }
    if (matches.length !== 1 || !isRule(entry)) { invalid.invalid_shape++; continue; }
    if (entry.pick === 'none') continue;
    const basis = normalizeText(entry.basis ?? '').trim();
    if (!basis || !source.includes(basis)) { invalid.basis_not_found++; continue; }
    const { minDays, maxDays, targetDays, pick } = entry;
    rules[key] = pick === 'end_of_intervention' ? { ...none, pick, basis: entry.basis } :
      { minDays, maxDays, targetDays, pick, basis: entry.basis };
  }
  return { rules, invalid };
}
