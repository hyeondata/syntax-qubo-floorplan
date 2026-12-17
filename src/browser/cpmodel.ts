// 목적: 같은 순서로 같은 호출을 하면 파이썬과 같은 proto가 나오게(변수 번호·제약 순서·선형식 정리 규칙). cp-sat-wasm(solveProto)에 그대로 넣는다.
// 선형식 정리: 같은 변수의 계수를 합치고 0은 빼고 변수 번호 순으로 정렬, 상수는 범위(domain) 쪽으로 옮김(파이썬 출력에서 확인).
import type { CpModelProto, ConstraintProto, LinearExpressionProto } from 'cp-sat-wasm';

export const INT64_MIN = -9223372036854775808n;
export const INT64_MAX = 9223372036854775807n;

/** 선형식: 변수 번호 → 계수, 상수. */
export class Lin {
  t = new Map<number, number>();
  c = 0;
  static of(x: LinLike): Lin {
    if (x instanceof Lin) return x;
    const l = new Lin();
    if (typeof x === 'number') l.c = x;
    else l.t.set(x.i, 1);
    return l;
  }
  plus(x: LinLike, k = 1): Lin {
    const o = Lin.of(x), r = new Lin();
    for (const [v, a] of this.t) r.t.set(v, a);
    for (const [v, a] of o.t) r.t.set(v, (r.t.get(v) ?? 0) + k * a);
    r.c = this.c + k * o.c;
    return r;
  }
  minus(x: LinLike): Lin {
    return this.plus(x, -1);
  }
  times(k: number): Lin {
    const r = new Lin();
    for (const [v, a] of this.t) r.t.set(v, a * k);
    r.c = this.c * k;
    return r;
  }
  /** 0이 아닌 계수만 변수 번호 순으로. */
  terms(): [number, number][] {
    return [...this.t.entries()].filter(([, a]) => a !== 0).sort((a, b) => a[0] - b[0]);
  }
}

export interface Var {
  i: number;
}
export type LinLike = Lin | Var | number;
/** 불 리터럴: 변수 번호(≥ 0) 또는 부정(−i−1). */
export type Lit = number;

export const sum = (xs: Iterable<LinLike>): Lin => {
  let r = new Lin();
  for (const x of xs) r = r.plus(x);
  return r;
};
export const not = (v: Var): Lit => -v.i - 1;

export class Model {
  vars: { name?: string; domain: (number | bigint)[] }[] = [];
  cons: ConstraintProto[] = [];
  obj: { vars: number[]; coeffs: number[]; offset: number } | null = null;
  assumptions: number[] = [];
  private consts = new Map<number, number>();

  newIntVar(lb: number, ub: number, name = ''): Var {
    this.vars.push(name ? { name, domain: [lb, ub] } : { domain: [lb, ub] });
    return { i: this.vars.length - 1 };
  }
  newBoolVar(name = ''): Var {
    return this.newIntVar(0, 1, name);
  }
  /** 파이썬 NewConstant: 같은 값이면 같은 변수(캐시). */
  newConstant(v: number): Var {
    const k = this.consts.get(v);
    if (k !== undefined) return { i: k };
    this.vars.push({ domain: [v, v] });
    this.consts.set(v, this.vars.length - 1);
    return { i: this.vars.length - 1 };
  }

