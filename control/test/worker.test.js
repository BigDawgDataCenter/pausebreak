// The Worker itself, with a stand-in for the one Cloudflare module it imports. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
  export const resolve = (s, c, next) => s === 'cloudflare:workers'
    ? { url: 'data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }', shortCircuit: true } : next(s, c);
  export const load = (u, c, next) => u.endsWith('.json') ? next(u, { ...c, importAttributes: { type: 'json' } }) : next(u, c);`));
const mod = await import('../src/worker.js');
const worker = mod.default;
const Station = Object.values(mod).find((v) => typeof v === 'function' && v.prototype.callback);

test('a station that is too busy gives an answer the pages can read', async () => {
  const env = { STATION: { idFromName: (n) => n, get: () => ({ fetch: async () => { throw new Error('overloaded'); } }) } };
  const r = await worker.fetch(new Request('https://x/api/status'), env);
  assert.equal(r.status, 503);
  assert.deepEqual(await r.json(), { ok: false, error: 'busy' });
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
});

const bare = (more) => Object.assign(Object.create(Station.prototype), { env: { TWITCH_CLIENT_ID: 'c' }, ...more });

test('Twitch hanging up during a login brings them back to the desk, with a note', async (t) => {
  const kept = { 'oauth:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa': { at: Date.now(), ret: 'https://pausebreak.live/redeem', verifier: 'v' } };
  const s = bare({ ctx: { waitUntil() {} },
    ledger: { get: (k) => kept[k], del: (k) => delete kept[k] } });
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('timed out'); });
  const url = new URL('https://x/auth/callback?state=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&code=1');
  const r = await s.callback(new Request(url), url);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), 'https://pausebreak.live/redeem#pb_error=twitch');
  assert.deepEqual(kept, {}); // a login is good for one try
});

test('a house full of strangers never sends OBS away', async () => {
  const closed = [];
  const open = Array.from({ length: 500 }, (_, i) => ({ readyState: 1, tags: ['overlay', `a:${i}`], close: () => closed.push(i) }));
  const s = bare({ ctx: { getWebSockets: () => open, getTags: (w) => w.tags }, overlayTags: async () => ['overlay', 'a:new'] });
  const r = await s.socket({ headers: new Headers({ upgrade: 'websocket' }) }, 'overlay');
  assert.equal(r.status, 503);
  assert.deepEqual(closed, []);
});
