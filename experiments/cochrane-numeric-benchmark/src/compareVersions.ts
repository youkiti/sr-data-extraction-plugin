import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ValidatedAiItem } from '../../../src/features/extraction/validateAiOutput';
import { reconstructRows, type SavedValue } from './analyses';
import { mulberry32, quantile } from './bootstrap';
import { benchRoot, BOOTSTRAP } from './config';
import type { LedgerEntry } from './ledger';
import type { RunRecord, ScoringItem } from './runner';
import { answerState, candidatesFor, metrics, sensitivity, type ScoredValue } from './score';

const keys = ['primary', 'micro', 'wrongValueRate', 'answerRateNotInDocuments', 'derivableMatch', 'anchorSuccessRate'] as const;
const costKeys = ['reportCostPerStudy', 'listCostPerStudy', 'elapsedMsPerRequestMedian', 'elapsedMsPerRequestMean', 'failedRuns'] as const;
type Metric = typeof keys[number];
type Estimates = Record<Metric, number | null>;
export interface InputRun { label: string; outputsDir: string; promptVersion: number; rows: ScoredValue[]; runs: RunRecord[]; ledger: LedgerEntry[] }
const ratio = (n: number, d: number) => d ? n / d : null;
export function spread(values: (number | null)[]) {
  const numbers = values.filter((n): n is number => n !== null);
  const mean = ratio(numbers.reduce((a, b) => a + b, 0), numbers.length);
  return { min: numbers.length ? Math.min(...numbers) : null, max: numbers.length ? Math.max(...numbers) : null,
    sd: numbers.length > 1 ? Math.sqrt(numbers.reduce((n, x) => n + (x - mean!) ** 2, 0) / (numbers.length - 1)) : null };
}
const identity = (row: ScoredValue) => JSON.stringify([row.studyKey, row.rowId, row.field]);
export function assertSameValues(inputs: InputRun[]) {
  if (!inputs.length || !inputs[0]!.rows.length) throw new Error('採点値がありません');
  const reference = new Map(inputs[0]!.rows.map((row) => [identity(row), row.label]));
  for (const input of inputs) {
    const actual = new Map(input.rows.map((row) => [identity(row), row.label]));
    if (actual.size !== input.rows.length || actual.size !== reference.size ||
      [...reference].some(([key, label]) => !actual.has(key) || actual.get(key) !== label)) throw new Error('値集合または参照ラベルが一致しません');
    const studies = new Set(input.runs.map((run) => run.studyKey));
    if (input.rows.some((row) => !studies.has(row.studyKey))) throw new Error('採点済み研究の run がありません');
  }
}
export function calculatedValues(rows: ScoredValue[]) {
  const byLabel = Object.fromEntries(['reported', 'derivable', 'not_in_documents', 'different_value'].map((label) => [label,
    Object.fromEntries(['run_missing', 'run_failed', 'not_returned', 'not_reported', 'multiple_values', 'match', 'wrong_value'].map((state) => [state, 0]))]));
  type Candidate = ScoringItem & Partial<Pick<ValidatedAiItem, 'derivation' | 'forcedLowReasons'>>;
  const records = new Map<string | Candidate, Set<Candidate>>();
  let cells = 0, recomputeMatch = 0, allInputsAnchored = 0;
  for (const row of rows) {
    const candidates = row.answer.candidates as (ScoringItem & Partial<Pick<ValidatedAiItem, 'derivation' | 'forcedLowReasons'>>)[];
    if (!candidates.some((item) => item.derivation != null)) continue;
    cells++;
    for (const item of candidates.filter((item) => item.derivation != null)) {
      const key = item.derivation?.derivationId ?? item;
      const items = records.get(key) ?? new Set<Candidate>();
      items.add(item); records.set(key, items);
    }
    if (row.label) byLabel[row.label]![row.answer.state]!++;
  }
  for (const items of records.values()) {
    if ([...items].every((item) => !item.forcedLowReasons?.includes('derivation_mismatch'))) recomputeMatch++;
    if ([...items].every((item) => item.anchorStatus != null && item.anchorStatus !== 'failed')) allInputsAnchored++;
  }
  return { cells, records: records.size, recomputeMatch, allInputsAnchored, recomputeMatchShare: ratio(recomputeMatch, records.size),
    allInputsAnchoredShare: ratio(allInputsAnchored, records.size), byLabel };
}

