// #/verify（S8 単独画面）のルート別 E2E（test-strategy.md §3 + ui-states.md §3）。
// 状態は __E2E_PRELOADED_STATE__ で注入し、Sheets / Drive は page.route で stub する。
// 一覧（進捗チップ）→ ?study= 直リンク / セレクタ切替（hash 同期）→ 2 ペイン検証 →
// 群構成の確定（arm 未確定ゲート → ArmStructures 追記）まで実 PDF の canvas 描画つきで通す
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { SHEET_HEADERS } from '../../src/domain/sheetsSchema';
import { batchValues, createSheetsDataStore } from './helpers/sheetsStore';

const QUOTE = 'Mortality was 12 percent';

for (const { layout, warning } of (['focus', 'list'] as const)
  .flatMap((layout) => [false, true].map((warning) => ({ layout, warning })))) {
  test(`計算セルの式・入力引用・編集制限と accept の確認（${layout}、警告 ${warning}）`, async ({ page }) => {
    const derivation = { derivationId: '00000000-0000-4000-8000-000000000592', formula: 'round(v1/100*v2)', inputs: [
      { id: 'v1', label: '割合', value: '12' }, { id: 'v2', label: '解析人数', value: '100' },
    ] };
    const schema = [...STUDY_FIELD_ROW];
    schema[7] = 'integer';
    const rows = derivation.inputs.map((input, i) => EVIDENCE_HEADERS.map((header) => ({
      evidence_id: `calculated-${i}`, run_id: 'run-1', study_id: 'study-1', field_id: 'f-total',
      document_id: 'doc-1', entity_key: '-', value: '12', not_reported: 'FALSE',
      quote: i === 0 ? QUOTE : 'Analysed n was 100', page: '1', confidence: 'high',
      anchor_status: warning && i === 1 ? 'failed' : 'exact', quote_seq: String(i + 1),
      derivation: JSON.stringify(derivation),
    } as Record<string, string>)[header] ?? ''));
    const text = `${QUOTE}. Analysed n was 100`;
    const { appendUrls } = await setupRoutes(page, { schemaRows: [schema], evidenceRows: rows,
      extractedText: text, pdfBuilder: () => minimalPdf(text) });
    await initApp(page, '#/verify?study=study-1');
    await expect(page.locator('.verify__panes')).toBeVisible();
    if (layout === 'list') await page.locator('#verify-layout-toggle').click();
    const card = layout === 'focus' ? page.locator('#verify-focus-detail') : page.locator('.verify__cell');
    await expect(card.locator('.verify__badge--calculated')).toHaveText('計算値');
    await expect(card.locator('.verify__derivation')).toContainText('round(v1/100*v2) = round(12/100*100) = 12');
    await expect(card.locator('.verify__quotes-item')).toHaveCount(2);
    await expect(card).toContainText('v1 割合: 12');
    await expect(card).toContainText('v2 解析人数: 100');
    await expect(card).toContainText(QUOTE);
    await expect(card).toContainText('Analysed n was 100');
    await expect(card.locator('.verify__quote-jump')).toHaveCount(warning ? 1 : 2);
    await expect(card.locator('.verify__quote-add, .verify__quote-remove, .verify__quote-reset, .verify__quote-move-up, .verify__quote-move-down')).toHaveCount(0);
    await expect(card.locator('.verify__derivation--warning')).toHaveCount(warning ? 1 : 0);
    await card.locator('.verify__action--accept').click();
    if (warning) {
      await expect(card.locator('.verify__unanchored-warning')).toBeVisible();
      expect(appendUrls.some((url) => url.includes('/values/Decisions!A1:append'))).toBe(false);
      await card.locator('.verify__action--accept').click();
    }
    await expect.poll(() => appendUrls.some((url) => url.includes('/values/Decisions!A1:append'))).toBe(true);
  });
}

test('一覧モードの検証はスキーマ編集への案内を出し、一覧外のキーをセルに出さない', async ({ page }) => {
  const evidence = [...EVIDENCE_ROW_1];
  evidence[3] = OUTCOME_FIELD_ROW[1]!;
  evidence[5] = 'outcome:outside_list|arm:1';
  await setupRoutes(page, {
    schemaRows: [OUTCOME_FIELD_ROW],
    evidenceRows: [evidence],
    outcomeRows: [['1', '1', 'pain', '痛み', '', '', 'schema_editor', '']],
  });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await page.locator('.verify__arm-name').first().fill('介入群');
  await page.locator('#verify-arm-confirm').click();
  await expect(page.locator('#verify-arm-revise')).toBeVisible();
  await page.locator('.verify__tab', { hasText: 'アウトカム' }).click();
  await expect(page.locator('#verify-outcome-schema-link')).toHaveAttribute('href', '#/schema?outcomes');
  await expect(page.locator('#verify-outcome-add')).toHaveCount(0);
  await expect(page.locator('[data-cell-key*="outside_list"]')).toHaveCount(0);
  await expect(page.locator('#verify-outcome-candidates')).toContainText('outside_list');
  await expect(page.locator('.focus-card__heading')).toContainText('pain');
});

test('同じタブで一覧からアウトカムを外して版を確定すると検証セルを読み直す', async ({ page }) => {
  // 群の下書きを出すため、一覧の pain に当たる AI の抽出結果を 1 行置く
  const evidence = [...EVIDENCE_ROW_1];
  evidence[3] = OUTCOME_FIELD_ROW[1]!;
  evidence[5] = 'outcome:pain|arm:1';
  await setupRoutes(page, {
    schemaRows: [OUTCOME_FIELD_ROW], evidenceRows: [evidence], persistSchemaWrites: true,
    outcomeRows: [
      ['1', '1', 'pain', '痛み', '', '', 'schema_editor', ''],
      ['1', '2', 'sleep', '睡眠', '', '', 'schema_editor', ''],
    ],
  });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await page.locator('.verify__arm-name').first().fill('介入群');
  await page.locator('#verify-arm-confirm').click();
  await expect(page.locator('#verify-arm-revise')).toBeVisible();
  await page.locator('.verify__tab', { hasText: 'アウトカム' }).click();
  // フォーカス表示はセルを 1 つずつ描くので、外す前後の差は進捗の分母（pain と sleep の 2 セル）で見る
  await expect(page.locator('#verify-study option:checked')).toContainText('判定済み 0 / 2');

  await page.evaluate(() => { location.hash = '#/schema'; });
  await expect(page.locator('#schema-confirmed')).toBeVisible();
  await page.locator('#schema-new-version').click();
  const sleepRow = page.locator('tr').filter({ has: page.locator('.schema__outcome-id') }).nth(1);
  await expect(sleepRow.locator('.schema__outcome-id')).toHaveValue('sleep');
  await sleepRow.locator('.schema__outcome-remove').click();
  // 判定済みのセルが無いので、確認なしで一覧から外れる（requestRemoveEditorOutcome）
  await expect(page.locator('.schema__outcome-id')).toHaveCount(1);
  await page.locator('#schema-confirm').click();
  await expect(page.locator('#schema-confirmed')).toBeVisible();
  await expect(page.locator('#schema-current-meta')).toContainText('v2');

  await page.evaluate(() => { location.hash = '#/verify?study=study-1'; });
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await page.locator('.verify__tab', { hasText: 'アウトカム' }).click();
  await expect(page.locator('#verify-study option:checked')).toContainText('判定済み 0 / 1');
  await expect(page.locator('.focus-card__heading')).toContainText('pain');
  await expect(page.locator('[data-cell-key*="sleep"]')).toHaveCount(0);
});

test('オーナーの検証画面に自分の判定だけを表示する注記が出る', async ({ page }) => {
  await setupRoutes(page, { schemaRows: [STUDY_FIELD_ROW], evidenceRows: [EVIDENCE_ROW_1] });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('#verify-comparison-note')).toContainText('自分の判定だけ');
  await expect(page.locator('#verify-comparison-note a')).toHaveAttribute('href', '#/adjudicate');
});

test('最後の判定後に不一致を確認ボタンからその論文へ移動する', async ({ page }) => {
  await setupRoutes(page, { schemaRows: [STUDY_FIELD_ROW], evidenceRows: [EVIDENCE_ROW_1] });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('#verify-check-conflicts')).toHaveCount(0);
  await page.locator('.verify__action--accept').click();
  await page.locator('#verify-check-conflicts').click();
  await expect(page).toHaveURL(/#\/adjudicate\?study=study-1$/);
});

