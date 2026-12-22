// PR #610（アウトカムを小分けで聞く設定）の実機確認用シーン。記録は docs/manual-testing.md §11。
// issue307Check.mjs と同じ専用プロファイル（本体のチェックアウトの .selenium-profile/）の Chrome で、
// 本体のチェックアウトの dist/ を読む（worktree のビルドはこのプロファイルに読ませられないため、
// worktree から流すときは --root に本体のチェックアウトを渡す）。
//
// 使い方: node tools/selenium/chunkedOutcomesCheck.mjs <scene> [<scene> ...] [--out <dir>] [--root <本体>]
//   probe                       現在のプロジェクトと最近のスプレッドシートを表示する
//   select --sheet <id>         最近のスプレッドシートから開く
//   schema --restore <id>       新しい版を開き、<id> を一覧に戻して小分けをオンにして確定する
//   schema --add <id>:<表示名>  新しい版を開き、<id> を一覧に足して小分けをオンにして確定する
//   schema --chunking off       小分けをオフにして確定する（既定は on。--note <文> で版のメモを替える）
//   suggest                     最新の版の設定に応じて、S6 / S7 の概算に小分けの勧めが出る・出ないを確かめる
//   extract [--studies a.pdf]   一括抽出（実 API）。概算・呼び出しごとの費用・保存された outcome の id を数える
//   keys                        最後の run の群のキーとアウトカムのキーを論文ごとに突き合わせる
//   verify --file a.pdf         検証画面のアウトカムタブを開き、AI の値のあるセルを数えて撮る
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { Builder, By, until } from 'selenium-webdriver';
import chrome from 'selenium-webdriver/chrome.js';

function optionValue(key, fallback) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf(key);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback;
}

const ROOT = path.resolve(
  optionValue('--root', new URL('../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')),
);
const DIST_DIR = path.join(ROOT, 'dist');
const PROFILE_DIR = path.join(ROOT, '.selenium-profile');
const OUT_DIR = path.resolve(optionValue('--out', 'C:/tmp/srde610-realtest'));
mkdirSync(OUT_DIR, { recursive: true });

const log = (m) => console.log(m);
const ok = (m) => console.log(`  OK  ${m}`);
let ngCount = 0;
const ng = (m) => {
  ngCount++;
  console.log(`  NG  ${m}`);
};

function computeExtensionId() {
  const manifest = JSON.parse(readFileSync(path.join(DIST_DIR, 'manifest.json'), 'utf8'));
  const hash = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest();
  return [...hash.subarray(0, 16)].map((b) => String.fromCharCode(97 + (b >> 4)) + String.fromCharCode(97 + (b & 15))).join('');
}

const EXTENSION_ID = computeExtensionId();
const POPUP_URL = `chrome-extension://${EXTENSION_ID}/popup/popup.html`;
const APP_URL = `chrome-extension://${EXTENSION_ID}/app/app.html`;

async function findVisible(driver, selector) {
  for (const element of await driver.findElements(By.css(selector))) {
    if (await element.isDisplayed().catch(() => false)) return element;
  }
  return null;
}
async function waitVisible(driver, selector, timeoutMs, what) {
  await driver.wait(async () => (await findVisible(driver, selector)) !== null, timeoutMs, what);
  return findVisible(driver, selector);
}
async function textOf(driver, selector) {
  const element = await findVisible(driver, selector);
  return element === null ? '' : (await element.getText()).trim();
}
async function saveShot(driver, name) {
  const file = path.join(OUT_DIR, `${name}.png`);
  writeFileSync(file, await driver.takeScreenshot(), 'base64');
  log(`  shot: ${file}`);
}

