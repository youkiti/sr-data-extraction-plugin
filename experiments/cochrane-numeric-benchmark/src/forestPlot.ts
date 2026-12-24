export interface TextItem { x: number; y: number; width: number; size: number; str: string }
export interface PageItems { page: number; items: TextItem[] }
export interface ArmCells { cases?: string; n?: string; mean?: string; sd?: string }
export interface PrintedEffect { estimate: string; lower: string; upper: string }
export interface PlotRow {
  rowId: string; page: number; subgroup: string | null; study: string; markers: string[];
  experimental: ArmCells; control: ArmCells; weight: string | null;
  effect: PrintedEffect | 'not_estimable' | null; problem: string | null;
}
export interface PlotTotal {
  scope: 'subtotal' | 'total'; subgroup: string | null; experimental: ArmCells; control: ArmCells;
}
export interface PlotAnalysis {
  analysisId: string; comparison: string; outcome: string; kind: 'dichotomous' | 'continuous' | 'generic';
  measure: string; method: string; model: string; experimentalLabel: string; controlLabel: string; pages: number[];
  footnotes: Record<string, string>; rows: PlotRow[]; totals: PlotTotal[]; genericRows: number; problems: string[];
}

type Line = TextItem[];
const right = (i: TextItem) => i.x + i.width;
const center = (i: TextItem) => i.x + i.width / 2;
const text = (line: Line) => line.map(i => i.str).join(' ').replace(/\s+/g, ' ').trim();
const join = (a: string, b: string) => (a + (a.endsWith('-') ? '' : ' ') + b).trim();
const header = /^Study or Subgroup\b/i;
const caption = /^Analysis\s+(\d+\.\d+)\./i;
// 表題の上付き・下付き（指数の数字、脚注の印）だけの行。
const script = /^[a-z\d]{1,2}$/i;
const number = /^[-+]?(?:\d+\.?\d*|\.\d+)$/;
const clean = (s: string) => s.replace(/−/g, '-').replace(/(?<=\d)[, ](?=\d{3}\b)/g, '');

function linesOf(items: Line): Line[] {
  const lines: Line[] = [];
  for (const i of items.filter(i => i.y <= 780 && i.y > 35 && i.str.trim()).sort((a, b) => b.y - a.y)) {
    const last = lines.at(-1);
    const item = { ...i, str: i.str.trim() };
    if (last && last[0]!.y - i.y <= 1) last.push(item);
    else lines.push([item]);
  }
  const sorted = lines.map(line => line.sort((a, b) => a.x - b.x));
  // 著作権の行から下と、その上に同じ左端で続くレビュー名の行は、ページの飾りとして外す。
  const foot = sorted.findIndex(line => line[0]!.y < 120 && /^Copyright\b/i.test(text(line)));
  if (foot < 0) return sorted;
  let end = foot;
  while (end && Math.abs(sorted[end - 1]![0]!.x - sorted[foot]![0]!.x) <= 1 && sorted[end - 1]![0]!.y - sorted[foot]![0]!.y < 40) end--;
  return sorted.slice(0, end);
}

function layout(head: Line, above: Line[]) {
  const cols = head.filter(i => /^(Events|Mean|SD|Total)$/i.test(i.str));
  const keys = cols.map(i => i.str.toLowerCase()).join(' ');
  const kind: PlotAnalysis['kind'] = keys === 'events total events total' ? 'dichotomous'
    : keys === 'mean sd total mean sd total' ? 'continuous' : 'generic';
  const ci = head.find(i => /95\s*%/i.test(i.str));
  const [method = '', model = ''] = ci?.str.split(',').map(s => s.trim()) ?? [];
  const weight = head.find(i => /^Weight$/i.test(i.str));
  const half = cols.length / 2;
  const mid = (start: number) => (cols[start]!.x + right(cols[start + half - 1]!)) / 2;
  const anchors = kind === 'generic' ? [] : [mid(0), mid(half)];
  const labels = ['', ''];
  let measure = '';
  // 表題の上付きだけの行は、群や効果量の名前に混ぜない。
  for (const line of above.filter(line => !script.test(text(line)))) {
    const parts: Line[] = [[], [], []];
    for (const i of line) {
      if (ci && center(i) >= ci.x - 3) {
        if (center(i) <= right(ci) + 3) parts[2]!.push(i);
      } else if (anchors.length && center(i) >= cols[0]!.x - 10) {
        parts[center(i) < (anchors[0]! + anchors[1]!) / 2 ? 0 : 1]!.push(i);
      }
    }
    for (const k of [0, 1]) labels[k] = join(labels[k]!, text(parts[k]!));
    measure = join(measure, text(parts[2]!));
  }
  const first = (kind === 'generic' ? head.find(i => !/^(Study|or|Subgroup|Study or Subgroup)$/i.test(i.str)) : cols[0]) ?? head[0]!;
  const last = cols.at(-1) ?? first;
  // 数値の右端は見出しの右端より数単位右に出るので、最後の列は次の列の見出しまでを範囲にする。
  const end = weight ? center(weight) : ci?.x ?? right(last) + 16;
  return { cols, kind, method, model, measure, experimentalLabel: labels[0]!, controlLabel: labels[1]!,
    size: head[0]!.size, start: first.x - 4, end };
}

