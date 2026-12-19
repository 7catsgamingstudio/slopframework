// Muster client: menus, race and deck pick, solo vs the CPU (offline), online
// 1v1 over the lockstep relay (a CPU commands an empty side), watching two
// CPUs, the isometric hex map (drawn from the display layer, under fog of
// war), and the planning interface: hand, plan queue with fizzle preview, deck
// counts and viewer, and Ready. Cards pick no targets: what they do is decided
// by the logic layer from what your side knows.
import {
  createApp, GameClient, identity, AccountWidget, LockstepSession, LocalLockstep, Texture, createTheme, defaultTheme,
  RoomList, drawOpenRooms,
} from '../lib/slop/index.js';
import {
  musterSim, P_PLAN, P_RESOLVE, planCheck, armyByType, workerCount, basesOf, bankCap, incomeOf, garrisonOf, knownHex, buildPlan,
} from './sim.js';
import { encode, MAX_PLAYS } from './cmd.js';
import { CARDS, poolOf, DEFAULT_DECKS, deckError } from './cards.js';
import {
  S, TICK_RATE, TICKS_PER_TURN, RACES, RACE_ART, TEAM_COLORS, ECON, MAX_ROUNDS, DIFFICULTY, STANCE_NAMES, TYPE_NAMES, MAPS, UNITS,
} from './defs.js';
import { paintAtlas, unitScale } from './art.js';
import { View, Fx, drawWorld, sprite, alphaHex, txt, mapBounds, hexAt, hexInfo } from './render.js';
import { Display } from './display.js';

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
const atlas = { tex: new Texture(app.gl, painted.canvas), sprites: painted.sprites, gl: app.gl, Texture };

let screen = 'connecting';
let connectError = '', statusMsg = '', busy = false, joinCode = '';
const solo = { race: Number(localStorage.getItem('muster.race') ?? 0), foe: -1, difficulty: 1, map: -1 };
let G = null, attract = null;

// --- decks (kept per race in local storage) ---------------------------------------------------------------

const decks = [0, 1, 2].map((r) => {
  try {
    const d = JSON.parse(localStorage.getItem(`muster.deck.${r}`) || 'null');
    if (!deckError(r, d)) return d;
  } catch { /* a bad saved deck: use the default */ }
  return DEFAULT_DECKS[r].slice();
});
const saveDeck = (r) => { if (!deckError(r, decks[r])) localStorage.setItem(`muster.deck.${r}`, JSON.stringify(decks[r])); };
/** The deck to bring for a race (the default while the one being built is unfinished). */
const deckFor = (r) => (r >= 0 && !deckError(r, decks[r]) ? decks[r].slice() : r >= 0 ? DEFAULT_DECKS[r].slice() : null);
const deckEdit = { race: 0, back: 'solo' };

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

const sfx = {
  hit: () => audio.noise({ duration: 0.05, volume: 0.03, freq: 1400 }),
  boom: () => audio.noise({ duration: 0.35, volume: 0.09, freq: 300 }),
  card: () => audio.tone({ freq: 660, duration: 0.06, volume: 0.05, type: 'triangle', slide: 1.3 }),
  cancel: () => audio.tone({ freq: 330, duration: 0.07, volume: 0.04, type: 'triangle', slide: 0.7 }),
  error: () => audio.tone({ freq: 170, duration: 0.14, volume: 0.06, type: 'square' }),
  build: () => audio.tone({ freq: 440, duration: 0.08, volume: 0.04, type: 'square', slide: 1.5 }),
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
    view: new View(), fx: new Fx(), disp: null,
    plan: [], sent: false, deckView: false, menu: false,
    msgs: [], drag: null, result: null, reported: false, seenOver: false, fitted: false, hx: -1, hxAt: 0,
  };
  sess.on('tick', () => onTick(g));
  return g;
}
const disp = (g) => (g.disp ||= new Display(g.sess.state.map));
const viewTeam = (g) => (g.team >= 0 ? g.team : 0);

function startSolo() {
  localStorage.setItem('muster.race', String(solo.race));
  const seed = (Math.random() * 2 ** 32) >>> 0;
  const me = id.account ? id.account.name : 'You';
  const params = { seed, races: [solo.race, solo.foe], map: solo.map, decks: [deckFor(solo.race), null], difficulty: solo.difficulty, humans: 1, plan: 0 };
  const sess = new LocalLockstep(musterSim, { params, slots: [{ slot: 0, id: 'me', name: me }], slot: 0, tickRate: TICK_RATE, ticksPerTurn: TICKS_PER_TURN });
  endGame();
  G = newGame('solo', sess, 0, [me]);
  pushMsg('Plan your first moves: pick cards from your hand, then press Ready.', '#ffe3a0');
  screen = 'game';
}