async function ensureLogin(driver) {
  await driver.get('about:blank');
  const keepAlive = await driver.getWindowHandle();
  await driver.switchTo().newWindow('tab');
  await driver.get(POPUP_URL);
  await driver.wait(until.elementLocated(By.css('#popup-status')), 10000);
  const reloadHandle = await driver.getWindowHandle();
  await driver.executeScript('setTimeout(() => chrome.runtime.reload(), 100);');
  await driver.sleep(3500);
  await driver.switchTo().window(keepAlive);
  if ((await driver.getAllWindowHandles()).includes(reloadHandle)) {
    await driver.switchTo().window(reloadHandle);
    await driver.close();
    await driver.switchTo().window(keepAlive);
  }
  await driver.get(POPUP_URL);
  await driver.wait(
    async () => (await findVisible(driver, '#popup-auth')) !== null || (await findVisible(driver, '#popup-projects')) !== null,
    20000,
    'Popup の認証状態が確定しません',
  );
  if ((await findVisible(driver, '#popup-projects')) === null) {
    await driver.findElement(By.css('#login-button')).click();
    log('  ログインし直します（最大 3 分待機）…');
    await driver.wait(async () => (await findVisible(driver, '#popup-projects')) !== null, 3 * 60 * 1000, 'ログインが完了しません');
  }
  ok(`ログイン済み: ${await driver.findElement(By.css('#popup-email')).getText()}`);
}

async function openApp(driver, hash) {
  await driver.get(`${APP_URL}#/home`);
  await driver.wait(
    async () => (await findVisible(driver, '.home__summary')) !== null || (await findVisible(driver, '#home-counts-error')) !== null,
    60000,
    '#/home のカウントが読み込まれません',
  );
  await driver.wait(async () => /文献数\s*[1-9]/.test((await textOf(driver, '.home__summary')).replace(/\s+/g, ' ')), 30000).catch(() => undefined);
  if (hash === '#/home') return;
  const route = hash.split('?')[0];
  for (let attempt = 0; attempt < 5; attempt++) {
    await driver.executeScript('location.hash = arguments[0];', hash);
    await driver.sleep(1500);
    if (String(await driver.executeScript('return location.hash;')).startsWith(route)) return;
  }
  throw new Error(`${hash} へ遷移できません`);
}

async function currentProject(driver) {
  return driver.executeAsyncScript(
    'const done = arguments[arguments.length - 1]; chrome.storage.local.get("currentProject", (items) => done(items.currentProject ?? null));',
  );
}

async function sheetsApi(driver, method, url) {
  await driver.manage().setTimeouts({ script: 60000 });
  const result = await driver.executeAsyncScript(
    'const [method, url, done] = arguments;' +
      'chrome.runtime.sendMessage({ type: "auth:get-token", interactive: false }).then(async (res) => {' +
      '  if (!res || !res.ok || !res.token) { done({ error: "トークンを取得できません" }); return; }' +
      '  const r = await fetch(url, { method, headers: { Authorization: "Bearer " + res.token } });' +
      '  done({ status: r.status, json: await r.json().catch(() => null) });' +
      '}).catch((e) => done({ error: String(e) }));',
    method,
    url,
  );
  if (result.error !== undefined || result.status !== 200) {
    throw new Error(`Sheets API 失敗: ${result.error ?? `HTTP ${result.status}`}`);
  }
  return result.json;
}

