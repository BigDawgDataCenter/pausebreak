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
  const labelEl = $('[data-pgm-label]');
  const stripEl = $('[data-live-text]');
  const titleEl = $('[data-live-title]');
  const gameEl = $('[data-live-game]');
  const countEl = $('[data-next-count]');
  const announceEl = document.getElementById('announce');

  const next = LIVE.next || {};
  let startAt = next.start ? Date.parse(next.start) : NaN;
  let span = (Number(next.minutes) || 90) * 60000;
  const whenEl = $('[data-next-when]');

  /* The weekly slots from data/lineup.json, in the line-up's own time zone (Eastern). A slot counts from
     its show's first premiere date ("from"); before that it is "coming soon" and has no countdown. */
  const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const TZ = LIVE.tz || 'America/New_York';
  const zf = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', weekday: 'short',
  });
  function zoned(ms) {
    const p = {};
    for (const part of zf.formatToParts(new Date(ms))) p[part.type] = part.value;
    return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, wd: DAYS.indexOf(p.weekday.slice(0, 3).toLowerCase()) };
  }
  function utcFor(y, mo, d, h, mi) {  // wall clock in TZ -> epoch ms (two passes settle DST)
    let t = Date.UTC(y, mo - 1, d, h, mi);
    for (let i = 0; i < 2; i += 1) {
      const z = zoned(t);
      t -= Date.UTC(z.y, z.mo - 1, z.d, z.h, z.mi) - Date.UTC(y, mo - 1, d, h, mi);
    }
    return t;
  }
  function nextSlot(now) {
    let best = null;
    for (const sl of LIVE.slots || []) {
      if (!sl.from) continue;
      const [h, mi] = String(sl.time).split(':').map(Number);
      for (let k = -1; k <= 7; k += 1) {
        const z = zoned(now + k * 86400000);
        if (z.wd !== DAYS.indexOf(sl.day)) continue;
        const date = `${z.y}-${pad(z.mo)}-${pad(z.d)}`;
        if (date < sl.from) continue;
        const at = utcFor(z.y, z.mo, z.d, h, mi);
        const end = at + sl.minutes * 60000;
        if (end > now && (!best || at < best.at)) best = { at, end, sl, z };
      }
    }
    return best;
  }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function useSlot() {
    if (!Number.isNaN(Date.parse(next.start || ''))) return; // a one-off date in stream.json wins
    const ns = nextSlot(Date.now());
    if (!ns) return;
    startAt = ns.at;
    span = ns.end - ns.at;
    const [h, mi] = String(ns.sl.time).split(':').map(Number);
    const hour = `${h % 12 || 12}${mi ? `:${pad(mi)}` : ''} ${h >= 12 ? 'PM' : 'AM'}`;
    const day = DAYS[ns.z.wd];
    setText(whenEl, `${ns.sl.name} · ${day[0].toUpperCase()}${day.slice(1)}, ${MONTHS[ns.z.mo - 1]} ${ns.z.d} · ${hour} ET`);
  }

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
    const copy = COPY[state];
    setText(stripEl, copy.strip);
    setText(stamp, copy.stamp);
    setText(labelEl, player ? 'PROGRAM · LIVE · PLAYER ON' : copy.label);
    if (state === 'on') setText(statusEl, `ON AIR · LIVE FOR ${clock(now - since)}`);
    else if (state === 'off') setText(statusEl, `OFF AIR · NEXT: ${String(next.title || 'the next broadcast').toUpperCase()}`);
    else if (state === 'unknown') setText(statusEl, 'The signal check is down. Twitch always knows.');
    else setText(statusEl, 'Checking the signal…');

    if (countEl) {
      let text = '';
      if (!Number.isNaN(startAt)) {
        if (now < startAt) text = countdown(startAt - now);
        else if (now < startAt + span) text = state === 'on' ? 'ON AIR NOW' : 'ANY MINUTE NOW';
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

  body.dataset.live = 'checking';
  useSlot();
  setInterval(useSlot, 60000);
  render();
  setInterval(render, 1000);
  check();
})();
