// Muster client: menus, race pick, solo vs the CPU (offline), online 1v1 over
// the lockstep relay (a CPU commands an empty side), watching two CPUs, the
// isometric battlefield, and the planning interface: hand, plan queue with
// fizzle preview, map targeting, the draft, deck viewer and Ready.
import {
  createApp, GameClient, identity, AccountWidget, LockstepSession, LocalLockstep, Texture, createTheme, defaultTheme,
  RoomList, drawOpenRooms,
} from '../lib/slop/index.js';
import { musterSim, P_PLAN, P_BATTLE, planCheck, keepOf, shrinesOf, incomeOf, unitCount, K_UNIT, dropOk } from './sim.js';
import { encode, NO_PICK, MAX_PLAYS } from './cmd.js';
import { CARDS } from './cards.js';
import {
  T, W, H, S, TICK_RATE, TICKS_PER_TURN, RACES, TEAM_COLORS, UNITS, ECON, MAX_ROUNDS, DIFFICULTY, ORDER_NAMES, STATUS,
} from './defs.js';
import { paintAtlas } from './art.js';
import { View, Fx, drawWorld, eventsToFx, sprite, shown, alphaHex, txt } from './render.js';

const theme = createTheme(defaultTheme, {
  colors: {
    panel: '#1b1712f2', panelBorder: '#e8c87a33', title: '#ffe3a0', text: '#efe6d2', dim: '#a89a80',
    button: '#3a3024', buttonHover: '#4a3e2e', buttonActive: '#2a2219', primary: '#c8962a', primaryHover: '#e0ac3c',
    primaryText: '#1b1408', focus: '#ffd27a', accent: '#e0ac3c', selection: '#c8962a55', field: '#120f0b',
  },
});
const app = await createApp({ clearColor: [0.07, 0.08, 0.06], theme });
const { ui, input, audio } = app;
const id = identity();
const client = new GameClient({ game: 'muster' });
const account = new AccountWidget(id);
const painted = paintAtlas();
const atlas = { tex: new Texture(app.gl, painted.canvas), sprites: painted.sprites };

/** @type {'connecting'|'menu'|'solo'|'lobby'|'how'|'account'|'game'} */
let screen = 'connecting';
let connectError = '', statusMsg = '', busy = false, joinCode = '';
const solo = { race: Number(localStorage.getItem('muster.race') ?? 0), foe: -1, difficulty: 1 };
let G = null, attract = null;

async function connect() {
  screen = 'connecting'; connectError = '';
  try { await id.me(); await client.connect(); screen = 'menu'; } catch (e) { connectError = e.message || String(e); }
}
async function act(fn) {
  if (busy) return;
  busy = true; statusMsg = '';
  try { await fn(); } catch (e) { statusMsg = e.message || String(e); }
  busy = false;
}
client.on('reconnecting', () => { statusMsg = 'Connection lost — reconnecting…'; });
client.on('open', () => { statusMsg = ''; });
client.on('room', (r) => {
  if (r) return;
  if (screen === 'lobby') screen = 'menu';
  if (G && G.kind === 'online' && !G.sess.state.over) endGame();
});
client.on('ls.start', (start) => startOnline(start));

// --- sound -----------------------------------------------------------------------------------------------

let lastHit = 0;
const sfx = {
  hit: (ranged) => { const n = performance.now(); if (n - lastHit < 60) return; lastHit = n; audio.noise({ duration: 0.03, volume: 0.025, freq: ranged ? 2400 : 1200 }); },
  die: () => audio.tone({ freq: 160, duration: 0.12, volume: 0.04, type: 'triangle', slide: 0.6 }),
  boom: () => audio.noise({ duration: 0.35, volume: 0.09, freq: 300 }),
  card: () => audio.tone({ freq: 660, duration: 0.06, volume: 0.05, type: 'triangle', slide: 1.3 }),
  cancel: () => audio.tone({ freq: 330, duration: 0.07, volume: 0.04, type: 'triangle', slide: 0.7 }),
  error: () => audio.tone({ freq: 170, duration: 0.14, volume: 0.06, type: 'square' }),
  ready: () => [0, 7].forEach((st, i) => audio.tone({ freq: 523 * 2 ** (st / 12), duration: 0.09, delay: i * 0.07, volume: 0.06, type: 'square' })),
  battle: () => [0, 4, 7, 12].forEach((st, i) => audio.tone({ freq: 392 * 2 ** (st / 12), duration: 0.1, delay: i * 0.08, volume: 0.07, type: 'square' })),
  plan: () => [12, 7].forEach((st, i) => audio.tone({ freq: 392 * 2 ** (st / 12), duration: 0.12, delay: i * 0.1, volume: 0.06, type: 'triangle' })),
  win: () => [0, 4, 7, 12, 16, 19, 24].forEach((st, i) => audio.tone({ freq: 523 * 2 ** (st / 12), duration: 0.16, delay: i * 0.1, volume: 0.08, type: 'square' })),
  lose: () => [7, 5, 3, 0].forEach((st, i) => audio.tone({ freq: 330 * 2 ** (st / 12), duration: 0.3, delay: i * 0.2, volume: 0.07, type: 'triangle' })),
};

// --- games -----------------------------------------------------------------------------------------------

function newGame(kind, sess, slot, names) {
  const g = {
    kind, sess, slot, team: slot >= 0 && slot < 2 ? slot : -1, names,
    view: new View(), fx: new Fx(),
    plan: [], draft: NO_PICK, aim: -1, sent: false, deckView: false, menu: false,
    msgs: [], drag: null, hover: null, result: null, reported: false, seenOver: false, fitted: false,
  };
  sess.on('tick', () => onTick(g));
  return g;
}
const viewTeam = (g) => (g.team >= 0 ? g.team : 0);

function startSolo() {
  localStorage.setItem('muster.race', String(solo.race));
  const seed = (Math.random() * 2 ** 32) >>> 0;
  const me = id.account ? id.account.name : 'You';
  const params = { seed, races: [solo.race, solo.foe], difficulty: solo.difficulty, humans: 1, plan: 0 };
  const sess = new LocalLockstep(musterSim, { params, slots: [{ slot: 0, id: 'me', name: me }], slot: 0, tickRate: TICK_RATE, ticksPerTurn: TICKS_PER_TURN });
  endGame();
  G = newGame('solo', sess, 0, [me]);
  pushMsg('Plan your first moves: pick cards from your hand, choose a draft card, then press Ready.', '#ffe3a0');
  screen = 'game';
}

