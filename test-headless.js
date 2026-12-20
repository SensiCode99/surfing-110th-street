/* Surfing at 110th Street — headless smoke + behavior tests.
   Loads the game's <script> from index.html into a Node vm with DOM/canvas
   stubs and drives real frames through the captured rAF callback.
   Covers the remaster work for issue #2: working icons + pinch-zoom lock,
   and distance-unlocked progression (jetty rocks at 300 yd, dolphins at
   600 yd) on top of the original pocket/trick loop.
   Run: node test-headless.js   (exit code 0 = all checks passed) */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const readme = fs.readFileSync(path.join(__dirname, 'README.md'), 'utf8');
const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const src = blocks.sort((a, b) => b.length - a.length)[0];
if (!src || src.length < 10000) { console.error('FAIL: game script not found'); process.exit(1); }

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('FAIL  ' + name); }
}
function section(name, fn) {
  try { fn(); }
  catch (e) { failed++; console.log('FAIL  [' + name + '] threw: ' + (e && e.message)); }
}

function gradStub() { return { addColorStop() {} }; }
function ctxStub() {
  return new Proxy({}, {
    get(t, k) {
      if (k === 'createLinearGradient' || k === 'createRadialGradient') return gradStub;
      if (k === 'measureText') return () => ({ width: 10 });
      if (k === 'canvas') return null;
      if (typeof k === 'string' && !(k in t)) t[k] = function () {};
      return t[k];
    },
    set(t, k, v) { t[k] = v; return true; }
  });
}
function elStub() {
  return {
    style: {}, textContent: '', value: '', disabled: false, onclick: null,
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); },
      toggle(c) { this._s.has(c) ? this._s.delete(c) : this._s.add(c); }
    },
    setAttribute() {}, appendChild() {}, addEventListener() {},
    getContext: () => ctxStub(),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 768, height: 432 })
  };
}

function loadGame() {
  const winListeners = {}, docListeners = {}, canvasListeners = {};
  const store = {};
  const els = {};
  const canvas = elStub();
  canvas.addEventListener = (type, fn) => { (canvasListeners[type] = canvasListeners[type] || []).push(fn); };
  els['game'] = canvas;
  const doc = {
    hidden: false,
    getElementById: id => (els[id] = els[id] || elStub()),
    createElement: () => elStub(),
    addEventListener: (type, fn) => { (docListeners[type] = docListeners[type] || []).push(fn); },
    body: elStub()
  };
  let rafCb = null;
  const sandbox = {
    console, Math, JSON, Date, Blob,
    setInterval, clearInterval, setTimeout, clearTimeout,
    performance: { now: () => Date.now() },
    localStorage: {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    },
    navigator: {},
    document: doc,
    requestAnimationFrame: cb => { rafCb = cb; },
    addEventListener: (type, fn) => { (winListeners[type] = winListeners[type] || []).push(fn); }
    // AudioContext deliberately absent: AU must degrade silently.
    // fetch deliberately absent: the tracker must no-op.
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.module = { exports: {} };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'surfing-110th-script.js' });
  return {
    api: sandbox.module.exports,
    winListeners, docListeners, canvasListeners,
    _ts: 0,
    frames(n, stepMs) {
      for (let i = 0; i < n; i++) {
        const cb = rafCb; rafCb = null;
        if (!cb) throw new Error('rAF chain broke at frame ' + i);
        this._ts += (stepMs || 16.7);
        cb(this._ts);
      }
    },
    key(code) { (docListeners.keydown || []).forEach(fn => fn({ code, preventDefault() {}, target: null })); },
    keyup(code) { (docListeners.keyup || []).forEach(fn => fn({ code, preventDefault() {}, target: null })); }
  };
}

/* Autoplayer: hold the pocket (and optionally keep the water clear of items
   so a long ride survives to the distance being tested). */
function ride(G, A, frames, clearItems) {
  for (let i = 0; i < frames; i++) {
    const st = A.state;
    if (st.gameState !== 'playing') break;
    const diff = st.pocketPos - st.surfer.facePos;
    A.setMove(diff > 0.02 ? 1 : diff < -0.02 ? -1 : 0);
    if (clearItems) st.items.length = 0;
    G.frames(1);
  }
  A.setMove(null);
}
function rideUntil(G, A, yd, maxFrames) {
  let i = 0;
  while (A.state.gameState === 'playing' && A.distYd() < yd && i < maxFrames) {
    ride(G, A, 30, true);
    i += 30;
  }
}

