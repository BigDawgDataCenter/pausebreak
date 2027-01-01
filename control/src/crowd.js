// Who watches. Plain logic over the same tiny SQL interface as ledger.js.
//
// What it keeps and for how long. src/privacy/index.html tells viewers the same thing: change both.
//   crowd            one row per person: visits and counts, never a word they said. Whoever only chats between
//                    shows has one too, with no visits in it. Gone 90 days after they were last here.
//   facts            what anyone can see on their Twitch profile (bio, followers...). Gone after 24
//                    hours unless goober looked it up again; he does, daily, for people seen lately.
//   owners           names of the channels whose emotes people use here. Same 24 hours.
//   nights, minutes  the shape of each show night. Group numbers only, no ID and no name. Kept.
//   pitches          ads goober took down ("cheap viewers", "add me on discord"): who, when and the words,
//                    so the same ad gets caught under its next name. 90 days, like his own log. Whoever sold
//                    viewers or followers stays for good: the same sellers come back for years.
//   bots             known bots that sat in the chat list. 90 days after they were last there.
//   cases            what a person has to report to Twitch or YouTube (a threat, hate, a creep, a seller): who, when, the
//                    words, the link, and the report goober wrote. A year, because an answer by email can take that long.
//                    From YouTube 30 days, that's their rule for programs (developers.google.com/youtube/terms/developer-policies,
//                    III.E.4), from anywhere else 90. The one thing that opting out doesn't take back.
//   removed          every comment and chat line we took down on any of our pages, for the day by day log in Canis: who, when, the words,
//                    why, and what was done. 90 days, YouTube 30, counted from when it went. Opting out empties the words, except proof.
//   removed_days     how many of those there were on a day. Numbers only, nobody's name, ID or words. Kept.
// Someone who opted out (ledger.js keeps that list) never gets a row in any of the others.
import { cleanUser } from './ledger.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;
export const KEEP = { facts: DAY, refresh: 20 * HOUR, away: 90 * DAY, lookup: 30 * DAY, twitch: 365 * DAY, youtube: 30 * DAY, other: 90 * DAY };
const LATE = 3 * DAY; // goober holds on to a report while he can't reach us: this old, it still counts for when it was written
const PAUSE = HOUR; // a stream that dropped and is back within this is the same show
const PITCH = ['plug', 'scam', 'offsite', 'link']; // the kinds of ad goober reports (ads.py says how he sorts them)
const DID = ['ban', 'timeout']; // what goober did about one of the cases. Anything else: it didn't work
const CASES = ['swat', 'threat', 'hate', 'creepy', 'seller'];
const GONE = ['swat', 'threat', 'hate', 'creepy', 'insult', 'brigade', 'ad', 'ai', 'politics', 'spam', 'door', 'other']; // why a line went. 'door': nobody new got in just then
const HOW = ['ban', 'timeout', 'delete', 'hold', 'hide'];
const GONE_TWITCH = 90 * DAY; // like goober's own log. A case stays longer, a line that was only taken down doesn't
const OLD = 2 * DAY; // written so long before it went: that was a clean-up, not that day's trouble
const A_DAY = 2000; // lines of one day that Canis gets to see. The numbers count them all
const EXPIRES = "kind != 'scam'"; // scam = viewers and followers for sale, the one kind with no end date
const FEW = 5; // a night's make-up (how old the accounts are...) is only written down for this many people

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS crowd (
     user_id TEXT PRIMARY KEY, login TEXT NOT NULL, display_name TEXT NOT NULL,
     first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL,
     nights INTEGER NOT NULL DEFAULT 0, seen TEXT NOT NULL DEFAULT '[]',
     talk_nights INTEGER NOT NULL DEFAULT 0, talk_night TEXT,
     first_talk INTEGER, answered INTEGER NOT NULL DEFAULT 0,
     minutes INTEGER NOT NULL DEFAULT 0, msgs INTEGER NOT NULL DEFAULT 0,
     laughs INTEGER NOT NULL DEFAULT 0, questions INTEGER NOT NULL DEFAULT 0,
     replies INTEGER NOT NULL DEFAULT 0, emotes INTEGER NOT NULL DEFAULT 0,
     commands INTEGER NOT NULL DEFAULT 0, emote_from TEXT NOT NULL DEFAULT '{}')`,
  `CREATE INDEX IF NOT EXISTS crowd_last ON crowd(last_seen)`,
  `CREATE TABLE IF NOT EXISTS facts (user_id TEXT PRIMARY KEY, at INTEGER NOT NULL, v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS owners (
     user_id TEXT PRIMARY KEY, used INTEGER NOT NULL, at INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS pitches (
     at INTEGER NOT NULL, user_id TEXT NOT NULL, login TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL,
     text TEXT NOT NULL, did TEXT NOT NULL, said INTEGER NOT NULL DEFAULT 0, age TEXT NOT NULL DEFAULT '', PRIMARY KEY (at, user_id))`,
  `CREATE INDEX IF NOT EXISTS pitches_sellers ON pitches(user_id) WHERE kind = 'scam'`, // the board asks for these every time it is drawn
  `CREATE TABLE IF NOT EXISTS bots (
     user_id TEXT PRIMARY KEY, login TEXT NOT NULL, name TEXT NOT NULL, first_seen INTEGER NOT NULL,
     last_seen INTEGER NOT NULL, nights INTEGER NOT NULL DEFAULT 0, night TEXT, minutes INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS cases (
     at INTEGER NOT NULL, user_id TEXT NOT NULL, site TEXT NOT NULL, page TEXT NOT NULL, kind TEXT NOT NULL, login TEXT NOT NULL, name TEXT NOT NULL,
     link TEXT NOT NULL, text TEXT NOT NULL, report TEXT NOT NULL, did TEXT NOT NULL, PRIMARY KEY (at, user_id))`,
  `CREATE TABLE IF NOT EXISTS removed (
     site TEXT NOT NULL, at INTEGER NOT NULL, user_id TEXT NOT NULL, day TEXT NOT NULL, page TEXT NOT NULL, kind TEXT NOT NULL,
     login TEXT NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL, link TEXT NOT NULL, why TEXT NOT NULL, did TEXT NOT NULL,
     secs INTEGER NOT NULL, hand INTEGER NOT NULL, wrote INTEGER NOT NULL, roughly INTEGER NOT NULL, proof INTEGER NOT NULL,
     PRIMARY KEY (site, at, user_id))`,
  `CREATE INDEX IF NOT EXISTS removed_day ON removed(day)`,
  `CREATE TABLE IF NOT EXISTS removed_days (
     day TEXT NOT NULL, site TEXT NOT NULL, page TEXT NOT NULL, kind TEXT NOT NULL, did TEXT NOT NULL, old INTEGER NOT NULL,
     n INTEGER NOT NULL, PRIMARY KEY (day, site, page, kind, did, old))`,
  `CREATE TABLE IF NOT EXISTS nights (
     night TEXT PRIMARY KEY, started INTEGER NOT NULL, ended INTEGER NOT NULL, v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS minutes (at INTEGER PRIMARY KEY, night TEXT NOT NULL, v TEXT NOT NULL)`,
];

// what goober counts per person, and per minute for the whole room
const COUNTS = ['minutes', 'msgs', 'laughs', 'questions', 'replies', 'emotes', 'commands'];
const PER_MINUTE = ['viewers', 'here', 'msgs', 'talkers', 'laughs', 'questions', 'replies', 'emotes', 'commands', 'msgs5', 'talkers5'];
const NOBODY = { people: 0, fresh: 0, back: 0, talkers: 0, firsts: 0, first_questions: 0, first_words: 0, answered: 0 };
// running sums goober adds up himself, so a night comes out right however often he reports
const SUMS = { gaps: 3, pairs: 6 };
const ECHO = ['laugh', 'question', 'emote'];

const ID_RE = /^[0-9]{1,20}$/;
const num = (v, max = 1e6) => {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : 0;
};
const str = (v, max) => [...String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()].slice(0, max).join('');
const lines = (v, max) => [...String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim()].slice(0, max).join(''); // str() for more than one line
// Where a case can come from, and where its link may lead: nowhere else, because it's there to be tapped
const SITES = { twitch: 'twitch.tv', youtube: 'youtube.com', instagram: 'instagram.com', threads: 'threads.com', facebook: 'facebook.com', tiktok: 'tiktok.com', x: 'x.com' };
const linkTo = (site, v) => (new RegExp(`^https://(www\\.)?${SITES[site].replace('.', '\\.')}/[\\w./?=&@%-]{0,300}$`).test(v || '') ? v : '');
const someone = (r, site) => (site === 'youtube' ? /^UC[\w-]{22}$/ : /^[\w.-]{1,64}$/).test(r.user_id || '')
  ? { user_id: r.user_id, login: /^[\w.-]{1,40}$/.test(r.login || '') ? r.login : '', display_name: str(r.display_name, 60) || r.user_id } : null;
const keep = (site) => KEEP[site] || KEEP.other;
const keepGone = (site) => (site === 'twitch' ? GONE_TWITCH : keep(site));
const list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
const date = (v) => { const t = typeof v === 'number' ? Math.trunc(v) : Date.parse(v); return Number.isFinite(t) && t > 0 ? t : 0; }; // Twitch's text or our milliseconds
const add = (into, more, size) => Array.from({ length: size }, (_, i) => {
  const n = Number(more?.[i]);
  return (Number(into?.[i]) || 0) + (Number.isFinite(n) ? n : 0);
});
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const top = (counts, n) => Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, n));

const EASTERN = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
// The Eastern date a show belongs to if it begins at this moment. One that begins before 4 AM is still last night's.
export function nightOf(ms) {
  const p = Object.fromEntries(EASTERN.formatToParts(new Date(ms - 4 * HOUR)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

// The plain Eastern date, midnight to midnight: "Tuesday was a heavy troll comment day"
export function dayOf(ms) {
  const p = Object.fromEntries(EASTERN.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

// How old an account was when it posted an ad. A word, not the date: the date is Twitch's and goes after a day.
export function ageWord(ms) {
  const days = ms / DAY;
  return days < 1 ? 'day' : days < 7 ? 'week' : days < 31 ? 'month' : days < 365 ? 'year' : days < 5 * 365 ? 'years' : 'old';
}

// Only fields Twitch shows to everyone, each with a length. Anything else in the report is dropped.
export function cleanFacts(f) {
  return {
    since: date(f.since),
    kind: ['partner', 'affiliate'].includes(f.kind) ? f.kind : '',
    staff: str(f.staff, 20),
    bio: str(f.bio, 300),
    pic: /^https:\/\/static-cdn\.jtvnw\.net\/[\w./%-]{1,280}$/.test(f.pic || '') ? f.pic : '',
    color: /^#[0-9a-f]{6}$/i.test(f.color || '') ? f.color : '',
    followers: Number.isFinite(f.followers) ? num(f.followers, 1e9) : null,
    title: str(f.title, 140),
    game: str(f.game, 60),
    lang: str(f.lang, 8),
    tags: list(f.tags, 10).map((x) => str(x, 25)).filter(Boolean),
    last: date(f.last),
    last_minutes: num(f.last_minutes),
    last_views: num(f.last_views, 1e9),
    team: str(f.team, 60),
    badges: list(f.badges, 8).map((x) => str(x, 40)).filter(Boolean),
  };
}

export class Crowd {
  constructor(db, ledger, now = () => Date.now(), skip = []) {
    this.db = db;
    this.ledger = ledger;
    this.now = now;
    for (const s of SCHEMA) db.run(s);
    // until Dec 30 2026 only threats to send the police stood here, in a table of their own
    if (db.one("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'reports'")) {
      db.run("INSERT OR IGNORE INTO cases SELECT at, user_id, 'twitch', 'PauseBreakTV', 'swat', login, name, '', text, report, did FROM reports");
      db.run('DROP TABLE reports');
    }
    this.seed(skip.map((s) => s.toLowerCase()));
    this.mend();
    ledger.hidden = () => this.sellers();
  }

  // The points list already knew who came before any of this was counted. Once: give them their first
  // night here, so they count as "back" the next time, and that night its headcount.
  seed(skip) {
    if (this.ledger.get('crowd_seeded')) return;
    this.ledger.set('crowd_seeded', this.now());
    const nights = {};
    for (const v of this.db.all('SELECT * FROM viewers WHERE last_chat > 0 OR last_present > 0')) {
      if (skip.includes(v.login)) continue;
      const last = Math.max(v.last_chat, v.last_present);
      const talked = v.last_chat ? nightOf(v.last_chat) : null;
      const seen = [...new Set([nightOf(v.created), nightOf(last)])];
      this.db.run(
        `INSERT OR IGNORE INTO crowd (user_id, login, display_name, first_seen, last_seen, nights, seen, talk_nights, talk_night, first_talk)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        v.user_id, v.login, v.display_name, v.created, last, seen.length, JSON.stringify(seen), talked ? 1 : 0, talked, v.last_chat || null,
      );
      seen.forEach((night, i) => {
        const n = (nights[night] ||= { from: Infinity, to: 0, people: 0, fresh: 0, back: 0, talkers: 0 });
        n.from = Math.min(n.from, i ? last : v.created);
        n.to = Math.max(n.to, i || seen.length === 1 ? last : v.created);
        n.people += 1;
        n[i ? 'back' : 'fresh'] += 1;
        if (talked === night) n.talkers += 1;
      });
    }
    for (const [night, { from, to, ...n }] of Object.entries(nights)) {
      this.db.run('INSERT OR IGNORE INTO nights (night, started, ended, v) VALUES (?, ?, ?, ?)', night, from, to, JSON.stringify({ ...NOBODY, ...n }));
    }
  }

  // Until Dec 27 2026 every night was cut at 4 AM, so the end of the two Christmas fireplaces was booked on the next
  // evening's show (Dec 26 "ran" 978 minutes). Once: walk through the minutes and hand each back to the show it was part of.
  mend() {
    if (this.ledger.get('crowd_mended')) return;
    this.ledger.set('crowd_mended', this.now());
    const shows = {};
    let night, before = -Infinity;
    for (const m of this.db.all('SELECT at, night FROM minutes ORDER BY at')) {
      const ms = m.at * 60000;
      if (ms - before > PAUSE) night = nightOf(ms);
      before = ms;
      if (m.night !== night) this.db.run('UPDATE minutes SET night = ? WHERE at = ?', night, m.at);
      (shows[night] ||= { from: ms }).to = ms + 60000;
    }
    for (const [name, { from, to }] of Object.entries(shows)) {
      this.db.run('UPDATE nights SET started = CASE WHEN started > ? THEN MIN(started, ?) ELSE ? END, ended = ? WHERE night = ?', from - PAUSE, from, from, to, name);
    }
  }

  row(user_id) { return this.db.one('SELECT * FROM crowd WHERE user_id = ?', String(user_id)); }

  // ---- goober's report (POST /api/bot/crowd) ----
  report(b) {
    const t = this.now();
    const id = str(b?.id, 60);
    // the same report again means our answer got lost on the way: never count it twice
    if (id && this.ledger.get('crowd_batch') === id) return this.answer(b);
    for (const login of list(b.skip, 50)) this.drop(login);
    for (const login of list(b.bots, 300)) this.drop(login, true);

    const said = date(b.at);
    const at = said > t - LATE && said <= t + 60000 ? said : t;
    const people = list(b.people, 2000);
    const minutes = list(b.minutes, 5000).filter((m) => {
      const ms = Number(m?.at) * 60000;
      return Number.isInteger(m?.at) && ms > t - LATE && ms <= t + 60000;
    }).sort((x, y) => x.at - y.at);
    if (people.length || minutes.length) {
      const began = date(b.stream?.started);
      let night; // of the latest minute in here, if there is one
      for (const m of minutes) night = this.minute(m, began);
      night ||= this.show(at, began);
      const v = JSON.parse(this.db.one('SELECT v FROM nights WHERE night = ?', night).v);
      for (const p of people) this.person(p, at, night, v);
      for (const uid of list(b.answered, 500)) this.answered(uid, at, v);
      this.sums(b, v);
      if (people.length) v.makeup = this.makeup(night) || v.makeup;
      for (const x of list(b.sat, 100)) this.bot(x, at, night);
      this.db.run('UPDATE nights SET v = ? WHERE night = ?', JSON.stringify(v), night);
    }
    for (const p of list(b.between, 2000)) this.person(p, at); // chatted while we were off air
    this.pitches(list(b.pitches, 300), t);
    for (const r of list(b.reports, 50)) this.case(r, t);
    for (const r of list(b.removed, 200)) this.gone(r, t);
    for (const f of list(b.facts, 200)) this.fact(f, t);
    for (const o of list(b.owners, 200)) this.owner(o, t);
    if (id) this.ledger.set('crowd_batch', id);
    return this.answer(b);
  }

  // The night a moment counts for, opened if it is a new one. A show keeps the night it began on, however long it runs:
  // the fireplace burns from 8 PM until almost 7 AM, and that is one show and one visit.
  show(ms, began, end = 0) {
    const start = began && ms - began < LATE ? Math.min(began, ms) : ms;
    const on = this.db.one('SELECT night FROM nights WHERE started <= ? AND ended > ? ORDER BY night DESC LIMIT 1', start, start - PAUSE);
    const night = on ? on.night : nightOf(start);
    this.db.run(
      `INSERT INTO nights (night, started, ended, v) VALUES (?, ?, ?, ?)
       ON CONFLICT(night) DO UPDATE SET started = MIN(started, excluded.started), ended = MAX(ended, excluded.ended)`,
      night, start, end || start, JSON.stringify(NOBODY),
    );
    return night;
  }

  // Everyone who opted out, and (when goober asks) whose public facts are missing or getting old.
  answer(b) {
    const a = { ok: true, out: this.ledger.outList() };
    if (!b?.ask) return a;
    const t = this.now();
    a.want = this.db.all(
      `SELECT s.user_id FROM (SELECT user_id, last_seen AS at FROM crowd
         UNION ALL SELECT user_id, at FROM pitches UNION ALL SELECT user_id, last_seen FROM bots) s
       LEFT JOIN facts f ON f.user_id = s.user_id
       WHERE s.at > ? AND (f.at IS NULL OR f.at < ?) GROUP BY s.user_id ORDER BY MAX(s.at) DESC LIMIT 60`,
      t - KEEP.lookup, t - KEEP.refresh,
    ).map((r) => r.user_id);
    a.owners = this.db.all('SELECT user_id FROM owners WHERE used > ? AND at < ? LIMIT 100', t - KEEP.lookup, t - KEEP.refresh)
      .map((r) => r.user_id);
    return a;
  }

  // Without a night it was between shows: their own counts go up, but that is no visit, and no show's numbers move.
  person(p, at, night = '', v = null) {
    const u = cleanUser(p);
    if (!u || this.ledger.isOut(u.user_id)) return;
    const c = COUNTS.map((k) => num(p[k], 100000));
    const talked = !!night && c[COUNTS.indexOf('msgs')] > 0;
    let r = this.row(u.user_id);
    if (!r) {
      this.db.run(
        'INSERT INTO crowd (user_id, login, display_name, first_seen, last_seen) VALUES (?, ?, ?, ?, ?)',
        u.user_id, u.login, u.display_name, at, at,
      );
      r = this.row(u.user_id);
    }
    const seen = JSON.parse(r.seen);
    const arrived = !!night && !seen.includes(night);
    if (arrived) {
      seen.push(night);
      v.people += 1;
      v[r.nights ? 'back' : 'fresh'] += 1;
    }
    const talkNight = talked && r.talk_night !== night;
    if (talkNight) v.talkers += 1;
    let firstTalk = r.first_talk;
    if (talked && firstTalk === null) {
      const said = date(p.first?.at);
      firstTalk = said > at - HOUR && said <= at ? said : at;
      v.firsts += 1;
      v.first_words += num(p.first?.words, 500);
      if (p.first?.question) v.first_questions += 1;
    }
    const from = JSON.parse(r.emote_from);
    for (const [owner, n] of Object.entries(p.emote_from || {}).slice(0, 50)) {
      if (!ID_RE.test(owner) || !num(n)) continue;
      from[owner] = (from[owner] || 0) + num(n, 100000);
      this.db.run('INSERT INTO owners (user_id, used) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET used = excluded.used', owner, at);
    }
    this.db.run(
      `UPDATE crowd SET login = ?, display_name = ?, last_seen = MAX(last_seen, ?), nights = nights + ?, seen = ?,
         talk_nights = talk_nights + ?, talk_night = ?, first_talk = ?, emote_from = ?,
         ${COUNTS.map((k) => `${k} = ${k} + ?`).join(', ')} WHERE user_id = ?`,
      u.login, u.display_name, at, arrived ? 1 : 0, JSON.stringify(seen.sort().slice(-60)),
      talkNight ? 1 : 0, talked ? night : r.talk_night, firstTalk, JSON.stringify(top(from, 12)), ...c, u.user_id,
    );
  }

  // Somebody replied to a newcomer's first lines
  answered(user_id, at, v) {
    const r = this.row(user_id);
    if (!r || r.answered || r.first_talk === null || at - r.first_talk > 20 * 60000) return;
    this.db.run('UPDATE crowd SET answered = 1 WHERE user_id = ?', r.user_id);
    v.answered += 1;
  }

  // Ads goober took down. He sends his whole log again whenever he starts, so only newer ones get in: that
  // way nothing is doubled, and nothing a person had erased comes back.
  pitches(rows, t) {
    const last = Number(this.ledger.get('crowd_pitch')) || 0;
    let newest = last;
    for (const p of rows) {
      // an ad put in by hand comes without a Twitch ID: the points list knows who that was
      const id = p?.user_id || this.db.one('SELECT user_id FROM viewers WHERE login = ?', str(p?.login, 25).toLowerCase())?.user_id;
      const u = cleanUser({ ...p, user_id: id });
      const at = date(p?.at);
      if (!u || at <= last || at <= t - KEEP.away || at > t + 60000) continue;
      newest = Math.max(newest, at);
      if (this.ledger.isOut(u.user_id) || !PITCH.includes(p.kind)) continue;
      const { since } = JSON.parse(this.db.one('SELECT v FROM facts WHERE user_id = ?', u.user_id)?.v || '{}');
      const row = this.row(u.user_id);
      this.db.run(
        'INSERT OR IGNORE INTO pitches (at, user_id, login, name, kind, text, did, said, age) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        at, u.user_id, u.login, u.display_name, p.kind, str(p.text, 300), str(p.did, 20), row?.msgs || 0,
        since ? ageWord(at - since) : '',       // not looked up yet: fact() fills it in
      );
      // came once, sold viewers, said nothing else: that night had one viewer less than we thought
      if (p.kind === 'scam' && row && !row.msgs && row.nights <= 1) this.drop(u.login);
    }
    if (newest > last) this.ledger.set('crowd_pitch', newest);
  }

  // Somebody goober (Twitch) or his guard (YouTube) threw out for something the site itself wants to know about. The proof is on his
  // disk, and what the site should read stands here, because only a person can file a report. 'timeout': it may still be a joke
  // ("i called the cops on you"), and Tyler decides. Both of them send the open ones again whenever they start.
  case(r, t) {
    const site = Object.hasOwn(SITES, r?.site ?? 'twitch') ? r?.site ?? 'twitch' : '';
    if (!site) return;
    const u = site === 'twitch' ? cleanUser(r) : someone(r, site);
    const at = date(r?.at);
    const text = str(r?.text, 500);
    if (!u || !text || at <= t - keep(site) || at > t + 60000) return;
    this.db.run(
      `INSERT INTO cases (at, user_id, site, page, kind, login, name, link, text, report, did) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(at, user_id) DO UPDATE SET report = excluded.report, did = excluded.did`,
      at, u.user_id, site, str(r.page, 40) || 'PauseBreakTV', CASES.includes(r.kind) ? r.kind : 'swat', u.login, u.display_name,
      linkTo(site, r.link), text, lines(r.report, 2000), DID.includes(r.did) ? r.did : 'ban_failed',
    );
  }

  // One line we took down, anywhere. They all get sent again whenever goober or the guard starts, so the same one changes nothing, and its time
  // is counted from when it went, never from when we heard of it.
  gone(r, t) {
    const site = Object.hasOwn(SITES, r?.site ?? 'twitch') ? r?.site ?? 'twitch' : '';
    const at = date(r?.at);
    if (!site || at <= t - keepGone(site) || at > t + 60000 || !GONE.includes(r.kind) || !HOW.includes(r.did)) return;
    const user_id = /^@?[\p{L}\p{M}\p{N}_.\u00b7-]{1,64}$/u.test(r.user_id || '') ? r.user_id : '';
    if (!user_id || (site === 'twitch' && !ID_RE.test(user_id))) return;
    const proof = r.proof === true ? 1 : 0;
    const text = site === 'twitch' && !proof && this.ledger.isOut(user_id) ? '' : str(r.text, 500);
    const login = /^[\w.-]{1,40}$/.test(r.login || '') ? r.login : '';
    const wrote = date(r.wrote) <= at ? date(r.wrote) : 0;
    this.db.run(
      `INSERT INTO removed (site, at, user_id, day, page, kind, login, name, text, link, why, did, secs, hand, wrote, roughly, proof)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(site, at, user_id) DO UPDATE SET text = excluded.text, kind = excluded.kind, why = excluded.why, did = excluded.did, proof = excluded.proof
       WHERE text != excluded.text OR kind != excluded.kind OR why != excluded.why OR did != excluded.did OR proof != excluded.proof`,
      site, at, user_id, dayOf(at), str(r.page, 40) || 'PauseBreakTV', r.kind, login, str(r.display_name, 60) || login || user_id, text, linkTo(site, r.link),
      str(r.why, 120), r.did, num(r.secs, 1e8), r.hand === true ? 1 : 0, wrote, wrote && r.roughly === true ? 1 : 0, proof,
    );
  }

  // Sold viewers and never said a normal word: on the list of ads, not on the leaderboard (ledger.js asks)
  sellers() {
    return this.db.all(
      `SELECT v.user_id FROM viewers v LEFT JOIN crowd c ON c.user_id = v.user_id
       WHERE COALESCE(c.msgs, 0) = 0 AND v.user_id IN (SELECT user_id FROM pitches WHERE kind = 'scam')`,
    ).map((r) => r.user_id);
  }

  bot(x, at, night) {
    const u = cleanUser(x);
    if (!u || this.ledger.isOut(u.user_id)) return;
    this.db.run('INSERT OR IGNORE INTO bots (user_id, login, name, first_seen, last_seen) VALUES (?, ?, ?, ?, ?)', u.user_id, u.login, u.display_name, at, at);
    const r = this.db.one('SELECT night FROM bots WHERE user_id = ?', u.user_id);
    this.db.run(
      'UPDATE bots SET login = ?, name = ?, last_seen = MAX(last_seen, ?), nights = nights + ?, night = ?, minutes = minutes + ? WHERE user_id = ?',
      u.login, u.display_name, at, r.night === night ? 0 : 1, night, num(x.minutes, 100000), u.user_id,
    );
  }

  minute(m, began) {
    const v = {};
    for (const k of PER_MINUTE) if (Number.isFinite(m[k])) v[k] = num(m[k], 1e8);
    const night = this.show(m.at * 60000, began, (m.at + 1) * 60000);
    this.db.run('INSERT INTO minutes (at, night, v) VALUES (?, ?, ?) ON CONFLICT(at) DO UPDATE SET v = excluded.v', m.at, night, JSON.stringify(v));
    return night;
  }

  sums(b, v) {
    for (const [k, size] of Object.entries(SUMS)) if (b.sums?.[k]) v[k] = add(v[k], b.sums[k], size);
    if (b.echo) v.echo = Object.fromEntries(ECHO.map((k) => [k, add(v.echo?.[k], b.echo[k], 3)]));
    if (b.emotes) {
      const all = { ...v.emotes };
      for (const [name, n] of Object.entries(b.emotes).slice(0, 300)) {
        const key = str(name, 40);
        if (key && num(n)) all[key] = (all[key] || 0) + num(n);
      }
      v.emotes = top(all, 60);
    }
    if (b.stream) {
      v.title = str(b.stream.title, 140) || v.title || '';
      v.game = str(b.stream.game, 60) || v.game || '';
    }
  }

  // What kind of accounts came that night, as a group. It outlives the 24 hours because nobody is in it.
  makeup(night) {
    const rows = this.db.all('SELECT f.v FROM crowd c JOIN facts f ON f.user_id = c.user_id WHERE c.last_seen > ? AND c.seen LIKE ?', this.now() - 2 * DAY, `%"${night}"%`)
      .map((r) => JSON.parse(r.v)).filter((f) => f.since);
    if (rows.length < FEW) return null;
    const years = rows.map((f) => (this.now() - f.since) / (365.25 * DAY));
    return {
      known: rows.length,
      streams: rows.filter((f) => f.title || f.game || f.last).length,
      affiliate: rows.filter((f) => f.kind === 'affiliate').length,
      partner: rows.filter((f) => f.kind === 'partner').length,
      years: Math.round(median(years) * 10) / 10,
      followers: Math.round(median(rows.map((f) => f.followers || 0))),
    };
  }

  // Somebody we have a reason to look up: a viewer, an ad's account or a known bot
  known(user_id) {
    const id = String(user_id);
    return !!(this.row(id) || this.db.one('SELECT 1 AS yes FROM pitches WHERE user_id = ? LIMIT 1', id) || this.db.one('SELECT 1 AS yes FROM bots WHERE user_id = ?', id));
  }

  fact(f, t) {
    if (!f || !ID_RE.test(String(f.user_id ?? '')) || !this.known(f.user_id)) return;
    // Twitch no longer shows the account (deleted or suspended): drop what we had, ask again tomorrow
    const v = f.gone ? {} : cleanFacts(f);
    this.db.run('INSERT INTO facts (user_id, at, v) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET at = excluded.at, v = excluded.v', String(f.user_id), t, JSON.stringify(v));
    for (const p of this.db.all("SELECT at FROM pitches WHERE user_id = ? AND age = ''", String(f.user_id))) {
      this.db.run('UPDATE pitches SET age = ? WHERE at = ? AND user_id = ?', f.gone ? 'gone' : v.since ? ageWord(p.at - v.since) : '', p.at, String(f.user_id));
    }
    const u = f.gone ? null : cleanUser(f);
    if (u) this.db.run('UPDATE crowd SET login = ?, display_name = ? WHERE user_id = ?', u.login, u.display_name, u.user_id);
  }

  owner(o, t) {
    if (!o || !ID_RE.test(String(o.user_id ?? ''))) return;
    this.db.run('UPDATE owners SET at = ?, name = ? WHERE user_id = ?', t, str(o.name, 40), String(o.user_id));
  }

  // ---- leaving ----
  forget(user_id) {
    for (const table of ['crowd', 'facts', 'pitches', 'bots']) this.db.run(`DELETE FROM ${table} WHERE user_id = ?`, String(user_id));
    this.db.run("UPDATE removed SET text = '' WHERE site = 'twitch' AND user_id = ? AND proof = 0", String(user_id)); // that a line went stays, like in goober's log
  }

  // Never a viewer: our own accounts, known bots (those lose their points too) and somebody who only came to sell.
  // The nights they were counted in had them in the headcount, so they come out of that as well.
  drop(login, bot = false) {
    const name = str(login, 25).toLowerCase();
    const row = this.db.one('SELECT * FROM crowd WHERE login = ?', name);
    const seen = row ? JSON.parse(row.seen) : [];
    const first = row && row.nights <= seen.length ? seen[0] : ''; // only the last 60 are kept
    for (const night of seen) {
      const n = this.db.one('SELECT v FROM nights WHERE night = ?', night);
      if (!n) continue;
      const v = JSON.parse(n.v);
      v.people -= 1;
      v[night === first ? 'fresh' : 'back'] -= 1;
      if (night === row.talk_night) v.talkers -= 1;
      this.db.run('UPDATE nights SET v = ? WHERE night = ?', JSON.stringify(v), night);
    }
    if (row) this.db.run('DELETE FROM crowd WHERE user_id = ?', row.user_id);
    const points = bot && this.db.one('SELECT user_id FROM viewers WHERE login = ?', name);
    if (points) this.ledger.forget(points.user_id);
  }

  sweep() {
    const t = this.now();
    this.db.run('DELETE FROM facts WHERE at <= ?', t - KEEP.facts);
    this.db.run("UPDATE owners SET at = 0, name = '' WHERE at > 0 AND at <= ?", t - KEEP.facts);
    this.db.run('DELETE FROM owners WHERE used <= ?', t - KEEP.away);
    this.db.run('DELETE FROM crowd WHERE last_seen <= ?', t - KEEP.away);
    this.db.run(`DELETE FROM pitches WHERE ${EXPIRES} AND at <= ?`, t - KEEP.away);
    this.db.run('DELETE FROM bots WHERE last_seen <= ?', t - KEEP.away);
    for (const site of Object.keys(SITES)) this.db.run('DELETE FROM cases WHERE site = ? AND at <= ?', site, t - keep(site));
    for (const site of Object.keys(SITES)) {
      const old = t - keepGone(site);
      if (!this.db.one('SELECT 1 AS x FROM removed WHERE site = ? AND at <= ?', site, old)) continue;
      // the number outlives the line. Both or neither: nothing else runs between these two
      this.db.run(
        `INSERT INTO removed_days (day, site, page, kind, did, old, n)
         SELECT day, site, page, kind, did, wrote > 0 AND at - wrote > ${OLD}, COUNT(*) FROM removed WHERE site = ? AND at <= ? GROUP BY 1, 2, 3, 4, 5, 6
         ON CONFLICT(day, site, page, kind, did, old) DO UPDATE SET n = n + excluded.n`, site, old);
      this.db.run('DELETE FROM removed WHERE site = ? AND at <= ?', site, old);
    }
    this.db.run(`DELETE FROM facts WHERE user_id NOT IN (SELECT user_id FROM crowd UNION SELECT user_id FROM pitches UNION SELECT user_id FROM bots)`);
  }

  // When the next thing has to go, for the alarm in worker.js. null = nothing is stored.
  due() {
    const first = (q, after) => { const r = this.db.one(q); return r?.at ? r.at + after : Infinity; };
    const next = Math.min(
      first('SELECT MIN(at) AS at FROM facts', KEEP.facts),
      first('SELECT MIN(at) AS at FROM owners WHERE at > 0', KEEP.facts),
      first('SELECT MIN(last_seen) AS at FROM crowd', KEEP.away),
      first(`SELECT MIN(at) AS at FROM pitches WHERE ${EXPIRES}`, KEEP.away),
      first('SELECT MIN(last_seen) AS at FROM bots', KEEP.away),
      ...Object.keys(SITES).map((site) => first(`SELECT MIN(at) AS at FROM cases WHERE site = '${site}'`, keep(site))),
      ...Object.keys(SITES).map((site) => first(`SELECT MIN(at) AS at FROM removed WHERE site = '${site}'`, keepGone(site))),
    );
    return next === Infinity ? null : next;
  }

  // ---- reading ----
  // Reports in Canis, day by day (GET /api/removed, same key as /api/crowd): how many lines went on each day, and with ?day=2026-12-30 that day's lines too
  readRemoved(day = '') {
    this.sweep();
    const days = this.db.all(
      `SELECT day, site, page, kind, did, old, SUM(n) AS n FROM (
         SELECT day, site, page, kind, did, wrote > 0 AND at - wrote > ${OLD} AS old, COUNT(*) AS n FROM removed GROUP BY 1, 2, 3, 4, 5, 6
         UNION ALL SELECT day, site, page, kind, did, old, n FROM removed_days)
       GROUP BY 1, 2, 3, 4, 5, 6 ORDER BY day DESC LIMIT 5000`,
    ).map((r) => ({ ...r }));
    const out = { ok: true, now: this.now(), today: dayOf(this.now()), days };
    if (/^\d{4}-\d\d-\d\d$/.test(day)) {
      out.day = day;
      out.lines = this.db.all('SELECT * FROM removed WHERE day = ? ORDER BY at DESC LIMIT ?', day, A_DAY).map(({ proof, ...r }) => ({ ...r }));
    }
    return out;
  }

  // Everything, for the Audience tab in Canis (GET /api/crowd, behind its own key)
  read(nights = 90, curves = 14) {
    this.sweep();
    const names = Object.fromEntries(this.db.all("SELECT user_id, name FROM owners WHERE name != ''").map((o) => [o.user_id, o.name]));
    const spent = Object.fromEntries(this.db.all("SELECT user_id, COUNT(*) AS n FROM redemptions WHERE source != 'test' GROUP BY user_id").map((r) => [r.user_id, r.n]));
    const people = this.db.all(
      `SELECT c.*, f.at AS facts_at, f.v AS facts, v.points, v.lifetime FROM crowd c
       LEFT JOIN facts f ON f.user_id = c.user_id LEFT JOIN viewers v ON v.user_id = c.user_id
       ORDER BY c.last_seen DESC, c.msgs DESC LIMIT 2000`,
    ).map((r) => ({ ...this.shape(r, names), redeemed: spent[r.user_id] || 0 }));
    const facts = (r) => ({ facts: r.facts ? JSON.parse(r.facts) : null, facts_at: r.facts_at || null });
    const pitches = this.db.all('SELECT p.*, f.at AS facts_at, f.v AS facts FROM pitches p LEFT JOIN facts f ON f.user_id = p.user_id ORDER BY p.at DESC LIMIT 3000')
      .map((r) => ({ at: r.at, user_id: r.user_id, login: r.login, name: r.name, kind: r.kind, text: r.text, did: r.did, said: r.said, age: r.age, ...facts(r) }));
    const bots = this.db.all('SELECT b.*, f.at AS facts_at, f.v AS facts FROM bots b LEFT JOIN facts f ON f.user_id = b.user_id ORDER BY b.last_seen DESC LIMIT 200')
      .map((r) => ({ user_id: r.user_id, login: r.login, name: r.name, first_seen: r.first_seen, last_seen: r.last_seen, nights: r.nights, minutes: r.minutes, ...facts(r) }));
    const reports = this.db.all('SELECT * FROM cases ORDER BY at DESC LIMIT 300').map((r) => ({ ...r }));
    const rows = this.db.all('SELECT * FROM nights ORDER BY night DESC LIMIT ?', nights);
    const oldest = rows[Math.min(curves, rows.length) - 1];
    const minutes = {};
    const fires = [];
    if (oldest) {
      for (const m of this.db.all('SELECT * FROM minutes WHERE night >= ? ORDER BY at', oldest.night)) {
        (minutes[m.night] ||= []).push({ at: m.at, ...JSON.parse(m.v) });
      }
      for (const f of this.db.all("SELECT reward, at FROM redemptions WHERE source != 'test' AND at >= ? ORDER BY at", oldest.started)) fires.push(f);
    }
    return {
      ok: true, now: this.now(), people,
      nights: rows.map((n) => ({ night: n.night, started: n.started, ended: n.ended, ...JSON.parse(n.v), minutes: minutes[n.night] || [] })),
      fires, pitches, bots, reports, out: this.ledger.outList().length, keep_days: KEEP.away / DAY,
    };
  }

  shape(r, names) {
    const from = Object.entries(JSON.parse(r.emote_from)).sort((a, b) => b[1] - a[1]);
    return {
      user_id: r.user_id, login: r.login, name: r.display_name, first_seen: r.first_seen, last_seen: r.last_seen,
      nights: r.nights, seen: JSON.parse(r.seen), talk_nights: r.talk_nights, first_talk: r.first_talk, answered: !!r.answered,
      ...Object.fromEntries(COUNTS.map((k) => [k, r[k]])),
      emote_from: from.filter(([id]) => names[id]).map(([id, n]) => ({ name: names[id], n })),
      points: r.points || 0, lifetime: r.lifetime || 0,
      facts: r.facts ? JSON.parse(r.facts) : null, facts_at: r.facts_at || null,
    };
  }

  // One person's own row, for the points desk's "Your data" box
  mine(user_id) {
    const r = this.row(user_id);
    if (!r) return null;
    const out = { first_seen: r.first_seen, last_seen: r.last_seen, nights: r.nights };
    for (const k of COUNTS) out[k] = r[k];
    return out;
  }
}
