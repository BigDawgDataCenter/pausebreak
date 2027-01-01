import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { BODY, door, group, makeRoom, readBody, visitor } from '../src/door.js';
import { Ledger } from '../src/ledger.js';

const from = (ip, path = '/api/status', init = {}) => new Request(`https://desk.test${path}`, { ...init, headers: { 'cf-connecting-ip': ip, ...init.headers } });

test('one home counts as one visitor', () => {
  assert.equal(visitor(from('203.0.113.9')), '203.0.113.9');
  assert.equal(visitor(from('2001:db8:1:2::5')), visitor(from('2001:0DB8:1:2:ffff:1:2:3')));
  assert.notEqual(visitor(from('2001:db8:1:2::5')), visitor(from('2001:db8:1:3::5')));
  assert.equal(visitor(from('2001:db8::1')), '2001:db8:0:0');
});

test('too many calls from one address stop at the door, and the staff counts apart', async () => {
  const seen = [];
  const env = { OPEN_LIMIT: { limit: async ({ key }) => { seen.push(key); return { success: !key.startsWith('open') }; } } };
  const r = await door(from('203.0.113.9'), env);
  assert.equal(r.status, 429);
  assert.ok(await door(from('203.0.113.9', '/api/bot/activity'), env) instanceof Request);
  assert.deepEqual(seen, ['open:203.0.113.9', 'staff:203.0.113.9']);
  assert.deepEqual(['/auth/login', '/ws/overlay', '/ws/bot', '/api/removed', '/api/crowd', '/api/rewards', '/api/docket/back'].map(group), ['slow', 'slow', 'staff', 'staff', 'staff', 'open', 'docket']);
  assert.ok(await door(from('1.2.3.4'), { OPEN_LIMIT: { limit: async () => { throw new Error('down'); } } }) instanceof Request);
});

test('a body that is too big is refused, also one that hides its size', async () => {
  const chunks = (n) => new ReadableStream({ start(c) { for (let i = 0; i < n; i++) c.enqueue(new Uint8Array(65536)); c.close(); } });
  assert.equal((await door(from('1.2.3.4', '/api/docket', { method: 'POST', body: chunks(5), duplex: 'half' }), {})).status, 413);
  assert.equal(await readBody(from('1.2.3.4', '/', { method: 'POST', body: 'x', headers: { 'content-length': String(BODY + 1) } })), null);
  const ok = await door(from('1.2.3.4', '/api/docket', { method: 'POST', body: '{"a":"é"}', headers: { origin: 'https://pausebreak.live' } }), {});
  assert.deepEqual(await ok.json(), { a: 'é' });
  assert.equal(ok.headers.get('origin'), 'https://pausebreak.live');
});

test('unfinished logins go after ten minutes and never pile up', () => {
  const d = new DatabaseSync(':memory:');
  const db = { all: (q, ...a) => d.prepare(q).all(...a), one: (q, ...a) => d.prepare(q).get(...a), run: (q, ...a) => { d.prepare(q).run(...a); } };
  let now = 1000000;
  const l = new Ledger(db, () => now);
  l.set('paused', true);
  l.set('oauth:old', { at: now });
  now += 600001;
  for (let i = 0; i < 20; i++) l.set(`oauth:${i}`, { at: now + i });
  l.sweepLogins(5, 600000);
  assert.deepEqual(db.all("SELECT k FROM kv WHERE k LIKE 'oauth:%' ORDER BY k").map((r) => r.k), ['oauth:16', 'oauth:17', 'oauth:18', 'oauth:19']);
  assert.equal(l.get('paused'), true);
});

test('a full house makes room at the address that has the most open, never at OBS', () => {
  assert.equal(makeRoom([['overlay', 'a:obs'], ['overlay', 'a:x'], ['overlay', 'a:y'], ['overlay', 'a:x']]), 1);
  assert.equal(makeRoom([['overlay', 'a:obs'], ['overlay', 'a:x'], ['overlay', 'a:y']]), -1); // a crowd from as many addresses: nobody leaves
});
