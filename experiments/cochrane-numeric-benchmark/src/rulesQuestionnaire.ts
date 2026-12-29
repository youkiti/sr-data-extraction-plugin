export interface RuleAnswer { choice: string | string[]; detail?: string; adjustment?: string }
export interface RuleSet {
  answers: Record<string, RuleAnswer>;
  exceptions: { outcome: string; question: string; answer: RuleAnswer }[];
}
const option = (id: string, labelJa: string, text: string) => ({ id, labelJa, text });
interface Question {
  id: string; titleJa: string; kind: 'single' | 'ranked' | 'text'; options: ReturnType<typeof option>[];
  extra?: { id: string; options: ReturnType<typeof option>[] };
}
const population = ' for participant counts, events, means and SDs.';
export const QUESTIONS: readonly Question[] = [
  { id: 'population', titleJa: '解析対象集団', kind: 'single', options: [
    option('itt', '割付どおり', 'Use the intention-to-treat population (all randomised participants, in the group they were assigned to)' + population),
    option('mitt', '修正 ITT', 'Use the modified intention-to-treat population' + population),
    option('per_protocol', '計画書に従った参加者', 'Use the per-protocol population' + population),
    option('as_primary', '主解析', "Use the population of the article's primary analysis" + population),
  ] },
  { id: 'denominator', titleJa: '分母の優先順', kind: 'ranked', options: [
    option('randomised', '無作為化', 'participants randomised'),
    option('treated', '介入あり', 'participants who received at least one dose or session'),
    option('analysed', '解析対象', 'participants analysed for this outcome'),
    option('followed_up', '追跡済み', 'participants followed up'),
  ] },
  { id: 'event_count', titleJa: 'イベントの数え方', kind: 'single', options: [
    option('participants_only', '人数のみ', 'Count only participants with the event, each once.'),
    option('episodes_allowed', '回数も可', 'Use episode counts if participant counts are unavailable.'),
  ] },
  { id: 'missing', titleJa: '欠測', kind: 'single', options: [
    option('as_reported', '報告どおり', 'Handle missing data as reported in the article.'),
    option('count_as_event', 'イベントあり', 'Count participants with missing outcome data as having the event: events = events observed + missing.'),
    option('prefer_imputed', '補完値優先', 'Prefer results with missing data imputed.'),
  ] },
  { id: 'timepoint', titleJa: '測定時点', kind: 'single', options: [
    option('end_of_intervention', '介入終了時', 'Use the end of the intervention.'),
    option('latest', '最終時点', 'Use the latest time point.'),
    option('closest_to', '指定時点に最も近い時点', 'Use the time point closest to {detail}.'),
  ] },
  { id: 'continuous', titleJa: '連続値', kind: 'single', options: [
    option('final', '最終値', 'Use final values.'),
    option('change', '変化量', 'Use changes from baseline.'),
    option('final_then_change', '最終値優先', 'Use final values if available, otherwise changes from baseline.'),
  ], extra: { id: 'adjustment', options: [
    option('adjusted', '調整済み', 'Use adjusted results.'),
    option('unadjusted', '未調整', 'Use unadjusted results.'),
    option('unspecified', '指定なし', ''),
  ] } },
  { id: 'no_mean_sd', titleJa: '平均・標準偏差の記載なし', kind: 'single', options: [
    option('leave_blank', '記載なし', 'Answer "not reported" for a missing mean or SD.'),
    option('median_iqr_as_is', '中央値・四分位範囲', 'Report the median and interquartile range as given.'),
    option('compute_sd', '標準偏差を計算', 'Calculate the SD using Cochrane Handbook chapter 6: SD = SE × sqrt(n). For a 95% confidence interval, use SD = sqrt(n) × (upper − lower) / 3.92. For fewer than 60 participants per group, replace 3.92 with 2 × the 97.5th percentile of t with n − 1 degrees of freedom.'),
  ] },
  { id: 'scale_priority', titleJa: '尺度の優先順', kind: 'text', options: [option('text', '自由記述', '{detail}')] },
  { id: 'stratified', titleJa: '層別結果', kind: 'single', options: [
    option('strata_only', '層別のみ', 'Use only results for the specified strata.'),
    option('whole_trial_if_absent', '層別がなければ試験全体', 'Use whole-trial results if results for the specified strata are absent.'),
  ] },
  { id: 'multi_arm', titleJa: '多群試験', kind: 'single', options: [
    option('combine', '統合', 'Combine eligible arms pairwise using Cochrane Handbook chapter 6. Add events and participants. For sizes n1, n2, means m1, m2 and SDs s1, s2, use N = n1 + n2, mean = (n1 × m1 + n2 × m2) / N and SD = sqrt(((n1 − 1) × s1² + (n2 − 1) × s2² + n1 × n2 × (m1 − m2)² / N) / (N − 1)).'),
    option('named_arm', '指定群', 'Use this arm: {detail}.'),
    option('separate', '別々', 'Report each arm separately.'),
  ] },
  { id: 'multiple_reports', titleJa: '複数の報告', kind: 'single', options: [
    option('primary_report', '主報告', 'Use the primary report.'),
    option('latest_report', '最新の報告', 'Use the latest report.'),
    option('largest_analysed', '解析人数が最多', 'Use the report with the largest number analysed.'),
  ] },
];
for (const q of QUESTIONS) q.options.push(option('as_planned', '方法の節のとおり', '{detail}'));

