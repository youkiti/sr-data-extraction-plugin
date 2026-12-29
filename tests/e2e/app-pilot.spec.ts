// #/pilot（S6）のルート別 E2E（test-strategy.md §3 フェーズ 2 + ui-states.md §3）。
// 状態は __E2E_PRELOADED_STATE__ で注入し、Sheets / Drive / Gemini は page.route で stub する。
// 実行フローでは最小構成の実 PDF（テキスト層つき 1 ページ）を Drive stub から配信し、
// 埋め込み検証 UI（S8 と同じ verificationPanel）の canvas 描画・ハイライト・判定まで通す
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { SHEET_HEADERS } from '../../src/domain/sheetsSchema';
import { batchValues, createSheetsDataStore } from './helpers/sheetsStore';

const QUOTE = 'Mortality was 12 percent';

// v0.10: 1 文書 = 1 study。document は study_id + document_role を持つ（study_label は Studies へ移設）
const DOCUMENT = {
  documentId: 'doc-1',
  studyId: 'study-1',
  documentRole: 'article',
  driveFileId: 'drive-1',
  sourceFileId: 'src-1',
  filename: 'smith2020.pdf',
  pmid: null,
  doi: null,
  textRef: 'https://drive.google.com/file/d/txt-1/view',
  textStatus: 'ok',
  pageCount: 1,
  charCount: 4000,
  importedAt: '2026-07-01T00:00:00Z',
  importedBy: 'e2e@example.com',
  note: null,
};

const NO_TEXT_DOCUMENT = {
  ...DOCUMENT,
  documentId: 'doc-2',
  studyId: 'study-2',
  filename: 'scan.pdf',
  textRef: null,
  textStatus: 'no_text_layer',
};

const PROTOCOL_HEADERS = [
  'version', 'framework_type', 'research_question', 'inclusion_criteria', 'exclusion_criteria',
  'study_design', 'block_count', 'combination_expression', 'source_type', 'source_filename',
  'raw_text_ref', 'raw_text_preview', 'raw_text_inline', 'created_at', 'created_by',
];

const PROTOCOL_ROW = [
  '1', '', '', '', '', '', '0', '', 'manual', '', '', 'P: 成人肺炎', 'P: 成人肺炎',
  '2026-07-01T00:00:00Z', 'e2e@example.com',
];

const DECISIONS_HEADERS = [...SHEET_HEADERS.Decisions];

const STUDY_DATA_HEADERS = [...SHEET_HEADERS.StudyData];

const RESULTS_DATA_HEADERS = [...SHEET_HEADERS.ResultsData];

function pilotTables(values: Record<string, string[][]>) {
  return Object.fromEntries(Object.entries(SHEET_HEADERS).map(([name, header]) =>
    [name, [header, ...(values[name] ?? [])]]));
}

test('パイロットで一覧に追加したアウトカムが別の論文にも空セルとして出る', async ({ page }) => {
  const values: Record<string, string[][]> = {
    Protocol: [PROTOCOL_ROW],
    SchemaVersions: [['1', '', '1', 'user_edit', '2026-07-01T00:00:00Z', 'e2e@example.com', '']],
    SchemaFields: [['1', 'f-outcome', '1', 'results', 'outcome_name', 'アウトカム名', 'outcome_result', 'text', '', '', 'TRUE', '原文どおり', '', 'FALSE', '']],
    SchemaOutcomes: [['1', '1', 'pain', '痛み', '', '', 'schema_editor', '']],
    ExtractionRuns: [['run-1', 'pilot', '1', 'study-1,study-2', 'gemini', 'gemini-test', '', 'text_only', 'done', 't1', 't2', '', '', '']],
    ArmStructures: ['study-1', 'study-2'].map((studyId) => [studyId, '1', 'arm:1', '全体', 'e2e@example.com', 'human_with_ai', 't1', '']),
  };
  await page.route('https://sheets.googleapis.com/**', async (route) => {
    const request = route.request();
    const url = decodeURIComponent(request.url());
    // 版の確定はヘッダの確認を values:batchGet（ranges=<タブ>!1:1）で読む
    if (url.includes('values:batchGet')) {
      await route.fulfill({ json: batchValues(request, pilotTables(values)) });
      return;
    }
    const tab = Object.keys(SHEET_HEADERS).find((name) => url.includes(`/values/${name}`)) as keyof typeof SHEET_HEADERS | undefined;
    if (request.method() === 'POST' && tab !== undefined) {
      values[tab] = [...(values[tab] ?? []), ...(request.postDataJSON() as { values: (string | number | boolean | null)[][] }).values
        .map((row) => row.map((value) => value === null ? '' : String(value)))];
      await route.fulfill({ json: {} });
      return;
    }
    await route.fulfill({ json: tab === undefined
      ? { sheets: Object.keys(SHEET_HEADERS).map((title) => ({ properties: { title } })) }
      : { values: [[...SHEET_HEADERS[tab]], ...(values[tab] ?? [])] } });
  });
  await page.route('https://www.googleapis.com/**', async (route) => {
    const url = route.request().url();
    await route.fulfill(url.includes('txt-1')
      ? { contentType: 'text/plain', body: QUOTE }
      : { contentType: 'application/pdf', body: minimalPdf(QUOTE) });
  });
  await initApp(page, {
    documents: [DOCUMENT, { ...DOCUMENT, documentId: 'doc-2', studyId: 'study-2', filename: 'other.pdf' }],
    pilot: { history: null, historyInitialized: false },
  });
  await page.locator('.verify__tab', { hasText: 'アウトカム' }).click();
  await page.locator('#verify-outcome-label').fill('Sleep quality');
  await expect(page.locator('#verify-outcome-key')).toHaveValue('sleep_quality');
  await page.locator('#verify-outcome-add-button').click();
  await expect.poll(() => values.SchemaOutcomes!.some((row) => String(row[0]) === '2' && row[2] === 'sleep_quality')).toBe(true);
  await expect(page.locator('#pilot-verify-loading')).toHaveCount(0);
  await expect(page.locator('#verify-outcome-error')).toHaveText('');
  await page.locator('#pilot-verify-study').selectOption('study-2');
  await expect(page.locator('#pilot-verify-loading')).toHaveCount(0);
  await page.locator('.verify__tab', { hasText: 'アウトカム' }).click();
  await page.locator('#verify-layout-toggle').click();
  const added = page.locator('.verify__cell[data-cell-key*="sleep_quality"]');
  await expect(added).toContainText('AI 抽出なし');
  expect(values.SchemaOutcomes!.some((row) => String(row[0]) === '2' && row[2] === 'sleep_quality')).toBe(true);
});

