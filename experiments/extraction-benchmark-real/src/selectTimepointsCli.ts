import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { selectTimepoints } from './selectTimepoints';
import type { ScorableRun } from './metrics';

const args = process.argv.slice(2);
if (args.length !== 2 || args.some((v) => !/^[A-Za-z0-9_-]+$/.test(v))) {
  throw new Error('元ラベルと先ラベルを英数字・_・- で指定してください');
}
const root = fileURLToPath(new URL('../outputs/', import.meta.url));
const source = path.join(root, 'runs-' + args[0]);
const dest = path.join(root, 'runs-' + args[1]);
const files = await readdir(source);
await mkdir(dest);
const totals = { selected: 0, no_candidate: 0, unreadable: 0, tie: 0 };
for (const name of files.sort()) {
  if (name.startsWith('_') || !name.endsWith('.json')) continue;
  const text = await readFile(path.join(source, name), 'utf8');
  let run: ScorableRun;
  try { run = JSON.parse(text); }
  catch { throw new Error('run JSON を解析できません'); }
  let result = text;
  if (run.error === null && run.formatError === null) {
    const selected = selectTimepoints(run.items);
    for (const state of Object.values(selected.selection.states)) totals[state]++;
    result = JSON.stringify({ ...run, ...selected }, null, 1);
  }
  await writeFile(path.join(dest, name), result, { flag: 'wx' });
}
console.log(totals);
