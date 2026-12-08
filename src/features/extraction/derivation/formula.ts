import type { FieldDataType } from '../../../domain/schemaField';
import { normalizeText } from '../../anchoring/normalizeText';

export type FormulaError = 'syntax_error' | 'unknown_identifier' | 'input_not_numeric'
  | 'division_by_zero' | 'negative_sqrt' | 'non_finite_result' | 'value_out_of_range';
type Node =
  | { kind: 'number'; value: number }
  | { kind: 'id'; id: string }
  | { kind: 'negate'; child: Node }
  | { kind: 'binary'; op: string; left: Node; right: Node }
  | { kind: 'call'; name: string; child: Node; digits: number };
type Failure = { ok: false; error: FormulaError };
export type ParsedFormula = { ok: true; ast: Node; usedIds: string[]; constants: number[] } | Failure;

/** 単独の報告数値だけを受け付ける。% は値を変換せず、式側で /100 する。 */
export function parseSingleNumber(text: string): { value: number; decimals: number } | null {
  let normalized = normalizeText(text).replace(/−/g, '-').replace(/[·・]/g, '.');
  if (normalized.includes(',')) {
    const numericPart = normalized.replace(/^[+-]/, '').replace(/%$/, '');
    if (!/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(numericPart)) return null;
    normalized = normalized.replace(/,/g, '');
  }
  const match = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))%?$/.exec(normalized);
  if (match === null) return null;
  const numberText = match[1] as string;
  const value = Number(numberText);
  if (!Number.isFinite(value)) return null;
  const dot = numberText.indexOf('.');
  return { value, decimals: dot < 0 ? 0 : numberText.length - dot - 1 };
}

/** 再帰下降で構文木を作る。関数の実行や入力の代入は行わない。 */
export function parseFormula(formula: string): ParsedFormula {
  if (formula.length > 500) return { ok: false, error: 'syntax_error' };
  const text = formula.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  let pos = 0;
  const ids = new Set<string>();
  const constants: number[] = [];
  const fail = (error: FormulaError): never => { throw error; };
  const space = (): void => { while (/\s/.test(text.charAt(pos)) && pos < text.length) pos++; };
  const take = (char: string): boolean => {
    space();
    if (text.charAt(pos) !== char) return false;
    pos++;
    return true;
  };
  const primary = (): Node => {
    if (take('-')) return { kind: 'negate', child: primary() };
    if (take('(')) {
      const node = expression();
      if (!take(')')) fail('syntax_error');
      return node;
    }
    space();
    const number = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(text.slice(pos));
    if (number !== null) {
      pos += number[0].length;
      const value = Number(number[0]);
      constants.push(value);
      return { kind: 'number', value };
    }
    const identifier = /^[A-Za-z_][A-Za-z_0-9]*/.exec(text.slice(pos));
    if (identifier === null) return fail('syntax_error');
    const name = identifier[0];
    pos += name.length;
    if (name === 'sqrt' || name === 'round') {
      if (!take('(')) fail('syntax_error');
      const child = expression();
      let digits = 0;
      if (take(',')) {
        if (name !== 'round') fail('syntax_error');
        space();
        const precision = /^(?:10|[0-9])(?![\d.])/.exec(text.slice(pos));
        if (precision === null) return fail('syntax_error');
        digits = Number(precision[0]);
        constants.push(digits);
        pos += precision[0].length;
      }
      if (!take(')')) fail('syntax_error');
      return { kind: 'call', name, child, digits };
    }
    if (!/^v(?:[1-9]|1[0-9]|20)$/.test(name)) return fail('unknown_identifier');
    ids.add(name);
    return { kind: 'id', id: name };
  };
  const product = (): Node => {
    let node = primary();
    for (;;) {
      const op = take('*') ? '*' : take('/') ? '/' : null;
      if (op === null) return node;
      node = { kind: 'binary', op, left: node, right: primary() };
    }
  };
  const expression = (): Node => {
    let node = product();
    for (;;) {
      const op = take('+') ? '+' : take('-') ? '-' : null;
      if (op === null) return node;
      node = { kind: 'binary', op, left: node, right: product() };
    }
  };
  try {
    const ast = expression();
    space();
    if (pos !== text.length) fail('syntax_error');
    return { ok: true, ast, usedIds: [...ids], constants };
  } catch (error) {
    return { ok: false, error: error as FormulaError };
  }
}