function startWatch() {
  const seed = (Math.random() * 2 ** 32) >>> 0;
  const sess = new LocalLockstep(musterSim, { params: { seed, races: [-1, -1], difficulty: 1, humans: 0 }, slots: [], slot: -1, tickRate: TICK_RATE, ticksPerTurn: TICKS_PER_TURN });
  endGame();
  G = newGame('watch', sess, -1, []);
  screen = 'game';
}

function startOnline(start) {
  endGame();
  const sess = new LockstepSession(client, musterSim, start, { ticksPerTurn: TICKS_PER_TURN });
  G = newGame(start.slot < 0 ? 'spectate' : 'online', sess, start.slot, start.slots.map((s) => s.name));
  sess.on('desync', () => pushMsg('Desync detected — this match may not count.', '#ff8a5c'));
  sess.on('end', (res) => { if (G && G.sess === sess) G.result = res; });
  screen = 'game';
}

function endGame() {
  if (!G) return;
  G.sess.dispose();
  G = null;
}

function leaveGame() {
  const g = G;
  if (!g) return;
  const offline = g.kind === 'solo' || g.kind === 'watch';
  if (g.kind === 'online' && !g.sess.state.over) g.sess.send(encode.surrender());
  endGame();
  if (offline) screen = client.connected ? 'menu' : 'connecting';
  else act(async () => { await client.leaveRoom(); screen = 'menu'; });
}

function startAttract() {
  const seed = (Math.random() * 2 ** 32) >>> 0;
  const sess = new LocalLockstep(musterSim, { params: { seed, races: [-1, -1], difficulty: 1, humans: 0 }, slots: [], slot: -1, tickRate: TICK_RATE, ticksPerTurn: TICKS_PER_TURN });
  attract = newGame('attract', sess, -1, []);
}

function pushMsg(text, color = '#efe6d2') {
  if (!G) return;
  G.msgs.push({ text, color, t: app.time });
  if (G.msgs.length > 6) G.msgs.shift();
}

const nameOf = (g, team) => {
  const P = g.sess.state.players[team];
  if (P.ctrl >= 0 && g.names[P.ctrl]) return g.names[P.ctrl];
  return `CPU ${DIFFICULTY[g.sess.state.diff].name}`;
};

function onTick(g) {
  const s = g.sess.state, now = app.time, live = g === G;
  eventsToFx(s, g.fx, now, viewTeam(g), live ? sfx : null);
  if (!live) return;
  for (const ev of s.events) {
    if (ev.k === 'plan') {
      g.plan = []; g.draft = NO_PICK; g.aim = -1; g.sent = false;
      if (ev.round > 1) sfx.plan();
    } else if (ev.k === 'battle') {
      // Hand positions changed: the plan is spent.
      g.plan = []; g.aim = -1;
      sfx.battle();
      const mine = s.plays.filter((p) => p.team === g.team && !p.ok);
      for (const p of mine) pushMsg(`${CARDS[p.card].name} fizzled: ${p.reason}`, '#ff9a7a');
      const theirs = s.plays.filter((p) => p.team !== g.team && p.ok).map((p) => CARDS[p.card].name);
      if (g.team >= 0) pushMsg(theirs.length ? `Enemy played: ${theirs.join(', ')}` : 'The enemy played nothing.', TEAM_COLORS[1 - g.team]);
      g.revealAt = now;
    } else if (ev.k === 'left' && ev.team !== g.team) pushMsg(`${nameOf(g, ev.team)} left — the CPU takes command.`, '#ffe3a0');
    else if (ev.k === 'over' && !g.seenOver) {
      g.seenOver = true;
      if (g.team >= 0) (ev.winner === g.team ? sfx.win : sfx.lose)();
    }
  }
}

// --- the planning interface ----------------------------------------------------------------------------------

const RACE_FRAME = ['#d8b25a', '#7bd36a', '#a98cff'];
const TYPE_LABEL = { unit: 'UNIT', order: 'ORDER', tactic: 'TACTIC', meta: 'META' };
const TYPE_GLYPH = { order: '⚑', tactic: '✦', meta: '❖' };

function reqText(card) {
  return card.req.map((r) => (r.tag ? `${r.n > 1 ? r.n + ' ' : ''}${r.tag}` : r.units ? `${r.units} units` : `${r.shrines} shrine`)).join(', ');
}

/** Draw a card face. o: {dim, err, num, lift, glow} */
function drawCardFace(b, card, x, y, w, h, o = {}) {
  const k = w / 128, frame = card.race >= 0 ? RACE_FRAME[card.race] : '#b8c4d0';
  if (o.glow) b.rect(x - 4, y - 4, w + 8, h + 8, alphaHex(o.glow, 0.55), 12 * k);
  b.rect(x + 3, y + 5, w, h, '#00000066', 10 * k);
  b.gradientRect(x, y, w, h, '#2e281f', '#1a1611', 10 * k);
  b.rectOutline(x, y, w, h, frame, 2, 10 * k);
  // Art.
  const ax = x + 8 * k, ay = y + 26 * k, aw = w - 16 * k, ah = 58 * k;
  b.gradientRect(ax, ay, aw, ah, alphaHex(frame, 0.35), '#15120e', 4 * k);
  const sum = card.fx.find((f) => f.op === 'summon');
  if (sum) {
    sprite(b, atlas, `${sum.unit}_0`, ax + aw / 2, ay + ah + 2 * k, 0.9 * k, false);
    const n = card.fx.filter((f) => f.op === 'summon').reduce((a, f) => a + f.n, 0);
    if (n > 1) txt(b, `×${n}`, ax + aw - 4 * k, ay + ah - 6 * k, { size: 13 * k, weight: 900, align: 'right', color: '#ffffff' });
  } else txt(b, TYPE_GLYPH[card.type] || '✦', ax + aw / 2, ay + ah / 2 + 12 * k, { size: 34 * k, align: 'center', color: frame });
  // Cost and actions.
  b.circle(x + 13 * k, y + 13 * k, 11 * k, '#2a6ad8'); b.ring(x + 13 * k, y + 13 * k, 11 * k, '#bcd6ff', 1.5);
  txt(b, String(card.cost), x + 13 * k, y + 18 * k, { size: 14 * k, weight: 900, align: 'center', color: '#ffffff' });
  if (card.ap === 0) txt(b, 'FREE', x + 13 * k, y + 34 * k, { size: 8 * k, weight: 900, align: 'center', color: '#7fe3ff' });
  txt(b, card.name, x + w / 2 + 6 * k, y + 17 * k, { size: 11 * k, weight: 800, align: 'center', color: '#fff2d0', maxWidth: w - 34 * k });
  txt(b, `${TYPE_LABEL[card.type]} · ${card.race >= 0 ? RACES[card.race].short : 'Any'}`, x + w / 2, y + 96 * k, { size: 8.5 * k, weight: 800, align: 'center', color: frame });
  let ty = y + 108 * k;
  if (card.req.length) { txt(b, `Needs ${reqText(card)}`, x + w / 2, ty + 2 * k, { size: 9 * k, weight: 800, align: 'center', color: '#ffc870' }); ty += 12 * k; }
  txt(b, card.text, x + 8 * k, ty + 2 * k, { size: 9.5 * k, color: '#e8dcc4', maxWidth: w - 16 * k, lineHeight: 1.15 });
  if (o.dim) b.rect(x, y, w, h, '#00000088', 10 * k);
  if (o.err) {
    b.rect(x, y + h - 22 * k, w, 22 * k, '#7a1a14ee', 0);
    txt(b, o.err, x + w / 2, y + h - 8 * k, { size: 9 * k, weight: 800, align: 'center', color: '#ffd0c8', maxWidth: w - 6 * k });
  }
  if (o.num) {
    b.circle(x + w - 12 * k, y + 40 * k, 12 * k, '#e0ac3c');
    txt(b, String(o.num), x + w - 12 * k, y + 45 * k, { size: 14 * k, weight: 900, align: 'center', color: '#1b1408' });
  }
}

