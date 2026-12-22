import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { benchRoot } from './config';
import type { RunItem } from './metrics';
import { cellKey, type ReaskRun, type TargetCell } from './reask';

interface Field { field_id: string; entity_level: string }
interface Run extends ReaskRun {
  runId: string; pdfId: string; model: string; promptVersion: number; repeat: number;
  rejected: unknown[]; elapsedMs: number | null; tokensIn: number | null; tokensOut: number | null;
  thoughtsTokens: number | null; cachedTokensIn: number | null; costUsd: number | null;
}

function width(field: Field) {
  if (field.entity_level === 'study') return 1;
  if (field.entity_level === 'arm') return 2;
  throw new Error('study と arm 以外の項目があります');
}

export function splitFields<T extends Field>(fields: readonly T[], limit: number): T[][] {
  if (!Number.isInteger(limit) || limit <= 0) throw new Error('欄数は正の整数で指定してください');
  const chunks: T[][] = [];
  let size = 0;
  for (const field of fields) {
    const n = width(field);
    if (!size || size + n > limit) {
      chunks.push([]);
      size = 0;
    }
    chunks.at(-1)!.push(field);
    size += n;
  }
  return chunks;
}

const usable = (item: RunItem) => item.notReported === true || (typeof item.value === 'string' && item.value.trim() !== '');
const failed = (run: ReaskRun) => run.error !== null || run.formatError !== null;

export function missingCells(fields: readonly Field[], items: readonly RunItem[]): TargetCell[] {
  const valid = items.filter(usable);
  const present = new Set(valid.map(cellKey));
  const arms = [...new Set(valid.map((i) => i.entityKey).filter((key) => /^arm:\d+$/.test(key)))];
  arms.sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));
  if (!arms.length) arms.push('arm:1', 'arm:2');
  return fields.flatMap((f) => (width(f) === 1 ? ['-'] : arms)
    .map((entityKey) => ({ fieldId: f.field_id, entityKey }))).filter((c) => !present.has(cellKey(c)));
}

function totals(runs: readonly Run[]) {
  const sum = (key: 'elapsedMs' | 'tokensIn' | 'tokensOut' | 'thoughtsTokens' | 'cachedTokensIn' | 'costUsd') =>
    runs.some((r) => r[key] == null) ? null : runs.reduce((n, r) => n + r[key]!, 0);
  return { elapsedMs: sum('elapsedMs'), tokensIn: sum('tokensIn'), tokensOut: sum('tokensOut'),
    thoughtsTokens: sum('thoughtsTokens'), cachedTokensIn: sum('cachedTokensIn'), costUsd: sum('costUsd') };
}

function checkRun(first: Run, run: Run) {
  for (const key of ['pdfId', 'model', 'promptVersion', 'repeat', 'runId'] as const) {
    if (first[key] == null || first[key] !== run[key]) throw new Error(key + ' が揃っていません');
  }
}

export function gatherRuns(fields: readonly Field[], runs: readonly Run[]) {
  const first = runs[0];
  if (!first) throw new Error('組がありません');
  fields.forEach(width);
  for (const run of runs) checkRun(first, run);
  const ok = runs.filter((r) => !failed(r));
  return { ...first, ...totals(runs), items: ok.flatMap((r) => r.items), rejected: runs.flatMap((r) => r.rejected),
    parallelElapsedMs: runs.some((r) => r.elapsedMs === null) ? null : Math.max(...runs.map((r) => r.elapsedMs!)),
    failedChunks: runs.length - ok.length, error: ok.length ? null : first.error,
    formatError: ok.length ? null : first.formatError, rawResponse: null };
}

type Gathered = ReturnType<typeof gatherRuns>;
export function fillMissing(fields: readonly Field[], run: Gathered, extra?: Run) {
  const targets = new Set(missingCells(fields, run.items).map(cellKey));
  const replacements = new Map<string, RunItem>();
  let parallelElapsedMs = run.parallelElapsedMs;
  if (extra) {
    checkRun(run, extra);
    parallelElapsedMs = parallelElapsedMs === null || extra.elapsedMs === null ? null : parallelElapsedMs + extra.elapsedMs;
    if (!failed(extra)) for (const item of extra.items) {
      if (usable(item) && targets.has(cellKey(item))) replacements.set(cellKey(item), item);
    }
  }
  const items = replacements.size ? [...run.items.filter((i) => !replacements.has(cellKey(i))), ...replacements.values()] : run.items;
  return { ...run, ...(extra && totals([run, extra])), parallelElapsedMs, items,
    reask: { targets: targets.size, filled: replacements.size, failed: !!extra && failed(extra) } };
}

