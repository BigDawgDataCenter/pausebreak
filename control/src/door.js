// The door in front of the station. Everything lives in one Durable Object, so one flooder could keep it busy for
// everybody: too many calls from one address, or too big a body, stop here and never reach it.
export const BODY = 256 * 1024;       // goober's crowd report is the biggest thing anybody sends
export const PER_ADDRESS = 8;         // overlay sockets from one address; one more closes its oldest
export const OVERLAYS = 500;          // overlay sockets in all
export const LOGINS = 2000;           // logins somebody started and didn't finish
export const LOGIN_MS = 600000;       // how long one may take

export const no = (status, error, more = {}) => new Response(JSON.stringify({ ok: false, error }), {
  // open to every page on purpose: there is nothing in it, and ours should be able to read why
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*', ...more },
});

// Whose calls count together: an IPv4 address, or a home's whole IPv6 network (its first four groups).
export function visitor(request) {
  const ip = (request.headers.get('cf-connecting-ip') || '').toLowerCase();
  if (!ip.includes(':')) return ip || 'unknown';
  const [head, tail] = ip.split('::');
  const a = head ? head.split(':') : [];
  const b = tail ? tail.split(':') : [];
  const all = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return all.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':');
}

// goober and Canis count apart from the viewers, so a full house at one address never silences them.
export function group(path) {
  return path.startsWith('/api/bot/') || ['/ws/bot', '/api/crowd', '/api/removed', '/api/clocks'].includes(path) ? 'staff'
    : path.startsWith('/api/docket') ? 'docket' : path.startsWith('/auth/') || path.startsWith('/ws/') ? 'slow' : 'open';
}

// The overlays are full: whose oldest one makes room? The address that has the most open, so a crowd from a few addresses
// never locks out OBS, which has one. `tags` is one list of tags per open socket, oldest first. Returns its place in it, or -1
// when nobody has more than one: then the newcomer is the one who waits, because the oldest may well be OBS.
export function makeRoom(tags) {
  const who = tags.map((t) => t.find((x) => x.startsWith('a:')) || '');
  const n = {};
  for (const w of who) n[w] = (n[w] || 0) + 1;
  const most = Math.max(...Object.values(n));
  return most > 1 ? who.findIndex((w) => n[w] === most) : -1;
}

// The whole body, or null when it is bigger than `max`. A body can come without saying how big it is.
export async function readBody(request, max = BODY) {
  if (Number(request.headers.get('content-length')) > max) return null;
  const reader = request.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { all.set(part, at); at += part.byteLength; }
  return all;
}

// The request to hand on, or the Response that turns it away.
export async function door(request, env) {
  const which = group(new URL(request.url).pathname);
  const limit = which === 'slow' || which === 'docket' ? env.SLOW_LIMIT : env.OPEN_LIMIT;
  if (limit) {
    let ok = true;
    try { ok = (await limit.limit({ key: `${which}:${visitor(request)}` })).success; } catch (e) { /* no counter: let them in */ }
    if (!ok) return no(429, 'slow_down', { 'retry-after': '60' });
  }
  if (!request.body) return request;
  const body = await readBody(request);
  return body ? new Request(request, { body }) : no(413, 'too_big');
}
