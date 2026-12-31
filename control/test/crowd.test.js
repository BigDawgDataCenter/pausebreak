import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Ledger } from '../src/ledger.js';
import { Crowd, ageWord, cleanFacts, nightOf } from '../src/crowd.js';

const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const SHOW = Date.parse('2026-12-22T20:00:00-05:00'); // a Tuesday, 8 PM Eastern
const ann = { user_id: '111', login: 'ann', display_name: 'Ann' };
const bob = { user_id: '222', login: 'bob', display_name: 'Bob' };

function fresh(before) {
  const raw = new DatabaseSync(':memory:');
  let t = SHOW;
  const clock = { now: () => t, tick: (ms) => { t += ms; } };
  const db = {
    all: (q, ...a) => raw.prepare(q).all(...a),
    one: (q, ...a) => raw.prepare(q).get(...a),
    run: (q, ...a) => { raw.prepare(q).run(...a); },
  };
  const L = new Ledger(db, clock.now);
  if (before) before(L, clock);
  const C = new Crowd(db, L, clock.now, ['pausebreaktv']);
  let n = 0;
  const send = (b) => C.report({ id: `b${++n}`, at: clock.now(), live: true, ...b });
  const everything = () => JSON.stringify(['crowd', 'facts', 'owners', 'nights', 'minutes', 'pitches', 'bots', 'cases', 'removed', 'removed_days', 'viewers', 'kv'].map((x) => db.all(`SELECT * FROM ${x}`)));
  return { L, C, db, clock, send, everything };
}

test('a show belongs to the Eastern date it begins on, and before 4 AM that is still last night', () => {
  assert.equal(nightOf(SHOW), '2026-12-22');
  assert.equal(nightOf(Date.parse('2026-12-23T01:30:00-05:00')), '2026-12-22');
  assert.equal(nightOf(Date.parse('2026-12-23T04:30:00-05:00')), '2026-12-23');
  assert.equal(nightOf(Date.parse('2026-07-04T20:00:00-04:00')), '2026-07-04');
});

test('new, then back again: nights add up once each', () => {
  const { C, clock, send } = fresh();
  send({ people: [{ ...ann, minutes: 5, msgs: 2, laughs: 1 }, { ...bob, minutes: 5 }] });
  clock.tick(5 * 60000);
  send({ people: [{ ...ann, minutes: 5, msgs: 1 }] });
  let r = C.read();
  assert.deepEqual([r.nights[0].people, r.nights[0].fresh, r.nights[0].back, r.nights[0].talkers], [2, 2, 0, 1]);
  clock.tick(DAY);
  send({ people: [{ ...ann, minutes: 3 }] });
  r = C.read();
  assert.deepEqual([r.nights[0].night, r.nights[0].people, r.nights[0].fresh, r.nights[0].back, r.nights[0].talkers], ['2026-12-23', 1, 0, 1, 0]);
  const a = r.people.find((p) => p.login === 'ann');
  assert.deepEqual([a.nights, a.talk_nights, a.msgs, a.laughs, a.minutes, a.seen], [2, 1, 3, 1, 13, ['2026-12-22', '2026-12-23']]);
});

test('the same report twice is counted once', () => {
  const { C, send } = fresh();
  send({ id: 'same', people: [{ ...ann, msgs: 4 }] });
  assert.equal(send({ id: 'same', people: [{ ...ann, msgs: 4 }] }).ok, true);
  assert.equal(C.read().people[0].msgs, 4);
});

test('what people say is never stored, even if a report carried it', () => {
  const { send, everything } = fresh();
  send({
    people: [{ ...ann, msgs: 1, text: 'SECRETWORDS', first: { at: SHOW, words: 2, question: true, text: 'SECRETWORDS' } }],
    minutes: [{ at: SHOW / 60000, msgs: 1, text: 'SECRETWORDS' }],
    facts: [{ ...ann, since: '2011-03-04T00:00:00Z', email: 'SECRETWORDS' }],
  });
  assert.ok(!everything().includes('SECRETWORDS'));
});

test('night and minute rows hold no ID and no name', () => {
  const { db, send } = fresh();
  const five = Array.from({ length: 5 }, (_, i) => ({ user_id: `900${i}`, login: `viewer${i}`, display_name: `Viewer${i}` }));
  send({ people: five.map((p) => ({ ...p, msgs: 1 })), minutes: [{ at: SHOW / 60000, msgs: 5, talkers: 5 }] });
  send({ people: five.map((p) => ({ ...p, minutes: 1 })), facts: five.map((p) => ({ ...p, since: '2015-01-01T00:00:00Z', followers: 10 })) });
  const group = JSON.stringify([db.all('SELECT * FROM nights'), db.all('SELECT * FROM minutes')]).toLowerCase();
  for (const p of five) assert.ok(!group.includes(p.user_id) && !group.includes(p.login));
});

test('public facts: only what Twitch shows, clipped, and gone after 24 hours', () => {
  const { C, clock, send } = fresh();
  send({ people: [{ ...ann, minutes: 1 }] });
  send({ facts: [{ ...ann, display_name: 'ANN', since: '2011-03-04T00:00:00Z', kind: 'affiliate', bio: 'b'.repeat(900), pic: 'javascript:alert(1)', followers: 400, title: 'late night', game: 'World of Warcraft', tags: ['English', '', 7], last: '2026-12-19T01:00:00Z' }] });
  let p = C.read().people[0];
  assert.equal(p.name, 'ANN'); // a changed name is honored
  assert.deepEqual([p.facts.since, p.facts.kind, p.facts.bio.length, p.facts.pic, p.facts.followers, p.facts.tags], [Date.parse('2011-03-04T00:00:00Z'), 'affiliate', 300, '', 400, ['English', '7']]);
  assert.equal(C.due(), clock.now() + DAY);
  clock.tick(DAY);
  p = C.read().people[0];
  assert.equal(p.facts, null);
  assert.equal(p.minutes, 1);
  assert.equal(cleanFacts({ kind: 'boss', followers: 'lots' }).kind, '');
  assert.equal(cleanFacts({ followers: 0 }).followers, 0);
  assert.equal(cleanFacts({}).followers, null);
});