function startWatch() {
  const seed = (Math.random() * 2 ** 32) >>> 0;
  const sess = new LocalLockstep(musterSim, { params: { seed, races: [-1, -1], map: -1, difficulty: 1, humans: 0 }, slots: [], slot: -1, tickRate: TICK_RATE, ticksPerTurn: TICKS_PER_TURN });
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
  const sess = new LocalLockstep(musterSim, { params: { seed, races: [-1, -1], map: -1, difficulty: 1, humans: 0 }, slots: [], slot: -1, tickRate: TICK_RATE, ticksPerTurn: TICKS_PER_TURN });
  sess.speed = 2;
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
const who = (g, t) => (g.team < 0 ? RACES[g.sess.state.players[t].race].short : t === g.team ? 'You' : 'The enemy');

/** Turn a tick's events into effects and messages. */
function onTick(g) {
  const s = g.sess.state, now = app.time, live = g === G, D = disp(g), geo = D.geo, team = g.team;
  D.events(s, now);
  const sees = (h) => team < 0 || s.vis[team][h];
  const pop = (h, text, color, delay = 0) => { const [x, y] = geo.centre[h]; g.fx.add({ kind: 'text', x, y, text, color, dur: 1.8, t0: now + delay }, now); };
  for (const ev of s.events) {
    switch (ev.k) {
      case 'fight':
        if (sees(ev.hex)) {
          const [x, y] = geo.centre[ev.hex];
          g.fx.add({ kind: 'ring', x, y, r: 3000, color: '#ffb040', dur: 0.8 }, now);
          if (live) sfx.hit();
          ev.loss.forEach((l, t) => { const n = l.reduce((a, c) => a + c, 0); if (n) pop(ev.hex, `−${n}`, TEAM_COLORS[t], 0.6 + t * 0.25); });
        }
        break;
      case 'raze':
        if (sees(ev.hex)) { if (live) sfx.boom(); pop(ev.hex, ev.base ? 'Base razed!' : 'Razed', '#ffb040', 0.8); }
        if (live && team >= 0 && ev.team === team) pushMsg(`Your ${ev.base ? 'base' : 'buildings'} on a hex were razed.`, '#ff9a7a');
        break;
      case 'made':
        if (team < 0 || ev.team === team) pop(ev.hex, `+${ev.n} ${TYPE_NAMES[ev.type].toLowerCase()}`, TEAM_COLORS[ev.team], 0.2);
        break;
      case 'garrison':
        if (team < 0 || ev.team === team) pop(ev.hex, `+${ev.n} garrison`, '#ffe680', 0.2);
        break;
      case 'worker':
        if (team < 0 || ev.team === team) pop(ev.hex, '+1 worker', '#c8e8a0', 0.5);
        break;
      case 'build':
        if (team < 0 || ev.team === team) { pop(ev.hex, `+${ev.kind}`, '#ffe3a0', 0.1); if (live && ev.kind !== 'store') sfx.build(); }
        break;
      case 'base':
        if (sees(ev.hex)) pop(ev.hex, 'New base', TEAM_COLORS[ev.team]);
        if (live && team >= 0 && ev.team !== team && s.vis[team][ev.hex]) pushMsg('The enemy built a new base.', TEAM_COLORS[ev.team]);
        break;
      case 'tech':
        if (live && (team < 0 || ev.team === team)) pushMsg(`${who(g, ev.team)}: tech ${ev.level} — barracks now make ${ev.level === 1 ? 'ranged' : 'cavalry'} too.`, '#bcd6ff');
        break;
      case 'stance':
        if (live && (team < 0 || ev.team === team)) pushMsg(`${who(g, ev.team)}: army ${STANCE_NAMES[ev.s].toLowerCase()}.`, TEAM_COLORS[ev.team]);
        break;
      case 'march':
        if (live && (team < 0 || ev.team === team)) pushMsg(`${who(g, ev.team)}: forced march — two hexes this round.`, TEAM_COLORS[ev.team]);
        break;
      case 'target':
        if (live && (team < 0 || ev.team === team)) pushMsg(`${who(g, ev.team)}: ${ev.kind} target ${ev.n} — built as soon as it can be paid.`, '#ffe3a0');
        break;
      case 'watchlost':
        if (live && ev.team === team) pushMsg('A watcher was found and lost.', '#ff9a7a');
        break;
    }
  }
  if (!live) return;
  for (const ev of s.events) {
    if (ev.k === 'plan') {
      g.plan = []; g.sent = false;
      if (ev.round > 1) sfx.plan();
    } else if (ev.k === 'battle') {
      g.plan = [];
      sfx.battle();
      for (const p of s.plays.filter((x) => x.team === team && !x.ok)) pushMsg(`${CARDS[p.card].name} fizzled: ${p.reason}`, '#ff9a7a');
      // What the enemy played stays hidden: only how many cards.
      const theirs = s.plays.filter((p) => p.team !== team && p.ok).length;
      if (team >= 0) pushMsg(theirs ? `The enemy played ${theirs} card${theirs > 1 ? 's' : ''}.` : 'The enemy played nothing.', TEAM_COLORS[1 - team]);
      g.revealAt = now;
    } else if (ev.k === 'left' && ev.team !== team) pushMsg(`${nameOf(g, ev.team)} left — the CPU takes command.`, '#ffe3a0');
    else if (ev.k === 'over' && !g.seenOver) {
      g.seenOver = true;
      if (team >= 0) (ev.winner === team ? sfx.win : sfx.lose)();
    }
  }
}

// --- card faces ----------------------------------------------------------------------------------------------

const RACE_FRAME = ['#d8b25a', '#7bd36a', '#a98cff'];
const TYPE_LABEL = { stance: 'STANCE', economy: 'ECONOMY', scout: 'SCOUT', tactic: 'TACTIC', meta: 'ACTIONS', race: 'RACE' };
const GLYPH = { advance: '⚔', retreat: '⌂', harass: '✗', regroup: '◎', tech: '⚒', scout: '◉', watch: '◉', volley: '➶', charge: '➤', shieldwall: '⛨', multitask: '❖', burrow: '◌', foresight: '◉', echo: '↻' };

function cardArt(b, card, race, ax, ay, aw, ah, k, frame) {
  const art = RACE_ART[race], f = card.fx[0];
  const unit = (u, cx, n) => {
    sprite(b, atlas, `${u}_0`, cx, ay + ah + 2 * k, 0.8 * k * unitScale(UNITS[u].r) / 1.2, false);
    if (n) txt(b, `×${n}`, cx + 14 * k, ay + ah - 6 * k, { size: 12 * k, weight: 900, align: 'left', color: '#ffffff' });
  };
  const bldg = (bd, s = 0.45) => sprite(b, atlas, `${bd}_0`, ax + aw / 2, ay + ah - 8 * k, s * k, false);
  switch (f.op) {
    case 'expand': bldg(art.production); return;
    case 'amass': bldg(art.barracks, 0.5); return;
    case 'fortify': unit(art.garrison, ax + aw / 2, f.n); return;
    case 'levy': unit(art.units[f.type], ax + aw / 2, f.n); return;
    case 'tech': [0, 1, 2].forEach((t) => unit(art.units[t], ax + aw * (t + 1) / 4, 0)); return;
  }
  txt(b, GLYPH[card.id] || '✦', ax + aw / 2, ay + ah / 2 + 12 * k, { size: 34 * k, align: 'center', color: frame });
}

/** Draw a card face. o: {race, dim, err, num, glow, count} */
function drawCardFace(b, card, x, y, w, h, o = {}) {
  const k = w / 128, frame = card.race >= 0 ? RACE_FRAME[card.race] : '#b8c4d0';
  if (o.glow) b.rect(x - 4, y - 4, w + 8, h + 8, alphaHex(o.glow, 0.55), 12 * k);
  b.rect(x + 3, y + 5, w, h, '#00000066', 10 * k);
  b.gradientRect(x, y, w, h, '#2e281f', '#1a1611', 10 * k);
  b.rectOutline(x, y, w, h, frame, 2, 10 * k);
  const ax = x + 8 * k, ay = y + 26 * k, aw = w - 16 * k, ah = 58 * k;
  b.gradientRect(ax, ay, aw, ah, alphaHex(frame, 0.35), '#15120e', 4 * k);
  cardArt(b, card, o.race ?? Math.max(0, card.race), ax, ay, aw, ah, k, frame);
  // Cards cost no resources; some take no action.
  if (card.ap === 0) txt(b, 'NO ACT', x + 14 * k, y + 17 * k, { size: 7 * k, weight: 900, align: 'center', color: '#7fe3ff' });
  txt(b, card.name, x + w / 2 + 8 * k, y + 17 * k, { size: 10.5 * k, weight: 800, align: 'center', color: '#fff2d0', maxWidth: w - 34 * k });
  txt(b, `${TYPE_LABEL[card.type]} · ${card.race >= 0 ? RACES[card.race].short : 'Any'}`, x + w / 2, y + 96 * k, { size: 8.5 * k, weight: 800, align: 'center', color: frame });
  let ty = y + 108 * k;
  if (card.req) { txt(b, `Needs ${card.req.n} ${['melee', 'ranged', 'cavalry'][card.req.type]}`, x + w / 2, ty + 2 * k, { size: 9 * k, weight: 800, align: 'center', color: '#ffc870' }); ty += 12 * k; }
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
  if (o.count != null) {
    b.rect(x + w - 34 * k, y + h - 24 * k, 30 * k, 20 * k, o.count ? '#e0ac3c' : '#3a3024', 6 * k);
    txt(b, `×${o.count}`, x + w - 19 * k, y + h - 9 * k, { size: 12 * k, weight: 900, align: 'center', color: o.count ? '#1b1408' : '#a89a80' });
  }
}

const inside = (p, r) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;

/** A plain button drawn in the batch; returns true when clicked. */
function hudButton(b, g, r, label, o = {}) {
  const p = input.pointer, over = inside(p, r);
  if (over && g) g.overHud = true;
  const col = o.disabled ? '#2a241c' : o.primary ? (over ? '#e0ac3c' : '#c8962a') : over ? '#4a3e2e' : '#3a3024';
  b.rect(r.x, r.y, r.w, r.h, col, 8);
  b.rectOutline(r.x, r.y, r.w, r.h, o.primary ? '#ffe3a0' : '#e8c87a44', 1, 8);
  txt(b, label, r.x + r.w / 2, r.y + r.h / 2 + 5, { size: o.size || 14, weight: 800, align: 'center', color: o.disabled ? '#6a5e4c' : o.primary ? '#1b1408' : '#efe6d2' });
  return !o.disabled && over && p.pressed;
}

// --- planning --------------------------------------------------------------------------------------------------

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
  const chk = planCheck(g.sess.state, g.team, g.plan);
  const plays = g.plan.filter((_, i) => chk.results[i].ok);
  g.sess.send(encode.commit(plays));
  g.sent = true;
  sfx.ready();
}

