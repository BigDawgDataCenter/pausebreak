import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Clock, KEEP, ahead, fits, clockCall } from '../src/clock.js';

const WINTER = Date.parse('2027-01-02T23:30:00Z');
const SUMMER = Date.parse('2027-07-02T23:30:00Z');
const montana = { timezone: 'America/Denver', asn: 7922 };

test('a clock in New York does not fit an address in Montana', () => {
  assert.equal(fits('America/New_York', montana, WINTER), false);
  assert.equal(fits('America/Denver', montana, WINTER), true);
  assert.equal(fits('America/Boise', montana, WINTER), true); // another name, the same time
});
test('zones count by what the clock shows that day', () => {
  assert.equal(fits('America/Phoenix', montana, WINTER), true);
  assert.equal(fits('America/Phoenix', montana, SUMMER), false);
  assert.equal(ahead('Asia/Kolkata', WINTER), 330);
  assert.equal(ahead('Pacific/Kiritimati', WINTER), 840);
});
test('Apple and Cloudflare relays, hidden zones and nonsense are not counted', () => {
  for (const asn of [13335, 36183, 54113]) assert.equal(fits('America/New_York', { ...montana, asn }, WINTER), null);
  for (const z of ['UTC', 'Etc/GMT+5', '', 'Mars/Base', '<script>', 'x'.repeat(200)]) assert.equal(fits(z, montana, WINTER), null, z);
  assert.equal(fits('Atlantic/Reykjavik', montana, WINTER), null); // a privacy mode, not a trip to Iceland
  assert.equal(fits('Atlantic/Reykjavik', { asn: 1, timezone: 'Atlantic/Reykjavik' }, WINTER), true);
  assert.equal(fits('America/New_York', undefined, WINTER), null);
  assert.equal(fits('America/New_York', { asn: 1 }, WINTER), null);
});

function fresh() {
  const raw = new DatabaseSync(':memory:');
  let t = WINTER;
  const db = { all: (q, ...a) => raw.prepare(q).all(...a), one: (q, ...a) => raw.prepare(q).get(...a), run: (q, ...a) => { raw.prepare(q).run(...a); } };
  return { C: new Clock(db, () => t), raw, tick: (ms) => { t += ms; } };
}
const days = (C) => C.read().days.map((d) => ({ ...d }));

test('it keeps two numbers a day, and nothing else', () => {
  const { C, raw } = fresh();
  C.count(true); C.count(true); C.count(false);
  assert.deepEqual(days(C), [{ day: '2027-01-02', fit: 2, off: 1 }]);
  assert.deepEqual(raw.prepare('PRAGMA table_info(clock)').all().map((c) => c.name), ['day', 'fit', 'off']);
});
test('a day goes after 90 days', () => {
  const { C, tick } = fresh();
  assert.equal(C.due(), null);
  C.count(false);
  tick(KEEP - 1000);
  assert.equal(days(C).length, 1);
  tick(86400000);
  assert.ok(C.due() <= WINTER + KEEP + 86400000);
  assert.deepEqual(days(C), []);
});
test('only our own sites count, and the answer never says what we saw', async () => {
  const seen = [];
  const station = { clock: async (fit) => { seen.push(fit); } };
  const ask = (origin, zone, method = 'POST') => {
    const r = new Request('https://x/api/clock', { method, headers: origin ? { origin } : {}, ...(method === 'POST' ? { body: zone } : {}) });
    return clockCall(r, station, montana);
  };
  for (const r of [await ask('https://coffeezoomer.com', 'America/New_York'), await ask('https://www.pausebreak.live', 'America/Denver'), await ask('https://evil.example', 'America/New_York'),
    await ask('', 'America/New_York'), await ask('https://coffeezoomer.com', 'UTC'), await ask('https://coffeezoomer.com', '', 'GET')]) {
    assert.equal(r.status, 204);
    assert.equal(await r.text(), '');
  }
  assert.deepEqual(seen, [false, true]);
});
