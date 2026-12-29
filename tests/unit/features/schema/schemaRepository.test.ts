import {
  appendSchemaFields,
  appendSchemaVersion,
  getNextSchemaVersion,
  getSchemaFieldsByVersion,
  listSchemaVersions,
} from '../../../../src/features/schema/schemaRepository';
import { SHEET_HEADERS } from '../../../../src/domain/sheetsSchema';
import { appendRow, appendRows, getBatchValues, getSheetValues, updateRow } from '../../../../src/lib/google/sheets';
import type { SchemaField } from '../../../../src/domain/schemaField';

jest.mock('../../../../src/lib/google/sheets', () => ({
  appendRow: jest.fn(),
  appendRows: jest.fn(),
  getSheetValues: jest.fn(),
  getBatchValues: jest.fn(),
  updateRow: jest.fn(),
}));

const appendRowMock = appendRow as jest.MockedFunction<typeof appendRow>;
const appendRowsMock = appendRows as jest.MockedFunction<typeof appendRows>;
const getSheetValuesMock = getSheetValues as jest.MockedFunction<typeof getSheetValues>;

const deps = { fetch: jest.fn() as unknown as typeof fetch, getAccessToken: async () => 't' };
const VERSIONS_HEADER = [...SHEET_HEADERS.SchemaVersions];
const FIELDS_HEADER = [...SHEET_HEADERS.SchemaFields];

function versionRow(overrides: Record<string, string> = {}): string[] {
  const defaults: Record<string, string> = {
    schema_version: '1',
    parent_version: '',
    protocol_version: '1',
    created_by_type: 'ai_draft',
    created_at: '2026-07-02T00:00:00Z',
    created_by: 'tester@example.com',
    note: '',
  };
  return VERSIONS_HEADER.map((key) => overrides[key] ?? defaults[key] ?? '');
}

function fieldRow(overrides: Record<string, string> = {}): string[] {
  const defaults: Record<string, string> = {
    schema_version: '1',
    field_id: 'f-1',
    field_index: '1',
    section: 'methods',
    field_name: 'study_design',
    field_label: '研究デザイン',
    entity_level: 'study',
    data_type: 'enum',
    unit: '',
    allowed_values: 'rct|observational',
    required: 'TRUE',
    extraction_instruction: 'Report the design.',
    example: 'RCT',
    ai_generated: 'TRUE',
    note: '',
  };
  return FIELDS_HEADER.map((key) => overrides[key] ?? defaults[key] ?? '');
}

const FIELD: SchemaField = {
  maxQuotes: null,
  multiSelect: null,
  schemaVersion: 2,
  fieldId: 'f-9',
  fieldIndex: 3,
  section: 'outcomes',
  fieldName: 'outcome_events',
  fieldLabel: 'イベント数',
  entityLevel: 'outcome_result',
  dataType: 'integer',
  unit: null,
  allowedValues: null,
  required: true,
  extractionInstruction: 'Report events per arm.',
  example: null,
  aiGenerated: false,
  note: null,
};

test.each(['FALSE', 'false', '', 'TRUE', 'true', ' TrUe '])('計算許可 %s の読み書き', async (cell) => {
  getSheetValuesMock.mockResolvedValue([FIELDS_HEADER, fieldRow({ allow_derivation: cell })]);
  const fields = await getSchemaFieldsByVersion('s', 1, deps);
  expect(fields[0]?.allowDerivation).toBe(cell.trim().toLowerCase() === 'true');
  jest.mocked(getBatchValues).mockResolvedValue([[FIELDS_HEADER.slice(0, 19)]]);
  await appendSchemaFields('s', fields, deps);
  expect(updateRow).toHaveBeenCalledWith('s', 'SchemaFields', 1, FIELDS_HEADER.slice(0, 20), deps);
  expect(appendRowsMock.mock.calls[0]?.[2][0]?.[19]).toBe(cell.trim().toLowerCase() === 'true');
});

test('計算許可の列が無い旧形式は OFF と読む', async () => {
  getSheetValuesMock.mockResolvedValue([FIELDS_HEADER.slice(0, 19), fieldRow().slice(0, 19)]);
  expect((await getSchemaFieldsByVersion('s', 1, deps))[0]?.allowDerivation).toBe(false);
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getBatchValues).mockResolvedValue([[FIELDS_HEADER]]);
});

