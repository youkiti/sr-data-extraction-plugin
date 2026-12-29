import { quantile } from './bootstrap';
import { isObject, QUESTIONS, validateRuleSet, type RuleAnswer, type RuleSet } from './rulesQuestionnaire';

type Phase = 'B' | 'C';
interface Lock { review: string; phase: string }
interface Saved extends Lock {
  key: string; question: string; outcome: string | null; added: boolean; answer: unknown; ms: number;
}
interface Doc<T> { id: string; data: T }
export interface Exported { answers: Doc<Saved>[]; locks: Doc<Lock>[] }
interface Draft { B: unknown; C: unknown; C_changed: boolean }
export interface Form { reviews: Review[] }
interface Review {
  review: string;
  questions: (Draft & { id: string })[];
  exceptions: (Draft & { question: string; outcome: string })[];
}
interface Notice { review: string; phase: string; key: string; question: string; outcome: string | null }
const known = new Set(QUESTIONS.map(q => q.id));
const blank = (): RuleSet => ({
  answers: Object.fromEntries(QUESTIONS.map(q => [q.id, { choice: 'unspecified' }])), exceptions: [],
});
const label = (key: string, outcome: string | null) => typeof outcome === 'string' ? key + '（' + outcome + '）' : key;

export function finalizeRules(input: Exported, form: Form) {
  if (!Array.isArray(input?.answers) || !Array.isArray(input.locks) || !Array.isArray(form?.reviews))
    throw new Error('保存・ロック・レビューの配列が必要です');
  const errors: string[] = [], ignored: Notice[] = [], dropped: Notice[] = [];
  const reviews = new Map<string, Review>();
  if (!form.reviews.length) errors.push('B/C レビューがありません');
  for (const entry of form.reviews) {
    const { review, questions, exceptions } = entry;
    if (typeof review !== 'string' || !review || !Array.isArray(questions) || !Array.isArray(exceptions))
      throw new Error('レビューの形式が不正です');
    if (reviews.has(review)) errors.push(review + ' B/C レビューが重複しています');
    reviews.set(review, entry);
    const ids = new Set<string>();
    for (const q of questions) {
      const where = review + ' B/C ' + q.id;
      if (ids.has(q.id)) errors.push(where + ' 問いが重複しています');
      ids.add(q.id);
      if (!known.has(q.id)) errors.push(where + ' 未知の問いです');
      if (typeof q.C_changed !== 'boolean') errors.push(where + ' C_changed が真偽値ではありません');
    }
    exceptions.forEach((e, i) => {
      const where = review + ' B/C ' + label('x' + i, e.outcome);
      if (!known.has(e.question)) errors.push(where + ' 未知の問いです');
      if (typeof e.C_changed !== 'boolean') errors.push(where + ' C_changed が真偽値ではありません');
    });
  }

  const locks = new Set<string>(), ids = new Set<string>();
  function validDoc(doc: unknown, name: keyof Exported, i: number) {
    const id = isObject(doc) && typeof doc.id === 'string' ? ' ' + doc.id : '';
    const where = name + '[' + i + ']' + id;
    if (!isObject(doc)) errors.push(where + ' 要素がオブジェクトではありません');
    else if (!isObject(doc.data)) errors.push(where + ' data がオブジェクトではありません');
    else if (typeof doc.data.review !== 'string') errors.push(where + ' review が文字列ではありません');
    else if (name === 'answers' && typeof doc.data.key !== 'string') errors.push(where + ' key が文字列ではありません');
    else return true;
    return false;
  }
  function check(doc: Doc<Lock>, seen: Set<string>, item: string, suffix: string) {
    const { review, phase } = doc.data;
    const where = [review, phase, item].join(' ');
    if (!reviews.has(review)) errors.push(where + ' 未知のレビューです');
    if (phase !== 'B' && phase !== 'C') errors.push(where + ' phase が不正です');
    if (doc.id !== review + '_' + phase + suffix) errors.push(where + ' id と保存内容が一致しません');
    if (seen.has(doc.id)) errors.push(where + ' id が重複しています');
    seen.add(doc.id);
    return where;
  }
  for (const [i, doc] of input.locks.entries()) {
    if (validDoc(doc, 'locks', i)) check(doc, locks, 'ロック', '');
  }
  const saved = new Map<string, Saved>();
  const elapsed = new Map<string, number>();
  for (const [i, doc] of input.answers.entries()) {
    if (!validDoc(doc, 'answers', i)) continue;
    const d = doc.data;
    const { review, phase, key, question, outcome, ms } = d;
    const entry = reviews.get(review);
    const added = typeof key === 'string' && key.startsWith('u');
    const index = typeof key === 'string' && /^x(0|[1-9]\d*)$/.test(key) ? Number(key.slice(1)) : -1;
    const extra = entry?.exceptions[index];
    const where = check(doc, ids, label(key, extra?.outcome ?? outcome), '_' + key);
    if (!Number.isFinite(ms) || ms < 0) errors.push(where + ' ms は0以上の有限の数にしてください');
    if (!isObject(d.answer)) errors.push(where + ' answer がオブジェクトではありません');
    if (d.added !== added) errors.push(where + ' added が不正です');
    elapsed.set(review, (elapsed.get(review) ?? 0) + ms);
    if (added) {
      if (typeof outcome !== 'string') errors.push(where + ' 追加例外のアウトカムが文字列ではありません');
      if (!known.has(question)) errors.push(where + ' 未知の問いです');
    } else if (index >= 0) {
      if (!extra) errors.push(where + ' 例外の番号が範囲外です');
      else {
        if (extra.question !== question) errors.push(where + ' 問いが一致しません');
        if (extra.outcome !== outcome) errors.push(where + ' アウトカムが一致しません');
      }
    } else if (known.has(key)) {
      if (question !== key) errors.push(where + ' 問いが一致しません');
      if (outcome !== null) errors.push(where + ' 通常の問いの outcome は null にしてください');
    } else errors.push(where + ' key が不正です');
    if (!entry || (phase !== 'B' && phase !== 'C')) continue;
    if (extra?.[phase] === null || (known.has(key) && !entry.questions.some(q => q.id === key))) {
      ignored.push({ review, phase, key, question, outcome });
      continue;
    }
    if (typeof key === 'string' && doc.id === review + '_' + phase + '_' + key) saved.set(doc.id, d);
  }

  const minutes = Object.fromEntries([...reviews.keys()].map(id => [id, (elapsed.get(id) ?? 0) / 60000]));
  const pairs = new Map<string, { B: RuleSet; C: RuleSet }>();
  for (const { review, questions, exceptions } of reviews.values()) {
    const added = [...new Set([...saved.values()].filter(d => d.review === review && d.key.startsWith('u')).map(d => d.key))].sort();
    function build(phase: Phase) {
      const prefix = review + '_' + phase;
      if (!locks.has(prefix)) errors.push(review + ' ' + phase + ' ロックがありません');
      const set = blank();
      const keys: string[] = [];
      function put(key: string, changed: boolean, extra?: Review['exceptions'][number]) {
        const d = saved.get(prefix + '_' + key) ??
          (phase === 'C' && !changed ? saved.get(review + '_B_' + key) : undefined);
        if (!d) {
          if (!key.startsWith('u'))
            errors.push([review, phase, label(key, extra?.outcome ?? null), '必要な保存がありません'].join(' '));
          return;
        }
        const answer = structuredClone(d.answer) as RuleAnswer;
        if (known.has(key)) set.answers[key] = answer;
        else {
          keys.push(key);
          set.exceptions.push({ question: extra ? extra.question : d.question,
            outcome: extra ? extra.outcome : d.outcome!, answer });
        }
      }
      for (const q of questions) if (known.has(q.id)) put(q.id, q.C_changed);
      exceptions.forEach((e, i) => {
        const key = 'x' + i;
        if (e[phase] !== null) put(key, e.C_changed, e);
        else if (phase === 'C' && e.B !== null)
          dropped.push({ review, phase, key, question: e.question, outcome: e.outcome });
      });
      for (const key of added) put(key, false);
      const seen = new Map<string, string>();
      set.exceptions.forEach(({ outcome, question }, i) => {
        if (typeof outcome !== 'string' || typeof question !== 'string') return;
        const pair = JSON.stringify([outcome.trim().replace(/\s+/g, ' ').toLowerCase(), question]);
        const item = label(keys[i]!, outcome);
        const first = seen.get(pair);
        if (first !== undefined) errors.push([review, phase, first, item, question, '例外が重複しています'].join(' '));
        else seen.set(pair, item);
      });
      try { validateRuleSet(set); }
      catch {
        // 全体の検査に失敗したら、不正な項目を一つずつ特定する。
        const before = errors.length;
        function checkItem(item: string, single: RuleSet) {
          try { validateRuleSet(single); }
          catch { errors.push([review, phase, item, '規則の回答またはアウトカムが不正です'].join(' ')); }
        }
        for (const [key, answer] of Object.entries(set.answers)) {
          const single = blank();
          single.answers[key] = answer;
          checkItem(key, single);
        }
        set.exceptions.forEach((e, i) => checkItem(label(keys[i]!, e.outcome), { ...blank(), exceptions: [e] }));
        if (errors.length === before) errors.push(review + ' ' + phase + ' 規則全体が不正です');
      }
      return set;
    }
    pairs.set(review, { B: build('B'), C: build('C') });
  }
  if (errors.length) throw new Error(errors.join('\n'));
  const rules = { status: 'final' as const, reviews: Object.fromEntries(pairs) };
  return { rules, minutes, medianMinutes: quantile(Object.values(minutes), .5)!, ignored, dropped };
}
