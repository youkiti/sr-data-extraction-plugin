import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertPapers, loadInput, mulberry32, pooled, quantile, type InputRun, type RawRun } from './compareVersions';
import type { LedgerEntry } from './costGuard';
import { discoverValue, outcomeState, type OutcomeRun } from './outcomeMetrics';
import { matchesValueNumeric } from './metrics';
import type { GoldRow } from './validateGold';

const seed = 20261223, replicates = 2000;
type Values = Record<string, number | null>;
type Estimate = (ids: string[]) => Values;
type Run = RawRun & { servedProvider?: string | null };
interface Group { name: string; model: string; version: number; labels: string[] }
const metrics = ['correct', 'wrong_value', 'omitted', 'said_not_reported', 'run_failed',
  'foundSameArm', 'nr_gave_value'] as const;

// 小数の桁の書き方だけの違いでモデル間に差が出ないよう、数として同じなら正解にする。
export function countOutcome(rows: GoldRow[], run: OutcomeRun) {
  const counts = { correct: 0, wrong_value: 0, omitted: 0, said_not_reported: 0, run_failed: 0,
    foundSameArm: 0, nr_gave_value: 0, reported: 0, nr: 0 };
  for (const row of rows) {
    const state = outcomeState(row, run, matchesValueNumeric);
    if (row.not_reported) {
      counts.nr++;
      if (state === 'nr_gave_value') counts.nr_gave_value++;
    } else {
      counts.reported++;
      if (state === 'correct' || state === 'wrong_value' || state === 'omitted' ||
          state === 'said_not_reported' || state === 'run_failed') counts[state]++;
      if (discoverValue(row, run, matchesValueNumeric).foundSameArm) counts.foundSameArm++;
    }
  }
  return counts;
}

type Counts = ReturnType<typeof countOutcome>;
export function outcomeEstimate(inputs: Map<string, Counts>[]): Estimate {
  // 同じ論文の分母は全反復で共通。
  const papers = new Map<string, Counts>();
  for (const input of inputs) {
    for (const [id, counts] of input) {
      const sum = papers.get(id);
      if (!sum) {
        papers.set(id, { ...counts });
        continue;
      }
      for (const key of metrics) sum[key] += counts[key];
      sum.reported += counts.reported;
      sum.nr += counts.nr;
    }
  }
  return (ids) => {
    const result: Values = {};
    for (const key of metrics) {
      let sum = 0, n = 0, numerator = 0, denominator = 0;
      for (const id of ids) {
        const counts = papers.get(id)!;
        const size = key === 'nr_gave_value' ? counts.nr : counts.reported;
        if (!size) continue;
        sum += counts[key] / size;
        n++;
        numerator += counts[key];
        denominator += size;
      }
      result['paper.' + key] = n ? sum / n : null;
      result['rows.' + key] = denominator ? numerator / denominator : null;
    }
    return result;
  };
}

export function itemEstimate(inputs: InputRun[]): Estimate {
  const maps = inputs.map((input) => new Map(input.papers.map((p) => [p.pdfId, p])));
  return (ids) => {
    const { verbatimRate, ...values } = pooled(inputs.map((input, i) => ({
      ...input, papers: ids.map((id) => maps[i]!.get(id)!),
    })));
    return values;
  };
}

export function paired(ids: string[], base: Estimate, other: Estimate) {
  const random = mulberry32(seed);
  const difference = (sample: string[]) => {
    const a = base(sample), b = other(sample);
    const delta: Values = {};
    for (const key of Object.keys(a)) {
      const x = a[key], y = b[key];
      delta[key] = x == null || y == null ? null : y - x;
    }
    return delta;
  };
  const point = difference(ids);
  const samples = Array.from({ length: replicates }, () =>
    difference(ids.map(() => ids[Math.floor(random() * ids.length)]!)));
  return Object.fromEntries(Object.keys(point).map((key) => {
    const values = samples.map((s) => s[key]).filter((v): v is number => v != null);
    return [key, { point: point[key] ?? null, lower: quantile(values, 0.025), upper: quantile(values, 0.975) }];
  }));
}

type Timing = Pick<Run, 'elapsedMs' | 'error' | 'formatError' | 'servedProvider'>;

export function summary(runs: Timing[],
  ledgers: Pick<LedgerEntry, 'costUsd'>[][]) {
  const entries = ledgers.flat();
  const providers = new Map<string, number>();
  for (const run of runs) {
    const name = run.servedProvider ?? '不明';
    providers.set(name, (providers.get(name) ?? 0) + 1);
  }
  return {
    cost: ledgers.every((rows) => rows.length) ? {
      costUsd: entries.reduce((sum, entry) => sum + (entry.costUsd ?? 0), 0),
      unknown: entries.filter((entry) => entry.costUsd == null).length,
    } : null,
    medianMs: quantile(runs.map((r) => r.elapsedMs), 0.5),
    failed: runs.filter((r) => r.error !== null || r.formatError !== null).length,
    providers: Object.fromEntries(providers),
  };
}