describe('getNextSchemaVersion', () => {
  test('ヘッダーのみなら 1、既存があれば最大 + 1（壊れた行は無視）', async () => {
    jest.mocked(getBatchValues).mockResolvedValue([[], []]);
    await expect(getNextSchemaVersion('sheet-1', deps)).resolves.toBe(1);

    jest.mocked(getBatchValues).mockResolvedValue([[['2'], ['x'], []], [['1']]]);
    await expect(getNextSchemaVersion('sheet-1', deps)).resolves.toBe(3);
  });

  test('項目だけが残った版の番号を再利用しない', async () => {
    jest.mocked(getBatchValues).mockResolvedValue([[['1']], [['1'], ['3']]]);
    await expect(getNextSchemaVersion('sheet-1', deps)).resolves.toBe(4);
    expect(getBatchValues).toHaveBeenCalledTimes(1);
    expect(getBatchValues).toHaveBeenCalledWith('sheet-1', ['SchemaVersions!A2:A', 'SchemaFields!A2:A'], deps);
  });
});

describe('appendSchemaVersion / appendSchemaFields', () => {
  test('SchemaVersions は列順どおり 1 行追記する', async () => {
    await appendSchemaVersion(
      'sheet-1',
      {
        schemaVersion: 2,
        parentVersion: 1,
        protocolVersion: 3,
        createdByType: 'user_edit',
        createdAt: '2026-07-02T01:00:00Z',
        createdBy: 'tester@example.com',
        note: '単位を修正',
      },
      deps,
    );
    expect(appendRowMock).toHaveBeenCalledWith(
      'sheet-1',
      'SchemaVersions',
      [2, 1, 3, 'user_edit', '2026-07-02T01:00:00Z', 'tester@example.com', '単位を修正'],
      deps,
    );
  });

  test('SchemaVersions の null 列（parent / note）は null のまま追記する', async () => {
    await appendSchemaVersion(
      'sheet-1',
      {
        schemaVersion: 1,
        parentVersion: null,
        protocolVersion: 1,
        createdByType: 'ai_draft',
        createdAt: '2026-07-02T00:00:00Z',
        createdBy: '',
        note: null,
      },
      deps,
    );
    expect(appendRowMock).toHaveBeenCalledWith(
      'sheet-1',
      'SchemaVersions',
      [1, null, 1, 'ai_draft', '2026-07-02T00:00:00Z', '', null],
      deps,
    );
  });

  test('SchemaFields は全項目をまとめて追記する（null 維持・列順固定）', async () => {
    await appendSchemaFields('sheet-1', [FIELD], deps);
    expect(appendRowsMock).toHaveBeenCalledWith(
      'sheet-1',
      'SchemaFields',
      [
        [
          2,
          'f-9',
          3,
          'outcomes',
          'outcome_events',
          'イベント数',
          'outcome_result',
          'integer',
          null,
          null,
          true,
          'Report events per arm.',
          null,
          false,
          null,
          null,
          null,
          null,
          null,
          false,
          null,
        ],
      ],
      deps,
    );
  });
});

