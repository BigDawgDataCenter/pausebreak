import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Ledger } from '../src/ledger.js';
import { Crowd, ageWord, cleanFacts, nightOf } from '../src/crowd.js';

const HOUR = 3600000;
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
  const everything = () => JSON.stringify(['crowd', 'facts', 'owners', 'nights', 'minutes', 'pitches', 'bots', 'viewers', 'kv'].map((x) => db.all(`SELECT * FROM ${x}`)));
  return { L, C, db, clock, send, everything };
}

test('a show night is an Eastern date and runs until 4 AM', () => {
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
