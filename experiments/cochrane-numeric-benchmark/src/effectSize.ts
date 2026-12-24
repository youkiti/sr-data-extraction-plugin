import type { PlotAnalysis, PlotRow } from './forestPlot';

type Effect = { estimate: number; lower: number; upper: number };
export type RowCheck = {
  status: 'verified' | 'verified_input_rounding' | 'not_estimable_consistent' | 'unverified';
  reason: null | 'missing_cell' | 'invalid_number' | 'unsupported_measure' | 'no_printed_effect'
    | 'not_estimable_mismatch' | 'effect_mismatch' | 'interval_mismatch';
  computed: Effect | null; zeroCell: boolean;
};

const z = 1.959963984540054;
const keys = ['estimate', 'lower', 'upper'] as const;
const half = (s: string) => .5 * 10 ** -(s.split('.')[1]?.length ?? 0);
const valid = (s: string) => /^[+-]?(\d+\.?\d*|\.\d+)$/.test(s) && Number.isFinite(Number(s));
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;

function interval(value: number, se: number, log = false): Effect {
  const scale = (n: number) => log ? Math.exp(n) : n;
  return { estimate: scale(value), lower: scale(value - z * se), upper: scale(value + z * se) };
}

function binary(code: string, a: number, n: number, c: number, m: number, correctAll = false): Effect | null {
  const b = n - a, d = m - c, N = n + m;
  if (code === 'RD') {
    const variance = (x: number, y: number) => x * y / (x + y) ** 3;
    const v = variance(a, b) + variance(c, d);
    return interval(a / n - c / m, Math.sqrt(v || variance(a + .5, b + .5) + variance(c + .5, d + .5)));
  }
  if (!a && !c) return null;
  if (code === 'Peto') {
    const v = n * m * (a + c) * (b + d) / (N ** 2 * (N - 1));
    return v ? interval((a - n * (a + c) / N) / v, 1 / Math.sqrt(v), true) : null;
  }
  if (code === 'OR' && !b && !d) return null;
  const add = correctAll || !a || !c || (code === 'OR' && (!b || !d)) ? .5 : 0;
  const A = a + add, B = b + add, C = c + add, D = d + add;
  if (code === 'OR') return interval(Math.log(A * D / (B * C)), Math.sqrt(1/A + 1/B + 1/C + 1/D), true);
  return interval(Math.log((A / (A + B)) / (C / (C + D))),
    Math.sqrt(1/A - 1/(A+B) + (1/C - 1/(C+D))), true);
}

type Inputs = [number, number, number, number];
function continuous(code: string, n: number, m: number, [x, s, y, t]: Inputs): Effect | null {
  const N = n + m;
  if (code === 'MD') {
    const se = Math.sqrt(s*s/n + t*t/m);
    return se ? interval(x - y, se) : null;
  }
  const pooled = Math.sqrt(((n - 1)*s*s + (m - 1)*t*t) / (N - 2));
  if (!pooled || N <= 3.94) return null;
  const g = (x - y) / pooled * (1 - 3 / (4*N - 9));
  return interval(g, Math.sqrt(N / (n*m) + g*g / (2 * (N - 3.94))));
}

const codes = new Map<string, string>([
  ['risk ratio', 'RR'], ['odds ratio', 'OR'], ['peto odds ratio', 'Peto'], ['risk difference', 'RD'],
  ['mean difference', 'MD'], ['std. mean difference', 'SMD'], ['standardized mean difference', 'SMD'],
  ...['RR', 'OR', 'RD', 'MD', 'SMD'].map(code => [code.toLowerCase(), code] as [string, string]),
]);