/* ---------------- static checks: icons, viewport, docs ---------------- */
console.log('— static —');
check('viewport locks pinch zoom (user-scalable=no)', /name="viewport"[^>]*user-scalable=no/.test(html));
check('no dead favicon.ico reference', !html.includes('href="favicon.ico"'));
check('no dead favicon.png reference', !html.includes('href="favicon.png"'));
check('no dead apple-touch-icon.png reference', !html.includes('href="apple-touch-icon.png"'));
check('favicon.svg is linked', html.includes('rel="icon" type="image/svg+xml" href="favicon.svg"'));
check('favicon.svg exists and is an SVG',
  fs.existsSync(path.join(__dirname, 'favicon.svg')) &&
  fs.readFileSync(path.join(__dirname, 'favicon.svg'), 'utf8').includes('<svg'));
check('og.png serves as the raster icon fallback', html.includes('rel="apple-touch-icon"') && html.includes('href="og.png"'));
check('start screen teaches the jetty + dolphins', html.includes('jetty rocks 🪨 sit') && html.includes('dolphins 🐬 cruise by'));
check('hint line documents both unlocks', /id="hint">[^<]*300 yd[^<]*600 yd/.test(html));
check('README documents rocks and dolphins', readme.includes('🪨') && readme.includes('🐬'));
check('README documents the down-the-beach progression', readme.includes('Down the beach'));

/* ---------------- instance 1: the core loop ---------------- */
console.log('— main instance —');
const G = loadGame();
const A = G.api;
section('exports', () => {
  check('exports present', !!A && typeof A.resetGame === 'function' && typeof A.update === 'function');
  check('unlock distances exported (300 / 600)', A.ROCK_UNLOCK_YD === 300 && A.DOLPHIN_UNLOCK_YD === 600);
  check('rock is a hazard, low-face def', A.HAZARDS.rock === true && !!A.ITEM_DEF.rock);
  check('dolphin def: +100 pickup', A.POINTS.dolphin === 100 && !!A.ITEM_DEF.dolphin);
});

G.frames(30);
check('boots to menu with zero errors', A.state.gameState === 'menu');
G.key('Space');
check('Space paddles out', A.state.gameState === 'playing');
G.frames(30);
check('distance accrues', A.state.distPx > 0);

section('trick gating', () => {
  // The surfer starts in the pocket, so a little STYLE is already banked —
  // what matters is that it is below the trick cost.
  check('style starts below the trick cost', A.state.surfer.style < A.TRICK_COST);
  const s0 = A.state.scorePts, st0 = A.state.surfer.style;
  check('trick refused below 60% STYLE', A.doTrick() === false);
  check('refused trick costs nothing', A.state.scorePts === s0 && A.state.surfer.style === st0);
});

section('movement', () => {
  const f0 = A.state.surfer.facePos;
  A.setMove(-1); G.frames(30);
  const fUp = A.state.surfer.facePos;
  check('holding up climbs the face', fUp < f0 - 0.1);
  A.setMove(1); G.frames(30);
  check('holding down drops down the face', A.state.surfer.facePos > fUp + 0.1);
  A.setMove(null);
});

section('pocket charges style; trick spends it', () => {
  ride(G, A, 300, false);
  check('riding the pocket charges STYLE past 60%', A.state.surfer.style >= 60);
  const s0 = A.state.scorePts, st0 = A.state.surfer.style;
  check('trick fires at 60%+ STYLE', A.doTrick() === true);
  check('trick pays exactly +150', A.state.scorePts - s0 === A.TRICK_POINTS);
  check('trick spends exactly the STYLE cost', st0 - A.state.surfer.style === A.TRICK_COST);
});

section('pickups and classic hazards', () => {
  const s0 = A.state.scorePts;
  A.spawnItem('star', A.state.surfer.facePos, A.SURFER_X);
  A.update(1 / 60);
  const gain = A.state.scorePts - s0;
  check('star pickup pays +50 (plus ride points)', gain > 49 && gain < 53);
  A.spawnItem('jelly', A.state.surfer.facePos, A.SURFER_X);
  A.update(1 / 60);
  check('jellyfish still ends the ride', A.state.gameState === 'choice' && A.state.lastCause === 'jelly');
  G.key('Space');
  check('Space paddles back out', A.state.gameState === 'playing');
});