test('goober is asked for facts that are missing or getting old, for people seen lately', () => {
  const { clock, send } = fresh();
  send({ people: [{ ...ann, minutes: 1 }, { ...bob, minutes: 1 }] });
  assert.equal(send({}).want, undefined);
  assert.deepEqual(send({ ask: true }).want.sort(), ['111', '222']);
  assert.deepEqual(send({ ask: true, facts: [{ ...ann, since: '2011-03-04T00:00:00Z' }] }).want, ['222']);
  clock.tick(21 * HOUR);
  assert.deepEqual(send({ ask: true }).want.sort(), ['111', '222']);
  clock.tick(31 * DAY);
  assert.deepEqual(send({ ask: true }).want, []);
});

test('an account Twitch stopped showing loses its facts and is left alone for a day', () => {
  const { C, clock, send } = fresh();
  send({ people: [{ ...ann, minutes: 1 }], facts: [{ ...ann, since: '2011-03-04T00:00:00Z', bio: 'hi' }] });
  assert.deepEqual(send({ ask: true, facts: [{ user_id: '111', gone: true }] }).want, []);
  assert.deepEqual(C.read().people[0].facts, {});
  clock.tick(21 * HOUR);
  assert.deepEqual(send({ ask: true }).want, ['111']);
});

test('opting out erases the person everywhere and keeps them out until they come back', () => {
  const { L, C, db, send, everything } = fresh();
  L.activity([{ ...ann, kind: 'chat' }], true);
  L.redeem(ann, 'key', null, { live: true });
  L.saveSession('h', ann);
  send({ people: [{ ...ann, msgs: 3 }, { ...bob, msgs: 1 }], facts: [{ ...ann, since: '2011-03-04T00:00:00Z', bio: 'hello' }] });
  C.forget('111'); L.optOut('111');
  assert.ok(!/"ann"|"Ann"|hello/.test(everything()));
  assert.equal(db.one('SELECT COUNT(*) AS n FROM redemptions').n, 0);
  assert.equal(L.session('h'), null);
  assert.deepEqual(db.all('SELECT * FROM optout').map((r) => Object.keys(r)), [['user_id', 'at']]);
  // still in chat: nothing comes back
  L.activity([{ ...ann, kind: 'present' }], true);
  assert.deepEqual(send({ people: [{ ...ann, msgs: 9 }], facts: [{ ...ann, bio: 'hello' }] }).out, ['111']);
  assert.equal(L.redeem(ann, 'key', null, { live: true }).error, 'opted_out');
  assert.ok(!/"ann"|hello/.test(everything()));
  assert.equal(C.read().out, 1);
  assert.equal(C.read().nights[0].people, 2); // the room's own numbers stay: nobody is in them
  L.optIn('111');
  send({ people: [{ ...ann, msgs: 1 }] });
  assert.equal(C.read().people.find((p) => p.login === 'ann').msgs, 1);
});

test('90 days after the last visit a person is gone; the nights stay', () => {
  const { C, clock, send } = fresh();
  send({ people: [{ ...ann, msgs: 1 }], minutes: [{ at: SHOW / 60000, msgs: 1 }] });
  assert.equal(C.due(), clock.now() + 90 * DAY);
  clock.tick(90 * DAY);
  C.sweep();
  const r = C.read();
  assert.equal(r.people.length, 0);
  assert.equal(r.nights[0].people, 1);
  assert.equal(r.nights[0].minutes.length, 1);
  assert.equal(C.due(), null);
});

test('people the points desk already knew count as back the next night', () => {
  const { C, L, clock, send } = fresh((led, c) => {
    led.activity([{ ...ann, kind: 'chat' }, { ...bob, kind: 'present' }, { user_id: '1', login: 'pausebreaktv', display_name: 'PauseBreakTV', kind: 'chat' }], true);
    led.touch({ user_id: '333', login: 'cat', display_name: 'Cat' }); // only logged in on the site
    c.tick(DAY);
  });
  assert.deepEqual(C.read().people.map((p) => p.login).sort(), ['ann', 'bob']);
  const first = C.read().nights[0]; // the night before anything was counted still has its headcount
  assert.deepEqual([first.night, first.started, first.people, first.fresh, first.back, first.talkers, first.minutes], ['2026-12-22', SHOW, 2, 2, 0, 1, []]);
  send({ people: [{ ...ann, msgs: 1, first: { at: clock.now(), words: 3, question: true } }, { ...bob, msgs: 1, first: { at: clock.now(), words: 4, question: true } }] });
  const n = C.read().nights[0];
  assert.deepEqual([n.back, n.fresh, n.firsts, n.first_questions, n.first_words], [2, 0, 1, 1, 4]); // Ann had talked before
  const C2 = new Crowd(C.db, L, clock.now); // waking up again does not add them twice
  assert.equal(C2.read().people.find((p) => p.login === 'ann').nights, 2);
  assert.equal(C2.read().nights.length, 2);
});

