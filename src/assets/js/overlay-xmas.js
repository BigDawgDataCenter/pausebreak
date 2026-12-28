/* Christmas on the PauseBreakTV overlay: a present drop, sleigh bells and snow. The page loads this file before
   overlay.js; it only leaves a function behind (window.PauseBreakXmas), which overlay.js calls with its tools. Take the
   script tag out and the overlay works as before. The points server decides when these are on the menu
   (control/src/rewards.js).

   Pictures (assets/xmas/*.webp) are clay renders of our own cast; voices (*.ogg) are the show's. Everything is drawn
   from one clock (seconds since the effect began), so a frame looks the same however fast the machine is. */
(() => {
  'use strict';
  // Who can be in a present, and what they say. The station picks the person and the line (fx.who, fx.take).
  const LINES = {
    barb: [
      'Ruling. You\'ve been good this year. Point, you.',
      'Merry Christmas. Put the box back when you\'re done.',
      'That\'s a present. No rebuttal. Merry Christmas.',
    ],
    clyde: [
      'I lay down in a box. Somebody wrapped me.',
      'Eleven years in radio. First time anybody unwrapped me.',
      'Merry Christmas. You\'re up late. That\'s the good kind.',
    ],
    kernel: [
      'Small correction, with love. The present is you.',
      'I got you a granola bar. It\'s vintage.',
      'Merry Christmas! Batteries included. I checked twice.',
    ],
    strawman: [
      'Present!',
      'So what you\'re saying is, you love me.',
      'So what you\'re saying is, Christmas is about me. Thank you.',
    ],
    walt: [
      'That\'s nuts.',
      'That\'s nuts!',
      'That\'s nice.',
    ],
    zib: [
      'On my planet, the box is the present. Thank you for the box!',
      'Mother! The humans put a bow on me!',
      'I counted the holes in this present. Zero!',
    ],
  };
  const NAMES = { barb: 'Barb', clyde: 'Clyde', kernel: 'Kernel', strawman: 'Strawman', walt: 'Walt', zib: 'Zib' };
  // Where the pictures sit in their sheets, and how big they are on the 1920 x 1080 screen. A picture is
  // [x, y, w, h in the sheet, x, y of its corner from its anchor, w, h on screen]. The anchor of the box, the cart and
  // the lid is where they stand; a person's is the middle of their waist. rim: the box's front edge over the ground,
  // open: half its opening, lid: where the lid sits, tall: a person from waist to the tip of the hat.
  const SHEETS = {
    clyde: {
      tall: 389, at: {
        duck: [0, 0, 481, 530, -200.4, -441.3, 400.9, 441.3],
        tada: [485, 0, 475, 520, -197.7, -433.3, 395.5, 433.3],
        grin: [964, 0, 513, 479, -218.7, -399.5, 427.2, 399.5],
        b_n: [1481, 0, 411, 479, -138.3, -399.5, 342.8, 399.5],
        b_a: [0, 534, 411, 479, -138.3, -399.5, 342.8, 399.5],
        b_b: [415, 534, 411, 479, -138.3, -399.5, 342.8, 399.5],
        b_o: [830, 534, 411, 479, -138.3, -399.5, 342.8, 399.5],
        blink: [1245, 534, 513, 468, -206.5, -390.1, 427.2, 390.1],
        a_n: [0, 1017, 513, 468, -206.5, -390.1, 427.2, 390.1],
        a_a: [517, 1017, 513, 468, -206.5, -390.1, 427.2, 390.1],
        a_b: [1034, 1017, 513, 468, -206.5, -390.1, 427.2, 390.1],
        a_o: [0, 1489, 513, 468, -206.5, -390.1, 427.2, 390.1],
        rise: [517, 1489, 386, 446, -160.6, -371.8, 321.9, 371.8],
      },
    },
    barb: {
      tall: 400, at: {
        duck: [0, 0, 506, 528, -218.7, -440.0, 422.0, 440.0],
        tada: [510, 0, 499, 526, -215.3, -438.0, 416.0, 438.0],
        blink: [1013, 0, 410, 482, -175.3, -401.3, 342.0, 401.3],
        a_n: [1427, 0, 410, 482, -175.3, -401.3, 342.0, 401.3],
        a_a: [0, 532, 410, 482, -175.3, -401.3, 342.0, 401.3],
        a_b: [414, 532, 410, 482, -175.3, -401.3, 342.0, 401.3],
        a_o: [828, 532, 410, 482, -175.3, -401.3, 342.0, 401.3],
        grin: [1242, 532, 408, 470, -177.3, -392.0, 340.0, 392.0],
        b_n: [0, 1018, 406, 470, -179.3, -391.3, 338.7, 391.3],
        b_a: [410, 1018, 406, 470, -179.3, -391.3, 338.7, 391.3],
        b_b: [820, 1018, 406, 470, -179.3, -391.3, 338.7, 391.3],
        b_o: [1230, 1018, 406, 470, -179.3, -391.3, 338.7, 391.3],
        rise: [0, 1492, 382, 442, -164.0, -368.7, 318.7, 368.7],
      },
    },
    kernel: {
      tall: 394, at: {
        duck: [0, 0, 508, 506, -207.0, -421.3, 423.3, 421.3],
        tada: [512, 0, 503, 504, -205.1, -420.0, 419.3, 420.0],
        blink: [1019, 0, 434, 475, -180.1, -395.7, 361.5, 395.7],
        a_n: [1457, 0, 434, 475, -180.1, -395.7, 361.5, 395.7],
        a_a: [0, 510, 434, 475, -180.1, -395.7, 361.5, 395.7],
        a_b: [438, 510, 434, 475, -180.1, -395.7, 361.5, 395.7],
        a_o: [876, 510, 434, 475, -180.1, -395.7, 361.5, 395.7],
        rise: [1314, 510, 401, 466, -166.3, -388.5, 334.6, 388.5],
        grin: [0, 989, 431, 465, -182.7, -387.8, 358.9, 387.8],
        b_n: [435, 989, 446, 465, -195.2, -387.8, 372.0, 387.8],
        b_a: [885, 989, 446, 465, -195.2, -387.8, 372.0, 387.8],
        b_b: [1335, 989, 446, 465, -195.2, -387.8, 372.0, 387.8],
        b_o: [0, 1458, 446, 465, -195.2, -387.8, 372.0, 387.8],
      },
    },
    strawman: {
      tall: 421, at: {
        duck: [0, 0, 492, 552, -205.6, -460.0, 409.8, 460.0],
        tada: [496, 0, 486, 546, -202.8, -455.1, 404.9, 455.1],
        grin: [986, 0, 438, 515, -169.4, -429.3, 365.2, 429.3],
        b_n: [1428, 0, 429, 515, -158.2, -429.3, 357.5, 429.3],
        b_a: [0, 556, 429, 515, -158.2, -429.3, 357.5, 429.3],
        b_b: [433, 556, 429, 515, -158.2, -429.3, 357.5, 429.3],
        b_o: [866, 556, 429, 515, -158.2, -429.3, 357.5, 429.3],
        blink: [1299, 556, 447, 507, -161.0, -422.4, 372.2, 422.4],
        a_n: [0, 1075, 447, 507, -161.0, -422.4, 372.2, 422.4],
        a_a: [451, 1075, 447, 507, -161.0, -422.4, 372.2, 422.4],
        a_b: [902, 1075, 447, 507, -161.0, -422.4, 372.2, 422.4],
        a_o: [1353, 1075, 447, 507, -161.0, -422.4, 372.2, 422.4],
        rise: [0, 1586, 379, 486, -153.3, -404.9, 315.7, 404.9],
      },
    },
    walt: {
      tall: 280, at: {
        duck: [0, 0, 237, 410, -98.9, -331.1, 197.9, 341.6],
        tada: [241, 0, 238, 400, -99.5, -325.6, 198.4, 333.3],
        grin: [483, 0, 236, 358, -98.4, -290.2, 196.8, 298.5],
        b_n: [723, 0, 237, 358, -98.4, -290.2, 197.3, 298.5],
        b_a: [964, 0, 237, 358, -98.4, -290.2, 197.3, 298.5],
        b_b: [1205, 0, 237, 358, -98.4, -290.2, 197.3, 298.5],
        b_o: [1446, 0, 237, 358, -98.4, -290.2, 197.3, 298.5],
        blink: [1687, 0, 251, 348, -98.9, -281.4, 209.5, 289.6],
        a_n: [0, 414, 251, 348, -98.9, -281.4, 209.5, 289.6],
        a_a: [255, 414, 251, 348, -98.9, -281.4, 209.5, 289.6],
        a_b: [510, 414, 251, 348, -98.9, -281.4, 209.5, 289.6],
        a_o: [765, 414, 251, 348, -98.9, -281.4, 209.5, 289.6],
        rise: [1020, 414, 237, 326, -98.9, -261.5, 197.9, 271.4],
      },
    },
    zib: {
      tall: 394, at: {
        duck: [0, 0, 384, 530, -167.9, -441.3, 319.8, 441.3],
        tada: [388, 0, 380, 521, -165.9, -434.0, 317.1, 434.0],
        grin: [772, 0, 344, 483, -170.6, -402.4, 286.8, 402.4],
        b_n: [1120, 0, 365, 483, -182.0, -402.4, 304.3, 402.4],
        b_a: [1489, 0, 365, 483, -182.0, -402.4, 304.3, 402.4],
        b_b: [0, 534, 365, 483, -182.0, -402.4, 304.3, 402.4],
        b_o: [369, 534, 365, 483, -182.0, -402.4, 304.3, 402.4],
        blink: [738, 534, 359, 475, -160.5, -395.7, 298.9, 395.7],
        a_n: [1101, 534, 359, 475, -160.5, -395.7, 298.9, 395.7],
        a_a: [1464, 534, 359, 475, -160.5, -395.7, 298.9, 395.7],
        a_b: [0, 1021, 359, 475, -160.5, -395.7, 298.9, 395.7],
        a_o: [363, 1021, 359, 475, -160.5, -395.7, 298.9, 395.7],
        rise: [726, 1021, 311, 449, -139.7, -374.2, 259.3, 374.2],
      },
    },
    box: {
      rim: -174, open: 113, lid: -184, at: {
        t2: [0, 0, 295, 437, -94.1, -153.1, 210.7, 312.0],
        t3: [299, 0, 376, 376, -143.0, -143.5, 268.3, 268.8],
        back: [679, 0, 403, 308, -143.3, -220.8, 287.5, 220.3],
        front: [1086, 0, 401, 294, -142.8, -207.8, 286.6, 209.8],
        t4: [1491, 0, 343, 278, -126.7, -97.4, 244.8, 198.7],
        t1: [0, 441, 446, 261, -156.5, -114.2, 318.2, 186.2],
        lid: [450, 441, 435, 212, -153.8, -289.0, 310.6, 151.2],
        sit: [889, 441, 435, 212, -155.0, -104.8, 310.6, 151.2],
      },
    },
    cart: {
      at: {
        out1: [0, 0, 372, 390, -165.9, -277.7, 265.5, 278.7],
        out2: [376, 0, 364, 375, -160.2, -267.2, 259.8, 268.2],
        back: [744, 0, 347, 375, -148.0, -266.8, 247.6, 267.9],
      },
    },
    crow: {
      at: {
        w0: [0, 0, 236, 164, -79.6, -72.1, 157.2, 109.5],
        w3: [240, 0, 236, 164, -79.6, -34.3, 157.2, 109.2],
        w1: [480, 0, 236, 116, -79.6, -39.6, 157.2, 77.1],
        w2: [720, 0, 236, 111, -79.6, -34.3, 157.2, 73.9],
      },
    },
  };

  window.PauseBreakXmas = (kit) => {
    const { BASE, V, VOL, audio, out, noise, esc, wait, third, thirdText, stage, canvas } = kit;
    const g = canvas.getContext('2d');
    const W = 1920;
    const H = 1080;
    const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
    const mix = (a, b, k) => a + (b - a) * k;
    const smooth = (x) => { const k = clamp(x); return k * k * (3 - 2 * k); };
    // the same "random" number for the same seed, so a picture is a function of time and nothing else
    const rnd = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
    // a spring that starts at 0, passes 1 and settles there
    const spring = (t, w, z) => {
      if (t <= 0) return 0;
      const d = w * Math.sqrt(1 - z * z);
      return 1 - Math.exp(-z * w * t) * (Math.cos(d * t) + (z * w / d) * Math.sin(d * t));
    };

    // ---- files: fetched once, unpacked only while they are on screen ----
    const files = new Map();
    const file = (name) => {
      if (!files.has(name)) {
        const got = fetch(`${BASE}/assets/xmas/${name}?v=${V}`).then((r) => { if (!r.ok) throw new Error(`${name} ${r.status}`); return r.blob(); });
        got.catch(() => files.delete(name));
        files.set(name, got);
      }
      return files.get(name);
    };
    const sheet = async (name) => ({ ...SHEETS[name], bmp: await createImageBitmap(await file(`${name}.webp`)) });
    const voice = async (name) => {
      const ctx = audio();
      if (!ctx) return null;
      try { return await ctx.decodeAudioData(await (await file(name)).arrayBuffer()); } catch (e) { return null; }
    };
    // draws picture `c` of a sheet: its anchor lands on 0, 0
    const cell = (s, c) => { const f = s.at[c]; if (f) g.drawImage(s.bmp, f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[7]); };

    // plays draw(t) for `secs`, then wipes the canvas
    const film = (secs, draw) => new Promise((done) => {
      const t0 = performance.now();
      (function tick(now) {
        const t = Math.max(0, (now - t0) / 1000);
        g.clearRect(0, 0, W, H);
        if (t < secs) { try { draw(t); } catch (e) { /* one bad frame is one bad frame */ } g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; requestAnimationFrame(tick); } else done();
      })(t0);
    });

    // ---- sounds ----
    const pan = (ctx, x, gain) => {
      const p = ctx.createStereoPanner();
      if (typeof x === 'number') p.pan.value = clamp(x, -1, 1); else x(p.pan);
      p.connect(out(ctx, gain));
      return p;
    };
    const fade = (ctx, at, vol, len, attack = 0.002) => {
      const e = ctx.createGain();
      e.gain.setValueAtTime(0.0001, at);
      e.gain.exponentialRampToValueAtTime(vol, at + attack);
      e.gain.exponentialRampToValueAtTime(0.0001, at + len);
      return e;
    };
    const tone = (ctx, to, at, f, len, vol, type = 'sine', attack) => {
      const o = ctx.createOscillator();
      const e = fade(ctx, at, vol, len, attack);
      o.type = type; o.frequency.setValueAtTime(f, at);
      o.connect(e); e.connect(to); o.start(at); o.stop(at + len + 0.02);
      return o.frequency;
    };
    const puff = (ctx, to, at, len, vol, type, f, q = 0.8) => {
      const n = noise(ctx, len);
      const b = ctx.createBiquadFilter();
      const e = fade(ctx, at, vol, len);
      b.type = type; b.frequency.value = f; b.Q.value = q;
      n.connect(b); b.connect(e); e.connect(to); n.start(at); n.stop(at + len);
      return b.frequency;
    };
    // a glockenspiel: struck metal, the high parts gone first
    const glock = (ctx, to, at, f, vol = 0.2) => { tone(ctx, to, at, f, 1.1, vol); tone(ctx, to, at, f * 2.756, 0.45, vol * 0.32); tone(ctx, to, at, f * 5.404, 0.16, vol * 0.18); };
    // one shake of sleigh bells: a handful of tiny bells that never land quite together
    const shake = (ctx, to, at, vol = 0.1, seed = 0) => {
      for (let i = 0; i < 7; i += 1) {
        const r = rnd(seed * 17 + i);
        tone(ctx, to, at + r * 0.028, 2600 + 5200 * rnd(seed * 31 + i * 3), 0.07 + 0.12 * rnd(seed + i * 7), vol * (0.5 + 0.5 * r), 'sine', 0.001);
      }
      puff(ctx, to, at, 0.07, vol * 0.9, 'highpass', 7000);
    };
    const thud = (ctx, to, at, vol, f = 120) => { tone(ctx, to, at, f, 0.24, vol).exponentialRampToValueAtTime(f * 0.45, at + 0.2); puff(ctx, to, at, 0.09, vol * 0.5, 'lowpass', 900); };
    const note = (n) => 440 * 2 ** ((n - 69) / 12);

    // ---- the present ----
    const GRAVITY = 5200;
    const BOX_X = 268;
    async function present(fx) {
      const who = LINES[fx.who] ? fx.who : 'walt';
      const take = clamp(Math.trunc(fx.take) || 1, 1, LINES[who].length);
      const [box, doll, said] = await Promise.all([sheet('box'), sheet(who), voice(`${who}-${take}.ogg`)]);
      const ground = Math.round(third.getBoundingClientRect().top) + 5;      // the present lands on the bar with the viewer's name
      const talk = said ? said.duration : 2.4;
      const T = { land: 0.52, hop: 0.98, sit: 1.22, rattle: 1.45, pop: 2.35, say: 3.05 };
      T.done = T.say + talk + 0.15; T.duck = T.done + 0.95; T.shut = T.duck + 0.42; T.go = T.shut + 0.42; T.end = T.go + 0.85;
      const mouth = lips(said);
      const words = bubble(NAMES[who], LINES[who][take - 1]);

      const ctx = audio();
      if (ctx) {
        const t = ctx.currentTime + 0.02;
        const to = pan(ctx, -0.45, 1);
        const fall = tone(ctx, to, t, 1500, T.land, 0.07, 'sine', 0.05); fall.exponentialRampToValueAtTime(420, t + T.land);
        thud(ctx, to, t + T.land, 0.75); thud(ctx, to, t + T.hop, 0.35, 150); thud(ctx, to, t + T.sit, 0.15, 170);
        [0, 0.09, 0.17, 0.26, 0.46, 0.54, 0.63].forEach((d, i) => { puff(ctx, to, t + T.rattle + d, 0.045, 0.30, 'bandpass', 900 + 500 * rnd(i), 3); if (i % 2) shake(ctx, to, t + T.rattle + d, 0.02, i); });
        puff(ctx, to, t + T.pop, 0.10, 0.5, 'bandpass', 1500, 0.7); tone(ctx, to, t + T.pop, 260, 0.09, 0.5).exponentialRampToValueAtTime(1100, t + T.pop + 0.07);
        const boing = tone(ctx, to, t + T.pop + 0.04, 190, 0.75, 0.16, 'triangle');
        for (let i = 1; i <= 9; i += 1) boing.linearRampToValueAtTime(230 + (i % 2 ? 110 : -60) * (1 - i / 10), t + T.pop + 0.04 + i * 0.075);
        [84, 88, 91, 96].forEach((n, i) => glock(ctx, to, t + T.pop + 0.12 + i * 0.075, note(n), 0.10));
        if (said) { const s = ctx.createBufferSource(); s.buffer = said; s.connect(pan(ctx, -0.18, 1.15)); s.start(t + T.say); }
        puff(ctx, to, t + T.duck, 0.22, 0.12, 'bandpass', 700, 1).exponentialRampToValueAtTime(260, t + T.duck + 0.2);
        thud(ctx, to, t + T.shut, 0.4, 210); [0, 0.16, 0.32].forEach((d, i) => shake(ctx, to, t + T.go + d, 0.05, 40 + i)); thud(ctx, to, t + T.go + 0.02, 0.2, 170);
      }
      setTimeout(() => { thirdText.innerHTML = `<b>${esc(fx.by)}</b>unwrapped ${NAMES[who]}${fx.test ? ' (test)' : ''}`; }, T.pop * 1000);
      const bump = (at, px) => setTimeout(() => { if (third.animate) third.animate([{ translate: '0 0' }, { translate: `0 ${px}px` }, { translate: '0 0' }], { duration: 190, easing: 'ease-out' }); }, at * 1000);
      bump(T.land, 9); bump(T.hop, 4); bump(T.shut, 5);

      // how far up out of the box they are: 0 hidden, 1 standing (with the bounce of a jack-in-the-box)
      const up = (t) => (t < T.pop ? 0 : t < T.duck ? spring(t - T.pop, 13.5, 0.34) : 1 + 0.10 * Math.sin(Math.PI * clamp((t - T.duck) / 0.12)) - 1.1 * smooth((t - T.duck - 0.08) / 0.24));
      const face = (t) => {
        if (t < T.pop + 0.13) return 'rise';
        if (t < T.say - 0.05) return 'tada';
        if (t < T.done) return mouth(t - T.say);
        return t < T.duck ? 'grin' : 'duck';
      };
      const bits = Array.from({ length: 46 }, (_, i) => {
        const a = mix(-2.62, -0.52, rnd(i * 3 + 1)); const v = mix(620, 1650, rnd(i * 5 + 2) ** 0.7);
        return { vx: Math.cos(a) * v * 0.62, vy: Math.sin(a) * v, s: mix(7, 17, rnd(i * 7)), r: rnd(i * 11) * 6.28, w: mix(-9, 9, rnd(i * 13)), c: ['#ffd166', '#ece6d6', '#d83a26', '#ffd166', '#7fd6c2'][i % 5], star: i % 3 === 0 };
      });

      try {
        await film(T.end, (t) => {
          // where the box is: it falls, hops once, sits, rattles, and leaves in two hops when it is shut again
          let x = BOX_X; let y = 0; let turn = 0; let sq = 0;
          if (t < T.land) { const k = T.land - t; y = -0.5 * GRAVITY * (T.land * T.land - t * t) * 1.45; turn = -0.10 * k / T.land; sq = -0.07; } else if (t < T.hop) {
            const u = (t - T.land) / (T.hop - T.land); y = -62 * 4 * u * (1 - u) * (u > 0.12 ? 1 : u / 0.12); turn = 0.05 * Math.sin(Math.PI * u) * (1 - u);
          } else if (t < T.sit) { const u = (t - T.hop) / (T.sit - T.hop); y = -14 * 4 * u * (1 - u); }
          const squash = (at, a) => { const d = t - at; return d > 0 && d < 0.5 ? a * Math.exp(-9 * d) * Math.cos(26 * d) : 0; };
          sq += squash(T.land, 0.24) + squash(T.hop, 0.10) + squash(T.pop, -0.16) + squash(T.shut, 0.16);
          if (t > T.rattle && t < T.pop) {
            const u = t - T.rattle; const on = u < 0.32 ? 1 : u > 0.42 && u < 0.72 ? 1.25 : 0;
            turn += on * 0.035 * Math.sin(u * 62); y -= on * 7 * Math.abs(Math.sin(u * 31)); sq += on * 0.02 * Math.sin(u * 60);
            sq += 0.13 * smooth((u - 0.74) / 0.14);                                             // crouches before it opens
          }
          if (t > T.go) { const u = (t - T.go) / 0.42; const h = u % 1; x -= 250 * u; y -= 95 * 4 * h * (1 - h); turn -= 0.10 * Math.sin(Math.PI * h); }
          const wide = 1 + sq * 0.8; const tall = 1 - sq;

          // its shadow on the bar
          const air = clamp(-y / 420); g.save(); g.globalAlpha = 0.42 * (1 - air) * (t < T.go ? 1 : 0); g.fillStyle = '#05060c'; g.beginPath(); g.ellipse(x + 6, ground - 3, 132 * (1 + air * 0.3) * wide, 11, 0, 0, 7); g.fill(); g.restore();

          const place = () => { g.translate(x, ground + y); g.rotate(turn); g.scale(wide, tall); };
          const lidOn = t < T.pop || t > T.shut;
          g.save(); place(); cell(box, 'back'); g.restore();
          if (!lidOn) {                                                                         // warm light from inside while it is open
            const glow = smooth((t - T.pop) / 0.12) * (1 - smooth((t - T.duck) / 0.4));
            g.save(); place(); g.globalAlpha = 0.85 * glow; g.globalCompositeOperation = 'lighter';
            const gr = g.createRadialGradient(0, box.rim, 8, 0, box.rim, 210); gr.addColorStop(0, 'rgba(255,196,96,.75)'); gr.addColorStop(0.45, 'rgba(255,150,60,.22)'); gr.addColorStop(1, 'rgba(255,120,40,0)');
            g.fillStyle = gr; g.fillRect(-230, box.rim - 220, 460, 300); g.restore();
          }
          const r = up(t);
          if (!lidOn && r > 0.02) {
            g.save(); place();
            // nobody shows below the edge of the box except in its opening
            g.beginPath(); g.rect(-900, -1400, 1800, 1400 + box.rim + 4); g.rect(-box.open, box.rim, 2 * box.open, 60); g.clip();
            const thin = t < T.duck ? mix(0.55, 1, smooth(r / 0.75)) : mix(0.5, 1, smooth(r));
            const stretch = t < T.say ? 1 + 0.10 * (r - 1) : 1;
            g.translate(0, box.rim + 34 + (1 - r) * doll.tall);
            const nod = t > T.say && t < T.done ? 0.012 * Math.sin((t - T.say) * 7.5) : 0;
            g.rotate(nod + 0.05 * Math.sin((t - T.pop) * 9) * Math.exp(-2.6 * Math.max(0, t - T.pop)) * (t > T.pop ? 1 : 0));
            g.scale(thin, stretch); cell(doll, face(t)); g.restore();
          }
          g.save(); place(); cell(box, 'front'); if (lidOn) cell(box, 'lid'); g.restore();
          // the lid: up and away, and back down when it is time
          if (!lidOn) {
            const u = t - T.pop; const f = T.shut - t;
            g.save();
            if (f < 0.34) { g.translate(x, ground + box.lid - 0.5 * GRAVITY * 1.6 * f * f - 260 * f); g.rotate(-0.9 * f); cell(box, 'sit'); } else {
              const n = ['t1', 't2', 't3', 't4'][Math.floor(u * 11) % 4];
              g.translate(x + 60 * u, ground + box.lid - 2350 * u + 0.5 * 2300 * u * u); g.rotate(u * 2.2); if (u < 1) cell(box, u < 0.09 ? 'sit' : n);
            }
            g.restore();
          }
          // what flies out with them
          const p = t - T.pop;
          if (p > 0 && p < 2.4) {
            for (const b of bits) {
              const drag = (1 - Math.exp(-1.7 * p)) / 1.7; const bx = x + b.vx * drag; const by = ground + box.rim + b.vy * drag + 470 * p * p;
              if (by > H + 30) continue;
              g.save(); g.translate(bx, by); g.rotate(b.r + b.w * p); g.globalAlpha = 1 - smooth((p - 1.6) / 0.8); g.fillStyle = b.c;
              if (b.star) star(b.s); else { g.scale(1, Math.cos(p * 9 + b.r)); g.fillRect(-b.s / 2, -b.s / 3, b.s, b.s * 0.66); }
              g.restore();
            }
          }
          if (t > T.say - 0.12 && t < T.duck + 0.1) words(ground + (box.rim + 34) - doll.tall - 26, spring(t - T.say + 0.12, 15, 0.55) * (1 - smooth((t - T.duck + 0.02) / 0.12)));
        });
      } finally { box.bmp.close(); doll.bmp.close(); }
    }

    // Once a show, during the countdown, a small present hops up next to a card that says how to get one (overlay.js asks
    // for it). Both stay inside the empty strip under the countdown's ticker (.is-hint in overlay.css).
    async function hint() {
      const box = await sheet('box'); const floor = Math.round(third.getBoundingClientRect().bottom); const secs = 9; const small = 0.33;
      const ctx = audio();
      if (ctx) { const t = ctx.currentTime + 0.02; const to = pan(ctx, -0.45, 1); thud(ctx, to, t + 0.95, 0.22, 170); [2.6, 2.74, 5.8, 5.94].forEach((d, i) => shake(ctx, to, t + d, 0.03, 70 + i)); }
      try {
        await film(secs, (t) => {
          const gone = t < 1 ? 1 - smooth((t - 0.5) / 0.45) : smooth((t - secs + 0.55) / 0.4); // 1: off screen on the left
          const y = -34 * Math.sin(Math.PI * gone) - (t > 0.95 ? 9 * Math.abs(Math.sin((t - 0.95) * 11)) * Math.exp(-5 * (t - 0.95)) : 0);
          const jig = [2.6, 5.8].reduce((a, at) => a + (t > at && t < at + 0.45 ? Math.sin((t - at) * 48) * 0.06 : 0), 0);
          g.save(); g.translate(117 - 260 * gone, floor + y); g.rotate(jig - 0.3 * gone); g.scale(small, small); cell(box, 'back'); cell(box, 'front'); cell(box, 'lid'); g.restore();
        });
      } finally { box.bmp.close(); }
    }

    function star(s) { g.beginPath(); for (let i = 0; i < 10; i += 1) { const a = i * Math.PI / 5 - Math.PI / 2; const q = i % 2 ? s * 0.45 : s; g.lineTo(Math.cos(a) * q, Math.sin(a) * q); } g.closePath(); g.fill(); }

    // which mouth fits the sound: quiet, a little open, wide, round. Fifteen pictures a second, like a puppet.
    function lips(buf) {
      const RATE = 15;
      const shut = (t) => (t % 2.9 > 2.72 ? 'blink' : 'a_n');
      if (!buf) return (t) => (Math.floor(t * 7) % 2 ? 'a_a' : shut(t));
      const d = buf.getChannelData(0); const hop = buf.sampleRate / RATE; const n = Math.ceil(d.length / hop);
      const loud = []; const dark = [];
      for (let i = 0; i < n; i += 1) {
        let e = 0; let z = 0; const a = Math.floor(i * hop); const b = Math.min(d.length, Math.floor(a + hop));
        for (let j = a + 1; j < b; j += 1) { e += d[j] * d[j]; if ((d[j] > 0) !== (d[j - 1] > 0)) z += 1; }
        loud.push(Math.sqrt(e / Math.max(1, b - a))); dark.push(z / Math.max(1, b - a) * buf.sampleRate / 2);
      }
      const top = [...loud].sort((a, b) => a - b)[Math.floor(n * 0.92)] || 1;
      const open = loud.map((v) => v / top);
      // they turn their head at the longest breath in the line
      let turn = Infinity; let run = 0; let best = 1;
      open.forEach((v, i) => { run = v < 0.12 ? run + 1 : 0; if (run > best && i > 5 && i < n - 6) { best = run; turn = i; } });
      return (t) => {
        const i = clamp(Math.floor(t * RATE), 0, n - 1); const side = i > turn ? 'b' : 'a';
        if (open[i] < 0.14) return t > 0.3 && side === 'a' && best > 3 && i > turn - best && i < turn ? 'blink' : `${side}_n`;
        if (open[i] < 0.45) return `${side}_a`;
        return `${side}_${dark[i] < 520 ? 'o' : 'b'}`;
      };
    }

    // what they say, on a card over their head (the show's own captions have the middle)
    function bubble(name, text) {
      const font = (px) => `${px}px "Archivo Black", system-ui, sans-serif`;
      const size = text.length < 16 ? 50 : 37; const max = 540; const lines = [];
      g.font = font(size);
      for (const w of text.split(' ')) { const l = lines.length ? `${lines[lines.length - 1]} ${w}` : w; if (lines.length && g.measureText(l).width <= max) lines[lines.length - 1] = l; else lines.push(w); }
      const wide = Math.max(...lines.map((l) => g.measureText(l).width)) + 52; const step = size * 1.2; const high = lines.length * step + 36;
      return (bottom, k) => {
        if (k <= 0.02) return;
        const x0 = 64; const tip = BOX_X + 6;
        g.save(); g.translate(tip, bottom); g.rotate(-0.018); g.scale(k, k); g.translate(-tip, 0);
        g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 22; g.shadowOffsetY = 9;
        g.fillStyle = '#ece6d6'; g.strokeStyle = '#17181d'; g.lineWidth = 6; g.lineJoin = 'round';
        const card = () => { g.beginPath(); g.roundRect(x0, -high - 22, wide, high, 18); };
        const tail = () => { g.beginPath(); g.moveTo(tip - 20, -25); g.lineTo(tip - 2, 4); g.lineTo(tip + 18, -25); };
        card(); g.fill(); g.shadowColor = 'transparent'; g.stroke(); tail(); g.fill(); g.stroke();
        g.fillStyle = '#ece6d6'; g.fillRect(tip - 19, -31, 36, 9);
        g.fillStyle = '#17181d'; g.font = font(size); g.textBaseline = 'middle'; lines.forEach((l, i) => g.fillText(l, x0 + 26, -high - 22 + 18 + step * (i + 0.52)));
        g.font = font(20); const tw = g.measureText(name.toUpperCase()).width + 24; g.fillStyle = '#d83a26'; g.beginPath(); g.roundRect(x0 + 20, -high - 22 - 19, tw, 32, 8); g.fill(); g.fillStyle = '#fff'; g.fillText(name.toUpperCase(), x0 + 32, -high - 22 - 2);
        g.restore();
      };
    }

    // ---- the sleigh: a shopping cart on runners, pulled by Strawman's crows. Then he walks it back. ----
    // Jingle Bells (J. Pierpont, 1857), the two halves of the chorus: [note, beats]
    const OUT = [[76, 1], [76, 1], [76, 2], [76, 1], [76, 1], [76, 2], [76, 1], [79, 1], [72, 1.5], [74, 0.5], [76, 4]];
    const BACK = [[77, 1], [77, 1], [77, 1.5], [77, 0.5], [77, 1], [76, 1], [76, 1], [76, 0.5], [76, 0.5], [79, 1], [79, 1], [77, 1], [74, 1], [72, 4]];
    async function bells(fx) {
      const [cart, crow] = await Promise.all([sheet('cart'), sheet('crow')]);
      const FLY = 6.2; const GAP = 0.6; const HOME = 6.8; const back = FLY + GAP; const end = back + HOME;
      const LONG = 900;                                           // from the tail of the runners to the first beak
      const ctx = audio();
      if (ctx) {
        const t = ctx.currentTime + 0.02;
        const run = (at, secs, tune, beat, from, vol) => {
          const to = pan(ctx, (p) => { p.setValueAtTime(-from * 0.85, at); p.linearRampToValueAtTime(from * 0.85, at + secs); }, 1);
          const env = ctx.createGain(); env.gain.setValueAtTime(0.0001, at); env.gain.exponentialRampToValueAtTime(1, at + 0.9); env.gain.setValueAtTime(1, at + secs - 1); env.gain.exponentialRampToValueAtTime(0.0001, at + secs); env.connect(to);
          for (let i = 0; i * beat / 2 < secs - 0.1; i += 1) shake(ctx, env, at + i * beat / 2, (i % 2 ? 0.045 : 0.085) * vol, i + from * 50);
          let b = at + 0.45; for (const [n, len] of tune) { glock(ctx, to, b, note(n + 12), 0.17 * vol); glock(ctx, to, b, note(n), 0.12 * vol); b += len * beat; }
        };
        run(t, FLY, OUT, 0.32, 1, 1); run(t + back, HOME, BACK, 0.35, -1, 0.8);
      }
      setTimeout(() => { thirdText.innerHTML = `<b>And he brings</b>the cart back`; }, back * 1000);
      const dust = Array.from({ length: 64 }, (_, i) => ({ at: i * 0.085, s: mix(4, 13, rnd(i * 3)), dx: mix(-70, 20, rnd(i * 5)), dy: mix(-24, 60, rnd(i * 7)), y: mix(-150, 20, rnd(i * 9)), c: i % 3 ? '#ffffff' : '#ffd166' }));
      const pass = (t, secs, loaded) => {
        const at = (s) => ({ x: mix(-LONG * 0.72, W + 210, s / secs), y: 352 - 30 * Math.sin(Math.PI * clamp(s / secs)) + 8 * Math.sin(s * 3.1) });
        const p = at(t); const tilt = -0.035 * Math.cos(Math.PI * clamp(t / secs)) + 0.018 * Math.sin(t * 3.1 + 0.8);
        // sparks and snow off the runners
        for (const d of dust) {
          const a = t - d.at; if (a < 0 || a > 1.5 || d.at > secs) continue;
          const q = at(d.at); const k = 1 - a / 1.5;
          g.save(); g.translate(q.x - 120 + d.dx * a, q.y + d.y + d.dy * a + 26 * a * a); g.globalAlpha = 0.9 * k; g.fillStyle = d.c;
          if (d.c === '#ffd166') { g.rotate(a * 3); star(d.s * k); } else { g.beginPath(); g.arc(0, 0, d.s * 0.6 * (0.6 + 0.4 * k), 0, 7); g.fill(); }
          g.restore();
        }
        const birds = [0, 1, 2].map((i) => ({ x: p.x + 262 + i * 152, y: p.y - 92 - i * 16 + 13 * Math.sin(t * 5.2 + i * 1.7), i }));
        // the reins: red cord with a little bell now and then
        const hook = { x: p.x + 82, y: p.y - 52 };
        for (const b of birds) {
          const e = { x: b.x + 14, y: b.y + 12 }; const c = { x: (hook.x + e.x) / 2, y: Math.max(hook.y, e.y) + 26 - b.i * 5 };
          g.lineWidth = 5; g.lineCap = 'round'; g.strokeStyle = '#7d1409'; g.beginPath(); g.moveTo(hook.x, hook.y + 2); g.quadraticCurveTo(c.x, c.y + 2, e.x, e.y + 2); g.stroke();
          g.lineWidth = 3; g.strokeStyle = '#e2452f'; g.beginPath(); g.moveTo(hook.x, hook.y); g.quadraticCurveTo(c.x, c.y, e.x, e.y); g.stroke();
          for (let j = 1; j < 4 + b.i; j += 1) { const u = j / (4 + b.i); const v = 1 - u; g.fillStyle = '#f0b429'; g.beginPath(); g.arc(v * v * hook.x + 2 * u * v * c.x + u * u * e.x, v * v * hook.y + 2 * u * v * c.y + u * u * e.y + 6, 5.5, 0, 7); g.fill(); }
        }
        const FLAP = ['w0', 'w1', 'w2', 'w3', 'w2', 'w1'];
        for (const b of birds) { g.save(); g.translate(b.x, b.y); g.rotate(-0.05 + 0.05 * Math.sin(t * 5.2 + b.i)); cell(crow, FLAP[Math.floor(t * (loaded ? 15 : 12) + b.i * 2) % 6]); g.restore(); }
        g.save(); g.translate(p.x, p.y); g.rotate(tilt); cell(cart, loaded ? (Math.floor(t * 2.6) % 2 ? 'out2' : 'out1') : 'back'); g.restore();
      };
      try {
        await film(end, (t) => {
          if (t < FLY) pass(t, FLY, true);
          else if (t > back) { g.save(); g.translate(W, 0); g.scale(-1, 1); pass(t - back, HOME, false); g.restore(); }
        });
      } finally { cart.bmp.close(); crow.bmp.close(); }
    }

    // ---- snow: its own layer over the show, so everything else keeps playing under it ----
    const SNOW = { fall: 78, clear: 9 };
    let sky = null;
    let until = 0;
    function flakes() {
      const paper = Array.from({ length: 5 }, (_, i) => {          // paper stars, cut six times round
        const c = document.createElement('canvas'); c.width = c.height = 96; const p = c.getContext('2d'); p.translate(48, 48);
        const arms = []; for (let j = 0; j < 4; j += 1) arms.push([mix(9, 40, (j + 0.5) / 4), mix(5, 15, rnd(i * 13 + j * 3)) * (1 - j * 0.14)]);
        p.strokeStyle = p.fillStyle = '#fff'; p.lineCap = 'round';
        for (let s = 0; s < 6; s += 1) { p.save(); p.rotate(s * Math.PI / 3); p.lineWidth = 6.5; p.beginPath(); p.moveTo(0, 0); p.lineTo(41, 0); p.stroke(); p.lineWidth = 5; for (const [r, l] of arms) { p.beginPath(); p.moveTo(r + l * 0.7, l); p.lineTo(r, 0); p.lineTo(r + l * 0.7, -l); p.stroke(); } p.restore(); }
        p.beginPath(); p.arc(0, 0, 8 + 4 * rnd(i), 0, 7); p.fill();
        return c;
      });
      const soft = document.createElement('canvas'); soft.width = soft.height = 48; const s = soft.getContext('2d'); const gr = s.createRadialGradient(24, 24, 2, 24, 24, 23); gr.addColorStop(0, '#fff'); gr.addColorStop(0.45, 'rgba(255,255,255,.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); s.fillStyle = gr; s.fillRect(0, 0, 48, 48);
      const all = [];
      const add = (n, size, speed, alpha, pic) => { for (let i = 0; i < n; i += 1) { const q = all.length + 1; const v = mix(speed[0], speed[1], rnd(q * 3)); all.push({ q, s: mix(size[0], size[1], rnd(q * 5)), v, lap: (H + 140) / v, first: rnd(q * 7) * (H + 140) / v, a: alpha, sway: mix(14, 60, rnd(q * 11)), w: mix(0.35, 0.9, rnd(q * 13)), spin: mix(-0.7, 0.7, rnd(q * 17)), pic: pic(i) }); } };
      add(130, [5, 10], [62, 105], 0.75, () => soft); add(62, [11, 21], [110, 165], 0.88, () => soft); add(17, [34, 58], [150, 205], 0.92, (i) => paper[i % 5]);
      return all;
    }
    // the drift along the bottom edge: low enough to stay out of the captions
    const bank = (x) => 0.52 + 0.24 * Math.sin(x * 0.0043 + 1.1) + 0.14 * Math.sin(x * 0.0117 + 4) + 0.07 * Math.sin(x * 0.031);
    function snowfall() {
      const c = document.createElement('canvas'); c.width = W; c.height = H; c.className = 'fx-canvas'; stage.insertBefore(c, canvas.nextSibling);
      const s = c.getContext('2d'); const all = flakes(); const t0 = performance.now(); sky = c;
      (function tick(now) {
        const t = Math.max(0, (now - t0) / 1000); const stop = until; const over = t - stop;
        s.clearRect(0, 0, W, H);
        if (over > SNOW.clear) { c.remove(); sky = null; return; }
        const wind = 26 * Math.sin(t * 0.21) + 14 * Math.sin(t * 0.57 + 2);
        for (const f of all) {
          const u = t - f.first; if (u < 0) continue;
          const lap = Math.floor(u / f.lap); const v = u - lap * f.lap;
          if (f.first + lap * f.lap > stop) continue;                                          // no new flakes once it is over
          const x = ((rnd(f.q * 19 + lap * 7.7) * (W + 240) + wind * v * 0.6 + f.sway * Math.sin(v * f.w * 2 + f.q)) % (W + 240) + W + 240) % (W + 240) - 120; const y = -70 + v * f.v;
          s.globalAlpha = f.a; if (f.s < 30) s.drawImage(f.pic, x - f.s / 2, y - f.s / 2, f.s, f.s);
          else { s.save(); s.translate(x, y); s.rotate(v * f.spin + f.q); s.scale(1, mix(0.62, 1, Math.abs(Math.cos(v * 0.8 + f.q)))); s.drawImage(f.pic, -f.s / 2, -f.s / 2, f.s, f.s); s.restore(); }
        }
        const deep = 46 * smooth(t / (SNOW.fall * 0.8)) * (1 - smooth(over / SNOW.clear));
        if (deep > 0.5) {
          s.globalAlpha = 0.96; const gr = s.createLinearGradient(0, H - 46, 0, H); gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#c9d8ea'); s.fillStyle = gr; s.beginPath(); s.moveTo(0, H);
          for (let x = 0; x <= W; x += 16) s.lineTo(x, H - deep * bank(x)); s.lineTo(W, H); s.fill();
        }
        // and a little on the card with the viewer's name, whenever it is out
        const lay = 15 * smooth(t / 14) * (1 - smooth(over / SNOW.clear));
        if (lay > 1 && third.classList.contains('is-on')) {
          const r = third.getBoundingClientRect(); const n = Math.round(r.width / 9);
          s.globalAlpha = 1; s.fillStyle = '#f4f8fd'; s.beginPath(); s.moveTo(r.left + 5, r.top + 5);
          for (let i = 0; i <= n; i += 1) { const u = i / n; s.lineTo(r.left + 5 + (r.width - 10) * u, r.top + 3 - lay * Math.sin(Math.PI * clamp(u, 0.02, 0.98)) ** 0.35 * (0.72 + 0.28 * Math.sin(u * 17 + 1) * Math.sin(u * 7))); }
          s.lineTo(r.right - 5, r.top + 5); s.fill();
        }
        s.globalAlpha = 1; requestAnimationFrame(tick);
      })(t0);
      return t0;
    }
    let began = 0;
    async function snow() {
      if (sky) until = (performance.now() - began) / 1000 + SNOW.fall; else { until = SNOW.fall; began = snowfall(); }
      const ctx = audio();
      if (ctx) {
        const t = ctx.currentTime + 0.05; const to = pan(ctx, 0, 1);
        const n = noise(ctx, 7); const b = ctx.createBiquadFilter(); const e = ctx.createGain(); b.type = 'bandpass'; b.Q.value = 0.9; b.frequency.setValueAtTime(320, t); b.frequency.linearRampToValueAtTime(760, t + 3); b.frequency.linearRampToValueAtTime(300, t + 7);
        e.gain.setValueAtTime(0.0001, t); e.gain.linearRampToValueAtTime(0.15, t + 2.6); e.gain.linearRampToValueAtTime(0.0001, t + 6.9); n.connect(b); b.connect(e); e.connect(to); n.start(t);
        // our own few notes, falling like the snow does
        [[88, 0.3], [83, 0.75], [86, 1.2], [79, 1.65], [81, 2.35], [76, 2.8], [79, 3.25], [72, 3.95], [84, 4.7]].forEach(([k, d], i) => glock(ctx, pan(ctx, i % 2 ? 0.45 : -0.45, 1), t + d, note(k), 0.13));
      }
      await wait(5200);                                            // the bar says who it was, then the show goes on in the snow
    }

    // have the files here before anybody asks
    setTimeout(() => { for (const s of Object.keys(SHEETS)) file(`${s}.webp`).catch(() => {}); for (const w of Object.keys(LINES)) LINES[w].forEach((_, i) => file(`${w}-${i + 1}.ogg`).catch(() => {})); }, 2500);
    return { present, bells, snow, hint };
  };
})();