describe('listSchemaVersions', () => {
  test('データ行が無ければ []', async () => {
    jest.mocked(getBatchValues).mockResolvedValue([[VERSIONS_HEADER], []]);
    await expect(listSchemaVersions('sheet-1', deps)).resolves.toEqual([]);
  });

  test('全行を SchemaVersion へ変換し降順で返す（空 parent は null・未知 type はフォールバック）', async () => {
    jest.mocked(getBatchValues).mockResolvedValue([[
      VERSIONS_HEADER,
      versionRow({ schema_version: '1', created_by_type: 'pilot_revision' }),
      versionRow({
        schema_version: '2',
        parent_version: '1',
        created_by_type: 'unknown',
        note: '改訂',
      }),
    ], [['1'], ['2']]]);
    const versions = await listSchemaVersions('sheet-1', deps);
    expect(versions.map((v) => v.schemaVersion)).toEqual([2, 1]);
    expect(versions[1]?.createdByType).toBe('pilot_revision');
    expect(versions[0]).toEqual({
      outcomesPerRequest: null,
      schemaVersion: 2,
      parentVersion: 1,
      protocolVersion: 1,
      createdByType: 'ai_draft', // 未知値のフォールバック
      createdAt: '2026-07-02T00:00:00Z',
      createdBy: 'tester@example.com',
      note: '改訂',
    });
    expect(versions[1]?.parentVersion).toBeNull();
  });

  test('数値でない版の行は外し、版番号以外の欠損セルは補う', async () => {
    jest.mocked(getBatchValues).mockResolvedValue([[VERSIONS_HEADER, ['x'], [], ['1']], [['x'], [], ['01']]]);
    const versions = await listSchemaVersions('sheet-1', deps);
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ schemaVersion: 1, protocolVersion: 0, note: null });
  });

  test('項目のない最新版を読み飛ばし、版と項目を一度に読む', async () => {
    jest.mocked(getBatchValues).mockResolvedValue([[VERSIONS_HEADER, versionRow(), versionRow({ schema_version: '2' })], [['1']]]);
    const versions = await listSchemaVersions('sheet-1', deps);
    expect(versions.map((version) => version.schemaVersion)).toEqual([1]);
    expect(getBatchValues).toHaveBeenCalledTimes(1);
    expect(getBatchValues).toHaveBeenCalledWith('sheet-1', ['SchemaVersions', 'SchemaFields!A2:A'], deps);
    expect(getSheetValuesMock).not.toHaveBeenCalled();
  });
});

describe('getSchemaFieldsByVersion', () => {
  test('データ行が無ければ []', async () => {
    getSheetValuesMock.mockResolvedValue([FIELDS_HEADER]);
    await expect(getSchemaFieldsByVersion('sheet-1', 1, deps)).resolves.toEqual([]);
  });

  test('指定版だけを field_index 昇順で返す（bool / null / enum フォールバックの変換込み）', async () => {
    getSheetValuesMock.mockResolvedValue([
      FIELDS_HEADER,
      fieldRow({ field_index: '2', field_name: 'country', data_type: 'x', entity_level: 'x' }),
      fieldRow({ field_index: '1' }),
      fieldRow({ field_index: '3', field_name: 'arm_name', entity_level: 'arm' }),
      fieldRow({ field_index: '4', field_name: 'events', entity_level: 'outcome_result' }),
      fieldRow({ field_index: '5', field_name: 'rob_d1', entity_level: 'rob_domain' }),
      fieldRow({ schema_version: '2', field_name: 'other_version' }),
      ['x'],
    ]);
    const fields = await getSchemaFieldsByVersion('sheet-1', 1, deps);
    expect(fields.map((f) => f.fieldName)).toEqual([
      'study_design',
      'country',
      'arm_name',
      'events',
      'rob_d1',
    ]);
    expect(fields.map((f) => f.entityLevel)).toEqual([
      'study',
      'study',
      'arm',
      'outcome_result',
      'rob_domain',
    ]);
    expect(fields[0]).toEqual({
      maxQuotes: null,
      allowDerivation: false,
      consistencyRole: null,
      multiSelect: null,
      schemaVersion: 1,
      fieldId: 'f-1',
      fieldIndex: 1,
      section: 'methods',
      fieldName: 'study_design',
      fieldLabel: '研究デザイン',
      entityLevel: 'study',
      dataType: 'enum',
      unit: null,
      allowedValues: 'rct|observational',
      required: true,
      extractionInstruction: 'Report the design.',
      example: 'RCT',
      aiGenerated: true,
      note: null,
    });
    // 未知の data_type / entity_level はフォールバック
    expect(fields[1]).toMatchObject({ dataType: 'text', entityLevel: 'study' });
  });

  test('version セル以外が欠けた行（短い行）は空値として変換する', async () => {
    getSheetValuesMock.mockResolvedValue([FIELDS_HEADER, ['1']]);
    const fields = await getSchemaFieldsByVersion('sheet-1', 1, deps);
    expect(fields[0]).toMatchObject({
      schemaVersion: 1,
      fieldIndex: 0, // 数値にならない field_index は 0 に倒す
      fieldName: '',
      required: false,
      unit: null,
    });
  });

  test('schema_version が数値にならない行・完全に空の行はどの版にも一致しない', async () => {
    getSheetValuesMock.mockResolvedValue([
      FIELDS_HEADER,
      fieldRow({ schema_version: 'z', field_index: 'y' }),
      [],
    ]);
    await expect(getSchemaFieldsByVersion('sheet-1', 0, deps)).resolves.toEqual([]);
  });
});