test('bots and our own second account leave the headcount of the night before anything was counted', () => {
  const { C, send } = fresh((led, c) => {
    led.activity([{ ...ann, kind: 'chat' }, { ...bob, kind: 'present' }, { user_id: '6', login: 'bigdaddydatacenter', display_name: 'BigDaddyDataCenter', kind: 'chat' },
      { user_id: '7', login: 'nightbot', display_name: 'Nightbot', kind: 'present' }], true);
    c.tick(DAY);
  });
  const first = () => { const n = C.read().nights[0]; return [n.night, n.people, n.fresh, n.back, n.talkers]; };
  assert.deepEqual(first(), ['2026-12-22', 4, 4, 0, 2]);
  for (let i = 0; i < 2; i++) send({ skip: ['bigdaddydatacenter'], bots: ['nightbot', 'moobot'] }); // he says it again whenever he starts
  assert.deepEqual(first(), ['2026-12-22', 2, 2, 0, 1]);
  assert.deepEqual(C.read().people.map((p) => p.login).sort(), ['ann', 'bob']);
});

test('a first message, and whether somebody answered it', () => {
  const { C, clock, send } = fresh();
  send({ people: [{ ...ann, msgs: 1, first: { at: SHOW, words: 5, question: true } }], answered: ['111', '222'] });
  send({ answered: ['111'], people: [{ ...bob, msgs: 1, first: { at: SHOW, words: 2 } }] });
  let n = C.read().nights[0];
  assert.deepEqual([n.firsts, n.first_questions, n.first_words, n.answered], [2, 1, 7, 1]);
  clock.tick(HOUR);
  send({ answered: ['222'], people: [{ ...bob, msgs: 1 }] }); // an hour later is not an answer
  n = C.read().nights[0];
  assert.deepEqual([n.firsts, n.answered], [2, 1]);
});

test('chatting between shows counts for the person: no visit, and no show moves', () => {
  const { L, C, clock, send } = fresh();
  const who = (login) => C.read().people.find((p) => p.login === login);
  const show = () => { const n = C.read().nights[0]; return [n.people, n.fresh, n.back, n.talkers, n.firsts]; };
  clock.tick(-29 * HOUR); // Monday, 3 PM: nothing is on
  assert.deepEqual(send({ ask: true, between: [{ ...ann, msgs: 2, laughs: 1 }, { ...bob, commands: 1 }] }).want.sort(), ['111', '222']); // goober looks both up
  let a = who('ann');
  assert.deepEqual([a.nights, a.seen, a.talk_nights, a.first_talk, a.msgs, a.laughs, a.first_seen], [0, [], 0, null, 2, 1, clock.now()]);
  assert.deepEqual(C.read().nights, []);
  assert.deepEqual(C.mine('111').nights, 0);
  clock.tick(29 * HOUR); // her first show, and she stays a minute longer than it does
  send({ people: [{ ...ann, minutes: 5, msgs: 1, first: { at: SHOW, words: 3 } }], between: [{ ...ann, msgs: 4 }] });
  a = who('ann');
  assert.deepEqual([a.nights, a.seen, a.first_talk, a.msgs, a.minutes, a.last_seen], [1, ['2026-12-22'], SHOW, 7, 5, SHOW]);
  assert.deepEqual(show(), [1, 1, 0, 1, 1]); // new, though we knew her name
  clock.tick(DAY);
  send({ people: [{ ...ann, minutes: 5 }] });
  assert.deepEqual(show(), [1, 0, 1, 0, 0]);
  send({ skip: ['ann'] }); // one of ours after all: both shows get their headcount right
  assert.deepEqual(C.read().nights.map((n) => [n.people, n.fresh, n.back, n.talkers]), [[0, 0, 0, 0], [0, 0, 0, 0]]);
  C.forget('222'); L.optOut('222');
  send({ between: [{ ...bob, msgs: 1 }, { ...ad, msgs: 1 }] });
  assert.deepEqual(C.read().people.map((p) => p.login), [ad.login]); // whoever opted out stays out
  assert.equal(C.due(), clock.now() + 90 * DAY);
});

test('a report that arrives late counts for the night it was written, not the one it landed on', () => {
  const { C, clock, send } = fresh();
  clock.tick(9 * HOUR); // 5 AM: the desk was unreachable since the show
  send({ at: SHOW + 60000, people: [{ ...ann, msgs: 1, first: { at: SHOW + 30000, words: 2 } }] });
  const p = C.read().people[0];
  assert.deepEqual([p.seen, p.last_seen, p.first_talk], [['2026-12-22'], SHOW + 60000, SHOW + 30000]);
});

test('a report that waited out a whole day without internet still counts for its own show', () => {
  const { C, clock, send } = fresh();
  const stream = { started: new Date(SHOW).toISOString() };
  clock.tick(26 * HOUR); // he has been trying since the show: first the report that got stuck, then what piled up behind it
  send({ at: SHOW + 2 * MIN, stream, minutes: [{ at: SHOW / MIN, viewers: 3 }] });
  send({ stream, people: [{ ...ann, minutes: 1 }], minutes: [{ at: SHOW / MIN + 1, viewers: 4 }] });
  const { nights, people } = C.read();
  assert.deepEqual(nights.map((n) => [n.night, n.started, n.ended, n.people, n.minutes.length]), [['2026-12-22', SHOW, SHOW + 2 * MIN, 1, 2]]);
  assert.deepEqual(people[0].seen, ['2026-12-22']);
});

