// Muster logic layer (deterministic, lockstep). A numeric war on a small hex
// map: per hex and side there are counts of workers, stores, production
// buildings, barracks, army by type (melee, ranged, cavalry) and a garrison.
// Each round both commanders plan with cards, then the round resolves in one
// tick, in this order:
//
// The display then plays the round out over a resolve phase whose length
// follows what happened (timeline(): short when quiet, up to 15 s with fights).
//
//   1. Cards resolve, alternating one from each side (the first side swaps
//      each round). Cards cost nothing: each gives you something now (units,
//      a garrison, a tech level, a scout) or changes a behaviour (the army's
//      stance, how many production buildings and barracks the economy keeps).
//      Only a tactic whose units are gone when it resolves fizzles.
//   2. Movement. Every army stack moves one hex by its side's stance: Advance
//      (to the contested front: the nearest hex where you know enemy army
//      stands, else enemy buildings), Retreat (home), Harass (the nearest
//      enemy economy you know of), Regroup (to where your army stands on
//      average), Hold. Stacks that would pass each other on a road meet: the
//      bigger one moves on, the smaller stays.
//   3. Combat on every hex holding both sides' forces. Hard counters first:
//      melee beat cavalry, cavalry beat ranged, ranged beat melee — each unit
//      kills two of the type it beats. Then the rest trade: each side loses
//      half the other side's remaining units, rounded up. Garrisons fight as
//      untyped units and fall last. An army alone on a hex with enemy economy
//      wrecks it: workers first, then stores, production, barracks, and last
//      the base itself.
//   4. Economy. Each worker on a base hex mines 1 (up to the hex's worker
//      slots, until the hex runs dry). What you cannot hold builds stores (1
//      each, 5 more room) and the rest is lost.
//   5. Building and production. The economy first builds toward its targets
//      (Expand and Amass raise them): a production building costs 3 (on a
//      base with room, else it founds a new base on the nearest free resource
//      hex), a barracks 5. Then every building makes one thing, taking turns: production
//      buildings make workers (1), barracks make army (2) — melee, then ranged
//      (tech 1), then cavalry (tech 2), round and round.
//
// Fog of war: you see hexes where you have anything, and their neighbours,
// plus watchers and this round's scouting; elsewhere, what you saw last.
// You win by taking the enemy main (your army there, no enemy army or
// garrison, at the end of a round) or by wrecking every enemy base; after
// MAX_ROUNDS the side with more left standing wins.
import { SHOW, PLAN, TYPE_NAMES, TYPE_PLURAL, MAX_ROUNDS, ECON, BEATS, TYPE_TECH, DIFFICULTY, TICKS_PER_TURN, S, buildMap, hexCentre } from './defs.js';
import { CARDS, legalDeck } from './cards.js';
import { decodeCmd } from './cmd.js';
import { aiPlan } from './ai.js';

export const P_PLAN = 0, P_RESOLVE = 1, P_OVER = 2;
export const P_BATTLE = P_RESOLVE;

const div = (a, b) => Math.trunc(a / b);
const imin = (a, b) => (a < b ? a : b);
const imax = (a, b) => (a > b ? a : b);
const sum3 = (a) => a[0] + a[1] + a[2];