describe('max_quotes の後方互換', () => {
  test('旧ヘッダで OFF なら 15 列のまま追記する', async () => {
    jest.mocked(getBatchValues).mockResolvedValue([[FIELDS_HEADER.slice(0, 15)]]);
    await appendSchemaFields('s', [FIELD], deps);
    expect(updateRow).not.toHaveBeenCalled();
    expect(appendRowsMock.mock.calls[0]?.[2][0]).toHaveLength(15);
  });
  test.each([15, 16])('ON の保存で %p 列ヘッダを必要なときだけ拡張する', async (length) => {
    jest.mocked(getBatchValues).mockResolvedValue([[FIELDS_HEADER.slice(0, length)]]);
    await appendSchemaFields('s', [{ ...FIELD, dataType: 'text', maxQuotes: 10 }], deps);
    expect(updateRow).toHaveBeenCalledTimes(length === 15 ? 1 : 0);
    expect(appendRowsMock.mock.calls[0]?.[2][0]?.[15]).toBe(10);
  });
  test.each([[], [[]], [[['wrong']]], [[ [...FIELDS_HEADER.slice(0, 15), 'wrong'] ]]].map((headers) => ({ headers })))('不正ヘッダを拒否する %p', async ({ headers }) => {
    jest.mocked(getBatchValues).mockResolvedValue(headers as string[][][]);
    await expect(appendSchemaFields('s', [FIELD], deps)).rejects.toThrow('SchemaFields');
  });
  test.each(['', '2.5', 'bad', '10', '  '])('上限セル %p を読む', async (value) => {
    getSheetValuesMock.mockResolvedValue([FIELDS_HEADER, fieldRow({ max_quotes: value })]);
    expect((await getSchemaFieldsByVersion('s', 1, deps))[0]?.maxQuotes).toBe(value === '10' ? 10 : null);
  });
  test('旧 15 列の行は OFF', async () => {
    getSheetValuesMock.mockResolvedValue([FIELDS_HEADER.slice(0, 15), fieldRow().slice(0, 15)]);
    expect((await getSchemaFieldsByVersion('s', 1, deps))[0]?.maxQuotes).toBeNull();
  });
});


describe('複数選択のシート互換', () => {
  test.each([15, 16, 19])('単一選択は既存 %i 列を維持する', async (width) => {
    jest.mocked(getBatchValues).mockResolvedValue([[FIELDS_HEADER.slice(0, width)]]);
    await appendSchemaFields('s', [FIELD], deps);
    expect(updateRow).not.toHaveBeenCalled();
    expect(appendRowsMock.mock.calls[0]?.[2][0]).toHaveLength(width);
  });
  test('複数引用だけなら 16 列までしか拡張しない', async () => {
    jest.mocked(getBatchValues).mockResolvedValue([[FIELDS_HEADER.slice(0, 15)]]);
    await appendSchemaFields('s', [{ ...FIELD, maxQuotes: 3 }], deps);
    expect(updateRow).toHaveBeenCalledWith('s', 'SchemaFields', 1, FIELDS_HEADER.slice(0, 16), deps);
    expect(appendRowsMock.mock.calls[0]?.[2][0]).toHaveLength(16);
  });
  test.each([15, 16, 17, 18, 19])('複数選択は %i 列から必要時だけ拡張する', async (width) => {
    jest.mocked(getBatchValues).mockResolvedValue([[FIELDS_HEADER.slice(0, width)]]);
    await appendSchemaFields('s', [
      { ...FIELD, multiSelect: { exclusiveValues: ['NA', 'unclear'], freeTextValues: ['Other'] } },
      { ...FIELD, multiSelect: { exclusiveValues: [], freeTextValues: [] } },
    ], deps);
    expect(updateRow).toHaveBeenCalledTimes(width < 19 ? 1 : 0);
    expect(appendRowsMock.mock.calls[0]?.[2].map((row) => row.slice(16))).toEqual([
      [true, 'NA|unclear', 'Other'], [true, null, null],
    ]);
  });
  test.each([15, 16, 19])('%i 列から一致した範囲だけ読み込む', async (width) => {
    getSheetValuesMock.mockResolvedValue([FIELDS_HEADER.slice(0, width), fieldRow({
      max_quotes: '3', multi_select: 'TRUE', exclusive_values: ' NA |NA|unclear', free_text_values: 'Other',
    })]);
    const [field] = await getSchemaFieldsByVersion('s', 1, deps);
    expect(field?.maxQuotes).toBe(width >= 16 ? 3 : null);
    expect(field?.multiSelect).toEqual(width === 19 ? { exclusiveValues: ['NA', 'unclear'], freeTextValues: ['Other'] } : null);
  });
  test('途中の不一致以降は読まず、書き込みは拒否する', async () => {
    const header = [...FIELDS_HEADER];
    header[17] = 'wrong';
    getSheetValuesMock.mockResolvedValue([header, fieldRow({ multi_select: 'TRUE', exclusive_values: 'NA', free_text_values: 'Other' })]);
    expect((await getSchemaFieldsByVersion('s', 1, deps))[0]?.multiSelect).toEqual({ exclusiveValues: [], freeTextValues: [] });
    jest.mocked(getBatchValues).mockResolvedValue([[header]]);
    await expect(appendSchemaFields('s', [FIELD], deps)).rejects.toThrow('18 列目');
  });
});


