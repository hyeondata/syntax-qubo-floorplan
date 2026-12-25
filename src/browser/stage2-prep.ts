import { Graph, checkPlanarity, facesOf } from './planar.ts';
import type { PlanarEmbedding } from './planar.ts';
import { PyRandom } from './pyrandom.ts';
import { pySetOrder } from './pyset.ts';
import type { Owner } from './stage2-model.ts';

import { EXT_P } from './base-bounds.ts';
// 바깥 면 점수의 기본값 0.3과 중복 감점 0.01, 회전 점수 2·1, 보조 방의 크기 단계는 설계값(실측 근거 없음).
const HAB = new Set(['거실', '침실', '안방', '주방']);
export class Stage2Error extends Error {}

const planar = (G: Graph): PlanarEmbedding => {
  const [ok, emb] = checkPlanarity(G);
  if (!ok || !emb) throw new Error('평면이 아님(assert ok)');
  return emb;
};
const isRoom = (o: Owner): o is number => typeof o === 'number' && o >= 0;
const pyMod = (a: number, n: number) => ((a % n) + n) % n;
const at = <T>(a: T[], i: number): T => a[pyMod(i, a.length)];
function* combos<T>(xs: T[], k: number): Generator<T[]> {
  const n = xs.length, idx = Array.from({ length: k }, (_, i) => i);
  if (k > n) return;
  for (;;) {
    yield idx.map((i) => xs[i]);
    let i = k - 1;
    while (i >= 0 && idx[i] === i + n - k) i--;
    if (i < 0) return;
    idx[i]++;
    for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1;
  }
}

/** 폭 0.9 m 미만으로 튀어나온 외곽 칸을 뺀 핵심 외곽(k×k 정사각형이 들어가는 칸). */
export function opening(nx: number, ny: number, cells: number[], k = 3): number[] {
  const core = new Array(nx * ny).fill(0);
  for (let j = 0; j <= ny - k; j++)
    for (let i = 0; i <= nx - k; i++) {
      let all = true;
      for (let a = 0; a < k && all; a++) for (let b = 0; b < k; b++) if (!cells[(j + b) * nx + i + a]) { all = false; break; }
      if (all) for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) core[(j + b) * nx + i + a] = 1;
    }
  return core;
}

export function notchRects(nx: number, ny: number, cells: number[], minArea = 4): number[][] {
  const out: [number, number][] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (!cells[j * nx + i]) out.push([i, j]);
  const S = new Set(out.map(([i, j]) => j * nx + i));
  const seen = new Set<number>();
  const rects: number[][] = [];
  for (const [ci, cj] of out) {
    if (seen.has(cj * nx + ci)) continue;
    const comp: [number, number][] = [], st: [number, number][] = [[ci, cj]];
    seen.add(cj * nx + ci);
    while (st.length) {
      const [i, j] = st.pop()!;
      comp.push([i, j]);
      for (const [x, y] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
        if (x < 0 || y < 0 || x >= nx || y >= ny) continue; // 격자 밖 좌표는 S에 없음(파이썬과 같음)
        const q = y * nx + x;
        if (S.has(q) && !seen.has(q)) { seen.add(q); st.push([x, y]); }
      }
    }
    const cs = new Set(comp.map(([i, j]) => j * nx + i));
    const xs = [...new Set(comp.map(([i]) => i))].sort((a, b) => a - b), ys = [...new Set(comp.map(([, j]) => j))].sort((a, b) => a - b);
    let best: number[] | null = null, ba = 0;
    for (const x0 of xs) for (const x1 of xs) {
      if (x1 < x0) continue;
      for (const y0 of ys) for (const y1 of ys) {
        if (y1 < y0) continue;
        const A = (x1 - x0 + 1) * (y1 - y0 + 1);
        if (A <= ba) continue;
        if (!(x0 === 0 || y0 === 0 || x1 === nx - 1 || y1 === ny - 1)) continue;
        let all = true;
        for (let i = x0; i <= x1 && all; i++) for (let j = y0; j <= y1; j++) if (!cs.has(j * nx + i)) { all = false; break; }
        if (all) { best = [x0, y0, x1 + 1, y1 + 1]; ba = A; }
      }
    }
    if (best && ba >= minArea) rects.push(best);
  }
  return rects;
}

