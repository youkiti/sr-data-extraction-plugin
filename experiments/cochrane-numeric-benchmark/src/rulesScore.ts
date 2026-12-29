import { mulberry32, quantile } from './bootstrap';
import type { EvalValue, Study } from './evaluationSet';
import type { Condition, RulesFile } from './rulesData';
import { QUESTIONS, isUnspecified } from './rulesQuestionnaire';
import { answerState, type AnswerState, type ScoreRun } from './score';

interface Label {
  row_id: string; field: string; label: 'stated' | 'applied' | 'not_found' | 'unknown'; needs_rule: boolean;
}
export interface Labels { stem: string; values: Label[] }
interface Input {
  studies: Study[]; labels: Map<string, Labels>; rules: RulesFile; runs: Map<string, ScoreRun>;
  conditions: Condition[]; repeats: number; plotRate?: number; medianMinutes?: number;
}
interface Cell extends Label {
  review: string; stem: string; states: Map<Condition, AnswerState[]>;
}
export const runKey = (stem: string, c: Condition, r: number) => c + '__r' + r + '__' + stem;
const ratio = (n: number, d: number) => d ? n / d : null;
const difference = (x?: number | null, y?: number | null) => x == null || y == null ? null : x - y;
const matches = (cell: Cell, c: Condition) => cell.states.get(c)!.filter(s => s === 'match').length;

function labelled(study: Study, file?: Labels) {
  if (!file || file.stem !== study.stem || !Array.isArray(file.values)) throw new Error('ラベルがありません');
  const key = (v: Pick<Label, 'row_id' | 'field'>) => JSON.stringify([v.row_id, v.field]);
  const labels = new Map(file.values.map(v => [key(v), v]));
  if (labels.size !== file.values.length) throw new Error('ラベルが重複しています');
  const cells = study.items.flatMap((item, i) => item.fields.map(field => {
    const id = { row_id: item.row_id, field };
    const label = labels.get(key(id));
    if (!label || !['stated', 'applied', 'not_found', 'unknown'].includes(label.label) ||
      typeof label.needs_rule !== 'boolean') throw new Error('ラベルが不足または不正です');
    labels.delete(key(id));
    const [group, kind] = field.split('_');
    const value: EvalValue = { tier: study.tier, reviewId: study.reviewId, studyKey: study.studyKey,
      rowId: item.row_id, field, itemIndex: i + 1, dataType: item.data_type, gold: study.task.gold[item.row_id]![field]!,
      group: group as EvalValue['group'], valueKind: kind === 'cases' ? 'events' : kind as EvalValue['valueKind'],
      label: null, provenance: '', figureOnly: null };
    const cell: Cell = { ...id, label: label.label, needs_rule: label.needs_rule,
      review: study.reviewId, stem: study.stem, states: new Map() };
    return { cell, value };
  }));
  if (labels.size) throw new Error('余分なラベルがあります');
  return cells;
}

interface Counts { total: number; matched: number[] }
function combine(rows: Counts[], n: number) {
  const matched = Array<number>(n).fill(0);
  let total = 0;
  for (const row of rows) {
    total += row.total;
    row.matched.forEach((v, i) => { matched[i]! += v; });
  }
  return { total, matched };
}

// 分母は反復間で一定なので、一致数を全反復で合計してから反復数で割れる。
function macro(rows: Counts[], n: number, repeats: number) {
  const used = rows.filter(row => row.total);
  return Array.from({ length: n }, (_, i) =>
    ratio(used.reduce((sum, row) => sum + row.matched[i]! / (row.total * repeats), 0), used.length));
}

