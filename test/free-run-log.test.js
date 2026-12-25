import { test } from 'node:test';
import assert from 'node:assert/strict';

test('eventSummary: 단계 시간·통과·최종 도면 요약만 남긴다(큰 자료는 뺌)', async () => {
  const { eventSummary } = await import('../src/scripts/free-run.js');
  const s1 = eventSummary({ t: 's1', step: 0, sec: 2.5, tied: 300, full: { graphs: new Array(300).fill({}) } }, 10);
  assert.deepEqual(s1, { t: 's1', at: 10, step: 0, sec: 2.5, tied: 300, graphs: 300 });
  const s2 = eventSummary({ t: 's2done', step: 1, sec: 80, d2: null, fb: { fails: ['reach'], tries: 7 }, why: '상한' }, 20);
  assert.equal(s2.pass, false);
  assert.deepEqual(s2.fb, ['reach']);
  assert.equal(s2.tries, 7);
  const end = eventSummary({ t: 'end', ok: true, used: 140, msg: 'x', plan: { status: 'pass', types: ['거실'], edges: [[0, 1]], lab: [1, 2, 3], fin: { calib: true }, compStep: 0 } }, 30);
  assert.equal(end.plan.status, 'pass');
  assert.deepEqual(end.plan.edges, [[0, 1]]);
  assert.equal(end.plan.lab, undefined);
  assert.equal(end.used, 140);
});
