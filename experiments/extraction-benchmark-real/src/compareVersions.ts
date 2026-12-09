import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { LedgerEntry, RecordedCostRun } from './costGuard';
import { assertRunSchema } from './runSchema';
import { computePerRunMetrics, type RunItem, type ScorableRun } from './metrics';
import type { GoldFile } from './validateGold';

const meanKeys = ['accuracy', 'accuracyNumeric'] as const;
const rateKeys = ['notReportedSensitivity', 'notReportedSpecificity', 'majorErrorRate'] as const;
const accuracyKeys = [...meanKeys, ...rateKeys] as const;
const keys = [...accuracyKeys, 'anchorSuccessRate', 'verbatimRate'] as const;
type Metric = typeof keys[number];
type Estimates = Record<Metric, number | null>;
export interface ComparisonItem extends RunItem {
  derivation?: { derivationId?: string } | null;
  forcedLowReasons?: readonly string[];
}
export interface RawRun extends ScorableRun, RecordedCostRun {
  promptVersion?: number;
  schemaFile?: string;
  items: ComparisonItem[];
}
type Recalculate = (run: RecordedCostRun) => { costUsd: number | null; usedRecordedCost: boolean };
export interface InputRun {
  label: string;
  promptVersion: number;
  papers: ReturnType<typeof scorePaper>[];
}
export interface Interval { point: number | null; lower: number | null; upper: number | null }
const bootstrapOptions = { seed: 20261209, replicates: 2000 };
const ratio = (n: number, d: number): number | null => d ? n / d : null;
function average(values: (number | null)[]) {
  const present = values.filter((value): value is number => value !== null);
  return { mean: ratio(present.reduce((a, b) => a + b, 0), present.length), omitted: values.length - present.length };
}
export function spread(values: (number | null)[]) {
  const present = values.filter((value): value is number => value !== null);
  const mean = average(present).mean;
  return { min: present.length ? Math.min(...present) : null, max: present.length ? Math.max(...present) : null,
    sd: present.length > 1 ? Math.sqrt(present.reduce((sum, value) => sum + (value - mean!) ** 2, 0) / (present.length - 1)) : null,
    omitted: values.length - present.length };
}

export function mulberry32(seed: number): () => number {
  return () => {
    let t = seed += 0x6d2b79f5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
export function quantile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index);
  return sorted[lower]! + (sorted[Math.ceil(index)]! - sorted[lower]!) * (index - lower);
}

