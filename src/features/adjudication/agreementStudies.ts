// 一致度カードとダッシュボード共通の対象選択・相談前と現在の突き合わせ。
import { NOT_REPORTED_TOKEN, type ResultsDataRow, type StudyDataRow } from '../../domain/annotation';
import type { ArmStructureRow } from '../../domain/armStructure';
import { isConsultAction, type Decision } from '../../domain/decision';
import type { DocumentRecord } from '../../domain/document';
import type { Evidence } from '../../domain/evidence';
import { CALIBRATION_SET_ID, type ReviewSetRow } from '../../domain/reviewSet';
import type { SchemaField } from '../../domain/schemaField';
import type { StudyRecord } from '../../domain/study';
import { resolveActiveStudies } from '../documents/studyRepository';
import { buildStudySelection } from '../documents/studySelection';
import { assignedPairForStudy, isReviewSetsActive, reviewSetForStudy } from '../review/reviewSets';
import type { OutcomeListContext } from '../schema/outcomeListContext';
import { latestArmStructure, latestArmStructureNote } from '../verification/armStructureRepository';
import { deriveCellStates, type CellState } from '../verification/cellState';
import { armKeysInUse, escapeArmKeyRemapCollisions, parseArmKeyRemapNote, remapArmEntityKey } from './armMatch';
import { buildAdjudicationCells, type AdjudicationCell } from './cellMatch';
import { resolveAnnotatorPair } from './pairResolution';
import { discussionOpenedAt } from './discussionOpening';
import { preDiscussionDecisions, requiredCells, type PreDiscussionInput } from './preDiscussion';
import { isBothWithAi } from './withAiPair';

export interface AgreementMaterials {
  studies: readonly StudyRecord[];
  documents: readonly DocumentRecord[];
  sets: readonly ReviewSetRow[];
  fields: readonly SchemaField[];
  decisions: readonly Decision[];
  armRows: readonly ArmStructureRow[];
  evidenceByStudy: ReadonlyMap<string, { evidence: Evidence[] }>;
  outcomeList: OutcomeListContext | null;
}

export interface PairComparison {
  opened: boolean;
  afterOpening: number;
  studyId: string;
  studyLabel: string;
  annotatorA: string;
  annotatorB: string;
  bothWithAi: boolean;
  before: AdjudicationCell[];
  current: AdjudicationCell[];
  consensus: ReadonlyMap<string, CellState>;
  beforeDecisions: ReadonlyMap<string, Decision[]>;
}

export interface AgreementCollection {
  pairs: PairComparison[];
  outsideCount: number;
  incompleteCount: number;
  selectableCount: number;
  calibrationCount: number;
  excludedStudies: { studyId: string; studyLabel: string }[];
}

export function studyInput(source: Omit<AgreementMaterials, 'documents'>, studyId: string): PreDiscussionInput {
  const arms = source.armRows.filter((row) => row.studyId === studyId);
  const studyDecisions = source.decisions.filter((row) => row.studyId === studyId);
  return {
    fields: source.fields, studyDecisions, openedAt: discussionOpenedAt(studyDecisions),
    armStructureOf: (annotator) => latestArmStructure(arms, annotator),
    evidence: source.evidenceByStudy.get(studyId)?.evidence ?? [],
    outcomeList: source.outcomeList,
  };
}

export function decidedStates(rows: readonly Decision[]): Map<string, CellState> {
  const states = deriveCellStates(rows);
  for (const [key, state] of states) {
    if (state.status === 'unverified') states.delete(key);
  }
  return states;
}

// 突き合わせ用に有効な判定だけを wide / long の形に戻す。予約項目や廃止項目は除く。
function annotationRows(fields: readonly SchemaField[], rows: Decision[]) {
  const byId = new Map(fields.map((field) => [field.fieldId, field]));
  let study: StudyDataRow | null = null;
  const results: ResultsDataRow[] = [];
  const states = decidedStates(rows);
  for (const [key, state] of states) {
    const top = state.stack.at(-1) as Decision;
    const field = byId.get(top.fieldId);
    if (!field) continue;
    const { studyId, annotator, annotatorType, schemaVersion, entityKey, fieldId } = top;
    const base = { studyId, annotator, annotatorType, schemaVersion, updatedAt: top.decidedAt, runId: null };
    if (field.entityLevel === 'study') {
      study ??= { ...base, values: {} };
      study.values[field.fieldName] = state.value;
    } else {
      const notReported = state.value === NOT_REPORTED_TOKEN;
      results.push({ ...base, resultId: key, entityKey, fieldId, notReported, value: notReported ? null : state.value });
    }
  }
  return { study, results, states };
}

function compareRows({ fields, outcomeList }: PreDiscussionInput, a: Decision[], b: Decision[]) {
  const rowsA = annotationRows(fields, a);
  const rowsB = annotationRows(fields, b);
  const cells = buildAdjudicationCells(fields, rowsA.study, rowsB.study, rowsA.results, rowsB.results, a, b, outcomeList);
  return { cells, statesA: rowsA.states, statesB: rowsB.states };
}

export interface CalibrationArmRemap {
  annotatorA: string;
  annotatorB: string;
  remap: ReadonlyMap<string, string>;
}