export function perimeter(nx: number, ny: number): [string, [number, number]][] {
  const P: [string, [number, number]][] = [];
  for (let i = 0; i < nx; i++) P.push(['N', [i, 0]]);
  for (let j = 0; j < ny; j++) P.push(['E', [nx - 1, j]]);
  for (let i = nx - 1; i >= 0; i--) P.push(['S', [i, ny - 1]]);
  for (let j = ny - 1; j >= 0; j--) P.push(['W', [0, j]]);
  return P;
}

export interface BuildOpts {
  outerChoice: number;
  flip: boolean;
  offsetShift: number;
  minNotch: number;
}
export interface Built {
  owner: Owner[];
  H: Graph;
  EXT: Record<string, number>;
  notch: number[][];
  notchIds: number[];
}

export function build(types: string[], edges: number[][], nx: number, ny: number, cells: number[], o: BuildOpts): Built {
  const n = types.length;
  const G = new Graph();
  G.addNodesFrom(Array.from({ length: n }, (_, i) => i));
  G.addEdgesFrom(edges.map(([a, b]) => [a, b] as [number, number]));
  planar(G);
  // HAB_EXT(W2): 바깥 꼭짓점을 거주실·현관에 이은 그래프의 내장에서 그 꼭짓점을 지움
  const need = types.map((t, i) => i).filter((i) => HAB.has(types[i]) || types[i] === '현관');
  const G2 = G.copy();
  G2.addEdgesFrom(need.map((i) => [n, i] as [number, number]));
  const [ok2, emb2] = checkPlanarity(G2);
  if (!ok2 || !emb2) throw new Stage2Error('W1 불만족: 거주실을 한 면에 둘 수 없음');
  emb2.removeNode(n);
  const emb = emb2;
  const F = facesOf(emb);
  const score = (f: number[]) => {
    const s = pySetOrder(f);
    let t = 0;
    for (const v of s) t += EXT_P[types[v]] ?? 0.3;
    return t - 0.01 * (f.length - s.length);
  };
  const sc = F.map(score);
  let Fs = F.map((_, k) => k).sort((a, b) => -sc[a] - -sc[b]);
  const needs = need;
  const f1 = Fs.filter((k) => needs.every((x) => F[k].includes(x)));
  if (f1.length) Fs = f1;
  if (types.includes('현관')) {
    const ent = types.indexOf('현관');
    const f2 = Fs.filter((k) => F[k].includes(ent));
    if (f2.length) Fs = f2;
  }
  if (types.includes('안방')) {
    const ms = types.indexOf('안방');
    Fs = [...Fs.filter((k) => F[k].includes(ms)), ...Fs.filter((k) => !F[k].includes(ms))];
  }
  if (o.outerChoice >= Fs.length) throw new Stage2Error('열거 범위 밖: 바깥 면');
  const oi = Fs[o.outerChoice % Fs.length];
  const C = [...F[oi]];
  const owner: Owner[] = Array.from({ length: n }, (_, i) => i);
  const seenC = new Set<number>();
  const Cp: number[] = [];
  const splitLinks: [number, number][] = [];
  for (const v of C) {
    if (seenC.has(v)) {
      const p = owner.length;
      owner.push(v);
      splitLinks.push([v, p]);
      Cp.push(p);
    } else {
      seenC.add(v);
      Cp.push(v);
    }
  }
  const N = notchRects(nx, ny, cells, o.minNotch);
  const notchIds: number[] = [];
  N.forEach((_, k) => { notchIds.push(owner.length); owner.push(-1 - k); });
  const P = perimeter(nx, ny);
  const occ: (number | null)[] = P.map(([, [i, j]]) => {
    for (let k = 0; k < N.length; k++) { const r = N[k]; if (r[0] <= i && i < r[2] && r[1] <= j && j < r[3]) return notchIds[k]; }
    return null;
  });
  const m = occ.length;
  let start = 0;
  for (let t = 0; t < m; t++) if (occ[t] !== at(occ, t - 1)) { start = t; break; }
  let runs: [number | null, number[]][] = [];
  for (let t = 0; t < m; t++) {
    const q = (start + t) % m;
    if (runs.length && runs[runs.length - 1][0] === occ[q]) runs[runs.length - 1][1].push(q);
    else runs.push([occ[q], [q]]);
  }
  if (runs.length > 1 && runs[0][0] === runs[runs.length - 1][0]) {
    runs[0][1] = [...runs[runs.length - 1][1], ...runs[0][1]];
    runs.pop();
  }
  const free = runs.filter((r) => r[0] === null);
  let seq = o.flip ? [...Cp].reverse() : [...Cp];
  if (!free.length) throw new Stage2Error('외곽 둘레가 모두 보조 방');
  const totFree = free.reduce((s, r) => s + r[1].length, 0);
  const k_ = seq.length;
  if (k_ < free.length) throw new Stage2Error('바깥 면 실 수 < 빈 구간 수');
  const sizes = free.map((r) => Math.max(1, pyRound((k_ * r[1].length) / totFree)));
  const argmax = () => sizes.indexOf(Math.max(...sizes));
  while (sizes.reduce((a, b) => a + b, 0) > k_) sizes[argmax()] -= 1;
  while (sizes.reduce((a, b) => a + b, 0) < k_) sizes[argmax()] += 1;
  const place = (sq: number[]) => {
    const ea: (number | null)[] = new Array(m).fill(null);
    let t = 0;
    free.forEach((r, fi) => {
      const sz = sizes[fi], group = sq.slice(t, t + sz);
      t += sz;
      const L_ = r[1].length;
      r[1].forEach((q, a) => { ea[q] = group[Math.min(sz - 1, Math.floor((a * sz) / L_))]; });
    });
    return ea;
  };
  // SOUTH_BUILD + ENUM: 거실이 남(S)에 닿는 회전 전부를 남향 점수 순으로
  const nS = P.filter(([s]) => s === 'S').length || 1;
  const southScore = (ea: (number | null)[]) => {
    const on = (tt: string) => { let c = 0; for (let q = 0; q < m; q++) { const e = ea[q]; if (e !== null && isRoom(owner[e]) && types[owner[e] as number] === tt && P[q][0] === 'S') c++; } return c; };
    return 2 * Number(on('거실') > 0) + Number(on('안방') > 0) - (on('화장실') + on('현관') + on('드레스룸')) / nS;
  };
  const rot = (o2: number) => [...seq.slice(o2), ...seq.slice(0, o2)];
  const ss = Array.from({ length: k_ }, (_, o2) => southScore(place(rot(o2))));
  const ranked = Array.from({ length: k_ }, (_, i) => i).sort((a, b) => -ss[a] - -ss[b]);
  const okOff = ranked.filter((o2) => ss[o2] >= 2 - 1e-9);
  if (o.offsetShift >= okOff.length) throw new Stage2Error('열거 범위 밖: 회전');
  const off = at(okOff, o.offsetShift);
  seq = rot(off);
  const elemAt = place(seq);
  for (const r of runs) if (r[0] !== null) for (const q of r[1]) elemAt[q] = r[0];
  const B: number[] = [];
  const sides = new Map<number, string[]>();
  for (let q = 0; q < m; q++) {
    const e = elemAt[q] as number;
    const s = sides.get(e) ?? [];
    if (!s.includes(P[q][0])) s.push(P[q][0]);
    sides.set(e, s);
    if (!B.length || B[B.length - 1] !== e) B.push(e);
  }
  if (B.length > 1 && B[0] === B[B.length - 1]) B.pop();
  if (new Set(B).size !== B.length) throw new Stage2Error('바깥 순환에 같은 원소가 두 번');
  const H = new Graph();
  H.addNodesFrom(Array.from({ length: owner.length }, (_, i) => i));
  for (const [a, b] of edges) H.addEdge(a, b);
  for (const [v, p] of splitLinks) H.addEdge(v, p);
  for (let t = 0; t < Cp.length; t++) { const a = Cp[t], b = Cp[(t + 1) % Cp.length]; if (a !== b) H.addEdge(a, b); }
  for (let t = 0; t < B.length; t++) H.addEdge(B[t], B[(t + 1) % B.length]);
  const EXT: Record<string, number> = {};
  'NESW'.split('').forEach((s, k) => { EXT[s] = owner.length + k; });
  for (const s of 'NESW') { owner.push(s); H.addNode(EXT[s]); }
  for (const e of B) for (const s of sides.get(e)!) H.addEdge(e, EXT[s]);
  for (const [a, b] of [['N', 'E'], ['E', 'S'], ['S', 'W'], ['W', 'N']]) H.addEdge(EXT[a], EXT[b]);
  return { owner, H, EXT, notch: N, notchIds };
}