export function calculatedValues(items: ComparisonItem[]) {
  const records = new Map<string | ComparisonItem, Set<ComparisonItem>>();
  const cells = new Set<string>();
  for (const item of items) {
    if (item.derivation == null) continue;
    cells.add(JSON.stringify([item.fieldId, item.entityKey]));
    const key = item.derivation.derivationId ?? item;
    const group = records.get(key) ?? new Set<ComparisonItem>();
    group.add(item); records.set(key, group);
  }
  let recomputeMatch = 0, allInputsAnchored = 0;
  for (const group of records.values()) {
    if ([...group].every((item) => !item.forcedLowReasons?.includes('derivation_mismatch'))) recomputeMatch++;
    if ([...group].every((item) => item.anchor !== null && item.anchor.status !== 'failed')) allInputsAnchored++;
  }
  return { cells: cells.size, records: records.size, recomputeMatch, allInputsAnchored,
    recomputeMatchShare: ratio(recomputeMatch, records.size), allInputsAnchoredShare: ratio(allInputsAnchored, records.size) };
}
export function quoteCounts(items: ComparisonItem[]) {
  const quoted = items.filter((item) => item.quote !== null);
  return { quoted: quoted.length,
    anchored: quoted.filter((item) => item.anchor !== null && item.anchor.status !== 'failed').length,
    verbatim: quoted.filter((item) => item.anchor?.status === 'exact' || item.anchor?.status === 'normalized').length };
}
function rateCount(value: number | null, denominator: number) {
  if (value === null) return { numerator: 0, denominator: 0 };
  const scaled = value * denominator;
  const numerator = Math.round(scaled);
  if (!Number.isFinite(scaled) || Math.abs(scaled - numerator) > 0.01) {
    throw new Error('率と gold の分母から整数の分子を復元できません');
  }
  return { numerator, denominator };
}
function scorePaper(run: RawRun, gold: GoldFile, recalculate: Recalculate, ledger: readonly LedgerEntry[]) {
  const cost = recalculate(run);
  const metrics = computePerRunMetrics({ ...run, costUsd: cost.costUsd }, gold);
  const notReported = gold.rows.filter((row) => row.not_reported).length;
  const reported = gold.rows.length - notReported;
  const denominators = { notReportedSensitivity: notReported, notReportedSpecificity: reported, majorErrorRate: reported };
  const previousAttempts = ledger.filter((entry) => entry.runId === run.runId)
    .sort((a, b) => Date.parse(a.attemptAt) - Date.parse(b.attemptAt)).slice(0, -1);
  const previousCostUsd = previousAttempts.reduce((sum, entry) => sum + (entry.costUsd ?? 0), 0);
  // エラー本文や回答・gold の値を集計結果へ持ち出さない。
  return { pdfId: run.pdfId, promptVersion: run.promptVersion, overall: metrics.overall, failed: metrics.failed,
    denominators, previousAttempts: previousAttempts.length, previousCostUsd,
    unknownPreviousCosts: previousAttempts.filter((entry) => entry.costUsd === null).length,
    costUsd: cost.costUsd === null ? null : cost.costUsd + previousCostUsd, usedRecordedCost: cost.usedRecordedCost, elapsedMs: metrics.elapsedMs,
    quotes: quoteCounts(run.items), calculated: calculatedValues(run.items) };
}
export function assertLabels(v17: string[], v18: string[]) {
  if (!v17.length || !v18.length) throw new Error('両版に 1 回以上の入力が必要です');
  const seen = new Set<string>();
  for (const label of [...v17, ...v18]) {
    if (!/^[A-Za-z0-9_-]+$/.test(label)) throw new Error('ラベルは英数字・_・- で指定してください');
    if (seen.has(label)) throw new Error(`ラベルが重複しています: ${label}`);
    seen.add(label);
  }
}
export function assertPapers(pdfIds: string[], expectedPdfIds: readonly string[]) {
  const actual = new Set(pdfIds), expected = new Set(expectedPdfIds);
  if (!expected.size || actual.size !== pdfIds.length || actual.size !== expected.size ||
      [...actual].some((id) => !expected.has(id))) throw new Error('論文の不足・重複・余分があります');
}
export function prepareInput(label: string, runs: RawRun[], promptVersion: number,
  gold: ReadonlyMap<string, GoldFile>, expectedPdfIds: readonly string[], schemaFile: string,
  recalculate: Recalculate, ledger: readonly LedgerEntry[] = []): InputRun {
  assertPapers(runs.map((run) => run.pdfId), expectedPdfIds);
  if (runs.some((run) => run.promptVersion !== promptVersion)) throw new Error(`プロンプト版数が不一致です（必要: ${promptVersion}）`);
  assertRunSchema(schemaFile, runs.map((run, index) => ({ name: `run-${index}.json`, schemaFile: run.schemaFile })));
  const papers = runs.map((run) => {
    const goldFile = gold.get(run.pdfId);
    if (!goldFile) throw new Error(`gold が見つかりません: pdfId=${run.pdfId}`);
    return scorePaper(run, goldFile, recalculate, ledger);
  });
  return { label, promptVersion, papers };
}
export async function loadInput(label: string, model: string, promptVersion: number,
  gold: ReadonlyMap<string, GoldFile>, expectedPdfIds: readonly string[], root: string, schemaFile: string,
  recalculate?: Recalculate,
  readCosts: (file: string) => Promise<LedgerEntry[]> = async (file) => (await import('./costGuard')).readLedger(file)): Promise<InputRun> {
  if (!/^[A-Za-z0-9_-]+$/.test(label)) throw new Error('ラベルは英数字・_・- で指定してください');
  const dir = path.join(root, 'outputs', `runs-${label}`);
  const runs: RawRun[] = [];
  for (const name of (await readdir(dir)).sort()) {
    if (!name.endsWith('.json') || name.startsWith('_')) continue;
    let run: RawRun;
    try { run = JSON.parse(await readFile(path.join(dir, name), 'utf8')) as RawRun; }
    catch { throw new Error('run JSON の読み込みに失敗しました'); }
    if (run.model === model) runs.push(run);
  }
  const calculate = recalculate ?? (await import('./costGuard')).recalculateRunCost;
  const ledger = await readCosts(path.join(dir, '_cost-ledger.jsonl'));
  return prepareInput(label, runs, promptVersion, gold, expectedPdfIds, schemaFile, calculate, ledger);
}
function paperMeans(inputs: InputRun[]) {
  const ids = inputs[0]!.papers.map((paper) => paper.pdfId).sort();
  return ids.map((pdfId) => {
    const papers = inputs.map((input) => input.papers.find((paper) => paper.pdfId === pdfId)!);
    const means = Object.fromEntries(accuracyKeys.map((key) => [key, average(papers.map((paper) => paper.overall[key]))])) as
      Record<typeof accuracyKeys[number], ReturnType<typeof average>>;
    const counts = Object.fromEntries(rateKeys.map((key) => {
      const values = papers.map((paper) => rateCount(paper.overall[key], paper.denominators[key]));
      return [key, { numerator: values.reduce((sum, value) => sum + value.numerator, 0),
        denominator: values.reduce((sum, value) => sum + value.denominator, 0) }];
    })) as Record<typeof rateKeys[number], ReturnType<typeof rateCount>>;
    return { pdfId, means, counts, quotes: {
      quoted: papers.reduce((sum, paper) => sum + paper.quotes.quoted, 0),
      anchored: papers.reduce((sum, paper) => sum + paper.quotes.anchored, 0),
      verbatim: papers.reduce((sum, paper) => sum + paper.quotes.verbatim, 0) } };
  });
}
function estimate(papers: ReturnType<typeof paperMeans>): Estimates {
  const quoted = papers.reduce((sum, paper) => sum + paper.quotes.quoted, 0);
  return { ...Object.fromEntries(meanKeys.map((key) => [key, average(papers.map((paper) => paper.means[key].mean)).mean])) as
      Record<typeof meanKeys[number], number | null>,
    ...Object.fromEntries(rateKeys.map((key) => [key, ratio(
      papers.reduce((sum, paper) => sum + paper.counts[key].numerator, 0),
      papers.reduce((sum, paper) => sum + paper.counts[key].denominator, 0))])) as Record<typeof rateKeys[number], number | null>,
    anchorSuccessRate: ratio(papers.reduce((sum, paper) => sum + paper.quotes.anchored, 0), quoted),
    verbatimRate: ratio(papers.reduce((sum, paper) => sum + paper.quotes.verbatim, 0), quoted) };
}
export function pooled(inputs: InputRun[]) { return estimate(paperMeans(inputs)); }
export function calculatedTotals(values: ReturnType<typeof calculatedValues>[]) {
  const total = { cells: 0, records: 0, recomputeMatch: 0, allInputsAnchored: 0 };
  for (const value of values) {
    for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += value[key];
  }
  return { ...total, recomputeMatchShare: ratio(total.recomputeMatch, total.records),
    allInputsAnchoredShare: ratio(total.allInputsAnchored, total.records) };
}
function versionSummary(inputs: InputRun[]) {
  const perPdf = paperMeans(inputs);
  const papers = inputs.flatMap((input) => input.papers);
  const perRun = inputs.map((input) => ({ label: input.label, promptVersion: input.promptVersion,
    metrics: pooled([input]), failedRuns: input.papers.filter((paper) => paper.failed).length,
    calculated: calculatedTotals(input.papers.map((paper) => paper.calculated)), papers: input.papers }));
  return { pooled: estimate(perPdf), perPdf, perRun,
    omitted: Object.fromEntries(accuracyKeys.map((key) => [key, {
      runValues: perPdf.reduce((sum, paper) => sum + paper.means[key].omitted, 0),
      papers: perPdf.filter((paper) => paper.means[key].mean === null).length }])),
    spread: Object.fromEntries(keys.map((key) => [key, spread(perRun.map((run) => run.metrics[key]))])) as Record<Metric, ReturnType<typeof spread>>,
    calculated: calculatedTotals(papers.map((paper) => paper.calculated)),
    failedRuns: papers.filter((paper) => paper.failed).length,
    costs: { meanCostUsd: average(papers.map((paper) => paper.costUsd)).mean,
      omittedCosts: papers.filter((paper) => paper.costUsd === null).length,
      runsWithPreviousAttempts: papers.filter((paper) => paper.previousAttempts > 0).length,
      previousCostUsd: papers.reduce((sum, paper) => sum + paper.previousCostUsd, 0),
      unknownPreviousCosts: papers.reduce((sum, paper) => sum + paper.unknownPreviousCosts, 0),
      recordedCostRuns: papers.filter((paper) => paper.usedRecordedCost).length,
      meanElapsedMs: average(papers.map((paper) => paper.elapsedMs)).mean,
      medianElapsedMs: quantile(papers.map((paper) => paper.elapsedMs), 0.5) } };
}
export function verdict(interval: Interval) {
  return { criterion3: interval.point !== null && interval.point >= -0.02 - 1e-9 ? 'pass' : 'fail',
    reference: interval.lower !== null && interval.lower >= -0.02 - 1e-9 ? 'pass' : 'fail' };
}
export function compare(v17: InputRun[], v18: InputRun[], expectedPdfIds: readonly string[], options = bootstrapOptions) {
  assertLabels(v17.map((input) => input.label), v18.map((input) => input.label));
  if (!Number.isInteger(options.replicates) || options.replicates < 1) throw new Error('再抽出回数は正の整数が必要です');
  for (const [index, side] of [v17, v18].entries()) {
    const expected = index === 0 ? 17 : 18;
    for (const input of side) {
      assertPapers(input.papers.map((paper) => paper.pdfId), expectedPdfIds);
      if (input.promptVersion !== expected || input.papers.some((paper) => paper.promptVersion !== expected)) {
        throw new Error(`プロンプト版数が不一致です（必要: ${expected}）`);
      }
    }
    if (side.length !== 3) console.warn(`警告: 版数 ${expected} の入力は ${side.length} 回です（推奨 3 回）`);
  }
  const versions = { v17: versionSummary(v17), v18: versionSummary(v18) };
  const a = versions.v17.perPdf, b = versions.v18.perPdf;
  const samples = Object.fromEntries(keys.map((key) => [key, [] as number[]])) as Record<Metric, number[]>;
  const random = mulberry32(options.seed);
  for (let i = 0; i < options.replicates; i++) {
    const indices = a.map(() => Math.floor(random() * a.length));
    const old = estimate(indices.map((index) => a[index]!)), current = estimate(indices.map((index) => b[index]!));
    for (const key of keys) {
      if (old[key] !== null && current[key] !== null) samples[key].push(current[key]! - old[key]!);
    }
  }
  const differences = Object.fromEntries(keys.map((key) => {
    const old = versions.v17.pooled[key], current = versions.v18.pooled[key];
    return [key, { point: old !== null && current !== null ? current - old : null,
      lower: quantile(samples[key], 0.025), upper: quantile(samples[key], 0.975),
      emptyReplicates: options.replicates - samples[key].length }];
  })) as Record<Metric, Interval & { emptyReplicates: number }>;
  const costRatios = Object.fromEntries((['meanCostUsd', 'meanElapsedMs', 'medianElapsedMs'] as const).map((key) => {
    const old = versions.v17.costs[key], current = versions.v18.costs[key];
    return [key, old !== null && current !== null ? ratio(current, old) : null];
  }));
  const aggregation = Object.fromEntries(keys.map((key) => [key,
    meanKeys.some((meanKey) => meanKey === key) ? '論文ごとの反復平均の論文平均' : '全反復の分子の和 ÷ 分母の和']));
  return { aggregation, versions, differences, costRatios, verdict: verdict(differences.anchorSuccessRate), bootstrap: { ...options } };
}

