/** @jest-environment node */
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { spawn, type ChildProcess } from 'node:child_process';
import { usage } from '../../../src/cli/args';
import { main, openBrowser } from '../../../src/cli/main';
import { readInputs } from '../../../src/cli/inputs';
import { extractPdfPages } from '../../../src/cli/nodePdf';
import * as oauth from '../../../src/cli/oauth';
import * as documents from '../../../src/features/documents/importDocuments';
import { SCHEMA_IMPORT_MAX_BYTES } from '../../../src/features/schema/schemaTransfer';
import { createInitialState, createStore } from '../../../src/app/store';
import { confirmSchema } from '../../../src/app/services/schemaService';
import { importSchemaFile } from '../../../src/app/services/schemaTransferService';
import { listProtocols } from '../../../src/features/protocol/protocolRepository';
import { createProject } from '../../../src/features/project/createProject';
import * as uuid from '../../../src/utils/uuid';
import * as clock from '../../../src/utils/iso8601';

jest.mock('node:child_process', () => ({ spawn: jest.fn() }));
jest.mock('../../../src/app/ui/toast', () => ({ showToast: jest.fn() }));
jest.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  getDocument: ({ data }: { data: Uint8Array }) => ({
    promise: data[0] === 0
      ? Promise.reject(Object.assign(new Error('Password required'), { name: 'PasswordException' }))
      : data[0] === 255 ? Promise.reject(new Error('Invalid PDF structure.')) : Promise.resolve({
      numPages: data[0],
      getPage: async (page: number) => {
        if (data[1] === page) throw new Error('Invalid page');
        return {
          getViewport: () => ({ width: 100, height: 200 }),
          getTextContent: async () => ({
            items: data[1] === 0 ? [] : [{ str: 'A clinical trial of a new intervention for pain.' }],
          }),
          cleanup: jest.fn(),
        };
      },
    }),
    destroy: jest.fn(),
  }),
}));
jest.mock('mammoth', () => ({
  convertToHtml: ({ buffer }: { buffer: Buffer }, options: { transformDocument(value: unknown): void }) =>
    options.transformDocument({ type: 'text', value: buffer.toString() }),
}));

const { fakeGoogle, csv, schema } = jest.requireActual<{
  fakeGoogle(): { fetch: typeof fetch; state: { tabs: Record<string, string[][]>; calls: string[] } };
  csv: string;
  schema(field?: string): string;
}>('../../../tools/cli/fakeGoogle.cjs');

let dir: string;
let env: NodeJS.ProcessEnv;
let fake: ReturnType<typeof fakeGoogle>;
const file = (name: string) => path.join(dir, name);
const create = ['create', '--title', '  調査  '];
const plan = () => ['--protocol', file('plan.md'), '--schema', file('table.json')];
const full = () => [...create, '--pdf', file('a.pdf'), ...plan()];

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(tmpdir(), 'srde-'));
  env = { CLI_OAUTH_CLIENT_ID: 'desktop', CLI_OAUTH_CLIENT_SECRET: 'fake-secret', SRDE_CLI_CREDENTIALS_PATH: file('auth') };
  await oauth.saveCredentials(file('auth'), {
    client_id: 'desktop', refresh_token: 'fake-refresh', scope: oauth.OAUTH_SCOPES.join(' '), saved_at: '2026-12-29',
  });
  await fs.writeFile(file('a.pdf'), Buffer.of(1));
  await fs.writeFile(file('plan.md'), '\uFEFF計画');
  await fs.writeFile(file('table.json'), schema());
  fake = fakeGoogle();
  jest.spyOn(globalThis, 'fetch').mockImplementation(fake.fetch);
});

