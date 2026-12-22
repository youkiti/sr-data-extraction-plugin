import {
  ASSUMED_GROUPS, expectedOutcomeCells, resolveOutcomesPerRequest, type OutcomeChunking,
} from '../../../src/features/extraction/outcomeChunking';
import type { EvalValue, ReviewContext, TaskItem, UsableDocument } from './evaluationSet';
import { assertLabels } from './goldLock';
import { inputRoot, loadEvaluation } from './io';
import { loadMedSR } from './medsr';
import { loadRecheck } from './recheck';
import { buildFields, buildOutcomeList, protocolContext } from './schema';

export interface ProdStudy {
  studyKey: string;
  reviewId: string;
  items: TaskItem[];
  context: ReviewContext | null;
  protocolText: string | null;
  documents: UsableDocument[];
  values: EvalValue[];
}

export function settings() {
  const { BENCH_PROD_DATASET: dataset, BENCH_PROD_FIELDS: fieldStyle, BENCH_PROD_CHUNKING: chunking } = process.env;
  if (dataset !== 'evalA' && dataset !== 'medsr') throw new Error('BENCH_PROD_DATASET の指定が不正です');
  if (fieldStyle !== 'grouped' && fieldStyle !== 'product') throw new Error('BENCH_PROD_FIELDS の指定が不正です');
  if (chunking !== 'whole' && chunking !== 'auto') throw new Error('BENCH_PROD_CHUNKING の指定が不正です');
  return { dataset, fieldStyle, chunking } as const;
}
export type Settings = ReturnType<typeof settings>;

export async function loadInputs(dataset: Settings['dataset'], scoring: boolean) {
  if (dataset === 'medsr') return loadMedSR();
  const root = await inputRoot();
  const set = await loadEvaluation(root);
  const ids = new Set(process.env.BENCH_REVIEWS?.split(',').map(s => s.trim()).filter(Boolean));
  const selected = (id: string) => !ids.size || ids.has(id);
  for (const id of ids) {
    if (!set.studies.some(s => s.reviewId === id)) throw new Error('BENCH_REVIEWS に未知のレビューがあります');
  }
  let values = set.values.filter(v => selected(v.reviewId));
  if (scoring) {
    assertLabels(values);
    const all = process.env.BENCH_STUDIES ? (await loadEvaluation(root, { ignoreStudySubset: true })).values : set.values;
    values = (await loadRecheck(values, all)).values;
  }
  const excluded: Record<string, number> = {};
  for (const { studyKey, reason } of set.excluded) {
    if (selected(studyKey.split('/')[1]!)) excluded[reason] = (excluded[reason] ?? 0) + 1;
  }
  const studies = set.studies.filter(s => selected(s.reviewId)).map(({ studyKey, reviewId, items, context }) => ({
    studyKey, reviewId, items, context, protocolText: protocolContext(context),
    documents: set.documents.get(studyKey)!, values: values.filter(v => v.studyKey === studyKey),
  }));
  return { studies, excluded };
}

// threshold と band は 2026-12-22 の測定対象と集計区分を保つための値で、自動分割には使わない。
export const threshold = 24;
export const band = (cells: number) => cells < threshold ? '<24' : cells < 44 ? '24-43' : '44+';

export function materials(study: ProdStudy, { fieldStyle, chunking }: Settings) {
  const grouped = buildFields(study.items);
  const product = fieldStyle === 'product';
  const fields = !product ? grouped : ['cases', 'n', 'mean', 'sd'].flatMap((kind, fieldIndex) => {
    const base = grouped.find(f => f.fieldId.endsWith(`_${kind}`));
    if (!base) return [];
    const noun = base.fieldLabel.replace(/ in the (experimental|control) group$/, '');
    return [{ ...base, fieldId: kind, fieldName: kind, fieldIndex, fieldLabel: noun,
      extractionInstruction: `${noun}, for the outcome and the study arm named in entity_key. Report the number exactly as written in the article, without converting units or rounding. If it is not stated, it may be calculated only under the "Derived values" rules.` }];
  });
  const outcomeList = buildOutcomeList(study.items);
  // grouped は項目名に群を含むので、本番で群数を掛け戻す前に端数を残して割る。
  const fieldCount = product ? fields.length : fields.length / ASSUMED_GROUPS;
  const cells = expectedOutcomeCells(fieldCount, outcomeList.length);
  let outcomeChunking: OutcomeChunking | null = null;
  if (chunking === 'auto') {
    const outcomeIds = outcomeList.map(row => row.outcomeId);
    const outcomesPerRequest = product ? 'auto' : resolveOutcomesPerRequest({ outcomesPerRequest: 'auto', outcomeIds }, fieldCount);
    if (outcomesPerRequest !== null) outcomeChunking = { outcomesPerRequest, outcomeIds };
  }
  return { fields, outcomeList, cells, outcomeChunking, protocolContext: study.protocolText };
}

export function selectStudies(studies: ProdStudy[], config: Settings, compare = false) {
  const min = compare ? 0 : Number(process.env.BENCH_PROD_MIN_CELLS ?? 0);
  const limit = Number(process.env.BENCH_PROD_LIMIT_STUDIES ?? Number.MAX_SAFE_INTEGER);
  if (!Number.isSafeInteger(min) || min < 0 || !Number.isSafeInteger(limit) || limit < 1) {
    throw new Error('欄数または研究数の指定が不正です');
  }
  return studies.filter(s => materials(s, config).cells >= min).slice(0, limit);
}