const inside = (p, r) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;

/** A plain button drawn in the batch; returns true when clicked. */
function hudButton(b, g, r, label, o = {}) {
  const p = input.pointer, over = inside(p, r);
  if (over) g.overHud = true;
  const col = o.disabled ? '#2a241c' : o.primary ? (over ? '#e0ac3c' : '#c8962a') : over ? '#4a3e2e' : '#3a3024';
  b.rect(r.x, r.y, r.w, r.h, col, 8);
  b.rectOutline(r.x, r.y, r.w, r.h, o.primary ? '#ffe3a0' : '#e8c87a44', 1, 8);
  txt(b, label, r.x + r.w / 2, r.y + r.h / 2 + 5, { size: o.size || 14, weight: 800, align: 'center', color: o.disabled ? '#6a5e4c' : o.primary ? '#1b1408' : '#efe6d2' });
  return !o.disabled && over && p.pressed;
}

function myPlayer(g) { return g.team >= 0 ? g.sess.state.players[g.team] : null; }
const planning = (g) => g.team >= 0 && g.sess.state.phase === P_PLAN && !g.sess.state.players[g.team].committed && !g.sent;

function addPlay(g, play) {
  if (g.plan.length >= MAX_PLAYS) return;
  const chk = planCheck(g.sess.state, g.team, [...g.plan, play]);
  const last = chk.results[chk.results.length - 1];
  if (!last.ok) { sfx.error(); pushMsg(`${CARDS[myPlayer(g).hand[play.hand]].name}: ${last.reason}`, '#ff9a7a'); return; }
  g.plan.push(play);
  sfx.card();
}
function removePlay(g, i) { g.plan.splice(i, 1); sfx.cancel(); }

function commit(g) {
  if (!planning(g)) return;
  // Drop plays that no longer check out, keep the rest in order.
  const chk = planCheck(g.sess.state, g.team, g.plan);
  const plays = g.plan.filter((_, i) => chk.results[i].ok);
  g.sess.send(encode.commit(plays, g.draft));
  g.sent = true;
  g.aim = -1;
  sfx.ready();
}

// --- the game screen -------------------------------------------------------------------------------------------

