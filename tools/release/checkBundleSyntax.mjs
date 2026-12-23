// 圧縮後の構文破損を実行せずに検出する。構文が正しいまま動作だけ変わる破損は検出できない。
import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

function checkModule(filename) {
  const { error, signal, status, stderr } = spawnSync(process.execPath, ['--check', filename], {
    encoding: 'utf8',
  });
  if (signal) return `構文検査がシグナル ${signal} で終了しました`;
  if (error) return `構文検査を実行できませんでした（${error.code}）`;
  if (status === 0) return null;
  // stderr には圧縮後の巨大なソース行も含まれるため、末尾側の診断行だけを使う。
  return stderr.split(/\r?\n/).findLast((line) => /^\w*Error: /.test(line))
    ?? `構文検査に失敗しました（終了コード ${status}）`;
}

export function checkBundleSyntax(folder, { read = readFileSync } = {}) {
  const root = path.resolve(folder);
  const failures = [];
  let checked = 0;

  function fail(filename, message) {
    const name = path.relative(root, filename).split(path.sep).join('/') || '.';
    failures.push({ name, message: message.replace(/[\r\n\u2028\u2029]+/g, ' ').slice(0, 200) });
  }

  function visit(filename) {
    try {
      const stat = lstatSync(filename);
      if (stat.isSymbolicLink()) {
        fail(filename, 'シンボリックリンクは検査できません');
      } else if (stat.isDirectory()) {
        for (const entry of readdirSync(filename)) visit(path.join(filename, entry));
      } else if (filename === root) {
        fail(filename, 'フォルダを指定してください');
      } else if (/\.m?js$/.test(filename)) {
        if (!stat.isFile()) {
          fail(filename, '通常のファイルではありません');
          return;
        }
        checked++;
        if (filename.endsWith('.mjs')) {
          const message = checkModule(filename);
          if (message) fail(filename, message);
        } else {
          // Node 22 の --check は .js でも ES module 構文を通すため、classic script として解析する。
          const source = read(filename, 'utf8');
          new vm.Script(source, { filename });
        }
      }
    } catch (error) {
      fail(filename, `${error.name}: ${error.message}`);
    }
  }

  visit(root);
  if (checked === 0 && failures.length === 0) fail(root, '検査対象の .js / .mjs がありません');
  return { checked, failures };
}

export function main(args, { read, log = console.log } = {}) {
  if (args.length !== 1 || !args[0] || args[0].startsWith('--')) {
    log('使用方法: npm run syntax:check -- <フォルダ>');
    return 1;
  }
  const { checked, failures } = checkBundleSyntax(args[0], { read });
  for (const { name, message } of failures) log(`${name}: ${message}`);
  if (failures.length) {
    log(`構文検査 NG ${failures.length} 件（検査 ${checked} 件）`);
    log('この成果物は提出しないでください。直前に上がった webpack・圧縮まわりの版を疑ってください。');
    return 1;
  }
  log(`構文検査 OK（検査 ${checked} 件）`);
  return 0;
}

// リンク経由の起動では argv[1] と import.meta.url のパスが食い違い、検査せずに成功で終わる。
// 実パスにそろえて比べる。
if (process.argv[1]
  && realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
