import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { HAD, Ledger, SESSIONS, cleanUser } from '../src/ledger.js';
import { EARN, REWARDS } from '../src/rewards.js';

function fresh() {
  const raw = new DatabaseSync(':memory:');
  let t = 1_800_000_000_000;
  const clock = { now: () => t, tick: (ms) => { t += ms; } };
  const db = {
    all: (q, ...a) => raw.prepare(q).all(...a),
    one: (q, ...a) => raw.prepare(q).get(...a),
    run: (q, ...a) => { raw.prepare(q).run(...a); },
  };
  return { L: new Ledger(db, clock.now), clock };
}
const ann = { user_id: '111', login: 'ann', display_name: 'Ann' };
const bob = { user_id: '222', login: 'bob', display_name: 'Bob' };

test('first sight gives the welcome bonus once', () => {
  const { L } = fresh();
  L.touch(ann); L.touch(ann);
  assert.equal(L.viewer('111').points, EARN.welcome);
});

test('chat points are capped to once a minute and only while live', () => {
  const { L, clock } = fresh();
  L.activity([{ ...ann, kind: 'chat' }], false);
  assert.equal(L.viewer('111').points, EARN.welcome);
  L.activity([{ ...ann, kind: 'chat' }, { ...ann, kind: 'chat' }], true);
  assert.equal(L.viewer('111').points, EARN.welcome + EARN.chat);
  clock.tick(61_000);
  L.activity([{ ...ann, kind: 'chat' }], true);
  assert.equal(L.viewer('111').points, EARN.welcome + 2 * EARN.chat);
});

test('presence pays every five minutes', () => {
  const { L, clock } = fresh();
  L.activity([{ ...ann, kind: 'present' }], true);
  clock.tick(60_000);
  L.activity([{ ...ann, kind: 'present' }], true);
  clock.tick(300_000);
  L.activity([{ ...ann, kind: 'present' }], true);
  assert.equal(L.viewer('111').points, EARN.welcome + 2 * EARN.present);
});

test('junk users are ignored', () => {
  assert.equal(cleanUser({ user_id: 'x', login: 'ann' }), null);
  assert.equal(cleanUser({ user_id: '1', login: 'Bad Name!' }), null);
  assert.equal(cleanUser({ user_id: '1', login: 'ann', display_name: '<b>' }).display_name, 'ann');
  const { L } = fresh();
  assert.equal(L.activity([{ user_id: 'nope' }, null, 5], true), 0);
});

test('redeem spends points, sets a cooldown, and logs it', () => {
  const { L, clock } = fresh();
  const r = L.redeem(ann, 'key', null, { live: true });
  assert.equal(r.ok, true);
  assert.equal(r.points, EARN.welcome - 100);
  assert.equal(r.fx.by, 'Ann');
  clock.tick(5000);
  L.add('222', 0); L.touch(bob); L.add('222', 1000);
  const again = L.redeem(bob, 'key', null, { live: true });
  assert.equal(again.error, 'cooldown');
  assert.ok(again.wait > 0 && again.wait <= 30);
  assert.equal(L.feed().length, 1);
});

test('redeem refuses offline, paused, poor, unknown and fast presses', () => {
  const { L, clock } = fresh();
  assert.equal(L.redeem(ann, 'key', null, { live: false }).error, 'offline');
  L.set('paused', true);
  assert.equal(L.redeem(ann, 'key', null, { live: true }).error, 'paused');
  L.set('paused', false);
  assert.equal(L.redeem(ann, 'pausebreak', null, { live: true }).error, 'not_enough_points');
  assert.equal(L.redeem(ann, 'nope', null, { live: true }).error, 'unknown_reward');
  assert.equal(L.redeem(ann, 'rimshot', null, { live: true }).ok, true);
  clock.tick(1000);
  assert.equal(L.redeem(ann, 'applause', null, { live: true }).error, 'slow_down');
});

test('name in lights only takes a listed line', () => {
  const { L } = fresh();
  L.touch(ann); L.add('111', 1000);
  assert.equal(L.redeem(ann, 'lights', 'say something rude', { live: true }).error, 'needs_choice');
  const r = L.redeem(ann, 'lights', '5', { live: true });
  assert.equal(r.ok, true);
  assert.equal(r.fx.line, REWARDS.find((x) => x.id === 'lights').choices[4]);
});

test('admin tests are free and skip the gates', () => {
  const { L } = fresh();
  L.set('paused', true);
  const r = L.redeem(ann, 'pausebreak', null, { admin: true, test: true, live: false });
  assert.equal(r.ok, true);
  assert.equal(r.points, EARN.welcome);
  assert.equal(r.fx.test, true);
});

test('owner test fires stay off the public tape', () => {
  const { L, clock } = fresh();
  assert.equal(L.redeem(ann, 'key', null, { admin: true, test: true, source: 'test' }).ok, true);
  assert.equal(L.redeem(ann, 'rimshot', null, { admin: true, test: true }).ok, true); // test flag alone is enough
  assert.equal(L.feed().length, 0);
  clock.tick(60_000);
  assert.equal(L.redeem(bob, 'rimshot', null, { live: true, source: 'chat' }).ok, true);
  assert.deepEqual(L.feed().map((f) => f.display_name), ['Bob']);
});

test('leaderboard, rank and forget', () => {
  const { L } = fresh();
  L.touch(ann); L.touch(bob); L.add('222', 50);
  assert.deepEqual(L.leaderboard().map((r) => r.login), ['bob', 'ann']);
  assert.equal(L.rank('111'), 2);
  L.saveSession('h', ann);
  L.forget('111');
  assert.equal(L.viewer('111'), undefined);
  assert.equal(L.session('h'), null);
});

test('sessions expire', () => {
  const { L, clock } = fresh();
  L.saveSession('h', ann, 1);
  assert.equal(L.session('h').login, 'ann');
  clock.tick(86_400_001);
  assert.equal(L.session('h'), null);
});

test('erasing yourself and coming back is no second welcome, for 90 days', () => {
  const { L, clock } = fresh();
  L.touch(ann);
  for (let i = 0; i < 3; i++) {
    if (i % 2) { L.optOut('111'); L.optIn('111'); } else L.forget('111');
    L.activity([{ ...ann, kind: 'chat' }, { ...ann, kind: 'present' }], true);
    assert.equal(L.viewer('111').points, 0, 'and no points for coming back quickly');
  }
  L.touch(bob);
  assert.equal(L.viewer('222').points, EARN.welcome);
  L.forget('111');
  assert.equal(L.due(), clock.now() + HAD);
  clock.tick(HAD);
  L.sweep();
  assert.equal(L.due(), null, 'the note is gone');
  assert.equal(L.touch(ann).points, EARN.welcome);
});

test('a reward that is only a word JavaScript knows is no reward', () => {
  const { L } = fresh();
  for (const id of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) assert.equal(L.redeem(ann, id, 1, { live: true }).error, 'unknown_reward');
});

test('one viewer keeps ten logins open, the newest', () => {
  const { L, clock } = fresh();
  for (let i = 0; i < SESSIONS + 3; i++) { L.saveSession(`h${i}`, ann); clock.tick(1); }
  L.saveSession('bob', bob);
  assert.equal(L.db.one('SELECT COUNT(*) AS n FROM sessions').n, SESSIONS + 1);
  assert.ok(!L.session('h2') && L.session('h3') && L.session('bob'));
});