type Layout = ReturnType<typeof layout>;
interface State {
  plot: PlotAnalysis; grid: Layout; subgroup: string | null;
  mode: 'body' | 'notes' | 'end'; note?: string; wrap?: PlotRow | 'group' | 'generic';
}

function readEffect(line: Line): PlotRow['effect'] {
  const s = text(line).replace(/−/g, '-');
  if (/Not\s*estimable/i.test(s)) return 'not_estimable';
  // 区切りの前後に空白があれば、桁区切りのコンマと先に区別する。
  const compact = s.replace(/\s+,\s*|,\s+/g, ';').replace(/\s/g, '');
  const m = compact.match(/([-+.\d,]+)\[([-+.\d,]+);([-+.\d,]+)\]/)
    ?? compact.match(/([-+.\d,]+)\[([-+.\d]+),([-+.\d]+)\]/);
  if (!m) return null;
  const [estimate, lower, upper] = m.slice(1).map(clean);
  return estimate && lower && upper && [estimate, lower, upper].every(v => number.test(v))
    ? { estimate, lower, upper } : null;
}

function nameOf(line: Line, size: number) {
  const markers: string[] = [];
  const normal: Line = [];
  for (const i of line) {
    if (i.size < size * .8 && /^[a-z\d,]+$/i.test(i.str)) markers.push(...i.str.split(','));
    else normal.push(i);
  }
  let study = text(normal);
  while (true) {
    const match = study.match(/\((\d+)\)$/);
    if (!match) break;
    markers.unshift(match[1]!);
    study = study.slice(0, match.index).trim();
  }
  return { study, markers };
}

function readCells(line: Line, grid: Layout, of: 'row' | 'n' | 'cases') {
  const arms: [ArmCells, ArmCells] = [{}, {}];
  const { cols, start, end } = grid;
  const fields: (keyof ArmCells)[] = grid.kind === 'continuous' ? ['mean', 'sd', 'n'] : ['cases', 'n'];
  const numbers = line.filter(i => right(i) > start && right(i) <= end && number.test(clean(i.str)));
  // 合計行は人数の列だけ、イベント数の行は件数の列だけに値がある。
  const filled = [...cols.keys()].filter(k => of === 'row' || fields[k % fields.length] === of);
  const full = numbers.length === filled.length;
  // 値がそろう行は見出しの順に割り当てる。欠けた行は見出しの右端同士の中点を境界にし、隣の値を移さない。
  for (const [k, col] of cols.entries()) {
    const left = k ? (right(cols[k - 1]!) + right(col)) / 2 : start;
    const limit = cols[k + 1] ? (right(col) + right(cols[k + 1]!)) / 2 : end;
    const values = full ? filled.includes(k) ? [numbers[filled.indexOf(k)]!] : [] : numbers.filter(i => right(i) > left && right(i) <= limit);
    if (values.length === 1) {
      const arm = arms[k < fields.length ? 0 : 1];
      arm[of === 'cases' ? of : fields[k % fields.length]!] = clean(values[0]!.str);
    }
  }
  return { experimental: arms[0], control: arms[1],
    missing: arms.some(arm => fields.some(f => arm[f] === undefined)) };
}

