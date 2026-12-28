import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Ledger } from '../src/ledger.js';
import {
  Episodes, EVERY, classify, listedIds, parseFeed, parseSteelman, parseTitle, mergeFound,
} from '../src/episodes.js';

const CFG = JSON.parse(readFileSync(new URL('../../data/shows.json', import.meta.url), 'utf8'));
const ARCHIVE = JSON.parse(readFileSync(new URL('../../data/episodes.json', import.meta.url), 'utf8'));

function feed(entries) {
  const items = entries.map((row) => {
    const [vid, title, pub, href] = row;
    const link = href || `https://www.youtube.com/watch?v=${vid}`;
    return `<entry><id>yt:video:${vid}</id><yt:videoId>${vid}</yt:videoId>
      <title>${title.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</title>
      <link rel="alternate" href="${link}"/><published>${pub}</published></entry>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
    <title>x</title>${items}</feed>`;
}

function emptyFeeds() {
  const feeds = {};
  for (const show of CFG.shows) feeds[show.playlist] = [];
  feeds[CFG.block.playlist] = [];
  feeds[CFG.block.channelId] = [];
  feeds[CFG.own.channelId] = [];
  return feeds;
}

function show(key) {
  return CFG.shows.find((s) => s.key === key);
}

function fresh({ feeds = emptyFeeds(), fail = false } = {}) {
  const raw = new DatabaseSync(':memory:');
  let t = Date.parse('2026-12-28T23:05:00Z');
  const clock = { now: () => t, tick: (ms) => { t += ms; } };
  const db = {
    all: (q, ...a) => raw.prepare(q).all(...a),
    one: (q, ...a) => raw.prepare(q).get(...a),
    run: (q, ...a) => { raw.prepare(q).run(...a); },
  };
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url);
    if (fail) throw new Error('youtube down');
    const id = new URL(url).searchParams.get('playlist_id') || new URL(url).searchParams.get('channel_id');
    if (!(id in feeds)) return { ok: false, text: async () => '' };
    return { ok: true, text: async () => feed(feeds[id]) };
  };
  const E = new Episodes(new Ledger(db, clock.now), { now: clock.now, fetch: fetcher, cfg: CFG });
  return { E, clock, asked, feeds, setFail: (v) => { fail = v; } };
}

test('mug titles, steelman titles, and listed happy accidents classify the same way as the site', () => {
  assert.deepEqual(parseTitle('The Red Ridge Bandit | The Morning Brew, Ep. 4', CFG.shows),
    ['The Red Ridge Bandit', 'morning_brew', 4]);
  assert.deepEqual(parseSteelman('Steelman, Ep. 1: Straws, Carts & a Ship of Planks'),
    ['Straws, Carts & a Ship of Planks', 1]);
  assert.equal(parseSteelman('Steelman | Argue the other side first (teaser)'), null);
  const ids = listedIds(CFG.shows);
  assert.deepEqual(classify({ id: 'cmNrWVaoyao', yt_title: 'The Cloud That Forgot How to Rain' }, CFG.shows, ids),
    ['The Cloud That Forgot How to Rain', 'happy_accidents', null]);
  assert.equal(classify({ id: 'shortHA0001', yt_title: 'x', short: true }, CFG.shows, ids), null);
  assert.equal(classify({ id: 'trailer0001', yt_title: 'Meet the Steelman panel | A 3 AM debate show' }, CFG.shows, ids), null);
});

test('a feed keeps shorts marked and skips a body that is not a feed', () => {
  const xml = feed([
    ['HNRZ7HHQgYs', 'A scarecrow solves the Ship of Theseus | Steelman', '2026-12-24T15:00:12+00:00',
      'https://www.youtube.com/shorts/HNRZ7HHQgYs'],
    ['-VuJgc1-b6g', 'Steelman, Ep. 1: Straws, Carts & a Ship of Planks', '2026-12-23T17:00:32+00:00'],
  ]);
  const got = parseFeed(xml);
  assert.equal(got[0].short, true);
  assert.equal(got[1].yt_title, 'Steelman, Ep. 1: Straws, Carts & a Ship of Planks');
  assert.equal(got[1].published, '2026-12-23T17:00:32Z');
  assert.throws(() => parseFeed('<html>nope</html>'));
});

test('the public list adds a new mug episode from the same playlists', async () => {
  const feeds = emptyFeeds();
  feeds[show('home_planet').playlist] = [
    ['NEW00000001', 'A late report | Report to the Home Planet, Ep. 6', '2026-12-28T23:00:10+00:00'],
  ];
  const { E } = fresh({ feeds });
  const got = await E.list();
  assert.equal(got.episodes[0].id, 'NEW00000001');
  assert.equal(got.episodes[0].show, 'home_planet');
  assert.equal(got.episodes[0].ep, 6);
  assert.equal(got.episodes[0].title, 'A late report');
});

