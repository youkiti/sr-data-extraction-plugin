import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { EXTRACT_DATA_PROMPT_VERSION } from '../../../src/features/extraction/skills/extractData';
import { writeJsonAtomic } from './chunk';
import { readSubset, RUN_LABEL } from './config';
import { readJson, readOptional } from './io';
import { assertRunSources, digest, loadRules, loadTasks, rulesRoot, type RunSource } from './rulesData';
import { assertLocked } from './rulesLock';
import { runKey, scoreRules, type Labels } from './rulesScore';
import type { RunRecord } from './runner';

function markdown(s: ReturnType<typeof scoreRules>['summary']) {
  const lines = ['# 選択規則の評価', '',
    `研究 ${s.studies} 件、反復 ${s.repeats} 回、採点可能 ${s.available} 件、記載なし ${s.notFound} 件、不明 ${s.unknown} 件`, ''];
  function table(title: string, headings: string[], rows: unknown[][]) {
    lines.push('## ' + title, '', headings.join(' | '), headings.map(() => '---').join(' | '));
    for (const row of rows) lines.push(row.map(v => v == null ? '-' :
      typeof v === 'number' ? String(+v.toFixed(5)) : String(v)).join(' | '));
    lines.push('');
  }
  const p = s.primary;
  table('レビュー平均と対応差', ['条件・差', '推定値', '95%下限', '95%上限'],
    Object.entries(p.estimates).map(([k, v]) => [k, v.point, v.lower, v.upper]));
  lines.push(`再抽出 ${p.replicates} 回、除外レビュー延べ ${p.omittedReviewDraws} 件、全件除外 ${p.emptyReplicates} 回`, '');
  const sets = { 全体: s.overall, 規則が必要: s.needsRule, ...s.byKind };
  table('対象別の一致率', ['対象', '条件', 'レビュー平均', '平均一致数', 'セル数', '全セル一致率'],
    Object.entries(sets).flatMap(([name, set]) => s.conditions.map(c => {
      const v = set[c]!;
      return [name, c, v.primary, v.matched, v.total, v.micro];
    })));
  const rounds = { 全体: s.byRepeat.overall, 規則が必要: s.byRepeat.needsRule };
  table('反復ごとの一致率', ['対象', '条件', '反復', 'レビュー平均', '一致数', 'セル数', '全セル一致率'],
    Object.entries(rounds).flatMap(([name, set]) => s.conditions.flatMap(c =>
      set[c]!.map(v => [name, c, v.repeat, v.primary, v.matched, v.total, v.micro]))));
  table('レビュー別', ['レビュー', '条件', '一致率', '平均一致数', 'セル数', '未指定率'],
    s.byReview.flatMap(r => s.conditions.map(c => {
      const v = r.scores[c]!;
      return [r.review, c, v.primary, v.matched, v.total, r.unspecified[c]!.share];
    })));
  table('条件Aからの変化', ['条件', '獲得', '喪失', '反復平均獲得', '反復平均喪失'],
    s.conditions.map(c => {
      const v = s.diagnostics[c]!.changes;
      return [c, v?.gained, v?.lost, v?.pairedGained, v?.pairedLost];
    }));
  table('記載なしのセルと実行品質', ['条件', '数値回答率', 'Aとの差（ポイント）', '引用照合成功率', '失敗実行数'],
    s.conditions.map(c => {
      const v = s.diagnostics[c]!;
      return [c, v.notFound.share, v.notFound.points, v.anchorRate, v.failed];
    }));
  const g = s.gate;
  const status = (v: boolean | null) => v === null ? '未判定' : v ? '通過' : '未通過';
  table('段階判定', ['基準', '測定値', '判定'], [
    ['図の検証率 ≥ 0.90', g.plot.plotRate, status(g.plot.pass)],
    ['時間中央値 ≤ 15分', g.time.minutes, status(g.time.pass)],
    ['C-A > 0 かつ5レビュー以上で改善', `${g.primary.delta ?? '-'}（${g.primary.improved}/${g.primary.reviews}）`, status(g.primary.pass)],
    ['数値回答の増加 ≤ 2ポイント', g.numeric.points, status(g.numeric.pass)],
    ['喪失 ≤ 獲得の半数', `喪失 ${g.loss.lost ?? '-'}、獲得 ${g.loss.gained ?? '-'}`, status(g.loss.pass)],
  ]);
  return lines.join('\n');
}

const { values } = parseArgs({ options: { 'plot-rate': { type: 'string' }, 'median-minutes': { type: 'string' } } });
function metric(raw?: string, max = Infinity) {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!raw.trim() || !Number.isFinite(n) || n < 0 || n > max) throw new Error('判定用の数値が不正です');
  return n;
}
const plotRate = metric(values['plot-rate'], 1), medianMinutes = metric(values['median-minutes']);
const root = rulesRoot();
const conditions = [...new Set(readSubset('BENCH_CONDITIONS', ['A', 'B', 'C'] as const))];
const repeats = Number(process.env.BENCH_RULES_REPEATS ?? 3);
if (!Number.isSafeInteger(repeats) || repeats < 1) throw new Error('反復数が不正です');
await assertLocked(root, 'allocation', ['allocation.json', 'tasks']);
await assertLocked(root, 'texts', ['texts']);
await assertLocked(root, 'gold', ['gold']);
await assertLocked(root, 'rules-final', ['rules.json']);
const rules = await loadRules(root);
if (rules.status !== 'final') throw new Error('確定した規則が必要です');
const tasks = await loadTasks(root, 'score');
const studies = tasks.map(t => t.study);
const rulesHash = digest(rules);
const sources = await readOptional<Record<string, RunSource>>(path.join(root, 'runs', RUN_LABEL, '_sources.json')) ?? {};
const expected: Record<string, Pick<RunSource, 'rulesHash' | 'files' | 'version'>> = {};
const labels = new Map<string, Labels>();
const runs = new Map<string, RunRecord>();
for (const { study: { stem }, hashes } of tasks) {
  labels.set(stem, await readJson<Labels>(path.join(root, 'gold', stem + '.json')));
  for (const c of conditions) for (let r = 1; r <= repeats; r++) {
    const id = runKey(stem, c, r);
    expected[id] = { rulesHash, files: hashes, version: EXTRACT_DATA_PROMPT_VERSION };
    const run = await readOptional<RunRecord>(path.join(root, 'runs', RUN_LABEL, id + '.json'));
    if (run) runs.set(id, run);
  }
}
assertRunSources(sources, expected);
const result = scoreRules({ studies, labels, rules, runs, conditions, repeats, plotRate, medianMinutes });
const out = path.join(root, 'scores', RUN_LABEL);
await writeJsonAtomic(path.join(out, 'summary.json'), result.summary);
await writeFile(path.join(out, 'values.jsonl'), result.values.map(v => JSON.stringify(v) + '\n').join(''));
await writeFile(path.join(out, 'summary.md'), markdown(result.summary));
console.log(out, '研究', studies.length, '実行', runs.size, '採点行', result.values.length);
