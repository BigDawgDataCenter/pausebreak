// Pause Break control: points, redemptions and the overlay feed for PauseBreakTV.
// One Durable Object ("station") holds everything in SQLite and the live sockets.
//
// Public:   GET  /api/rewards  /api/leaderboard  /api/feed  /api/status  /api/episodes
//           POST /api/clock {time zone}            (our sites: does the clock fit the place, and the other small tells? Counted by day, nothing else: clock.js)
//           GET  /ws/overlay                         (OBS overlay, read-only feed)
// /argue/:  GET  /api/docket {open}   POST /api/docket {argument, mine, theirs, name}   -> {no, key}
//           POST /api/docket/back {no, key}           (the site's own pages only; closed until the owner opens it)
// Viewers:  GET  /auth/login?return=<page>  ->  Twitch  ->  /auth/callback  ->  <page>#pb=<token>
//           GET  /api/me   POST /api/redeem {reward, input}   POST /api/logout   DELETE /api/me
//           POST /api/out {out: true|false}   (stop counting me and erase me, or start again)
//           (Authorization: Bearer <token>)
// Admin:    POST /api/admin {action: pause|resume|test|grant|live|docket, ...}  (logged-in channel owner)
//           GET  /api/admin/docket                    (what people handed in)
// goober:   POST /api/bot/activity  GET /api/bot/points  POST /api/bot/redeem  GET /ws/bot
//           POST /api/bot/crowd  POST /api/bot/out {user_id, out}
//           (Authorization: Bearer <BOT_KEY>)
// Canis:    GET  /api/crowd   who watches, for the Audience tab  (Authorization: Bearer <its own key>)
//           GET  /api/clocks  how many clocks fit, day by day, for the Gatekeeper tab  (same key)
//           GET  /api/removed?day=2026-12-30   what we took down, day by day, for the Reports tab  (same key)
import { DurableObject } from 'cloudflare:workers';
import { Ledger, cleanUser } from './ledger.js';
import { Crowd } from './crowd.js';
import { Docket } from './docket.js';
import { Clock, clockCall } from './clock.js';
import { publicRewards, lineOf, inSeason, stockingLine, BY_ID, REWARDS } from './rewards.js';
import { Episodes } from './episodes.js';
import { inTime } from './patience.js';
import { door, no, visitor, makeRoom, PER_ADDRESS, OVERLAYS, LOGINS, LOGIN_MS } from './door.js';

export default {
  async fetch(request, env) {
    const inside = await door(request, env);
    if (inside instanceof Response) return inside;
    try {
      const station = env.STATION.get(env.STATION.idFromName('station'));
      if (new URL(request.url).pathname === '/api/clock') return await clockCall(inside, station, request.cf); // the door hands on a copy, and a copy may lose where it came from
      return await station.fetch(inside);
    } catch (e) { // too busy, or out for the day: an answer our pages can read instead of Cloudflare's error page
      console.error('station', e && e.stack || e);
      return no(503, 'busy', { 'retry-after': '60' });
    }
  },
};