function clickCard(g, i) {
  const j = g.plan.findIndex((pl) => pl.hand === i);
  if (j >= 0) removePlay(g, j); else addPlay(g, { hand: i });
}

// --- the game screen -------------------------------------------------------------------------------------------

function gameFrame(g, width, height, dt, interactive) {
  g.sess.update();
  const s = g.sess.state, b = app.batch, p = input.pointer, now = app.time, D = disp(g);
  const me = myPlayer(g);
  g.overHud = !interactive || ui.wantsPointer;
  const compact = width < 640;
  const top = compact ? 78 : 58, cardH = Math.round(Math.max(110, Math.min(196, height * 0.25, width / 3.4 / 0.7))), cardW = Math.round(cardH * 0.7);
  const handY = height - cardH - 10;
  // Camera: fit the map once; pan by dragging, arrows or WASD; zoom with the wheel.
  const view = g.view;
  const fieldH = height - top - (me ? cardH * 0.6 + 50 : 0);
  view.ox = width / 2; view.oy = top + fieldH / 2;
  if (!g.fitted || g.kind === 'attract') { view.bounds = mapBounds(D.geo); view.fit(width * 0.96, fieldH * 0.96); g.fitZoom = view.zoom; g.fitted = true; }
  if (interactive && !ui.wantsKeyboard) {
    const pan = 900 * dt / view.zoom * 18;
    if (input.isDown('ArrowLeft') || input.isDown('KeyA')) { view.cx -= pan; view.cy += pan; }
    if (input.isDown('ArrowRight') || input.isDown('KeyD')) { view.cx += pan; view.cy -= pan; }
    if (input.isDown('ArrowUp') || input.isDown('KeyW')) { view.cx -= pan; view.cy -= pan; }
    if (input.isDown('ArrowDown') || input.isDown('KeyS')) { view.cx += pan; view.cy += pan; }
    if (p.wheel && !ui.wantsPointer) {
      const [wx, wy] = view.toWorld(p.x, p.y);
      view.zoom = Math.max(g.fitZoom * 0.7, Math.min(g.fitZoom * 4, view.zoom * Math.exp(-p.wheel * 0.0015)));
      const [nx, ny] = view.toWorld(p.x, p.y);
      view.cx += wx - nx; view.cy += wy - ny;
    }
    view.clamp();
  }

  // World: the display layer follows the logic layer; the renderer draws it under the viewer's fog.
  D.update(s, dt * (g.sess.speed || 1), now);
  D.fightFx(s, now, g.fx, g.team);
  g.fx.prune(now);
  const hover = g.overHud ? -1 : hexAt(view, D.geo, p.x, p.y);
  drawWorld(b, s, view, atlas, { now, team: g.team, fx: g.fx, disp: D, hover });
  b.resetTransform();
  if (g.kind === 'attract') return;

  if (s.phase === P_PLAN && !s.over) b.rect(0, top, width, height - top, '#10203014');

  drawTopBar(g, b, width, top);
  if (me) drawHand(g, b, width, height, cardW, cardH, handY);
  drawPlanList(g, b, width, handY);
  drawMessages(g, b, width, height, top);
  // Hex details once the pointer rests on a hex (or with Shift).
  if (hover !== g.hx || p.down || Math.hypot(p.x - (g.hxx || 0), p.y - (g.hxy || 0)) > 4) { g.hx = hover; g.hxAt = now; g.hxx = p.x; g.hxy = p.y; }
  const rest = now - g.hxAt > 0.5 || input.isDown('ShiftLeft') || input.isDown('ShiftRight');
  if (hover >= 0 && !g.overHud && rest) {
    const lines = hexInfo(s, D.geo, g.team, hover), [first, ...rest2] = lines;
    tip(b, first, rest2, '#e8dcc4', p.x, p.y, width);
  }
  if (g.deckView && me) drawDeck(g, b, width, height);

  // Drag to pan.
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
  }
  if (p.released) g.drag = null;
  if (interactive && input.pressed('Escape') && !g.deckView) g.menu = !g.menu;
  if (interactive && input.pressed('Escape') && g.deckView) g.deckView = false;
  if (interactive && !ui.wantsKeyboard && me && planning(g)) {
    for (let k = 0; k < Math.min(9, me.hand.length); k++) if (input.pressed('Digit' + (k + 1))) clickCard(g, k);
    if (input.pressed('Backspace') && g.plan.length) removePlay(g, g.plan.length - 1);
    if (input.pressed('Enter') || input.pressed('Space')) commit(g);
  }
  if (interactive && !ui.wantsKeyboard && input.pressed('Tab')) g.deckView = !g.deckView;
  if (s.over) drawOver(g, width, height);
  else if (g.menu) gameMenu(g);
  if (s.over && g.kind === 'online' && !g.reported) { g.reported = true; client.send('result', { winner: s.winner }); }
}