async function readTab(driver, sheet) {
  const project = await currentProject(driver);
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${project.spreadsheetId}`;
  const meta = await sheetsApi(driver, 'GET', `${base}?fields=sheets.properties.title`);
  if (!meta.sheets.some((s) => s.properties.title === sheet)) return [];
  return (await sheetsApi(driver, 'GET', `${base}/values/${encodeURIComponent(sheet)}`)).values ?? [];
}

function records(rows) {
  const header = rows[0] ?? [];
  return rows.slice(1).map((row) => Object.fromEntries(header.map((name, i) => [name, row[i] ?? ''])));
}

async function sceneProbe(driver) {
  log('\n[probe]');
  await ensureLogin(driver);
  const options = await driver.executeScript(
    'return [...document.querySelectorAll("#popup-recent-select option")].map((o) => o.value + " = " + o.textContent.trim());',
  );
  log(`  最近: ${options.join('\n        ')}`);
  await openApp(driver, '#/home');
  log(`  currentProject: ${JSON.stringify(await currentProject(driver))}`);
  for (const tab of ['SchemaVersions', 'SchemaOutcomes', 'Documents']) {
    const rows = await readTab(driver, tab);
    log(`  ${tab}: ${rows.length - 1} 行 / ヘッダ ${(rows[0] ?? []).join(' | ')}`);
    for (const row of rows.slice(-6)) log(`    ${row.join(' | ').slice(0, 200)}`);
  }
}

async function sceneSelect(driver) {
  const sheet = optionValue('--sheet', '');
  log(`\n[select] ${sheet}`);
  await ensureLogin(driver);
  await driver.executeScript(
    'const s = document.querySelector("#popup-recent-select"); s.value = arguments[0]; s.dispatchEvent(new Event("change", { bubbles: true }));',
    sheet,
  );
  const value = await driver.executeScript('return document.querySelector("#popup-recent-select").value;');
  if (value !== sheet) throw new Error('最近のスプレッドシートに指定の ID がありません');
  await driver.findElement(By.css('#popup-recent-form button[type="submit"]')).click();
  await driver.sleep(5000);
  const handles = await driver.getAllWindowHandles();
  await driver.switchTo().window(handles[handles.length - 1]);
  await driver.wait(async () => (await currentProject(driver).catch(() => null))?.spreadsheetId === sheet, 60000, 'プロジェクトが切り替わりません');
  ok('プロジェクトを切り替えた');
}

async function sceneSchema(driver) {
  const restoreId = optionValue('--restore', '');
  const wantOn = optionValue('--chunking', 'on') !== 'off';
  log(`\n[schema] 小分けを${wantOn ? 'オン' : 'オフ'}にして版を確定する`);
  await ensureLogin(driver);
  await openApp(driver, '#/schema');
  await waitVisible(driver, '#schema-confirmed', 60000, '確定済みの表のデザインが表示されません');
  log(`  現行版: ${await textOf(driver, '#schema-current-meta')}`);
  log(`  確定済みの設定の表示: ${await textOf(driver, '#schema-outcomes-chunked-status')}`);
  const versionsBefore = await readTab(driver, 'SchemaVersions');
  log(`  確定前の SchemaVersions: ヘッダ ${versionsBefore[0].length} 列 ${versionsBefore[0].slice(-2).join(' / ')}`);
  await (await findVisible(driver, '#schema-new-version')).click();
  await waitVisible(driver, '#schema-outcomes', 15000, 'エディタの一覧の欄が出ません');
  if (restoreId !== '') {
    const restored = await driver.executeScript(
      'const s = document.querySelector("#schema-outcome-restore"); if (!s) return "no-select";' +
        'if (![...s.options].some((o) => o.value === arguments[0])) return "no-option";' +
        's.value = arguments[0]; s.dispatchEvent(new Event("change", { bubbles: true }));' +
        'const b = s.nextElementSibling; if (!b || b.tagName !== "BUTTON") return "no-button"; b.click(); return "ok";',
      restoreId,
    );
    (restored === 'ok' ? ok : ng)(`${restoreId} を一覧に戻す: ${restored}`);
    await driver.sleep(800);
  }
  const addSpec = optionValue('--add', '');
  if (addSpec !== '') {
    const [addId, addLabel] = addSpec.split(':');
    await (await findVisible(driver, '#schema-outcome-add')).click();
    await driver.sleep(800);
    for (const [cls, value] of [['id', addId], ['label', addLabel]]) {
      await driver.executeScript(
        'const els = document.querySelectorAll(".schema__outcome-" + arguments[0]); const el = els[els.length - 1];' +
          'el.focus(); el.value = arguments[1]; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));',
        cls,
        value,
      );
      await driver.sleep(600);
    }
    const ids = await driver.executeScript('return [...document.querySelectorAll(".schema__outcome-id")].map((e) => e.value);');
    (ids.includes(addId) ? ok : ng)(`一覧に ${addId} を足した（一覧: ${ids.join(', ')}）`);
  }
  const box = await waitVisible(driver, '#schema-outcomes-chunked', 10000, 'チェックボックスが出ません');
  log(`  説明文: ${await textOf(driver, '#schema-outcomes-chunked-hint')}`);
  log(`  エディタを開いたときのチェック: ${await box.isSelected()}`);
  if ((await box.isSelected()) !== wantOn) await (await findVisible(driver, 'label[for="schema-outcomes-chunked"]')).click();
  await driver.sleep(500);
  ((await (await findVisible(driver, '#schema-outcomes-chunked')).isSelected()) === wantOn ? ok : ng)(`チェックが${wantOn ? '入っている' : '外れている'}`);
  await saveShot(driver, 'schema-editor-chunked');
  await driver.executeScript(
    'const n = document.querySelector("#schema-note"); if (n) { n.value = arguments[0]; n.dispatchEvent(new Event("input", { bubbles: true })); }',
    optionValue('--note', `小分けの実機確認: ${wantOn ? 'オン' : 'オフ'}`),
  );
  await (await findVisible(driver, '#schema-confirm')).click();
  const result = await driver.wait(async () => {
    if ((await findVisible(driver, '#schema-outcome-removals-confirm')) !== null) return 'removal';
    if ((await findVisible(driver, '#schema-confirmed')) !== null && (await findVisible(driver, '#schema-editor')) === null) return 'confirmed';
    if ((await findVisible(driver, '#schema-confirm-error')) !== null) return 'error';
    if ((await findVisible(driver, '#schema-editor-errors')) !== null) return 'invalid';
    return false;
  }, 120000, '確定が完了しません');
  if (result !== 'confirmed') {
    ng(`確定できません（${result}）: ${await textOf(driver, '#schema-confirm-error')} ${await textOf(driver, '#schema-editor-errors')}`);
    throw new Error('schema 失敗');
  }
  ok(`確定: ${await textOf(driver, '#schema-current-meta')}`);
  const status = await textOf(driver, '#schema-outcomes-chunked-status');
  (status.includes('自動') === wantOn ? ok : ng)(`確定済みの設定の表示: ${status}`);
  await saveShot(driver, 'schema-confirmed-chunked');
  const versions = await readTab(driver, 'SchemaVersions');
  const header = versions[0];
  (header[header.length - 1] === 'outcomes_per_request' ? ok : ng)(`SchemaVersions のヘッダ末尾: ${header.slice(-2).join(' / ')}（${header.length} 列）`);
  const last = records(versions).at(-1);
  (last.outcomes_per_request === (wantOn ? 'auto' : '') ? ok : ng)(`最新の版 v${last.schema_version} の outcomes_per_request = "${last.outcomes_per_request}"`);
  const outcomes = records(await readTab(driver, 'SchemaOutcomes')).filter((row) => row.schema_version === last.schema_version);
  (outcomes.length >= 3 ? ok : ng)(`最新の版の一覧: ${outcomes.map((row) => row.outcome_id).join(', ')}`);
}

async function sceneSuggest(driver) {
  log('\n[suggest] S6 / S7 の概算に出る小分けの勧め');
  await ensureLogin(driver);
  await openApp(driver, '#/home');
  const last = records(await readTab(driver, 'SchemaVersions')).at(-1);
  const off = last.outcomes_per_request === '';
  log(`  最新の版 v${last.schema_version} の outcomes_per_request = "${last.outcomes_per_request}"`);
  await openApp(driver, '#/schema');
  await waitVisible(driver, '#schema-confirmed', 60000, '確定済みの表のデザインが表示されません');
  const status = await textOf(driver, '#schema-outcomes-chunked-status');
  (status.includes('自動') === (last.outcomes_per_request === 'auto') ? ok : ng)(`読み直した後の設定の表示: ${status || '（表示なし）'}`);
  for (const name of ['pilot', 'extract']) {
    await openApp(driver, `#/${name}`);
    await waitVisible(driver, `#${name}-estimate`, 60000, `${name} の概算の欄が出ません`);
    const box = await findVisible(driver, `[class^="${name}__study"] input[type="checkbox"]`);
    if (box !== null && !(await box.isSelected())) await box.click();
    await driver.wait(async () => /バッチ|概算不可|計算できません/.test(await textOf(driver, `#${name}-estimate`)), 60000, `${name} の概算が出ません`);
    const text = await textOf(driver, `#${name}-outcome-chunking-suggestion`);
    ((text !== '') === off ? ok : ng)(`${name} の勧め: ${text || '（表示なし）'}`);
    await saveShot(driver, `suggest-${name}-${off ? 'off' : 'on'}`);
  }
}