const enc = new TextEncoder();
async function sha256(text) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function randomToken(bytes = 32) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function b64url(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function pkcePair() {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  const verifier = b64url(raw);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', enc.encode(verifier)));
  return { verifier, challenge };
}
async function timed(url, init = {}, ms = 6000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctl.signal }); } finally { clearTimeout(t); }
}
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !a.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
// What somebody sent, always an object: nonsense is an empty one, and every call says itself what is missing.
async function said(request) {
  try { const b = await request.json(); return b && typeof b === 'object' && !Array.isArray(b) ? b : {}; } catch (e) { return {}; }
}
function bearer(request) {
  const h = request.headers.get('authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}

export class Station extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
    const sql = ctx.storage.sql;
    const db = {
      all: (q, ...a) => sql.exec(q, ...a).toArray(),
      one: (q, ...a) => sql.exec(q, ...a).toArray()[0],
      run: (q, ...a) => { sql.exec(q, ...a); },
    };
    this.ledger = new Ledger(db);
    this.crowd = new Crowd(db, this.ledger, () => Date.now(), [env.CHANNEL_LOGIN || '', ...this.admins()]);
    this.docket = new Docket(db, this.ledger);
    this.clocks = new Clock(db);
    this.episodes = new Episodes(this.ledger, {
      fetch: (url, init) => timed(url, init, 8000),
    });
    this.salt = randomToken(16); // for the docket's daily limit: new on every start, kept nowhere
    this.liveCache = { at: 0, live: false, title: '', game: '' };
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); // answered without waking us
  }

  // Twitch and decapi addresses; the overrides exist only for local tests against a fake Twitch
  get idUrl() { return this.env.TWITCH_ID_URL || 'https://id.twitch.tv'; }
  get helixUrl() { return this.env.TWITCH_API_URL || 'https://api.twitch.tv'; }
  get decapiUrl() { return this.env.DECAPI_URL || 'https://decapi.me'; }

  origins() {
    return (this.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  }

  // the site's own desk (first allowed origin), for logins that come back without a known page
  get deskUrl() {
    const first = this.origins()[0] || '';
    return /^https:\/\/[a-z0-9.-]+$/.test(first) ? `${first}/redeem/` : null;
  }

  cors(request) {
    const origin = request.headers.get('origin');
    const h = { 'Vary': 'Origin' };
    if (origin && this.origins().includes(origin)) {
      h['Access-Control-Allow-Origin'] = origin;
      h['Access-Control-Allow-Headers'] = 'authorization, content-type';
      h['Access-Control-Allow-Methods'] = 'GET, POST, DELETE, OPTIONS';
      h['Access-Control-Max-Age'] = '600';
    }
    return h;
  }

  json(request, body, status = 200) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...this.cors(request) },
    });
  }

  // ---- Twitch ----
  async appToken() {
    const saved = this.ledger.get('app_token');
    if (saved && saved.expires > Date.now() + 60000) return saved.token;
    const r = await fetch(`${this.idUrl}/oauth2/token`, {
      method: 'POST',
      body: new URLSearchParams({
        client_id: this.env.TWITCH_CLIENT_ID, client_secret: this.env.TWITCH_CLIENT_SECRET, grant_type: 'client_credentials',
      }),
    });
    if (!r.ok) throw new Error(`app token ${r.status}`);
    const j = await r.json();
    this.ledger.set('app_token', { token: j.access_token, expires: Date.now() + j.expires_in * 1000 });
    return j.access_token;
  }

  // Live = Twitch says so (checked at most once a minute: Helix when the app has a secret,
  // otherwise decapi.me, the same public helper the /live/ page uses), or goober said so in the
  // last 10 minutes (it hears stream.online/offline), or the owner forced it from the admin desk.
  async live() {
    const forced = this.ledger.get('live_forced', null);
    if (forced !== null) return { live: !!forced, title: '', game: '', forced: true };
    if (Date.now() - this.liveCache.at > 60000) {
      this.liveCache.at = Date.now();
      this.asking = this.askTwitch();
      this.ctx.waitUntil(this.asking);
    }
    // Twitch's helpers can take many seconds. Nobody waits longer than this: they get the last answer, the new one follows.
    if (this.asking) await inTime(this.asking, 1500);
    const bot = this.ledger.get('bot_live', null);
    const botFresh = bot && Date.now() - bot.at < 600000;
    // goober hears Twitch's own stream.online/offline, so a fresh word from it wins
    const live = botFresh ? !!bot.live : this.liveCache.live;
    return { live, title: live ? this.liveCache.title : '', game: live ? this.liveCache.game : '', forced: false };
  }

  async askTwitch() {
    const login = encodeURIComponent(this.env.CHANNEL_LOGIN);
    try {
      if (this.env.TWITCH_CLIENT_ID && this.env.TWITCH_CLIENT_SECRET) {
        const token = await this.appToken();
        const r = await timed(`${this.helixUrl}/helix/streams?user_login=${login}`, {
          headers: { 'Client-Id': this.env.TWITCH_CLIENT_ID, Authorization: `Bearer ${token}` },
        });
        if (r.status === 401) this.ledger.del('app_token');
        if (r.ok) {
          const st = (await r.json()).data?.[0];
          this.liveCache.live = !!st;
          this.liveCache.title = st ? String(st.title || '').slice(0, 140) : '';
          this.liveCache.game = st ? String(st.game_name || '').slice(0, 60) : '';
        }
      } else {
        const r = await timed(`${this.decapiUrl}/twitch/uptime/${login}`, { headers: { 'user-agent': 'pausebreak-control' } });
        const text = r.ok ? (await r.text()).trim().toLowerCase() : '';
        if (/\boffline\b/.test(text)) {
          this.liveCache.live = false; this.liveCache.title = ''; this.liveCache.game = '';
        } else if (/\d+\s+(second|minute|hour|day)s?\b/.test(text)) {
          if (!this.liveCache.live) {
            const t = await timed(`${this.decapiUrl}/twitch/title/${login}`).catch(() => null);
            this.liveCache.title = t && t.ok ? (await t.text()).trim().slice(0, 140) : '';
          }
          this.liveCache.live = true;
        } // anything else (rate limit, outage): keep the last answer
      }
    } catch (e) { /* keep the last answer */ }
    this.asking = null;
  }

  admins() {
    return (this.env.ADMINS || this.env.CHANNEL_LOGIN || '').toLowerCase().split(',').map((s) => s.trim());
  }
  isAdmin(u) {
    return !!u && this.admins().includes(u.login);
  }

  // ---- letting go of things on time (crowd.js, docket.js and ledger.js say what goes when) ----
  async arm() {
    const all = [this.crowd.due(), this.docket.due(), this.ledger.due(), this.clocks.due()].filter((at) => at !== null);
    if (!all.length) return;
    const due = Math.min(...all);
    const set = await this.ctx.storage.getAlarm();
    if (set === null || set > due) await this.ctx.storage.setAlarm(Math.max(due, Date.now() + 1000));
  }
  async alarm() {
    this.crowd.sweep();
    this.docket.sweep();
    this.ledger.sweep();
    this.clocks.sweep();
    await this.arm();
  }

  // Called by the Worker itself (clock.js), never from outside
  async clock(fit, names) {
    this.clocks.count(fit, names);
    await this.arm();
  }

  // ---- the docket (/argue/): arguments people hand in. No login, so only our own pages may send, and little ----
  async docketCall(request, p, m) {
    if (p === '/api/docket' && m === 'GET') return this.json(request, { open: this.docket.open });
    if (m !== 'POST') return this.json(request, { ok: false, error: 'not_found' }, 404);
    if (!this.origins().includes(request.headers.get('origin') || '')) return this.json(request, { ok: false, error: 'not_here' }, 403);
    const text = await request.text();
    let b = null;
    if (text.length <= 4000) try { b = JSON.parse(text); } catch (e) { /* answered below */ }
    if (!b || typeof b !== 'object') return this.json(request, { ok: false, error: 'bad_request' }, 400);
    if (p === '/api/docket/back') {
      const key = String(b.key || '');
      return this.json(request, { ok: /^[0-9a-f]{32}$/.test(key) && this.docket.takeBack(b.no, await sha256(key)) });
    }
    const who = await sha256(this.salt + visitor(request));
    const key = randomToken(16);
    const r = this.docket.file(b, who, await sha256(key));
    if (r.ok) await this.arm();
    return this.json(request, r.ok ? { ...r, key } : r, r.ok ? 200 : 409);
  }

  forget(user_id) {
    this.ledger.forget(user_id);
    this.crowd.forget(user_id);
  }
  setOut(user_id, out) {
    if (!out) { this.ledger.optIn(user_id); return; }
    this.crowd.forget(user_id);
    this.ledger.optOut(user_id);
  }

  // ---- sockets ----
  broadcast(tag, msg) {
    const text = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets(tag)) {
      try { ws.send(text); } catch (e) { /* gone */ }
    }
  }

  announce(fx, source) {
    this.broadcast('overlay', fx);
    if (source === 'site' && !fx.test) {
      const line = fx.line ? ` (${fx.by} ${fx.line})` : '';
      this.broadcast('bot', { type: 'say', text: `${fx.by} redeemed ${fx.title} on the website${line}. pausebreak.live/redeem` });
    }
  }

  webSocketMessage(ws, message) {
    if (message === 'ping') ws.send('pong');
    else if (this.ctx.getTags(ws).includes('overlay')) ws.close(1008, 'read only'); // an overlay only listens
  }
  webSocketClose(ws, code) {
    try { ws.close(code, 'bye'); } catch (e) { /* already closed */ }
  }

  // Anybody may open the overlay, so one address gets a few and closes its own oldest with the next. The address is only
  // kept scrambled, with a salt that is new every day, and for a day after at most.
  async overlayTags(request) {
    const day = Math.floor(Date.now() / 86400000);
    let s = this.ledger.get('door_salt');
    if (s?.day !== day) this.ledger.set('door_salt', s = { day, salt: randomToken(16), old: s?.day === day - 1 ? s.salt : null });
    const tag = async (salt) => `a:${(await sha256(salt + visitor(request))).slice(0, 32)}`;
    const mine = await tag(s.salt);
    // yesterday's count too, or everybody gets a second set at midnight
    const open = [...(s.old ? this.ctx.getWebSockets(await tag(s.old)) : []), ...this.ctx.getWebSockets(mine)];
    for (const ws of open.slice(0, Math.max(0, open.length - PER_ADDRESS + 1))) {
      try { ws.close(1013, 'too many from here'); } catch (e) { /* gone */ }
    }
    return ['overlay', mine];
  }

  async socket(request, tag) {
    if (request.headers.get('upgrade') !== 'websocket') return new Response('expected a websocket', { status: 426 });
    let tags = [tag];
    if (tag === 'overlay') {
      tags = await this.overlayTags(request);
      const open = this.ctx.getWebSockets('overlay').filter((ws) => ws.readyState === 1);
      if (open.length >= OVERLAYS) {
        const leaves = open[makeRoom(open.map((ws) => this.ctx.getTags(ws)))];
        if (!leaves) return no(503, 'full_house', { 'retry-after': '60' });
        try { leaves.close(1013, 'full house'); } catch (e) { /* gone */ }
      }
    }
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], tags);
    pair[1].send(JSON.stringify({ type: 'hello', role: tag }));
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  // ---- auth ----
  async viewerFrom(request) {
    const t = bearer(request);
    if (!/^[0-9a-f]{64}$/.test(t)) return null;
    return this.ledger.session(await sha256(t));
  }

  // goober's key never has to travel: Walley makes it, and only its SHA-256 goes in wrangler.toml
  // (BOT_KEY_SHA256). A plain BOT_KEY secret works too (local testing).
  async botOk(request, url) {
    const key = bearer(request) || (url.pathname === '/ws/bot' ? url.searchParams.get('key') || '' : '');
    if (key.length < 32) return false;
    if (this.env.BOT_KEY_SHA256) return safeEqual(await sha256(key), String(this.env.BOT_KEY_SHA256).toLowerCase());
    return safeEqual(key, this.env.BOT_KEY || '');
  }

  // Canis reads the crowd with a key of its own, made on its box the same way: only the SHA-256 is here
  // (CROWD_KEY_SHA256). It opens nothing else, and goober's key does not open this.
  async readerOk(request) {
    const key = bearer(request);
    return key.length >= 32 && safeEqual(await sha256(key), String(this.env.CROWD_KEY_SHA256 || '').toLowerCase());
  }

  goodReturn(ret) {
    try {
      const u = new URL(ret);
      // only the desk reads what a login brings back, so nobody is ever sent anywhere else with it
      return this.origins().includes(u.origin) && /^\/redeem\/(?:index\.html)?$/.test(u.pathname) ? u.origin + u.pathname : null;
    } catch (e) { return null; }
  }

  async login(request, url) {
    const ret = this.goodReturn(url.searchParams.get('return') || '');
    if (!ret) return new Response('Unknown return page', { status: 400 });
    if (!this.env.TWITCH_CLIENT_ID) return new Response('Twitch login is not set up yet', { status: 503 });
    this.ledger.sweepLogins(LOGINS, LOGIN_MS);
    const state = randomToken(16);
    // PKCE: the app is a Twitch "Public" client, so there is no client secret anywhere
    const { verifier, challenge } = await pkcePair();
    this.ledger.set(`oauth:${state}`, { ret, at: Date.now(), verifier });
    const q = new URLSearchParams({
      client_id: this.env.TWITCH_CLIENT_ID,
      redirect_uri: `${url.origin}/auth/callback`,
      response_type: 'code',
      scope: '',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    return Response.redirect(`${this.idUrl}/oauth2/authorize?${q}`, 302);
  }

  // Who just said yes at Twitch, or nothing when Twitch says no. Throws when it can't be reached.
  async twitchUser(form) {
    const tr = await timed(`${this.idUrl}/oauth2/token`, { method: 'POST', body: new URLSearchParams(form) }, 10000);
    if (!tr.ok) return null;
    const { access_token } = await tr.json();
    try {
      const ur = await timed(`${this.helixUrl}/helix/users`, {
        headers: { 'Client-Id': this.env.TWITCH_CLIENT_ID, Authorization: `Bearer ${access_token}` },
      });
      return ur.ok ? (await ur.json()).data?.[0] : null;
    } finally { // we only needed who you are: hand the Twitch token straight back
      this.ctx.waitUntil(fetch(`${this.idUrl}/oauth2/revoke`, {
        method: 'POST', body: new URLSearchParams({ client_id: this.env.TWITCH_CLIENT_ID, token: access_token }),
      }).catch(() => {}));
    }
  }

  async callback(request, url) {
    const state = url.searchParams.get('state') || '';
    const saved = /^[0-9a-f]{32}$/.test(state) ? this.ledger.get(`oauth:${state}`) : null;
    if (saved) this.ledger.del(`oauth:${state}`);
    if (!saved || Date.now() - saved.at > LOGIN_MS) {
      // a consent screen left open too long: back to the desk with a note instead of a bare error page
      const back = saved?.ret || this.deskUrl;
      if (back) return Response.redirect(`${back}#pb_error=expired`, 302);
      return new Response('That login link expired. Go back and press Log in again.', { status: 400 });
    }
    const code = url.searchParams.get('code');
    if (!code) return Response.redirect(`${saved.ret}#pb_error=denied`, 302);
    const form = {
      client_id: this.env.TWITCH_CLIENT_ID, code, code_verifier: saved.verifier || '',
      grant_type: 'authorization_code', redirect_uri: `${url.origin}/auth/callback`,
    };
    if (this.env.TWITCH_CLIENT_SECRET) form.client_secret = this.env.TWITCH_CLIENT_SECRET; // only for a Confidential app
    let d;
    try { d = await this.twitchUser(form); } catch (e) { console.error('login', e && e.stack || e); } // Twitch is slow or down
    const u = cleanUser({ user_id: d?.id, login: d?.login, display_name: d?.display_name });
    if (!u) return Response.redirect(`${saved.ret}#pb_error=twitch`, 302);
    if (!this.ledger.isOut(u.user_id)) this.ledger.touch(u);
    const token = randomToken(32);
    this.ledger.saveSession(await sha256(token), u);
    return Response.redirect(`${saved.ret}#pb=${token}`, 302);
  }

  async me(request, u) {
    if (this.ledger.isOut(u.user_id)) {
      return { user: { login: u.login, display_name: u.display_name }, points: 0, lifetime: 0, rank: null, admin: this.isAdmin(u), out: true };
    }
    this.ledger.touch(u);
    const stocking = this.ledger.stocking(u.user_id); // (only the call that finds it says so)
    const row = this.ledger.viewer(u.user_id);
    return {
      user: { login: row.login, display_name: row.display_name }, stocking,
      points: row.points, lifetime: row.lifetime, rank: this.ledger.rank(u.user_id), admin: this.isAdmin(u),
      out: false, visits: this.crowd.mine(u.user_id),
      // the owner can test fire everything, also what isn't in season yet
      ...(this.isAdmin(u) ? { tests: REWARDS.map(({ id, title }) => ({ id, title })) } : {}),
    };
  }

  async status() {
    const l = await this.live();
    return {
      live: l.live, title: l.title, game: l.game, forced: l.forced,
      paused: this.ledger.get('paused', false),
      cooldowns: Object.fromEntries(Object.values(BY_ID).filter((r) => inSeason(r, Date.now())).map((r) => [r.id, this.ledger.cooldownLeft(r)])),
    };
  }

  async fetch(request) {
    const url = new URL(request.url);
    const p = url.pathname;
    const m = request.method;
    try {
      if (m === 'OPTIONS') return new Response(null, { status: 204, headers: this.cors(request) });

      if (p === '/' && m === 'GET') return new Response('Pause Break control is on the air.', { headers: { 'content-type': 'text/plain' } });
      if (p === '/ws/overlay') return this.socket(request, 'overlay');
      if (p === '/auth/login' && m === 'GET') return this.login(request, url);
      if (p === '/auth/callback' && m === 'GET') return this.callback(request, url);
      // local testing only: .dev.vars sets DEV_LOGIN=1; never set on the real Worker
      if (p === '/auth/dev' && m === 'GET' && this.env.DEV_LOGIN === '1') {
        const ret = this.goodReturn(url.searchParams.get('return') || '');
        const n = url.searchParams.get('login') || 'tester';
        const u = cleanUser({ user_id: String(n.length * 7919 + n.charCodeAt(0)), login: n, display_name: n });
        if (!ret || !u) return new Response('bad', { status: 400 });
        this.ledger.touch(u);
        const token = randomToken(32);
        this.ledger.saveSession(await sha256(token), u);
        return Response.redirect(`${ret}#pb=${token}`, 302);
      }

      if (p === '/api/rewards' && m === 'GET') return this.json(request, { rewards: publicRewards(), ...(await this.status()) });
      if (p === '/api/status' && m === 'GET') return this.json(request, await this.status());
      if (p === '/api/leaderboard' && m === 'GET') return this.json(request, { top: this.ledger.leaderboard(20) });
      if (p === '/api/feed' && m === 'GET') {
        const feed = this.ledger.feed(15).map((r) => ({
          id: r.id, by: r.display_name, reward: r.reward, title: BY_ID[r.reward]?.title || r.reward,
          line: lineOf(BY_ID[r.reward], r.choice), at: r.at,
        }));
        return this.json(request, { feed });
      }
      if (p === '/api/episodes' && m === 'GET') {
        try { return this.json(request, await this.episodes.list()); }
        catch (e) {
          try { return this.json(request, this.episodes.payload()); }
          catch (ignored) { return this.json(request, { updated: null, episodes: [] }); }
        }
      }

      // ---- goober ----
      if (p.startsWith('/api/bot/') || p === '/ws/bot') {
        if (!(await this.botOk(request, url))) return this.json(request, { ok: false, error: 'bad_key' }, 401);
        if (p === '/ws/bot') return this.socket(request, 'bot');
        if (p === '/api/bot/activity' && m === 'POST') {
          const b = await said(request);
          if (typeof b.live === 'boolean') this.ledger.set('bot_live', { live: b.live, at: Date.now() });
          const l = await this.live();
          const found = [];
          const given = this.ledger.activity(b.events, l.live, (name) => found.push(name));
          if (found.length) this.broadcast('bot', { type: 'say', text: stockingLine(found) });
          return this.json(request, { ok: true, live: l.live, given });
        }
        if (p === '/api/bot/points' && m === 'GET') {
          const row = this.ledger.viewer(url.searchParams.get('user_id') || '');
          return this.json(request, row ? { points: row.points, rank: this.ledger.rank(row.user_id) } : { points: 0, rank: null });
        }
        if (p === '/api/bot/redeem' && m === 'POST') {
          const b = await said(request);
          const u = cleanUser(b);
          if (!u) return this.json(request, { ok: false, error: 'bad_user' }, 400);
          const l = await this.live();
          const r = this.ledger.redeem(u, b.reward, b.input, { live: l.live, source: 'chat' });
          if (r.ok) this.announce(r.fx, 'chat');
          return this.json(request, r.ok ? { ok: true, points: r.points } : r);
        }
        if (p === '/api/bot/crowd' && m === 'POST') {
          const answer = this.crowd.report(await said(request));
          await this.arm();
          return this.json(request, answer);
        }
        if (p === '/api/bot/out' && m === 'POST') {
          const b = await said(request);
          if (!/^[0-9]{1,20}$/.test(String(b.user_id ?? '')) || typeof b.out !== 'boolean') return this.json(request, { ok: false, error: 'bad_user' }, 400);
          this.setOut(String(b.user_id), b.out);
          await this.arm();
          return this.json(request, { ok: true, out: b.out });
        }
        return this.json(request, { ok: false, error: 'not_found' }, 404);
      }

      // ---- Canis ----
      if (p === '/api/crowd' && m === 'GET') {
        if (!(await this.readerOk(request))) return this.json(request, { ok: false, error: 'bad_key' }, 401);
        return this.json(request, this.crowd.read());
      }
      if (p === '/api/clocks' && m === 'GET') {
        if (!(await this.readerOk(request))) return this.json(request, { ok: false, error: 'bad_key' }, 401);
        return this.json(request, this.clocks.read());
      }
      if (p === '/api/removed' && m === 'GET') {
        if (!(await this.readerOk(request))) return this.json(request, { ok: false, error: 'bad_key' }, 401);
        return this.json(request, this.crowd.readRemoved(url.searchParams.get('day') || ''));
      }

      if (p === '/api/docket' || p === '/api/docket/back') return this.docketCall(request, p, m);

      // ---- logged-in viewers ----
      if (p.startsWith('/api/')) {
        const u = await this.viewerFrom(request);
        if (!u) return this.json(request, { ok: false, error: 'login' }, 401);
        if (p === '/api/me' && m === 'GET') return this.json(request, await this.me(request, u));
        if (p === '/api/me' && m === 'DELETE') { this.forget(u.user_id); await this.arm(); return this.json(request, { ok: true }); }
        if (p === '/api/out' && m === 'POST') {
          const b = await said(request);
          if (typeof b.out !== 'boolean') return this.json(request, { ok: false, error: 'bad_request' }, 400);
          this.setOut(u.user_id, b.out);
          await this.arm();
          return this.json(request, { ok: true, out: b.out });
        }
        if (p === '/api/logout' && m === 'POST') { this.ledger.dropSession(await sha256(bearer(request))); return this.json(request, { ok: true }); }
        if (p === '/api/redeem' && m === 'POST') {
          const b = await said(request);
          const l = await this.live();
          const r = this.ledger.redeem(u, b.reward, b.input, { live: l.live, source: 'site' });
          if (r.ok) this.announce(r.fx, 'site');
          return this.json(request, r.ok ? { ok: true, points: r.points } : r, r.ok ? 200 : 409);
        }
        if (p === '/api/admin/docket' && m === 'GET') {
          if (!this.isAdmin(u)) return this.json(request, { ok: false, error: 'not_admin' }, 403);
          return this.json(request, { ok: true, open: this.docket.open, cases: this.docket.list() });
        }
        if (p === '/api/admin' && m === 'POST') {
          if (!this.isAdmin(u)) return this.json(request, { ok: false, error: 'not_admin' }, 403);
          const b = await said(request);
          if (b.action === 'pause') this.ledger.set('paused', true);
          else if (b.action === 'resume') this.ledger.set('paused', false);
          else if (b.action === 'live') {
            if (b.value === null || b.value === undefined) this.ledger.del('live_forced');
            else this.ledger.set('live_forced', !!b.value);
            this.liveCache.at = 0;
          } else if (b.action === 'test') {
            const r = this.ledger.redeem(u, b.reward, b.input ?? 1, { admin: true, test: true, source: 'test' });
            if (!r.ok) return this.json(request, r, 409);
            this.announce(r.fx, 'test');
          } else if (b.action === 'grant') {
            const who = String(b.login || '').toLowerCase();
            const row = this.ledger.db.one('SELECT user_id FROM viewers WHERE login = ?', who);
            const n = Math.trunc(Number(b.points));
            if (!row || !Number.isFinite(n) || Math.abs(n) > 100000) return this.json(request, { ok: false, error: 'bad_grant' }, 400);
            this.ledger.add(row.user_id, n);
          } else if (b.action === 'docket') {
            if (b.do === 'open' || b.do === 'close') this.docket.open = b.do === 'open';
            else if (b.do === 'keep' || b.do === 'unkeep') this.docket.keep(b.no, b.do === 'keep');
            else if (b.do === 'toss') this.docket.toss(b.no);
            else return this.json(request, { ok: false, error: 'unknown_action' }, 400);
          } else return this.json(request, { ok: false, error: 'unknown_action' }, 400);
          return this.json(request, { ok: true, ...(await this.status()) });
        }
      }
      return this.json(request, { ok: false, error: 'not_found' }, 404);
    } catch (e) {
      console.error(p, e && e.stack || e); // for us, in the Worker's log; a stranger only hears that it failed
      return this.json(request, { ok: false, error: 'server' }, 500);
    }
  }
}
