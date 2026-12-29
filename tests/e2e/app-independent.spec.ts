// 独立二重レビュー機能（issue #44 / docs/design-independent-dual-review.md）PR 2 の E2E。
// mode②（reviewer_independent）を seam で注入し、
//   ①検証画面に Evidence 由来表示（quote / ハイライト / accept ボタン）が一切出ないこと
//   ②値の直接入力 → StudyData / ResultsData の human_independent 行 upsert + Decisions 追記の実弾検証
//   ③axe
// を確認する。加えて counts を一切注入しない（reviewer 系ロールは loadProgressCounts を読まない盲検の
// ため常に初期値 0）ことで、guards.ts の永久ブロックバグ修正が本番相当の状態で効いていることも
// 併せて実証する。Picker はホスト済みページ + externally_connectable のため E2E 対象外（他 spec と同じ方針）
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { SHEET_HEADERS } from '../../src/domain/sheetsSchema';
import { batchValues, createSheetsDataStore } from './helpers/sheetsStore';

const PROJECT = {
  projectId: 'e2e-project',
  spreadsheetId: 'e2e-sheet',
  driveFolderId: 'e2e-folder',
  name: 'E2E プロジェクト',
};

/** app 実行に必要な最小 chrome API モック（Picker 関連の外部メッセージングは含めない） */
async function installChromeStub(page: Page, email: string): Promise<void> {
  await page.addInitScript((userEmail) => {
    const win = window as unknown as Record<string, unknown>;
    win.chrome = {
      storage: {
        local: {
          get: async () => ({}),
          set: async () => undefined,
          remove: async () => undefined,
        },
      },
      runtime: {
        id: 'e2e-extension-id',
        getURL: (p: string) => `/${p}`,
        // 認証は SW ブローカーへの sendMessage 経由（issue #129）
        sendMessage: async (msg: { type?: string }) => {
          if (msg?.type === 'auth:get-token') return { ok: true, token: 'e2e-token' };
          if (msg?.type === 'auth:get-email') return { ok: true, email: userEmail };
          return { ok: true };
        },
      },
      tabs: { create: async () => ({ id: 1 }) },
      identity: {
        getProfileUserInfo: (_opts: unknown, cb: (info: unknown) => void) => {
          cb({ email: userEmail, id: '1' });
        },
      },
    };
  }, email);
}

const SCHEMA_VERSIONS_HEADERS = [...SHEET_HEADERS.SchemaVersions];
const SCHEMA_VERSION_ROW = ['1', '', '1', 'ai_draft', 't0', 'owner@example.com', ''];

const SCHEMA_FIELDS_HEADERS = [
  'schema_version', 'field_id', 'field_index', 'section', 'field_name', 'field_label',
  'entity_level', 'data_type', 'unit', 'allowed_values', 'required', 'extraction_instruction',
  'example', 'ai_generated', 'note',
];
const STUDY_FIELD_ROW = [
  '1', 'f-total', '1', 'results', 'mortality_pct', '死亡率', 'study', 'text', '', '',
  'TRUE', 'Report overall mortality.', '', 'FALSE', '',
];

const DECISIONS_HEADERS = [...SHEET_HEADERS.Decisions];
const STUDY_DATA_HEADERS = [...SHEET_HEADERS.StudyData];
const RESULTS_DATA_HEADERS = [...SHEET_HEADERS.ResultsData];

interface RouteRecorder {
  /** GET 以外（append / batchUpdate 等）の書き込み URL */
  appendUrls: string[];
  /** 実際にリクエストされた GET URL（Evidence / ExtractionRuns が読まれないことの検証に使う） */
  getUrls: string[];
  /** StudyData への書き込みリクエストの生 body（annotator_type の実値検証に使う） */
  studyDataBodies: string[];
}

