import { SHEET_HEADERS } from '../../../../src/domain/sheetsSchema';
import { saveSchemaVersion } from '../../../../src/features/schema/saveSchemaVersion';
import { getSchemaFieldsByVersion, listSchemaVersions } from '../../../../src/features/schema/schemaRepository';
import type { SchemaEditorRow } from '../../../../src/features/schema/types';
import type { GoogleApiDeps } from '../../../../src/lib/google/types';

test.each([
  { failedTab: 'SchemaFields', next: 2 },
  { failedTab: 'SchemaVersions', next: 3 },
])('$failedTab の追記に失敗しても現行版を保ち、再確定した版に前回の項目を混ぜない', async ({ failedTab, next }) => {
  const tabs: Record<string, string[][]> = {
    SchemaVersions: [[...SHEET_HEADERS.SchemaVersions], ['1', '', '1', 'user_edit', 't0', 'owner', '']],
    SchemaFields: [[...SHEET_HEADERS.SchemaFields], ['1', 'original', '1', 'methods', 'country']],
  };
  let failed = false;
  const google: GoogleApiDeps = {
    getAccessToken: async () => 't',
    fetch: async (input, init) => {
      const url = new URL(String(input));
      const path = decodeURIComponent(url.pathname);
      let json: unknown = {};
      if (path.endsWith('/values:batchGet')) {
        json = { valueRanges: url.searchParams.getAll('ranges').map((range) => {
          const [tab, cells] = range.split('!');
          const rows = tabs[tab!]!;
          if (cells === '1:1') return { values: rows.slice(0, 1) };
          if (cells === 'A2:A') return { values: rows.slice(1).map((row) => row.slice(0, 1)) };
          return { values: rows };
        }) };
      } else if (path.endsWith(':append')) {
        const tab = /\/values\/(\w+)!A1:append$/.exec(path)![1]!;
        if (!failed && tab === failedTab) {
          failed = true;
          throw new Error('追記失敗');
        }
        const body = JSON.parse(String(init?.body)) as { values: unknown[][] };
        tabs[tab]!.push(...body.values.map((row) => row.map(String)));
      } else if (path.endsWith('/values/SchemaFields')) {
        json = { values: tabs.SchemaFields };
      } else {
        throw new Error(`想定外の読み書き: ${path}`);
      }
      return { ok: true, json: async () => json } as Response;
    },
  };
  const confirm = (fieldName: string) => {
    const row: SchemaEditorRow = {
      fieldId: null, fieldName, fieldLabel: fieldName, section: 'methods', entityLevel: 'study',
      dataType: 'text', required: true, extractionInstruction: '原文どおり', aiGenerated: false,
      unit: null, allowedValues: null, example: null, note: null, maxQuotes: null,
      multiSelect: false, exclusiveValues: null, freeTextValues: null,
    };
    return saveSchemaVersion({
      spreadsheetId: 's', rows: [row], outcomes: [], listModeBefore: false, parentVersion: 1,
      protocolVersion: 1, createdByType: 'user_edit', createdBy: 'owner', note: null,
    }, { google, newUuid: () => fieldName });
  };

  await expect(confirm('first_attempt')).rejects.toThrow('追記失敗');
  expect((await listSchemaVersions('s', google))[0]?.schemaVersion).toBe(1);
  await confirm('second_attempt');
  expect((await listSchemaVersions('s', google)).map((version) => version.schemaVersion)).toEqual([next, 1]);
  const fields = await getSchemaFieldsByVersion('s', next, google);
  expect(fields.map((field) => field.fieldName)).toEqual(['second_attempt']);
});
