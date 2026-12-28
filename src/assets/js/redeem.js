/* Pause Break points desk (/redeem/): log in with Twitch, see your points, redeem.

   Talks only to the points server named in data-control (a Cloudflare Worker in this repo,
   control/). Your login is a random token kept in this browser's localStorage; there are
   no cookies. Logging out deletes it here and on the server. */
(() => {
  'use strict';

  const body = document.body;
  if (body.dataset.page !== 'redeem') return;
  const API = (body.dataset.control || '').replace(/\/$/, '');
  const KEY = 'pb_points_token';
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  let token = '';
  try { token = localStorage.getItem(KEY) || ''; } catch (e) { /* private mode */ }
  let me = null;
  let rewards = [];
  let status = { live: false, paused: false, cooldowns: {} };
  let statusAt = 0;
  let busy = false;
  let deskDown = false;
  const DESK_DOWN = "No answer from the points desk. We'll check again.";

  const msgEl = $('[data-msg]');
  const announceEl = document.getElementById('announce');

  function say(el, text, tone) {
    if (!el) return;
    el.textContent = text || '';
    el.dataset.tone = tone || '';
    if (text && announceEl) { announceEl.textContent = ''; setTimeout(() => { announceEl.textContent = text; }, 60); }
  }

  // ---- login token arrives in the address bar's #fragment after Twitch ----
  (function takeToken() {
    const h = location.hash;
    const m = /[#&]pb=([0-9a-f]{64})/.exec(h);
    const err = /[#&]pb_error=([a-z]+)/.exec(h);
    if (m) {
      token = m[1];
      try { localStorage.setItem(KEY, token); } catch (e) { /* keeps working for this visit */ }
    }
    if (m || err) history.replaceState(null, '', location.pathname + location.search);
    const why = { denied: 'Login cancelled. No worries.', expired: 'That login took too long. Press Log in again.' };
    if (err) say(msgEl, why[err[1]] || 'Twitch had a hiccup. Try logging in again.', 'bad');
  })();

  async function api(path, opts = {}) {
    const headers = { ...(opts.body ? { 'content-type': 'application/json' } : {}) };
    if (token) headers.authorization = `Bearer ${token}`;
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 10000);
    try {
      const r = await fetch(API + path, { method: opts.method || 'GET', headers, body: opts.body ? JSON.stringify(opts.body) : undefined, signal: ctl.signal, credentials: 'omit' });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401 && j.error === 'login') dropToken();
      return { status: r.status, ...j };
    } finally { clearTimeout(t); }
  }

  function dropToken() {
    token = ''; me = null;
    try { localStorage.removeItem(KEY); } catch (e) { /* fine */ }
  }

  const ERR = {
    offline: 'Redemptions open while PauseBreakTV is live.',
    paused: 'Redemptions are paused for a moment.',
    cooldown: (r) => `Cooling down. Try again in ${r.wait}s.`,
    not_enough_points: (r) => `You need ${r.cost - r.points} more points for that one.`,
    slow_down: 'Easy, one at a time.',
    needs_choice: 'Pick a line first.',
    unknown_reward: 'That one is off the menu.',
    login: 'Log in with Twitch first.',
    opted_out: 'You opted out, so there are no points to spend. "Count me in again" starts you over.',
  };
  function errText(r) {
    const e = ERR[r.error];
    if (typeof e === 'function') return e(r);
    return e || 'Something went sideways. Try again in a minute.';
  }

  // ---- drawing ----
  function fmt(n) { return Number(n || 0).toLocaleString('en-US'); }
  function many(n, word) { return `${fmt(n)} ${word}${n === 1 ? '' : 's'}`; }

  // what the desk has on you, in one line (the privacy page has the whole list)
  function visitsLine(v) {
    const h = Math.floor(v.minutes / 60);
    const since = new Date(v.first_seen).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
    const parts = [v.minutes ? `${h ? `${h} h ` : ''}${v.minutes % 60} min in chat` : '', many(v.msgs, 'message'), v.laughs ? many(v.laughs, 'laugh') : ''];
    const shows = v.nights ? `${many(v.nights, 'show')} since` : 'no show yet, here since'; // chatted between shows
    return `What we have on you: ${shows} ${since}, ${parts.filter(Boolean).join(', ')}.`;
  }

  function drawPass() {
    const inEl = $('[data-pass-in]');
    const outEl = $('[data-pass-out]');
    inEl.hidden = !me; outEl.hidden = !!me;
    const out = !!(me && me.out);
    $('[data-forget-row]').hidden = !me || out;
    $('[data-back-in]').hidden = !out;
    $('[data-earn]').hidden = out;
    const mine = $('[data-my-visits]');
    mine.hidden = !(me && me.visits);
    if (me && me.visits) mine.textContent = visitsLine(me.visits);
    $('[data-admin]').hidden = !(me && me.admin);
    $('[data-pass-rank]').textContent = me && me.rank ? `NO. ${String(me.rank).padStart(3, '0')}` : 'NO. ---';
    if (!me) return;
    $('[data-me-name]').textContent = me.user.display_name;
    $('[data-me-points]').textContent = fmt(me.points);
    $('[data-me-life]').textContent = out ? 'You opted out: no points, and nobody counts you.' : `Rank #${me.rank} · ${fmt(me.lifetime)} earned all time`;
  }

  function drawAir() {
    const live = !!status.live;
    body.dataset.air = live ? 'on' : 'off';
    $('[data-air-text]').textContent = live ? 'PAUSEBREAKTV: ON AIR' : 'PAUSEBREAKTV: OFF AIR';
    let line = live ? 'We\'re live. The menu is open.' : 'Off air. The menu opens when we go live.';
    if (status.paused) line = 'Redemptions are paused for a moment.';
    if (status.title && live) line += ` Now: ${status.title}`;
    $('[data-air-line]').textContent = line;
    $('[data-menu-label]').textContent = status.paused ? 'PAUSED BY THE HOST' : live ? 'OPEN · WE\'RE LIVE' : 'OPENS WHEN WE GO LIVE';
  }

  function cdLeft(id) {
    const base = (status.cooldowns || {})[id] || 0;
    return Math.max(0, base - Math.floor((Date.now() - statusAt) / 1000));
  }

  function drawMenu() {
    const ul = $('[data-menu]');
    // the menu can change while the page is open: the Christmas ones come and go by the station's clock
    const ids = rewards.map((r) => r.id).join(' ');
    if (rewards.length && ul.dataset.ids !== ids) {
      ul.dataset.ids = ids;
      ul.textContent = '';
      for (const r of rewards) {
        const li = document.createElement('li');
        li.className = 'reward';
        li.dataset.reward = r.id;
        if (r.season) li.dataset.season = r.season;
        li.innerHTML = `
          <p class="reward__season" hidden></p>
          <p class="reward__cost"><span class="reward__pts"></span><small>PTS</small></p>
          <h3 class="reward__title"></h3>
          <p class="reward__blurb"></p>
          <p class="reward__meta"></p>
          <div class="reward__go"></div>`;
        $('.reward__pts', li).textContent = fmt(r.cost);
        $('.reward__title', li).textContent = r.title;
        $('.reward__blurb', li).textContent = r.blurb;
        if (r.season) {
          const lastDay = new Date(r.until - 1).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' });
          $('.reward__season', li).textContent = `${r.season} · until ${lastDay}`;
          $('.reward__season', li).hidden = false;
        }
        $('.reward__meta', li).textContent = `!redeem ${r.id}${r.choices ? ' <1-' + r.choices.length + '>' : ''} · ${r.cooldown}s cooldown`;
        const go = $('.reward__go', li);
        if (r.choices) {
          const sel = document.createElement('select');
          sel.setAttribute('aria-label', `Line for ${r.title}`);
          sel.innerHTML = '<option value="">Pick your line…</option>';
          r.choices.forEach((c, i) => { const o = document.createElement('option'); o.value = String(i + 1); o.textContent = `YOU ${c}`; sel.appendChild(o); });
          go.appendChild(sel);
        }
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn--go';
        b.dataset.redeem = r.id;
        go.appendChild(b);
        ul.appendChild(li);
      }
    }
    for (const li of $$('.reward', ul)) {
      const r = rewards.find((x) => x.id === li.dataset.reward);
      const b = $('[data-redeem]', li);
      const left = cdLeft(r.id);
      const poor = me && !me.out && me.points < r.cost;
      li.dataset.state = left ? 'cooling' : poor ? 'poor' : 'ready';
      let label = 'Redeem';
      if (!me) label = 'Log in to redeem';
      else if (me.out) label = 'You opted out';
      else if (!status.live) label = 'Opens when live';
      else if (status.paused) label = 'Paused';
      else if (left) label = `Cooling down · ${left}s`;
      else if (poor) label = `Need ${fmt(r.cost - me.points)} more`;
      b.textContent = label;
      b.disabled = busy || (!!me && (me.out || !status.live || status.paused || left > 0 || poor));
    }
  }

  function drawBoard(top) {
    const ol = $('[data-board]');
    ol.textContent = '';
    if (!top.length) {
      const empty = document.createElement('li');
      empty.className = 'board__empty';
      empty.textContent = 'Nobody yet. Be the first one in chat.';
      ol.appendChild(empty);
      return;
    }
    top.forEach((row, i) => {
      const li = document.createElement('li');
      li.className = 'board__row' + (me && row.login === me.user.login ? ' board__row--me' : '');
      const n = document.createElement('span'); n.className = 'board__n'; n.textContent = String(i + 1).padStart(2, '0');
      const who = document.createElement('span'); who.className = 'board__who'; who.textContent = row.display_name;
      const pts = document.createElement('span'); pts.className = 'board__pts'; pts.textContent = fmt(row.points);
      li.append(n, who, pts);
      ol.appendChild(li);
    });
  }

  // One missed answer doesn't wipe a list that is already up: the next one comes in 30 seconds.
  function boardFail() {
    const ol = $('[data-board]');
    if ($('.board__row', ol)) return;
    ol.textContent = '';
    const empty = document.createElement('li');
    empty.className = 'board__empty';
    empty.textContent = "Can't reach the leaderboard.";
    ol.appendChild(empty);
  }

  function ago(t) {
    const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return `${Math.floor(s / 86400)} d ago`;
  }

  function drawTape(feed) {
    const ul = $('[data-tape]');
    ul.textContent = '';
    if (!feed.length) {
      const empty = document.createElement('li');
      empty.className = 'tape__empty';
      empty.textContent = 'Quiet so far.';
      ul.appendChild(empty);
      return;
    }
    for (const f of feed) {
      const li = document.createElement('li');
      li.className = 'tape__row';
      const who = document.createElement('b'); who.textContent = f.by;
      const what = document.createElement('span'); what.textContent = f.line ? ` ${f.line} · ${f.title}` : ` redeemed ${f.title}`;
      const when = document.createElement('time'); when.dateTime = new Date(f.at).toISOString(); when.textContent = ago(f.at);
      li.append(who, what, when);
      ul.appendChild(li);
    }
  }

  function tapeFail() {
    const ul = $('[data-tape]');
    if ($('.tape__row', ul)) return;
    ul.textContent = '';
    const empty = document.createElement('li');
    empty.className = 'tape__empty';
    empty.textContent = "Can't get the tape.";
    ul.appendChild(empty);
  }

  function drawTests() {
    const box = $('[data-admin-tests]');
    const all = (me && me.tests) || rewards;
    if (box.children.length || !me || !all.length) return;
    for (const r of all) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn btn--line'; b.dataset.test = r.id; b.textContent = r.title;
      box.appendChild(b);
    }
  }

  // ---- the docket: what people handed in on /argue/ (owner only) ----
  async function loadDocket() {
    if (!me || !me.admin) return;
    const r = await api('/api/admin/docket');
    if (!r.ok) return;
    $('[data-docket="open"]').hidden = r.open;
    $('[data-docket="close"]').hidden = !r.open;
    const n = r.cases.length;
    $('[data-docket-label]').textContent = `${r.open ? 'OPEN' : 'SHUT: NOBODY CAN SEND ANYTHING'} · ${n ? many(n, 'case') : 'nothing in it yet'}`.toUpperCase();
    const line = (tag, cls, text) => { const el = document.createElement(tag); el.className = cls; el.textContent = text; return el; };
    const side = (head, text) => { const p = line('p', 'case__side', ''); p.append(line('b', '', head), text); return p; };
    $('[data-cases]').replaceChildren(...r.cases.map((c) => {
      const li = line('li', `case${c.kept ? ' case--kept' : ''}`, '');
      const row = line('div', 'desk-row', '');
      for (const [what, label] of [[c.kept ? 'unkeep' : 'keep', c.kept ? 'Put it back' : 'Keep for the show'], ['toss', 'Toss']]) {
        const b = line('button', 'btn btn--line', label);
        b.type = 'button'; b.dataset.docket = what; b.dataset.no = c.no;
        row.append(b);
      }
      li.append(line('p', 'case__no', `CASE ${c.no} · ${ago(c.at)}${c.name ? ` · ${c.name}` : ''}`), line('h3', 'case__what', c.argument), side('THEIR SIDE', c.mine), side('THE OTHER SIDE', c.theirs), row);
      return li;
    }));
  }

  // ---- loading ----
  async function loadStatus() {
    const r = await api('/api/rewards');
    if (r.rewards) {
      rewards = r.rewards;
      status = r; statusAt = Date.now();
    }
  }
  async function loadMe() {
    if (!token) { me = null; return; }
    const r = await api('/api/me');
    me = r.user ? r : null;
    if (me && me.stocking) say(msgEl, `Merry Christmas! There were ${fmt(me.stocking)} points in your stocking.`, 'ok');
  }
  async function loadLists() {
    const boardP = api('/api/leaderboard').then((b) => {
      if (Array.isArray(b.top)) drawBoard(b.top);
      else boardFail();
    }).catch(() => { boardFail(); });
    const tapeP = api('/api/feed').then((f) => {
      if (Array.isArray(f.feed)) drawTape(f.feed);
      else tapeFail();
    }).catch(() => { tapeFail(); });
    await Promise.all([boardP, tapeP]);
  }

  function paintLogin() {
    $$('[data-login]').forEach((a) => {
      a.hidden = false;
      if (deskDown) {
        a.textContent = 'Retry connection';
        a.removeAttribute('aria-disabled');
      } else if (API) {
        a.textContent = 'Log in with Twitch';
      }
    });
  }

  async function refresh(all) {
    try {
      await Promise.all([loadStatus(), loadMe()]);
      deskDown = false;
      body.dataset.desk = 'up';
      if (msgEl && msgEl.textContent === DESK_DOWN) say(msgEl, '');
    } catch (e) {
      deskDown = true;
      body.dataset.desk = 'down';
      say(msgEl, DESK_DOWN, 'bad');
    }
    paintLogin();
    drawAir(); drawPass(); drawMenu(); drawTests();
    if (all) {
      loadLists().catch(() => {});
      loadDocket().catch(() => {});
    }
  }

  // ---- actions ----
  // Two presses for what can't be undone: the first one only asks.
  function sure(b, question) {
    if (b.dataset.armed === '1') {
      clearTimeout(Number(b.dataset.armTimer) || 0);
      return true;
    }
    const label = b.dataset.label || b.textContent;
    b.dataset.label = label;
    b.dataset.armed = '1';
    b.textContent = question;
    b.dataset.armTimer = String(setTimeout(() => { b.dataset.armed = ''; b.textContent = label; }, 6000));
    return false;
  }

  function resetSure(b) {
    clearTimeout(Number(b.dataset.armTimer) || 0);
    b.dataset.armed = '';
    if (b.dataset.label) b.textContent = b.dataset.label;
    b.disabled = false;
  }

  document.addEventListener('click', async (ev) => {
    if (!API) { if (ev.target.closest('[data-login]')) ev.preventDefault(); return; }
    const login = ev.target.closest('[data-login]');
    if (login) {
      ev.preventDefault();
      if (deskDown) { login.textContent = 'Checking…'; refresh(true); return; }
      location.href = `${API}/auth/login?return=${encodeURIComponent(location.origin + location.pathname)}`;
      return;
    }
    if (ev.target.closest('[data-logout]')) {
      await api('/api/logout', { method: 'POST', body: {} }).catch(() => {});
      dropToken(); drawPass(); drawMenu();
      say(msgEl, 'Logged out.', 'ok');
      return;
    }
    const forget = ev.target.closest('[data-forget]');
    if (forget) {
      if (!sure(forget, 'Press again to delete for good')) return;
      forget.disabled = true;
      const note = $('[data-forget-msg]');
      try {
        const r = await api('/api/me', { method: 'DELETE' });
        if (r.ok) { resetSure(forget); dropToken(); drawPass(); drawMenu(); say(note, 'Deleted. Your points and history are gone.', 'ok'); }
        else { resetSure(forget); say(note, 'No confirmation from the desk. Please try again.', 'bad'); }
      } catch (e) {
        resetSure(forget);
        say(note, 'No confirmation from the desk. Please try again.', 'bad');
      }
      return;
    }
    const leave = ev.target.closest('[data-out]');
    if (leave) {
      if (!sure(leave, 'Press again: delete everything and leave me out')) return;
      leave.disabled = true;
      const note = $('[data-forget-msg]');
      try {
        const r = await api('/api/out', { method: 'POST', body: { out: true } });
        if (r.ok) { resetSure(leave); dropToken(); drawPass(); drawMenu(); say(note, 'Done. It is all deleted, and nobody counts you from here on. !optin in chat brings you back.', 'ok'); }
        else { resetSure(leave); say(note, 'No confirmation from the desk. Please try again.', 'bad'); }
      } catch (e) {
        resetSure(leave);
        say(note, 'No confirmation from the desk. Please try again.', 'bad');
      }
      return;
    }
    if (ev.target.closest('[data-back-in]')) {
      const r = await api('/api/out', { method: 'POST', body: { out: false } });
      await refresh(true);
      if (r.ok) say(msgEl, 'Welcome back. You start over from scratch.', 'ok');
      return;
    }
    const red = ev.target.closest('[data-redeem]');
    if (red) {
      if (!me) {
        if (deskDown) { refresh(true); return; }
        location.href = `${API}/auth/login?return=${encodeURIComponent(location.origin + location.pathname)}`;
        return;
      }
      const li = red.closest('.reward');
      const sel = $('select', li);
      const input = sel ? sel.value : undefined;
      if (sel && !input) { say(msgEl, 'Pick your line first.', 'bad'); sel.focus(); return; }
      busy = true; drawMenu();
      try {
        const r = await api('/api/redeem', { method: 'POST', body: { reward: red.dataset.redeem, input } });
        if (r.ok) {
          me.points = r.points;
          li.classList.remove('reward--fired'); void li.offsetWidth; li.classList.add('reward--fired');
          say(msgEl, `Sent! Watch the stream. You have ${fmt(r.points)} points left.`, 'ok');
        } else say(msgEl, errText(r), 'bad');
      } catch (e) { say(msgEl, 'The points desk is not answering right now.', 'bad'); }
      busy = false;
      await refresh(true);
      return;
    }
    const doc = ev.target.closest('[data-docket]');
    if (doc) {
      const what = doc.dataset.docket;
      if (what === 'toss' && !sure(doc, 'Press again to toss it')) return;
      const r = await api('/api/admin', { method: 'POST', body: { action: 'docket', do: what, no: Number(doc.dataset.no) || undefined } });
      if (!r.ok) say($('[data-admin-msg]'), errText(r), 'bad');
      await loadDocket();
      return;
    }
    const act = ev.target.closest('[data-admin-act],[data-admin-live],[data-test]');
    if (act) {
      const b = act.dataset.test ? { action: 'test', reward: act.dataset.test, input: 1 }
        : act.dataset.adminAct ? { action: act.dataset.adminAct }
        : { action: 'live', value: act.dataset.adminLive === 'auto' ? null : act.dataset.adminLive === '1' };
      const r = await api('/api/admin', { method: 'POST', body: b });
      say($('[data-admin-msg]'), r.ok ? `Done: ${act.textContent}.` : errText(r), r.ok ? 'ok' : 'bad');
      await refresh(true);
    }
  });

  $('[data-grant]').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.currentTarget;
    const r = await api('/api/admin', { method: 'POST', body: { action: 'grant', login: f.login.value.trim(), points: Number(f.points.value) } });
    say($('[data-admin-msg]'), r.ok ? `Gave ${f.points.value} points to ${f.login.value.trim()}.` : 'No viewer by that name yet (they need to chat or log in once).', r.ok ? 'ok' : 'bad');
    if (r.ok) f.reset();
    await refresh(true);
  });

  // ---- start ----
  const loginWait = $('[data-login-wait]');
  if (loginWait) loginWait.hidden = true;
  paintLogin();
  if (!API) {
    say(msgEl, 'The points desk opens on launch night.', '');
    $$('[data-login]').forEach((a) => { a.setAttribute('aria-disabled', 'true'); a.textContent = 'Opens on launch night'; });
    body.dataset.air = 'off';
    $('[data-air-text]').textContent = 'PAUSEBREAKTV: OFF AIR';
    $('[data-air-line]').textContent = 'The points desk opens on launch night.';
    drawBoard([]);
    drawTape([]);
    return;
  }
  refresh(true);
  setInterval(() => { if (!document.hidden) drawMenu(); }, 1000);
  setInterval(() => { if (!document.hidden) refresh(false); }, 20000);
  setInterval(() => { if (!document.hidden) loadLists().catch(() => {}); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(true); });
})();
