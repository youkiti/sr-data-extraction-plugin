import { decodeSchemaCsv, parseSchemaCsv, type MakeTextDecoder } from './schemaCsv';
import { parseSchemaExport, type ParsedSchemaImport, type SchemaImportSource } from './schemaTransfer';

/** 読み込むファイル（`File` の必要な部分だけ。テストで差し替えやすくする） */
export interface SchemaImportFile {
  name: string;
  size: number;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** 拡張子が .csv のファイルは CSV、それ以外は JSON として読む */
function isCsvFile(file: SchemaImportFile): boolean {
  return /\.csv$/i.test(file.name);
}

/** ファイルを読み、読み込み元の記録とエディタ行にする（形式は拡張子で決める） */
export async function parseImportFile(
  file: SchemaImportFile,
  makeDecoder: MakeTextDecoder | undefined,
): Promise<Omit<ParsedSchemaImport, 'source'> & { source: SchemaImportSource }> {
  if (!isCsvFile(file)) {
    return parseSchemaExport(await file.text());
  }
  const text = decodeSchemaCsv(new Uint8Array(await file.arrayBuffer()), makeDecoder);
  return { source: { kind: 'csv', fileName: file.name }, rows: parseSchemaCsv(text), outcomes: null, outcomesPerRequest: null };
}
