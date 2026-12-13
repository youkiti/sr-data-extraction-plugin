import { buildExtractDataSystemPrompt, buildExtractDataUserContent, extractDataResponseSchema, hasDerivableField } from '../../../src/features/extraction/skills/extractData';
import { EXTRACT_DATA_TEMPERATURE } from '../../../src/features/extraction/executeRun';
import type { ChatMessage, ChatOptions } from '../../../src/lib/llm/LLMProvider';
import type { Study, UsableDocument } from './evaluationSet';
import { schemaInput, chunkSchemaInput } from './schema';

export { EXTRACT_DATA_TEMPERATURE };
export function buildStudyRequest(study: Study, docs: UsableDocument[]) {
  const input = schemaInput(study);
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

export function buildStudyRequests(study: Study, docs: UsableDocument[], k: number | null) {
  if (k === null) return [{ ...buildStudyRequest(study, docs), chunk: 0,
    outcomeIds: study.items.map((_, i) => `o${i + 1}`) }];
  if (!Number.isSafeInteger(k) || k < 1) throw new Error('outcome の分割数は正の整数で指定してください');
  const requests = [];
  for (let offset = 0; offset < study.items.length; offset += k) {
    const input = chunkSchemaInput(study, study.items.slice(offset, offset + k), offset);
    const documents = docs.map((doc) => ({ role: 'article' as const, filename: `${doc.pmcid}.pdf`, mode: 'text' as const, pages: doc.pages }));
    const messages: ChatMessage[] = [
      { role: 'system', content: buildExtractDataSystemPrompt(false, false) },
      { role: 'user', content: buildExtractDataUserContent({ ...input, documents }) },
    ];
    const chatOptions: ChatOptions = { temperature: EXTRACT_DATA_TEMPERATURE, responseSchema: extractDataResponseSchema(false, hasDerivableField(input.fields)) };
    requests.push({ fields: input.fields, messages, chatOptions, documentCount: documents.length,
      chunk: requests.length, outcomeIds: input.outcomeList.map((entry) => entry.outcomeId) });
  }
  return requests;
}