export function markdown(result: ReturnType<typeof compare>) {
  const number = (value: number | null) => value === null ? '算出不可' : String(value);
  const pct = (value: number | null) => value === null ? '算出不可' : `${(value * 100).toFixed(2)}%`;
  const pp = (value: number | null) => value === null ? '算出不可' : `${(value * 100).toFixed(2)} pp`;
  const lines = ['# 版数比較（評価 B）', '', '差は版数 18 − 17。論文の復元抽出による参考の 95% 区間。',
    `再抽出: ${result.bootstrap.replicates} 回、種: ${result.bootstrap.seed}、type 7。`, '',
    '| 指標 | 集計方法 | 版数 17 | 版数 18 | 差 | 95% 区間 | 算出不可の再抽出 |', '| --- | --- | --- | --- | --- | --- | --- |'];
  for (const key of keys) {
    const d = result.differences[key];
    lines.push(`| ${key} | ${result.aggregation[key]} | ${pct(result.versions.v17.pooled[key])} | ${pct(result.versions.v18.pooled[key])} | ${pp(d.point)} | ${pp(d.lower)} ～ ${pp(d.upper)} | ${d.emptyReplicates} |`);
  }
  for (const [version, side] of Object.entries(result.versions)) {
    lines.push('', `## ${version} の反復`, '', '| ラベル | 正確度 | 照合成功率 | 失敗 run |', '| --- | --- | --- | --- |');
    for (const run of side.perRun) lines.push(`| ${run.label} | ${pct(run.metrics.accuracy)} | ${pct(run.metrics.anchorSuccessRate)} | ${run.failedRuns} |`);
    lines.push('', '| 指標 | 最小 | 最大 | 標本 SD |', '| --- | --- | --- | --- |');
    for (const key of keys) { const s = side.spread[key]; lines.push(`| ${key} | ${pct(s.min)} | ${pct(s.max)} | ${pp(s.sd)} |`); }
    lines.push('', '| 指標 | 除外した run 値 | 除外した論文 |', '| --- | --- | --- |');
    for (const [key, omitted] of Object.entries(side.omitted)) lines.push(`| ${key} | ${omitted.runValues} | ${omitted.papers} |`);
    lines.push('', '| ラベル | 計算値の欄 | 計算記録 | 再計算一致 | 再計算一致率 | 全入力照合 | 全入力照合率 |', '| --- | --- | --- | --- | --- | --- | --- |');
    const row = (label: string, c: ReturnType<typeof calculatedValues>) =>
      lines.push(`| ${label} | ${c.cells} | ${c.records} | ${c.recomputeMatch} | ${pct(c.recomputeMatchShare)} | ${c.allInputsAnchored} | ${pct(c.allInputsAnchoredShare)} |`);
    for (const run of side.perRun) row(run.label, run.calculated);
    row('合計', side.calculated);
    lines.push('', `失敗 run: ${side.failedRuns}`, '', '費用は USD/論文、時間は最後の run の ms。費用には台帳の最後を除く同じ runId の試行を加算する。過去の null 費用は 0 として unknownPreviousCosts に数え、最後の run の費用が null なら平均から除く。runsWithPreviousAttempts は加算対象の run 数、previousCostUsd は加算額の合計。', '', '| 費用・時間 | 値 |', '| --- | --- |');
    for (const [key, value] of Object.entries(side.costs)) lines.push(`| ${key} | ${number(value)} |`);
  }
  lines.push('', '## 費用・時間の比（版数 18 ÷ 17）', '', '| 指標 | 比 |', '| --- | --- |');
  for (const [key, value] of Object.entries(result.costRatios)) lines.push(`| ${key} | ${number(value)} |`);
  lines.push('', '## 判定', '', `criterion3: ${result.verdict.criterion3}`,
    `区間下限での参考判定: ${result.verdict.reference}`, '', '基準 3 は照合成功率の差の点推定が −0.02 以上なら合格。正確度は判定に使わない。');
  return lines.join('\n') + '\n';
}
export function parseArgs(args: string[]) {
  const specs: Record<'v17' | 'v18', string[]> = { v17: [], v18: [] };
  let model = '', out = '';
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i], value = args[i + 1];
    if (!value || value.startsWith('--')) throw new Error('引数の値がありません');
    if (key === '--v17' || key === '--v18') specs[key.slice(2) as 'v17' | 'v18'].push(value);
    else if (key === '--model') model = value;
    else if (key === '--out') out = value;
    else throw new Error('未対応の引数です');
  }
  if (!model || !out) throw new Error('--v17、--v18、--model、--out が必要です');
  assertLabels(specs.v17, specs.v18);
  return { specs, model, out };
}
export async function main(args = process.argv.slice(2)) {
  const { specs, model, out } = parseArgs(args);
  // 合成データで集計関数を使うときは非公開のローカル設定を読まない。
  const { benchRoot, TARGETS } = await import('./config');
  const { validateAllGold } = await import('./validateGold');
  const { schemaFileName } = await import('./loadSchema');
  const schemaFile = schemaFileName();
  const gold = await validateAllGold();
  const ids = TARGETS.map((target) => target.pdfId);
  const v17 = await Promise.all(specs.v17.map((label) => loadInput(label, model, 17, gold, ids, benchRoot, schemaFile)));
  const v18 = await Promise.all(specs.v18.map((label) => loadInput(label, model, 18, gold, ids, benchRoot, schemaFile)));
  const result = { inputs: { model, schemaFile, ...specs }, ...compare(v17, v18, ids) };
  const destination = path.resolve(benchRoot, out);
  await mkdir(destination, { recursive: true });
  await writeFile(path.join(destination, 'compare.json'), JSON.stringify(result, null, 2) + '\n');
  await writeFile(path.join(destination, 'compare.md'), markdown(result));
  console.log(`正確度: ${result.versions.v17.pooled.accuracy} → ${result.versions.v18.pooled.accuracy}、照合成功率: ${result.versions.v17.pooled.anchorSuccessRate} → ${result.versions.v18.pooled.anchorSuccessRate}`);
  console.log(`criterion3: ${result.verdict.criterion3}`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(); } catch (error) { console.error(`比較に失敗しました: ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; }
}
