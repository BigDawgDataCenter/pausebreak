// The clock check: does the clock in somebody's browser fit the place their address is in? Somebody in New York behind a VPN
// "in Montana" is two hours off. So is somebody on a trip, or with a wrong clock: this counts, it never bans and never says who.
//
// What it keeps and for how long. The privacy page of every site that asks (src/privacy/index.html here) says the same: change all.
//   clock   for each day: how many clocks fit and how many didn't. No address, no time zone, no site, no browser. Gone after 90 days.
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
  }

  day(at) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at); }

  count(fit) {
    this.sweep();
    this.db.run('INSERT INTO clock (day, fit, off) VALUES (?, ?, ?) ON CONFLICT (day) DO UPDATE SET fit = fit + excluded.fit, off = off + excluded.off',
      this.day(this.now()), fit ? 1 : 0, fit ? 0 : 1);
  }

  read() {
    this.sweep();
    return { ok: true, days: this.db.all('SELECT day, fit, off FROM clock ORDER BY day') };
  }

  // the alarm lets go of old days even when nobody comes by
  due() {
    const first = this.db.one('SELECT MIN(day) AS day FROM clock')?.day;
    return first ? Date.parse(`${first}T05:00:00Z`) + KEEP + DAY : null;
  }
  sweep() { this.db.run('DELETE FROM clock WHERE day < ?', this.day(this.now() - KEEP)); }
}

// POST /api/clock: a page of ours says what zone the browser is in. Compared right here; only yes or no goes on to the station.
// The answer is always the same, so nobody learns from it what we saw.
export async function clockCall(request, station, place = request.cf) {
  const done = new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  if (request.method !== 'POST' || !SITES.includes((request.headers.get('origin') || '').replace('://www.', '://'))) return done;
  const zone = (await request.text()).slice(0, 80);
  const fit = fits(zone, place, Date.now());
  if (fit !== null) await station.clock(fit);
  return done;
}
