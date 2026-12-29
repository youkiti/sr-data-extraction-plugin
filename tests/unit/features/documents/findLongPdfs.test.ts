import { findLongPdfs } from '../../../../src/features/documents/findLongPdfs';
import { getFileBinary } from '../../../../src/lib/google/drive';

jest.mock('../../../../src/lib/google/drive');

test('取得・解放を順に行い、20 ページと失敗を除き、21 ページから確認する', async () => {
  const google = { fetch: jest.fn(), getAccessToken: jest.fn() };
  const original = new ArrayBuffer(10);
  const events: string[] = [];
  const loadPdf = jest.fn(async (data: ArrayBuffer) => {
    expect(data).not.toBe(original);
    events.push('開く');
    if (data.byteLength === 0) throw new Error('破損');
    return {
      numPages: data.byteLength,
      getPage: jest.fn(),
      destroy: async () => { events.push('解放'); },
    };
  });
  jest.mocked(getFileBinary).mockRejectedValueOnce(new Error('取得失敗')).mockResolvedValueOnce(new ArrayBuffer(21));
  const drive = (key: string) => ({ key, filename: key, sourceFileId: key, source: { kind: 'drive' as const, fileId: key } });
  const local = (key: string, data: ArrayBuffer) => ({ key, filename: key, sourceFileId: null, source: { kind: 'local' as const, data } });
  const result = await findLongPdfs([
    local('短', original), local('境界', new ArrayBuffer(20)), drive('失敗'), local('破損', new ArrayBuffer(0)), drive('長'),
  ], { google, loadPdf }, (key, status) => events.push(key + status));
  expect(result).toEqual([{ key: '長', filename: '長', total: 21 }]);
  expect(getFileBinary).toHaveBeenCalledWith('長', google);
  expect(loadPdf.mock.calls[0]?.[0]).not.toBe(original);
  expect(events).toEqual([
    '短check', '開く', '解放', '短queued', '境界check', '開く', '解放', '境界queued',
    '失敗check', '失敗queued', '破損check', '開く', '破損queued', '長check', '開く', '解放', '長queued',
  ]);
});
