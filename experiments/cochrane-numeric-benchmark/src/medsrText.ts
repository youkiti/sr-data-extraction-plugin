// @ts-ignore -- legacy ビルドの型解決に対応する
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractTextLayerPages } from '../../../src/lib/pdf/textLayer';
import { writeJsonAtomic } from './chunk';
import { readOptional } from './io';
import { cacheFile, visitMedSR, type MedCache } from './medsr';

let extracted = 0, cached = 0;
try {
  const { excluded } = await visitMedSR(async (id, data, pdfSha256) => {
    const file = cacheFile(id);
    const previous = await readOptional<MedCache>(file);
    if (previous?.pdfSha256 === pdfSha256) { cached++; return previous; }
    const loading = getDocument({ data, useSystemFonts: true, verbosity: 0 });
    try {
      const pages = (await extractTextLayerPages(await loading.promise)).map(({ page, text }) => ({ page, text }));
      await writeJsonAtomic(file, { pdfSha256, pages });
      extracted++;
      return { pdfSha256, pages };
    } finally { await loading.destroy(); }
  }, true);
  console.log(JSON.stringify({ extracted, cached, excluded }));
} catch (error) {
  if (process.env.BENCH_DEBUG === '1') console.error((error as Error).stack);
  console.error('MedSR の入力または文字層の抽出に問題があります');
  process.exitCode = 1;
}
