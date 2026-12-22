import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Ledger } from '../src/ledger.js';
import { Docket, KEEP, LIMITS } from '../src/docket.js';

const DAY = 86400000;
function fresh({ open = true } = {}) {
  const raw = new DatabaseSync(':memory:');
  let t = 1_800_000_000_000;
  const clock = { now: () => t, tick: (ms) => { t += ms; } };
  const db = {
    all: (q, ...a) => raw.prepare(q).all(...a),
    one: (q, ...a) => raw.prepare(q).get(...a),
    run: (q, ...a) => { raw.prepare(q).run(...a); },
  };
  const D = new Docket(db, new Ledger(db, clock.now), clock.now);
  if (open) D.open = true;
  return { D, db, clock };
}
const paper = {
  argument: 'Does toilet paper go over or under?',
  mine: "Over. It's not a cave.",
  theirs: 'Under keeps the cat from unrolling the whole thing.',
  name: 'Captain Over',
};

test('it takes nothing until the owner opens it', () => {
  const { D } = fresh({ open: false });
  assert.equal(D.open, false);
  assert.deepEqual(D.file(paper, 'a', 'k'), { ok: false, error: 'closed' });
  assert.equal(D.list().length, 0);
  D.open = true;
  assert.equal(D.file(paper, 'a', 'k').ok, true);
  D.open = false;
  assert.equal(D.file(paper, 'a', 'k').error, 'closed');
});

test('a filed case gets a number and shows up for the owner', () => {
  const { D } = fresh();
  assert.deepEqual(D.file(paper, 'a', 'k1'), { ok: true, no: 1 });
  assert.deepEqual(D.file({ ...paper, name: '' }, 'b', 'k2'), { ok: true, no: 2 });
  const [second, first] = D.list();
  assert.equal(second.no, 2);
  assert.deepEqual({ ...first }, { no: 1, ...paper, at: 1_800_000_000_000, kept: false });
});

test('a number is never used twice', () => {
  const { D } = fresh();
  D.file(paper, 'a', 'k');
  D.toss(1);
  assert.equal(D.file(paper, 'a', 'k').no, 2);
});

test('nobody files without the other side, and copying your own does not count', () => {
  const { D } = fresh();
  assert.deepEqual(D.file({ ...paper, theirs: 'No.' }, 'a', 'k'), { ok: false, error: 'short', field: 'theirs', min: LIMITS.theirs.min });
  assert.equal(D.file({ ...paper, theirs: '' }, 'a', 'k').field, 'theirs');
  assert.equal(D.file({ ...paper, theirs: 'over, it’s NOT a cave!!' }, 'a', 'k').error, 'same');
  assert.equal(D.file({}, 'a', 'k').field, 'argument');
  assert.equal(D.file(null, 'a', 'k').ok, false);
});

test('too long is refused, not cut', () => {
  const { D } = fresh();
  assert.deepEqual(D.file({ ...paper, argument: 'x'.repeat(141) }, 'a', 'k'), { ok: false, error: 'long', field: 'argument', max: 140 });
  assert.equal(D.file({ ...paper, argument: '🧻'.repeat(140) }, 'a', 'k').ok, true); // counted the way people count
});

test('text comes out as one plain line', () => {
  const { D } = fresh();
  D.file({ ...paper, argument: ' Over\n\tor \u202eunder\u200b,\u0000 honestly? ' }, 'a', 'k');
  assert.equal(D.list()[0].argument, 'Over or under, honestly?');
});

test('links, emails and phone numbers stay out', () => {
  const { D } = fresh();
  for (const theirs of ['see https://evil.example/x', 'go to cheapviews.com now', 'write me at a.b@mail.org please', 'call (555) 010-0199 ext', '+1 555-010-0199 is mine']) {
    assert.deepEqual(D.file({ ...paper, theirs }, 'a', 'k'), { ok: false, error: 'private', field: 'theirs' }, theirs);
  }
  for (const argument of ['Is 1,000,000,000 grains of sand a heap?', 'Is a 12 oz steak small in 2026?', 'Is Dr. Pepper a cola? I say no.', 'Is it soup.or stew, honestly?']) {
    assert.equal(D.file({ ...paper, argument }, argument, 'k').ok, true, argument);
  }
});

test('somebody who is hurting gets help, and nothing they wrote is kept', () => {
  const { D } = fresh();
  for (const mine of ['I want to die', 'thinking about suicide', 'I keep hurting myself', "I'm going to kill myself", 'i wanna die honestly']) {
    assert.deepEqual(D.file({ ...paper, mine }, 'a', 'k'), { ok: false, error: 'hurting' }, mine);
  }
  assert.equal(D.list().length, 0);
  for (const mine of ['My wife will kill me if I say under.', 'This is the hill I want to die on.', 'I bet my life savings on over.']) {
    assert.equal(D.file({ ...paper, mine }, 'a', 'k').ok, true, mine);
  }
});

test('five a day each, and the day passes', () => {
  const { D, clock } = fresh();
  for (let i = 0; i < LIMITS.perPerson; i++) assert.equal(D.file(paper, 'a', 'k').ok, true);
  assert.equal(D.file(paper, 'a', 'k').error, 'enough');
  assert.equal(D.file(paper, 'b', 'k').ok, true);
  clock.tick(DAY + 1);
  assert.equal(D.file(paper, 'a', 'k').ok, true);
});

test('a flood stops at the daily limit', () => {
  const { D, clock } = fresh();
  for (let i = 0; i < LIMITS.perDay; i++) assert.equal(D.file(paper, `p${i}`, 'k').ok, true);
  assert.equal(D.file(paper, 'late', 'k').error, 'full');
  clock.tick(DAY + 1);
  assert.equal(D.file(paper, 'late', 'k').ok, true);
});

test('only the key it was filed with takes it back', () => {
  const { D } = fresh();
  D.file(paper, 'a', 'right');
  assert.equal(D.takeBack(1, 'wrong'), false);
  assert.equal(D.takeBack(1, ''), false);
  assert.equal(D.takeBack(2, 'right'), false);
  assert.equal(D.takeBack(1, 'right'), true);
  assert.equal(D.list().length, 0);
});

test('kept cases come first, and everything goes after 90 days', () => {
  const { D, clock } = fresh();
  assert.equal(D.due(), null);
  D.file(paper, 'a', 'k');
  clock.tick(1000);
  D.file(paper, 'b', 'k');
  D.keep(1);
  assert.deepEqual(D.list().map((c) => c.no), [1, 2]);
  assert.equal(D.due(), 1_800_000_000_000 + KEEP);
  clock.tick(KEEP - 1000);
  D.sweep();
  assert.deepEqual(D.list().map((c) => c.no), [2]);
  clock.tick(1000);
  D.sweep();
  assert.equal(D.list().length, 0);
});

test('nothing about who filed it is written down', () => {
  const { D, db } = fresh();
  D.file(paper, 'some-scrambled-address', 'hash');
  assert.equal(JSON.stringify(db.all('SELECT * FROM docket')).includes('some-scrambled-address'), false);
});
