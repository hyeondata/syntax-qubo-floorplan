/**
 * 도달 변수 블록: 출발 실 s마다 r[s,v,t] = 1 ⇔ d(s,v) ≤ t (t = 2..n−2),
 * z = x_u_v ∧ r[s,u,t−1], r = OR(…)와 여유 비트 σ. 벌점 항을 pl·pq로 더한다(값 0 ⇔ r이 실제 도달과 같음).
 * 반환 리터럴: ONE·ZERO(상수) 또는 변수 번호. rLit(s,v,t): t = 0 → ZERO, t = 1 → x_s_v, v = s → ONE.
 */
export function reachBlock(n, srcs, E, add, pl, pq) {
  const ONE = -1, ZERO = -2;
  const R = new Map(); // `${s},${v},${t}` → 리터럴
  const rLit = (s, v, t) => (v === s ? ONE : t === 0 ? ZERO : t === 1 ? E[s * n + v] : R.get(`${s},${v},${t}`));
  for (const s of srcs) for (let t = 2; t <= n - 2; t++) for (let v = 0; v < n; v++) if (v !== s) R.set(`${s},${v},${t}`, add(`r_${s}_${v}_${t}`));
  const Z = [], OR = [];
  for (const s of srcs)
    for (let t = 2; t <= n - 2; t++)
      for (let v = 0; v < n; v++) {
        if (v === s) continue;
        const a = [rLit(s, v, t - 1)];
        for (let u = 0; u < n; u++) {
          if (u === v || u === s) continue; // u = s는 x_s_v = r[s,v,1] ⊆ r[s,v,t−1]이라 중복
          const z = add(`z_${s}_${u}_${v}_${t}`);
          Z.push({ z, a: E[u * n + v], b: rLit(s, u, t - 1) });
          a.push(z);
        }
        const m = a.length, B = m > 1 ? Math.ceil(Math.log2(m)) : 0;
        const sig = [];
        for (let j = 0; j < B; j++) sig.push(add(`s_${s}_${v}_${t}_${j}`));
        OR.push({ r: rLit(s, v, t), a, sig });
      }
  for (const { z, a, b } of Z) { pl(z, 3); pq(a, b, 1); pq(a, z, -2); pq(b, z, -2); }
  for (const { r, a, sig } of OR) {
    for (const ai of a) { pl(ai, 1); pq(ai, r, -1); }
    const terms = [...a.map((v) => [v, 1]), [r, -1], ...sig.map((v, j) => [v, -(2 ** j)])];
    for (let i = 0; i < terms.length; i++) {
      pl(terms[i][0], terms[i][1] ** 2);
      for (let j = i + 1; j < terms.length; j++) pq(terms[i][0], terms[j][0], 2 * terms[i][1] * terms[j][1]);
    }
  }
  return { ONE, ZERO, R, Z, OR, rLit };
}

/** 정준 배정(도달·AND·OR 여유 비트)을 xs에 채운다: 간선 xs가 정해진 뒤 BFS 거리로. */
export function fillReach(n, M, srcs, R, Z, OR, xs, ONE, ZERO) {
  const val = (lit) => (lit === ONE ? 1 : lit === ZERO ? 0 : xs[lit]);
  const dist = new Map();
  for (const s of srcs) {
    const d = new Array(n).fill(Infinity); d[s] = 0;
    const q = [s];
    for (let i = 0; i < q.length; i++) for (let w = 0; w < n; w++) if (M[q[i] * n + w] && d[w] === Infinity) (d[w] = d[q[i]] + 1), q.push(w);
    dist.set(s, d);
  }
  for (const [key, v] of R) { const [s, u, t] = key.split(',').map(Number); xs[v] = dist.get(s)[u] <= t ? 1 : 0; }
  for (const { z, a, b } of Z) xs[z] = val(a) & val(b);
  for (const { r, a, sig } of OR) {
    const sl = val(r) ? a.reduce((s, x) => s + val(x), 0) - 1 : 0;
    sig.forEach((v, j) => (xs[v] = (sl >> j) & 1));
  }
  return dist;
}
