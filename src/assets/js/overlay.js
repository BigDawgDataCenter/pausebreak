/* PauseBreakTV overlay for OBS (/overlay/). Listens to the points server's overlay feed and
   plays each redemption in turn: picture, motion and a sound made right here in the browser
   (the only sound files are the lines people say when they pop out of a present, overlay-xmas.js). Address options:
     ?vol=0.5   sound volume 0 to 1 (default 0.8)
     ?demo=1    plays every effect in a loop without the server (to line it up in OBS); &fx=present&who=barb&take=2
                plays only that one, and lists work too: &fx=snow,present&who=walt,barb
     ?debug=1   shows the connection state in the corner */
(() => {
  'use strict';
  const body = document.body;
  const q = new URLSearchParams(location.search);
  const API = (body.dataset.control || '').replace(/\/$/, '');
  const BASE = body.dataset.base || '';
  const V = body.dataset.v || '';
  const VOL = Math.min(1, Math.max(0, Number(q.get('vol') ?? 0.8)));
  const DEMO = q.get('demo') === '1';
  const fxBox = document.getElementById('fx');
  const canvas = document.getElementById('fx-canvas');
  const third = document.getElementById('third');
  const thirdText = document.getElementById('third-text');
  const dbg = document.getElementById('debug');
  if (q.get('debug') === '1') dbg.hidden = false;
  const log = (t) => { dbg.textContent = t; };
  const img = (name, cls) => { const i = new Image(); i.src = `${BASE}/assets/img/${name}?v=${V}`; i.className = cls || ''; i.alt = ''; return i; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };

  // ---- sound, synthesized ----
  let ac = null;
  function audio() {
    if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    return ac;
  }
  function out(ctx, gain = 1) { const g = ctx.createGain(); g.gain.value = VOL * gain; g.connect(ctx.destination); return g; }
  function noise(ctx, secs) {
    const b = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * secs), ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const s = ctx.createBufferSource(); s.buffer = b; return s;
  }
  function drum(ctx, at, freq, len, vol) {
    const o = ctx.createOscillator(); const g = out(ctx, vol);
    o.type = 'sine'; o.frequency.setValueAtTime(freq, at); o.frequency.exponentialRampToValueAtTime(freq * 0.5, at + len);
    g.gain.setValueAtTime(VOL * vol, at); g.gain.exponentialRampToValueAtTime(0.001, at + len);
    o.connect(g); o.start(at); o.stop(at + len + 0.02);
  }
  function hiss(ctx, at, len, vol, hp = 6000) {
    const n = noise(ctx, len); const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp;
    const g = out(ctx, vol); g.gain.setValueAtTime(VOL * vol, at); g.gain.exponentialRampToValueAtTime(0.001, at + len);
    n.connect(f); f.connect(g); n.start(at); n.stop(at + len);
  }
  const SOUNDS = {
    rimshot(ctx) { const t = ctx.currentTime + 0.05; drum(ctx, t, 220, 0.18, 0.7); hiss(ctx, t, 0.12, 0.25, 2000); drum(ctx, t + 0.22, 160, 0.2, 0.8); hiss(ctx, t + 0.44, 1.2, 0.45); drum(ctx, t + 0.44, 120, 0.3, 0.6); },
    applause(ctx) { const t = ctx.currentTime; for (let i = 0; i < 140; i++) { const at = t + Math.random() * 3.4; hiss(ctx, at, 0.05 + Math.random() * 0.05, 0.12 + Math.random() * 0.12, 1200 + Math.random() * 2000); } },
    key(ctx) { const t = ctx.currentTime + 0.6; drum(ctx, t, 90, 0.5, 1); hiss(ctx, t, 0.08, 0.4, 800); drum(ctx, t + 0.02, 1400, 0.05, 0.3); },
    confetti(ctx) { const t = ctx.currentTime; drum(ctx, t, 140, 0.25, 1); hiss(ctx, t, 0.6, 0.5, 3000); for (let i = 0; i < 30; i++) drum(ctx, t + 0.2 + Math.random() * 1.5, 2000 + Math.random() * 3000, 0.04, 0.08); },
    tea(ctx) { const t = ctx.currentTime; [784, 1046, 1318].forEach((f, i) => { const o = ctx.createOscillator(); const g = out(ctx, 0.25); o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(VOL * 0.25, t + i * 0.14); g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.14 + 0.6); o.connect(g); o.start(t + i * 0.14); o.stop(t + i * 0.14 + 0.62); }); },
    lights(ctx) { const t = ctx.currentTime; [523, 659, 784, 1046].forEach((f, i) => { const o = ctx.createOscillator(); const g = out(ctx, 0.2); o.type = 'square'; o.frequency.value = f; g.gain.setValueAtTime(VOL * 0.12, t + i * 0.1); g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.1 + 0.4); o.connect(g); o.start(t + i * 0.1); o.stop(t + i * 0.1 + 0.42); }); },
    static(ctx) { const t = ctx.currentTime; const n = noise(ctx, 4.5); const g = out(ctx, 0.25); g.gain.setValueAtTime(VOL * 0.25, t); g.gain.setValueAtTime(0.0001, t + 1.2); const o = ctx.createOscillator(); const g2 = out(ctx, 0.15); o.frequency.value = 1000; g2.gain.setValueAtTime(0.0001, t); g2.gain.setValueAtTime(VOL * 0.15, t + 1.25); g2.gain.setValueAtTime(0.0001, t + 4.5); n.connect(g); n.start(t); o.connect(g2); o.start(t); o.stop(t + 4.6); },
    pausebreak(ctx) { const t = ctx.currentTime; drum(ctx, t, 70, 1.2, 1); hiss(ctx, t, 0.15, 0.5, 600); const o = ctx.createOscillator(); const g = out(ctx, 0.2); o.type = 'sawtooth'; o.frequency.setValueAtTime(440, t); o.frequency.exponentialRampToValueAtTime(55, t + 1.4); g.gain.setValueAtTime(VOL * 0.2, t); g.gain.exponentialRampToValueAtTime(0.001, t + 1.5); o.connect(g); o.start(t); o.stop(t + 1.6); },
  };
  function play(id) { const ctx = audio(); if (ctx && SOUNDS[id]) { try { SOUNDS[id](ctx); } catch (e) { /* no sound, still show it */ } } }

  // ---- confetti and static on the canvas ----
  const g2d = canvas.getContext('2d');
  function confetti(ms) {
    const colors = ['#d83a26', '#ffd166', '#6dffa8', '#ece6d6', '#6aa8ff'];
    const bits = Array.from({ length: 260 }, (_, i) => ({
      x: i % 2 ? -20 : 1940, y: 900 + Math.random() * 120,
      vx: (i % 2 ? 1 : -1) * (8 + Math.random() * 16), vy: -(18 + Math.random() * 18),
      r: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.4, w: 10 + Math.random() * 12, h: 6 + Math.random() * 8,
      c: colors[i % colors.length],
    }));
    const start = performance.now();
    return new Promise((done) => {
      (function frame(now) {
        const t = now - start;
        g2d.clearRect(0, 0, 1920, 1080);
        for (const b of bits) {
          b.vy += 0.45; b.vx *= 0.99; b.x += b.vx; b.y += b.vy; b.r += b.vr;
          g2d.save(); g2d.translate(b.x, b.y); g2d.rotate(b.r); g2d.globalAlpha = Math.max(0, 1 - Math.max(0, t - ms + 800) / 800);
          g2d.fillStyle = b.c; g2d.fillRect(-b.w / 2, -b.h / 2, b.w, b.h); g2d.restore();
        }
        if (t < ms) requestAnimationFrame(frame); else { g2d.clearRect(0, 0, 1920, 1080); done(); }
      })(start);
    });
  }
  function staticNoise(ms) {
    const w = 480, h = 270;
    const small = document.createElement('canvas'); small.width = w; small.height = h;
    const sc = small.getContext('2d'); const id = sc.createImageData(w, h);
    const start = performance.now();
    return new Promise((done) => {
      (function frame(now) {
        const t = now - start;
        for (let i = 0; i < id.data.length; i += 4) { const v = Math.random() * 255; id.data[i] = id.data[i + 1] = id.data[i + 2] = v; id.data[i + 3] = 255; }
        sc.putImageData(id, 0, 0);
        g2d.clearRect(0, 0, 1920, 1080);
        g2d.imageSmoothingEnabled = false;
        g2d.globalAlpha = t < 1200 ? 1 : 0;
        g2d.drawImage(small, 0, 0, 1920, 1080);
        g2d.globalAlpha = 1;
        if (t < ms) requestAnimationFrame(frame); else { g2d.clearRect(0, 0, 1920, 1080); done(); }
      })(start);
    });
  }

  // ---- the effects ----
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const EFFECTS = {
    async rimshot() { const w = el('div', 'fx-word', 'BA DUM TSS'); fxBox.appendChild(w); play('rimshot'); await wait(2300); w.remove(); },
    async applause() { const s = el('div', 'fx-sign', 'APPLAUSE'); fxBox.appendChild(s); play('applause'); await wait(4100); s.remove(); },
    async key() {
      const k = el('div', 'fx-key'); k.append(img('key-up-1200.webp', 'up'), img('key-down-1200.webp', 'down'));
      fxBox.appendChild(k); play('key');
      await wait(650); k.classList.add('pressed'); document.body.classList.add('shake');
      await wait(400); document.body.classList.remove('shake');
      await wait(400); k.classList.remove('pressed');
      await wait(1450); k.remove();
    },
    async confetti() { play('confetti'); await confetti(4200); },
    async tea(fx) {
      const c = el('div', 'fx-tea', `<div class="steam"><i></i><i></i><i></i></div><h2>TEA TIME</h2><p>${esc(fx.by)} says: take a sip. Hydrate. Lead with love.</p>`);
      fxBox.appendChild(c); play('tea'); await wait(6100); c.remove();
    },
    async lights(fx) {
      const m = el('div', 'fx-marquee', `<span class="name">${esc(fx.by)}</span><span class="line">${esc(fx.line || '')}</span>`);
      fxBox.appendChild(m); play('lights'); await wait(7100); m.remove();
    },
    async static() {
      const l = el('div', 'fx-loss', '<div class="bars"></div><div class="card">PLEASE STAND BY</div>');
      fxBox.appendChild(l); play('static'); await staticNoise(4800); l.remove();
    },
    async pausebreak(fx) {
      const b = el('div', 'fx-break', `<div class="dim"></div><div class="bar t"></div><div class="bar b"></div><div class="big"><div class="ii"><i></i><i></i></div><strong>PAUSE <span>BREAK</span></strong><em>${esc(fx.by)} hit the break</em></div>`);
      fxBox.appendChild(b); play('pausebreak'); await wait(8100); b.remove();
    },
  };

  // Christmas (overlay-xmas.js, loaded before this file): present, bells, snow
  const xmas = window.PauseBreakXmas ? window.PauseBreakXmas({ BASE, V, VOL, audio, out, noise, esc, wait, third, thirdText, canvas, stage: document.getElementById('stage') }) : {};
  Object.assign(EFFECTS, xmas);

  // ---- queue: one at a time, the lower third rides along ----
  const queue = [];
  const seen = new Set();
  let running = false;
  async function run() {
    if (running) return;
    running = true;
    while (queue.length) {
      const fx = queue.shift();
      const effect = EFFECTS[fx.reward];
      if (!effect) continue;
      thirdText.innerHTML = `<b>${esc(fx.by)}</b>${esc(fx.title)}${fx.test ? ' (test)' : ''}`;
      third.classList.toggle('is-note', !!xmas[fx.reward]);
      third.classList.toggle('is-hint', fx.reward === 'hint');
      third.classList.toggle('is-long', String(fx.by).length > 15);
      third.classList.add('is-on');
      try { await effect(fx); } catch (e) { if (xmas[fx.reward]) { play('confetti'); await confetti(4200); } /* a picture didn't load: still something for their points */ }
      third.classList.remove('is-on');
      await wait(500);
    }
    running = false;
  }
  function take(fx) {
    if (!fx || fx.type !== 'fx' || seen.has(fx.id)) return;
    seen.add(fx.id);
    if (queue.length < 25) queue.push(fx);
    run();
  }

  // ---- the feed ----
  let tries = 0;
  function connect() {
    if (!API) { log('no points server set'); return; }
    const ws = new WebSocket(API.replace(/^https:/, 'wss:') + '/ws/overlay');
    let ping = 0;
    ws.onopen = () => { tries = 0; log('connected'); ping = setInterval(() => { try { ws.send('ping'); } catch (e) { /* closing */ } }, 30000); };
    ws.onmessage = (ev) => { if (ev.data === 'pong') return; try { take(JSON.parse(ev.data)); } catch (e) { /* not ours */ } };
    ws.onclose = () => { clearInterval(ping); tries += 1; const ms = Math.min(30000, 1000 * 2 ** Math.min(tries, 5)); log(`reconnecting in ${ms / 1000}s`); setTimeout(connect, ms); };
    ws.onerror = () => { try { ws.close(); } catch (e) { /* already */ } };
  }

  // ---- every minute: a word to the viewers while we're on; every fourth: a newer version of this page while we're not ----
  let told = -Infinity;
  let looks = 0;
  let onAir = 0;      // looks in a row that found us on air
  async function checkIn() {
    looks += 1;
    if (queue.length || running) return;
    const desk = await fetch(`${API}/api/rewards`).then((r) => r.json()).catch(() => null);
    if (!desk || queue.length || running) return;
    if (desk.live) {
      // Once a show, while the countdown runs: that's when people come in, and there are no captions it could hide. The
      // desk hears within a minute or two that we're on, and this is the second look that says so, so it comes before the
      // five minutes are over. A long night gets it again every 45 minutes.
      onAir += 1;
      const menu = (desk.rewards || []).map((r) => r.id);
      if (onAir > 1 && xmas.hint && !desk.paused && menu.includes('present') && performance.now() - told > 2700000) {
        told = performance.now();
        take({ type: 'fx', id: `hint${told}`, reward: 'hint', by: 'There\'s one for you', title: '!redeem present' });
      }
      return;
    }
    onAir = 0;
    if (looks % 4) return;
    // Master Control keeps this page open for days, so it would miss what we ship. Off air and idle it looks for a newer
    // version of itself and starts over with that; each version is tried once, so it can never go round in circles.
    const page = await fetch(location.pathname, { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).catch(() => '');
    const next = (/data-v="([\w.-]+)"/.exec(page) || [])[1];
    try {
      if (!next || next === V || sessionStorage.getItem('pb-next') === next || queue.length || running) return;
      sessionStorage.setItem('pb-next', next);
    } catch (e) { return; }
    location.reload();
  }

  if (DEMO) {
    log('demo loop');
    const names = ['NightShiftNate', 'TeaFiend', 'clayhands', 'PauseBreakTV'];
    let i = 0;
    const order = ['present', 'bells', 'snow', 'key', 'confetti', 'rimshot', 'applause', 'tea', 'lights', 'static', 'pausebreak'].filter((r) => EFFECTS[r]);
    const titles = { hint: '!redeem present', present: 'Present drop', bells: 'Sleigh bells', snow: 'Make it snow', key: 'Press Pause/Break', confetti: 'Confetti cannon', rimshot: 'Rimshot', applause: 'Applause sign', tea: 'Tea time', lights: 'Your name in lights', static: 'Signal loss', pausebreak: 'Pause Break!' };
    const list = (k, all) => { const some = (q.get(k) || '').split(',').filter((v) => all.includes(v)); return some.length ? some : all; };
    const only = list('fx', order.concat('hint'));
    const cast = list('who', ['strawman', 'barb', 'zib', 'clyde', 'walt', 'kernel']);
    const takes = list('take', ['1', '2', '3']);
    setInterval(() => {
      if (queue.length || running) return;
      const r = q.get('fx') ? only[i % only.length] : order[i % order.length];
      take({ type: 'fx', id: `demo${i}`, reward: r, title: titles[r], by: names[i % names.length], line: r === 'lights' ? 'is working the night shift' : null, who: cast[i % cast.length], take: Number(takes[i % takes.length]), test: true });
      i += 1;
    }, 1500);
  } else {
    connect();
    if (API) setInterval(checkIn, 60000);
  }
})();
