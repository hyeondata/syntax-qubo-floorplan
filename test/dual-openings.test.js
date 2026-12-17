import test from 'node:test';
import assert from 'node:assert/strict';
import { cellOpenings } from '../src/site/dual-openings.js';

// 10 × 6칸(0.3 m): 거실 0(왼 5열), 침실 1(오른 위 3줄), 현관 2(가운데 아래 3×3), 화장실 3(오른 아래 2×3)
const nx = 10, ny = 6;
const lab = [];
for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) lab.push(i < 5 ? 0 : j < 3 ? 1 : i < 8 ? 2 : 3);
const types = ['거실', '침실', '현관', '화장실'];

test('cellOpenings: 현관문 1개(현관 바깥 벽), 공용끼리 개구부, 실마다 문 하나(공용 쪽 우선), 욕실 창 없음, 현관에서 모두 도달', () => {
  const { openings, unreachable } = cellOpenings({ lab, nx, ny, types });
  const of = (k) => openings.filter((o) => o.kind === k);
  const entry = openings.filter((o) => o.entry);
  assert.equal(entry.length, 1);
  assert.equal(entry[0].to, 2);
  assert.ok(Math.abs(entry[0].y1 - 1.8) < 1e-9 && !entry[0].v); // 현관 아래 바깥 벽
  assert.deepEqual(of('opening').map((o) => [o.from, o.to].sort()), [[0, 2]]);
  const door = (r) => of('door').filter((o) => !o.entry && o.to === r);
  assert.equal(door(1).length, 1);
  assert.equal(door(1)[0].from, 0); // 침실 → 거실
  assert.equal(door(3)[0].from, 2); // 화장실 → 현관(침실과는 0.6 m라 문 불가)
  assert.deepEqual(of('window').map((o) => o.to).sort(), [0, 1]);
  assert.deepEqual(unreachable, []);
  for (const o of openings) assert.ok(o.v ? o.x1 === o.x2 : o.y1 === o.y2);
});

test('cellOpenings: 침실은 공용 공간(거실·현관·주방·기타)에서만 들어간다 — 화장실을 거쳐야 하는 침실은 갈 수 없는 실', () => {
  // 거실 0 | 화장실 1 | 침실 2 (침실은 화장실하고만 맞닿음), 현관 3은 거실 아래
  const nx = 12, ny = 6, lab = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) lab.push(i < 4 ? (j < 3 ? 0 : 3) : i < 8 ? 1 : 2);
  const types = ['거실', '화장실', '침실', '현관'];
  const { openings, unreachable } = cellOpenings({ lab, nx, ny, types });
  assert.ok(!openings.some((o) => o.kind === 'door' && o.to === 2));
  assert.deepEqual(unreachable, [2]);
});

test('cellOpenings: 안방은 공용 공간이 없으면 드레스룸을 거쳐 — 드레스룸은 거실 쪽 문, 안방은 드레스룸 쪽 문', () => {
  // 한 줄 4칸 덩어리(각 4열 × 4줄): 현관 0 | 거실 1 | 드레스룸 2 | 안방 3, 현관 아래 바깥
  const nx = 16, ny = 4, lab = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) lab.push(Math.floor(i / 4));
  const types = ['현관', '거실', '드레스룸', '안방'];
  const { openings, unreachable } = cellOpenings({ lab, nx, ny, types });
  const door = (r) => openings.filter((o) => o.kind === 'door' && !o.entry && o.to === r);
  assert.equal(door(3)[0].from, 2, '안방 ← 드레스룸');
  assert.equal(door(2)[0].from, 1, '드레스룸 ← 거실(안방 쪽 아님)');
  assert.deepEqual(unreachable, []);
  assert.ok(!openings.some((o) => o.kind === 'window' && o.to === 2), '드레스룸 창 없음');
  assert.ok(openings.some((o) => o.kind === 'window' && o.to === 3), '안방 창');
});