// レビュー順・研究順・乱数を消費する順を既存の bootstrap と揃える。
function studyPools(base: ScoredValue[]): string[][] {
  const reviews = [...new Set(base.map((row) => row.reviewId))].sort();
  return reviews.map((review) => [...new Set(base.filter((row) => row.reviewId === review).map((row) => row.studyKey))].sort());
}
function drawFromPools(pools: string[][], random: () => number): string[][] {
  return pools.map(() => {
    const pool = pools[Math.floor(random() * pools.length)]!;
    return pool.map(() => pool[Math.floor(random() * pool.length)]!);
  });
}
export function drawStudies(base: ScoredValue[], random: () => number): string[][] {
  return drawFromPools(studyPools(base), random);
}

type Counts = { reported: number; matched: number; wrong: number; absent: number; answered: number; derivable: number; derivedMatch: number; quoted: number; anchored: number };
const empty = (): Counts => ({ reported: 0, matched: 0, wrong: 0, absent: 0, answered: 0, derivable: 0, derivedMatch: 0, quoted: 0, anchored: 0 });
function studyCounts(inputs: InputRun[]) {
  const counts = new Map<string, Counts>();
  for (const input of inputs) {
    const byStudy = new Map<string, ScoredValue[]>();
    for (const row of input.rows) byStudy.set(row.studyKey, [...(byStudy.get(row.studyKey) ?? []), row]);
    for (const [study, rows] of byStudy) {
      const count = counts.get(study) ?? empty();
      const m = metrics(rows, [], []);
      const reported = rows.filter((row) => row.label === 'reported');
      const absent = rows.filter((row) => row.label === 'not_in_documents');
      const derivable = rows.filter((row) => row.label === 'derivable');
      const quoted = new Set(rows.flatMap((row) => row.answer.candidates.filter((item) => item.quote?.trim())));
      count.reported += reported.length;
      count.matched += sensitivity(rows).perReview.reduce((n, review) => n + review.matched, 0);
      count.wrong += (m.wrongValueRate ?? 0) * reported.length;
      count.absent += absent.length;
      count.answered += (m.answerRateNotInDocuments ?? 0) * absent.length;
      count.derivable += derivable.length;
      count.derivedMatch += (m.derivableMatch ?? 0) * derivable.length;
      count.quoted += quoted.size;
      count.anchored += [...quoted].filter((item) => item.anchorStatus !== null && item.anchorStatus !== 'failed').length;
      counts.set(study, count);
    }
  }
  return counts;
}
function estimate(counts: Map<string, Counts>, groups: string[][]): { estimates: Estimates; omitted: number } {
  const total = empty();
  let primary = 0, used = 0, omitted = 0;
  for (const studies of groups) {
    const review = empty();
    for (const study of studies) {
      const count = counts.get(study)!;
      for (const key of Object.keys(review) as (keyof Counts)[]) review[key] += count[key];
    }
    for (const key of Object.keys(total) as (keyof Counts)[]) total[key] += review[key];
    if (review.reported) { primary += review.matched / review.reported; used++; } else omitted++;
  }
  return { estimates: { primary: ratio(primary, used), micro: ratio(total.matched, total.reported), wrongValueRate: ratio(total.wrong, total.reported),
    answerRateNotInDocuments: ratio(total.answered, total.absent), derivableMatch: ratio(total.derivedMatch, total.derivable),
    anchorSuccessRate: ratio(total.anchored, total.quoted) }, omitted };
}
export function pooled(inputs: InputRun[]): Estimates {
  const base = inputs[0]!.rows;
  const groups = studyPools(base);
  return estimate(studyCounts(inputs), groups).estimates;
}
export interface Interval { point: number | null; lower: number | null; upper: number | null }
export function verdict(d: Record<Metric, Interval>) {
  const primary = d.primary.lower !== null && d.primary.lower > -0.02 + 1e-9;
  const absent = d.answerRateNotInDocuments.point !== null && d.answerRateNotInDocuments.point <= 0.01 + 1e-9;
  const anchor = d.anchorSuccessRate.point !== null && d.anchorSuccessRate.point >= -0.02 - 1e-9;
  return { primary, notInDocuments: absent, anchor, reference: {
    notInDocuments: d.answerRateNotInDocuments.upper !== null && d.answerRateNotInDocuments.upper <= 0.01 + 1e-9,
    anchor: d.anchorSuccessRate.lower !== null && d.anchorSuccessRate.lower >= -0.02 - 1e-9 }, regression: primary && absent && anchor ? 'no' : 'yes' };
}
export function compare(v17: InputRun[], v18: InputRun[], options = BOOTSTRAP) {
  if (!v17.length || !v18.length) throw new Error('両版に 1 回以上の入力が必要です');
  assertSameValues([...v17, ...v18]);
  const seen = new Set<string>();
  for (const [index, side] of [v17, v18].entries()) {
    const expected = index === 0 ? 17 : 18;
    for (const input of side) {
      const dir = path.resolve(benchRoot, input.outputsDir, `runs-${input.label}`);
      if (seen.has(dir)) throw new Error(`入力が重複しています: ${dir}`);
      seen.add(dir);
      if (input.promptVersion !== expected || !input.runs.length || input.runs.some((run) => run.promptVersion !== expected)) {
        throw new Error(`プロンプト版数が混在または指定側と不一致です（必要: ${expected}）`);
      }
    }
    if (side.length < 3) console.warn(`警告: 版数 ${expected} の入力は ${side.length} 回です（推奨 3 回以上）`);
  }
  const points = [pooled(v17), pooled(v18)];
  const counts = [studyCounts(v17), studyCounts(v18)];
  const random = mulberry32(options.seed);
  const pools = studyPools(v17[0]!.rows);
  const samples = Object.fromEntries(keys.map((key) => [key, [] as number[]])) as Record<Metric, number[]>;
  let omittedReviewDraws = 0;
  for (let i = 0; i < options.replicates; i++) {
    const groups = drawFromPools(pools, random);
    const estimates = counts.map((count) => estimate(count, groups));
    omittedReviewDraws += estimates[0]!.omitted;
    for (const key of keys) {
      const a = estimates[0]!.estimates[key], b = estimates[1]!.estimates[key];
      if (a !== null && b !== null) samples[key].push(b - a);
    }
  }
  const differences = Object.fromEntries(keys.map((key) => {
    const a = points[0]![key], b = points[1]![key];
    return [key, { point: a !== null && b !== null ? b - a : null, lower: quantile(samples[key], 0.025), upper: quantile(samples[key], 0.975),
      emptyReplicates: options.replicates - samples[key].length }];
  })) as Record<Metric, Interval & { emptyReplicates: number }>;
  const versions = [v17, v18].map((side, i) => {
    const perRun = side.map((input) => {
      const { strata: _strata, breakdown: _breakdown, ...reproducible } = metrics(input.rows, input.runs, input.ledger);
      return { label: input.label, outputsDir: input.outputsDir, promptVersion: input.promptVersion,
        metrics: reproducible, calculated: calculatedValues(input.rows) };
    });
    return { pooled: points[i]!, perRun, spread: Object.fromEntries([...keys, ...costKeys].map((key) => [key, spread(perRun.map((run) => run.metrics[key]))])) };
  });
  return { versions: { v17: versions[0]!, v18: versions[1]! }, differences, verdict: verdict(differences), bootstrap: { ...options, omittedReviewDraws } };
}
export function reconciliation(inputs: InputRun[]) {
  return inputs.map((input) => ({ label: input.label, outputsDir: input.outputsDir, promptVersion: input.promptVersion,
    reviews: new Set(input.rows.map((row) => row.reviewId)).size, studies: new Set(input.rows.map((row) => row.studyKey)).size,
    values: input.rows.length, valuesByLabel: Object.fromEntries(['reported', 'derivable', 'not_in_documents', 'different_value'].map((label) =>
      [label, input.rows.filter((row) => row.label === label).length])), runs: input.runs.length }));
}
async function jsonLines<T>(file: string): Promise<T[]> {
  return (await readFile(file, 'utf8')).split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line) as T);
}
export async function loadInput(spec: string, model: string): Promise<InputRun> {
  const split = spec.indexOf('@');
  if (split < 1 || split === spec.length - 1) throw new Error('入力は label@outputsDir で指定してください');
  const label = spec.slice(0, split), outputsDir = path.resolve(benchRoot, spec.slice(split + 1));
  const dir = path.join(outputsDir, `runs-${label}`);
  const saved = (await jsonLines<SavedValue>(path.join(outputsDir, `scores-${label}`, 'values.jsonl'))).filter((row) => row.model === model);
  const runs: RunRecord[] = [];
  for (const name of await readdir(dir)) {
    if (!name.endsWith('.json') || name.startsWith('_')) continue;
    const run = JSON.parse(await readFile(path.join(dir, name), 'utf8')) as RunRecord;
    if (run.model === model) runs.push(run);
  }
  if (new Set(runs.map((run) => run.studyKey)).size !== runs.length) throw new Error('研究の run が重複しています');
  const byStudy = new Map(runs.map((run) => [run.studyKey, run]));
  const rows = reconstructRows(saved).map((row) => {
    const run = byStudy.get(row.studyKey);
    if (!run) throw new Error(`採点済み研究の run がありません: ${row.studyKey}`);
    return { ...row, reviewId: run.reviewId, answer: { ...row.answer, candidates: candidatesFor(row, run.items) } };
  });
  const mismatches = rows.filter((row) => {
    const run = byStudy.get(row.studyKey)!;
    // 保存形式に gold が無いため、一意な回答の正誤だけは保存状態を引き継ぐ。
    const gold = row.answer.state === 'match'
      ? row.answer.candidates.find((item) => !item.notReported && item.value?.trim())?.value ?? '' : '';
    return answerState({ ...row, gold }, run).state !== row.answer.state;
  }).length;
  if (mismatches) throw new Error(`保存済み回答状態と run の不一致: ${mismatches} 件`);
  const versions = new Set(runs.map((run) => run.promptVersion));
  if (versions.size !== 1) throw new Error('ラベル内のプロンプト版数が混在または欠落しています');
  let summaryText: string | undefined;
  try { summaryText = await readFile(path.join(outputsDir, `scores-${label}`, 'summary.json'), 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  if (summaryText !== undefined) {
    const summary = JSON.parse(summaryText) as { inputs?: { runLabel?: string; promptVersion?: number } };
    if (summary.inputs?.runLabel !== label || summary.inputs?.promptVersion !== runs[0]!.promptVersion) {
      throw new Error('summary.json の run ラベルまたはプロンプト版数が run と一致しません');
    }
  }
  return { label, outputsDir, promptVersion: runs[0]!.promptVersion, rows, runs,
    ledger: await jsonLines<LedgerEntry>(path.join(dir, '_ledger.jsonl')) };
}
function markdown(result: ReturnType<typeof compare>, counts: ReturnType<typeof reconciliation>) {
  const pct = (n: number | null) => n === null ? '算出不可' : `${(n * 100).toFixed(1)}%`;
  const pp = (n: number | null) => n === null ? '算出不可' : `${(n * 100).toFixed(1)} pp`;
  const lines = ['# 版数比較', '', '## 件数照合', '', '| ラベル | 版数 | レビュー | 研究 | 値 | run |', '| --- | --- | --- | --- | --- | --- |'];
  counts.forEach((c) => lines.push(`| ${c.label} | ${c.promptVersion} | ${c.reviews} | ${c.studies} | ${c.values} | ${c.runs} |`));
  lines.push('', '## 対応差（版数 18 − 17）', '', '| 指標 | 版数 17 | 版数 18 | 差 | 95% 区間 |', '| --- | --- | --- | --- | --- |');
  keys.forEach((key) => { const d = result.differences[key]; lines.push(`| ${key} | ${pct(result.versions.v17.pooled[key])} | ${pct(result.versions.v18.pooled[key])} | ${pp(d.point)} | ${pp(d.lower)} ～ ${pp(d.upper)} |`); });
  for (const [version, side] of Object.entries(result.versions)) {
    lines.push('', `## ${version} の反復`, '', '| ラベル | 指標 | 値 |', '| --- | --- | --- |');
    side.perRun.forEach((run) => keys.forEach((key) => lines.push(`| ${run.label} | ${key} | ${pct(run.metrics[key])} |`)));
    lines.push('', '| 指標 | 最小 | 最大 | 標本 SD |', '| --- | --- | --- | --- |');
    keys.forEach((key) => { const s = side.spread[key]!; lines.push(`| ${key} | ${pct(s.min)} | ${pct(s.max)} | ${pp(s.sd)} |`); });
    lines.push('', '| ラベル | 計算値 | 導出レコード | 再計算一致 | 全入力照合 |', '| --- | --- | --- | --- | --- |');
    side.perRun.forEach((run) => lines.push(`| ${run.label} | ${run.calculated.cells} | ${run.calculated.records} | ${pct(run.calculated.recomputeMatchShare)} | ${pct(run.calculated.allInputsAnchoredShare)} |`));
    lines.push('', '| ラベル | 参照ラベル | 回答状態 | 計算値数 |', '| --- | --- | --- | --- |');
    side.perRun.forEach((run) => Object.entries(run.calculated.byLabel).forEach(([label, states]) => Object.entries(states).forEach(([state, n]) => lines.push(`| ${run.label} | ${label} | ${state} | ${n} |`))));
    lines.push('', '| ラベル | 報告単価 USD/研究 | 定価 USD/研究 | 時間中央値 ms | 時間平均 ms | 失敗 run |', '| --- | --- | --- | --- | --- | --- |');
    side.perRun.forEach((run) => { const m = run.metrics; lines.push(`| ${run.label} | ${m.reportCostPerStudy} | ${m.listCostPerStudy} | ${m.elapsedMsPerRequestMedian} | ${m.elapsedMsPerRequestMean} | ${m.failedRuns} |`); });
    lines.push('', '| 費用・時間の指標 | 最小 | 最大 | 標本 SD |', '| --- | --- | --- | --- |');
    costKeys.forEach((key) => { const s = side.spread[key]!; lines.push(`| ${key} | ${s.min} | ${s.max} | ${s.sd} |`); });
  }
  lines.push('', '## 判定', '', `主指標: ${result.verdict.primary ? '合格' : '不合格'}`,
    `本文に無い値への回答: ${result.verdict.notInDocuments ? '合格' : '不合格'}（区間での参考判定: ${result.verdict.reference.notInDocuments ? '合格' : '不合格'}）`,
    `引用照合: ${result.verdict.anchor ? '合格' : '不合格'}（区間での参考判定: ${result.verdict.reference.anchor ? '合格' : '不合格'}）`,
    `regression: ${result.verdict.regression}`, '', `reported がゼロのレビュー抽出: ${result.bootstrap.omittedReviewDraws}`);
  return lines.join('\n') + '\n';
}
export async function main(args = process.argv.slice(2)) {
  const specs: Record<'v17' | 'v18', string[]> = { v17: [], v18: [] };
  let model = '', out = '';
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i], value = args[i + 1];
    if (!value || value.startsWith('--')) throw new Error('引数の値がありません');
    if (key === '--v17' || key === '--v18') specs[key.slice(2) as 'v17' | 'v18'].push(value);
    else if (key === '--model') model = value;
    else if (key === '--out') out = value;
    else throw new Error(`未対応の引数: ${key}`);
  }
  if (!model || !out || !specs.v17.length || !specs.v18.length) throw new Error('--v17、--v18、--model、--out が必要です');
  const v17 = await Promise.all(specs.v17.map((spec) => loadInput(spec, model)));
  const v18 = await Promise.all(specs.v18.map((spec) => loadInput(spec, model)));
  const counts = reconciliation([...v17, ...v18]);
  console.log('件数照合:', JSON.stringify(counts, null, 2));
  const result = { inputs: { model, counts }, ...compare(v17, v18) };
  const destination = path.resolve(benchRoot, out);
  await mkdir(destination, { recursive: true });
  await writeFile(path.join(destination, 'compare.json'), JSON.stringify(result, null, 2) + '\n');
  await writeFile(path.join(destination, 'compare.md'), markdown(result, counts));
  console.log(`regression: ${result.verdict.regression}`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(); } catch (error) { console.error(error instanceof Error ? error.message : '比較に失敗しました'); process.exitCode = 1; }
}
