// 원 에너지(rust/sa1/src/nll.rs Costs::score와 같은 값):
//   E(x) = Σ_{i<j} [−x_ij ln p_ij − (1−x_ij) ln(1−p_ij)]            문 쌍(상수 + 간선 1차식)
//        + Σ_i c_{t(i)}(d_i)                                         연결 수(실별 범주 확률의 −ln)
//        + c_cyc(|E| − n + 1)                                        고리 수(연결 그래프 전제)
//        + Σ_G f_G(v_G)                                              G 항(위반 크기의 꼬리 확률 −ln, v = 0이면 0)
// 변수:
//   x_i_j              문(i<j)
//   y_i_k              실 i의 연결 수 = k (one-hot, k = 1..n−1)
//   c_k                고리 수 = k (one-hot, k = 0..2n−5: 평면 그래프의 간선 상한 3n−6)
//   s_G_k, R_G, Q_G    G 항 장치: s는 단항(온도계) 비트 k = 1..K, R은 넘침(2진), Q는 여유(2진)
// 목적 부분은 전부 1차식이다. 2차항은 전부 벌점(정수 계수)이고 벌점 값이 0인 것은 보조 변수가 뜻대로일 때뿐이다.
// 벌점 계수 P = ⌊U⌋ + 1, U = (벌점 0인 배정의 목적 최댓값의 상한) − (모든 배정의 목적 최솟값). 가중치가 아니라
// "벌점이 1이라도 있으면 벌점 0인 어떤 배정보다도 값이 크다"를 보장하는 자동 하한이다.
// G 장치(정수 V = 위반 크기의 분자, f는 V의 계단 함수, V ≥ K에서 일정):
//   벌점 (Σ_k s_k + R − Q − V)² + Σ_k s_{k+1}(1 − s_k) + Σ_j R_j(1 − s_K)   [+ exact면 Σ_j s_1·Q_j]
//   목적 Σ_k (f(k) − f(k−1)) s_k
//   벌점 0 ⇒ s는 온도계, S = Σ s, R > 0이면 S = K, S + R ≥ V. f가 단조 증가면 최소 = f(min(max(V,0),K)) = f(max(V,0)).
//   f가 단조가 아니면 exact = true로 S·Q = 0을 더해 S = min(max(V,0),K)를 강제한다(자동 전환).
// 연결·평면·현관 도달 등 물리 조건은 QUBO 밖(conn = true면 연결만 QUBO 안: 현관에서 n−1걸음 안에 모든 실 도달).
// reachBlock과 같은 벌점식을 여기서 다시 쓴 것은 출발 실별 단계 수(conn)를 달리하기 위해서다.

export const SOFT_TERMS = ['G1', 'G3', 'G6', 'G7', 'G8'];
const ONE = -1, ZERO = -2;
const bitsFor = (max) => (max > 0 ? Math.floor(Math.log2(max)) + 1 : 0);
const pairKey = (a, b) => (a <= b ? `${a}|${b}` : `${b}|${a}`);

/** 꼬리 확률 표에서 비용: v > 0, v 이상인 첫 행(없으면 마지막 행)의 −ln q. nll.rs와 같다. */
export function tailCost(row, v) {
  if (!(v > 0)) return 0;
  let j = 0;
  while (j < row.length && row[j][0] < v) j++;
  return -Math.log(row[Math.min(j, row.length - 1)][1]);
}

const roles = (types) => {
  const one = (t) => { const i = types.indexOf(t); if (i < 0 || types.indexOf(t, i + 1) >= 0) throw new Error(`soft-qubo: ${t}가 정확히 하나여야 함`); return i; };
  const [L, K, Ent, MB] = ['거실', '주방', '현관', '안방'].map(one);
  const B = types.map((t, i) => (t === '침실' ? i : -1)).filter((i) => i >= 0);
  return { L, K, Ent, MB, B };
};

const bfsAll = (n, M) => {
  const D = [];
  for (let s = 0; s < n; s++) {
    const d = new Array(n).fill(Infinity); d[s] = 0;
    const q = [s];
    for (let i = 0; i < q.length; i++) for (let w = 0; w < n; w++) if (M[q[i] * n + w] && d[w] === Infinity) (d[w] = d[q[i]] + 1), q.push(w);
    D.push(d);
  }
  return D;
};