/** 파이썬 round(x): 0.5는 짝수 쪽으로. */
export function pyRound(x: number): number {
  const f = Math.floor(x), d = x - f;
  return d > 0.5 || (d === 0.5 && f % 2 !== 0) ? f + 1 : f;
}

const pkey = (a: number, b: number) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function hubParts(H: Graph, EXT: Record<string, number>, owner: Owner[], real: Set<string>): void {
  const quad = new Set(['N', 'E', 'S', 'W'].map((s) => EXT[s]));
  const isQuad = (f: number[]) => { const s = new Set(f); return s.size === quad.size && [...s].every((x) => quad.has(x)); };
  for (let it = 0; it < 200; it++) {
    const emb = planar(H);
    const F = facesOf(emb).filter((f) => f.length > 3 && !isQuad(f));
    let done = false;
    for (const f of F) {
      const sf = pySetOrder(f);
      const rooms = sf.filter((v) => isRoom(owner[v]));
      const orooms = new Set(rooms.map((v) => owner[v] as number));
      for (const h of rooms) {
        const oh = owner[h] as number;
        if ([...orooms].every((o2) => o2 === oh || real.has(pkey(oh, o2)))) {
          const p = owner.length;
          owner.push(oh);
          for (const v of sf) H.addEdge(p, v);
          if (checkPlanarity(H)[0]) { done = true; break; }
          H.removeNode(p);
          owner.pop();
        }
      }
      if (done) break;
    }
    if (!done) return;
  }
}