/** A side's totals: the truth for your side (and when watching), else what your intel shows. */
function sideInfo(s, viewer, t) {
  if (viewer < 0 || viewer === t) {
    return { army: armyByType(s, t), gar: garrisonOf(s, t), w: workerCount(s, t), bases: basesOf(s, t).length, bank: s.players[t].bank, cap: bankCap(s, t), inc: incomeOf(s, t), known: false, age: '' };
  }
  const army = [0, 0, 0];
  let gar = 0, w = 0, bases = 0, oldest = s.round;
  for (let h = 0; h < s.hexes.length; h++) {
    const k = knownHex(s, viewer, h);
    if (!k) continue;
    for (let i = 0; i < 3; i++) army[i] += k.army[i];
    gar += k.gar; w += k.w; if (k.base) bases++;
    if (!s.vis[viewer][h] && (k.base || k.w || k.army.some((n) => n))) oldest = Math.min(oldest, k.round);
  }
  return { army, gar, w, bases, known: true, age: oldest < s.round ? ` · seen r${oldest}` : '' };
}

function drawTopBar(g, b, width, top) {
  const s = g.sess.state, team = viewTeam(g), compact = width < 640;
  b.gradientRect(0, 0, width, top, '#231d15f4', '#17130ef0');
  b.rect(0, top - 2, width, 2, '#e8c87a44');
  const sides = g.team === 1 ? [1, 0] : [0, 1];
  sides.forEach((t, i) => {
    const P = s.players[t], w = compact ? width / 2 - 24 : Math.min(300, width * 0.26), x = i === 0 ? 14 : width - 14 - w;
    const al = i === 0 ? 'left' : 'right', tx = i === 0 ? x : x + w;
    txt(b, `${nameOf(g, t)} · ${compact ? RACES[P.race].short : RACES[P.race].name}`, tx, 20, { size: compact ? 11 : 13, weight: 800, align: al, color: TEAM_COLORS[t], maxWidth: w });
    const k = sideInfo(s, g.team, t), q = k.known ? '≥' : '';
    const army = k.army.map((n, j) => `${'MRC'[j]}${n}`).join(' ');
    const line1 = `${q}${k.bases} base${k.bases === 1 ? '' : 's'} · ${q}${k.w} workers · army ${army}${k.gar ? ` +${k.gar}G` : ''}`;
    txt(b, compact ? `${q}${k.bases}b ${q}${k.w}w ${army}` : line1 + (k.known ? k.age : ''), tx, 37, { size: 11, color: '#c8bca4', align: al, maxWidth: w });
    const line2 = k.known ? `Tech ? · stance ?` : `Tech ${P.tech} · ${STANCE_NAMES[P.stance]}${g.team < 0 ? ` · bank ${k.bank}/${k.cap} +${k.inc}` : ''}`;
    if (!compact) txt(b, line2, tx, 52, { size: 11, color: '#a89a80', align: al, maxWidth: w });
    if (s.phase === P_PLAN && t !== g.team && g.team >= 0 && !compact) txt(b, P.committed ? 'READY' : 'planning…', i === 0 ? x + w + 10 : x - 10, 37, { size: 11, weight: 800, align: i === 0 ? 'left' : 'right', color: P.committed ? '#80ff90' : '#a89a80' });
  });
  const cx = width / 2, py = compact ? 70 : 42;
  if (compact) b.rect(0, 56, width, 22, '#17130ef0');
  txt(b, `ROUND ${s.round} / ${MAX_ROUNDS} · ${MAPS[s.map].name}`, compact ? 14 : cx, compact ? 71 : 18, { size: compact ? 10 : 12, weight: 900, align: compact ? 'left' : 'center', color: '#a89a80' });
  let phase, col;
  if (s.over) { phase = s.winner < 0 ? 'DRAW' : s.winner === team && g.team >= 0 ? 'VICTORY' : g.team >= 0 ? 'DEFEAT' : `${RACES[s.players[s.winner].race].short.toUpperCase()} WINS`; col = '#ffe3a0'; }
  else if (s.phase === P_PLAN) {
    const left = s.phaseEnd < 0x7fffffff ? ` · ${Math.max(0, Math.ceil((s.phaseEnd - s.tick) / S))}s` : '';
    phase = `PLANNING${left}`; col = '#7fe3ff';
  } else { phase = 'RESOLVING'; col = '#ff9a6a'; }
  txt(b, phase, cx, py, { size: compact ? 14 : 20, weight: 900, align: 'center', color: col });
  if (g.kind === 'online' && planning(g) && s.phaseEnd < 0x7fffffff && s.phaseEnd - s.tick < 2 * S) commit(g);
  if (g.kind === 'solo' || g.kind === 'watch') {
    const r = compact ? { x: width - 98, y: 58, w: 40, h: 18 } : { x: cx + 130, y: 14, w: 46, h: 28 };
    if ((compact || width > 860) && hudButton(b, g, r, `${g.sess.speed}×`, { size: 12 })) g.sess.speed = g.sess.speed >= 3 ? 1 : g.sess.speed + 1;
  }
  const mr = compact ? { x: width - 52, y: 58, w: 40, h: 18 } : { x: cx - 176, y: 14, w: 46, h: 28 };
  if ((compact || width > 860) && hudButton(b, g, mr, '☰', { size: compact ? 11 : 14 })) g.menu = !g.menu;
}

