import { getFileBinary } from '../../lib/google/drive';
import type { ImportDocumentsDeps, ImportSelection } from './importDocuments';
import { LONG_PDF_PAGE_THRESHOLD } from './pageRange';

export interface LongPdf {
  key: string;
  filename: string;
  total: number;
}

type PdfDeps = Pick<ImportDocumentsDeps, 'google' | 'loadPdf'>;

// worker へ転送されても、取り込みに使う元のバイト列は手元に残す。
export async function readSource(source: ImportSelection['source'], deps: PdfDeps): Promise<ArrayBuffer> {
  return source.kind === 'local' ? source.data.slice(0) : getFileBinary(source.fileId, deps.google);
}

export async function countPages(data: ArrayBuffer, deps: PdfDeps): Promise<number> {
  const pdf = await deps.loadPdf(data);
  try {
    return pdf.numPages;
  } finally {
    await pdf.destroy();
  }
}

/** 1 件ずつ開いて破棄し、確認に必要な情報だけを残す。 */
export async function findLongPdfs(
  selections: readonly ImportSelection[],
  deps: PdfDeps,
  progress: (key: string, status: 'check' | 'queued') => void,
): Promise<LongPdf[]> {
  const files: LongPdf[] = [];
  for (const { key, filename, source } of selections) {
    progress(key, 'check');
    try {
      const total = await countPages(await readSource(source, deps), deps);
      if (total > LONG_PDF_PAGE_THRESHOLD) files.push({ key, filename, total });
    } catch {
      // 調査できないファイルも通常の取り込みへ進め、失敗時はその段階と理由を表示する。
    }
    progress(key, 'queued');
  }
  return files;
}
