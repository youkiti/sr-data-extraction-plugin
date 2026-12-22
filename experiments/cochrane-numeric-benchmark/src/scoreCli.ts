import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { EXTRACT_DATA_PROMPT_VERSION } from '../../../src/features/extraction/skills/extractData';
import { goldLockPath, policyDir, policyLabel, runsDir, scoresDir, selectedModels, selectedTiers } from './config';
import { evaluationCounts, inputRoot, loadEvaluation, printCounts, readOptional, writeJson } from './io';
import { assertLabels, verifyGoldLock, type GoldLock } from './goldLock';
import { readLedger, assertRunFilesLedger } from './ledger';
import { loadRecheck } from './recheck';
import { harnessCommit, inputManifest, runIdFor } from './resume';
import { scoreStage, scoringInputs, scoreValues, metrics, type ScoredValue } from './score';
import { applyPolicy, checkPolicyKeys, selectionMetrics, type Rule } from './policy';
import { bootstrap } from './bootstrap';
import { safeError } from './cost';
import type { RunRecord } from './runner';

try {
  const stage = scoreStage();
  const commit = await harnessCommit();
  console.log(`harness commit: ${commit}, prompt version: ${EXTRACT_DATA_PROMPT_VERSION}`);
  const root = await inputRoot();
  const lock = await readOptional<GoldLock>(goldLockPath());
  if (!lock) throw new Error('gold-lock.json がありません。lock-gold を先に実行してください');
  const set = await loadEvaluation(root);
  printCounts(set);
  assertLabels(set.values);
  const allValues = process.env.BENCH_STUDIES ? (await loadEvaluation(root, { ignoreStudySubset: true })).values : set.values;
  set.values = (await loadRecheck(set.values, allValues)).values;
  await verifyGoldLock(root, lock, set.values);
  await inputManifest(set, true, root, true);
  // 評価計画 §15: 全件で流した run を、入力の検査の後で研究の部分集合に絞って採点する。結果は別のフォルダに保存する。
  const subsetFile = process.env.BENCH_SCORE_SUBSET?.trim();
  const subsetName = process.env.BENCH_SCORE_SUBSET_NAME?.trim();
  if (subsetFile && !(subsetName && /^[A-Za-z0-9_-]+$/.test(subsetName))) throw new Error('BENCH_SCORE_SUBSET_NAME を英数字・_・- で指定してください');
  if (subsetFile) {
    const keys = new Set((await readFile(subsetFile, 'utf8')).split(',').map((key) => key.trim()).filter(Boolean));
    const unknown = [...keys].filter((key) => !set.studies.some((study) => study.studyKey === key));
    if (unknown.length) throw new Error(`BENCH_SCORE_SUBSET に評価集合に無い研究が ${unknown.length} 件あります`);
    set.studies = set.studies.filter((study) => keys.has(study.studyKey));
    set.values = set.values.filter((value) => keys.has(value.studyKey));
    console.log(`subset ${subsetName}: studies ${set.studies.length}, values ${set.values.length}`);
  }
  const baseDir = subsetFile ? `${scoresDir()}-sub-${subsetName}` : scoresDir();
  const policy = process.env.BENCH_SCORE_POLICY === undefined ? null : policyLabel('BENCH_SCORE_POLICY');
  const outDir = (stage ? `${baseDir}-${stage}` : baseDir) + (policy ? `-policy-${policy}` : '');
  const rules = new Map<string, Record<string, Rule>>();
  if (policy) for (const reviewId of new Set(set.studies.map((study) => study.reviewId))) {
    const saved = await readOptional<{ version: number; reviewId: string; rules: Record<string, Rule> }>(
      path.join(policyDir(policy), `${reviewId}.json`));
    if (!saved || saved.version !== 1 || saved.reviewId !== reviewId || !saved.rules) {
      throw new Error(`${reviewId} の規則ファイルがないか、形式が不正です`);
    }
    checkPolicyKeys(reviewId, set.studies, saved.rules);
    rules.set(reviewId, saved.rules);
  }
  const studies = new Map(set.studies.map((study) => [study.studyKey, study]));
  const models = selectedModels();
  const ledger = await readLedger(path.join(runsDir(), '_ledger.jsonl'), true);
  await assertRunFilesLedger(runsDir(), ledger);
  const allRuns = new Map<string, RunRecord[]>();
  let missing = 0;
  for (const model of models) {
    const runs: RunRecord[] = [];
    for (const study of set.studies) {
      const run = await readOptional<RunRecord>(path.join(runsDir(), `${runIdFor(model.id, study.studyKey)}.json`));
      if (!run) { missing++; continue; }
      if (run.promptVersion !== EXTRACT_DATA_PROMPT_VERSION) throw new Error('run のプロンプト版数が違います');
      if (!['ok', 'format_error', 'request_failed'].includes(run.outcome) || !Array.isArray(run.items)) throw new Error('run の形式が不正です');
      runs.push(run);
    }
    allRuns.set(model.id, runs);
  }
  if (missing) throw new Error(`未実行の run が ${missing} 件あります。全 run が揃うまで採点できません`);
  const rowsByModel = new Map<string, ScoredValue[]>();
  const summaries: Record<string, unknown> = {};
  const output = [];
  for (const model of models) {
    const { runs: original, ledger: attempts } = scoringInputs(allRuns.get(model.id)!, ledger, stage);
    const selections = new Map<string, ReturnType<typeof applyPolicy>['statuses']>();
    const runs = !policy ? original : original.map((run) => {
      const study = studies.get(run.studyKey)!;
      const result = applyPolicy(run, study, rules.get(study.reviewId)!);
      selections.set(run.studyKey, result.statuses);
      return result.run;
    });
    const rows = scoreValues(set.values, new Map(runs.map((run) => [run.studyKey, run])));
    rowsByModel.set(model.id, rows);
    const statuses = policy ? rows.map((row) => selections.get(row.studyKey)!.get(`o${row.itemIndex}:${row.field}`)!) : null;
    const summary = metrics(rows, runs, attempts);
    summaries[model.id] = statuses ? { ...summary,
      selection: selectionMetrics(rows, new Map(original.map((run) => [run.studyKey, run])), statuses) } : summary;
    output.push(...rows.map((row, i) => ({ model: model.id, studyKey: row.studyKey, rowId: row.rowId, field: row.field,
      label: row.label, upstreamLabel: row.upstreamLabel, needsRecheck: row.needsRecheck, relabelled: row.relabelled,
      state: row.answer.state, errorCategory: row.errorCategory, ...(statuses ? { selection: statuses[i] } : {}) })));
  }
  await mkdir(outDir, { recursive: true });
  const excluded = Object.fromEntries(['no_pdf', 'no_text_layer', 'no_gold'].map((reason) =>
    [reason, set.excluded.filter((study) => study.reason === reason).length]));
  await writeJson(path.join(outDir, 'summary.json'), { inputs: {
    ...(stage ? { stage } : {}),
    ...(policy ? { policy } : {}),
    scoredAt: new Date().toISOString(), harnessCommit: commit, promptVersion: EXTRACT_DATA_PROMPT_VERSION,
    runLabel: path.basename(runsDir()).slice('runs-'.length), models: models.map((model) => model.id),
    tiers: selectedTiers(), subset: subsetFile ? subsetName : null, goldLock: lock, counts: evaluationCounts(set), excluded, emptyGold: set.emptyGold,
    // 部分集合で採点したとき、除外数と空 gold 数は絞る前の全件の値（研究数・値数・採点は部分集合）。
    excludedScope: subsetFile ? 'full_set' : 'selected',
  }, models: summaries,
    bootstrap: bootstrap(models.map((model) => model.id), rowsByModel),
    excluded });
  await writeFile(path.join(outDir, 'values.jsonl'), output.map((row) => JSON.stringify(row) + '\n').join(''), 'utf8');
  console.log('採点結果を保存しました');
} catch (error) { console.error(safeError(error)); process.exitCode = 1; }
