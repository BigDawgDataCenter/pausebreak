// The clock check: does the clock in somebody's browser fit the place their address is in? Somebody in New York behind a VPN
// "in Montana" is two hours off. So is somebody on a trip, or with a wrong clock: this counts, it never bans and never says who.
//
// What it keeps and for how long. The privacy page of every site that asks (src/privacy/index.html here) says the same: change all.
//   clock   for each day: how many clocks fit and how many didn't. No address, no time zone, no site, no browser. Gone after 90 days.
//   tell    for each day: how often each other tell showed, and how many visits had none (n0), one (n1), two (n2), three or more (n3).
//           Just numbers: nothing says which visit had which. Gone after 90 days.
const DAY = 86400000;
export const KEEP = 90 * DAY;
export const SITES = ['https://pausebreak.live', 'https://bigdaddydatacenter.com', 'https://coffeezoomer.com', 'https://sheriff.bigdaddydatacenter.com',
  'https://witnesser.bigdaddydatacenter.com', 'https://awktober.bigdaddydatacenter.com'];
// Apple's Private Relay and Cloudflare's WARP: ordinary phones, and their address may stand for a whole region
const RELAYS = [13335, 36183, 54113];
const NOWHERE = /^(?:utc|gmt|zulu|universal|uct|greenwich|etc\/.*)$/i; // a browser that hides its zone says this; it is no place
const MASK = 'Atlantic/Reykjavik'; // Firefox's and Tor Browser's privacy mode says Iceland, which has the same time as UTC all year

// Minutes ahead of UTC right now, or null for a zone nobody knows
export function ahead(zone, now) {
  if (typeof zone !== 'string' || !/^[A-Za-z][\w+\-/]{1,59}$/.test(zone) || NOWHERE.test(zone)) return null;
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
      .formatToParts(now).map((x) => [x.type, Number(x.value)]));
    return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(now / 60000) * 60000) / 60000);
  } catch (e) { return null; }
}

// true: the clocks fit. false: they don't. null: nothing to compare. Zones with the same time on the clock are the same.
export function fits(theirs, place, now) {
  if (!place || RELAYS.includes(Number(place.asn))) return null;
  if (theirs === MASK && place.timezone !== MASK) return null;
  const a = ahead(theirs, now);
  const b = ahead(place.timezone, now);
  return a === null || b === null ? null : a === b;
}

export class Clock {
  constructor(db, now = () => Date.now()) {
    this.db = db;
    this.now = now;
    db.run('CREATE TABLE IF NOT EXISTS clock (day TEXT PRIMARY KEY, fit INTEGER NOT NULL DEFAULT 0, off INTEGER NOT NULL DEFAULT 0)');
    db.run('CREATE TABLE IF NOT EXISTS tell (day TEXT NOT NULL, name TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, name))');
  }

  day(at) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at); }

  count(fit, names = []) {
    this.sweep();
    for (const name of names || []) this.db.run('INSERT INTO tell (day, name, n) VALUES (?, ?, 1) ON CONFLICT (day, name) DO UPDATE SET n = n + 1', this.day(this.now()), name);
    if (fit !== null) this.db.run('INSERT INTO clock (day, fit, off) VALUES (?, ?, ?) ON CONFLICT (day) DO UPDATE SET fit = fit + excluded.fit, off = off + excluded.off',
      this.day(this.now()), fit ? 1 : 0, fit ? 0 : 1);
  }

  read() {
    this.sweep();
    const days = {};
    const of = (day) => (days[day] = days[day] || { day, fit: 0, off: 0 });
    for (const r of this.db.all('SELECT day, fit, off FROM clock')) Object.assign(of(r.day), { fit: r.fit, off: r.off });
    for (const r of this.db.all('SELECT day, name, n FROM tell')) of(r.day)[r.name] = r.n;
    return { ok: true, days: Object.values(days).sort((a, b) => (a.day < b.day ? -1 : 1)) };
  }

  // the alarm lets go of old days even when nobody comes by
  due() {
    const first = this.db.one('SELECT MIN(day) AS day FROM (SELECT day FROM clock UNION ALL SELECT day FROM tell)')?.day;
    return first ? Date.parse(`${first}T05:00:00Z`) + KEEP + DAY : null;
  }
  sweep() {
    const first = this.day(this.now() - KEEP);
    this.db.run('DELETE FROM clock WHERE day < ?', first);
    this.db.run('DELETE FROM tell WHERE day < ?', first);
  }
}

// The other small tells (Tyler, Jan 1 2027: "Keep finding shit like that"). Each is true (it shows), false or null (can't be told).
//   mask    the zone's name and the time on the clock disagree: something fakes the zone
//   robot   the browser says itself that a program drives it
//   phone   it calls itself an iPhone and isn't one. The page looks, because only the page can; an iPhone is never named here
//   far     the connection takes as long to answer as a trip across an ocean, from a country with a Cloudflare building nearby. Cloudflare
//           timed it while the page loaded; nobody is pinged. The weakest: satellites and bad phone signal look the same
export const TELLS = ['mask', 'robot', 'phone', 'far'];
export const FAR = 150; // ms. London to New York and back is about 75
const NEAR = ['US', 'CA', 'GB', 'IE', 'NL', 'BE', 'DE', 'FR', 'ES', 'PT', 'IT', 'CH', 'AT', 'CZ', 'PL', 'SE', 'NO', 'DK', 'FI', 'JP', 'KR', 'SG', 'AU', 'NZ'];

export function tells(said, place, now) {
  const named = ahead(said.zone, now);
  const took = Number(place?.clientTcpRtt || place?.clientQuicRtt || 0);
  return {
    mask: named === null || !Number.isInteger(said.ahead) ? null : Math.abs(named - said.ahead) > 1,
    robot: typeof said.robot === 'boolean' ? said.robot : null,
    phone: typeof said.fake === 'boolean' ? said.fake : null,
    far: !place || RELAYS.includes(Number(place.asn)) || !NEAR.includes(place.country) || !(took > 0) ? null : took >= FAR,
  };
}

// How many show at once. A faked zone sets off both the clock and the mask, so those two are one.
export const together = (fit, t) => Number(fit === false || t.mask === true) + Number(t.robot === true) + Number(t.phone === true) + Number(t.far === true);

// What the page sent: {"zone", "ahead", "robot", "fake"}. A page from before Jan 1 2027, 7 PM sends the zone alone.
function read(text) {
  if (!text.startsWith('{')) return { zone: text, old: true };
  try {
    const it = JSON.parse(text);
    return it && typeof it === 'object' ? it : null;
  } catch (e) { return null; }
}

// POST /api/clock: a page of ours says what its browser looks like. Compared right here; only yes or no goes on to the station.
// The answer is always the same, so nobody learns from it what we saw.
export async function clockCall(request, station, place = request.cf) {
  const done = new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  if (request.method !== 'POST' || !SITES.includes((request.headers.get('origin') || '').replace('://www.', '://'))) return done;
  const said = read((await request.text()).slice(0, 300));
  if (!said) return done;
  const now = Date.now();
  const fit = fits(said.zone, place, now);
  if (said.old) {
    if (fit !== null) await station.clock(fit, null);
    return done;
  }
  const t = tells(said, place, now);
  await station.clock(fit, [...TELLS.filter((k) => t[k]), `n${Math.min(together(fit, t), 3)}`]);
  return done;
}
