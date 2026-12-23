import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from './checkBundleSyntax.mjs';

function fixture(t, files) {
  const dir = mkdtempSync(path.join(tmpdir(), 'bundle-syntax-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, source] of Object.entries(files)) {
    const filename = path.join(dir, name);
    mkdirSync(path.dirname(filename), { recursive: true });
    writeFileSync(filename, source);
  }
  return dir;
}

function run(args, read) {
  const logs = [];
  const code = main(args, { read, log: (line) => logs.push(line) });
  return { code, output: logs.join('\n') };
}

test('入れ子の .js と import・export を含む .mjs を実行せずに検査する', (t) => {
  const dir = fixture(t, {
    'app/app.js': 'throw new Error();',
    'worker.mjs': 'import x from "./missing.mjs"; export { x }; throw new Error();',
    'app/app.js.map': '!!!',
  });
  const { code, output } = run([dir]);
  assert.equal(code, 0);
  assert.match(output, /検査 2 件/);
});

test('圧縮で呼び出し先が消えた .js と壊れた .mjs をすべて相対パスで報告する', (t) => {
  const dir = fixture(t, {
    'app/app.js': 'const x = {appVersion:()};',
    'chunks/worker.mjs': 'export const x = ;',
    'ok.js': 'const x = 1;',
  });
  const { code, output } = run([dir]);
  assert.equal(code, 1);
  assert.match(output, /^app\/app\.js: SyntaxError:/m);
  assert.match(output, /^chunks\/worker\.mjs: SyntaxError:/m);
  assert.match(output, /NG 2 件（検査 3 件）/);
  assert.match(output, /提出しない.*webpack/);
});

test('.js の import 文は classic script で使えない', (t) => {
  const dir = fixture(t, { 'app.js': 'import "./other.js";' });
  assert.equal(run([dir]).code, 1);
});

test('対象なし、存在しないフォルダ、ファイルの指定は失敗する', (t) => {
  const dir = fixture(t, { 'index.html': '' });
  for (const target of [dir, path.join(dir, 'missing'), path.join(dir, 'index.html')]) {
    assert.equal(run([target]).code, 1);
  }
});

test('引数の欠落、余分な引数、未対応のオプションを拒否する', () => {
  for (const args of [[], ['dist', 'extra'], ['--unknown']]) {
    const { code, output } = run(args);
    assert.equal(code, 1);
    assert.match(output, /使用方法/);
  }
});

test('読めないファイルを報告し、後続の検査も続ける', (t) => {
  const dir = fixture(t, { 'a.js': '', 'b.js': 'const b = ;' });
  const { code, output } = run([dir], (filename, encoding) => {
    if (path.basename(filename) === 'a.js') throw new Error('読み取り失敗');
    return readFileSync(filename, encoding);
  });
  assert.equal(code, 1);
  assert.match(output, /a\.js: .*読み取り失敗/);
  assert.match(output, /b\.js: SyntaxError:/);
});

test('循環するシンボリックリンクをたどらずに報告する', (t) => {
  const dir = fixture(t, { 'ok.js': '' });
  try {
    symlinkSync(dir, path.join(dir, 'loop'), 'dir');
  } catch (error) {
    if (process.platform === 'win32' && error.code === 'EPERM') return t.skip('リンク作成権限なし');
    throw error;
  }
  const { code, output } = run([dir]);
  assert.equal(code, 1);
  assert.match(output, /loop: シンボリックリンク/);
});

test('巨大なソース行を出力せず、長いエラーも 200 文字以内に収める', (t) => {
  const source = `/*出力禁止${'x'.repeat(10000)}*/ const x = /${'a'.repeat(500)}(/;`;
  const dir = fixture(t, { 'app.js': source, 'worker.mjs': source });
  const { code, output } = run([dir]);
  assert.equal(code, 1);
  assert.doesNotMatch(output, /出力禁止|x{100}|a{201}/);
  assert.match(output, /^app\.js: .{1,200}$/m);
  assert.match(output, /^worker\.mjs: .{1,200}$/m);
  assert.equal(output.split('\n').length, 4);
});

test('CLI の終了コードは正常なら 0、破損と引数なしなら 1', (t) => {
  const script = fileURLToPath(new URL('./checkBundleSyntax.mjs', import.meta.url));
  const dir = fixture(t, { 'app.js': 'const x = 1;' });
  const cli = (...args) => spawnSync(process.execPath, [script, ...args]).status;
  assert.equal(cli(dir), 0);
  writeFileSync(path.join(dir, 'app.js'), 'const x = ;');
  assert.equal(cli(dir), 1);
  assert.equal(cli(), 1);
});

test('リンク経由で起動しても検査を飛ばさない', (t) => {
  const dir = fixture(t, { 'dist/app.js': 'const x = ;' });
  const link = path.join(dir, 'release');
  // Windows では junction にして、管理者権限なしでも作れるようにする。
  symlinkSync(fileURLToPath(new URL('.', import.meta.url)), link, 'junction');
  const { status, stdout } = spawnSync(
    process.execPath,
    [path.join(link, 'checkBundleSyntax.mjs'), path.join(dir, 'dist')],
    { encoding: 'utf8' },
  );
  assert.equal(status, 1);
  assert.match(stdout, /app\.js: SyntaxError:/);
});
