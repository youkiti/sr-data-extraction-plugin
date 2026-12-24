import { appendFile, lstat, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { fileHash, sha256 } from './io';
import { rulesRoot } from './rulesData';

interface Lock {
  step: string; at: string; previous: string | null; files: Record<string, string>; entry: string;
}
const log = 'locks.jsonl';
const valid = (step: string) => typeof step === 'string' && /^[a-z0-9-]+$/.test(step);

async function inspect(root: string, name: string) {
  if (!name || path.isAbsolute(name) || name.split(path.sep).includes('..'))
    throw new Error('ルート内の相対パスを指定してください');
  let file = root;
  for (const part of ['', ...name.split(path.sep)]) {
    file = path.join(file, part);
    const stat = await lstat(file);
    if (stat.isSymbolicLink()) throw new Error('リンクは使えません');
    if (!stat.isFile() && !stat.isDirectory()) throw new Error('通常ファイルかディレクトリを指定してください');
  }
  return file;
}

async function snapshot(root: string, paths: string[]) {
  const names = new Set<string>();
  async function walk(name: string) {
    const file = await inspect(root, name);
    const relative = path.relative(root, file);
    if ((await lstat(file)).isDirectory()) {
      for (const child of await readdir(file)) await walk(path.join(relative, child));
    } else {
      if (relative === log) throw new Error('履歴自身は固定できません');
      names.add(relative);
    }
  }
  for (const name of paths) await walk(name);
  if (!names.size) throw new Error('固定対象がありません');
  const files: Record<string, string> = Object.create(null);
  for (const name of [...names].sort()) files[name] = await fileHash(path.join(root, name));
  return files;
}

async function history(root: string, create = false) {
  let text: string;
  try { text = await readFile(await inspect(root, log), 'utf8'); }
  catch (error) {
    if (create && (error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  if (!text.endsWith('\n')) throw new Error('ロック履歴が不完全です');
  const locks: Lock[] = [];
  for (const line of text.slice(0, -1).split('\n')) {
    const lock: Lock = JSON.parse(line);
    const { entry, ...body } = lock;
    if (!valid(lock.step) || typeof lock.at !== 'string' || !lock.files || !Object.keys(lock.files).length ||
      lock.previous !== (locks.at(-1)?.entry ?? null) || entry !== sha256(JSON.stringify(body)))
      throw new Error('ロック履歴が一致しません');
    locks.push(lock);
  }
  return locks;
}

export async function addLock(root: string, step: string, paths: string[]) {
  if (!valid(step)) throw new Error('工程名が不正です');
  const locks = await history(root, true);
  const files = await snapshot(root, paths);
  const body = { step, at: new Date().toISOString(), previous: locks.at(-1)?.entry ?? null, files };
  const lock = { ...body, entry: sha256(JSON.stringify(body)) };
  await appendFile(path.join(root, log), JSON.stringify(lock) + '\n');
  return lock;
}

export async function verifyLocks(root: string) {
  const locks = await history(root);
  const latest = new Map(locks.flatMap(lock => Object.entries(lock.files)));
  for (const [name, hash] of latest)
    if (await fileHash(await inspect(root, name)) !== hash) throw new Error('ファイルの内容が一致しません');
  return locks;
}

export async function assertLocked(root: string, step: string, paths: string[]) {
  const lock = (await history(root)).reverse().find(l => l.step === step);
  const files = await snapshot(root, paths);
  if (!lock || Object.keys(lock.files).length !== Object.keys(files).length ||
    Object.entries(files).some(([name, hash]) => lock.files[name] !== hash))
    throw new Error('指定工程の固定内容と一致しません');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values, positionals: [mode, ...paths] } = parseArgs({
      allowPositionals: true, options: { step: { type: 'string' } },
    });
    const root = rulesRoot();
    if (mode === 'add' && values.step) await addLock(root, values.step, paths);
    else if (mode === 'verify' && !paths.length) {
      for (const lock of await verifyLocks(root)) console.log(lock.step, lock.at, Object.keys(lock.files).length);
    } else throw new Error('操作が不正です');
  } catch {
    console.error('ロック操作に失敗しました');
    process.exitCode = 1;
  }
}