function intervals(pools: Counts[][], conditions: Condition[], repeats: number) {
  const seed = 20261224, replicates = 2000;
  const random = mulberry32(seed);
  const pick = <T>(a: T[]) => a[Math.floor(random() * a.length)]!;
  const n = conditions.length, base = conditions.indexOf('A');
  const statistic = (rows: Counts[]) => {
    const points = macro(rows, n, repeats);
    return Object.fromEntries(conditions.flatMap((c, i): [string, number | null][] => {
      const pairs: [string, number | null][] = [[c, points[i]!]];
      if (base >= 0 && c !== 'A') pairs.push([c + '-A', difference(points[i], points[base])]);
      return pairs;
    }));
  };
  const point = statistic(pools.map(pool => combine(pool, n)));
  const samples = new Map(Object.keys(point).map(k => [k, [] as number[]]));
  let omittedReviewDraws = 0, emptyReplicates = 0;
  for (let b = 0; b < replicates; b++) {
    const rows = pools.map(() => {
      const pool = pick(pools);
      return combine(pool.map(() => pick(pool)), n);
    });
    const omitted = rows.filter(row => !row.total).length;
    omittedReviewDraws += omitted;
    if (omitted === rows.length) { emptyReplicates++; continue; }
    for (const [k, v] of Object.entries(statistic(rows))) samples.get(k)!.push(v!);
  }
  const estimates = Object.fromEntries([...samples].map(([k, a]) => [k, {
    point: point[k]!, lower: quantile(a, .025), upper: quantile(a, .975),
  }] as const));
  return { seed, replicates, omittedReviewDraws, emptyReplicates, estimates };
}

function changes(cells: Cell[], condition: Condition, repeats: number) {
  let gained = 0, lost = 0, pairedGained = 0, pairedLost = 0;
  for (const cell of cells) {
    const a = matches(cell, 'A') > repeats / 2;
    const b = matches(cell, condition) > repeats / 2;
    if (!a && b) gained++;
    if (a && !b) lost++;
    cell.states.get('A')!.forEach((state, i) => {
      const right = cell.states.get(condition)![i] === 'match';
      if (state !== 'match' && right) pairedGained++;
      if (state === 'match' && !right) pairedLost++;
    });
  }
  return { gained, lost, pairedGained: pairedGained / repeats, pairedLost: pairedLost / repeats };
}

export function stageGate(delta: number | null, improved: number, reviews: number, points: number | null,
  change: { gained: number; lost: number } | null, plotRate: number | null = null, minutes: number | null = null) {
  return {
    plot: { plotRate, pass: plotRate === null ? null : plotRate >= .90 },
    time: { minutes, pass: minutes === null ? null : minutes <= 15 },
    primary: { delta, improved, reviews, pass: delta === null ? null : delta > 0 && improved >= 5 },
    numeric: { points, pass: points === null ? null : points <= 2 },
    loss: { gained: change?.gained ?? null, lost: change?.lost ?? null,
      pass: change ? 2 * change.lost <= change.gained : null },
  };
}