export function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function invalid(): never { throw new Error('規則の設問・回答または詳細が不正です'); }
const question = (id: unknown) => QUESTIONS.find(q => q.id === id) ?? invalid();
const clean = (s: string) => s.trim().replace(/\s+/g, ' ');
function english(s: unknown): string {
  if (typeof s !== 'string' || !s.trim() || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(s)) invalid();
  return clean(s);
}
function answer(q: Question, v: unknown): RuleAnswer {
  if (!isObject(v) || Object.keys(v).some(k => !['choice', 'adjustment', 'detail'].includes(k))) invalid();
  const { choice, adjustment, detail } = v;
  if (detail !== undefined && typeof detail !== 'string') invalid();
  if (adjustment !== undefined && !q.extra?.options.some(o => o.id === adjustment)) invalid();
  if (choice === 'as_planned') {
    english(detail);
  } else if (choice !== 'unspecified') {
    const valid = (id: unknown) => id !== 'as_planned' && q.options.some(o => o.id === id);
    if (q.kind === 'ranked') {
      if (!Array.isArray(choice) || !choice.length || choice.length > 3 || new Set(choice).size !== choice.length || !choice.every(valid)) invalid();
    } else if (!valid(choice)) invalid();
    if (choice === 'text' || choice === 'closest_to' || choice === 'named_arm') english(detail);
  }
  return v as unknown as RuleAnswer;
}

export function validateRuleSet(value: unknown): RuleSet {
  if (!isObject(value) || !isObject(value.answers) || !Array.isArray(value.exceptions) ||
    Object.keys(value).some(k => !['answers', 'exceptions'].includes(k))) invalid();
  const answers = value.answers;
  Object.keys(answers).forEach(question);
  const exceptions = value.exceptions.map(e => {
    if (!isObject(e) || Object.keys(e).some(k => !['outcome', 'question', 'answer'].includes(k))) invalid();
    const q = question(e.question);
    return { outcome: english(e.outcome), question: q.id, answer: answer(q, e.answer) };
  });
  return { answers: Object.fromEntries(QUESTIONS.map(q => [q.id, answer(q, answers[q.id])])), exceptions };
}

export const RULE_PRIORITY = 'Where these rules conflict with the general instructions on which reported value to choose or how to calculate a value, follow these rules. Keep the quotation and output format requirements.';

export function isUnspecified(a: RuleAnswer) {
  return a.choice === 'unspecified' && (!a.adjustment || a.adjustment === 'unspecified');
}

export function renderRules(rules: RuleSet): string | null {
  const { answers, exceptions } = validateRuleSet(rules);
  let calculate = false;
  function sentence(q: Question, a: RuleAnswer) {
    if (isUnspecified(a)) return '';
    const text = (id: string) => q.options.find(o => o.id === id)!.text;
    const { choice } = a;
    if (Array.isArray(choice)) return 'For the number of participants in a group, use the first of these that the article reports: ' +
      choice.map((id, i) => `${i + 1}) ${text(id)}`).join(', ') + '.';
    if (['compute_sd', 'combine', 'count_as_event'].includes(choice)) calculate = true;
    const main = choice === 'unspecified' ? '' : text(choice).replace('{detail}', () => clean(a.detail!));
    return [main, q.extra?.options.find(o => o.id === a.adjustment)?.text].filter(Boolean).join(' ');
  }
  const general = new Map(QUESTIONS.map(q => [q.id, sentence(q, answers[q.id]!)]));
  const lines = [...general.values()].filter(Boolean).map((s, i) => `${i + 1}. ${s}`);
  const extra = exceptions.flatMap(e => {
    const s = sentence(question(e.question), e.answer) || (general.get(e.question) ? 'no rule applies to this outcome' : '');
    return s ? [`${e.outcome}: ${s}`] : [];
  });
  if (!lines.length && !extra.length) return null;
  if (calculate) lines.push('If a number needed for the calculation is not in the article, answer "not reported".');
  if (extra.length) lines.push('Exceptions for single outcomes:', ...extra);
  return ['Selection rules set by the review authors before extraction:', RULE_PRIORITY, ...lines].join('\n');
}
