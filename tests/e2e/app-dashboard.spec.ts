// #/dashboard（S9）のルート別 E2E（test-strategy.md §3 + ui-states.md §3）。
// 状態は __E2E_PRELOADED_STATE__ で注入し、Sheets / Drive は page.route で stub する。
// マトリクス（document × section + anchor 失敗率 / not_reported 率）→ セルクリックで
// `#/verify?study=&entity=` へ → ?entity= ディープリンクの着地（タブ切替 + セルフォーカス）まで通す
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { batchValues } from './helpers/sheetsStore';
import { SHEET_HEADERS } from '../../src/domain/sheetsSchema';

const QUOTE = 'Mortality was 12 percent';

// Studies タブ（v0.10）。study_label は Documents から移設され、ダッシュボードのラベルは Studies 由来
const STUDIES_HEADERS = [...SHEET_HEADERS.Studies];
const STUDY_ROW_1 = ['study-1', 'Smith 2020', '', '2026-07-01T00:00:00Z', 'e2e@example.com', ''];
const STUDY_ROW_2 = ['study-2', 'Jones 2021', '', '2026-07-01T00:00:00Z', 'e2e@example.com', ''];

const SCHEMA_FIELDS_HEADERS = [
  'schema_version', 'field_id', 'field_index', 'section', 'field_name', 'field_label',
  'entity_level', 'data_type', 'unit', 'allowed_values', 'required', 'extraction_instruction',
  'example', 'ai_generated', 'note',
];

const STUDY_FIELD_ROW = [
  '1', 'f-total', '1', 'results', 'mortality_pct', '死亡率', 'study', 'text', '', '',
  'TRUE', 'Report overall mortality.', '', 'FALSE', '',
];

const ARM_FIELD_ROW = [
  '1', 'f-arm-n', '2', 'outcomes', 'arm_n', '群の N', 'arm', 'integer', '', '',
  'TRUE', '群別 N を抽出', '', 'FALSE', '',
];

const EVIDENCE_HEADERS = [...SHEET_HEADERS.Evidence];

// Evidence は study_id（col 3）+ document_id（col 5）。1 文書 = 1 study。
// doc-1: study（exact）+ arm（not_reported・アンカリング対象外）/ doc-2: study（failed）
const EVIDENCE_ROW_1 = ['ev-1', 'run-1', 'study-1', 'f-total', 'doc-1', '-', '12', 'FALSE', QUOTE, '1', 'high', 'exact'];
const EVIDENCE_ROW_2 = ['ev-2', 'run-1', 'study-2', 'f-total', 'doc-2', '-', '9', 'FALSE', 'nowhere', '1', 'low', 'failed'];
const ARM_EVIDENCE_ROW = ['ev-3', 'run-1', 'study-1', 'f-arm-n', 'doc-1', 'arm:1', '', 'TRUE', '', '', '', ''];

const RUNS_HEADERS = [...SHEET_HEADERS.ExtractionRuns];

const RUN_ROW = [
  'run-1', 'full', '1', 'study-1,study-2', 'gemini', 'gemini-test', '', 'text_only', 'done',
  't1', 't2', '', '', '',
];

const DECISIONS_HEADERS = [...SHEET_HEADERS.Decisions];

const ARM_STRUCTURES_HEADERS = [...SHEET_HEADERS.ArmStructures];

// ?entity= ディープリンクの着地先タブは群構成確定済みでないとロックされる（ui-states.md §3）。
// ArmStructures は study_id キー（v0.10）
const ARM_STRUCTURE_ROW = [
  'study-1', '1', 'arm:1', '介入群', 'e2e@example.com', 'human_with_ai', 't0', '',
];

const STUDY_DATA_HEADERS = [...SHEET_HEADERS.StudyData];

const RESULTS_DATA_HEADERS = [...SHEET_HEADERS.ResultsData];

/** テキスト層つきの最小 1 ページ PDF（app-verify.spec.ts と同じ手組み構成） */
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