async function sceneExtract(driver) {
  log('\n[extract] 一括抽出（実 API）');
  await ensureLogin(driver);
  await openApp(driver, '#/home');
  const evidenceBefore = (await readTab(driver, 'Evidence')).length;
  const logBefore = (await readTab(driver, 'LLMApiLog')).length;
  await openApp(driver, '#/extract');
  await waitVisible(driver, '#extract-run', 60000, '#/extract が表示されません');
  const selector = '#extract-studies input[type="checkbox"]';
  await driver.wait(async () => (await driver.findElements(By.css(selector))).length > 0, 30000, '文献一覧が出ません');
  const wanted = optionValue('--studies', '').split(',').filter((name) => name !== '');
  const states = await driver.executeScript(
    'return [...document.querySelectorAll("#extract-studies .extract__study-item")].map((li) => {' +
      ' const box = li.querySelector("input[type=checkbox]");' +
      ' return { checked: box.checked, disabled: box.disabled, files: [...li.querySelectorAll(".extract__doc-filename")].map((el) => el.textContent.trim()) }; });',
  );
  for (let i = 0; i < states.length; i++) {
    const want = wanted.length === 0 ? true : states[i].files.some((file) => wanted.includes(file));
    if (states[i].checked !== want && !states[i].disabled) {
      await (await driver.findElements(By.css(selector)))[i].click();
      await driver.sleep(300);
    }
  }
  const hasFlash = await driver.executeScript('return !!document.querySelector(\'#extract-model-listbox [data-value="gemini-3.8-flash"]\');');
  if (hasFlash) {
    await driver.executeScript(
      'const m = document.querySelector("#extract-model"); m.value = "gemini-3.8-flash"; m.dispatchEvent(new Event("input", { bubbles: true })); m.dispatchEvent(new Event("change", { bubbles: true }));',
    );
  }
  await driver.sleep(800);
  log(`  モデル: ${await driver.executeScript('return document.querySelector("#extract-model")?.value ?? "";')}`);
  await driver.wait(async () => /バッチ|概算不可|計算できません/.test(await textOf(driver, '#extract-estimate')), 60000, 'コスト概算が出ません');
  const estimate = (await textOf(driver, '#extract-estimate')).replace(/\s+/g, ' ');
  log(`  コスト概算: ${estimate}`);
  const batches = estimate.match(/(\d+) バッチ/)?.[1];
  const splitWarning = /アウトカムを \d+ 件ずつ小分けで聞く設定のため、依頼を \d+ 件足しています/;
  (splitWarning.test(estimate) ? ok : ng)('概算に小分けによる依頼の増分が出ている');
  await saveShot(driver, 'extract-estimate');
  await (await findVisible(driver, '#extract-run')).click();
  await waitVisible(driver, '#extract-confirm', 10000, '実行確認カードが出ません');
  await (await findVisible(driver, '#extract-confirm-run')).click();
  log('  実行中…');
  const result = await driver.wait(async () => {
    for (const s of ['#extract-run-done', '#extract-partial-failure', '#extract-run-error']) {
      if ((await findVisible(driver, s)) !== null) return s;
    }
    return false;
  }, 20 * 60 * 1000, '一括抽出が完了しません');
  log(`  結果: ${result} ${(await textOf(driver, result)).replace(/\s+/g, ' ').slice(0, 300)}`);
  await saveShot(driver, 'extract-done');
  if (result === '#extract-run-error') throw new Error('extract 失敗');
  (result === '#extract-run-done' ? ok : ng)('一括抽出が失敗なしで完了');

  const apiLog = records(await readTab(driver, 'LLMApiLog')).slice(Math.max(0, logBefore - 1));
  const calls = apiLog.filter((row) => row.purpose === 'extract_study');
  log(`  今回の LLM 呼び出し（extract_study）: ${calls.length} 件`);
  (batches !== undefined && calls.length === Number(batches) ? ok : ng)(
    `概算のバッチ数（${batches ?? '読み取り不可'}）と extract_study の呼び出し数（${calls.length}）が一致する`,
  );
  if (calls.length > 0) log(`  LLMApiLog の列: ${Object.keys(calls[0]).join(', ')}`);
  for (const call of calls) {
    const picked = Object.entries(call).filter(([key]) => /token|cost|usd|latency|ms$|status|batch|model/i.test(key));
    log(`    ${picked.map(([key, value]) => `${key}=${value}`).join(' ')}`);
  }
  const versions = records(await readTab(driver, 'SchemaVersions'));
  const outcomeIds = new Set(
    records(await readTab(driver, 'SchemaOutcomes'))
      .filter((row) => row.schema_version === versions.at(-1).schema_version)
      .flatMap((row) => [row.outcome_id, ...(row.aliases ? row.aliases.split('|') : [])]),
  );
  const added = records(await readTab(driver, 'Evidence')).slice(Math.max(0, evidenceBefore - 1));
  const byStudy = new Map();
  for (const row of added) {
    const m = /^outcome:([^|]+)/.exec(row.entity_key);
    if (!m) continue;
    if (!byStudy.has(row.study_id)) byStudy.set(row.study_id, new Map());
    const map = byStudy.get(row.study_id);
    map.set(m[1], (map.get(m[1]) ?? new Set()).add(row.entity_key));
  }
  let outside = 0;
  for (const [study, map] of byStudy) {
    log(`  study ${study}:`);
    for (const [id, keys] of map) {
      if (!outcomeIds.has(id)) outside++;
      log(`    ${outcomeIds.has(id) ? '' : '[一覧外] '}${id}: ${[...keys].sort().join(', ')}`);
    }
  }
  (outside === 0 ? ok : ng)(`一覧外の outcome id の Evidence 行: ${outside} 件（小分けでは 0 件のはず）`);
  log(`  今回の Evidence 行: ${added.length} 行`);
}

