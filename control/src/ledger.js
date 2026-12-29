// The points ledger: plain logic over a tiny SQL interface, so it runs the same inside the
// Durable Object (SQLite) and in the tests (node:sqlite).
//   db.all(sql, ...args) -> rows    db.one(sql, ...args) -> row | undefined    db.run(sql, ...args)
import { BY_ID, EARN, STOCKING, inSeason, lineOf, pickChoice } from './rewards.js';

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS viewers (
     user_id TEXT PRIMARY KEY, login TEXT NOT NULL, display_name TEXT NOT NULL,
     points INTEGER NOT NULL DEFAULT 0, lifetime INTEGER NOT NULL DEFAULT 0,
     last_chat INTEGER NOT NULL DEFAULT 0, last_present INTEGER NOT NULL DEFAULT 0,
     last_redeem INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS viewers_points ON viewers(points DESC)`,
  `CREATE TABLE IF NOT EXISTS redemptions (
     id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, display_name TEXT NOT NULL,
     reward TEXT NOT NULL, choice INTEGER, cost INTEGER NOT NULL, source TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (
     hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, login TEXT NOT NULL, display_name TEXT NOT NULL,
     expires INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  // people who asked not to be counted: the ID so we can leave them alone, and when. Nothing else.
  `CREATE TABLE IF NOT EXISTS optout (user_id TEXT PRIMARY KEY, at INTEGER NOT NULL)`,
];

const LOGIN_RE = /^[a-z0-9_]{1,25}$/;
const ID_RE = /^[0-9]{1,20}$/;

export function cleanUser(u) {
  if (!u) return null;
  const user_id = String(u.user_id ?? '');
  const login = String(u.login ?? '').toLowerCase();
  let display_name = String(u.display_name ?? u.login ?? '').slice(0, 40);
  if (!ID_RE.test(user_id) || !LOGIN_RE.test(login)) return null;
  // Twitch display names are the login with other capitals, or a localized name; keep it plain
  if (!display_name || /[<>\u0000-\u001f]/.test(display_name)) display_name = login;
  return { user_id, login, display_name };
}

export class Ledger {
  constructor(db, now = () => Date.now(), random = Math.random) {
    this.db = db;
    this.now = now;
    this.random = random;
    for (const s of SCHEMA) db.run(s);
    this.hidden = () => []; // who isn't on the leaderboard: crowd.js knows who only came to sell viewers
  }

  // ---- small key/value state (paused, cooldowns, oauth states) ----
  get(k, fallback = null) {
    const r = this.db.one('SELECT v FROM kv WHERE k = ?', k);
    return r ? JSON.parse(r.v) : fallback;
  }
  set(k, v) {
    this.db.run('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, JSON.stringify(v));
  }
  del(k) { this.db.run('DELETE FROM kv WHERE k = ?', k); }
  // Logins somebody started and never finished: gone after `ms`, and never more than `most` waiting.
  sweepLogins(most, ms) {
    this.db.run("DELETE FROM kv WHERE k >= 'oauth:' AND k < 'oauth;' AND json_extract(v, '$.at') < ?", this.now() - ms);
    this.db.run(`DELETE FROM kv WHERE k IN (SELECT k FROM kv WHERE k >= 'oauth:' AND k < 'oauth;'
      ORDER BY json_extract(v, '$.at') DESC LIMIT -1 OFFSET ?)`, most - 1);
  }

  // ---- viewers ----
  viewer(user_id) {
    return this.db.one('SELECT * FROM viewers WHERE user_id = ?', String(user_id));
  }

  // Makes sure a viewer exists (welcome bonus once), keeps their name fresh. Returns the row.
  touch(u) {
    const t = this.now();
    const row = this.viewer(u.user_id);
    if (!row) {
      this.db.run(
        'INSERT INTO viewers (user_id, login, display_name, points, lifetime, created) VALUES (?, ?, ?, ?, ?, ?)',
        u.user_id, u.login, u.display_name, EARN.welcome, EARN.welcome, t,
      );
    } else if (row.login !== u.login || row.display_name !== u.display_name) {
      this.db.run('UPDATE viewers SET login = ?, display_name = ? WHERE user_id = ?', u.login, u.display_name, u.user_id);
    }
    return this.viewer(u.user_id);
  }

  add(user_id, n) {
    this.db.run('UPDATE viewers SET points = points + ?, lifetime = lifetime + MAX(?, 0) WHERE user_id = ?', n, n, user_id);
  }

  // The Christmas stocking (rewards.js). Returns the points it held, 0 when they had it already or it isn't Christmas.
  // The mark that says you had yours is erased with the rest of you (forget).
  stocking(user_id) {
    if (!inSeason(STOCKING, this.now()) || this.get(`stocking:${user_id}`)) return 0;
    this.set(`stocking:${user_id}`, this.now());
    this.add(user_id, STOCKING.points);
    return STOCKING.points;
  }

  // ---- opting out: erase the person, then ignore them until they ask to come back ----
  isOut(user_id) { return !!this.db.one('SELECT 1 AS yes FROM optout WHERE user_id = ?', String(user_id)); }
  outList() { return this.db.all('SELECT user_id FROM optout').map((r) => r.user_id); }
  optOut(user_id) {
    this.forget(user_id);
    this.db.run('INSERT OR IGNORE INTO optout (user_id, at) VALUES (?, ?)', String(user_id), this.now());
  }
  optIn(user_id) { this.db.run('DELETE FROM optout WHERE user_id = ?', String(user_id)); }

  // The bot's report. Points only count while live. Returns how many points went out.
  // onStocking(name) hears who just found theirs: only people who said something, never who sat there quietly.
  activity(events, live, onStocking = () => {}) {
    if (!Array.isArray(events)) return 0;
    let given = 0;
    const t = this.now();
    for (const e of events.slice(0, 2000)) {
      const u = cleanUser(e);
      if (!u || this.isOut(u.user_id)) continue;
      const row = this.touch(u);
      if (!live) continue;
      if (e.kind === 'chat' && t - row.last_chat >= EARN.chatEveryS * 1000) {
        this.db.run('UPDATE viewers SET last_chat = ? WHERE user_id = ?', t, u.user_id);
        this.add(u.user_id, EARN.chat);
        given += EARN.chat;
        const gift = this.stocking(u.user_id);
        given += gift;
        if (gift) onStocking(u.display_name);
      } else if (e.kind === 'present' && t - row.last_present >= EARN.presentEveryS * 1000) {
        this.db.run('UPDATE viewers SET last_present = ? WHERE user_id = ?', t, u.user_id);
        this.add(u.user_id, EARN.present);
        given += EARN.present;
      }
    }
    return given;
  }

  rank(user_id) {
    const row = this.viewer(user_id);
    if (!row) return null;
    const r = this.db.one('SELECT COUNT(*) AS n FROM viewers WHERE points > ?', row.points);
    return r.n + 1 - this.hidden().filter((id) => this.viewer(id)?.points > row.points).length;
  }

  leaderboard(n = 20) {
    const skip = this.hidden();
    return this.db.all(
      'SELECT user_id, display_name, login, points FROM viewers WHERE points > 0 ORDER BY points DESC, created ASC LIMIT ?', n + skip.length,
    ).filter((r) => !skip.includes(r.user_id)).slice(0, n).map(({ display_name, login, points }) => ({ display_name, login, points }));
  }

  cooldownLeft(reward) {
    const last = this.get(`cd:${reward.id}`, 0);
    return Math.max(0, Math.ceil((last + reward.cooldown * 1000 - this.now()) / 1000));
  }

  // Who is in this present: anybody but the last two, saying one of their lines. {i, id, take}
  unwrap(reward) {
    const last = this.get(`inside:${reward.id}`, []);
    const open = reward.inside.map((who, i) => ({ ...who, i })).filter((who) => !last.includes(who.id));
    const who = open[Math.floor(this.random() * open.length)];
    this.set(`inside:${reward.id}`, [who.id, ...last].slice(0, 2));
    return { i: who.i, id: who.id, take: 1 + Math.floor(this.random() * who.lines) };
  }

  // Spend points. Returns {ok, ...}. opts: {live, admin, source, test}
  redeem(u, rewardId, input, opts = {}) {
    const reward = BY_ID[String(rewardId || '').toLowerCase()];
    if (!reward || (!opts.test && !inSeason(reward, this.now()))) return { ok: false, error: 'unknown_reward' };
    if (this.isOut(u.user_id)) return { ok: false, error: 'opted_out' };
    const choice = pickChoice(reward, input);
    if (choice === null) return { ok: false, error: 'needs_choice', choices: reward.choices };
    const admin = !!opts.admin;
    if (!admin && this.get('paused', false)) return { ok: false, error: 'paused' };
    if (!admin && !opts.live) return { ok: false, error: 'offline' };
    const left = this.cooldownLeft(reward);
    if (!admin && left > 0) return { ok: false, error: 'cooldown', wait: left };
    const t = this.now();
    const row = this.touch(u);
    if (!admin && t - row.last_redeem < 3000) return { ok: false, error: 'slow_down', wait: 3 };
    const cost = opts.test ? 0 : reward.cost;
    if (row.points < cost) return { ok: false, error: 'not_enough_points', points: row.points, cost };
    // one statement so two quick presses can never spend the same points twice
    this.db.run('UPDATE viewers SET points = points - ?, last_redeem = ? WHERE user_id = ? AND points >= ?', cost, t, u.user_id, cost);
    this.set(`cd:${reward.id}`, t);
    const inside = reward.inside ? this.unwrap(reward) : null;
    const kept = reward.choices ? choice : inside ? inside.i : null;
    this.db.run(
      'INSERT INTO redemptions (user_id, display_name, reward, choice, cost, source, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      u.user_id, row.display_name, reward.id, kept, cost, opts.test ? 'test' : (opts.source || 'site'), t,
    );
    const id = this.db.one('SELECT MAX(id) AS id FROM redemptions').id;
    this.db.run('DELETE FROM redemptions WHERE id <= ?', id - 5000); // keep the log small
    const fx = {
      type: 'fx', id, reward: reward.id, title: reward.title, by: row.display_name,
      line: lineOf(reward, kept), test: !!opts.test, at: t,
    };
    if (inside) Object.assign(fx, { who: inside.id, take: inside.take });
    return { ok: true, points: this.viewer(u.user_id).points, fx };
  }

  // the public tape; the owner's test fires play on the overlay but stay off it
  feed(n = 15) {
    return this.db.all("SELECT id, display_name, reward, choice, at FROM redemptions WHERE source != 'test' ORDER BY id DESC LIMIT ?", n);
  }

  forget(user_id) {
    this.db.run('DELETE FROM viewers WHERE user_id = ?', user_id);
    this.db.run('DELETE FROM redemptions WHERE user_id = ?', user_id);
    this.db.run('DELETE FROM sessions WHERE user_id = ?', user_id);
    this.del(`stocking:${user_id}`);
  }

  // ---- website sessions (token hashes only) ----
  saveSession(hash, u, days = 30) {
    this.db.run('DELETE FROM sessions WHERE expires < ?', this.now());
    this.db.run(
      'INSERT INTO sessions (hash, user_id, login, display_name, expires) VALUES (?, ?, ?, ?, ?)',
      hash, u.user_id, u.login, u.display_name, this.now() + days * 86400000,
    );
  }
  session(hash) {
    const s = this.db.one('SELECT * FROM sessions WHERE hash = ?', hash);
    if (!s || s.expires < this.now()) return null;
    return { user_id: s.user_id, login: s.login, display_name: s.display_name };
  }
  dropSession(hash) { this.db.run('DELETE FROM sessions WHERE hash = ?', hash); }
}