/** Sheets / Drive の stub を配線する（ArmStructures タブは確定済みの群構成を返す） */
async function setupRoutes(page: Page, decisions: string[][] = []): Promise<void> {
  await page.route('https://sheets.googleapis.com/**', async (route) => {
    const url = decodeURIComponent(route.request().url());
    if (route.request().method() === 'GET') {
      if (url.includes('fields=sheets.properties.title')) {
        const titles = ['Meta', 'Documents', 'SchemaFields', 'Evidence', 'Decisions', 'ArmStructures'];
        await route.fulfill({
          json: { sheets: titles.map((title) => ({ properties: { title } })) },
        });
      } else if (url.includes('values:batchGet') && url.includes('SchemaVersions')) {
        await route.fulfill({ json: batchValues(route.request(), {
          SchemaVersions: [SHEET_HEADERS.SchemaVersions, ['1', '', '1', 'user_edit', 't0', 'e2e@example.com', '']],
          SchemaFields: [SCHEMA_FIELDS_HEADERS, STUDY_FIELD_ROW, ARM_FIELD_ROW],
        }) });
      } else if (url.includes('/values/Evidence')) {
        await route.fulfill({
          json: { values: [EVIDENCE_HEADERS, EVIDENCE_ROW_1, EVIDENCE_ROW_2, ARM_EVIDENCE_ROW] },
        });
      } else if (url.includes('/values/ExtractionRuns')) {
        await route.fulfill({ json: { values: [RUNS_HEADERS, RUN_ROW] } });
      } else if (url.includes('/values/Studies')) {
        await route.fulfill({ json: { values: [STUDIES_HEADERS, STUDY_ROW_1, STUDY_ROW_2] } });
      } else if (url.includes('values:batchGet') && url.includes('Decisions')) {
        await route.fulfill({ json: { valueRanges: [{ values: [SHEET_HEADERS.Decisions] }] } });
      } else if (url.includes('/values/Decisions')) {
        await route.fulfill({ json: { values: [DECISIONS_HEADERS, ...decisions] } });
      } else if (url.includes('/values/StudyData')) {
        await route.fulfill({ json: { values: [STUDY_DATA_HEADERS] } });
      } else if (url.includes('/values/ResultsData')) {
        // 楽観ロックの期待値取得（issue #64）のため loadVerificationBundle が ResultsData も読む
        await route.fulfill({ json: { values: [RESULTS_DATA_HEADERS] } });
      } else if (url.includes('/values/ArmStructures')) {
        await route.fulfill({ json: { values: [ARM_STRUCTURES_HEADERS, ARM_STRUCTURE_ROW] } });
      } else if (url.includes('/values/SchemaFields')) {
        await route.fulfill({ json: { values: [SCHEMA_FIELDS_HEADERS, STUDY_FIELD_ROW, ARM_FIELD_ROW] } });
      } else {
        await route.fulfill({ json: { values: [] } });
      }
      return;
    }
    if (url.includes('/values/Decisions') && route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { values: string[][] };
      decisions.push(...body.values);
      await route.fulfill({ json: { updates: { updatedRows: body.values.length } } });
      return;
    }
    await route.fulfill({ json: {} });
  });

  await page.route('https://www.googleapis.com/**', async (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('alt=media')) {
      await route.fulfill({ contentType: 'application/pdf', body: minimalPdf(QUOTE) });
      return;
    }
    await route.fulfill({ json: {} });
  });
}

async function initApp(page: Page, hash: string): Promise<void> {
  await page.addInitScript(() => {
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
        documents: 2,
        protocolVersions: 1,
        schemaVersions: 1,
        pilotRuns: 1,
        evidenceRows: 3,
        dataRows: 0,
      },
      documents: {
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
            textRef: 'https://drive.google.com/file/d/txt-1/view',
            textStatus: 'ok',
            pageCount: 1,
            charCount: 4000,
            importedAt: '2026-07-01T00:00:00Z',
            importedBy: 'e2e@example.com',
            note: null,
          },
          {
            documentId: 'doc-2',
            studyId: 'study-2',
            documentRole: 'article',
            driveFileId: 'drive-2',
            sourceFileId: 'src-2',
            filename: 'jones2021.pdf',
            pmid: null,
            doi: null,
            textRef: 'https://drive.google.com/file/d/txt-2/view',
            textStatus: 'ok',
            pageCount: 1,
            charCount: 4000,
            importedAt: '2026-07-01T00:00:00Z',
            importedBy: 'e2e@example.com',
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
            createdBy: 'e2e@example.com',
            note: null,
          },
          {
            studyId: 'study-2',
            reviewSet: null,
            studyLabel: 'Jones 2021',
            registrationId: null,
            createdAt: '2026-07-01T00:00:00Z',
            createdBy: 'e2e@example.com',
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
      },
    };
  });
  await page.goto(`/app/app.html${hash}`);
}