// One stream, minute by minute as goober tells it: Twitch only names the start of a stream after ten minutes or so
const air = (send, clock, from, minutes, extra = () => ({}), began = from) => {
  for (let i = 0; i < minutes; i++) {
    clock.tick(from + (i + 1) * MIN + 5000 - clock.now());
    send({ minutes: [{ at: from / MIN + i, here: 1 }], stream: i < 10 && began === from ? {} : { started: new Date(began).toISOString(), title: 'By the fire' }, ...extra(i) });
  }
};
const everyFive = (who) => (i) => (i % 5 === 4 ? { people: [{ ...who, minutes: 5 }] } : {});
const nightsOf = (C) => C.read().nights.map((n) => [n.night, n.started, n.ended, n.minutes.length, n.people, n.fresh, n.back]);

test('the fireplace burns until almost 7 AM: that is one show and one visit', () => {
  const { C, clock, send } = fresh();
  air(send, clock, SHOW, 646, everyFive(ann));
  assert.deepEqual(nightsOf(C), [['2026-12-22', SHOW, SHOW + 646 * MIN, 646, 1, 1, 0]]);
  air(send, clock, SHOW + DAY, 17, everyFive(ann)); // the next evening is a show of its own
  assert.deepEqual(nightsOf(C), [['2026-12-23', SHOW + DAY, SHOW + DAY + 17 * MIN, 17, 1, 0, 1], ['2026-12-22', SHOW, SHOW + 646 * MIN, 646, 1, 1, 0]]);
  assert.deepEqual([C.read().people[0].nights, C.read().people[0].seen], [2, ['2026-12-22', '2026-12-23']]);
});

test('a stream that drops in the night and is back within the hour is the same show, a morning stream is not', () => {
  const { C, clock, send } = fresh();
  air(send, clock, SHOW, 460, everyFive(ann)); // until 3:40 AM
  air(send, clock, SHOW + 505 * MIN, 60, everyFive(ann)); // back at 4:25 as a new stream
  assert.deepEqual(nightsOf(C), [['2026-12-22', SHOW, SHOW + 565 * MIN, 520, 1, 1, 0]]);
  air(send, clock, SHOW + 13 * HOUR, 30, everyFive(ann)); // cartoons at 9 AM
  assert.deepEqual(nightsOf(C).map((n) => n[0]), ['2026-12-23', '2026-12-22']);
});

test('he was deaf for two hours in the middle of the night: Twitch still knows when the show began', () => {
  const { C, clock, send } = fresh();
  air(send, clock, SHOW, 420);
  air(send, clock, SHOW + 540 * MIN, 60, () => ({}), SHOW);
  assert.deepEqual(nightsOf(C).map((n) => n.slice(0, 4)), [['2026-12-22', SHOW, SHOW + 600 * MIN, 480]]);
});

test('the two Christmas nights that were cut at 4 AM are put back together, once', () => {
  const { L, C, db, clock } = fresh();
  const evening = (day) => SHOW + day * DAY;
  const v = (title) => JSON.stringify({ people: 0, fresh: 0, back: 0, talkers: 0, firsts: 0, first_questions: 0, first_words: 0, answered: 0, title });
  // what the desk had on Dec 27: a short show, two nights by the fire, a short show
  for (const [day, minutes] of [[0, 14], [2, 646], [3, 646], [4, 17]]) {
    for (let i = 0; i < minutes; i++) db.run('INSERT INTO minutes (at, night, v) VALUES (?, ?, ?)', evening(day) / MIN + i, nightOf(evening(day) + i * MIN), '{"viewers":1}');
  }
  const cut = 8 * HOUR; // 4 AM
  for (const [night, started, ended] of [
    ['2026-12-21', SHOW - DAY, SHOW - DAY + 5 * MIN], // from the points list, before any minute was counted
    ['2026-12-22', evening(0), evening(0) + 14 * MIN], ['2026-12-24', evening(2), evening(2) + cut],
    ['2026-12-25', evening(2) + cut - MIN, evening(3) + cut], ['2026-12-26', evening(3) + cut - MIN, evening(4) + 17 * MIN],
  ]) db.run('INSERT INTO nights (night, started, ended, v) VALUES (?, ?, ?, ?)', night, started, ended, v(night));
  const length = (x) => x.read().nights.map((n) => [n.night, n.minutes.length ? n.minutes.at(-1).at - n.minutes[0].at + 1 : 0]);
  assert.deepEqual(length(C)[0], ['2026-12-26', 977]); // what the log said (978 there, with the minute before 4 AM)
  L.set('crowd_mended', null);
  const again = new Crowd(db, L, clock.now, []);
  const right = [['2026-12-26', 17], ['2026-12-25', 646], ['2026-12-24', 646], ['2026-12-22', 14], ['2026-12-21', 0]];
  assert.deepEqual(length(again), right);
  assert.deepEqual(again.read().nights.map((n) => [n.started, n.ended, n.title]), [
    [evening(4), evening(4) + 17 * MIN, '2026-12-26'], [evening(3), evening(3) + 646 * MIN, '2026-12-25'], [evening(2), evening(2) + 646 * MIN, '2026-12-24'],
    [evening(0), evening(0) + 14 * MIN, '2026-12-22'], [SHOW - DAY, SHOW - DAY + 5 * MIN, '2026-12-21'],
  ]);
  db.run("UPDATE minutes SET night = '2026-12-22' WHERE night = '2026-12-26'");
  assert.equal(length(new Crowd(db, L, clock.now, []))[0][1], 0); // it never runs a second time
});