export function checkRow(analysis: Pick<PlotAnalysis, 'kind' | 'measure' | 'method'>, row: PlotRow): RowCheck {
  let computed: Effect | null = null, zeroCell = false;
  const fail = (reason: RowCheck['reason']): RowCheck => ({ status: 'unverified', reason, computed, zeroCell });
  const pass = (status: RowCheck['status']): RowCheck => ({ status, reason: null, computed, zeroCell });
  const cont = analysis.kind === 'continuous';
  let code = codes.get(analysis.measure.trim().toLowerCase());
  if (code === 'OR' && /peto/i.test(analysis.method)) code = 'Peto';
  if (!code || analysis.kind === 'generic' || cont !== ['MD', 'SMD'].includes(code)) return fail('unsupported_measure');
  const { experimental: e, control: r, effect } = row;
  const values = cont ? [e.mean, e.sd, r.mean, r.sd] : [e.cases, r.cases];
  const cells = [e.n, r.n, ...values];
  if (cells.some(v => v == null || v === '')) return fail('missing_cell');
  if (cells.some(v => !valid(v!))) return fail('invalid_number');
  const n = Number(e.n), m = Number(r.n);
  if (!count(n) || !count(m)) return fail('invalid_number');
  const inputs = values.map(Number);
  let alternative: Effect | null = null;
  let extremes = false;
  if (cont) {
    if (inputs[1]! < 0 || inputs[3]! < 0) return fail('invalid_number');
    extremes = !inputs[1] || !inputs[3];
    if (n && m) computed = continuous(code, n, m, inputs as Inputs);
  } else {
    const a = inputs[0]!, c = inputs[1]!;
    if (!count(a) || !count(c) || a > n || c > m) return fail('invalid_number');
    extremes = (!a && !c) || (a === n && c === m);
    zeroCell = !a || !c || a === n || c === m;
    if (n && m) {
      computed = binary(code, a, n, c, m);
      // RevMan は RR でも、片群の全員に起きたときに全セルへ 0.5 を足す。
      if (code === 'RR' && (a === n || c === m)) alternative = binary(code, a, n, c, m, true);
    }
  }
  if (!effect) return fail('no_printed_effect');
  if (effect === 'not_estimable') return !computed || extremes ? pass('not_estimable_consistent') : fail('not_estimable_mismatch');
  if (!computed) return fail('not_estimable_mismatch');
  if (keys.some(k => !valid(effect[k]))) return fail('invalid_number');
  const bounds = (k: keyof Effect) => {
    const p = Number(effect[k]), tolerance = half(effect[k]) + Math.abs(p) * 1e-6;
    return [p - tolerance, p + tolerance] as const;
  };
  const fits = (k: keyof Effect, v: Effect) => {
    const [low, high] = bounds(k);
    return low <= v[k] && v[k] <= high;
  };
  const exact = (v: Effect) => keys.every(k => fits(k, v));
  if (exact(computed)) return pass('verified');
  if (alternative && exact(alternative)) { computed = alternative; return pass('verified'); }
  if (cont) {
    // 平均と標準偏差の印字精度から得た端点を全組み合わせで評価する。
    const range = [computed];
    for (let mask = 0; mask < 16; mask++) {
      const corner = inputs.map((v, i) => {
        const value = v + ((mask & (1 << i)) ? 1 : -1) * half(values[i]!);
        return i % 2 ? Math.max(0, value) : value;
      }) as Inputs;
      const v = continuous(code, n, m, corner);
      if (v) range.push(v);
    }
    // 半幅 h = z × 標準誤差。SMD でも推定値と標準誤差の範囲は独立とみなす。
    const estimates = range.map(v => v.estimate);
    const widths = range.map(v => (v.upper - v.lower) / 2);
    const h1 = Math.min(...widths), h2 = Math.max(...widths);
    const [e1, e2] = bounds('estimate'), [l1, l2] = bounds('lower'), [u1, u2] = bounds('upper');
    // h の下限（h1, e-l2, u1-e）が各上限（h2, e-l1, u2-e）以下となる e の共通範囲。
    const low = Math.max(Math.min(...estimates), e1, l1 + h1, u1 - h2, (l1 + u1) / 2);
    const high = Math.min(Math.max(...estimates), e2, l2 + h2, u2 - h1, (l2 + u2) / 2);
    if (low <= high) return pass('verified_input_rounding');
  }
  return fail(fits('estimate', computed) ? 'interval_mismatch' : 'effect_mismatch');
}

type Field = 'experimental_n' | 'control_n' | 'experimental_cases' | 'control_cases';
export function checkTotals(analysis: PlotAnalysis) {
  const checks: { scope: 'subtotal' | 'total'; subgroup: string | null; field: Field;
    printed: string; summed: number; ok: boolean }[] = [];
  for (const total of analysis.totals) {
    const { scope, subgroup } = total;
    const rows = analysis.rows.filter(row => scope === 'total' || row.subgroup === subgroup);
    for (const field of ['n', 'cases'] as const) {
      if (field === 'cases' && total.experimental.cases == null && total.control.cases == null) continue;
      for (const arm of ['experimental', 'control'] as const) {
        const printed = total[arm][field] ?? '';
        const cells = rows.map(row => row[arm][field] ?? '');
        const summed = cells.reduce((sum, v) => sum + (valid(v) ? Number(v) : 0), 0);
        // 推定不能の行の人数を合計に入れない図があるので、その数え方で合うものも合格にする。
        const shown = rows.filter(row => row.effect !== 'not_estimable').reduce((sum, row) => sum + Number(row[arm][field] || 0), 0);
        const ok = rows.length > 0 && [printed, ...cells].every(v => valid(v) && count(Number(v)))
          && [summed, shown].includes(Number(printed));
        checks.push({ scope, subgroup, field: (arm + '_' + field) as Field, printed, summed, ok });
      }
    }
  }
  return checks;
}
