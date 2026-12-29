import test from 'node:test';
import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import fixtures from './fakeGoogle.cjs';
import { needsEnv } from './run.mjs';

test('引数なし、ヘルプ、手元の検査では .env を読まない', () => {
  for (const args of [[], ['--help'], ['status', '-h'], ['import', 'sheet', '--dry-run']]) {
    assert.equal(needsEnv(args), false);
  }
  assert.equal(needsEnv(['status', 'sheet']), true);
});

test('ヘルプを並列に起動しても出力先が重ならず、終了後に各フォルダが消える', async t => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'srde-cli-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  // 同時に走る別の CLI を数えないよう、子プロセスの tsc に渡った出力先だけを記録する。
  writeFileSync(path.join(cwd, 'trace.cjs'), `
    const index = process.argv.indexOf('--outDir');
    if (index !== -1) console.log('outDir=' + process.argv[index + 1]);
  `);
  const env = { ...process.env, NODE_OPTIONS: '--require ./trace.cjs' };
  const run = fileURLToPath(new URL('run.mjs', import.meta.url));
  const tmp = fileURLToPath(new URL('../../.tmp', import.meta.url));
  const launch = promisify(execFile);
  const results = await Promise.all(Array.from({ length: 3 }, () =>
    launch(process.execPath, [run, '--help'], { cwd, env, timeout: 120000 })));
  const outputs = results.map(({ stdout }) => {
    assert.match(stdout, /使い方/);
    const output = stdout.match(/^outDir=(.+)$/m)?.[1];
    assert.ok(output);
    assert.equal(path.dirname(output), tmp);
    assert.match(path.basename(output), /^cli-/);
    assert.equal(existsSync(output), false);
    return output;
  });
  assert.equal(new Set(outputs).size, 3);
});

function pdf(label) {
  const lines = Array.from({ length: 6 }, (_, index) =>
    `(${label} group ${index} received treatment during the first week of the study.) Tj T*`);
  const stream = ['BT /F1 11 Tf 14 TL 50 740 Td', ...lines, 'ET'].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let result = '%PDF-1.4\n';
  let xref = 'xref\n0 6\n0000000000 65535 f \n';
  objects.forEach((object, i) => {
    xref += String(result.length).padStart(10, '0') + ' 00000 n \n';
    result += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  return result + xref + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${result.length}\n%%EOF\n`;
}

test('実際の起動処理で PDF、docx、CSV を取り込み、追加後の件数を取得する', async t => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'srde-cli-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const write = (name, data) => writeFileSync(path.join(cwd, name), data);
  const local = name => fileURLToPath(new URL(name, import.meta.url));
  const state = path.join(cwd, 'google.json');
  const env = { ...process.env, NODE_OPTIONS: `--require "${local('fakeGoogle.cjs')}"`,
    CLI_OAUTH_CLIENT_ID: 'fake-desktop', CLI_OAUTH_CLIENT_SECRET: 'fake-secret',
    SRDE_CLI_CREDENTIALS_PATH: path.join(cwd, 'credentials.json'), SRDE_FAKE_GOOGLE: state };
  write('credentials.json', JSON.stringify({ client_id: env.CLI_OAUTH_CLIENT_ID, refresh_token: 'fake-refresh',
    scope: 'https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/drive.file', saved_at: '2026-12-29' }));
  function run(...args) {
    const result = spawnSync(process.execPath, [local('run.mjs'), ...args], { cwd, env, encoding: 'utf8', timeout: 120000 });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.doesNotMatch(result.stderr, /警告/);
    return result.stdout;
  }

  for (const name of ['papers', 'more']) mkdirSync(path.join(cwd, name));
  write('papers/a.pdf', pdf('A'));
  write('papers/b.PDF', pdf('B'));
  write('more/b.pdf', pdf('B'));
  write('more/c.pdf', pdf('C'));
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Study protocol</w:t></w:r></w:p></w:body></w:document>');
  write('plan.docx', await zip.generateAsync({ type: 'nodebuffer' }));
  write('table.csv', fixtures.csv);
  const output = run('create', '--title', '試験', '--pdf', './papers', '--protocol', 'plan.docx', '--schema', 'table.csv');
  assert.match(output, /取り込み 2 件/);
  const url = output.match(/^url: (.+)$/m)[1];
  assert.match(run('import', url, '--pdf', 'more'), /取り込み 1 件、スキップ 1 件/);
  const report = JSON.parse(run('status', 'sheet', '--json'));
  assert.equal(report.documents, 3);
  assert.deepEqual(report.protocol, { versions: 1, latestVersion: 1, sourceFilename: 'plan.docx' });
  assert.deepEqual(report.schema, { versions: 1, latestVersion: 1, fields: 1, protocolVersion: 1 });
  const { tabs, files } = JSON.parse(readFileSync(state, 'utf8'));
  assert.ok(files.some(file => file.text?.includes('Study protocol')));
  const column = tabs.Documents[0].indexOf('text_status');
  assert.deepEqual(tabs.Documents.slice(1).map(row => row[column]), ['ok', 'ok', 'ok']);
  rmSync(state);
  write('plan.md', '計画');
  write('table.json', fixtures.schema());
  assert.match(run('create', '--title', '別の試験', '--protocol', 'plan.md', '--schema', 'table.json'), /表のデザイン v1/);
  assert.equal(JSON.parse(readFileSync(state, 'utf8')).tabs.SchemaOutcomes.length, 2);
});
