// Muster deterministic simulation (lockstep). Integer math only: positions in
// milli-tiles, Math.trunc for division, Math.sqrt only on integers (exact in
// IEEE doubles), a seeded RNG in the state. Every client runs this on the same
// command stream; the server never does. The CPU commander thinks inside the
// sim (ai.js), so it decides the same on every client.
//
// The round: a planning phase (the field is frozen; each commander commits an
// ordered list of card plays and a draft pick), then a 20 s battle in which the
// units fight on their own by the rules below.
//
// Unit rules (in this order, every tick, units in id order):
//  1. Stunned units do nothing.
//  2. Healers with a wounded ally (below full health) in range heal the most
//     wounded one (lowest % health, then lowest id) instead of anything else.
//  3. Target: a unit keeps its target while it is alive, visible and within
//     sight + 2 tiles (Hunting: anywhere). If the target is out of attack
//     range but another enemy is in range, it switches to the nearest one in
//     range. With no target it picks the nearest visible enemy within sight
//     (units before keeps, ties by id). Hunting units pick the nearest enemy
//     ranged unit, caster, healer or siege engine anywhere on the map first.
//     Melee ground units cannot hit fliers; stealthed and veiled units cannot
//     be targeted. Holding units only pick enemies within sight of their post;
//     retreating units only fight once back within 3 tiles of their keep.
//  4. In range (centre distance ≤ range + target radius): attack when the
//     cooldown allows. Otherwise walk towards the target.
//  5. No target: follow the order — advance on the enemy keep, hold the post,
//     fall back to the keep, rally at a point (then hold there), or march on
//     the nearest shrine the side does not hold (then advance).
// Ground units walk straight when the line is clear, else follow a shortest-
// path field around rock and water (forest halves their speed). Fliers fly
// straight. Overlapping units push apart (equal halves, in id order).
import {
  T, S, W, H, BATTLE, PLAN, MAX_ROUNDS, ECON, UNITS, UNIT_IDS, KEEP, SHRINE, ORDERS, FOREST, walkable, buildMap, canHitAir,
  MELEE, DIFFICULTY, TICKS_PER_TURN, TERRAIN,
} from './defs.js';
import { CARDS, STARTERS, draftPool } from './cards.js';
import { decodeCmd, NO_PICK } from './cmd.js';
import { aiPlan } from './ai.js';

export const K_UNIT = 0, K_KEEP = 1;
export const P_PLAN = 0, P_BATTLE = 1, P_OVER = 2;
const O = ORDERS;

const div = (a, b) => Math.trunc(a / b);
const isqrt = (n) => Math.floor(Math.sqrt(n));
const imin = (a, b) => (a < b ? a : b);
const imax = (a, b) => (a > b ? a : b);
const sec = (x) => Math.round(x * S);
const tiles = (x) => Math.round(x * T);
export const dist2 = (a, b) => { const dx = a.x - b.x, dy = a.y - b.y; return dx * dx + dy * dy; };
const within = (a, b, r) => dist2(a, b) <= r * r;

