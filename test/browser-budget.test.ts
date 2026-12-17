// 2단계 = 남은 시간 × f2, 3단계 = 그 시도에 남은 시간 전부(2단계가 남긴 시간이 넘어옴).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Budget, DEFAULT_BUDGET } from '../src/browser/budget.ts';

const clock = () => { let t = 0; return { now: () => t, go: (s: number) => { t += s; } }; };

test('기본값: 시도당 240초, 2단계 45%', () => {
  assert.deepEqual(DEFAULT_BUDGET, { total: 240, f2: 0.45 });
});

test('2단계 상한 = 1단계를 뺀 남은 시간 × 45%', () => {
  const c = clock(), b = new Budget(DEFAULT_BUDGET, c.now);
  c.go(2);
  assert.equal(b.stage2Cap(), 238 * 0.45);
});

test('2단계가 일찍 끝나면 남은 시간은 모두 3단계로', () => {
  const c = clock(), b = new Budget(DEFAULT_BUDGET, c.now);
  c.go(2); c.go(10);
  assert.equal(b.stage3Cap(), 228);
});

test('재시도는 새 Budget = 총 시간을 다시 받음', () => {
  const c = clock(), b1 = new Budget(DEFAULT_BUDGET, c.now);
  c.go(240);
  assert.equal(b1.left(), 0);
  const b2 = new Budget(DEFAULT_BUDGET, c.now);
  assert.equal(b2.left(), 240);
  assert.equal(b2.stage2Cap(), 240 * 0.45);
});

test('상한은 음수가 되지 않음', () => {
  const c = clock(), b = new Budget(DEFAULT_BUDGET, c.now);
  c.go(300);
  assert.equal(b.stage2Cap(), 0);
  assert.equal(b.stage3Cap(), 0);
});

test('잘못된 설정은 거부(비율 0 이하·1 이상, 총 시간 ≤ 0)', () => {
  assert.throws(() => new Budget({ total: 240, f2: 0 }, () => 0), /비율/);
  assert.throws(() => new Budget({ total: 240, f2: 1 }, () => 0), /비율/);
  assert.throws(() => new Budget({ total: 0, f2: 0.45 }, () => 0), /총/);
});
