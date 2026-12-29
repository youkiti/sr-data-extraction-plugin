import { rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const root = fileURLToPath(new URL('../../', import.meta.url));

export function needsEnv(args) {
  return args.length > 0 && !args.some(arg => ['--dry-run', '--help', '-h'].includes(arg));
}

function run(...args) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function launch(args) {
  const output = path.join(root, '.tmp/cli');
  rmSync(output, { recursive: true, force: true });
  const code = run(path.join(root, 'node_modules/typescript/bin/tsc'), '--project', path.join(root, 'src/cli/tsconfig.json'));
  if (code !== 0) return code;
  if (needsEnv(args)) dotenv.config({ path: path.join(root, '.env'), override: false, quiet: true });
  return run(path.join(output, 'src/cli/bin.js'), ...args);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = launch(process.argv.slice(2));
  } catch {
    console.error('CLI を起動できません。ビルド環境とファイルの権限を確認してください。');
    process.exitCode = 1;
  }
}
