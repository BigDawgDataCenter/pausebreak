// The newest episodes, read from the same public YouTube feeds the site uses.
// Asks YouTube at most once every two minutes, and keeps the last good copy when a feed is down.
import SHOWS from '../../data/shows.json' with { type: 'json' };

export const FEED_URL = 'https://www.youtube.com/feeds/videos.xml?{kind}={id}';
export const EVERY = 2 * 60 * 1000;
// The page waits 4 seconds for an answer. When YouTube is slower than this, the saved copy goes out
// and the read finishes behind it.
export const WAIT = 2500;
export const FEED_LIMIT = 15;
export const USER_AGENT = 'pausebreak-site/1.0 (+https://pausebreak.live)';
const STORE = 'episodes_cache';
const TITLE_RE = /^(?<title>.+?)\s*\|\s*(?<show>.+?)(?:,\s*(?:Ep\.?|Episode)\s*(?<ep>\d+))?\s*$/i;
const STEELMAN_RE = /^Steelman,\s*(?:Ep\.?|Episode)\s*(?<ep>\d+)\s*:\s*(?<title>.+)$/i;
const ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function showBlock(show) {
  return show.block || 'mug_network';
}

export function mugShows(shows) {
  return shows.filter((s) => showBlock(s) === 'mug_network');
}

export function listedIds(shows) {
  const out = {};
  for (const show of shows) {
    for (const vid of show.videos || []) out[vid] = show.key;
  }
  return out;
}

function decode(text) {
  return String(text || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? decode(m[1]).trim() : '';
}

function hrefOf(block) {
  const m = block.match(/<link\b[^>]*\bhref="([^"]+)"/i);
  return m ? decode(m[1]) : '';
}

export function isoZ(value) {
  const t = Date.parse(value);
  if (Number.isNaN(t)) return '';
  return new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function parseFeed(xml) {
  const text = String(xml || '');
  if (!/<feed[\s>]/i.test(text)) throw new Error('not a feed');
  const out = [];
  for (const block of text.split(/<entry[\s>]/i).slice(1)) {
    const body = block.split(/<\/entry>/i)[0];
    const id = tag(body, 'yt:videoId') || tag(body, 'videoId');
    const title = tag(body, 'title');
    const published = isoZ(tag(body, 'published'));
    const href = hrefOf(body);
    if (ID_RE.test(id) && published) {
      out.push({ id, yt_title: title, published, short: href.includes('/shorts/') });
    }
  }
  return out;
}

function matchShow(text, shows) {
  const needle = text.trim().toLowerCase();
  let best = null;
  for (const show of mugShows(shows)) {
    for (const pattern of show.match || []) {
      if (needle.startsWith(pattern) && (best === null || pattern.length > best[0])) {
        best = [pattern.length, show.key];
      }
    }
  }
  return best ? best[1] : null;
}

export function parseTitle(raw, shows) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  const m = TITLE_RE.exec(text);
  if (!m) return [text, null, null];
  const key = matchShow(m.groups.show, shows);
  if (!key) return [text, null, null];
  return [m.groups.title.trim(), key, m.groups.ep ? Number(m.groups.ep) : null];
}

export function parseSteelman(raw) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  const m = STEELMAN_RE.exec(text);
  return m ? [m.groups.title.trim(), Number(m.groups.ep)] : null;
}

export function classify(entry, shows, ids) {
  if (entry.short) return null;
  if (ids[entry.id]) {
    return [String(entry.yt_title || '').replace(/\s+/g, ' ').trim(), ids[entry.id], null];
  }
  const steel = parseSteelman(entry.yt_title);
  if (steel) return [steel[0], 'steelman', steel[1]];
  const [title, key, ep] = parseTitle(entry.yt_title, shows);
  return key ? [title, key, ep] : null;
}

export function numberEpisodes(episodes) {
  const byShow = {};
  for (const ep of episodes) (byShow[ep.show] ||= []).push(ep);
  for (const items of Object.values(byShow)) {
    items.sort((a, b) => (a.published < b.published ? -1 : a.published > b.published ? 1 : 0));
    items.forEach((ep, i) => { if (!ep.ep) ep.ep = i + 1; });
  }
}

export function feedList(cfg) {
  const feeds = [];
  for (const show of cfg.shows || []) {
    if (show.playlist) feeds.push({ kind: 'playlist_id', id: show.playlist, show });
  }
  const block = cfg.block || {};
  if (block.playlist) feeds.push({ kind: 'playlist_id', id: block.playlist });
  if (block.channelId) feeds.push({ kind: 'channel_id', id: block.channelId });
  if (cfg.own?.channelId) feeds.push({ kind: 'channel_id', id: cfg.own.channelId });
  return feeds;
}