test('要相談: 初回の案内・判定ボタンの列のトグル・表の札・選択欄の件数が出て、アクセシビリティ違反がない（issue #425）', async ({ page }) => {
  await setupRoutes(page, { schemaRows: [STUDY_FIELD_ROW], evidenceRows: [EVIDENCE_ROW_1] });
  await initApp(page, '#/verify?study=study-1');
  const toggle = page.locator('#verify-focus-detail .verify__action--consult');
  await expect(toggle).toBeDisabled({ timeout: 15_000 });
  await expect(toggle).toHaveAttribute('title', '値を確定してから付けられます');
  await page.locator('.verify__action--accept').click();
  // 初めて値を確定したので、トグルの横に案内が一度だけ出る
  const hint = page.locator('.verify__consult-hint');
  await expect(hint).toHaveCount(1);
  await expect(hint).toContainText('迷ったらここで印を付けると');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // キー q で印を付けると案内は消え、押下状態・メモ欄・札・件数が出る
  await page.locator('body').press('q');
  await expect(hint).toHaveCount(0);
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.verify__consult-note')).toBeVisible();
  await expect(page.locator('.focus-card__matrix-btn .verify__consult-badge')).toHaveText('要相談');
  await expect(page.locator('#verify-study option:checked')).toContainText('・要相談 1');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

async function holdFirstDecision(page: Page, action: 'accept' | 'flag_consult') {
  await setupRoutes(page, { schemaRows: [STUDY_FIELD_ROW], evidenceRows: [EVIDENCE_ROW_1] });
  const decisions: string[][] = [];
  let held = false;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route('https://sheets.googleapis.com/**', async (route) => {
    const request = route.request();
    if (request.method() === 'POST' && decodeURIComponent(request.url()).includes('Decisions!A1:append')) {
      const { values } = request.postDataJSON() as { values: string[][] };
      decisions.push(...values);
      if (!held && values.some((row) => row.includes(action))) {
        held = true;
        await pending;
      }
    }
    await route.fallback();
  });
  const finishWhilePressed = async (): Promise<void> => {
    // 押下中は DOM が付け直されないため、保存表示が消えてから描画の機会を待つ。
    release();
    await expect(page.locator('#verify-saving')).toBeHidden();
    await page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
  };
  return { decisions, release, finishWhilePressed };
}

async function startPendingConsult(page: Page) {
  const { decisions, release, finishWhilePressed } = await holdFirstDecision(page, 'flag_consult');
  await initApp(page, '#/verify?study=study-1');
  await page.locator('.verify__action--accept').click();
  await expect(page.locator('.verify__consult-hint')).toBeVisible();
  await page.locator('body').press('q');
  const note = page.locator('.verify__consult-note');
  await expect(note).toBeVisible();
  await expect.poll(() => decisions.some((row) => row.includes('flag_consult'))).toBe(true);

  const finishSave = async (): Promise<void> => {
    // 同じ欄が付け直されるため、表示の有無だけでは再描画を区別できない。
    const observer = await note.evaluateHandle((input) => {
      const done = new Promise<void>((resolve) => {
        const mutations = new MutationObserver((records) => {
          if (input.isConnected && records.some((record) =>
            Array.from(record.addedNodes).some((node) => node.contains(input)))) {
            mutations.disconnect();
            resolve();
          }
        });
        mutations.observe(document.body, { childList: true, subtree: true });
      });
      return { done };
    });
    release();
    await observer.evaluate(({ done }) => done);
    await observer.dispose();
  };
  return { note, decisions, finishSave, finishWhilePressed };
}

test('要相談の保存応答をまたいでメモを入力しても判定が増えず全文が保存される', async ({ page }) => {
  const { note, decisions, finishSave } = await startPendingConsult(page);
  await note.click();
  await page.keyboard.type('first ');
  await finishSave();
  await page.keyboard.type('and last');
  await expect(note).toHaveValue('first and last');
  await page.locator('.verify__consult-save').click();
  await expect.poll(() => decisions.length).toBe(3);
  const action = decisions[0]!.indexOf('accept');
  expect(decisions.map((row) => row[action])).toEqual(['accept', 'flag_consult', 'flag_consult']);
  expect(decisions[2]![SHEET_HEADERS.Decisions.indexOf('note')]).toBe('first and last');
});

test('要相談のメモ保存ボタンを押している間に保存応答が返っても保存できる', async ({ page }) => {
  const { note, decisions, finishWhilePressed } = await startPendingConsult(page);
  await note.fill('相談内容');
  await page.locator('.verify__consult-save').hover();
  await page.mouse.down();
  await finishWhilePressed();
  await page.mouse.up();
  await expect.poll(() => decisions.filter((row) => row.includes('flag_consult')).length).toBe(2);
});

for (const [button, action] of [
  ['accept', 'accept'], ['not-reported', 'not_reported'], ['undo', 'undo'], ['consult', 'flag_consult'],
  ['edit', null], ['reject', null],
] as const) {
  test(`承認の保存応答が押下中に返っても ${button} が一度だけ届く`, async ({ page }) => {
    const { decisions, finishWhilePressed } = await holdFirstDecision(page, 'accept');
    await initApp(page, '#/verify?study=study-1');
    await page.locator('.verify__action--accept').click();
    await expect.poll(() => decisions.some((row) => row.includes('accept'))).toBe(true);
    await page.locator(`#verify-focus-detail .verify__action--${button}`).hover();
    await page.mouse.down();
    await finishWhilePressed();
    await page.mouse.up();
    if (action === null) {
      await expect(page.locator('.verify__editor')).toBeVisible();
    } else {
      await expect.poll(() => decisions.length).toBe(2);
      await expect(page.locator('#verify-saving')).toBeHidden();
      const column = decisions[0]!.indexOf('accept');
      expect(decisions.map((row) => row[column])).toEqual(['accept', action]);
    }
  });
}

test('実 PDF のテキスト層で選んだ文字列を根拠として追加できる', async ({ page }) => {
  await setupRoutes(page, { schemaRows: [STUDY_FIELD_ROW], evidenceRows: [EVIDENCE_ROW_1],
    pdfBuilder: () => minimalPdf('Human selected sentence'), extractedText: 'Human selected sentence' });
  await initApp(page, '#/verify?study=study-1');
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
  expect(selected.trim()).not.toBe('');
  await expect(page.locator('.verify__quote-add')).toBeVisible();
  const appended = page.waitForRequest((request) =>
    decodeURIComponent(request.url()).includes('/values/QuoteSets!A1:append'));
  await page.locator('.verify__quote-add-section').click();
  await page.locator('.verify__quote-add-section').pressSequentially('Results');
  await page.locator('.verify__quote-add-confirm').click();
  const rows = (await appended).postDataJSON().values as string[][];
  const human = rows.find((row) => row[SHEET_HEADERS.QuoteSets.indexOf('source')] === 'human')!;
  expect(human[SHEET_HEADERS.QuoteSets.indexOf('kind')]).toBe('quote');
  expect(human[SHEET_HEADERS.QuoteSets.indexOf('quote')]).toBe(selected);
  expect(human[SHEET_HEADERS.QuoteSets.indexOf('section')]).toBe('Results');
  await expect(page.locator('.verify__quote-source')).toHaveText('人が追加');
});

const SCHEMA_FIELDS_HEADERS = [
  'schema_version', 'field_id', 'field_index', 'section', 'field_name', 'field_label',
  'entity_level', 'data_type', 'unit', 'allowed_values', 'required', 'extraction_instruction',
  'example', 'ai_generated', 'note', 'max_quotes',
];

const STUDY_FIELD_ROW = [
  '1', 'f-total', '1', 'results', 'mortality_pct', '死亡率', 'study', 'text', '', '',
  'TRUE', 'Report overall mortality.', '', 'FALSE', '',
];

const STUDY_FIELD_ROW_2 = [
  '1', 'f-country', '2', 'results', 'country', '国', 'study', 'text', '', '',
  'FALSE', 'Report the country.', '', 'FALSE', '',
];

const ARM_FIELD_ROW = [
  '1', 'f-arm-n', '2', 'outcomes', 'arm_n', '群の N', 'arm', 'integer', '', '',
  'TRUE', '群別 N を抽出', '', 'FALSE', '',
];

const OUTCOME_FIELD_ROW = [
  '1', 'f-out-event', '3', 'outcomes', 'event_count', 'イベント数', 'outcome_result', 'integer',
  '', '', 'TRUE', 'イベント数を抽出', '', 'FALSE', '',
];

const EVIDENCE_HEADERS = [...SHEET_HEADERS.Evidence];

test('複数選択は選択肢別の引用を表示し、排他選択と自由記述を保存できる', async ({ page }) => {
  const schemaValues: Record<string, string> = {
    schema_version: '1', field_id: 'f-total', field_index: '1', section: 'methods',
    field_name: 'sources', field_label: '情報源', entity_level: 'study', data_type: 'enum',
    allowed_values: 'Students|Records themselves|Other|unclear', required: 'FALSE',
    extraction_instruction: '情報源を選ぶ', ai_generated: 'FALSE', multi_select: 'TRUE',
    exclusive_values: 'unclear', free_text_values: 'Other',
  };
  const rows = ['Students', 'Records themselves'].map((option, index) => EVIDENCE_HEADERS.map((header) => {
    const values: Record<string, string> = {
      evidence_id: `multi-${index}`, run_id: 'run-1', study_id: 'study-1', field_id: 'f-total',
      document_id: 'doc-1', entity_key: '-', value: 'Students|Records themselves', not_reported: 'FALSE',
      quote: index === 0 ? QUOTE : '12 percent', page: '1', confidence: 'high', anchor_status: 'exact',
      quote_seq: String(index + 1), quote_theme: option,
    };
    return values[header] ?? '';
  }));
  await setupRoutes(page, {
    schemaHeaders: [...SHEET_HEADERS.SchemaFields],
    schemaRows: [SHEET_HEADERS.SchemaFields.map((header) => schemaValues[header] ?? '')],
    evidenceRows: rows,
  });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__quotes-theme')).toHaveText(['Students', 'Records themselves']);
  await page.locator('#verify-focus-detail .verify__action--edit').click();
  const chip = (option: string) => page.getByRole('button', { name: option, exact: true });
  await expect(chip('Students')).toHaveAttribute('aria-pressed', 'true');
  await expect(chip('Records themselves')).toHaveAttribute('aria-pressed', 'true');
  await chip('unclear').click();
  await expect(chip('Students')).toHaveAttribute('aria-pressed', 'false');
  await expect(chip('Records themselves')).toHaveAttribute('aria-pressed', 'false');
  await chip('Other').click();
  await expect(chip('unclear')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('.verify__multi-free-text').fill('家族への聞き取り');
  const saved = page.waitForRequest((request) => request.method() === 'POST' &&
    decodeURIComponent(request.url()).includes('Decisions!A1:append'));
  await page.locator('.verify__edit-confirm').click();
  const payload = (await saved).postDataJSON() as { values: string[][] };
  expect(payload.values[0]![SHEET_HEADERS.Decisions.indexOf('value')]).toBe('Other: 家族への聞き取り');
});

test('複数引用セルは一覧を表示し、2 件目のジャンプで対応ハイライトを選択する', async ({ page }) => {
  const rows = [1, 2].map((seq) => EVIDENCE_HEADERS.map((header) => {
    const values: Record<string, string> = {
      evidence_id: `quote-${seq}`, run_id: 'run-1', study_id: 'study-1', field_id: 'f-total',
      document_id: 'doc-1', entity_key: '-', value: '死亡率; 割合', not_reported: 'FALSE',
      quote: seq === 1 ? QUOTE : '12 percent', page: '1', confidence: 'high', anchor_status: 'exact',
      quote_seq: String(seq), quote_theme: seq === 1 ? '死亡率' : '割合',
    };
    return values[header] ?? '';
  }));
  await setupRoutes(page, { schemaRows: [[...STUDY_FIELD_ROW, '2']], evidenceRows: rows });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__quotes-item')).toHaveCount(2);
  await expect(page.locator('.pdf-viewer__hl')).toHaveCount(2);
  await page.locator('.verify__quotes-item').nth(1).locator('.verify__quote-jump').click();
  await expect(page.locator('.pdf-viewer__hl').nth(1)).toHaveClass(/pdf-viewer__hl--active/);
  await expect(page.locator('.pdf-viewer__hl').nth(0)).not.toHaveClass(/pdf-viewer__hl--active/);
});

// Evidence は study_id（col 3）+ document_id（col 5）の 2 キー構成。1 文書 = 1 study
const EVIDENCE_ROW_1 = ['ev-1', 'run-1', 'study-1', 'f-total', 'doc-1', '-', '12', 'FALSE', QUOTE, '1', 'high', 'exact'];
const EVIDENCE_ROW_2 = ['ev-2', 'run-1', 'study-2', 'f-total', 'doc-2', '-', '9', 'FALSE', '', '', '', ''];
const ARM_EVIDENCE_ROW = ['ev-3', 'run-1', 'study-1', 'f-arm-n', 'doc-1', 'arm:1', '50', 'FALSE', '', '', '', ''];

// relocate-quote（issue #94）: quote アンカリング失敗（anchor_status = failed）行。
// value は AI 抽出済みだが quote が本文（QUOTE）と一致しない（誤字混入を模す）
const FAILED_EVIDENCE_ROW = [
  'ev-1', 'run-1', 'study-1', 'f-total', 'doc-1', '-', '12', 'FALSE',
  'Mortalty was 12 percnt', '1', 'high', 'failed',
];

// §7.4 PR4: no_text_layer 文書（bbox ハイライト）の Evidence 行。17 列（bbox 5 列込み）。
// anchor_status は空（pdf_native 経路はアンカリングしない）。bbox は 100/80/180/850（ymin/xmin/ymax/xmax）
const SCAN_EVIDENCE_ROW = [
  'ev-scan-1', 'run-1', 'study-scan', 'f-total', 'doc-scan', '-', '12', 'FALSE', QUOTE, '1', 'high', '',
  '1', '100', '80', '180', '850',
];

const RUNS_HEADERS = [...SHEET_HEADERS.ExtractionRuns];

const RUN_ROW = [
  'run-1', 'pilot', '1', 'study-1,study-2', 'gemini', 'gemini-test', '', 'text_only', 'done',
  't1', 't2', '', '', '',
];

const DECISIONS_HEADERS = [...SHEET_HEADERS.Decisions];

const STUDY_DATA_HEADERS = [...SHEET_HEADERS.StudyData];

const RESULTS_DATA_HEADERS = [...SHEET_HEADERS.ResultsData];

/**
 * 最小 1 ページ PDF の共通ビルダー（オブジェクト構造は固定・content stream だけ差し替える）。
 * minimalPdf（テキスト描画）と noTextPdf（矩形塗りのみ・§7.4 PR4 の bbox テスト用）が共有する
 */
function buildOnePagePdf(content: string, rotated: boolean): Buffer {
  const rotateEntry = rotated ? ' /Rotate 90' : '';
  const objects = [
    '',
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]${rotateEntry} /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n`,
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

/**
 * テキスト層つきの最小 1 ページ PDF（app-pilot.spec.ts と同じ手組み構成）。
 * rotated 指定時は /Rotate 90 のページに 90 度回転したテキスト（表ページの典型）を置く
 */
function minimalPdf(text: string, options: { rotated?: boolean } = {}): Buffer {
  const content = options.rotated
    ? `BT /F1 12 Tf 0 1 -1 0 100 72 Tm (${text}) Tj ET`
    : `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  return buildOnePagePdf(content, options.rotated ?? false);
}

/**
 * テキスト層なしの最小 1 ページ PDF（矩形塗りのみ・BT/ET を含めない。§7.4 PR4 の
 * bbox 座標ハイライト実弾テスト用。スキャン PDF を模す — pdfjs のテキスト抽出は
 * 0 件になるが、ページ寸法（MediaBox 612×792・回転 0）は通常どおり読める）
 */
function noTextPdf(): Buffer {
  return buildOnePagePdf('0.85 0.85 0.85 rg 100 600 300 80 re f', false);
}

/**
 * 和文の最小 1 ページ PDF（issue #95 層 1 の E2E 実弾用）。
 * minimalPdf と異なり埋め込みフォント / CID フォントは使わない: 各文字を 1 バイトの
 * グリフコードに割り当て、/Encoding /Differences で（描画用に）Helvetica 標準フォントの
 * 既知グリフ名（a, b, c...）を割り当てつつ、フォント辞書の /ToUnicode には実際の和文
 * Unicode への対応を記した CMap ストリームを持たせる。pdfjs のテキスト抽出は /ToUnicode を
 * 直接読むため描画用グリフ名とは独立に和文テキストを復元できる一方、/Differences で
 * 実在するグリフ名を割り当てておくことで pdfjs 側の幅解決・描画パスが未定義グリフとして
 * 落ちるのを避ける（見た目はラテン文字の羅列になるが、E2E が検証するのはテキスト内容と
 * ハイライト矩形の位置のみ）。
 * 実際の和文 PDF（J-STAGE 等）は Adobe-Japan1 の CID フォント + 既定 CMap（loadPdf.ts の
 * cMapUrl）でテキスト抽出する点が異なるが、「pdfjs のテキスト層 → 正規化 → アンカリング →
 * ハイライト」という層 1 のアプリケーションコード側パイプラインは同一に通る
 */
function minimalJaPdf(text: string): Buffer {
  const codePoints = [...text];
  const hex2 = (n: number): string => n.toString(16).padStart(2, '0');
  const hex4 = (n: number): string => n.toString(16).padStart(4, '0');
  const codes = codePoints.map((_, i) => i + 1);
  const contentHex = codes.map(hex2).join('');
  const bfChars = codePoints
    .map((ch, i) => `<${hex2(codes[i] as number)}> <${hex4(ch.codePointAt(0) as number)}>`)
    .join('\n');
  const toUnicodeCMap = `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
1 begincodespacerange
<01> <${hex2(codes.length)}>
endcodespacerange
${codes.length} beginbfchar
${bfChars}
endbfchar
endcmap
CMapName currentdict /CMap defname
end
end`;
  const content = `BT /F1 12 Tf 72 720 Td <${contentHex}> Tj ET`;
  // 描画用のグリフ名（Helvetica 標準幅表に存在する a-z を周回で割り当てる。
  // ToUnicode があるため実テキストには影響しない）
  const glyphNames = 'abcdefghijklmnopqrstuvwxyz';
  const differences = codes
    .map((code, i) => `${code} /${glyphNames[i % glyphNames.length]}`)
    .join(' ');
  const objects = [
    '',
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`,
    `5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Type /Encoding /BaseEncoding /StandardEncoding /Differences [${differences}] >> /ToUnicode 6 0 R >>\nendobj\n`,
    `6 0 obj\n<< /Length ${toUnicodeCMap.length} >>\nstream\n${toUnicodeCMap}\nendstream\nendobj\n`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = pdf.length;
    pdf += objects[i] as string;
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

/** Sheets / Drive の stub を配線した結果（書き込み URL・PDF バイナリの実 fetch 記録） */
interface RouteRecorder {
  appendUrls: string[];
  /**
   * `alt=media` で実際に PDF バイナリとして fetch された driveFileId の記録（fetch 順）。
   * 「表示していない文書の PDF を読まない」（issue #28 案3）の実弾検証に使う
   */
  pdfFetchIds: string[];
  /** studyDataConflictOnDemand 指定時、以後の StudyData の GET を競合行に切り替える */
  armStudyDataConflict(): void;
}

/**
 * Sheets / Drive の stub を配線する。
 * Drive の `alt=media` は文書の driveFileId（PDF 本体）と textRef のファイル ID（extracted_texts
 * の .txt）を区別して応答する（textRef は常に `txt-{documentId}` 形式。docRecord 参照）。
 * PDF 本体の fetch だけ pdfFetchIds へ記録する
 */
async function setupRoutes(
  page: Page,
  options: {
    schemaRows: string[][];
    outcomeRows?: string[][];
    /** スキーマ改訂後の再読込を再現する場合だけ追記を保持する。 */
    persistSchemaWrites?: boolean;
    schemaHeaders?: string[];
    evidenceRows: string[][];
    rotatedPdf?: boolean;
    writeDelayMs?: number;
    /** PDF 本体の差し替え（§7.4 PR4: テキスト層なし PDF の bbox テスト用）。省略時は minimalPdf */
    pdfBuilder?: () => Buffer;
    /**
     * 抽出テキスト（.txt）の内容。省略時は QUOTE（PDF 本体と同一内容という前提を再現する
     * 既定の挙動）。pdfBuilder で PDF 本体を差し替える場合（和文 PDF 等）は、実 PDF の
     * テキスト層と揃えるため個別に指定する（issue #95 層 1: minimalJaPdf との組で使う）
     */
    extractedText?: string;
    /**
     * 保存の競合検出（issue #64）の実弾テスト用: StudyData の GET をステートフルにする。
     * armStudyDataConflict() を呼ぶまではヘッダのみ（自分の行なし）、呼んだ後（判定操作の
     * upsert 内の再読込 GET）は「別の場所で既に更新済み」の行を返す。読み取り回数で
     * 切り替えないのは、owner の検証画面が他レビュアーの人数を数えるために StudyData を
     * 別途読むため（読み取り回数が画面の作りに依存する）
     */
    studyDataConflictOnDemand?: boolean;
    /** Decisions タブの初期行（enum 候補・過去判定の再現用。省略時はヘッダのみ） */
    decisionsRows?: string[][];
  },
): Promise<RouteRecorder> {
  const appendUrls: string[] = [];
  const pdfFetchIds: string[] = [];
  let studyDataConflictArmed = false;
  const titles = ['Meta', 'Documents', 'SchemaFields', 'Evidence', 'Decisions'];
  if (options.outcomeRows !== undefined) {
    titles.push('SchemaOutcomes');
  }
  const quoteValues: string[][] = [];
  const schemaTables: Record<string, string[][]> = {
    SchemaVersions: [[...SHEET_HEADERS.SchemaVersions], SHEET_HEADERS.SchemaVersions.map((header) => ({
      schema_version: '1', parent_version: '', protocol_version: '1', created_by_type: 'user_edit',
      created_at: '2026-11-16', created_by: 'owner', note: '',
    } as Record<string, string>)[header] ?? '')],
    SchemaFields: [options.schemaHeaders ?? SCHEMA_FIELDS_HEADERS, ...options.schemaRows],
    SchemaOutcomes: [[...SHEET_HEADERS.SchemaOutcomes], ...(options.outcomeRows ?? [])],
    ArmStructures: [],
  };
  if (options.persistSchemaWrites) {
    titles.push('SchemaVersions', 'Protocol');
  }

  // 保存の競合検出 E2E の回帰対応（issue #248 回帰 2 / issue #252）: StudyData / ResultsData を
  // 共有ヘルパ（sheetsStore）でステートフルにする。実 Sheets は append した行がそのまま次の
  // GET で返るが、旧スタブは常にヘッダのみを返していたため、判定 2 件目の楽観ロック期待値検証
  // （expectedUpdatedAt）が「サーバ側に行が存在しない」という偽の不一致
  // （AnnotationConflictError）を起こしていた。studyDataConflictOnDemand は既存どおり
  // 「意図的に競合を作る」ための seam として残す（この場合は StudyData の GET をこの
  // ステートフル store より優先する）
  const store = createSheetsDataStore({
    studyHeader: STUDY_DATA_HEADERS,
    resultsHeader: RESULTS_DATA_HEADERS,
    evidenceRows: options.evidenceRows,
  });

  await page.route('https://sheets.googleapis.com/**', async (route) => {
    const req = route.request();
    const url = decodeURIComponent(req.url());
    const method = req.method();
    const schemaTable = Object.keys(schemaTables).find((title) => url.includes(`/values/${title}`));
    if (method === 'GET' && url.includes('values:batchGet') && url.includes('SchemaVersions')) {
      const tables = options.persistSchemaWrites || options.outcomeRows !== undefined
        ? schemaTables : { SchemaFields: schemaTables.SchemaFields! };
      await route.fulfill({ json: batchValues(req, tables) });
      return;
    }
    if (options.persistSchemaWrites && method === 'GET' && url.includes('values:batchGet')) {
      // 追記の前の見出しの確認（例: appendSchemaFields の SchemaFields!1:1）には見出し行を返す
      const headerTable = Object.keys(schemaTables).find((title) => url.includes(`${title}!1:1`));
      if (headerTable !== undefined) {
        await route.fulfill({ json: { valueRanges: [{ values: schemaTables[headerTable]!.slice(0, 1) }] } });
        return;
      }
    }
    if (options.persistSchemaWrites && schemaTable !== undefined) {
      if (method === 'GET') {
        await route.fulfill({ json: { values: schemaTables[schemaTable] } });
        return;
      }
      // 実 Sheets と同じく、次の GET では値を文字列（真偽は TRUE / FALSE、null は空）で返す
      const body = req.postDataJSON() as { values: unknown[][] };
      const rows = body.values.map((row) => row.map((value) =>
        value === null || value === undefined ? '' : typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : String(value)));
      if (url.includes(':append')) {
        schemaTables[schemaTable]!.push(...rows);
      } else if (method === 'PUT') {
        // 実 Sheets と同じく、範囲の開始行から書いた行だけを置き換える（見出し行の拡張で表全体を消さない）
        const startRow = Number(/!A(\d+)/.exec(url)?.[1] ?? '1');
        rows.forEach((row, index) => { schemaTables[schemaTable]![startRow - 1 + index] = row; });
      }
    }
    if (method === 'GET') {
      if (url.includes('fields=sheets.properties.title')) {
        // ArmStructures タブなし（v0.7 より前の既存プロジェクト）→ 書き込み時にタブを作る

        await route.fulfill({
          json: { sheets: titles.map((title) => ({ properties: { title } })) },
        });
      } else if (url.includes('values:batchGet') && url.includes('Evidence')) {
        // Evidence タブのヘッダ拡張チェック（ensureEvidenceBboxColumns /
        // ensureEvidenceRelocatedFromColumn。relocate-quote。issue #94）。
        // 既にフルヘッダ（bbox 5 列 + relocated_from 込み）が書かれている想定にして
        // 拡張 PUT を no-op にする（app-pilot.spec.ts と同じスタブ）
        await route.fulfill({
          json: { valueRanges: [{ values: [[...SHEET_HEADERS.Evidence]] }] },
        });
      } else if (options.persistSchemaWrites && url.includes('/values/Protocol')) {
        const protocol: Record<string, string> = {
          version: '1', block_count: '0', source_type: 'manual', raw_text_inline: 'Review protocol',
          created_at: '2026-11-16', created_by: 'owner',
        };
        const headers = [
          'version', 'framework_type', 'research_question', 'inclusion_criteria', 'exclusion_criteria',
          'study_design', 'block_count', 'combination_expression', 'source_type', 'source_filename',
          'raw_text_ref', 'raw_text_preview', 'raw_text_inline', 'created_at', 'created_by',
        ];
        await route.fulfill({ json: { values: [headers, headers.map((header) => protocol[header] ?? '')] } });
      } else if (url.includes('/values/QuoteSets')) {
        await route.fulfill({ json: { values: quoteValues } });
      } else if (url.includes('/values/Evidence')) {
        await route.fulfill({ json: { values: store.evidenceValues() } });
      } else if (url.includes('/values/ExtractionRuns')) {
        await route.fulfill({ json: { values: [RUNS_HEADERS, RUN_ROW] } });
      } else if (url.includes('values:batchGet') && url.includes('Decisions')) {
        await route.fulfill({ json: { valueRanges: [{ values: [SHEET_HEADERS.Decisions] }] } });
      } else if (url.includes('/values/Decisions')) {
        await route.fulfill({
          json: { values: [DECISIONS_HEADERS, ...(options.decisionsRows ?? [])] },
        });
      } else if (url.includes('/values/StudyData')) {
        if (options.studyDataConflictOnDemand === true && studyDataConflictArmed) {
          await route.fulfill({
            json: {
              values: [
                STUDY_DATA_HEADERS,
                ['study-1', 'e2e@example.com', 'human_with_ai', '1', '', 't-other'],
              ],
            },
          });
        } else {
          await route.fulfill({ json: { values: store.studyValues() } });
        }
      } else if (url.includes('/values/ResultsData')) {
        await route.fulfill({ json: { values: store.resultsValues() } });
      } else if (url.includes('/values/SchemaOutcomes')) {
        await route.fulfill({ json: { values: [SHEET_HEADERS.SchemaOutcomes, ...(options.outcomeRows ?? [])] } });
      } else if (url.includes('/values/SchemaVersions') && options.outcomeRows !== undefined) {
        const version: Record<string, string> = {
          schema_version: '1', parent_version: '', protocol_version: '1', created_by_type: 'user_edit',
          created_at: '2026-11-16', created_by: 'owner', note: '',
        };
        await route.fulfill({ json: { values: [SHEET_HEADERS.SchemaVersions, SHEET_HEADERS.SchemaVersions.map((header) => version[header] ?? '')] } });
      } else if (url.includes('/values/SchemaFields')) {
        await route.fulfill({ json: { values: [options.schemaHeaders ?? SCHEMA_FIELDS_HEADERS, ...options.schemaRows] } });
      } else {
        await route.fulfill({ json: { values: [] } });
      }
      return;
    }
    if (url.includes(':batchUpdate') && !url.includes('values:batchUpdate')) {
      const body = req.postDataJSON() as { requests?: Array<{ addSheet?: { properties: { title: string } } }> };
      for (const item of body.requests ?? []) {
        if (item.addSheet) titles.push(item.addSheet.properties.title);
      }
    }
    if (url.includes('/values/QuoteSets!A1')) {
      const body = req.postDataJSON() as { values: string[][] };
      if (method === 'PUT') quoteValues[0] = body.values[0]!;
      else quoteValues.push(...body.values);
    }
    if (options.writeDelayMs && (url.includes(':append') || method === 'PUT')) {
      await new Promise((resolve) => setTimeout(resolve, options.writeDelayMs));
    }
    store.handleWrite(req);
    appendUrls.push(url);
    await route.fulfill({ json: {} });
  });

  await page.route('https://www.googleapis.com/**', async (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('alt=media')) {
      // extracted_texts（.txt）: docRecord の textRef は常に `txt-{documentId}` 形式のファイル ID
      const textMatch = /\/files\/txt-[^?]+\?alt=media/.exec(url);
      if (textMatch !== null) {
        // PDF 本体と同じ本文（QUOTE、または extractedText 指定時はその内容）を返す
        // = 実 PDF の text 層と同一内容という前提を再現する
        await route.fulfill({ contentType: 'text/plain', body: options.extractedText ?? QUOTE });
        return;
      }
      // PDF 本体: driveFileId は `drive-{n}` 形式
      const pdfMatch = /\/files\/(drive-[^?]+)\?alt=media/.exec(url);
      if (pdfMatch?.[1] !== undefined) {
        pdfFetchIds.push(pdfMatch[1]);
      }
      await route.fulfill({
        contentType: 'application/pdf',
        body: options.pdfBuilder ? options.pdfBuilder() : minimalPdf(QUOTE, { rotated: options.rotatedPdf }),
      });
      return;
    }
    await route.fulfill({ json: {} });
  });

  return {
    appendUrls,
    pdfFetchIds,
    armStudyDataConflict() {
      studyDataConflictArmed = true;
    },
  };
}

/**
 * 取り込み文書レコードの雛形（E2E 用の最小フィールド）。
 * overrides で個別フィールドを上書きできる（§7.4 PR4: no_text_layer 文書は
 * textStatus / textRef を上書きして使う）
 */
function docRecord(
  documentId: string,
  studyId: string,
  role: string,
  driveFileId: string,
  filename: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    documentId,
    studyId,
    documentRole: role,
    driveFileId,
    sourceFileId: `src-${documentId}`,
    filename,
    pmid: null,
    doi: null,
    textRef: `https://drive.google.com/file/d/txt-${documentId}/view`,
    textStatus: 'ok',
    pageCount: 1,
    charCount: 4000,
    importedAt: '2026-07-01T00:00:00Z',
    importedBy: 'e2e@example.com',
    note: null,
    ...overrides,
  };
}

function studyRecord(studyId: string, studyLabel: string): Record<string, unknown> {
  return {
    studyId,
    reviewSet: null,
    studyLabel,
    registrationId: null,
    createdAt: '2026-07-01T00:00:00Z',
    createdBy: 'e2e@example.com',
    note: null,
  };
}

function documentsSlice(
  records: Record<string, unknown>[],
  studies: Record<string, unknown>[],
): Record<string, unknown> {
  return {
    records,
    studies,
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

/** 既定: 2 study × 1 文書ずつ */
function defaultDocuments(): Record<string, unknown> {
  return documentsSlice(
    [
      docRecord('doc-1', 'study-1', 'article', 'drive-1', 'smith2020.pdf'),
      docRecord('doc-2', 'study-2', 'article', 'drive-2', 'jones2021.pdf'),
    ],
    [studyRecord('study-1', 'Smith 2020'), studyRecord('study-2', 'Jones 2021')],
  );
}

/** v0.10 フェーズ 3: study-1 = 本論文 + 試験登録の 2 文書、study-2 = 1 文書 */
function multiDocDocuments(): Record<string, unknown> {
  return documentsSlice(
    [
      docRecord('doc-1', 'study-1', 'article', 'drive-1', 'smith2020.pdf'),
      docRecord('doc-1b', 'study-1', 'registration', 'drive-1b', 'nct01234567.pdf'),
      docRecord('doc-2', 'study-2', 'article', 'drive-2', 'jones2021.pdf'),
    ],
    [studyRecord('study-1', 'Smith 2020'), studyRecord('study-2', 'Jones 2021')],
  );
}

/**
 * §7.4 PR4: テキスト層なし（scan）study が 1 件だけの構成。
 * textStatus='no_text_layer' / textRef=null（no_text_layer の文書は text_ref を持たない。
 * requirements.md §3.2）
 */
function scanStudyDocuments(): Record<string, unknown> {
  return documentsSlice(
    [
      docRecord('doc-scan', 'study-scan', 'article', 'drive-scan', 'scan.pdf', {
        textStatus: 'no_text_layer',
        textRef: null,
      }),
    ],
    [studyRecord('study-scan', 'Scan 2026')],
  );
}

async function initApp(
  page: Page,
  hash: string,
  docs: Record<string, unknown> = defaultDocuments(),
  options: { apiKey?: string; persistSettings?: boolean } = {},
): Promise<void> {
  await page.addInitScript(
    ({ documents, apiKey, persistSettings }) => {
      const win = window as unknown as Record<string, unknown>;
      // apiKey が渡されたときだけ secrets.geminiApiKey を持たせる（relocate-quote の
      // LLM 呼び出し実弾テスト用。issue #94。未指定時は従来どおり常に空を返す）
      // AI へ送る前の同意（issue #381）は同意済みにする（同意画面は app-ai-consent.spec.ts で検証）
      const stored: Record<string, unknown> = {
        aiDataConsent: { version: 3, acceptedAt: '2026-07-01T00:00:00.000Z' },
        ...(apiKey === null ? {} : { 'secrets.geminiApiKey': apiKey }),
      };
      // ペインサイズ調整（issue #193）のリロード後保持等、page.reload() をまたぐ永続化を
      // 検証するテストだけ persistSettings で window.localStorage 裏付けの get/set/remove に
      // 切替える（既定は set/remove が no-op の従来どおりのスタブ）。addInitScript は
      // reload のたびに再実行されるため、localStorage に書いた値は次の読込でも読める
      const persistPrefix = 'e2e-chrome-storage:';
      win.chrome = {
        storage: {
          local: {
            get: async (keys: string | string[]) => {
              const wanted = Array.isArray(keys) ? keys : [keys];
              const found: Record<string, unknown> = {};
              for (const key of wanted) {
                if (persistSettings) {
                  const raw = window.localStorage.getItem(persistPrefix + key);
                  if (raw !== null) {
                    found[key] = JSON.parse(raw);
                  }
                } else if (key in stored) {
                  found[key] = stored[key];
                }
              }
              return found;
            },
            set: persistSettings
              ? async (items: Record<string, unknown>) => {
                  for (const [key, value] of Object.entries(items)) {
                    window.localStorage.setItem(persistPrefix + key, JSON.stringify(value));
                  }
                }
              : async () => undefined,
            remove: persistSettings
              ? async (key: string | string[]) => {
                  for (const k of Array.isArray(key) ? key : [key]) {
                    window.localStorage.removeItem(persistPrefix + k);
                  }
                }
              : async () => undefined,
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
          evidenceRows: 2,
          dataRows: 0,
        },
        documents,
      };
    },
    { documents: docs, apiKey: options.apiKey ?? null, persistSettings: options.persistSettings ?? false },
  );
  await page.goto(`/app/app.html${hash}`);
}

/** 検証パネル 2 ペイン間の左右スプリッタをドラッグする（要素を実マウス操作で動かす） */
async function dragWidthSplitter(page: Page, deltaX: number): Promise<void> {
  const splitter = page.locator('.verify__splitter--vertical');
  const box = await splitter.boundingBox();
  if (box === null) {
    throw new Error('verify__splitter--vertical のバウンディングボックスが取得できません');
  }
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + deltaX, startY, { steps: 5 });
  await page.mouse.up();
}

/**
 * `--verify-pdf-basis` の値（`calc((100% - {スプリッタ幅}px) * {比率})` 形式。
 * issue #193 レビュー指摘 R2）から比率だけを取り出す
 */
function ratioFromBasis(value: string): number {
  const match = /\*\s*([0-9.]+)\)$/.exec(value);
  if (match === null) {
    throw new Error(`unexpected --verify-pdf-basis value: ${value}`);
  }
  return parseFloat(match[1] as string);
}

/** 同じ引用の先頭ボタンを撮影範囲に使う。塗り層がない場合も overlay だけで比較できる。 */
async function highlightPixels(page: Page, hideHighlights = false) {
  const png = await page.locator('button.pdf-viewer__hl').first().screenshot({
    scale: 'css',
    style: hideHighlights ? '.pdf-viewer__paint-layer, .pdf-viewer__overlay { opacity: 0 !important; }' : '',
  });
  return page.evaluate(async (bytes) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    // 角丸と撮影時の座標の丸めを避け、内側の最暗画素を文字、最明画素を地の色とする。
    const { data } = ctx.getImageData(2, 2, canvas.width - 4, canvas.height - 4);
    let darkest = 255;
    let brightest = -1;
    let background: number[] = [];
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      const brightness = (r + g + b) / 3;
      darkest = Math.min(darkest, brightness);
      if (brightness > brightest) {
        brightest = brightness;
        background = [r, g, b];
      }
    }
    return { darkest, background };
  }, Array.from(png));
}

test('同じ文の引用が 1 件でも 6 件でも文字と地の色を保ち、選択中の青が優先する', async ({ page, context }) => {
  async function measure(target: Page, count: number) {
    // 初期フォーカスの項目だけ引用なしにし、残りの引用はすべて未検証の黄で表示する。
    const schemaRows = Array.from({ length: count + 1 }, (_, i) => [
      '1', `f-${i}`, String(i + 1), 'results', `field_${i}`, `項目${i}`, ...STUDY_FIELD_ROW.slice(6),
    ]);
    const evidenceRows = schemaRows.map((_, i) => [
      `ev-${i}`, 'run-1', 'study-1', `f-${i}`, 'doc-1', '-', '12', 'FALSE',
      ...(i === 0 ? ['', '', 'high', ''] : [QUOTE, '1', 'high', 'exact']),
    ]);
    await setupRoutes(target, { schemaRows, evidenceRows });
    await initApp(target, '#/verify?study=study-1');
    await expect(target.locator('.pdf-viewer__hl--unverified')).toHaveCount(count, { timeout: 15_000 });
    await expect(target.locator('.pdf-viewer__hl--active')).toHaveCount(0);
    // ボタンは PDF の描画より先に現れるので、元の文字が見えるまで待つ。
    await expect.poll(async () => (await highlightPixels(target, true)).darkest, { timeout: 15_000 })
      .toBeLessThan(30);
    const original = await highlightPixels(target, true);
    const painted = await highlightPixels(target);
    expect(Math.abs(painted.darkest - original.darkest)).toBeLessThanOrEqual(5);
    return painted.background;
  }

  function expectColor(actual: number[], expected: number[]): void {
    expect(actual).toHaveLength(3);
    expected.forEach((value, i) => expect(Math.abs(actual[i]! - value)).toBeLessThanOrEqual(2));
  }

  const single = await measure(page, 1);
  expectColor(single, [255, 239, 185]);
  const multiple = await context.newPage();
  expectColor(await measure(multiple, 6), single);
  // 先頭の引用を選び、その後ろに未検証のボタンが残る状態で測る。
  await multiple.locator('#verify-focus-matrix tr', { hasText: '項目1' }).locator('.focus-card__matrix-btn').click();
  await expect(multiple.locator('button.pdf-viewer__hl').first()).toHaveClass(/pdf-viewer__hl--active/);
  expectColor((await highlightPixels(multiple)).background, [175, 206, 247]);
});

test('一覧 + 検証フロー: 進捗チップ → ハイライト → 承認 → Decisions 追記 → セレクタ切替の hash 同期', async ({ page }) => {
  const { appendUrls } = await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW],
    evidenceRows: [EVIDENCE_ROW_1, EVIDENCE_ROW_2],
  });
  await initApp(page, '#/verify');

  // 一覧: 進捗チップ付きのセレクタ + 先頭 study（study-1）の自動読込
  const select = page.locator('#verify-study');
  await expect(select).toBeVisible({ timeout: 15_000 });
  await expect(select.locator('option').nth(0)).toHaveText('Smith 2020（判定済み 0 / 1）');
  await expect(select.locator('option').nth(1)).toHaveText('Jones 2021（判定済み 0 / 1）');

  // 2 ペイン + 実 PDF の canvas 描画 + quote ハイライト
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.verify__cell-label')).toHaveText('死亡率');
  await expect(page.locator('.pdf-viewer__page-indicator')).toHaveText('1 / 1 ページ');
  await expect(page.locator('.pdf-viewer__hl--unverified')).toHaveCount(1, { timeout: 15_000 });

  // 判定: 承認 → チップ更新 + Decisions 追記（フォーカスモードの詳細ストリップにスコープする。
  // 判定チップは matrix ボタン / 詳細ストリップ / 直近判定バーの 3 箇所に出るため）
  await page.locator('.verify__action--accept').click();
  await expect(page.locator('#verify-focus-detail .verify__chip')).toHaveText('承認');
  await expect
    .poll(() => appendUrls.filter((url) => url.includes('Decisions') && url.includes(':append')).length)
    .toBeGreaterThan(0);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);

  // セレクタ切替 → URL クエリ同期（?doc=）→ 該当文献の検証データへ切替
  await select.selectOption('study-2');
  await expect(page).toHaveURL(/#\/verify\?study=study-2$/);
  await expect(page.locator('.verify__ai-value')).toHaveText('9', { timeout: 15_000 });
});

