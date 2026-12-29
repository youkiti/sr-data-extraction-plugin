import { appendDocuments } from '../../../../src/features/documents/documentRepository';
import { appendStudies } from '../../../../src/features/documents/studyRepository';
import { extractTextLayer } from '../../../../src/features/documents/extractTextLayer';
import {
  defaultStudyLabel,
  importDocuments,
  type ImportProgress,
  type ImportSelection,
} from '../../../../src/features/documents/importDocuments';
import { copyFile, getFileBinary, uploadBinaryFile, uploadTextFile } from '../../../../src/lib/google/drive';
import { md5Hex } from '../../../../src/utils/md5';
import { GoogleApiError, type GoogleApiDeps } from '../../../../src/lib/google/types';

jest.mock('../../../../src/features/documents/documentRepository');
jest.mock('../../../../src/features/documents/studyRepository');
jest.mock('../../../../src/features/documents/extractTextLayer');
jest.mock('../../../../src/lib/google/drive');

const mockedAppend = jest.mocked(appendDocuments);
const mockedAppendStudies = jest.mocked(appendStudies);
const mockedExtract = jest.mocked(extractTextLayer);
const mockedCopy = jest.mocked(copyFile);
const mockedBinary = jest.mocked(getFileBinary);
const mockedUpload = jest.mocked(uploadTextFile);
const mockedUploadBinary = jest.mocked(uploadBinaryFile);

const GOOGLE: GoogleApiDeps = {
  fetch: jest.fn(),
  getAccessToken: jest.fn().mockResolvedValue('token'),
};

const PDF_BYTES = new Uint8Array([1]).buffer;

function makeDeps(overrides: Partial<Parameters<typeof importDocuments>[1]> = {}) {
  let uuidCount = 0;
  return {
    google: GOOGLE,
    extractPdfPages: jest.fn(),
    loadPdf: jest.fn(),
    newUuid: () => `u${++uuidCount}`,
    now: () => 'NOW',
    ...overrides,
  };
}

/** Drive Picker 経由の選択（従来の経路） */
function driveSelection(sourceFileId: string, filename: string): ImportSelection {
  return {
    key: sourceFileId,
    filename,
    sourceFileId,
    source: { kind: 'drive', fileId: sourceFileId },
  };
}

/** ローカル D&D / ファイル選択経由の選択（source_file_id なし） */
function localSelection(filename: string, data: ArrayBuffer = PDF_BYTES): ImportSelection {
  return {
    key: `local:${filename}:${data.byteLength}`,
    filename,
    sourceFileId: null,
    source: { kind: 'local', data },
  };
}

function baseParams(selections: ImportSelection[]) {
  return {
    spreadsheetId: 'sid',
    documentsFolderId: 'folder-docs',
    extractedTextsFolderId: 'folder-texts',
    selections,
    importedBy: 'me@example.com',
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  // clearAllMocks は実装を戻さないため、前のテストの mockRejectedValue を明示的に上書きする
  mockedAppend.mockResolvedValue(undefined);
  mockedAppendStudies.mockResolvedValue(undefined);
  mockedCopy.mockResolvedValue({ id: 'copy-1', webViewLink: 'https://drive/copy-1' });
  mockedBinary.mockResolvedValue(PDF_BYTES);
  mockedUpload.mockResolvedValue({ id: 'txt-1', webViewLink: 'https://drive/txt-1' });
  mockedUploadBinary.mockResolvedValue({ id: 'upload-1', webViewLink: 'https://drive/upload-1' });
  mockedExtract.mockResolvedValue({
    pages: [],
    textStatus: 'ok',
    pageCount: 2,
    charCount: 100,
    serializedText: 'page text',
  });
});