function gameFrame(g, width, height, dt, interactive) {
  g.sess.update();
  const s = g.sess.state, b = app.batch, p = input.pointer, now = app.time;
  const team = viewTeam(g), me = myPlayer(g);
  g.overHud = !interactive || ui.wantsPointer;
  const compact = width < 640;
  const top = compact ? 78 : 58, cardH = Math.round(Math.max(110, Math.min(196, height * 0.25, width / 3.4 / 0.7))), cardW = Math.round(cardH * 0.7);
  const handY = height - cardH - 10;
  // Camera: fit the field once; pan by dragging, arrows or WASD; zoom with the wheel.
  const view = g.view;
  view.ox = width / 2; view.oy = top + (height - top - (me ? cardH * 0.55 : 0)) / 2;
  if (!g.fitted || g.kind === 'attract') { view.fit(width * 0.98, (height - top - (me ? cardH * 0.55 : 0)) * 1.02); g.fitted = true; }
  if (interactive && !ui.wantsKeyboard) {
    const pan = 900 * dt / view.zoom * 18;
    if (input.isDown('ArrowLeft') || input.isDown('KeyA')) { view.cx -= pan; view.cy += pan; }
    if (input.isDown('ArrowRight') || input.isDown('KeyD')) { view.cx += pan; view.cy -= pan; }
    if (input.isDown('ArrowUp') || input.isDown('KeyW')) { view.cx -= pan; view.cy -= pan; }
    if (input.isDown('ArrowDown') || input.isDown('KeyS')) { view.cx += pan; view.cy += pan; }
    if (p.wheel && !ui.wantsPointer) {
      const [wx, wy] = view.toWorld(p.x, p.y);
      view.zoom = Math.max(0.35, Math.min(3, view.zoom * Math.exp(-p.wheel * 0.0015)));
      const [nx, ny] = view.toWorld(p.x, p.y);
      view.cx += wx - nx; view.cy += wy - ny;
    }
    view.clamp();
  }

  // World.
  const [mx, my] = view.toWorld(p.x, p.y);
  let aim = null;
  if (g.aim >= 0 && me) {
    const card = CARDS[me.hand[g.aim]];
    const f = card.fx.find((x) => x.radius) || null;
    const drop = card.fx.some((x) => x.op === 'summon' && x.at === 'point');
    const ok = mx >= 0 && my >= 0 && mx < W * T && my < H * T && (!drop || dropOk(s, g.team, mx, my));
    aim = { x: mx, y: my, r: f ? f.radius * T : drop ? 900 : 700, color: card.fx[0].op === 'order' ? '#ffe3a0' : f && f.op === 'heal' ? '#80ff90' : '#ff9a40', ok };
  }
  let hover = null, hd = Infinity;
  for (const e of s.units) {
    if (!e.alive || !shown(s, e, team)) continue;
    const [sx, sy] = view.toScreen(e.x, e.y), d = Math.hypot(sx - p.x, sy - 20 * view.zoom - p.y);
    if (d < Math.max(14, 26 * view.zoom) * (e.kind === K_UNIT ? 1 : 2.4) && d < hd) { hd = d; hover = e; }
  }
  const marks = [];
  if (me && planning(g)) {
    g.plan.forEach((pl, i) => { if (pl.x != null) marks.push({ x: pl.x, y: pl.y, n: i + 1, color: '#ffe3a0' }); });
  }
  drawWorld(b, s, view, atlas, { alpha: g.sess.alpha ?? 1, now, team, fx: g.fx, hover, aim, marks });
  b.resetTransform();
  for (const m of marks) { const [x, y] = view.toScreen(m.x, m.y); b.circle(x, y - 4, 10, '#e0ac3c'); txt(b, String(m.n), x, y + 1, { size: 12, weight: 900, align: 'center', color: '#1b1408' }); }
  if (g.kind === 'attract') return;

  // Frozen field overlay while planning.
  if (s.phase === P_PLAN && !s.over) b.rect(0, top, width, height - top, '#10203018');

  drawTopBar(g, b, width, top);
  if (me) drawHand(g, b, width, height, cardW, cardH, handY);
  if (me && s.phase === P_PLAN && !s.over) drawDraft(g, b, width, height, top, cardW, handY);
  drawPlanList(g, b, width, handY);
  drawMessages(g, b, width, height, top);
  if (hover && !g.overHud && g.aim < 0) drawUnitTip(g, b, hover, p.x, p.y, width);
  if (g.deckView && me) drawDeck(g, b, width, height);

  // Map clicks: targeting, or drag to pan.
  if (interactive && !g.overHud && !ui.wantsPointer) {
    if (p.pressed) g.drag = { x: p.x, y: p.y, cx: view.cx, cy: view.cy, moved: false };
    if (g.drag && p.down) {
      const dx = p.x - g.drag.x, dy = p.y - g.drag.y;
      if (Math.hypot(dx, dy) > 6) g.drag.moved = true;
      if (g.drag.moved) {
        const k = view.k;
        view.cx = g.drag.cx - (dx / k + dy / (k / 2)) / 2;
        view.cy = g.drag.cy - (dy / (k / 2) - dx / k) / 2;
        view.clamp();
      }
    }
    if (p.released && g.drag && !g.drag.moved && aim && planning(g)) {
      if (aim.ok) { addPlay(g, { hand: g.aim, x: Math.round(mx), y: Math.round(my) }); g.aim = -1; } else sfx.error();
    }
  }
  if (p.released) g.drag = null;
  if (interactive && (input.pressed('Mouse2') || input.pressed('Escape')) && g.aim >= 0) { g.aim = -1; sfx.cancel(); }
  else if (interactive && input.pressed('Escape') && !g.deckView) g.menu = !g.menu;
  if (interactive && input.pressed('Escape') && g.deckView) g.deckView = false;
  if (interactive && !ui.wantsKeyboard && me && planning(g)) {
    for (let k = 0; k < Math.min(9, me.hand.length); k++) if (input.pressed('Digit' + (k + 1))) clickCard(g, k);
    if (input.pressed('Backspace') && g.plan.length) removePlay(g, g.plan.length - 1);
    if (input.pressed('Enter') || input.pressed('Space')) commit(g);
  }
  if (interactive && !ui.wantsKeyboard && input.pressed('Tab')) g.deckView = !g.deckView;
  if (s.over) drawOver(g, width, height);
  else if (g.menu) gameMenu(g);
  // Report the result once (online).
  if (s.over && g.kind === 'online' && !g.reported) { g.reported = true; client.send('result', { winner: s.winner }); }
}

function clickCard(g, i) {
  const me = myPlayer(g);
  const j = g.plan.findIndex((pl) => pl.hand === i);
  if (j >= 0) { removePlay(g, j); return; }
  const card = CARDS[me.hand[i]];
  if (card.target === 'point') {
    // Check everything but the target first.
    const chk = planCheck(g.sess.state, g.team, [...g.plan, { hand: i, x: W * T / 2, y: H * T / 2 }]);
    const r = chk.results[chk.results.length - 1];
    if (!r.ok && r.reason !== 'Too far from your army') { sfx.error(); pushMsg(`${card.name}: ${r.reason}`, '#ff9a7a'); return; }
    g.aim = g.aim === i ? -1 : i;
    sfx.card();
  } else addPlay(g, { hand: i });
}

