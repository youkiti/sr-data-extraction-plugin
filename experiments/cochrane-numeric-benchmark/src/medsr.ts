import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { numericOccurrences } from './analyses';
import { textLayerDir, type Tier } from './config';
import type { EvalValue, Page, UsableDocument } from './evaluationSet';
import { readJson, readOptional, sha256 } from './io';
import type { ProdStudy } from './prodInput';
import { decimalText } from './score';

type Row = Record<string, unknown>;
export interface MedCache { pdfSha256: string; pages: Page[] }
export const cacheFile = (id: string) => path.join(textLayerDir(), `medsr__${id}.json`);

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('MedSR の入力形式または対応関係が不正です');
}
function object(value: unknown): Row {
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value as Row;
}
function rows(value: unknown) {
  check(Array.isArray(value));
  return value.map(object);
}
function nonempty(value: unknown) {
  check(value == null || typeof value === 'string');
  const text = value?.trim() ?? '';
  return ['', '-', 'NA', 'N/A', 'None', 'nan', 'NR'].includes(text) ? '' : text;
}
function required(value: unknown) {
  const text = nonempty(value);
  check(text);
  return text;
}
const short = (text: string) => text.split(' Details:')[0]!.trim().replace(/\.$/, '').trim();
const magnitude = (text: string) => decimalText(text.replace(/^[‐‑‒–—﹣－]/, '-'))?.replace(/^-/, '');

export function labelByOccurrence(gold: string, documents: UsableDocument[]) {
  const number = magnitude(gold.trim());
  if (!number) throw new Error('正解が数ではありません');
  // 既存の探索は符号も比較するため、正負の両方を探す。
  return numericOccurrences(number, documents).length || numericOccurrences(`-${number}`, documents).length
    ? 'reported' : 'not_in_documents';
}

function protocol(value: unknown) {
  const pico = object(value);
  object(pico.Details);
  const lines = ['P', 'I', 'C', 'O', 'S'].flatMap(key => {
    check(typeof pico[key] === 'string');
    const text = nonempty(pico[key]);
    return text ? [`${key}: ${text}`] : [];
  });
  return lines.length ? ['Review question (PICO):', ...lines].join('\n') : null;
}
export function convertStudy(review: Row, name: string, reviewId: string, document: UsableDocument,
  tier: Tier, excluded: Record<string, number>): ProdStudy {
  const studyKey = `${reviewId}-${document.pmcid}`;
  const study: ProdStudy = { studyKey, reviewId, documents: [document], items: [], values: [],
    context: null, protocolText: protocol(review.PICO) };
  const groups = rows(review['study group']);
  for (const row of rows(review[name])) {
    const continuous = !!nonempty(row['Experimental mean']);
    if (!continuous && !nonempty(row['Experimental cases'])) {
      excluded.rows = (excluded.rows ?? 0) + 1;
      continue;
    }
    const num = required(row['group num']);
    const subgroup = short(nonempty(row.Subgroup)).toLowerCase();
    const matches = groups.filter(g => required(g['group num']) === num &&
      short(nonempty(g.Subgroup)).toLowerCase() === subgroup);
    const group = matches[0];
    check(matches.length === 1 && group && group['Data type'] === (continuous ? 'Continuous' : 'Dichotomous'));
    const dataType = continuous ? 'continuous' : 'dichotomous';
    const outcome = required(group.outcome);
    const full = nonempty(group.Subgroup);
    const itemIndex = study.items.length + 1;
    const rowId = `${studyKey}-${itemIndex}`;
    const fields: string[] = [];
    const kinds = continuous ? ['N', 'mean', 'SD'] as const : ['cases', 'N'] as const;
    for (const arm of ['Experimental', 'Control'] as const) for (const kind of kinds) {
      const gold = nonempty(row[`${arm} ${kind}`]);
      if (!gold) continue;
      if (!magnitude(gold)) {
        excluded.nonNumeric = (excluded.nonNumeric ?? 0) + 1;
        continue;
      }
      const side = arm === 'Experimental' ? 'experimental' : 'control';
      const field = `${side}_${kind.toLowerCase()}`;
      fields.push(field);
      const valueKind: EvalValue['valueKind'] = kind === 'cases' ? 'events' : kind === 'N' ? 'n' : kind === 'SD' ? 'sd' : 'mean';
      study.values.push({ tier, reviewId, studyKey, rowId, itemIndex, field, group: side, valueKind,
        dataType, gold, label: labelByOccurrence(gold, study.documents), provenance: 'medsr', figureOnly: null });
    }
    if (fields.length) study.items.push({ row_id: rowId, fields, data_type: dataType,
      analysis_name: short(outcome), analysis_group_name: required(group['study arm']), outcome,
      subgroup: short(full), footnotes: full.includes(' Details:') ? full : '' });
  }
  return study;
}