async function setupRoutes(
  page: Page,
  options: { schemaRows?: string[][]; decisionsRows?: string[][] } = {},
): Promise<RouteRecorder> {
  const appendUrls: string[] = [];
  const getUrls: string[] = [];
  const studyDataBodies: string[] = [];
  // StudyData / ResultsData をステートフルにする（issue #252: 判定 2 件目以降の偽競合対策）
  const store = createSheetsDataStore({
    studyHeader: STUDY_DATA_HEADERS,
    resultsHeader: RESULTS_DATA_HEADERS,
  });

  await page.route('https://sheets.googleapis.com/**', async (route) => {
    const url = decodeURIComponent(route.request().url());
    if (route.request().method() === 'GET') {
      getUrls.push(url);
      if (url.includes('fields=sheets.properties.title')) {
        // ArmStructures タブなし（v0.7 より前の既存プロジェクト）→ 未確定（空）として読める
        const titles = ['Meta', 'Documents', 'Studies', 'SchemaVersions', 'SchemaFields', 'Decisions'];
        await route.fulfill({ json: { sheets: titles.map((title) => ({ properties: { title } })) } });
      } else if (url.includes('values:batchGet') && url.includes('SchemaVersions')) {
        await route.fulfill({ json: batchValues(route.request(), {
          SchemaVersions: [SCHEMA_VERSIONS_HEADERS, SCHEMA_VERSION_ROW],
          SchemaFields: [SCHEMA_FIELDS_HEADERS, ...(options.schemaRows ?? [STUDY_FIELD_ROW])],
        }) });
      } else if (url.includes('/values/SchemaVersions')) {
        await route.fulfill({ json: { values: [SCHEMA_VERSIONS_HEADERS, SCHEMA_VERSION_ROW] } });
      } else if (url.includes('/values/SchemaFields')) {
        await route.fulfill({
          json: { values: [SCHEMA_FIELDS_HEADERS, ...(options.schemaRows ?? [STUDY_FIELD_ROW])] },
        });
      } else if (url.includes('values:batchGet') && url.includes('Decisions')) {
        await route.fulfill({ json: { valueRanges: [{ values: [SHEET_HEADERS.Decisions] }] } });
      } else if (url.includes('/values/Decisions')) {
        await route.fulfill({
          json: { values: [DECISIONS_HEADERS, ...(options.decisionsRows ?? [])] },
        });
      } else if (url.includes('/values/StudyData')) {
        await route.fulfill({ json: { values: store.studyValues() } });
      } else if (url.includes('/values/ResultsData')) {
        await route.fulfill({ json: { values: store.resultsValues() } });
      } else {
        await route.fulfill({ json: { values: [] } });
      }
      return;
    }
    store.handleWrite(route.request());
    appendUrls.push(url);
    if (url.includes('StudyData')) {
      studyDataBodies.push(route.request().postData() ?? '');
    }
    await route.fulfill({ json: {} });
  });

  await page.route('https://www.googleapis.com/**', async (route) => {
    await route.fulfill({ json: {} });
  });

  return { appendUrls, getUrls, studyDataBodies };
}

function documentsSlice(): Record<string, unknown> {
  return {
    records: [
      {
        documentId: 'doc-1',
        studyId: 'study-1',
        documentRole: 'article',
        driveFileId: 'drive-1',
        sourceFileId: 'src-1',
        filename: 'smith2020.pdf',
        pmid: null,
        doi: null,
        textRef: null,
        textStatus: 'no_text_layer',
        pageCount: 1,
        charCount: 0,
        importedAt: '2026-07-01T00:00:00Z',
        importedBy: 'owner@example.com',
        note: null,
      },
    ],
    studies: [
      {
        studyId: 'study-1',
        reviewSet: null,
        studyLabel: 'Smith 2020',
        registrationId: null,
        createdAt: '2026-07-01T00:00:00Z',
        createdBy: 'owner@example.com',
        note: null,
      },
    ],
    extractedStudyIds: [],
    ignoredCandidateKeys: [],
    loading: false,
    loadError: null,
    importing: false,
    importRows: [],
    selectedStudyIds: [],
    mergeDialog: null,
    merging: false,
    mergeError: null,
  };
}

async function initApp(page: Page): Promise<void> {
  await installChromeStub(page, 'reviewer2@example.com');
  // addInitScript のコールバックはブラウザ側で実行されるため、Node 側のヘルパ関数
  // （documentsSlice）はここでは呼べない。値を事前に計算して引数として渡す
  await page.addInitScript(
    (data: { project: typeof PROJECT; documents: Record<string, unknown> }) => {
      const win = window as unknown as Record<string, unknown>;
      win.__E2E_PRELOADED_STATE__ = {
        currentProject: data.project,
        // counts は一切注入しない（reviewer 系ロールは loadProgressCounts を読まない盲検のため常に
        // 初期値 0。#/verify のガードがこの状態でも許可されることが guards.ts のバグ修正の実弾検証）
        role: {
          role: 'reviewer_independent',
          resolving: false,
          error: null,
          folderAccessGranted: true,
          folderAccessChecking: false,
          folderAccessError: null,
        },
        documents: data.documents,
      };
    },
    { project: PROJECT, documents: documentsSlice() },
  );
  await page.goto('/app/app.html#/verify');
}

