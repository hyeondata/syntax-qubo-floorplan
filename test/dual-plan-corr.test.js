import test from 'node:test';
import assert from 'node:assert/strict';
import { planSvg, CORRIDOR_COLOR } from '../src/site/dual-plan-svg.js';

// 10 × 6칸: 거실(0) 왼쪽 6×6, 그중 위 2줄은 통로(corr), 침실(1) 오른쪽 4×6
const nx = 10, ny = 6;
const lab = Array.from({ length: nx * ny }, (_, k) => (k % nx < 6 ? 0 : 1));
const corr = Array.from({ length: nx * ny }, (_, k) => (k % nx < 6 && Math.floor(k / nx) < 2 ? '1' : '0')).join('');
const base = { lab, types: ['거실', '침실'], nx, ny, cells: lab.map(() => 1), corr };

test('기본(합침): 통로 색·점선·통로 글씨 없음, 거실 이름표에 통로 포함 면적과 거실부 면적', () => {
  const svg = planSvg(base, 10);
  assert.ok(!svg.includes(CORRIDOR_COLOR));
  assert.ok(!svg.includes('stroke-dasharray="3 3"'));
  assert.ok(!/>통로</.test(svg));
  // 거실 36칸 = 3.24㎡, 통로 12칸 → 거실부 24칸 = 2.16㎡
  assert.ok(svg.includes('3.2㎡'));
  assert.ok(svg.includes('통로 포함, 거실부 2.2㎡'));
});

test('통로 구분: 통로 색·점선·"통로" 글씨', () => {
  const svg = planSvg({ ...base, showCorr: true }, 10);
  assert.ok(svg.includes(CORRIDOR_COLOR));
  assert.ok(svg.includes('stroke-dasharray="3 3"'));
  assert.ok(/>통로</.test(svg));
});

test('corr 없음: 이름표에 통로 문구 없음', () => {
  const svg = planSvg({ ...base, corr: null }, 10);
  assert.ok(!svg.includes('통로'));
});
