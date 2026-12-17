import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graphTables } from '../src/browser/stage1.ts';
import { buildSoftQubo, softEnergy } from '../src/core/soft-qubo.js';

const tables = graphTables();
const matrix = (n, edges) => { const M = new Uint8Array(n * n); for (const [a, b] of edges) M[a * n + b] = M[b * n + a] = 1; return M; };

test('실 5개 문 대입 전부: 연결이면 QUBO = 원 에너지, 아니면 벌점(conn)', () => {
  const t = ['거실', '주방', '현관', '안방', '침실'], n = 5, q = buildSoftQubo(t, tables, { conn: true });
  const pairs = []; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) pairs.push([i, j]);
  for (let em = 0; em < 1024; em++) {
    const M = matrix(n, pairs.filter((_, k) => (em >> k) & 1)), E = softEnergy(t, tables, M).total;
    const { obj, pen } = q.parts(q.canonical(M)), edges = pairs.filter((_, k) => (em >> k) & 1).length;
    if (E < Infinity && edges <= 3 * n - 6) { assert.equal(pen, 0); assert.ok(Math.abs(obj - E) < 1e-9); }
    else { assert.ok(pen >= 1); assert.ok(obj + q.P * pen > q.objMaxFeasible); }
  }
});

test('실제 표는 단조(단조용 장치), 가상의 비단조 표는 exact로 자동 전환', () => {
  const t = ['거실','주방','현관','안방','침실'];
  for (const g of buildSoftQubo(t, tables).gadgets) assert.ok(g.mono && !g.exact);
  const tab2 = structuredClone(tables);
  tab2.gS[0] = [[1, 0.01], [2, 0.5], [3, 0.02], [4, 0.3]];
  assert.ok(buildSoftQubo(t, tab2).gadgets.find((g) => g.name === 'G1').exact);
});
