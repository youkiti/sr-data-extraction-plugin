import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { writeJsonAtomic } from './chunk';
import { TIERS, type Tier } from './config';
import type { ReviewContext } from './evaluationSet';
import { readJson } from './io';
import { rulesRoot, type RuleTask } from './rulesData';
import { allocate, buildTask, type Candidate, type PlotFile, type Allocation } from './rulesSelect';

interface Input {
  reviews: string[]; replacements: string[]; reservedTrials: string[];
  candidates: Candidate[]; licenses: Record<string, Tier>;
}
const seed = 20261224;
const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  candidates: { type: 'string' }, plots: { type: 'string' }, contexts: { type: 'string' }, dry: { type: 'boolean' },
} });
const [mode] = positionals;
if (!values.candidates || !values.plots || positionals.length !== 1 || (mode !== 'allocate' && mode !== 'tasks'))
  throw new Error('操作名と候補・解析の入力を指定してください');
const root = rulesRoot();
const file = path.join(root, 'allocation.json');
const input = await readJson<Input>(values.candidates);
const plots = new Map<string, PlotFile>();
for (const review of new Set([...input.reviews, ...input.replacements])) {
  if (!/^[\w-]+$/.test(review)) throw new Error('レビューIDが不正です');
  const plot = await readJson<PlotFile>(path.join(values.plots, review + '.json'));
  if (plot.review !== review) throw new Error('解析のレビューIDが一致しません');
  plots.set(review, plot);
}
const draw = allocate({ ...input, plots, seed, maxStudies: 7, practice: 2, minScore: 3 });
if (mode === 'allocate') {
  if (!values.dry) {
    await mkdir(root, { recursive: true });
    const text = JSON.stringify(draw, null, 2) + '\n';
    try { await writeFile(file, text, { flag: 'wx' }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (await readFile(file, 'utf8') !== text) throw new Error('既存の割り付けと異なります');
    }
  }
  console.log('採用', draw.accepted.length, '除外', draw.dropped.length);
} else {
  if (!values.contexts) throw new Error('背景情報を指定してください');
  const saved = await readJson<Allocation>(file);
  if (JSON.stringify(saved) !== JSON.stringify(draw)) throw new Error('割り付けを再現できません');
  const contexts = await readJson<Record<string, ReviewContext>>(values.contexts);
  const tasks = new Map<string, RuleTask>();
  let cells = 0;
  for (const entry of saved.accepted) {
    const { review } = entry;
    const license = input.licenses[review], context = contexts[review];
    if (!license || !TIERS.includes(license) || !context || context.rules_text !== undefined)
      throw new Error('ライセンスまたは背景情報が不正です');
    for (const role of ['practice', 'score'] as const) for (const study of entry[role]) {
      const slug = study.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const stem = review + '__' + slug;
      if (!slug || tasks.has(stem)) throw new Error('課題のファイル名が空または重複しています');
      const matches = input.candidates.filter(c => c.review === review && c.study === study);
      if (matches.length !== 1) throw new Error('候補を一意に特定できません');
      const documents = matches[0]!.pmcids.map(pmcid => ({ pmcid }));
      const task = buildTask(study, plots.get(review)!, stem, seed, 44);
      tasks.set(stem, { review, study, stem, role, license, context, documents, ...task });
      cells += task.cells;
    }
  }
  if (!values.dry) for (const [stem, task] of tasks)
    await writeJsonAtomic(path.join(root, 'tasks', stem + '.json'), task);
  console.log('研究', tasks.size, 'セル', cells);
}
