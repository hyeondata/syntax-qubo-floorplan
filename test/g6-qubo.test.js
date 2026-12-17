import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildG6Qubo } from '../src/core/g6-qubo.js';
import { e8terms } from '../scripts/graph-terms.mjs';

const connected = (n, M) => { const seen = [0]; const s = new Set([0]); for (let i = 0; i < seen.length; i++) for (let w = 0; w < n; w++) if (M[seen[i] * n + w] && !s.has(w)) (s.add(w), seen.push(w)); return s.size === n; };
function* graphs(n) {
  const pairs = []; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) pairs.push([i, j]);
  for (let mask = 0; mask < 1 << pairs.length; mask++) {
    const M = new Uint8Array(n * n), es = [];
    pairs.forEach(([i, j], k) => { if (mask >> k & 1) { M[i * n + j] = M[j * n + i] = 1; es.push([i, j]); } });
    if (connected(n, M)) yield { M, es };
  }
}
const check = (types) => {
  const q = buildG6Qubo(types), n = types.length;
  let cnt = 0;
  for (const { M, es } of graphs(n)) {
    const xs = q.canonical(M), { pen } = q.parts(xs);
    assert.equal(pen, 0);
    assert.ok(Math.abs(q.energy(xs) - e8terms(types, es).E8) < 1e-9, `E8 ${es}`);
    cnt++;
  }
  return cnt;
};

test('실 5개(침실 1): 연결 그래프 728개 모두 정준 배정 벌점 0, 에너지 = E8', () => {
  assert.equal(check(['거실', '주방', '현관', '안방', '침실']), 728);
});

test('실 6개(침실 2): 연결 그래프 26,704개 모두 같음', () => {
  assert.equal(check(['거실', '주방', '현관', '안방', '침실', '침실']), 26704);
});

test('실 7개: 정준 배정에서 보조 변수 하나를 뒤집으면 에너지가 내려가지 않음(무작위 연결 그래프 40개)', () => {
  const types = ['거실', '주방', '현관', '안방', '침실', '침실', '화장실'], n = types.length, q = buildG6Qubo(types);
  let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  let done = 0;
  while (done < 40) {
    const M = new Uint8Array(n * n);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (rnd() < 0.35) M[i * n + j] = M[j * n + i] = 1;
    if (!connected(n, M)) continue;
    const xs = q.canonical(M), e0 = q.energy(xs);
    for (let v = q.nEdge; v < q.nv; v++) { xs[v] ^= 1; assert.ok(q.energy(xs) >= e0 - 1e-9, q.names[v]); xs[v] ^= 1; }
    done++;
  }
});

test('크기: 간선 n(n−1)/2, P > E8 최대', () => {
  const q = buildG6Qubo(['거실', '주방', '현관', '안방', '침실', '침실', '화장실']);
  assert.equal(q.nEdge, 21);
  assert.ok(q.P > q.e8Max);
  assert.equal(q.nv, q.counts.edge + q.counts.reach + q.counts.and + q.counts.orSlack + q.counts.hinge);
});

test('SA용: delta = 한 비트 뒤집은 에너지 차, blockEnergy = 정준 배정 에너지', () => {
  const types = ['거실', '주방', '현관', '안방', '침실', '침실', '화장실'], n = types.length, q = buildG6Qubo(types);
  const M = new Uint8Array(n * n);
  for (const [i, j] of [[0, 1], [0, 2], [0, 3], [0, 4], [1, 5], [3, 6], [2, 5]]) M[i * n + j] = M[j * n + i] = 1;
  const xs = q.canonical(M);
  assert.ok(Math.abs(q.blockEnergy(M) - q.energy(xs)) < 1e-9);
  let seed = 3; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let k = 0; k < 300; k++) {
    const v = Math.floor(rnd() * q.nv), e0 = q.energy(xs), d = q.delta(xs, v);
    xs[v] ^= 1;
    assert.ok(Math.abs(q.energy(xs) - e0 - d) < 1e-6, q.names[v]);
  }
});

test('G7(ek): 실 6개 연결 그래프 26,704개 모두 에너지 = E8 + 현관–주방 직결(0/1), P > U', () => {
  const types = ['거실', '주방', '현관', '안방', '침실', '침실'], n = types.length, q = buildG6Qubo(types, { ek: true });
  const K = types.indexOf('주방'), E = types.indexOf('현관');
  assert.ok(q.P > q.e8Max);
  let cnt = 0;
  for (const { M, es } of graphs(n)) {
    const xs = q.canonical(M);
    assert.equal(q.parts(xs).pen, 0);
    assert.ok(Math.abs(q.energy(xs) - e8terms(types, es).E8 - M[E * n + K]) < 1e-9, `E8+G7 ${es}`);
    cnt++;
  }
  assert.equal(cnt, 26704);
});

test('G8(eb): 실 6개 연결 그래프 26,704개 모두 에너지 = E8 + 현관–주방 + 현관–침실·안방 직결 수, P > U', () => {
  const types = ['거실', '주방', '현관', '안방', '침실', '침실'], n = types.length, q = buildG6Qubo(types, { ek: true, eb: true });
  const K = types.indexOf('주방'), E = types.indexOf('현관'), beds = [3, 4, 5];
  assert.ok(q.P > q.e8Max);
  let cnt = 0;
  for (const { M, es } of graphs(n)) {
    const xs = q.canonical(M);
    assert.equal(q.parts(xs).pen, 0);
    const g8 = beds.reduce((a, b) => a + M[E * n + b], 0);
    assert.ok(Math.abs(q.energy(xs) - e8terms(types, es).E8 - M[E * n + K] - g8) < 1e-9, `E8+G7+G8 ${es}`);
    cnt++;
  }
  assert.equal(cnt, 26704);
});