function drawTopBar(g, b, width, top) {
  const s = g.sess.state, team = viewTeam(g);
  b.gradientRect(0, 0, width, top, '#231d15f4', '#17130ef0');
  b.rect(0, top - 2, width, 2, '#e8c87a44');
  // Keeps, left (ours) and right (theirs).
  const sides = g.team === 1 ? [1, 0] : [0, 1];
  sides.forEach((t, i) => {
    const compact = width < 640;
    const P = s.players[t], k = keepOf(s, t), w = compact ? width / 2 - 24 : Math.min(260, width * 0.22), x = i === 0 ? 14 : width - 14 - w;
    const al = i === 0 ? 'left' : 'right', tx = i === 0 ? x : x + w;
    txt(b, compact ? `${nameOf(g, t)} · ${RACES[P.race].short}` : `${nameOf(g, t)} · ${RACES[P.race].name}`, tx, 20, { size: compact ? 11 : 13, weight: 800, align: al, color: TEAM_COLORS[t], maxWidth: compact ? w : undefined });
    b.rect(x, 28, w, 10, '#000000aa', 3);
    b.rect(x, 28, w * Math.max(0, k.hp) / k.maxHp, 10, TEAM_COLORS[t], 3);
    const info = compact ? `${Math.max(0, k.hp)} · ${unitCount(s, t)}u · ${shrinesOf(s, t)}sh` : `Keep ${Math.max(0, k.hp)} · ${unitCount(s, t)} units · ${shrinesOf(s, t)} shrines`;
    txt(b, info, tx, 52, { size: 11, color: '#c8bca4', align: al });
    if (s.phase === P_PLAN && t !== g.team && g.team >= 0 && !compact) txt(b, P.committed ? 'READY' : 'planning…', i === 0 ? x + w + 10 : x - 10, 37, { size: 11, weight: 800, align: i === 0 ? 'left' : 'right', color: P.committed ? '#80ff90' : '#a89a80' });
  });
  // Round and phase.
  const cx = width / 2, compact = width < 640, py = compact ? 70 : 42;
  if (compact) b.rect(0, 56, width, 22, '#17130ef0');
  txt(b, `ROUND ${s.round} / ${MAX_ROUNDS}`, compact ? 14 : cx, compact ? 71 : 18, { size: compact ? 10 : 12, weight: 900, align: compact ? 'left' : 'center', color: '#a89a80' });
  let phase, col;
  if (s.over) { phase = s.winner < 0 ? 'DRAW' : s.winner === team && g.team >= 0 ? 'VICTORY' : g.team >= 0 ? 'DEFEAT' : `${RACES[s.players[s.winner].race].short.toUpperCase()} WINS`; col = '#ffe3a0'; }
  else if (s.phase === P_PLAN) {
    const left = s.phaseEnd < 0x7fffffff ? ` · ${Math.max(0, Math.ceil((s.phaseEnd - s.tick) / S))}s` : '';
    phase = `PLANNING${left}`; col = '#7fe3ff';
  } else { phase = `BATTLE · ${Math.max(0, Math.ceil((s.phaseEnd - s.tick) / S))}s`; col = '#ff9a6a'; }
  txt(b, phase, cx, py, { size: compact ? 14 : 20, weight: 900, align: 'center', color: col });
  // Online: auto-commit just before the planning timer runs out.
  if (g.kind === 'online' && planning(g) && s.phaseEnd < 0x7fffffff && s.phaseEnd - s.tick < 2 * S) commit(g);
  // Speed toggle (offline).
  if (g.kind === 'solo' || g.kind === 'watch') {
    const r = compact ? { x: width - 98, y: 58, w: 40, h: 18 } : { x: cx + 110, y: 14, w: 46, h: 28 };
    if ((compact || width > 760) && hudButton(b, g, r, `${g.sess.speed}×`, { size: 12 })) g.sess.speed = g.sess.speed >= 3 ? 1 : g.sess.speed + 1;
  }
  const mr = compact ? { x: width - 52, y: 58, w: 40, h: 18 } : { x: cx - 156, y: 14, w: 46, h: 28 };
  if ((compact || width > 760) && hudButton(b, g, mr, '☰', { size: compact ? 11 : 14 })) g.menu = !g.menu;
}

function drawHand(g, b, width, height, cw, ch, handY) {
  const s = g.sess.state, me = myPlayer(g), p = input.pointer, plan = planning(g);
  const n = me.hand.length;
  // Energy and actions (after the plan so far).
  const chk = planCheck(s, g.team, g.plan);
  const energy = plan ? chk.energy : me.energy, ap = plan ? chk.ap : me.ap;
  const bx = 14, by = handY - 58, compact = width < 640;
  b.rect(bx - 6, by - 4, 236, 52, '#17130ee8', 8);
  b.circle(bx + 16, by + 14, 14, '#2a6ad8'); txt(b, '⚡', bx + 16, by + 20, { size: 15, align: 'center', color: '#ffffff' });
  txt(b, `${energy} / ${ECON.maxEnergy}`, bx + 38, by + 21, { size: 18, weight: 900, color: '#bcd6ff' });
  txt(b, `+${incomeOf(s, g.team)} next round${me.energyNext ? ` (+${me.energyNext})` : ''}`, bx + 38, by + 38, { size: 10, color: '#a89a80' });
  txt(b, 'ACTIONS', bx + 140, by + 12, { size: 9, weight: 900, color: '#a89a80' });
  for (let i = 0; i < Math.max(ap, ECON.actions); i++) b.rect(bx + 140 + i * 16, by + 20, 12, 18, i < ap ? '#e0ac3c' : '#3a3024', 3);
  // Deck button (in the box on narrow screens).
  const dr = compact ? { x: bx + 178, y: by + 2, w: 46, h: 40 } : { x: bx + 240, y: by + 6, w: 120, h: 34 };
  if (hudButton(b, g, dr, compact ? 'Deck' : `Deck ${me.deck.length} · Disc ${me.discard.length}`, { size: 11 })) g.deckView = !g.deckView;
  // Cards.
  const gap = 8, total = n * cw + (n - 1) * gap, avail = width - 28;
  const step = total > avail ? (avail - cw) / Math.max(1, n - 1) : cw + gap;
  const x0 = (width - (step * (n - 1) + cw)) / 2;
  let over = -1;
  for (let i = n - 1; i >= 0; i--) { const r = { x: x0 + i * step, y: handY - 18, w: i === n - 1 ? cw : step, h: ch + 30 }; if (inside(p, r)) { over = i; break; } }
  if (over >= 0) g.overHud = true;
  const order = [...Array(n).keys()].filter((i) => i !== over);
  if (over >= 0) order.push(over);
  for (const i of order) {
    const card = CARDS[me.hand[i]];
    const pi = g.plan.findIndex((pl) => pl.hand === i);
    let err = '';
    if (plan && pi < 0) {
      const c = planCheck(s, g.team, [...g.plan, { hand: i, x: W * T / 2, y: H * T / 2 }]);
      const r = c.results[c.results.length - 1];
      if (!r.ok && r.reason !== 'Too far from your army') err = r.reason;
    } else if (plan && pi >= 0 && !chk.results[pi].ok) err = chk.results[pi].reason;
    const lift = i === over ? 22 : pi >= 0 ? 14 : 0;
    const big = i === over ? 1.12 : 1;
    const w = cw * big, h = ch * big, x = x0 + i * step - (w - cw) / 2, y = handY - lift - (h - ch);
    drawCardFace(b, card, x, y, w, h, { dim: !plan, err, num: pi >= 0 ? pi + 1 : 0, glow: g.aim === i ? '#ff9a40' : pi >= 0 ? '#e0ac3c' : '' });
  }
  if (over >= 0 && p.pressed && plan) clickCard(g, over);
  // Ready.
  const rr = compact ? { x: width - 130, y: handY - 58, w: 120, h: 44 } : { x: width - 170, y: handY - 58, w: 156, h: 44 };
  if (s.phase === P_PLAN && !s.over) {
    if (plan) {
      const label = compact ? (g.plan.length ? `Ready (${g.plan.length})` : 'Pass') : g.plan.length ? `Ready (${g.plan.length} card${g.plan.length > 1 ? 's' : ''})` : 'Ready (pass)';
      if (hudButton(b, g, rr, label, { primary: true, size: 15 })) commit(g);
    } else hudButton(b, g, rr, 'Waiting…', { disabled: true });
  }
  if (g.aim >= 0) {
    const card = CARDS[me.hand[g.aim]];
    txt(b, `${card.name}: click the battlefield to target · right-click or Esc to cancel`, width / 2, handY - 30, { size: 14, weight: 800, align: 'center', color: '#ffc870' });
  }
}

