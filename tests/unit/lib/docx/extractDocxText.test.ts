import { extractDocxText } from '../../../../src/lib/docx/extractDocxText';
import mammoth from 'mammoth';

jest.mock('mammoth', () => ({
  convertToHtml: jest.fn(),
}));

const convertToHtmlMock = mammoth.convertToHtml as jest.MockedFunction<typeof mammoth.convertToHtml>;

describe('extractDocxText', () => {
  test('ArrayBuffer を渡し、本文を取り出して HTML 変換には子のない文書を返す', async () => {
    const buffer = new ArrayBuffer(8);
    convertToHtmlMock.mockImplementation(async (input, options) => {
      expect(input).toEqual({ arrayBuffer: buffer });
      const document = {
        type: 'document',
        children: [{ type: 'bookmarkStart' }, { type: 'text', value: 'P: 成人肺炎' }],
      };
      expect(options!.transformDocument!(document)).toEqual({ type: 'document', children: [] });
      return { value: '<p>使わない</p>', messages: [] };
    });
    await expect(extractDocxText(buffer)).resolves.toBe('P: 成人肺炎');
  });
});

const convertToHtml: typeof mammoth.convertToHtml = async (_input, options) => {
  options!.transformDocument!({ type: 'document', children: [{ type: 'text', value: '本文' }] });
  return { value: '', messages: [] };
};

describe('遅延ロード', () => {
  test('利用前にはロードせず、同時呼び出しと次回呼び出しでロード結果を共有する', async () => {
    jest.resetModules();
    const factory = jest.fn(() => ({ convertToHtml }));
    jest.doMock('mammoth', factory);
    const wrapper = await import('../../../../src/lib/docx/extractDocxText');
    expect(factory).not.toHaveBeenCalled();
    await Promise.all([
      wrapper.extractDocxText(new ArrayBuffer(1)),
      wrapper.extractDocxText(new ArrayBuffer(2)),
    ]);
    await wrapper.extractDocxText(new ArrayBuffer(3));
    expect(factory).toHaveBeenCalledTimes(1);
  });

  test('チャンク取得失敗を呼び出し元へ伝え、次回は再試行する', async () => {
    jest.resetModules();
    const factory = jest.fn(() => ({ convertToHtml }));
    factory.mockImplementationOnce(() => {
      throw new Error('chunk load failed');
    });
    jest.doMock('mammoth', factory);
    const wrapper = await import('../../../../src/lib/docx/extractDocxText');
    await expect(wrapper.extractDocxText(new ArrayBuffer(1))).rejects.toThrow('chunk load failed');
    await expect(wrapper.extractDocxText(new ArrayBuffer(2))).resolves.toEqual('本文');
    expect(factory).toHaveBeenCalledTimes(2);
  });
});