export function triangulate(H: Graph, EXT: Record<string, number>, fixed: Set<number>, seed: number): [number, number][] {
  const added: [number, number][] = [];
  const quad = new Set(['N', 'E', 'S', 'W'].map((s) => EXT[s]));
  const isQuad = (f: number[]) => { const s = new Set(f); return s.size === quad.size && [...s].every((x) => quad.has(x)); };
  for (let it = 0; it < 500; it++) {
    const emb = planar(H);
    const todo = facesOf(emb).filter((f) => f.length > 3 && !isQuad(f));
    if (!todo.length) return added;
    const rr = new PyRandom(seed * 7919 + added.length);
    const f = seed ? todo[rr.randrange(todo.length)] : todo[0];
    const k = f.length;
    const order = Array.from({ length: k }, (_, i) => i);
    if (seed) rr.shuffle(order);
    let done = false;
    for (const i of order) {
      const a = at(f, i - 1), c = f[(i + 1) % k];
      const both = (quad.has(a) || fixed.has(a)) && (quad.has(c) || fixed.has(c));
      if (a !== c && !H.hasEdge(a, c) && !both) {
        H.addEdge(a, c);
        if (checkPlanarity(H)[0]) { added.push([a, c]); done = true; break; }
        H.removeEdge(a, c);
      }
    }
    if (!done) throw new Stage2Error('귀 자르기 실패');
  }
  throw new Stage2Error('삼각화 반복 초과');
}