for (const route of ['#/verify', '#/pilot']) {
  test(`移行のカードで別名をまとめると検証では一つのアウトカムになる（${route}）`, async ({ page }) => {
    const values: Record<string, string[][]> = {
      Protocol: [PROTOCOL_ROW],
      SchemaVersions: [['1', '', '1', 'user_edit', '2026-07-01T00:00:00Z', 'e2e@example.com', '']],
      SchemaFields: [['1', 'f-outcome', '1', 'results', 'outcome_name', 'アウトカム名', 'outcome_result', 'text', '', '', 'TRUE', '原文どおり', '', 'FALSE', '']],
      Evidence: ['pain', 'pain_score'].map((id) => [`ev-${id}`, 'run-1', 'study-1', 'f-outcome', 'doc-1', `outcome:${id}|arm:1`, 'Pain', 'FALSE', QUOTE, '1', 'high', 'exact']),
      ExtractionRuns: [['run-1', 'pilot', '1', 'study-1', 'gemini', 'gemini-test', '', 'text_only', 'done', 't1', 't2', '', '', '']],
      ArmStructures: [['study-1', '1', 'arm:1', '全体', 'e2e@example.com', 'human_with_ai', 't1', '']],
    };
    await page.route('https://sheets.googleapis.com/**', async (route) => {
      const request = route.request();
      const url = decodeURIComponent(request.url());
      if (url.includes('values:batchGet')) {
        await route.fulfill({ json: batchValues(request, pilotTables(values)) });
        return;
      }
      const tab = Object.keys(SHEET_HEADERS).find((name) => url.includes(`/values/${name}`)) as keyof typeof SHEET_HEADERS | undefined;
      if (tab !== undefined && request.method() === 'POST') {
        values[tab] = [...(values[tab] ?? []), ...(request.postDataJSON() as { values: (string | number | boolean | null)[][] }).values
          .map((row) => row.map((value) => value === null ? '' : String(value)))];
      }
      await route.fulfill({ json: tab === undefined
        ? { sheets: Object.keys(SHEET_HEADERS).map((title) => ({ properties: { title } })) }
        : { values: [[...SHEET_HEADERS[tab]], ...(values[tab] ?? [])] } });
    });
    await page.route('https://www.googleapis.com/**', async (route) => {
      await route.fulfill(route.request().url().includes('txt-1')
        ? { contentType: 'text/plain', body: QUOTE }
        : { contentType: 'application/pdf', body: minimalPdf(QUOTE) });
    });
    await initApp(page, { documents: [DOCUMENT], schema: { versions: null, currentFields: null }, route, pilot: { history: null, historyInitialized: false, run: null } });
    await expect(page.locator(route === '#/pilot' ? '#pilot-verify-study' : '#verify-study')).toHaveValue('study-1');
    await page.evaluate(() => { location.hash = '#/schema?outcomes'; });
    const card = page.locator('#schema-outcome-migration');
    await card.getByLabel('別名としてまとめる先 pain_score', { exact: true }).selectOption('pain');
    await expect(card).toContainText('両方にあるセルが 1 個');
    await card.getByRole('button', { name: 'この内容で一覧を作る' }).click();
    await expect.poll(() => values.SchemaOutcomes?.[0]?.[8]).toBe('pain_score');
    await page.evaluate((hash) => { location.hash = hash; }, route);
    await expect(page.locator(route === '#/pilot' ? '#pilot-verify-study' : '#verify-study')).toHaveValue('study-1');
    await page.locator('.verify__tab', { hasText: 'アウトカム' }).click();
    await page.locator('#verify-layout-toggle').click();
    await expect(page.locator('.verify__cell[data-cell-key*="outcome:pain|"]')).toHaveCount(1);
    await expect(page.locator('.verify__cell[data-cell-key*="pain_score"]')).toHaveCount(0);
  });
}