const licenses = ['cc by', 'cc0', 'cc by-nc', 'cc by-sa', 'cc by-nc-sa'];
export async function visitMedSR(visit: (id: string, data: Uint8Array, hash: string) => Promise<MedCache>, textOnly = false) {
  const root = process.env.MEDSR_ROOT?.trim();
  if (!root || !path.isAbsolute(root)) throw new Error('MEDSR_ROOT は絶対パスで指定してください');
  const read = async (name: string) => {
    try { return object(await readJson(path.join(root, name))); }
    catch { throw new Error('MedSR の JSON が読めません'); }
  };
  const ids = await read('medsr_pmcids.json');
  const lic = await read('medsr_lic.json');
  const manifest = await read('medsr_pdf/_manifest.json');
  const excluded = { noId: 0, license: 0, no_pdf: 0, error: 0, empty: 0, noGold: 0, rows: 0, nonNumeric: 0 };
  const studies: ProdStudy[] = [];
  for (const file of (await readdir(path.join(root, 'medsr_ids'))).sort()) {
    if (!file.endsWith('.json')) continue;
    check(/^\d+\.json$/.test(file));
    const review = await read(`medsr_ids/${file}`);
    const reviewId = `medsr-${file.slice(0, -5)}`;
    const seen = new Set<string>();
    protocol(review.PICO);
    rows(review['study group']);
    for (const trial of rows(review.trials)) {
      const name = required(trial['study name']);
      const id = ids[nonempty(trial.pmid)];
      // pmid の無い試験と、PMC に無い論文は対象外。
      if (id == null) { excluded.noId++; continue; }
      check(typeof id === 'string' && /^PMC\d+$/.test(id));
      // ライセンスの一覧は、評価 A と重ならないレビューの論文だけを持つ。一覧に無い論文も対象外。
      const license = lic[id] == null ? '' : nonempty(object(lic[id]).license).toLowerCase();
      if (!licenses.includes(license)) { excluded.license++; continue; }
      check(!seen.has(id));
      seen.add(id);
      const entry = object(manifest[id]);
      if (entry.state === 'no_pdf' || entry.state === 'error') { excluded[entry.state]++; continue; }
      check(entry.state === 'ok');
      const data = new Uint8Array(await readFile(path.join(root, 'medsr_pdf', `${id}.pdf`)));
      const hash = sha256(data);
      check(hash === entry.sha256);
      const cache = await visit(id, data, hash);
      check(cache.pdfSha256 === hash && Array.isArray(cache.pages));
      if (!cache.pages.some(page => page.text.trim())) { excluded.empty++; continue; }
      if (textOnly) continue;
      // 評価用の型には非営利条件の有無だけを写す。
      const study = convertStudy(review, name, reviewId, { pmcid: id, pdf_path: null, pages: cache.pages },
        license.includes('-nc') ? 'cc-by-nc' : 'cc-by', excluded);
      if (study.items.length) studies.push(study);
      else excluded.noGold++;
    }
  }
  return { studies, excluded };
}
export function loadMedSR() {
  return visitMedSR(async (id, _, hash) => {
    const cache = await readOptional<MedCache>(cacheFile(id));
    if (cache?.pdfSha256 !== hash) throw new Error('medsr-text を実行してください');
    return cache;
  });
}