test('AI と人の比較を手動計算して集計・セル CSV を保存する', async ({ page }) => {
  await setupRoutes(page);
  await page.route('https://sheets.googleapis.com/**/values:batchGet*SchemaVersions*', (route) =>
    route.fulfill({ json: batchValues(route.request(), {
      SchemaVersions: [SHEET_HEADERS.SchemaVersions, ['1', '', '1', 'user_edit', 't0', 'e2e@example.com', '']],
      SchemaFields: [SCHEMA_FIELDS_HEADERS, STUDY_FIELD_ROW, ARM_FIELD_ROW],
    }) }));
  await page.route('https://sheets.googleapis.com/**/values/SchemaVersions**', (route) => route.fulfill({ json: {
    values: [[...SHEET_HEADERS.SchemaVersions], ['1', '', '1', 'user_edit', 't0', 'e2e@example.com', '']],
  } }));
  await page.route('https://sheets.googleapis.com/**/values/SchemaFields**', (route) => route.fulfill({ json: {
    values: [SCHEMA_FIELDS_HEADERS, STUDY_FIELD_ROW, ARM_FIELD_ROW],
  } }));
  // 比較は Documents から参照される研究だけを対象にする（resolveActiveStudies）
  await page.route('https://sheets.googleapis.com/**/values/Documents**', (route) => route.fulfill({ json: {
    values: [[...SHEET_HEADERS.Documents], ['doc-1', 'study-1', 'article', 'drive-1', 'src-1', 'smith2020.pdf', '', '',
      'https://drive.google.com/file/d/txt-1/view', 'ok', '1', '4000', '2026-07-01T00:00:00Z', 'e2e@example.com', '']],
  } }));
  await page.route('https://sheets.googleapis.com/**/values/StudyData**', (route) => route.fulfill({ json: {
    values: [[...STUDY_DATA_HEADERS, 'mortality_pct'],
      ['study-1', 'independent@example.com', 'human_independent', '1', '', 't1', '12']],
  } }));
  await initApp(page, '#/dashboard');
  await expect(page.locator('#dashboard-ai-compare')).toBeVisible();
  await expect(page.locator('#dashboard-ai-compare-summary-csv')).toHaveCount(0);
  await page.locator('#dashboard-ai-compare-calculate').click();
  await expect(page.locator('[data-preserve-scroll="ai-compare-independent"]')).toContainText('100.0%');
  for (const kind of ['summary', 'cells']) {
    const event = page.waitForEvent('download');
    await page.locator(`#dashboard-ai-compare-${kind}-csv`).click();
    expect((await event).suggestedFilename()).toMatch(new RegExp(`^ai_human_comparison_${kind}_\\d{8}-\\d{6}\\.csv$`));
  }
});

test('マトリクス表示 → セルクリックで #/verify?study=&entity= へ遷移する', async ({ page }) => {
  await setupRoutes(page);
  await initApp(page, '#/dashboard');

  // サマリ: 検証進捗（0 / 3）+ anchor 失敗率（failed 1 / 対象 2）+ not_reported 率（1 / 3）
  const summary = page.locator('#dashboard-summary');
  await expect(summary).toBeVisible({ timeout: 15_000 });
  await expect(summary).toContainText('検証進捗');
  await expect(summary).toContainText('0 / 3（0%）');
  await expect(summary).toContainText('anchor 失敗率');
  await expect(summary).toContainText('1 / 2（50%）');
  await expect(summary).toContainText('not_reported 率');
  await expect(summary).toContainText('1 / 3（33%）');
  await expect(summary.locator('dt')).toHaveCount(3);
  await expect(page.locator('#dashboard-agreement-empty')).toBeVisible();

  const warnings = page.locator('#dashboard-warnings');
  await expect(warnings.locator('thead th')).toHaveText(['研究', '整合性', '許容値外', '照合の失敗', '計算値の不一致']);
  await expect(warnings.locator('tbody td')).toHaveText(['Jones 2021', '—', '—', '1', '—']);
  await expect(warnings.locator('tbody a')).toHaveAttribute(
    'href', '#/verify?study=study-2&entity=%5B%22f-total%22%2C%22-%22%5D',
  );

  // マトリクス: 列 = section の和集合、行 = study（行見出しに進捗）
  const matrix = page.locator('#dashboard-matrix');
  await expect(matrix.locator('thead th')).toHaveText([
    '研究', 'results', 'outcomes', 'anchor 失敗率', 'not_reported 率', '検証済みの人数',
  ]);
  const row1 = matrix.locator('tbody tr').nth(0);
  await expect(row1.locator('th')).toHaveText('Smith 2020（0 / 2）');
  const row2 = matrix.locator('tbody tr').nth(1);
  // doc-2 に arm インスタンスは無い → outcomes セルは「—」でリンクなし
  await expect(row2.locator('td').nth(1)).toHaveText('—');
  // td: results / outcomes / anchor 失敗率 / not_reported 率
  await expect(row2.locator('td').nth(2)).toHaveText('1 / 1（100%）');

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);

  // セルクリック → ?doc=&entity= ディープリンクで検証画面へ
  const cellLink = row1.locator('a').first();
  await expect(cellLink).toHaveAttribute('href', '#/verify?study=study-1&entity=-');
  await cellLink.click();
  await expect(page).toHaveURL(/#\/verify\?study=study-1&entity=-$/);
  await expect(page.locator('#verify-study')).toHaveValue('study-1', { timeout: 15_000 });
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
});