describe('defaultStudyLabel', () => {
  test('プレビュー版のファイル名を取り込み結果へ含める', async () => {
    mockedExtract.mockResolvedValueOnce({
      pages: [1, 2].map((page) => ({ page, text: '本文\nPREVIEW', width: 600, height: 800, rotation: 0, items: [] })),
      textStatus: 'ok', pageCount: 2, charCount: 100, serializedText: '本文',
    });
    const result = await importDocuments(baseParams([driveSelection('src-1', 'preview.pdf')]), makeDeps());
    expect(result.previewFilenames).toEqual(['preview.pdf']);
  });

  test('拡張子 .pdf を大文字小文字問わず外す', () => {
    expect(defaultStudyLabel('smith2020.pdf')).toBe('smith2020');
    expect(defaultStudyLabel('SMITH2020.PDF')).toBe('SMITH2020');
    expect(defaultStudyLabel('readme.txt')).toBe('readme.txt');
  });
});

describe('importDocuments（Drive Picker 経由）', () => {
  test.each([
    [new GoogleApiError('Google API failed: HTTP 403', 403, 'url',
      '{"error":{"errors":[{"reason":"appNotAuthorizedToFile"}]}}'),
    'Google API failed: HTTP 403 [appNotAuthorizedToFile]'],
    [new GoogleApiError('Google API failed: HTTP 403', 403, 'url',
      '{"error":{"errors":[{"reason":"cannotCopyFile"},{"reason":"insufficientFilePermissions"}]}}'),
    'Google API failed: HTTP 403 [cannotCopyFile, insufficientFilePermissions]'],
    [new GoogleApiError('Google API failed: HTTP 403', 403, 'url', '{}'),
    'Google API failed: HTTP 403'],
    [new Error('copy boom'), 'copy boom'],
  ])('コピー失敗の detail に応答の理由を添え、理由が無ければ従来の message: %s', async (error, detail) => {
    mockedCopy.mockRejectedValueOnce(error);
    const result = await importDocuments(baseParams([driveSelection('src-1', 'a.pdf')]), makeDeps());
    expect(result.failures).toEqual([{ key: 'src-1', filename: 'a.pdf', stage: 'copy', detail }]);
  });

  test('コピー → 抽出 → txt 保存 → Studies → Documents 追記まで通し、1 PDF = 1 study を生成する', async () => {
    const progress: ImportProgress[] = [];
    const deps = makeDeps({ onProgress: (p) => progress.push(p) });
    const result = await importDocuments(
      baseParams([driveSelection('src-1', 'smith2020.pdf')]),
      deps,
    );

    expect(mockedCopy).toHaveBeenCalledWith(
      'src-1',
      { name: 'smith2020.pdf', parentId: 'folder-docs' },
      GOOGLE,
    );
    expect(mockedBinary).toHaveBeenCalledWith('copy-1', GOOGLE);
    expect(mockedUploadBinary).not.toHaveBeenCalled();
    expect(mockedExtract).toHaveBeenCalledWith(PDF_BYTES, { loadPdf: deps.loadPdf });
    // document_id = u1（txt 名）、study_id = u2
    expect(mockedUpload).toHaveBeenCalledWith(
      { name: 'u1.txt', content: 'page text', parentId: 'folder-texts' },
      GOOGLE,
    );
    expect(result.failures).toEqual([]);
    expect(result.importedStudies).toEqual([
      {
        studyId: 'u2',
        reviewSet: null,
        studyLabel: 'smith2020',
        registrationId: null, // 'page text' に登録番号なし
        createdAt: 'NOW',
        createdBy: 'me@example.com',
        note: null,
      },
    ]);
    expect(result.imported).toEqual([
      {
        documentId: 'u1',
        studyId: 'u2',
        documentRole: 'article',
        driveFileId: 'copy-1',
        sourceFileId: 'src-1',
        filename: 'smith2020.pdf',
        pmid: null,
        doi: null,
        textRef: 'https://drive/txt-1',
        textStatus: 'ok',
        pageCount: 2,
        charCount: 100,
        importedAt: 'NOW',
        importedBy: 'me@example.com',
        note: null,
        excluded: false,
        exclusionReason: null,
        exclusionNote: null,
        excludedAt: null,
      },
    ]);
    // Studies を Documents より先に追記する（study_id が必ず解決できる不変条件）
    expect(mockedAppendStudies).toHaveBeenCalledWith('sid', result.importedStudies, GOOGLE);
    expect(mockedAppend).toHaveBeenCalledWith('sid', result.imported, GOOGLE);
    expect(progress).toEqual([
      { key: 'src-1', fileIndex: 0, totalFiles: 1, filename: 'smith2020.pdf', stage: 'copy' },
      { key: 'src-1', fileIndex: 0, totalFiles: 1, filename: 'smith2020.pdf', stage: 'extract' },
    ]);
  });

  test('抽出テキストから試験登録番号を検出して study.registration_id にする（§4.5）', async () => {
    mockedExtract.mockResolvedValue({
      pages: [],
      textStatus: 'ok',
      pageCount: 3,
      charCount: 200,
      serializedText: 'Registered as NCT01234567 in the trial registry.',
    });
    const result = await importDocuments(
      baseParams([driveSelection('src-1', 'a.pdf')]),
      makeDeps(),
    );
    expect(result.importedStudies[0]?.registrationId).toBe('NCT01234567');
  });

  test('no_text_layer の PDF は txt を保存せず text_ref = null / 登録番号なしで登録する（※Q7）', async () => {
    mockedExtract.mockResolvedValue({
      pages: [],
      textStatus: 'no_text_layer',
      pageCount: 5,
      charCount: 0,
      serializedText: null,
    });
    const result = await importDocuments(
      baseParams([driveSelection('src-1', 'scan.pdf')]),
      makeDeps(),
    );
    expect(mockedUpload).not.toHaveBeenCalled();
    expect(result.imported[0]).toMatchObject({
      textRef: null,
      textStatus: 'no_text_layer',
      pageCount: 5,
      charCount: 0,
    });
    expect(result.importedStudies[0]?.registrationId).toBeNull();
  });

  test('コピー失敗・抽出失敗のファイルは飛ばして残りを続行する', async () => {
    mockedCopy
      .mockRejectedValueOnce(new Error('copy boom'))
      .mockResolvedValueOnce({ id: 'copy-2', webViewLink: 'w' })
      .mockResolvedValueOnce({ id: 'copy-3', webViewLink: 'w' });
    mockedExtract
      .mockRejectedValueOnce(new Error('broken pdf'))
      .mockResolvedValueOnce({
        pages: [],
        textStatus: 'ok',
        pageCount: 1,
        charCount: 50,
        serializedText: 't',
      });
    const result = await importDocuments(
      baseParams([
        driveSelection('src-1', 'a.pdf'),
        driveSelection('src-2', 'b.pdf'),
        driveSelection('src-3', 'c.pdf'),
      ]),
      makeDeps(),
    );
    expect(result.failures).toEqual([
      { key: 'src-1', filename: 'a.pdf', stage: 'copy', detail: 'copy boom' },
      { key: 'src-2', filename: 'b.pdf', stage: 'extract', detail: 'broken pdf' },
    ]);
    expect(result.imported).toHaveLength(1);
    expect(result.imported[0]?.filename).toBe('c.pdf');
    expect(result.importedStudies).toHaveLength(1);
    expect(mockedAppend).toHaveBeenCalledTimes(1);
    expect(mockedAppendStudies).toHaveBeenCalledTimes(1);
  });

  test('Error 以外の throw も文字列化して failure に残す', async () => {
    mockedCopy.mockRejectedValue('quota exceeded');
    const result = await importDocuments(
      baseParams([driveSelection('src-1', 'a.pdf')]),
      makeDeps(),
    );
    expect(result.failures).toEqual([
      { key: 'src-1', filename: 'a.pdf', stage: 'copy', detail: 'quota exceeded' },
    ]);
    expect(result.imported).toEqual([]);
    expect(result.importedStudies).toEqual([]);
  });

  test('Studies / Documents 追記が失敗したら成功済みファイルも save 失敗として返す', async () => {
    mockedAppend.mockRejectedValue(new Error('sheets down'));
    const result = await importDocuments(
      baseParams([driveSelection('src-1', 'a.pdf')]),
      makeDeps(),
    );
    expect(result.imported).toEqual([]);
    expect(result.importedStudies).toEqual([]);
    expect(result.failures).toEqual([
      { key: 'src-1', filename: 'a.pdf', stage: 'save', detail: 'sheets down' },
    ]);
  });

  test('全ファイル失敗なら Studies / Documents 追記を呼ばない。既定の uuid / now でも動く', async () => {
    mockedCopy.mockRejectedValue(new Error('boom'));
    const failedAll = await importDocuments(
      baseParams([driveSelection('src-1', 'a.pdf')]),
      { google: GOOGLE, loadPdf: jest.fn(), extractPdfPages: jest.fn() },
    );
    expect(failedAll.imported).toEqual([]);
    expect(mockedAppend).not.toHaveBeenCalled();
    expect(mockedAppendStudies).not.toHaveBeenCalled();

    mockedCopy.mockResolvedValue({ id: 'copy-1', webViewLink: 'w' });
    const ok = await importDocuments(baseParams([driveSelection('src-1', 'a.pdf')]), {
      google: GOOGLE,
      extractPdfPages: jest.fn(),
      loadPdf: jest.fn(),
    });
    expect(ok.imported[0]?.documentId).toMatch(/^[0-9a-f]{8}-/);
    expect(ok.imported[0]?.studyId).toMatch(/^[0-9a-f]{8}-/);
    expect(ok.imported[0]?.importedAt).not.toBe('');
  });
});