function consume(state: State, page: number, line: Line) {
  const { plot, grid } = state;
  const s = text(line);
  if (/^(Copyright|©)/i.test(s) || (line[0]!.y < 60 && /^\d+$/.test(s))) return;
  if (/^Footnotes\b/i.test(s)) { state.mode = 'notes'; state.note = undefined; return; }
  // 図の本文より大きい見出し（次の比較の一覧表、付録など）が来たら、図は終わっている。
  if (/^(Risk of bias legend|Comparison \d+\.)/i.test(s) || line.some(i => i.size > grid.size * 1.2)) state.mode = 'end';
  if (state.mode === 'end') return;
  if (state.mode === 'notes') {
    const m = s.match(/^\((\d+)\)\s*/);
    const first = line[0]!;
    const key = m?.[1] ?? (first.size < grid.size * .8 && /^[a-z]$/i.test(first.str) ? first.str : undefined);
    if (key) {
      state.note = key;
      plot.footnotes[key] = s.slice(m?.[0].length ?? 1).trim();
    } else if (state.note) plot.footnotes[state.note] = join(plot.footnotes[state.note]!, s);
    return;
  }
  const wrap = state.wrap;
  state.wrap = undefined;
  if (/^(Heterogeneity|Test for|Favours|Risk of bias|Copyright|©)/i.test(s)) return;
  const name = line.filter(i => i.x < grid.start && !(right(i) > grid.start && number.test(clean(i.str))));
  if (/^\d+\.\d+\.\d+\b/.test(s)) {
    state.subgroup = s;
    state.wrap = 'group';
    return;
  }
  const events = /^Total events\b/i.test(s);
  const total = /^(Sub)?total\b/i.test(s) && !events;
  if (events || total) {
    if (plot.kind === 'generic') return;
    const { experimental, control } = readCells(line, grid, events ? 'cases' : 'n');
    if (events) {
      const prev = plot.totals.at(-1);
      if (prev) {
        prev.experimental.cases = experimental.cases ?? '';
        prev.control.cases = control.cases ?? '';
      }
      else plot.problems.push('イベント数に対応する合計行がありません');
    } else {
      const sub = /^Sub/i.test(s);
      const next: PlotTotal = { scope: sub ? 'subtotal' : 'total', subgroup: sub ? state.subgroup : null, experimental, control };
      const prev = plot.totals.at(-1);
      // 続きのページは、前のページの最後の数行を重ねて印字することがある。
      if (prev && plot.pages.length > 1 && prev.scope === next.scope && prev.subgroup === next.subgroup) {
        Object.assign(prev.experimental, experimental);
        Object.assign(prev.control, control);
      } else plot.totals.push(next);
    }
    return;
  }
  if (!name.length) return;
  const { study, markers } = nameOf(name, grid.size);
  const year = /\b\d{4}[a-z]?\b/i;
  const continuation = !year.test(study) || (typeof wrap === 'object' && !year.test(wrap.study));
  if (wrap && name.length === line.length && continuation) {
    if (wrap === 'group') state.subgroup = join(state.subgroup!, study);
    else if (wrap !== 'generic') { wrap.study = join(wrap.study, study); wrap.markers.push(...markers); }
    state.wrap = wrap;
    return;
  }
  if (!/\p{L}/u.test(study) && !line.some(i => i.str.includes('['))) return;
  if (plot.kind === 'generic') { plot.genericRows++; state.wrap = 'generic'; return; }
  const { experimental, control, missing } = readCells(line, grid, 'row');
  const weight = line.find(i => /%$/.test(i.str))?.str ?? null;
  const effect = readEffect(line.filter(i => right(i) > grid.end && !i.str.includes('%')));
  const row: PlotRow = { rowId: plot.analysisId + '#' + (plot.rows.length + 1), page, subgroup: state.subgroup,
    study, markers, experimental, control, weight, effect,
    problem: missing ? '群の数値が不足しています' : !effect ? '効果量を読み取れません' : null };
  const cells = (r: PlotRow) => JSON.stringify([r.study, r.subgroup, r.experimental, r.control, r.weight, r.effect]);
  const before = plot.pages.at(-2);
  const repeated = plot.rows.find(r => r.page === before && page !== before && cells(r) === cells(row));
  if (!repeated) plot.rows.push(row);
  state.wrap = repeated ? undefined : row;
}

export function parseForestPlots(pages: PageItems[]): PlotAnalysis[] {
  const states = new Map<string, State>();
  for (const { page, items } of pages) {
    const lines = linesOf(items);
    const starts = lines.flatMap((line, i) => caption.test(text(line)) ? [i] : []);
    for (const [k, start] of starts.entries()) {
      const block = lines.slice(start, starts[k + 1]);
      let title = text(block[0]!);
      const analysisId = title.match(caption)![1]!;
      const continued = /\(Continued\)/i.test(title);
      let state = continued ? states.get(analysisId) : undefined;
      const h = block.findIndex(line => header.test(text(line)));
      if (h < 0 && !state) continue;
      if (h >= 0) {
        let pos = 1;
        // 上付き・下付きだけの行は、表題の途中にあっても読み飛ばす。
        while (pos < h && (block[pos]!.some(i => i.size >= 9) || script.test(text(block[pos]!)))) {
          const part = text(block[pos++]!);
          if (!script.test(part)) title = join(title, part);
        }
        if (/\.{3,}/.test(title)) continue;
        const grid = layout(block[h]!, block.slice(pos, h));
        if (state) state.grid = grid;
        else {
          const match = title.match(/Comparison\s+\d+:\s*(.*?),?\s+Outcome\s+\d+:\s*(.*)/i);
          const { kind, measure, method, model, experimentalLabel, controlLabel } = grid;
          const plot: PlotAnalysis = { analysisId, comparison: match?.[1] ?? '', outcome: match?.[2] ?? '',
            kind, measure, method, model, experimentalLabel, controlLabel, pages: [], footnotes: {},
            rows: [], totals: [], genericRows: 0, problems: match ? [] : ['表題を分割できません'] };
          state = { plot, grid, subgroup: null, mode: 'body' };
          states.set(analysisId, state);
        }
      }
      if (!state) continue;
      if (!state.plot.pages.includes(page)) state.plot.pages.push(page);
      for (const line of block.slice(Math.max(1, h + 1))) consume(state, page, line);
    }
  }
  return [...states.values()].map(state => state.plot);
}