test('?entity= 直リンクで該当 entity のタブへ切替え、先頭セルへフォーカスする', async ({ page }) => {
  await setupRoutes(page);
  await initApp(page, '#/verify?study=study-1&entity=arm:1');

  await expect(page.locator('#verify-study')).toHaveValue('study-1', { timeout: 15_000 });
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });

  // 群構成は確定済み（stub の ArmStructures）→ arm タブへ切替わり、先頭セルがフォーカスされる
  const armTab = page.locator('.verify__tab', { hasText: '群（arm）' });
  await expect(armTab).toHaveAttribute('aria-selected', 'true');
  const focused = page.locator('.verify__cell--focused');
  await expect(focused.locator('.verify__cell-label')).toHaveText('群の N');

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test.describe('owner の費用と予算', () => {
  test('旧ログを推定集計し、予算保存で Meta の末尾列と監査値を更新する', async ({ page }) => {
    await setupRoutes(page);
    const base = ['p', '費用プロジェクト', 'v', 't', 'e2e@example.com', 'folder', ''];
    const meta = [[...SHEET_HEADERS.Meta], [...base]];
    const writes: { range: string; values: unknown[] }[] = [];
    await page.route('https://sheets.googleapis.com/**', async (route) => {
      const url = decodeURIComponent(route.request().url());
      if (url.includes('/values/Meta')) {
        if (route.request().method() === 'PUT') {
          const rows = (route.request().postDataJSON() as { values: string[][] }).values;
          const values = rows[0]!;
          const range = url.split('/values/')[1]!.split('?')[0]!;
          expect(['Meta!H1:J1', 'Meta!H2:J2', 'Meta!H1:J2']).toContain(range);
          writes.push({ range, values: rows.length === 1 ? values : rows });
          const rowIndex = range === 'Meta!H2:J2' ? 1 : 0;
          rows.forEach((row, i) => {
            const target = meta[rowIndex + i]!;
            target.splice(SHEET_HEADERS.Meta.length, 3, ...row);
            // Sheets の GET と同様に行末の空セルを省く。
            while (target.at(-1) === '') target.pop();
          });
          await route.fulfill({ json: {} });
        } else {
          await route.fulfill({ json: { values: meta } });
        }
      } else if (url.includes('/values/LLMApiLog')) {
        await route.fulfill({ json: { values: [SHEET_HEADERS.LLMApiLog,
          ['old', '2026-07-02T00:00:00Z', 'gemini', 'model', 'extract_study',
            'prompt', 'response', '', '100', '20', '1', '0.5', '', '80'],
          ['new', '2026-07-02T00:00:00Z', 'gemini', 'model', 'draft_schema',
            'prompt', 'response', '', '50', '10', '1', '0.25', '', '0', '', '', '', '9', '0'],
        ] } });
      } else if (url.includes('/values/ExtractionRuns')) {
        const row = [...RUN_ROW];
        row[9] = '2026-07-01T00:00:00Z';
        row[10] = '2026-07-03T00:00:00Z';
        await route.fulfill({ json: { values: [RUNS_HEADERS, row] } });
      } else {
        await route.fallback();
      }
    });
    await initApp(page, '#/dashboard');
    await expect(page.locator('#dashboard-usage-summary')).toContainText('$0.7500');
    await expect(page.locator('#dashboard-usage-summary')).toContainText('150');
    await expect(page.locator('#dashboard-usage-estimated')).toContainText('推定');
    await expect(page.locator('#dashboard-usage-undercount')).toContainText('過小計上');
    await expect(page.locator('#dashboard-usage-by-run')).toContainText('推定');
    await expect(page.locator('#dashboard-loading')).toHaveCount(0);
    await expect(page.locator('#dashboard-summary')).toBeVisible();
    await page.locator('#dashboard-budget-input').fill('10.25');
    await page.locator('#dashboard-budget-save').click();
    await expect(page.locator('#dashboard-budget-status')).toContainText('$10.2500');
    expect(writes[0]).toEqual({ range: 'Meta!H1:J1',
      values: ['budget_usd', 'budget_updated_by', 'budget_updated_at'] });
    expect(writes[1]?.range).toBe('Meta!H2:J2');
    expect(writes[1]?.values.slice(0, 2)).toEqual([10.25, 'e2e@example.com']);
    expect(writes[1]?.values[2]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(meta[0]).toHaveLength(10);
    expect(meta[1]?.slice(0, 7)).toEqual(base);
    await page.locator('#dashboard-budget-clear').click();
    await expect(page.locator('#dashboard-budget-status')).toContainText('未設定');
    expect(writes).toHaveLength(3);
    expect(writes[2]).toEqual({ range: 'Meta!H1:J2', values: [['', '', ''], ['', '', '']] });
    expect(meta[0]).toEqual(SHEET_HEADERS.Meta);
    expect(meta[1]).toEqual(base.slice(0, -1));
    await expect(page.locator('#dashboard-budget-clear')).toHaveCount(0);
  });
});


test('要相談を付けて一覧から該当セルへ移り、解除すると一覧から消える', async ({ page }) => {
  const decisions = [['t1', 'e2e@example.com', 'study-1', 'f-total', '-', 'e2e@example.com',
    'human_with_ai', '1', 'accept', '12', '']];
  await setupRoutes(page, decisions);
  await initApp(page, '#/verify?study=study-1&entity=-');
  // 判定ボタンの列の「要相談 (q)」で印を付け、開いたメモ欄に相談したい点を保存する（issue #425）
  const toggle = page.locator('.verify__action--consult').first();
  await expect(toggle).toBeEnabled({ timeout: 15_000 });
  const progress = await page.locator('#verify-progress').textContent();
  await toggle.click();
  await expect.poll(() => decisions.filter((row) => row[8] === 'flag_consult').length).toBe(1);
  await page.locator('.verify__consult-note').first().fill('表と本文で迷う');
  await page.locator('.verify__consult-save').first().click();
  await expect.poll(() => decisions.filter((row) => row[8] === 'flag_consult').length).toBe(2);
  await expect(page.locator('#verify-progress')).toHaveText(progress!);
  await expect(page.locator('#verify-study option:checked')).toContainText('・要相談 1');
  await page.evaluate(() => { location.hash = '#/dashboard'; });
  const list = page.locator('#dashboard-consults');
  await expect(list).toContainText('表と本文で迷う');
  await expect(list).toContainText('12');
  await list.locator('tbody a').click();
  await expect(page.locator('.verify__action--consult').first()).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.verify__action--consult').first().click();
  await expect.poll(() => decisions.filter((row) => row[8] === 'unflag_consult').length).toBe(1);
  await page.evaluate(() => { location.hash = '#/dashboard'; });
  await expect(page.locator('#dashboard-consults tbody tr')).toHaveCount(0);
});

test('オーナーのダッシュボードに他のレビュアーの印が担当者付き・閲覧のみで出る（issue #424）', async ({ page }) => {
  const other = 'reviewer@example.com';
  const decisions = [
    ['t1', 'e2e@example.com', 'study-1', 'f-total', '-', 'e2e@example.com', 'human_with_ai', '1', 'accept', '12', ''],
    ['t2', 'e2e@example.com', 'study-1', 'f-total', '-', 'e2e@example.com', 'human_with_ai', '1', 'flag_consult', '12', '自分の相談'],
    ['t1', other, 'study-1', 'f-total', '-', other, 'human_with_ai', '1', 'edit', '15', ''],
    ['t2', other, 'study-1', 'f-total', '-', other, 'human_with_ai', '1', 'flag_consult', '15', '表と本文で迷う'],
    ['t3', 'e2e@example.com', 'study-1', 'f-arm-n', 'arm:1', 'e2e@example.com', 'human_with_ai', '1', 'not_reported', 'NR', ''],
    ['t3', other, 'study-1', 'f-arm-n', 'arm:1', other, 'human_with_ai', '1', 'not_reported', 'NR', ''],
  ];
  await setupRoutes(page, decisions);
  await initApp(page, '#/dashboard');
  const list = page.locator('#dashboard-consults');
  await expect(list.locator('tbody tr')).toHaveCount(2, { timeout: 15_000 });
  const othersRow = list.locator('tbody tr', { hasText: other });
  await expect(othersRow).toContainText(`担当: ${other}`);
  await expect(othersRow).toContainText('15');
  await expect(othersRow).toContainText('表と本文で迷う');
  await expect(othersRow.locator('a')).toHaveCount(0);
  await expect(page.locator('#dashboard-consults-others')).toBeVisible();
  await page.locator('#dashboard-consults-reviewer').selectOption(other);
  await expect(list.locator('tbody tr:visible')).toHaveCount(1);
  expect((await new AxeBuilder({ page }).include('#dashboard-consults').analyze()).violations).toEqual([]);
});

test('2 人が検証を終えた研究の相談前後の一致と両区画のアクセシビリティ', async ({ page }) => {
  const decisions = ['e2e@example.com', 'other@example.com'].flatMap((email, index) => [
    ['t3', email, 'study-1', 'f-total', '-', email, 'human_with_ai', '1',
      index === 0 ? 'accept' : 'edit', index === 0 ? '12' : '15', ''],
    ['t4', email, 'study-1', 'f-arm-n', 'arm:1', email, 'human_with_ai', '1', 'not_reported', 'NR', ''],
  ]);
  await setupRoutes(page, decisions);
  await initApp(page, '#/dashboard');
  await expect(page.locator('.dashboard__fold details[open] > summary h3')).toHaveText([
    '検証の進捗', 'AI と人、人と人の一致',
  ]);
  const table = page.locator('#dashboard-agreement-table');
  await expect(table.locator('thead th')).toHaveText(['比べるもの', '相談前（最初の判定）', '相談後（最終値）']);
  await expect(table.locator('.dashboard__metric')).toHaveText(['3 / 4（75%）', '1 / 1（100%）', '1 / 2（50%）', '未解消 1 セル']);
  await expect(table.locator('a')).toHaveAttribute('href', '#/adjudicate?study=study-1');
  for (const id of ['#dashboard-progress', '#dashboard-agreement']) {
    expect((await new AxeBuilder({ page }).include(id).analyze()).violations).toEqual([]);
  }
});

test('途中で開いた研究の集計と、未完了の別研究での他人の要相談の盲検', async ({ page }) => {
  const self = 'e2e@example.com';
  const other = 'other@example.com';
  const before = '2025-01-01T12:00:00.000Z';
  const opened = '2025-01-02T12:00:00.000Z';
  const after = '2025-01-03T12:00:00.000Z';
  await setupRoutes(page, [
    [before, self, 'study-1', 'f-total', '-', self, 'human_with_ai', '1', 'accept', '12', ''],
    [before, other, 'study-1', 'f-total', '-', other, 'human_with_ai', '1', 'edit', '15', ''],
    [opened, self, 'study-1', '__discussion_opened__', '-', 'consensus', 'consensus', '1', 'flag_consult', opened, 'discussion_opened'],
    [after, self, 'study-1', 'f-arm-n', 'arm:1', self, 'human_with_ai', '1', 'not_reported', 'NR', ''],
    [after, other, 'study-1', 'f-arm-n', 'arm:1', other, 'human_with_ai', '1', 'not_reported', 'NR', ''],
    [before, other, 'study-2', 'f-total', '-', other, 'human_with_ai', '1', 'edit', '98.321', ''],
    [opened, other, 'study-2', 'f-total', '-', other, 'human_with_ai', '1', 'flag_consult', '98.321', '要確認の原文'],
  ]);
  await initApp(page, '#/dashboard');
  const notice = page.locator('#dashboard-agreement-opened');
  await expect(notice).toContainText('途中で開いた研究: 1 件（Smith 2020）');
  await expect(notice).toContainText('人と人から 1 セル');
  await expect(page.locator('#dashboard-consults tbody tr')).toContainText(other);
  await expect(page.locator('body')).not.toContainText('98.321');
  await expect(page.locator('body')).not.toContainText('要確認の原文');
  expect((await new AxeBuilder({ page }).include('#dashboard-agreement').include('#dashboard-consults').analyze()).violations)
    .toEqual([]);
});