describe('importDocuments（ローカル D&D / ファイル選択経由）', () => {
  test('copyFile / getFileBinary は使わず uploadBinaryFile で documents/ へ新規アップロードする', async () => {
    const deps = makeDeps();
    const localData = new Uint8Array([9, 9, 9]).buffer;
    const result = await importDocuments(
      baseParams([localSelection('local.pdf', localData)]),
      deps,
    );

    expect(mockedCopy).not.toHaveBeenCalled();
    expect(mockedBinary).not.toHaveBeenCalled();
    expect(mockedUploadBinary).toHaveBeenCalledWith(
      { name: 'local.pdf', data: localData, parentId: 'folder-docs' },
      GOOGLE,
    );
    // アンカリング・テキスト抽出は uploadBinaryFile が返した実体でなく手元データをそのまま使う
    expect(mockedExtract).toHaveBeenCalledWith(localData, { loadPdf: deps.loadPdf });
    expect(result.imported[0]).toMatchObject({
      driveFileId: 'upload-1',
      sourceFileId: null,
      filename: 'local.pdf',
    });
    expect(result.failures).toEqual([]);
  });

  test('アップロード失敗は copy 段の failure として記録される（sourceFileId は無いため key で一致）', async () => {
    mockedUploadBinary.mockRejectedValue(new Error('upload boom'));
    const result = await importDocuments(
      baseParams([localSelection('local.pdf')]),
      makeDeps(),
    );
    expect(result.failures).toEqual([
      { key: `local:local.pdf:${PDF_BYTES.byteLength}`, filename: 'local.pdf', stage: 'copy', detail: 'upload boom' },
    ]);
    expect(result.imported).toEqual([]);
    expect(mockedExtract).not.toHaveBeenCalled();
  });

  test('Drive 経由とローカル経由が混在しても両方取り込める', async () => {
    const result = await importDocuments(
      baseParams([driveSelection('src-1', 'a.pdf'), localSelection('b.pdf')]),
      makeDeps(),
    );
    expect(result.imported).toHaveLength(2);
    expect(result.imported[0]).toMatchObject({ sourceFileId: 'src-1', driveFileId: 'copy-1' });
    expect(result.imported[1]).toMatchObject({ sourceFileId: null, driveFileId: 'upload-1' });
  });
});