test('移行の規則外 id を修正し、表示名の入力直後の一回の確定で別名と AI の値を引き継ぐ', async ({ page }) => {
  const values: Record<string, string[][]> = {
    Protocol: [PROTOCOL_ROW],
    SchemaVersions: [['1', '', '1', 'user_edit', '2026-07-01T00:00:00Z', 'e2e@example.com', '']],
    SchemaFields: [['1', 'f-outcome', '1', 'results', 'outcome_name', 'アウトカム名', 'outcome_result', 'text', '', '', 'TRUE', '原文どおり', '', 'FALSE', '']],
    Evidence: ['6mwt_change', 'pain'].map((id) => [`ev-${id}`, 'run-1', 'study-1', 'f-outcome', 'doc-1', `outcome:${id}|arm:1`, 'Pain', 'FALSE', QUOTE, '1', 'high', 'exact']),
    ExtractionRuns: [['run-1', 'pilot', '1', 'study-1', 'gemini', 'gemini-test', '', 'text_only', 'done', 't1', 't2', '', '', '']],
    ArmStructures: [['study-1', '1', 'arm:1', '全体', 'e2e@example.com', 'human_with_ai', 't1', '']],
  };
  await page.route('https://sheets.googleapis.com/**', async (route) => {
    const request = route.request();
    const url = decodeURIComponent(request.url());
    if (url.includes('values:batchGet')) {
      await route.fulfill({ json: batchValues(request, pilotTables(values)) });
      return;
    }
    const tab = Object.keys(SHEET_HEADERS).find((name) => url.includes(`/values/${name}`)) as keyof typeof SHEET_HEADERS | undefined;
    if (tab !== undefined && request.method() === 'POST') {
      values[tab] = [...(values[tab] ?? []), ...(request.postDataJSON() as { values: (string | number | boolean | null)[][] }).values
        .map((row) => row.map((value) => value === null ? '' : String(value)))];
    }
    await route.fulfill({ json: tab === undefined
      ? { sheets: Object.keys(SHEET_HEADERS).map((title) => ({ properties: { title } })) }
      : { values: [[...SHEET_HEADERS[tab]], ...(values[tab] ?? [])] } });
  });
  await page.route('https://www.googleapis.com/**', async (route) => {
    await route.fulfill(route.request().url().includes('txt-1')
      ? { contentType: 'text/plain', body: QUOTE }
      : { contentType: 'application/pdf', body: minimalPdf(QUOTE) });
  });
  await initApp(page, { documents: [DOCUMENT], schema: { versions: null, currentFields: null }, route: '#/pilot', pilot: { history: null, historyInitialized: false, run: null } });
  await expect(page.locator('#pilot-verify-study')).toHaveValue('study-1');
  await page.evaluate(() => { location.hash = '#/schema?outcomes'; });
  const card = page.locator('#schema-outcome-migration');
  const newId = card.getByLabel('新しい id 6mwt_change', { exact: true });
  await expect(newId).toHaveValue('outcome_6mwt_change');
  await newId.fill('6x');
  await card.getByRole('button', { name: 'この内容で一覧を作る' }).click();
  await expect(newId.locator('xpath=../following-sibling::p[1]')).toHaveClass('schema__error');
  expect(values.SchemaOutcomes ?? []).toEqual([]);
  expect(values.SchemaVersions).toHaveLength(1);
  await newId.fill('outcome_6mwt_change');
  await newId.blur();
  await expect(card.locator('.schema__error')).toHaveCount(0);
  await card.getByLabel('表示名 pain', { exact: true }).fill('Pain X');
  await card.getByRole('button', { name: 'この内容で一覧を作る' }).click();
  await expect.poll(() => values.SchemaOutcomes?.find((row) => row[2] === 'outcome_6mwt_change')?.[8]).toBe('6mwt_change');
  expect(values.SchemaOutcomes?.find((row) => row[2] === 'pain')?.[3]).toBe('Pain X');
  await page.evaluate(() => { location.hash = '#/pilot'; });
  await expect(page.locator('#pilot-verify-study')).toHaveValue('study-1');
  await page.locator('.verify__tab', { hasText: 'アウトカム' }).click();
  await page.locator('#verify-layout-toggle').click();
  await expect(page.locator('.verify__cell[data-cell-key*="outcome:outcome_6mwt_change|"]')).toHaveCount(1);
  await expect(page.locator('.verify__cell[data-cell-key*="outcome:6mwt_change|"]')).toHaveCount(0);
});

test.beforeEach(async ({ page }) => {
  await page.route('https://sheets.googleapis.com/**', async (route) => {
    const url = decodeURIComponent(route.request().url());
    const tab = Object.keys(SHEET_HEADERS).find((name) => url.includes(`/values/${name}`)) as keyof typeof SHEET_HEADERS | undefined;
    await route.fulfill({ json: tab === undefined
      ? { sheets: Object.keys(SHEET_HEADERS).map((title) => ({ properties: { title } })) }
      : { values: [[...SHEET_HEADERS[tab]]] } });
  });
});

test('合格基準を入力・確認・追記保存し、結果を明示計算する', async ({ page }) => {
  const rows: string[][] = [];
  await page.route('https://sheets.googleapis.com/**', async (route) => {
    const request = route.request();
    const url = decodeURIComponent(request.url());
    if (request.method() === 'GET' && !url.includes('/values/')) {
      await route.fulfill({ json: { sheets: Object.keys(SHEET_HEADERS).map((title) => ({ properties: { title } })) } });
      return;
    }
    if (url.includes('/values/AcceptanceCriteria') && request.method() === 'POST') {
      const body = request.postDataJSON() as { values: string[][] };
      rows.push(...body.values.map((row) => row.map(String)));
      await route.fulfill({ json: {} });
      return;
    }
    const tab = Object.keys(SHEET_HEADERS).find((name) => url.includes(`/values/${name}`)) as keyof typeof SHEET_HEADERS | undefined;
    if (request.method() === 'GET' && tab !== undefined) {
      const data = tab === 'AcceptanceCriteria' ? rows : tab === 'Studies'
        ? [['study-1', 'Study', '', '2026-07-01T00:00:00Z', 'e2e@example.com', '', '']]
        : tab === 'Documents' ? [['doc-1', 'study-1', 'article', 'drive-1', 'src-1', 'paper.pdf', '', '', 'text-ref',
          'ok', '1', '4000', '2026-07-01T00:00:00Z', 'e2e@example.com', '']] : [];
      await route.fulfill({ json: { values: [[...SHEET_HEADERS[tab]], ...data] } });
      return;
    }
    await route.fulfill({ json: { values: [] } });
  });
  await initApp(page);
  await expect(page.locator('#pilot-criteria-min_accuracy')).toHaveValue('92');
  await expect(page.locator('#pilot-criteria-max_fabrication_rate')).toHaveValue('3');
  await page.locator('#pilot-criteria-min_accuracy').fill('90');
  await page.locator('#pilot-criteria-confirm').click();
  await expect(page.locator('#pilot-criteria-confirmation')).toBeVisible();
  await page.locator('#pilot-criteria-save').click();
  await expect(page.locator('#pilot-criteria-current')).toContainText('版 1');
  expect(rows).toHaveLength(1);
  await page.locator('#pilot-criteria-calculate').click();
  await expect(page.locator('#pilot-criteria-result')).toHaveText('判定できない');
  await expect(page.locator('#pilot-criteria')).toContainText('パイロットがありません');
});

