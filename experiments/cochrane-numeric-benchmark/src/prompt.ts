import { buildExtractDataSystemPrompt, buildExtractDataUserContent, extractDataResponseSchema, hasDerivableField } from '../../../src/features/extraction/skills/extractData';
import { EXTRACT_DATA_TEMPERATURE } from '../../../src/features/extraction/executeRun';
import type { ChatMessage, ChatOptions } from '../../../src/lib/llm/LLMProvider';
import type { Study, UsableDocument } from './evaluationSet';
import { splitByFields, reaskInput, reaskTargets } from './reask';
import type { ChunkRecord } from './chunk';
import { schemaInput, chunkSchemaInput } from './schema';

export { EXTRACT_DATA_TEMPERATURE };
export function buildStudyRequest(study: Study, docs: UsableDocument[]) {
  return buildRequest(schemaInput(study), docs);
}
function buildRequest(input: ReturnType<typeof schemaInput>, docs: UsableDocument[]) {
  const documents = docs.map((doc) => ({ role: 'article' as const, filename: `${doc.pmcid}.pdf`, mode: 'text' as const, pages: doc.pages }));
  const messages: ChatMessage[] = [
    { role: 'system', content: buildExtractDataSystemPrompt(false, false) },
    { role: 'user', content: buildExtractDataUserContent({ ...input, documents }) },
  ];
  const chatOptions: ChatOptions = { temperature: EXTRACT_DATA_TEMPERATURE, responseSchema: extractDataResponseSchema(false, hasDerivableField(input.fields)) };
  return { fields: input.fields, messages, chatOptions, documentCount: documents.length };
}
export function promptCharacters(messages: ChatMessage[]): number {
  return messages.reduce((n, message) => n + (typeof message.content === 'string' ? message.content.length :
    message.content.reduce((sum, part) => sum + (part.type === 'text' ? part.text.length : 0), 0)), 0);
}

export function buildChunkRequest(input: ReturnType<typeof schemaInput>, docs: UsableDocument[], chunk: number) {
  return { ...buildRequest(input, docs), chunk, outcomeIds: input.outcomeList.map((entry) => entry.outcomeId) };
}

export function buildStudyRequests(study: Study, docs: UsableDocument[], k: number | null, n: number | null = null, candidates = false) {
  if (k === null && n === null) return [{ ...buildStudyRequest(study, docs), chunk: 0,
    outcomeIds: study.items.map((_, i) => `o${i + 1}`) }];
  if (k !== null && (!Number.isSafeInteger(k) || k < 1)) throw new Error('outcome の分割数は正の整数で指定してください');
  const groups = n !== null ? splitByFields(study.items, n) :
    Array.from({ length: Math.ceil(study.items.length / k!) }, (_, i) => study.items.slice(i * k!, (i + 1) * k!));
  let offset = 0;
  return groups.map((group, chunk) => {
    const input = chunkSchemaInput(study, group, offset, candidates);
    offset += group.length;
    return buildChunkRequest(input, docs, chunk);
  });
}

export function buildReaskRequest(study: Study, docs: UsableDocument[], first: ChunkRecord, count: number, candidates = false) {
  const targets = reaskTargets(study, first);
  if (!targets.length) return null;
  return { ...buildChunkRequest(reaskInput(study, targets, candidates), docs, count + first.chunk),
    reaskTargets: targets.map(({ outcomeId, fieldId }) => ({ outcomeId, fieldId })) };
}
