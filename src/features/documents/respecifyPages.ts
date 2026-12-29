import type { DocumentRecord } from '../../domain/document';
import { parsePageRange, readPageRangeNote, type PageRange, type PageRangeError } from './pageRange';

export const RESPECIFY_SOURCE = 'ページを指定し直したため';
export const RESPECIFY_LEFTOVER = 'ページを指定し直す処理の途中';

export function respecifyLeftoverNote(documentId: string): string {
  return `${RESPECIFY_LEFTOVER}（元の文書: ${documentId}）`;
}

export function isRespecifyLeftover(doc: DocumentRecord): boolean {
  return doc.excluded && doc.exclusionNote?.startsWith(RESPECIFY_LEFTOVER) === true;
}

export function isRespecifySource(doc: DocumentRecord): boolean {
  return doc.excluded && doc.exclusionNote === RESPECIFY_SOURCE;
}

function indices(range: PageRange): number[] {
  return range.includePages.flatMap((span) => {
    if (typeof span === 'number') return [span];
    const [start, end] = span as [number, number];
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  });
}

function fromIndices(pages: number[], total: number): PageRange {
  return parsePageRange(pages.map((page) => page + 1).join(','), total) as PageRange;
}

export function resolveRespecifiedPages(
  input: string,
  total: number,
  mode: 'keep' | 'drop',
): PageRange | PageRangeError | 'none' | 'all' {
  const range = parsePageRange(input, total);
  if (typeof range === 'string') return range;
  if (range.count === total) return mode === 'keep' ? 'all' : 'none';
  if (mode === 'keep') return range;
  const removed = new Set(indices(range));
  return fromIndices(Array.from({ length: total }, (_, i) => i).filter((i) => !removed.has(i)), total);
}

export function originalPageRange(kept: PageRange, doc: Pick<DocumentRecord, 'note'>): PageRange {
  const previous = readPageRangeNote(doc.note);
  if (previous?.count !== kept.total) return kept;
  const original = indices(previous);
  return fromIndices(indices(kept).map((i) => original[i]!), previous.total);
}
