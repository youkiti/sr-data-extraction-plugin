import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { finalizeRules, type Exported, type Form } from './rulesFinalize';
import { writeRules } from './rulesFinalizeCli';

function saved(phase: string, key: string, choice: string, outcome: string | null = null, question = 'population') {
  return { id: 'R1_' + phase + '_' + key, data: { review: 'R1', phase, key, question, outcome,
    added: key.startsWith('u'), answer: { choice }, ms: 10000, previous: '旧版' } };
}

function fixture() {
  const draft = { choice: 'as_planned', detail: 'draft only' };
  const form: Form = { reviews: [
    { review: 'R2', questions: [], exceptions: [] },
    { review: 'R1', questions: [{ id: 'population', B: draft, C: draft, C_changed: false }],
      exceptions: [
        { question: 'population', outcome: 'First', B: draft, C: null, C_changed: true },
        { question: 'population', outcome: 'Second', B: null, C: draft, C_changed: false },
        { question: 'population', outcome: 'Third', B: draft, C: draft, C_changed: true },
      ] },
  ] };
  const input: Exported = {
    locks: form.reviews.flatMap(({ review }) => ['B', 'C'].map(phase =>
      ({ id: review + '_' + phase, data: { review, phase } }))),
    answers: [
      saved('B', 'population', 'itt'),
      saved('B', 'x0', 'mitt', 'First'),
      saved('C', 'x1', 'itt', 'Second'),
      saved('B', 'x2', 'itt', 'Third'),
      saved('C', 'x2', 'mitt', 'Third'),
    ],
  };
  return { form, input, entry: form.reviews[1]!, first: input.answers[0]!, run: () => finalizeRules(input, form) };
}

test('保存だけで確定し、変更のない問いを引き継ぎ、例外を画面順と追加キー順に並べる', () => {
  const { input, run, first } = fixture();
  input.answers.push(saved('B', 'u2', 'itt', 'Old'), saved('C', 'u2', 'mitt', 'New'),
    saved('B', 'u1', 'itt', 'Keep'), saved('C', 'u3', 'mitt', 'Last'),
    saved('C', 'x0', 'itt', 'First'), saved('B', 'missing', 'as_reported', null, 'missing'));
  const { rules, ignored, dropped, minutes, medianMinutes } = run();
  assert.equal(rules.status, 'final');
  assert.deepEqual(Object.keys(rules.reviews), ['R2', 'R1']);
  assert.ok(!JSON.stringify(rules).includes('draft only'));
  const { B, C } = rules.reviews.R1!;
  assert.deepEqual(B.answers.population, { choice: 'itt' });
  assert.deepEqual(C.answers.population, B.answers.population);
  assert.notEqual(B.answers.population, first.data.answer);
  assert.notEqual(C.answers.population, B.answers.population);
  for (const set of [B, C]) assert.deepEqual(set.answers.missing, { choice: 'unspecified' });
  assert.deepEqual(B.exceptions.map(e => e.outcome), ['First', 'Third', 'Keep', 'Old']);
  assert.deepEqual(C.exceptions.map(e => [e.outcome, e.answer.choice]),
    [['Second', 'itt'], ['Third', 'mitt'], ['Keep', 'itt'], ['New', 'mitt'], ['Last', 'mitt']]);
  assert.deepEqual(ignored.map(v => [v.review, v.phase, v.key]), [['R1', 'C', 'x0'], ['R1', 'B', 'missing']]);
  assert.deepEqual(dropped, [{ review: 'R1', phase: 'C', key: 'x0', question: 'population', outcome: 'First' }]);
  assert.deepEqual(minutes, { R2: 0, R1: 11 / 6 });
  assert.equal(medianMinutes, 11 / 12);
});

test('変更なしでも C の保存を優先し、変更のない例外は引き継ぐ', () => {
  const { entry, input, run } = fixture();
  entry.exceptions[2]!.C_changed = false;
  input.answers.pop();
  input.answers.push(saved('C', 'population', 'mitt'));
  const { C } = run().rules.reviews.R1!;
  assert.equal(C.answers.population!.choice, 'mitt');
  assert.equal(C.exceptions[1]!.answer.choice, 'itt');
});

test('同じアウトカムでも問いが違えば例外を併記できる', () => {
  const { input, run } = fixture();
  input.answers.push(saved('B', 'u1', 'as_reported', 'First', 'missing'));
  assert.deepEqual(run().rules.reviews.R1!.B.exceptions.filter(e => e.outcome === 'First').map(e => e.question),
    ['population', 'missing']);
});

