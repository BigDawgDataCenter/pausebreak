/* Pause Break: Fair Game (/play/). */
(() => {
  'use strict';

  const body = document.body;
  if (body.dataset.page !== 'play') return;

  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
  const dataEl = $('#fg-data');
  if (!dataEl) return;

  let DATA;
  try { DATA = JSON.parse(dataEl.textContent); } catch (err) { return; }

  const BASE = DATA.base || '';
  const V = DATA.v || '';
  const PIC = DATA.pictures || {};
  const SOUND = DATA.sounds || {};
  const VOICE = DATA.voices || {};
  const ARGS = DATA.arguments || [];
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const announcer = $('#announce');
  const asset = (folder, file) => `${BASE}/assets/play/${folder}/${file}?v=${encodeURIComponent(V)}`;

  const seen = new Set();
  let deck = [];
  let at = 0;
  let score = 0;
  let mine = null;
  let theirs = null;
  let slips = [];
  let picked = null;
  let soundOn = false;
  let unlocked = false;
  let voice = null;
  let sfx = {};
  let pics = {};
  let hostTimer = 0;
  let strawBits = [];
  let strawUntil = 0;
  let loud = null;
  let tick = 0;
  let wait = 0;
  let hostSide = false;
  let hostGone = 0;
  let tappedAt = 0;

  function say(text) {
    if (!announcer) return;
    announcer.textContent = '';
    setTimeout(() => { announcer.textContent = text; }, 40);
  }

  function show(name) {
    for (const screen of $$('[data-screen]')) screen.hidden = screen.dataset.screen !== name;
    $('[data-score]').hidden = name === 'start' || name === 'loud';
    $('[data-send-round]').hidden = name === 'start' || name === 'verdict';
    const fair = $('[data-screen="fair"]');
    if (name !== 'fair') {
      fair.classList.remove('is-answered', 'has-host', 'has-result');
    }
  }

  function later(fn, ms) {
    clearTimeout(wait);
    wait = setTimeout(fn, ms);
  }

  function shuffle(list) {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  function deal(firstId) {
    const ids = ARGS.map((a) => a.id);
    const unused = ids.filter((id) => !seen.has(id));
    const pool = unused.length >= 7 ? unused : ids;
    let pick = shuffle(pool).slice(0, 7);
    if (firstId && ids.includes(firstId)) {
      pick = [firstId, ...shuffle(ids.filter((id) => id !== firstId && !seen.has(id)))];
      if (pick.length < 7) pick = [firstId, ...shuffle(ids.filter((id) => id !== firstId))];
      pick = pick.slice(0, 7);
    }
    deck = pick.map((id) => ARGS.find((a) => a.id === id));
    at = 0;
    score = 0;
    deck.forEach((a) => seen.add(a.id));
  }

  function current() { return deck[at]; }

  function hashId() {
    const id = (location.hash || '').replace(/^#/, '');
    return ARGS.some((a) => a.id === id) ? id : '';
  }

  function setHash(id) {
    if (!id) return;
    history.replaceState(null, '', `${location.pathname}${location.search}#${id}`);
  }

  /* ---------- sound: off until the first tap, one voice at a time ---------- */
  function unlock() {
    if (unlocked) return;
    unlocked = true;
    soundOn = true;
    syncSound();
    loadSfx();
  }

  function syncSound() {
    const b = $('[data-sound]');
    b.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
    b.textContent = soundOn ? 'Sound on' : 'Sound off';
  }

  function loadSfx() {
    for (const [key, info] of Object.entries(SOUND)) {
      if (sfx[key]) continue;
      const a = new Audio();
      a.preload = 'auto';
      a.src = asset('sound', info.file);
      sfx[key] = a;
    }
  }

  function playSfx(key) {
    if (!soundOn) return;
    const src = sfx[key];
    if (!src) return;
    try {
      const a = src.cloneNode();
      a.play().catch(() => {});
    } catch (e) { /* a missing sound never stops the game */ }
  }

  function stopVoice() {
    if (!voice) return;
    try { voice.pause(); } catch (e) {}
    voice = null;
  }

  function playVoice(id) {
    stopVoice();
    if (!soundOn || !VOICE[id]) return;
    const a = new Audio(asset('voice', VOICE[id].file));
    voice = a;
    a.play().catch(() => {});
  }

  function preloadCase(arg) {
    if (!arg) return;
    const ids = [`q-${arg.id}`, `r-${arg.id}`];
    for (const id of ids) {
      if (!VOICE[id]) continue;
      const a = new Audio();
      a.preload = 'auto';
      a.src = asset('voice', VOICE[id].file);
    }
  }

  function preloadScarecrow() {
    loadPic('here');
    loadPic('straw-heap');
    for (let i = 1; i <= 8; i++) loadPic('straw-' + i);
    ['barb-asleep', 'barb-dry', 'gavel'].forEach(loadPic);
    for (let i = 1; i <= 8; i++) {
      if (!VOICE['here-' + i]) continue;
      const a = new Audio();
      a.preload = 'auto';
      a.src = asset('voice', VOICE['here-' + i].file);
    }
    for (let i = 1; i <= 10; i++) {
      if (!VOICE['limp-' + i]) continue;
      const a = new Audio();
      a.preload = 'auto';
      a.src = asset('voice', VOICE['limp-' + i].file);
    }
  }

  function loadPic(name) {
    if (pics[name] || !PIC[name]) return pics[name];
    const img = new Image();
    img.src = asset('pictures', PIC[name].file);
    pics[name] = img;
    PIC[name].img = img;
    return img;
  }

  /* ---------- pictures that move ---------- */
  const spring = (t, f = 2.9, z = .62) => t <= 0 ? 0 : 1 - Math.exp(-z * 6.283 * f * t) * Math.cos(6.283 * f * Math.sqrt(1 - z * z) * t);

  function frameAt(s, ms) {
    let i = 0;
    for (let left = ms; ; ) {
      if (left < s.ms[i] || !s.ms[i]) return i;
      left -= s.ms[i];
      if (i + 1 < s.count && !(s.loop && i === s.loop[1])) i++;
      else if (s.loop) i = s.loop[0];
      else return i;
    }
  }

  function drawSheet(canvas, name, ms) {
    const s = PIC[name];
    if (!s || !s.frame || !s.img || !s.img.complete) return 0;
    const [w, h] = s.frame;
    const i = reduceMotion.matches ? (s.loop ? s.loop[0] : s.count - 1) : frameAt(s, ms);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, w, h);
    g.drawImage(s.img, (i % s.cols) * w, Math.floor(i / s.cols) * h, w, h, 0, 0, w, h);
    return i;
  }

  function hideHost() {
    const host = $('[data-host]');
    const still = $('[data-still]');
    const bubble = $('[data-bubble]');
    host.getContext('2d').clearRect(0, 0, host.width, host.height);
    still.hidden = true;
    bubble.hidden = true;
    hostSide = false;
    host.style.transform = '';
    cancelAnimationFrame(hostTimer);
    clearTimeout(hostGone);
    const fair = $('[data-screen="fair"]');
    if (fair) fair.classList.remove('has-host');
  }

  function riseHost(canvas, ms) {
    const k = reduceMotion.matches ? 1 : spring(ms / 1000);
    const y = ((1 - k) * 105).toFixed(2);
    canvas.style.transform = hostSide ? `translateY(${y}%)` : `translate(-50%, ${y}%)`;
  }

  function burstFrom(slip) {
    const stage = $('[data-stage]');
    const W = stage.clientWidth, H = stage.clientHeight;
    const b = slip.getBoundingClientRect(), a = stage.getBoundingClientRect();
    const floor = H - 26;
    let seed = 7 + at * 13;
    const r = (lo, hi) => lo + (hi - lo) * ((seed = (seed * 16807) % 2147483647) / 2147483647);
    strawBits = Array.from({ length: 64 }, (_, k) => {
      const x0 = b.left - a.left + r(.04, .96) * b.width;
      const y0 = b.top - a.top + r(.05, .95) * b.height;
      const vx = (x0 - W / 2) * r(1.2, 3.4) + r(-90, 90);
      const vy = r(-620, -60);
      const y1 = floor + r(-22, 16);
      const G = 2300;
      const land = (-vy + Math.sqrt(vy * vy + 2 * G * Math.max(8, y1 - y0))) / G;
      return { img: pics['straw-' + (k % 8 + 1)], x0, y0, vx, vy, y1, land, a: r(0, 6.3), spin: r(-9, 9), size: r(.55, .95), G };
    });
    strawUntil = performance.now() + 2400;
  }

  function drawStraw(now) {
    const canvas = $('[data-straw]');
    const stage = $('[data-stage]');
    const d = Math.min(2, devicePixelRatio || 1);
    const W = stage.clientWidth, H = stage.clientHeight;
    if (canvas.width !== W * d) { canvas.width = W * d; canvas.height = H * d; }
    const g = canvas.getContext('2d');
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, W, H);
    if (!strawBits.length) return;
    const heap = PIC['straw-heap'];
    if (heap && heap.img && heap.img.complete) {
      const hw = W * 1.04, hh = hw * heap.h / heap.w;
      g.drawImage(heap.img, (W - hw) / 2, H - hh * .74 + 6, hw, hh);
    }
    const born = strawUntil - 2400;
    const ms = Math.max(0, now - born);
    for (const bit of strawBits) {
      if (!bit.img) continue;
      const t = reduceMotion.matches ? bit.land : Math.min(ms / 1000, bit.land);
      g.save();
      g.translate(bit.x0 + bit.vx * t, bit.y0 + bit.vy * t + bit.G * t * t / 2);
      g.rotate(bit.a + bit.spin * t);
      g.scale(bit.size, bit.size);
      g.drawImage(bit.img, -bit.img.width / 2, -bit.img.height / 2);
      g.restore();
    }
  }

  function loopStraw() {
    drawStraw(performance.now());
    if (strawBits.length) requestAnimationFrame(loopStraw);
  }

  /* ---------- one player ---------- */
  function paintScore(ticked) {
    const el = $('[data-score]');
    el.textContent = `${score} of 7 fair`;
    if (!ticked) return;
    el.classList.remove('is-tick');
    void el.offsetWidth;
    el.classList.add('is-tick');
  }

  function startRound(loudMode) {
    hideHost();
    strawBits = [];
    clearTimeout(wait);
    deal(hashId());
    paintScore();
    if (loudMode) startLoud();
    else showCase();
    preloadScarecrow();
    preloadCase(deck[1]);
  }

  function showCase() {
    const arg = current();
    mine = theirs = picked = null;
    setHash(arg.id);
    show('case');
    $('[data-case-head]').textContent = `CASE ${at + 1} OF 7`;
    $('[data-side-stamp]').hidden = true;
    const q = $('[data-question]');
    q.textContent = arg.q;
    fitQuestion(q);
    const sides = $('[data-sides]');
    sides.replaceChildren();
    for (const key of shuffle(['a', 'b'])) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = arg[key].side;
      btn.addEventListener('click', () => pickSide(key));
      sides.append(btn);
    }
    playSfx('deal');
    playVoice(`q-${arg.id}`);
    q.focus({ preventScroll: true });
    say(`Case ${at + 1} of 7. ${arg.q}`);
    preloadCase(deck[at + 1]);
  }

  function fitQuestion(el) {
    let size = 32;
    el.style.fontSize = size + 'px';
    while (size > 18 && el.scrollHeight > 120) {
      size -= 1;
      el.style.fontSize = size + 'px';
    }
  }

  function pickSide(key) {
    playSfx('pick');
    const arg = current();
    mine = key;
    theirs = key === 'a' ? 'b' : 'a';
    showFair();
  }

  function showFair() {
    const arg = current();
    show('fair');
    $('[data-mini-head]').textContent = `CASE ${at + 1} OF 7`;
    $('[data-mini-stamp]').textContent = arg[mine].side;
    $('[data-mini-q]').textContent = arg.q;
    const ask = $('[data-fair-ask]');
    ask.replaceChildren();
    ask.append('Now be fair. What\'s the best thing the ');
    const strong = document.createElement('strong');
    strong.textContent = arg[theirs].side;
    ask.append(strong, ' side could say?');
    slips = shuffle(['best', 'limp', 'straw']);
    const box = $('[data-picks]');
    box.hidden = false;
    box.replaceChildren();
    slips.forEach((kind, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = arg[theirs][kind];
      btn.dataset.kind = kind;
      btn.style.animationDelay = `${i * 90}ms`;
      btn.addEventListener('click', () => tapSlip(kind, btn));
      box.append(btn);
    });
    $('[data-result]').hidden = true;
    $('[data-to-ruling]').disabled = true;
    $('[data-fair-ask]').hidden = false;
    $('[data-screen="fair"]').classList.remove('is-answered', 'has-host', 'has-result');
    hideHost();
    playSfx('deal');
    ask.focus({ preventScroll: true });
    say(`Now be fair. What's the best thing the ${arg[theirs].side} side could say?`);
  }

  function hop(el) {
    if (reduceMotion.matches || !el) return;
    el.classList.remove('is-hit');
    void el.offsetWidth;
    el.classList.add('is-hit');
  }

  function stampFair(btn) {
    const mark = document.createElement('span');
    mark.className = 'fg-fair-stamp';
    mark.dataset.fairStamp = '';
    mark.textContent = 'FAIR';
    btn.append(mark);
    btn.classList.add('is-fair');
    hop(btn);
    $('.fg').classList.remove('is-hop');
    void $('.fg').offsetWidth;
    $('.fg').classList.add('is-hop');
  }

  function showResult(kind, side, line, whyText) {
    const result = $('[data-result]');
    result.hidden = false;
    $('[data-fair-ask]').hidden = true;
    $('[data-screen="fair"]').classList.add('is-answered', 'has-result');
    $('[data-result-who]').textContent = kind === 'best' ? 'FAIR' : kind === 'limp' ? 'TRUE, AND DULL' : 'THE STRAWMAN';
    $('[data-result-line]').textContent = line;
    const why = $('[data-result-why]');
    why.hidden = !whyText;
    why.textContent = whyText || '';
    $('[data-result-best]').textContent = `Their best case: ${side.best}`;
    const ruling = $('[data-to-ruling]');
    const ready = () => {
      ruling.disabled = false;
      ruling.focus({ preventScroll: true });
      ruling.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };
    const left = Math.max(0, 600 - (performance.now() - tappedAt));
    if (left) setTimeout(ready, left);
    else ready();
  }

  function tapSlip(kind, btn) {
    if (picked) return;
    picked = kind;
    tappedAt = performance.now();
    const arg = current();
    const side = arg[theirs];
    playSfx('pick');
    const buttons = $$('[data-picks] button');
    for (const b of buttons) b.disabled = true;
    $('[data-screen="fair"]').classList.add('is-answered');
    if (kind === 'best') {
      score += 1;
      paintScore(true);
      stampFair(btn);
      playSfx('stamp');
      playSfx('point');
      say(`That was their best case. Their best case: ${side.best}`);
      later(() => showResult(kind, side, 'That was their best case.', ''), 640);
    } else {
      for (const b of buttons) {
        if (b.dataset.kind === 'best') b.classList.add('is-best');
        else b.classList.add('is-fade');
      }
      if (kind === 'limp') {
        const n = 1 + Math.floor(Math.random() * DATA.limp_says.length);
        const line = DATA.limp_says[n - 1];
        playSfx('asleep');
        showBarb();
        playVoice('limp-' + n);
        $('[data-screen="fair"]').classList.add('has-host');
        say(`That was true, and dull. ${line} Their best case: ${side.best}`);
        later(() => showResult(kind, side, line, ''), 900);
      } else {
        const n = 1 + Math.floor(Math.random() * DATA.straw_says.length);
        const line = DATA.straw_says[n - 1];
        playSfx('straw');
        burstFrom(btn);
        btn.classList.add('is-burst');
        loopStraw();
        playSfx('here');
        showScarecrow();
        $('[data-screen="fair"]').classList.add('has-host');
        setTimeout(() => playVoice('here-' + n), 130);
        say(`That was the strawman. ${line} ${side.why} Their best case: ${side.best}`);
        later(() => showResult(kind, side, line, side.why), 900);
      }
    }
  }

  function showBarb() {
    const still = $('[data-still]');
    still.hidden = false;
    still.src = asset('pictures', 'barb-asleep.webp');
    still.alt = PIC['barb-asleep'].alt;
    setTimeout(() => {
      still.src = asset('pictures', 'barb-dry.webp');
      still.alt = PIC['barb-dry'].alt;
    }, reduceMotion.matches ? 0 : 1200);
  }

  function showScarecrow(holdMs) {
    loadPic('here');
    const canvas = $('[data-host]');
    hostSide = window.matchMedia('(orientation: landscape) and (max-height: 500px)').matches;
    const t0 = performance.now();
    const draw = (now) => {
      const ms = now - t0;
      riseHost(canvas, reduceMotion.matches ? 1000 : ms);
      drawSheet(canvas, 'here', ms);
      hostTimer = requestAnimationFrame(draw);
    };
    hostTimer = requestAnimationFrame(draw);
    clearTimeout(hostGone);
    if (holdMs) hostGone = setTimeout(hideHost, holdMs);
  }

  function showRuling() {
    hideHost();
    const arg = current();
    show('ruling');
    $('[data-ruling]').textContent = arg.ruling;
    playGavel();
    playVoice(`r-${arg.id}`);
    $('[data-ruling]').focus({ preventScroll: true });
    say(`Barb's ruling. ${arg.ruling}`);
  }

  function playGavel() {
    const canvas = $('[data-gavel]');
    loadPic('gavel');
    const s = PIC.gavel;
    const hitAt = (s.ms || []).slice(0, s.hit || 0).reduce((a, b) => a + b, 0);
    const t0 = performance.now();
    let hit = false;
    const draw = (now) => {
      const ms = now - t0;
      drawSheet(canvas, 'gavel', reduceMotion.matches ? 9999 : ms);
      if (!hit && ms >= hitAt) {
        hit = true;
        playSfx('gavel');
        if (!reduceMotion.matches) {
          $('.fg').classList.remove('is-hop');
          void $('.fg').offsetWidth;
          $('.fg').classList.add('is-hop');
        }
      }
      if (!reduceMotion.matches && ms < 1200) requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
  }

  function nextCase() {
    hideHost();
    strawBits = [];
    clearTimeout(wait);
    if (at + 1 < deck.length) {
      at += 1;
      showCase();
    } else showVerdict();
  }

  function hostFor(n) {
    if (n >= 7) return 'barb';
    if (n >= 5) return 'kernel';
    if (n >= 3) return 'clyde';
    if (n >= 1) return 'zib';
    return 'strawman';
  }

  function showVerdict() {
    const host = hostFor(score);
    const card = DATA.verdicts[host];
    show('verdict');
    paintAir();
    const img = $('[data-verdict-card]');
    img.hidden = true;
    playSfx('verdict');
    const land = () => {
      img.src = asset('pictures', PIC['card-' + host].file);
      img.alt = PIC['card-' + host].alt;
      img.hidden = false;
      playVoice('verdict-' + host);
    };
    setTimeout(land, soundOn ? 960 : 0);
    const names = { barb: 'Barb', kernel: 'Kernel', clyde: 'Clyde', zib: 'Zib', strawman: 'Strawman' };
    $('[data-verdict-who]').textContent = `You're ${names[host]}.`;
    $('[data-verdict-score]').textContent = `${score} of 7 fair`;
    $('[data-verdict-line]').textContent = card.line;
    $('[data-verdict-says]').textContent = card.says;
    $('[data-verdict-who]').focus({ preventScroll: true });
    say(`You're ${names[host]}. ${score} of 7 fair. ${card.line} ${card.says}`);
  }

  /* ---------- the card as a picture ---------- */
  function lines(g, text, width) {
    const out = [];
    let cur = '';
    for (let word of String(text).split(' ')) {
      const next = cur ? `${cur} ${word}` : word;
      if (cur && g.measureText(next).width > width) { out.push(cur); cur = word; }
      else cur = next;
    }
    return cur ? [...out, cur] : out;
  }

  async function cardPicture() {
    const host = hostFor(score);
    const card = DATA.verdicts[host];
    const names = { barb: 'Barb', kernel: 'Kernel', clyde: 'Clyde', zib: 'Zib', strawman: 'Strawman' };
    await document.fonts.load('400 60px "Archivo Black"').catch(() => {});
    const W = 1080, H = 1350;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    g.fillStyle = '#060814'; g.fillRect(0, 0, W, H);
    const face = $('[data-verdict-card]');
    if (face.complete && face.naturalWidth) {
      const h = 620, w = h * face.naturalWidth / face.naturalHeight;
      g.drawImage(face, (W - w) / 2, 40, w, h);
    }
    g.fillStyle = '#f3ead6';
    g.beginPath(); g.roundRect(60, 700, W - 120, 500, 14); g.fill();
    g.fillStyle = '#1c1a16';
    g.font = '600 28px "IBM Plex Mono", monospace';
    g.fillText('STEELMAN · FAIR GAME', 100, 760);
    g.font = '400 64px "Archivo Black", sans-serif';
    g.fillText(`You're ${names[host]}.`, 100, 840);
    g.font = '600 32px "IBM Plex Mono", monospace';
    g.fillText(`${score} of 7 fair`, 100, 890);
    g.font = '500 32px Archivo, sans-serif';
    let y = 950;
    for (const row of lines(g, card.line, 860)) { g.fillText(row, 100, y); y += 42; }
    y += 12;
    g.fillStyle = '#5b5344';
    for (const row of lines(g, card.says, 860)) { g.fillText(row, 100, y); y += 40; }
    g.fillStyle = '#ffd166';
    g.font = '600 28px "IBM Plex Mono", monospace';
    g.textAlign = 'center';
    g.fillText('pausebreak.live/play', W / 2, H - 48);
    return new Promise((ok) => cv.toBlob(ok, 'image/png'));
  }

  async function shareNow() {
    const arg = current();
    const url = `${location.origin}${BASE}/play/${arg && $('[data-screen="verdict"]').hidden ? '#' + arg.id : ''}`;
    const blob = $('[data-screen="verdict"]').hidden ? null : await cardPicture();
    const file = blob ? new File([blob], 'fair-game.png', { type: 'image/png' }) : null;
    const payload = file && navigator.canShare && navigator.canShare({ files: [file] })
      ? { files: [file], title: 'How fair are you?', url }
      : { title: 'How fair are you?', text: 'Seven small arguments. Find the other side\'s best case.', url };
    if (navigator.share) {
      try { await navigator.share(payload); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); say('The address is copied.'); } catch (e) { say(url); }
  }

  async function saveCard() {
    const blob = await cardPicture();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'fair-game.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    say('Saved. Show the table.');
  }

  /* ---------- out loud ---------- */
  function startLoud() {
    loud = { step: 'count', left: 0, right: 0, turn: 0, leftMs: 30, timer: 0, leftSide: '' };
    show('loud');
    paintLoud();
    playSfx('three-two-one');
    say('On three, thumbs up or down.');
  }

  function otherSide(key) { return key === 'a' ? 'b' : 'a'; }

  function loudWinner() {
    if (!loud || loud.left === loud.right) return '';
    if (loud.left >= 3 && loud.left > loud.right) return 'left';
    if (loud.right >= 3 && loud.right > loud.left) return 'right';
    return '';
  }

  function loudTied() {
    return loud && loud.left >= 3 && loud.right >= 3 && loud.left === loud.right;
  }

  function stuckBest() {
    const arg = current();
    const speaking = loud.turn === 0 ? loud.leftSide : otherSide(loud.leftSide);
    return arg[otherSide(speaking)].best;
  }

  function paintLoud() {
    const arg = current();
    $('[data-loud-q]').textContent = arg.q;
    $('[data-left-score]').textContent = String(loud.left);
    $('[data-right-score]').textContent = String(loud.right);
    const sayEl = $('[data-loud-say]');
    const acts = $('[data-loud-acts]');
    const halves = $('[data-halves]');
    const ring = $('[data-ring]');
    acts.replaceChildren();
    halves.hidden = true;
    ring.hidden = true;
    $('[data-loud-best]').hidden = true;
    const add = (label, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn--go';
      b.textContent = label;
      b.addEventListener('click', fn);
      acts.append(b);
    };
    if (loud.step === 'count') {
      sayEl.textContent = loudTied()
        ? `${loud.left} to ${loud.right}. One more case.`
        : 'On three, thumbs up or down.';
      add('Two who don\'t agree: you\'re up', () => { loud.step = 'sides'; loud.turn = 0; loud.leftSide = ''; paintLoud(); });
      add('Whoever pointed last argues the other side', () => { loud.step = 'sides'; loud.turn = 0; loud.leftSide = ''; paintLoud(); });
    } else if (loud.step === 'sides') {
      sayEl.textContent = 'Left says:';
      const row = document.createElement('div');
      row.className = 'fg-loud__sides';
      for (const key of ['a', 'b']) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn--go';
        b.textContent = arg[key].side;
        b.addEventListener('click', () => {
          loud.leftSide = key;
          loud.step = 'steel';
          loud.turn = 0;
          paintLoud();
          startTimer(30);
        });
        row.append(b);
      }
      acts.append(row);
    } else if (loud.step === 'steel') {
      sayEl.textContent = loud.turn === 0
        ? 'Left speaks first. Say the other side\'s best case. Right holds the phone.'
        : 'Right speaks. Say the other side\'s best case. Left holds the phone.';
      halves.hidden = false;
      ring.hidden = false;
      add('Stuck?', () => {
        $('[data-loud-best]').hidden = false;
        $('[data-loud-best]').textContent = stuckBest();
      });
    } else if (loud.step === 'argue') {
      sayEl.textContent = 'Now argue for real. Thirty seconds.';
      ring.hidden = false;
    } else if (loud.step === 'ruling') {
      hideHost();
      sayEl.textContent = `Barb's ruling. ${arg.ruling}`;
      add(loudWinner() ? 'The gavel' : loudTied() ? 'One more case' : 'Next case', nextLoud);
    } else if (loud.step === 'done') {
      sayEl.textContent = loudWinner() === 'left' ? 'Left gets the gavel.' : 'Right gets the gavel.';
      add('Seven more', () => { deal(); startLoud(); });
    }
    $('[data-loud-q]').focus({ preventScroll: true });
  }

  function startTimer(seconds) {
    clearInterval(tick);
    loud.leftMs = seconds;
    $('[data-ring-num]').textContent = String(seconds);
    tick = setInterval(() => {
      loud.leftMs -= 1;
      $('[data-ring-num]').textContent = String(Math.max(0, loud.leftMs));
      if (loud.leftMs > 0) return;
      clearInterval(tick);
      playSfx('time');
      if (loud.step === 'steel') {
        if (loud.turn === 0) { loud.turn = 1; paintLoud(); startTimer(30); }
        else { loud.step = 'argue'; paintLoud(); startTimer(30); }
      } else if (loud.step === 'argue') {
        loud.step = 'ruling';
        playVoice(`r-${current().id}`);
        paintLoud();
      }
    }, 1000);
  }

  function loudFair() {
    if (!loud || loud.step !== 'steel') return;
    playSfx('stamp');
    playSfx('point');
    if (loud.turn === 0) loud.left += 1; else loud.right += 1;
    clearInterval(tick);
    if (loud.turn === 0) { loud.turn = 1; paintLoud(); startTimer(30); }
    else { loud.step = 'argue'; paintLoud(); startTimer(30); }
  }

  function loudStraw() {
    if (!loud || loud.step !== 'steel') return;
    playSfx('straw');
    playSfx('here');
    showScarecrow(2000);
    loud.leftMs += 15;
    $('[data-ring-num]').textContent = String(loud.leftMs);
    say('That was the strawman. Fifteen more seconds.');
  }

  function nextLoud() {
    hideHost();
    if (loudWinner()) { loud.step = 'done'; paintLoud(); return; }
    if (at + 1 < deck.length) at += 1;
    else deal();
    loud.step = 'count';
    loud.leftSide = '';
    setHash(current().id);
    paintLoud();
    playSfx('three-two-one');
  }

  /* ---------- boot ---------- */
  $('[data-sound]').addEventListener('click', () => {
    if (!unlocked) unlock();
    else { soundOn = !soundOn; if (!soundOn) stopVoice(); syncSound(); }
  });
  $('[data-first]').addEventListener('click', () => { unlock(); startRound(false); });
  $('[data-loud]').addEventListener('click', () => { unlock(); startRound(true); });
  $('[data-to-ruling]').addEventListener('click', showRuling);
  $('[data-next]').addEventListener('click', nextCase);
  $('[data-send]').addEventListener('click', shareNow);
  $('[data-send-round]').addEventListener('click', shareNow);
  $('[data-save]').addEventListener('click', saveCard);
  $('[data-more]').addEventListener('click', () => { hideHost(); strawBits = []; clearTimeout(wait); deal(); paintScore(); showCase(); });
  $('[data-fair-hit]').addEventListener('click', loudFair);
  $('[data-straw-hit]').addEventListener('click', loudStraw);

  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const screen = $$('[data-screen]').find((s) => !s.hidden);
    if (!screen) return;
    if (screen.dataset.screen === 'fair' && !picked) {
      const n = Number(ev.key);
      if (n >= 1 && n <= 3) { /* numbers are not bound; tab and enter are enough */ }
    }
  });

  function addDays(date, n) {
    const [y, mo, d] = date.split('-').map(Number);
    const dt = new Date(Date.UTC(y, mo - 1, d + n));
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  }

  function zoned(ms) {
    const p = {};
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: DATA.tz || 'America/New_York', hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    });
    for (const part of fmt.formatToParts(new Date(ms))) p[part.type] = part.value;
    return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute };
  }

  function utcFor(y, mo, d, h, mi) {
    let t = Date.UTC(y, mo - 1, d, h, mi);
    for (let i = 0; i < 2; i++) {
      const z = zoned(t);
      t -= Date.UTC(z.y, z.mo - 1, z.d, z.h, z.mi) - Date.UTC(y, mo - 1, d, h, mi);
    }
    return t;
  }

  function nextSteelman(now) {
    let best = null;
    for (const item of DATA.board || []) {
      if (!item.from || !item.time) continue;
      const [h, mi] = item.time.split(':').map(Number);
      for (let date = item.from; date <= item.to; date = addDays(date, 1)) {
        const [y, mo, d] = date.split('-').map(Number);
        const at = utcFor(y, mo, d, h, mi);
        const end = at + (item.minutes || 0) * 60000;
        if (end > now && (!best || at < best.at)) best = { at, date, item };
      }
    }
    return best;
  }

  function whenText(night) {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const [h, mi] = night.item.time.split(':').map(Number);
    const [y, mo, d] = night.date.split('-').map(Number);
    const wd = days[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()];
    const clock = `${h % 12 || 12}${mi ? `:${String(mi).padStart(2, '0')}` : ''} ${h >= 12 ? 'PM' : 'AM'} ET`;
    return `${wd}, ${months[mo - 1]} ${d} · ${clock}`;
  }

  function paintAir() {
    const line = $('[data-air-line]');
    const night = nextSteelman(Date.now());
    if (!night) {
      line.hidden = true;
      $('[data-air]').textContent = '';
      return;
    }
    line.hidden = false;
    $('[data-air]').textContent = whenText(night);
  }

  show('start');
  syncSound();
  paintAir();
  const startId = hashId();
  if (startId) $('[data-first]').focus({ preventScroll: true });
})();