export function parseArgs(args: string[]) {
  const groups: Group[] = [], pairs: string[][] = [];
  let mode = '', out = '';
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i], value = args[i + 1];
    if (!value) throw new Error('引数の値がありません');
    if (flag === '--mode') mode = value;
    else if (flag === '--out') out = value;
    else if (flag === '--pair') pairs.push(value.split(','));
    else if (flag === '--group') {
      const match = /^([^=,]+)=([^@]+)@(\d+):([A-Za-z0-9_-]+(?:,[A-Za-z0-9_-]+)*)$/.exec(value);
      if (!match) throw new Error('群は 名前=モデル@版数:ラベル,ラベル で指定してください');
      const labels = match[4]!.split(',');
      if (new Set(labels).size !== labels.length || groups.some((g) => g.name === match[1])) {
        throw new Error('群名または群内のラベルが重複しています');
      }
      groups.push({ name: match[1]!, model: match[2]!, version: Number(match[3]), labels });
    } else throw new Error('未知の引数です');
  }
  if (!out || !['outcome', 'items'].includes(mode) || groups.length < 2 || !pairs.length ||
      pairs.some((p) => p.length !== 2 || p[0] === p[1] || p.some((name) => !groups.some((g) => g.name === name)))) {
    throw new Error('--mode items|outcome、--group 2 群以上、--pair 基準名,比較名、--out が必要です');
  }
  return { mode, out, groups, pairs };
}

export function validateRuns(runs: Pick<Run, 'pdfId' | 'model' | 'promptVersion'>[],
  ids: string[], group: Group) {
  if (runs.some((r) => r.model !== group.model)) throw new Error('モデルが不一致です');
  if (runs.some((r) => r.promptVersion !== group.version)) throw new Error('プロンプト版数が不一致です');
  assertPapers(runs.map((r) => r.pdfId), ids);
}

async function main() {
  const { mode, out, groups, pairs } = parseArgs(process.argv.slice(2));
  const { benchRoot, TARGETS } = await import('./config');
  const { validateAllGold, goldDirName } = await import('./validateGold');
  const { schemaFileName } = await import('./loadSchema');
  const { readLedger } = await import('./costGuard');
  const gold = await validateAllGold();
  const ids = TARGETS.map((t) => t.pdfId).sort();
  assertPapers([...gold.keys()], ids);
  const estimates = new Map<string, Estimate>();
  const results = [];
  for (const group of groups) {
    const runs: Timing[] = [], ledgers: LedgerEntry[][] = [];
    const items: InputRun[] = [], outcomes: Map<string, Counts>[] = [];
    const repeats = [];
    for (const label of group.labels) {
      const dir = path.join(benchRoot, 'outputs', 'runs-' + label);
      const batch: Run[] = [];
      for (const name of (await readdir(dir)).sort()) {
        if (name.startsWith('_') || !name.endsWith('.json')) continue;
        try { batch.push(JSON.parse(await readFile(path.join(dir, name), 'utf8'))); }
        catch { throw new Error('run JSON を読み込めません'); }
      }
      validateRuns(batch, ids, group);
      const ledger = await readLedger(path.join(dir, '_cost-ledger.jsonl'));
      ledgers.push(ledger);
      for (const { elapsedMs, error, formatError, servedProvider } of batch) {
        runs.push({ elapsedMs, error, formatError, servedProvider });
      }
      let estimate: Estimate;
      if (mode === 'items') {
        const input = await loadInput(label, group.model, group.version, gold, ids, benchRoot, schemaFileName(),
          undefined, async () => ledger);
        items.push(input);
        estimate = itemEstimate([input]);
      } else {
        const input = new Map(batch.map((r) => [r.pdfId, countOutcome(gold.get(r.pdfId)!.rows, r)]));
        outcomes.push(input);
        estimate = outcomeEstimate([input]);
      }
      repeats.push({ label, values: estimate(ids), ...summary(batch, [ledger]) });
    }
    const estimate = mode === 'items' ? itemEstimate(items) : outcomeEstimate(outcomes);
    estimates.set(group.name, estimate);
    results.push({ ...group, repeats, values: estimate(ids), ...summary(runs, ledgers) });
  }
  const differences = pairs.map(([base, other]) => ({ base, other,
    intervals: paired(ids, estimates.get(base!)!, estimates.get(other!)!) }));
  const result = { mode, seed, replicates, gold: goldDirName(), schema: schemaFileName(), groups: results, differences };
  const lines = ['# 条件比較（' + mode + '）', '', '比較群 − 基準群。論文を対にして復元抽出した95%区間（種 ' +
    seed + '、' + replicates + ' 回）。', ''];
  if (mode === 'outcome') lines.push('paper は論文平均、rows は全行の割合。分母がゼロの論文は除外。', '');
  const fmt = (v: number | null) => v === null ? 'なし' : v.toFixed(5);
  for (const g of results) {
    lines.push('## ' + g.name + '（' + g.model + '@' + g.version + '）', '',
      '費用 ' + (g.cost ? g.cost.costUsd + ' USD（不明 ' + g.cost.unknown + ' 件）' : 'なし') +
      '、応答時間中央値 ' + g.medianMs + ' ms、失敗 ' + g.failed + ' 件、提供元 ' + JSON.stringify(g.providers), '',
      '| 指標 | 群 | ' + g.labels.join(' | ') + ' |', '|---|---|' + '---|'.repeat(g.labels.length));
    for (const [key, value] of Object.entries(g.values)) {
      lines.push('| ' + [key, fmt(value), ...g.repeats.map((r) => fmt(r.values[key]!))].join(' | ') + ' |');
    }
    lines.push('');
  }
  for (const d of differences) {
    lines.push('## ' + d.other + ' − ' + d.base, '', '| 指標 | 差 | 下限 | 上限 |', '|---|---|---|---|');
    for (const [key, v] of Object.entries(d.intervals)) {
      lines.push('| ' + [key, fmt(v.point), fmt(v.lower), fmt(v.upper)].join(' | ') + ' |');
    }
    lines.push('');
  }
  const dir = path.resolve(benchRoot, out);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'compare.json'), JSON.stringify(result, null, 2) + '\n');
  await writeFile(path.join(dir, 'compare.md'), lines.join('\n'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
