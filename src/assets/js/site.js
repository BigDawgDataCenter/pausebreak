/* Pause Break: the page script.
   By day the site is the BigDaddy Data Center status page. At 6 PM Eastern somebody presses
   Pause/Break, the data center pauses and the backup feed (the cartoons) runs until 6 AM.
   No cookies, no storage. After the page draws the episode list it already has, it may ask
   our points server for anything newer. YouTube loads only when you press play. */
(() => {
  'use strict';

  const root = document.documentElement;
  const body = document.body;
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  let DATA;
  try { DATA = JSON.parse($('#pb-data').textContent); } catch (err) { return; }

  const AIR = DATA.air;
  const V = DATA.v;
  const BASE = DATA.base || '';
  const PAGE = body.dataset.page || 'plain';
  const FIXED = body.hasAttribute('data-fixed-mode');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* ---------- small DOM helpers ---------- */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  function setText(sel, text) {
    const el = typeof sel === 'string' ? $(sel) : sel;
    if (el && el.textContent !== text) el.textContent = text;
  }

  /* ---------- Eastern time, without any library ---------- */
  const DAY = 86400000;
  const WD = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const WD_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const etFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: AIR.tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric'
  });

  function et(ms) {
    const p = {};
    for (const part of etFmt.formatToParts(new Date(ms))) p[part.type] = part.value;
    return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second };
  }
  const dayNum = (y, mo, d) => Math.round(Date.UTC(y, mo - 1, d) / DAY);
  const dowOf = (n) => (((n + 4) % 7) + 7) % 7; // day 0 (1 Jan 1970) was a Thursday
  function dayParts(n) {
    const dt = new Date(n * DAY);
    return { y: dt.getUTCFullYear(), mo: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
  }
  function offsetAt(ms) {
    const e = et(ms);
    return Date.UTC(e.y, e.mo - 1, e.d, e.h, e.mi, e.s) - Math.floor(ms / 1000) * 1000;
  }
  /* the instant that is h:mi Eastern on day n */
  function etAt(n, hour, minute = 0) {
    const p = dayParts(n);
    const guess = Date.UTC(p.y, p.mo - 1, p.d, hour, minute);
    return guess - offsetAt(guess - offsetAt(guess));
  }
  function todayNum(ms) { const e = et(ms); return dayNum(e.y, e.mo, e.d); }
  /* 6 PM to 6 AM belongs to the evening's date; daytime belongs to the night ahead */
  function nightOf(ms) {
    const e = et(ms);
    const n = dayNum(e.y, e.mo, e.d);
    return e.h < AIR.nightEnds ? n - 1 : n;
  }
  function clockMode(ms) {
    const hr = et(ms).h;
    return hr >= AIR.hour || hr < AIR.nightEnds ? 'night' : 'day';
  }
  const pad = (x, w = 2) => String(x).padStart(w, '0');
  const hourText = (hr) => `${hr % 12 || 12} ${hr >= 12 ? 'PM' : 'AM'}`;
  const AIR_AT = `${hourText(AIR.hour)} ET`;
  const AIR_AT_LONG = `${AIR.hour % 12 || 12}:00 ${AIR.hour >= 12 ? 'PM' : 'AM'} ET`;
  const ENDS_AT = `${hourText(AIR.nightEnds)} ET`;
  function clockText(ms) {
    const e = et(ms);
    return `${e.h % 12 || 12}:${pad(e.mi)}:${pad(e.s)} ${e.h >= 12 ? 'PM' : 'AM'} ET`;
  }
  function hms(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  }
  function dateText(n) {
    const p = dayParts(n);
    const wd = WD[dowOf(n)];
    return `${wd.charAt(0)}${wd.slice(1).toLowerCase()} ${MON[p.mo - 1]} ${p.d}`;
  }
  function airedText(ms) {
    const e = et(ms);
    return `${MON[e.mo - 1]} ${e.d}, ${e.y}`;
  }
  function ymdOf(n) {
    const p = dayParts(n);
    return `${p.y}-${pad(p.mo)}-${pad(p.d)}`;
  }

  /* ---------- shows and episodes ---------- */
  const SHOWS = DATA.shows.slice().sort((a, b) => a.ch - b.ch);
  const SHOW = Object.fromEntries(SHOWS.map((s) => [s.key, s]));
  let EPS = DATA.episodes
    .filter((ep) => SHOW[ep.show])
    .map((ep) => Object.assign({}, ep, { t: Date.parse(ep.published) }))
    .filter((ep) => !Number.isNaN(ep.t))
    .sort((a, b) => b.t - a.t);
  const BY_ID = {};
  const LATEST = {};
  function indexEpisodes() {
    for (const key of Object.keys(BY_ID)) delete BY_ID[key];
    for (const key of Object.keys(LATEST)) delete LATEST[key];
    EPS.sort((a, b) => b.t - a.t);
    for (const ep of EPS) {
      ep.night = nightOf(ep.t);
      BY_ID[ep.id] = ep;
      if (!LATEST[ep.show]) LATEST[ep.show] = ep;
    }
  }
  indexEpisodes();
  const ID_RE = /^[A-Za-z0-9_-]{11}$/;
  function mergeNewer(list) {
    const incoming = [];
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue;
      const id = String(raw.id || '');
      const show = String(raw.show || '');
      if (!ID_RE.test(id) || !SHOW[show] || BY_ID[id]) continue;
      const published = String(raw.published || '');
      const t = Date.parse(published);
      const title = String(raw.title || '').replace(/\s+/g, ' ').trim().slice(0, 140);
      if (!title || Number.isNaN(t)) continue;
      incoming.push({ id, show, title, published, t, ep: Number(raw.ep) });
    }
    if (!incoming.length) return false;
    incoming.sort((a, b) => a.t - b.t);
    for (const ep of incoming) {
      // The server counts only what YouTube's feed still shows, so its number can be one we already have.
      const used = EPS.filter((e) => e.show === ep.show).map((e) => e.ep || 0);
      if (!Number.isInteger(ep.ep) || ep.ep < 1 || used.includes(ep.ep)) ep.ep = Math.max(0, ...used) + 1;
      EPS.push(ep);
      BY_ID[ep.id] = ep;
    }
    indexEpisodes();
    return true;
  }
  function refreshDrawn() {
    for (const card of $$('.inc[data-show]')) {
      const ep = LATEST[card.dataset.show];
      if (!ep) continue;
      const play = $('.inc__play', card);
      if (play) {
        play.href = watchUrl(ep);
        play.dataset.play = ep.id;
        play.setAttribute('aria-label', `${SHOW[ep.show].name}. Play episode ${ep.ep}: ${ep.title}`);
      }
      const latest = $('.inc__latest', card);
      if (latest) latest.replaceChildren(`▶ Play Ep ${ep.ep} · `, h('b', { text: ep.title }));
      const code = $('.inc__code', card);
      if (code) setText(code, `${incCode(ep)} · RECURRING`);
    }
    for (const row of $$('.showrow')) {
      const key = (row.id || '').replace(/^show-/, '');
      const ep = LATEST[key];
      if (!ep) continue;
      const [, latest, code, count] = $$('.showrow__meta > span', row); // HOST, LATEST, code and day, count
      if (count) { // a show without an episode has fewer lines
        latest.replaceChildren('LATEST: ', h('b', { text: ep.title }));
        setText(code, `${incCode(ep)} · ${airedText(ep.t).split(',')[0]}`);
        const n = EPS.filter((e) => e.show === key).length;
        setText(count, `${n} episode${n === 1 ? '' : 's'} on file · RECURRING`);
      }
      const play = $('.play-btn', row);
      if (play) {
        play.href = watchUrl(ep);
        play.dataset.play = ep.id;
        play.setAttribute('aria-label', `Play the latest ${SHOW[key].name}: ${ep.title}`);
      }
    }
    const framePlay = $('.frame__play');
    if (framePlay && EPS[0]) {
      const ep = EPS[0];
      framePlay.href = watchUrl(ep);
      framePlay.dataset.play = ep.id;
      framePlay.setAttribute('aria-label', `Play the newest episode: ${ep.title}, ${SHOW[ep.show].name} episode ${ep.ep}`);
      const pic = $('.frame img');
      const same = $(`#show-${ep.show} .showrow__pic img`);
      if (pic && same && !pic.getAttribute('src').includes(`show-${ep.show}-`)) {
        const file = /show-[a-z0-9_]+-(\d+)\.webp/g;
        for (const name of ['srcset', 'src']) pic.setAttribute(name, pic.getAttribute(name).replace(file, `show-${ep.show}-$1.webp`));
        pic.alt = same.alt;
        setText($('.frame__osd'), chText(SHOW[ep.show]));
      }
      setText($('.tvline__ch'), `${chText(SHOW[ep.show])} · ${airedText(ep.t).split(',')[0].toUpperCase()}`);
      const now = $('.tvline__now');
      if (now) now.replaceChildren('NEWEST: ', h('em', { text: SHOW[ep.show].name }), ` · EP ${ep.ep}`);
    }
    const archive = $('#archive tbody');
    if (archive) {
      const have = new Set($$('.play-btn', archive).map((a) => a.dataset.play));
      const extra = [];
      for (const ep of EPS) {
        if (!SHOW[ep.show] || have.has(ep.id) || !$$('.showrow').some((row) => row.id === `show-${ep.show}`)) continue;
        extra.push(ep);
      }
      for (const ep of extra.reverse()) {
        archive.prepend(h('tr', {},
          h('td', { class: 'archive__code', text: incCode(ep) }),
          h('td', { class: 'archive__title' }, h('a', { class: 'archive__link', href: watchUrl(ep), 'data-play': ep.id, text: ep.title })),
          h('td', { class: 'archive__show', text: SHOW[ep.show].name }),
          h('td', { class: 'archive__date' }, h('time', { datetime: ep.published, text: airedText(ep.t) })),
          h('td', {}, h('a', { class: 'play-btn', href: watchUrl(ep), 'data-play': ep.id, 'aria-label': `Play ${ep.title}, ${SHOW[ep.show].name} episode ${ep.ep}`, text: 'Play' }))));
      }
      $$('#archive tbody tr').forEach((tr, i) => tr.classList.toggle('is-extra', i >= 12));
      const more = $('#archive-more');
      if (more) {
        const n = $$('#archive tbody tr').length;
        more.dataset.more = `Show all ${n} episodes`;
        if (more.getAttribute('aria-expanded') !== 'true') more.textContent = more.dataset.more;
        more.hidden = n <= 12;
      }
    }
    const vtr = $('.mon__vtr');
    if (vtr && EPS[0]) {
      const ep = EPS[0];
      vtr.href = watchUrl(ep);
      vtr.dataset.play = 'latest';
      vtr.setAttribute('aria-label', `Play the newest Pause Break episode: ${ep.title}, ${SHOW[ep.show].name}`);
      setText($('.mon__ep', vtr), `${SHOW[ep.show].name} · EP ${ep.ep}`);
      setText($('.mon__title', vtr), `▶ Play ${ep.title}`);
    }
    for (const el of $$('[data-play="latest"]')) {
      if (el.tagName === 'A' && EPS[0]) el.href = watchUrl(EPS[0]);
    }
  }
  let askedAt = 0;
  const ASK_EVERY = 10 * 60000; // an open tab asks again, so it gets the 6 PM drop too
  async function loadNewer() {
    askedAt = Date.now();
    const api = String(DATA.control || '').replace(/\/$/, '');
    if (!api) return;
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 4000);
      const r = await fetch(`${api}/api/episodes`, { signal: ctl.signal, credentials: 'omit' });
      clearTimeout(timer);
      if (!r.ok) return;
      const body = await r.json();
      if (!body || !Array.isArray(body.episodes)) return;
      if (mergeNewer(body.episodes)) {
        refreshDrawn();
        render(Date.now());
      }
    } catch (err) { /* the list already on the page stays */ }
  }
  const byChannel = (a, b) => SHOW[a.show].ch - SHOW[b.show].ch;
  const chText = (s) => `CH ${pad(s.ch)}`;
  const incCode = (ep) => `INC-${SHOW[ep.show].code}-${pad(ep.ep || 0, 3)}`;
  const watchUrl = (ep) => `https://www.youtube.com/watch?v=${encodeURIComponent(ep.id)}`;
  const listUrl = (id) => `https://www.youtube.com/playlist?list=${encodeURIComponent(id)}`;
  const names = (list) => list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;

  /* ---------- this week's board (data/stream.json), all Eastern ---------- */
  const BOARD = DATA.board || [];
  const DATED = BOARD.filter((item) => item.from);
  const onTwitch = (item) => item.where === 'Twitch';

  /* what the board has for night n, earliest first */
  function boardOn(n) {
    const date = ymdOf(n);
    return DATED.filter((item) => date >= item.from && date <= item.to)
      .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  }
  function nextBoardNight(after) {
    for (let n = after + 1; n <= after + 21; n += 1) {
      const items = boardOn(n);
      if (items.length) return { n, items };
    }
    return null;
  }
  function boardHour(item) {
    const [hr, mi] = item.time.split(':').map(Number);
    return `${hr % 12 || 12}${mi ? `:${pad(mi)}` : ''} ${hr >= 12 ? 'PM' : 'AM'}`;
  }
  /* a YouTube row is out once every show it names has an episode that night */
  const isOut = (item, n) => item.shows.length > 0
    && item.shows.every((key) => EPS.some((ep) => ep.show === key && ep.night === n));
  /* where a row stands: ahead, tonight, on, out, again (a run that is back tomorrow) or done */
  function boardState(item, now) {
    if (!item.from) return 'ahead';
    const n = nightOf(now);
    const date = ymdOf(n);
    if (date < item.from) return 'ahead';
    if (date > item.to) return 'done';
    if (!onTwitch(item)) return isOut(item, n) ? 'out' : 'tonight';
    const [hr, mi] = item.time.split(':').map(Number);
    const start = etAt(n, hr, mi);
    if (now < start) return 'tonight';
    if (now < start + item.minutes * 60000) return 'on';
    return date < item.to ? 'again' : 'done';
  }
  function whenText(n, now, item) {
    const today = todayNum(now);
    const day = n === today ? 'TONIGHT' : n === today + 1 ? 'TOMORROW' : WD[dowOf(n)];
    return `${day} ${boardHour(item)} ET`;
  }

  /* tonight on the backup feed: what came out (or reruns), what is still coming, and the next night */
  function tonight(now) {
    const n = nightOf(now);
    const due = boardOn(n).filter((item) => ['tonight', 'on'].includes(boardState(item, now)));
    const aired = EPS.filter((ep) => ep.night === n).sort(byChannel);
    const fresh = aired.length > 0;
    const reruns = Math.max(1, (AIR.perNight || 2) - Math.max(0, due.length - 1));
    const rows = (fresh ? aired : EPS.slice(0, reruns))
      .map((ep) => ({ kind: fresh ? 'new' : 'rerun', show: SHOW[ep.show], ep }));
    return { n, fresh, rows, due, next: nextBoardNight(n) };
  }

  /* ---------- mode: day (status page) or night (backup feed) ---------- */
  let mode = root.dataset.mode === 'day' ? 'day' : 'night';
  let busy = false;
  let lastClock = clockMode(Date.now());
  let lastMinute = -1;
  // Counted while the page is open, nothing stored.
  const KEY_LINES = {
    1: "So that's what it does.",
    2: "And that's how you put it back.",
    3: "I'll get a pencil.",
    5: "I like the fifth one. It goes across the other four.",
    10: "Ten. I'm just counting the slashes now.",
    50: "You can rest your hand. I'll rest mine.",
    51: "I'll turn the paper over.",
    100: "A hundred. I put us both down for the shift.",
  };
  const FOUR_LINE = "It's four. The chair without the squeak is yours.";
  let keyPresses = 0;
  const themeMeta = $('meta[name="theme-color"]');
  const isForced = (now) => mode !== clockMode(now);

  function applyMode(m) {
    mode = m;
    root.dataset.mode = m;
    if (themeMeta) themeMeta.setAttribute('content', m === 'day' ? '#e8dfcb' : '#060814');
    const scheme = $('meta[name="color-scheme"]');
    if (scheme) scheme.setAttribute('content', m === 'day' ? 'only light' : 'dark');
  }

  /* services on the status page: [state, text] by situation */
  const SVC = {
    main: { day: ['ok', 'WORKING'], hand: ['ok', 'WORKING, BARELY'], pause: ['paused', 'PAUSED'] },
    feed: { day: ['idle', 'STANDING BY'], hand: ['ok', 'STILL ON AIR'], pause: ['ok', 'ON AIR'] },
    snacks: { day: ['warn', 'DEGRADED'], hand: ['warn', 'DEGRADED'], pause: ['warn', 'DEGRADED'] },
    lights: { day: ['warn', 'INTERMITTENT'], hand: ['warn', 'INTERMITTENT'], pause: ['idle', 'OFF'] },
    key: { day: ['idle', 'UNTOUCHED'], hand: ['warn', 'PRESSED TWICE'], pause: ['paused', 'PRESSED'] }
  };
  function setSvc(el, which, animate) {
    const row = SVC[el.dataset.svc];
    if (!row) return;
    const [state, text] = row[which];
    if (el.dataset.state === state && el.textContent === text) return;
    el.dataset.state = state;
    el.textContent = text;
    if (animate && !reduceMotion.matches) {
      el.classList.remove('is-flip');
      void el.offsetWidth;
      el.classList.add('is-flip');
    }
  }

  /* ---------- rendering ---------- */
  function guideRow(r, i) {
    const isNew = r.kind === 'new';
    return h('a', { class: 'guide__row', href: watchUrl(r.ep), 'data-play': r.ep.id },
      h('span', { class: 'guide__label', text: i === 0 ? 'NOW' : i === 1 ? 'NEXT' : 'LATER' }),
      h('span', { class: 'guide__show', text: r.show.name }),
      h('span', { class: `guide__tag${isNew ? ' is-new' : ''}`, text: isNew ? 'NEW TONIGHT' : 'RERUN' }),
      h('span', { class: 'guide__ep' }, `EP ${r.ep.ep} · ${r.ep.title}`, h('i', { class: 'guide__play', 'aria-hidden': 'true' })));
  }
  /* something the board still has for tonight: it opens where it airs */
  function dueRow(item, on) {
    return h('a', { class: 'guide__row', href: item.url },
      h('span', { class: 'guide__label', text: on ? 'NOW' : boardHour(item) }),
      h('span', { class: 'guide__show', text: item.title }),
      h('span', { class: `guide__tag${on ? ' is-new' : ''}`, text: on ? 'ON TWITCH NOW ↗' : `ON ${item.where.toUpperCase()} ↗` }),
      item.note ? h('span', { class: 'guide__ep', text: item.note }) : null);
  }
  /* what is on Twitch right now, if anything */
  const onNow = (now) => boardOn(nightOf(now)).find((item) => boardState(item, now) === 'on') || null;
  /* the red button, the menu's Watch and the cart TV open the show that is on, or else a cartoon */
  function renderWatch(now) {
    const live = onNow(now);
    for (const el of $$('[data-play="tonight"]')) {
      if (el.tagName === 'A') el.href = live ? live.url : watchUrl(resolvePlay('tonight'));
      else el.setAttribute('aria-label', live ? `Watch ${live.title} on Twitch` : "Play tonight's block on the cart TV");
    }
    setText('#watch-label', live ? 'Watch on Twitch' : "Watch tonight's block");
  }
  function nextRow(next, now) {
    if (!next) return null;
    const item = next.items[0];
    return h('a', { class: 'guide__row guide__row--next', href: '#schedule' },
      h('span', { class: 'guide__label', text: WD[dowOf(next.n)] }),
      h('span', { class: 'guide__show', text: item.title }),
      h('span', { class: 'guide__tag', text: `${whenText(next.n, now, item)} · See schedule` }));
  }

  function renderNight(now) {
    const g = tonight(now);
    const forced = isForced(now);
    setText('#night-kicker', `CHANNEL 01 · BACKUP FEED · ${forced ? 'EARLY CARTOONS' : g.fresh ? 'LATE CARTOONS' : 'LATE RERUNS'}`);
    const guide = $('#guide');
    if (guide) {
      const on = g.due.filter((item) => boardState(item, now) === 'on');
      const later = g.due.filter((item) => !on.includes(item));
      guide.replaceChildren(...[
        ...on.map((item) => dueRow(item, true)),
        ...g.rows.map((r, i) => guideRow(r, i + on.length)),
        ...later.map((item) => dueRow(item, false)),
        nextRow(g.next, now)
      ].filter(Boolean));
    }
    renderWatch(now);
    const resume = $('#hero-resume');
    if (resume) {
      const btn = h('button', { class: 'linklike', type: 'button', 'data-action': 'resume' }, forced ? 'Put it back' : 'resume them now');
      resume.replaceChildren(...(forced
        ? ['You paused the data center by hand. ', btn, '.']
        : [`The servers come back at ${ENDS_AT}. Or `, btn, '.']));
    }
    const nightQuiet = $('#night-quiet');
    if (nightQuiet) {
      const four = et(now).h === 4;
      setText(nightQuiet, four ? FOUR_LINE : '');
      nightQuiet.classList.toggle('is-on', four);
      nightQuiet.setAttribute('aria-hidden', four ? 'false' : 'true');
    }
    setText('#strip-night-state', forced ? 'ALL SERVERS PAUSED BY HAND' : `ALL SERVERS PAUSED SINCE ${AIR_AT_LONG}`);
    setText('#strip-night-feed', forced ? 'CARTOONS: EARLY' : g.fresh ? 'CARTOONS: ON AIR' : 'CARTOONS: RERUNS');
  }

  function renderDay(now) {
    const forced = isForced(now);
    setText('#day-kicker', forced ? 'STATUS: RESUMED BY HAND · THIS WILL NOT LAST' : 'STATUS: OPERATIONAL · NOTHING TO SEE HERE');
    setText('#day-title', forced ? 'Everything is working again. Allegedly.' : 'Everything is working. Suspiciously well.');
    setText('#strip-day-state', forced ? 'SERVERS RESUMED BY HAND' : 'ALL SYSTEMS WORKING');
    setText('#strip-day-feed', forced ? 'BACKUP FEED: STILL ON AIR' : `NEXT BREAK ${AIR_AT_LONG}`);
    setText('#count-label', forced ? 'ON BREAK FOR' : 'BREAK STARTS IN');

    const tonightLine = $('#count-tonight');
    if (tonightLine) {
      if (forced) {
        tonightLine.replaceChildren('You resumed the servers by hand. The cartoons are still on. ', h('b', { text: 'Press the key' }), ' to go back.');
      } else {
        const n = todayNum(now);
        const items = boardOn(n);
        const next = items.length ? null : nextBoardNight(n);
        if (items.length) {
          tonightLine.replaceChildren('Tonight: ', ...items.flatMap((item, i) => [i ? ', then ' : '',
            h('b', { text: item.title }), `${onTwitch(item) ? ' on Twitch' : ''} at ${boardHour(item)} ET`]), '.');
        } else if (next) {
          tonightLine.replaceChildren(`Tonight at ${AIR_AT}: reruns. Next up: `, h('b', { text: next.items[0].title }),
            `, ${WD_LONG[dowOf(next.n)]} at ${boardHour(next.items[0])} ET.`);
        } else {
          tonightLine.replaceChildren(`Tonight at ${AIR_AT}: reruns. The next board goes up here first.`);
        }
      }
    }
    const hint = $('#key-hint');
    if (hint) {
      hint.replaceChildren(forced ? 'Press it again. The cartoons miss you.' : 'Do not press. (Press it.)',
        h('small', { text: forced ? `Or wait. It goes back on its own at ${ENDS_AT}.` : `Or wait. It presses itself at ${AIR_AT}.` }));
    }
    for (const el of $$('.svc__state')) setSvc(el, forced ? 'hand' : 'day', false);
    renderUptime(now);
  }

  function renderUptime(now) {
    const list = $('#uptime-bars');
    if (!list) return;
    const n = nightOf(now);
    const dayTime = clockMode(now) === 'day';
    let incidents = 0;
    const bars = [];
    for (let k = n - 29; k <= n; k += 1) {
      const eps = EPS.filter((ep) => ep.night === k).sort(byChannel);
      let cls = null;
      let tip;
      if (k === n && dayTime && !eps.length) {
        cls = 'is-today';
        tip = `${dateText(k)}, tonight: ${boardOn(k).some((item) => !onTwitch(item)) ? 'new cartoons' : 'reruns'} at ${AIR_AT}.`;
      } else if (eps.length) {
        cls = 'is-incident';
        incidents += 1;
        tip = `${dateText(k)}: ${eps.length} cartoon incident${eps.length > 1 ? 's' : ''}. ${names(eps.map((ep) => SHOW[ep.show].name))}.`;
      } else {
        tip = `${dateText(k)}: no incidents.`;
      }
      bars.push(h('li', { class: cls, 'data-tip': tip }));
    }
    list.replaceChildren(...bars);
    const uptime = Math.round(((30 - incidents) / 30) * 100);
    const sum = `${incidents} incident${incidents === 1 ? '' : 's'} in 30 nights · ${uptime}% uptime, allegedly`;
    setText('#uptime-sum', sum);
    list.setAttribute('aria-label', `${incidents} of the last 30 nights had new cartoons.`);
  }

  const BOARD_TAG = { tonight: 'TONIGHT', on: 'ON NOW', out: 'OUT NOW', again: 'BACK TOMORROW' };
  const boardTag = (item, state) => (PAGE === 'live' && state === 'on' && onTwitch(item) && document.body.dataset.live !== 'on' ? 'SCHEDULED' : (BOARD_TAG[state] || ''));
  function episodeForRow(key, item) {
    if (!item.from) return null;
    const last = item.to || item.from;
    return EPS.find((ep) => ep.show === key && ymdOf(ep.night) >= item.from && ymdOf(ep.night) <= last) || null;
  }
  function fillLineupShows(row, item) {
    const box = $('.lineup__shows', row);
    if (!box || item.where !== 'YouTube' || !(item.shows || []).length || !item.from) return;
    // only when an episode came out: a rebuild every minute would drop the keyboard's place
    const out = item.shows.map((key) => (episodeForRow(key, item) || {}).id || '').join();
    if (box.dataset.out === out) return;
    box.dataset.out = out;
    const bits = [];
    item.shows.forEach((key, i) => {
      const show = SHOW[key];
      if (!show) return;
      if (i) bits.push(i === item.shows.length - 1 ? ' and ' : ', ');
      const ep = episodeForRow(key, item);
      bits.push(ep ? h('a', { class: 'episode', href: watchUrl(ep), 'data-play': ep.id, text: show.name }) : show.name);
    });
    box.replaceChildren(...bits);
  }
  function fillSchedShows(row, item) {
    const box = $('.sched__show', row);
    if (!box || item.where !== 'YouTube' || !(item.shows || []).length || !item.from) return;
    const out = item.shows.map((key) => (episodeForRow(key, item) || {}).id || '').join();
    if (box.dataset.out === out) return;
    box.dataset.out = out;
    const bits = [];
    item.shows.forEach((key, i) => {
      const show = SHOW[key];
      if (!show) return;
      if (i) bits.push(i === item.shows.length - 1 ? ' and ' : ', ');
      const ep = episodeForRow(key, item);
      bits.push(ep ? h('a', { class: 'episode', href: watchUrl(ep), 'data-play': ep.id, text: show.name }) : show.name);
    });
    box.replaceChildren(...bits);
  }
  function renderBoard(now) {
    for (const row of $$('[data-board]')) {
      const item = BOARD[Number(row.dataset.board)];
      if (!item) continue;
      const state = boardState(item, now);
      row.classList.toggle('is-today', state in BOARD_TAG);
      row.classList.toggle('is-done', state === 'done');
      setText($('[data-board-tag]', row), boardTag(item, state));
      fillLineupShows(row, item);
      fillSchedShows(row, item);
    }
    if (DATED.every((item) => boardState(item, now) === 'done')) {
      setText('[data-board-line]', "We have a time zone. That's as far as we got.");
    }
  }
  /* the rack: a block is on air, new tonight, next on at some hour, or it has nothing on the board */
  function blockState(key, now) {
    const n = nightOf(now);
    for (let k = n; k <= n + 21; k += 1) {
      for (const item of boardOn(k).filter((row) => row.blocks.includes(key))) {
        const state = k === n ? boardState(item, now) : 'ahead';
        if (state === 'on') return ['on', 'ON AIR'];
        if (state === 'out') return ['on', 'NEW TONIGHT'];
        // two hours past its time and still not in the list: say what is next instead
        const late = state === 'tonight' && now > etAt(k, ...item.time.split(':').map(Number)) + 7200000;
        if (!late && (state === 'tonight' || state === 'ahead')) return ['reserved', whenText(k, now, item)];
      }
    }
    return null;
  }
  function renderRack(now) {
    for (const el of $$('[data-block]')) {
      const pill = $('[data-block-state]', el);
      const [look, text] = blockState(el.dataset.block, now) || ['off', pill.dataset.blockState];
      pill.className = `pill pill--${look}`;
      setText(pill, text);
    }
  }
  function renderLocalTime(now) {
    const lt = $('#localtime');
    if (lt) {
      let t = etAt(todayNum(now), AIR.hour);
      if (t < now) t = etAt(todayNum(now) + 1, AIR.hour);
      const local = -new Date(t).getTimezoneOffset() * 60000;
      if (local === offsetAt(t)) setText(lt, `You are on Eastern time, so ${hourText(AIR.hour)} is ${hourText(AIR.hour)}. Easy.`);
      else {
        const there = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(t);
        setText(lt, `${AIR_AT} is ${there} where you are.`);
      }
    }
  }

  function renderBadges(now) {
    const n = nightOf(now);
    for (const el of $$('[data-new-for]')) {
      const ep = LATEST[el.dataset.newFor];
      const age = ep ? n - ep.night : 99;
      const on = !!ep && age >= 0 && age <= 2;
      el.hidden = !on;
      if (on) setText(el, age === 0 ? 'NEW TONIGHT' : 'NEW');
    }
  }

  function updateClocks(now) {
    for (const el of $$('[data-clock]')) setText(el, clockText(now));
    if (busy || PAGE !== 'home') return;
    const clock = $('#count-clock');
    if (!clock) return;
    if (isForced(now) && mode === 'day') setText(clock, hms(now - etAt(nightOf(now), AIR.hour)));
    else setText(clock, hms(etAt(todayNum(now), AIR.hour) - now));
  }

  function render(now) {
    if (PAGE === 'home') {
      renderNight(now);
      renderDay(now);
      renderRack(now);
      renderLocalTime(now);
    }
    if (PAGE === 'home' || PAGE === 'live') renderBoard(now);
    renderBadges(now);
    updateClocks(now);
  }

  /* ---------- the break: key press, CRT off, swap, CRT on ---------- */
  const crt = $('.crt');
  const crtEls = crt && {
    top: $('.crt__top', crt), bot: $('.crt__bot', crt), line: $('.crt__line', crt),
    noise: $('.crt__noise', crt), osd: $('.crt__osd', crt), fade: $('.crt__fade', crt)
  };
  let crtAnims = [];
  let crtTimer = 0;
  let stopCrtNoise = null;

  function anim(el, frames, opts) {
    const a = el.animate(frames, Object.assign({ fill: 'both' }, opts));
    crtAnims.push(a);
    return a;
  }
  function resetCrt() {
    clearTimeout(crtTimer);
    crtAnims.forEach((a) => a.cancel());
    crtAnims = [];
    if (stopCrtNoise) { stopCrtNoise(); stopCrtNoise = null; }
  }
  function runNoise(canvas, ms) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return () => {};
    const img = ctx.createImageData(canvas.width, canvas.height);
    const px = new Uint32Array(img.data.buffer);
    const end = performance.now() + ms;
    let raf = 0;
    const frame = (t) => {
      for (let i = 0; i < px.length; i += 1) {
        const v = (Math.random() * 256) | 0;
        px[i] = 0xff000000 | (v << 16) | (v << 8) | v;
      }
      ctx.putImageData(img, 0, 0);
      if (t < end) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }

  function pressKey() {
    const key = $('#day-key');
    if (key) key.setAttribute('aria-pressed', 'true');
    body.classList.add('is-pausing');
    setText('#day-kicker', 'STATUS: PAUSING · THIS IS NORMAL');
    setText('#day-title', 'Somebody pressed it.');
    setText('#strip-day-state', 'PAUSING…');
    setText('#strip-day-feed', 'BACKUP FEED: WARMING UP');
    setText('#count-label', 'PAUSING IN');
    const clock = $('#count-clock');
    let k = 3;
    if (clock) clock.textContent = hms(k * 1000);
    const iv = setInterval(() => {
      k -= 1;
      if (clock) clock.textContent = hms(Math.max(k, 0) * 1000);
      if (k <= 0) clearInterval(iv);
    }, 290);
    $$('.svc__state').forEach((el, i) => setTimeout(() => setSvc(el, 'pause', true), 140 + i * 130));
    return wait(1150);
  }

  function crtOff() {
    resetCrt();
    crt.classList.add('is-on');
    const shut = 'cubic-bezier(.6,0,.9,.45)';
    anim(crtEls.top, [{ transform: 'translateY(-101%)' }, { transform: 'translateY(0)' }], { duration: 230, easing: shut });
    anim(crtEls.bot, [{ transform: 'translateY(101%)' }, { transform: 'translateY(0)' }], { duration: 230, easing: shut });
    anim(crtEls.line, [
      { opacity: 0, transform: 'scaleX(1)' },
      { opacity: 0, transform: 'scaleX(1)', offset: 0.3 },
      { opacity: 1, transform: 'scaleX(1)', offset: 0.42 },
      { opacity: 1, transform: 'scaleX(0.006)', offset: 0.86 },
      { opacity: 0, transform: 'scaleX(0.006)' }
    ], { duration: 560 });
    return wait(720);
  }

  function crtOn(osdText) {
    const open = 'cubic-bezier(.15,.75,.25,1)';
    anim(crtEls.line, [
      { opacity: 1, transform: 'scaleX(0.006)' },
      { opacity: 1, transform: 'scaleX(1)', offset: 0.5 },
      { opacity: 0, transform: 'scaleX(1)' }
    ], { duration: 360, easing: 'ease-out' });
    anim(crtEls.top, [{ transform: 'translateY(0)' }, { transform: 'translateY(-101%)' }], { duration: 430, delay: 150, easing: open });
    anim(crtEls.bot, [{ transform: 'translateY(0)' }, { transform: 'translateY(101%)' }], { duration: 430, delay: 150, easing: open });
    stopCrtNoise = runNoise(crtEls.noise, 950);
    anim(crtEls.noise, [{ opacity: 0.55 }, { opacity: 0.22, offset: 0.45 }, { opacity: 0 }], { duration: 950, delay: 150 });
    crtEls.osd.textContent = osdText;
    anim(crtEls.osd, [{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: 2100, delay: 150 });
    crtTimer = setTimeout(() => { resetCrt(); crt.classList.remove('is-on'); }, 2300);
    return wait(600);
  }

  function fadeOut() {
    resetCrt();
    crt.classList.add('is-on');
    anim(crtEls.fade, [{ opacity: 0 }, { opacity: 1 }], { duration: 150 });
    return wait(170);
  }
  function fadeIn() {
    anim(crtEls.fade, [{ opacity: 1 }, { opacity: 0 }], { duration: 150 });
    crtTimer = setTimeout(() => { resetCrt(); crt.classList.remove('is-on'); }, 180);
    return wait(180);
  }

  function swap(target, byHand) {
    body.classList.remove('is-pausing');
    const key = $('#day-key');
    if (key) key.setAttribute('aria-pressed', 'false');
    applyMode(target);
    render(Date.now());
    if (byHand || window.scrollY < window.innerHeight * 0.8) window.scrollTo(0, 0);
  }

  const announcer = $('#announce');
  function announce(text) {
    if (!announcer) return;
    announcer.textContent = '';
    setTimeout(() => { announcer.textContent = text; }, 60);
  }

  async function switchTo(target, opts = {}) {
    if (FIXED || busy || target === mode) return;
    busy = true;
    const byHand = !opts.auto;
    const toNight = target === 'night';
    let keyLine = '';
    if (byHand && PAGE === 'home') {
      keyPresses += 1;
      keyLine = KEY_LINES[keyPresses] || '';
    }
    // Under the headline, where the eye lands after a press. It changes together with the page, so nothing jumps.
    const swapWithLine = () => {
      swap(target, byHand);
      for (const el of $$('[data-key-line]')) {
        el.textContent = keyLine;
        el.hidden = !keyLine;
      }
    };
    try {
      if (!crt || reduceMotion.matches || typeof crt.animate !== 'function') {
        if (crt && crtEls.fade.animate) await fadeOut();
        swapWithLine();
        if (crt && crtEls.fade.animate) await fadeIn();
      } else {
        if (toNight && mode === 'day' && PAGE === 'home') await pressKey();
        await crtOff();
        swapWithLine();
        await crtOn(toNight ? 'CH 01  BACKUP FEED' : 'CH 00  STATUS PAGE');
      }
    } finally {
      busy = false;
      render(Date.now());
    }
    const base = toNight
      ? 'Pause Break pressed. The servers are on break and the cartoons are on.'
      : 'The servers are back. Everything is working, suspiciously well.';
    announce(keyLine ? `${base} ${keyLine}` : base);
    if (byHand) {
      const title = $(toNight ? '#night-title' : '#day-title') || $('h1');
      if (title) title.focus({ preventScroll: true });
    }
  }

  /* ---------- the TV ---------- */
  const tv = $('#tv');
  const tvEls = tv && {
    screen: $('.tv__screen', tv), poster: $('.tv__poster', tv), stat: $('.tv__static', tv), osd: $('.tv__osd', tv),
    code: $('.tv__code', tv), title: $('.tv__title', tv), show: $('.tv__show', tv),
    watch: $('[data-tv-link="watch"]', tv), list: $('[data-tv-link="list"]', tv),
    nosignal: $('.tv__nosignal', tv)
  };
  let channels = [];
  let chIndex = 0;
  let opener = null;
  let tuneTimer = 0;
  let osdTimer = 0;
  let stopTvNoise = null;
  let frame = null;
  let savedEpisode = null;
  function showNoSignal(on) {
    if (tvEls && tvEls.nosignal) tvEls.nosignal.hidden = !on;
  }

  function staticOn() {
    tvEls.stat.classList.add('is-on');
    if (!stopTvNoise && !reduceMotion.matches) stopTvNoise = runNoise(tvEls.stat, Infinity);
  }
  function staticOff() {
    tvEls.stat.classList.remove('is-on');
    const stop = stopTvNoise;
    stopTvNoise = null;
    if (stop) setTimeout(stop, 160);
  }
  function showOSD(text) {
    tvEls.osd.textContent = text;
    tvEls.osd.classList.add('is-on');
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => tvEls.osd.classList.remove('is-on'), 1700);
  }
  function dropFrame() {
    if (frame) { frame.remove(); frame = null; }
  }
  function tune(i, ep) {
    if (!channels.length) return;
    chIndex = ((i % channels.length) + channels.length) % channels.length;
    const s = SHOW[channels[chIndex]];
    const pick = ep || LATEST[s.key];
    savedEpisode = pick;
    setText(tvEls.code, `${incCode(pick)} · ${chText(s)}`);
    setText(tvEls.title, pick.title);
    setText(tvEls.show, `${s.name}, episode ${pick.ep}. ${s.line}`);
    tvEls.watch.href = watchUrl(pick);
    tvEls.list.href = listUrl(s.playlist);
    tvEls.poster.src = `${BASE}/assets/img/show-${s.key}-800.webp?v=${V}`;
    dropFrame();
    showOSD(chText(s));
    staticOn();
    clearTimeout(tuneTimer);
    showNoSignal(false);
    if (navigator.onLine === false) {
      staticOff();
      showNoSignal(true);
      return;
    }
    tuneTimer = setTimeout(() => {
      frame = h('iframe', {
        src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(pick.id)}?autoplay=1&rel=0&playsinline=1`,
        title: `${s.name}, episode ${pick.ep}: ${pick.title}`,
        allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
        referrerpolicy: 'strict-origin-when-cross-origin'
      });
      tvEls.screen.insertBefore(frame, tvEls.stat);
      staticOff();
    }, reduceMotion.matches ? 0 : 260 + Math.random() * 160);
  }
  function openTV(ep, from) {
    if (!tv || typeof tv.showModal !== 'function' || !ep) return false;
    channels = SHOWS.filter((s) => LATEST[s.key]).map((s) => s.key);
    if (!channels.length) return false;
    opener = from || document.activeElement;
    if (!tv.open) tv.showModal();
    tune(channels.indexOf(ep.show), ep);
    const up = $('[data-tv="up"]', tv);
    if (up) up.focus({ preventScroll: true });
    return true;
  }
  function closeTV() {
    if (tv && tv.open) tv.close();
  }
  if (tv) {
    tv.addEventListener('close', () => {
      clearTimeout(tuneTimer);
      clearTimeout(osdTimer);
      dropFrame();
      staticOff();
      showNoSignal(false);
      tvEls.osd.classList.remove('is-on');
      if (opener && document.contains(opener) && typeof opener.focus === 'function') opener.focus({ preventScroll: true });
      opener = null;
    });
    tv.addEventListener('click', (e) => { if (e.target === tv) closeTV(); });
    tv.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); tune(chIndex + 1); }
      else if (e.key === 'ArrowDown' || e.key === 'PageDown') { e.preventDefault(); tune(chIndex - 1); }
    });
  }

  function resolvePlay(value) {
    if (value === 'tonight') {
      const row = tonight(Date.now()).rows.find((r) => r.ep);
      return row ? row.ep : EPS[0];
    }
    if (value === 'latest') return EPS[0];
    if (value.startsWith('show:')) return LATEST[value.slice(5)];
    return BY_ID[value];
  }

  /* ---------- wiring ---------- */
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const epPlay = e.target.closest('[data-ep-play]');
    if (epPlay) {
      const box = $('#ep-player');
      const id = epPlay.dataset.epPlay;
      if (box && id) {
        e.preventDefault();
        if (!$('iframe', box)) {
          box.replaceChildren(h('iframe', {
            src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0&playsinline=1`,
            title: epPlay.dataset.epLabel || 'Episode player',
            allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
            referrerpolicy: 'strict-origin-when-cross-origin'
          }));
        }
        return;
      }
    }
    const el = e.target.closest('[data-play],[data-action],[data-tv]');
    if (!el) return;
    if (el.dataset.play) {
      const live = el.dataset.play === 'tonight' && onNow(Date.now());
      if (live) {
        e.preventDefault();
        location.assign(live.url);
        return;
      }
      const ep = resolvePlay(el.dataset.play);
      if (ep && openTV(ep, el)) e.preventDefault();
    } else if (el.dataset.action === 'break') {
      e.preventDefault();
      switchTo('night');
    } else if (el.dataset.action === 'resume') {
      e.preventDefault();
      switchTo('day');
    } else if (el.dataset.action === 'toggle') {
      e.preventDefault();
      switchTo(mode === 'day' ? 'night' : 'day');
    } else if (el.dataset.tv === 'up') {
      tune(chIndex + 1);
    } else if (el.dataset.tv === 'down') {
      tune(chIndex - 1);
    } else if (el.dataset.tv === 'close') {
      closeTV();
    } else if (el.dataset.tv === 'retry') {
      tune(chIndex, savedEpisode);
      if (tvEls.nosignal.hidden) $('[data-tv="up"]', tv).focus({ preventScroll: true }); // the button they pressed is gone
    }
  });

  const menuBtn = $('.menu');
  const nav = $('#nav');
  function setMenu(open) {
    if (!menuBtn || !nav) return;
    nav.classList.toggle('is-open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
  }
  if (menuBtn && nav) {
    menuBtn.addEventListener('click', () => setMenu(!nav.classList.contains('is-open')));
    nav.addEventListener('click', (e) => { if (e.target.closest('a,button')) setMenu(false); });
    document.addEventListener('click', (e) => {
      if (nav.classList.contains('is-open') && !e.target.closest('#nav, .menu')) setMenu(false);
    });
  }

  // the Fn key on a small screen: it opens the tray with all the loose keys
  const keys = $('.keys');
  const fnKey = $('.keys__fn');
  function setKeys(open) {
    keys.classList.toggle('is-open', open);
    fnKey.setAttribute('aria-expanded', String(open));
  }
  if (keys && fnKey) {
    fnKey.addEventListener('click', () => setKeys(!keys.classList.contains('is-open')));
    document.addEventListener('click', (e) => {
      if (keys.classList.contains('is-open') && !e.target.closest('.keys')) setKeys(false);
    });
    window.addEventListener('pageshow', (e) => { if (e.persisted) setKeys(false); }); // back from a link: shut again
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && keys && keys.classList.contains('is-open')) {
      setKeys(false);
      fnKey.focus();
      return;
    }
    if (e.key === 'Escape' && nav && nav.classList.contains('is-open')) {
      setMenu(false);
      menuBtn.focus();
      return;
    }
    // the real Pause/Break key does what it says
    if ((e.key === 'Pause' || e.code === 'Pause') && !FIXED && !(tv && tv.open)) {
      e.preventDefault();
      switchTo(mode === 'day' ? 'night' : 'day');
    }
  });

  const archive = $('#archive');
  const more = $('#archive-more');
  if (archive && more) {
    more.hidden = !$('tr.is-extra', archive);
    more.addEventListener('click', () => {
      const collapsed = archive.classList.toggle('is-collapsed');
      more.setAttribute('aria-expanded', String(!collapsed));
      more.textContent = collapsed ? more.dataset.more : more.dataset.less;
    });
  }

  function tick() {
    const now = Date.now();
    const cm = clockMode(now);
    if (cm !== lastClock && !(tv && tv.open)) {
      const followed = mode === lastClock;
      lastClock = cm;
      if (!FIXED && followed && mode !== cm) {
        switchTo(cm, { auto: true }); // 6 PM: the key presses itself. 6 AM: the servers come back.
        return;
      }
      lastMinute = -1;
    }
    if (busy) {
      for (const el of $$('[data-clock]')) setText(el, clockText(now));
      return;
    }
    const minute = Math.floor(now / 60000);
    if (now - askedAt >= ASK_EVERY && !document.hidden && !(tv && tv.open)) loadNewer();
    if (minute !== lastMinute) {
      lastMinute = minute;
      render(now);
    } else {
      updateClocks(now);
    }
  }

  render(Date.now());
  lastMinute = Math.floor(Date.now() / 60000);
  loadNewer();
  setInterval(tick, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  // On /live/, ON NOW waits for the signal. Redraw the schedule when it changes, not only when the minute does.
  if (PAGE === 'live') {
    new MutationObserver(() => renderBoard(Date.now()))
      .observe(body, { attributes: true, attributeFilter: ['data-live'] });
  }
  root.dataset.ready = ''; // without this the head's script takes data-js away again (build.py, FALLBACK)
  // a form whose own script never came gives its place to the note that says so (argue.css)
  window.addEventListener('load', () => { if ($('[data-form][data-wait]')) root.dataset.formDead = ''; });
})();