/** 갇힌 삼각형 제거(ST_MODE=cover, Shekhawat et al. 2023): 모두를 덮는 가장 적은 변 집합을 나눈다. */
export function removeSeparatingTriangles(H: Graph, owner: Owner[], EXT: Record<string, number>): void {
  const quad = new Set(['N', 'E', 'S', 'W'].map((s) => EXT[s]));
  const nq = (t: number[]) => t.filter((x) => quad.has(x)).length;
  const tri3 = (H2: Graph, F: Set<string>) => {
    const S: number[][] = [];
    for (const t of combos(H2.nodes(), 3)) {
      const [a, b, c] = t;
      if (H2.hasEdge(a, b) && H2.hasEdge(b, c) && H2.hasEdge(a, c) && !F.has([a, b, c].sort((x, y) => x - y).join('|')) && nq(t) < 2) S.push(t);
    }
    return S;
  };
  const candOf = (t: number[]) => {
    const out: [number, number][] = [];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (i !== j) { const x = t[i], y = t[j]; if (!quad.has(x) && !quad.has(y) && isRoom(owner[x])) out.push([x, y]); }
    return out;
  };
  for (let it = 0; it < 100; it++) {
    const emb = planar(H);
    const F = new Set(facesOf(emb).filter((f) => f.length === 3).map((f) => [...f].sort((x, y) => x - y).join('|')));
    // 첫 갇힌 삼각형(파이썬: 조합 순서로 처음, 외벽 둘 이상인 것은 건너뜀)
    let sep: number[] | null = null;
    for (const t of combos(H.nodes(), 3)) {
      const [a, b, c] = t;
      if (H.hasEdge(a, b) && H.hasEdge(b, c) && H.hasEdge(a, c) && !F.has([a, b, c].sort((x, y) => x - y).join('|'))) {
        if (nq(t) >= 2) continue;
        sep = t;
        break;
      }
    }
    if (!sep) return;
    if (!candOf(sep).length) throw new Stage2Error(`갇힌 삼각형 처리 불가 ${sep}`);
    const S = tri3(H, F);
    const hits = new Map<string, [Set<number>, [number, number]]>();
    S.forEach((t, k) => {
      for (const [x, y] of candOf(t)) {
        const e = pkey(x, y);
        if (!hits.has(e)) hits.set(e, [new Set(), [x, y]]);
        hits.get(e)![0].add(k);
      }
    });
    const E = [...hits.keys()];
    let pick: string[] | null = null;
    for (let size = 1; size <= Math.min(E.length, 6) && !pick; size++)
      for (const comb of combos(E, size)) {
        const u = new Set<number>();
        for (const e of comb) for (const k of hits.get(e)![0]) u.add(k);
        if (u.size === S.length) { pick = comb; break; }
      }
    if (!pick) {
      const left = new Set(S.map((_, k) => k));
      pick = [];
      while (left.size) {
        let be = E[0], bc = -1;
        for (const e of E) { let c = 0; for (const k of hits.get(e)![0]) if (left.has(k)) c++; if (c > bc) { bc = c; be = e; } }
        pick.push(be);
        for (const k of hits.get(be)![0]) left.delete(k);
      }
    }
    for (const e of pick) {
      const [a, b] = hits.get(e)![1];
      if (!H.hasEdge(a, b)) continue;
      const nb = planar(H).neighborsCwOrder(a);
      const i = nb.indexOf(b);
      const x = at(nb, i - 1), y = nb[(i + 1) % nb.length];
      const d = owner.length;
      owner.push(owner[a]);
      H.removeEdge(a, b);
      H.addEdge(a, d);
      H.addEdge(d, b);
      H.addEdge(d, x);
      H.addEdge(d, y);
    }
  }
  throw new Stage2Error('갇힌 삼각형 반복 초과');
}

export interface Prepared extends Built {
  cells: number[]; // 핵심 외곽(opening)
  emb: PlanarEmbedding;
  added: [number, number][];
}

/** 모델 입력을 만든다. bk = 바깥 면·뒤집기·회전 순위, seed = 삼각화 시드. */
export function prepare(types: string[], edges: number[][], nx: number, ny: number, full: number[], bk: { outerChoice: number; flip: boolean; offsetShift: number }, seed: number): Prepared {
  const cells = opening(nx, ny, full);
  let st: Built | null = null;
  for (const thr of [4, 30, 80, 160, 320, 1e9]) {
    try {
      st = build(types, edges, nx, ny, cells, { ...bk, minNotch: thr });
      break;
    } catch (e) {
      if (!(e instanceof Stage2Error) || !e.message.includes('빈 구간')) throw e;
    }
  }
  if (!st) throw new Stage2Error('외곽 배정 실패');
  const { owner, H, EXT } = st;
  const fixed = new Set(st.notchIds);
  const real = new Set(edges.map(([a, b]) => pkey(a, b)));
  hubParts(H, EXT, owner, real);
  const added = triangulate(H, EXT, fixed, seed);
  removeSeparatingTriangles(H, owner, EXT);
  added.push(...triangulate(H, EXT, fixed, seed));
  return { ...st, cells, emb: planar(H), added };
}