test('独立入力で実 PDF の選択を自分の引用として保存し、AI の引用を表示しない', async ({ page }) => {
  const { getUrls } = await setupRoutes(page);
  const aiQuote = 'AI evidence must remain hidden';
  await page.route(/sheets\.googleapis\.com\/.*\/values\/Evidence/, async (route) => {
    const derivation = { derivationId: '00000000-0000-4000-8000-000000000212', formula: 'v1+v2', inputs: [
      { id: 'v1', label: '秘密の入力', value: '5' }, { id: 'v2', label: '別の入力', value: '7' },
    ] };
    await route.fulfill({ json: { values: [SHEET_HEADERS.Evidence,
      ...derivation.inputs.map((input, i) => SHEET_HEADERS.Evidence.map((key) => ({
        evidence_id: `hidden-${i}`, run_id: 'run', study_id: 'study-1', field_id: 'f-total',
        document_id: 'doc-1', entity_key: '-', value: '12', not_reported: 'FALSE',
        quote: aiQuote, quote_seq: String(i + 1), derivation: JSON.stringify(derivation),
      } as Record<string, string>)[key] ?? ''))] } });
  });
  const text = 'Independently selected sentence';
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += 'xref\n0 6\n0000000000 65535 f \n';
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  await page.route(/www\.googleapis\.com\/.*\/files\/drive-1\?alt=media/, async (route) => {
    await route.fulfill({ contentType: 'application/pdf', body: Buffer.from(pdf, 'latin1') });
  });
  await initApp(page);
  const span = page.locator('.pdf-viewer__text-layer span').first();
  await expect(span).toBeAttached();
  const selected = await span.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    node.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    return selection.toString();
  });
  await expect(page.locator('.verify__quote-add')).toBeVisible();
  const appended = page.waitForRequest((request) =>
    decodeURIComponent(request.url()).includes('/values/QuoteSets!A1:append'));
  await page.locator('.verify__quote-add-confirm').click();
  const rows = (await appended).postDataJSON().values as string[][];
  expect(rows).toHaveLength(1);
  const row = Object.fromEntries(SHEET_HEADERS.QuoteSets.map((key, index) => [key, rows[0]![index]]));
  expect(row).toMatchObject({ kind: 'quote', source: 'human', quote: selected,
    annotator: 'reviewer2@example.com', annotator_type: 'human_independent' });
  await expect(page.locator('.verify__quote-source')).toHaveText('人が追加');
  await expect(page.locator('body')).not.toContainText(aiQuote);
  await expect(page.locator('.verify__ai, .verify__quote-reset, .verify__quote-newer, .verify__quote-relocate')).toHaveCount(0);
  await expect(page.locator('.verify__badge--calculated, .verify__derivation')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('秘密の入力');
  expect(getUrls.some((url) => url.includes('/values/Evidence'))).toBe(false);
});