function drawDraft(g, b, width, height, top, cw, handY) {
  const me = myPlayer(g), p = input.pointer;
  if (!me.draft.length) return;
  const plan = planning(g);
  const n = me.draft.length;
  const availH = handY - 70 - top - 40;
  const k = Math.min(0.78, availH / n / (cw / 0.7 + 8) );
  const w = cw * k, h = (cw / 0.7) * k;
  const x = width - w - 16, y0 = top + 34;
  b.rect(x - 8, y0 - 26, w + 16, n * (h + 8) + 30, '#17130ee0', 8);
  txt(b, 'DRAFT ONE', x + w / 2, y0 - 9, { size: 11, weight: 900, align: 'center', color: '#ffe3a0' });
  me.draft.forEach((ci, i) => {
    const y = y0 + i * (h + 8), r = { x, y, w, h };
    const over = inside(p, r);
    if (over) g.overHud = true;
    drawCardFace(b, CARDS[ci], x, y, w, h, { glow: g.draft === i ? '#80ff90' : over ? '#ffe3a0' : '', dim: !plan && g.draft !== i });
    if (g.draft === i) txt(b, '✔ picked', x + w / 2, y + h - 4, { size: 10, weight: 900, align: 'center', color: '#80ff90' });
    if (over && p.pressed && plan) { g.draft = g.draft === i ? NO_PICK : i; sfx.card(); }
  });
  if (n > 0 && plan && width > 900) {
    const ci = me.draft.find((_, i) => inside(p, { x, y: y0 + i * (h + 8), w, h }));
    if (ci != null) drawCardFace(b, CARDS[ci], x - cw * 1.25 - 16, Math.min(y0, handY - cw / 0.7 * 1.25 - 80), cw * 1.25, cw / 0.7 * 1.25, {});
  }
}

function drawPlanList(g, b, width, handY) {
  const s = g.sess.state, me = myPlayer(g);
  let lines = [];
  if (me && planning(g) && g.plan.length) {
    const chk = planCheck(s, g.team, g.plan);
    lines = g.plan.map((pl, i) => ({ text: `${i + 1}. ${CARDS[me.hand[pl.hand]].name}`, sub: chk.results[i].ok ? `${chk.results[i].cost}⚡` : chk.results[i].reason, ok: chk.results[i].ok, i }));
  } else if (s.phase === P_BATTLE && s.plays.length && app.time - (g.revealAt || 0) < 8) {
    lines = s.plays.map((pl) => ({ text: CARDS[pl.card].name, sub: pl.ok ? '' : pl.reason, ok: pl.ok, team: pl.team }));
  }
  if (!lines.length) return;
  const x = 14, w = 250, y0 = handY - 72 - lines.length * 22;
  b.rect(x - 6, y0 - 24, w + 12, lines.length * 22 + 30, '#17130ee0', 8);
  txt(b, me && planning(g) ? 'YOUR PLAN (click to remove)' : 'THIS ROUND', x, y0 - 6, { size: 10, weight: 900, color: '#a89a80' });
  const p = input.pointer;
  lines.forEach((l, k) => {
    const y = y0 + k * 22, r = { x: x - 4, y: y + 2, w: w + 8, h: 20 };
    const over = l.i != null && inside(p, r);
    if (over) { g.overHud = true; b.rect(r.x, r.y, r.w, r.h, '#ffffff14', 4); if (p.pressed) removePlay(g, l.i); }
    const col = l.team != null ? TEAM_COLORS[l.team] : l.ok ? '#efe6d2' : '#ff9a7a';
    txt(b, l.text, x, y + 16, { size: 12, weight: 700, color: col, maxWidth: 160 });
    if (l.sub) txt(b, l.sub, x + w, y + 16, { size: 11, align: 'right', color: l.ok ? '#bcd6ff' : '#ff9a7a' });
  });
}

function drawMessages(g, b, width, height, top) {
  const now = app.time;
  g.msgs = g.msgs.filter((m) => now - m.t < 9);
  g.msgs.forEach((m, i) => {
    const a = Math.min(1, (9 - (now - m.t)) / 1.5);
    txt(b, m.text, width / 2, top + 26 + i * 20, { size: 14, weight: 800, align: 'center', color: alphaHex(m.color, a), maxWidth: width < 640 ? width * 0.5 : width * 0.6 });
  });
}

function drawUnitTip(g, b, e, px, py, width) {
  const s = g.sess.state;
  const name = e.kind === K_UNIT ? UNITS[e.type].name : `${RACES[s.players[e.team].race].name} keep`;
  const lines = [`${e.hp} / ${e.maxHp} hp · ${e.atk} dmg · ${e.armor} armor`];
  if (e.kind === K_UNIT) {
    lines.push(`${e.tags.join(', ')}${e.flying ? '' : e.air ? ' · hits fliers' : ''}`);
    lines.push(`Order: ${ORDER_NAMES[e.order]}${e.hidden ? ' · stealthed' : ''}`);
    const st = Object.keys(e.st).filter((k) => e.st[k] > 0).map((k) => `${STATUS[k].name} ${Math.ceil(e.st[k] / S)}s`);
    if (st.length) lines.push(st.join(' · '));
  }
  const w = 250, h = 26 + lines.length * 16;
  const x = Math.min(px + 16, width - w - 8), y = py + 18;
  b.rect(x, y, w, h, '#17130ef0', 6);
  b.rectOutline(x, y, w, h, TEAM_COLORS[e.team], 1, 6);
  txt(b, name, x + 10, y + 18, { size: 13, weight: 800, color: TEAM_COLORS[e.team] });
  lines.forEach((l, i) => txt(b, l, x + 10, y + 36 + i * 16, { size: 11, color: '#e8dcc4' }));
}

function drawDeck(g, b, width, height) {
  const me = myPlayer(g);
  g.overHud = true;
  b.rect(0, 0, width, height, '#000000c0');
  const groups = [['Hand', me.hand], ['Draw pile (shuffled)', me.deck], ['Discard', me.discard]];
  const cw = 92, ch = cw / 0.7;
  let y = 70;
  txt(b, 'YOUR DECK — Tab or click to close', width / 2, 40, { size: 16, weight: 900, align: 'center', color: '#ffe3a0' });
  for (const [label, list] of groups) {
    txt(b, `${label} (${list.length})`, 24, y, { size: 13, weight: 800, color: '#a89a80' });
    y += 10;
    const sorted = label.startsWith('Draw') ? [...list].sort((a, c) => a - c) : list;
    const per = Math.max(1, Math.floor((width - 48) / (cw + 6)));
    sorted.forEach((ci, i) => drawCardFace(b, CARDS[ci], 24 + (i % per) * (cw + 6), y + Math.floor(i / per) * (ch + 6), cw, ch, {}));
    y += Math.max(1, Math.ceil(list.length / per)) * (ch + 6) + 24;
  }
  if (input.pointer.pressed) g.deckView = false;
}