test('先頭15列のヘッダが異なっても従来の位置で読み取る', async () => {
  getSheetValuesMock.mockResolvedValue([['different', ...FIELDS_HEADER.slice(1)], fieldRow({ note: '保持する注記' })]);
  expect((await getSchemaFieldsByVersion('sheet-1', 1, deps))[0]).toMatchObject({
    fieldId: 'f-1', note: '保持する注記', allowedValues: 'rct|observational',
  });
});

test('22列目以降の利用者追加列は検査せず空セルを追記する', async () => {
  jest.mocked(getBatchValues).mockResolvedValue([[[...FIELDS_HEADER, 'custom', 'another']]]);
  await appendSchemaFields('sheet-1', [FIELD], deps);
  expect(appendRowsMock.mock.calls[0]?.[2][0]).toHaveLength(23);
  expect(appendRowsMock.mock.calls[0]?.[2][0]?.slice(21)).toEqual([null, null]);
  expect(updateRow).not.toHaveBeenCalled();
});

test.each([15, 16])('旧版の設定プロパティがない項目では %i 列のヘッダを拡張しない', async (width) => {
  const { multiSelect: _omit, ...legacy } = FIELD;
  void _omit;
  jest.mocked(getBatchValues).mockResolvedValue([[FIELDS_HEADER.slice(0, width)]]);
  await appendSchemaFields('sheet-1', [legacy as SchemaField], deps);
  expect(updateRow).not.toHaveBeenCalled();
  expect(appendRowsMock.mock.calls[0]?.[2][0]).toHaveLength(width);
});