// ペインサイズ調整（issue #193）: 左右比率スプリッタをドラッグして比率を変え、
// リロード後も settingsStore（chrome.storage.local）経由で保持されることを検証する
test('ペインサイズ調整: 左右スプリッタのドラッグで比率が変わり、リロード後も保持される', async ({ page }) => {
  // 既定ビューポート（1280px）では判定項目枠の min-width（360px）により PDF 比率の上限が
  // 約 0.634 になり、下でドラッグして保存する 0.640 が「リロード後の表示時に再クランプされる」
  // （R3 の正しい挙動）ため、保持そのものを検証できない。クランプの検証は別テスト
  // （「保存済みの高さがビューポート上限を超えるときは再クランプして表示する（R3）」）の担当なので、
  // ここではクランプが介入しない幅（usable 幅 ≈ 1100px → 上限 ≈ 0.67）へ広げて保持だけを見る
  await page.setViewportSize({ width: 1400, height: 900 });
  await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW],
    evidenceRows: [EVIDENCE_ROW_1, EVIDENCE_ROW_2],
  });
  await initApp(page, '#/verify?study=study-1', undefined, { persistSettings: true });

  const panes = page.locator('.verify__panes');
  await expect(panes).toBeVisible({ timeout: 15_000 });
  const splitter = page.locator('.verify__splitter--vertical');
  await expect(splitter).toHaveAttribute('role', 'separator');
  await expect(splitter).toHaveAttribute('aria-orientation', 'vertical');

  // panesEl / leftPane（.verify__pane--pdf）/ widthSplitter の幅を固定し、ドラッグ量から
  // 比率の変化を決定論的に検証する。未設定時の開始比率は実測（leftPane 幅 /
  // (panesEl 幅 − スプリッタ幅)。issue #193 レビュー指摘 F1・R2）のため、いずれも stub する
  await page.evaluate(() => {
    const stubRect = (selector: string, width: number) => {
      const el = document.querySelector(selector) as HTMLElement;
      el.getBoundingClientRect = () =>
        ({
          width,
          height: 480,
          top: 0,
          left: 0,
          right: width,
          bottom: 480,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect;
    };
    stubRect('.verify__panes', 1200);
    stubRect('.verify__pane--pdf', 700);
    stubRect('.verify__splitter--vertical', 12);
  });
  const usableWidth = 1200 - 12;
  const startRatio = 700 / usableWidth;

  const before = await panes.evaluate((el) => (el as HTMLElement).style.getPropertyValue('--verify-pdf-basis'));
  expect(before).toBe(''); // 既定は未設定

  await dragWidthSplitter(page, 60); // +60px / (1200-12)px

  const after = await panes.evaluate((el) => (el as HTMLElement).style.getPropertyValue('--verify-pdf-basis'));
  expect(after).not.toBe('');
  const ratioAfterDrag = ratioFromBasis(after);
  expect(ratioAfterDrag).toBeCloseTo(startRatio + 60 / usableWidth, 5); // 実測した開始比率からの相対移動

  // リロード後も比率が保持される（settingsStore への永続化 → 検証データ束読込時に読み直す）
  await page.reload();
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  const ratioAfterReload = await page
    .locator('.verify__panes')
    .evaluate((el) => (el as HTMLElement).style.getPropertyValue('--verify-pdf-basis'));
  // リロード後は panesEl / widthSplitter の stub は失われるため、basis は保存済み比率を
  // 実際のスプリッタ幅で再計算した calc() 文字列になる（ratioFromBasis で比率だけ比較する）
  expect(ratioFromBasis(ratioAfterReload)).toBeCloseTo(ratioAfterDrag, 5);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

// issue #193 レビュー指摘 R2: スプリッタ自身の幅（12px）を比率の座標系から除かないと、
// ドラッグ開始時に約 6px ジャンプし、ドラッグ量とペイン幅の変化が 1:1 にならない
// （修正前の実測: 幅 2400px で +1px ドラッグ → PDF ペインが 5.3px 縮む）。
// rect のスタブなし・実レイアウトで再現する
test('ペインサイズ調整: 広いビューポートで 1px ドラッグすると PDF ペインの実測幅もおよそ 1px だけ変わる', async ({
  page,
}) => {
  await page.setViewportSize({ width: 2400, height: 900 });
  await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW],
    evidenceRows: [EVIDENCE_ROW_1, EVIDENCE_ROW_2],
  });
  await initApp(page, '#/verify?study=study-1', undefined, { persistSettings: true });
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });

  const pdfPane = page.locator('.verify__pane--pdf');
  const widthBefore = (await pdfPane.boundingBox())?.width as number;

  await dragWidthSplitter(page, 1);

  const widthAfter = (await pdfPane.boundingBox())?.width as number;
  expect(Math.abs(widthAfter - widthBefore - 1)).toBeLessThanOrEqual(2);
});

// ペインサイズ調整（issue #193）: キーボード操作（矢印キー）とダブルクリックリセットの実ブラウザ確認
test('ペインサイズ調整: 矢印キーで比率・高さを調整でき、ダブルクリックで既定へ戻せる', async ({ page }) => {
  await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW],
    evidenceRows: [EVIDENCE_ROW_1, EVIDENCE_ROW_2],
  });
  await initApp(page, '#/verify?study=study-1', undefined, { persistSettings: true });
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });

  await page.evaluate(() => {
    const stubRect = (selector: string, width: number) => {
      const el = document.querySelector(selector) as HTMLElement;
      el.getBoundingClientRect = () =>
        ({
          width,
          height: 480,
          top: 0,
          left: 0,
          right: width,
          bottom: 480,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect;
    };
    stubRect('.verify__panes', 1200);
    stubRect('.verify__pane--pdf', 700);
    stubRect('.verify__splitter--vertical', 12);
  });
  const usableWidth = 1200 - 12; // スプリッタ幅（12px）を除いた座標系（issue #193 レビュー指摘 R2）
  const startRatio = 700 / usableWidth;

  const widthSplitter = page.locator('.verify__splitter--vertical');
  await widthSplitter.focus();
  await page.keyboard.press('ArrowRight');
  const ratioAfterFirstArrow = await page
    .locator('.verify__panes')
    .evaluate((el) => (el as HTMLElement).style.getPropertyValue('--verify-pdf-basis'))
    .then(ratioFromBasis);
  expect(ratioAfterFirstArrow).toBeCloseTo(startRatio + 0.02, 5);

  // issue #193 レビュー指摘 F4: onPaneLayoutChange はストア購読を同期的に発火させ、
  // キャッシュ済みパネルが detach → reattach される。commitPaneLayout がスプリッタへの
  // フォーカスを復元しないと、1 回目の矢印キーで <body> へフォーカスが逃げ 2 回目が効かない。
  // ここではフォーカスを取り直さず（Tab 相当で移った状態のまま）連続で押せることを確認する
  await expect(widthSplitter).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const ratioAfterSecondArrow = await page
    .locator('.verify__panes')
    .evaluate((el) => (el as HTMLElement).style.getPropertyValue('--verify-pdf-basis'))
    .then(ratioFromBasis);
  expect(ratioAfterSecondArrow).toBeCloseTo(startRatio + 0.04, 5);
  expect(ratioAfterSecondArrow).not.toBeCloseTo(ratioAfterFirstArrow, 5);

  // ダブルクリックで既定（未設定 = カスタムプロパティなし）へ戻る。実クリック列（Playwright の
  // 高レベル dblclick()）で検証する — F2 の修正（無変化な pointerup では commit しない）に
  // より、2 クリック間の pointerup が route 再描画を起こさなくなり、実クリックでも問題なく
  // 動く（issue #193 レビュー指摘 R1。以前は合成 dblclick イベントで代用していたが、
  // それでは実クリック列の経路を検証できていなかった）
  await widthSplitter.dblclick();
  const afterReset = await page
    .locator('.verify__panes')
    .evaluate((el) => (el as HTMLElement).style.getPropertyValue('--verify-pdf-basis'));
  expect(afterReset).toBe('');

  // 高さスプリッタも矢印キーで調整でき（連続 2 回とも効く）、ダブルクリックで既定へ戻る
  const heightSplitter = page.locator('.verify__splitter--horizontal');
  await expect(heightSplitter).toHaveAttribute('role', 'separator');
  await expect(heightSplitter).toHaveAttribute('aria-orientation', 'horizontal');
  await heightSplitter.focus();
  await page.keyboard.press('ArrowDown');
  const formPane = page.locator('.verify__pane--form');
  const heightAfterFirstArrow = await formPane.evaluate((el) =>
    (el as HTMLElement).style.getPropertyValue('--verify-form-height'),
  );
  expect(heightAfterFirstArrow).not.toBe('');

  await expect(heightSplitter).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const heightAfterSecondArrow = await formPane.evaluate((el) =>
    (el as HTMLElement).style.getPropertyValue('--verify-form-height'),
  );
  expect(heightAfterSecondArrow).not.toBe(heightAfterFirstArrow);
  expect(parseFloat(heightAfterSecondArrow)).toBe(parseFloat(heightAfterFirstArrow) + 24);

  // 高さ側も実クリック列で確定的にリセットできる（R1 と同じ理由）
  await heightSplitter.dblclick();
  const heightAfterReset = await formPane.evaluate((el) =>
    (el as HTMLElement).style.getPropertyValue('--verify-form-height'),
  );
  expect(heightAfterReset).toBe('');

  // 既存のキーボードショートカット（a = 承認）はスプリッタ操作後も壊れていない
  // （handleKeydown のスプリッタ除外ガードが他要素にフォーカスがあるときの動作を妨げないこと）
  await page.locator('.verify__action--accept').first().focus();
  await page.keyboard.press('a');
  await expect(page.locator('#verify-focus-detail .verify__chip')).toHaveText('承認', {
    timeout: 15_000,
  });
});