describe('ページ指定の取り込み', () => {
  const pageRange = { label: '1-2,5', count: 3, total: 21, includePages: [[0, 1], 4] };

  test.each([driveSelection('src-1', '[12345678] 抄録.PDF'), localSelection('[12345678] 抄録.PDF')])(
    '原本の代わりに切り出し分を保存し、出所とページを残す（$key）',
    async (selection) => {
      const output = new ArrayBuffer(3);
      const destroy = jest.fn();
      const loadPdf = jest.fn().mockResolvedValue({ numPages: 3, destroy });
      const extractPdfPages = jest.fn().mockResolvedValue(output);
      mockedExtract.mockResolvedValueOnce({
        pages: [], textStatus: 'no_text_layer', pageCount: 3, charCount: 0, serializedText: null,
      });
      const result = await importDocuments(baseParams([{ ...selection, pageRange }]), makeDeps({ loadPdf, extractPdfPages }));
      expect(mockedCopy).not.toHaveBeenCalled();
      if (selection.source.kind === 'drive') {
        expect(mockedBinary).toHaveBeenCalledWith('src-1', GOOGLE);
      } else {
        expect(mockedBinary).not.toHaveBeenCalled();
        expect(extractPdfPages.mock.calls[0]?.[0]).not.toBe(PDF_BYTES);
      }
      expect(extractPdfPages).toHaveBeenCalledWith(PDF_BYTES, [[0, 1], 4]);
      expect(loadPdf.mock.calls[0]?.[0]).not.toBe(output);
      expect(destroy).toHaveBeenCalled();
      const filename = '[12345678] 抄録 (p. 1-2, 5).PDF';
      expect(mockedUploadBinary).toHaveBeenCalledWith({ name: filename, data: output, parentId: 'folder-docs' }, GOOGLE);
      expect(mockedExtract).toHaveBeenCalledWith(output, { loadPdf });
      expect(result.imported[0]).toMatchObject({
        filename, sourceFileId: selection.sourceFileId, pageCount: 3, note: 'pdf_pages=1-2,5/21',
      });
    },
  );

  test.each([driveSelection('src-1', 'a.pdf'), localSelection('a.pdf')])(
    '切り出し結果が既存の凍結コピーと同じならアップロードしない（$key）',
    async (selection) => {
      const output = new ArrayBuffer(3);
      const result = await importDocuments(
        { ...baseParams([{ ...selection, pageRange }]), knownMd5: new Set([md5Hex(output)]) },
        makeDeps({
          extractPdfPages: jest.fn().mockResolvedValue(output),
          loadPdf: jest.fn().mockResolvedValue({ numPages: 3, destroy: jest.fn() }),
        }),
      );
      expect(result.duplicateKeys).toEqual([selection.key]);
      expect(result.failures).toEqual([]);
      expect(mockedUploadBinary).not.toHaveBeenCalled();
      expect(mockedAppend).not.toHaveBeenCalled();
    },
  );

  test('同じ回で切り出し結果が重なる分だけをスキップし、別ページは取り込む', async () => {
    const duplicate = localSelection('b.pdf');
    const result = await importDocuments(
      baseParams([
        { ...driveSelection('src-1', 'a.pdf'), pageRange },
        { ...duplicate, pageRange },
        { ...localSelection('c.pdf'), pageRange: { ...pageRange, label: '6-8', includePages: [[5, 7]] } },
      ]),
      makeDeps({
        extractPdfPages: jest.fn()
          .mockResolvedValueOnce(new ArrayBuffer(3))
          .mockResolvedValueOnce(new ArrayBuffer(3))
          .mockResolvedValueOnce(new Uint8Array([1, 2, 3]).buffer),
        loadPdf: jest.fn().mockResolvedValue({ numPages: 3, destroy: jest.fn() }),
      }),
    );
    expect(result.duplicateKeys).toEqual([duplicate.key]);
    expect(result.imported.map((doc) => doc.note)).toEqual(['pdf_pages=1-2,5/21', 'pdf_pages=6-8/21']);
    expect(mockedUploadBinary).toHaveBeenCalledTimes(2);
  });

  test('ページ数が一致しなければ extract 失敗として保存前に止める', async () => {
    const deps = makeDeps({
      extractPdfPages: jest.fn().mockResolvedValue(new ArrayBuffer(2)),
      loadPdf: jest.fn().mockResolvedValue({ numPages: 2, destroy: jest.fn() }),
    });
    const result = await importDocuments(baseParams([{ ...localSelection('a.pdf'), pageRange }]), deps);
    expect(result.failures[0]).toMatchObject({ stage: 'extract' });
    expect(mockedUploadBinary).not.toHaveBeenCalled();
    expect(mockedAppend).not.toHaveBeenCalled();
  });
});
