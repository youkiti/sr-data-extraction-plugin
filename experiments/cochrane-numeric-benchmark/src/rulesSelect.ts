import { mulberry32 } from './bootstrap';
import type { RowCheck } from './effectSize';
import type { TaskItem } from './evaluationSet';
import type { PlotAnalysis, PlotRow } from './forestPlot';
import { sha256 } from './io';
import { decimalText } from './score';

export interface Candidate { review: string; study: string; trial: string; pmcids: string[] }
export interface PlotFile {
  review: string;
  analyses: (PlotAnalysis & { rows: (PlotRow & { check: RowCheck })[] })[];
}
interface Draw {
  review: string; practice: string[]; score: string[]; order: string[];
  skipped: { study: string; reason: 'no_eligible_row' | 'no_text' | 'same_trial' }[];
}
export interface Allocation {
  seed: number; accepted: Draw[]; dropped: { review: string; eligible: number; reason: string }[];
}
interface Selection {
  reviews: string[]; replacements: string[]; candidates: Candidate[]; plots: Map<string, PlotFile>;
  reservedTrials: string[]; seed: number; maxStudies: number; practice: number; minScore: number;
}
const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function rowsOf(study: string, plots: PlotFile): { analysis: PlotAnalysis; row: PlotRow }[] {
  const key = normalize(study);
  return plots.analyses.flatMap(analysis => {
    if (analysis.kind !== 'continuous' && analysis.kind !== 'dichotomous') return [];
    const rows: (PlotRow & { check: RowCheck })[] = analysis.rows;
    return rows.filter(row => !row.problem && normalize(row.study) === key &&
      ['verified', 'verified_input_rounding', 'not_estimable_consistent'].includes(row.check.status))
      .map(row => ({ analysis, row }));
  });
}