// issue #193 レビュー指摘 R3: 27 インチ等の広い画面で保存した高さ（例 1500px）を、
// ノート PC 等の狭いビューポートで読み込んだときに再クランプされることを実ブラウザで確認する。
// クランプを通さない場合、判定項目枠が画面外へはみ出す
test('ペインサイズ調整: 保存済みの高さがビューポート上限を超えるときは再クランプして表示する（R3）', async ({
  page,
}) => {
  // initApp（persistSettings 版）より先に登録することで、chrome.storage.local のスタブが
  // 読む localStorage へ事前に保存値を書いておく（addInitScript は登録順にナビゲーション前に実行される）
  await page.addInitScript(() => {
    window.localStorage.setItem(
      'e2e-chrome-storage:settings.verifyPaneLayout',
      JSON.stringify({ formPaneHeight: 1500, pdfPaneRatio: null }),
    );
  });
  await page.setViewportSize({ width: 1400, height: 720 });
  await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW],
    evidenceRows: [EVIDENCE_ROW_1, EVIDENCE_ROW_2],
  });
  await initApp(page, '#/verify?study=study-1', undefined, { persistSettings: true });

  const formPane = page.locator('.verify__pane--form');
  await expect(formPane).toBeVisible({ timeout: 15_000 });
  const height = (await formPane.boundingBox())?.height as number;
  // クランプ上限 = max(720 - 80, 240) = 640。保存値 1500px のまま描画されると画面外へはみ出す
  expect(height).toBeLessThanOrEqual(720 - 80);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

// スクロールリセットの回帰テスト（issue #192）: 判定保存の非同期ストア更新は route 全体を
// replaceChildren で作り直し、キャッシュ済みパネルが detach → reattach される。実ブラウザは
// このとき内側スクロールコンテナの位置を 0 にリセットするため、bootstrap の退避・復元
// （data-preserve-scroll）が効いていることを、判定 → Decisions 追記（保存完了）後の
// スクロール位置で確認する。承認後の自動送りによる scrollIntoView の影響を受けないよう、
// 未判定セルは 1 件だけにする（movedTo なし = 判定時のスクロール副作用なし）
test('判定保存（非同期ストア更新）の再描画でもペイン内のスクロール位置が保持される（issue #192）', async ({
  page,
}) => {
  const { appendUrls } = await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW],
    evidenceRows: [EVIDENCE_ROW_1, EVIDENCE_ROW_2],
  });
  await initApp(page, '#/verify?study=study-1');

  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.pdf-viewer__hl--unverified')).toHaveCount(1, { timeout: 15_000 });

  // リスト表示へ切替（報告の再現手順）+ fixture のセル数に依存せず決定的に
  // スクロール可能な高さへ制限する
  await page.locator('#verify-layout-toggle').click();
  await expect(page.locator('#verify-focus-card')).toHaveCount(0);
  await page.addStyleTag({
    content: '.verify__pane--form { max-height: 120px; } .pdf-viewer__scroller { max-height: 120px; }',
  });

  // 右ペイン / PDF ペインを中間位置へスクロールする。末尾（最大値）だと承認後に
  // セル内容が縮んで scrollHeight が減り、復元値が新しい最大値へクランプされて
  // 位置比較が成立しないため、縮小後も範囲内に収まる中間値を使う
  const formPane = page.locator('.verify__pane--form');
  const pdfScroller = page.locator('.pdf-viewer__scroller');
  const formScrollTop = await formPane.evaluate((node) => {
    node.scrollTop = 10_000;
    const max = node.scrollTop;
    node.scrollTop = Math.min(60, max);
    return node.scrollTop;
  });
  const viewerScrollTop = await pdfScroller.evaluate((node) => {
    node.scrollTop = 10_000;
    const max = node.scrollTop;
    node.scrollTop = Math.min(60, max);
    return node.scrollTop;
  });
  expect(formScrollTop).toBeGreaterThan(0);
  expect(viewerScrollTop).toBeGreaterThan(0);

  // 判定は DOM click で発火する（Playwright のクリックは画面外のボタンを可視化する
  // 自動スクロールを伴い、退避対象の位置そのものを動かしてしまうため）
  await page
    .locator('.verify__action--accept')
    .evaluate((node) => (node as HTMLElement).click());

  // 保存完了（Decisions 追記 = 非同期ストア更新の再描画が走った後）でも
  // 両ペインのスクロール位置が保持される
  await expect
    .poll(() => appendUrls.filter((url) => url.includes('Decisions') && url.includes(':append')).length)
    .toBeGreaterThan(0);
  await expect.poll(() => formPane.evaluate((node) => node.scrollTop)).toBe(formScrollTop);
  await expect.poll(() => pdfScroller.evaluate((node) => node.scrollTop)).toBe(viewerScrollTop);
});

test('狭い窓幅で承認して次の未判定セルへ進んでもページの横位置を保つ', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  const countryEvidence = [...EVIDENCE_ROW_1];
  countryEvidence[0] = 'ev-country';
  countryEvidence[3] = 'f-country';
  countryEvidence[6] = 'Japan';
  const { appendUrls } = await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW, STUDY_FIELD_ROW_2],
    evidenceRows: [EVIDENCE_ROW_1, countryEvidence],
  });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.pdf-viewer__hl--unverified')).toHaveCount(2, { timeout: 15_000 });
  await page.locator('#verify-layout-toggle').click();
  await expect(page.locator('#verify-focus-card')).toHaveCount(0);
  await expect(page.locator('.verify__action--accept')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(true);
  // 操作前の位置を明示し、クリックの自動スクロールが混ざらないキーボード操作で判定する。
  await page.evaluate(() => window.scrollTo(0, window.scrollY));
  expect(await page.evaluate(() => window.scrollX)).toBe(0);
  await page.keyboard.press('a');
  await expect
    .poll(() => appendUrls.filter((url) => url.includes('Decisions') && url.includes(':append')).length)
    .toBeGreaterThan(0);
  await expect(page.locator('.verify__cell--focused')).toHaveAttribute('data-cell-key', /f-country/);
  await expect.poll(() => page.evaluate(() => window.scrollX)).toBe(0);
});

test('一覧表示で値が長くても、判定済みの行と AI の値が判定項目の枠に収まり、ページに横スクロールが出ない', async ({
  page,
}) => {
  // 複数選択や質的テーマの引用で値が長いと、判定済みの行（省略表示の 1 行）の幅が
  // ページ全体へ伝わり、広い窓でも右ペインが画面外まで伸びていた（v0.17.0 で実機報告）
  await page.setViewportSize({ width: 1600, height: 900 });
  const longValue = Array.from({ length: 12 }, (_, index) => `Formal clinical documentation education ${index}`).join('; ');
  const totalEvidence = EVIDENCE_ROW_1.map((cell, index) => (index === 6 ? longValue : cell));
  const countryEvidence = [...totalEvidence];
  countryEvidence[0] = 'ev-country';
  countryEvidence[3] = 'f-country';
  await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW, STUDY_FIELD_ROW_2],
    evidenceRows: [totalEvidence, countryEvidence],
  });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await page.locator('#verify-layout-toggle').click();
  await expect(page.locator('.verify__action--accept')).toHaveCount(2);

  // 2 件承認すると、1 件目が判定済みブロックの 1 行へ移る（2 件目は直近判定として上に残る）
  await page.keyboard.press('a');
  await expect(page.locator('.verify__cell--focused')).toHaveAttribute('data-cell-key', /f-country/);
  await page.keyboard.press('a');
  await expect(page.locator('.verify__decided-value')).toHaveCount(1);

  const layout = await page.evaluate(() => {
    const right = (selector: string): number => document.querySelector(selector)!.getBoundingClientRect().right;
    return {
      docScroll: document.documentElement.scrollWidth,
      paneRight: right('.verify__pane--form'),
      decidedRight: right('.verify__cell--decided'),
      aiValueRight: right('.verify__ai-value'),
    };
  });
  expect(layout.docScroll).toBeLessThanOrEqual(1600);
  expect(layout.decidedRight).toBeLessThanOrEqual(layout.paneRight);
  expect(layout.aiValueRight).toBeLessThanOrEqual(layout.paneRight);
});

// AI 抽出結果なし（no_result）バナー: RUN_ROW は study-1,study-2 の両方を対象にしているが、
// Evidence は study-1 ぶんしか渡さない → study-2 は「完了 run の対象だったが Evidence が
// 1 行も生成されなかった study」として #verify-no-ai-result バナーが出る（Evidence がある
// study-1 では出ない）
test('AI 抽出結果なし（no_result）study: セレクタ切替に応じて #verify-no-ai-result バナーが表示/非表示になる', async ({
  page,
}) => {
  await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW],
    evidenceRows: [EVIDENCE_ROW_1],
  });
  await initApp(page, '#/verify');

  const select = page.locator('#verify-study');
  await expect(select).toBeVisible({ timeout: 15_000 });
  // セレクタのラベルにも印が付く（study-2 = no_result）
  await expect(select.locator('option').nth(0)).toHaveText('Smith 2020（判定済み 0 / 1）');
  await expect(select.locator('option').nth(1)).toHaveText(
    'Jones 2021［AI 抽出結果なし］（判定済み 0 / 1）',
  );

  // 既定選択（先頭 = study-1・Evidence あり）ではバナーが出ない
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#verify-no-ai-result')).toHaveCount(0);

  // study-2（no_result）へ切替 → バナーが表示される
  await select.selectOption('study-2');
  await expect(page).toHaveURL(/#\/verify\?study=study-2$/);
  await expect(page.locator('#verify-no-ai-result')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#verify-no-ai-result')).toContainText('AI 抽出結果がありません');
  // study-2 の検証データ束の読込完了（パネル表示）を待ってから切り替える。読込中の切替は
  // openVerifyStudy の verifyLoading 再入ガードが弾くため、待たずに戻すと遅い環境で
  // selectedStudyId が study-2 のまま残りバナーが消えない（実行速度依存のフレーク防止）
  await expect(page.locator('#verify-doc-loading')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });

  // study-1（Evidence あり）へ戻す → バナーが消える
  await select.selectOption('study-1');
  await expect(page).toHaveURL(/#\/verify\?study=study-1$/);
  await expect(page.locator('#verify-no-ai-result')).toHaveCount(0);
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

// 和文アンカリング（issue #95 層 1）の E2E 実弾: 実 PDF（minimalJaPdf）を pdfjs が
// 実際にロードし、getTextContent が返す和文テキスト層に対して、アプリ側の
// 正規化（normalizeTextWithMap）→ アンカリング（collectOccurrences の indexOf 一致）→
// ハイライト（highlightMap）のパイプラインが実際に動くことを確認する。
// quote と抽出テキスト（.txt）・PDF 本体の 3 者を和文で揃え、Evidence の
// anchor_status='exact' が実際にハイライト矩形の描画まで到達することを見る
// （requirements.md §5 の段階的マッチングのうち exact / normalized は同一コード経路を通る）
test('和文 fixture: 抽出テキスト → アンカリング（exact）→ ハイライトが通る（issue #95 層 1）', async ({
  page,
}) => {
  const JA_QUOTE = '死亡率は12パーセントであった';
  const JA_STUDY_FIELD_ROW = [
    '1', 'f-total', '1', 'results', 'mortality_pct', '死亡率', 'study', 'text', '', '',
    'TRUE', '全体の死亡率を抽出する。', '', 'FALSE', '',
  ];
  const JA_EVIDENCE_ROW = [
    'ev-ja-1', 'run-1', 'study-1', 'f-total', 'doc-1', '-', '12', 'FALSE', JA_QUOTE, '1', 'high', 'exact',
  ];
  await setupRoutes(page, {
    schemaRows: [JA_STUDY_FIELD_ROW],
    evidenceRows: [JA_EVIDENCE_ROW, EVIDENCE_ROW_2],
    pdfBuilder: () => minimalJaPdf(JA_QUOTE),
    extractedText: JA_QUOTE,
  });
  await initApp(page, '#/verify');

  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.verify__cell-label')).toHaveText('死亡率');
  await expect(page.locator('.pdf-viewer__page-indicator')).toHaveText('1 / 1 ページ');

  // 和文 quote が実 PDF のテキスト層上で exact アンカリングされ、ハイライト矩形が
  // 描画されること（座標はダミーフォントの等幅近似だが、幅・高さが 0 でないことまで見る）
  const highlight = page.locator('.pdf-viewer__hl--unverified');
  await expect(highlight).toHaveCount(1, { timeout: 15_000 });
  const box = await highlight.evaluate((node) => {
    const rect = (node as HTMLElement).getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  });
  expect(box.width).toBeGreaterThan(0);
  expect(box.height).toBeGreaterThan(0);

  // ハイライトクリック → フォームへジャンプ（英文と同じ導線が和文でも壊れないこと）
  await highlight.scrollIntoViewIfNeeded();
  const clickBox = (await highlight.boundingBox())!;
  await page.mouse.click(clickBox.x + clickBox.width / 2, clickBox.y + clickBox.height / 2);
  await expect(page.locator('#verify-focus-detail .verify__quote-jump')).toBeVisible();
  await highlight.focus();
  await highlight.press('Enter');
  await expect(page.locator('#verify-focus-detail .verify__quote-jump')).toBeVisible();
});

test('幅 1280px で値が長くても、左メニューが潰れず、項目の一覧表が判定項目の枠に収まる', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  // 値が長いと、省略されない表が本文の幅を押し広げて左メニューを潰していた
  const longValue = 'Until postoperative day 7 or hospital discharge, whichever came first, with a telephone follow-up at day 30';
  const longEvidenceRow = EVIDENCE_ROW_1.map((cell, index) => (index === 6 ? longValue : cell));
  await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW, STUDY_FIELD_ROW_2],
    evidenceRows: [longEvidenceRow, EVIDENCE_ROW_2],
  });
  await initApp(page, '#/verify?study=study-1');

  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  const matrixButtons = page.locator('#verify-focus-matrix .focus-card__matrix-btn');
  await expect(matrixButtons).toHaveCount(2);
  await expect(matrixButtons.nth(0)).toContainText(longValue);

  await expect(page.locator('.app__sidebar')).toHaveJSProperty('offsetWidth', 220);
  const layout = await page.evaluate(() => ({
    docScroll: document.documentElement.scrollWidth,
    matrixRight: document.querySelector('#verify-focus-matrix')!.getBoundingClientRect().right,
    paneRight: document.querySelector('.verify__pane--form')!.getBoundingClientRect().right,
  }));
  expect(layout.docScroll).toBeLessThanOrEqual(1280);
  expect(layout.matrixRight).toBeLessThanOrEqual(layout.paneRight);
  // 判定のバッジ（値の右の末尾グループ）が枠の中に見えている
  await expect(matrixButtons.nth(0).locator('.focus-card__matrix-trailing')).toBeInViewport();
});

test('幅 1280px で群が 3 つあっても、各セルの値と判定のバッジが見え、ページに横スクロールが出ない', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  // 群ごとの Evidence（arm:1〜3）。群が列になるので、値の列が 3 本の一覧表になる
  const armRows = ['1', '2', '3'].map((arm) =>
    ARM_EVIDENCE_ROW.map((cell, index) => (index === 0 ? `ev-arm-${arm}` : index === 5 ? `arm:${arm}` : cell)),
  );
  await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW, ARM_FIELD_ROW, OUTCOME_FIELD_ROW],
    evidenceRows: [EVIDENCE_ROW_1, EVIDENCE_ROW_2, ...armRows],
  });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });

  const names = page.locator('.verify__arm-name');
  await expect(names).toHaveCount(3);
  for (let index = 0; index < 3; index += 1) {
    await names.nth(index).fill(`群 ${index + 1}`);
  }
  await page.locator('#verify-arm-confirm').click();
  const armTab = page.locator('.verify__tab', { hasText: '群（arm）' });
  await expect(armTab).toBeEnabled();
  await armTab.click();
  await expect(page.locator('#verify-focus-matrix thead th')).toHaveCount(4);

  await expect(page.locator('.app__sidebar')).toHaveJSProperty('offsetWidth', 220);
  const layout = await page.evaluate(() => ({
    docScroll: document.documentElement.scrollWidth,
    cells: [...document.querySelectorAll('#verify-focus-matrix .focus-card__matrix-btn')].map((button) => {
      const cell = (button.closest('td') as HTMLElement).getBoundingClientRect();
      const value = (button.querySelector('.focus-card__matrix-value') as HTMLElement).getBoundingClientRect();
      const trailing = (button.querySelector('.focus-card__matrix-trailing') as HTMLElement).getBoundingClientRect();
      return { valueWidth: value.width, overflow: trailing.right - cell.right };
    }),
  }));
  expect(layout.docScroll).toBeLessThanOrEqual(1280);
  expect(layout.cells).toHaveLength(3);
  for (const cell of layout.cells) {
    // 値が数文字ぶん見え、判定のバッジがセルからはみ出さない（収まらない分は枠の中で横スクロールする）
    expect(cell.valueWidth).toBeGreaterThanOrEqual(30);
    expect(cell.overflow).toBeLessThanOrEqual(0);
  }
});

test('承認クリック後にユニット内の次の未判定セルへ自動遷移する（フォーカスモードのマトリクス）', async ({ page }) => {
  await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW, STUDY_FIELD_ROW_2],
    evidenceRows: [EVIDENCE_ROW_1, EVIDENCE_ROW_2],
  });
  await initApp(page, '#/verify?study=study-1');

  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  // 死亡率 + 国は同じ section（results）のため同一ユニットの 2 行として出る
  const matrixButtons = page.locator('#verify-focus-matrix .focus-card__matrix-btn');
  await expect(matrixButtons).toHaveCount(2);

  // 初期フォーカス = 最初の未判定セル（先頭 = 死亡率）
  await expect(matrixButtons.nth(0)).toHaveClass(/focus-card__matrix-btn--focused/);
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText('死亡率');

  // 承認 → 同一ユニット内の次の未判定セル（国）へフォーカスが自動遷移する（j キー不要）
  await page.locator('#verify-focus-detail .verify__action--accept').click();
  await expect(matrixButtons.nth(1)).toHaveClass(/focus-card__matrix-btn--focused/);
  await expect(matrixButtons.nth(0)).not.toHaveClass(/focus-card__matrix-btn--focused/);
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText('国');
});