test('own-channel trailers, shorts, and unlisted happy accidents stay out', async () => {
  const feeds = emptyFeeds();
  feeds[CFG.own.channelId] = [
    ['shortHA0001', 'The cloud that forgot how to rain', '2026-12-27T17:00:06+00:00',
      'https://www.youtube.com/shorts/shortHA0001'],
    ['-VuJgc1-b6g', 'Steelman, Ep. 1: Straws, Carts & a Ship of Planks', '2026-12-23T17:00:32+00:00'],
    ['YpVSRHnWXSs', 'Steelman by the Fire: Half an Hour at 3 AM', '2026-12-24T20:00:21+00:00'],
    ['8EYfSdjZh5o', 'Steelman | Argue the other side first (teaser)', '2026-12-18T02:51:56+00:00'],
    ['cmNrWVaoyao', 'The Cloud That Forgot How to Rain', '2026-12-17T12:42:54+00:00'],
    ['trailer0001', 'Meet the Steelman panel | A 3 AM debate show', '2026-12-21T04:25:03+00:00'],
    ['unlistedHA1', 'A cartoon nobody listed', '2026-12-28T23:00:00+00:00'],
  ];
  const { E } = fresh({ feeds });
  const ids = (await E.list()).episodes.map((e) => e.id).sort();
  assert.deepEqual(ids, ['-VuJgc1-b6g', 'cmNrWVaoyao']);
});

test('youtube is asked at most once every two minutes', async () => {
  const feeds = emptyFeeds();
  feeds[show('gfd').playlist] = [
    ['A6wNQUW3-yU', 'Strawman broke the whiteboard | Grounds for Debate, Ep. 1', '2026-11-17T13:47:00+00:00'],
  ];
  const { E, clock, asked } = fresh({ feeds });
  await E.list();
  const first = asked.length;
  assert.ok(first > 0);
  clock.tick(EVERY - 1);
  await E.list();
  assert.equal(asked.length, first);
  clock.tick(1);
  await E.list();
  assert.ok(asked.length > first);
});

test('when youtube is down the last good copy stays, and a visitor still gets a list', async () => {
  const feeds = emptyFeeds();
  feeds[show('dead_air').playlist] = [
    ['ve-to-Lu938', 'Eleven minutes of nothing | Dead Air with Clyde, Ep. 5', '2026-12-16T23:00:35+00:00'],
  ];
  const box = fresh({ feeds });
  const first = await box.E.list();
  assert.equal(first.episodes[0].id, 've-to-Lu938');
  box.clock.tick(EVERY);
  box.E.fetch = async () => { throw new Error('youtube down'); };
  const kept = await box.E.list();
  assert.deepEqual(kept.episodes, first.episodes);
  const empty = fresh({ fail: true });
  const none = await empty.E.list();
  assert.deepEqual(none.episodes, []);
});

test('a silent playlist keeps the episodes already on file', async () => {
  const feeds = emptyFeeds();
  const { E } = fresh({ feeds });
  E.store.set('episodes_cache', {
    checked: 0, updated: 'x',
    episodes: [{ id: 'keepme00001', show: 'dead_air', ep: 1, title: 't', published: '2026-11-17T13:49:00Z' }],
  });
  delete feeds[show('dead_air').playlist];
  const got = await E.list();
  assert.equal(got.episodes[0].id, 'keepme00001');
});

test('the last good copy never drops an episode the pages already drew', () => {
  const previous = ARCHIVE.episodes.slice(0, 3);
  const found = {
    NEW00000002: {
      id: 'NEW00000002', yt_title: 'Brand new | Dead Air with Clyde, Ep. 7',
      published: '2026-12-28T23:00:00Z', hint: null,
    },
  };
  const got = mergeFound(CFG, previous, found);
  for (const ep of previous) assert.ok(got.some((e) => e.id === ep.id));
  assert.ok(got.some((e) => e.id === 'NEW00000002'));
});

test('a slow YouTube: the saved copy goes out at once and the read finishes behind it', async () => {
  const kv = new Map([['episodes_cache', { checked: 1, updated: 'x', episodes: [{ id: 'aaaaaaaaaaa', show: 'top10', ep: 1, title: 'Old', published: '2026-12-01T23:00:00Z' }] }]]);
  const store = { get: (k, d) => kv.get(k) ?? d, set: (k, v) => kv.set(k, v) };
  let open;
  const gate = new Promise((r) => { open = r; });
  const eps = new Episodes(store, { now: () => 9e12, wait: 20, fetch: async () => { await gate; return { ok: false }; } });
  assert.equal((await eps.list()).episodes[0].title, 'Old');
  assert.ok(eps.busy);
  open();
  await eps.busy;
  assert.equal(kv.get('episodes_cache').checked, 9e12);
  assert.equal(kv.get('episodes_cache').episodes.length, 1);
});
