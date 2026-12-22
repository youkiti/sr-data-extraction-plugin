import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fillMissing, gatherRuns, main, missingCells, splitFields } from './fieldChunks';
import { targetCells } from './reask';

const a = { field_id: 'a', entity_level: 'study', label: '例' };
const b = { field_id: 'b', entity_level: 'arm' };
const c = { ...b, field_id: 'c' };
const fields = [a, b, c, a];
const cell = (fieldId: string, entityKey = '-') => ({ fieldId, entityKey });
const item = (field: string, key = '-', value: string | null = '例') =>
  ({ ...cell(field, key), value, notReported: false, quote: null, anchor: null });
const run = { runId: 'r', pdfId: 'p', model: 'm', promptVersion: 1, repeat: 1,
  error: null, formatError: null, items: [item('a')], rejected: ['x'], rawResponse: '例',
  elapsedMs: 8, tokensIn: 10, tokensOut: 4, thoughtsTokens: 2, cachedTokensIn: 3, costUsd: 1 };

test('上限ちょうどまで順に詰め、単独で超える項目も残す', () => {
  const chunks = splitFields(fields, 3);
  assert.deepEqual(chunks, [[a, b], [c, a]]);
  assert.equal(chunks[0]![0], a);
  assert.deepEqual(splitFields([a, b, c], 1), [[a], [b], [c]]);
  assert.deepEqual(splitFields([], 1), []);
  for (const n of [0, -1, 1.5, Infinity, NaN]) assert.throws(() => splitFields([a], n));
  assert.throws(() => splitFields([{ ...a, entity_level: 'other' }], 2));
});

test('使える群がなければ仮の2群、あれば未報告も含む和集合を番号順に使う', () => {
  const empty = [item('a', '-', null), item('b', 'arm:9', '  ')];
  assert.deepEqual(missingCells([a, b], empty), [cell('a'), cell('b', 'arm:1'), cell('b', 'arm:2')]);
  const nr = { ...item('b', 'arm:10', null), notReported: true };
  assert.deepEqual(missingCells([a, b, c], [...empty, nr, item('b', 'arm:2'), nr]),
    [cell('a'), cell('c', 'arm:2'), cell('c', 'arm:10')]);
});

test('失敗した組の要素だけを除き、費用と棄却は全組を数える', () => {
  const bad = { ...run, formatError: '形式', elapsedMs: 12, costUsd: null, tokensOut: null };
  const good = { ...run, items: [item('b', 'arm:1')] };
  const result = gatherRuns([a, b], [bad, good, good]);
  assert.deepEqual(result.items, [...good.items, ...good.items]);
  assert.deepEqual(result.rejected, ['x', 'x', 'x']);
  assert.deepEqual(missingCells([a, b], result.items), [cell('a')]);
  assert.equal(result.failedChunks, 1);
  assert.equal(result.formatError, null);
  assert.equal(result.rawResponse, null);
  assert.equal(result.elapsedMs, 28);
  assert.equal(result.parallelElapsedMs, 12);
  assert.equal(result.tokensIn, 30);
  assert.equal(result.tokensOut, null);
  assert.equal(result.costUsd, null);
  const all = gatherRuns([a], [bad, { ...run, error: '失敗' }]);
  assert.deepEqual(all.items, []);
  assert.equal(all.failedChunks, 2);
  assert.equal(all.formatError, '形式');
  assert.equal(all.error, null);
  for (const change of [{ pdfId: 'q' }, { model: 'n' }, { runId: 's' }, { repeat: 2 }, { promptVersion: 2 }]) {
    assert.throws(() => gatherRuns([a], [run, { ...run, ...change }]));
  }
});

test('既存値と未報告を保護し、欠けた欄だけ最後の使える回答で埋める', () => {
  const nr = { ...item('b', 'arm:1', null), notReported: true };
  const blank = item('c', 'arm:1', ' ');
  const base = gatherRuns([a, b, c], [{ ...run, items: [item('a'), nr, blank, blank] }]);
  const last = item('c', 'arm:1', '最後');
  const result = fillMissing([a, b, c], base, { ...run, items: [item('a', '-', '別'), item('b', 'arm:1'),
    item('c', 'arm:2'), item('c', 'arm:1'), last, blank] });
  assert.deepEqual(result.items, [item('a'), nr, last]);
  assert.deepEqual(result.reask, { targets: 1, filled: 1, failed: false });
  assert.equal(result.thoughtsTokens, 4);
  assert.equal(result.cachedTokensIn, 6);
  assert.equal(result.costUsd, 2);
  assert.equal(fillMissing([a, b, c], base).items, base.items);
  const bad = fillMissing([a, b, c], base, { ...run, items: [last], error: '失敗', costUsd: null });
  assert.equal(bad.items, base.items);
  assert.deepEqual(bad.reask, { targets: 1, filled: 0, failed: true });
  assert.equal(bad.costUsd, null);
  assert.equal(bad.elapsedMs, 16);
  assert.equal(bad.parallelElapsedMs, 16);
});

test('分割から補完まで論文と台帳を照合し、既存の出力は上書きしない', async (t) => {
  const root = await mkdtemp(path.resolve('chunks-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cli = (...args: string[]) => main(args, root);
  const dir = (label: string) => path.join(root, 'outputs', 'runs-' + label);
  const read = async (file: string) => JSON.parse(await readFile(file, 'utf8'));
  const ledger = '_cost-ledger.jsonl';
  await mkdir(path.join(root, 'schema'));
  await writeFile(path.join(root, 'schema/s.json'), JSON.stringify({ fields: [a, b], version: 2 }));
  await assert.rejects(cli('split', '../s', '2'));
  await cli('split', 's', '2');
  assert.deepEqual(await read(path.join(root, 'schema/s-c2-2.json')), { fields: [b], version: 2 });
  await assert.rejects(cli('split', 's', '2'));
  for (const label of ['one', 'two']) {
    await mkdir(dir(label), { recursive: true });
    await writeFile(path.join(dir(label), ledger), JSON.stringify(label) + '\n');
    await writeFile(path.join(dir(label), '_ignore.json'), 'x');
    await writeFile(path.join(dir(label), 'r.json'), JSON.stringify(label === 'one' ? run : { ...run, items: [] }));
  }
  const other = { ...run, runId: 'u', pdfId: 'q', items: [item('a'), item('b', 'arm:1')] };
  await writeFile(path.join(dir('two'), 'u.json'), JSON.stringify(other));
  const gather = () => cli('gather', 's', 'all', 'one', 'two');
  await assert.rejects(gather(), /論文/);
  await writeFile(path.join(dir('one'), 'u.json'), JSON.stringify(other));
  await gather();
  await assert.rejects(gather());
  assert.deepEqual(targetCells(await read(path.join(dir('all-miss'), 'r.json'))), [cell('b', 'arm:1'), cell('b', 'arm:2')]);
  const fill = () => cli('fill', 's', 'done', 'all', 'again');
  await assert.rejects(fill(), /聞き直し/);
  await mkdir(dir('again'));
  await writeFile(path.join(dir('again'), 'r.json'), JSON.stringify({ ...run, items: [item('b', 'arm:2')] }));
  await fill();
  assert.deepEqual((await readdir(dir('done'))).sort(), [ledger, 'r.json', 'u.json']);
  assert.equal(await readFile(path.join(dir('done'), ledger), 'utf8'), '"one"\n"two"\n');
  const result = await read(path.join(dir('done'), 'r.json'));
  assert.equal(result.schemaFile, 's.json');
  assert.deepEqual(result.reask, { targets: 2, filled: 1, failed: false });
});