export function scoreRules(input: Input) {
  const { conditions, repeats, studies, labels, runs, rules } = input;
  if (!Number.isSafeInteger(repeats) || repeats < 1 || !conditions.length || !studies.length)
    throw new Error('採点対象または反復数が不正です');
  const rounds = Array.from({ length: repeats }, (_, i) => i + 1);
  let missing = 0;
  for (const { stem } of studies) for (const c of conditions) for (const r of rounds)
    if (!runs.has(runKey(stem, c, r))) missing++;
  if (missing) throw new Error('実行結果の不足件数 ' + missing);

  const numeric = new Map(conditions.map(c => [c, 0]));
  const quality = new Map(conditions.map(c => [c, { failed: 0, quoted: 0, anchored: 0 }]));
  const cells: Cell[] = [];
  let unknown = 0;
  for (const study of studies) {
    const entries = labelled(study, labels.get(study.stem));
    const known = entries.filter(e => e.cell.label !== 'unknown');
    unknown += entries.length - known.length;
    cells.push(...known.map(e => e.cell));
    for (const c of conditions) {
      const q = quality.get(c)!;
      for (const { cell } of known) cell.states.set(c, []);
      for (const r of rounds) {
        const run = runs.get(runKey(study.stem, c, r))!;
        if (run.outcome !== 'ok') q.failed++;
        for (const { cell, value } of known) {
          const answer = answerState(value, run);
          cell.states.get(c)!.push(answer.state);
          if (cell.label === 'not_found' && ['match', 'wrong_value', 'multiple_values'].includes(answer.state) &&
            answer.candidates.some(item => !item.notReported && /\d/.test(item.value ?? ''))) {
            numeric.set(c, numeric.get(c)! + 1);
          }
          for (const item of answer.candidates) if (item.quote?.trim()) {
            q.quoted++;
            if (item.anchorStatus && item.anchorStatus !== 'failed') q.anchored++;
          }
        }
      }
    }
  }
  const reviews = [...new Set(studies.map(s => s.reviewId))].sort();
  const available = cells.filter(v => v.label !== 'not_found');
  const absent = cells.filter(v => v.label === 'not_found');
  const count = (set: Cell[], repeat?: number): Counts => ({ total: set.length,
    matched: conditions.map(c => set.reduce((sum, cell) => sum +
      (repeat === undefined ? matches(cell, c) : Number(cell.states.get(c)![repeat - 1] === 'match')), 0)) });
  const pools = reviews.map(review => studies.filter(s => s.reviewId === review).map(s => s.stem).sort()
    .map(stem => count(available.filter(v => v.stem === stem))));
  const primary = intervals(pools, conditions, repeats);
  const breakdown = (set: Cell[], repeat?: number) => {
    const divisor = repeat === undefined ? repeats : 1;
    const rows = reviews.map(id => count(set.filter(v => v.review === id), repeat));
    const rates = macro(rows, conditions.length, divisor);
    const { total, matched } = combine(rows, conditions.length);
    return Object.fromEntries(conditions.map((c, i) => [c, { primary: rates[i]!, matched: matched[i]! / divisor,
      total, micro: ratio(matched[i]!, total * divisor) }] as const));
  };
  const byRepeat = (set: Cell[]) => {
    const scores = rounds.map(r => breakdown(set, r));
    return Object.fromEntries(conditions.map(c => [c, scores.map((row, i) =>
      ({ repeat: i + 1, ...row[c]! }))] as const));
  };
  const byReview = reviews.map(review => {
    const pair = rules.reviews[review];
    const unspecified = Object.fromEntries(conditions.map(c => {
      if (c !== 'A' && !pair?.[c]) throw new Error('規則が不足しています');
      const n = QUESTIONS.filter(q => c === 'A' || isUnspecified(pair![c].answers[q.id]!)).length;
      return [c, { count: n, total: QUESTIONS.length, share: n / QUESTIONS.length }] as const;
    }));
    return { review, scores: breakdown(available.filter(v => v.review === review)), unspecified };
  });
  const byKind = Object.fromEntries(['n', 'cases', 'mean', 'sd'].map(kind =>
    [kind, breakdown(available.filter(v => v.field.endsWith('_' + kind)))] as const));
  const base = conditions.includes('A') ? numeric.get('A')! : null;
  const diagnostics = Object.fromEntries(conditions.map(c => {
    const q = quality.get(c)!;
    const answered = numeric.get(c)!, total = absent.length * repeats;
    return [c, { ...q, anchorRate: ratio(q.anchored, q.quoted),
      notFound: { answered, total, share: ratio(answered, total),
        points: base === null ? null : ratio((answered - base) * 100, total) },
      changes: c === 'A' || base === null ? null : changes(available, c, repeats) }] as const;
  }));
  const improved = byReview.filter(({ scores }) =>
    (difference(scores.C?.primary, scores.A?.primary) ?? 0) > 0).length;
  const gate = stageGate(primary.estimates['C-A']?.point ?? null, improved, reviews.length,
    diagnostics.C?.notFound.points ?? null, diagnostics.C?.changes ?? null, input.plotRate, input.medianMinutes);
  const needsRule = available.filter(v => v.needs_rule);
  const summary = { conditions, repeats, studies: studies.length, unknown, available: available.length,
    notFound: absent.length, primary, overall: breakdown(available), needsRule: breakdown(needsRule),
    byRepeat: { overall: byRepeat(available), needsRule: byRepeat(needsRule) },
    byKind, byReview, diagnostics, gate };
  const values = cells.flatMap(({ states, ...id }) => conditions.flatMap(condition =>
    states.get(condition)!.map((state, i) => ({ ...id, condition, repeat: i + 1, state }))));
  return { summary, values };
}
