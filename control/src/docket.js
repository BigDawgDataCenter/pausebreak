// The docket: arguments people hand in on /argue/ for the Steelman panel.
// Plain logic over the same tiny SQL interface as ledger.js.
//
// What it keeps and for how long. src/privacy/index.html tells people the same thing: change both.
//   docket   what somebody typed into the form: the argument, their side, the other side, the name they
//            made up, and when. No account, no email, no IP address. Gone after 90 days, or the moment
//            they take it back or we toss it.
// It takes nothing from anybody until the owner opens it on the control desk (/redeem/).
const DAY = 86400000;
export const KEEP = 90 * DAY;
export const LIMITS = {
  argument: { min: 8, max: 140 },
  mine: { min: 2, max: 200 },
  theirs: { min: 10, max: 240 },
  name: { min: 0, max: 24 },
  perPerson: 5, // a day
  perDay: 200,
  waiting: 1000,
};

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS docket (
     no INTEGER PRIMARY KEY AUTOINCREMENT, argument TEXT NOT NULL, mine TEXT NOT NULL, theirs TEXT NOT NULL,
     name TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, kept INTEGER NOT NULL DEFAULT 0, key TEXT NOT NULL)`,
];

// One line of plain text: no control characters, and none of the invisible ones that hide or flip words.
const plain = (v) => String(v ?? '')
  .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
  .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
  .replace(/\s+/g, ' ').trim();
const letters = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

const LINK = /https?:|www\.|[\w.+-]+@[\w-]+\.\w|\b[\w-]+\.(?:com|net|org|gg|io|tv|live|xyz|me|co|info|link|shop|app|ru)\b/i;
const PHONE = /(?:\d[ ().-]{0,2}){9,}/;
// Somebody telling a cartoon they are hurting. They get a person's number instead of a case number, and we keep nothing.
const HURTING = /\b(?:kill(?:ing)? my ?self|suicid\w*|(?:end|ending|take|taking) my (?:own )?life(?! savings)|(?:want|wanted|wanna) (?:to )?die(?! on\b)|(?:hurt|hurting|cut|cutting) my ?self|self[- ]?harm\w*)\b/i;

export class Docket {
  constructor(db, ledger, now = () => Date.now()) {
    this.db = db;
    this.ledger = ledger;
    this.now = now;
    this.tries = new Map(); // who filed today: scrambled addresses, in memory only, never written down
    for (const s of SCHEMA) db.run(s);
  }

  get open() { return this.ledger.get('docket_open', false); }
  set open(yes) { this.ledger.set('docket_open', !!yes); }

  // {ok, no} or {ok: false, error, field}. `who` is only for the daily limit; `key` is the hash of the
  // secret that lets the same person take it back.
  file(input, who, key) {
    if (!this.open) return { ok: false, error: 'closed' };
    const c = {};
    for (const field of ['argument', 'mine', 'theirs', 'name']) {
      const { min, max } = LIMITS[field];
      c[field] = plain(input?.[field]);
      const n = [...c[field]].length;
      if (n < min) return { ok: false, error: 'short', field, min };
      if (n > max) return { ok: false, error: 'long', field, max };
    }
    const all = Object.values(c).join('\n');
    if (HURTING.test(all)) return { ok: false, error: 'hurting' };
    for (const [field, text] of Object.entries(c)) {
      if (LINK.test(text) || PHONE.test(text)) return { ok: false, error: 'private', field };
    }
    if (letters(c.mine) === letters(c.theirs)) return { ok: false, error: 'same', field: 'theirs' };

    const t = this.now();
    this.sweep();
    if (this.db.one('SELECT COUNT(*) AS n FROM docket').n >= LIMITS.waiting
      || this.db.one('SELECT COUNT(*) AS n FROM docket WHERE at > ?', t - DAY).n >= LIMITS.perDay) return { ok: false, error: 'full' };
    const mine = (this.tries.get(who) || []).filter((at) => at > t - DAY);
    if (mine.length >= LIMITS.perPerson) return { ok: false, error: 'enough', max: LIMITS.perPerson };
    this.tries.set(who, [...mine, t]);

    this.db.run('INSERT INTO docket (argument, mine, theirs, name, at, key) VALUES (?, ?, ?, ?, ?, ?)', c.argument, c.mine, c.theirs, c.name, t, key);
    return { ok: true, no: this.db.one('SELECT MAX(no) AS no FROM docket').no };
  }

  // Changed your mind: only the browser that filed it has the key.
  takeBack(no, key) {
    const row = this.db.one('SELECT key FROM docket WHERE no = ?', Number(no) || 0);
    if (!row || !key || row.key !== key) return false;
    this.toss(no);
    return true;
  }

  // ---- for the owner ----
  list() {
    return this.db.all('SELECT no, argument, mine, theirs, name, at, kept FROM docket ORDER BY kept DESC, no DESC').map((r) => ({ ...r, kept: !!r.kept }));
  }
  keep(no, yes = true) { this.db.run('UPDATE docket SET kept = ? WHERE no = ?', yes ? 1 : 0, Number(no) || 0); }
  toss(no) { this.db.run('DELETE FROM docket WHERE no = ?', Number(no) || 0); }

  // ---- letting go on time ----
  sweep() {
    const t = this.now();
    this.db.run('DELETE FROM docket WHERE at <= ?', t - KEEP);
    for (const [who, times] of this.tries) if (!times.some((at) => at > t - DAY)) this.tries.delete(who);
  }
  due() {
    const first = this.db.one('SELECT MIN(at) AS at FROM docket').at;
    return first === null ? null : first + KEEP;
  }
}