async function sceneVerify(driver) {
  const file = optionValue('--file', '');
  log(`\n[verify] ${file}`);
  await ensureLogin(driver);
  await openApp(driver, '#/home');
  const docs = records(await readTab(driver, 'Documents'));
  const study = docs.find((row) => row.filename === file)?.study_id;
  if (!study) throw new Error(`Documents に ${file} がありません`);
  await openApp(driver, `#/verify?study=${encodeURIComponent(study)}`);
  await waitVisible(driver, '.verify__panes', 90000, '検証データが読み込まれません');
  await driver.sleep(1500);
  const confirm = await findVisible(driver, '#verify-arm-confirm');
  if (confirm !== null) {
    const draft = await driver.executeScript(
      'return [...document.querySelectorAll("#verify-arm-card input")].map((i) => i.value).join(" | ");',
    );
    log(`  群構成は未確定。AI の群名のまま確定する: ${draft}`);
    await saveShot(driver, `verify-arm-draft-${path.parse(file).name}`);
    await confirm.click();
    await waitVisible(driver, '#verify-arm-revise', 60000, '群構成の確定が終わりません');
    ok('群構成を確定した');
  } else {
    log('  群構成は確定済み');
  }
  const summary = await driver.executeScript('return document.querySelector("#verify-arm-card")?.innerText.split("\\n")[0] ?? "";');
  log(`  群構成のカード: ${summary}`);
  const opened = await driver.executeScript(
    'const tab = document.querySelectorAll(".verify__tabs .verify__tab")[2];' +
      'if (!tab || tab.disabled || tab.classList.contains("verify__tab--locked")) return tab ? tab.textContent : "none"; tab.click(); return "ok";',
  );
  log(`  アウトカムタブ: ${opened}`);
  await driver.sleep(1500);
  const toggle = await findVisible(driver, '#verify-layout-toggle');
  if (toggle !== null && (await driver.findElements(By.css('.verify__cell'))).length < 3) {
    await toggle.click();
    await driver.sleep(1000);
  }
  const names = await driver.executeScript(
    'return [...document.querySelectorAll(".verify__cell")].filter((c) => c.offsetParent).map((c) => c.innerText.split("\\n").slice(0, 2).join(" / "));',
  );
  log(`  表示中のセル ${names.length} 件:\n    ${names.slice(0, 40).join('\n    ')}`);
  const groups = await driver.executeScript(
    'return [...document.querySelectorAll("h3, h4, .verify__group-title, .verify__instance-title, [class*=\\"instance\\"] > header, [class*=\\"group\\"] > header")].filter((e) => e.offsetParent).map((e) => e.innerText.trim()).filter((t) => /outcome|arm|群|time|six|ponv|length/i.test(t));',
  );
  log(`  見出し ${groups.length} 件:\n    ${[...new Set(groups)].slice(0, 30).join('\n    ')}`);
  const perInstance = await driver.executeScript(`
    const out = {}; let current = '(見出し前)';
    const nodes = [...document.querySelectorAll('h3, h4, .verify__cell')].filter((e) => e.offsetParent);
    for (const el of nodes) {
      if (!el.classList.contains('verify__cell')) { current = el.innerText.trim(); continue; }
      const t = el.innerText;
      const o = (out[current] ??= { cells: 0, ai: 0, values: [] });
      o.cells += 1;
      if (!t.includes('AI 抽出なし')) { o.ai += 1; const lines = t.split('\\n').map((s) => s.trim()).filter(Boolean); const v = el.querySelector('.verify__ai-value, .verify__value, [class*="value"]'); o.values.push(lines[0].replace(/\s+\S+$/, '') + '=' + (v ? v.innerText.trim() : lines.slice(2, 4).join('/')).slice(0, 40)); }
    }
    return out;`);
  for (const [head, info] of Object.entries(perInstance)) {
    if (!/群/.test(head)) continue;
    log(`  ${head}: セル ${info.cells}・AI の値あり ${info.ai}${info.ai ? ' → ' + info.values.slice(0, 7).join(' ; ') : ''}`);
  }
  await saveShot(driver, `verify-outcomes-${path.parse(file).name}`);
  await driver.executeScript(
    "const cell = [...document.querySelectorAll('.verify__cell')].find((c) => c.offsetParent && !c.innerText.includes('AI 抽出なし')); if (cell) cell.scrollIntoView({ block: 'center' });",
  );
  await driver.sleep(800);
  await saveShot(driver, `verify-outcomes-ai-${path.parse(file).name}`);
}

