import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { addLock, assertLocked, verifyLocks } from './rulesLock';

test('履歴の連鎖、工程別の完全一致、再固定と改ざん検出', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'lock-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'd'));
  const file = path.join(root, 'd', 'a');
  await writeFile(file, '初回');
  const first = await addLock(root, 'gold', ['d']);
  assert.equal(first.previous, null);
  await assertLocked(root, 'gold', ['d/a']);
  await writeFile(path.join(root, 'd', 'b'), '追加');
  await assert.rejects(assertLocked(root, 'gold', ['d']));
  await writeFile(file, '更新');
  await assert.rejects(verifyLocks(root));
  const next = await addLock(root, 'other', ['d']);
  assert.equal(next.previous, first.entry);
  assert.deepEqual(Object.keys(next.files), ['d/a', 'd/b']);
  await verifyLocks(root);
  await assert.rejects(assertLocked(root, 'gold', ['d/a']));
  await addLock(root, 'gold', ['d']);
  await assertLocked(root, 'gold', ['d']);
  await assert.rejects(assertLocked(root, 'gold', ['d/a']));
  const log = path.join(root, 'locks.jsonl');
  await writeFile(log, (await readFile(log, 'utf8')).replace('gold', 'test'));
  await assert.rejects(verifyLocks(root));
  await assert.rejects(addLock(root, 'gold', ['d']));
});

test('親参照、絶対パス、途中や末尾のリンク、不正な工程名を拒む', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'link-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, 'a'), '値');
  await symlink(root, path.join(root, 'b'), 'dir');
  for (const p of ['../a', path.join(root, 'a'), 'b', 'b/a'])
    await assert.rejects(addLock(root, 'gold', [p]));
  await assert.rejects(addLock(root, 'BAD', ['a']));
});
