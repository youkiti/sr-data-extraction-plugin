import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { EXTRACT_DATA_PROMPT_VERSION } from '../../../src/features/extraction/skills/extractData';
import { benchRoot, goldLockPath } from './config';
import { inputRoot, jsonLines, loadEvaluation, readJson, readOptional, writeJson, type EvaluationSet } from './io';
import { assertLabels, verifyGoldLock, type GoldLock } from './goldLock';
import { loadRecheck } from './recheck';
import { readLedger, type LedgerEntry } from './ledger';
import { harnessCommit, runIdFor, type InputManifest } from './resume';
import { metrics, scoreValues, sensitivity, type ScoredValue } from './score';
import { bootstrap } from './bootstrap';
import { safeError } from './cost';
import type { RunRecord } from './runner';
import { ANALYSIS_MODELS, WRONG_RULES, breakdown, compareInputHashes, compareReproduction, figureAnalysis, footnoteCounts,
  notReturnedAnalysis, pilotAnalysis, reconstructRows, itemIndexMismatches, smokeCounts, wrongValueAnalysis, type SavedValue } from './analyses';

interface Summary {
  models: Record<string, { primary: number | null; micro: number | null; breakdown: Record<string, number> }>;
  bootstrap: ReturnType<typeof bootstrap>;
}
function options(args: string[]) {
  const result: Record<string, string> = { source: 'upstream', out: 'outputs/analyses-20261201', 'main-label': 'a-v1-20261125',
    'sol-label': 'sol-med-v1-20261126', 'smoke-label': 'smoke', pilot: 'outputs/pilot-seed20261126-n10.json' };
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]?.slice(2), value = args[i + 1];
    if (!args[i]?.startsWith('--') || !key || !(key in result) || !value || value.startsWith('--')) throw new Error('引数は --source upstream|scores、--out、--main-label、--sol-label、--smoke-label、--pilot を指定してください');
    result[key] = value;
  }
  if (!['upstream', 'scores'].includes(result.source!)) throw new Error('--source は upstream または scores です');
  for (const key of ['main-label', 'sol-label', 'smoke-label']) if (!/^[A-Za-z0-9_-]+$/.test(result[key]!)) throw new Error('ラベルに未対応の文字があります');
  return result;
}
async function loadRun(dir: string, model: string, studyKey: string): Promise<RunRecord> {
  const run = await readJson<RunRecord>(path.join(dir, `${runIdFor(model, studyKey)}.json`));
  if (run.promptVersion !== EXTRACT_DATA_PROMPT_VERSION) throw new Error('run のプロンプト版数が違います');
  if (run.model !== model || run.studyKey !== studyKey || run.runId !== runIdFor(model, studyKey) || !Array.isArray(run.items) || !['ok', 'format_error', 'request_failed'].includes(run.outcome)) throw new Error('run の形式または識別子が不正です');
  return run;
}
const percent = (value: number | null | undefined) => value == null ? '該当なし' : `${(100 * value).toFixed(1)}%`;
const interval = (value: { point: number | null; lower: number | null; upper: number | null }) => `${percent(value.point)} [${percent(value.lower)}, ${percent(value.upper)}]`;
function markdown(result: {
  reproduction: Record<string, { passed: boolean; itemIndexMismatches: number | null }>;
  analysis1: ReturnType<typeof figureAnalysis> | { status: string };
  analysis2: ReturnType<typeof pilotAnalysis> & { smoke: ReturnType<typeof smokeCounts>[]; mainOnSmoke: ReturnType<typeof smokeCounts>[] };
  analysis3: { models: Record<string, ReturnType<typeof notReturnedAnalysis>>; footnotes: ReturnType<typeof footnoteCounts> | { status: string } };
  analysis4: { models: Record<string, ReturnType<typeof wrongValueAnalysis>>; rules: typeof WRONG_RULES } | { status: string };
}) {
  const lines = ['# 探索的解析（査読対応、2026-12-01）', '', '## 保存済み結果の再現', '', '| モデル | 再現 | 項目番号の不一致 |', '|---|---|---:|'];
  for (const [model, row] of Object.entries(result.reproduction)) lines.push(`| ${model} | ${row.passed ? '一致' : '不一致'} | ${row.itemIndexMismatches ?? '対象外'} |`);
  lines.push('', '## 解析1: 図にだけある値', '', '| 対象 | 本文の数値 | 和または差 | いずれでもない |', '|---|---:|---:|---:|');
  const a1 = result.analysis1;
  if ('status' in a1) lines.push('| 上流データが必要 | | | |');
  else {
    for (const [model, counts] of [['全対象', a1.counts], ...Object.entries(a1.models)] as [string, Record<string, number>][]) lines.push(`| ${model} | ${counts.text} | ${counts.sum_or_difference} | ${counts.neither} |`);
    lines.push('', `本文由来値での和・差ルールの較正: ${a1.calibration.hits}/${a1.calibration.eligible} (${percent(a1.calibration.hitRate)})。文脈標本は JSON に保存。`);
  }
  lines.push('', '## 解析2: pilot 10研究の除外', '', '| モデル | 全138研究 macro [95%区間] | 除外後128研究 macro [95%区間] | 全 micro | 除外後 micro | 除外後 Gemini との差 [95%区間] |', '|---|---|---|---|---|---|');
  for (const [model, row] of Object.entries(result.analysis2.models)) lines.push(`| ${model} | ${interval(row.all138.interval!)} | ${interval(row.withoutPilot128.interval!)} | ${percent(row.all138.micro)} | ${percent(row.withoutPilot128.micro)} | ${row.withoutPilot128.difference ? interval(row.withoutPilot128.difference) : '基準'} |`);
  lines.push('', '| 実行 | モデル | 研究 | 要求項目 | 返却項目 | 要求値 | 返却値 | 応答要素 | 出力トークン |', '|---|---|---|---:|---:|---:|---:|---:|---:|');
  for (const [kind, rows] of [['smoke', result.analysis2.smoke], ['本実行', result.analysis2.mainOnSmoke]] as const) {
    for (const row of rows) lines.push(`| ${kind} | ${row.model} | ${row.studyKey.split('/')[2]!.split('-')[0]} | ${row.requestedItems} | ${row.returnedItems} | ${row.requestedValues} | ${row.returnedValues} | ${row.rawItems} | ${row.tokensOut ?? '該当なし'} |`);
  }
  lines.push('', '## 解析3: 返却されなかった値', '', '| モデル | 要求値数 中央値 [Q1, Q3] | 研究別未返却割合 中央値 | 失敗研究 | 全値返却研究 | 上限90%以上 | 上限失敗試行 | 棄却要素 / 研究 |', '|---|---|---|---:|---:|---:|---:|---:|');
  for (const [model, row] of Object.entries(result.analysis3.models)) lines.push(`| ${model} | ${row.requestedValues.median} [${row.requestedValues.q1}, ${row.requestedValues.q3}] | ${percent(row.notReturnedProportions.median)} | ${row.excludedRuns} | ${row.everyValueReturned} | ${row.nearLimitRuns} | ${row.outputLimitAttempts} | ${row.rejectedElements} / ${row.runsWithRejected} |`);
  lines.push('', '| モデル | 要求値数のビン | 研究数 | 要求値数の範囲 | 未返却の割合（値で合算） | 研究別割合の平均 |', '|---|---|---:|---|---:|---:|');
  for (const [model, row] of Object.entries(result.analysis3.models)) for (const bin of row.bins) {
    lines.push(`| ${model} | ${bin.label} | ${bin.eligibleStudies}/${bin.studies} | ${bin.requestedRange.min}〜${bin.requestedRange.max} | ${percent(bin.pooledProportion)} | ${percent(bin.meanProportion)} |`);
  }
  lines.push('', '| モデル | 出力トークン 最小 | Q1 | 中央値 | Q3 | 最大 | 出力上限 |', '|---|---:|---:|---:|---:|---:|---|');
  for (const [model, row] of Object.entries(result.analysis3.models)) {
    const t = row.outputTokens, limit = row.outputLimits[0];
    lines.push(`| ${model} | ${t.min} | ${t.q1} | ${t.median} | ${t.q3} | ${t.max} | ${limit?.limit ?? 'なし'}（${limit?.source ?? ''}） |`);
  }
  lines.push('', '四分位ビンの割合は成功 run のみを分母に使用（研究数は成功/全体）。');
  const footnotes = result.analysis3.footnotes;
  lines.push('', 'status' in footnotes ? '脚注集計: 上流データが必要。' : `数字を含む脚注: ${footnotes.digitItems}/${footnotes.totalItems} 項目、対応する値 ${footnotes.attachedRows} 件（reported ${footnotes.reportedRows} 件）。`);
  lines.push('', '## 解析4: 4_other の細分類', '', '| モデル | se_as_sd | power_of_ten | rounding | percent_for_count | other | 合計 |', '|---|---:|---:|---:|---:|---:|---:|');
  if ('status' in result.analysis4) lines.push('| 上流データが必要 | | | | | | |');
  else for (const [model, row] of Object.entries(result.analysis4.models)) lines.push(`| ${model} | ${Object.keys(WRONG_RULES).map((rule) => row.counts[rule]).join(' | ')} | ${row.total} |`);
  lines.push('', '判定は次の順で最初に成立するものを採用。a は回答、g は gold、n は同研究・同項目・同群の標本数。dec は小数桁数（末尾のゼロを保持）。', '');
  for (const [rule, text] of Object.entries(WRONG_RULES)) lines.push(`- ${rule}: ${text}`);
  return lines.join('\n') + '\n';
}