function drawOver(g, width, height) {
  const s = g.sess.state, team = g.team;
  const title = s.winner < 0 ? 'Draw' : team < 0 ? `${RACES[s.players[s.winner].race].name} wins` : s.winner === team ? 'Victory!' : 'Defeat';
  ui.panel('over', { w: 360, title }, () => {
    const P = s.players;
    ui.label(`Round ${s.round}. Kills ${P[0].kills} – ${P[1].kills}. Cards played ${P[0].played} – ${P[1].played}.`, { dim: true, size: 13 });
    if (g.result && g.result.reason === 'disputed') ui.label('The players disagreed on the result.', { dim: true, size: 12 });
    if (g.kind === 'solo' && ui.button('Rematch', { primary: true })) startSolo();
    if (g.kind === 'watch' && ui.button('Watch another', { primary: true })) startWatch();
    if (ui.button('Back to menu')) leaveGame();
  });
}

function gameMenu(g) {
  ui.panel('gamemenu', { w: 320, title: 'Menu' }, () => {
    if (ui.button('Resume', { primary: true }) || ui.back()) g.menu = false;
    if (ui.button(app.fullscreen ? 'Exit fullscreen' : 'Fullscreen')) app.setFullscreen();
    if (ui.button('How to play')) { g.menu = false; g.help = true; }
    if (ui.button(g.kind === 'online' ? 'Leave (the CPU takes over)' : 'Quit to menu')) leaveGame();
  });
}

// --- menus -------------------------------------------------------------------------------------------------------

function drawTitle(width, y) {
  const b = app.batch;
  txt(b, 'MUSTER', width / 2 + 4, y + 5, { size: 64, weight: 900, align: 'center', color: '#00000088' });
  txt(b, 'MUSTER', width / 2, y, { size: 64, weight: 900, align: 'center', color: '#e0ac3c' });
  txt(b, 'Build a deck · command an army that fights on its own', width / 2, y + 34, { size: 16, align: 'center', color: '#efe6d2' });
}

const roomList = new RoomList(client, { kinds: ['duel'] });

function menuScreen(width, height) {
  drawTitle(width, Math.max(60, height * 0.09));
  ui.panel('menu', { w: 380, y: Math.max(110, height * 0.09 + 60) }, () => {
    const acc = id.account;
    if (acc) ui.label(`Commander ${acc.name}`, { dim: true, align: 'center' });
    if (ui.button('Play vs CPU', { primary: true })) screen = 'solo';
    ui.label('Online duel · 1v1 (ready up alone to face the CPU)', { dim: true, size: 12 });
    ui.row(2, () => {
      if (ui.button('Quick Match')) act(async () => { await client.quickMatch('duel'); screen = 'lobby'; });
      if (ui.button('Private Room')) act(async () => { await client.createRoom('duel', true); screen = 'lobby'; });
    });
    ui.row(2, () => {
      joinCode = ui.textField('code', joinCode.toUpperCase(), { placeholder: 'Room code', maxLength: 5 });
      if (ui.button('Join') || ui.submitted === 'code') act(async () => { await client.joinRoom(joinCode); screen = 'lobby'; });
    });
    const open = drawOpenRooms(ui, roomList, { title: 'Open duels', size: 12, empty: 'None right now — Quick Match starts one.' });
    if (open) act(async () => { await client.joinRoom(open.id); screen = 'lobby'; });
    ui.row(2, () => {
      if (ui.button('Watch CPUs')) startWatch();
      if (ui.button('How to Play')) screen = 'how';
    });
    ui.row(2, () => {
      if (ui.button('Account')) screen = 'account';
      if (ui.button(app.fullscreen ? 'Exit fullscreen' : 'Fullscreen')) app.setFullscreen();
    });
  });
}

/** Three race cards; returns the clicked race or -1. */
function racePicker(current, allowRandom = false) {
  let out = -1;
  const r = ui.alloc(132);
  const b = ui.batch, p = input.pointer, n = 3, w = (r.w - 8 * (n - 1)) / n;
  const units = [['pikeman', 'knight', 'gryphon'], ['thornling', 'bramblehulk', 'wasps'], ['husk', 'colossus', 'wisp']];
  for (let i = 0; i < n; i++) {
    const x = r.x + i * (w + 8), on = current === i;
    const over = p.x >= x && p.x < x + w && p.y >= r.y && p.y < r.y + r.h;
    b.rect(x, r.y, w, r.h, on ? '#4a3e2e' : over ? '#3a3024' : '#231d15', 8);
    b.rectOutline(x, r.y, w, r.h, on ? RACE_FRAME[i] : '#e8c87a33', on ? 2 : 1, 8);
    units[i].forEach((u, k) => sprite(b, atlas, `${u}_0`, x + w * (0.25 + k * 0.25), r.y + 80, 0.8, false));
    txt(b, RACES[i].name, x + w / 2, r.y + 104, { size: 13, weight: 800, align: 'center', color: RACE_FRAME[i] });
    txt(b, on ? 'selected' : '', x + w / 2, r.y + 122, { size: 10, align: 'center', color: '#a89a80' });
    if (over && input.pressed('Mouse0')) out = i;
  }
  if (current >= 0) ui.label(RACES[current].blurb, { dim: true, size: 12 });
  else if (allowRandom) ui.label('Random race.', { dim: true, size: 12 });
  return out;
}

function soloScreen() {
  ui.panel('solo', { w: 560, title: 'Play vs CPU' }, () => {
    ui.label('Your race', { weight: 800 });
    const k = racePicker(solo.race);
    if (k >= 0) solo.race = k;
    ui.label('Opponent', { weight: 800 });
    ui.row(4, () => {
      if (ui.button('Random', { primary: solo.foe < 0 })) solo.foe = -1;
      RACES.forEach((r, i) => { if (ui.button(r.short, { primary: solo.foe === i })) solo.foe = i; });
    });
    ui.row(3, () => DIFFICULTY.forEach((d, i) => { if (ui.button(d.name, { primary: solo.difficulty === i })) solo.difficulty = i; }));
    ui.label('No planning time limit in solo play. Battles can run at 2× or 3×.', { dim: true, size: 12 });
    ui.row(2, () => {
      if (ui.button('Start', { primary: true })) startSolo();
      if (ui.button('Back') || ui.back()) screen = client.connected ? 'menu' : 'connecting';
    });
  });
}