test('minutes are what goober says they are; nonsense times are dropped', () => {
  const { C, send } = fresh();
  const m = SHOW / 60000;
  send({ stream: { started: new Date(SHOW).toISOString(), title: 'Steelman', game: 'Animation' }, minutes: [{ at: m, viewers: 5, msgs: 2 }, { at: m - 9999, msgs: 1 }, { at: 'x' }, null, { at: m + 0.5, msgs: 1 }] });
  send({ minutes: [{ at: m, viewers: 6, msgs: 3, junk: 1 }] });
  const n = C.read().nights[0];
  assert.deepEqual(n.minutes, [{ at: m, viewers: 6, msgs: 3 }]);
  assert.deepEqual([n.title, n.game, n.started], ['Steelman', 'Animation', SHOW]);
});

test('running sums add up over reports', () => {
  const { C, send } = fresh();
  const m = SHOW / 60000;
  const one = { sums: { gaps: [2, 10, 60], pairs: [1, 4, 6, 16, 36, 24] }, echo: { laugh: [1, 0, 3] }, emotes: { LUL: 2, Kappa: 1 } };
  send({ ...one, minutes: [{ at: m, msgs: 1 }] });
  send({ ...one, minutes: [{ at: m + 1, msgs: 1 }] });
  const n = C.read().nights[0];
  assert.deepEqual([n.gaps, n.pairs], [[4, 20, 120], [2, 8, 12, 32, 72, 48]]);
  assert.deepEqual([n.echo.laugh, n.echo.emote, n.emotes], [[2, 0, 6], [0, 0, 0], { LUL: 4, Kappa: 2 }]);
});

test('the make-up of a night needs five people', () => {
  const { C, send } = fresh();
  const p = (i) => ({ user_id: `90${i}`, login: `viewer${i}`, display_name: `Viewer${i}` });
  const f = (i) => ({ ...p(i), since: `${2011 + i}-12-22T00:00:00Z`, followers: i * 10, kind: i ? '' : 'affiliate', title: i < 2 ? 'x' : '' });
  send({ people: [0, 1, 2, 3].map(p), facts: [0, 1, 2, 3].map(f) });
  send({ people: [0].map(p) });
  assert.equal(C.read().nights[0].makeup, undefined);
  send({ people: [p(4)], facts: [f(4)] });
  send({ people: [p(0)] });
  assert.deepEqual(C.read().nights[0].makeup, { known: 5, streams: 2, affiliate: 1, partner: 0, years: 13, followers: 20 });
});

test('whose emotes: the channel names are looked up like facts, and gone after a day like them', () => {
  const { C, clock, send } = fresh();
  send({ people: [{ ...ann, msgs: 2, emote_from: { 555: 2, 556: 1, junk: 4 } }] });
  assert.deepEqual(send({ ask: true }).owners.sort(), ['555', '556']);
  send({ owners: [{ user_id: '555', name: 'Ricky' }, { user_id: '556', name: '' }] }); // 556 is Twitch's own
  assert.deepEqual(send({ ask: true }).owners, []);
  assert.deepEqual(C.read().people[0].emote_from, [{ name: 'Ricky', n: 2 }]);
  clock.tick(DAY);
  assert.deepEqual(C.read().people[0].emote_from, []);
  assert.deepEqual(send({ ask: true }).owners.sort(), ['555', '556']);
});

test('known bots were never viewers, and our own accounts keep their points', () => {
  const { C, L, send } = fresh();
  const bot = { user_id: '9', login: 'nightbot', display_name: 'Nightbot' };
  const host = { user_id: '10', login: 'thehost', display_name: 'TheHost' };
  L.activity([bot, host].map((p) => ({ ...p, kind: 'present' })), true);
  send({ people: [{ ...ann, msgs: 1 }, { ...bot, minutes: 5 }, { ...host, msgs: 5 }] });
  send({ bots: ['nightbot', 'neverhere'], skip: ['thehost'] });
  assert.deepEqual(C.read().people.map((p) => p.login), ['ann']);
  assert.deepEqual(L.leaderboard().map((r) => r.login), ['thehost']);
});

const ad = { user_id: '666', login: 'growthking', display_name: 'GrowthKing' };

test('an ad goober took down: who, when, the words, and how old the account was', () => {
  const { C, clock, send } = fresh();
  send({ people: [{ ...bob, msgs: 3 }] });
  send({ pitches: [
    { ...ad, at: SHOW - 60000, kind: 'scam', text: `cheap viewers on ${'x'.repeat(400)}`, did: 'timeout' },
    { ...bob, at: SHOW, kind: 'plug', text: 'check out my channel', did: 'delete' },
    { ...ann, at: SHOW, kind: 'gossip', text: 'SECRETWORDS', did: 'delete' },
  ] });
  let p = C.read().pitches;
  assert.deepEqual(p.map((x) => [x.login, x.kind, x.did, x.said, x.text.length, x.age, x.facts]), [['bob', 'plug', 'delete', 3, 20, '', null], ['growthking', 'scam', 'timeout', 0, 300, '', null]]);
  assert.deepEqual(send({ ask: true }).want.sort(), ['222', '666']); // his account gets looked up like a viewer's
  send({ facts: [{ ...ad, since: '2026-12-20T12:00:00-05:00', bio: 'grow fast', followers: 0 }, { user_id: '222', gone: true }] });
  p = C.read().pitches;
  assert.deepEqual(p.map((x) => x.age), ['gone', 'week']);
  assert.equal(p[1].facts.bio, 'grow fast');
  clock.tick(DAY);
  p = C.read().pitches;
  assert.deepEqual([p[1].facts, p[1].age], [null, 'week']); // the facts go after a day, the word stays
  assert.equal(C.read().people.length, 1); // an ad doesn't make anybody a viewer
});

