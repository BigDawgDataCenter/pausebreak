import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Clock, KEEP, ahead, fits, clockCall, FAR, tells, together } from '../src/clock.js';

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
  const station = { clock: async (fit, names) => { assert.equal(names, null); seen.push(fit); } };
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

const honest = { zone: 'America/Denver', ahead: -420, robot: false, fake: false };
const here = { ...montana, country: 'US', clientTcpRtt: 30 };
test('every tell shows on its own, and an ordinary visitor has none', () => {
  assert.deepEqual(tells(honest, here, WINTER), { mask: false, robot: false, phone: false, far: false });
  assert.equal(tells({ ...honest, ahead: -300 }, here, WINTER).mask, true);
  assert.equal(tells({ ...honest, robot: true }, here, WINTER).robot, true);
  assert.equal(tells({ ...honest, fake: true }, here, WINTER).phone, true);
  assert.equal(tells(honest, { ...here, clientTcpRtt: FAR }, WINTER).far, true);
  assert.equal(tells(honest, { ...here, clientTcpRtt: 0, clientQuicRtt: FAR }, WINTER).far, true);
});
test('what can\'t be told is no tell', () => {
  assert.equal(tells({ zone: 'Mars/Base', ahead: 3 }, here, WINTER).mask, null);
  assert.equal(tells({ zone: 'Atlantic/Reykjavik', ahead: 0 }, here, WINTER).mask, false); // the privacy mode agrees with itself
  assert.deepEqual(tells({ zone: 5, ahead: '1', robot: 'yes', fake: 1 }, undefined, WINTER), { mask: null, robot: null, phone: null, far: null });
  for (const p of [{ asn: 13335 }, { country: 'KE' }, { clientTcpRtt: undefined }]) assert.equal(tells(honest, { ...here, clientTcpRtt: 400, ...p }, WINTER).far, null);
});
test('a faked zone is one tell, not two', () => {
  assert.equal(together(false, { mask: true }), 1);
  assert.equal(together(false, { mask: null, robot: true, phone: true, far: true }), 4);
  assert.equal(together(null, { mask: false }), 0);
});
test('the day shows each tell and how many came together, and it all goes after 90 days', async () => {
  const { C, raw, tick } = fresh();
  const station = { clock: async (fit, names) => C.count(fit, names) };
  const send = (body, place = here) => clockCall(new Request('https://x/api/clock', { method: 'POST', headers: { origin: 'https://coffeezoomer.com' }, body: typeof body === 'string' ? body : JSON.stringify(body) }), station, place);
  const phx = { zone: 'America/Phoenix', ahead: -420, robot: false, fake: false }; // the same time all year, so this works on any day
  const at = { ...here, timezone: 'America/Phoenix' };
  await send(phx, at);
  await send({ ...phx, ahead: -300, robot: true, fake: true }, { ...at, clientTcpRtt: 300 });
  await send({ ...phx, robot: true }, { ...at, timezone: 'Asia/Tokyo' });
  for (const bad of ['{', '{"zone":', 'null', '{}'.repeat(200)]) assert.equal((await send(bad)).status, 204);
  assert.deepEqual(days(C), [{ day: '2027-01-02', fit: 2, off: 1, far: 1, mask: 1, n0: 1, n2: 1, n3: 1, phone: 1, robot: 2 }]);
  assert.deepEqual(raw.prepare('PRAGMA table_info(tell)').all().map((c) => c.name), ['day', 'name', 'n']);
  tick(KEEP + 86400000);
  assert.deepEqual(days(C), []);
});