async function json(file: string) {
  const text = await readFile(file, 'utf8');
  try { return JSON.parse(text); } catch { throw new Error('JSON を解析できません'); }
}
const save = (file: string, data: unknown) => writeFile(file, JSON.stringify(data, null, 1) + '\n', { flag: 'wx' });

async function readRuns(dir: string, optional: boolean) {
  const runs = new Map<string, Run>();
  const names = await readdir(dir).catch((e: NodeJS.ErrnoException) => {
    if (optional && e.code === 'ENOENT') return [];
    throw e;
  });
  for (const name of names.sort()) {
    if (name.startsWith('_') || !name.endsWith('.json')) continue;
    const run: Run = await json(path.join(dir, name));
    if (name !== run.runId + '.json') throw new Error('ファイル名と runId が一致しません');
    runs.set(run.runId, run);
  }
  return runs;
}

export async function main(args: string[], root = benchRoot) {
  const [cmd, schema, out, ...labels] = args;
  if (!schema || !out || args.some((v) => !/^[A-Za-z0-9_-]+$/.test(v)) ||
      !(cmd === 'split' && !labels.length && /^\d+$/.test(out) || cmd === 'gather' && labels.length || cmd === 'fill' && labels.length === 2))
    throw new Error('split / gather / fill の引数が不正です');
  const schemaFile = schema + '.json', dir = path.join(root, 'schema');
  const source: { fields: Field[] } = await json(path.join(dir, schemaFile));
  const { fields } = source;
  if (cmd === 'split') {
    const chunks = splitFields(fields, Number(out));
    const names = chunks.map((_, i) => schema + '-c' + out + '-' + (i + 1) + '.json');
    if ((await readdir(dir)).some((name) => names.includes(name))) throw new Error('出力先が既にあります');
    for (const [i, chunk] of chunks.entries()) {
      await save(path.join(dir, names[i]!), { ...source, fields: chunk });
      console.log(names[i], chunk.length, '項目', chunk.reduce((n, f) => n + width(f), 0), '欄');
    }
    return;
  }
  const outputs = path.join(root, 'outputs'), dest = path.join(outputs, 'runs-' + out);
  const gather = cmd === 'gather', ledger = '_cost-ledger.jsonl';
  const batches: Map<string, Run>[] = [], ledgers: string[] = [];
  for (const [i, label] of labels.entries()) {
    const input = path.join(outputs, 'runs-' + label), optional = !gather && i === 1;
    batches.push(await readRuns(input, optional));
    const text = await readFile(path.join(input, ledger), 'utf8').catch((e: NodeJS.ErrnoException) => {
      if (optional && e.code === 'ENOENT') return '';
      throw e;
    });
    ledgers.push(text && !text.endsWith('\n') ? text + '\n' : text);
  }
  const first = batches[0]!;
  if (!first.size || batches.some((b) => (gather && b.size !== first.size) || [...b.keys()].some((id) => !first.has(id)))) {
    throw new Error('論文が揃っていません');
  }
  const results: (Gathered | ReturnType<typeof fillMissing>)[] = [...first].map(([id, base]) => {
    if (gather) return gatherRuns(fields, batches.map((b) => b.get(id)!));
    const extra = batches[1]!.get(id);
    if (!extra && missingCells(fields, base.items).length) throw new Error('聞き直しの run がありません');
    return fillMissing(fields, base as Gathered, extra);
  });
  if (gather && (await readdir(outputs)).includes('runs-' + out + '-miss')) throw new Error('出力先が既にあります');
  await mkdir(dest);
  if (gather) await mkdir(dest + '-miss');
  for (const run of results) {
    const name = run.runId + '.json';
    await save(path.join(dest, name), { ...run, schemaFile });
    if ('reask' in run) console.log(run.pdfId, '対象', run.reask.targets, '補完', run.reask.filled);
    else {
      const items = missingCells(fields, run.items).map((c) => ({ ...c, value: null, notReported: true }));
      await save(path.join(dest + '-miss', name), { ...run, schemaFile, items, error: null, formatError: null });
      console.log(run.pdfId, '未返却', items.length);
    }
  }
  await writeFile(path.join(dest, ledger), ledgers.join(''), { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
