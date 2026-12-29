import path from 'node:path';
import type { DisposablePdfDocument } from '../features/documents/extractTextLayer';

export async function loadPdf(data: ArrayBuffer): Promise<DisposablePdfDocument> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const root = path.dirname(require.resolve('pdfjs-dist/package.json'));
  const task = getDocument({
    data: new Uint8Array(data),
    cMapUrl: path.join(root, 'cmaps') + '/',
    standardFontDataUrl: path.join(root, 'standard_fonts') + '/',
    wasmUrl: path.join(root, 'wasm') + '/',
    iccUrl: path.join(root, 'iccs') + '/',
    cMapPacked: true,
    useWorkerFetch: false,
    verbosity: 0,
  });
  try {
    const pdf = await task.promise;
    return { numPages: pdf.numPages, getPage: pdf.getPage.bind(pdf), destroy: () => task.destroy() };
  } catch (error) {
    await task.destroy();
    throw error;
  }
}

export async function extractPdfPages(): Promise<never> {
  throw new Error('CLI ではページを切り出せません。');
}
