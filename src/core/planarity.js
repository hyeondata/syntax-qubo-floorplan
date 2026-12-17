// Demoucron–Malgrange–Pertuiset(1964) 알고리즘: 이중 연결 블록마다 순환 하나에서 시작해, 남은 조각(fragment)을 그 부착점을 모두 품는
// 면에 경로로 하나씩 넣는다. 넣을 면이 없는 조각이 생기면 평면이 아니다. 그래프는 블록이 모두 평면일 때만 평면이다.
// 실 10여 개 규모의 작은 그래프용(복잡도 다항, 빠름).

/** n 꼭짓점, 간선 목록 → 평면이면 true. */
export function isPlanar(n, edges) {
  const E = dedupe(edges);
  if (n >= 3 && E.length > 3 * n - 6) return false;
  for (const blk of blocks(n, E)) {
    const vs = new Set(blk.flat());
    if (vs.size < 5 || blk.length <= vs.size + 2) continue; // 꼭짓점 4개 이하이거나 간선이 적으면(K3,3=9>6+2, K5=10>5+2) 평면
    if (blk.length > 3 * vs.size - 6) return false;
    if (!dmp(blk)) return false;
  }
  return true;
}

function dedupe(edges) {
  const s = new Set(), out = [];
  for (const [a, b] of edges) { if (a === b) continue; const k = a < b ? `${a},${b}` : `${b},${a}`; if (!s.has(k)) (s.add(k), out.push(a < b ? [a, b] : [b, a])); }
  return out;
}

/** 이중 연결 블록(간선 목록들). Tarjan. */
function blocks(n, E) {
  const adj = Array.from({ length: n }, () => []);
  E.forEach(([a, b], i) => { adj[a].push([b, i]); adj[b].push([a, i]); });
  const disc = new Int32Array(n).fill(-1), low = new Int32Array(n);
  const st = [], out = [];
  let t = 0;
  const dfs = (u, pe) => {
    disc[u] = low[u] = t++;
    for (const [v, ei] of adj[u]) {
      if (ei === pe) continue;
      if (disc[v] < 0) {
        st.push(ei);
        dfs(v, ei);
        low[u] = Math.min(low[u], low[v]);
        if (low[v] >= disc[u]) { const b = []; let x; do { x = st.pop(); b.push(E[x]); } while (x !== ei); out.push(b); }
      } else if (disc[v] < disc[u]) { st.push(ei); low[u] = Math.min(low[u], disc[v]); }
    }
  };
  for (let u = 0; u < n; u++) if (disc[u] < 0) dfs(u, -1);
  return out;
}

/** 이중 연결 블록 하나의 DMP 판정. */
function dmp(blk) {
  const adj = new Map();
  const add = (a, b) => { if (!adj.has(a)) adj.set(a, new Set()); adj.get(a).add(b); };
  for (const [a, b] of blk) (add(a, b), add(b, a));
  const key = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  // 순환 하나(DFS에서 처음 만나는 뒤 간선)
  const start = blk[0][0], par = new Map([[start, null]]), stack = [start], order = [];
  let cyc = null;
  const seen = new Set();
  const dfs = (u, p) => {
    seen.add(u);
    for (const v of adj.get(u)) {
      if (cyc) return;
      if (v === p) continue;
      if (seen.has(v)) { const path = [u]; let x = u; while (x !== v) { x = par.get(x); path.push(x); } cyc = path; return; }
      par.set(v, u); dfs(v, u);
    }
  };
  dfs(start, null);
  if (!cyc) return true;
  const Hv = new Set(cyc), He = new Set();
  for (let i = 0; i < cyc.length; i++) He.add(key(cyc[i], cyc[(i + 1) % cyc.length]));
  let faces = [cyc.slice(), cyc.slice()];
  const total = blk.length;
  while (He.size < total) {
    // 조각: (1) 양 끝이 H에 있는 H 밖 간선, (2) G − V(H)의 연결 성분 + H로 가는 간선
    const frags = [];
    for (const [a, b] of blk) if (Hv.has(a) && Hv.has(b) && !He.has(key(a, b))) frags.push({ att: new Set([a, b]), inner: [], chord: [a, b] });
    const vis = new Set();
    for (const v of adj.keys()) {
      if (Hv.has(v) || vis.has(v)) continue;
      const comp = [], att = new Set(), q = [v]; vis.add(v);
      while (q.length) { const u = q.pop(); comp.push(u); for (const w of adj.get(u)) { if (Hv.has(w)) att.add(w); else if (!vis.has(w)) (vis.add(w), q.push(w)); } }
      frags.push({ att, inner: comp, chord: null });
    }
    let pickF = null, pickFace = -1;
    for (const fr of frags) {
      const ok = [];
      faces.forEach((f, i) => { const fs = new Set(f); if ([...fr.att].every((x) => fs.has(x))) ok.push(i); });
      if (!ok.length) return false;
      if (ok.length === 1) { pickF = fr; pickFace = ok[0]; break; }
      if (!pickF) { pickF = fr; pickFace = ok[0]; }
    }
    // 조각 안에서 부착점 둘을 잇는 경로
    let path;
    if (pickF.chord) path = pickF.chord.slice();
    else {
      const att = [...pickF.att], inner = new Set(pickF.inner), a0 = att[0];
      const prev = new Map(), q = [];
      for (const w of adj.get(a0)) if (inner.has(w)) { prev.set(w, a0); q.push(w); }
      let end = null;
      while (q.length && end === null) {
        const u = q.shift();
        for (const w of adj.get(u)) {
          if (Hv.has(w) && w !== a0) { end = w; prev.set('end', u); break; }
          if (inner.has(w) && !prev.has(w)) { prev.set(w, u); q.push(w); }
        }
      }
      if (end === null) return false; // 이중 연결이면 생기지 않음
      path = [end]; let x = prev.get('end'); while (x !== a0) { path.push(x); x = prev.get(x); } path.push(a0); path.reverse();
    }
    // 면 나누기: 면 f에서 u = path[0], v = path[끝]
    const f = faces[pickFace], u = path[0], v = path[path.length - 1];
    const iu = f.indexOf(u), iv = f.indexOf(v);
    const arc = (i, j) => { const out = []; for (let k = i; ; k = (k + 1) % f.length) { out.push(f[k]); if (k === j) break; } return out; };
    const mid = path.slice(1, -1);
    const f1 = arc(iu, iv).concat(mid.slice().reverse()); // u → v(면을 따라) → 경로 거꾸로
    const f2 = arc(iv, iu).concat(mid);                  // v → u(면을 따라) → 경로
    faces = faces.filter((_, i) => i !== pickFace).concat([f1, f2]);
    for (let i = 0; i + 1 < path.length; i++) He.add(key(path[i], path[i + 1]));
    for (const x of path) Hv.add(x);
  }
  return true;
}