try {
  const opts = options(process.argv.slice(2));
  const resolve = (file: string) => path.resolve(benchRoot, file);
  const labels = { main: opts['main-label']!, sol: opts['sol-label']!, smoke: opts['smoke-label']! };
  const out = resolve(opts.out!);
  let set: EvaluationSet | undefined;
  if (opts.source === 'upstream') {
    if (process.env.BENCH_STUDIES !== undefined) throw new Error('探索的解析では BENCH_STUDIES を設定できません');
    const root = await inputRoot();
    const lock = await readOptional<GoldLock>(goldLockPath());
    if (!lock) throw new Error('gold-lock.json がありません');
    set = await loadEvaluation(root);
    assertLabels(set.values);
    set.values = (await loadRecheck(set.values, set.values)).values;
    await verifyGoldLock(root, lock, set.values);
  }
  const rowsByModel = new Map<string, ScoredValue[]>();
  const runsByModel = new Map<string, RunRecord[]>();
  const ledgers = new Map<string, LedgerEntry[]>();
  const summaries = new Map<string, Summary>();
  const savedRows = new Map<string, ScoredValue[]>();
  for (const label of [labels.main, labels.sol]) {
    const dir = resolve(`outputs/runs-${label}`);
    summaries.set(label, await readJson<Summary>(resolve(`outputs/scores-${label}/summary.json`)));
    ledgers.set(label, await readLedger(path.join(dir, '_ledger.jsonl'), true));
    const saved = await jsonLines<SavedValue>(resolve(`outputs/scores-${label}/values.jsonl`));
    if (set) {
      const manifest = await readJson<InputManifest>(path.join(dir, '_inputs.json'));
      const diff = compareInputHashes(set.hashes, manifest.hashes);
      if (diff.missing || diff.extra || diff.different) throw new Error(`入力ハッシュの不一致: ${label}、欠落 ${diff.missing} 件、余分 ${diff.extra} 件、相違 ${diff.different} 件`);
    }
    const models = label === labels.main ? ANALYSIS_MODELS.slice(0, 2) : ANALYSIS_MODELS.slice(2);
    for (const model of models) {
      const rows = reconstructRows(saved.filter((row) => row.model === model));
      savedRows.set(model, rows);
      const keys = [...new Set((set?.values ?? rows).map((row) => row.studyKey))];
      if (keys.length !== 138) throw new Error(`研究数が 138 ではありません: ${model}`);
      const runs: RunRecord[] = [];
      for (const key of keys) runs.push(await loadRun(dir, model, key));
      runsByModel.set(model, runs);
      rowsByModel.set(model, set ? scoreValues(set.values, new Map(runs.map((run) => [run.studyKey, run]))) : rows);
    }
  }
  // 対応のある再抽出の前提として、全モデルの行と順序を一致させる。
  const identity = (rows: ScoredValue[]) => rows.map((row) => `${row.studyKey}\t${row.rowId}\t${row.field}\t${row.label}`);
  const baseIdentity = identity(rowsByModel.get(ANALYSIS_MODELS[0]!)!);
  for (const rows of rowsByModel.values()) if (compareReproduction(identity(rows), baseIdentity).length) throw new Error('モデル間で評価行または順序が一致しません');
  const allBootstrap = bootstrap(ANALYSIS_MODELS, rowsByModel);
  const reproduction = Object.fromEntries(ANALYSIS_MODELS.map((model) => {
    const label = model === 'gpt-6.2-sol' ? labels.sol : labels.main;
    const rows = rowsByModel.get(model)!;
    const summary = summaries.get(label)!;
    const measured = set ? metrics(rows, runsByModel.get(model)!, ledgers.get(label)!) : { ...sensitivity(rows), breakdown: breakdown(rows) };
    const actual = { primary: measured.primary, micro: measured.micro, breakdown: measured.breakdown, bootstrap: allBootstrap.models[model] };
    const expected = { primary: summary.models[model]!.primary, micro: summary.models[model]!.micro, breakdown: summary.models[model]!.breakdown, bootstrap: summary.bootstrap.models[model] };
    const mismatches = compareReproduction(actual, expected);
    const disagreements = set ? null : itemIndexMismatches(savedRows.get(model)!, runsByModel.get(model)!);
    const passed = !mismatches.length && !disagreements;
    console.log(`${model}: 再現${passed ? '一致' : '不一致'}、指標の不一致 ${mismatches.length} 件、項目番号の不一致 ${disagreements ?? '対象外'}`);
    return [model, { passed, actual, expected, mismatches, itemIndexMismatches: disagreements }];
  }));
  const inputs = { mode: opts.source, harnessCommit: await harnessCommit(), promptVersion: EXTRACT_DATA_PROMPT_VERSION,
    labels, pilotFile: resolve(opts.pilot!), scoredAt: new Date().toISOString() };
  if (Object.values(reproduction).some((row) => !row.passed)) {
    await writeJson(path.join(out, 'analyses.json'), { inputs, reproduction });
    const lines = ['# 探索的解析の再現失敗', '', '保存済み結果の再現または項目番号の検証に失敗しました。詳細は analyses.json を確認してください。', '',
      '| モデル | 指標の不一致 | 項目番号の不一致 |', '|---|---:|---:|'];
    for (const [model, row] of Object.entries(reproduction)) lines.push(`| ${model} | ${row.mismatches.length} | ${row.itemIndexMismatches ?? '対象外'} |`);
    await writeFile(path.join(out, 'analyses.md'), lines.join('\n') + '\n', 'utf8');
    throw new Error('保存済み結果の再現または項目番号の検証が失敗しました。analyses.json を確認してください');
  }
  const pilot = await readJson<{ selected: { studyKey: string }[] }>(resolve(opts.pilot!));
  const analysis2 = { ...pilotAnalysis(rowsByModel, pilot.selected.map((row) => row.studyKey)), smoke: [] as ReturnType<typeof smokeCounts>[], mainOnSmoke: [] as ReturnType<typeof smokeCounts>[] };
  const smokeDir = resolve(`outputs/runs-${labels.smoke}`);
  const smokeKeys = new Set<string>();
  const evaluationRows = rowsByModel.get(ANALYSIS_MODELS[0]!)!;
  for (const file of (await readdir(smokeDir)).filter((file) => file.endsWith('.json') && !file.startsWith('_')).sort()) {
    const header = await readJson<RunRecord>(path.join(smokeDir, file));
    const run = await loadRun(smokeDir, header.model, header.studyKey);
    if (!evaluationRows.some((row) => row.studyKey === run.studyKey)) throw new Error('smoke の研究が評価集合にありません');
    smokeKeys.add(run.studyKey);
    analysis2.smoke.push(smokeCounts(evaluationRows, run));
  }
  for (const model of ANALYSIS_MODELS.slice(0, 2)) for (const run of runsByModel.get(model)!) if (smokeKeys.has(run.studyKey)) analysis2.mainOnSmoke.push(smokeCounts(evaluationRows, run));
  const needsUpstream = { status: 'needs_upstream' };
  const result = { inputs, reproduction,
    analysis1: set ? figureAnalysis(set.values, set.documents, rowsByModel) : needsUpstream,
    analysis2,
    analysis3: { models: Object.fromEntries(ANALYSIS_MODELS.map((model) => [model, notReturnedAnalysis(rowsByModel.get(model)!, runsByModel.get(model)!, ledgers.get(model === 'gpt-6.2-sol' ? labels.sol : labels.main)!)])), footnotes: set ? footnoteCounts(set) : needsUpstream },
    analysis4: set ? { models: Object.fromEntries(ANALYSIS_MODELS.map((model) => [model, wrongValueAnalysis(rowsByModel.get(model)!)])), rules: WRONG_RULES } : needsUpstream };
  await mkdir(out, { recursive: true });
  await writeJson(path.join(out, 'analyses.json'), result);
  await writeFile(path.join(out, 'analyses.md'), markdown(result), 'utf8');
  console.log(`探索的解析を保存しました: ${out}`);
} catch (error) { console.error(safeError(error)); process.exitCode = 1; }
