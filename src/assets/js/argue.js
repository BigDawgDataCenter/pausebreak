/* Pause Break: hand us your mundane hot take (/argue/).

   One form, one rule: nobody files a case without saying the other side's best case. What gets typed goes to the
   points server named in data-control (control/src/docket.js), and only while the docket is open. While it is shut,
   or with ?try=1, everything stays in this page. Nothing is stored in the browser. The slip is drawn here too. */
(() => {
  'use strict';

  const body = document.body;
  if (body.dataset.page !== 'argue') return;
  const API = (body.dataset.control || '').replace(/\/$/, '');
  const $ = (sel) => document.querySelector(sel);
  const form = $('[data-form]');
  const done = $('[data-done]');
  const msg = $('[data-msg]');
  const go = $('[data-go]');
  const announcer = document.getElementById('announce');
  const trying = new URLSearchParams(location.search).has('try');
  const HOME = 'pausebreak.live/argue';

  let open = false;
  let checking = true;
  let unanswered = false;
  let filed = null; // the case on screen: what was typed, plus {no, key} when it was really sent

  function say(text, tone) {
    msg.textContent = text || '';
    msg.dataset.tone = tone || '';
    if (!text || !announcer) return;
    announcer.textContent = '';
    setTimeout(() => { announcer.textContent = text; }, 60);
  }

  async function call(path, data) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 10000);
    try {
      const r = await fetch(API + path, data
        ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data), signal: ctl.signal, credentials: 'omit' }
        : { signal: ctl.signal, credentials: 'omit' });
      return await r.json();
    } finally { clearTimeout(t); }
  }

  const SHORT = {
    argument: 'At least 8 characters for the argument',
    mine: 'At least 2 characters for your side',
    theirs: 'At least 10 characters for their side',
  };
  const ERR_ID = { argument: 'ar-argument-err', mine: 'ar-mine-err', theirs: 'ar-theirs-err' };
  const ERR = {
    closed: 'The docket just closed. Nothing was sent.',
    long: 'That one is too long. Trim it a little.',
    same: 'That\'s just your side again. What would they say?',
    private: 'No links, emails or phone numbers. Just the argument.',
    enough: 'That\'s five today. Save some for tomorrow.',
    full: 'The docket is full today. Come back tomorrow.',
  };
  // the same words the server looks for, so somebody hurting is never answered with a joke
  const HURTING = /\b(?:kill(?:ing)? my ?self|suicid\w*|(?:end|ending|take|taking) my (?:own )?life(?! savings)|(?:want|wanted|wanna) (?:to )?die(?! on\b)|(?:hurt|hurting|cut|cutting) my ?self|self[- ]?harm\w*)\b/i;
  function care() {
    say('That sounds heavier than a cartoon can carry, and you matter more than the show does. In the US you can call or text 988, any hour, for free. Anywhere else: findahelpline.com. We didn\'t keep what you wrote.');
    const at = msg.textContent;
    const [before, , between, , after] = at.split(/(988|findahelpline\.com)/);
    const link = (text, href) => { const a = document.createElement('a'); a.href = href; a.textContent = text; return a; };
    msg.replaceChildren(before, link('988', 'tel:988'), between, link('findahelpline.com', 'https://findahelpline.com'), after);
  }

  function clearWrong(field) {
    const el = field && form.elements[field];
    const err = field && document.getElementById(ERR_ID[field]);
    if (el) el.removeAttribute('aria-invalid');
    if (err) { err.hidden = true; err.textContent = ''; }
  }

  function wrong(field, text) {
    say('');
    const el = field && form.elements[field];
    const err = field && document.getElementById(ERR_ID[field]);
    if (err) { err.hidden = false; err.textContent = text; }
    if (el) { el.setAttribute('aria-invalid', 'true'); el.focus(); }
    if (announcer && text) {
      announcer.textContent = '';
      setTimeout(() => { announcer.textContent = text; }, 60);
    }
  }

  function paintGo() {
    if (checking) {
      go.disabled = true;
      go.textContent = 'Checking…';
      return;
    }
    go.disabled = false;
    if (unanswered) go.textContent = 'Try to file';
    else if (!open || trying) go.textContent = 'Make a practice slip';
    else go.textContent = 'File it';
  }

  const read = () => Object.fromEntries(['argument', 'mine', 'theirs', 'name'].map((k) => [k, form.elements[k].value.replace(/\s+/g, ' ').trim()]));

  // ---- Barb watches the third box ----
  function barb() {
    const n = form.elements.theirs.value.trim().length;
    $('[data-barb]').textContent = n === 0 ? 'That\'s the rule. You file when you\'ve been fair.'
      : n < 10 ? 'Go on.' : n < 40 ? 'That\'s a start. Would they sign it?' : 'Fair. I\'d hear that case.';
  }
  form.addEventListener('input', (ev) => {
    if (ev.target.name) clearWrong(ev.target.name);
    if (msg.dataset.tone === 'bad') say('');
    if (ev.target.name === 'theirs') barb();
  });
  // one line each: Enter goes on to the next box instead of adding a line
  form.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' || ev.target.tagName !== 'TEXTAREA') return;
    ev.preventDefault();
    const order = ['argument', 'mine', 'theirs', 'name'];
    form.elements[order[order.indexOf(ev.target.name) + 1]].focus();
  });

  // ---- filing ----
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (checking) return;
    const c = read();
    if (HURTING.test(Object.values(c).join('\n'))) { care(); return; }
    for (const field of ['argument', 'mine', 'theirs']) {
      if (c[field].length < form.elements[field].minLength) { wrong(field, SHORT[field]); return; }
    }
    if (!open || trying) { show({ ...c }); return; }
    go.disabled = true;
    say('Filing…');
    try {
      const r = await call('/api/docket', c);
      if (r.ok) show({ ...c, no: r.no, key: r.key });
      else if (r.error === 'hurting') care();
      else if (r.field && ERR_ID[r.field]) wrong(r.field, r.error === 'short' ? SHORT[r.field] : ERR[r.error] || 'Something went sideways on our end. Try again in a minute.');
      else say(ERR[r.error] || 'Something went sideways on our end. Try again in a minute.', 'bad');
    } catch (e) {
      say('The docket isn\'t answering right now. Your words are still here: try again in a minute.', 'bad');
    }
    paintGo();
  });

  function show(c) {
    filed = c;
    const real = !!c.no;
    say('');
    $('[data-no]').textContent = real ? `NO. ${String(c.no).padStart(4, '0')}` : 'NO. ----';
    const stamp = $('[data-stamp]');
    stamp.textContent = real ? 'FILED' : 'PRACTICE';
    $('[data-case]').textContent = c.argument;
    $('[data-mine]').textContent = c.mine;
    $('[data-theirs]').textContent = c.theirs;
    $('[data-by]').textContent = c.name ? `Filed by ${c.name}` : '';
    $('[data-after]').textContent = real
      ? `Case number ${c.no} is on the pile. If the panel takes it, you'll hear it on Steelman.`
      : 'Practice run: nothing was sent. The slip is yours to keep.';
    $('[data-back]').hidden = !real;
    form.hidden = true;
    done.hidden = false;
    stamp.classList.remove('stamp--in');
    void stamp.offsetWidth;
    stamp.classList.add('stamp--in');
    const head = $('[data-case]');
    head.tabIndex = -1;
    head.focus({ preventScroll: true });
    $('[data-slip]').scrollIntoView({ block: 'nearest' });
    if (announcer) announcer.textContent = `${real ? 'Filed.' : 'Practice run.'} ${$('[data-after]').textContent}`;
  }

  function again() {
    filed = null;
    form.reset();
    barb();
    for (const field of ['argument', 'mine', 'theirs']) clearWrong(field);
    done.hidden = true;
    form.hidden = false;
    $('[data-no]').textContent = 'NO. ----';
    form.elements.argument.focus();
  }

  $('[data-again]').addEventListener('click', () => { say(''); again(); });
  $('[data-back]').addEventListener('click', async (ev) => {
    const b = ev.currentTarget;
    b.disabled = true;
    try {
      const r = await call('/api/docket/back', { no: filed.no, key: filed.key });
      if (r.ok) { again(); say('Taken back. It\'s deleted on our side too.'); }
      else say('That one is already gone.', 'bad');
    } catch (e) { say('The docket isn\'t answering right now. Try again in a minute.', 'bad'); }
    b.disabled = false;
  });

  // ---- the slip as a picture, drawn right here ----
  function lines(g, text, width) {
    const out = [];
    let cur = '';
    for (let word of text.split(' ')) {
      while (g.measureText(word).width > width) { // one endless word: break it
        let n = word.length - 1;
        while (n > 1 && g.measureText(word.slice(0, n)).width > width) n--;
        if (cur) { out.push(cur); cur = ''; }
        out.push(word.slice(0, n));
        word = word.slice(n);
      }
      const next = cur ? `${cur} ${word}` : word;
      if (cur && g.measureText(next).width > width) { out.push(cur); cur = word; } else cur = next;
    }
    return cur ? [...out, cur] : out;
  }

  async function picture(c) {
    const FONT = { big: (s) => `400 ${s}px "Archivo Black", sans-serif`, text: (s) => `500 ${s}px Archivo, sans-serif`, mono: (s) => `600 ${s}px "IBM Plex Mono", monospace` };
    await Promise.all([FONT.big(60), FONT.text(40), FONT.mono(28)].map((f) => document.fonts.load(f, 'Aa'))).catch(() => {});
    const W = 1080, H = 1350, L = 116, R = W - 116, wide = R - L;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    g.fillStyle = '#060814'; g.fillRect(0, 0, W, H);
    const face = $('.ar-barb');
    if (face.complete && face.naturalWidth) g.drawImage(face, W / 2 - 165, 34, 330, 330 * face.naturalHeight / face.naturalWidth);
    g.fillStyle = '#f3ead6'; g.beginPath(); g.roundRect(60, 262, W - 120, H - 262 - 150, 14); g.fill();
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#1c1a16'; g.font = FONT.mono(30);
    g.fillText('STEELMAN CASE SLIP', L, 332);
    g.textAlign = 'right'; g.fillText(c.no ? `NO. ${String(c.no).padStart(4, '0')}` : '', R, 332); g.textAlign = 'left';
    g.fillRect(L, 354, wide, 4);

    // the argument as big as it fits, then both sides, all sized to the room there is
    const blocks = (k) => {
      const sizes = [62 * k, 36 * k];
      g.font = FONT.big(sizes[0]); const a = lines(g, c.argument, wide);
      g.font = FONT.text(sizes[1]); const m = lines(g, c.mine, wide); const t = lines(g, c.theirs, wide);
      const high = a.length * sizes[0] * 1.12 + (m.length + t.length) * sizes[1] * 1.34 + 200 * k;
      return { a, m, t, sizes, high };
    };
    let k = 1.15;
    let b = blocks(k);
    while (b.high > 640 && k > 0.45) { k -= 0.05; b = blocks(k); }
    let y = 392;
    const put = (rows, font, size, lead, color) => { g.font = font(size); g.fillStyle = color; for (const row of rows) { y += size * lead; g.fillText(row, L, y); } };
    put(b.a, FONT.big, b.sizes[0], 1.12, '#1c1a16');
    y += 34 * k; put(['MY SIDE'], FONT.mono, 25 * k, 1.5, '#5b5344'); put(b.m, FONT.text, b.sizes[1], 1.34, '#1c1a16');
    y += 28 * k; put(['THEIR BEST CASE, AND I SAID IT'], FONT.mono, 25 * k, 1.5, '#5b5344'); put(b.t, FONT.text, b.sizes[1], 1.34, '#1c1a16');
    if (c.name) { g.font = FONT.mono(28); g.fillStyle = '#5b5344'; g.fillText(`Filed by ${c.name}`, L, H - 190); }
    if (c.no) {
      g.save(); g.translate(R - 104, H - 214); g.rotate(-0.13); g.strokeStyle = g.fillStyle = '#b8321d'; g.lineWidth = 8; g.globalAlpha = 0.9;
      g.strokeRect(-118, -46, 236, 84); g.font = FONT.big(56); g.textAlign = 'center'; g.fillText('FILED', 0, 16); g.restore();
    }
    g.textAlign = 'center';
    g.fillStyle = '#ece6d6'; g.font = FONT.big(34); g.fillText('ARGUE THE OTHER SIDE FIRST', W / 2, H - 84);
    g.fillStyle = '#ffd166'; g.font = FONT.mono(32); g.fillText(HOME, W / 2, H - 36);
    return new Promise((ok) => { cv.toBlob(ok, 'image/png'); });
  }

  $('[data-save]').addEventListener('click', async () => {
    const blob = await picture(filed);
    const name = filed.no ? `steelman-case-${filed.no}.png` : 'steelman-case.png';
    const file = new File([blob], name, { type: 'image/png' });
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    say('Saved. Show the other side.');
  });

  // ---- open or shut ----
  function state(text, note) {
    $('[data-docket-state]').textContent = `THE DOCKET: ${text}`;
    $('[data-shut]').textContent = note ? `${note} Nothing you type leaves this page, and you can keep the slip.` : '';
    $('[data-shut]').hidden = !note;
  }
  const wait = $('[data-form-wait]');
  if (wait) wait.hidden = true;
  form.hidden = false;
  form.removeAttribute('data-wait');
  paintGo();
  (async () => {
    const soon = () => state('OPENS SOON', 'The docket isn\'t open yet. Try it out anyway.');
    try {
      if (trying) { state('PRACTICE', 'This is a practice run.'); return; }
      if (!API) { soon(); return; }
      open = (await call('/api/docket')).open === true;
      if (open) state('OPEN'); else soon();
    } catch (e) {
      open = true; // can't tell, so let them write; filing says so if it still isn't answering
      unanswered = true;
      state('NOT ANSWERING');
      const shut = $('[data-shut]');
      shut.textContent = 'No answer yet. Look for a case number after you send.';
      shut.hidden = false;
    } finally {
      checking = false;
      paintGo();
    }
  })();
})();