function drawHand(g, b, width, height, cw, ch, handY) {
  const s = g.sess.state, me = myPlayer(g), p = input.pointer, plan = planning(g);
  const n = me.hand.length;
  const chk = planCheck(s, g.team, g.plan);
  const bank = me.bank, ap = plan ? chk.ap : me.ap, bp = buildPlan(s, g.team);
  const want = [bp.wantProd ? `${bp.wantProd} production` : '', bp.wantBar ? `${bp.wantBar} barracks` : ''].filter(Boolean).join(', ');
  const bx = 14, by = handY - 58, compact = width < 640;
  b.rect(bx - 6, by - 4, 266, 52, '#17130ee8', 8);
  b.circle(bx + 10, by + 12, 8, '#5fd0e0');
  txt(b, `${bank}`, bx + 24, by + 18, { size: 18, weight: 900, color: '#9ff0ff' });
  txt(b, `/${bankCap(s, g.team)}  +${incomeOf(s, g.team)}/round`, bx + 24 + String(bank).length * 11, by + 18, { size: 11, weight: 800, color: '#a8c8d0' });
  txt(b, `Tech ${me.tech} · ${STANCE_NAMES[me.stance]}`, bx, by + 38, { size: 11, weight: 800, color: '#c8bca4', maxWidth: 170 });
  if (want) {
    b.rect(bx - 6, by - 26, 266, 20, '#17130ee8', 6);
    txt(b, `Economy will build: ${want}`, bx, by - 11, { size: 11, weight: 800, color: '#ffe3a0', maxWidth: 254 });
  }
  txt(b, 'ACTIONS', bx + 180, by + 12, { size: 9, weight: 900, color: '#a89a80' });
  for (let i = 0; i < Math.max(ap, ECON.actions); i++) b.rect(bx + 180 + i * 16, by + 20, 12, 18, i < ap ? '#e0ac3c' : '#3a3024', 3);
  drawDeckWidget(g, b, me, compact ? { x: width - 140, y: handY - 104, w: 130, h: 40 } : { x: bx + 270, y: by, w: 150, h: 44 });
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
      const c = planCheck(s, g.team, [...g.plan, { hand: i }]);
      const r = c.results[c.results.length - 1];
      if (!r.ok) err = r.reason;
    } else if (plan && pi >= 0 && !chk.results[pi].ok) err = chk.results[pi].reason;
    const lift = i === over ? 22 : pi >= 0 ? 14 : 0;
    const big = i === over ? 1.12 : 1;
    const w = cw * big, h = ch * big, x = x0 + i * step - (w - cw) / 2, y = handY - lift - (h - ch);
    drawCardFace(b, card, x, y, w, h, { race: me.race, dim: !plan, err, num: pi >= 0 ? pi + 1 : 0, glow: pi >= 0 ? '#e0ac3c' : '' });
  }
  if (over >= 0 && p.pressed && plan) clickCard(g, over);
  const rr = compact ? { x: width - 130, y: handY - 58, w: 120, h: 44 } : { x: width - 170, y: handY - 58, w: 156, h: 44 };
  if (s.phase === P_PLAN && !s.over) {
    if (plan) {
      const label = compact ? (g.plan.length ? `Ready (${g.plan.length})` : 'Pass') : g.plan.length ? `Ready (${g.plan.length} card${g.plan.length > 1 ? 's' : ''})` : 'Ready (pass)';
      if (hudButton(b, g, rr, label, { primary: true, size: 15 })) commit(g);
    } else hudButton(b, g, rr, 'Waiting…', { disabled: true });
  }
}

