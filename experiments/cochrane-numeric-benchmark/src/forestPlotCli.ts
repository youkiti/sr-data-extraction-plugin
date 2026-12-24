import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
// @ts-ignore -- legacy ビルドの型解決に対応
import { getDocument, version as pdfjsVersion } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { sha256, writeJson } from './io';
import { parseForestPlots, type PageItems, type TextItem } from './forestPlot';
import { checkRow, checkTotals } from './effectSize';

export async function readPages(file: string) {
  const data = new Uint8Array(await readFile(file));
  const pdfSha256 = sha256(data);
  const loading = getDocument({ data, useSystemFonts: true, verbosity: 0 });
  const pages: PageItems[] = [];
  try {
    const pdf = await loading.promise;
    for (let page = 1; page <= pdf.numPages; page++) {
      const p = await pdf.getPage(page);
      const content = await p.getTextContent();
      const items: TextItem[] = [];
      for (const i of content.items) {
        if (!('str' in i) || !i.str.trim()) continue;
        items.push({ x: i.transform[4]!, y: i.transform[5]!, size: Math.abs(i.transform[0]!), width: i.width, str: i.str });
      }
      if (/Study\s+or\s+Subgroup|\(Continued\)|Analysis\s+\d+\.\d+\./i.test(items.map(i => i.str).join(' '))) {
        pages.push({ page, items });
      }
      p.cleanup();
    }
    return { pages, pdfSha256 };
  } finally { await loading.destroy(); }
}

function checked(pages: PageItems[]) {
  return parseForestPlots(pages).map(a => ({ ...a, totalChecks: checkTotals(a),
    rows: a.rows.map(row => ({ ...row, check: checkRow(a, row) })) }));
}

function summarize(analyses: ReturnType<typeof checked>) {
  const byKind = { dichotomous: 0, continuous: 0, generic: 0 };
  const byStatus = { verified: 0, verified_input_rounding: 0, not_estimable_consistent: 0, unverified: 0 };
  const byReason: Record<string, number> = {};
  let genericRows = 0, targetRows = 0, zeroCellRows = 0, totalsOk = 0, totalsChecked = 0;
  for (const a of analyses) {
    byKind[a.kind]++;
    genericRows += a.genericRows;
    totalsChecked += a.totalChecks.length;
    totalsOk += a.totalChecks.filter(t => t.ok).length;
    for (const { check } of a.rows) {
      targetRows++;
      byStatus[check.status]++;
      if (check.reason) byReason[check.reason] = (byReason[check.reason] ?? 0) + 1;
      if (check.zeroCell) zeroCellRows++;
    }
  }
  const strict = byStatus.verified + byStatus.verified_input_rounding;
  return { byKind, targetRows, byStatus, byReason, zeroCellRows, totalsOk, totalsChecked, genericRows,
    rate: targetRows ? (strict + byStatus.not_estimable_consistent) / targetRows : null,
    strictRate: targetRows ? strict / targetRows : null };
}

async function main() {
  const { values } = parseArgs({ options: {
    'pdf-dir': { type: 'string' }, out: { type: 'string' }, reviews: { type: 'string' },
  } });
  const dir = values['pdf-dir'], out = values.out;
  if (!dir || !out) throw new Error('入力と出力のディレクトリを指定してください');
  const ids = values.reviews?.split(',').map(id => id.trim()) ??
    (await readdir(dir)).filter(f => f.endsWith('.pdf')).sort().map(f => f.slice(0, -4));
  if (ids.some(id => !/^[\w-]+$/.test(id))) throw new Error('レビューIDが不正です');
  const results = await Promise.all([...new Set(ids)].map(async review => {
    const { pages, pdfSha256 } = await readPages(path.join(dir, review + '.pdf'));
    const analyses = checked(pages);
    const summary = summarize(analyses);
    await writeJson(path.join(out, review + '.json'), { review, pdfSha256, pdfjsVersion, summary, analyses });
    console.log(review, JSON.stringify(summary));
    return analyses;
  }));
  console.log('全体', JSON.stringify(summarize(results.flat())));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(); } catch {
    console.error('解析に失敗しました。--pdf-dir、--out、--reviews と対象PDFを確認してください');
    process.exitCode = 1;
  }
}