test('フォーカスモード: マトリクス表示 → 判定の自動送り → ユニット送り → 直近判定の undo → リスト表示切替', async ({
  page,
}) => {
  // results（死亡率・国）と design（出版年）の 2 section = 2 ユニットを作り、
  // ユニット内送り・ユニット完了 → 次ユニット送りの双方を 1 本のシナリオで確認する
  const STUDY_FIELD_ROW_YEAR = [
    '1', 'f-year', '3', 'design', 'pub_year', '出版年', 'study', 'text', '', '',
    'FALSE', 'Report the publication year.', '', 'FALSE', '',
  ];
  const COUNTRY_EVIDENCE_ROW = [
    'ev-1c', 'run-1', 'study-1', 'f-country', 'doc-1', '-', 'Japan', 'FALSE', QUOTE, '1', 'high', 'exact',
  ];
  const YEAR_EVIDENCE_ROW = [
    'ev-1y', 'run-1', 'study-1', 'f-year', 'doc-1', '-', '2020', 'FALSE', QUOTE, '1', 'high', 'exact',
  ];
  await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW, STUDY_FIELD_ROW_2, STUDY_FIELD_ROW_YEAR],
    evidenceRows: [EVIDENCE_ROW_1, COUNTRY_EVIDENCE_ROW, YEAR_EVIDENCE_ROW],
  });
  await initApp(page, '#/verify?study=study-1');

  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });

  // 既定表示 = フォーカスモード（マトリクス + 位置 + 詳細ストリップ）
  await expect(page.locator('#verify-focus-card')).toBeVisible();
  await expect(page.locator('#verify-focus-position')).toHaveText('ユニット 1 / 2（残り 2）');
  await expect(page.locator('#verify-focus-matrix tbody tr')).toHaveCount(2); // results（死亡率 + 国）
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText('死亡率');

  const focusResults = await new AxeBuilder({ page }).analyze();
  expect(focusResults.violations).toEqual([]);

  // 抽出指示の折りたたみ（issue #81）: with_ai レビューのセルカードは既定で畳んだ状態 →
  // 開くと extraction_instruction を表示する（独立入力モードの常時表示とは別に追加）
  const instructionToggle = page.locator('#verify-focus-detail .verify__instruction-toggle');
  await expect(instructionToggle).toBeVisible();
  await expect(instructionToggle).not.toHaveAttribute('open', '');
  await instructionToggle.locator('summary').click();
  await expect(instructionToggle).toHaveAttribute('open', '');
  await expect(instructionToggle.locator('.verify__instruction')).toHaveText('Report overall mortality.');

  const toggleOpenResults = await new AxeBuilder({ page }).analyze();
  expect(toggleOpenResults.violations).toEqual([]);

  // ユニット送りボタン（issue #82）: Shift+J/K と同じ着地ロジックをマウスでも実行できる。
  // 先頭ユニットのため前ボタンは disabled（折り返さない）、次ボタンは有効
  const prevUnitButton = page.locator('.focus-card__nav--prev');
  const nextUnitButton = page.locator('.focus-card__nav--next');
  await expect(prevUnitButton).toBeDisabled();
  await expect(nextUnitButton).toBeEnabled();
  await nextUnitButton.click();
  await expect(page.locator('#verify-focus-position')).toHaveText('ユニット 2 / 2（残り 2）');
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText('出版年');
  // 末尾ユニットのため次ボタンは disabled、前ボタンは有効
  await expect(nextUnitButton).toBeDisabled();
  await expect(prevUnitButton).toBeEnabled();
  await prevUnitButton.click();
  await expect(page.locator('#verify-focus-position')).toHaveText('ユニット 1 / 2（残り 2）');
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText('死亡率');

  // 承認 → 同一ユニット内の次の未判定セル（国）へ自動送り。ユニット位置はまだ変わらない
  await page.locator('#verify-focus-detail .verify__action--accept').click();
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText('国');
  await expect(page.locator('#verify-focus-position')).toHaveText('ユニット 1 / 2（残り 2）');

  // 承認 → ユニット完了 → 次の未判定ユニット（design セクション）の先頭セルへ自動送り
  await page.locator('#verify-focus-detail .verify__action--accept').click();
  await expect(page.locator('#verify-focus-position')).toHaveText('ユニット 2 / 2（残り 1）');
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText('出版年');
  await expect(page.locator('#verify-focus-matrix tbody tr')).toHaveCount(1); // design（出版年のみ）

  // 承認 → 全ユニット判定済み
  await page.locator('#verify-focus-detail .verify__action--accept').click();
  await expect(page.locator('#verify-focus-position')).toHaveText('ユニット 2 / 2（残り 0）');

  // 連続 3 件の承認（死亡率・国・出版年）を通しても、楽観ロックの偽競合（issue #248 回帰 2:
  // Sheets スタブが append を反映しないと 2 件目以降で偽の AnnotationConflictError が起きる）が
  // 再発していないことを明示的に確認する（再発時はタイムアウトではなくここで明確に失敗させる）
  await expect(page.locator('#verify-conflict-warning')).toHaveCount(0);

  // 直近判定バー（ユニットをまたいでも直近判定セルへ z / クリックで戻せる）
  const recentBar = page.locator('#verify-focus-recent');
  await expect(recentBar).toContainText('出版年');
  await recentBar.locator('.focus-card__recent-undo').click();
  await expect(page.locator('#verify-focus-position')).toHaveText('ユニット 2 / 2（残り 1）');
  await expect(page.locator('#verify-focus-recent')).toHaveCount(0);

  // リスト表示へ切替 → パネルを作り直さず即時に従来 UI（判定済みブロック等）へ変わる
  const layoutToggle = page.locator('#verify-layout-toggle');
  await expect(layoutToggle).toHaveAttribute('aria-pressed', 'true');
  await layoutToggle.click();
  await expect(layoutToggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#verify-focus-card')).toHaveCount(0);
  await expect(page.locator('.verify__group-heading').first()).toBeVisible();
  // 死亡率・国（判定済みブロックのコンパクト行）+ 出版年（未判定の通常カード）= 3 件
  await expect(page.locator('.verify__cell')).toHaveCount(3);

  const listResults = await new AxeBuilder({ page }).analyze();
  expect(listResults.violations).toEqual([]);
});

test('回転ページ（/Rotate 90 の表ページ）でもハイライトが本文位置に重なる', async ({ page }) => {
  await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW],
    evidenceRows: [EVIDENCE_ROW_1, EVIDENCE_ROW_2],
    rotatedPdf: true,
  });
  await initApp(page, '#/verify?study=study-1');

  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  const highlight = page.locator('.pdf-viewer__hl--unverified');
  await expect(highlight).toHaveCount(1, { timeout: 15_000 });

  // 生座標の縦書き item（Tm [0 1 -1 0 100 72]・フォント 12pt）は、回転込みの写像で
  // 表示座標 left = 72 / top = 100 - 12 = 88 の「横長」矩形になる
  const box = await highlight.evaluate((node) => {
    const style = (node as HTMLElement).style;
    return {
      left: parseFloat(style.left),
      top: parseFloat(style.top),
      width: parseFloat(style.width),
      height: parseFloat(style.height),
    };
  });
  expect(Math.abs(box.left - 72)).toBeLessThan(2);
  expect(Math.abs(box.top - 88)).toBeLessThan(2);
  expect(box.width).toBeGreaterThan(box.height);
});

test('?study= 直リンク + 群構成の確定: タブディム → 確定 → ArmStructures 追記 → arm タブ有効', async ({ page }) => {
  const { appendUrls } = await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW, ARM_FIELD_ROW, OUTCOME_FIELD_ROW],
    evidenceRows: [EVIDENCE_ROW_1, EVIDENCE_ROW_2, ARM_EVIDENCE_ROW],
  });
  await initApp(page, '#/verify?study=study-1');

  // ?study= 直リンクで doc-1 が選択される
  await expect(page.locator('#verify-study')).toHaveValue('study-1', { timeout: 15_000 });
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });

  // arm 未確定: arm タブがディムされ、確定カードが AI ドラフト（arm:1）を出す
  const armTab = page.locator('.verify__tab', { hasText: '群（arm）' });
  await expect(armTab).toBeDisabled();
  await expect(page.locator('#verify-arm-card .verify__arm-lead')).toContainText(
    'まず群構成を確定してください',
  );
  await expect(page.locator('.verify__arm-key')).toHaveText('arm:1');

  // 名称を入れて確定 → 楽観反映（要約 + タブ有効化）+ ArmStructures への追記（タブ作成込み）
  await page.locator('.verify__arm-name').fill('介入群');
  await page.locator('#verify-arm-confirm').click();
  await expect(page.locator('.verify__arm-summary')).toContainText('群構成: 1 群（version 1）');
  await expect(armTab).toBeEnabled();
  await expect
    .poll(() => appendUrls.filter((url) => url.includes(':batchUpdate')).length)
    .toBeGreaterThan(0);
  await expect
    .poll(() => appendUrls.filter((url) => url.includes('ArmStructures!A1:append')).length)
    .toBeGreaterThan(0);

  // arm タブへ切替 → フォーカスモードのユニット見出し（section 名）+ 群列ラベル + セルが検証できる
  // （arm タブのユニットは section 単位・群が列になる。ui-flow.md §7）
  await armTab.click();
  await expect(page.locator('.focus-card__heading')).toHaveText('outcomes');
  await expect(page.locator('#verify-focus-matrix thead th').nth(1)).toHaveText('介入群');
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText('群の N');

  // outcome タブへ切替 → 人手で見落としアウトカムを宣言し、Evidence なしセルを表示
  const outcomeTab = page.locator('.verify__tab', { hasText: 'アウトカム' });
  await expect(outcomeTab).toBeEnabled();
  await outcomeTab.click();
  await expect(page.locator('#verify-outcome-add')).toBeVisible();
  await page.locator('#verify-outcome-key').fill('mortality_extra');
  await page.locator('#verify-outcome-time').fill('30d');
  const decisionsBefore = appendUrls.filter(
    (url) => url.includes('Decisions') && url.includes(':append'),
  ).length;
  await page.locator('#verify-outcome-add-button').click();
  // outcome_result のユニットは outcome × time の組ごと（群は列へ横結合される。ui-flow.md §7）
  await expect(page.locator('.focus-card__heading')).toHaveText('mortality_extra ／ 時点: 30d');
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText('イベント数');
  await expect(page.locator('#verify-focus-detail .verify__cell')).toContainText('AI 抽出なし');
  await expect
    .poll(
      () =>
        appendUrls.filter((url) => url.includes('Decisions') && url.includes(':append')).length,
    )
    .toBeGreaterThan(decisionsBefore);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('左ペイン表示切替: 抽出テキストへ切替 → 出所文書 / ページ番号 / mark 強調の文脈 → 根拠クリックでスニペットが変わる', async ({
  page,
}) => {
  // f-country の quote は同一 PDF 本文（QUOTE）の部分文字列にして、1 ページ PDF のままでも
  // クリックで異なるスニペットが表示されることを確認できるようにする
  const COUNTRY_EVIDENCE_ROW = [
    'ev-1c', 'run-1', 'study-1', 'f-country', 'doc-1', '-', 'Japan', 'FALSE', '12 percent', '1', 'high', 'exact',
  ];
  await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW, STUDY_FIELD_ROW_2],
    evidenceRows: [EVIDENCE_ROW_1, COUNTRY_EVIDENCE_ROW],
  });
  await initApp(page, '#/verify?study=study-1');

  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  // f-country の quote（'12 percent'）は f-total の quote の部分文字列のため、page 1 に
  // 2 件のハイライトが出る（死亡率の全文 + 国の部分文字列）
  await expect(page.locator('.pdf-viewer__hl--unverified')).toHaveCount(2, { timeout: 15_000 });

  // 抽出テキストへ切替
  const textModeButton = page.locator('.verify__view-toggle-btn', { hasText: '抽出テキスト' });
  await textModeButton.click();
  await expect(textModeButton).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.verify__pdf-body')).toBeHidden();
  await expect(page.locator('.verify__text-body')).toBeVisible();

  // 初期フォーカス（死亡率）の出所文書 / ページ番号 / mark 強調 + 前後文脈
  await expect(page.locator('.text-viewer__doc-label')).toContainText('smith2020.pdf');
  await expect(page.locator('.text-viewer__doc-label')).toContainText('本論文');
  await expect(page.locator('.text-viewer__page')).toHaveText('1 ページ');
  await expect(page.locator('mark.text-viewer__mark')).toHaveText(QUOTE);

  // 別セル（国）へフォーカス（フォーカスモードのマトリクス経由） → 同じ PDF 本文の別範囲
  // （部分文字列）のスニペットへ差し替わる
  const countryRow = page
    .locator('#verify-focus-matrix tbody tr')
    .filter({ has: page.locator('th', { hasText: '国' }) });
  await countryRow.locator('.focus-card__matrix-btn').click();
  await expect(page.locator('mark.text-viewer__mark')).toHaveText('12 percent');

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('複数文書 study: 文書切替タブ + 別文書由来のセルへフォーカスで出所 PDF へ自動切替', async ({
  page,
}) => {
  await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW, STUDY_FIELD_ROW_2],
    // ev-1（死亡率）= 本論文（doc-1）、ev-1b（国）= 試験登録（doc-1b）。同一 study の 2 文書
    evidenceRows: [
      EVIDENCE_ROW_1,
      ['ev-1b', 'run-1', 'study-1', 'f-country', 'doc-1b', '-', 'Japan', 'FALSE', QUOTE, '1', 'high', 'exact'],
      EVIDENCE_ROW_2,
    ],
  });
  await initApp(page, '#/verify?study=study-1', multiDocDocuments());

  // 進捗チップは study 単位（study-1 は 2 セル）
  await expect(page.locator('#verify-study')).toHaveValue('study-1', { timeout: 15_000 });
  await expect(page.locator('#verify-study option').nth(0)).toHaveText('Smith 2020（判定済み 0 / 2）');

  // 文書切替タブ: 本論文（active）+ 試験登録の 2 枚
  const docTabs = page.locator('.verify__doc-tabs .verify__doc-tab');
  await expect(docTabs).toHaveCount(2, { timeout: 15_000 });
  await expect(docTabs.nth(0)).toContainText('本論文');
  await expect(docTabs.nth(0)).toContainText('smith2020.pdf');
  await expect(docTabs.nth(1)).toContainText('試験登録');
  await expect(docTabs.nth(0)).toHaveClass(/verify__doc-tab--active/);

  // 初期は本論文（doc-1）を表示し、死亡率の quote がハイライトされる
  await expect(page.locator('.pdf-viewer__hl--unverified')).toHaveCount(1, { timeout: 15_000 });

  // 国（f-country・出所 = 試験登録）のセルへフォーカス（フォーカスモードのマトリクス経由）
  // → 試験登録タブが active になる
  const countryRow = page
    .locator('#verify-focus-matrix tbody tr')
    .filter({ has: page.locator('th', { hasText: '国' }) });
  await countryRow.locator('.focus-card__matrix-btn').click();
  await expect(docTabs.nth(1)).toHaveClass(/verify__doc-tab--active/, { timeout: 15_000 });
  await expect(docTabs.nth(0)).not.toHaveClass(/verify__doc-tab--active/);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('複数文書 study: 初期表示では 2 文書目の PDF バイナリを fetch せず、タブ切替で初めて fetch される（issue #28 案3）', async ({
  page,
}) => {
  const { pdfFetchIds } = await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW, STUDY_FIELD_ROW_2],
    evidenceRows: [
      EVIDENCE_ROW_1,
      ['ev-1b', 'run-1', 'study-1', 'f-country', 'doc-1b', '-', 'Japan', 'FALSE', QUOTE, '1', 'high', 'exact'],
      EVIDENCE_ROW_2,
    ],
  });
  await initApp(page, '#/verify?study=study-1', multiDocDocuments());

  // 初期表示（本論文 doc-1 が active）: 本論文の PDF（drive-1）だけが fetch され、
  // 試験登録（doc-1b・drive-1b）はまだ fetch されない
  const docTabs = page.locator('.verify__doc-tabs .verify__doc-tab');
  await expect(docTabs).toHaveCount(2, { timeout: 15_000 });
  await expect(page.locator('.pdf-viewer__page-indicator')).toBeVisible({ timeout: 15_000 });
  expect(pdfFetchIds).toContain('drive-1');
  expect(pdfFetchIds).not.toContain('drive-1b');

  // 試験登録タブへ切替えると、そのときになって初めて drive-1b が fetch される
  await docTabs.nth(1).click();
  await expect
    .poll(() => pdfFetchIds.includes('drive-1b'), { timeout: 15_000 })
    .toBe(true);
});

test('スキャン PDF（no_text_layer）: AI 推定 bbox ハイライト → クリックでセルフォーカス → 承認 → Decisions 追記（§7.4 PR4）', async ({
  page,
}) => {
  const { appendUrls } = await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW],
    evidenceRows: [SCAN_EVIDENCE_ROW],
    pdfBuilder: noTextPdf,
  });
  await initApp(page, '#/verify?study=study-scan', scanStudyDocuments());

  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });

  // (a) no_text_layer + bbox あり: バナーは「AI が推定した座標ハイライト」文言になる
  await expect(page.locator('.verify__banner')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.verify__banner')).toContainText('AI が推定した座標ハイライト');

  // (b) PDF canvas 描画後、bbox 由来のハイライトが 1 件現れ、座標は
  // bboxToDisplayRect（xmin=80/ymin=100/ymax=180/xmax=850・ページ 612×792・scale 1）の
  // 計算値と一致する（許容誤差 ±1px）
  const highlight = page.locator('.pdf-viewer__hl');
  await expect(highlight).toHaveCount(1, { timeout: 15_000 });
  const box = await highlight.evaluate((node) => {
    const style = (node as HTMLElement).style;
    return {
      left: parseFloat(style.left),
      top: parseFloat(style.top),
      width: parseFloat(style.width),
      height: parseFloat(style.height),
    };
  });
  expect(Math.abs(box.left - 48.96)).toBeLessThan(1);
  expect(Math.abs(box.top - 79.2)).toBeLessThan(1);
  expect(Math.abs(box.width - 471.24)).toBeLessThan(1);
  expect(Math.abs(box.height - 63.36)).toBeLessThan(1);

  // (d) セルカードに「ハイライトへ移動」が出る（「ハイライト位置を特定できません」は出ない）
  await expect(page.locator('#verify-focus-detail .verify__quote-jump')).toBeVisible();
  await expect(page.locator('#verify-focus-detail .verify__quote-unanchored')).toHaveCount(0);

  // (c) ハイライトをクリック → 対応セル（死亡率）がフォーカスされる
  await highlight.click();
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText('死亡率');

  // (e) 承認 → Decisions への append が記録される。スキャン PDF は引用を本文と照合できないため、
  // 1 回目の承認は注意を出すだけで、もう一度承認すると確定する（issue #381）
  await page.locator('#verify-focus-detail .verify__action--accept').click();
  await expect(page.locator('#verify-focus-detail .verify__unanchored-warning')).toContainText('スキャン PDF');
  await page.locator('#verify-focus-detail .verify__action--accept').click();
  await expect(page.locator('#verify-focus-detail .verify__chip')).toHaveText('承認');
  await expect
    .poll(() => appendUrls.filter((url) => url.includes('Decisions') && url.includes(':append')).length)
    .toBeGreaterThan(0);

  // (f) axe 違反 0
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('保存の競合検出（issue #64・楽観ロック）: 判定操作が競合を検出 → バナー表示 → 再読み込みで復帰', async ({
  page,
}) => {
  const { appendUrls, armStudyDataConflict } = await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW],
    evidenceRows: [EVIDENCE_ROW_1],
    // 初回 bundle 読込では自分の StudyData 行なし（studyRowUpdatedAt = null）。
    // 判定操作（upsert 内の再読込 GET）以降は「別の場所で既に更新済み」の行を返し、競合を再現する
    studyDataConflictOnDemand: true,
  });
  await initApp(page, '#/verify?study=study-1');

  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#verify-conflict-warning')).toHaveCount(0);
  armStudyDataConflict();

  // 承認 → StudyData の upsert 内の再読込 GET が競合行を返す → AnnotationConflictError
  await page.locator('.verify__action--accept').click();
  await expect(page.locator('#verify-conflict-warning')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#verify-conflict-warning')).toContainText(
    '読み込み後に別の場所で更新されています',
  );
  // 競合はオフラインキューへ退避しない（#verify-queued は出ない）+ Decisions への追記も起きない
  await expect(page.locator('#verify-queued')).toHaveCount(0);
  expect(appendUrls.filter((url) => url.includes('Decisions') && url.includes(':append'))).toEqual([]);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);

  // 「再読み込み」→ バナーが消え、検証パネルが読み直される
  await page.locator('#verify-conflict-reload').click();
  await expect(page.locator('#verify-conflict-warning')).toHaveCount(0);
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
});