/** Draw pile · discard · total, as a button that opens the deck viewer. */
function drawDeckWidget(g, b, me, r) {
  const p = input.pointer, over = inside(p, r);
  if (over) g.overHud = true;
  b.rect(r.x, r.y, r.w, r.h, over ? '#2e271dee' : '#17130ee8', 8);
  b.rectOutline(r.x, r.y, r.w, r.h, '#e8c87a44', 1, 8);
  const total = me.deck.length + me.discard.length + me.hand.length;
  const col = (v, label, x) => {
    txt(b, String(v), x, r.y + r.h / 2 + 2, { size: 16, weight: 900, align: 'center', color: '#fff2d0' });
    txt(b, label, x, r.y + r.h - 4, { size: 8, weight: 800, align: 'center', color: '#a89a80' });
  };
  const k = r.w / 3;
  col(me.deck.length, 'DRAW', r.x + k * 0.5);
  col(me.discard.length, 'DISCARD', r.x + k * 1.5);
  col(total, 'DECK', r.x + k * 2.5);
  b.rect(r.x + k, r.y + 6, 1, r.h - 12, '#e8c87a33');
  b.rect(r.x + k * 2, r.y + 6, 1, r.h - 12, '#e8c87a33');
  if (over && p.pressed) g.deckView = !g.deckView;
}

function drawPlanList(g, b, width, handY) {
  const s = g.sess.state, me = myPlayer(g);
  let lines = [];
  if (me && planning(g) && g.plan.length) {
    const chk = planCheck(s, g.team, g.plan);
    lines = g.plan.map((pl, i) => ({ text: `${i + 1}. ${CARDS[me.hand[pl.hand]].name}`, sub: chk.results[i].ok ? '' : chk.results[i].reason, ok: chk.results[i].ok, i }));
  } else if (s.phase === P_RESOLVE && s.plays.length && app.time - (g.revealAt || 0) < 8) {
    lines = s.plays.filter((pl) => g.team < 0 || pl.team === g.team).map((pl) => ({ text: CARDS[pl.card].name, sub: pl.ok ? '' : pl.reason, ok: pl.ok, team: pl.team }));
    if (lines.length > 12) lines = lines.slice(0, 12);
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
    txt(b, l.text, x, y + 16, { size: 12, weight: 700, color: col, maxWidth: 150 });
    if (l.sub) txt(b, l.sub, x + w, y + 16, { size: 11, align: 'right', color: l.ok ? '#bcd6ff' : '#ff9a7a', maxWidth: 110 });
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

function tip(b, name, lines, color, px, py, width) {
  const w = 300, h = 26 + lines.length * 16;
  const x = Math.min(px + 16, width - w - 8), y = py + 18;
  b.rect(x, y, w, h, '#17130ef0', 6);
  b.rectOutline(x, y, w, h, color, 1, 6);
  txt(b, name, x + 10, y + 18, { size: 13, weight: 800, color, maxWidth: w - 20 });
  lines.forEach((l, i) => txt(b, l, x + 10, y + 36 + i * 16, { size: 11, color: '#e8dcc4', maxWidth: w - 20 }));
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
    sorted.forEach((ci, i) => drawCardFace(b, CARDS[ci], 24 + (i % per) * (cw + 6), y + Math.floor(i / per) * (ch + 6), cw, ch, { race: me.race }));
    y += Math.max(1, Math.ceil(list.length / per)) * (ch + 6) + 24;
  }
  if (input.pointer.pressed) g.deckView = false;
}

function drawOver(g, width, height) {
  const s = g.sess.state, team = g.team;
  const title = s.winner < 0 ? 'Draw' : team < 0 ? `${RACES[s.players[s.winner].race].name} wins` : s.winner === team ? 'Victory!' : 'Defeat';
  void width; void height;
  ui.panel('over', { w: 360, title }, () => {
    const P = s.players;
    const why = { taken: 'The main base was taken.', razed: 'Every base was razed.', rounds: 'Out of rounds: decided on what was left.', left: 'A side surrendered.' }[s.why] || '';
    if (why) ui.label(why, { size: 13 });
    ui.label(`Round ${s.round}. Kills ${P[0].kills} – ${P[1].kills}. Mined ${P[0].mined} – ${P[1].mined}. Cards played ${P[0].played} – ${P[1].played}.`, { dim: true, size: 13 });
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
  txt(b, 'Grow an economy · set your army\'s stance with cards · take the enemy main', width / 2, y + 34, { size: 16, align: 'center', color: '#efe6d2' });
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
      if (ui.button('Decks')) { deckEdit.race = Math.max(0, solo.race); deckEdit.back = 'menu'; screen = 'deck'; }
      if (ui.button('Watch CPUs')) startWatch();
    });
    ui.row(2, () => {
      if (ui.button('How to Play')) screen = 'how';
      if (ui.button('Account')) screen = 'account';
    });
    if (ui.button(app.fullscreen ? 'Exit fullscreen' : 'Fullscreen')) app.setFullscreen();
  });
}

