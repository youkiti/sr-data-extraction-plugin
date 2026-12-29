// 入力・記録は 1 始まり。pdfjs に渡す番号だけを 0 始まりにする。
export const LONG_PDF_PAGE_THRESHOLD = 20;

export interface PageRange {
  total: number;
  count: number;
  label: string;
  includePages: (number | number[])[];
}

export type PageRangeError = 'format' | 'bounds';

export function parsePageRange(input: string, total: number): PageRange | PageRangeError {
  const normalized = input.normalize('NFKC').replace(/\s/g, '').replace(/、/g, ',').replace(/[–~〜ー]/g, '-');
  const spans: [number, number][] = [];
  for (const part of normalized.split(',')) {
    if (!/^\d+(?:-\d+)?$/.test(part)) return 'format';
    const [first, last = first] = part.split('-');
    const start = Number(first);
    const end = Number(last);
    if (start < 1 || end > total || start > end) return 'bounds';
    spans.push([start, end]);
  }

  const merged: [number, number][] = [];
  for (const span of spans.sort((a, b) => a[0] - b[0])) {
    const prev = merged.at(-1);
    if (prev && span[0] <= prev[1] + 1) {
      prev[1] = Math.max(prev[1], span[1]);
    } else {
      merged.push(span);
    }
  }
  return {
    total,
    count: merged.reduce((n, [a, b]) => n + b - a + 1, 0),
    label: merged.map(([a, b]) => a === b ? String(a) : `${a}-${b}`).join(','),
    includePages: merged.map(([a, b]) => a === b ? a - 1 : [a - 1, b - 1]),
  };
}

export function pageRangeNote(range: PageRange): string {
  return `pdf_pages=${range.label}/${range.total}`;
}

export function readPageRangeNote(note: string | null): PageRange | null {
  const match = /^pdf_pages=([\d,-]+)\/(\d+)$/.exec(note ?? '');
  if (!match) return null;
  const range = parsePageRange(match[1] as string, Number(match[2]));
  return typeof range === 'string' ? null : range;
}

function pageSuffix(range: PageRange): string {
  return ` (p. ${range.label.replaceAll(',', ', ')})`;
}

export function pageFilename(filename: string, range: PageRange, note?: string | null): string {
  const previous = readPageRangeNote(note ?? null);
  const extension = filename.match(/\.pdf$/i)?.[0] ?? '';
  let base = filename.slice(0, filename.length - extension.length);
  if (previous && base.endsWith(pageSuffix(previous))) {
    base = base.slice(0, -pageSuffix(previous).length);
  }
  return base + pageSuffix(range) + extension;
}