section('pause freeze', () => {
  G.frames(20);
  const d0 = A.state.distPx, s0 = A.state.scorePts, t0 = A.state.simTime;
  G.key('KeyP');
  check('P pauses', A.state.paused === true);
  G.frames(60);
  check('distance, score and clock are frozen while paused',
    A.state.distPx === d0 && A.state.scorePts === s0 && A.state.simTime === t0);
  G.key('KeyP');
  check('P resumes', A.state.paused === false);
  G.frames(20);
  check('distance runs again after resume', A.state.distPx > d0);
});

/* ---------------- instance 2: the new water ---------------- */
console.log('— unlocks instance —');
const G2 = loadGame();
const B = G2.api;
G2.frames(5);
G2.key('Space');
check('second instance playing', B.state.gameState === 'playing');

section('jetty rock placement + bite', () => {
  B.setDistPx(300 * B.PX_PER_YD);
  let allLow = true;
  for (let i = 0; i < 20; i++) {
    B.state.items.length = 0;
    B.spawnItem('rock');
    const rock = B.state.items[B.state.items.length - 1];
    if (!rock || rock.facePos < 0.80 || rock.facePos > 0.95) allLow = false;
  }
  check('spawned jetty rocks always sit low (0.80–0.95)', allLow);
  B.state.items.length = 0;
  B.spawnItem('rock', B.state.surfer.facePos, B.SURFER_X);
  B.update(1 / 60);
  check('a jetty rock ends the ride', B.state.gameState === 'choice' && B.state.lastCause === 'rock');
  G2.key('Space');
  check('paddled back out after the rocks', B.state.gameState === 'playing');
});

section('dolphin drift + pickup', () => {
  B.state.items.length = 0;
  B.spawnItem('dolphin', 0.5, B.W + 50);
  const d = B.state.items[B.state.items.length - 1];
  check('dolphin remembers its cruise line', d.baseFacePos === 0.5);
  let maxDev = 0, inBounds = true;
  for (let i = 0; i < 120; i++) {
    B.update(1 / 60);
    maxDev = Math.max(maxDev, Math.abs(d.facePos - 0.5));
    if (d.facePos < 0.05 || d.facePos > 0.97) inBounds = false;
    if (B.state.gameState !== 'playing') break;
  }
  check('dolphin cruises off its line (drift > 0.05)', maxDev > 0.05);
  check('dolphin stays on the face while cruising', inBounds);
  // Meet one: pin its cruise phase so it is on the surfer's line this frame.
  B.state.items.length = 0;
  const s0 = B.state.scorePts;
  B.spawnItem('dolphin', B.state.surfer.facePos, B.SURFER_X);
  const d2 = B.state.items[B.state.items.length - 1];
  d2.phase = -B.state.simTime * 1.4;
  B.update(1 / 60);
  const gain = B.state.scorePts - s0;
  check('meeting a dolphin pays +100 (plus ride points)', gain > 99 && gain < 103);
});

/* ---------------- instance 3: pool gating + callouts ---------------- */
console.log('— gating instance —');
const G3 = loadGame();
const C = G3.api;
G3.frames(5);
G3.key('Space');

function spawnKinds(api, n) {
  api.state.items.length = 0;
  for (let i = 0; i < n; i++) api.spawnItem();
  return new Set(api.state.items.map(it => it.kind));
}
section('spawn pool gating', () => {
  C.setDistPx(0);
  const early = spawnKinds(C, 240);
  check('before 300 yd only the classic four spawn',
    [...early].every(k => ['star', 'shell', 'jelly', 'shark'].includes(k)));
  C.setDistPx(350 * C.PX_PER_YD);
  const mid = spawnKinds(C, 240);
  check('jetty rocks join the pool at 300 yd+', mid.has('rock'));
  check('dolphins still locked at 350 yd', !mid.has('dolphin'));
  C.setDistPx(650 * C.PX_PER_YD);
  const late = spawnKinds(C, 240);
  check('dolphins join the pool at 600 yd+', late.has('dolphin'));
  check('jetty rocks still spawn late', late.has('rock'));
});

section('unlock callouts fire once, in order', () => {
  C.resetGame();
  rideUntil(G3, C, 300, 4000);
  check('crossing 300 yd fires the jetty callout', C.state.rockWarned === true);
  check('dolphin callout has not fired yet', C.state.dolphinWarned === false);
  rideUntil(G3, C, 600, 6000);
  check('crossing 600 yd fires the dolphin callout', C.state.dolphinWarned === true);
  check('still alive after the long ride', C.state.gameState === 'playing');
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