function lobbyScreen() {
  const room = client.room;
  if (!room) { screen = 'menu'; return; }
  const meta = room.meta || {};
  const me = room.players.find((p) => client.player && p.id === client.player.id);
  ui.panel('lobby', { w: 560, title: room.private ? `Private duel · ${room.code}` : 'Quick Match' }, () => {
    if (room.private) ui.label(`Share the code ${room.code} with your opponent.`, { dim: true, size: 12 });
    if (meta.result) ui.label(`Last match: ${meta.result.winner < 0 ? 'draw' : (meta.result.players || [])[meta.result.winner] + ' won'} (${meta.result.reason})`, { dim: true, size: 12 });
    room.players.forEach((p, i) => {
      const rc = (meta.races || {})[p.id];
      const tags = [rc >= 0 ? RACES[rc].short : 'random', p.id === meta.host ? 'host' : '', p.ready ? 'ready' : ''].filter(Boolean).join(' · ');
      ui.selectable(p.name, !!me && p.id === me.id, { id: 'p' + p.id, right: tags });
      void i;
    });
    if (room.players.length < 2) ui.label('Waiting for an opponent — or ready up alone to fight the CPU.', { dim: true, size: 12 });
    if (me && room.phase === 'lobby') {
      const k = racePicker((meta.races || {})[me.id] ?? -1, true);
      if (k >= 0) client.send('race', { race: k });
    }
    if (room.phase === 'playing') ui.label('Match in progress.', { color: theme.colors.accent, align: 'center' });
    else if (meta.countdown > 0) ui.label(`Starting in ${Math.ceil(meta.countdown)}…`, { color: theme.colors.focus, align: 'center', size: 18, weight: 800 });
    ui.row(me && me.id === meta.host && room.private ? 3 : 2, () => {
      if (me && room.phase === 'lobby' && ui.button(me.ready ? 'Not ready' : 'Ready', { primary: !me.ready })) client.send('ready', { ready: !me.ready });
      if (me && me.id === meta.host && room.private && room.phase === 'lobby' && ui.button('Start')) client.send('start');
      if (ui.button('Leave') || ui.back()) act(async () => { await client.leaveRoom(); screen = 'menu'; });
    });
  });
}

function howScreen(onBack) {
  ui.panel('how', { w: 700, title: 'How to Play' }, () => {
    const L = (t) => ui.label(t, { size: 13, dim: true });
    L('Your army fights on its own. Every 20 seconds the battle freezes and you command it with cards: summon units, give orders, cast tactics. Destroy the enemy keep — or have the stronger keep after 18 rounds.');
    L('Energy: you gain 3 a round, +1 for each shrine you hold (max 12). Each card costs energy. Actions: you may play 2 cards a round; free cards (Multitask, Echo…) cost no action and Multitask gives more.');
    L('Requirements: niche cards need the right army on the field — a Volley needs 2 ranged units, a Gryphon Raid a flier. Cards you summon earlier in the same plan count. Both plans resolve together, alternating one card each (the first side swaps every round): if the enemy kills what a card needed, it fizzles back to your hand at no cost.');
    L('Deck-building: each round pick one of three draft cards; it joins your discard pile and is shuffled in when your draw pile runs out. Tab shows your deck.');
    L('Units act by fixed rules: healers heal the most wounded ally in range; others keep their target until it dies, hides or escapes, switch to an enemy in reach when theirs is not, and otherwise follow their order (advance, hold, fall back, rally, seize shrines). Melee ground units cannot hit fliers. Units near their keep regenerate.');
    L('Controls: click a card (or 1–9) to add it to the plan, click it again to remove · targeted cards: click the battlefield · Enter/Space: Ready · drag, WASD or arrows to pan, wheel to zoom · hover units for details.');
    if (ui.button('Back') || ui.back()) onBack();
  });
}

function accountScreen() {
  ui.panel('account', { w: 400, title: 'Account' }, () => {
    account.draw(ui);
    ui.separator();
    if (ui.button('Back') || ui.back()) {
      screen = 'menu';
      const acc = id.account;
      if (acc && client.player && (acc.id !== client.player.id || acc.name !== client.player.name)) { client.close(); connect(); }
    }
  });
}

function attractFrame(width, height, dt) {
  if (!attract || (attract.sess.state.over && attract.sess.state.tick > (attract.overAt ||= attract.sess.state.tick + 200))) { if (attract) attract.sess.dispose(); startAttract(); }
  gameFrame(attract, width, height, dt, false);
  app.batch.resetTransform();
  app.batch.rect(0, 0, width, height, '#0a0806a0');
}

/** @type {any} */ (window).__muster = { client, get G() { return G; }, get screen() { return screen; }, go: (v) => { screen = v; }, startSolo, startWatch, solo, encode, app };

connect();

app.run(({ dt, width, height }) => {
  if (screen === 'game' && G) {
    gameFrame(G, width, height, dt, !G.help);
    if (G && G.help) howScreen(() => { G.help = false; });
  } else {
    if (screen === 'game') screen = client.connected ? 'menu' : 'connecting';
    attractFrame(width, height, dt);
    switch (screen) {
      case 'connecting':
        drawTitle(width, height * 0.12);
        ui.panel('connecting', { w: 340 }, () => {
          if (connectError) {
            ui.label('Could not connect', { weight: 800 });
            ui.label(connectError, { dim: true, size: 12 });
            if (ui.button('Retry', { primary: true })) connect();
            if (ui.button('Play vs CPU (offline)')) screen = 'solo';
            if (ui.button('Watch CPUs (offline)')) startWatch();
          } else ui.label('Connecting…', { align: 'center' });
        });
        break;
      case 'menu': menuScreen(width, height); break;
      case 'solo': soloScreen(); break;
      case 'lobby': lobbyScreen(); break;
      case 'how': howScreen(() => { screen = client.connected ? 'menu' : 'connecting'; }); break;
      case 'account': accountScreen(); break;
    }
  }
  if (statusMsg) ui.panel('status', { w: 420, anchor: 'top', background: true, padding: 10 }, () => ui.label(statusMsg, { align: 'center', size: 12 }));
});
