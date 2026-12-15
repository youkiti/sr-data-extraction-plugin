// 小分けの依頼を担当アウトカムに限定した前後で、出力トークンと応答中のアウトカムの件数を比べる。
// 修正前の依頼を再構成して全文一致を確かめ、executeRun で同じ論文の 2 依頼を順に流す。
// ★外部 API を 2 回だけ呼ぶ。キーはログ・記録に出さない。--dry は再構成の照合だけで終了する。
// 使い方（experiments/extraction-benchmark-real で npm ci の後、そのフォルダで）: ~/.local/bin/spark-apikeys run --keys GEMINI_API_KEY -- node --import tsx src/chunkRestrictProbe.ts --fixture <project-sheet.json> --raw-before <raw-before のフォルダ> --out <出力フォルダ> [--dry]
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Evidence } from '../../../src/domain/evidence';
import { executeRun } from '../../../src/features/extraction/executeRun';
import type { PlannedBatch } from '../../../src/features/extraction/planRun';
import {
  buildExtractDataSystemPrompt,
  buildExtractDataUserContent,
} from '../../../src/features/extraction/skills/extractData';
import { readAllSchemaOutcomes } from '../../../src/features/schema/schemaOutcomeRepository';
import { getSchemaFieldsByVersion } from '../../../src/features/schema/schemaRepository';
import type { GoogleApiDeps } from '../../../src/lib/google/types';
import { createProvider } from '../../../src/lib/llm/providerFactory';

const chunks = [
  { prefix: '78fcc52d-', outcomeIds: ['ponv', 'length_of_stay'] },
  { prefix: 'a29c3476-', outcomeIds: ['six_minute_walk_change'] },
];
const filename = 'demo-paper-04.pdf';
const model = 'gemini-3.8-flash';
const schemaVersion = 3;

async function loadSchema(path: string) {
  const sheets: Record<string, string[][]> = JSON.parse(await readFile(path, 'utf8'));
  const deps: GoogleApiDeps = {
    getAccessToken: async () => 'fixture',
    fetch: async (url) => {
      const tab = String(url).split('/values/')[1];
      return Response.json(tab === undefined
        ? { sheets: Object.keys(sheets).map((title) => ({ properties: { title } })) }
        : { values: sheets[tab] });
    },
  };
  const fields = (await getSchemaFieldsByVersion('fixture', schemaVersion, deps))
    .filter((field) => field.entityLevel === 'outcome_result');
  const outcomeList = (await readAllSchemaOutcomes('fixture', deps))
    .filter((row) => row.schemaVersion === schemaVersion)
    .sort((a, b) => a.outcomeIndex - b.outcomeIndex);
  return { fields, outcomeList };
}

function between(text: string, start: string, end: string): string {
  const index = text.indexOf(start);
  const stop = text.indexOf(end, index + start.length);
  if (index < 0 || stop < 0) throw new Error(`区切りが見つかりません: ${start} / ${end}`);
  return text.slice(index + start.length, stop);
}

function extractSource(user: string) {
  const protocolContext = between(user, '## Protocol context\n\n', '\n\n## Documents');
  const body = between(user, `=== Document 1/1 [article] ${filename} ===\n\n`, '\n\n## Fields to extract');
  // ページ間の改行 2 個だけを除き、各ページの本文の末尾はそのまま残す。
  const pages = body.split(/\n\n(?=\[PAGE \d+\]\n)/).map((block) => {
    const marker = /^\[PAGE (\d+)\]\n/.exec(block);
    if (!marker) throw new Error('ページ番号が見つかりません');
    return { page: Number(marker[1]), text: block.slice(marker[0].length) };
  });
  return { protocolContext, pages };
}

function checkPrompt(label: string, expected: string, actual: string) {
  if (actual === expected) return;
  let i = 0;
  while (expected[i] === actual[i]) i++;
  const context = (text: string) => JSON.stringify(text.slice(Math.max(0, i - 60), i + 60));
  throw new Error(`${label} の位置 ${i} で不一致\n修正前 ${context(expected)}\n再構成 ${context(actual)}`);
}

function countOutcomes(text: string) {
  const counts: Record<string, number> = Object.create(null);
  for (const key of text.match(/outcome:[a-z0-9_]+\|arm:\d+/g) ?? []) {
    const id = key.slice('outcome:'.length, key.indexOf('|'));
    counts[id] = (counts[id] ?? 0) + 1;
  }
  return counts;
}