function shuffle<T>(source: T[], seed: number, id: string) {
  const random = mulberry32(parseInt(sha256(seed + ':' + id).slice(0, 8), 16));
  const a = [...source];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

export function allocate(input: Selection): Allocation {
  const { seed, practice, minScore, maxStudies } = input;
  const result: Allocation = { seed, accepted: [], dropped: [] };
  const used = new Set(input.reservedTrials);
  const queue = [...input.reviews];
  const reserve = [...new Set(input.replacements)].filter(r => !queue.includes(r));
  for (const review of queue) {
    const plots = input.plots.get(review);
    if (!plots) throw new Error('解析ファイルがありません');
    const candidates = input.candidates.filter(c => c.review === review)
      .sort((a, b) => a.study.localeCompare(b.study, 'en'));
    const order = shuffle(candidates, seed, review);
    const skipped: Draw['skipped'] = [];
    const taken: string[] = [];
    const local = new Set<string>();
    for (const { study, trial, pmcids } of order) {
      if (taken.length >= maxStudies) break;
      if (!rowsOf(study, plots).length) skipped.push({ study, reason: 'no_eligible_row' });
      else if (!pmcids.length) skipped.push({ study, reason: 'no_text' });
      else if (used.has(trial) || local.has(trial)) skipped.push({ study, reason: 'same_trial' });
      else { taken.push(study); local.add(trial); }
    }
    if (taken.length < practice + minScore) {
      result.dropped.push({ review, eligible: taken.length, reason: 'insufficient_studies' });
      const next = reserve.shift();
      if (next) queue.push(next);
      continue;
    }
    local.forEach(t => used.add(t));
    result.accepted.push({ review, practice: taken.slice(0, practice), score: taken.slice(practice),
      order: order.map(c => c.study), skipped });
  }
  return result;
}

function timeToken(text: string) {
  const durations = /(\d+(?:\.\d+)?)(?:\s*(?:to|-)\s*(\d+(?:\.\d+)?))?[\s-]*(minutes?|mins?|hours?|hrs?|h|days?|d|weeks?|wks?|w|months?|mos?|years?|yrs?|y)\b/g;
  const units: Record<string, string> = { min: 'minute', hr: 'hour', h: 'hour', d: 'day', wk: 'week',
    w: 'week', mo: 'month', yr: 'year', y: 'year' };
  return [...text.toLowerCase().replace(/\p{Pd}/gu, '-').matchAll(durations)].map(m => {
    const unit = m[3]!.replace(/s$/, '');
    return (m[2] ? m[1] + '-' + m[2] : m[1]) + ' ' + (units[unit] ?? unit);
  }).sort().join('|');
}

interface Cell { row_id: string; field: string }
const subset = (a: Set<string>, b: Set<string>) => [...a].every(word => b.has(word));

export function buildTask(study: string, plots: PlotFile, stem: string, seed: number, cap = 44) {
  const merged: { kept: Cell; dropped: Cell }[] = [];
  const seen = new Map<string, { cell: Cell; words: Set<string>; analysisId: string; subgroup: PlotRow['subgroup'] }[]>();
  const texts = new Map<string, number>();
  const entries: { analysis: PlotAnalysis; item: TaskItem; values: Record<string, string> }[] = [];
  let maskedFootnotes = 0;
  for (const { analysis: a, row } of rowsOf(study, plots)) {
    const row_id = row.rowId;
    const subgroup = (row.subgroup ?? '').replace(/^\s*\d+(?:\.\d+)+\.?(?:\s+|$)/, '');
    const time = timeToken(a.outcome + ' ' + subgroup);
    const words = new Set(a.outcome.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
    const values: Record<string, string> = {};
    const sensitive = new Set<string>();
    const kinds = a.kind === 'continuous' ? ['mean', 'sd', 'n'] as const : ['cases', 'n'] as const;
    for (const side of ['experimental', 'control'] as const) {
      const arm = row[side];
      const label = normalize(a[side === 'experimental' ? 'experimentalLabel' : 'controlLabel']);
      for (const kind of kinds) {
        const field = side + '_' + kind;
        const value = arm[kind];
        if (!value || !arm.n) throw new Error('検証済みの行に欠損があります');
        sensitive.add(decimalText(value) ?? value);
        const key = JSON.stringify([label, time, kind, decimalText(value) ?? value, decimalText(arm.n)]);
        const group = seen.get(key) ?? [];
        const prior = group.find(p => kind === 'n' ||
          ((p.analysisId !== a.analysisId || p.subgroup === row.subgroup) && (subset(words, p.words) || subset(p.words, words))));
        const cell = { row_id, field };
        if (prior) merged.push({ kept: prior.cell, dropped: cell });
        else {
          values[field] = value;
          group.push({ cell, words, analysisId: a.analysisId, subgroup: row.subgroup });
          seen.set(key, group);
        }
      }
    }
    const footnotes = row.markers.map(m => a.footnotes[m]).filter(note => {
      if (!note) return false;
      const tokens = note.match(/[+−-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:[.·⋅]\d+)?|\.\d+/g) ?? [];
      if (tokens.some(t => sensitive.has(decimalText(t) ?? t))) {
        maskedFootnotes++;
        return false;
      }
      return true;
    }).join(' ');
    const key = JSON.stringify([a.analysisId, subgroup, a.experimentalLabel, a.controlLabel, footnotes]);
    texts.set(key, (texts.get(key) ?? 0) + 1);
    const fields = Object.keys(values);
    if (fields.length) entries.push({ analysis: a, values, item: { row_id, fields, data_type: a.kind,
      analysis_name: a.outcome, analysis_group_name: a.comparison, subgroup, footnotes,
      experimental_group_label: a.experimentalLabel, control_group_label: a.controlLabel } });
  }
  const cellsBeforeCap = entries.reduce((n, e) => n + e.item.fields.length, 0);
  const analyses = [...new Set(entries.map(e => e.analysis))];
  const order = cellsBeforeCap > cap ? shuffle(analyses, seed, stem).flatMap(a =>
    entries.filter(e => e.analysis === a)) : entries;
  const kept = new Set<TaskItem>();
  let cells = 0;
  for (const { item } of order) {
    if (cells + item.fields.length > cap) {
      if (!cells) throw new Error('最初の項目が上限を超えています');
      break;
    }
    cells += item.fields.length;
    kept.add(item);
  }
  const selected = entries.filter(e => kept.has(e.item));
  const ambiguousRows = [...texts.values()].reduce((n, count) => count > 1 ? n + count : n, 0);
  return { items: selected.map(e => e.item), gold: Object.fromEntries(selected.map(e => [e.item.row_id, e.values])),
    merged, cellsBeforeCap, cells, maskedFootnotes, ambiguousRows };
}
