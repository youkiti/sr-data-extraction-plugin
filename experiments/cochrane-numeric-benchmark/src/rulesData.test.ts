import assert from 'node:assert/strict';
import test from 'node:test';
import { assertRunSources } from './rulesData';

test('採点対象の入力と設定を照合し、コミットの違いは許す', () => {
  const a = { rulesHash: 'r', files: { task: 't', text: 'x' }, version: 1, commit: 'a',
    n: 4, reask: true, modelId: 'm', apiModel: 'api', slug: 's' };
  const expected = { a, b: a };
  assertRunSources({ a, b: { ...a, files: { text: 'x', task: 't' }, commit: 'b' } }, expected);
  assert.throws(() => assertRunSources({ a }, expected), /b の入力記録/);
  for (const change of [{ rulesHash: 'other' }, { files: { task: 't', text: 'y' } }, { version: 2 },
    { n: 5 }, { reask: false }, { modelId: 'other' }, { apiModel: 'other' }, { slug: 'other' }]) {
    assert.throws(() => assertRunSources({ a, b: { ...a, ...change } }, expected), /b の.*一致/);
  }
});
