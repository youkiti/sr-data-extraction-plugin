import path from 'node:path';
import { RUN_LABEL, runsDir, scoresDir } from './config';
import { readJson, writeJson } from './io';
import { labelByOccurrence } from './medsr';
import { loadInputs, selectStudies, settings, threshold, type ProdStudy, type Settings } from './prodInput';
import { prepare, previous } from './prodRun';
import { scoreGrouped, scoreProduct } from './prodScore';

async function reader(dir: string, config: Settings) {
  const hashes = await readJson<Record<string, string>>(path.join(dir, '_inputs.json'));
  return async (study: ProdStudy) => {
    const record = await previous(dir, prepare(study, config), hashes);
    if (!record) throw new Error('未実行の研究があります');
    return record;
  };
}

async function main() {
  if (process.env.BENCH_PROD_PROXY_CHECK === '1') {
    const { studies } = await loadInputs('evalA', true);
    const table = new Map<string, { reported: number; not_in_documents: number }>(['reported', 'not_in_documents', 'derivable', 'different_value']
      .map(label => [label, { reported: 0, not_in_documents: 0 }] as const));
    for (const study of studies) for (const value of study.values) {
      if (!value.label) throw new Error('公式ラベルがありません');
      const counts = table.get(value.label)!;
      const key = labelByOccurrence(value.gold, study.documents);
      counts[key]++;
    }
    console.log(JSON.stringify(Object.fromEntries(table), null, 2));
    return;
  }
  const config = settings();
  const compare = config.fieldStyle === 'grouped';
  const inputs = await loadInputs(config.dataset, true);
  const studies = selectStudies(inputs.studies, config, compare);
  const read = await reader(runsDir(), config);
  let summary;
  if (compare) {
    const label = process.env.BENCH_PROD_COMPARE_LABEL?.trim();
    if (!label || !/^[A-Za-z0-9_-]+$/.test(label) || label === RUN_LABEL || config.chunking !== 'auto') {
      throw new Error('一括と自動のラベル・設定を確認してください');
    }
    const baseline = await reader(path.join(path.dirname(runsDir()), `runs-${label}`), { ...config, chunking: 'whole' });
    const data = [];
    for (const study of studies) {
      const whole = await baseline(study);
      data.push({ study, whole, split: whole.cells >= threshold ? await read(study) : undefined });
    }
    const result = scoreGrouped(data);
    summary = result.summary;
    await writeJson(path.join(scoresDir(), 'prod-reviews.json'), result.perReview);
  } else {
    const data = [];
    for (const study of studies) data.push({ study, run: await read(study) });
    summary = scoreProduct(data);
  }
  await writeJson(path.join(scoresDir(), 'prod-summary.json'), summary);
  console.log(JSON.stringify(summary, null, 2));
}

try { await main(); }
catch { console.error('入力・設定と対象研究の実行結果が揃っているか確認してください'); process.exitCode = 1; }