async function sceneKeys(driver) {
  log('\n[keys] 最後の run の群のキーとアウトカムのキーを論文ごとに突き合わせる');
  await ensureLogin(driver);
  await openApp(driver, '#/home');
  const evidence = records(await readTab(driver, 'Evidence'));
  const runId = evidence.at(-1).run_id;
  const docs = new Map(records(await readTab(driver, 'Documents')).map((row) => [row.study_id, row.filename]));
  const rows = evidence.filter((row) => row.run_id === runId);
  log(`  run ${runId}: ${rows.length} 行`);
  for (const study of new Set(rows.map((row) => row.study_id))) {
    const mine = rows.filter((row) => row.study_id === study);
    const armKeys = [...new Set(mine.filter((row) => /^arm:\d+$/.test(row.entity_key)).map((row) => row.entity_key))].sort();
    const outcomeArms = [...new Set(mine.flatMap((row) => (/\|(arm:\d+)/.exec(row.entity_key) ?? []).slice(1)))].sort();
    const armNames = mine.filter((row) => /^arm:\d+$/.test(row.entity_key) && row.value !== '').map((row) => `${row.entity_key}=${row.value}`);
    const covered = outcomeArms.every((key) => armKeys.includes(key));
    (covered ? ok : ng)(`${docs.get(study)}: 群のキー ${armKeys.join(', ')} / アウトカムの群 ${outcomeArms.join(', ')}`);
    log(`    群の値の例: ${armNames.slice(0, 6).join(' | ').slice(0, 300)}`);
  }
}