async function main() {
  const { values } = parseArgs({ options: {
    fixture: { type: 'string' }, 'raw-before': { type: 'string' },
    out: { type: 'string' }, dry: { type: 'boolean' },
  } });
  const { fixture, 'raw-before': raw, out, dry } = values;
  if (!fixture || !raw || !out) throw new Error('--fixture、--raw-before、--out を指定してください');
  const { fields, outcomeList } = await loadSchema(fixture);
  const files = await readdir(raw);
  const before = await Promise.all(chunks.map(async ({ prefix, outcomeIds }) => {
    const matches = files.filter((name) => name.startsWith(prefix) && name.endsWith('.prompt.json'));
    if (matches.length !== 1) throw new Error(`${prefix} の依頼を 1 件に特定できません`);
    const path = join(raw, matches[0]!);
    const { messages }: { messages: [{ content: string }, { content: string }] } =
      JSON.parse(await readFile(path, 'utf8'));
    return { path, outcomeIds, system: messages[0].content, user: messages[1].content };
  }));
  const { protocolContext, pages } = extractSource(before[0]!.user);
  for (const [i, { system, user, outcomeIds }] of before.entries()) {
    const knownSection = user.split('\n\n## Outcome entities already identified\n\n')[1];
    const knownOutcomeEntityKeys = knownSection?.split('\n\n')[1]?.split('\n');
    checkPrompt(`依頼 ${i + 1} system`, system, buildExtractDataSystemPrompt(false, false));
    const content = buildExtractDataUserContent({
      fields, protocolContext, knownOutcomeEntityKeys,
      documents: [{ role: 'article', filename, mode: 'text', pages }],
      outcomeList: outcomeList.filter((row) => outcomeIds.includes(row.outcomeId)),
    });
    if (typeof content !== 'string') throw new Error('本文だけの依頼を想定しています');
    checkPrompt(`依頼 ${i + 1} user`, user, content);
  }
  console.log('修正前の 2 依頼の system と user が一致しました。');
  if (dry) return;

  const comparison: Array<{
    request: string;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number | null;
    tokensOut?: number | null;
    thoughtsTokensOut?: number | null;
    counts: Record<string, number>;
  }> = [];
  for (const [i, { path }] of before.entries()) {
    const response = JSON.parse(await readFile(path.replace(/\.prompt\.json$/, '.response.json'), 'utf8'));
    const parts: { text?: string }[] = response.candidates[0].content.parts;
    comparison.push({
      request: `修正前 ${i + 1}`,
      candidatesTokenCount: response.usageMetadata.candidatesTokenCount,
      thoughtsTokenCount: response.usageMetadata.thoughtsTokenCount ?? null,
      counts: countOutcomes(parts.map((part) => part.text ?? '').join('')),
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY が未設定です');
  const provider = createProvider({ model, apiKey });
  await mkdir(out, { recursive: true });
  const save = (name: string, data: unknown) =>
    writeFile(join(out, name), JSON.stringify(data, null, 2) + '\n');
  const studyId = 'study';
  const documentId = 'article';
  const batches: PlannedBatch[] = chunks.map(({ outcomeIds }) => ({
    studyId, documentIds: [documentId], imageDocumentIds: [], section: fields[0]!.section,
    fieldIds: fields.map((field) => field.fieldId), outcomeIds,
    tokensInEstimate: 0, tokensOutEstimate: 0, overBudget: false,
  }));
  const saved: Evidence[] = [];
  let calls = 0;
  const result = await executeRun({
    runId: 'probe', fields, outcomeList, protocolContext,
    plan: {
      schemaVersion, model, batches, inputMode: 'text_only', tokensInEstimate: 0, tokensOutEstimate: 0,
      thinkingOutputMultiplier: 1, costEstimateUsd: null, warnings: [],
    },
    documents: [{
      studyId, documentId, filename, documentRole: 'article', driveFileId: 'fixture', sourceFileId: null,
      pmid: null, doi: null, textRef: 'fixture', textStatus: 'ok', pageCount: pages.length, charCount: null,
      importedAt: '', importedBy: '', note: null, excluded: false, exclusionReason: null,
      exclusionNote: null, excludedAt: null,
    }],
  }, {
    provider: {
      providerId: provider.providerId, model, supportsImageInput: provider.supportsImageInput,
      async chat(messages, options) {
        const n = ++calls;
        await save(`chunk${n}.prompt.json`, { messages });
        const response = await provider.chat(messages, options);
        const { text, tokensIn, tokensOut, thoughtsTokensOut } = response;
        await save(`chunk${n}.response.json`, { text, tokensIn, tokensOut, thoughtsTokensOut });
        comparison.push({
          request: `修正後 ${n}`, tokensOut, thoughtsTokensOut: thoughtsTokensOut ?? null,
          counts: countOutcomes(text),
        });
        return response;
      },
    },
    loadDocumentPages: async () => pages,
    appendEvidence: async (rows) => { saved.push(...rows); },
  });

  const names = ['binary_events', 'binary_total', 'continuous_mean', 'continuous_sd', 'continuous_n'];
  const byEntity = new Map<string, Record<string, string | null>>();
  for (const row of saved) {
    const name = fields.find((field) => field.fieldId === row.fieldId)?.fieldName;
    if (!name || !names.includes(name)) continue;
    const values: Record<string, string | null> = byEntity.get(row.entityKey) ?? { entityKey: row.entityKey };
    values[name] = row.value;
    byEntity.set(row.entityKey, values);
  }
  const evidence = [...byEntity.values()];
  const failures = result.batchFailures.map((failure) => failure.reason);
  await save('summary.json', { comparison, evidence, status: result.status, failures });
  console.table(comparison.map(({ counts, ...usage }) => ({ ...usage, ...counts })));
  console.table(evidence);
  if (failures.length > 0) throw new Error(`抽出失敗: ${failures.join(', ')}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : '確認に失敗しました');
  process.exitCode = 1;
});
