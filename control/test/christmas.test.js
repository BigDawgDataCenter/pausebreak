import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Ledger } from '../src/ledger.js';
import { BY_ID, CHRISTMAS, EARN, REWARDS, STOCKING, inSeason, lineOf, publicRewards, stockingLine } from '../src/rewards.js';

function fresh(at = CHRISTMAS.from + 3600_000) {
  const raw = new DatabaseSync(':memory:');
  let t = at;
  let r = 0;
  const clock = { now: () => t, tick: (ms) => { t += ms; }, at: (ms) => { t = ms; } };
  const db = {
    all: (q, ...a) => raw.prepare(q).all(...a),
    one: (q, ...a) => raw.prepare(q).get(...a),
    run: (q, ...a) => { raw.prepare(q).run(...a); },
  };
  const random = () => { r = (r * 9301 + 49297) % 233280; return r / 233280; };
  return { L: new Ledger(db, clock.now, random), clock, db };
}
const ann = { user_id: '111', login: 'ann', display_name: 'Ann' };
const bob = { user_id: '222', login: 'bob', display_name: 'Bob' };
const XMAS = ['present', 'bells', 'snow'];
const ids = (t) => publicRewards(t).map((r) => r.id);

test('the Christmas rewards come and go by the clock, everything else stays', () => {
  assert.deepEqual(REWARDS.filter((r) => r.season).map((r) => r.id), XMAS);
  const rest = REWARDS.filter((r) => !r.season).map((r) => r.id);
  assert.deepEqual(ids(CHRISTMAS.from - 1), rest);
  assert.deepEqual(ids(CHRISTMAS.from), [...XMAS, ...rest]);
  assert.deepEqual(ids(CHRISTMAS.until - 1), [...XMAS, ...rest]);
  assert.deepEqual(ids(CHRISTMAS.until), rest);
  const [first, last] = [publicRewards(CHRISTMAS.from)[0], publicRewards(CHRISTMAS.from).at(-1)];
  assert.deepEqual([first.season, first.until], ['christmas', CHRISTMAS.until]);
  assert.deepEqual([last.season, last.until], [null, null]);
  // goober's !rewards fits twelve
  assert.ok(ids(CHRISTMAS.from).length <= 12);
});

test('out of season nobody can redeem them, but the owner can test them', () => {
  for (const at of [CHRISTMAS.from - 1000, CHRISTMAS.until]) {
    const { L } = fresh(at);
    for (const id of XMAS) {
      assert.equal(L.redeem(ann, id, null, { live: true }).error, 'unknown_reward');
      assert.equal(L.redeem(ann, id, null, { live: true, admin: true }).error, 'unknown_reward');
      const r = L.redeem(ann, id, null, { admin: true, test: true });
      assert.equal(r.ok, true);
      assert.equal(r.fx.test, true);
    }
    assert.equal(L.feed().length, 0);
  }
});

test('a present has somebody in it: the picture, the tape and the chat agree on who', () => {
  const { L, clock } = fresh();
  L.touch(ann); L.add('111', 10_000);
  const cast = BY_ID.present.inside;
  const seen = [];
  for (let i = 0; i < 40; i += 1) {
    const { ok, fx } = L.redeem(ann, 'present', null, { live: true });
    assert.equal(ok, true);
    const who = cast.find((c) => c.id === fx.who);
    assert.ok(who, `${fx.who} is in the cast`);
    assert.ok(Number.isInteger(fx.take) && fx.take >= 1 && fx.take <= who.lines);
    assert.equal(fx.line, `unwrapped ${who.name}`);
    assert.equal(lineOf(BY_ID.present, L.feed(1)[0].choice), fx.line);
    assert.ok(!seen.slice(-2).includes(fx.who), 'nobody is back within two presents');
    seen.push(fx.who);
    clock.tick(60_000);
  }
  assert.equal(new Set(seen).size, cast.length, 'everybody gets a turn');
  assert.equal(L.redeem(bob, 'snow', null, { live: true }).fx.who, undefined);
});

test('the stocking: once each, for people who say something, only in the season', () => {
  const { L, clock } = fresh();
  const found = [];
  const hear = (name) => found.push(name);
  assert.equal(L.activity([{ ...bob, kind: 'present' }], true, hear), EARN.present);
  assert.deepEqual(found, [], 'nobody quiet is called out');
  assert.equal(L.activity([{ ...ann, kind: 'chat' }], true, hear), EARN.chat + STOCKING.points);
  assert.equal(L.viewer('111').points, EARN.welcome + EARN.chat + STOCKING.points);
  clock.tick(120_000);
  assert.equal(L.activity([{ ...ann, kind: 'chat' }, { ...bob, kind: 'chat' }], true, hear), 2 * EARN.chat + STOCKING.points);
  assert.deepEqual(found, ['Ann', 'Bob']);
  assert.equal(L.stocking('111'), 0);
  clock.at(CHRISTMAS.until);
  L.touch({ user_id: '333', login: 'cy', display_name: 'Cy' });
  assert.equal(L.stocking('333'), 0);
  assert.equal(L.activity([{ ...ann, kind: 'chat' }], false, hear), 0, 'nothing off air');
});

test('erasing somebody erases the mark of their stocking', () => {
  const { L, db } = fresh();
  L.touch(ann);
  assert.equal(L.stocking('111'), STOCKING.points);
  L.forget('111');
  assert.equal(db.all("SELECT k FROM kv WHERE k LIKE '%111%'").length, 0);
  L.touch(ann);
  assert.equal(L.stocking('111'), 0, 'one stocking each, also for who erased everything');
  L.optOut('111');
  assert.equal(L.activity([{ ...ann, kind: 'chat' }], true), 0, 'opted out: no stocking either');
});

test('what goober says about stockings fits in one line', () => {
  assert.equal(stockingLine(['Ann']), 'Merry Christmas, Ann! There were 250 points in your stocking. Try !redeem present');
  assert.match(stockingLine(['Ann', 'Bob']), /^Merry Christmas, Ann and Bob! There were 250 points in your stockings\./);
  assert.match(stockingLine(['Ann', 'Bob', 'Cy']), /^Merry Christmas, Ann, Bob and Cy!/);
  const crowd = Array.from({ length: 400 }, (_, i) => `a_twitch_name_of_25_chars${i % 10}`);
  assert.match(stockingLine(crowd), / and 395 more! /);
  assert.ok(stockingLine(crowd).length < 400);
});

test('every line somebody can say is in the overlay, with its voice and pictures', () => {
  const site = new URL('../../src/assets/', import.meta.url);
  const js = readFileSync(new URL('js/overlay-xmas.js', site), 'utf8');
  for (const { id, lines } of BY_ID.present.inside) {
    const said = new RegExp(`^    ${id}: \\[$([\\s\\S]*?)^    \\],$`, 'm').exec(js);
    assert.ok(said, `${id} has lines in overlay-xmas.js`);
    assert.equal(said[1].trim().split('\n').length, lines, `${id}: as many lines as the station picks from`);
    assert.ok(statSync(new URL(`xmas/${id}.webp`, site)).size > 10_000);
    for (let i = 1; i <= lines; i += 1) assert.ok(statSync(new URL(`xmas/${id}-${i}.ogg`, site)).size > 2_000);
  }
  assert.ok(inSeason({}, 0));
});