afterEach(async () => {
  jest.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

async function run(args: string[], environment = env) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(args, line => out.push(line), line => err.push(line), environment);
  return { code, out: out.join('\n'), err: err.join('\n') };
}

test('引数の誤りは理由を 1 行、続けて使い方を標準エラーへ出す', async () => {
  const cases: [string[], string][] = [
    [[], 'コマンドがありません'],
    [['export'], '知らないコマンドです: export'],
    [['create'], '--title が要ります'],
    [['create', '--title', ' '], '--title が要ります'],
    [['create', '--title'], '--title に値がありません'],
    [['create', '--title', '--pdf'], '--title に値がありません'],
    [[...create, '--pdf', ''], '--pdf に値がありません'],
    [[...create, 'extra'], '余分な引数です: extra'],
    [[...create, '--title', 'Y'], '--title が 2 回あります'],
    [[...create, '--json'], '知らないオプションです: --json'],
    [[...create, '--schema', 'x'], '--schema には --protocol が要ります'],
    [[...create, '--pdf=x'], '知らないオプションです: --pdf=x'],
    [[...create, '--dry-run', '--dry-run'], '--dry-run が 2 回あります'],
    [['import', 'sheet'], '--pdf が要ります'],
    [['import', '--pdf', 'p'], 'ID または URL が要ります'],
    [['import', 's', '--json'], '知らないオプションです: --json'],
    [['import', '?', '--pdf', 'p', '--dry-run'], 'スプレッドシートの ID または URL の形ではありません: ?'],
    [['status'], 'ID または URL が要ります'],
    [['status', 's', '-x'], '知らないオプションです: -x'],
    [['status', 's', '--dry-run'], '知らないオプションです: --dry-run'],
    [['status', 's', 't'], '余分な引数です: t'],
    [['status', 'a/b'], 'スプレッドシートの ID または URL の形ではありません: a/b'],
    [['status', 'a\r\nb'], 'スプレッドシートの ID または URL の形ではありません: a b'],
  ];
  for (const [args, reason] of cases) {
    expect(await run(args)).toEqual({ code: 2, out: '', err: `${reason}\n${usage}` });
  }
  expect(fetch).not.toHaveBeenCalled();
});

test('ヘルプ、手元の検査、環境変数不足では認証しない', async () => {
  expect(usage.split('\n')[0]).toBe('使い方: node tools/cli/run.mjs <コマンド>');
  expect(usage).toContain('npm run cli -- <コマンド> でも同じことができます。');
  const auth = jest.spyOn(oauth, 'createTokenProvider');
  const read = jest.spyOn(fs, 'readFile');
  for (const args of [['--help'], ['unknown', '-h'], ['status', 's', '--help']]) {
    expect(await run(args)).toEqual({ code: 0, out: expect.stringContaining('使い方'), err: '' });
  }
  const check = await run([...full(), '--dry-run']);
  expect(check.code).toBe(0);
  expect(check.out).toContain('plan.md: 2 文字');
  expect(check.out).toContain('項目 1 件、アウトカム 1 件');
  await fs.mkdir(file('nested'));
  await fs.writeFile(file('nested/ignore.pdf'), '');
  await fs.writeFile(file('B.PDF'), Buffer.of(21));
  for (const args of [create, ['import', 'https://docs.google.com/spreadsheets/d/a-b_1/edit']]) {
    const result = await run([...args, '--pdf', dir, '--dry-run']);
    expect(result.code).toBe(0);
    expect(result.out).toMatch(/B.PDF: 21 ページ[\s\S]*ページを指定し直す[\s\S]*a.pdf: 1 ページ/);
    if (args !== create) expect(result.out).toContain('照合はしていません');
  }
  await fs.writeFile(file('p.docx'), '本文');
  expect((await run([...create, '--protocol', file('p.docx'), '--dry-run'])).out).toContain('2 文字');
  for (const config of [{}, { CLI_OAUTH_CLIENT_ID: 'id' }]) {
    expect(await run(create, config)).toMatchObject({ code: 2, err: expect.stringContaining('tools/cli/README.md') });
  }
  expect(read.mock.calls.some(([name]) => name === file('auth'))).toBe(false);
  expect(auth).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  await expect(extractPdfPages()).rejects.toThrow('切り出せません');
});

test('途中のページが読めない PDF は通常実行でも dry-run でも通信前に拒否する', async () => {
  await fs.writeFile(file('broken.pdf'), Buffer.of(3, 2));
  for (const args of [create, ['import', 'sheet']]) {
    for (const flags of [[], ['--dry-run']]) {
      const result = await run([...args, '--pdf', file('broken.pdf'), ...flags]);
      expect(result.code).toBe(1);
      expect(result.err).toContain('broken.pdf: 本文を読み出せません（Invalid page）。');
    }
  }
  expect(fetch).not.toHaveBeenCalled();
});

test('画像だけの PDF も検査でき、dry-run では PDF を保持しない', async () => {
  await fs.writeFile(file('scan.pdf'), Buffer.of(2, 0));
  const print = jest.fn();
  const inputs = await readInputs({ command: 'create', title: '調査', id: '', pdf: dir, dryRun: true }, print);
  expect(print).toHaveBeenCalledWith(`${file('scan.pdf')}: 2 ページ`);
  expect(inputs.selections).toEqual([]);
});

test('全ファイルの問題をまとめて表示し、予約名も作成前に拒否する', async () => {
  await fs.writeFile(file('empty.pdf'), '');
  await fs.writeFile(file('locked.pdf'), Buffer.of(0));
  await fs.writeFile(file('broken.pdf'), Buffer.of(255));
  await fs.writeFile(file('bad.md'), Buffer.of(255));
  await fs.writeFile(file('table.json'), schema('n_documents'));
  const result = await run([...create, '--pdf', dir, '--protocol', file('bad.md'), '--schema', file('table.json')]);
  expect(result.code).toBe(1);
  for (const text of [
    'empty.pdf: 空の PDF です。', 'locked.pdf: パスワードで保護された PDF です。',
    'broken.pdf: PDF を開けません（Invalid PDF structure.）。', 'bad.md: UTF-8 として読めません。',
    'table.json', 'tab1.csv',
  ]) {
    expect(result.err).toContain(text);
  }
  expect(await run([...create, '--pdf', file('missing')])).toEqual({
    code: 1, out: '', err: `${file('missing')}: 見つかりません。`,
  });
  await fs.mkdir(file('empty'));
  await fs.writeFile(file('blank.markdown'), '  ');
  await fs.writeFile(file('empty.csv'), csv.split('\n')[0]!);
  await fs.writeFile(file('empty.json'), JSON.stringify({ ...JSON.parse(schema()), fields: [] }));
  await fs.writeFile(file('large.csv'), Buffer.alloc(SCHEMA_IMPORT_MAX_BYTES + 1));
  for (const args of [
    ['--pdf', file('empty')], ['--pdf', file('plan.md')],
    ['--protocol', file('blank.markdown')], ['--protocol', file('plan.md'), '--schema', file('large.csv')],
    ['--protocol', file('plan.md'), '--schema', file('plan.md')],
    ['--protocol', file('plan.md'), '--schema', file('empty.csv')],
    ['--protocol', file('plan.md'), '--schema', file('empty.json')],
  ]) expect((await run([...create, ...args])).code).toBe(1);
  expect(fetch).not.toHaveBeenCalled();
});

test('プロトコルだけを指定して作成すると表のデザインは保存しない', async () => {
  const result = await run([...create, '--protocol', file('plan.md')]);
  expect(result.code).toBe(0);
  expect(result.out).toContain('プロトコル v1');
  expect(result.out).not.toContain('表のデザイン');
  expect(fake.state.tabs.Protocol).toHaveLength(2);
  expect(fake.state.tabs.SchemaVersions).toHaveLength(1);
});

test.each(['csv', 'json'])('画面と CLI の保存行が一致する (%s)', async format => {
  jest.spyOn(clock, 'nowIso8601').mockReturnValue('2026-12-29T00:00:00Z');
  jest.spyOn(uuid, 'generateUuid').mockReturnValue('00000000-0000-4000-8000-000000000001');
  const name = 'table.' + format;
  const content = format === 'csv' ? csv : schema();
  await fs.writeFile(file(name), content);
  const result = await run([...create, '--protocol', file('plan.md'), '--schema', file(name)]);
  expect(result).toMatchObject({ code: 0, err: '' });
  const ui = fakeGoogle();
  const google = { fetch: ui.fetch, getAccessToken: async () => 'fake-access' };
  const { meta } = await createProject({ projectTitle: '調査', createdBy: 'me@example.org' }, google);
  const state = createInitialState();
  state.currentProject = { ...meta, name: meta.projectTitle };
  state.schema.versions = [];
  state.schema.currentFields = [];
  state.protocol.records = (await listProtocols('sheet', { ...google, fetch: fake.fetch }))
    .map(protocol => ({ ...protocol, rawTextInline: '計画' }));
  const store = createStore(state);
  await importSchemaFile(store, new File([content], name));
  await confirmSchema(store, {
    google, profile: { getProfileUserInfo: async () => ({ email: 'me@example.org', id: 'id' }) },
    buildProvider: jest.fn(), loadApiKey: jest.fn(),
  }, store.getState().schema.editorNoteDefault!);
  expect(ui.state.tabs.SchemaVersions).toHaveLength(2);
  expect(ui.state.tabs.SchemaOutcomes).toHaveLength(format === 'csv' ? 1 : 2);
  for (const tab of ['SchemaVersions', 'SchemaFields', 'SchemaOutcomes']) {
    expect(fake.state.tabs[tab]).toEqual(ui.state.tabs[tab]);
  }
});

test('コピーしたシートは Meta の読み込みで停止し、書き込まない', async () => {
  expect((await run(create)).code).toBe(0);
  const meta = fake.state.tabs.Meta!;
  meta[1]![meta[0]!.indexOf('spreadsheet_id')] = 'original';
  for (const args of [['import', 'sheet', '--pdf', file('a.pdf')], ['status', 'sheet', '--json']]) {
    fake.state.calls.length = 0;
    const result = await run(args);
    expect(result.code).toBe(1);
    expect(result.err).toContain('このシートは別のプロジェクトのコピーのようです。Meta に記録された ID（original）と、指定した ID（sheet）が違います。元のプロジェクトを使うときは、記録された ID を指定してください。');
    expect(fake.state.calls).toEqual([
      'POST /token', 'GET /oauth2/v3/userinfo', 'GET /v4/spreadsheets/sheet', 'GET /v4/spreadsheets/sheet/values/Meta',
    ]);
  }
});

test('重複を除き、追加分がなければ書き込まない', async () => {
  await fs.writeFile(file('b.pdf'), Buffer.of(1));
  const result = await run([...create, '--pdf', dir]);
  expect(result.code).toBe(0);
  expect(result.out).toContain('取り込み 1 件、スキップ 1 件');
  expect(result.out).toContain('内容が同一');
  fake.state.calls.length = 0;
  const again = await run(['import', 'sheet', '--pdf', dir]);
  expect(again.code).toBe(0);
  expect(again.out).toContain('取り込み 0 件、スキップ 2 件');
  expect(fake.state.calls.every(call => call === 'POST /token' || call.startsWith('GET '))).toBe(true);
  await fs.writeFile(file('c.pdf'), Buffer.of(2));
  expect((await run(['import', 'sheet', '--pdf', dir])).out).toContain('取り込み 1 件、スキップ 2 件');
});

test('取り込み中に判明した重複もスキップに数える', async () => {
  jest.spyOn(documents, 'importDocuments').mockResolvedValue({
    imported: [], importedStudies: [], failures: [], duplicateKeys: ['a.pdf'], previewFilenames: [],
  });
  expect((await run(full())).out).toContain('スキップ 1 件');
});

test('状況の取得では token 以外は GET だけを使う', async () => {
  expect((await run(create)).code).toBe(0);
  fake.state.calls.length = 0;
  const empty = await run(['status', 'sheet', '--json']);
  expect(JSON.parse(empty.out)).toMatchObject({
    title: '調査', documents: 0, protocol: { versions: 0, latestVersion: null, sourceFilename: null },
    schema: { versions: 0, fields: 0, latestVersion: null, protocolVersion: null },
  });
  const text = await run(['status', 'sheet']);
  expect(text.out).toContain('プロトコル 0 版、最新 v-、ファイル -');
  expect(text.out).toContain('表のデザイン 0 版、最新 v-、項目 0 件、プロトコル v-');
  expect(fake.state.calls.some(call => call.endsWith('/values/SchemaFields'))).toBe(false);
  expect(fake.state.calls.every(call => call === 'POST /token' || call.startsWith('GET '))).toBe(true);
  fake = fakeGoogle();
  jest.mocked(fetch).mockImplementation(fake.fetch);
  expect((await run(full())).code).toBe(0);
  fake.state.tabs.ExtractionRuns!.push(['r', 'pilot', '1', 'a,b', '', '', '', '', 'done'], ['s', 'pilot', '1', 'c', '', '', '', '', 'running']);
  for (const action of ['accept', 'undo', 'flag_consult']) {
    fake.state.tabs.Decisions!.push(['', '', 'a', '', '', '', 'human_with_ai', '1', action]);
  }
  fake.state.calls.length = 0;
  const report = await run(['status', '--json', 'sheet']);
  expect(report.err).toBe('');
  expect(JSON.parse(report.out)).toMatchObject({
    documents: 1, schema: { fields: 1 }, protocol: { sourceFilename: 'plan.md' },
    extraction: { completedRuns: 1, extractedStudies: 2, interruptedStudies: 1 }, decisions: { rows: 3, studies: 1 },
  });
  expect((await run(['status', 'sheet'])).out).toContain('取り消しと要相談の記録も含む');
  expect(fake.state.calls.every(call => call === 'POST /token' || call.startsWith('GET '))).toBe(true);
});

function failOnce(matches: (route: string, body: unknown) => boolean, response: Response) {
  const after: string[] = [];
  let stopped = false;
  jest.mocked(fetch).mockImplementation(async (url, init) => {
    const route = init?.method + ' ' + decodeURIComponent(new URL(String(url)).pathname);
    if (stopped) after.push(route);
    if (!stopped && matches(route, init?.body)) {
      stopped = true;
      return response;
    }
    return fake.fetch(url, init);
  });
  return after;
}

const failure = () => Response.json({ error: { message: '拒否 fake-secret fake-access fake-refresh https://example.org/private' } }, { status: 400 });

test.each([
  ['プロジェクト作成', 'documents', false],
  ['プロジェクト作成', 'PUT /v4/spreadsheets/sheet/values/Meta!A1', true],
  ['文献の保存', 'Documents!A1:append', true],
  ['プロトコルの保存', 'Protocol!A1:append', true],
  ['表のデザインの保存', 'SchemaFields!A1:append', true],
] as const)('%s の途中で停止して以後の書き込みをしない (%s)', async (stage, key, sheet) => {
  const after = failOnce((route, body) => key === 'documents'
    ? String(body).includes('"name":"documents"') : route.includes(key), failure());
  const result = await run(full());
  expect(result.code).toBe(1);
  expect(result.err).toContain(stage);
  expect(result.err).toContain('HTTP 400');
  expect(result.err).toContain('拒否');
  expect(result.err).not.toMatch(/fake-|private/);
  expect(result.err).toContain('folder_id: file2');
  expect(result.err).toContain('folder_url: https://drive.google.com/open?id=file2');
  expect(result.err).toContain('別のプロジェクト');
  if (sheet) {
    expect(result.err).toContain('spreadsheet_id: sheet');
    expect(result.err).toContain('url: https://docs.google.com/spreadsheets/d/sheet/edit');
  } else {
    expect(result.err).toContain('SR Data Extraction');
    expect(result.err).not.toContain('spreadsheet_id');
  }
  if (key === 'Documents!A1:append') expect(result.err).toContain('a.pdf (一覧への追記):');
  if (key.startsWith('SchemaFields')) {
    expect(result.err).toContain('プロトコル v1');
    expect(result.err).toContain('取り込み 1 件');
  }
  expect(after).toEqual([]);
});

test('応答を受け取れない場合は Drive の確認を案内する', async () => {
  failOnce(route => route === 'POST /drive/v3/files', new Response('invalid', { status: 500 }));
  const result = await run(create);
  expect(result.err).toContain('HTTP 500');
  expect(result.err).toContain('SR Data Extraction');
  expect(result.err).not.toContain('folder_url');
});

test('一部の PDF の失敗でも残りとプロトコル、表のデザインを保存する', async () => {
  await fs.writeFile(file('b.pdf'), Buffer.of(2));
  failOnce(route => route.includes('/upload/'), failure());
  const result = await run([...create, '--pdf', dir, ...plan()]);
  expect(result.code).toBe(1);
  expect(result.out).toContain('a.pdf (コピー): Google API HTTP 400: 拒否');
  expect(result.out).not.toMatch(/fake-|private/);
  expect(result.out).toContain('取り込み 1 件、スキップ 0 件、失敗 1 件');
  for (const tab of ['Documents', 'Protocol', 'SchemaVersions']) expect(fake.state.tabs[tab]).toHaveLength(2);
});

test('本文の抽出で失敗したファイルに段階と理由を表示する', async () => {
  jest.spyOn(documents, 'importDocuments').mockResolvedValue({
    imported: [], importedStudies: [], duplicateKeys: [], previewFilenames: [],
    failures: [{ key: file('a.pdf'), filename: 'a.pdf', stage: 'extract', detail: '読み取り失敗' }],
  });
  const result = await run([...create, '--pdf', file('a.pdf')]);
  expect(result.code).toBe(1);
  expect(result.out).toContain('a.pdf (本文の抽出): 読み取り失敗');
});

test('取り込みの通信エラーの文面も秘匿する', async () => {
  jest.mocked(fetch).mockImplementation(async (url, init) => {
    if (String(url).includes('/upload/')) throw new Error('切断 fake-secret');
    return fake.fetch(url, init);
  });
  const result = await run([...create, '--pdf', file('a.pdf')]);
  expect(result.out).toContain('切断');
  expect(result.out).not.toContain('fake-secret');
  expect(result.code).toBe(1);
});

test('StudyData の同期失敗は警告だけで済ませる', async () => {
  failOnce((route, body) => route.endsWith('/StudyData!A1') && String(body).includes('"design"'),
    Response.json({}, { status: 400 }));
  const result = await run(full());
  expect(result.code).toBe(0);
  expect(result.err).toContain('警告: StudyData');
});

test('権限不足の案内と再実行前の注意を表示する', async () => {
  for (const command of [['status', 'sheet', '--json'], ['import', 'sheet', '--pdf', file('a.pdf')]]) {
    failOnce(route => route.endsWith('/sheet'), new Response('', { status: 404 }));
    const result = await run(command);
    expect(result.code).toBe(1);
    expect(result.err).toContain('Google Cloud');
    if (command[0] === 'import') expect(result.err).toContain('再実行の前');
    else expect(result.out).toBe('');
  }
});

test('メールアドレスを取得できなければ何も作らない', async () => {
  for (const email of [null, '  ']) {
    const after = failOnce(route => route.endsWith('/userinfo'), Response.json({ email }));
    expect(await run(create)).toMatchObject({ code: 1, err: expect.stringContaining('メールアドレス') });
    expect(after).toEqual([]);
  }
});

test('既定の資格情報のパスと対話を許す初回の呼び出し', async () => {
  const getAccessToken = jest.fn().mockRejectedValue(new Error('停止'));
  const auth = jest.spyOn(oauth, 'createTokenProvider').mockReturnValue({ getAccessToken, formatError: () => '停止' });
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  await main(['-h']);
  expect(log).toHaveBeenCalled();
  await main(create, undefined, undefined, { ...env, SRDE_CLI_CREDENTIALS_PATH: '' });
  expect(error).toHaveBeenCalledWith('停止');
  expect(auth.mock.calls[0]![0].credentialsPath).toContain(path.join('.sr-data-extraction-plugin', 'cli-credentials.json'));
  expect(getAccessToken).toHaveBeenCalledWith(true);
});

test('ブラウザ起動は URL をシェルに渡さず、起動失敗を通知する', async () => {
  for (const platform of ['darwin', 'linux', 'win32'] as const) {
    const child = Object.assign(new EventEmitter(), { unref: jest.fn() });
    jest.mocked(spawn).mockReturnValue(child as unknown as ChildProcess);
    const result = openBrowser('https://example.org', platform);
    child.emit('exit', 0);
    await result;
    expect(child.unref).toHaveBeenCalled();
  }
  const child = Object.assign(new EventEmitter(), { unref: jest.fn() });
  jest.mocked(spawn).mockReturnValue(child as unknown as ChildProcess);
  const result = openBrowser('https://example.org');
  child.emit('exit', 1);
  await expect(result).rejects.toBeUndefined();
});