const SCENES = { suggest: sceneSuggest, keys: sceneKeys, probe: sceneProbe, select: sceneSelect, schema: sceneSchema, extract: sceneExtract, verify: sceneVerify };

async function main() {
  const names = process.argv.slice(2).filter((arg, i, all) => !arg.startsWith('--') && !(all[i - 1] ?? '').startsWith('--'));
  for (const name of names) {
    if (!(name in SCENES)) {
      console.error(`未知のシーン: ${name}`);
      process.exit(1);
    }
  }
  if (!existsSync(path.join(DIST_DIR, 'manifest.json'))) {
    console.error('dist/ がありません');
    process.exit(1);
  }
  const options = new chrome.Options().addArguments(
    `--user-data-dir=${PROFILE_DIR}`,
    '--profile-directory=Default',
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1500,1000',
  );
  const driver = await new Builder().forBrowser('chrome').setChromeOptions(options).build();
  let failed = false;
  let current = '';
  try {
    for (const name of names) {
      current = name;
      await SCENES[name](driver);
    }
    log(ngCount === 0 ? '\n完了' : `\n完了（NG ${ngCount} 件）`);
    if (ngCount > 0) failed = true;
  } catch (err) {
    failed = true;
    console.error(`\n中断（${current}）: ${err instanceof Error ? err.message : String(err)}`);
    try {
      writeFileSync(path.join(OUT_DIR, `${current}-failure.png`), await driver.takeScreenshot(), 'base64');
      writeFileSync(path.join(OUT_DIR, `${current}-failure.html`), await driver.getPageSource());
    } catch {
      // ブラウザごと落ちた場合は保存できない
    }
  } finally {
    await driver.quit().catch(() => undefined);
  }
  process.exit(failed ? 1 : 0);
}

void main();