export function mergeFound(cfg, previous, found) {
  const shows = cfg.shows || [];
  const ids = listedIds(shows);
  const keys = new Set(shows.map((s) => s.key));
  const byId = {};
  for (const ep of previous || []) byId[ep.id] = { ...ep };
  for (const [vid, entry] of Object.entries(found)) {
    const hit = classify(entry, shows, ids);
    let title, key, ep;
    if (hit) {
      [title, key, ep] = hit;
    } else if (entry.hint && keys.has(entry.hint) && showBlock(shows.find((s) => s.key === entry.hint)) === 'mug_network') {
      title = String(entry.yt_title || '').replace(/\s+/g, ' ').trim();
      key = entry.hint;
      ep = null;
    } else {
      continue;
    }
    if (!keys.has(key) || !title) continue;
    const cur = byId[vid] || {};
    byId[vid] = { id: vid, show: key, title, published: entry.published, ...(ep ? { ep } : cur.ep && cur.show === key ? { ep: cur.ep } : {}) };
  }
  const episodes = Object.values(byId).sort((a, b) => (a.published < b.published ? 1 : a.published > b.published ? -1 : a.id < b.id ? 1 : -1));
  numberEpisodes(episodes);
  return episodes.map((e) => ({ id: e.id, show: e.show, ep: e.ep, title: e.title, published: e.published }));
}

export class Episodes {
  constructor(store, { now = () => Date.now(), fetch: fetcher = fetch, cfg = SHOWS, wait = WAIT } = {}) {
    this.store = store;
    this.now = now;
    this.fetch = fetcher;
    this.cfg = cfg;
    this.wait = wait;
    this.busy = null;
  }

  saved() {
    const row = this.store.get(STORE, null);
    return row && Array.isArray(row.episodes) ? row : { checked: 0, updated: null, episodes: [] };
  }

  payload(row = this.saved()) {
    return { updated: row.updated, episodes: row.episodes };
  }

  async readFeed(kind, id) {
    const url = FEED_URL.replace('{kind}', kind).replace('{id}', encodeURIComponent(id));
    try {
      const r = await this.fetch(url, { headers: { 'user-agent': USER_AGENT } });
      if (!r || !r.ok) return null;
      return parseFeed(await r.text());
    } catch (e) {
      return null;
    }
  }

  async refresh() {
    const prev = this.saved();
    const shows = this.cfg.shows || [];
    const ids = listedIds(shows);
    const found = {};
    let answered = 0;
    const reads = await Promise.all(feedList(this.cfg).map(async (feed) => ({ feed, entries: await this.readFeed(feed.kind, feed.id) })));
    for (const { feed, entries } of reads) {
      if (!entries) continue;
      answered += 1;
      const show = feed.show;
      const mug = show && showBlock(show) === 'mug_network';
      const listed = new Set(show?.videos || []);
      for (const e of entries) {
        if (found[e.id]) continue;
        if (show) {
          if (mug) found[e.id] = { ...e, hint: show.key };
          else if (listed.size) {
            if (listed.has(e.id) && !e.short) found[e.id] = { ...e, hint: show.key };
          } else if (classify(e, shows, ids)) found[e.id] = { ...e, hint: null };
        } else if (classify(e, shows, ids)) {
          found[e.id] = { ...e, hint: null };
        }
      }
    }
    const checked = this.now();
    if (!answered) {
      const kept = { ...prev, checked };
      this.store.set(STORE, kept);
      return kept;
    }
    const episodes = mergeFound(this.cfg, prev.episodes, found);
    const changed = JSON.stringify(episodes) !== JSON.stringify(prev.episodes);
    const next = {
      checked,
      updated: changed || !prev.updated ? new Date(checked).toISOString().replace(/\.\d{3}Z$/, 'Z') : prev.updated,
      episodes,
    };
    this.store.set(STORE, next);
    return next;
  }

  async list() {
    const row = this.saved();
    if (row.checked && this.now() - row.checked < EVERY) return this.payload(row);
    if (!this.busy) this.busy = this.refresh().finally(() => { this.busy = null; });
    const reading = this.busy;
    if (!row.episodes.length) return this.payload(await reading);
    reading.catch(() => {}); // it may fail after the saved copy went out
    let timer;
    const late = new Promise((done) => { timer = setTimeout(() => done(row), this.wait); });
    try { return this.payload(await Promise.race([reading, late])); } finally { clearTimeout(timer); }
  }
}