/** テキスト層つきの最小 1 ページ PDF（Helvetica 埋め込みなし・非圧縮） */
function minimalPdf(text: string): Buffer {
  const content = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    '',
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = pdf.length;
    pdf += objects[i];
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

interface PilotStatePatch {
  [key: string]: unknown;
}

async function initApp(
  page: Page,
  options: {
    pilot?: PilotStatePatch;
    documents?: Record<string, unknown>[];
    apiKey?: string;
    schema?: Record<string, unknown>;
    route?: string;
  } = {},
): Promise<void> {
  await page.addInitScript(
    ({ pilot, documents, apiKey, schema }) => {
      const win = window as unknown as Record<string, unknown>;
      // AI へ送る前の同意（issue #381）は同意済みにする（同意画面は app-ai-consent.spec.ts で検証）
      const stored: Record<string, unknown> = {
        aiDataConsent: { version: 3, acceptedAt: '2026-07-01T00:00:00.000Z' },
        ...(apiKey === null ? {} : { 'secrets.geminiApiKey': apiKey }),
      };
      win.chrome = {
        storage: {
          local: {
            get: async (keys: string | string[]) => {
              const wanted = Array.isArray(keys) ? keys : [keys];
              const found: Record<string, unknown> = {};
              for (const key of wanted) {
                if (key in stored) {
                  found[key] = stored[key];
                }
              }
              return found;
            },
            set: async () => undefined,
            remove: async () => undefined,
          },
        },
        runtime: {
          // 認証は SW ブローカーへの sendMessage 経由（issue #129）
          sendMessage: async (msg: { type?: string }) => {
            if (msg?.type === 'auth:get-token') return { ok: true, token: 'e2e-token' };
            if (msg?.type === 'auth:get-email') return { ok: true, email: 'e2e@example.com' };
            return { ok: true };
          },
          id: 'e2e-extension-id',
          getURL: (p: string) => `/${p}`,
          lastError: undefined,
          onMessageExternal: { addListener: () => undefined, removeListener: () => undefined },
        },
        tabs: {
          create: async () => ({ id: 1 }),
          remove: async () => undefined,
          onRemoved: { addListener: () => undefined, removeListener: () => undefined },
        },
        identity: {
          getProfileUserInfo: (_opts: unknown, cb: (info: unknown) => void) => {
            cb({ email: 'e2e@example.com', id: '1' });
          },
        },
      };
      win.__E2E_PRELOADED_STATE__ = {
        currentProject: {
          projectId: 'e2e-project',
          spreadsheetId: 'e2e-sheet',
          driveFolderId: 'e2e-folder',
          name: 'E2E プロジェクト',
        },
        counts: {
          documents: documents.length,
          protocolVersions: 1,
          schemaVersions: 1,
          pilotRuns: 0,
          evidenceRows: 0,
          dataRows: 0,
        },
        documents: {
          records: documents,
          studies: documents.map((doc) => ({
            studyId: doc.studyId,
            reviewSet: null,
            studyLabel: doc.filename,
            registrationId: null,
            createdAt: '2026-07-01T00:00:00Z',
            createdBy: 'e2e@example.com',
            note: null,
          })),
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
        },
        schema: {
          versions: [
            {
              schemaVersion: 1,
              parentVersion: null,
              protocolVersion: 1,
              createdByType: 'user_edit',
              createdAt: '2026-07-01T00:00:00Z',
              createdBy: 'e2e@example.com',
              note: null,
            },
          ],
          currentFields: [
            {
              maxQuotes: null,
              schemaVersion: 1,
              fieldId: 'f-total',
              fieldIndex: 1,
              section: 'results',
              fieldName: 'mortality_pct',
              fieldLabel: '死亡率',
              entityLevel: 'study',
              dataType: 'text',
              unit: null,
              allowedValues: null,
              required: true,
              extractionInstruction: 'Report overall mortality.',
              example: null,
              aiGenerated: false,
              note: null,
            },
          ],
          loading: false,
          loadError: null,
          drafting: false,
          draftElapsedSeconds: 0,
          draftError: null,
          selectedDocumentIds: [],
          model: '',
          editorRows: null,
          editorErrors: [],
          editorOrigin: 'user_edit',
          confirming: false,
          ...schema,
        },
        pilot,
      };
    },
    {
      pilot: {
        selectionInitialized: true,
        selectedStudyIds: ['study-1'],
        model: 'gemini-test',
        // 既定は履歴読込済み扱い（ExtractionRuns への実ネットワーク読込を抑止）。
        // 履歴復元シナリオのテストだけが history: null を渡して実読込を通す
        history: [],
        historyInitialized: true,
        ...(options.pilot ?? {}),
      },
      documents: options.documents ?? [DOCUMENT, NO_TEXT_DOCUMENT],
      apiKey: options.apiKey ?? null,
      schema: options.schema ?? {},
    },
  );
  await page.goto(`/app/app.html${options.route ?? '#/pilot'}`);
}

test('未実行: 文献セレクタ（no_text_layer は既定選択されないが選択可）+ コスト概算 + API キー未設定エラー', async ({ page }) => {
  await initApp(page);

  await expect(page.locator('#pilot-documents > li')).toHaveCount(2);
  const checkboxes = page.locator('#pilot-documents input[type="checkbox"]');
  await expect(checkboxes.nth(0)).toBeChecked();
  // パイロットの既定選択はテキスト層あり優先のまま（変更なし）だが、
  // pdf_native 対応によりテキスト層なし study も手動選択できる（無効化しない）
  await expect(checkboxes.nth(1)).not.toBeChecked();
  await expect(checkboxes.nth(1)).toBeEnabled();
  await expect(page.locator('.pilot__doc-note').first()).toContainText(
    'テキスト層なし: ページ画像を LLM へ送信して抽出します',
  );

  // 注入した非カタログモデルもそのまま入力欄に復元される。
  await expect(page.locator('#pilot-model')).toHaveValue('gemini-test');

  // コスト概算（単価表にないモデル → 概算不可 + トークン数）
  await expect(page.locator('#pilot-estimate')).toContainText('概算不可（単価表にないモデル）');
  await expect(page.locator('#pilot-estimate')).toContainText('1 バッチ');

  // API キー未設定 → インラインエラー（ui-states.md §3）
  await page.locator('#pilot-run').click();
  await expect(page.locator('#pilot-run-error')).toContainText('Gemini API キーが未設定です');

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('実行 → 完了 → 埋め込み検証 UI（ハイライト + 判定 + Decisions 追記）', async ({ page }) => {
  const appendUrls: string[] = [];
  // StudyData / ResultsData をステートフルにする（issue #252: 判定 2 件目以降の偽競合対策。
  // 実 Sheets は append した行がそのまま次の GET で返るため、ヘッダ固定スタブだと楽観ロックの
  // 期待値検証（expectedUpdatedAt）が「サーバ側に行が無い」という偽の不一致を起こす）
  const store = createSheetsDataStore({
    studyHeader: STUDY_DATA_HEADERS,
    resultsHeader: RESULTS_DATA_HEADERS,
  });

  // Sheets: 読み出しはタブ別ヘッダ、書き込みは記録のみ
  await page.route('https://sheets.googleapis.com/**', async (route) => {
    const url = decodeURIComponent(route.request().url());
    if (route.request().method() === 'GET') {
      if (url.includes('Protocol')) {
        await route.fulfill({ json: { values: [PROTOCOL_HEADERS, PROTOCOL_ROW] } });
      } else if (url.includes('Decisions')) {
        await route.fulfill({ json: url.includes('values:batchGet')
          ? { valueRanges: [{ values: [SHEET_HEADERS.Decisions] }] } : { values: [DECISIONS_HEADERS] } });
      } else if (url.includes('StudyData')) {
        await route.fulfill({ json: { values: store.studyValues() } });
      } else if (url.includes('ResultsData')) {
        await route.fulfill({ json: { values: store.resultsValues() } });
      } else if (url.includes('/values/Evidence')) {
        // 論文単位モードの移行の要否の判定で、Evidence タブを 1 回読む（データ行なし）
        await route.fulfill({ json: { values: [[...SHEET_HEADERS.Evidence]] } });
      } else if (url.includes('values:batchGet') && url.includes('Evidence')) {
        // Evidence タブのヘッダ拡張チェック（ensureEvidenceBboxColumns。§7.4 PR3）。
        // 既にフルヘッダ（bbox 5 列込み）が書かれている想定にして拡張 PUT を no-op にする
        await route.fulfill({
          json: { valueRanges: [{ values: [[...SHEET_HEADERS.Evidence]] }] },
        });
      } else if (url.includes('values:batchGet') && url.includes('ExtractionRuns')) {
        // ExtractionRuns タブのヘッダ拡張チェック（ensureRunFieldIdsColumn。issue #80）。
        // 既にフルヘッダ（field_ids 込み 15 列）が書かれている想定にして拡張 PUT を no-op にする
        await route.fulfill({
          json: { valueRanges: [{ values: [[...SHEET_HEADERS.ExtractionRuns]] }] },
        });
      } else {
        await route.fulfill({ json: { values: [] } });
      }
      return;
    }
    store.handleWrite(route.request());
    appendUrls.push(url);
    await route.fulfill({ json: {} });
  });

  // Drive: フォルダ解決 / extracted_texts / PDF 実体 / ログ保存
  await page.route('https://www.googleapis.com/**', async (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/upload/drive/v3/files')) {
      await route.fulfill({ json: { id: 'log-1', webViewLink: 'https://drive.example/log-1' } });
      return;
    }
    if (url.includes('/drive/v3/files?q=')) {
      const name = /name = '([^']+)'/.exec(url)?.[1] ?? 'folder';
      await route.fulfill({
        json: { files: [{ id: `${name}-id`, webViewLink: `https://drive.example/${name}` }] },
      });
      return;
    }
    if (url.includes('/drive/v3/files/txt-1?alt=media')) {
      await route.fulfill({ contentType: 'text/plain', body: QUOTE });
      return;
    }
    if (url.includes('/drive/v3/files/drive-1?alt=media')) {
      await route.fulfill({ contentType: 'application/pdf', body: minimalPdf(QUOTE) });
      return;
    }
    await route.fulfill({ json: {} });
  });

  // Gemini: 構造化出力（extract-data skill の応答）
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    await route.fulfill({
      json: {
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify([
                    {
                      field_id: 'f-total',
                      entity_key: '-',
                      value: '12',
                      not_reported: false,
                      quote: QUOTE,
                      page: 1,
                      confidence: 'high',
                    },
                  ]),
                },
              ],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 },
        modelVersion: 'gemini-test-001',
      },
    });
  });

  await initApp(page, { apiKey: 'e2e-api-key' });

  await page.locator('#pilot-run').click();

  // 完了: サマリ + 再パイロット導線
  await expect(page.locator('#pilot-run-done')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#pilot-revise-schema')).toHaveAttribute('href', '#/schema');

  // 埋め込み検証 UI: 2 ペイン + タブ + セル + 未検証チップ（フォーカスモードの詳細ストリップに
  // スコープする。判定チップは matrix ボタン / 詳細ストリップの 2 箇所に出るため）
  await expect(page.locator('.verify__panes')).toBeVisible();
  await expect(page.locator('.verify__tab--active')).toHaveText('Study');
  await expect(page.locator('.verify__cell-label')).toHaveText('死亡率');
  await expect(page.locator('#verify-focus-detail .verify__chip')).toHaveText('未検証');

  // PDF ビューア: canvas 描画 + quote ハイライト（overlay DOM の存在で検証。test-strategy.md §2.2）
  await expect(page.locator('.pdf-viewer__page-indicator')).toHaveText('1 / 1 ページ');
  await expect(page.locator('.pdf-viewer__hl--unverified')).toHaveCount(1, { timeout: 15_000 });

  await expect(page.locator('#pilot-matrix table')).toBeVisible();
  await expect(page.locator('#pilot-matrix details')).toHaveAttribute('open', '');
  await expect(page.locator('#pilot-matrix tbody td').first()).toHaveText('·');
  await expect(page.locator('#pilot-matrix td button')).toHaveCount(0);
  await page.locator('#pilot-matrix-sort').click();
  await expect(page.locator('#pilot-matrix-sort')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#pilot-matrix details')).toHaveCount(0);
  await page.locator('#pilot-matrix-sort').click();
  await expect(page.locator('#pilot-matrix details')).toHaveCount(1);

  // スクロール保持（issue #192）: #/pilot 埋め込みでも判定保存の非同期ストア更新
  // （detach → reattach）で右ペインのスクロール位置が先頭へ戻らないことを見る。
  // 中間位置を使う（末尾だと承認後にセル内容が縮んで最大値へクランプされ得るため）
  await page.addStyleTag({ content: '.verify__pane--form { max-height: 120px; }' });
  const formPane = page.locator('.verify__pane--form');
  const formScrollTop = await formPane.evaluate((node) => {
    node.scrollTop = 10_000;
    const max = node.scrollTop;
    node.scrollTop = Math.min(60, max);
    return node.scrollTop;
  });
  expect(formScrollTop).toBeGreaterThan(0);

  // 判定: 承認 → チップ更新 + ハイライトが検証済み色 + Decisions 追記。
  // Playwright のクリックは画面外ボタンの可視化スクロールで退避対象の位置を動かし得る
  // ため、クリック直後（保存前の楽観再描画後）の実位置を控えて保存後と比較する
  await page.locator('.verify__action--accept').click();
  await expect(page.locator('#verify-focus-detail .verify__chip')).toHaveText('承認');
  await expect(page.locator('.pdf-viewer__hl--verified')).toHaveCount(1);
  const afterClickScrollTop = await formPane.evaluate((node) => node.scrollTop);
  expect(afterClickScrollTop).toBeGreaterThan(0); // 復元が効いていなければここで 0 に戻っている
  await expect
    .poll(() => appendUrls.filter((url) => url.includes('Decisions') && url.includes(':append')).length)
    .toBeGreaterThan(0);

  // 保存完了（非同期ストア更新の再描画）後もスクロール位置が保持される
  await expect.poll(() => formPane.evaluate((node) => node.scrollTop)).toBe(afterClickScrollTop);

  // 判定 2 件目でも偽の競合（issue #252: Sheets スタブが append を反映しないと
  // 楽観ロックの期待値が「行が無い」と食い違う）が起きないことを確認する。
  // Decisions は判定成功時にのみ最後に追記される（saveDecisionWrite の実装参照）ため、
  // その追記数が 2 件目まで増えたことをもって保存完了（= 競合していない）を待つ
  await page.locator('.verify__action--edit').click();
  await page.locator('.verify__edit-input').fill('13');
  await page.locator('.verify__edit-confirm').click();
  await expect
    .poll(() => appendUrls.filter((url) => url.includes('Decisions') && url.includes(':append')).length)
    .toBeGreaterThan(1);
  await expect(page.locator('#verify-conflict-warning')).toHaveCount(0);
  await expect(page.locator('#pilot-matrix tbody td').first()).toHaveText('✎');

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
  await page.locator('#pilot-matrix tbody a').first().click();
  await expect(page).toHaveURL(/#\/schema\?field=f-total$/);
  await expect(page.locator('[data-schema-field="f-total"]')).toBeFocused();
  await expect(page.locator('.schema__pilot-misses')).toContainText('12 → 13');
});

test('履歴からの復元: 過去のパイロット結果を自動読込 → 検証 UI が戻る', async ({ page }) => {
  const EXTRACTION_RUNS_HEADERS = [...SHEET_HEADERS.ExtractionRuns];
  // study_ids 列（4 列目）= study-1（doc-1 の所属試験）。読み手は studyIds → documents へ写像する
  const RUN_ROW = [
    'run-1', 'pilot', '1', 'study-1', 'gemini', 'gemini-test', 'gemini-test-001', 'text_only',
    'done', '2026-07-05T00:00:00Z', '2026-07-05T00:01:00Z', '100', '20', '0.01',
  ];
  const EVIDENCE_HEADERS = [...SHEET_HEADERS.Evidence];
  // Evidence は study_id（col 3）+ document_id（col 5）の 2 キー構成
  const EVIDENCE_ROW = ['ev-1', 'run-1', 'study-1', 'f-total', 'doc-1', '-', '12', 'FALSE', QUOTE, '1', 'high', 'exact'];
  const SCHEMA_FIELDS_HEADERS = [
    'schema_version', 'field_id', 'field_index', 'section', 'field_name', 'field_label',
    'entity_level', 'data_type', 'unit', 'allowed_values', 'required', 'extraction_instruction',
    'example', 'ai_generated', 'note',
  ];
  const SCHEMA_FIELD_ROW = [
    '1', 'f-total', '1', 'results', 'mortality_pct', '死亡率', 'study', 'text', '', '', 'TRUE',
    'Report overall mortality.', '', 'FALSE', '',
  ];
  const ARM_STRUCTURES_HEADERS = [...SHEET_HEADERS.ArmStructures];
  // StudyData / ResultsData をステートフルにする（issue #252。このテストは判定操作をしないが、
  // 他 spec と足並みを揃えてヘルパ経由にしておく）
  const store = createSheetsDataStore({
    studyHeader: STUDY_DATA_HEADERS,
    resultsHeader: RESULTS_DATA_HEADERS,
  });

  await page.route('https://sheets.googleapis.com/**', async (route) => {
    const url = decodeURIComponent(route.request().url());
    if (route.request().method() !== 'GET') {
      store.handleWrite(route.request());
      await route.fulfill({ json: {} });
      return;
    }
    if (url.includes('ExtractionRuns')) {
      await route.fulfill({ json: { values: [EXTRACTION_RUNS_HEADERS, RUN_ROW] } });
    } else if (url.includes('Evidence')) {
      await route.fulfill({ json: { values: [EVIDENCE_HEADERS, EVIDENCE_ROW] } });
    } else if (url.includes('values:batchGet') && url.includes('SchemaFields')) {
      await route.fulfill({ json: batchValues(route.request(), {
        SchemaFields: [SCHEMA_FIELDS_HEADERS, SCHEMA_FIELD_ROW],
      }) });
    } else if (url.includes('SchemaFields')) {
      await route.fulfill({ json: { values: [SCHEMA_FIELDS_HEADERS, SCHEMA_FIELD_ROW] } });
    } else if (url.includes('Decisions')) {
      await route.fulfill({ json: url.includes('values:batchGet')
          ? { valueRanges: [{ values: [SHEET_HEADERS.Decisions] }] } : { values: [DECISIONS_HEADERS] } });
    } else if (url.includes('StudyData')) {
      await route.fulfill({ json: { values: store.studyValues() } });
    } else if (url.includes('ResultsData')) {
      await route.fulfill({ json: { values: store.resultsValues() } });
    } else if (url.includes('ArmStructures')) {
      await route.fulfill({ json: { values: [ARM_STRUCTURES_HEADERS] } });
    } else {
      await route.fulfill({ json: { values: [] } });
    }
  });

  await page.route('https://www.googleapis.com/**', async (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/drive/v3/files/txt-1?alt=media')) {
      await route.fulfill({ contentType: 'text/plain', body: QUOTE });
      return;
    }
    if (url.includes('/drive/v3/files/drive-1?alt=media')) {
      await route.fulfill({ contentType: 'application/pdf', body: minimalPdf(QUOTE) });
      return;
    }
    if (url.includes('/drive/v3/files?q=')) {
      const name = /name = '([^']+)'/.exec(url)?.[1] ?? 'folder';
      await route.fulfill({
        json: { files: [{ id: `${name}-id`, webViewLink: `https://drive.example/${name}` }] },
      });
      return;
    }
    await route.fulfill({ json: {} });
  });

  // history: null で入場 → loadPilotHistory（readPilotRuns）→ 最新 run の自動読込を通す
  await initApp(page, { pilot: { history: null, historyInitialized: false, run: null } });

  // 履歴一覧 + 自動読込で結果サマリ・検証 UI が復元される（「最初から」にならない）
  await expect(page.locator('#pilot-run-done')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#pilot-history li')).toHaveCount(1);
  await expect(page.locator('.pilot__history-current')).toHaveText('表示中');
  await expect(page.locator('.verify__panes')).toBeVisible();
  await expect(page.locator('.verify__cell-label')).toHaveText('死亡率');
  await expect(page.locator('.pdf-viewer__hl--unverified')).toHaveCount(1, { timeout: 15_000 });

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('S6 埋め込み検証: enum 項目は許容値チップで判定でき、許容値外の確定には警告が出る（issue #254）', async ({
  page,
}) => {
  const EXTRACTION_RUNS_HEADERS = [...SHEET_HEADERS.ExtractionRuns];
  const RUN_ROW = [
    'run-1', 'pilot', '1', 'study-1', 'gemini', 'gemini-test', 'gemini-test-001', 'text_only',
    'done', '2026-07-05T00:00:00Z', '2026-07-05T00:01:00Z', '100', '20', '0.01',
  ];
  const EVIDENCE_HEADERS = [...SHEET_HEADERS.Evidence];
  const EVIDENCE_ROW = ['ev-1', 'run-1', 'study-1', 'f-rob-d1', 'doc-1', '-', 'low', 'FALSE', QUOTE, '1', 'high', 'exact'];
  const SCHEMA_FIELDS_HEADERS = [
    'schema_version', 'field_id', 'field_index', 'section', 'field_name', 'field_label',
    'entity_level', 'data_type', 'unit', 'allowed_values', 'required', 'extraction_instruction',
    'example', 'ai_generated', 'note',
  ];
  const ENUM_FIELD_ROW = [
    '1', 'f-rob-d1', '1', 'risk_of_bias', 'rob_d1_judgement', 'D1 判定', 'study', 'enum', '',
    'low|some_concerns|high', 'TRUE', 'ドメイン 1 のバイアスリスク判定', '', 'FALSE', '',
  ];
  const ARM_STRUCTURES_HEADERS = [...SHEET_HEADERS.ArmStructures];
  const store = createSheetsDataStore({
    studyHeader: STUDY_DATA_HEADERS,
    resultsHeader: RESULTS_DATA_HEADERS,
  });
  const appendUrls: string[] = [];

  await page.route('https://sheets.googleapis.com/**', async (route) => {
    const url = decodeURIComponent(route.request().url());
    if (route.request().method() !== 'GET') {
      store.handleWrite(route.request());
      appendUrls.push(url);
      await route.fulfill({ json: {} });
      return;
    }
    if (url.includes('ExtractionRuns')) {
      await route.fulfill({ json: { values: [EXTRACTION_RUNS_HEADERS, RUN_ROW] } });
    } else if (url.includes('Evidence')) {
      await route.fulfill({ json: { values: [EVIDENCE_HEADERS, EVIDENCE_ROW] } });
    } else if (url.includes('values:batchGet') && url.includes('SchemaFields')) {
      await route.fulfill({ json: batchValues(route.request(), {
        SchemaFields: [SCHEMA_FIELDS_HEADERS, ENUM_FIELD_ROW],
      }) });
    } else if (url.includes('SchemaFields')) {
      await route.fulfill({ json: { values: [SCHEMA_FIELDS_HEADERS, ENUM_FIELD_ROW] } });
    } else if (url.includes('Decisions')) {
      await route.fulfill({ json: url.includes('values:batchGet')
          ? { valueRanges: [{ values: [SHEET_HEADERS.Decisions] }] } : { values: [DECISIONS_HEADERS] } });
    } else if (url.includes('StudyData')) {
      await route.fulfill({ json: { values: store.studyValues() } });
    } else if (url.includes('ResultsData')) {
      await route.fulfill({ json: { values: store.resultsValues() } });
    } else if (url.includes('ArmStructures')) {
      await route.fulfill({ json: { values: [ARM_STRUCTURES_HEADERS] } });
    } else {
      await route.fulfill({ json: { values: [] } });
    }
  });

  await page.route('https://www.googleapis.com/**', async (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/drive/v3/files/txt-1?alt=media')) {
      await route.fulfill({ contentType: 'text/plain', body: QUOTE });
      return;
    }
    if (url.includes('/drive/v3/files/drive-1?alt=media')) {
      await route.fulfill({ contentType: 'application/pdf', body: minimalPdf(QUOTE) });
      return;
    }
    if (url.includes('/drive/v3/files?q=')) {
      const name = /name = '([^']+)'/.exec(url)?.[1] ?? 'folder';
      await route.fulfill({
        json: { files: [{ id: `${name}-id`, webViewLink: `https://drive.example/${name}` }] },
      });
      return;
    }
    await route.fulfill({ json: {} });
  });

  await initApp(page, { pilot: { history: null, historyInitialized: false, run: null } });
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.verify__cell-label')).toHaveText('D1 判定');

  // 修正 → 許容値チップ列（S8 と同じ共有コンポーネント）
  const detail = page.locator('#verify-focus-detail');
  await detail.locator('.verify__action--edit').click();
  await expect(detail.locator('.verify__enum-chip')).toHaveCount(4);
  await expect(detail.locator('.verify__edit-input')).toHaveCount(0);

  // 「その他」で許容値外を確定 → 保存はブロックせず警告のみ（判定操作は増えない）
  await detail.locator('.verify__enum-chip--other').click();
  await detail.locator('.verify__edit-input').fill('low risk');
  await detail.locator('.verify__edit-confirm').click();
  await expect(detail.locator('.verify__current-value')).toHaveText('確定値: low risk');
  await expect(page.locator('.verify__enum-out-of-range')).toHaveCount(1);
  await expect
    .poll(() => appendUrls.filter((url) => url.includes('Decisions') && url.includes(':append')).length)
    .toBeGreaterThan(0);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('パイロットの検証で判定メモを入力し、Decisions の note 列へ保存する', async ({ page }) => {
  const runRow = [
    'run-1',
    'pilot',
    '1',
    'study-1',
    'gemini',
    'gemini-test',
    'gemini-test-001',
    'text_only',
    'done',
    '2026-07-05T00:00:00Z',
    '2026-07-05T00:01:00Z',
    '100',
    '20',
    '0.01',
  ];
  const fieldRow = [
    '1',
    'f-total',
    '1',
    'results',
    'mortality_pct',
    '死亡率',
    'study',
    'text',
    '',
    '',
    'TRUE',
    'Report overall mortality.',
    '',
    'FALSE',
    '',
  ];
  const evidenceRow = [
    'ev-1',
    'run-1',
    'study-1',
    'f-total',
    'doc-1',
    '-',
    '12',
    'FALSE',
    QUOTE,
    '1',
    'high',
    'exact',
  ];
  const memo = '全体と群別の結果を区別する: 42.70 と "Sleep hygiene"';
  const decisionRows: unknown[][] = [];
  const dataStore = createSheetsDataStore({
    studyHeader: STUDY_DATA_HEADERS,
    resultsHeader: RESULTS_DATA_HEADERS,
  });
  await page.route('https://sheets.googleapis.com/**', async (route) => {
    const request = route.request();
    const url = decodeURIComponent(request.url());
    if (request.method() !== 'GET') {
      dataStore.handleWrite(request);
      if (url.includes('Decisions') && url.includes(':append')) {
        decisionRows.push(...(request.postDataJSON() as { values: unknown[][] }).values);
      }
      await route.fulfill({ json: {} });
      return;
    }
    if (url.includes('ExtractionRuns')) {
      await route.fulfill({ json: { values: [[...SHEET_HEADERS.ExtractionRuns], runRow] } });
    } else if (url.includes('Evidence')) {
      await route.fulfill({ json: { values: [[...SHEET_HEADERS.Evidence], evidenceRow] } });
    } else if (url.includes('values:batchGet') && url.includes('SchemaFields')) {
      await route.fulfill({ json: batchValues(route.request(), {
        SchemaVersions: [SHEET_HEADERS.SchemaVersions, ['1', '', '1', 'user_edit', '2026-07-01T00:00:00Z', 'e2e@example.com', '']],
        SchemaFields: [SHEET_HEADERS.SchemaFields, fieldRow],
      }) });
    } else if (url.includes('SchemaFields')) {
      await route.fulfill({ json: { values: [[...SHEET_HEADERS.SchemaFields], fieldRow] } });
    } else if (url.includes('SchemaVersions')) {
      await route.fulfill({
        json: {
          values: [
            [...SHEET_HEADERS.SchemaVersions],
            ['1', '', '1', 'user_edit', '2026-07-01T00:00:00Z', 'e2e@example.com', ''],
          ],
        },
      });
    } else if (url.includes('Decisions')) {
      await route.fulfill({ json: url.includes('values:batchGet')
        ? { valueRanges: [{ values: [SHEET_HEADERS.Decisions] }] }
        : { values: [DECISIONS_HEADERS, ...decisionRows] } });
    } else if (url.includes('StudyData')) {
      await route.fulfill({ json: { values: dataStore.studyValues() } });
    } else if (url.includes('ResultsData')) {
      await route.fulfill({ json: { values: dataStore.resultsValues() } });
    } else if (url.includes('ArmStructures')) {
      await route.fulfill({ json: { values: [[...SHEET_HEADERS.ArmStructures]] } });
    } else if (url.includes('Protocol')) {
      await route.fulfill({ json: { values: [PROTOCOL_HEADERS, PROTOCOL_ROW] } });
    } else {
      await route.fulfill({ json: { values: [] } });
    }
  });
  await page.route('https://www.googleapis.com/**', async (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/drive/v3/files/txt-1?alt=media')) {
      await route.fulfill({ contentType: 'text/plain', body: QUOTE });
    } else if (url.includes('/drive/v3/files/drive-1?alt=media')) {
      await route.fulfill({ contentType: 'application/pdf', body: minimalPdf(QUOTE) });
    } else {
      await route.fulfill({ json: {} });
    }
  });
  await initApp(page, {
    documents: [DOCUMENT],
    pilot: { history: null, historyInitialized: false, run: null },
  });
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await page.locator('.verify__action--edit').click();
  await page.locator('.verify__edit-input').fill('13');
  await page.locator('.verify__note-input').fill(`  ${memo}  `);
  await page.locator('.verify__note-input').press('Enter');
  await expect.poll(() => decisionRows.length).toBe(1);
  expect(decisionRows[0]?.[DECISIONS_HEADERS.indexOf('note')]).toBe(memo);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