  private push(c: ConstraintProto, enf?: Lit | Lit[]): number {
    if (enf !== undefined) c.enforcementLiteral = Array.isArray(enf) ? enf : [enf];
    this.cons.push(c);
    return this.cons.length - 1;
  }
  expr(x: LinLike): LinearExpressionProto {
    const l = Lin.of(x), ts = l.terms(), e: LinearExpressionProto = {};
    if (ts.length) {
      e.vars = ts.map((t) => t[0]);
      e.coeffs = ts.map((t) => t[1]);
    }
    if (l.c !== 0) e.offset = l.c;
    return e;
  }
  /** lb ≤ expr ≤ ub(±Infinity = int64 끝). 반환 제약 번호. */
  addLinear(x: LinLike, lb: number, ub: number, enf?: Lit | Lit[]): number {
    const l = Lin.of(x), ts = l.terms();
    const b = (v: number) => (v === -Infinity ? INT64_MIN : v === Infinity ? INT64_MAX : v - l.c);
    return this.push({ linear: { vars: ts.map((t) => t[0]), coeffs: ts.map((t) => t[1]), domain: [b(lb), b(ub)] } }, enf);
  }
  ge(a: LinLike, b: LinLike, enf?: Lit | Lit[]): number {
    return this.addLinear(Lin.of(a).minus(b), 0, Infinity, enf);
  }
  le(a: LinLike, b: LinLike, enf?: Lit | Lit[]): number {
    return this.addLinear(Lin.of(a).minus(b), -Infinity, 0, enf);
  }
  eq(a: LinLike, b: LinLike, enf?: Lit | Lit[]): number {
    return this.addLinear(Lin.of(a).minus(b), 0, 0, enf);
  }
  ne(a: LinLike, b: LinLike, enf?: Lit | Lit[]): number {
    const l = Lin.of(a).minus(b), ts = l.terms(), k = -l.c;
    return this.push({ linear: { vars: ts.map((t) => t[0]), coeffs: ts.map((t) => t[1]), domain: [INT64_MIN, k - 1, k + 1, INT64_MAX] } }, enf);
  }
  allowed(xs: LinLike[], tuples: number[][]): number {
    return this.push({ table: { values: tuples.flat(), exprs: xs.map((x) => this.expr(x)) } });
  }
  exactlyOne(lits: Lit[]): number {
    return this.push({ exactlyOne: { literals: lits } });
  }
  boolOr(lits: Lit[], enf?: Lit | Lit[]): number {
    return this.push({ boolOr: { literals: lits } }, enf);
  }
  boolAnd(lits: Lit[], enf?: Lit | Lit[]): number {
    return this.push({ boolAnd: { literals: lits } }, enf);
  }
  maxEq(target: LinLike, xs: LinLike[]): number {
    return this.push({ linMax: { target: this.expr(target), exprs: xs.map((x) => this.expr(x)) } });
  }
  minEq(target: LinLike, xs: LinLike[]): number {
    return this.push({ linMax: { target: this.expr(Lin.of(target).times(-1)), exprs: xs.map((x) => this.expr(Lin.of(x).times(-1))) } });
  }
  absEq(target: LinLike, x: LinLike): number {
    return this.push({ linMax: { target: this.expr(target), exprs: [this.expr(x), this.expr(Lin.of(x).times(-1))] } });
  }
  mulEq(target: LinLike, xs: LinLike[]): number {
    return this.push({ intProd: { target: this.expr(target), exprs: xs.map((x) => this.expr(x)) } });
  }
  interval(start: LinLike, size: LinLike, end: LinLike, name = ''): number {
    const c: ConstraintProto = { interval: { start: this.expr(start), end: this.expr(end), size: this.expr(size) } };
    if (name) c.name = name;
    return this.push(c);
  }
  noOverlap2D(xs: number[], ys: number[]): number {
    return this.push({ noOverlap2d: { xIntervals: xs, yIntervals: ys } });
  }
  minimize(x: LinLike): void {
    const l = Lin.of(x), ts = l.terms();
    this.obj = { vars: ts.map((t) => t[0]), coeffs: ts.map((t) => t[1]), offset: l.c };
  }
  proto(): CpModelProto {
    const p: CpModelProto = { variables: this.vars, constraints: this.cons };
    if (this.obj) p.objective = { vars: this.obj.vars, coeffs: this.obj.coeffs, scalingFactor: 1, ...(this.obj.offset ? { offset: this.obj.offset } : {}) };
    if (this.assumptions.length) p.assumptions = this.assumptions;
    return p;
  }
}