/** Three race cards; returns the clicked race or -1. */
function racePicker(current, allowRandom = false) {
  let out = -1;
  const r = ui.alloc(132);
  const b = ui.batch, p = input.pointer, n = 3, w = (r.w - 8 * (n - 1)) / n;
  for (let i = 0; i < n; i++) {
    const x = r.x + i * (w + 8), on = current === i;
    const over = p.x >= x && p.x < x + w && p.y >= r.y && p.y < r.y + r.h;
    b.rect(x, r.y, w, r.h, on ? '#4a3e2e' : over ? '#3a3024' : '#231d15', 8);
    b.rectOutline(x, r.y, w, r.h, on ? RACE_FRAME[i] : '#e8c87a33', on ? 2 : 1, 8);
    RACE_ART[i].units.forEach((u, k) => sprite(b, atlas, `${u}_0`, x + w * (0.25 + k * 0.25), r.y + 80, 0.8, false));
    txt(b, RACES[i].name, x + w / 2, r.y + 104, { size: 13, weight: 800, align: 'center', color: RACE_FRAME[i] });
    txt(b, on ? 'selected' : '', x + w / 2, r.y + 122, { size: 10, align: 'center', color: '#a89a80' });
    if (over && input.pressed('Mouse0')) out = i;
  }
  if (current >= 0) ui.label(RACES[current].blurb, { dim: true, size: 12 });
  else if (allowRandom) ui.label('Random race (and its ready-made deck).', { dim: true, size: 12 });
  return out;
}

function soloScreen() {
  ui.panel('solo', { w: 560, title: 'Play vs CPU' }, () => {
    ui.label('Your race', { weight: 800 });
    const k = racePicker(solo.race);
    if (k >= 0) solo.race = k;
    ui.row(2, () => {
      ui.label(deckError(solo.race, decks[solo.race]) ? 'Deck: ready-made (yours is unfinished)' : 'Deck: yours', { dim: true, size: 12 });
      if (ui.button('Edit deck')) { deckEdit.race = solo.race; deckEdit.back = 'solo'; screen = 'deck'; }
    });
    ui.label('Opponent', { weight: 800 });
    ui.row(4, () => {
      if (ui.button('Random', { primary: solo.foe < 0 })) solo.foe = -1;
      RACES.forEach((r, i) => { if (ui.button(r.short, { primary: solo.foe === i })) solo.foe = i; });
    });
    ui.row(3, () => DIFFICULTY.forEach((d, i) => { if (ui.button(d.name, { primary: solo.difficulty === i })) solo.difficulty = i; }));
    ui.label('Map', { weight: 800 });
    ui.row(MAPS.length + 1, () => {
      if (ui.button('Random', { primary: solo.map < 0 })) solo.map = -1;
      MAPS.forEach((m, i) => { if (ui.button(m.name, { primary: solo.map === i })) solo.map = i; });
    });
    ui.label('No planning time limit in solo play. Rounds can resolve at 2× or 3×.', { dim: true, size: 12 });
    ui.row(2, () => {
      if (ui.button('Start', { primary: true })) startSolo();
      if (ui.button('Back') || ui.back()) screen = client.connected ? 'menu' : 'connecting';
    });
  });
}

/** The deck builder: the race's pool on top (click to add), your 15 below (click to remove). */
function deckScreen(width, height) {
  const b = app.batch, p = input.pointer, r = deckEdit.race, deck = decks[r];
  b.rect(0, 0, width, height, '#0d0b08f4');
  txt(b, 'DECK BUILDER', width / 2, 36, { size: 22, weight: 900, align: 'center', color: '#ffe3a0' });
  // Race tabs.
  RACES.forEach((rc, i) => {
    if (hudButton(b, null, { x: width / 2 - 225 + i * 154, y: 48, w: 146, h: 30 }, rc.short, { primary: i === r, size: 13 })) deckEdit.race = i;
  });
  const err = deckError(r, deck);
  txt(b, err ? `${deck.length} / ${ECON.deckSize} cards — ${err.startsWith('A deck') ? 'add more' : err}` : `${ECON.deckSize} / ${ECON.deckSize} cards — ready`, width / 2, 100, { size: 13, weight: 800, align: 'center', color: err ? '#ffb070' : '#80ff90' });
  const pool = poolOf(r), count = (c) => deck.filter((x) => x === c).length;
  const per = Math.max(4, Math.min(pool.length, Math.floor((width - 32) / 106)));
  const cw = Math.min(118, (width - 32) / per - 8), ch = cw / 0.7;
  const x0 = (width - per * (cw + 8) + 8) / 2;
  let y = 116;
  pool.forEach((ci, i) => {
    const x = x0 + (i % per) * (cw + 8), yy = y + Math.floor(i / per) * (ch + 8), n = count(ci), rr = { x, y: yy, w: cw, h: ch };
    const over = inside(p, rr), full = n >= ECON.maxCopies || deck.length >= ECON.deckSize;
    drawCardFace(b, CARDS[ci], x, yy, cw, ch, { race: r, count: n, glow: over && !full ? '#ffe3a0' : '', dim: full && !n });
    if (over && p.pressed && !full) { deck.push(ci); deck.sort((a, c) => a - c); saveDeck(r); sfx.card(); }
  });
  y += Math.ceil(pool.length / per) * (ch + 8) + 10;
  // The deck as a list.
  txt(b, 'YOUR DECK (click to remove)', x0, y + 10, { size: 11, weight: 900, color: '#a89a80' });
  y += 18;
  const uniq = [...new Set(deck)], colW = 180, cols = Math.max(1, Math.floor((width - 2 * x0) / colW));
  uniq.forEach((ci, i) => {
    const x = x0 + (i % cols) * colW, yy = y + Math.floor(i / cols) * 22, rr = { x, y: yy, w: colW - 8, h: 20 };
    const over = inside(p, rr);
    b.rect(rr.x, rr.y, rr.w, rr.h, over ? '#4a3e2e' : '#231d15', 5);
    txt(b, `${count(ci)}× ${CARDS[ci].name}`, x + 8, yy + 15, { size: 12, weight: 700, color: CARDS[ci].race >= 0 ? RACE_FRAME[CARDS[ci].race] : '#efe6d2' });
    if (over && p.pressed) { deck.splice(deck.indexOf(ci), 1); saveDeck(r); sfx.cancel(); }
  });
  const by = height - 52;
  if (hudButton(b, null, { x: width / 2 - 240, y: by, w: 150, h: 36 }, 'Ready-made', {})) { decks[r] = DEFAULT_DECKS[r].slice(); saveDeck(r); }
  if (hudButton(b, null, { x: width / 2 - 75, y: by, w: 150, h: 36 }, 'Clear', {})) decks[r] = [];
  if (hudButton(b, null, { x: width / 2 + 90, y: by, w: 150, h: 36 }, 'Done', { primary: true }) || input.pressed('Escape')) {
    screen = deckEdit.back;
    if (screen === 'lobby') sendDeck(true);
  }
}