/** 원 에너지를 BFS로 바로 계산(QUBO와 독립인 기준값). 연결 그래프가 아니면 total = Infinity. */
export function softEnergy(types, tables, M, { terms = SOFT_TERMS, deg = true, cyc = true, pairNames = types } = {}) {
  const n = types.length, { L, K, Ent, MB, B } = roles(types), m = B.length;
  let pair = 0, edges = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const p = tables.pairP[pairKey(pairNames[i], pairNames[j])] ?? 0.5;
    if (M[i * n + j]) (edges++, (pair -= Math.log(p))); else pair -= Math.log(1 - p);
  }
  const D = bfsAll(n, M);
  if (D[0].some((d) => d === Infinity)) return { total: Infinity };
  const TD = D.map((d) => d.reduce((a, b) => a + b, 0));
  const sumB = B.reduce((a, b) => a + TD[b], 0);
  const v = {
    G1: Math.max(0, TD[L] - TD[Ent] + 1), G2: Math.max(0, TD[K] - TD[Ent] + 1),
    G3: Math.max(0, TD[L] - TD[MB] + 1), G4: Math.max(0, TD[K] - TD[MB] + 1),
    G5: m ? Math.max(0, m * TD[Ent] - sumB + 1) / m : 0, G6: m ? Math.max(0, m * TD[MB] - sumB + 1) / m : 0,
    G7: M[Ent * n + K] ? 1 : 0, G8: [MB, ...B].reduce((a, b) => a + (M[Ent * n + b] ? 1 : 0), 0),
  };
  const g = {};
  let gSum = 0;
  for (const t of terms) { g[t] = tailCost(tables.gS[+t[1] - 1], v[t]); gSum += g[t]; }
  let dc = 0;
  if (deg) for (let i = 0; i < n; i++) { let d = 0; for (let j = 0; j < n; j++) d += M[i * n + j]; dc -= Math.log(tables.degP[types[i]][d - 1]); }
  const cc = cyc ? -Math.log(tables.cycP[edges + 1 - n]) : 0;
  return { total: pair + dc + cc + gSum, pair, deg: dc, cyc: cc, g, v, TD };
}

/**
 * QUBO를 만든다. opts:
 *   terms  쓸 G 항(기본 채택 5개)   deg, cyc  연결 수·고리 수 항   conn  연결을 QUBO 안 벌점으로
 *   exact  G 장치에 S·Q = 0을 넣을지(null = f가 단조가 아닐 때만)   extraSrcs  도달 블록에 더할 출발 실(시험용)
 *   pairNames  문 쌍 확률표를 읽을 때만 쓰는 실 이름(규칙 A: 마지막 화장실 = '안방쪽화장실'). 연결 수·G 항은 types 그대로
 */
