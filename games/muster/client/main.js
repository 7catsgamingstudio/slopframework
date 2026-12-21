// Muster client: menus, race and deck pick, solo vs the CPU (offline), online
// 1v1 over the lockstep relay (a CPU commands an empty side), watching two
// CPUs, the low-poly 3D world (drawn from the display layer, under fog of
// war), and a card-game table: a fanned hand you drag cards from into the
// play zone (with undo), the deck, draw and discard piles to look through,
// the turn timer, and the round's timeline while it plays out. Cards pick no
// targets: what they do is decided by the logic layer from what your side knows.
import {
  createApp, GameClient, identity, AccountWidget, LockstepSession, LocalLockstep, createTheme, defaultTheme,
  RoomList, drawOpenRooms,
} from '../lib/slop/index.js';
import {
  musterSim, P_PLAN, P_RESOLVE, planCheck, armyByType, workerCount, basesOf, bankCap, incomeOf, garrisonOf, knownHex, buildPlan,
} from './sim.js';
import { encode, MAX_PLAYS } from './cmd.js';
import { CARDS, poolOf, DEFAULT_DECKS, deckError } from './cards.js';
import {
  S, TICK_RATE, TICKS_PER_TURN, RACES, TEAM_COLORS, ECON, MAX_ROUNDS, DIFFICULTY, STANCE_NAMES, TYPE_NAMES, TYPE_PLURAL, BUILD_NAMES, MAPS, PLAN,
} from './defs.js';
import { DARK, View, Fx, Scene, Portraits, txt, alphaHex, hexAt, hexInfo, focusBox } from './render.js';
import { Display } from './display.js';
import { R } from './world.js';

const theme = createTheme(defaultTheme, {
  radius: 3,
  colors: {
    panel: '#0a1118f2', panelBorder: '#4fb6d833', title: '#bfeaff', text: '#dbe7ef', dim: '#7f94a6',
    button: '#172633', buttonHover: '#233a4c', buttonActive: '#101c27', primary: '#1d8fb4', primaryHover: '#35bce0',
    primaryText: '#03131b', focus: '#8fe4ff', accent: '#35bce0', selection: '#1d8fb455', field: '#05090d',
  },
});
const app = await createApp({ clearColor: DARK, theme });
const { ui, input, audio } = app;
const id = identity();
const client = new GameClient({ game: 'muster' });
const account = new AccountWidget(id);
const r3d = app.r3d;
r3d.light = { dir: [0.45, -0.85, 0.35], color: [0.76, 0.71, 0.7] };
r3d.ambient = { sky: [0.27, 0.32, 0.43], ground: [0.2, 0.12, 0.09] };   // cold sky, warm bounce off the magma
const scene = new Scene(app.gl);
const portraits = new Portraits(app.gl, r3d, [app.canvas.width, app.canvas.height]);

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
  battle: () => [0, 3, 7, 6].forEach((st, i) => audio.tone({ freq: 147 * 2 ** (st / 12), duration: 0.1, delay: i * 0.08, volume: 0.07, type: 'square' })),
  plan: () => [12, 7].forEach((st, i) => audio.tone({ freq: 294 * 2 ** (st / 12), duration: 0.12, delay: i * 0.1, volume: 0.06, type: 'triangle' })),
  win: () => [0, 4, 7, 12, 16, 19, 24].forEach((st, i) => audio.tone({ freq: 523 * 2 ** (st / 12), duration: 0.16, delay: i * 0.1, volume: 0.08, type: 'square' })),
  lose: () => [7, 5, 3, 0].forEach((st, i) => audio.tone({ freq: 330 * 2 ** (st / 12), duration: 0.3, delay: i * 0.2, volume: 0.07, type: 'triangle' })),
};

// --- games -----------------------------------------------------------------------------------------------