let sentDeck = '';
/** Tell the room which deck you bring (for the race you picked). */
function sendDeck(force = false) {
  const room = client.room;
  if (!room) return;
  const me = room.players.find((p) => client.player && p.id === client.player.id);
  if (!me) return;
  const race = (room.meta && room.meta.races || {})[me.id] ?? -1;
  const deck = deckFor(race);
  const key = `${room.id}:${race}:${deck ? deck.join(',') : ''}`;
  if (!force && key === sentDeck) return;
  sentDeck = key;
  client.send('deck', { deck: deck || [] });
}

function lobbyScreen() {
  const room = client.room;
  if (!room) { screen = 'menu'; return; }
  const meta = room.meta || {};
  const me = room.players.find((p) => client.player && p.id === client.player.id);
  if (me && room.phase === 'lobby') sendDeck();
  ui.panel('lobby', { w: 560, title: room.private ? `Private duel · ${room.code}` : 'Quick Match' }, () => {
    if (room.private) ui.label(`Share the code ${room.code} with your opponent.`, { dim: true, size: 12 });
    if (meta.result) ui.label(`Last match: ${meta.result.winner < 0 ? 'draw' : (meta.result.players || [])[meta.result.winner] + ' won'} (${meta.result.reason})`, { dim: true, size: 12 });
    room.players.forEach((p) => {
      const rc = (meta.races || {})[p.id];
      const tags = [rc >= 0 ? RACES[rc].short : 'random', p.id === meta.host ? 'host' : '', p.ready ? 'ready' : ''].filter(Boolean).join(' · ');
      ui.selectable(p.name, !!me && p.id === me.id, { id: 'p' + p.id, right: tags });
    });
    if (room.players.length < 2) ui.label('Waiting for an opponent — or ready up alone to fight the CPU.', { dim: true, size: 12 });
    if (me && room.phase === 'lobby') {
      const cur = (meta.races || {})[me.id] ?? -1;
      const k = racePicker(cur, true);
      if (k >= 0) client.send('race', { race: k });
      if (cur >= 0 && ui.button(deckError(cur, decks[cur]) ? 'Edit deck (ready-made for now)' : 'Edit deck')) { deckEdit.race = cur; deckEdit.back = 'lobby'; screen = 'deck'; }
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
  ui.panel('how', { w: 720, title: 'How to Play' }, () => {
    const L = (t) => ui.label(t, { size: 13, dim: true });
    L('Win by taking the enemy main base, or by razing every base they have. The map is a dozen or so hexes; each turn both commanders plan with cards, then the round resolves at once and both see what happened.');
    L('The economy runs itself and is the only thing that spends. Workers mine 1 resource each on a base hex (up to its slots, until the hex runs dry). Each round it first builds toward its targets, then each production building makes a worker (1) and each barracks an army unit (2, taking turns between the types your tech allows). Resources past what you can hold build stores.');
    L('Cards are orders: they cost nothing and pick no targets. Each gives you something now or changes a behaviour. Stances — Advance, Retreat, Harass, Regroup — set what your whole army does every round until you play another (the same one again is a forced march: two hexes). Expand and Amass raise how many production buildings and barracks your economy keeps; it builds them itself as soon as it can pay (3 and 5), founding a new base when your bases are full. Fortify adds a garrison that never leaves your main; Tech unlocks ranged at 1 and cavalry at 2.');
    L('Armies move one hex a round. Where both sides stand on a hex they fight: melee beats cavalry, cavalry beats ranged, ranged beats melee — each unit kills 2 of the type it beats first, then the rest trade evenly. A side left with no forces on a hex loses its workers and buildings there.');
    L('Fog of war: you see hexes where you have something, and the ones next to them. Elsewhere you see what you saw last, and when. Scout sends a runner to the enemy main; Watchers leave a hidden lookout.');
    L(`Your deck: ${ECON.deckSize} cards from your race's pool, at most ${ECON.maxCopies} of each (Decks on the menu). Each round you draw ${ECON.hand} and may play ${ECON.actions}; cards marked NO ACT take none. Both plans resolve one card each in turn; only a tactic whose units are gone by then fizzles. You see how many cards the enemy played, not which.`);
    L('Controls: click a card (or 1–9) to add it to the plan, again to remove · Enter/Space: Ready · Tab: your deck · drag, WASD or arrows to pan, wheel to zoom · rest on a hex (or hold Shift) for details.');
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

/** @type {any} */ (window).__muster = { client, get G() { return G; }, get screen() { return screen; }, go: (v) => { screen = v; }, startSolo, startWatch, solo, decks, encode, app };

connect();

app.run(({ dt, width, height }) => {
  if (screen === 'game' && G) {
    gameFrame(G, width, height, dt, !G.help);
    if (G && G.help) howScreen(() => { G.help = false; });
  } else if (screen === 'deck') {
    deckScreen(width, height);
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