export function buildSoftQubo(types, tables, { terms = SOFT_TERMS, deg = true, cyc = true, conn = false, exact = null, extraSrcs = [], P = null, pairNames = types } = {}) {
  const n = types.length, { L, K, Ent, MB, B } = roles(types), m = B.length;
  const names = [], cls = [];
  const add = (name, c) => (names.push(name), cls.push(c), names.length - 1);
  const E = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) E[i * n + j] = E[j * n + i] = add(`x_${i}_${j}`, 'edge');
  const nEdge = names.length;

  const objLin = new Map(), penLin = new Map(), penQuad = new Map();
  let objOff = 0, penOff = 0;
  const addTo = (mp, k, c) => mp.set(k, (mp.get(k) || 0) + c);
  const pl = (a, c) => addTo(penLin, a, c);
  const pq = (a, b, c) => (a === b ? addTo(penLin, a, c) : addTo(penQuad, a < b ? `${a},${b}` : `${b},${a}`, c));
  // 1차식 {c, m: Map(변수 → 계수)}
  const ex = (c = 0) => ({ c, m: new Map() });
  const exAdd = (e, lit, w) => { if (lit === ONE) e.c += w; else if (lit !== ZERO) addTo(e.m, lit, w); return e; };
  const exAddEx = (e, f, w) => { e.c += w * f.c; for (const [l, c] of f.m) addTo(e.m, l, w * c); return e; };
  const penSquare = (e) => { // (c + Σ a_i b_i)²
    penOff += e.c * e.c;
    const ts = [...e.m].filter(([, a]) => a !== 0);
    for (let i = 0; i < ts.length; i++) {
      const [vi, ai] = ts[i];
      pl(vi, ai * ai + 2 * e.c * ai);
      for (let j = i + 1; j < ts.length; j++) pq(vi, ts[j][0], 2 * ai * ts[j][1]);
    }
  };

  // ── 문 쌍 ──
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const p = tables.pairP[pairKey(pairNames[i], pairNames[j])] ?? 0.5;
    if (!(p > 0 && p < 1)) throw new Error('soft-qubo: pairP 범위');
    objOff -= Math.log(1 - p);
    addTo(objLin, E[i * n + j], Math.log((1 - p) / p));
  }
  let uGroups = 0; // 벌점 0인 배정에서 보조 변수 묶음별 목적 최댓값 − 묶음별 목적 최솟값

  // ── 도달 블록 ──
  const need = new Set(extraSrcs);
  for (const t of terms) {
    if (t === 'G1' || t === 'G5') need.add(Ent);
    if (t === 'G1' || t === 'G3') need.add(L);
    if (t === 'G2' || t === 'G4') need.add(K);
    if (t === 'G2') need.add(Ent);
    if (t === 'G3' || t === 'G4' || t === 'G6') need.add(MB);
    if ((t === 'G5' || t === 'G6') && m) for (const b of B) need.add(b);
  }
  if (!m) { need.delete(undefined); }
  if (conn) need.add(Ent);
  const srcs = [...need].sort((a, b) => a - b);
  const maxT = (s) => (conn && s === Ent ? n - 1 : n - 2);
  const R = new Map();
  const rLit = (s, v, t) => (v === s ? ONE : t === 0 ? ZERO : t === 1 ? E[s * n + v] : R.get(`${s},${v},${t}`));
  for (const s of srcs) for (let t = 2; t <= maxT(s); t++) for (let v = 0; v < n; v++) if (v !== s) R.set(`${s},${v},${t}`, add(`r_${s}_${v}_${t}`, 'reach'));
  const Z = [], OR = [];
  for (const s of srcs) for (let t = 2; t <= maxT(s); t++) for (let v = 0; v < n; v++) {
    if (v === s) continue;
    const a = [rLit(s, v, t - 1)];
    for (let u = 0; u < n; u++) {
      if (u === v || u === s) continue;
      const z = add(`z_${s}_${u}_${v}_${t}`, 'and');
      Z.push({ z, a: E[u * n + v], b: rLit(s, u, t - 1) });
      a.push(z);
    }
    const sig = [];
    for (let j = 0; j < bitsFor(a.length - 1); j++) sig.push(add(`g_${s}_${v}_${t}_${j}`, 'orSlack'));
    OR.push({ r: rLit(s, v, t), a, sig });
  }
  for (const { z, a, b } of Z) { pl(z, 3); pq(a, b, 1); pq(a, z, -2); pq(b, z, -2); }
  for (const { r, a, sig } of OR) {
    for (const ai of a) { pl(ai, 1); pq(ai, r, -1); }
    const e = ex(0);
    for (const ai of a) exAdd(e, ai, 1);
    exAdd(e, r, -1);
    sig.forEach((v, j) => exAdd(e, v, -(2 ** j)));
    penSquare(e);
  }
  if (conn) for (let v = 0; v < n; v++) if (v !== Ent) { penOff += 1; pl(rLit(Ent, v, n - 1), -1); }

  // ── G 항 ──
  const TDx = (s) => { const e = ex((n - 1) * (n - 1)); for (let v = 0; v < n; v++) if (v !== s) for (let t = 1; t <= n - 2; t++) exAdd(e, rLit(s, v, t), -1); return e; };
  const Dmax = ((n - 1) * (n - 2)) / 2; // 연결 그래프에서 |TD(a) − TD(b)| ≤ n(n−1)/2 − (n−1)
  const gadgets = [], skipped = [];
  for (const name of terms) {
    const row = tables.gS[+name[1] - 1];
    let V, den = 1, Vmin, Vmax;
    if ('G1G2G3G4'.includes(name)) {
      const [a, b] = { G1: [L, Ent], G2: [K, Ent], G3: [L, MB], G4: [K, MB] }[name];
      V = exAddEx(exAddEx(ex(1), TDx(a), 1), TDx(b), -1); Vmin = 1 - Dmax; Vmax = 1 + Dmax;
    } else if (name === 'G5' || name === 'G6') {
      if (!m) { skipped.push(name); continue; }
      V = exAddEx(ex(1), TDx(name === 'G5' ? Ent : MB), m);
      for (const b of B) exAddEx(V, TDx(b), -1);
      den = m; Vmin = 1 - m * Dmax; Vmax = 1 + m * Dmax;
    } else if (name === 'G7') { V = exAdd(ex(0), E[Ent * n + K], 1); Vmin = 0; Vmax = 1; }
    else if (name === 'G8') { V = ex(0); for (const b of [MB, ...B]) exAdd(V, E[Ent * n + b], 1); Vmin = 0; Vmax = m + 1; }
    else throw new Error(`soft-qubo: 모르는 항 ${name}`);
    const f = [0];
    for (let k = 1; k <= Vmax; k++) f.push(tailCost(row, k / den));
    let mono = true;
    for (let k = 1; k <= Vmax; k++) if (f[k] < f[k - 1]) mono = false;
    let Kc = Vmax;
    while (Kc > 1 && f[Kc - 1] === f[Vmax]) Kc--;
    const useExact = exact ?? !mono;
    const g = { name, V, den, Vmin, Vmax, K: Kc, f, mono, exact: useExact, S: [], R: [], Q: [] };
    gadgets.push(g);
    if (Vmin === 0 && Vmax === 1 && V.m.size === 1 && V.c === 0) { // V가 문 변수 하나: 보조 변수 없이 1차 항
      addTo(objLin, [...V.m.keys()][0], f[1]); g.direct = true;
      continue;
    }
    for (let k = 1; k <= Kc; k++) g.S.push(add(`s_${name}_${k}`, 'gUnary'));
    for (let j = 0; j < bitsFor(Vmax - Kc); j++) g.R.push(add(`R_${name}_${j}`, 'gOver'));
    for (let j = 0; j < bitsFor(-Vmin); j++) g.Q.push(add(`Q_${name}_${j}`, 'gSlack'));
    let neg = 0, fmax = 0;
    g.S.forEach((b, k) => { const d = f[k + 1] - f[k]; if (d !== 0) addTo(objLin, b, d); if (d < 0) neg += d; fmax = Math.max(fmax, f[k + 1]); });
    uGroups += fmax - neg;
    const e = ex(0);
    exAddEx(e, V, -1);
    for (const b of g.S) exAdd(e, b, 1);
    g.R.forEach((b, j) => exAdd(e, b, 2 ** j));
    g.Q.forEach((b, j) => exAdd(e, b, -(2 ** j)));
    penSquare(e);
    for (let k = 1; k < Kc; k++) { pl(g.S[k], 1); pq(g.S[k], g.S[k - 1], -1); }
    for (const b of g.R) { pl(b, 1); pq(b, g.S[Kc - 1], -1); }
    if (useExact) for (const b of g.Q) pq(g.S[0], b, 1);
  }

  // ── 연결 수(one-hot) ──
  const Y = [];
  if (deg) for (let i = 0; i < n; i++) {
    const rowP = tables.degP[types[i]];
    if (!rowP || rowP.length < n - 1) throw new Error('soft-qubo: degP');
    const c = []; for (let k = 1; k <= n - 1; k++) c.push(-Math.log(rowP[k - 1]));
    const cmin = Math.min(...c);
    objOff += cmin; uGroups += Math.max(...c) - cmin;
    const ys = c.map((ck, k) => { const v = add(`y_${i}_${k + 1}`, 'deg'); if (ck !== cmin) addTo(objLin, v, ck - cmin); return v; });
    Y.push(ys);
    const e1 = ex(-1), e2 = ex(0);
    ys.forEach((v, k) => { exAdd(e1, v, 1); exAdd(e2, v, k + 1); });
    for (let j = 0; j < n; j++) if (j !== i) exAdd(e2, E[i * n + j], -1);
    penSquare(e1); penSquare(e2);
  }

  // ── 고리 수(one-hot) ──
  let C = [];
  if (cyc) {
    const kmax = Math.min(2 * n - 5, nEdge - n + 1);
    if (!tables.cycP || tables.cycP.length <= kmax) throw new Error('soft-qubo: cycP');
    const c = []; for (let k = 0; k <= kmax; k++) c.push(-Math.log(tables.cycP[k]));
    const cmin = Math.min(...c);
    objOff += cmin; uGroups += Math.max(...c) - cmin;
    C = c.map((ck, k) => { const v = add(`c_${k}`, 'cyc'); if (ck !== cmin) addTo(objLin, v, ck - cmin); return v; });
    const e1 = ex(-1), e2 = ex(n - 1);
    C.forEach((v, k) => { exAdd(e1, v, 1); exAdd(e2, v, k); });
    for (let v = 0; v < nEdge; v++) exAdd(e2, v, -1);
    penSquare(e1); penSquare(e2);
  }

  // ── 벌점 계수 ──
  let uEdge = 0, objMinAll = objOff;
  for (const [v, c] of objLin) { if (v < nEdge) uEdge += Math.abs(c); if (c < 0) objMinAll += c; }
  const U = uEdge + uGroups;
  const Pv = P ?? Math.floor(U) + 1;

  const N = names.length;
  const objLinA = new Float64Array(N), penLinA = new Float64Array(N), lin = new Float64Array(N);
  for (const [v, c] of objLin) objLinA[v] = c;
  for (const [v, c] of penLin) penLinA[v] = c;
  for (let v = 0; v < N; v++) lin[v] = objLinA[v] + Pv * penLinA[v];
  const penQ = [...penQuad].filter(([, c]) => c !== 0).map(([k, c]) => { const [a, b] = k.split(',').map(Number); return [a, b, c]; });
  const quad = penQ.map(([a, b, c]) => [a, b, Pv * c]);
  const offset = objOff + Pv * penOff;
  const penInteger = Number.isInteger(penOff) && penLinA.every(Number.isInteger) && penQ.every((x) => Number.isInteger(x[2]));

  const parts = (xs) => {
    let obj = objOff, pen = penOff;
    for (let v = 0; v < N; v++) if (xs[v]) { obj += objLinA[v]; pen += penLinA[v]; }
    for (const [a, b, c] of penQ) if (xs[a] && xs[b]) pen += c;
    return { obj, pen };
  };
  const energy = (xs) => { const { obj, pen } = parts(xs); return obj + Pv * pen; };
  const val = (xs, lit) => (lit === ONE ? 1 : lit === ZERO ? 0 : xs[lit]);
  const evalEx = (xs, e) => { let s = e.c; for (const [l, c] of e.m) if (xs[l]) s += c; return s; };
  const setBits = (xs, bits, value) => bits.forEach((b, j) => (xs[b] = Math.floor(value / 2 ** j) % 2));

  /** 문 행렬 M → 보조 변수 정준 배정(도달 = BFS, 연결 수·고리 수 one-hot, G 장치 S = min(max(V,0),K)). */
  const canonical = (M) => {
    const xs = new Uint8Array(N);
    let edges = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { xs[E[i * n + j]] = M[i * n + j] ? 1 : 0; edges += xs[E[i * n + j]]; }
    const D = bfsAll(n, M);
    for (const [key, v] of R) { const [s, u, t] = key.split(',').map(Number); xs[v] = D[s][u] <= t ? 1 : 0; }
    for (const { z, a, b } of Z) xs[z] = val(xs, a) & val(xs, b);
    for (const { r, a, sig } of OR) setBits(xs, sig, val(xs, r) ? a.reduce((s, x) => s + val(xs, x), 0) - 1 : 0);
    for (const g of gadgets) {
      if (g.direct) continue;
      const V = evalEx(xs, g.V), S = Math.min(Math.max(V, 0), g.K), over = Math.max(0, V - g.K);
      g.S.forEach((b, k) => (xs[b] = k < S ? 1 : 0));
      setBits(xs, g.R, over); setBits(xs, g.Q, S + over - V);
    }
    Y.forEach((ys, i) => { let d = 0; for (let j = 0; j < n; j++) d += M[i * n + j] ? 1 : 0; if (d >= 1) xs[ys[d - 1]] = 1; });
    if (C.length) { const k = edges - n + 1; if (k >= 0 && k < C.length) xs[C[k]] = 1; }
    return xs;
  };
  const decode = (xs) => { const M = new Uint8Array(n * n); for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) M[i * n + j] = M[j * n + i] = xs[E[i * n + j]]; return M; };

  const nb = Array.from({ length: N }, () => []);
  for (const [a, b, c] of quad) (nb[a].push(b, c), nb[b].push(a, c));
  const delta = (xs, v) => { let h = lin[v]; const Lv = nb[v]; for (let i = 0; i < Lv.length; i += 2) if (xs[Lv[i]]) h += Lv[i + 1]; return xs[v] ? -h : h; };
  const blockEnergy = (M) => energy(canonical(M));

  const counts = {};
  for (const c of cls) counts[c] = (counts[c] || 0) + 1;
  let cmin = Infinity, cmax = 0;
  const see = (c) => { const a = Math.abs(c); if (a > 0) { cmin = Math.min(cmin, a); cmax = Math.max(cmax, a); } };
  lin.forEach(see); for (const x of quad) see(x[2]);
  let omin = Infinity, omax = 0;
  for (const c of objLinA) { const a = Math.abs(c); if (a > 0) { omin = Math.min(omin, a); omax = Math.max(omax, a); } }
  return {
    n, nv: N, nEdge, names, cls, lin, quad, offset, P: Pv, U, objOff, penOff, objMinAll, objMaxFeasible: objMinAll + U, penInteger,
    objLin: objLinA, penLin: penLinA, penQ, parts, energy, canonical, decode, delta, nb, blockEnergy, evalEx,
    edgeVar: (i, j) => E[i * n + j], srcs, gadgets, skipped, Y, C, R, Z, OR, counts,
    quadCount: quad.length, coefRange: [cmin, cmax], objCoefRange: [omin, omax],
  };
}