const cases: [string, (f: ReturnType<typeof fixture>) => void, RegExp][] = [
  ['レビューなし', f => { f.form.reviews = []; }, /レビューがありません/],
  ['レビュー重複', f => f.form.reviews.push(f.entry), /レビューが重複/],
  ['問い重複', f => f.entry.questions.push(f.entry.questions[0]!), /問いが重複/],
  ['未知の問い', f => { f.entry.questions[0]!.id = 'other'; }, /other 未知の問い/],
  ['問いの変更フラグ', f => Object.assign(f.entry.questions[0]!, { C_changed: 0 }), /population C_changed/],
  ['例外の変更フラグ', f => Object.assign(f.entry.exceptions[1]!, { C_changed: null }), /Second.*C_changed/],
  ['ロック不足', f => f.input.locks.pop(), /R1 C ロックがありません/],
  ['ロックの重複', f => f.input.locks.push(f.input.locks[0]!), /ロック id が重複/],
  ['ロックの不一致', f => { f.input.locks[0]!.id = 'bad'; }, /ロック id と保存/],
  ['未知のロック', f => { f.input.locks[0]!.data.review = 'R3'; }, /R3 B ロック 未知/],
  ['未知の保存', f => { f.first.data.review = 'R3'; }, /R3 B population 未知/],
  ['保存の不一致', f => { f.first.id = 'bad'; }, /population id と保存/],
  ['保存の重複', f => f.input.answers.push(f.first), /population id が重複/],
  ['不正な段階', f => { f.first.data.phase = 'A'; }, /phase が不正/],
  ['負の時間', f => { f.first.data.ms = -1; }, /ms は/],
  ['無限の時間', f => { f.first.data.ms = Infinity; }, /ms は/],
  ['配列の回答', f => { f.first.data.answer = []; }, /answer が/],
  ['問いの不一致', f => { f.first.data.question = 'missing'; }, /population 問いが一致/],
  ['通常の問いに例外名', f => { f.first.data.outcome = 'First'; }, /population.*outcome.*null/],
  ['非表示の問いに outcome 欄なし', f => {
    const doc = saved('C', 'missing', 'as_reported', null, 'missing');
    Reflect.deleteProperty(doc.data, 'outcome');
    f.input.answers.push(doc);
  }, /R1 C missing.*outcome.*null/],
  ['引き継いだ例外と C の追加例外が重複', f => {
    f.input.answers.push(saved('B', 'u1', 'itt', 'Pain score'), saved('C', 'u2', 'mitt', ' PAIN   Score '));
  }, /R1 C u1（Pain score） u2（ PAIN   Score ） population 例外が重複/],
  ['画面の例外と追加例外は答えが同じでも重複', f => {
    f.input.answers.push(saved('B', 'u1', 'mitt', 'First'));
  }, /R1 B x0（First） u1（First） population 例外が重複/],
  ['例外の問いの不一致', f => { f.input.answers[1]!.data.question = 'missing'; }, /x0.*問いが一致/],
  ['例外名の不一致', f => { f.input.answers[1]!.data.outcome = 'Old'; }, /x0.*アウトカムが一致/],
  ['例外の範囲外', f => f.input.answers.push(saved('B', 'x99', 'itt', 'Other')), /x99.*範囲外/],
  ['未知のキー', f => f.input.answers.push(saved('B', 'other', 'itt')), /key が不正/],
  ['問いに追加印', f => { f.first.data.added = true; }, /added が不正/],
  ['例外に追加印', f => { f.input.answers[1]!.data.added = true; }, /added が不正/],
  ['追加印なし', f => {
    const doc = saved('B', 'u1', 'itt', 'New');
    doc.data.added = false;
    f.input.answers.push(doc);
  }, /u1.*added が不正/],
  ['追加の例外名なし', f => f.input.answers.push(saved('C', 'u1', 'itt')), /アウトカムが文字列/],
  ['B の問いなし', f => f.input.answers.shift(), /R1 B population 必要/],
  ['B の例外なし', f => f.input.answers.splice(1, 1), /R1 B x0.*First.*必要/],
  ['変更した問いの保存なし', f => { f.entry.questions[0]!.C_changed = true; }, /R1 C population 必要/],
  ['変更した例外の保存なし', f => f.input.answers.pop(), /R1 C x2.*Third.*必要/],
  ['変更なしで C だけの例外の保存なし', f => f.input.answers.splice(2, 1), /R1 C x1.*Second.*必要/],
  ['対象外の B は引き継がない', f => {
    f.input.answers.splice(2, 1, saved('B', 'x1', 'itt', 'Second'));
  }, /R1 C x1.*必要/],
  ['問いの回答が不正', f => { f.first.data.answer = { choice: 'bad' }; }, /R1 B population 規則/],
  ['例外の回答が不正', f => { f.input.answers[4]!.data.answer = {}; }, /R1 C x2.*Third.*規則/],
];
for (const [name, change, pattern] of cases) test(name, () => {
  const f = fixture();
  change(f);
  assert.throws(f.run, pattern);
});

test('壊れた要素の位置とロック不足をまとめて返す', () => {
  const { input, run } = fixture();
  input.locks.pop();
  (input.locks as unknown[]).push(null, { id: 'bad1', data: [] }, { data: { review: 1 } });
  (input.answers as unknown[]).push(1, { id: 'bad2' }, { data: null }, { data: false },
    { data: { review: 'R1', key: { toString: null } } });
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /locks\[3\] 要素/);
    assert.match(error.message, /locks\[4\] bad1 data/);
    assert.match(error.message, /locks\[5\] review/);
    assert.match(error.message, /answers\[5\] 要素/);
    assert.match(error.message, /answers\[6\] bad2 data/);
    assert.match(error.message, /answers\[7\] data/);
    assert.match(error.message, /answers\[8\] data/);
    assert.match(error.message, /answers\[9\] key/);
    assert.match(error.message, /R1 C ロックがありません/);
    return true;
  });
});

test('異なるレビューと段階の誤りをまとめて返す', () => {
  const { input, first, run } = fixture();
  input.locks.shift();
  first.data.ms = -1;
  input.answers.pop();
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /R2 B ロック/);
    assert.match(error.message, /R1 B population ms/);
    assert.match(error.message, /R1 C x2.*Third.*必要/);
    return true;
  });
});

test('既存の確定ファイルを上書きしない', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rules-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'rules.json');
  const { rules } = fixture().run();
  await writeRules(file, rules);
  await assert.rejects(writeRules(file, { status: 'final', reviews: {} }), /上書き/);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), rules);
});
