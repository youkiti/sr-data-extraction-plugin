import { parseEntityKey } from '../../../src/utils/entityKey';
import { mulberry32, quantile } from './bootstrap';
import { BOOTSTRAP } from './config';
import { band, threshold, type ProdStudy } from './prodInput';
import type { ProdRecord } from './prodRun';
import { matchesGold, scoreValues, type ScoredValue } from './score';

const ratio = (n: number, d: number) => d ? n / d : null;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]) => ratio(sum(xs), xs.length);
function groupBy<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const list = groups.get(id) ?? [];
    list.push(row);
    groups.set(id, list);
  }
  return groups;
}
function runMetrics(runs: ProdRecord[]) {
  const quoted = runs.flatMap(r => r.items).filter(i => i.quote?.trim());
  const failures = runs.flatMap(r => r.batchFailures);
  return {
    studies: runs.length, requests: sum(runs.map(r => r.calls)),
    anchorRate: ratio(quoted.filter(i => i.anchorStatus !== null && i.anchorStatus !== 'failed').length, quoted.length),
    formatErrors: failures.filter(f => f.reason === 'format_error').length,
    apiErrors: failures.filter(f => f.reason === 'api_error').length,
    listCostUsd: sum(runs.map(r => r.listCostUsd)), medianElapsedMs: quantile(runs.map(r => r.elapsedMs), 0.5),
  };
}
interface Hit { reviewId: string; hit: boolean }
function accuracy(rows: Hit[]) {
  const count = (list: Hit[]) => list.filter(r => r.hit).length;
  const groups = groupBy(rows, r => r.reviewId);
  return { micro: ratio(count(rows), rows.length), reviewMean: mean([...groups.values()].map(g => count(g) / g.length)) };
}
export interface Pair { study: ProdStudy; run: ProdRecord }

function productStudy({ study, run }: Pair) {
  const answers = run.items.flatMap(i => {
    const key = parseEntityKey(i.entityKey);
    return key?.level === 'outcome_result' ? [{ ...i, arm: key.arm, outcome: key.outcome }] : [];
  });
  const hits: Hit[] = [];
  const pairs: { comparison: string; pair: string }[] = [];
  let strict = 0, lenient = 0, conflicts = 0;
  study.items.forEach((item, index) => {
    const values = study.values.filter(v => v.itemIndex === index + 1);
    const identified = new Set<string>();
    for (const [kind, gold] of groupBy(values, v => v.field.split('_')[1]!)) {
      const rows = answers.filter(a => a.outcome === `o${index + 1}` && a.fieldId === kind);
      const expected = new Set(gold.map(v => v.group)).size;
      const arms = new Set(rows.map(a => a.arm).filter(Boolean)).size;
      const unnamed = rows.filter(a => !a.arm);
      strict += Math.max(0, expected - arms);
      if (!unnamed.some(a => a.notReported)) lenient += Math.max(0, expected - arms - Number(!!unnamed.length));
      const matching = (text: string) => rows.filter(a => !a.notReported && a.value !== null && matchesGold(a.value, text));
      for (const v of gold) {
        if (v.label === 'reported') hits.push({ reviewId: v.reviewId, hit: matching(v.gold).length > 0 });
      }
      const e = gold.find(v => v.group === 'experimental');
      const c = gold.find(v => v.group === 'control');
      if (!e || !c || matchesGold(e.gold, c.gold)) continue;
      const unique = (text: string) => [...new Set(matching(text).map(a => a.arm).filter(Boolean))];
      const left = unique(e.gold), right = unique(c.gold);
      if (left.length === 1 && right.length === 1 && left[0] !== right[0]) {
        identified.add(JSON.stringify([left[0], right[0]]));
      }
    }
    if (identified.size > 1) conflicts++;
    if (identified.size !== 1) return;
    const comparison = JSON.stringify([item.analysis_group_name?.trim(),
      item.experimental_group_label?.trim() || item.experimental_intervention?.trim(),
      item.control_group_label?.trim() || item.control_intervention?.trim()]);
    pairs.push({ comparison, pair: [...identified][0]! });
  });
  let eligible = 0, aligned = 0;
  for (const group of groupBy(pairs, p => p.comparison).values()) {
    if (group.length < 2) continue;
    eligible += group.length;
    aligned += Math.max(...[...groupBy(group, p => p.pair).values()].map(g => g.length));
  }
  return { expected: study.values.length, strict, lenient, hits, eligible, aligned, conflicts,
    band: band(run.cells), split: run.chunkSizes.length > 1 };
}