test('an ad from somebody we already looked up gets the age of the account at once', () => {
  const { C, send } = fresh();
  send({ people: [{ ...bob, msgs: 1 }], facts: [{ ...bob, since: '2026-12-01T12:00:00-05:00' }] });
  send({ pitches: [{ ...bob, at: SHOW, kind: 'plug', text: 'check out my channel', did: 'delete' }] });
  assert.equal(C.read().pitches[0].age, 'month');
});

test('goober sends his whole log again after a restart: nothing doubles, and what was erased stays erased', () => {
  const { C, send } = fresh();
  const log = [{ ...ad, at: SHOW - 5000, kind: 'scam', text: 'cheap viewers', did: 'timeout' }, { ...ann, at: SHOW - 4000, kind: 'plug', text: 'follow me', did: 'delete' }];
  send({ pitches: log });
  send({ pitches: log });
  assert.equal(C.read().pitches.length, 2);
  C.forget('111');
  send({ pitches: log });
  assert.deepEqual(C.read().pitches.map((p) => p.login), ['growthking']);
  send({ pitches: [...log, { ...ad, at: SHOW, kind: 'scam', text: 'cheap viewers again', did: 'ban' }] });
  assert.equal(C.read().pitches.length, 2);
});

test('someone who opted out leaves no ad and no bot row behind', () => {
  const { L, C, send, everything } = fresh();
  send({ people: [{ ...bob, msgs: 1 }], pitches: [{ ...ad, at: SHOW, kind: 'scam', text: 'cheap viewers', did: 'timeout' }], sat: [{ ...ad, minutes: 5 }] });
  L.optOut('666');
  C.forget('666');
  send({ people: [{ ...bob, msgs: 1 }], pitches: [{ ...ad, at: SHOW + 1000, kind: 'scam', text: 'cheap viewers', did: 'ban' }], sat: [{ ...ad, minutes: 5 }] });
  assert.ok(!everything().includes('growthking'));
});

const swat = { user_id: '999', login: 'doorkicker', display_name: 'DoorKicker', at: SHOW - 60000, text: 'im sending swat to your house', report: 'Account: doorkicker\nWhat they wrote:\nim sending swat to your house', did: 'ban' };

test('who threatened to send the police: the words and the report wait for a person to file it, for a year', () => {
  const { C, clock, send } = fresh();
  send({ people: [{ ...bob, msgs: 1 }], reports: [swat, { ...swat, at: 0 }, { ...swat, user_id: 'x' }, { ...swat, text: '' }, { ...swat, at: SHOW + DAY }, null] });
  assert.deepEqual(C.read().reports, [{ at: SHOW - 60000, user_id: '999', site: 'twitch', page: 'PauseBreakTV', kind: 'swat', login: 'doorkicker', name: 'DoorKicker', link: '', text: swat.text, report: swat.report, did: 'ban' }]);
  assert.deepEqual(C.read().people.map((p) => p.login), ['bob']); // it makes nobody a viewer
  send({ reports: [{ ...swat, report: 'better words', did: 'nonsense' }] }); // after a restart he sends them again
  assert.deepEqual(C.read().reports.map((r) => [r.report, r.did]), [['better words', 'ban_failed']]);
  send({ reports: [{ ...swat, did: 'timeout' }] }); // it may have been a joke: ten minutes, and Tyler decides
  assert.equal(C.read().reports[0].did, 'timeout');
  send({ reports: [{ ...swat, at: SHOW, text: 'x'.repeat(900), report: `a\r\nb\u0007${'y'.repeat(3000)}` }] });
  assert.deepEqual([C.read().reports[0].text.length, C.read().reports[0].report.length, C.read().reports[0].report.slice(0, 4)], [500, 2000, 'a\nb ']);
  clock.tick(364 * DAY);
  assert.equal(C.read().reports.length, 2);
  assert.equal(C.due(), SHOW - 60000 + 365 * DAY);
  clock.tick(DAY);
  assert.deepEqual(C.read().reports, []);
});

const hater = { site: 'youtube', kind: 'hate', user_id: `UC${'a'.repeat(22)}`, display_name: 'Hater', at: SHOW - 1000, text: 'the words', report: 'the report', did: 'ban', link: 'https://www.youtube.com/watch?v=abc_DEF-123&lc=Ugx.1-2' };

test('a case from YouTube: its own kind of ID, a link that can only go there, and 30 days', () => {
  const { C, clock, send } = fresh();
  send({ reports: [hater, { ...hater, at: SHOW - 2, link: 'https://evil.example/watch?v=abcdefg' }, { ...hater, at: SHOW - 3, link: undefined, kind: '<b>' }, { ...hater, user_id: '999' }, { ...hater, user_id: 'UC"><b>' }, swat] });
  assert.deepEqual(C.read().reports.map((r) => [r.site, r.kind, r.login, r.name, r.link]), [
    ['youtube', 'hate', '', 'Hater', ''], ['youtube', 'swat', '', 'Hater', ''], ['youtube', 'hate', '', 'Hater', hater.link], ['twitch', 'swat', 'doorkicker', 'DoorKicker', '']]);
  assert.deepEqual(C.read().people, []);
  assert.equal(C.due(), SHOW - 1000 + 30 * DAY);
  clock.tick(30 * DAY);
  assert.deepEqual(C.read().reports.map((r) => r.site), ['twitch']);
});