test('決定論的な数値整合性チェック（issue #65）: events > total で ⚠ バッジ + 警告文 → 修正で解消すると消える', async ({
  page,
}) => {
  // 二値プリセット項目（outcome_events / outcome_total）のみのスキーマ。outcome_result 項目が
  // あるスキーマは arm 未確定のうちアウトカムタブがディムされる（群構成確定が先に必要）
  const EVENTS_FIELD_ROW = [
    '1', 'f-out-events', '1', 'outcomes', 'outcome_events', 'イベント数（群別）', 'outcome_result',
    'integer', '', '', 'TRUE', 'Number of participants with the outcome event in this arm.', '', 'FALSE', '',
  ];
  const TOTAL_FIELD_ROW = [
    '1', 'f-out-total', '2', 'outcomes', 'outcome_total', '解析対象数（群別）', 'outcome_result',
    'integer', '', '', 'TRUE', 'Number of participants analysed for this outcome in this arm.', '', 'FALSE', '',
  ];
  // outcome_result レベルの entity_key 形式（requirements.md §3.3）: `outcome:<id>|arm:<n>`
  const OUTCOME_ENTITY_KEY = 'outcome:mortality|arm:1';
  const EVENTS_EVIDENCE_ROW = [
    'ev-events', 'run-1', 'study-1', 'f-out-events', 'doc-1', OUTCOME_ENTITY_KEY, '13', 'FALSE', QUOTE, '1', 'high', 'exact',
  ];
  const TOTAL_EVIDENCE_ROW = [
    'ev-total', 'run-1', 'study-1', 'f-out-total', 'doc-1', OUTCOME_ENTITY_KEY, '10', 'FALSE', QUOTE, '1', 'high', 'exact',
  ];
  const { appendUrls } = await setupRoutes(page, {
    schemaRows: [EVENTS_FIELD_ROW, TOTAL_FIELD_ROW],
    evidenceRows: [EVENTS_EVIDENCE_ROW, TOTAL_EVIDENCE_ROW],
  });
  await initApp(page, '#/verify?study=study-1');

  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });

  // 群構成の確定（AI ドラフトは Evidence の entity_key から arm:1 を検出済み）
  await expect(page.locator('.verify__arm-key')).toHaveText('arm:1');
  await page.locator('.verify__arm-name').fill('介入群');
  await page.locator('#verify-arm-confirm').click();

  // events(13) > total(10) は決定論的な数値整合性チェック（LLM 非依存）の違反 →
  // マトリクスの関与セル両方（イベント数・解析対象数）に ⚠ バッジが付く
  const matrixButtons = page.locator('#verify-focus-matrix .focus-card__matrix-btn');
  await expect(matrixButtons).toHaveCount(2, { timeout: 15_000 });
  await expect(page.locator('.verify__consistency-badge')).toHaveCount(2);
  await expect(matrixButtons.nth(0)).toHaveAttribute('title', /を超えています/);

  // 詳細ストリップ（初期フォーカス = イベント数）に警告メッセージ一覧を表示する
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText('イベント数（群別）');
  await expect(page.locator('#verify-consistency-warning')).toContainText(
    'イベント数（群別） (13) が解析対象数（群別） (10) を超えています',
  );
  // 適用の状況（issue #624）: B1・B2（events ≥ 0・total ≥ 0）の 3 規則を適用した。
  // 対象の項目があるのでタブの上の対象外の案内は出ない
  await expect(page.locator('#verify-focus-detail .verify__consistency-coverage')).toHaveText(
    '整合性チェック: 3 件の規則で確認しました',
  );
  await expect(page.locator('#verify-consistency-not-applicable')).toHaveCount(0);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);

  // 判定操作は増えない・ブロックしない（情報提示のみ）: 修正で矛盾を解消すると
  // セル状態変更の再描画経路でバッジ・警告が再計算されて消える
  await page.locator('#verify-focus-detail .verify__action--edit').click();
  await page.locator('#verify-focus-detail .verify__edit-input').fill('5');
  await page.locator('#verify-focus-detail .verify__edit-confirm').click();
  await expect(page.locator('.verify__consistency-badge')).toHaveCount(0);
  await expect(page.locator('.verify__consistency-warnings')).toHaveCount(0);
  await expect
    .poll(() => appendUrls.filter((url) => url.includes('Decisions') && url.includes(':append')).length)
    .toBeGreaterThan(0);
});

test('整合性チェックの対象外（issue #624）: 対象の項目名が無いアウトカムの表ではタブの上に 1 行だけ案内を出す', async ({
  page,
}) => {
  // 独自の項目名（outcome_events と完全一致しない）のアウトカムの項目だけのスキーマ
  const CUSTOM_FIELD_ROW = [
    '1', 'f-out-custom', '1', 'outcomes', 'my_events', 'イベント数（独自）', 'outcome_result',
    'integer', '', '', 'TRUE', 'Number of participants with the outcome event in this arm.', '', 'FALSE', '',
  ];
  const CUSTOM_EVIDENCE_ROW = [
    'ev-custom', 'run-1', 'study-1', 'f-out-custom', 'doc-1', 'outcome:mortality|arm:1', '13', 'FALSE', QUOTE, '1', 'high', 'exact',
  ];
  await setupRoutes(page, { schemaRows: [CUSTOM_FIELD_ROW], evidenceRows: [CUSTOM_EVIDENCE_ROW] });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await page.locator('.verify__arm-name').fill('介入群');
  await page.locator('#verify-arm-confirm').click();

  const note = page.locator('#verify-consistency-not-applicable');
  await expect(note).toHaveCount(1, { timeout: 15_000 });
  await expect(note).toContainText('数値の整合性チェックの役割がありません');
  await expect(note.locator('a')).toHaveAttribute('href', /help\.html\?lang=ja#verify-consistency$/);
  await expect(note.locator('a')).toHaveAttribute('target', '_blank');
  // 行ごとの 1 行は出さない（対象外はタブの上の 1 回だけ）
  await expect(page.locator('.verify__consistency-coverage')).toHaveCount(0);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('RoB 2 SQ アルゴリズム提案（issue #61）: 提案チップ表示 → 不一致警告 → AI 判定未確認バッジ', async ({
  page,
}) => {
  // Domain 1（randomization process）の SQ 3 問 + 判定の 4 項目のみのスキーマ
  // （rob_domain 以外の項目が無いため群構成カードは出ず、rob_domain タブが唯一のタブになる）
  const SQ1_1_FIELD_ROW = [
    '1', 'f-sq1-1', '1', 'risk_of_bias_rob2', 'rob2_sq1_1', 'RoB2 SQ1.1', 'rob_domain',
    'enum', '', 'y|py|pn|n|ni|na', 'FALSE', 'RoB 2 signaling question 1.1: "Was the allocation sequence random?" Answer with exactly one of: y / py / pn / n / ni / na.', '', 'FALSE', '',
  ];
  const SQ1_2_FIELD_ROW = [
    '1', 'f-sq1-2', '2', 'risk_of_bias_rob2', 'rob2_sq1_2', 'RoB2 SQ1.2', 'rob_domain',
    'enum', '', 'y|py|pn|n|ni|na', 'FALSE',
    'Was the allocation sequence concealed until participants were enrolled?', '', 'FALSE', '',
  ];
  const SQ1_3_FIELD_ROW = [
    '1', 'f-sq1-3', '3', 'risk_of_bias_rob2', 'rob2_sq1_3', 'RoB2 SQ1.3', 'rob_domain',
    'enum', '', 'y|py|pn|n|ni|na', 'FALSE',
    'Did baseline differences suggest a problem with the randomization process?', '', 'FALSE', '',
  ];
  const ROB2_JUDGEMENT_FIELD_ROW = [
    '1', 'f-rob2-judgement', '4', 'risk_of_bias_rob2', 'rob2_judgement', 'RoB2 判定', 'rob_domain',
    'enum', '', 'low|some_concerns|high', 'TRUE', 'RoB 2 judgement for this domain.', '', 'FALSE', '',
  ];
  const D1_ENTITY_KEY = 'rob:d1_randomization';
  // SQ 1.1 = y・1.2 = y・1.3 = n → アルゴリズム提案は low（judgeDomain1Randomization）。
  // 一方 AI 自身の判定（rob2_judgement の Evidence 値）はあえて high にして不一致を再現する
  const SQ1_1_EVIDENCE = ['ev-sq1-1', 'run-1', 'study-1', 'f-sq1-1', 'doc-1', D1_ENTITY_KEY, 'y', 'FALSE', '', '', 'high', ''];
  const SQ1_2_EVIDENCE = ['ev-sq1-2', 'run-1', 'study-1', 'f-sq1-2', 'doc-1', D1_ENTITY_KEY, 'y', 'FALSE', '', '', 'high', ''];
  const SQ1_3_EVIDENCE = ['ev-sq1-3', 'run-1', 'study-1', 'f-sq1-3', 'doc-1', D1_ENTITY_KEY, 'n', 'FALSE', '', '', 'high', ''];
  const JUDGEMENT_EVIDENCE = [
    'ev-rob2-judgement', 'run-1', 'study-1', 'f-rob2-judgement', 'doc-1', D1_ENTITY_KEY, 'high', 'FALSE', '', '', 'high', '',
  ];

  await setupRoutes(page, {
    schemaRows: [SQ1_1_FIELD_ROW, SQ1_2_FIELD_ROW, SQ1_3_FIELD_ROW, ROB2_JUDGEMENT_FIELD_ROW],
    evidenceRows: [SQ1_1_EVIDENCE, SQ1_2_EVIDENCE, SQ1_3_EVIDENCE, JUDGEMENT_EVIDENCE],
  });
  await initApp(page, '#/verify?study=study-1');

  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });

  // rob_domain タブしか無いスキーマなので群構成カードは出ない（arm 依存項目が無いため）
  await expect(page.locator('#verify-arm-card')).toHaveCount(0);

  // フォーカスモードのマトリクスで RoB2 判定行を選択する
  const matrixButtons = page.locator('#verify-focus-matrix .focus-card__matrix-btn');
  await expect(matrixButtons).toHaveCount(4, { timeout: 15_000 });
  await page.locator('#verify-focus-matrix tr', { hasText: 'RoB2 SQ1.1' }).locator('.focus-card__matrix-btn').click();
  await expect(page.locator('#verify-focus-detail .verify__sq-question')).toBeVisible();
  const judgementRow = page.locator('#verify-focus-matrix tr', { hasText: 'RoB2 判定' });
  await judgementRow.locator('.focus-card__matrix-btn').click();

  // マトリクスボタンには RoB 不一致バッジ（issue #65 の整合性バッジと同じパターン）
  await expect(judgementRow.locator('.verify__rob-badge')).toHaveCount(1);
  await expect(judgementRow.locator('.focus-card__matrix-btn')).toHaveAttribute(
    'title',
    'アルゴリズム提案 (low) と現在の判定 (high) が一致しません',
  );

  // 詳細ストリップ: 提案チップ + 不一致警告 + AI 判定・未確認バッジ
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText('RoB2 判定');
  await expect(page.locator('#verify-focus-detail .verify__rob-suggestion')).toHaveText(
    'アルゴリズム提案: low',
  );
  await expect(page.locator('#verify-rob-algorithm-warning')).toContainText(
    'アルゴリズム提案 (low) と現在の判定 (high) が一致しません',
  );
  await expect(page.locator('#verify-focus-detail .verify__rob-unconfirmed')).toHaveText(
    'AI 判定・未確認（まだ人が確認していません）',
  );

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);

  // 承認すると人間の判定が付き、AI 判定・未確認バッジは消える（不一致警告は情報提示のため残る —
  // 判定操作は増やさない・ブロックしない仕様どおり承認自体は可能）。
  // 承認直後は同一ユニット内の次の未判定セル（SQ1.1）へ自動送りされるため、
  // 判定行のバッジ消滅を確認するにはマトリクスから改めて判定行を選び直す
  await page.locator('#verify-focus-detail .verify__action--accept').click();
  await judgementRow.locator('.focus-card__matrix-btn').click();
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText('RoB2 判定');
  await expect(page.locator('#verify-focus-detail .verify__rob-unconfirmed')).toHaveCount(0);
});

test('estimate 別 RoB 評価の宣言（issue #109 PR2）: フォーム表示 → estimate + ドメイン選択 → 追加で空セル群 + Decisions 追記 → 重複エラー', async ({
  page,
}) => {
  // RoB 2 SQ テンプレート相当の D1（SQ 3 問 + 判定）+ outcome_result 1 項目のスキーマ。
  // outcome_result 項目があるため群構成は未確定（outcome タブはロック）だが、
  // rob_domain タブは群構成に依存せず検証・宣言できる
  const SQ1_1_FIELD_ROW = [
    '1', 'f-sq1-1', '1', 'risk_of_bias_rob2', 'rob2_sq1_1', 'RoB2 SQ1.1', 'rob_domain',
    'enum', '', 'y|py|pn|n|ni|na', 'FALSE', 'Was the allocation sequence random?', '', 'FALSE', '',
  ];
  const SQ1_2_FIELD_ROW = [
    '1', 'f-sq1-2', '2', 'risk_of_bias_rob2', 'rob2_sq1_2', 'RoB2 SQ1.2', 'rob_domain',
    'enum', '', 'y|py|pn|n|ni|na', 'FALSE',
    'Was the allocation sequence concealed until participants were enrolled?', '', 'FALSE', '',
  ];
  const SQ1_3_FIELD_ROW = [
    '1', 'f-sq1-3', '3', 'risk_of_bias_rob2', 'rob2_sq1_3', 'RoB2 SQ1.3', 'rob_domain',
    'enum', '', 'y|py|pn|n|ni|na', 'FALSE',
    'Did baseline differences suggest a problem with the randomization process?', '', 'FALSE', '',
  ];
  const ROB2_JUDGEMENT_FIELD_ROW = [
    '1', 'f-rob2-judgement', '4', 'risk_of_bias_rob2', 'rob2_judgement', 'RoB2 判定', 'rob_domain',
    'enum', '', 'low|some_concerns|high', 'TRUE', 'RoB 2 judgement for this domain.', '', 'FALSE', '',
  ];
  const EST_OUTCOME_FIELD_ROW = [
    '1', 'f-out-event', '5', 'outcomes', 'event_count', 'イベント数', 'outcome_result', 'integer',
    '', '', 'TRUE', 'イベント数を抽出', '', 'FALSE', '',
  ];
  const D1_ENTITY_KEY = 'rob:d1_randomization';
  const JUDGEMENT_EVIDENCE = [
    'ev-rob2-judgement', 'run-1', 'study-1', 'f-rob2-judgement', 'doc-1', D1_ENTITY_KEY, 'low', 'FALSE', '', '', 'high', '',
  ];
  const OUTCOME_EVIDENCE = [
    'ev-out', 'run-1', 'study-1', 'f-out-event', 'doc-1', 'outcome:death|arm:1', '12', 'FALSE', QUOTE, '1', 'high', 'exact',
  ];

  const { appendUrls } = await setupRoutes(page, {
    schemaRows: [
      SQ1_1_FIELD_ROW, SQ1_2_FIELD_ROW, SQ1_3_FIELD_ROW, ROB2_JUDGEMENT_FIELD_ROW, EST_OUTCOME_FIELD_ROW,
    ],
    evidenceRows: [JUDGEMENT_EVIDENCE, OUTCOME_EVIDENCE],
  });
  await initApp(page, '#/verify?study=study-1');

  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });

  // 初期タブ = rob_domain（outcome タブは群構成未確定でロック、rob はロックされない）
  await expect(page.locator('.verify__tab--active')).toHaveText('RoB');

  // 宣言フォーム: estimate セレクタは outcome_result インスタンス、
  // ドメインセレクタはテンプレート由来の全ドメイン（RoB 2 = D1〜D5 + overall）
  const form = page.locator('#verify-rob-est-add');
  await expect(form).toBeVisible();
  await expect(page.locator('#verify-rob-est-key option')).toHaveCount(1);
  await expect(page.locator('#verify-rob-est-key option').first()).toHaveText('death / 群 1');
  await expect(page.locator('#verify-rob-est-domain option')).toHaveCount(6);

  const formResults = await new AxeBuilder({ page }).analyze();
  expect(formResults.violations).toEqual([]);

  // estimate + ドメインを選んで追加 → 宣言イベントが Decisions へ追記される
  await page.locator('#verify-rob-est-key').selectOption('outcome:death|arm:1');
  await page.locator('#verify-rob-est-domain').selectOption('d1_randomization');
  await page.locator('#verify-rob-est-add-button').click();
  await expect
    .poll(() => appendUrls.filter((url) => url.includes('Decisions') && url.includes(':append')).length)
    .toBeGreaterThan(0);

  // 追加直後: estimate 別ユニットへフォーカスが移り、当該ドメインの判定 + SQ の
  // 空セル群（AI 抽出なし・手入力のみ）が現れて進捗分母に含まれる
  await expect(page.locator('#verify-focus-position')).toHaveText('ユニット 2 / 2（残り 2）');
  await expect(page.locator('.focus-card__heading')).toHaveText(
    'RoB: d1_randomization — death / 群 1',
  );
  await expect(page.locator('#verify-focus-matrix tbody tr')).toHaveCount(4);
  await expect(page.locator('#verify-focus-detail .verify__ai--none')).toHaveText(
    'AI 抽出なし（手入力のみ）',
  );
  await expect(page.locator('#verify-progress')).toContainText('判定済み 0 / 8');

  // 同じ組の再追加は保存せずエラー（role=alert）
  await page.locator('#verify-rob-est-add-button').click();
  await expect(page.locator('#verify-rob-est-error')).toHaveText(
    'entity_key rob:d1_randomization|outcome:death|arm:1 は既に宣言されています',
  );
});

test('ROBINS-I SQ アルゴリズム提案（issue #61 PR2 = issue #87）: 提案チップ表示 → 不一致警告 → AI 判定未確認バッジ', async ({
  page,
}) => {
  // Domain 3（classification of interventions）の SQ 3 問 + 判定の 4 項目のみのスキーマ
  const SQ3_1_FIELD_ROW = [
    '1', 'f-sq3-1', '1', 'risk_of_bias_robins_i_sq', 'robins_i_sq3_1', 'ROBINS-I SQ3.1', 'rob_domain',
    'enum', '', 'y|py|pn|n|ni|na', 'FALSE', 'Were intervention groups clearly defined?', '', 'FALSE', '',
  ];
  const SQ3_2_FIELD_ROW = [
    '1', 'f-sq3-2', '2', 'risk_of_bias_robins_i_sq', 'robins_i_sq3_2', 'ROBINS-I SQ3.2', 'rob_domain',
    'enum', '', 'y|py|pn|n|ni|na', 'FALSE',
    'Was the information used to define intervention groups recorded at the start of the intervention?', '', 'FALSE', '',
  ];
  const SQ3_3_FIELD_ROW = [
    '1', 'f-sq3-3', '3', 'risk_of_bias_robins_i_sq', 'robins_i_sq3_3', 'ROBINS-I SQ3.3', 'rob_domain',
    'enum', '', 'y|py|pn|n|ni|na', 'FALSE',
    'Could classification of intervention status have been affected by knowledge of the outcome?', '', 'FALSE', '',
  ];
  const ROBINS_I_JUDGEMENT_FIELD_ROW = [
    '1', 'f-robins-i-judgement', '4', 'risk_of_bias_robins_i_sq', 'robins_i_judgement', 'ROBINS-I 判定', 'rob_domain',
    'enum', '', 'low|moderate|serious|critical|no_information', 'TRUE', 'ROBINS-I judgement for this domain.', '', 'FALSE', '',
  ];
  const D3_ENTITY_KEY = 'rob:d3_classification';
  // SQ 3.1 = n（介入群の定義が不明瞭）→ アルゴリズム提案は serious（judgeRobinsIDomain3Classification）。
  // 一方 AI 自身の判定（robins_i_judgement の Evidence 値）はあえて low にして不一致を再現する
  const SQ3_1_EVIDENCE = ['ev-sq3-1', 'run-1', 'study-1', 'f-sq3-1', 'doc-1', D3_ENTITY_KEY, 'n', 'FALSE', '', '', 'high', ''];
  const SQ3_2_EVIDENCE = ['ev-sq3-2', 'run-1', 'study-1', 'f-sq3-2', 'doc-1', D3_ENTITY_KEY, 'na', 'FALSE', '', '', 'high', ''];
  const SQ3_3_EVIDENCE = ['ev-sq3-3', 'run-1', 'study-1', 'f-sq3-3', 'doc-1', D3_ENTITY_KEY, 'na', 'FALSE', '', '', 'high', ''];
  const JUDGEMENT_EVIDENCE = [
    'ev-robins-i-judgement', 'run-1', 'study-1', 'f-robins-i-judgement', 'doc-1', D3_ENTITY_KEY, 'low', 'FALSE', '', '', 'high', '',
  ];

  await setupRoutes(page, {
    schemaRows: [SQ3_1_FIELD_ROW, SQ3_2_FIELD_ROW, SQ3_3_FIELD_ROW, ROBINS_I_JUDGEMENT_FIELD_ROW],
    evidenceRows: [SQ3_1_EVIDENCE, SQ3_2_EVIDENCE, SQ3_3_EVIDENCE, JUDGEMENT_EVIDENCE],
  });
  await initApp(page, '#/verify?study=study-1');

  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });

  // rob_domain タブしか無いスキーマなので群構成カードは出ない（arm 依存項目が無いため）
  await expect(page.locator('#verify-arm-card')).toHaveCount(0);

  // フォーカスモードのマトリクスで ROBINS-I 判定行を選択する
  const matrixButtons = page.locator('#verify-focus-matrix .focus-card__matrix-btn');
  await expect(matrixButtons).toHaveCount(4, { timeout: 15_000 });
  const judgementRow = page.locator('#verify-focus-matrix tr', { hasText: 'ROBINS-I 判定' });
  await judgementRow.locator('.focus-card__matrix-btn').click();

  // マトリクスボタンには RoB 不一致バッジ（issue #65 の整合性バッジと同じパターン）
  await expect(judgementRow.locator('.verify__rob-badge')).toHaveCount(1);
  await expect(judgementRow.locator('.focus-card__matrix-btn')).toHaveAttribute(
    'title',
    'アルゴリズム提案 (serious) と現在の判定 (low) が一致しません',
  );

  // 詳細ストリップ: 提案チップ + 不一致警告 + AI 判定・未確認バッジ
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText('ROBINS-I 判定');
  await expect(page.locator('#verify-focus-detail .verify__rob-suggestion')).toHaveText(
    'アルゴリズム提案: serious',
  );
  await expect(page.locator('#verify-rob-algorithm-warning')).toContainText(
    'アルゴリズム提案 (serious) と現在の判定 (low) が一致しません',
  );
  await expect(page.locator('#verify-focus-detail .verify__rob-unconfirmed')).toHaveText(
    'AI 判定・未確認（まだ人が確認していません）',
  );

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);

  // 承認すると人間の判定が付き、AI 判定・未確認バッジは消える（不一致警告は情報提示のため残る）
  await page.locator('#verify-focus-detail .verify__action--accept').click();
  await judgementRow.locator('.focus-card__matrix-btn').click();
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText('ROBINS-I 判定');
  await expect(page.locator('#verify-focus-detail .verify__rob-unconfirmed')).toHaveCount(0);
});

