// 今の検証セル集合に対し、全員の判定が初めてそろった時点か、それ以前の相談開始時点を履歴から復元する。
import type { ConfirmedArmStructure } from '../../domain/armStructure';
import { isConsultAction, type Decision } from '../../domain/decision';
import type { Evidence } from '../../domain/evidence';
import type { SchemaField } from '../../domain/schemaField';
import type { OutcomeListContext } from '../schema/outcomeListContext';
import { availableTabs, buildTabModel } from '../verification/cells';
import { cellKeyOf } from '../verification/cellState';
import { isEntityInstanceDeclaration } from '../verification/instanceDeclarations';
import { isIndependentAnnotator } from './gate';

export interface PreDiscussionInput {
  openedAt: string | null;
  fields: readonly SchemaField[];
  studyDecisions: readonly Decision[];
  armStructureOf: (annotator: string) => ConfirmedArmStructure | null;
  evidence: readonly Evidence[];
  outcomeList: OutcomeListContext | null;
}

export function requiredCells(input: PreDiscussionInput, annotators: readonly string[]) {
  const { fields, studyDecisions, outcomeList } = input;
  const required = new Map<string, Set<string>>();
  for (const annotator of annotators) {
    const own = studyDecisions.filter((row) => row.annotator === annotator);
    const evidence = isIndependentAnnotator(own) ? [] : input.evidence;
    const armStructure = input.armStructureOf(annotator);
    const cells = availableTabs(fields).flatMap((tab) =>
      buildTabModel(tab, fields, evidence, own, { armStructure, outcomeList }).cells);
    if (cells.length === 0) return null;
    required.set(annotator, new Set(cells.map((cell) => cell.cellKey)));
  }
  return required;
}

export function preDiscussionDecisions(input: PreDiscussionInput, annotators: readonly string[]) {
  const required = requiredCells(input, annotators);
  if (!required) return null;
  const { studyDecisions, openedAt } = input;
  const byAnnotator = new Map<string, Decision[]>();
  let remaining = 0;
  for (const [annotator, keys] of required) {
    remaining += keys.size;
    byAnnotator.set(annotator, []);
  }
  const rows = studyDecisions.filter((row) => !isConsultAction(row.action))
    .sort((a, b) => a.decidedAt.localeCompare(b.decidedAt));
  const firstConsensus = rows.find((row) => row.annotatorType === 'consensus')?.decidedAt;
  // スタックの深さだけで進捗を追う。裁定開始時に判定済みのセルはそこで固定する。
  const depths = new Map<string, number>();
  const fixed = new Set<string>();
  let completedAt: string | null = null;
  for (const row of rows) {
    // 完了と同時刻の行もシート順ですべて含める。
    if (openedAt !== null && row.decidedAt > openedAt) break;
    if (completedAt !== null && row.decidedAt.localeCompare(completedAt) > 0) break;
    const own = byAnnotator.get(row.annotator);
    if (!own) continue;
    const cellKey = cellKeyOf(row.fieldId, row.entityKey);
    const key = JSON.stringify([row.annotator, cellKey]);
    const afterConsensus = firstConsensus !== undefined && row.decidedAt.localeCompare(firstConsensus) > 0;
    if (afterConsensus && fixed.has(key)) continue;
    const depth = depths.get(key) ?? 0;
    const next = row.action === 'undo' ? Math.max(0, depth - 1) : depth + 1;
    depths.set(key, next);
    if (!afterConsensus) {
      if (next > 0) fixed.add(key);
      else fixed.delete(key);
    }
    // 裁定時に未検証だったセルだけ完了時点まで補う。宣言行も履歴に残す。
    own.push(row);
    if (required.get(row.annotator)!.has(cellKey)) remaining += Number(depth > 0) - Number(next > 0);
    if (remaining === 0) completedAt ??= row.decidedAt;
  }
  const asOf = completedAt ?? openedAt;
  return asOf === null ? null : { asOf, openedEarly: completedAt === null, byAnnotator };
}

export function isStudyRevealed(input: PreDiscussionInput, assignedPair: readonly [string, string] | null): boolean {
  if (input.openedAt !== null) return true;
  const people = assignedPair ?? [...new Set(input.studyDecisions.filter((row) =>
    (row.annotatorType === 'human_with_ai' || row.annotatorType === 'human_independent') &&
    !isConsultAction(row.action) && !isEntityInstanceDeclaration(row)).map((row) => row.annotator))];
  return people.length >= 2 && preDiscussionDecisions(input, people) !== null;
}