function checked(value: number): number {
  if (!Number.isFinite(value)) throw 'non_finite_result';
  if (Math.abs(value) > 1e15) throw 'value_out_of_range';
  return value;
}

export function evaluateDerivation(
  formula: string, inputs: readonly { id: string; value: string }[],
): { ok: true; result: number; usedIds: string[]; unusedIds: string[]; constants: number[] } | Failure {
  const parsed = parseFormula(formula);
  if (!parsed.ok) return parsed;
  const values = new Map<string, number>();
  const evaluate = (node: Node): number => {
    let result: number;
    switch (node.kind) {
      case 'number': return checked(node.value);
      case 'id':
        if (!values.has(node.id)) throw 'unknown_identifier';
        return values.get(node.id) as number;
      case 'negate': return -evaluate(node.child);
      case 'call': {
        const value = evaluate(node.child);
        if (node.name === 'sqrt') {
          if (value < 0) throw 'negative_sqrt';
          result = Math.sqrt(value);
        } else {
          const [mantissa, exponent = '0'] = String(Math.abs(Number(value.toPrecision(12)))).split('e');
          const shifted = Number(`${mantissa}e${Number(exponent) + node.digits}`);
          // 丸めは正負とも半端がちょうど半分ならゼロから遠ざける。
          result = Math.sign(value) * Math.round(shifted) / 10 ** node.digits;
        }
        break;
      }
      case 'binary': {
        const left = evaluate(node.left);
        const right = evaluate(node.right);
        if (node.op === '/' && right === 0) throw 'division_by_zero';
        switch (node.op) {
          case '+': result = left + right; break;
          case '-': result = left - right; break;
          case '*': result = left * right; break;
          default: result = left / right;
        }
        break;
      }
    }
    return checked(result);
  };
  try {
    for (const input of inputs) {
      const number = parseSingleNumber(input.value);
      if (number === null) return { ok: false, error: 'input_not_numeric' };
      values.set(input.id, checked(number.value));
    }
    const result = evaluate(parsed.ast);
    return {
      ok: true, result, usedIds: parsed.usedIds,
      unusedIds: inputs.filter((input) => !parsed.usedIds.includes(input.id)).map((input) => input.id),
      constants: parsed.constants,
    };
  } catch (error) {
    return { ok: false, error: error as FormulaError };
  }
}

export function compareDerivedValue(result: number, valueText: string, dataType: FieldDataType): 'match' | 'mismatch' | 'not_numeric' {
  const value = parseSingleNumber(valueText);
  if (value === null) return 'not_numeric';
  if (!Number.isFinite(result) || Math.abs(result) > 1e15) return 'mismatch';
  if (dataType === 'integer') {
    return Math.abs(result - Math.round(result)) <= 1e-9 && Math.round(result) === value.value ? 'match' : 'mismatch';
  }
  // 演算誤差を除いた自然な小数桁を探し、丸めの粗さを指数で比較する。
  const naturalDecimals = Math.min(11, ...Array.from({ length: 11 }, (_, digits) => digits)
    .filter((digits) => Math.abs(result - Math.round(result * 10 ** digits) / 10 ** digits)
      <= 1e-9 * Math.max(1, Math.abs(result))));
  let maxResolutionExponent = -naturalDecimals;
  const magnitude = Math.max(Math.abs(result), Math.abs(value.value));
  if (magnitude !== 0) {
    const exponent = Math.floor(Math.log10(magnitude));
    maxResolutionExponent = Math.max(
      Math.min(1 - naturalDecimals, exponent - 1), exponent - 2, -naturalDecimals,
    );
  }
  return -value.decimals <= maxResolutionExponent
    && Math.abs(result - value.value) <= 0.5 * 10 ** -value.decimals + 1e-9 ? 'match' : 'mismatch';
}