export function rand(s) {
  let t = (s.rng = (s.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const randInt = (s, n) => Math.floor(rand(s) * n);
const ev = (s, o) => s.events.push(o);

// --- setup ---------------------------------------------------------------------------------------------

const newSide = () => ({ w: 0, prod: 0, bar: 0, st: 0, army: [0, 0, 0], gar: 0 });

/**
 * params: {seed, races: [race per side, -1 = random], map?: map index (-1 = random), decks?: [deck per side
 * (card indexes)], difficulty: 0-2, humans?: number of human sides, plan?: planning time limit in seconds
 * (default 30; 0 = none, for solo play)}. Slot k commands side k; sides without a human are the CPU's.
 */
export function init(params, slots) {
  const p = params || {};
  const humans = Math.min(2, p.humans ?? (slots ? slots.length : 1));
  const s = {
    tick: 0, rng: (p.seed >>> 0) || 1, round: 0, phase: P_PLAN, phaseEnd: 0, winner: -1, over: false, why: '',
    diff: Math.max(0, Math.min(2, p.difficulty ?? 1)), map: 0, planTicks: p.plan === 0 ? 0 : p.plan > 0 ? Math.round(p.plan * S) : PLAN,
    hexes: [], players: [], vis: [[], []], intel: [[], []], watchers: [], runs: [[], []], events: [], plays: [], show: null,
  };
  s.map = p.map >= 0 && p.map < 2 ? p.map : randInt(s, 2);
  const M = buildMap(s.map);
  for (const h of M.hexes) s.hexes.push({ id: h.id, res: h.res, base: -1, p: [newSide(), newSide()] });
  for (let t = 0; t < 2; t++) {
    let race = p.races ? p.races[t] : -1;
    if (!(race >= 0 && race < 3)) race = randInt(s, 3);
    const deck = legalDeck(race, p.decks && p.decks[t]);
    shuffle(s, deck);
    s.players.push({
      team: t, race, ctrl: t < humans ? t : -1, left: false,
      bank: ECON.startBank, acc: 0, ap: 0, echo: false, tech: 0, stance: 'hold', march: false, econ: 1, mil: 1, rr: 0, tr: 0,
      hand: [], deck, discard: [], commit: null, committed: false,
      mods: { volley: 0, charge: false, shield: 0 }, reveal: false, burrow: false,
      kills: 0, lost: 0, played: 0, mined: 0,
    });
    const main = s.hexes[M.mains[t]];
    main.base = t;
    const sd = main.p[t];
    sd.prod = 1; sd.bar = 1; sd.w = ECON.startWorkers;
    for (let i = 0; i < M.hexes.length; i++) { s.vis[t].push(false); s.intel[t].push(null); }
  }
  updateVision(s);
  // Both sides know where the other starts.
  for (let t = 0; t < 2; t++) {
    const z = M.mains[1 - t];
    s.intel[t][z] = { at: 0, round: 0, army: [0, 0, 0], gar: 0, w: 0, prod: 1, bar: 1, st: 0, base: true };
  }
  beginPlan(s);
  return s;
}

function shuffle(s, a) {
  for (let i = a.length - 1; i > 0; i--) { const j = randInt(s, i + 1); const t = a[i]; a[i] = a[j]; a[j] = t; }
}

// --- queries ---------------------------------------------------------------------------------------------

export const mapOf = (s) => buildMap(s.map);
export const mainOf = (s, team) => mapOf(s).mains[team];
/** Army units of a side on a hex (garrison not included). */
export const armyAt = (s, h, team) => sum3(s.hexes[h].p[team].army);
/** A side's army by type, all hexes. */
export function armyByType(s, team) {
  const a = [0, 0, 0];
  for (const h of s.hexes) for (let k = 0; k < 3; k++) a[k] += h.p[team].army[k];
  return a;
}
export const armyCount = (s, team) => sum3(armyByType(s, team));
export const garrisonOf = (s, team) => s.hexes.reduce((n, h) => n + h.p[team].gar, 0);
export const workerCount = (s, team) => s.hexes.reduce((n, h) => n + h.p[team].w, 0);
export const basesOf = (s, team) => s.hexes.filter((h) => h.base === team).map((h) => h.id);
export function buildingCount(s, team) {
  let n = 0;
  for (const h of s.hexes) { const d = h.p[team]; n += d.prod + d.bar + d.st; }
  return n;
}
/** Resources a side can hold. */
export function bankCap(s, team) {
  let st = 0;
  for (const h of s.hexes) st += h.p[team].st;
  return ECON.bankBase + ECON.storeHolds * st;
}
export function incomeOf(s, team) {
  let n = 0;
  for (const h of s.hexes) if (h.base === team) n += imin(imin(h.p[team].w, mapOf(s).hexes[h.id].slots), h.res);
  return n;
}
const isEcon = (d) => d.w + d.prod + d.bar + d.st > 0;

/** What a side knows of a hex: the true state where it sees, else its last intel (or null). */
export function knownHex(s, team, h) { return s.vis[team][h] ? snapshot(s, team, h) : s.intel[team][h]; }

/** Where new units muster: the main if you hold it, else your first base (-1 if none). */
function levyHex(s, team) {
  const main = mainOf(s, team);
  if (s.hexes[main].base === team) return main;
  const b = basesOf(s, team);
  return b.length ? b[0] : -1;
}
/** Production buildings and barracks a side has, and how many more its targets ask for. */
export function buildPlan(s, team) {
  let prod = 0, bar = 0;
  for (const h of s.hexes) { prod += h.p[team].prod; bar += h.p[team].bar; }
  const P = s.players[team];
  return { prod, bar, wantProd: imax(0, P.econ - prod), wantBar: imax(0, P.mil - bar) };
}

/** The production building or barracks room on your bases, main first: a hex id or -1. */
function roomAt(s, team, taken = []) {
  const main = mainOf(s, team);
  const list = basesOf(s, team).sort((a, b) => (a === main ? -1 : b === main ? 1 : a - b));
  for (const h of list) {
    const d = s.hexes[h].p[team];
    if (d.prod + d.bar + taken.filter((x) => x === h).length < ECON.buildSlots) return h;
  }
  return -1;
}
/** The free resource hex nearest your main (no base, no enemy army there), or -1. */
function freeBase(s, team, taken = []) {
  const M = mapOf(s), main = mainOf(s, team);
  let best = -1;
  for (const h of M.hexes) {
    if (!h.slots || s.hexes[h.id].base >= 0 || taken.includes(h.id) || s.hexes[h.id].res <= 0) continue;
    if (armyAt(s, h.id, 1 - team) > 0) continue;
    if (best < 0 || M.dist[main][h.id] < M.dist[main][best]) best = h.id;
  }
  return best;
}
/** Where Watchers go: the unseen hex nearest the enemy main without a watcher of yours. */
function watchSpot(s, team) {
  const M = mapOf(s), foe = mainOf(s, 1 - team);
  let best = -1;
  for (const h of M.hexes) {
    if (s.vis[team][h.id] || s.watchers.some((w) => w.team === team && w.hex === h.id)) continue;
    if (best < 0 || M.dist[foe][h.id] < M.dist[foe][best] || (M.dist[foe][h.id] === M.dist[foe][best] && h.id < best)) best = h.id;
  }
  return best;
}
/** The hex of your biggest fight this round where you have `type` units (or -1). */
function fightWith(s, team, type) {
  let best = -1, bn = 0;
  for (const h of s.hexes) {
    if (!h.p[team].army[type]) continue;
    const foe = sum3(h.p[1 - team].army) + h.p[1 - team].gar;
    if (foe > bn) { bn = foe; best = h.id; }
  }
  return best;
}

// --- the round -------------------------------------------------------------------------------------------

function draw(s, P, n) {
  for (let i = 0; i < n; i++) {
    if (!P.deck.length) {
      if (!P.discard.length) return;
      P.deck = P.discard; P.discard = [];
      shuffle(s, P.deck);
    }
    P.hand.push(P.deck.pop());
  }
}

function beginPlan(s) {
  s.round++;
  s.phase = P_PLAN;
  s.phaseEnd = s.planTicks ? s.tick + s.planTicks : 0x7fffffff;
  for (const P of s.players) {
    P.ap = ECON.actions; P.echo = false; P.commit = null; P.committed = false;
    draw(s, P, ECON.hand);
  }
  for (const P of s.players) if (P.ctrl < 0) cpuCommit(s, P);
  ev(s, { k: 'plan', round: s.round });
}

function cpuCommit(s, P) {
  P.commit = aiPlan(s, P.team);
  P.committed = true;
}

/** The planning budget for a side, for cardError and planCheck. */
export function planCtx(s, team) {
  const P = s.players[team];
  return { team, ap: P.ap, echo: P.echo };
}

/** Why a card cannot be played now ('' if it can). ctx: the planning budget (planCtx), used up by earlier plays. */
export function cardError(s, team, card, ctx) {
  if (ctx.ap < card.ap) return 'No actions left';
  if (card.req && armyByType(s, team)[card.req.type] < card.req.n) return `Needs ${card.req.n} ${card.req.n === 1 ? TYPE_NAMES[card.req.type].toLowerCase() : TYPE_PLURAL[card.req.type]} on the field`;
  for (const f of card.fx) if (f.op === 'volley' && fightWith(s, team, 1) < 0) return 'No fight for your gunners';
  return '';
}

function spend(s, card, ctx) {
  ctx.ap -= card.ap;
  const isEcho = card.fx[0].op === 'echo';
  const times = ctx.echo && !isEcho ? 2 : 1;
  if (!isEcho) ctx.echo = false;
  for (let k = 0; k < times; k++) for (const f of card.fx) {
    if (f.op === 'actions') ctx.ap += f.n;
    else if (f.op === 'echo') ctx.echo = true;
  }
}

/**
 * Preview a list of plays against the current state: per play {ok, reason},
 * and the actions left. The sim resolves the same way,
 * except that the other side's plays (interleaved) may change things first.
 */
export function planCheck(s, team, plays) {
  const P = s.players[team], ctx = planCtx(s, team), used = new Set(), out = [];
  for (const pl of plays) {
    const ci = P.hand[pl.hand];
    if (ci == null || used.has(pl.hand)) { out.push({ ok: false, reason: 'Not in hand' }); continue; }
    const card = CARDS[ci];
    const why = cardError(s, team, card, ctx);
    if (why) { out.push({ ok: false, reason: why }); continue; }
    used.add(pl.hand);
    spend(s, card, ctx);
    out.push({ ok: true, reason: '' });
  }
  return { results: out, ap: ctx.ap };
}

function resolvePlay(s, P, play, used) {
  const ci = P.hand[play.hand];
  if (ci == null || used.has(play.hand)) return;
  const card = CARDS[ci];
  const ctx = planCtx(s, P.team);
  const why = cardError(s, P.team, card, ctx);
  s.plays.push({ team: P.team, card: ci, ok: !why, reason: why });
  ev(s, { k: 'play', team: P.team, card: ci, ok: !why, reason: why });
  if (why) return;
  used.add(play.hand);
  P.ap -= card.ap;
  P.played++;
  const isEcho = card.fx[0].op === 'echo';
  const times = P.echo && !isEcho ? 2 : 1;
  if (!isEcho) P.echo = false;
  for (let k = 0; k < times; k++) for (const f of card.fx) applyEffect(s, P, f);
}

function applyEffect(s, P, f) {
  const t = P.team, M = mapOf(s);
  switch (f.op) {
    case 'stance':
      // Already the stance: a forced march (the army moves two hexes this round).
      if (P.stance === f.s) { P.march = true; ev(s, { k: 'march', team: t, s: f.s }); break; }
      P.stance = f.s; ev(s, { k: 'stance', team: t, s: f.s }); break;
    case 'expand': P.econ++; ev(s, { k: 'target', team: t, kind: 'production', n: P.econ }); break;
    case 'amass': P.mil++; ev(s, { k: 'target', team: t, kind: 'barracks', n: P.mil }); break;
    case 'fortify': { const h = mainOf(s, t); s.hexes[h].p[t].gar += f.n; ev(s, { k: 'garrison', team: t, hex: h, n: f.n }); break; }
    case 'tech':
      if (P.tech < 2) { P.tech++; ev(s, { k: 'tech', team: t, level: P.tech }); break; }
      // Tech at its highest: veterans instead.
      applyEffect(s, P, { op: 'levy', type: 2, n: ECON.techMaxLevy });
      break;
    case 'levy': { const h = levyHex(s, t); if (h < 0) break; s.hexes[h].p[t].army[f.type] += f.n; ev(s, { k: 'made', team: t, hex: h, type: f.type, n: f.n }); break; }
    case 'scout': {
      // The runner walks from the main toward the enemy main and stops at the first hex with enemy army.
      const foe = M.mains[1 - t];
      let h = M.mains[t];
      const path = [h];
      while (h !== foe) {
        h = M.next[h][foe];
        path.push(h);
        if (sum3(s.hexes[h].p[1 - t].army) + s.hexes[h].p[1 - t].gar > 0) break;
      }
      s.runs[t].push(...path);
      ev(s, { k: 'run', team: t, path });
      break;
    }
    case 'watch': {
      const h = watchSpot(s, t);
      // Nothing left unseen: the watcher runs a scouting route instead.
      if (h < 0) { applyEffect(s, P, { op: 'scout' }); break; }
      s.watchers.push({ team: t, hex: h }); ev(s, { k: 'watch', team: t, hex: h }); break;
    }
    case 'reveal': P.reveal = true; break;
    case 'burrow': P.burrow = true; break;
    case 'volley': P.mods.volley += f.n; break;
    case 'charge': P.mods.charge = true; break;
    case 'shieldwall': P.mods.shield += f.n; break;
    case 'actions': P.ap += f.n; break;
    case 'echo': P.echo = true; break;
  }
}

function resolveRound(s) {
  for (const P of s.players) { P.reveal = false; P.burrow = false; P.march = false; P.mods = { volley: 0, charge: false, shield: 0 }; }
  s.runs = [[], []];
  s.plays = [];
  const first = s.round % 2, order = [s.players[first], s.players[1 - first]];
  const used = order.map(() => new Set());
  const n = imax(order[0].commit ? order[0].commit.plays.length : 0, order[1].commit ? order[1].commit.plays.length : 0);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 2; k++) {
      const P = order[k], c = P.commit;
      if (c && i < c.plays.length) resolvePlay(s, P, c.plays[i], used[k]);
    }
  }
  for (const P of s.players) { P.discard.push(...P.hand); P.hand = []; P.commit = null; }
  move(s);
  combat(s);
  checkWin(s);
  if (s.over) { updateVision(s); return; }
  economy(s);
  production(s);
  updateVision(s);
}

// --- movement ------------------------------------------------------------------------------------------------

/** Where a side's army stack on hex h heads this round (h itself to stay). */
export function targetOf(s, team, h) {
  const M = mapOf(s), P = s.players[team], foe = 1 - team;
  const nearest = (pred) => {
    let best = -1;
    for (let z = 0; z < M.hexes.length; z++) {
      const k = knownHex(s, team, z);
      if (!k || !pred(k, z)) continue;
      if (best < 0 || M.dist[h][z] < M.dist[h][best]) best = z;
    }
    return best;
  };
  switch (P.stance) {
    case 'retreat': return M.mains[team];
    case 'advance': {
      const here = s.hexes[h].p[foe];
      if (sum3(here.army) + here.gar > 0) return h;
      let z = nearest((k) => sum3(k.army) + k.gar > 0);
      if (z < 0) z = nearest((k) => k.base || k.prod + k.bar + k.st > 0);
      return z < 0 ? h : z;
    }
    case 'harass': {
      if (isEcon(s.hexes[h].p[foe])) return h;
      let z = nearest((k) => k.w > 0);
      if (z < 0) z = nearest((k) => k.base || k.prod + k.bar + k.st > 0);
      return z < 0 ? h : z;
    }
    case 'regroup': return regroupHex(s, team, h);
  }
  return h;
}
/** The hex nearest the average position of a side's army. */
export function regroupHex(s, team, fallback) {
  const M = mapOf(s);
  let x = 0, y = 0, n = 0;
  for (const h of s.hexes) {
    const a = sum3(h.p[team].army);
    if (!a) continue;
    const [cx, cy] = hexCentre(M.hexes[h.id]);
    x += cx * a; y += cy * a; n += a;
  }
  if (!n) return fallback;
  x = div(x, n); y = div(y, n);
  let best = fallback, bd = Infinity;
  for (const h of M.hexes) {
    const [cx, cy] = hexCentre(h), d = (cx - x) * (cx - x) + (cy - y) * (cy - y);
    if (d < bd) { bd = d; best = h.id; }
  }
  return best;
}

function move(s) {
  movePass(s, [0, 1], 0);
  // Forced marches: a second step for those sides.
  const again = [0, 1].filter((t) => s.players[t].march);
  if (again.length) movePass(s, again, 1);
  // Watchers are found by any enemy army on their hex.
  s.watchers = s.watchers.filter((w) => {
    if (sum3(s.hexes[w.hex].p[1 - w.team].army) === 0) return true;
    ev(s, { k: 'watchlost', team: w.team, hex: w.hex });
    return false;
  });
}

function movePass(s, teams, pass) {
  const M = mapOf(s), moves = [];
  for (const t of teams) {
    for (const h of s.hexes) {
      const a = h.p[t].army;
      if (!sum3(a)) continue;
      const goal = targetOf(s, t, h.id);
      if (goal === h.id) continue;
      moves.push({ team: t, from: h.id, to: M.next[h.id][goal], n: a.slice(), ok: true });
    }
  }
  // Stacks passing each other on a road meet: the bigger moves on (ties: the side that resolved first).
  for (const a of moves) for (const b of moves) {
    if (a.team !== 0 || b.team !== 1 || a.from !== b.to || a.to !== b.from) continue;
    const na = sum3(a.n), nb = sum3(b.n);
    if (na > nb || (na === nb && s.round % 2 === 0)) b.ok = false; else a.ok = false;
  }
  for (const m of moves) if (m.ok) for (let k = 0; k < 3; k++) s.hexes[m.from].p[m.team].army[k] -= m.n[k];
  for (const m of moves) {
    if (!m.ok) continue;
    for (let k = 0; k < 3; k++) s.hexes[m.to].p[m.team].army[k] += m.n[k];
    ev(s, { k: 'move', team: m.team, from: m.from, to: m.to, n: m.n, pass });
  }
}

// --- combat ---------------------------------------------------------------------------------------------------

/** Take n losses from a side: the biggest type first (ties melee, ranged, cav), garrison last. */
function spread(d, n, loss) {
  for (let i = 0; i < n; i++) {
    let k = -1;
    for (let j = 0; j < 3; j++) if (d.army[j] - loss[j] > 0 && (k < 0 || d.army[j] - loss[j] > d.army[k] - loss[k])) k = j;
    if (k >= 0) loss[k]++;
    else if (d.gar - loss[3] > 0) loss[3]++;
    else return;
  }
}

function combat(s) {
  for (const h of s.hexes) {
    const A = h.p[0], B = h.p[1];
    const fa = sum3(A.army) + A.gar, fb = sum3(B.army) + B.gar;
    if (fa && fb) {
      fight(s, h);
      // A side left with no forces on the hex is wrecked by what is left of the other.
      if (sum3(A.army) && !sum3(B.army) && !B.gar && (isEcon(B) || h.base === 1)) raze(s, h, 0);
      else if (sum3(B.army) && !sum3(A.army) && !A.gar && (isEcon(A) || h.base === 0)) raze(s, h, 1);
    } else if (sum3(A.army) && isEcon(B)) raze(s, h, 0);
    else if (sum3(B.army) && isEcon(A)) raze(s, h, 1);
    else if (sum3(A.army) && h.base === 1) raze(s, h, 0);
    else if (sum3(B.army) && h.base === 0) raze(s, h, 1);
  }
}

function fight(s, h) {
  const D = [h.p[0], h.p[1]], P = s.players;
  const loss = [[0, 0, 0, 0], [0, 0, 0, 0]];
  // Volleys: n enemy units fall before the battle.
  for (let t = 0; t < 2; t++) if (P[t].mods.volley && D[t].army[1] > 0) spread(D[1 - t], P[t].mods.volley, loss[1 - t]);
  const left = (t) => [0, 1, 2].map((k) => D[t].army[k] - loss[t][k]);
  // Hard counters, simultaneously.
  const before = [left(0), left(1)];
  for (let t = 0; t < 2; t++) {
    for (let k = 0; k < 3; k++) {
      const prey = BEATS[k], per = k === 2 && P[t].mods.charge ? 3 : ECON.counterKills;
      const kill = imin(before[1 - t][prey], before[t][k] * per);
      if (kill > 0) loss[1 - t][prey] += kill;
    }
  }
  // The rest trade: each side loses half the other's remaining units, rounded up.
  const rem = [0, 1].map((t) => sum3(left(t)) + D[t].gar - loss[t][3]);
  const trade = [Math.ceil(rem[1] / 2), Math.ceil(rem[0] / 2)];
  for (let t = 0; t < 2; t++) spread(D[t], imin(trade[t], rem[t]), loss[t]);
  // Shield walls: melee lose fewer.
  for (let t = 0; t < 2; t++) if (P[t].mods.shield) loss[t][0] = imax(0, loss[t][0] - P[t].mods.shield);
  for (let t = 0; t < 2; t++) {
    for (let k = 0; k < 3; k++) D[t].army[k] = imax(0, D[t].army[k] - loss[t][k]);
    D[t].gar = imax(0, D[t].gar - loss[t][3]);
    const n = loss[t][0] + loss[t][1] + loss[t][2] + loss[t][3];
    P[t].lost += n; P[1 - t].kills += n;
  }
  ev(s, { k: 'fight', hex: h.id, loss });
}

function raze(s, h, by) {
  const v = 1 - by, d = h.p[v];
  let budget = sum3(h.p[by].army);
  const out = { w: 0, st: 0, prod: 0, bar: 0, base: false };
  const k = imin(d.w, budget * ECON.razeWorkers);
  d.w -= k; out.w = k; budget -= Math.ceil(k / ECON.razeWorkers);
  for (const key of ['st', 'prod', 'bar']) {
    while (d[key] > 0 && budget >= ECON.razeBuilding) { d[key]--; out[key]++; budget -= ECON.razeBuilding; }
  }
  if (h.base === v && !isEcon(d) && budget >= ECON.razeBuilding) { h.base = -1; out.base = true; }
  s.players[v].lost += out.w;
  s.players[by].kills += out.w;
  ev(s, { k: 'raze', hex: h.id, team: v, by, ...out });
}

// --- economy and production ---------------------------------------------------------------------------------------

function economy(s) {
  const M = mapOf(s);
  for (let t = 0; t < 2; t++) {
    const P = s.players[t];
    let got = 0;
    for (const h of s.hexes) {
      if (h.base !== t) continue;
      const n = imin(imin(h.p[t].w, M.hexes[h.id].slots), h.res);
      h.res -= n; got += n;
    }
    // CPU difficulty: Warlord mines more.
    if (P.ctrl < 0) { P.acc += got * DIFFICULTY[s.diff].mine; got = div(P.acc, 100); P.acc -= got * 100; }
    P.bank += got; P.mined += got;
    // What you cannot hold builds stores (in your main if you still hold it, else any base), then is lost.
    let cap = bankCap(s, t);
    const home = s.hexes[mainOf(s, t)].base === t ? mainOf(s, t) : basesOf(s, t)[0];
    while (P.bank > cap && home != null && home >= 0) {
      P.bank -= ECON.store; s.hexes[home].p[t].st++; cap += ECON.storeHolds;
      ev(s, { k: 'build', team: t, hex: home, kind: 'store' });
    }
    if (P.bank > cap) P.bank = cap;
  }
}

/** The economy builds toward its targets: a production building, then a barracks, in turn, while it can pay. */
function build(s, t) {
  const P = s.players[t];
  for (let guard = 0; guard < 24; guard++) {
    const bp = buildPlan(s, t);
    let built = false;
    if (bp.wantProd && P.bank >= ECON.production) {
      const h = roomAt(s, t);
      if (h >= 0) { s.hexes[h].p[t].prod++; P.bank -= ECON.production; built = true; ev(s, { k: 'build', team: t, hex: h, kind: 'production' }); }
      else {
        // Every base is full: the new production building founds a base.
        const b = freeBase(s, t);
        if (b >= 0) { s.hexes[b].base = t; s.hexes[b].p[t].prod++; P.bank -= ECON.production; built = true; ev(s, { k: 'base', team: t, hex: b }); }
      }
    }
    if (bp.wantBar && P.bank >= ECON.barracks) {
      const h = roomAt(s, t);
      if (h >= 0) { s.hexes[h].p[t].bar++; P.bank -= ECON.barracks; built = true; ev(s, { k: 'build', team: t, hex: h, kind: 'barracks' }); }
    }
    if (!built) return;
  }
}

function production(s) {
  const M = mapOf(s);
  for (let t = 0; t < 2; t++) build(s, t);
  for (let t = 0; t < 2; t++) {
    const P = s.players[t], list = [];
    for (const h of s.hexes) {
      if (h.base !== t) continue;
      for (let i = 0; i < h.p[t].prod; i++) list.push({ hex: h.id, kind: 'prod' });
      for (let i = 0; i < h.p[t].bar; i++) list.push({ hex: h.id, kind: 'bar' });
    }
    if (!list.length) continue;
    const types = [0, 1, 2].filter((k) => TYPE_TECH[k] <= P.tech);
    const off = P.rr % list.length;
    P.rr++;
    for (let i = 0; i < list.length; i++) {
      const it = list[(off + i) % list.length], h = s.hexes[it.hex], d = h.p[t];
      if (it.kind === 'prod') {
        if (d.w < M.hexes[it.hex].slots && h.res > d.w && P.bank >= ECON.worker) { d.w++; P.bank -= ECON.worker; ev(s, { k: 'worker', team: t, hex: it.hex }); }
      } else if (P.bank >= ECON.unit) {
        const type = types[P.tr % types.length];
        P.tr++;
        d.army[type]++; P.bank -= ECON.unit;
        ev(s, { k: 'made', team: t, hex: it.hex, type, n: 1 });
      }
    }
  }
}

// --- vision and the end ---------------------------------------------------------------------------------------

/** What `team` sees on hex z right now (the enemy's side of it). */
export function snapshot(s, team, z) {
  const d = s.hexes[z].p[1 - team], hid = s.players[1 - team].burrow;
  return { at: s.tick, round: s.round, army: hid ? [0, 0, 0] : d.army.slice(), gar: d.gar, w: d.w, prod: d.prod, bar: d.bar, st: d.st, base: s.hexes[z].base === 1 - team };
}
export function updateVision(s) {
  const M = mapOf(s);
  for (let t = 0; t < 2; t++) {
    const see = Array(M.hexes.length).fill(s.players[t].reveal);
    const mark = (z) => { see[z] = true; for (const n of M.hexes[z].nb) see[n] = true; };
    for (const h of s.hexes) {
      const d = h.p[t];
      if (h.base === t || isEcon(d) || sum3(d.army) + d.gar > 0) mark(h.id);
    }
    for (const w of s.watchers) if (w.team === t) mark(w.hex);
    for (const z of s.runs[t]) see[z] = true;
    for (let z = 0; z < see.length; z++) { s.vis[t][z] = see[z]; if (see[z]) s.intel[t][z] = snapshot(s, t, z); }
  }
}

/** The value left on the field: decides a match that runs out of rounds. */
export function score(s, team) {
  let v = 0;
  for (const h of s.hexes) {
    const d = h.p[team];
    v += d.w * ECON.worker + d.prod * ECON.production + d.bar * ECON.barracks + d.st * ECON.store + (sum3(d.army) + d.gar) * ECON.unit;
    if (h.base === team) v += ECON.production;
  }
  return v + div(s.players[team].bank, 2);
}

function checkWin(s) {
  const M = mapOf(s), lost = [false, false];
  for (let t = 0; t < 2; t++) {
    const foe = 1 - t, main = s.hexes[M.mains[t]];
    // Taken: enemy army in the main and nothing of ours to fight it.
    const taken = sum3(main.p[foe].army) > 0 && sum3(main.p[t].army) + main.p[t].gar === 0;
    const razed = basesOf(s, t).length === 0;
    lost[t] = taken || razed;
  }
  if (lost[0] || lost[1]) { updateVision(s); end(s, lost[0] && lost[1] ? -1 : lost[0] ? 1 : 0, 'taken'); }
}

function end(s, winner, why) {
  s.over = true; s.phase = P_OVER; s.winner = winner; s.why = why;
  ev(s, { k: 'over', winner, why });
}

/**
 * How the display plays this round out: windows [start, end) in ticks from
 * the start of the resolve phase, for revealing cards, marching (pass 1 and
 * 2: forced marches), fighting and the economy. Quiet rounds are short; a
 * round with fights is longer, up to SHOW.max.
 */
function timeline(s, t0) {
  let moves = 0, march = false, fights = 0, razes = 0;
  for (const e of s.events) {
    if (e.k === 'move') { moves++; if (e.pass) march = true; }
    else if (e.k === 'fight') fights++;
    else if (e.k === 'raze') razes++;
  }
  let t = s.plays.length ? SHOW.cards : SHOW.noCards;
  const win = (len) => { const w = [t, t + len]; t += len; return w; };
  const cards = [0, t];
  const move = win(moves ? (march ? SHOW.march : SHOW.move) : 0);
  const fight = win(fights ? imin(SHOW.fightMax, SHOW.fight + (fights - 1) * SHOW.fightMore) + (razes ? SHOW.raze : 0) : razes ? SHOW.raze : 0);
  const econ = win(SHOW.econ);
  const len = imin(SHOW.max, imax(SHOW.min, t));
  return { t0, len, cards, move, fight, econ, fights, moves };
}

// --- commands and the step ------------------------------------------------------------------------------------

function applyCommand(s, slot, data) {
  const P = s.players.find((p) => p.ctrl === slot);
  if (!P) return;
  if (data.length === 0) {
    P.left = true; P.ctrl = -1;
    ev(s, { k: 'left', team: P.team });
    if (s.phase === P_PLAN && !P.committed) cpuCommit(s, P);
    return;
  }
  const c = decodeCmd(data);
  if (!c || s.phase !== P_PLAN || P.committed) return;
  P.commit = c;
  P.committed = true;
  ev(s, { k: 'ready', team: P.team });
}

export function step(s, cmds) {
  s.events = [];
  if (s.over) { s.tick++; return; }
  if (cmds) for (const c of cmds) applyCommand(s, c.slot, c.data);
  if (s.phase === P_PLAN) {
    if (s.players.every((P) => P.committed) || s.tick >= s.phaseEnd) {
      for (const P of s.players) if (!P.committed) { P.commit = null; P.committed = true; }
      s.phase = P_RESOLVE;
      ev(s, { k: 'battle', round: s.round });
      resolveRound(s);
      s.show = timeline(s, s.tick);
      s.phaseEnd = s.tick + s.show.len;
    }
  } else if (s.phase === P_RESOLVE && s.tick + 1 >= s.phaseEnd) {
    if (s.round >= MAX_ROUNDS) {
      const a = score(s, 0), b = score(s, 1);
      end(s, a > b ? 0 : b > a ? 1 : -1, 'rounds');
    } else beginPlan(s);
  }
  s.tick++;
}

export function hash(s) {
  let h = 2166136261 >>> 0;
  const mix = (v) => { h ^= v & 0xffffffff; h = Math.imul(h, 16777619) >>> 0; };
  mix(s.tick); mix(s.rng); mix(s.round); mix(s.phase);
  for (const x of s.hexes) { mix(x.res); mix(x.base); for (const d of x.p) { mix(d.w); mix(d.prod); mix(d.bar); mix(d.st); mix(d.gar); mix(d.army[0]); mix(d.army[1]); mix(d.army[2]); } }
  for (const P of s.players) { mix(P.bank); mix(P.ap); mix(P.tech); mix(P.econ); mix(P.mil); mix(P.rr); mix(P.tr); for (const c of P.hand) mix(c); mix(P.deck.length); mix(P.discard.length); mix(P.ctrl); }
  return h >>> 0;
}

export const musterSim = { init, step, hash, ticksPerTurn: TICKS_PER_TURN };
