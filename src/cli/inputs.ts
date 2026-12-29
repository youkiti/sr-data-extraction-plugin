import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { extractTextLayer } from '../features/documents/extractTextLayer';
import type { ImportSelection } from '../features/documents/importDocuments';
import { LONG_PDF_PAGE_THRESHOLD } from '../features/documents/pageRange';
import { toEditorOutcomesPerRequest } from '../features/extraction/outcomeChunking';
import { parseDocxFile } from '../features/protocol/parseDocx';
import { parseMarkdownFile } from '../features/protocol/parseMarkdown';
import { parseImportFile } from '../features/schema/parseSchemaImportFile';
import { validateOutcomeRows } from '../features/schema/schemaOutcomes';
import { importNoteDefault, SCHEMA_IMPORT_MAX_BYTES } from '../features/schema/schemaTransfer';
import { validateEditorRows } from '../features/schema/validateField';
import { extractDocxText } from '../lib/docx/extractDocxText';
import type { WriteArgs } from './args';
import { loadPdf } from './nodePdf';

class PdfOpenError extends Error {}

async function pdfPaths(input: string) {
  const pdf = /\.pdf$/i;
  if (!(await stat(input)).isDirectory()) {
    if (!pdf.test(input)) throw new Error('PDF を指定してください。');
    return [input];
  }
  const files = (await readdir(input, { withFileTypes: true }))
    .filter(entry => entry.isFile() && pdf.test(entry.name))
    .map(entry => path.join(input, entry.name)).sort();
  if (!files.length) throw new Error('直下に PDF がありません。');
  return files;
}

async function openLocalPdf(data: ArrayBuffer) {
  try {
    return await loadPdf(data);
  } catch (error) {
    const { name, message } = error as Error;
    throw new PdfOpenError(name === 'PasswordException'
      ? 'パスワードで保護された PDF です。'
      : `PDF を開けません（${message}）。`);
  }
}

async function checkPdf(data: ArrayBuffer) {
  try {
    const { pages } = await extractTextLayer(data, { loadPdf: openLocalPdf });
    return pages.length;
  } catch (error) {
    if (error instanceof PdfOpenError) throw error;
    throw new Error(`本文を読み出せません（${(error as Error).message}）。`);
  }
}

async function readProtocol(input: string) {
  const name = path.basename(input);
  const data = new Uint8Array(await readFile(input));
  const parsed = /\.docx$/i.test(name)
    ? await parseDocxFile(new File([data], name), buffer =>
      extractDocxText(buffer, bytes => ({ buffer: Buffer.from(bytes) })))
    : await parseMarkdownFile({
      name,
      async text() {
        try {
          return new TextDecoder('utf-8', { fatal: true }).decode(data);
        } catch {
          throw new Error('UTF-8 として読めません。');
        }
      },
    });
  if (!parsed.plainText.trim()) throw new Error('プロトコルの本文が空です。');
  return parsed;
}

async function readSchema(input: string) {
  if (!/\.(json|csv)$/i.test(input)) throw new Error('表のデザインには CSV か JSON を指定してください。');
  if ((await stat(input)).size > SCHEMA_IMPORT_MAX_BYTES) throw new Error('表のデザインが容量の上限を超えています。');
  const file = new File([new Uint8Array(await readFile(input))], path.basename(input));
  const parsed = await parseImportFile(file, undefined);
  const rows = parsed.rows;
  const outcomes = (parsed.outcomes ?? []).map(row => ({ ...row, addedVia: 'file_import' as const, idLocked: false }));
  const errors = [
    ...validateEditorRows(rows, { existingFields: [] }),
    ...validateOutcomeRows(outcomes, { listModeBefore: false }),
  ];
  if (errors.length) throw new Error(errors.map(error => error.message).join('。'));
  return { rows, outcomes, note: importNoteDefault(parsed.source),
    outcomesPerRequest: toEditorOutcomesPerRequest(parsed.outcomesPerRequest) };
}

export async function readInputs(args: WriteArgs, print: (line: string) => void) {
  const errors: string[] = [];
  async function check<T>(input: string, read: (name: string) => Promise<T>) {
    try {
      return await read(input);
    } catch (error) {
      const { code, message } = error as NodeJS.ErrnoException;
      errors.push(`${input}: ${code === 'ENOENT' ? '見つかりません。' : message}`);
      return undefined;
    }
  }

  const selections: ImportSelection[] = [];
  if (args.pdf) {
    const paths = await check(args.pdf, pdfPaths);
    for (const key of paths ?? []) {
      await check(key, async filename => {
        const data = new Uint8Array(await readFile(filename)).buffer;
        if (!data.byteLength) throw new Error('空の PDF です。');
        // PDF.js がバッファを転送するため、取り込みに原本を使う場合だけコピーを渡す。
        const pages = await checkPdf(args.dryRun ? data : data.slice(0));
        print(`${filename}: ${pages} ページ`);
        if (pages > LONG_PDF_PAGE_THRESHOLD) {
          print('全ページを取り込みます。画面の文献一覧の「ページを指定し直す」でページを選び直せます。');
        }
        if (!args.dryRun) {
          selections.push({ key, filename: path.basename(filename), sourceFileId: null, source: { kind: 'local', data } });
        }
      });
    }
  }
  const protocol = args.protocol && await check(args.protocol, readProtocol);
  if (protocol) print(`${args.protocol}: ${protocol.plainText.length} 文字`);
  const schema = args.schema && await check(args.schema, readSchema);
  if (schema) print(`${args.schema}: 項目 ${schema.rows.length} 件、アウトカム ${schema.outcomes.length} 件`);
  if (errors.length) throw new Error(errors.join('\n'));
  return { selections, protocol, schema };
}

export type Inputs = Awaited<ReturnType<typeof readInputs>>;