export function rand(s) {
  let t = (s.rng = (s.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const randInt = (s, n) => Math.floor(rand(s) * n);
const ev = (s, o) => s.events.push(o);

// --- setup -------------------------------------------------------------------------------------------

/**
 * params: {seed, races: [race per side, -1 = random], difficulty: 0-2, humans?: number of human sides,
 * plan?: planning time limit in seconds (default 30; 0 = none, for solo play)}.
 * Slot k commands side k; sides without a human are commanded by the CPU.
 */
export function init(params, slots) {
  const p = params || {};
  const map = buildMap();
  const humans = Math.min(2, p.humans ?? (slots ? slots.length : 1));
  const s = {
    tick: 0, bt: 0, rng: (p.seed >>> 0) || 1, round: 0, phase: P_PLAN, phaseEnd: 0, winner: -1, over: false,
    diff: Math.max(0, Math.min(2, p.difficulty ?? 1)), nextId: 1, planTicks: p.plan === 0 ? 0 : p.plan > 0 ? sec(p.plan) : PLAN,
    units: [], byId: new Map(), events: [], plays: [],
    shrines: map.shrines.map(([x, y]) => ({ x, y, owner: -1, cap: -1, prog: 0 })),
    players: [],
  };
  for (let t = 0; t < 2; t++) {
    let race = p.races ? p.races[t] : -1;
    if (!(race >= 0 && race < 3)) race = randInt(s, 3);
    const deck = STARTERS[race].slice();
    shuffle(s, deck);
    s.players.push({
      team: t, race, ctrl: t < humans ? t : -1, left: false,
      energy: ECON.startEnergy, energyNext: 0, ap: 0, discount: 0, echo: false, draftMore: 0,
      hand: [], deck, discard: [], draft: [], commit: null, committed: false,
      stance: { o: O.ADVANCE, x: 0, y: 0 }, ups: [], reveal: 0, spawnK: 0, kills: 0, lost: 0, played: 0,
    });
    const [kx, ky] = map.keeps[t];
    addUnit(s, { kind: K_KEEP, team: t, type: 'keep', x: kx, y: ky, hp: KEEP.hp, atk: KEEP.atk, armor: KEEP.armor, range: KEEP.range, cd: KEEP.cd, r: KEEP.r, sight: KEEP.sightR, tags: [] });
  }
  beginPlan(s);
  return s;
}

function shuffle(s, a) {
  for (let i = a.length - 1; i > 0; i--) { const j = randInt(s, i + 1); const t = a[i]; a[i] = a[j]; a[j] = t; }
}

function addUnit(s, o) {
  const e = {
    id: s.nextId++, kind: K_UNIT, team: 0, type: '', x: 0, y: 0, px: 0, py: 0, hp: 1, maxHp: 1, atk: 0, armor: 0, range: MELEE, cd: 20,
    speed: 0, r: 300, sight: tiles(6), tags: [], flying: false, splash: 0, heal: 0, vs: {}, thorns: 0, air: false,
    order: O.ADVANCE, ox: 0, oy: 0, hx: 0, hy: 0, target: 0, cdLeft: 0, hidden: false, lastAtk: -9999, alive: true,
    st: { haste: 0, rage: 0, shield: 0, stun: 0, burn: 0, slow: 0, veil: 0, hunt: 0 }, shieldAmt: 0, atkAt: -99, hitAt: -99,
    ...o,
  };
  e.px = e.x; e.py = e.y; e.hx = e.x; e.hy = e.y;
  if (o.hp && !o.maxHp) e.maxHp = o.hp;
  s.units.push(e);
  s.byId.set(e.id, e);
  return e;
}

export const keepOf = (s, team) => s.units[team]; // the two keeps are always the first two units
export const isUnit = (e) => e.kind === K_UNIT;

export function spawn(s, team, type, x, y) {
  const P = s.players[team];
  const live = s.units.reduce((n, e) => n + (e.alive && e.kind === K_UNIT && e.team === team ? 1 : 0), 0);
  if (live >= ECON.maxUnits) return null;
  const U = UNITS[type];
  const e = addUnit(s, {
    team, type, x, y, hp: U.hp, maxHp: U.hp, atk: U.atk, armor: U.armor, range: U.range, cd: U.cd, speed: U.speed, r: U.r,
    sight: U.sightR, tags: U.tags, flying: U.tags.includes('flying'), splash: tiles(U.splash), heal: U.heal, vs: U.vs, thorns: U.thorns,
    air: canHitAir(U), hidden: U.tags.includes('stealth'),
  });
  for (const up of P.ups) applyUpgrade(e, up);
  setOrder(s, e, P.stance.o, P.stance.x, P.stance.y);
  ev(s, { k: 'spawn', id: e.id });
  return e;
}

function applyUpgrade(e, up) {
  if (up.tag && !e.tags.includes(up.tag)) return;
  e.atk += up.atk || 0; e.armor += up.armor || 0;
  if (up.hp) { e.maxHp += up.hp; e.hp += up.hp; }
}

function setOrder(s, e, o, x, y) {
  e.order = o; e.ox = x; e.oy = y;
  if (o === O.HOLD) { e.hx = e.x; e.hy = e.y; }
  if (o === O.RALLY) { e.hx = x; e.hy = y; }
  if (o === O.RETREAT) e.target = 0;
}

// --- the round -----------------------------------------------------------------------------------------

export const shrinesOf = (s, team) => s.shrines.reduce((n, sh) => n + (sh.owner === team ? 1 : 0), 0);
export const incomeOf = (s, team) => ECON.income + ECON.perShrine * shrinesOf(s, team) + (s.players[team].ctrl < 0 ? DIFFICULTY[s.diff].bonus : 0);

function draw(s, P, n) {
  for (let i = 0; i < n; i++) {
    if (!P.deck.length) {
      if (!P.discard.length) return;
      P.deck = P.discard; P.discard = [];
      shuffle(s, P.deck);
    }
    const c = P.deck.pop();
    if (P.hand.length >= ECON.maxHand) P.discard.push(c); else P.hand.push(c);
  }
}

function beginPlan(s) {
  s.round++;
  s.phase = P_PLAN;
  s.phaseEnd = s.planTicks ? s.tick + s.planTicks : 0x7fffffff;
  for (const P of s.players) {
    P.energy = imin(ECON.maxEnergy, P.energy + incomeOf(s, P.team) + P.energyNext);
    P.energyNext = 0; P.ap = ECON.actions; P.discount = 0; P.echo = false; P.commit = null; P.committed = false;
    if (P.hand.length < ECON.hand) draw(s, P, ECON.hand - P.hand.length);
    const pool = draftPool(P.race), n = ECON.draftChoices + P.draftMore;
    P.draftMore = 0;
    P.draft = [];
    for (let k = 0; k < 40 && P.draft.length < n; k++) {
      const c = pool[randInt(s, pool.length)];
      if (!P.draft.includes(c)) P.draft.push(c);
    }
  }
  for (const P of s.players) if (P.ctrl < 0) cpuCommit(s, P);
  ev(s, { k: 'plan', round: s.round });
}

function cpuCommit(s, P) {
  P.commit = aiPlan(s, P.team);
  P.committed = true;
}

function beginBattle(s) {
  s.plays = [];
  const first = s.round % 2, order = [s.players[first], s.players[1 - first]];
  const used = order.map(() => new Set());
  const n = imax(order[0].commit ? order[0].commit.plays.length : 0, order[1].commit ? order[1].commit.plays.length : 0);
  // Plays resolve alternately, one from each side, starting with a different side each round.
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 2; k++) {
      const P = order[k], c = P.commit;
      if (!c || i >= c.plays.length) continue;
      resolvePlay(s, P, c.plays[i], used[k]);
    }
  }
  for (let k = 0; k < 2; k++) {
    const P = order[k];
    // Played cards leave the hand (by original position), then the draft pick joins the discard pile.
    const idx = [...used[k]].sort((a, b) => b - a);
    const played = idx.map((i) => P.hand[i]);
    for (const i of idx) P.hand.splice(i, 1);
    P.discard.push(...played.reverse());
    const pick = P.commit ? P.commit.draft : NO_PICK;
    if (pick !== NO_PICK && pick < P.draft.length) { P.discard.push(P.draft[pick]); ev(s, { k: 'draft', team: P.team, card: P.draft[pick] }); }
    P.draft = [];
    P.commit = null;
  }
  s.phase = P_BATTLE;
  s.phaseEnd = s.tick + BATTLE;
  ev(s, { k: 'battle', round: s.round });
}

/**
 * Why a card cannot be played now ('' if it can). ctx carries the planning
 * budget: {energy, ap, discount, add: {tag: n}, units: n}; add/units count
 * units summoned earlier in the same plan (for previews), negative for sacrifices.
 */
export function cardError(s, team, card, play, ctx) {
  const cost = cardCost(card, ctx);
  if (ctx.ap < card.ap) return 'No actions left';
  if (ctx.energy < cost) return `Needs ${cost} energy`;
  for (const r of card.req) {
    if (r.tag) {
      const n = tagCount(s, team, r.tag) + (ctx.add[r.tag] || 0);
      if (n < r.n) return r.n > 1 ? `Needs ${r.n} ${r.tag} units` : `Needs a ${r.tag} unit`;
    } else if (r.units) {
      if (unitCount(s, team) + ctx.units < r.units) return r.units > 1 ? `Needs ${r.units} units` : 'Needs a unit on the field';
    } else if (r.shrines) {
      if (shrinesOf(s, team) < r.shrines) return r.shrines > 1 ? `Needs ${r.shrines} shrines` : 'Needs a shrine';
    }
  }
  if (card.target === 'point') {
    if (play.x == null || play.x < 0 || play.y < 0 || play.x >= W * T || play.y >= H * T) return 'Needs a target';
    if (card.fx.some((f) => f.op === 'summon' && f.at === 'point') && !dropOk(s, team, play.x, play.y)) return 'Too far from your army';
  }
  return '';
}
export const cardCost = (card, ctx) => imax(0, card.cost - (card.type === 'unit' ? ctx.discount : 0));
export const tagCount = (s, team, tag) => s.units.reduce((n, e) => n + (e.alive && e.kind === K_UNIT && e.team === team && e.tags.includes(tag) ? 1 : 0), 0);
export const unitCount = (s, team) => s.units.reduce((n, e) => n + (e.alive && e.kind === K_UNIT && e.team === team ? 1 : 0), 0);

/** A drop point must be open ground within 4 tiles of your unit, keep or shrine. */
export function dropOk(s, team, x, y) {
  const map = buildMap();
  const tx = div(x, T), ty = div(y, T);
  if (tx < 0 || ty < 0 || tx >= W || ty >= H || !walkable(map.t[ty * W + tx])) return false;
  const p = { x, y }, R = tiles(4);
  if (s.units.some((e) => e.alive && e.team === team && within(e, p, R + (e.kind === K_KEEP ? e.r : 0)))) return true;
  return s.shrines.some((sh) => sh.owner === team && within(sh, p, R));
}

/**
 * Preview a list of plays against the current state: per play {ok, reason,
 * cost}, and the energy and actions left. The sim resolves the same way,
 * except that the other side's plays (interleaved) may change the field
 * first, so a card can still fizzle.
 */
export function planCheck(s, team, plays) {
  const P = s.players[team];
  const ctx = { energy: P.energy, ap: P.ap, discount: P.discount, echo: P.echo, add: {}, units: 0 };
  const used = new Set();
  const out = [];
  for (const pl of plays) {
    const ci = P.hand[pl.hand];
    if (ci == null || used.has(pl.hand)) { out.push({ ok: false, reason: 'Not in hand', cost: 0 }); continue; }
    const card = CARDS[ci];
    const why = cardError(s, team, card, pl, ctx);
    if (why) { out.push({ ok: false, reason: why, cost: 0 }); continue; }
    used.add(pl.hand);
    const cost = cardCost(card, ctx);
    ctx.energy -= cost; ctx.ap -= card.ap;
    if (card.type === 'unit') ctx.discount = 0;
    const times = ctx.echo && card.fx[0].op !== 'echo' ? 2 : 1;
    if (card.fx[0].op !== 'echo') ctx.echo = false;
    for (let k = 0; k < times; k++) {
      for (const f of card.fx) {
        if (f.op === 'summon') { for (const t of UNITS[f.unit].tags) ctx.add[t] = (ctx.add[t] || 0) + f.n; ctx.units += f.n; }
        else if (f.op === 'actions') ctx.ap += f.n;
        else if (f.op === 'energy') ctx.energy = imin(ECON.maxEnergy, ctx.energy + f.n);
        else if (f.op === 'discount') ctx.discount = f.n;
        else if (f.op === 'echo') ctx.echo = true;
        else if (f.op === 'sacrifice') {
          const n = imin(f.n, tagCount(s, team, f.tag) + (ctx.add[f.tag] || 0));
          ctx.add[f.tag] = (ctx.add[f.tag] || 0) - n; ctx.units -= n; ctx.energy = imin(ECON.maxEnergy, ctx.energy + n * f.energy);
        }
      }
    }
    out.push({ ok: true, reason: '', cost });
  }
  return { results: out, energy: ctx.energy, ap: ctx.ap };
}

function resolvePlay(s, P, play, used) {
  const ci = P.hand[play.hand];
  if (ci == null || used.has(play.hand)) return;
  const card = CARDS[ci];
  const ctx = { energy: P.energy, ap: P.ap, discount: P.discount, add: {}, units: 0 };
  const why = cardError(s, P.team, card, play, ctx);
  s.plays.push({ team: P.team, card: ci, ok: !why, reason: why, x: play.x, y: play.y });
  ev(s, { k: 'play', team: P.team, card: ci, ok: !why, reason: why, x: play.x, y: play.y });
  if (why) return; // fizzles: stays in hand, nothing spent
  used.add(play.hand);
  P.energy -= cardCost(card, ctx);
  P.ap -= card.ap;
  P.played++;
  if (card.type === 'unit') P.discount = 0;
  const isEcho = card.fx[0].op === 'echo';
  const times = P.echo && !isEcho ? 2 : 1;
  if (!isEcho) P.echo = false;
  for (let k = 0; k < times; k++) for (const f of card.fx) applyEffect(s, P, f, play);
}

/** Units of a side matching an optional tag (living, not keeps). */
const own = (s, team, tag) => s.units.filter((e) => e.alive && e.kind === K_UNIT && e.team === team && (!tag || e.tags.includes(tag)));

function applyEffect(s, P, f, play) {
  const team = P.team, map = buildMap();
  switch (f.op) {
    case 'summon': {
      for (let i = 0; i < f.n; i++) {
        let x, y;
        if (f.at === 'point') { [x, y] = spotNear(s, play.x, play.y, i); } else {
          const [kx, ky] = map.keeps[team], dir = team === 0 ? 1 : -1, k = P.spawnK++ % SPAWN.length;
          [x, y] = spotNear(s, kx + dir * (tiles(1.6) + SPAWN[k][0]), ky + dir * SPAWN[k][1], 0);
        }
        spawn(s, team, f.unit, x, y);
      }
      break;
    }
    case 'order': {
      const pt = play.x != null ? [play.x, play.y] : [0, 0];
      for (const e of own(s, team, f.tag)) setOrder(s, e, f.order, pt[0], pt[1]);
      if (!f.tag) P.stance = { o: f.order === O.HOLD ? O.ADVANCE : f.order, x: pt[0], y: pt[1] };
      break;
    }
    case 'status':
      for (const e of own(s, team, f.tag)) {
        e.st[f.s] = imax(e.st[f.s], sec(f.dur));
        if (f.s === 'shield') e.shieldAmt = imax(e.shieldAmt, f.amt);
      }
      break;
    case 'hex': {
      const R = f.radius ? tiles(f.radius) : 0;
      for (const e of s.units) {
        if (!e.alive || e.kind !== K_UNIT || e.team === team) continue;
        if (R && !within(e, play, R + e.r)) continue;
        e.st[f.s] = imax(e.st[f.s], sec(f.dur));
      }
      ev(s, { k: 'fx', fx: f.s, x: play.x, y: play.y, r: R });
      break;
    }
    case 'strike': {
      const R = tiles(f.radius);
      for (const e of s.units) if (e.alive && e.kind === K_UNIT && e.team !== team && within(e, play, R + e.r)) damage(s, e, f.dmg, null, true);
      ev(s, { k: 'fx', fx: 'strike', x: play.x, y: play.y, r: R });
      break;
    }
    case 'heal':
      for (const e of own(s, team, f.tag)) e.hp = imin(e.maxHp, e.hp + div(e.maxHp * f.pct, 100));
      ev(s, { k: 'fx', fx: 'heal', team });
      break;
    case 'draw': draw(s, P, f.n); break;
    case 'energy': P.energy = imin(ECON.maxEnergy, P.energy + f.n); break;
    case 'energyNext': P.energyNext += f.n; break;
    case 'actions': P.ap += f.n; break;
    case 'repair': { const k = keepOf(s, team); k.hp = imin(k.maxHp, k.hp + f.n); break; }
    case 'tithe': { const k = keepOf(s, team); k.hp = imax(1, k.hp - f.n); break; }
    case 'upgrade': {
      const up = { tag: f.tag || '', atk: f.atk || 0, armor: f.armor || 0, hp: f.hp || 0 };
      P.ups.push(up);
      for (const e of own(s, team)) applyUpgrade(e, up);
      break;
    }
    case 'reveal': P.reveal = imax(P.reveal, sec(f.dur)); break;
    case 'echo': P.echo = true; break;
    case 'discount': P.discount = f.n; break;
    case 'sacrifice': {
      const list = own(s, team, f.tag).sort((a, b) => a.hp - b.hp || a.id - b.id).slice(0, f.n);
      for (const e of list) { kill(s, e, null); P.energy = imin(ECON.maxEnergy, P.energy + f.energy); }
      break;
    }
    case 'restealth': for (const e of own(s, team, 'stealth')) e.hidden = true; break;
    case 'draftMore': P.draftMore += f.n; break;
  }
}

// Spawn offsets in front of the keep (milli-tiles: forward, sideways).
const SPAWN = [[0, 0], [0, 700], [0, -700], [700, 350], [700, -350], [0, 1400], [0, -1400], [700, 1050], [700, -1050], [-500, 0], [1400, 0], [1400, 700], [1400, -700]];

/** The nearest open ground to (x, y), trying a fixed ring of offsets (k staggers several units). */
function spotNear(s, x, y, k) {
  const map = buildMap();
  const ring = [[0, 0], [500, 0], [0, 500], [-500, 0], [0, -500], [500, 500], [-500, 500], [500, -500], [-500, -500], [1000, 0], [0, 1000], [-1000, 0], [0, -1000]];
  for (let i = 0; i < ring.length; i++) {
    const [dx, dy] = ring[(i + k) % ring.length];
    const px = x + dx, py = y + dy, tx = div(px, T), ty = div(py, T);
    if (tx >= 0 && ty >= 0 && tx < W && ty < H && walkable(map.t[ty * W + tx])) return [px, py];
  }
  return [x, y];
}

// --- commands ------------------------------------------------------------------------------------------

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

// --- battle --------------------------------------------------------------------------------------------

/** Is e visible (targetable) to the given team? */
function visibleTo(s, e, team) {
  if (s.players[team].reveal > 0) return true;
  return !e.hidden && !e.st.veil;
}
function canTarget(s, a, e) {
  if (!e.alive || e.team === a.team) return false;
  if (e.flying && !a.air) return false;
  return visibleTo(s, e, a.team);
}
const inRange = (a, e) => within(a, e, a.range + e.r);
const BACKLINE = ['ranged', 'caster', 'healer', 'siege'];

function pickTarget(s, a) {
  const K = s.units;
  const holdPost = a.order === O.HOLD || (a.order === O.RALLY && a.st.hunt === 0 && atPost(a));
  // Hunting: the nearest back-line enemy anywhere.
  if (a.st.hunt) {
    let best = null, bd = Infinity;
    for (const e of K) {
      if (e.kind !== K_UNIT || !canTarget(s, a, e) || !e.tags.some((t) => BACKLINE.includes(t))) continue;
      const d = dist2(a, e);
      if (d < bd) { bd = d; best = e; }
    }
    if (best) return best;
  }
  let best = null, bd = Infinity;
  for (const e of K) {
    if (!canTarget(s, a, e)) continue;
    if (holdPost ? !within({ x: a.hx, y: a.hy }, e, a.sight + e.r) : !within(a, e, a.sight + e.r)) continue;
    const d = dist2(a, e) + (e.kind === K_KEEP ? 1e12 : 0);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}
const atPost = (a) => within(a, { x: a.hx, y: a.hy }, tiles(1));

function nearestInRange(s, a) {
  let best = null, bd = Infinity;
  for (const e of s.units) {
    if (!canTarget(s, a, e) || !inRange(a, e)) continue;
    const d = dist2(a, e) + (e.kind === K_KEEP ? 1e12 : 0);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

function damage(s, e, amount, from, direct) {
  if (!e.alive) return;
  let d = amount;
  if (!direct) d = imax(1, d - e.armor);
  if (e.st.shield && e.shieldAmt > 0) {
    const a = imin(e.shieldAmt, d);
    e.shieldAmt -= a; d -= a;
    if (e.shieldAmt <= 0) e.st.shield = 0;
  }
  e.hp -= d;
  e.hitAt = s.tick;
  if (e.hp <= 0) kill(s, e, from);
}

function kill(s, e, from) {
  if (!e.alive) return;
  e.alive = false; e.hp = 0;
  if (e.kind === K_UNIT) {
    s.players[e.team].lost++;
    if (from) s.players[from.team].kills++;
  }
  ev(s, { k: 'die', id: e.id, x: e.x, y: e.y, team: e.team, type: e.type });
}

function hitFor(a, e) {
  let d = a.atk;
  if (a.st.rage) d = div(d * 150, 100);
  for (const t in a.vs) if (t === 'structure' ? e.kind === K_KEEP : e.tags.includes(t)) d = div(d * a.vs[t], 100);
  return d;
}

function attack(s, a, e) {
  a.cdLeft = a.st.haste ? div(a.cd * 3, 4) : a.cd;
  a.atkAt = s.tick;
  if (a.hidden) a.hidden = false;
  a.lastAtk = s.bt;
  const ranged = a.range > tiles(1.5);
  ev(s, { k: 'atk', a: a.id, t: e.id, ranged, x: e.x, y: e.y });
  const d = hitFor(a, e);
  damage(s, e, d, a, false);
  if (a.splash) {
    for (const o of s.units) {
      if (o === e || !o.alive || o.team === a.team || o.kind !== K_UNIT || o.flying !== e.flying) continue;
      if (within(o, e, a.splash + o.r)) damage(s, o, hitFor(a, o), a, false);
    }
  }
  if (e.thorns && !ranged && a.alive) damage(s, a, e.thorns, e, true);
}

function heal(s, a) {
  let best = null, bp = 101;
  for (const e of s.units) {
    if (!e.alive || e.team !== a.team || e.kind !== K_UNIT || e.hp >= e.maxHp) continue;
    if (!within(a, e, a.range + e.r)) continue;
    const pct = div(e.hp * 100, e.maxHp);
    if (pct < bp) { bp = pct; best = e; }
  }
  if (!best) return false;
  best.hp = imin(best.maxHp, best.hp + a.heal);
  a.cdLeft = a.cd;
  a.atkAt = s.tick;
  ev(s, { k: 'heal', a: a.id, t: best.id });
  return true;
}

// Pathing: a shortest-path field per goal tile (8-neighbour Dijkstra, forest costs double).
const FIELDS = new Map();
const NB = [[1, 0, 10], [-1, 0, 10], [0, 1, 10], [0, -1, 10], [1, 1, 14], [-1, 1, 14], [1, -1, 14], [-1, -1, 14]];
function field(goal) {
  let f = FIELDS.get(goal);
  if (f) return f;
  const map = buildMap();
  f = new Int32Array(W * H).fill(1 << 30);
  f[goal] = 0;
  // Small grid: a simple bucketless Dijkstra (O(n²)) is fast enough and deterministic.
  const done = new Uint8Array(W * H);
  for (;;) {
    let u = -1, best = 1 << 30;
    for (let i = 0; i < W * H; i++) if (!done[i] && f[i] < best) { best = f[i]; u = i; }
    if (u < 0) break;
    done[u] = 1;
    const ux = u % W, uy = div(u, W);
    for (const [dx, dy, c] of NB) {
      const x = ux + dx, y = uy + dy;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const v = y * W + x, t = map.t[v];
      if (!walkable(t)) continue;
      if (dx && dy && (!walkable(map.t[uy * W + x]) || !walkable(map.t[y * W + ux]))) continue;
      const nd = best + c * (TERRAIN[t].cost / 10);
      if (nd < f[v]) f[v] = nd;
    }
  }
  FIELDS.set(goal, f);
  return f;
}
const tileAt = (x, y) => {
  const tx = imax(0, imin(W - 1, div(x, T))), ty = imax(0, imin(H - 1, div(y, T)));
  return ty * W + tx;
};
const groundOk = (x, y) => x >= 0 && y >= 0 && x < W * T && y < H * T && walkable(buildMap().t[tileAt(x, y)]);

function lineClear(ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, d = isqrt(dx * dx + dy * dy), n = div(d, 400) + 1;
  for (let i = 1; i <= n; i++) if (!groundOk(ax + div(dx * i, n), ay + div(dy * i, n))) return false;
  return true;
}

/** Step towards (x, y); returns true when within `stop`. */
function moveTo(s, e, x, y, stop) {
  const dx0 = x - e.x, dy0 = y - e.y, d0 = isqrt(dx0 * dx0 + dy0 * dy0);
  if (d0 <= stop) return true;
  let spd = e.speed;
  if (e.st.haste) spd = div(spd * 3, 2);
  if (e.st.slow) spd = div(spd * 3, 5);
  const map = buildMap();
  if (!e.flying && map.t[tileAt(e.x, e.y)] === FOREST) spd = div(spd, 2);
  spd = imax(1, imin(spd, d0 - stop));
  let tx = x, ty = y;
  if (!e.flying && !lineClear(e.x, e.y, x, y)) {
    const goal = groundOk(x, y) ? tileAt(x, y) : nearestWalkable(x, y);
    const f = field(goal), here = tileAt(e.x, e.y), hx = here % W, hy = div(here, W);
    let bestV = f[here], bx = -1, by = -1;
    for (const [ddx, ddy] of NB) {
      const nx = hx + ddx, ny = hy + ddy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const v = ny * W + nx;
      if (f[v] < bestV) { bestV = f[v]; bx = nx; by = ny; }
    }
    if (bx >= 0) { tx = bx * T + 500; ty = by * T + 500; }
  }
  const dx = tx - e.x, dy = ty - e.y, d = isqrt(dx * dx + dy * dy);
  if (d === 0) return false;
  const nx = e.x + div(dx * spd, d), ny = e.y + div(dy * spd, d);
  if (e.flying || groundOk(nx, ny)) { e.x = nx; e.y = ny; }
  else if (groundOk(nx, e.y)) e.x = nx;
  else if (groundOk(e.x, ny)) e.y = ny;
  return false;
}
function nearestWalkable(x, y) {
  const map = buildMap(), t0 = tileAt(x, y), cx = t0 % W, cy = div(t0, W);
  for (let r = 1; r < 6; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const nx = cx + dx, ny = cy + dy;
      if (nx >= 0 && ny >= 0 && nx < W && ny < H && walkable(map.t[ny * W + nx])) return ny * W + nx;
    }
  }
  return t0;
}

function stepUnit(s, a) {
  if (a.cdLeft > 0) a.cdLeft--;
  if (a.st.stun) return;
  const P = s.players[a.team];
  const myKeep = keepOf(s, a.team), foe = keepOf(s, 1 - a.team);
  if (a.kind === K_KEEP) {
    if (a.cdLeft > 0) return;
    const e = nearestInRange(s, a);
    if (e) attack(s, a, e);
    return;
  }
  // 2. Healers.
  if (a.heal && a.cdLeft === 0 && heal(s, a)) return;
  // 3. Target.
  const nearHome = within(a, myKeep, tiles(3) + myKeep.r);
  if (a.order === O.RETREAT && !nearHome) a.target = 0;
  let t = a.target ? s.byId.get(a.target) : null;
  if (t && (!canTarget(s, a, t) || (!a.st.hunt && !within(a, t, a.sight + tiles(2) + t.r)))) t = null;
  if (t && a.order === O.HOLD && !within({ x: a.hx, y: a.hy }, t, a.sight + t.r)) t = null;
  if (t && !inRange(a, t)) { const n = nearestInRange(s, a); if (n) t = n; }
  if (!t && (a.order !== O.RETREAT || nearHome)) t = pickTarget(s, a);
  a.target = t ? t.id : 0;
  // 4. Fight.
  if (t) {
    if (inRange(a, t)) { if (a.cdLeft === 0) attack(s, a, t); }
    else moveTo(s, a, t.x, t.y, a.range + t.r - 50);
    return;
  }
  // 5. Orders.
  switch (a.order) {
    case O.ADVANCE: moveTo(s, a, foe.x, foe.y, a.range + foe.r - 50); break;
    case O.HOLD: moveTo(s, a, a.hx, a.hy, 200); break;
    case O.RETREAT: moveTo(s, a, myKeep.x, myKeep.y, myKeep.r + tiles(1.5)); break;
    case O.RALLY: moveTo(s, a, a.hx, a.hy, tiles(0.8)); break;
    case O.CAPTURE: {
      let best = null, bd = Infinity;
      for (const sh of s.shrines) if (sh.owner !== a.team) { const d = dist2(a, sh); if (d < bd) { bd = d; best = sh; } }
      if (best) moveTo(s, a, best.x, best.y, tiles(0.9));
      else moveTo(s, a, foe.x, foe.y, a.range + foe.r - 50);
      break;
    }
  }
  void P;
}

function separate(s) {
  const K = s.units;
  for (let i = 0; i < K.length; i++) {
    const a = K[i];
    if (!a.alive) continue;
    for (let j = i + 1; j < K.length; j++) {
      const b = K[j];
      if (!b.alive || a.flying !== b.flying) continue;
      if (a.kind === K_KEEP && b.kind === K_KEEP) continue;
      const R = a.r + b.r, dx = b.x - a.x, dy = b.y - a.y;
      if (dx >= R || dx <= -R || dy >= R || dy <= -R) continue;
      const d2 = dx * dx + dy * dy;
      if (d2 >= R * R) continue;
      const d = isqrt(d2), over = R - d;
      let ux, uy;
      if (d === 0) { ux = (a.id & 1) ? 1000 : -1000; uy = (b.id & 1) ? 300 : -300; }
      else { ux = div(dx * 1000, d); uy = div(dy * 1000, d); }
      // Keeps do not move; units push each other half each (a little less, so crowds settle).
      const wa = a.kind === K_KEEP ? 0 : b.kind === K_KEEP ? 1000 : 400;
      const wb = b.kind === K_KEEP ? 0 : a.kind === K_KEEP ? 1000 : 400;
      nudge(a, -div(ux * over * wa, 1000000), -div(uy * over * wa, 1000000));
      nudge(b, div(ux * over * wb, 1000000), div(uy * over * wb, 1000000));
    }
  }
}
function nudge(e, dx, dy) {
  if (e.kind === K_KEEP || (!dx && !dy)) return;
  const nx = imax(0, imin(W * T - 1, e.x + dx)), ny = imax(0, imin(H * T - 1, e.y + dy));
  if (e.flying || groundOk(nx, ny)) { e.x = nx; e.y = ny; }
  else if (groundOk(nx, e.y)) e.x = nx;
  else if (groundOk(e.x, ny)) e.y = ny;
}

function stepShrines(s) {
  for (const sh of s.shrines) {
    let a = 0, b = 0;
    for (const e of s.units) if (e.alive && e.kind === K_UNIT && within(e, sh, SHRINE.r)) { if (e.team === 0) a++; else b++; }
    const who = a && !b ? 0 : b && !a ? 1 : -1;
    if (who < 0 || who === sh.owner) { if (who === sh.owner) { sh.prog = 0; sh.cap = -1; } continue; }
    if (sh.cap !== who) { sh.cap = who; sh.prog = 0; }
    if (++sh.prog >= SHRINE.capture) { sh.owner = who; sh.prog = 0; sh.cap = -1; ev(s, { k: 'shrine', team: who, x: sh.x, y: sh.y }); }
  }
}

function stepStatus(s, e) {
  const st = e.st;
  for (const k in st) if (st[k] > 0) st[k]--;
  if (!st.shield) e.shieldAmt = 0;
  if (st.burn && st.burn % S === 0) damage(s, e, 6, null, true);
  if (e.kind === K_UNIT && e.tags.includes('stealth') && !e.hidden && s.bt - e.lastAtk >= sec(4)) e.hidden = true;
  // Units near their own keep recover 2% health a second.
  if (e.kind === K_UNIT && e.hp < e.maxHp && s.bt % S === 0 && within(e, keepOf(s, e.team), keepOf(s, e.team).r + tiles(3))) e.hp = imin(e.maxHp, e.hp + imax(1, div(e.maxHp, 50)));
}

function stepBattle(s) {
  s.bt++;
  for (const P of s.players) if (P.reveal > 0) P.reveal--;
  const K = s.units;
  for (const e of K) if (e.alive) stepStatus(s, e);
  stepShrines(s);
  for (let i = 0; i < K.length; i++) if (K[i].alive) stepUnit(s, K[i]);
  separate(s);
  const k0 = keepOf(s, 0), k1 = keepOf(s, 1);
  if (!k0.alive || !k1.alive) return end(s, k0.alive ? 0 : k1.alive ? 1 : -1, 'keep');
  // Drop the dead (keeps stay first).
  if (s.tick % 20 === 0) {
    s.units = K.filter((e) => e.alive || e.kind === K_KEEP);
    for (const e of K) if (!e.alive && e.kind !== K_KEEP) s.byId.delete(e.id);
  }
}

function end(s, winner, why) {
  s.over = true; s.phase = P_OVER; s.winner = winner;
  ev(s, { k: 'over', winner, why });
}

export function step(s, cmds) {
  s.events = [];
  for (const e of s.units) { e.px = e.x; e.py = e.y; }
  if (s.over) { s.tick++; return; }
  if (cmds) for (const c of cmds) applyCommand(s, c.slot, c.data);
  if (s.phase === P_PLAN) {
    if (s.players.every((P) => P.committed) || s.tick >= s.phaseEnd) {
      for (const P of s.players) if (!P.committed) { P.commit = null; P.committed = true; }
      beginBattle(s);
    }
  } else if (s.phase === P_BATTLE) {
    stepBattle(s);
    if (!s.over && s.tick + 1 >= s.phaseEnd) {
      if (s.round >= MAX_ROUNDS) {
        const pct = (t) => div(keepOf(s, t).hp * 1000, keepOf(s, t).maxHp);
        const a = pct(0), b = pct(1);
        end(s, a > b ? 0 : b > a ? 1 : -1, 'rounds');
      } else beginPlan(s);
    }
  }
  s.tick++;
}

export function hash(s) {
  let h = 2166136261 >>> 0;
  const mix = (v) => { h ^= v & 0xffffffff; h = Math.imul(h, 16777619) >>> 0; };
  mix(s.tick); mix(s.rng); mix(s.round); mix(s.phase); mix(s.nextId);
  for (const e of s.units) { if (!e.alive) continue; mix(e.id); mix(e.x); mix(e.y); mix(e.hp); mix(e.target); mix(e.order); }
  for (const P of s.players) { mix(P.energy); mix(P.ap); mix(P.hand.length); for (const c of P.hand) mix(c); mix(P.deck.length); mix(P.discard.length); mix(P.ctrl); }
  for (const sh of s.shrines) { mix(sh.owner + 1); mix(sh.prog); }
  return h >>> 0;
}

export const musterSim = { init, step, hash, ticksPerTurn: TICKS_PER_TURN };
export { BATTLE, PLAN, MAX_ROUNDS };
