import { Lin, Model, not, sum } from './cpmodel.ts';
import type { Var, LinLike } from './cpmodel.ts';

// 문 3칸과 현관 외벽 4칸은 설계값(실측 근거 없음).
export const L = 3;
export type Owner = number | string; // 실 번호(≥ 0), 보조 방(−1 − k), 외벽 'N'|'E'|'S'|'W'

export interface ModelFlags {
  aspectSoft: boolean;
  aspw: number;
  shw: number;
  areaK: number;
  entExt: boolean;
  entCap: number;
  capw: number;
  shortHard: boolean;
}
// 아래 벌점 계수와 면적 편차 배수는 설계값(실측 근거 없음).
// 목적을 정수로 비교하기 위해 종횡비와 면적의 단위를 맞춘다.
export const SITE_FLAGS: ModelFlags = { aspectSoft: true, aspw: 20, shw: 30, areaK: 5, entExt: true, entCap: 20, capw: 50, shortHard: false };

export interface ModelInput {
  types: string[];
  edges: number[][]; // 1단계 문 그래프(실 번호 쌍)
  nx: number;
  ny: number;
  lo: number[];
  tgt: number[];
  relDir: number;
  dbg: string[];
  aspect: Record<string, number> | null;
  short: Record<string, number> | null;
  // 직전 상태
  nodes: number[];
  hEdges: number[][];
  nbrs: Map<number, number[]>;
  owner: Owner[];
  ext: Record<string, number>;
  notch: number[][];
  cw: Map<number, number[]>;
  areaP95: Record<string, number>;
  flags: ModelFlags;
}

export interface BuiltModel {
  model: Model;
  parts: number[];
  rect: Map<number, Var[]>;
  aspPen: Var[];
  shortPen: Var[];
  soft: Var[];
  assum: [Var, string][];
}