function newGame(kind, sess, slot, names) {
  const g = {
    kind, sess, slot, team: slot >= 0 && slot < 2 ? slot : -1, names,
    view: new View(), fx: new Fx(), disp: null,
    plan: [], sent: false, pile: null, menu: false, cards: [], userCam: false,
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
  const params = { seed, races: [solo.race, solo.foe], map: solo.map, decks: [deckFor(solo.race), null], difficulty: solo.difficulty, humans: 1 };
  const sess = new LocalLockstep(musterSim, { params, slots: [{ slot: 0, id: 'me', name: me }], slot: 0, tickRate: TICK_RATE, ticksPerTurn: TICKS_PER_TURN });
  endGame();
  G = newGame('solo', sess, 0, [me]);
  pushMsg('Plan your first moves: pick cards from your hand, then press End turn.', '#bfeaff');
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

function pushMsg(text, color = '#dbe7ef') {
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
  const s = g.sess.state, now = app.time, live = g === G, D = disp(g), w = D.w, team = g.team;
  D.events(s);
  const sees = (h) => team < 0 || s.vis[team][h];
  const at = (part) => (s.show && s.events.some((e) => e.k === 'battle') ? s.show[part][0] / S / (g.sess.speed || 1) : 0);
  const pop = (h, text, color, delay = 0) => { const [x, z] = w.centre[h]; g.fx.add({ kind: 'text', x, z, text, color, dur: 2, t0: now + delay }, now); };
  for (const ev of s.events) {
    switch (ev.k) {
      case 'fight':
        if (sees(ev.hex)) {
          const [x, z] = w.centre[ev.hex];
          g.fx.add({ kind: 'ring', x, z, r: R * 1.6, color: '#ff8a3c', dur: 0.9, t0: now + (s.show ? s.show.fight[0] / S / (g.sess.speed || 1) : 0) }, now);
          if (live) sfx.hit();
          ev.loss.forEach((l, t) => { const n = l.reduce((a, c) => a + c, 0); if (n) pop(ev.hex, `−${n}`, TEAM_COLORS[t], at('fight') + 0.8 + t * 0.3); });
        }
        break;
      case 'raze':
        if (sees(ev.hex)) { if (live) sfx.boom(); pop(ev.hex, ev.base ? 'Hub destroyed!' : 'Destroyed', '#ff8a3c', at('fight') + 0.8); }
        if (live && team >= 0 && ev.team === team) pushMsg(`Your ${ev.base ? 'hub' : 'buildings'} in a region ${ev.base ? 'was' : 'were'} destroyed.`, '#ff9a7a');
        break;
      case 'made':
        if (team < 0 || ev.team === team) pop(ev.hex, `+${ev.n} ${ev.n === 1 ? TYPE_NAMES[ev.type].toLowerCase() : TYPE_PLURAL[ev.type]}`, TEAM_COLORS[ev.team], at('econ') + 0.2);
        break;
      case 'garrison':
        if (team < 0 || ev.team === team) pop(ev.hex, `+${ev.n} turret${ev.n === 1 ? '' : 's'}`, '#ffc46a', at('econ') + 0.2);
        break;
      case 'worker':
        if (team < 0 || ev.team === team) pop(ev.hex, '+1 harvester', '#8ff5e0', at('econ') + 0.5);
        break;
      case 'build':
        if (team < 0 || ev.team === team) { pop(ev.hex, `+${BUILD_NAMES[ev.kind]}`, '#bfeaff', at('econ') + 0.1); if (live && ev.kind !== 'store') sfx.build(); }
        break;
      case 'base':
        if (sees(ev.hex)) pop(ev.hex, 'New hub', TEAM_COLORS[ev.team]);
        if (live && team >= 0 && ev.team !== team && s.vis[team][ev.hex]) pushMsg('The enemy built a new hub.', TEAM_COLORS[ev.team]);
        break;
      case 'tech':
        if (live && (team < 0 || ev.team === team)) pushMsg(`${who(g, ev.team)}: tech ${ev.level} — foundries now make ${TYPE_PLURAL[ev.level]} too.`, '#bcd6ff');
        break;
      case 'stance':
        if (live && (team < 0 || ev.team === team)) pushMsg(`${who(g, ev.team)}: army ${STANCE_NAMES[ev.s].toLowerCase()}.`, TEAM_COLORS[ev.team]);
        break;
      case 'march':
        if (live && (team < 0 || ev.team === team)) pushMsg(`${who(g, ev.team)}: forced march — two regions this round.`, TEAM_COLORS[ev.team]);
        break;
      case 'target':
        if (live && (team < 0 || ev.team === team)) pushMsg(`${who(g, ev.team)}: ${BUILD_NAMES[ev.kind]} target ${ev.n} — built as soon as it can be paid.`, '#bfeaff');
        break;
      case 'watchlost':
        if (live && ev.team === team) pushMsg('A listening post was found and lost.', '#ff9a7a');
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
    } else if (ev.k === 'left' && ev.team !== team) pushMsg(`${nameOf(g, ev.team)} left — the CPU takes command.`, '#bfeaff');
    else if (ev.k === 'over' && !g.seenOver) {
      g.seenOver = true;
      if (team >= 0) (ev.winner === team ? sfx.win : sfx.lose)();
    }
  }
}

// --- card faces ----------------------------------------------------------------------------------------------

const RACE_FRAME = ['#ffb04a', '#a8e05a', '#b48cff'];
const TYPE_LABEL = { stance: 'STANCE', economy: 'ECONOMY', scout: 'SCOUT', tactic: 'TACTIC', meta: 'ACTIONS', race: 'RACE' };
const GLYPH = { advance: '⚔', retreat: '⌂', harass: '✗', regroup: '◎', scout: '◉', watch: '◉', volley: '➶', charge: '➤', shieldwall: '⛨', multitask: '❖', burrow: '◌', foresight: '◉' };
/** Which portrait a card shows. */
const ART = { advance: 'u0', retreat: 'hall', harass: 'u2', regroup: 'u1', expand: 'production', amass: 'barracks', fortify: 'garrison', bastion: 'garrison', scout: 'worker', watch: 'worker', volley: 'u1', charge: 'u2', shieldwall: 'u0', burrow: 'u0', foresight: 'u1' };

function cardArt(b, card, race, ax, ay, aw, ah, k, frame) {
  const f = card.fx[0];
  if (card.id === 'tech') {
    [0, 1, 2].forEach((t) => portraits.draw(b, race, `u${t}`, ax + aw * t / 3 - aw * 0.04, ay + ah * 0.08, aw * 0.42, ah * 0.92));
  } else {
    const name = f.op === 'levy' ? `u${f.type}` : ART[card.id];
    if (name) portraits.draw(b, race, name, ax, ay - ah * 0.04, aw, ah * 1.06);
  }
  const g = GLYPH[card.id];
  if (g) {
    b.circle(ax + 14 * k, ay + 14 * k, 11 * k, '#000000aa');
    txt(b, g, ax + 14 * k, ay + 19 * k, { size: 14 * k, align: 'center', color: frame });
  }
  if (f.n && (f.op === 'levy' || f.op === 'fortify' || f.op === 'volley')) {
    b.rect(ax + aw - 34 * k, ay + ah - 22 * k, 30 * k, 18 * k, '#000000aa', 5 * k);
    txt(b, `×${f.n}`, ax + aw - 19 * k, ay + ah - 8 * k, { size: 13 * k, weight: 900, align: 'center', color: '#ffffff' });
  }
}

const needs = (q) => `${q.n} ${q.n === 1 ? TYPE_NAMES[q.type].toLowerCase() : TYPE_PLURAL[q.type]}`;

/** Draw a card face. o: {race, dim, err, glow, count} */
function drawCardFace(b, card, x, y, w, h, o = {}) {
  const k = w / 128, frame = card.race >= 0 ? RACE_FRAME[card.race] : '#b8c4d0';
  if (o.glow) b.rect(x - 4 * k, y - 4 * k, w + 8 * k, h + 8 * k, alphaHex(o.glow, 0.6), 6 * k);
  b.rect(x + 3 * k, y + 6 * k, w, h, '#00000070', 4 * k);
  b.gradientRect(x, y, w, h, '#17232f', '#080d13', 4 * k);
  b.rectOutline(x, y, w, h, frame, Math.max(1.5, 2 * k), 4 * k);
  const ax = x + 7 * k, ay = y + 24 * k, aw = w - 14 * k, ah = 70 * k;
  b.gradientRect(ax, ay, aw, ah, alphaHex(frame, 0.4), '#05070b', 2 * k);
  cardArt(b, card, o.race ?? Math.max(0, card.race), ax, ay, aw, ah, k, frame);
  if (card.ap === 0) {
    b.rect(x + 6 * k, y + 6 * k, 30 * k, 13 * k, '#1a4a5a', 2 * k);
    txt(b, 'FREE', x + 21 * k, y + 16 * k, { size: 8 * k, weight: 900, align: 'center', color: '#8ff5e0' });
  }
  txt(b, card.name, x + w / 2 + (card.ap === 0 ? 12 * k : 0), y + 17 * k, { size: 11.5 * k, weight: 800, align: 'center', color: '#eaf6ff', maxWidth: w - 44 * k });
  if (w < 90) { if (o.dim) b.rect(x, y, w, h, '#00000080', 4 * k); return; }
  txt(b, `${TYPE_LABEL[card.type]} · ${card.race >= 0 ? RACES[card.race].short : 'Any'}`, x + w / 2, y + 106 * k, { size: 8.5 * k, weight: 800, align: 'center', color: frame });
  let ty = y + 117 * k;
  if (card.req) { txt(b, `Needs ${needs(card.req)}`, x + w / 2, ty + 2 * k, { size: 9 * k, weight: 800, align: 'center', color: '#ffc870' }); ty += 12 * k; }
  txt(b, card.text, x + 8 * k, ty + 2 * k, { size: (card.text.length > 150 ? 8.2 : 9) * k, color: '#cddbe5', maxWidth: w - 16 * k, lineHeight: 1.12 });
  if (o.dim) b.rect(x, y, w, h, '#00000080', 4 * k);
  if (o.err) {
    b.rect(x, y + h - 24 * k, w, 24 * k, '#7a1a14ee', 0);
    txt(b, o.err, x + w / 2, y + h - 9 * k, { size: 9 * k, weight: 800, align: 'center', color: '#ffd0c8', maxWidth: w - 6 * k });
  }
  if (o.count != null) {
    b.rect(x + w - 34 * k, y + h - 24 * k, 30 * k, 20 * k, o.count ? '#35bce0' : '#172633', 6 * k);
    txt(b, `×${o.count}`, x + w - 19 * k, y + h - 9 * k, { size: 12 * k, weight: 900, align: 'center', color: o.count ? '#03131b' : '#7f94a6' });
  }
}

/** A card's back (the enemy's plays, the piles). */
function drawCardBack(b, x, y, w, h, color = '#1d8fb4') {
  const k = w / 128;
  b.rect(x + 2 * k, y + 4 * k, w, h, '#00000060', 4 * k);
  b.gradientRect(x, y, w, h, '#14222e', '#080f16', 4 * k);
  b.rectOutline(x, y, w, h, color, Math.max(1, 2 * k), 4 * k);
  b.rectOutline(x + 8 * k, y + 8 * k, w - 16 * k, h - 16 * k, alphaHex(color, 0.5), 1, 3 * k);
  b.ring(x + w / 2, y + h / 2, 26 * k, alphaHex(color, 0.7), Math.max(1, 3 * k));
  txt(b, 'M', x + w / 2, y + h / 2 + 10 * k, { size: 28 * k, weight: 900, align: 'center', color: alphaHex(color, 0.8) });
}

/** Draw a card rotated about its bottom centre. */
function cardAt(b, draw, cx, by, w, h, rot) {
  if (!rot) { draw(cx - w / 2, by - h); return; }
  b.push(); b.translate(cx, by); b.rotate(rot); draw(-w / 2, -h); b.pop();
}

const inside = (p, r) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;

/** A plain button drawn in the batch; returns true when clicked. */
function hudButton(b, g, r, label, o = {}) {
  const p = input.pointer, over = inside(p, r);
  if (over && g) g.overHud = true;
  const col = o.disabled ? '#101a23' : o.primary ? (over ? '#35bce0' : '#1d8fb4') : over ? '#233a4c' : '#172633';
  b.rect(r.x, r.y, r.w, r.h, col, o.round ?? 3);
  b.rectOutline(r.x, r.y, r.w, r.h, o.primary ? '#bfeaff' : '#4fb6d844', 1, o.round ?? 3);
  txt(b, label, r.x + r.w / 2, r.y + r.h / 2 + (o.size || 14) * 0.36, { size: o.size || 14, weight: 800, align: 'center', color: o.disabled ? '#48596a' : o.primary ? '#03131b' : '#dbe7ef' });
  return !o.disabled && over && p.pressed;
}

// --- planning --------------------------------------------------------------------------------------------------

function myPlayer(g) { return g.team >= 0 ? g.sess.state.players[g.team] : null; }
const planning = (g) => g.team >= 0 && g.sess.state.phase === P_PLAN && !g.sess.state.players[g.team].committed && !g.sent;

function addPlay(g, play) {
  if (g.plan.length >= MAX_PLAYS || g.plan.some((p) => p.hand === play.hand)) return false;
  const chk = planCheck(g.sess.state, g.team, [...g.plan, play]);
  const last = chk.results[chk.results.length - 1];
  if (!last.ok) { sfx.error(); pushMsg(`${CARDS[myPlayer(g).hand[play.hand]].name}: ${last.reason}`, '#ff9a7a'); return false; }
  g.plan.push(play);
  sfx.card();
  return true;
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

/** Sizes and places of the card UI for a screen. */
function layout(g, width, height) {
  const compact = width < 700, top = compact ? 74 : 58;
  const ch = Math.round(Math.max(150, Math.min(272, height * 0.31, (width - 40) / 3.3 / 0.7))), cw = Math.round(ch * 0.7);
  const handTop = height - ch * 0.78;       // the hand pokes up from the bottom edge
  const zs = 0.58, zw = Math.round(cw * zs), zh = Math.round(ch * zs);
  const zy = Math.max(top + 120, handTop - zh - 46);
  const pileW = compact ? 50 : 66;
  return { compact, top, cw, ch, handTop, zw, zh, zy, pileW, fieldBottom: handTop - 10 };
}

function gameFrame(g, width, height, dt, interactive) {
  g.sess.update();
  g.dt = dt;
  const s = g.sess.state, b = app.batch, p = input.pointer, now = app.time, D = disp(g);
  const me = myPlayer(g);
  g.overHud = !interactive || ui.wantsPointer;
  const L = layout(g, width, height);
  // Camera: framed on what you can see at the start of each phase (unless you moved it); drag, WASD and the wheel move it.
  const view = g.view, w = D.w;
  view.area = w.centre;
  if (g.team === 1 && !g.yawSet) { view.yaw = Math.atan2(-w.dir[0], -w.dir[1]); g.yawSet = true; }
  else if (!g.yawSet) { view.yaw = Math.atan2(w.dir[0], w.dir[1]); g.yawSet = true; }
  // The field the camera frames: above the play zone while you plan, above the hand while the round plays.
  const zoneUp = me && s.phase === P_PLAN && !s.over;
  const fieldTop = L.top + 30, fieldBot = g.kind === 'attract' || !me ? height : zoneUp ? L.zy - 24 : L.fieldBottom;
  view.w = width; view.h = height;
  const lift = height / 2 - (fieldTop + fieldBot) / 2;
  view.lift += (lift - view.lift) * Math.min(1, dt * 3);
  const box = () => (g.kind === 'attract' ? w.bounds : focusBox(s, w, g.team, s.phase === P_RESOLVE ? [...D.fights.keys()] : []));
  const phaseKey = `${s.round}:${s.phase}`;
  if (g.framed !== phaseKey) {
    if (g.framed == null) view.lift = lift;
    if (g.framed == null || !g.userCam) view.frame(box(), width * 0.9, (fieldBot - fieldTop) * 0.9, g.framed == null);
    g.framed = phaseKey; g.userCam = false;
  }
  if (interactive && !ui.wantsKeyboard) {
    const sp = 600 * dt;
    if (input.isDown('ArrowLeft') || input.isDown('KeyA')) { view.pan(-sp, 0); g.userCam = true; }
    if (input.isDown('ArrowRight') || input.isDown('KeyD')) { view.pan(sp, 0); g.userCam = true; }
    if (input.isDown('ArrowUp') || input.isDown('KeyW')) { view.pan(0, sp); g.userCam = true; }
    if (input.isDown('ArrowDown') || input.isDown('KeyS')) { view.pan(0, -sp); g.userCam = true; }
    if (input.pressed('KeyC')) { view.frame(box(), width * 0.9, (fieldBot - fieldTop) * 0.9); g.userCam = false; }
    if (p.wheel && !ui.wantsPointer && !g.pile) { view.zoomBy(Math.exp(p.wheel * 0.0012)); g.userCam = true; }
  }
  view.update(width, height, dt);
  // A drag on the map (started below) holds the ground under the pointer.
  if (g.pan && p.down) {
    if (!g.pan.moved && Math.hypot(p.x - g.pan.x, p.y - g.pan.y) > 5) g.pan.moved = g.userCam = true;
    if (g.pan.moved && g.pan.held) { view.drag(g.pan.held, p.x, p.y); view.update(width, height); }
  }

  // World: the display layer plays the round out; the scene draws it under the viewer's fog.
  D.update(s, g.sess.alpha || 0, dt);
  D.fightFx(s, g.team);
  g.fx.prune(now);
  const hover = g.overHud || g.drag ? -1 : hexAt(view, D, p.x, p.y);
  scene.draw(app.r3d, s, view, { now, team: g.team, fx: g.fx.items, disp: D, hover });
  scene.labels(b, s, view, { now, team: g.team, fx: g.fx, disp: D });
  if (g.kind === 'attract') return;

  drawTopBar(g, b, width, L);
  drawTimeline(g, b, width, L);
  drawMessages(g, b, width, height, L.top);
  if (me) {
    drawEconomy(g, b, width, height, L);
    drawPiles(g, b, width, height, L);
    drawHand(g, b, width, height, L);
  }
  // Tile details once the pointer rests on a tile (or with Shift).
  if (hover !== g.hx || p.down || Math.hypot(p.x - (g.hxx || 0), p.y - (g.hxy || 0)) > 4) { g.hx = hover; g.hxAt = now; g.hxx = p.x; g.hxy = p.y; }
  const rest = now - g.hxAt > 0.5 || input.isDown('ShiftLeft') || input.isDown('ShiftRight');
  if (hover >= 0 && !g.overHud && rest && !g.pile && (p.x > 0 || p.y > 0) && !L.compact) {
    const [first, ...more] = hexInfo(s, w, g.team, hover);
    tip(b, first, more, '#cddbe5', p.x, p.y, width);
  }
  if (g.pile && me) drawPile(g, b, width, height);

  // Take hold of the map to pan.
  if (interactive && !g.overHud && !ui.wantsPointer && !g.drag && !g.pile) {
    if (p.pressed) g.pan = { x: p.x, y: p.y, moved: false, held: view.grab(p.x, p.y) };
  }
  if (p.released) g.pan = null;
  if (interactive && input.pressed('Escape')) { if (g.pile) g.pile = null; else g.menu = !g.menu; }
  if (interactive && !ui.wantsKeyboard && me && planning(g)) {
    for (let k = 0; k < Math.min(9, me.hand.length); k++) if (input.pressed('Digit' + (k + 1))) clickCard(g, k);
    if ((input.pressed('Backspace') || (input.pressed('KeyZ') && (input.isDown('ControlLeft') || input.isDown('MetaLeft')))) && g.plan.length) removePlay(g, g.plan.length - 1);
    if (input.pressed('Enter') || input.pressed('Space')) commit(g);
  }
  if (interactive && !ui.wantsKeyboard && me && input.pressed('Tab')) g.pile = g.pile ? null : 'deck';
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

function drawTopBar(g, b, width, L) {
  const s = g.sess.state, team = viewTeam(g), compact = L.compact, top = L.top;
  b.gradientRect(0, 0, width, top, '#0d161ff0', '#070c12e8');
  b.rect(0, top - 2, width, 2, '#4fb6d844');
  const sides = g.team === 1 ? [1, 0] : [0, 1];
  sides.forEach((t, i) => {
    const P = s.players[t], w = compact ? width / 2 - 24 : Math.min(320, width * 0.28), x = i === 0 ? 14 : width - 14 - w;
    const al = i === 0 ? 'left' : 'right', tx = i === 0 ? x : x + w;
    txt(b, `${nameOf(g, t)} · ${compact ? RACES[P.race].short : RACES[P.race].name}`, tx, 20, { size: compact ? 11 : 13, weight: 800, align: al, color: TEAM_COLORS[t], maxWidth: w });
    const k = sideInfo(s, g.team, t), q = k.known ? '≥' : '';
    const army = k.army.map((n, j) => `${'AGS'[j]}${n}`).join(' ');
    const line1 = `${q}${k.bases} hub${k.bases === 1 ? '' : 's'} · ${q}${k.w} harvesters · army ${army}${k.gar ? ` +${k.gar}T` : ''}`;
    txt(b, compact ? `${q}${k.bases} hub ${q}${k.w} harv ${army}` : line1 + (k.known ? k.age : ''), tx, 37, { size: 11, color: '#a4b7c5', align: al, maxWidth: w });
    const line2 = k.known ? 'Tech ? · stance ?' : `Tech ${P.tech} · ${STANCE_NAMES[P.stance]}${g.team < 0 ? ` · bank ${k.bank}/${k.cap} +${k.inc}` : ''}`;
    if (!compact) txt(b, line2, tx, 52, { size: 11, color: '#7f94a6', align: al, maxWidth: w });
  });
  const cx = width / 2;
  txt(b, `ROUND ${s.round} / ${MAX_ROUNDS} · ${MAPS[s.map].name}`, cx, compact ? 69 : 16, { size: compact ? 10 : 11, weight: 900, align: 'center', color: '#7f94a6' });
  let phase, col;
  if (s.over) { phase = s.winner < 0 ? 'DRAW' : s.winner === team && g.team >= 0 ? 'VICTORY' : g.team >= 0 ? 'DEFEAT' : `${RACES[s.players[s.winner].race].short.toUpperCase()} WINS`; col = '#bfeaff'; }
  else if (s.phase === P_PLAN) { phase = g.team >= 0 && (g.sent || s.players[g.team].committed) ? 'WAITING' : 'YOUR TURN'; col = '#7fe3ff'; }
  else { phase = 'RESOLVING'; col = '#ff9a6a'; }
  txt(b, phase, cx, compact ? 48 : 40, { size: compact ? 15 : 20, weight: 900, align: 'center', color: col });
  // The turn timer: a bar under the phase.
  if (s.phase === P_PLAN && !s.over && s.phaseEnd < 0x7fffffff) {
    const left = Math.max(0, (s.phaseEnd - s.tick) / S), frac = Math.min(1, left / (PLAN / S));
    const bw = compact ? 120 : 180, bx = cx - bw / 2, by = compact ? 52 : 47;
    b.rect(bx, by, bw, 5, '#00000080', 3);
    b.rect(bx, by, bw * frac, 5, left < 10 ? '#ff7a5a' : '#7fe3ff', 3);
    txt(b, `${Math.ceil(left)}s`, bx + bw + 8, by + 6, { size: 11, weight: 900, color: left < 10 ? '#ff9a7a' : '#a8d8e8' });
    // The other side's status.
    if (g.team >= 0) {
      const foe = s.players[1 - g.team];
      txt(b, foe.committed ? 'enemy ready ✓' : 'enemy planning…', bx - 8, by + 6, { size: 11, weight: 800, align: 'right', color: foe.committed ? '#80ff90' : '#7f94a6' });
    }
  }
  if (g.kind === 'online' && planning(g) && s.phaseEnd < 0x7fffffff && s.phaseEnd - s.tick < 2 * S) commit(g);
  if (g.kind === 'solo' || g.kind === 'watch') {
    const r = compact ? { x: width - 98, y: top + 6, w: 40, h: 22 } : { x: cx + 150, y: 12, w: 46, h: 28 };
    if (hudButton(b, g, r, `${g.sess.speed}×`, { size: 12 })) g.sess.speed = g.sess.speed >= 3 ? 1 : g.sess.speed + 1;
  }
  const mr = compact ? { x: width - 52, y: top + 6, w: 40, h: 22 } : { x: cx - 196, y: 12, w: 46, h: 28 };
  if (hudButton(b, g, mr, '☰', { size: compact ? 12 : 14 })) g.menu = !g.menu;
}

/** While resolving: the round's parts as a bar, with how fast it plays. */
function drawTimeline(g, b, width, L) {
  const s = g.sess.state, D = disp(g), sh = D.show;
  if (s.phase !== P_RESOLVE || !sh || s.over) return;
  const bw = Math.min(420, width - 40), bx = (width - bw) / 2, by = L.top + 8, len = sh.len / S, T = Math.min(len, D.showT);
  b.rect(bx - 8, by - 4, bw + 16, 34, '#070c12d8', 3);
  const parts = [['Cards', sh.cards], ['March', sh.move], ['Battle', sh.fight], ['Economy', sh.econ]];
  for (const [name, [a, c]] of parts) {
    if (c <= a) continue;
    const x0 = bx + (a / sh.len) * bw, x1 = bx + Math.min(1, c / sh.len) * bw, on = T * S >= a && T * S < c;
    b.rect(x0 + 1, by + 14, Math.max(2, x1 - x0 - 2), 8, on ? '#35bce0' : '#233a4c', 3);
    if (x1 - x0 > 40) txt(b, name, (x0 + x1) / 2, by + 11, { size: 9, weight: 900, align: 'center', color: on ? '#bfeaff' : '#7f94a6' });
  }
  b.rect(bx + (T / len) * bw - 1, by + 10, 2, 16, '#ffffff');
  const quiet = !sh.fights && !sh.moves;
  txt(b, quiet ? '▶▶ quiet round' : sh.fights ? `⚔ ${sh.fights} battle${sh.fights > 1 ? 's' : ''}` : '▶ armies march', bx + bw + 4, by + 22, { size: 10, weight: 900, color: quiet ? '#9fe0a0' : '#ffb070' });
}

function drawEconomy(g, b, width, height, L) {
  const s = g.sess.state, me = myPlayer(g), plan = planning(g);
  const chk = planCheck(s, g.team, g.plan), ap = plan ? chk.ap : me.ap, bp = buildPlan(s, g.team);
  const want = [bp.wantProd ? `${bp.wantProd} fabricator${bp.wantProd > 1 ? 's' : ''}` : '', bp.wantBar ? `${bp.wantBar} ${bp.wantBar > 1 ? 'foundries' : 'foundry'}` : ''].filter(Boolean).join(', ');
  const bw = L.compact ? 150 : 200, bx = 12, by = L.compact ? L.top + 40 : L.handTop - 110;
  b.rect(bx, by, bw, 74, '#070c12e0', 3);
  b.rectOutline(bx, by, bw, 74, '#4fb6d833', 1, 3);
  b.circle(bx + 16, by + 17, 7, '#3fe0c0');
  txt(b, `${me.bank}`, bx + 28, by + 23, { size: 18, weight: 900, color: '#8ff5e0' });
  txt(b, `/${bankCap(s, g.team)}  +${incomeOf(s, g.team)}/round`, bx + 30 + String(me.bank).length * 11, by + 22, { size: 11, weight: 800, color: '#8fc4bc' });
  txt(b, `Tech ${me.tech} · ${STANCE_NAMES[me.stance]}`, bx + 10, by + 42, { size: 11, weight: 800, color: '#a4b7c5', maxWidth: bw - 20 });
  txt(b, 'ACTIONS', bx + 10, by + 63, { size: 9, weight: 900, color: '#7f94a6' });
  for (let i = 0; i < Math.max(ap, ECON.actions); i++) b.rect(bx + 62 + i * 15, by + 52, 11, 15, i < ap ? '#35bce0' : '#172633', 3);
  if (want) txt(b, `Building: ${want}`, bx + 10, by - 6, { size: 10.5, weight: 800, color: '#bfeaff', maxWidth: bw + 60 });
}

/** The deck, draw and discard piles on the right; click one to look through it. */
function drawPiles(g, b, width, height, L) {
  const me = myPlayer(g), p = input.pointer, pw = L.pileW, ph = Math.round(pw / 0.7);
  const x = width - pw - 16, y0 = L.compact ? L.top + 40 : Math.max(L.top + 60, height * 0.34);
  const total = me.deck.length + me.discard.length + me.hand.length;
  const piles = [['deck', 'DECK', total], ['draw', 'DRAW', me.deck.length], ['discard', 'DISCARD', me.discard.length]];
  piles.forEach(([key, label, n], i) => {
    const y = y0 + i * (ph + 26), r = { x: x - 6, y: y - 6, w: pw + 12, h: ph + 24 }, over = inside(p, r);
    if (over) g.overHud = true;
    const layers = Math.min(4, Math.ceil(n / 4));
    for (let k = layers; k >= 0; k--) {
      if (key === 'discard' && n && k === 0) { drawCardFace(b, CARDS[me.discard[me.discard.length - 1]], x, y, pw, ph, { race: me.race }); continue; }
      if (n || k === 0) drawCardBack(b, x - k * 1.5, y - k * 2, pw, ph, key === 'deck' ? RACE_FRAME[me.race] : n ? '#1d8fb4' : '#233a4c');
    }
    if (over) b.rectOutline(x - 3, y - 3, pw + 6, ph + 6, '#bfeaff', 2, 3);
    b.circle(x + pw, y + ph, 12, '#35bce0');
    txt(b, String(n), x + pw, y + ph + 5, { size: 12, weight: 900, align: 'center', color: '#03131b' });
    txt(b, label, x + pw / 2, y + ph + 16, { size: 9, weight: 900, align: 'center', color: '#a4b7c5' });
    if (over && p.pressed) { g.pile = g.pile === key ? null : key; g.pileFresh = true; }
  });
}

/** The hand (fanned at the bottom), the play zone (the middle) and the cards between them. */
function drawHand(g, b, width, height, L) {
  const s = g.sess.state, me = myPlayer(g), p = input.pointer, plan = planning(g), dt = g.dt || 1 / 60;
  const n = me.hand.length, { cw, ch, zw, zh, zy } = L;
  const chk = planCheck(s, g.team, g.plan);
  g.cards ||= [];
  if (g.handKey !== `${s.round}:${me.hand.join(',')}`) { g.handKey = `${s.round}:${me.hand.join(',')}`; g.cards = me.hand.map(() => ({ x: width - L.pileW, y: height * 0.4, s: 0.25, r: 0 })); }
  const inPlan = (i) => g.plan.findIndex((pl) => pl.hand === i);
  const handIdx = [...Array(n).keys()].filter((i) => inPlan(i) < 0 && !(g.drag && g.drag.i === i && g.drag.moved));
  // The play zone.
  const shown = s.phase === P_PLAN && !s.over;
  const slots = Math.max(ECON.actions, g.plan.length + (plan ? 1 : 0)), gap = 12;
  const zoneW = slots * (zw + gap) - gap + 28, zx = (width - zoneW) / 2, zone = { x: zx, y: zy - 14, w: zoneW, h: zh + 28 };
  const dragging = g.drag && g.drag.moved;
  if (shown && g.team >= 0) {
    const hot = dragging && g.drag.from === 'hand' && p.y < L.handTop - 20;
    b.rect(zone.x, zone.y, zone.w, zone.h, hot ? '#35bce030' : '#04080c48', 3);
    b.rectOutline(zone.x, zone.y, zone.w, zone.h, hot ? '#bfeaff' : '#4fb6d855', hot ? 2 : 1, 3);
    if (!L.compact) txt(b, plan ? 'PLAY ZONE' : 'PLAYED — waiting for the other side', zone.x + 12, zone.y - 6, { size: 10, weight: 900, color: '#a4b7c5' });
    if (!g.plan.length && plan) txt(b, L.compact ? 'Drag cards here' : 'Drag cards here (or click them) to play', width / 2, zy + zh / 2 + 5, { size: 13, weight: 700, align: 'center', color: '#dbe7efaa' });
    for (let k = g.plan.length; k < slots; k++) b.rectOutline(zx + 14 + k * (zw + gap), zy, zw, zh, '#4fb6d822', 1, 3);
    // Undo and End turn.
    let ux = zone.x - 108, uw = 96, ex = zone.x + zone.w + 12, ew = 120, byy = zy + zh / 2 - 22;
    if (ux < 8 || ex + ew > width - L.pileW - 24) { ux = 6; uw = zone.x - 12; ex = zone.x + zone.w + 6; ew = width - ex - 6; }
    const fs = uw < 90 ? 12 : 14;
    if (plan) {
      if (hudButton(b, g, { x: ux, y: byy, w: uw, h: 44 }, uw < 90 ? '↶' : '↶ Undo', { disabled: !g.plan.length, size: fs + 2 })) removePlay(g, g.plan.length - 1);
      const label = g.plan.length ? (ew < 110 ? 'End' : 'End turn') : 'Pass';
      if (hudButton(b, g, { x: ex, y: byy, w: ew, h: 44 }, label, { primary: true, size: fs + 2 })) commit(g);
    } else hudButton(b, g, { x: ex, y: byy, w: ew, h: 44 }, ew < 110 ? '…' : 'Waiting…', { disabled: true, size: 14 });
  }
  // While resolving: what was played this round (yours face up, the enemy's face down).
  const D = disp(g);
  if (s.phase === P_RESOLVE && s.plays.length && D.showT < 3) {
    const a = Math.min(1, 3 - D.showT), mine = s.plays.filter((pl) => pl.team === g.team), theirs = s.plays.filter((pl) => pl.team !== g.team && pl.ok).length;
    const all = mine.length + theirs, zx2 = (width - (all * (zw * 0.8 + 10) - 10)) / 2, ww = zw * 0.8, hh = zh * 0.8;
    mine.forEach((pl, i) => drawCardFace(b, CARDS[pl.card], zx2 + i * (ww + 10), zy, ww, hh, { race: me.race, err: pl.ok ? '' : 'fizzled', dim: a < 0.5 }));
    for (let i = 0; i < theirs; i++) drawCardBack(b, zx2 + (mine.length + i) * (ww + 10), zy, ww, hh, TEAM_COLORS[1 - g.team]);
    if (all) txt(b, `You played ${mine.length} · the enemy played ${theirs}`, width / 2, zy - 8, { size: 12, weight: 800, align: 'center', color: '#dbe7ef' });
  }
  // Targets: the zone slots for planned cards, a fan for the rest.
  const target = new Array(n);
  g.plan.forEach((pl, k) => { target[pl.hand] = { x: zx + 14 + k * (zw + gap) + zw / 2, y: zy + zh, s: zs(L), r: 0 }; });
  const m = handIdx.length, spread = Math.min(cw * 0.92, (width * (L.compact ? 0.92 : 0.62) - cw) / Math.max(1, m - 1)), mid = (m - 1) / 2;
  let over = -1;
  const hy = height + ch * 0.22;
  handIdx.forEach((i, k) => {
    const d = k - mid;
    target[i] = { x: width / 2 + d * spread, y: hy + Math.abs(d) * Math.abs(d) * 4, s: 1, r: d * 0.06 };
  });
  // Hover: the topmost hand card under the pointer rises to be read.
  if (!g.drag && !g.pile && !g.menu) for (let k = m - 1; k >= 0; k--) {
    const i = handIdx[k], t = target[i];
    if (p.x >= t.x - cw / 2 && p.x < t.x + cw / 2 && p.y >= height - ch * 0.8 - 10 && inside(p, { x: 0, y: L.handTop - 30, w: width, h: height })) { over = i; break; }
  }
  if (over >= 0) { g.overHud = true; target[over] = { ...target[over], y: height - 6, s: 1.12, r: 0 }; }
  if (inside(p, { x: 0, y: L.handTop, w: width, h: height }) && !g.pile) g.overHud = true;
  // Ease every card towards its place.
  const ease = Math.min(1, dt * 14);
  for (let i = 0; i < n; i++) {
    const c = g.cards[i] || (g.cards[i] = { x: width / 2, y: height + ch, s: 1, r: 0 }), t = target[i];
    if (!t) continue;
    c.x += (t.x - c.x) * ease; c.y += (t.y - c.y) * ease; c.s += (t.s - c.s) * ease; c.r += (t.r - c.r) * ease;
  }
  // Drag and drop.
  if (plan && !g.pile && !g.menu && p.pressed) {
    let pick = -1, from = '';
    g.plan.forEach((pl, k) => { const t = target[pl.hand]; if (inside(p, { x: t.x - zw / 2, y: t.y - zh, w: zw, h: zh })) { pick = pl.hand; from = 'zone'; } void k; });
    if (pick < 0 && over >= 0) { pick = over; from = 'hand'; }
    if (pick >= 0) { g.drag = { i: pick, from, x0: p.x, y0: p.y, moved: false }; g.overHud = true; }
  }
  if (g.drag) {
    g.overHud = true;
    if (Math.hypot(p.x - g.drag.x0, p.y - g.drag.y0) > 8) g.drag.moved = true;
    if (!p.down || !plan) {
      const d = g.drag;
      g.drag = null;
      if (plan) {
        if (!d.moved) clickCard(g, d.i);
        else if (d.from === 'hand' && p.y < L.handTop - 20) addPlay(g, { hand: d.i });
        else if (d.from === 'zone' && p.y > zy + zh + 30) { const j = inPlan(d.i); if (j >= 0) removePlay(g, j); }
      }
    } else if (g.drag.moved) {
      const c = g.cards[g.drag.i];
      c.x = p.x; c.y = p.y + ch * 0.45; c.s += ((g.drag.from === 'zone' && p.y > zy + zh + 30) || (g.drag.from === 'hand' && p.y > L.handTop - 20) ? 1 : zs(L)) - c.s; c.r = 0;
    }
  }
  // Draw: hand cards (left to right, the hovered one last), then the zone, then the dragged one.
  const err = (i) => {
    if (!plan) return '';
    const j = inPlan(i);
    if (j >= 0) return chk.results[j] && !chk.results[j].ok ? chk.results[j].reason : '';
    const c = planCheck(s, g.team, [...g.plan, { hand: i }]), r = c.results[c.results.length - 1];
    return r.ok ? '' : r.reason;
  };
  const drawOne = (i, glow = '') => {
    const c = g.cards[i], w = cw * c.s, h = ch * c.s;
    cardAt(b, (x, y) => drawCardFace(b, CARDS[me.hand[i]], x, y, w, h, { race: me.race, dim: !plan && inPlan(i) < 0, err: err(i), glow }), c.x, c.y, w, h, c.r);
  };
  const dragI = g.drag && g.drag.moved ? g.drag.i : -1;
  for (const i of handIdx) if (i !== over && i !== dragI) drawOne(i);
  if (over >= 0 && over !== dragI) drawOne(over, plan ? '#bfeaff' : '');
  if (s.phase === P_PLAN) for (const pl of g.plan) if (pl.hand !== dragI) drawOne(pl.hand, '#35bce0');
  if (dragI >= 0) drawOne(dragI, '#bfeaff');
}
const zs = (L) => L.zw / L.cw;

function drawMessages(g, b, width, height, top) {
  if (width < 700) top += 66;   // clear of the economy panel
  const now = app.time;
  g.msgs = g.msgs.filter((m) => now - m.t < 8);
  g.msgs.slice(-4).forEach((m, i) => {
    const a = Math.min(1, (8 - (now - m.t)) / 1.5);
    txt(b, m.text, width / 2, top + 64 + i * 19, { size: 13, weight: 800, align: 'center', color: alphaHex(m.color, a), maxWidth: width < 700 ? width * 0.6 : width * 0.5 });
  });
}

function tip(b, name, lines, color, px, py, width) {
  const w = 320, per = 50, wrapped = [];
  for (const l of lines) {
    let cur = '';
    for (const word of l.split(' ')) { if ((cur + ' ' + word).trim().length > per && cur) { wrapped.push(cur); cur = word; } else cur = (cur + ' ' + word).trim(); }
    if (cur) wrapped.push(cur);
  }
  const h = 26 + wrapped.length * 16;
  const x = Math.min(px + 16, width - w - 8), y = py + 18;
  b.rect(x, y, w, h, '#070c12f0', 3);
  b.rectOutline(x, y, w, h, color, 1, 3);
  txt(b, name, x + 10, y + 18, { size: 13, weight: 800, color, maxWidth: w - 20 });
  wrapped.forEach((l, i) => txt(b, l, x + 10, y + 36 + i * 16, { size: 11, color: '#cddbe5' }));
}

/** Looking through a pile: the whole deck (where each card is now), the draw pile (sorted: its order is hidden), the discard. */
function drawPile(g, b, width, height) {
  const me = myPlayer(g), p = input.pointer;
  g.overHud = true;
  b.rect(0, 0, width, height, '#000000c8');
  const title = { deck: `YOUR DECK — ${me.deck.length + me.hand.length + me.discard.length} cards`, draw: `DRAW PILE — ${me.deck.length} cards (shown sorted; the order is hidden)`, discard: `DISCARD PILE — ${me.discard.length} cards (shuffled back in when the draw pile runs out)` }[g.pile];
  txt(b, title, width / 2, 44, { size: 17, weight: 900, align: 'center', color: '#bfeaff', maxWidth: width - 40 });
  txt(b, 'Click anywhere or press Esc to close · Tab: deck', width / 2, 64, { size: 11, align: 'center', color: '#7f94a6' });
  let list;
  if (g.pile === 'deck') list = [...me.hand.map((c) => [c, 'hand']), ...me.deck.map((c) => [c, 'draw']), ...me.discard.map((c) => [c, 'discard'])].sort((a, c) => a[0] - c[0]);
  else if (g.pile === 'draw') list = [...me.deck].sort((a, c) => a - c).map((c) => [c, '']);
  else list = [...me.discard].reverse().map((c) => [c, '']);
  const per = Math.max(3, Math.min(8, Math.floor((width - 40) / 140))), cw = Math.min(150, (width - 40) / per - 10), ch = cw / 0.7;
  const rows = Math.ceil(list.length / per), fit = Math.min(1, (height - 110) / Math.max(1, rows * (ch + 22)));
  const w2 = cw * fit, h2 = ch * fit, x0 = (width - per * (w2 + 10) + 10) / 2;
  list.forEach(([ci, where], i) => {
    const x = x0 + (i % per) * (w2 + 10), y = 84 + Math.floor(i / per) * (h2 + 22);
    drawCardFace(b, CARDS[ci], x, y, w2, h2, { race: me.race, dim: where === 'discard' });
    if (where) txt(b, where.toUpperCase(), x + w2 / 2, y + h2 + 13, { size: 9, weight: 900, align: 'center', color: where === 'hand' ? '#bfeaff' : '#7f94a6' });
  });
  if (!list.length) txt(b, 'Empty', width / 2, height / 2, { size: 16, align: 'center', color: '#7f94a6' });
  if (p.pressed && !g.pileFresh) g.pile = null;
  g.pileFresh = false;
}

function drawOver(g, width, height) {
  const s = g.sess.state, team = g.team;
  const title = s.winner < 0 ? 'Draw' : team < 0 ? `${RACES[s.players[s.winner].race].name} wins` : s.winner === team ? 'Victory!' : 'Defeat';
  void width; void height;
  ui.panel('over', { w: 360, title }, () => {
    const P = s.players;
    const why = { taken: 'The main hub was taken.', razed: 'Every hub was destroyed.', rounds: 'Out of rounds: decided on what was left.', left: 'A side surrendered.' }[s.why] || '';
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
  txt(b, 'MUSTER', width / 2, y, { size: 64, weight: 900, align: 'center', color: '#35bce0' });
  txt(b, 'Grow an economy · set your army\'s stance with cards · take the enemy hub', width / 2, y + 34, { size: 16, align: 'center', color: '#dbe7ef' });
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
    b.rect(x, r.y, w, r.h, on ? '#233a4c' : over ? '#172633' : '#0d161f', 3);
    b.rectOutline(x, r.y, w, r.h, on ? RACE_FRAME[i] : '#4fb6d833', on ? 2 : 1, 3);
    [0, 1, 2].forEach((k) => portraits.draw(b, i, `u${k}`, x + w * (0.08 + k * 0.28), r.y + 6, w * 0.3, 84));
    txt(b, RACES[i].name, x + w / 2, r.y + 104, { size: 13, weight: 800, align: 'center', color: RACE_FRAME[i] });
    txt(b, on ? 'selected' : '', x + w / 2, r.y + 122, { size: 10, align: 'center', color: '#7f94a6' });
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
    ui.label('A minute a turn (it ends as soon as both sides are ready). Rounds can play out at 2× or 3×.', { dim: true, size: 12 });
    ui.row(2, () => {
      if (ui.button('Start', { primary: true })) startSolo();
      if (ui.button('Back') || ui.back()) screen = client.connected ? 'menu' : 'connecting';
    });
  });
}

/** The deck builder: the race's pool on top (click to add), your 15 below (click to remove). */
function deckScreen(width, height) {
  const b = app.batch, p = input.pointer, r = deckEdit.race, deck = decks[r];
  b.rect(0, 0, width, height, '#04070bf4');
  txt(b, 'DECK BUILDER', width / 2, 36, { size: 22, weight: 900, align: 'center', color: '#bfeaff' });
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
    drawCardFace(b, CARDS[ci], x, yy, cw, ch, { race: r, count: n, glow: over && !full ? '#bfeaff' : '', dim: full && !n });
    if (over && p.pressed && !full) { deck.push(ci); deck.sort((a, c) => a - c); saveDeck(r); sfx.card(); }
  });
  y += Math.ceil(pool.length / per) * (ch + 8) + 10;
  // The deck as a list.
  txt(b, 'YOUR DECK (click to remove)', x0, y + 10, { size: 11, weight: 900, color: '#7f94a6' });
  y += 18;
  const uniq = [...new Set(deck)], colW = 180, cols = Math.max(1, Math.floor((width - 2 * x0) / colW));
  uniq.forEach((ci, i) => {
    const x = x0 + (i % cols) * colW, yy = y + Math.floor(i / cols) * 22, rr = { x, y: yy, w: colW - 8, h: 20 };
    const over = inside(p, rr);
    b.rect(rr.x, rr.y, rr.w, rr.h, over ? '#233a4c' : '#0d161f', 3);
    txt(b, `${count(ci)}× ${CARDS[ci].name}`, x + 8, yy + 15, { size: 12, weight: 700, color: CARDS[ci].race >= 0 ? RACE_FRAME[CARDS[ci].race] : '#dbe7ef' });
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
    L('Win by taking the enemy main hub, or by destroying every hub they have. The map is a dozen or so regions; each turn both commanders plan with cards, then the round resolves at once and both see what happened.');
    L('The economy runs itself and is the only thing that spends. Harvesters cut 1 flux each on a hub region (up to its room, until the field runs dry). Each round the economy first builds toward its targets, then each fabricator makes a harvester (1) and each foundry an army unit (2, taking turns between the types your tech allows). Flux past what you can hold builds silos.');
    L('Cards are orders: they cost nothing and pick no targets. Each gives you something now or changes a behaviour. Stances — Advance, Retreat, Harass, Regroup — set what your whole army does every round until you play another (the same one again is a forced march: two regions). Expand and Amass raise how many fabricators and foundries your economy keeps; it builds them itself as soon as it can pay (3 and 5), founding a new hub when your hubs are full. Fortify adds turrets that never leave your main; Tech unlocks gunners at 1 and striders at 2.');
    L('Armies move one region a round. Where both sides stand on a region they fight: assault beats striders, striders beat gunners, gunners beat assault — each unit kills 2 of the type it beats first, then the rest trade evenly. A side left with no forces on a region loses its harvesters and buildings there. Labels on the map: A assault, G gunners, S striders, T turrets.');
    L('Fog of war: you see regions where you have something, and the ones next to them. Elsewhere you see what you saw last, and when. A Recon Drone flies to the enemy main; a Listening Post stays hidden and keeps watch.');
    L(`Your deck: ${ECON.deckSize} cards from your race's pool, at most ${ECON.maxCopies} of each (Decks on the menu). Each round you draw ${ECON.hand} and may play ${ECON.actions}; cards marked FREE take none. Both plans resolve one card each in turn; only a tactic whose units are gone by then fizzles. You see how many cards the enemy played, not which.`);
    L('Each turn lasts up to a minute and ends as soon as both sides are ready. The round then plays out in at most 15 seconds: quiet rounds of harvesting and building flash by, battles take longer.');
    L('Controls: drag a card from your hand up into the play zone (or click it, or press 1–9); drag it back down or click it to take it back · Undo (Backspace) takes back the last · End turn (Enter) · the piles on the right show your whole deck, the draw pile and the discard (Tab: deck) · drag, WASD or arrows to pan, wheel to zoom, C to re-centre · rest on a region (or hold Shift) for details.');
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
  app.batch.rect(0, 0, width, height, '#020406a0');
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