export function comparePair(
  study: StudyRecord, input: PreDiscussionInput, annotatorA: string, annotatorB: string,
  saved: CalibrationArmRemap | null,
): PairComparison | null {
  const snapshot = preDiscussionDecisions(input, [annotatorA, annotatorB]);
  if (!snapshot) return null;
  const { studyDecisions } = input;
  const mapping = saved === null ? null : {
    annotatorB: saved.annotatorB,
    remap: escapeArmKeyRemapCollisions(saved.remap, armKeysInUse([
      ...studyDecisions.filter((row) => row.annotator === saved.annotatorB).map((row) => row.entityKey),
      ...input.evidence.map((row) => row.entityKey),
    ])).remap,
  };
  const mapped = (rows: Decision[], annotator: string) =>
    mapping?.annotatorB === annotator
      ? rows.map((row) => ({ ...row, entityKey: remapArmEntityKey(row.entityKey, mapping.remap) }))
      : rows;
  const compare = (left: Decision[], right: Decision[]) =>
    compareRows(input, mapped(left, annotatorA), mapped(right, annotatorB));
  const a = snapshot.byAnnotator.get(annotatorA) as Decision[];
  const b = snapshot.byAnnotator.get(annotatorB) as Decision[];
  const opened = snapshot.openedEarly;
  const prior = compare(a, b);
  const before = opened
    ? prior.cells.filter(({ cellKey }) => prior.statesA.has(cellKey) && prior.statesB.has(cellKey))
    : prior.cells;
  const { cells: current, statesA, statesB } = compare(studyDecisions.filter((row) => row.annotator === annotatorA),
    studyDecisions.filter((row) => row.annotator === annotatorB));
  const consensus = decidedStates(studyDecisions.filter((row) => row.annotatorType === 'consensus'));
  const keys = new Set(before.map((cell) => cell.cellKey));
  const afterOpening = opened ? current.filter(({ cellKey, bothEmpty }) =>
    !keys.has(cellKey) && (!bothEmpty || consensus.has(cellKey)) &&
    [statesA, statesB, consensus].some((states) => {
      const latest = states.get(cellKey)?.stack.at(-1);
      return latest && latest.decidedAt > snapshot.asOf;
    })).length : 0;
  return {
    studyId: study.studyId, studyLabel: study.studyLabel, annotatorA, annotatorB,
    bothWithAi: isBothWithAi(a, b), opened, afterOpening, before, current, consensus,
    beforeDecisions: snapshot.byAnnotator,
  };
}

// 開く前の見積もりでは群を対応づけず、指定時刻までの取り消しも反映する。
export function openingCounts(
  study: StudyRecord, input: PreDiscussionInput, annotatorA: string, annotatorB: string, openedAt: string,
): { usable: number; rest: number } {
  const required = requiredCells(input, [annotatorA, annotatorB]);
  if (!required) return { usable: 0, rest: 0 };
  const keys = new Set([...required.values()].flatMap((set) => [...set]));
  const at = (annotator: string) => input.studyDecisions.filter((row) =>
    row.studyId === study.studyId && row.annotator === annotator && row.decidedAt <= openedAt);
  const { cells, statesA, statesB } = compareRows(input, at(annotatorA), at(annotatorB));
  const usable = cells.filter(({ cellKey, valueA, valueB, bothEmpty }) =>
    keys.has(cellKey) && valueA !== null && valueB !== null && !bothEmpty).length;
  const rest = [...keys].filter((key) => !statesA.has(key) || !statesB.has(key)).length;
  return { usable, rest };
}

export function collectAgreementStudies(source: AgreementMaterials): AgreementCollection {
  const { studies, documents, sets } = source;
  const active = isReviewSetsActive(resolveActiveStudies(studies, documents), sets);
  const result: AgreementCollection = {
    pairs: [], outsideCount: 0, incompleteCount: 0, selectableCount: 0, calibrationCount: 0, excludedStudies: [],
  };
  for (const item of buildStudySelection(studies, documents)) {
    const { study } = item;
    const { studyId, studyLabel } = study;
    if (item.documents.every((doc) => doc.excluded)) {
      result.excludedStudies.push({ studyId, studyLabel });
      continue;
    }
    if (active && reviewSetForStudy(study, sets) === CALIBRATION_SET_ID) {
      result.calibrationCount++;
      continue;
    }
    const input = studyInput(source, studyId);
    const pair = resolveAnnotatorPair({
      studyId, assignedPair: active ? assignedPairForStudy(study, sets) : null,
      studyDataRows: [], resultsDataRows: [], decisions: input.studyDecisions,
    });
    const outside = new Set(pair.outside);
    result.outsideCount += input.studyDecisions.filter((row) =>
      !isConsultAction(row.action) && outside.has(row.annotator) &&
      (row.annotatorType === 'human_with_ai' || row.annotatorType === 'human_independent')).length;
    if (pair.kind === 'selectable') result.selectableCount++;
    if (pair.kind !== 'ready') continue;
    const arms = source.armRows.filter((row) => row.studyId === studyId);
    const remap = parseArmKeyRemapNote(latestArmStructureNote(arms, 'consensus'));
    const comparison = comparePair(study, input, pair.annotatorA, pair.annotatorB,
      remap === null ? null : { ...pair, remap });
    if (comparison === null) result.incompleteCount++;
    else result.pairs.push(comparison);
  }
  return result;
}