const isRoom = (o: Owner): o is number => typeof o === 'number' && o >= 0;
const pyRound = (x: number) => {
  const f = Math.floor(x), d = x - f;
  return d > 0.5 || (d === 0.5 && f % 2 !== 0) ? f + 1 : f;
};
const key = (a: number, b: number) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function buildModel(I: ModelInput): BuiltModel {
  const { types, nx, ny, owner, flags: F } = I;
  const dbg = new Set(I.dbg);
  const quad = new Set(['N', 'E', 'S', 'W'].map((s) => I.ext[s]));
  const R = types.length;
  const real = new Set(I.edges.map(([a, b]) => key(a, b)));
  const m = new Model();
  const parts = I.nodes.filter((v) => !quad.has(v));
  const Rect = new Map<number, Var[]>();
  for (const v of parts) {
    const o = owner[v];
    if (typeof o === 'number' && o < 0) {
      const r = I.notch[-1 - o];
      Rect.set(v, [r[0], r[1], r[2], r[3]].map((c) => m.newConstant(c)));
      continue;
    }
    const x0 = m.newIntVar(0, nx, `x0_${v}`), y0 = m.newIntVar(0, ny, `y0_${v}`);
    const x1 = m.newIntVar(0, nx, `x1_${v}`), y1 = m.newIntVar(0, ny, `y1_${v}`);
    m.ge(x1, Lin.of(x0).plus(1));
    m.ge(y1, Lin.of(y0).plus(1));
    Rect.set(v, [x0, y0, x1, y1]);
  }
  const ivx: number[] = [], ivy: number[] = [], areas = new Map<number, Var>();
  const aspPen: Var[] = [], shortPen: Var[] = [];
  for (const v of parts) {
    const [x0, y0, x1, y1] = Rect.get(v)!;
    const w = m.newIntVar(1, nx, `w${v}`), h = m.newIntVar(1, ny, `h${v}`);
    m.eq(w, Lin.of(x1).minus(x0));
    m.eq(h, Lin.of(y1).minus(y0));
    const ov_ = owner[v];
    if (I.aspect && isRoom(ov_) && ov_ === v && I.aspect[types[v]]) {
      const q = pyRound(I.aspect[types[v]] * 100);
      if (F.aspectSoft) {
        const ov = m.newIntVar(0, 100 * Math.max(nx, ny), `asp${v}`);
        m.ge(ov, Lin.of(w).times(100).minus(Lin.of(h).times(q)));
        m.ge(ov, Lin.of(h).times(100).minus(Lin.of(w).times(q)));
        aspPen.push(ov);
      } else {
        m.le(Lin.of(w).times(100), Lin.of(h).times(q));
        m.le(Lin.of(h).times(100), Lin.of(w).times(q));
      }
    }
    if (F.shortHard && I.short && isRoom(ov_) && ov_ === v && I.short[types[v]]) {
      const nd = Math.ceil(I.short[types[v]] / 0.3 - 1e-9);
      m.ge(w, nd);
      m.ge(h, nd);
    }
    if (I.short && isRoom(ov_) && I.short[types[ov_]]) {
      const need = Math.ceil(I.short[types[ov_]] / 0.3 - 1e-9);
      const sv = m.newIntVar(0, need, `sh${v}`);
      m.ge(sv, Lin.of(need).minus(w));
      m.ge(sv, Lin.of(need).minus(h));
      shortPen.push(sv);
    }
    ivx.push(m.interval(x0, w, x1, `ix${v}`));
    ivy.push(m.interval(y0, h, y1, `iy${v}`));
    const a = m.newIntVar(1, nx * ny, `a${v}`);
    m.mulEq(a, [w, h]);
    areas.set(v, a);
  }
  if (!dbg.has('nocov')) {
    m.noOverlap2D(ivx, ivy);
    m.eq(sum(areas.values()), nx * ny);
  }
  for (const v of parts) {
    const [x0, y0, x1, y1] = Rect.get(v)!;
    const nbq = I.nbrs.get(v)!.filter((u) => quad.has(u)).map((u) => owner[u] as string);
    const ov_ = owner[v];
    if (F.entExt && isRoom(ov_) && types[ov_] === '현관')
      for (const s of nbq) m.ge(s === 'N' || s === 'S' ? Lin.of(x1).minus(x0) : Lin.of(y1).minus(y0), 4);
    for (const s of dbg.has('noext') ? [] : nbq) {
      if (s === 'N') m.eq(y0, 0);
      if (s === 'S') m.eq(y1, ny);
      if (s === 'W') m.eq(x0, 0);
      if (s === 'E') m.eq(x1, nx);
    }
  }
  // 정칙 변 라벨링
  const lab = new Map<string, Var>();
  const lk = (u: number, v: number) => `${u}>${v}`;
  for (const [u, v] of I.hEdges) {
    if (quad.has(u) || quad.has(v)) continue;
    const x = m.newIntVar(0, 3, `l${u}_${v}`);
    lab.set(lk(u, v), x);
    const y = m.newIntVar(0, 3, `l${v}_${u}`);
    lab.set(lk(v, u), y);
    m.allowed([x, y], [[0, 2], [1, 3], [2, 0], [3, 1]]);
  }
  const SIDE: Record<string, number> = { S: 0, W: 1, N: 2, E: 3 };
  for (const u of parts) for (const v of I.nbrs.get(u)!) if (quad.has(v)) lab.set(lk(u, v), m.newConstant(SIDE[owner[v] as string]));
  for (const u of parts) {
    let order = I.cw.get(u)!.slice();
    if (I.relDir < 0) order = order.reverse();
    if (dbg.has('norel')) continue;
    const seqv = order.map((v) => lab.get(lk(u, v))!);
    const incs: Var[] = [];
    const tuples = [...[0, 1, 2, 3].map((i) => [i, i, 0]), ...[0, 1, 2, 3].map((i) => [i, (i + 1) % 4, 1])];
    for (let k = 0; k < seqv.length; k++) {
      const a = seqv[k], b = seqv[(k + 1) % seqv.length];
      const inc = m.newBoolVar('');
      incs.push(inc);
      m.allowed([a, b, inc], tuples);
    }
    m.eq(sum(incs), 4);
  }
  // 라벨대로 벽 좌표 + 맞닿음 길이
  const contact: [number, number, Var][] = [];
  const M = Math.max(nx, ny);
  for (const [u, v] of I.hEdges) {
    if (quad.has(u) || quad.has(v) || u > v) continue;
    const [ux0, uy0, ux1, uy1] = Rect.get(u)!, [vx0, vy0, vx1, vy1] = Rect.get(v)!;
    const bs = [0, 1, 2, 3].map(() => m.newBoolVar(''));
    for (let k = 0; k < 4; k++) m.eq(lab.get(lk(u, v))!, k, bs[k].i);
    m.exactlyOne(bs.map((b) => b.i));
    if (!dbg.has('nolab')) {
      m.eq(vy0, uy1, bs[0].i);
      m.eq(vx1, ux0, bs[1].i);
      m.eq(vy1, uy0, bs[2].i);
      m.eq(vx0, ux1, bs[3].i);
    }
    const lo_x = m.newIntVar(0, nx), hi_x = m.newIntVar(0, nx);
    m.maxEq(lo_x, [ux0, vx0]);
    m.minEq(hi_x, [ux1, vx1]);
    const lo_y = m.newIntVar(0, ny), hi_y = m.newIntVar(0, ny);
    m.maxEq(lo_y, [uy0, vy0]);
    m.minEq(hi_y, [uy1, vy1]);
    const ov = m.newIntVar(-M, M), vert = m.newBoolVar('');
    m.boolOr([bs[0].i, bs[2].i], vert.i);
    m.boolOr([bs[1].i, bs[3].i], not(vert));
    m.eq(ov, Lin.of(hi_x).minus(lo_x), vert.i);
    m.eq(ov, Lin.of(hi_y).minus(lo_y), not(vert));
    const c = m.newIntVar(0, M);
    m.maxEq(c, [ov, 0]);
    contact.push([u, v, c]);
    const ou = owner[u], ovn = owner[v];
    if (isRoom(ou) && isRoom(ovn) && ou === ovn) m.ge(c, 1);
  }
  // 일반 맞닿음(쌍대에서 이웃 아닌 조각 쌍)
  const roomparts = parts.filter((v) => isRoom(owner[v]));
  const hasEdge = new Set(I.hEdges.map(([a, b]) => key(a, b)));
  const gen: [number, number, Var][] = [];
  const sideContact = (p: number, q: number): Var => {
    const [px0, py0, px1, py1] = Rect.get(p)!, [qx0, qy0, qx1, qy1] = Rect.get(q)!;
    const lo_x = m.newIntVar(0, M), hi_x = m.newIntVar(0, M), lo_y = m.newIntVar(0, M), hi_y = m.newIntVar(0, M);
    m.maxEq(lo_x, [px0, qx0]);
    m.minEq(hi_x, [px1, qx1]);
    m.maxEq(lo_y, [py0, qy0]);
    m.minEq(hi_y, [py1, qy1]);
    const cx = m.newIntVar(0, M), cy = m.newIntVar(0, M);
    m.maxEq(cx, [Lin.of(hi_x).minus(lo_x), 0]);
    m.maxEq(cy, [Lin.of(hi_y).minus(lo_y), 0]);
    const tv = m.newBoolVar(''), th = m.newBoolVar('');
    const e = [0, 1, 2, 3].map(() => m.newBoolVar(''));
    const pairs: [Var, Var][] = [[px1, qx0], [qx1, px0], [py1, qy0], [qy1, py0]];
    pairs.forEach(([a_, b_], k) => {
      m.eq(a_, b_, e[k].i);
      m.ne(a_, b_, not(e[k]));
    });
    m.maxEq(th, [e[0], e[1]]);
    m.maxEq(tv, [e[2], e[3]]);
    const ch = m.newIntVar(0, M), cv = m.newIntVar(0, M);
    m.mulEq(ch, [cy, th]);
    m.mulEq(cv, [cx, tv]);
    const c = m.newIntVar(0, 2 * M);
    m.eq(c, Lin.of(ch).plus(cv));
    return c;
  };
  if (dbg.has('gen'))
    for (let i = 0; i < roomparts.length; i++)
      for (let j = i + 1; j < roomparts.length; j++) {
        const p = roomparts[i], q = roomparts[j];
        if (owner[p] === owner[q]) continue;
        if (!dbg.has('nolab') && hasEdge.has(key(p, q))) continue;
        gen.push([p, q, sideContact(p, q)]);
      }
  // 실 단위 맞닿음: 간선 ≥ L(가정 리터럴), 비간선 조건은 nonon이라 없음
  const pair = new Map<string, Var[]>();
  const addPair = (a: number, b: number, c: Var) => {
    const k = key(a, b);
    if (!pair.has(k)) pair.set(k, []);
    pair.get(k)!.push(c);
  };
  for (const [p, q, c] of gen) if (owner[p] !== owner[q]) addPair(owner[p] as number, owner[q] as number, c);
  if (!dbg.has('nolab'))
    for (const [u, v, c] of contact) {
      const a = owner[u], b = owner[v];
      if (isRoom(a) && isRoom(b) && a !== b) addPair(a, b, c);
    }
  const assum: [Var, string][] = [];
  const soft: Var[] = [];
  for (let a = 0; a < R; a++)
    for (let b = a + 1; b < R; b++) {
      const k = key(a, b), cs = pair.get(k);
      const tot: LinLike = cs && cs.length ? sum(cs) : 0;
      if (real.has(k)) {
        if (!cs || !cs.length) throw new Error(`간선 ${a}-${b}이 쌍대에 없음`);
        if (!dbg.has('noedge')) {
          const lit = m.newBoolVar(`E${a}-${b}`);
          m.ge(tot, L, lit.i);
          assum.push([lit, `간선 ${types[a]}${a}-${types[b]}${b}`]);
        }
      } else if (cs && cs.length && dbg.has('softnon')) {
        const vv = m.newIntVar(0, 4 * M);
        m.ge(vv, Lin.of(tot).minus(L - 1));
        soft.push(vv);
      } else if (cs && cs.length && !dbg.has('nonon')) {
        const lit = m.newBoolVar(`N${a}-${b}`);
        m.le(tot, L - 1, lit.i);
        assum.push([lit, `비간선 ${types[a]}${a}-${types[b]}${b}`]);
      }
    }
  // 실 면적
  const dev: LinLike[] = [];
  for (let r = 0; r < R; r++) {
    const A = sum(parts.filter((v) => owner[v] === r).map((v) => areas.get(v)!));
    if (!dbg.has('nolo')) m.ge(A, I.lo[r]);
    const d = m.newIntVar(0, nx * ny);
    m.absEq(d, A.minus(I.tgt[r]));
    dev.push(d);
    const p95 = I.areaP95[types[r]];
    if (F.capw && p95) {
      const ov2 = m.newIntVar(0, nx * ny, `capov${r}`);
      m.ge(ov2, A.minus(Math.ceil(p95 / 0.09)));
      dev.push(Lin.of(ov2).times(F.capw));
    }
    if (F.entCap && types[r] === '현관') {
      const ov = m.newIntVar(0, nx * ny, 'entov');
      m.ge(ov, A.minus(Math.ceil(p95 / 0.09)));
      dev.push(Lin.of(ov).times(F.entCap));
    }
    if (F.areaK > 1) {
      const u = m.newIntVar(0, nx * ny, `ua${r}`);
      m.ge(u, types[r] === '거실' || types[r] === '기타' ? A.minus(I.tgt[r]) : Lin.of(I.tgt[r]).minus(A));
      dev.push(Lin.of(u).times(F.areaK - 1));
    }
  }
  const base = sum(soft).times(1000).plus(sum(dev));
  m.minimize(aspPen.length || shortPen.length ? base.times(100).plus(sum(aspPen).times(F.aspw)).plus(sum(shortPen).times(F.shw * 100)) : base);
  m.assumptions = assum.map(([l]) => l.i);
  return { model: m, parts, rect: Rect, aspPen, shortPen, soft, assum };
}