test('cases from other pages and sites', () => {
  const { C, clock, send } = fresh();
  const ig = { ...hater, site: 'instagram', page: 'Some Clips', user_id: 'some.body_1', login: 'some.body_1', link: 'https://www.instagram.com/p/AbC-1/' };
  send({ reports: [ig, { ...ig, at: SHOW - 2, site: 'constructor' }, { ...ig, at: SHOW - 3, site: 'x', link: 'https://x.com.evil.example/a' }, { ...ig, at: SHOW - 4, user_id: '<b>' }] });
  assert.deepEqual(C.read().reports.map((r) => [r.site, r.page, r.login, r.link]), [['x', 'Some Clips', 'some.body_1', ''], ['instagram', 'Some Clips', 'some.body_1', ig.link]]);
  clock.tick(90 * DAY);
  assert.deepEqual(C.read().reports, []);
});

test('the threats from before there were cases move over once', () => {
  const { L, C, db, clock, send } = fresh();
  send({ reports: [swat] });
  db.run('CREATE TABLE reports (at INTEGER, user_id TEXT, login TEXT, name TEXT, text TEXT, report TEXT, did TEXT)');
  db.run("INSERT INTO reports VALUES (?, '5', 'old', 'Old', 'words', 'report', 'timeout')", SHOW - 5000);
  for (let i = 0; i < 2; i++) assert.deepEqual(new Crowd(db, L, clock.now).read().reports.map((r) => [r.login, r.kind, r.did]), [['old', 'swat', 'timeout'], ['doorkicker', 'swat', 'ban']]);
  assert.equal(C.read().reports.length, 2);
});

test('opting out erases everything but that threat', () => {
  const { L, C, send } = fresh();
  send({ people: [{ ...swat, msgs: 3 }], reports: [swat], pitches: [{ ...swat, kind: 'plug', text: 'follow me' }] });
  L.optOut('999');
  C.forget('999');
  const r = C.read();
  assert.deepEqual([r.people.length, r.pitches.length, r.reports.length], [0, 0, 1]);
  send({ reports: [{ ...swat, at: SHOW, text: 'the cops are on their way to your house' }] });
  assert.equal(C.read().reports.length, 2);
});

const line = { site: 'twitch', kind: 'insult', user_id: '999', login: 'meanie', display_name: 'Meanie', at: SHOW - 60000, text: 'you are trash', why: 'an insult', did: 'timeout', secs: 600 };
const sum = (r) => r.days.reduce((n, d) => n + d.n, 0);

test('what we took down, day by day: once each, with the day it went', () => {
  const { C, send } = fresh();
  const yt = { ...line, site: 'youtube', page: 'Some Clips', user_id: '@Lauren\u00e9-1', login: '', display_name: '', at: SHOW - 5000, did: 'delete', secs: 0, wrote: SHOW - 30 * DAY, roughly: true, link: 'https://www.youtube.com/watch?v=abc&lc=Ugx.1' };
  const late = { ...line, at: Date.parse('2026-12-23T00:30:00-05:00') - DAY };
  const batch = [line, yt, late, { ...line, at: 0 }, { ...line, at: SHOW + DAY }, { ...line, kind: 'constructor' }, { ...line, did: 'delete_failed' }, { ...line, user_id: '@x' }, { ...line, site: 'evil' }, { ...yt, user_id: '<b>' }, null];
  send({ removed: batch });
  send({ removed: batch });
  const r = C.readRemoved('2026-12-22');
  assert.equal(r.today, '2026-12-22');
  assert.deepEqual(r.days.map((d) => [d.day, d.site, d.page, d.kind, d.did, d.old, d.n]), [
    ['2026-12-22', 'twitch', 'PauseBreakTV', 'insult', 'timeout', 0, 2], ['2026-12-22', 'youtube', 'Some Clips', 'insult', 'delete', 1, 1]]);
  assert.deepEqual(r.lines.map((l) => [l.at, l.name, l.text, l.wrote, l.roughly, l.link]), [
    [yt.at, yt.user_id, 'you are trash', yt.wrote, 1, yt.link], [line.at, 'Meanie', 'you are trash', 0, 0, ''], [late.at, 'Meanie', 'you are trash', 0, 0, '']]);
  assert.ok(!('proof' in r.lines[0]));
  assert.equal(C.readRemoved().lines, undefined);
  assert.deepEqual(C.readRemoved("' OR 1").lines, undefined);
  assert.deepEqual(C.readRemoved('2026-12-21').lines, []);
  assert.deepEqual(C.read().people, []); // it makes nobody a viewer
});

test('the words go on time, sent again or not, and the number stays', () => {
  const { C, db, clock, send, everything } = fresh();
  const all = [line, { ...line, at: SHOW - 1 }, { ...line, site: 'youtube', at: SHOW - 2 }, { ...line, site: 'instagram', at: SHOW - 3 }];
  send({ removed: all });
  assert.equal(C.due(), SHOW - 2 + 30 * DAY);
  clock.tick(30 * DAY - 2);
  send({ removed: all });
  assert.deepEqual(C.readRemoved('2026-12-22').lines.map((l) => l.site), ['twitch', 'instagram', 'twitch']);
  assert.equal(sum(C.readRemoved()), 4);
  clock.tick(60 * DAY + 2);
  send({ removed: all });
  assert.deepEqual([C.readRemoved('2026-12-22').lines, sum(C.readRemoved())], [[], 4]);
  assert.deepEqual([db.all('SELECT * FROM removed'), everything().includes('eanie'), everything().includes('999')], [[], false, false]);
  assert.equal(C.due(), null);
});