// ---------------------------------------------------------------------------
// quote の再特定（relocate-quote skill。issue #94）
// ---------------------------------------------------------------------------

/** relocate-quote skill の応答（{found, quote, page}）を Gemini 応答の形へ包んで stub する */
async function stubRelocateQuoteGemini(
  page: Page,
  response: { found: boolean; quote: string | null; page: number | null },
): Promise<void> {
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    await route.fulfill({
      json: {
        candidates: [
          {
            content: {
              parts: [{ text: JSON.stringify(response) }],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 10 },
        modelVersion: 'gemini-test-001',
      },
    });
  });
}

test('「AI で再特定」成功: LLM が本文と一致する quote を返すと Evidence が追記されハイライトへ切り替わる（issue #94）', async ({
  page,
}) => {
  const recorder = await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW],
    evidenceRows: [FAILED_EVIDENCE_ROW],
  });
  await stubRelocateQuoteGemini(page, { found: true, quote: QUOTE, page: 1 });
  await initApp(page, '#/verify?study=study-1', defaultDocuments(), { apiKey: 'e2e-api-key' });

  const relocateButton = page.locator('.verify__quote-relocate');
  await expect(relocateButton).toBeVisible();
  await expect(page.locator('.verify__quote-unanchored')).toBeVisible();
  await relocateButton.click();
  await expect(relocateButton).toHaveText('AI で再特定中…');
  await expect(relocateButton).toBeDisabled();

  // 成功: unanchored フォールバックが消え、通常のハイライト UI（ジャンプ）へ切り替わる
  await expect(page.locator('.verify__quote-jump')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.verify__quote-relocate')).toHaveCount(0);
  await expect(page.locator('.verify__quote-unanchored')).toHaveCount(0);
  await expect(page.locator('.pdf-viewer__hl')).toHaveCount(1);

  // Evidence タブへの追記（relocated_from 付きの新行）と LLMApiLog（purpose=relocate_quote）の
  // 記録が実際に発生している
  expect(recorder.appendUrls.some((url) => url.includes('Evidence!A1:append'))).toBe(true);
  expect(recorder.appendUrls.some((url) => url.includes('LLMApiLog!A1:append'))).toBe(true);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('「AI で再特定」not_found: LLM が found:false を返すと案内メッセージを表示し Evidence は追記されない（issue #94）', async ({
  page,
}) => {
  const recorder = await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW],
    evidenceRows: [FAILED_EVIDENCE_ROW],
  });
  await stubRelocateQuoteGemini(page, { found: false, quote: null, page: null });
  await initApp(page, '#/verify?study=study-1', defaultDocuments(), { apiKey: 'e2e-api-key' });

  await page.locator('.verify__quote-relocate').click();
  await expect(page.locator('.verify__quote-relocate-not-found')).toHaveText(
    'AI でも見つかりませんでした。本文内検索をお試しください',
  );
  // 再度有効になり、従来の「本文内を検索」フォールバックも引き続き使える
  await expect(page.locator('.verify__quote-relocate')).toBeEnabled();
  await expect(page.locator('.verify__quote-search')).toBeVisible();
  expect(recorder.appendUrls.some((url) => url.includes('Evidence!A1:append'))).toBe(false);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('表示言語の切替: 読込済みの検証パネルが同一 study のまま新言語で再構築される（issue #93）', async ({
  page,
}) => {
  await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW],
    evidenceRows: [EVIDENCE_ROW_1, EVIDENCE_ROW_2],
  });
  await initApp(page, '#/verify?study=study-1');

  // ja でパネルが読み込まれる（判定ボタン + 左ペインの表示切替 = 生成時に文言解決される部分）
  await expect(page.locator('.verify__action--accept').first()).toHaveText('承認 (a)');
  await expect(page.locator('.verify__view-toggle-btn').nth(1)).toHaveText('抽出テキスト');

  // Options で en へ切替 → 同一 study の #/verify へ戻る（VerificationData の参照は変わらず、
  // alreadyShown ガードで再読込もされない = 言語スタンプによるキャッシュ再生成の検証経路）
  await page.locator('#app-open-options').click();
  await page.locator('#ui-language').selectOption('en');
  await expect(page.locator('#app-content .settings__header h2')).toHaveText('Settings');
  await page.locator('#app-nav a[href="#/verify"]').click();
  await expect(page.locator('.verify__action--accept').first()).toHaveText('Accept (a)');
  await expect(page.locator('.verify__view-toggle-btn').nth(1)).toHaveText('Extracted text');

  // ja へ復帰しても同様に作り直される
  await page.locator('#app-open-options').click();
  await page.locator('#ui-language').selectOption('ja');
  await page.locator('#app-nav a[href="#/verify"]').click();
  await expect(page.locator('.verify__action--accept').first()).toHaveText('承認 (a)');
});

// --- flow 図（mermaid）プレビュー（issue #109 PR5・ui-states.md §3） -----------------
// QUADAS-3 テンプレートの `quadas3_flow_diagram`（予約 field_name 規約）のセルカードに
// 「図をプレビュー」トグルが出て、開くと同梱 mermaid の遅延チャンクが実際にロードされ
// SVG が描画されることを実弾で確認する（値は AI 抽出済み Evidence として注入 = テンプレート
// 挿入後にモック抽出した状態の seam）

const MERMAID_SOURCE = 'flowchart TD\n  A[Enrolled 100] -->|Excluded 10| B[Analyzed 90]';

const FLOW_FIELD_ROW = [
  '1', 'f-flow', '2', 'risk_of_bias_quadas3', 'quadas3_flow_diagram',
  'QUADAS-3 フロー図（mermaid）', 'study', 'text', '', '',
  'FALSE', 'Construct the participant flow as mermaid flowchart TD source.', '', 'FALSE', '',
];

const FLOW_EVIDENCE_ROW = [
  'ev-flow', 'run-1', 'study-1', 'f-flow', 'doc-1', '-', MERMAID_SOURCE, 'FALSE', QUOTE,
  '1', 'high', 'exact',
];