test('独立入力モード: Evidence 由来表示が一切出ず、値の直接入力で human_independent 行 + Decisions 追記まで実弾検証', async ({
  page,
}) => {
  const { appendUrls, getUrls, studyDataBodies } = await setupRoutes(page);
  await initApp(page);

  // ① 検証画面は開けるが、AI 抽出前提の要素は一切出ない
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.verify__cell-label')).toHaveText('死亡率');
  await expect(page.locator('.verify__quote')).toHaveCount(0);
  await expect(page.locator('.verify__ai')).toHaveCount(0);
  await expect(page.locator('#ask-paper')).toHaveCount(0);
  await expect(page.locator('.verify__action--accept')).toHaveCount(0);
  await expect(page.locator('.verify__action--reject')).toHaveCount(0);
  await expect(page.locator('.pdf-viewer__hl')).toHaveCount(0);
  // 代わりにスキーマの抽出指示を表示する（AI 出力ではないため表示可）
  await expect(page.locator('.verify__instruction')).toHaveText('Report overall mortality.');
  // 独立入力モードの冒頭説明も AI 抽出を前提にしない文言になる
  await expect(page.locator('.view__lead')).toContainText('AI 抽出は行われません');

  // Evidence / ExtractionRuns は一切読まれない（design §5.1: AI 抽出の有無を見せない）
  expect(getUrls.some((url) => url.includes('/values/Evidence'))).toBe(false);
  expect(getUrls.some((url) => url.includes('/values/ExtractionRuns'))).toBe(false);

  // ② 値の直接入力（action='edit'）→ StudyData（human_independent）+ Decisions 追記
  await page.locator('.verify__action--edit').click();
  const input = page.locator('.verify__edit-input');
  await expect(input).toHaveValue(''); // AI 値の流用なし = 空欄から入力する
  await input.fill('15');
  await page.locator('.verify__edit-confirm').click();

  await expect
    .poll(() => appendUrls.filter((url) => url.includes('Decisions') && url.includes(':append')).length)
    .toBeGreaterThan(0);
  await expect
    .poll(() => appendUrls.filter((url) => url.includes('StudyData') && url.includes(':append')).length)
    .toBeGreaterThan(0);
  expect(studyDataBodies.some((body) => body.includes('human_independent'))).toBe(true);
  expect(studyDataBodies.some((body) => body.includes('"15"'))).toBe(true);

  // 判定 2 件目でも偽の競合（issue #252: Sheets スタブが append を反映しないと
  // 楽観ロックの期待値が「行が無い」と食い違う）が起きないことを確認する。
  // 独立入力モードには accept ボタンが無いため、2 件目も edit で別の値を入力する。
  // Decisions は判定成功時にのみ最後に追記されるため、その追記数が 2 件目まで
  // 増えたことをもって保存完了（= 競合していない）を待つ
  await page.locator('.verify__action--edit').click();
  await input.fill('16');
  await page.locator('.verify__edit-confirm').click();
  await expect
    .poll(() => appendUrls.filter((url) => url.includes('Decisions') && url.includes(':append')).length)
    .toBeGreaterThan(1);
  await expect(page.locator('#verify-conflict-warning')).toHaveCount(0);

  // ③ axe
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('独立入力モード: 確定済みスキーマが無ければ AI 抽出前提ではない空状態メッセージを出す', async ({ page }) => {
  await page.route('https://sheets.googleapis.com/**', async (route) => {
    const url = decodeURIComponent(route.request().url());
    if (route.request().method() === 'GET') {
      if (url.includes('fields=sheets.properties.title')) {
        const titles = ['Meta', 'Documents', 'Studies', 'SchemaVersions', 'SchemaFields'];
        await route.fulfill({ json: { sheets: titles.map((title) => ({ properties: { title } })) } });
        return;
      }
      if (url.includes('values:batchGet') && url.includes('SchemaVersions')) {
        await route.fulfill({ json: batchValues(route.request(), { SchemaVersions: [SCHEMA_VERSIONS_HEADERS] }) });
        return;
      }
      if (url.includes('/values/SchemaVersions')) {
        await route.fulfill({ json: { values: [SCHEMA_VERSIONS_HEADERS] } }); // 確定版なし
        return;
      }
      await route.fulfill({ json: { values: [] } });
      return;
    }
    await route.fulfill({ json: {} });
  });
  await initApp(page);

  await expect(page.locator('#verify-empty')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#verify-empty')).toContainText('オーナーが表のデザイン（スキーマ）を確定するまで');
  await expect(page.locator('#verify-empty')).not.toContainText('AI 抽出');
});

test('独立入力モード × enum（issue #254）: 許容値は表示するが、候補には AI 値・他 reviewer・自分の with_ai 時代の値を出さない', async ({
  page,
}) => {
  const ENUM_FIELD_ROW = [
    '1', 'f-rob-d1', '1', 'risk_of_bias', 'rob_d1_judgement', 'D1 判定', 'study', 'enum',
    '', 'low|some_concerns|high', 'TRUE', 'ドメイン 1 のバイアスリスク判定', '', 'FALSE', '',
  ];
  const decision = (
    annotator: string,
    annotatorType: string,
    action: string,
    value: string,
  ): string[] => [
    't0', annotator, 'study-9', 'f-rob-d1', '-', annotator, annotatorType, '1', action, value, '',
  ];
  const { appendUrls } = await setupRoutes(page, {
    schemaRows: [ENUM_FIELD_ROW],
    decisionsRows: [
      // 自分（reviewer2）の独立入力の過去値 → 候補に出す
      decision('reviewer2@example.com', 'human_independent', 'edit', '自分の独立入力'),
      // 同一 email でも with_ai 時代の accept（＝ AI 抽出値がそのまま value に入る）→ 出してはいけない
      decision('reviewer2@example.com', 'human_with_ai', 'accept', 'AI が出した値'),
      // 他 reviewer の値 → 出してはいけない
      decision('reviewer1@example.com', 'human_independent', 'edit', '他人の入力'),
    ],
  });
  await initApp(page);
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });

  // 許容値はスキーマ由来（AI 出力ではない）ため独立入力モードでも表示する（design §5.2）
  await page.locator('.verify__action--edit').click();
  await expect(page.locator('.verify__enum-chip')).toHaveCount(4);
  await expect(page.locator('.verify__enum-chip').nth(0)).toContainText('low');

  // 「その他（自由入力）」の候補は annotator × annotator_type 完全一致のみ
  await page.locator('.verify__enum-chip--other').click();
  const listId = await page.locator('.verify__edit-input').getAttribute('list');
  const options = page.locator(`#${listId} option`);
  await expect(options).toHaveCount(1);
  await expect(options).toHaveAttribute('value', '自分の独立入力');

  // 盲検の実弾確認: AI 値・他 reviewer の値は DOM のどこにも現れない
  await expect(page.locator('body')).not.toContainText('AI が出した値');
  await expect(page.locator('body')).not.toContainText('他人の入力');

  // 選択肢からの確定は従来どおり Decisions へ追記される
  await page.locator('.verify__enum-back').click();
  await page.locator('.verify__enum-chip').nth(1).click();
  await expect(page.locator('.verify__current-value')).toHaveText('確定値: some_concerns');
  await expect
    .poll(() => appendUrls.filter((url) => url.includes('Decisions') && url.includes(':append')).length)
    .toBeGreaterThan(0);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

// issue #255: 同じ email の AI 由来値が独立入力画面へ持ち越される経路は、作業後のモード変更。
// この経路を登録時にブロックすることを確認する。
test('作業済みレビュアーを独立モードへ変更すると登録も共有も行わず通知する', async ({ page }) => {
  await installChromeStub(page, 'owner@example.com');
  const email = 'reviewer2@example.com';
  const appendUrls: string[] = [];
  const permissionUrls: string[] = [];
  const tabs: Record<string, string[][]> = {
    Reviewers: [[...SHEET_HEADERS.Reviewers], [email, 'reviewer', 'with_ai', 'owner@example.com', 't0']],
    Decisions: [
      [...SHEET_HEADERS.Decisions],
      [
        't1',
        email,
        'study-1',
        'f-total',
        'study',
        email,
        'human_with_ai',
        '1',
        'accept',
        'AI が出した値',
        '',
      ],
    ],
    StudyData: [[...SHEET_HEADERS.StudyData]],
    ResultsData: [[...SHEET_HEADERS.ResultsData]],
    ArmStructures: [[...SHEET_HEADERS.ArmStructures]],
  };
  await page.route('https://sheets.googleapis.com/**', async (route) => {
    const url = decodeURIComponent(route.request().url());
    if (route.request().method() !== 'GET') {
      appendUrls.push(url);
      await route.fulfill({ json: {} });
    } else if (url.includes('fields=sheets.properties.title')) {
      await route.fulfill({
        json: {
          sheets: Object.keys(tabs).map((title) => ({ properties: { title } })),
        },
      });
    } else {
      const tab = Object.keys(tabs).find((name) => url.includes(`/values/${name}`));
      await route.fulfill({ json: { values: tab ? tabs[tab] : [] } });
    }
  });
  await page.route('https://www.googleapis.com/drive/v3/**', async (route) => {
    // フォルダの共有状況の読み取り（GET）は共有に当たらないため数えない
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { permissions: [] } });
      return;
    }
    permissionUrls.push(route.request().url());
    await route.fulfill({ json: {} });
  });
  await page.addInitScript((project) => {
    const win = window as unknown as Record<string, unknown>;
    // reviewers.assignments を null にして「未読込」とし、#/home 入場時に Reviewers タブを実際に読ませる
    // （seam の既定は「読込済み 0 件」）
    win.__E2E_PRELOADED_STATE__ = { currentProject: project, reviewers: { assignments: null } };
  }, PROJECT);
  await page.goto('/app/app.html#/home');
  await expect(page.locator('#home-reviewers-list')).toContainText(email);
  await page.locator('#reviewer-email').fill(email);
  await page.locator('#reviewer-mode').selectOption('independent');
  await page.locator('#reviewer-add-submit').click();
  await expect(page.locator('#reviewer-mode-blocked')).toBeVisible();
  await expect(page.locator('#reviewer-mode-blocked')).toContainText(email);
  await expect(page.locator('#reviewer-mode-confirm')).toHaveCount(0);
  expect(appendUrls.filter((url) => url.includes('Reviewers') && url.includes(':append'))).toEqual([]);
  expect(permissionUrls).toEqual([]);
  await expect(page.locator('#home-reviewers-list tbody tr')).toHaveCount(1);
  await expect(page.locator('#home-reviewers-list tbody tr')).toContainText('① AI の結果をレビュー');
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});
