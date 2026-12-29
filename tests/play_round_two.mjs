/* Round-two checks for Fair Game: sideways, scarecrow shape, out-loud sides and ties. */
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const URL = process.env.FG_URL;
const CHROME = process.env.FG_CHROME || 'google-chrome';
const PORT = 9300 + Math.floor(Math.random() * 400);
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=/tmp/fg-round-two-${PORT}`,
  'about:blank',
], { stdio: 'ignore' });

async function waitPort() {
  // A cold machine can need well over six seconds for Chrome's first start.
  for (const until = Date.now() + 45000; Date.now() < until && chrome.exitCode === null;) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) return; } catch {}
    await sleep(120);
  }
  throw new Error('no chrome');
}

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
}

async function connect() {
  await waitPort();
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page') || list[0];
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const cdp = new CDP(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  return cdp;
}

async function ev(cdp, expression) {
  const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}

async function viewport(cdp, width, height) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 1, mobile: width < 800,
  });
}

let visits = 0;
async function goto(cdp, url) {
  visits += 1;
  const join = url.includes('?') ? '&' : '?';
  const hashAt = url.indexOf('#');
  const fresh = hashAt === -1
    ? `${url}${join}n=${visits}`
    : `${url.slice(0, hashAt)}${join}n=${visits}${url.slice(hashAt)}`;
  await cdp.send('Page.navigate', { url: fresh });
  for (let i = 0; i < 40; i++) {
    await sleep(100);
    if (await ev(cdp, `document.readyState==='complete' && document.querySelector('[data-first]') && !document.querySelector('[data-screen=start]').hidden`)) return;
  }
  throw new Error('page did not start');
}

async function click(cdp, sel) {
  const box = await ev(cdp, `(()=>{const el=document.querySelector(${JSON.stringify(sel)}); if(!el||el.hidden||el.closest('[hidden]')) return null; const r=el.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height};})()`);
  if (!box) throw new Error('missing ' + sel);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  await sleep(180);
}

function fail(msg) { throw new Error(msg); }

try {
  const cdp = await connect();

  await viewport(cdp, 360, 640);
  await goto(cdp, URL + '#best-bite');
  await click(cdp, '[data-first]');
  await click(cdp, '[data-sides] button');
  const kinds0 = await ev(cdp, `[...document.querySelectorAll('[data-picks] button')].map(b=>b.dataset.kind)`);
  await click(cdp, `[data-picks] button:nth-child(${kinds0.indexOf('best') + 1})`);
  const early = await ev(cdp, `(()=>{
    const slips = document.querySelectorAll('[data-picks] button').length;
    const stamp = document.querySelector('[data-fair-stamp]');
    const ruling = document.querySelector('[data-to-ruling]');
    const result = document.querySelector('[data-result]');
    return { slips, stamp: stamp && stamp.textContent, resultHidden: result.hidden, rulingDisabled: ruling.disabled };
  })()`);
  if (early.slips !== 3) fail('slips left the table after a tap: ' + JSON.stringify(early));
  if (early.stamp !== 'FAIR') fail('no FAIR stamp on the tapped slip');
  if (!early.resultHidden || !early.rulingDisabled) fail('ruling came up before the best case could be read: ' + JSON.stringify(early));
  await sleep(800);
  const late = await ev(cdp, `({ hidden: document.querySelector('[data-result]').hidden, disabled: document.querySelector('[data-to-ruling]').disabled, best: document.querySelector('[data-result-best]').textContent })`);
  if (late.hidden || late.disabled || !late.best) fail('best case never arrived: ' + JSON.stringify(late));

  await goto(cdp, URL);
  const air = await ev(cdp, `(()=>{
    const data = JSON.parse(document.querySelector('#fg-data').textContent);
    return { board: Array.isArray(data.board), next: data.next, html: document.querySelector('[data-air]').textContent, hidden: document.querySelector('[data-air-line]').hidden };
  })()`);
  if (!air.board) fail('board rows missing from the page');
  if (air.next) fail('air time was typed in at build time');

  await viewport(cdp, 740, 360);
  await goto(cdp, URL + '#best-bite');
  await click(cdp, '[data-first]');
  await click(cdp, '[data-sides] button');
  const slip = await ev(cdp, `(()=>{
    const picks = [...document.querySelectorAll('[data-picks] button')];
    const third = picks[2];
    const screen = document.querySelector('[data-screen=fair]');
    const r = third.getBoundingClientRect();
    const before = r.bottom;
    screen.scrollTop = screen.scrollHeight;
    const after = third.getBoundingClientRect();
    return { count: picks.length, before, afterBottom: after.bottom, afterTop: after.top, view: innerHeight, scroll: screen.scrollHeight > screen.clientHeight + 1 };
  })()`);
  if (slip.count !== 3) fail('expected three slips sideways');
  const reachable = slip.afterBottom <= slip.view + 1 && slip.afterTop >= 0;
  if (!reachable) fail(`third slip not reachable sideways: ${JSON.stringify(slip)}`);

  const kinds = await ev(cdp, `[...document.querySelectorAll('[data-picks] button')].map(b=>b.dataset.kind)`);
  await click(cdp, `[data-picks] button:nth-child(${kinds.indexOf('straw') + 1})`);
  await sleep(1100);
  const cover = await ev(cdp, `(()=>{
    const btn = document.querySelector('[data-to-ruling]');
    btn.scrollIntoView({ block: 'nearest' });
    const host = document.querySelector('[data-host]');
    const b = btn.getBoundingClientRect();
    const h = host.getBoundingClientRect();
    const overlap = !(b.right < h.left || b.left > h.right || b.bottom < h.top || b.top > h.bottom);
    const cx = b.left + b.width / 2, cy = b.top + b.height / 2;
    const hit = document.elementFromPoint(cx, cy);
    return { overlap, hit: hit && (hit === btn || btn.contains(hit)), host: { w: h.width, h: h.height }, btn: { t: b.top, btm: b.bottom, view: innerHeight } };
  })()`);
  if (!cover.hit) fail(`scarecrow covers the ruling button sideways: ${JSON.stringify(cover)}`);

  await viewport(cdp, 1440, 900);
  await goto(cdp, URL + '#best-bite');
  await click(cdp, '[data-first]');
  await click(cdp, '[data-sides] button');
  const kinds2 = await ev(cdp, `[...document.querySelectorAll('[data-picks] button')].map(b=>b.dataset.kind)`);
  await click(cdp, `[data-picks] button:nth-child(${kinds2.indexOf('straw') + 1})`);
  await sleep(500);
  const shape = await ev(cdp, `(()=>{
    const host = document.querySelector('[data-host]');
    const r = host.getBoundingClientRect();
    return { w: r.width, h: r.height, ratio: r.width / r.height, want: 376 / 433 };
  })()`);
  if (Math.abs(shape.ratio - shape.want) > 0.04) fail(`scarecrow stretched: ${JSON.stringify(shape)}`);

  await viewport(cdp, 412, 860);
  await goto(cdp, URL + '#best-bite');
  await click(cdp, '[data-loud]');
  await click(cdp, '[data-loud-acts] button');
  const ask = await ev(cdp, `document.querySelector('[data-loud-say]').textContent`);
  if (ask !== 'Left says:') fail('out loud never asked who argues which side: ' + ask);
  const sides = await ev(cdp, `[...document.querySelectorAll('[data-loud-acts] button')].map(b=>b.textContent)`);
  if (sides.length !== 2) fail('expected two side buttons, got ' + JSON.stringify(sides));
  const data = await ev(cdp, `JSON.parse(document.querySelector('#fg-data').textContent)`);
  const q = await ev(cdp, `document.querySelector('[data-loud-q]').textContent`);
  const arg = data.arguments.find((a) => a.q === q);
  await click(cdp, '[data-loud-acts] button');
  await click(cdp, '[data-straw-hit]');
  await sleep(400);
  const up = await ev(cdp, `document.querySelector('[data-host]').getBoundingClientRect().height`);
  if (up < 20) fail('scarecrow never came up out loud');
  await sleep(2000);
  const gone = await ev(cdp, `(()=>{const c=document.querySelector('[data-host]'); const g=c.getContext('2d'); const p=g.getImageData(0,0,Math.min(8,c.width),Math.min(8,c.height)).data; return { cleared: p.every(v=>v===0), h: c.getBoundingClientRect().height };})()`);
  if (!gone.cleared) fail('scarecrow stayed on the out-loud buttons: ' + JSON.stringify(gone));
  await click(cdp, '[data-loud-acts] button');
  const stuck = await ev(cdp, `document.querySelector('[data-loud-best]').textContent`);
  const leftSide = sides[0];
  const leftKey = arg.a.side === leftSide ? 'a' : 'b';
  const want = leftKey === 'a' ? arg.b.best : arg.a.best;
  if (stuck !== want) fail(`Stuck showed the wrong best case: ${stuck} vs ${want}`);

  for (let n = 0; n < 3; n++) {
    if (n > 0) {
      await click(cdp, '[data-loud-acts] button');
      await click(cdp, '[data-loud-acts] button');
    }
    await click(cdp, '[data-fair-hit]');
    await click(cdp, '[data-fair-hit]');
    for (let i = 0; i < 40; i++) {
      await sleep(1000);
      const step = await ev(cdp, `document.querySelector('[data-loud-acts] button') && document.querySelector('[data-loud-acts] button').textContent`);
      if (step === 'Next case' || step === 'One more case' || step === 'The gavel') break;
    }
    const label = await ev(cdp, `document.querySelector('[data-loud-acts] button').textContent`);
    const scores = await ev(cdp, `[document.querySelector('[data-left-score]').textContent, document.querySelector('[data-right-score]').textContent]`);
    if (n < 2 && label !== 'Next case') fail(`expected Next case at ${scores}, got ${label}`);
    if (n === 2) {
      if (scores[0] !== '3' || scores[1] !== '3') fail('expected 3 to 3, got ' + scores);
      if (label !== 'One more case') fail('tie at 3 to 3 should play one more case, got ' + label);
      await click(cdp, '[data-loud-acts] button');
      const line = await ev(cdp, `document.querySelector('[data-loud-say]').textContent`);
      if (!/3 to 3/.test(line) || /gavel/i.test(line)) fail('tie went to a winner: ' + line);
    } else {
      await click(cdp, '[data-loud-acts] button');
    }
  }

  console.log('round two checks passed');
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  chrome.kill('SIGKILL');
}
