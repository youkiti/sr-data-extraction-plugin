import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readJson } from './io';
import { finalizeRules, type Exported, type Form } from './rulesFinalize';

export async function writeRules(file: string, rules: ReturnType<typeof finalizeRules>['rules']) {
  try { await writeFile(file, JSON.stringify(rules, null, 2) + '\n', { flag: 'wx' }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('既存のファイルは上書きできません: ' + file);
    throw error;
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    answers: { type: 'string' }, questions: { type: 'string' }, out: { type: 'string' },
  } });
  if (!values.answers || !values.questions || !values.out)
    throw new Error('--answers、--questions、--out を指定してください');
  const input = await readJson<Exported>(values.answers);
  const form = await readJson<Form>(values.questions);
  const { rules, minutes, medianMinutes, ignored, dropped } = finalizeRules(input, form);
  await writeRules(values.out, rules);
  console.log('answers', input.answers.length, 'locks', input.locks.length);
  for (const [review, value] of Object.entries(minutes)) console.log(review, value, '分');
  console.log('中央値（分） --median-minutes', medianMinutes);
  for (const [name, list] of Object.entries({ ignored, dropped })) {
    console.log(name, list.length);
    for (const v of list) console.log(v.review, v.phase, v.key, v.question, v.outcome ?? '');
  }
  console.log('出力先', values.out);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error instanceof SyntaxError ? '入力の JSON が不正です' : error.message);
    process.exitCode = 1;
  });
}