test('flow 図（mermaid）プレビュー: 対象セルだけにトグルが出て、開くと遅延チャンクで SVG が描画される（issue #109）', async ({
  page,
}) => {
  await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW, FLOW_FIELD_ROW],
    evidenceRows: [EVIDENCE_ROW_1, FLOW_EVIDENCE_ROW],
  });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });

  // 非対象セル（死亡率）にはプレビュートグルが出ない
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText('死亡率');
  await expect(page.locator('.verify__mermaid-toggle')).toHaveCount(0);

  // 次ユニット（risk_of_bias_quadas3 section）の flow 図セルへ移動するとトグルが出る（既定は畳んだ状態）
  await page.locator('.focus-card__nav--next').click();
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText(
    'QUADAS-3 フロー図（mermaid）',
  );
  const toggle = page.locator('#verify-focus-detail .verify__mermaid-toggle');
  await expect(toggle).toBeVisible();
  await expect(toggle).not.toHaveAttribute('open', '');

  // 開くと mermaid の遅延チャンク（dist/chunks/）がロードされ、SVG が描画される
  await toggle.locator('summary').click();
  await expect(toggle).toHaveAttribute('open', '');
  await expect(page.locator('.verify__mermaid-preview svg')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.verify__mermaid-error')).toHaveCount(0);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('flow 図（mermaid）プレビュー: 構文エラーはメッセージへフォールバックし、編集保存は警告のみでブロックしない（issue #109）', async ({
  page,
}) => {
  const badFlowEvidence = [
    'ev-flow-bad', 'run-1', 'study-1', 'f-flow', 'doc-1', '-', 'not a mermaid diagram', 'FALSE',
    QUOTE, '1', 'high', 'exact',
  ];
  const { appendUrls } = await setupRoutes(page, {
    schemaRows: [FLOW_FIELD_ROW],
    evidenceRows: [badFlowEvidence],
  });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText(
    'QUADAS-3 フロー図（mermaid）',
  );

  // 開く → 構文エラーのフォールバック表示（ソーステキスト = AI 値の表示は従来どおり残る）
  const toggle = page.locator('#verify-focus-detail .verify__mermaid-toggle');
  await toggle.locator('summary').click();
  await expect(page.locator('.verify__mermaid-error')).toContainText(
    'mermaid の構文エラーのため描画できません', { timeout: 15_000 },
  );
  await expect(page.locator('#verify-focus-detail .verify__ai-value')).toHaveText(
    'not a mermaid diagram',
  );

  // 編集保存: 構文エラーでも保存はブロックされず（Decisions 追記 + 判定チップ更新）、警告だけが出る
  await page.locator('#verify-focus-detail .verify__action--edit').click();
  await page.locator('.verify__edit-input').fill('still not mermaid');
  await page.locator('.verify__edit-confirm').click();
  await expect(page.locator('#verify-focus-detail .verify__chip')).toHaveText('修正');
  await expect(page.locator('.verify__mermaid-warning')).toContainText(
    'mermaid の構文エラーがあります', { timeout: 15_000 },
  );
  await expect
    .poll(() => appendUrls.filter((url) => url.includes('Decisions') && url.includes(':append')).length)
    .toBeGreaterThan(0);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('flow 図（mermaid）プレビュー: 旧記法 graph TD でも SVG を描画する', async ({ page }) => {
  const evidence = [...FLOW_EVIDENCE_ROW];
  evidence[6] = 'graph TD\n  A[Enrolled 100] --> B[Analyzed 90]';
  await setupRoutes(page, { schemaRows: [FLOW_FIELD_ROW], evidenceRows: [evidence] });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await page.locator('#verify-focus-detail .verify__mermaid-toggle summary').click();
  await expect(page.locator('.verify__mermaid-preview svg')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.verify__mermaid-error')).toHaveCount(0);
});

test('flow 図（mermaid）プレビュー: frontmatter 付きのフロー図でも SVG を描画する', async ({ page }) => {
  const evidence = [...FLOW_EVIDENCE_ROW];
  evidence[6] = '---\ntitle: Test\n---\nflowchart TD\n  A --> B';
  await setupRoutes(page, { schemaRows: [FLOW_FIELD_ROW], evidenceRows: [evidence] });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await page.locator('#verify-focus-detail .verify__mermaid-toggle summary').click();
  await expect(page.locator('.verify__mermaid-preview svg')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.verify__mermaid-error')).toHaveCount(0);
});

test('flow 図（mermaid）プレビュー: 数式ラベルは未対応の理由を表示する', async ({ page }) => {
  const evidence = [...FLOW_EVIDENCE_ROW];
  evidence[6] = 'flowchart TD\n  A["$$n=100$$"] --> B';
  await setupRoutes(page, { schemaRows: [FLOW_FIELD_ROW], evidenceRows: [evidence] });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await page.locator('#verify-focus-detail .verify__mermaid-toggle summary').click();
  await expect(page.locator('.verify__mermaid-error')).toContainText('数式', { timeout: 15_000 });
});

test('flow 図（mermaid）プレビュー: 他の図種は未対応の理由を表示する', async ({ page }) => {
  const evidence = [...FLOW_EVIDENCE_ROW];
  evidence[6] = 'pie title X\n  "A" : 1';
  await setupRoutes(page, { schemaRows: [FLOW_FIELD_ROW], evidenceRows: [evidence] });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await page.locator('#verify-focus-detail .verify__mermaid-toggle summary').click();
  await expect(page.locator('.verify__mermaid-error')).toContainText(
    '他の図種は未対応', { timeout: 15_000 },
  );
  await expect(page.locator('.verify__mermaid-preview svg')).toHaveCount(0);
});

async function openFlowPreview(page: Page, source: string): Promise<void> {
  const evidence = [...FLOW_EVIDENCE_ROW];
  evidence[6] = source;
  await setupRoutes(page, { schemaRows: [FLOW_FIELD_ROW], evidenceRows: [evidence] });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await page.locator('#verify-focus-detail .verify__mermaid-toggle summary').click();
}

const imageNode = 'flowchart TD\n  A@{ img: "https://leak.example/image.png", label: "x" }';
const markdownImage = 'flowchart TD\n  A["`![x](https://leak.example/markdown.png)`"]';
const htmlImage = "<img src='https://leak.example/label.png'>";
const background = '*{background:url(https://leak.example/bg.png)}';
const injectedFont = `x;}${background}`;
const importCss = '@import url(https://leak.example/style.css);';
const fontFace = '@font-face{font-family:x;src:url(https://leak.example/font.woff2)}';

function withMermaidInit(config: object, source = MERMAID_SOURCE): string {
  return `%%{init: ${JSON.stringify(config)}}%%\n${source}`;
}

const flowPreviewCases = [
  ['ラベルの画像', `flowchart TD\n  A["${htmlImage}"]`, 'svg'],
  ['ラベルのスキーム省略画像', `flowchart TD\n  A["<img src='//leak.example/x.png'>"]`, 'svg'],
  ['画像の onerror', `flowchart TD\n  A["<img src='https://leak.example/x.png' onerror='window.__mermaidPwned=true'>"]`, 'svg'],
  ['ラベルの script', 'flowchart TD\n  A["<script>window.__mermaidPwned=true</script>"]', 'svg'],
  ['画像ノード', imageNode, 'svg'],
  ['スキーム省略画像ノード', imageNode.replace('https:', ''), 'svg'],
  ['init で制限解除', withMermaidInit({ securityLevel: 'loose', imageLabels: true }, imageNode), 'svg'],
  ['frontmatter で制限解除', `---
config:
  securityLevel: loose
  imageLabels: true
---
${imageNode}`, 'svg'],
  ['アイコン', 'flowchart TD\n  A@{ icon: "fa:user", form: "square", label: "x" }', 'svg'],
  ['init の @import', withMermaidInit({ themeCSS: importCss }), 'svg'],
  ['init の @font-face', withMermaidInit({ themeCSS: fontFace }), 'svg'],
  ['init の背景画像', withMermaidInit({ themeCSS: background }), 'svg'],
  ['init の themeVariables', withMermaidInit({ themeVariables: { fontFamily: injectedFont } }), 'svg'],
  ['init の fontFamily', withMermaidInit({ fontFamily: injectedFont }), 'svg'],
  ['frontmatter のテーマとフォント', `---
config:
  themeCSS: "${importCss}${fontFace}${background}"
  themeVariables:
    fontFamily: "${injectedFont}"
  fontFamily: "${injectedFont}"
---
${MERMAID_SOURCE}`, 'svg'],
  ['Markdown 画像', markdownImage, 'svg'],
  ['imageLabels 付き Markdown 画像', withMermaidInit({ imageLabels: true }, markdownImage), 'svg'],
  ['外部リンク', 'flowchart TD\n  A --> B\n  click A "https://leak.example/"', 'svg'],
  ['javascript リンク', 'flowchart TD\n  A --> B\n  click A "javascript:window.__mermaidPwned=true"', 'svg'],
  ['subgraph の題', `flowchart TD\n  subgraph S["${htmlImage}"]\n    A --> B\n  end`, 'svg'],
  ['矢印のラベル', `flowchart TD\n  A -->|"${htmlImage}"| B`, 'svg'],
  ['frontmatter の題', `---\ntitle: "${htmlImage}"\n---\n${MERMAID_SOURCE}`, 'svg'],
  ['style の fill', `${MERMAID_SOURCE}\n  style A fill:url(https://leak.example/fill)`, 'error'],
  ['classDef の filter', `${MERMAID_SOURCE}\n  classDef c filter:url(//leak.example/filter)\n  class A c`, 'error'],
  ['linkStyle の stroke', `${MERMAID_SOURCE}\n  linkStyle 0 stroke:url(https://leak.example/stroke)`, 'error'],
  ['style の background', `${MERMAID_SOURCE}\n  style A background:url(https://leak.example/bg)`, 'error'],
  ['classDef の mask', `${MERMAID_SOURCE}\n  classDef c mask:url(https://leak.example/mask)\n  class A c`, 'error'],
] as const;

for (const [label, source, result] of flowPreviewCases) {
  test(`flow 図（mermaid）プレビュー: ${label} から外部通信やスクリプト実行が起きない`, async ({ page }) => {
    const requests: string[] = [];
    const isExample = (url: URL) => url.hostname.endsWith('.example');
    page.on('request', (request) => {
      if (isExample(new URL(request.url()))) requests.push(request.url());
    });
    await page.route(isExample, (route) => route.abort());

    await openFlowPreview(page, source);
    const preview = page.locator('.verify__mermaid-preview');
    await expect(preview.locator(result === 'svg' ? 'svg' : '.verify__mermaid-error'))
      .toBeVisible({ timeout: 15_000 });

    // 監視が無効なまま通信ゼロで通らないよう、既知の画像要求を発生させる。
    const sentinel = 'https://sentinel.example/ping.png';
    await page.evaluate((url) => {
      const img = document.createElement('img');
      img.src = url;
      document.body.append(img);
    }, sentinel);
    await expect.poll(() => requests).toContain(sentinel);
    expect(requests).toEqual([sentinel]);
    await expect(preview.locator('script, foreignObject, style, iframe')).toHaveCount(0);
    const unsafe = await preview.evaluate((root) =>
      [root, ...root.querySelectorAll('*')].flatMap((element) =>
        [...element.attributes].filter((attr) =>
          /^on/i.test(attr.localName) ||
          (attr.localName === 'href' && /javascript:|^(?:https?:)?\/\//i.test(attr.value)),
        ).map((attr) => attr.name),
      ),
    );
    expect(unsafe).toEqual([]);
    expect(await page.evaluate(() => '__mermaidPwned' in window)).toBe(false);
  });
}

test('flow 図（mermaid）プレビュー: 日本語のラベルとグループ名を改行・クラス指定付きで描画する', async ({ page }) => {
  await openFlowPreview(page, `flowchart TD
  subgraph S["参加者の選定"]
    A["登録者<br/>100人"] --> B["解析対象者"]
  end
  classDef selected fill:#def,stroke:#369
  class B selected`);
  const svg = page.locator('.verify__mermaid-preview svg');
  await expect(svg).toBeVisible({ timeout: 15_000 });
  await expect(svg).toContainText('登録者');
  await expect(svg).toContainText('解析対象者');
  await expect(svg).toContainText('参加者の選定');
  await expect(page.locator('.verify__mermaid-error')).toHaveCount(0);
});

test('flow 図（mermaid）プレビュー: 編集入力は複数行 textarea で改行が保持され、Ctrl+Enter 確定後も描画できる（issue #170）', async ({
  page,
}) => {
  await setupRoutes(page, {
    schemaRows: [FLOW_FIELD_ROW],
    evidenceRows: [FLOW_EVIDENCE_ROW],
  });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#verify-focus-detail .verify__cell-label')).toHaveText(
    'QUADAS-3 フロー図（mermaid）',
  );

  // 編集を開くと textarea（複数行）になり、確定方法のヒントが出る
  await page.locator('#verify-focus-detail .verify__action--edit').click();
  const editor = page.locator('#verify-focus-detail .verify__edit-input');
  await expect(editor).toHaveJSProperty('tagName', 'TEXTAREA');
  await expect(page.locator('#verify-focus-detail .verify__edit-hint')).toContainText(
    'Ctrl+Enter',
  );

  // 改行入りの mermaid ソースを入力し、Ctrl+Enter で確定する（Enter 単独では確定しない）
  const multilineSource = 'flowchart TD\n  A[Enrolled 100] --> B[Analyzed 80]\n  B --> C[Excluded 20]';
  await editor.fill(multilineSource);
  await editor.press('Control+Enter');
  await expect(page.locator('#verify-focus-detail .verify__chip')).toHaveText('修正');

  // 改行が保持されたことを AI 値表示ではなく判定確定値表示（複数行）で確認する
  await expect(page.locator('#verify-focus-detail .verify__current-value')).toContainText(
    'Excluded 20',
  );

  // 保存後、プレビューを開くと構文エラーなく SVG が描画される（改行を含む有効な mermaid ソース）
  const toggle = page.locator('#verify-focus-detail .verify__mermaid-toggle');
  await toggle.locator('summary').click();
  await expect(page.locator('.verify__mermaid-preview svg')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.verify__mermaid-error')).toHaveCount(0);
  await expect(page.locator('.verify__mermaid-warning')).toHaveCount(0);

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

// PR #190 のレビュー対応: PR #190 で #/verify の入場ガードを緩和した結果、抽出前に開くと
// targets: [] がキャッシュされ、その後抽出しても loadVerifyTargets（targets !== null で
// 早期 return）が再読込しないまま残っていた。抽出完了処理（extractService.runExtract）が
// verify / dashboard の読込済みキャッシュを無効化するため、同一タブ内で #/verify → #/extract →
// #/verify と辿るだけ（ページ再読み込みなし）で一覧が最新化されることを実弾で確認する
test('抽出前に #/verify を開くと空状態 → 抽出実行 → #/verify 再入場で一覧が表示される（PR #190）', async ({
  page,
}) => {
  const PROTOCOL_HEADERS = [
    'version', 'framework_type', 'research_question', 'inclusion_criteria', 'exclusion_criteria',
    'study_design', 'block_count', 'combination_expression', 'source_type', 'source_filename',
    'raw_text_ref', 'raw_text_preview', 'raw_text_inline', 'created_at', 'created_by',
  ];
  const PROTOCOL_ROW = [
    '1', '', '', '', '', '', '0', '', 'manual', '', '', 'P: 成人肺炎', 'P: 成人肺炎',
    '2026-07-01T00:00:00Z', 'e2e@example.com',
  ];

  const appendUrls: string[] = [];
  const extractionRunsRows: string[][] = [];
  const evidenceRowsAccum: string[][] = [];

  await page.route('https://sheets.googleapis.com/**', async (route) => {
    const req = route.request();
    const url = decodeURIComponent(req.url());
    if (req.method() === 'GET') {
      if (url.includes('/values/Protocol')) {
        await route.fulfill({ json: { values: [PROTOCOL_HEADERS, PROTOCOL_ROW] } });
      } else if (url.includes('/values/StudyData')) {
        await route.fulfill({ json: { values: [STUDY_DATA_HEADERS] } });
      } else if (url.includes('/values/ResultsData')) {
        await route.fulfill({ json: { values: [RESULTS_DATA_HEADERS] } });
      } else if (url.includes('values:batchGet') && url.includes('Evidence')) {
        // ヘッダ拡張チェック（ensureEvidenceBboxColumns 等）。既にフルヘッダの想定にして
        // 拡張 PUT を no-op にする（他 spec と同じスタブ）
        await route.fulfill({ json: { valueRanges: [{ values: [[...SHEET_HEADERS.Evidence]] }] } });
      } else if (url.includes('values:batchGet') && url.includes('ExtractionRuns')) {
        await route.fulfill({
          json: { valueRanges: [{ values: [[...SHEET_HEADERS.ExtractionRuns]] }] },
        });

      } else if (url.includes('/values/Evidence')) {
        // 抽出前は空、抽出完了後は実際に追記された行を反映する（#/verify 再読込の実弾検証のため）
        await route.fulfill({ json: { values: [EVIDENCE_HEADERS, ...evidenceRowsAccum] } });
      } else if (url.includes('/values/ExtractionRuns')) {
        await route.fulfill({ json: { values: [RUNS_HEADERS, ...extractionRunsRows] } });
      } else if (url.includes('values:batchGet') && url.includes('Decisions')) {
        await route.fulfill({ json: { valueRanges: [{ values: [SHEET_HEADERS.Decisions] }] } });
      } else if (url.includes('/values/Decisions')) {
        await route.fulfill({ json: { values: [DECISIONS_HEADERS] } });
      } else if (url.includes('/values/SchemaFields')) {
        await route.fulfill({ json: { values: [SCHEMA_FIELDS_HEADERS, STUDY_FIELD_ROW] } });
      } else {
        await route.fulfill({ json: { values: [] } });
      }
      return;
    }
    // POST（append）: 実際に書き込まれた行を記録し、以後の GET へ反映する（ステートフルスタブ）
    const body = req.postDataJSON() as { values?: string[][] } | undefined;
    if (url.includes('ExtractionRuns!A1:append') && body?.values) {
      extractionRunsRows.push(...body.values);
    }
    if (url.includes('Evidence!A1:append') && body?.values) {
      evidenceRowsAccum.push(...body.values);
    }
    appendUrls.push(url);
    await route.fulfill({ json: {} });
  });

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
    if (url.includes('/drive/v3/files/txt-doc-1?alt=media')) {
      await route.fulfill({ contentType: 'text/plain', body: QUOTE });
      return;
    }
    await route.fulfill({ json: {} });
  });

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

  // documents / schema をプリロードし、Evidence / ExtractionRuns はまだ 0 件（= 抽出前）の
  // 状態で #/verify から開始する
  await page.addInitScript(
    ({ documents, schema }) => {
      const win = window as unknown as Record<string, unknown>;
      win.chrome = {
        storage: {
          local: {
            get: async (keys: string | string[]) => {
              const wanted = Array.isArray(keys) ? keys : [keys];
              const found: Record<string, unknown> = {};
              for (const key of wanted) {
                if (key === 'secrets.geminiApiKey') {
                  found[key] = 'e2e-api-key';
                }
                // AI へ送る前の同意（issue #381）は同意済み
                if (key === 'aiDataConsent') {
                  found[key] = { version: 3, acceptedAt: '2026-07-01T00:00:00.000Z' };
                }
              }
              return found;
            },
            set: async () => undefined,
            remove: async () => undefined,
          },
        },
        runtime: {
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
          documents: 1,
          protocolVersions: 1,
          schemaVersions: 1,
          pilotRuns: 0,
          evidenceRows: 0,
          dataRows: 0,
        },
        documents,
        schema,
      };
    },
    {
      documents: documentsSlice(
        [docRecord('doc-1', 'study-1', 'article', 'drive-1', 'smith2020.pdf')],
        [studyRecord('study-1', 'Smith 2020')],
      ),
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
        presetDialog: null,
      },
    },
  );
  await page.goto('/app/app.html#/verify');

  // 抽出前: #/verify は空状態（#verify-empty）+ 再読込ボタンを表示する
  await expect(page.locator('#verify-empty')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#verify-empty-reload')).toBeVisible();
  await expect(page.locator('#verify-study')).toHaveCount(0);

  // #/extract へ移動して一括抽出を実行する（ページ再読み込みはしない = 同一タブ内の SPA 遷移）
  await page.locator('.app__nav-link[href="#/extract"]').click();
  const studyCheckbox = page.locator('#extract-studies input[type="checkbox"]').first();
  await expect(studyCheckbox).toBeChecked({ timeout: 15_000 });
  await page.locator('#extract-model').fill('gemini-2.0-flash');
  await page.locator('#extract-model').press('Enter');
  await page.locator('#extract-run').click();
  await page.locator('#extract-confirm-run').click();
  await expect(page.locator('#extract-run-done')).toHaveText('一括抽出が完了しました。', {
    timeout: 15_000,
  });
  expect(appendUrls.some((url) => url.includes('Evidence!A1:append'))).toBe(true);

  // #/verify へ戻る（ページ再読み込みなし）: 抽出完了処理による自動無効化 → 既存の読込経路
  // （force なし）が自然に再読込し、一覧に study-1 が表示される（従来はここで空のままになっていた）
  await page.locator('.app__nav-link[href="#/verify"]').click();
  await expect(page.locator('#verify-empty')).toHaveCount(0);
  const select = page.locator('#verify-study');
  await expect(select).toBeVisible({ timeout: 15_000 });
  await expect(select.locator('option')).toHaveCount(1);
  await expect(select.locator('option').nth(0)).toContainText('Smith 2020');

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('enum 項目の値入力（issue #254）: 許容値チップ → 数字キー確定 → 「その他」で許容値外 → 警告 + `#/schema` 導線', async ({
  page,
}) => {
  const ENUM_FIELD_ROW = [
    '1', 'f-rob-d1', '1', 'risk_of_bias', 'rob_d1_judgement', 'D1 判定', 'study', 'enum',
    '', 'low|some_concerns|high', 'TRUE', 'ドメイン 1 のバイアスリスク判定', '', 'FALSE', '',
  ];
  const ENUM_EVIDENCE_ROW = [
    'ev-rob', 'run-1', 'study-1', 'f-rob-d1', 'doc-1', '-', 'low', 'FALSE', QUOTE, '1', 'high', 'exact',
  ];
  // 同一 annotator × 同一 annotator_type の過去入力（許容値外）は「その他」の候補に出す
  const PAST_DECISION_ROW = [
    't0', 'e2e@example.com', 'study-9', 'f-rob-d1', '-', 'e2e@example.com', 'human_with_ai',
    '1', 'edit', 'low risk', '',
  ];
  const { appendUrls } = await setupRoutes(page, {
    schemaRows: [ENUM_FIELD_ROW],
    evidenceRows: [ENUM_EVIDENCE_ROW],
    decisionsRows: [PAST_DECISION_ROW],
  });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });

  const detail = page.locator('#verify-focus-detail');
  await expect(detail.locator('.verify__cell-label')).toHaveText('D1 判定');

  // 修正 (e) で自由入力ではなく許容値チップ列が出る。既定選択は置かない（1 操作必須の維持）
  await detail.locator('.verify__action--edit').click();
  const chips = detail.locator('.verify__enum-chip');
  await expect(chips).toHaveCount(4); // 許容値 3 + 「その他（自由入力）」
  await expect(detail.locator('.verify__edit-input')).toHaveCount(0);
  await expect(detail.locator('.verify__enum-choices')).toHaveAttribute('aria-label', /D1 判定/);
  await expect(chips.first()).toBeFocused(); // e キーの着地先は先頭チップ

  // エディタ展開状態で axe（チップ列のロール・アクセシブルネームの検証）
  const editorAxe = await new AxeBuilder({ page }).analyze();
  expect(editorAxe.violations).toEqual([]);

  // 数字キー 3 で 3 番目の許容値（high）を確定する
  await page.keyboard.press('3');
  await expect(detail.locator('.verify__current-value')).toHaveText('確定値: high');
  await expect(page.locator('.verify__enum-out-of-range')).toHaveCount(0);
  await expect
    .poll(() => appendUrls.filter((url) => url.includes('Decisions') && url.includes(':append')).length)
    .toBeGreaterThan(0);

  // 「その他（自由入力）」から許容値外の値を入れる。候補（過去の許容値外入力）が datalist に載る
  await detail.locator('.verify__action--edit').click();
  await detail.locator('.verify__enum-chip--other').click();
  const input = detail.locator('.verify__edit-input');
  const listId = await input.getAttribute('list');
  await expect(page.locator(`#${listId} option`)).toHaveCount(1);
  await expect(page.locator(`#${listId} option`)).toHaveAttribute('value', 'low risk');
  await input.fill('low risk');
  await detail.locator('.verify__edit-confirm').click();

  // 保存はブロックしない。確定後に「許容値外」警告 + owner 向けの `#/schema` 導線を出す
  await expect(detail.locator('.verify__current-value')).toHaveText('確定値: low risk');
  const note = page.locator('.verify__enum-out-of-range');
  await expect(note).toHaveAttribute('role', 'note');
  await expect(note).toContainText('low / some_concerns / high');
  await expect(note.locator('a')).toHaveAttribute('href', '#/schema');

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('論文への質問: 引用照合・PDFジャンプ・判定の印・本文非保存とアクセシビリティ', async ({
  page,
}) => {
  await setupRoutes(page, { schemaRows: [STUDY_FIELD_ROW], evidenceRows: [EVIDENCE_ROW_1] });
  const decisionBodies: unknown[][] = [];
  const logBodies: unknown[][] = [];
  const payloadUploads: string[] = [];
  page.on('request', (request) => {
    const url = decodeURIComponent(request.url());
    if (request.method() === 'POST' && url.includes(':append')) {
      const body = request.postDataJSON() as { values: unknown[][] };
      if (url.includes('Decisions!')) decisionBodies.push(...body.values);
      if (url.includes('LLMApiLog!')) logBodies.push(...body.values);
    }
    if (url.includes('/upload/drive/') && request.postData()?.includes('.prompt.json'))
      payloadUploads.push(url);
  });
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    await route.fulfill({
      json: {
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    answer: '死亡率は12%です。',
                    found: true,
                    citations: [
                      { document_index: 1, quote: QUOTE, page: 1 },
                      {
                        document_index: 1,
                        quote: 'This quotation is not present anywhere in the paper.',
                        page: 1,
                      },
                    ],
                  }),
                },
              ],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 },
        modelVersion: 'gemini-test-001',
      },
    });
  });
  await initApp(page, '#/verify?study=study-1', defaultDocuments(), { apiKey: 'e2e-api-key' });
  await expect(page.locator('.verify__panes')).toBeVisible();
  await page.locator('#ask-paper summary').click();
  await page.locator('#ask-paper-input').fill('死亡率は？');
  await page.locator('#ask-paper-send').click();
  await expect(page.locator('.ask-paper__citation')).toHaveCount(1);
  await expect(page.locator('.ask-paper__citation--unanchored')).toHaveCount(1);
  await expect(page.locator('.ask-paper__citation--unanchored')).toContainText(
    '本文で確認できません',
  );
  await page.locator('.ask-paper__citation').click();
  await expect(page.locator('.pdf-viewer__hl[aria-label*="質問の回答の引用"]')).toBeVisible();
  await expect(page.locator('.pdf-viewer__paint--active')).toBeVisible();
  await page.locator('.verify__action--accept').click();
  await expect.poll(() => decisionBodies.length).toBe(1);
  expect(decisionBodies[0]?.[SHEET_HEADERS.Decisions.indexOf('note')]).toBe('[chat-assist]');
  expect(logBodies).toHaveLength(1);
  const row = logBodies[0] as unknown[];
  expect(row[SHEET_HEADERS.LLMApiLog.indexOf('purpose')]).toBe('ask_paper');
  expect(row[SHEET_HEADERS.LLMApiLog.indexOf('prompt_ref')]).toBe('');
  expect(row[SHEET_HEADERS.LLMApiLog.indexOf('response_ref')]).toBe('');
  // null は Sheets への追記で空セルになる
  expect(row[SHEET_HEADERS.LLMApiLog.indexOf('prompt_summary')]).toBe('');
  expect(JSON.stringify(row)).not.toContain('死亡率は？');
  expect(JSON.stringify(row)).not.toContain('死亡率は12%です。');
  expect(payloadUploads).toEqual([]);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test('引用の全削除と AI への復元はタブを作成して空・リセットを追記する', async ({ page }) => {
  await setupRoutes(page, { schemaRows: [STUDY_FIELD_ROW], evidenceRows: [EVIDENCE_ROW_1] });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.pdf-viewer__hl')).toHaveCount(1);
  const card = page.locator('#verify-focus-detail');
  const added = page.waitForRequest((req) => req.method() === 'POST' &&
    req.url().includes(':batchUpdate') && req.postData()?.includes('"title":"QuoteSets"') === true);
  const header = page.waitForRequest((req) => req.method() === 'PUT' &&
    decodeURIComponent(req.url()).includes('/values/QuoteSets!A1'));
  const waitAppend = () => page.waitForRequest((req) => req.method() === 'POST' &&
    decodeURIComponent(req.url()).includes('/values/QuoteSets!A1:append'));
  const removed = waitAppend();
  await card.locator('.verify__quote-remove').click();
  expect((await added).postDataJSON()).toEqual({ requests: [{ addSheet: { properties: { title: 'QuoteSets' } } }] });
  expect((await header).postDataJSON()).toEqual({ values: [SHEET_HEADERS.QuoteSets] });
  expect((await removed).postDataJSON().values[0][SHEET_HEADERS.QuoteSets.indexOf('kind')]).toBe('empty');
  await expect(card).toContainText('引用はすべて外されています');
  await expect(card).not.toContainText(QUOTE);
  await expect(page.locator('.pdf-viewer__hl')).toHaveCount(0);
  const reset = waitAppend();
  await card.locator('.verify__quote-reset').click();
  expect((await reset).postDataJSON().values[0][SHEET_HEADERS.QuoteSets.indexOf('kind')]).toBe('reset');
  await expect(card).toContainText(QUOTE);
  await expect(page.locator('.pdf-viewer__hl')).toHaveCount(1);
});


test('判定の保存中は件数と離脱確認を表示し、決着後に解除する', async ({ page }) => {
  await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW], evidenceRows: [EVIDENCE_ROW_1], writeDelayMs: 1500,
  });
  await initApp(page, '#/verify?study=study-1');
  await page.locator('#verify-focus-detail .verify__action--accept').click();
  await expect(page.locator('#verify-saving')).toBeVisible();
  await expect(page.locator('#verify-saving')).toContainText('保存中');
  const prevented = () => page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(await prevented()).toBe(true);
  await expect(page.locator('#verify-saving')).toBeHidden({ timeout: 15000 });
  expect(await prevented()).toBe(false);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});


test('0 群から単群として確定するとアウトカムタブが開く', async ({ page }) => {
  const { appendUrls } = await setupRoutes(page, {
    schemaRows: [STUDY_FIELD_ROW, OUTCOME_FIELD_ROW],
    evidenceRows: [EVIDENCE_ROW_1],
  });
  await initApp(page, '#/verify?study=study-1');
  await expect(page.locator('.verify__panes')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.verify__arm-name')).toHaveCount(0);
  const outcomeTab = page.locator('.verify__tab', { hasText: 'アウトカム' });
  await expect(outcomeTab).toBeDisabled();
  await expect(outcomeTab).toHaveAttribute('title', '群構成を確定すると開きます');
  await page.locator('#verify-arm-confirm-single').click();
  await expect(page.locator('.verify__arm-summary')).toContainText('全体');
  await expect(outcomeTab).toBeEnabled();
  await outcomeTab.click();
  await expect(outcomeTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#verify-outcome-add')).toBeVisible();
  await expect.poll(() => appendUrls.filter((url) => url.includes('ArmStructures!A1:append')).length).toBeGreaterThan(0);
});
