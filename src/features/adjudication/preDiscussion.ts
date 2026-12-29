// 今の検証セル集合に対し、全員の判定が初めてそろった時点を履歴から復元する。
import type { ConfirmedArmStructure } from '../../domain/armStructure';
import { isConsultAction, type Decision } from '../../domain/decision';
import type { Evidence } from '../../domain/evidence';
import type { SchemaField } from '../../domain/schemaField';
import type { OutcomeListContext } from '../schema/outcomeListContext';
import { availableTabs, buildTabModel } from '../verification/cells';
import { cellKeyOf } from '../verification/cellState';
import { isIndependentAnnotator } from './gate';

export interface PreDiscussionInput {
  fields: readonly SchemaField[];
  studyDecisions: readonly Decision[];
  armStructureOf: (annotator: string) => ConfirmedArmStructure | null;
  evidence: readonly Evidence[];
  outcomeList: OutcomeListContext | null;
}

function keyOf(row: Decision): string {
  return JSON.stringify([row.annotator, cellKeyOf(row.fieldId, row.entityKey)]);
}

export function preDiscussionDecisions(input: PreDiscussionInput, annotators: readonly string[]):
  { completedAt: string; byAnnotator: ReadonlyMap<string, Decision[]> } | null {
  const { fields, studyDecisions, outcomeList } = input;
  const required = new Set<string>();
  const byAnnotator = new Map<string, Decision[]>();
  for (const annotator of annotators) {
    const own = studyDecisions.filter((row) => row.annotator === annotator);
    const evidence = isIndependentAnnotator(own) ? [] : input.evidence;
    const armStructure = input.armStructureOf(annotator);
    const cells = availableTabs(fields).flatMap((tab) =>
      buildTabModel(tab, fields, evidence, own, { armStructure, outcomeList }).cells);
    if (cells.length === 0) return null;
    for (const cell of cells) required.add(JSON.stringify([annotator, cell.cellKey]));
    byAnnotator.set(annotator, []);
  }

  const rows = studyDecisions.filter((row) => !isConsultAction(row.action))
    .sort((a, b) => a.decidedAt.localeCompare(b.decidedAt));
  const firstConsensus = rows.find((row) => row.annotatorType === 'consensus')?.decidedAt;
  // スタックの深さだけで進捗を追う。裁定開始時に判定済みのセルはそこで固定する。
  const depths = new Map<string, number>();
  const fixed = new Set<string>();
  let remaining = required.size;
  let completedAt: string | null = null;
  for (const row of rows) {
    // 完了と同時刻の行もシート順ですべて含める。
    if (completedAt !== null && row.decidedAt.localeCompare(completedAt) > 0) break;
    const own = byAnnotator.get(row.annotator);
    if (!own) continue;
    const key = keyOf(row);
    const depth = depths.get(key) ?? 0;
    const next = row.action === 'undo' ? Math.max(0, depth - 1) : depth + 1;
    depths.set(key, next);
    const afterConsensus = firstConsensus !== undefined && row.decidedAt.localeCompare(firstConsensus) > 0;
    if (!afterConsensus) {
      if (next > 0) fixed.add(key);
      else fixed.delete(key);
    }
    // 裁定時に未検証だったセルだけ完了時点まで補う。宣言行も履歴に残す。
    if (!afterConsensus || !fixed.has(key)) {
      own.push(row);
    }
    if (required.has(key)) remaining += Number(depth > 0) - Number(next > 0);
    if (remaining === 0) completedAt ??= row.decidedAt;
  }
  return completedAt === null ? null : { completedAt, byAnnotator };
}
