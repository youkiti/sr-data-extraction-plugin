import { TextDecoder as NodeTextDecoder } from 'node:util';
import { crc32 } from 'node:zlib';
import mammoth from 'mammoth';
import { extractDocxText } from '../../../../src/lib/docx/extractDocxText';

// mammoth 本体は mock せず、展開処理だけ本番の webpack と同じブラウザ版に合わせる。
jest.mock('mammoth/lib/unzip', () => jest.requireActual('mammoth/browser/unzip'));

// jsdom には mammoth が XML の復号に使う TextDecoder が無いため、Node のもので補う。
const originalTextDecoder = globalThis.TextDecoder;
beforeAll(() => {
  globalThis.TextDecoder = NodeTextDecoder as typeof globalThis.TextDecoder;
});
afterAll(() => {
  globalThis.TextDecoder = originalTextDecoder;
});

// 各ファイルを無圧縮で格納し、末尾に中央ディレクトリと終端レコードを付ける。
function storedZip(files: Record<string, string>): ArrayBuffer {
  const entries: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = Buffer.from(path, 'utf8');
    const data = Buffer.from(text, 'utf8');
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    entries.push(header, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    header.copy(central, 6, 4);
    central.writeUInt32LE(offset, 42);
    directory.push(central, name);
    offset += header.length + name.length + data.length;
  }

  const index = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  const count = Object.keys(files).length;
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  const bytes = Buffer.concat([...entries, index, end]);
  const buffer = new ArrayBuffer(bytes.length);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function docx(body: string): ArrayBuffer {
  return storedZip({
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    </Types>`,
    '_rels/.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
    </Relationships>`,
    'word/document.xml': `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>${body}</w:body>
    </w:document>`,
  });
}

describe('extractDocxText（実際の docx）', () => {
  test.each([
    ['改行', '<w:br/>'],
    ['改ページ', '<w:br w:type="page"/>'],
    ['段区切り', '<w:br w:type="column"/>'],
  ])('段落内の%sで前後の語を改行で区切る', async (_, separator) => {
    const buffer = docx(
      `<w:p><w:r><w:t>mortality</w:t>${separator}<w:t>length of stay</w:t></w:r></w:p>`,
    );
    await expect(extractDocxText(buffer)).resolves.toBe('mortality\nlength of stay\n\n');
  });

  test('表のセル内の改行を残す', async () => {
    const buffer = docx(`<w:tbl><w:tr><w:tc>
      <w:p><w:r><w:t>死亡率</w:t><w:br/><w:t>入院期間</w:t></w:r></w:p>
    </w:tc></w:tr></w:tbl>`);
    await expect(extractDocxText(buffer)).resolves.toBe('死亡率\n入院期間\n\n');
  });

  test('改行のない文書ではタブ、空段落、表を含めて extractRawText と一致する', async () => {
    const buffer = docx(`
      <w:p><w:r><w:t>対象</w:t><w:tab/><w:t>成人</w:t></w:r></w:p>
      <w:p/>
      <w:p><w:r><w:t>評価項目</w:t></w:r></w:p>
      <w:tbl><w:tr>
        <w:tc><w:p><w:r><w:t>死亡率</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>入院期間</w:t></w:r></w:p></w:tc>
      </w:tr></w:tbl>`);
    const text = await extractDocxText(buffer);
    expect(text).toBe('対象\t成人\n\n\n\n評価項目\n\n死亡率\n\n入院期間\n\n');
    expect(text).toBe((await mammoth.extractRawText({ arrayBuffer: buffer })).value);
  });

  test('壊れた ZIP は extractRawText と同じエラーメッセージで reject する', async () => {
    const buffer = new ArrayBuffer(8);
    const error = await mammoth.extractRawText({ arrayBuffer: buffer }).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    await expect(extractDocxText(buffer)).rejects.toMatchObject({ message: (error as Error).message });
  });
});
