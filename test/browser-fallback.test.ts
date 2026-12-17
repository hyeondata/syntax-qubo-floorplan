// > 점검 미통과 2단계 배치(못 넘은 점검 수 적은 순) > 접근 그래프만.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { better } from '../src/browser/free-pipeline.ts';

const r = (status: string, o: { ok?: boolean; viol?: number; fails?: string[] } = {}) =>
  ({ ok: !!o.ok, viol: o.viol ?? Infinity, plan: { status, fails: o.fails ?? null } });

test('순위: 통과 > 3단계 > 2단계 > 점검 미통과 2단계 > 그래프만', () => {
  const order = [r('pass', { ok: true, viol: 0 }), r('sa', { viol: 3 }), r('stage2'), r('stage2fb', { fails: ['size'] }), r('graph')];
  for (let i = 0; i < order.length; i++)
    for (let j = i + 1; j < order.length; j++) {
      assert.equal(better(order[i], order[j]), order[i], `${order[i].plan.status} > ${order[j].plan.status}`);
      assert.equal(better(order[j], order[i]), order[i], `${order[i].plan.status} > ${order[j].plan.status}(순서 바꿈)`);
    }
});

test('같은 층 안: 3단계는 위반 적은 쪽, 미통과 배치는 못 넘은 점검 적은 쪽, 같으면 먼저 것', () => {
  const a = r('sa', { viol: 2 }), b = r('sa', { viol: 5 });
  assert.equal(better(b, a), a);
  const f1 = r('stage2fb', { fails: ['size'] }), f2 = r('stage2fb', { fails: ['size', 'reach'] });
  assert.equal(better(f2, f1), f1);
  const f3 = r('stage2fb', { fails: ['ent'] });
  assert.equal(better(f1, f3), f1);
  assert.equal(better(null, f1), f1);
  assert.equal(better(f1, null), f1);
});
