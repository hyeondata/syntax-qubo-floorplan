import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PyRandom } from '../src/browser/pyrandom.ts';

const cases = JSON.parse(fs.readFileSync(new URL('../tests/fixtures/browser/pyrandom.json', import.meta.url), 'utf8'));
for (const c of cases) {
  test(`seed ${c.seed}: randrange·shuffle·getrandbits가 파이썬과 같음`, () => {
    const r = new PyRandom(c.seed);
    for (const [op, n, want] of c.ops) {
      if (op === 'randrange') assert.equal(r.randrange(n), want, `randrange(${n})`);
      else if (op === 'shuffle') { const x = Array.from({ length: n }, (_, i) => i); r.shuffle(x); assert.deepEqual(x, want); }
      else assert.equal(r.getrandbits(n), want);
    }
  });
}
