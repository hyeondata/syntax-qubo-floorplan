// G(x>y) = max(0, TD(x) − TD(y) + 1), G(x>B) = max(0, m·TD(x) − Σ_b TD(b) + 1)/m(m = 침실 수, 0이면 0). E8 = G1 + … + G6.
export function e8terms(types, edges) {
  const n = types.length, adj = types.map(() => []);
  for (const [a, b] of edges) { adj[a].push(b); adj[b].push(a); }
  const td = (s) => {
    const d = new Array(n).fill(-1); d[s] = 0; const q = [s];
    for (let h = 0; h < q.length; h++) for (const w of adj[q[h]]) if (d[w] < 0) { d[w] = d[q[h]] + 1; q.push(w); }
    return d.reduce((t, v) => t + (v < 0 ? n : v), 0);
  };
  const one = (t) => types.indexOf(t);
  const [L, K, E, MB] = ['거실', '주방', '현관', '안방'].map(one);
  if ([L, K, E, MB].some((i) => i < 0)) return null;
  const B = types.map((t, i) => (t === '침실' ? i : -1)).filter((i) => i >= 0), m = B.length;
  const T = Object.fromEntries([L, K, E, MB, ...B].map((i) => [i, td(i)]));
  const pair = (x, y) => Math.max(0, T[x] - T[y] + 1);
  const avg = (x) => (m ? Math.max(0, m * T[x] - B.reduce((s, b) => s + T[b], 0) + 1) / m : 0);
  const g = { G1: pair(L, E), G2: pair(K, E), G3: pair(L, MB), G4: pair(K, MB), G5: avg(E), G6: avg(MB) };
  return { ...g, E8: g.G1 + g.G2 + g.G3 + g.G4 + g.G5 + g.G6 };
}
