// 변수:
//   x_i_j            문(i<j)
//   h_k의 S·Q 비트   힌지 여유: max(0, v) = min_{S,Q ≥ 0} [ w·S + H·(S − v − Q)² ]  (H = 2 > w)
// TD(s) = Σ_{v≠s} d(s,v), d(s,v) = (n−1) − Σ_{t=1..n−2} r[s,v,t] (연결 그래프에서 BFS 거리와 같음) → v_k는 r의 1차식.
// 정확성: 보조 변수가 실제 값이면 벌점 0, 힌지 최소 = E8. 벌점이 있으면 에너지 ≥ P(목적 부분은 항상 ≥ 0)이고
// P > E8 최대이므로, 간선 배정마다 보조 변수 최소 = E8(x). 연결·평면 등 가능 조건은 QUBO 밖(블록 이동이 거부).
import { reachBlock, fillReach } from './graph-qubo.js';

const H = 2;
const bitsFor = (max) => (max > 0 ? Math.ceil(Math.log2(max + 1)) : 0);

export function buildG6Qubo(types, { P = null, ek = false, eb = false } = {}) {
  const n = types.length;
  const names = [];
  const add = (name) => (names.push(name), names.length - 1);
  const E = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) E[i * n + j] = E[j * n + i] = add(`x_${i}_${j}`);
  const nEdge = names.length;

  const penLin = new Map(), penQuad = new Map(), objLin = new Map(), objQuad = new Map();
  let objOff = 0;
  const addTo = (m, k, c) => m.set(k, (m.get(k) || 0) + c);
  const key = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  const pl = (a, c) => addTo(penLin, a, c);
  const pq = (a, b, c) => (a === b ? addTo(penLin, a, c) : addTo(penQuad, key(a, b), c));

  const one = (t) => { const i = types.indexOf(t); if (i < 0) throw new Error(`G1–G6: ${t} 없음`); return i; };
  const [L, K, Ent, MB] = ['거실', '주방', '현관', '안방'].map(one);
  const B = types.map((t, i) => (t === '침실' ? i : -1)).filter((i) => i >= 0), m = B.length;
  const srcs = [L, K, Ent, MB, ...B];
  const nReach0 = names.length;
  const { ONE, ZERO, R, Z, OR, rLit } = reachBlock(n, srcs, E, add, pl, pq);
  const nReachBlock = names.length - nReach0;

  // TD(s)를 (상수, Map(리터럴 → 계수))로
  const TD = (s) => {
    let c = 0; const lin = new Map();
    for (let v = 0; v < n; v++) {
      if (v === s) continue;
      c += n - 1;
      for (let t = 1; t <= n - 2; t++) {
        const lit = rLit(s, v, t);
        if (lit === ONE) c -= 1; else if (lit !== ZERO) addTo(lin, lit, -1);
      }
    }
    return { c, lin };
  };
  const comb = (parts) => { // Σ k·TD(s) + c0
    let c = 0; const lin = new Map();
    for (const [k, s] of parts) { const t = TD(s); c += k * t.c; for (const [l, w] of t.lin) addTo(lin, l, k * w); }
    return { c, lin };
  };
  const tdMin = n - 1, tdMax = (n - 1) * (n - 1);
  const terms = [
    ['G1', 1, [[1, L], [-1, Ent]], 1], ['G2', 1, [[1, K], [-1, Ent]], 1], ['G3', 1, [[1, L], [-1, MB]], 1], ['G4', 1, [[1, K], [-1, MB]], 1],
  ];
  if (m) terms.push(['G5', 1 / m, [[m, Ent], ...B.map((b) => [-1, b])], m], ['G6', 1 / m, [[m, MB], ...B.map((b) => [-1, b])], m]);

  const hinges = [];
  let e8Max = 0;
  const nHinge0 = names.length;
  for (const [name, w, parts, k] of terms) {
    const v = comb(parts); v.c += 1;
    const vmax = k * (tdMax - tdMin) + 1, vmin = -k * (tdMax - tdMin) + 1;
    e8Max += w * vmax;
    const S = Array.from({ length: bitsFor(vmax) }, (_, j) => add(`S_${name}_${j}`));
    const Q = Array.from({ length: bitsFor(-vmin) }, (_, j) => add(`Q_${name}_${j}`));
    hinges.push({ name, w, v, S, Q });
    // w·S
    S.forEach((b, j) => addTo(objLin, b, w * 2 ** j));
    // H·(S − Q − v_lin − v_c)²: 항 목록 [[리터럴, 계수]] + 상수
    const lt = [...S.map((b, j) => [b, 2 ** j]), ...Q.map((b, j) => [b, -(2 ** j)]), ...[...v.lin].map(([l, c]) => [l, -c])];
    const c0 = -v.c;
    objOff += H * c0 * c0;
    for (let i = 0; i < lt.length; i++) {
      const [a, ca] = lt[i];
      addTo(objLin, a, H * (ca * ca + 2 * ca * c0));
      for (let j = i + 1; j < lt.length; j++) { const [b, cb] = lt[j]; if (a === b) addTo(objLin, a, H * 2 * ca * cb); else addTo(objQuad, key(a, b), H * 2 * ca * cb); }
    }
  }
  const nHinge = names.length - nHinge0;
  if (ek) { addTo(objLin, E[Ent * n + K], 1); e8Max += 1; }
  if (eb) for (const b of [MB, ...B]) { addTo(objLin, E[Ent * n + b], 1); e8Max += 1; }
  const Pv = P ?? Math.floor(e8Max) + 1;

  const N = names.length;
  const lin = new Float64Array(N), penLinA = new Float64Array(N), objLinA = new Float64Array(N);
  for (const [v, c] of objLin) objLinA[v] = c;
  for (const [v, c] of penLin) penLinA[v] = c;
  for (let v = 0; v < N; v++) lin[v] = objLinA[v] + Pv * penLinA[v];
  const quadMap = new Map();
  for (const [k, c] of objQuad) addTo(quadMap, k, c);
  for (const [k, c] of penQuad) addTo(quadMap, k, Pv * c);
  const toList = (mp) => [...mp].filter(([, c]) => c !== 0).map(([k, c]) => { const [a, b] = k.split(',').map(Number); return [a, b, c]; });
  const quad = toList(quadMap), penQ = toList(penQuad), objQ = toList(objQuad);

  const parts = (xs) => {
    let obj = objOff, pen = 0;
    for (let v = 0; v < N; v++) if (xs[v]) { obj += objLinA[v]; pen += penLinA[v]; }
    for (const [a, b, c] of objQ) if (xs[a] && xs[b]) obj += c;
    for (const [a, b, c] of penQ) if (xs[a] && xs[b]) pen += c;
    return { obj, pen };
  };
  const energy = (xs) => { const { obj, pen } = parts(xs); return obj + Pv * pen; };

  /** 문 행렬 M(n×n) → 보조 변수 정준 배정(도달 = BFS, 힌지 S = max(0,v), Q = S − v). */
  const canonical = (M) => {
    const xs = new Uint8Array(N);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) xs[E[i * n + j]] = M[i * n + j] ? 1 : 0;
    fillReach(n, M, srcs, R, Z, OR, xs, ONE, ZERO);
    for (const { v, S, Q } of hinges) {
      let val = v.c; for (const [l, c] of v.lin) val += c * xs[l];
      const s = Math.max(0, val), q = s - val;
      S.forEach((b, j) => (xs[b] = (s >> j) & 1));
      Q.forEach((b, j) => (xs[b] = (q >> j) & 1));
    }
    return xs;
  };

  const nb = Array.from({ length: N }, () => []);
  for (const [a, b, c] of quad) (nb[a].push(b, c), nb[b].push(a, c));
  /** 변수 v를 뒤집을 때 에너지 변화. */
  const delta = (xs, v) => { let h = lin[v]; const Lv = nb[v]; for (let i = 0; i < Lv.length; i += 2) if (xs[Lv[i]]) h += Lv[i + 1]; return xs[v] ? -h : h; };
  /** 블록 이동의 에너지 = 간선 M에서 보조 변수 최소 = E8(정준 배정 에너지, 연결 그래프). */
  const blockEnergy = (M) => energy(canonical(M));

  let cmin = Infinity, cmax = 0;
  const seeC = (c) => { const a = Math.abs(c); if (a > 0) { cmin = Math.min(cmin, a); cmax = Math.max(cmax, a); } };
  lin.forEach(seeC); for (const x of quad) seeC(x[2]);
  return {
    n, nv: N, nEdge, names, lin, quad, offset: objOff, P: Pv, H, e8Max, parts, energy, canonical, delta, nb, blockEnergy, edgeVar: (i, j) => E[i * n + j],
    counts: { edge: nEdge, reach: R.size, and: Z.length, orSlack: nReachBlock - R.size - Z.length, hinge: nHinge },
    quadCount: quad.length, coefRange: [cmin, cmax],
  };
}