test('opting out empties the words, not the fact, and proof stays', () => {
  const { L, C, send } = fresh();
  const hate = { ...line, at: SHOW - 1, kind: 'hate', text: 'the hate', proof: true };
  const batch = [line, hate, { ...line, site: 'instagram', at: SHOW - 2 }];
  send({ removed: batch });
  L.optOut('999');
  C.forget('999');
  const words = () => C.readRemoved('2026-12-22').lines.map((l) => l.text);
  assert.deepEqual(words(), ['the hate', 'you are trash', '']);
  send({ removed: batch }); // from before goober heard of it
  assert.deepEqual(words(), ['the hate', 'you are trash', '']);
  assert.equal(sum(C.readRemoved()), 3);
});

test('known bots that sat in the room, and how long everything about ads and bots stays', () => {
  const { C, clock, send } = fresh();
  const lurk = { user_id: '777', login: 'commanderroot', display_name: 'CommanderRoot' };
  send({ bots: ['commanderroot'], people: [{ ...bob, minutes: 5 }], sat: [{ ...lurk, minutes: 5 }] });
  clock.tick(5 * 60000);
  send({ bots: ['commanderroot'], people: [{ ...bob, minutes: 5 }], sat: [{ ...lurk, minutes: 5 }], pitches: [{ ...ad, at: clock.now(), kind: 'scam', text: 'cheap viewers', did: 'timeout' }, { ...ad, at: clock.now() - 1000, kind: 'plug', text: 'follow me', did: 'delete' }], facts: [{ ...lurk, since: '2014-01-01T00:00:00Z' }] });
  clock.tick(DAY - HOUR);
  send({ people: [{ ...bob, minutes: 5 }], sat: [{ ...lurk, minutes: 2 }] });
  const b = C.read().bots[0];
  assert.deepEqual([b.name, b.nights, b.minutes, b.facts.since], ['CommanderRoot', 2, 12, Date.parse('2014-01-01T00:00:00Z')]);
  assert.ok(!C.read().people.some((p) => p.login === 'commanderroot'));
  clock.tick(89 * DAY + HOUR); // the ads are 90 days old, the bot was here a day later
  assert.deepEqual([C.read().pitches.map((p) => p.kind), C.read().bots.length], [['scam'], 1]); // the plug is gone, the seller stays
  clock.tick(DAY);
  assert.deepEqual([C.read().bots.length, C.read().people.length], [0, 0]);
  assert.equal(C.due(), null); // nothing left that has an end date
  clock.tick(2000 * DAY);
  assert.deepEqual(C.read().pitches.map((p) => [p.login, p.text]), [['growthking', 'cheap viewers']]);
  C.forget('666'); // unless they ask
  assert.equal(C.read().pitches.length, 0);
});

test('an ad goober missed, put in by hand: the ID comes from the points list, and he was never a viewer', () => {
  const seller = { login: 'growthking', display_name: 'growthking', kind: 'scam', text: 'u need more vlewers go to 𝘣𝘢𝘥𝘴𝘪𝘵𝘦 . 𝘤𝘰𝘮', did: 'missed' };
  const { L, C, clock, send } = fresh((points) => {
    // premiere night, before anything was counted: a viewer who stayed, and the seller's one line
    points.activity([{ ...ann, kind: 'chat' }, { ...ann, kind: 'present' }, { ...ad, kind: 'chat' }], true);
  });
  assert.deepEqual([C.read().people.length, L.leaderboard().length, L.rank('111')], [2, 2, 1]);
  clock.tick(HOUR);
  send({ pitches: [{ ...seller, user_id: '', at: SHOW }, { ...seller, user_id: '', login: 'nobodyknows', at: SHOW }] });
  const r = C.read();
  assert.deepEqual(r.pitches.map((p) => [p.user_id, p.login, p.text, p.did]), [['666', 'growthking', seller.text, 'missed']]);
  assert.deepEqual([r.people.map((p) => p.login), r.nights[0].people, r.nights[0].fresh, r.nights[0].talkers], [['ann'], 1, 1, 1]);
  assert.deepEqual([L.leaderboard().map((x) => x.login), L.rank('111'), L.viewer('666').points], [['ann'], 1, 105]);
  assert.deepEqual(send({ ask: true }).want.sort(), ['111', '666']); // goober looks up what became of the account
  send({ facts: [{ user_id: '666', gone: true }] });
  assert.equal(C.read().pitches[0].age, 'gone');
  send({ people: [{ ...ad, msgs: 1 }] }); // had he turned out to be a person, he would be one again
  assert.deepEqual(L.leaderboard().map((x) => x.login), ['ann', 'growthking']);
});

test('somebody who watched several shows stays a viewer, whatever they post', () => {
  const { C, clock, send } = fresh();
  send({ people: [{ ...bob, minutes: 5 }] });
  clock.tick(DAY);
  send({ people: [{ ...bob, minutes: 5 }], pitches: [{ ...bob, at: clock.now(), kind: 'scam', text: 'cheap viewers', did: 'timeout' }] });
  assert.deepEqual(C.read().people.map((p) => p.login), ['bob']);
});

test('how old an account was, as a word', () => {
  assert.deepEqual([0.2, 3, 20, 200, 900, 4000].map((d) => ageWord(d * DAY)), ['day', 'week', 'month', 'year', 'years', 'old']);
});
