// 相談前は判定者ごとの AI 採用と二者の一致、相談後はセルごとの最終値を集計する。
import { NOT_REPORTED_TOKEN } from '../../domain/annotation';
import { isConsultAction, type Decision } from '../../domain/decision';
import { canonicalizeMultiSelectValue } from '../../domain/multiSelect';
import type { SchemaField } from '../../domain/schemaField';
import { resolveActiveStudies } from '../documents/studyRepository';
import { buildStudySelection } from '../documents/studySelection';
import { isReviewSetsActive } from '../review/reviewSets';
import { classifyComparisonCell } from '../verification/aiHumanComparison';
import { availableTabs, buildTabModel } from '../verification/cells';
import { accuracyCategory, type AccuracyBreakdown } from '../verification/dashboard';
import { bundleEvidence, type EvidenceBundle } from '../verification/evidenceBundles';
import { isEntityInstanceDeclaration } from '../verification/instanceDeclarations';
import { computeAgreementStats } from './agreement';
import { collectAgreementStudies, decidedStates, studyInput, type AgreementMaterials, type PairComparison } from './agreementStudies';
import type { AdjudicationCell } from './cellMatch';
import { preDiscussionDecisions, type PreDiscussionInput } from './preDiscussion';

export interface AiHumanBefore extends AccuracyBreakdown {
  ownAccept: number;
  ownDecided: number;
}
export interface AiFinalAfter {
  same: number;
  different: number;
  notReported: number;
  compared: number;
  unresolved: number;
}
export interface HumanHumanAfter {
  same: number;
  corrected: number;
  adjudicated: number;
  unresolved: number;
  opened: number;
  later: number;
  differed: number;
  differedResolved: number;
}
export interface HumanHumanBefore {
  pairCount: number;
  agreementCount: number;
  kappa: number | null;
  oneSided: number;
}

interface Counts {
  excludedAfterOpening: { aiHuman: number; humanHuman: number };
  aiBefore: AiHumanBefore;
  aiAfter: AiFinalAfter;
  humanBefore: HumanHumanBefore | null;
  humanAfter: HumanHumanAfter | null;
}
export interface AgreementOverviewRow extends Counts {
  opened: boolean;
  studyId: string;
  studyLabel: string;
}
export interface AgreementOverview {
  mode: 'pair' | 'single';
  rows: AgreementOverviewRow[];
  totals: Counts;
  withAiStudyCount: number;
  incompleteCount: number;
  selectableCount: number;
  calibrationCount: number;
  openedStudies: { studyId: string; studyLabel: string }[];
  excludedStudies: { studyId: string; studyLabel: string }[];
}

function emptyBefore(): AiHumanBefore {
  return { accept: 0, edit: 0, reject: 0, notReported: 0, decided: 0, ownAccept: 0, ownDecided: 0 };
}
function emptyAfter(): AiFinalAfter {
  return { same: 0, different: 0, notReported: 0, compared: 0, unresolved: 0 };
}
function emptyHumanAfter(): HumanHumanAfter {
  return { same: 0, corrected: 0, adjudicated: 0, unresolved: 0, later: 0, opened: 0, differed: 0, differedResolved: 0 };
}

function aiBefore(
  input: PreDiscussionInput, decisions: ReadonlyMap<string, Decision[]>,
  runStartedAt: ReadonlyMap<string, string | null>, self: string,
  omit?: ReadonlyMap<string, Decision[]>,
): AiHumanBefore {
  const counts = emptyBefore();
  const { fields, evidence, outcomeList } = input;
  for (const [annotator, own] of decisions) {
    const previous = omit && decidedStates(omit.get(annotator)!);
    const armStructure = input.armStructureOf(annotator);
    for (const tab of availableTabs(fields)) {
      const model = buildTabModel(tab, fields, evidence, own, { armStructure, outcomeList });
      for (const cell of model.cells) {
        if (previous?.has(cell.cellKey)) continue;
        if (cell.state.stack.at(-1)?.annotatorType !== 'human_with_ai') continue;
        const category = accuracyCategory(cell, runStartedAt);
        if (category === null) continue;
        counts[category]++;
        counts.decided++;
        if (annotator === self) {
          counts.ownDecided++;
          if (category === 'accept') counts.ownAccept++;
        }
      }
    }
  }
  return counts;
}

// undefined は未解消。判定済みで空値のときは比較不能として扱う。
function countFinal(
  counts: AiFinalAfter, field: SchemaField, value: string | null | undefined, bundle: EvidenceBundle,
): void {
  if (value === undefined) {
    counts.unresolved++;
    return;
  }
  const { category } = classifyComparisonCell(field, value, bundle, true);
  if (category === 'incomparable') return;
  counts.compared++;
  if (category === 'match') counts.same++;
  else if (value === NOT_REPORTED_TOKEN) counts.notReported++;
  else counts.different++;
}

function humanBefore(cells: AdjudicationCell[]): HumanHumanBefore {
  const { pairCount, agreementCount, kappa } = computeAgreementStats(cells);
  const oneSided = cells.filter((cell) => !cell.bothEmpty && (cell.valueA === null) !== (cell.valueB === null)).length;
  return { pairCount, agreementCount, kappa, oneSided };
}

function normalized(cell: AdjudicationCell, value: string | null) {
  return canonicalizeMultiSelectValue(cell.field, value)?.trim();
}

