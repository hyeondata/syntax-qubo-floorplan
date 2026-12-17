import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pySetOrder } from '../src/browser/pyset.ts';

test('set(정수 목록)의 반복 순서가 파이썬과 같음', () => {
  const cases = JSON.parse(fs.readFileSync(new URL('../tests/fixtures/browser/pyset.json', import.meta.url), 'utf8'));
  for (const [xs, want] of cases) assert.deepEqual(pySetOrder(xs), want, JSON.stringify(xs));
});
