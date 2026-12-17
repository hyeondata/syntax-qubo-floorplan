import test from 'node:test';
import assert from 'node:assert/strict';

const complete = (n) => { const e = []; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) e.push([i, j]); return e; };
const k33 = () => { const e = []; for (const a of [0, 1, 2]) for (const b of [3, 4, 5]) e.push([a, b]); return e; };
const grid = (w, h, diag = false) => { const e = [], id = (i, j) => j * w + i; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { if (i + 1 < w) e.push([id(i, j), id(i + 1, j)]); if (j + 1 < h) e.push([id(i, j), id(i, j + 1)]); if (diag && i + 1 < w && j + 1 < h) e.push([id(i, j), id(i + 1, j + 1)]); } return e; };

test('isPlanar: K4·격자·삼각 격자·바퀴는 평면, K5·K3,3·그 세분은 평면 아님', async () => {
  const { isPlanar } = await import('../src/core/planarity.js');
  assert.ok(isPlanar(4, complete(4)));
  assert.ok(isPlanar(12, grid(4, 3)));
  assert.ok(isPlanar(16, grid(4, 4, true)));
  const wheel = [...Array.from({ length: 7 }, (_, i) => [7, i]), ...Array.from({ length: 7 }, (_, i) => [i, (i + 1) % 7])];
  assert.ok(isPlanar(8, wheel));
  assert.ok(!isPlanar(5, complete(5)));
  assert.ok(!isPlanar(6, k33()));
  // K3,3의 한 변을 세분 + 평면 덩어리를 붙임
  const sub = k33().filter(([a, b]) => !(a === 0 && b === 3)).concat([[0, 6], [6, 3], [6, 7], [7, 8], [8, 6]]);
  assert.ok(!isPlanar(9, sub));
  // K5 + 매달린 꼭짓점들
  assert.ok(!isPlanar(8, complete(5).concat([[0, 5], [5, 6], [6, 7]])));
  // 두 블록이 한 꼭짓점을 공유(각각 평면)
  assert.ok(isPlanar(7, complete(4).concat([[3, 4], [4, 5], [5, 6], [6, 3], [3, 5]])));
});
