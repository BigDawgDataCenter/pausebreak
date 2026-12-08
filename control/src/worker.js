// Pause Break control: points, redemptions and the overlay feed for PauseBreakTV.
// One Durable Object ("station") holds everything in SQLite and the live sockets.
//
// Public:   GET  /api/rewards  /api/leaderboard  /api/feed  /api/status
//           GET  /ws/overlay                         (OBS overlay, read-only feed)
// Viewers:  GET  /auth/login?return=<page>  ->  Twitch  ->  /auth/callback  ->  <page>#pb=<token>
//           GET  /api/me   POST /api/redeem {reward, input}   POST /api/logout   DELETE /api/me
//           (Authorization: Bearer <token>)
// Admin:    POST /api/admin {action: pause|resume|test|grant|live, ...}  (logged-in channel owner)
// goober:   POST /api/bot/activity  GET /api/bot/points  POST /api/bot/redeem  GET /ws/bot
//           (Authorization: Bearer <BOT_KEY>)
import { DurableObject } from 'cloudflare:workers';
import { Ledger, cleanUser } from './ledger.js';
import { publicRewards, BY_ID } from './rewards.js';

export default {
  async fetch(request, env) {
    const stub = env.STATION.get(env.STATION.idFromName('station'));
    return stub.fetch(request);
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
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !a.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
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
    this.ledger = new Ledger({
      all: (q, ...a) => sql.exec(q, ...a).toArray(),
      one: (q, ...a) => sql.exec(q, ...a).toArray()[0],
      run: (q, ...a) => { sql.exec(q, ...a); },
    });
    this.liveCache = { at: 0, live: false, title: '', game: '' };
  }

  origins() {
    return (this.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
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
    const r = await fetch('https://id.twitch.tv/oauth2/token', {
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

  // Live = Twitch says so (checked at most once a minute), or goober said so in the last 10 minutes,
  // or the owner forced it from the admin panel.
  async live() {
    const forced = this.ledger.get('live_forced', null);
    if (forced !== null) return { live: !!forced, title: '', game: '', forced: true };
    if (Date.now() - this.liveCache.at > 60000 && this.env.TWITCH_CLIENT_ID && this.env.TWITCH_CLIENT_SECRET) {
      this.liveCache.at = Date.now();
      try {
        const token = await this.appToken();
        const r = await fetch(`https://api.twitch.tv/helix/streams?user_login=${encodeURIComponent(this.env.CHANNEL_LOGIN)}`, {
          headers: { 'Client-Id': this.env.TWITCH_CLIENT_ID, Authorization: `Bearer ${token}` },
        });
        if (r.status === 401) this.ledger.del('app_token');
        if (r.ok) {
          const s = (await r.json()).data?.[0];
          this.liveCache.live = !!s;
          this.liveCache.title = s ? String(s.title || '').slice(0, 140) : '';
          this.liveCache.game = s ? String(s.game_name || '').slice(0, 60) : '';
        }
      } catch (e) { /* keep the last answer */ }
    }
    const bot = this.ledger.get('bot_live', null);
    const botLive = bot && Date.now() - bot.at < 600000 ? bot.live : false;
    return { live: this.liveCache.live || botLive, title: this.liveCache.title, game: this.liveCache.game, forced: false };
  }

  isAdmin(u) {
    const admins = (this.env.ADMINS || this.env.CHANNEL_LOGIN || '').toLowerCase().split(',').map((s) => s.trim());
    return !!u && admins.includes(u.login);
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
      this.broadcast('bot', { type: 'say', text: `${fx.by} redeemed ${fx.title} on the website${line}. pausebreak.bigdaddydatacenter.com/redeem` });
    }
  }

  webSocketMessage(ws, message) {
    if (message === 'ping') ws.send('pong');
  }
  webSocketClose(ws, code) {
    try { ws.close(code, 'bye'); } catch (e) { /* already closed */ }
  }

  socket(request, tag) {
    if (request.headers.get('upgrade') !== 'websocket') return new Response('expected a websocket', { status: 426 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [tag]);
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

  goodReturn(ret) {
    try {
      const u = new URL(ret);
      return this.origins().includes(u.origin) ? u.origin + u.pathname : null;
    } catch (e) { return null; }
  }

  async login(request, url) {
    const ret = this.goodReturn(url.searchParams.get('return') || '');
    if (!ret) return new Response('Unknown return page', { status: 400 });
    if (!this.env.TWITCH_CLIENT_ID) return new Response('Twitch login is not set up yet', { status: 503 });
    const state = randomToken(16);
    this.ledger.set(`oauth:${state}`, { ret, at: Date.now() });
    const q = new URLSearchParams({
      client_id: this.env.TWITCH_CLIENT_ID,
      redirect_uri: `${url.origin}/auth/callback`,
      response_type: 'code',
      scope: '',
      state,
    });
    return Response.redirect(`https://id.twitch.tv/oauth2/authorize?${q}`, 302);
  }

  async callback(request, url) {
    const state = url.searchParams.get('state') || '';
    const saved = /^[0-9a-f]{32}$/.test(state) ? this.ledger.get(`oauth:${state}`) : null;
    if (saved) this.ledger.del(`oauth:${state}`);
    if (!saved || Date.now() - saved.at > 600000) return new Response('That login link expired. Go back and press Log in again.', { status: 400 });
    const code = url.searchParams.get('code');
    if (!code) return Response.redirect(`${saved.ret}#pb_error=denied`, 302);
    const tr = await fetch('https://id.twitch.tv/oauth2/token', {
      method: 'POST',
      body: new URLSearchParams({
        client_id: this.env.TWITCH_CLIENT_ID, client_secret: this.env.TWITCH_CLIENT_SECRET,
        code, grant_type: 'authorization_code', redirect_uri: `${url.origin}/auth/callback`,
      }),
    });
    if (!tr.ok) return Response.redirect(`${saved.ret}#pb_error=twitch`, 302);
    const { access_token } = await tr.json();
    const ur = await fetch('https://api.twitch.tv/helix/users', {
      headers: { 'Client-Id': this.env.TWITCH_CLIENT_ID, Authorization: `Bearer ${access_token}` },
    });
    // we only needed who you are: hand the Twitch token straight back
    this.ctx.waitUntil(fetch('https://id.twitch.tv/oauth2/revoke', {
      method: 'POST', body: new URLSearchParams({ client_id: this.env.TWITCH_CLIENT_ID, token: access_token }),
    }).catch(() => {}));
    if (!ur.ok) return Response.redirect(`${saved.ret}#pb_error=twitch`, 302);
    const d = (await ur.json()).data?.[0];
    const u = cleanUser({ user_id: d?.id, login: d?.login, display_name: d?.display_name });
    if (!u) return Response.redirect(`${saved.ret}#pb_error=twitch`, 302);
    this.ledger.touch(u);
    const token = randomToken(32);
    this.ledger.saveSession(await sha256(token), u);
    return Response.redirect(`${saved.ret}#pb=${token}`, 302);
  }

  async me(request, u) {
    const row = this.ledger.touch(u);
    return {
      user: { login: row.login, display_name: row.display_name },
      points: row.points, lifetime: row.lifetime, rank: this.ledger.rank(u.user_id), admin: this.isAdmin(u),
    };
  }

  async status() {
    const l = await this.live();
    return {
      live: l.live, title: l.title, game: l.game, forced: l.forced,
      paused: this.ledger.get('paused', false),
      cooldowns: Object.fromEntries(Object.values(BY_ID).map((r) => [r.id, this.ledger.cooldownLeft(r)])),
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
          line: r.choice !== null && BY_ID[r.reward]?.choices ? BY_ID[r.reward].choices[r.choice] : null, at: r.at,
        }));
        return this.json(request, { feed });
      }

      // ---- goober ----
      if (p.startsWith('/api/bot/') || p === '/ws/bot') {
        if (!(await this.botOk(request, url))) return this.json(request, { ok: false, error: 'bad_key' }, 401);
        if (p === '/ws/bot') return this.socket(request, 'bot');
        if (p === '/api/bot/activity' && m === 'POST') {
          const b = await request.json();
          if (typeof b.live === 'boolean') this.ledger.set('bot_live', { live: b.live, at: Date.now() });
          const l = await this.live();
          const given = this.ledger.activity(b.events, l.live);
          return this.json(request, { ok: true, live: l.live, given });
        }
        if (p === '/api/bot/points' && m === 'GET') {
          const row = this.ledger.viewer(url.searchParams.get('user_id') || '');
          return this.json(request, row ? { points: row.points, rank: this.ledger.rank(row.user_id) } : { points: 0, rank: null });
        }
        if (p === '/api/bot/redeem' && m === 'POST') {
          const b = await request.json();
          const u = cleanUser(b);
          if (!u) return this.json(request, { ok: false, error: 'bad_user' }, 400);
          const l = await this.live();
          const r = this.ledger.redeem(u, b.reward, b.input, { live: l.live, source: 'chat' });
          if (r.ok) this.announce(r.fx, 'chat');
          return this.json(request, r.ok ? { ok: true, points: r.points } : r);
        }
        return this.json(request, { ok: false, error: 'not_found' }, 404);
      }

      // ---- logged-in viewers ----
      if (p.startsWith('/api/')) {
        const u = await this.viewerFrom(request);
        if (!u) return this.json(request, { ok: false, error: 'login' }, 401);
        if (p === '/api/me' && m === 'GET') return this.json(request, await this.me(request, u));
        if (p === '/api/me' && m === 'DELETE') { this.ledger.forget(u.user_id); return this.json(request, { ok: true }); }
        if (p === '/api/logout' && m === 'POST') { this.ledger.dropSession(await sha256(bearer(request))); return this.json(request, { ok: true }); }
        if (p === '/api/redeem' && m === 'POST') {
          const b = await request.json();
          const l = await this.live();
          const r = this.ledger.redeem(u, b.reward, b.input, { live: l.live, source: 'site' });
          if (r.ok) this.announce(r.fx, 'site');
          return this.json(request, r.ok ? { ok: true, points: r.points } : r, r.ok ? 200 : 409);
        }
        if (p === '/api/admin' && m === 'POST') {
          if (!this.isAdmin(u)) return this.json(request, { ok: false, error: 'not_admin' }, 403);
          const b = await request.json();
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
          } else return this.json(request, { ok: false, error: 'unknown_action' }, 400);
          return this.json(request, { ok: true, ...(await this.status()) });
        }
      }
      return this.json(request, { ok: false, error: 'not_found' }, 404);
    } catch (e) {
      return this.json(request, { ok: false, error: 'server', detail: String(e && e.message || e).slice(0, 200) }, 500);
    }
  }
}
