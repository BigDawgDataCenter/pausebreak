import test from 'node:test';
import assert from 'node:assert/strict';
import { inTime } from '../src/patience.js';

const after = (ms, bad) => new Promise((ok, no) => setTimeout(bad ? no : ok, ms));

test('a quick helper is waited for, a slow one is not', async () => {
  assert.equal(await inTime(after(5), 200), true);
  const t = Date.now();
  assert.equal(await inTime(after(1000), 40), false);
  assert.ok(Date.now() - t < 500);
});

test('a helper that fails never breaks the answer', async () => {
  assert.equal(await inTime(after(5, true), 200), true);
  assert.equal(await inTime(after(60, true), 10), false);
  await after(80);
});
