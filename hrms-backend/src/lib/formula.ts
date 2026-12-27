/**
 * FR-CFG-003: restricted expression language for company salary components.
 *
 * Grammar (nothing else is accepted, nothing is ever passed to eval):
 *   expr   := term (('+' | '-') term)*
 *   term   := factor (('*' | '/') factor)*
 *   factor := number | NAME | fn '(' expr (',' expr)* ')' | '(' expr ')' | '-' factor
 *   fn     := min | max | round          round(x) to rupee/unit, round(x, step) to a multiple of step
 *   NAME   := [A-Z][A-Z0-9_]*            another component's code, or a variable (CTC, CTC_M)
 * Statutory logic never uses this; it lives in jurisdiction packs (review R3).
 */
type Node =
  | { t: 'num'; v: number }
  | { t: 'ref'; name: string }
  | { t: 'neg'; a: Node }
  | { t: 'bin'; op: '+' | '-' | '*' | '/'; a: Node; b: Node }
  | { t: 'fn'; name: 'min' | 'max' | 'round'; args: Node[] };

export class FormulaError extends Error {}

const MAX_LEN = 200;
const FNS = new Set(['min', 'max', 'round']);

function tokens(src: string): string[] {
  if (src.length > MAX_LEN) throw new FormulaError(`Formula longer than ${MAX_LEN} characters`);
  const out: string[] = [];
  const re = /\s*(\d+(?:\.\d+)?|[A-Za-z_][A-Za-z0-9_]*|[-+*/(),])/y;
  let i = 0;
  while (i < src.length) {
    if (/^\s+$/.test(src.slice(i))) break;
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) throw new FormulaError(`Unexpected character "${src.slice(i).trim()[0]}"`);
    out.push(m[1]);
    i = re.lastIndex;
  }
  return out;
}

export function parseFormula(src: string): Node {
  const tk = tokens(src);
  let p = 0;
  const peek = () => tk[p];
  const take = (want?: string) => {
    const v = tk[p++];
    if (v === undefined) throw new FormulaError('Formula ends too early');
    if (want && v !== want) throw new FormulaError(`Expected "${want}" but found "${v}"`);
    return v;
  };
  let depth = 0;
  const expr = (): Node => {
    if (++depth > 30) throw new FormulaError('Formula nested too deeply');
    let n = term();
    while (peek() === '+' || peek() === '-') n = { t: 'bin', op: take() as '+' | '-', a: n, b: term() };
    depth--;
    return n;
  };
  const term = (): Node => {
    let n = factor();
    while (peek() === '*' || peek() === '/') n = { t: 'bin', op: take() as '*' | '/', a: n, b: factor() };
    return n;
  };
  const factor = (): Node => {
    const v = take();
    if (v === '-') return { t: 'neg', a: factor() };
    if (v === '(') { const n = expr(); take(')'); return n; }
    if (/^\d/.test(v)) return { t: 'num', v: Number(v) };
    if (/^[A-Za-z_]/.test(v)) {
      const lower = v.toLowerCase();
      if (peek() === '(') {
        if (!FNS.has(lower)) throw new FormulaError(`Unknown function "${v}"`);
        take('(');
        const args = [expr()];
        while (peek() === ',') { take(','); args.push(expr()); }
        take(')');
        if (lower === 'round' && args.length > 2) throw new FormulaError('round takes one or two values');
        return { t: 'fn', name: lower as 'min' | 'max' | 'round', args };
      }
      if (FNS.has(lower)) throw new FormulaError(`"${v}" needs brackets`);
      return { t: 'ref', name: v.toUpperCase() };
    }
    throw new FormulaError(`Unexpected "${v}"`);
  };
  const n = expr();
  if (p < tk.length) throw new FormulaError(`Unexpected "${tk[p]}"`);
  return n;
}

/** Names a formula reads (component codes or variables). */
export function formulaRefs(src: string): string[] {
  const out = new Set<string>();
  const walk = (n: Node): void => {
    if (n.t === 'ref') out.add(n.name);
    else if (n.t === 'neg') walk(n.a);
    else if (n.t === 'bin') { walk(n.a); walk(n.b); }
    else if (n.t === 'fn') n.args.forEach(walk);
  };
  walk(parseFormula(src));
  return [...out];
}

export function evaluateFormula(src: string, vars: Record<string, number>): number {
  const ev = (n: Node): number => {
    switch (n.t) {
      case 'num': return n.v;
      case 'ref': {
        if (!Object.hasOwn(vars, n.name)) throw new FormulaError(`Unknown name "${n.name}"`);
        return vars[n.name];
      }
      case 'neg': return -ev(n.a);
      case 'bin': {
        const a = ev(n.a), b = ev(n.b);
        if (n.op === '/' && b === 0) throw new FormulaError('Division by zero');
        return n.op === '+' ? a + b : n.op === '-' ? a - b : n.op === '*' ? a * b : a / b;
      }
      case 'fn': {
        const v = n.args.map(ev);
        if (n.name === 'min') return Math.min(...v);
        if (n.name === 'max') return Math.max(...v);
        const step = v[1] ?? 1;
        if (step <= 0) throw new FormulaError('round step must be positive');
        return Math.round(v[0] / step) * step;
      }
    }
  };
  const r = ev(parseFormula(src));
  if (!Number.isFinite(r)) throw new FormulaError('Formula did not give a number');
  return r;
}