export function scoreProduct(data: Pair[]) {
  const rows = data.map(productStudy);
  function missing(list: typeof rows) {
    const expected = sum(list.map(r => r.expected));
    const missingStrict = sum(list.map(r => r.strict)), missingLenient = sum(list.map(r => r.lenient));
    return { expected, missingStrict, missingLenient,
      strictRate: ratio(missingStrict, expected), lenientRate: ratio(missingLenient, expected) };
  }
  const eligible = rows.filter(r => r.eligible);
  const outcomes = sum(eligible.map(r => r.eligible));
  const aligned = sum(eligible.map(r => r.aligned));
  const allAligned = eligible.filter(r => r.eligible === r.aligned).length;
  return { ...runMetrics(data.map(d => d.run)), ...missing(rows),
    byCells: Object.fromEntries(['<24', '24-43', '44+'].map(b => [b, missing(rows.filter(r => r.band === b))])),
    split: missing(rows.filter(r => r.split)), whole: missing(rows.filter(r => !r.split)),
    arms: { outcomes, aligned, outcomeRate: ratio(aligned, outcomes), studies: eligible.length, allAligned,
      studyRate: ratio(allAligned, eligible.length), conflicts: sum(rows.map(r => r.conflicts)) },
    armAgnosticAccuracy: { ...accuracy(rows.flatMap(r => r.hits)), note: '群の取り違えを見ないため正解率の上限' },
  };
}

function scored({ study, run }: Pair) {
  return { run, rows: scoreValues(study.values, new Map([[study.studyKey, run]])) };
}
type Side = ReturnType<typeof scored>[];
const matched = (row: ScoredValue) => row.answer.state === 'match';
const reported = (row: ScoredValue) => row.label === 'reported';
function groupedMetrics(side: Side) {
  const rows = side.flatMap(s => s.rows);
  const absent = rows.filter(r => r.label === 'not_in_documents');
  const answered = absent.filter(r => !['run_missing', 'run_failed', 'not_returned'].includes(r.answer.state)).length;
  const wrong = absent.filter(r => ['wrong_value', 'multiple_values'].includes(r.answer.state)).length;
  const correct = absent.filter(matched).length;
  const rate = (list: ScoredValue[]) => accuracy(list.map(r => ({ reviewId: r.reviewId, hit: matched(r) })));
  const primary = rows.filter(reported);
  return { ...runMetrics(side.map(s => s.run)), reported: rate(primary), all: rate(rows),
    notReturnedRate: ratio(primary.filter(r => r.answer.state === 'not_returned').length, primary.length),
    absent: { total: absent.length, answered, wrong, matched: correct,
      wrongRate: ratio(wrong, answered), numericRate: ratio(wrong + correct, answered) } };
}

function differences(split: Side, whole: Side) {
  const groups = (side: Side) => groupBy(side.flatMap(s => s.rows), r => r.reviewId);
  const a = groups(split), b = groups(whole);
  const counts = [...a.keys()].sort().map(reviewId => {
    const left = a.get(reviewId)!, right = b.get(reviewId)!;
    const count = (rows: ScoredValue[]) => rows.filter(matched).length;
    return { reviewId, reported: left.filter(reported).length, split: count(left.filter(reported)),
      whole: count(right.filter(reported)), total: left.length, allDiff: count(left) - count(right) };
  });
  function interval(all: boolean) {
    const random = mulberry32(BOOTSTRAP.seed);
    const deltas = counts.map(c => all ? c.allDiff / c.total : ratio(c.split - c.whole, c.reported));
    const average = (xs: (number | null)[]) => mean(xs.filter((x): x is number => x !== null));
    const samples: number[] = [];
    for (let i = 0; i < BOOTSTRAP.replicates; i++) {
      const sample = average(deltas.map(() => deltas[Math.floor(random() * deltas.length)]!));
      if (sample !== null) samples.push(sample);
    }
    return { point: average(deltas), lower: quantile(samples, 0.025), upper: quantile(samples, 0.975) };
  }
  return { perReview: counts.map(({ reviewId, reported, split, whole }) => ({ reviewId, reported, split, whole })),
    difference: { ...BOOTSTRAP, reported: interval(false), all: interval(true) } };
}

type Rate = number | null;
export function conditions(delta: Rate, wrong: Rate, baseWrong: Rate, anchor: Rate, baseAnchor: Rate) {
  return {
    accuracy: delta !== null && delta >= 0.05 - 1e-12,
    wrong: wrong !== null && baseWrong !== null && wrong <= baseWrong,
    anchor: anchor !== null && baseAnchor !== null && baseAnchor - anchor <= 0.02 + 1e-12,
  };
}

export function scoreGrouped(data: { study: ProdStudy; whole: ProdRecord; split?: ProdRecord }[]) {
  const base = data.map(({ study, whole }) => scored({ study, run: whole }));
  const auto = data.map(({ study, whole, split }, index) => {
    if (whole.cells < threshold) return base[index]!;
    if (!split) throw new Error('未実行の研究があります');
    return scored({ study, run: split });
  });
  const large = (side: Side) => side.filter(s => s.run.cells >= threshold);
  const a = large(auto), b = large(base);
  const split = groupedMetrics(a), whole = groupedMetrics(b);
  const { difference, perReview } = differences(a, b);
  const byBand = (side: Side, key: string) => groupedMetrics(side.filter(s => band(s.run.cells) === key));
  return { perReview, summary: { split, whole, difference,
    conditions: conditions(difference.reported.point, split.absent.wrongRate, whole.absent.wrongRate,
      split.anchorRate, whole.anchorRate),
    byCells: Object.fromEntries(['24-43', '44+'].map(key => [key, { split: byBand(a, key), whole: byBand(b, key) }])),
    allStudies: { auto: groupedMetrics(auto), whole: groupedMetrics(base) },
  } };
}
