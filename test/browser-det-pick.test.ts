// 결과 = 묶음(시드)을 0번부터 순서대로 돌렸을 때와 같고, 끝나는 순서(컴퓨터 속도)와 무관하다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstInOrder, pickFallback2, pickSeed3 } from '../src/browser/free-pipeline.ts';

const ok = (v: any) => !!v?.pass;
test('firstInOrder: 앞 번호가 모두 끝나야 통과한 번호로 정한다', () => {
  assert.equal(firstInOrder([{ done: false, v: null }, { done: true, v: { pass: true } }], ok), 'wait');
  assert.equal(firstInOrder([{ done: true, v: { pass: false } }, { done: true, v: { pass: true } }, { done: false, v: null }], ok), 1);
  assert.equal(firstInOrder([{ done: true, v: { pass: true } }, { done: false, v: null }], ok), 0);
  assert.equal(firstInOrder([{ done: true, v: null }, { done: true, v: { pass: false } }], ok), 'none');
  assert.equal(firstInOrder([{ done: true, v: null }, { done: false, v: null }], ok), 'wait');
});

test('pickFallback2: 못 넘은 점검 수 → 목적값 → 묶음 번호', () => {
  const f = (fails: string[], obj: number) => ({ pass: false, fallback: { fails, obj }, tries: 3 });
  assert.equal(pickFallback2([f(['a', 'b'], 1), f(['a'], 9), f(['b'], 9), null])!.obj, 9);
  assert.equal(pickFallback2([f(['a', 'b'], 1), f(['a'], 9), f(['b'], 5)])!.obj, 5);
  const r = pickFallback2([f(['a'], 5), f(['b'], 5)])!;
  assert.deepEqual(r.fails, ['a']);
  assert.equal(r.tries, 3);
  assert.equal(pickFallback2([null, { pass: false }]), null);
});

test('pickSeed3: 통과한 가장 낮은 시드, 없으면 위반 최소(같으면 낮은 시드)', () => {
  const s = (seed: number, ok: boolean, viol: number) => ({ seed, ok, viol });
  assert.equal(pickSeed3([s(1, false, 0), s(2, true, 3), s(3, true, 1)])!.seed, 2);
  assert.equal(pickSeed3([s(1, false, 4), s(2, false, 2), s(3, false, 2)])!.seed, 2);
  assert.equal(pickSeed3([null, null]), null);
});