describe('版ごとのアウトカムの小分け設定', () => {
  const version = {
    schemaVersion: 1, parentVersion: null, protocolVersion: 1, createdByType: 'user_edit' as const,
    createdAt: 'now', createdBy: 'owner', note: null,
  };
  const cells = [1, null, 1, 'user_edit', 'now', 'owner', null];

  test.each([null, undefined])('オフ（%p）はヘッダを読まず従来の 7 列だけ追記する', async (outcomesPerRequest) => {
    await appendSchemaVersion('s', { ...version, outcomesPerRequest }, deps);
    expect(getBatchValues).not.toHaveBeenCalled();
    expect(updateRow).not.toHaveBeenCalled();
    expect(appendRow).toHaveBeenCalledTimes(1);
    expect(appendRow).toHaveBeenCalledWith('s', 'SchemaVersions', cells, deps);
  });

  test.each([7, 8])('オンは %i 列のヘッダを確認し、必要なら拡張して 8 列追記する', async (width) => {
    jest.mocked(getBatchValues).mockResolvedValue([[VERSIONS_HEADER.slice(0, width)]]);
    await appendSchemaVersion('s', { ...version, outcomesPerRequest: 2 }, deps);
    expect(getBatchValues).toHaveBeenCalledWith('s', ['SchemaVersions!1:1'], deps);
    expect(updateRow).toHaveBeenCalledTimes(width === 7 ? 1 : 0);
    if (width === 7) {
      expect(updateRow).toHaveBeenCalledWith('s', 'SchemaVersions', 1, VERSIONS_HEADER, deps);
    }
    expect(appendRow).toHaveBeenCalledWith('s', 'SchemaVersions', [...cells, 2], deps);
  });

  test('8 列目が別の見出しなら書き込まない', async () => {
    jest.mocked(getBatchValues).mockResolvedValue([[[...VERSIONS_HEADER.slice(0, 7), 'other']]]);
    await expect(appendSchemaVersion('s', { ...version, outcomesPerRequest: 2 }, deps))
      .rejects.toThrow('SchemaVersions のヘッダ 8 列目が "outcomes_per_request" ではありません');
    expect(appendRow).not.toHaveBeenCalled();
    expect(updateRow).not.toHaveBeenCalled();
  });

  test.each([{ extra: [] }, { extra: ['other'] }])('8 列目の見出しが欠落か不一致なら全版で無視する（$extra）', async ({ extra }) => {
    jest.mocked(getBatchValues).mockResolvedValue([[
      [...VERSIONS_HEADER.slice(0, 7), ...extra],
      versionRow({ schema_version: '1', outcomes_per_request: '2' }),
      versionRow({ schema_version: '2', outcomes_per_request: '5' }),
    ], [['1'], ['2']]]);
    expect((await listSchemaVersions('s', deps)).map((row) => row.outcomesPerRequest)).toEqual([null, null]);
  });

  test('先頭 7 列の不一致や欠落なら書き込まない', async () => {
    for (const headers of [[], [[['wrong']]]]) {
      jest.mocked(getBatchValues).mockResolvedValue(headers);
      await expect(appendSchemaVersion('s', { ...version, outcomesPerRequest: 2 }, deps))
        .rejects.toThrow('SchemaVersions のヘッダ 1 列目が "schema_version" ではありません');
    }
    expect(appendRow).not.toHaveBeenCalled();
    expect(updateRow).not.toHaveBeenCalled();
  });

  test('自動の設定は文字列で追記する', async () => {
    jest.mocked(getBatchValues).mockResolvedValue([[[...VERSIONS_HEADER]]]);
    await appendSchemaVersion('s', { ...version, outcomesPerRequest: 'auto' }, deps);
    expect(appendRow).toHaveBeenCalledWith('s', 'SchemaVersions', [...cells, 'auto'], deps);
  });

  test.each([['auto', 'auto'], ['AUTO', null], ['0', null], ['2', 2], ['1', 1], ['', null], ['2x', null], ['1.5', null], ['-1', null]] as const)(
    '設定セル %s の読み込み', async (cell, size) => {
      jest.mocked(getBatchValues).mockResolvedValue([[VERSIONS_HEADER, versionRow({ outcomes_per_request: cell })], [['1']]]);
      expect((await listSchemaVersions('s', deps))[0]?.outcomesPerRequest).toBe(size);
    },
  );
});

test('明示した役割があれば 21 列に拡張し、群とともに読み戻す', async () => {
  const consistencyRole = { role: 'events', group: 2 } as const;
  jest.mocked(getBatchValues).mockResolvedValue([[FIELDS_HEADER.slice(0, 20)]]);
  await appendSchemaFields('s', [{ ...FIELD, consistencyRole }], deps);
  expect(updateRow).toHaveBeenCalledWith('s', 'SchemaFields', 1, FIELDS_HEADER, deps);
  const row = appendRowsMock.mock.calls[0]![2][0]!;
  expect(row).toHaveLength(21);
  expect(row[20]).toBe('events:2');
  getSheetValuesMock.mockResolvedValue([FIELDS_HEADER, row.map((value) => String(value ?? ''))]);
  expect((await getSchemaFieldsByVersion('s', 2, deps))[0]?.consistencyRole).toEqual(consistencyRole);
});

test('役割の列なし・短い行・読めない指定は未設定とする', async () => {
  const row = fieldRow({ consistency_role: 'mean' });
  getSheetValuesMock.mockResolvedValue([FIELDS_HEADER.slice(0, 20), row, row.slice(0, 15)]);
  expect((await getSchemaFieldsByVersion('s', 1, deps)).map((field) => field.consistencyRole)).toEqual([null, null]);
  getSheetValuesMock.mockResolvedValue([FIELDS_HEADER, fieldRow({ consistency_role: 'mean:3' }), row.slice(0, 20)]);
  expect((await getSchemaFieldsByVersion('s', 1, deps)).map((field) => field.consistencyRole)).toEqual([null, null]);
});
