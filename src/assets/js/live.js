/* Pause Break master control (the /live/ page): is PauseBreakTV on air right now?

   While the page is open and visible, it asks decapi.me (a small public Twitch helper) for
   the channel's uptime once a minute: one short text answer, no cookies. Nothing from
   Twitch itself loads until a visitor presses "Tune in". On narrow screens that button
   simply opens Twitch, because Twitch's embedded player needs at least 400 px of width. */
(() => {
  'use strict';

  const body = document.body;
  const dataEl = document.getElementById('pb-live');
  if (body.dataset.page !== 'live' || !dataEl) return;
  let LIVE;
  try { LIVE = JSON.parse(dataEl.textContent); } catch (e) { return; }

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const CH = encodeURIComponent(LIVE.channel);
  const API = 'https://decapi.me/twitch/';
  const EVERY = 60000;       // one uptime check a minute
  const MAX_WAIT = 600000;   // after failures, back off to at most ten minutes
  const MIN_PLAYER = 400;    // Twitch's smallest allowed embed width
  const BASE_TITLE = document.title;
  const pad = (n) => String(n).padStart(2, '0');

  const screen = $('#pgm');
  const stamp = $('[data-stamp]');
  const onCard = $('[data-slate="on"]');
  const powerBtn = $('[data-power]');
  const statusEl = $('[data-pgm-status]');
  const quietEl = $('[data-pgm-quiet]');
  const labelEl = $('[data-pgm-label]');
  const stripEl = $('[data-live-text]');
  const titleEl = $('[data-live-title]');
  const gameEl = $('[data-live-game]');
  const countEl = $('[data-next-count]');
  const announceEl = document.getElementById('announce');

  const whenEl = $('[data-next-when]');

  /* The Twitch nights on this week's board (data/stream.json), in Eastern. The next one that is
     not over yet fills the monitor, the countdown and the rundown. When none is left, LIVE.next
     says so and nothing names a day. */
  const TZ = LIVE.tz || 'America/New_York';
  const zf = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', weekday: 'short',
  });
  function zoned(ms) {
    const p = {};
    for (const part of zf.formatToParts(new Date(ms))) p[part.type] = part.value;
    return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute };
  }
  function utcFor(y, mo, d, h, mi) {  // wall clock in TZ -> epoch ms (two passes settle DST)
    let t = Date.UTC(y, mo - 1, d, h, mi);
    for (let i = 0; i < 2; i += 1) {
      const z = zoned(t);
      t -= Date.UTC(z.y, z.mo - 1, z.d, z.h, z.mi) - Date.UTC(y, mo - 1, d, h, mi);
    }
    return t;
  }
  function addDays(date, n) {
    const [y, mo, d] = date.split('-').map(Number);
    const t = Date.UTC(y, mo - 1, d + n);
    const dt = new Date(t);
    return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
  }
  function nextBoard(now) {
    let best = null;
    for (const item of LIVE.board || []) {
      const [h, mi] = item.time.split(':').map(Number);
      for (let date = item.from; date <= item.to; date = addDays(date, 1)) {
        const [y, mo, d] = date.split('-').map(Number);
        const at = utcFor(y, mo, d, h, mi);
        const end = at + item.minutes * 60000;
        if (end > now && (!best || at < best.at)) best = { at, end, item, date };
      }
    }
    return best;
  }
  function nearListedShow(now) {
    for (const item of LIVE.board || []) {
      const [h, mi] = item.time.split(':').map(Number);
      for (let date = item.from; date <= item.to; date = addDays(date, 1)) {
        const [y, mo, d] = date.split('-').map(Number);
        const at = utcFor(y, mo, d, h, mi);
        const end = at + item.minutes * 60000;
        if (now >= at - 3600000 && now < end) return true;
      }
    }
    return false;
  }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const WDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function whenText(night) {
    const [h, mi] = night.item.time.split(':').map(Number);
    const [y, mo, d] = night.date.split('-').map(Number);
    const wd = WDAY[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()];
    return `${wd}, ${MONTHS[mo - 1]} ${d} · ${h % 12 || 12}${mi ? `:${pad(mi)}` : ''} ${h >= 12 ? 'PM' : 'AM'} ET`;
  }

  const lengthText = (min) => (min < 120 ? `${min} MIN` : `${Math.round(min / 60)} HOURS`);  // build.py writes it the same way

  let up = null;      // the next Twitch night: { at, end, item, date }
  let upTitle = '';
  function useBoard() {
    up = nextBoard(Date.now());
    const card = up ? up.item : LIVE.next;
    const when = up ? whenText(up) : 'Date coming soon';
    upTitle = card.title;
    for (const el of $$('[data-next-title]')) setText(el, card.title);
    setText($('[data-next-line]'), card.line);
    setText(whenEl, when);
    setText($('[data-next-about]'), up ? `ABOUT ${lengthText(up.item.minutes)} · ${when}` : when);
    let filed = false;
    for (const list of $$('[data-rundown]')) {
      list.hidden = !up || list.dataset.rundown !== String(up.item.i);
      filed = filed || !list.hidden;
    }
    const none = $('[data-rundown-none]');
    if (none) none.hidden = filed;
    const rundownLink = $('[data-rundown-link]');
    if (rundownLink) rundownLink.hidden = !filed;
  }

  const GRACE = 10 * 60000; // a show can start a little late, and the signal check runs a little behind
  let state = 'checking';
  let fails = 0;
  let timer = 0;
  let lastCheck = 0;
  let since = 0;      // when the current broadcast started, from the uptime answer
  let infoAt = 0;     // when title and category were last fetched
  let player = null;

  const COPY = {
    checking: { strip: 'PAUSEBREAKTV: CHECKING THE SIGNAL', stamp: 'CHECKING SIGNAL', label: 'PROGRAM · CHECKING' },
    off: { strip: 'PAUSEBREAKTV: OFF AIR', stamp: 'OFF AIR', label: 'PROGRAM · OFF AIR' },
    on: { strip: 'PAUSEBREAKTV: ON AIR', stamp: '', label: 'PROGRAM · LIVE' },
    unknown: { strip: 'PAUSEBREAKTV: SIGNAL CHECK DOWN', stamp: 'NO SIGNAL CHECK', label: 'PROGRAM · UNKNOWN' },
  };

  function setText(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }

  function say(text) {
    if (!announceEl || !text) return;
    announceEl.textContent = '';
    setTimeout(() => { announceEl.textContent = text; }, 60);
  }

  function clock(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  }

  function countdown(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const d = Math.floor(s / 86400);
    const rest = `${pad(Math.floor(s / 3600) % 24)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
    return d > 0 ? `T-MINUS ${d}D ${rest}` : `T-MINUS ${rest}`;
  }

  async function ask(what) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    try {
      const res = await fetch(`${API}${what}/${CH}`, { signal: ctl.signal, credentials: 'omit', cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.text()).trim();
    } finally {
      clearTimeout(t);
    }
  }

  const UNIT = { day: 86400000, hour: 3600000, minute: 60000, second: 1000 };
  function uptimeMs(text) {
    let ms = 0;
    let hit = false;
    const re = /(\d+)\s+(day|hour|minute|second)s?\b/gi;
    let m;
    while ((m = re.exec(text))) {
      hit = true;
      ms += Number(m[1]) * UNIT[m[2].toLowerCase()];
    }
    return hit ? ms : -1;
  }

  async function fetchInfo() {
    infoAt = Date.now();
    try {
      const [title, game] = await Promise.all([ask('title'), ask('game')]);
      if (title && !/^(error|no user|user not found)/i.test(title)) setText(titleEl, title);
      setText(gameEl, game && !/^(error|no user|user not found)/i.test(game) ? game.toUpperCase() : '');
    } catch (e) {
      /* the card still says we're live; the title can wait for the next check */
    }
  }

  function render() {
    const now = Date.now();
    if (up && now >= up.end) useBoard(); // that night is over: move on to the next one
    const copy = COPY[state];
    setText(stripEl, copy.strip);
    setText(stamp, copy.stamp);
    setText(labelEl, player ? 'PROGRAM · LIVE · PLAYER ON' : copy.label);
    if (state === 'on') setText(statusEl, `ON AIR · LIVE FOR ${clock(now - since)}`);
    else if (state === 'off') setText(statusEl, `OFF AIR · NEXT: ${upTitle.toUpperCase()}`);
    else if (state === 'unknown') setText(statusEl, 'The signal check is down. Twitch always knows.');
    else setText(statusEl, 'Checking the signal…');

    if (quietEl) {
      const showQuiet = state === 'off' && !nearListedShow(now);
      quietEl.classList.toggle('is-on', showQuiet);
      quietEl.setAttribute('aria-hidden', showQuiet ? 'false' : 'true');
    }

    const follow = $('[data-follow]');
    const tuneLabel = $('[data-tune-label]');
    const narrow = screen.clientWidth < MIN_PLAYER;
    if (follow) {
      follow.hidden = state === 'on' && narrow;
      setText(follow, state === 'unknown' ? 'Check Twitch' : 'Open Twitch');
    }
    if (tuneLabel) setText(tuneLabel, state === 'on' && narrow ? 'Watch on Twitch' : 'Tune in');

    if (countEl) {
      let text = '';
      if (up) {
        if (now < up.at) text = countdown(up.at - now);
        else if (state === 'on') text = 'ON AIR NOW';
        else if (state === 'off') text = now - up.at < GRACE ? 'ANY MINUTE NOW' : 'OFF AIR';
        else if (state === 'unknown') text = 'SIGNAL UNKNOWN';
        else text = 'CHECKING';
      }
      countEl.hidden = !text;
      setText(countEl, text);
    }
  }

  function setState(nextState) {
    const was = state;
    state = nextState;
    body.dataset.live = nextState;
    const live = nextState === 'on';
    if (!live && player) powerOff(false);
    onCard.hidden = !live || !!player;
    document.title = live ? `● LIVE · ${BASE_TITLE}` : BASE_TITLE;
    if (was !== nextState && was !== 'checking') {
      if (live) say(`${LIVE.display} just went live.`);
      else if (nextState === 'off') say(`${LIVE.display} is off air.`);
    }
    render();
  }

  async function check() {
    clearTimeout(timer);
    lastCheck = Date.now();
    let wait = EVERY;
    try {
      const text = await ask('uptime');
      if (/\bis offline\b/i.test(text)) {
        since = 0;
        setState('off');
      } else {
        const ms = uptimeMs(text);
        if (ms < 0) throw new Error('unexpected answer');
        since = Date.now() - ms;
        if (state !== 'on' || Date.now() - infoAt > 300000) fetchInfo();
        setState('on');
      }
      fails = 0;
    } catch (e) {
      fails += 1;
      if (state === 'checking' || fails >= 2) setState('unknown');
      wait = Math.min(EVERY * 2 ** fails, MAX_WAIT);
    }
    if (!document.hidden) timer = setTimeout(check, wait);
  }

  function tuneIn() {
    if (player) return;
    const f = document.createElement('iframe');
    f.src = `https://player.twitch.tv/?channel=${CH}&parent=${encodeURIComponent(location.hostname)}&autoplay=true&muted=false`;
    f.title = `${LIVE.display}, live on Twitch`;
    f.allow = 'autoplay; fullscreen; picture-in-picture';
    f.allowFullscreen = true;
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    screen.appendChild(f);
    player = f;
    onCard.hidden = true;
    if (powerBtn) {
      powerBtn.hidden = false;
      powerBtn.focus({ preventScroll: true });
    }
    render();
    say('The Twitch player is on.');
  }

  function powerOff(announce = true) {
    if (!player) return;
    player.remove();
    player = null;
    if (powerBtn) powerBtn.hidden = true;
    onCard.hidden = state !== 'on';
    render();
    if (announce) {
      const tune = $('[data-tune]');
      if (tune && !onCard.hidden) tune.focus({ preventScroll: true });
      say('The Twitch player is off.');
    }
  }

  for (const el of $$('[data-tune]')) {
    el.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (state !== 'on' || screen.clientWidth < MIN_PLAYER) return; // let the link open Twitch
      e.preventDefault();
      tuneIn();
    });
  }
  if (powerBtn) powerBtn.addEventListener('click', () => powerOff(true));

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(timer);
    else if (Date.now() - lastCheck > 15000) check();
    else timer = setTimeout(check, EVERY);
  });
  window.addEventListener('resize', render);

  body.dataset.live = 'checking';
  useBoard();
  render();
  setInterval(render, 1000);
  check();
})();