function afterDiscussion(pair: PairComparison, input: PreDiscussionInput) {
  const aiAfter = emptyAfter();
  const humanAfter = emptyHumanAfter();
  const bundles = bundleEvidence(input.evidence);
  const before = new Map(pair.before.map((cell) => [cell.cellKey, cell]));
  const current = new Map(pair.current.map((cell) => [cell.cellKey, cell]));
  for (const key of new Set([...before.keys(), ...current.keys()])) {
    const old = before.get(key);
    const now = current.get(key);
    const consensus = pair.consensus.get(key);
    const differed = old !== undefined && !old.bothEmpty && !old.matches;
    if (differed) humanAfter.differed++;
    const final = consensus ? consensus.value : now?.matches ? now.valueA : undefined;
    const empty = (!now || now.bothEmpty) && !consensus;
    const bundle = bundles.get(key);
    if (!empty && bundle) countFinal(aiAfter, (now ?? old!).field, final, bundle);

    // 両者が取り消したセルは解消済み。片方だけの取り消しは未解消。
    if (!empty && final === undefined) {
      humanAfter.unresolved++;
      continue;
    }
    if (differed) {
      humanAfter.differedResolved++;
      if (empty || (now?.matches && (!consensus || normalized(now, consensus.value) === normalized(now, now.valueA)))) {
        humanAfter.corrected++;
      } else {
        humanAfter.adjudicated++;
      }
    } else if (old?.matches) {
      humanAfter.same++;
    } else if (!empty) {
      if (pair.opened && !old) humanAfter.opened++;
      else humanAfter.later++;
    }
  }
  return { aiAfter, humanAfter };
}

function singleAfter(input: PreDiscussionInput, annotator: string): AiFinalAfter {
  const counts = emptyAfter();
  const own = decidedStates(input.studyDecisions.filter((row) => row.annotator === annotator));
  const consensus = decidedStates(input.studyDecisions.filter((row) => row.annotatorType === 'consensus'));
  const fields = new Map(input.fields.map((field) => [field.fieldId, field]));
  for (const [key, bundle] of bundleEvidence(input.evidence)) {
    const field = fields.get(bundle.evidence.fieldId);
    const state = consensus.get(key) ?? own.get(key);
    if (field && state) countFinal(counts, field, state.value, bundle);
  }
  return counts;
}

function add<K extends string>(total: Record<K, number>, row: Record<K, number>): void {
  for (const key of Object.keys(total) as K[]) total[key] += row[key];
}

export function buildAgreementOverview(
  source: AgreementMaterials, runStartedAt: ReadonlyMap<string, string | null>, self: string,
): AgreementOverview {
  const { studies, documents, sets, decisions } = source;
  const collection = collectAgreementStudies(source);
  const { pairs, excludedStudies, calibrationCount, selectableCount } = collection;
  let { incompleteCount } = collection;
  const included = buildStudySelection(studies, documents).filter((item) => !item.documents.every((doc) => doc.excluded));
  const ids = new Set(included.map((item) => item.study.studyId));
  const human = decisions.filter((row) => ids.has(row.studyId) &&
    (row.annotatorType === 'human_with_ai' || row.annotatorType === 'human_independent') &&
    !isConsultAction(row.action) && !isEntityInstanceDeclaration(row));
  const people = new Set(human.map((row) => row.annotator));
  const single = !isReviewSetsActive(resolveActiveStudies(studies, documents), sets) && people.size === 1;
  const rows: AgreementOverviewRow[] = [];
  if (single) {
    const annotator = [...people][0] as string;
    incompleteCount = 0;
    const started = new Set(human.map((row) => row.studyId));
    for (const { study: { studyId, studyLabel } } of included) {
      if (!started.has(studyId)) continue;
      const input = { ...studyInput(source, studyId), openedAt: null };
      const snapshot = preDiscussionDecisions(input, [annotator]);
      if (!snapshot) {
        incompleteCount++;
        continue;
      }
      rows.push({ studyId, studyLabel, opened: false, excludedAfterOpening: { aiHuman: 0, humanHuman: 0 },
        aiBefore: aiBefore(input, snapshot.byAnnotator, runStartedAt, self),
        aiAfter: singleAfter(input, annotator), humanBefore: null, humanAfter: null });
    }
  } else {
    for (const pair of pairs) {
      const input = studyInput(source, pair.studyId);
      let aiHuman = 0;
      if (pair.opened) {
        const current = new Map([pair.annotatorA, pair.annotatorB].map((annotator) =>
          [annotator, input.studyDecisions.filter((row) => row.annotator === annotator)] as const));
        aiHuman = aiBefore(input, current, runStartedAt, self, pair.beforeDecisions).decided;
      }
      rows.push({ studyId: pair.studyId, studyLabel: pair.studyLabel, opened: pair.opened,
        excludedAfterOpening: { aiHuman, humanHuman: pair.afterOpening },
        aiBefore: aiBefore(input, pair.beforeDecisions, runStartedAt, self),
        humanBefore: humanBefore(pair.before), ...afterDiscussion(pair, input) });
    }
  }
  const totals: Counts = {
    excludedAfterOpening: { aiHuman: 0, humanHuman: 0 },
    aiBefore: emptyBefore(), aiAfter: emptyAfter(),
    humanBefore: single ? null : humanBefore(pairs.flatMap((pair) => pair.before)),
    humanAfter: single ? null : emptyHumanAfter(),
  };
  for (const row of rows) {
    add(totals.excludedAfterOpening, row.excludedAfterOpening);
    add(totals.aiBefore, row.aiBefore);
    add(totals.aiAfter, row.aiAfter);
    if (totals.humanAfter && row.humanAfter) add(totals.humanAfter, row.humanAfter);
  }
  return { mode: single ? 'single' : 'pair', rows, totals, withAiStudyCount: pairs.filter((pair) => pair.bothWithAi).length,
    openedStudies: rows.filter((row) => row.opened).map(({ studyId, studyLabel }) => ({ studyId, studyLabel })),
    incompleteCount, selectableCount, calibrationCount, excludedStudies };
}
