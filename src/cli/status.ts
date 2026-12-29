import { readCompletedRunMetas, readRunStudyCoverage } from '../features/extraction/runRepository';
import { readProgressCounts } from '../features/project/progressCounts';
import { loadProjectMeta } from '../features/project/selectProject';
import { listProtocols } from '../features/protocol/protocolRepository';
import { getSchemaFieldsByVersion, listSchemaVersions } from '../features/schema/schemaRepository';
import { readAllDecisions } from '../features/verification/decisionRepository';
import type { GoogleApiDeps } from '../lib/google/types';

export function sheetUrl(id: string) {
  return `https://docs.google.com/spreadsheets/d/${id}/edit`;
}

export async function loadCheckedProjectMeta(id: string, google: GoogleApiDeps) {
  const meta = await loadProjectMeta(id, google);
  if (meta.spreadsheetId !== id) {
    throw new Error(`このシートは別のプロジェクトのコピーのようです。Meta に記録された ID（${meta.spreadsheetId}）と、指定した ID（${id}）が違います。元のプロジェクトを使うときは、記録された ID を指定してください。`);
  }
  return meta;
}

export async function status(id: string, json: boolean, google: GoogleApiDeps) {
  const { spreadsheetId, projectTitle: title, createdBy, createdAt } = await loadCheckedProjectMeta(id, google);
  const { documents } = await readProgressCounts(spreadsheetId, google);
  const protocols = await listProtocols(spreadsheetId, google);
  const versions = await listSchemaVersions(spreadsheetId, google);
  const latest = versions[0];
  const fields = latest ? await getSchemaFieldsByVersion(spreadsheetId, latest.schemaVersion, google) : [];
  const runs = await readCompletedRunMetas(spreadsheetId, google);
  const coverage = await readRunStudyCoverage(spreadsheetId, google);
  const records = await readAllDecisions(spreadsheetId, google);
  const url = sheetUrl(spreadsheetId);
  const protocol = { versions: protocols.length, latestVersion: protocols[0]?.version ?? null,
    sourceFilename: protocols[0]?.sourceFilename ?? null };
  const schema = { versions: versions.length, latestVersion: latest?.schemaVersion ?? null,
    fields: fields.length, protocolVersion: latest?.protocolVersion ?? null };
  const extraction = { completedRuns: runs.length, extractedStudies: coverage.extracted.size,
    interruptedStudies: coverage.interrupted.size };
  const decisions = { rows: records.length, studies: new Set(records.map(row => row.studyId)).size };
  if (json) return JSON.stringify({ spreadsheetId, title, url, createdBy, createdAt, documents,
    protocol, schema, extraction, decisions });
  return [
    `${title} (${spreadsheetId})`, url, `作成者 ${createdBy}、作成日時 ${createdAt}`,
    `文献 ${documents} 件`,
    `プロトコル ${protocol.versions} 版、最新 v${protocol.latestVersion ?? '-'}、ファイル ${protocol.sourceFilename ?? '-'}`,
    `表のデザイン ${schema.versions} 版、最新 v${schema.latestVersion ?? '-'}、項目 ${schema.fields} 件、プロトコル v${schema.protocolVersion ?? '-'}`,
    `抽出完了 ${extraction.completedRuns} 回、抽出済み ${extraction.extractedStudies} 試験、中断 ${extraction.interruptedStudies} 試験`,
    `判定 ${decisions.rows} 行（取り消しと要相談の記録も含む）、${decisions.studies} 試験`,
  ].join('\n');
}
