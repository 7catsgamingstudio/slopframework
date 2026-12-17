// Muster deterministic simulation (lockstep). Integer math only: positions in
// milli-tiles, Math.trunc for division, Math.sqrt only on integers (exact in
// IEEE doubles), a seeded RNG in the state. Every client runs this on the same
// command stream; the server never does. The CPU commander thinks inside the
// sim (ai.js), so it decides the same on every client.
//
// The round: a planning phase (the field is frozen; each commander commits an
// ordered list of card plays and a draft pick), then a 20 s battle in which
// everything runs on its own: workers mine, buildings rise and train what was
// queued, and armies fight by the rules below.
//
// Workers: an idle worker takes the mineral node (or, once its side has 8
// workers, the aether geyser) with the fewest workers at a base that has a
// finished town hall (ties: nearest, then lowest id); it walks there, mines,
// carries the load to the nearest finished town hall, and repeats. A worker
// sent to build walks to the site and raises the building, then goes back to
// mining. Workers never fight.
//
// Army units (every tick, in id order):
//  1. Stunned units do nothing.
//  2. Healers with a wounded ally in range heal the most wounded (lowest %
//     health, then lowest id) instead of anything else.
//  3. Target: a unit keeps its target while it is alive, visible and within
//     sight + 2 tiles. If the target is out of reach but another enemy is in
//     reach, it switches to the nearest one in reach. With no target it picks
//     the nearest visible enemy within sight — units before buildings, ties
//     by id; defending units also answer enemies within 6 tiles of any of
//     their buildings. Melee ground units cannot hit fliers; stealthed and
//     veiled units cannot be targeted.
//  4. In reach (centre distance ≤ range + target radius): attack when the
//     cooldown allows. Otherwise walk towards the target.
//  5. No target: follow the army order — Defend: stand at the defence point
//     in front of your foremost town hall; Attack: march to the attack point,
//     then on to the nearest enemy building; Hold: stay put.
// Ground units walk straight when the line is clear, else follow a shortest-
// path field around cliffs and water (forest halves their speed). Fliers fly
// straight. Overlapping bodies push apart (equal halves, in id order);
// buildings and minerals do not move.
import {
  T, S, W, H, BATTLE, PLAN, MAX_ROUNDS, ECON, UNITS, BUILDINGS, RES, ORDERS, FOREST, walkable, buildMap, canHitAir,
  DIFFICULTY, TICKS_PER_TURN, TERRAIN, RACES,
} from './defs.js';
import { CARDS, STARTERS, draftPool } from './cards.js';
import { decodeCmd, NO_PICK } from './cmd.js';
import { aiPlan } from './ai.js';

export const K_UNIT = 0, K_BLDG = 1, K_RES = 2;
export const P_PLAN = 0, P_BATTLE = 1, P_OVER = 2;
const O = ORDERS;
const W_IDLE = 0, W_GATHER = 1, W_BUILD = 2;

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

// --- setup ---------------------------------------------------------------------------------------------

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
    ents: [], byId: new Map(), events: [], plays: [], players: [],
  };
  // Minerals and geysers.
  for (const b of map.bases) {
    for (const [x, y] of b.ore) addEnt(s, { kind: K_RES, team: -1, type: 'ore', x, y, r: RES.ore.r, hp: RES.ore.amount, maxHp: RES.ore.amount, base: b.idx });
    for (const [x, y] of b.gas) addEnt(s, { kind: K_RES, team: -1, type: 'gas', x, y, r: RES.gas.r, hp: RES.gas.amount, maxHp: RES.gas.amount, base: b.idx });
  }
  for (let t = 0; t < 2; t++) {
    let race = p.races ? p.races[t] : -1;
    if (!(race >= 0 && race < 3)) race = randInt(s, 3);
    const deck = STARTERS[race].slice();
    shuffle(s, deck);
    s.players.push({
      team: t, race, ctrl: t < humans ? t : -1, left: false,
      ore: ECON.startOre, aether: ECON.startAether, ap: 0, echo: false, draftMore: 0,
      hand: [], deck, discard: [], draft: [], commit: null, committed: false,
      stance: { o: O.DEFEND, x: 0, y: 0 }, ups: [], kills: 0, lost: 0, played: 0, mined: 0,
    });
    const main = map.bases[map.mains[t]];
    const hall = addBuilding(s, t, RACES[race].hall, main.hall[0], main.hall[1], true);
    hall.base = main.idx;
    for (let i = 0; i < ECON.startWorkers; i++) {
      const [x, y] = spotNear(s, hall.x + (t ? -1 : 1) * (hall.r + 500), hall.y + (t ? -1 : 1) * (i - 2) * 450, 0);
      spawn(s, t, RACES[race].worker, x, y);
    }
  }
  beginPlan(s);
  return s;
}

function shuffle(s, a) {
  for (let i = a.length - 1; i > 0; i--) { const j = randInt(s, i + 1); const t = a[i]; a[i] = a[j]; a[j] = t; }
}

function addEnt(s, o) {
  const e = {
    id: s.nextId++, kind: K_UNIT, team: 0, type: '', x: 0, y: 0, px: 0, py: 0, hp: 1, maxHp: 1, atk: 0, armor: 0, range: 0, cd: 20,
    speed: 0, r: 300, sight: tiles(6), tags: [], flying: false, splash: 0, heal: 0, vs: {}, thorns: 0, air: false,
    order: O.DEFEND, ox: 0, oy: 0, hx: 0, hy: 0, target: 0, cdLeft: 0, hidden: false, lastAtk: -9999, alive: true,
    st: { haste: 0, rage: 0, shield: 0, stun: 0, burn: 0, slow: 0, veil: 0 }, shieldAmt: 0, atkAt: -99, hitAt: -99,
    // workers
    job: W_IDLE, node: 0, carry: 0, carryGas: false, leg: 0, mineLeft: 0, build: 0,
    // buildings
    done: true, prog: 0, queue: [], prodLeft: 0, base: -1,
    ...o,
  };
  e.px = e.x; e.py = e.y;
  s.ents.push(e);
  s.byId.set(e.id, e);
  return e;
}

/** A building of `type` for `team` at (x, y); `done` false for a construction site. */
function addBuilding(s, team, type, x, y, done) {
  const B = BUILDINGS[type];
  const e = addEnt(s, {
    kind: K_BLDG, team, type, x, y, r: B.r, maxHp: B.hp, hp: done ? B.hp : imax(1, div(B.hp, 10)), armor: B.armor,
    atk: B.atk, range: B.range, cd: B.cd, sight: B.sightR, air: true, done, prog: done ? B.buildTicks : 0,
  });
  if (B.hall) {
    const map = buildMap();
    for (const b of map.bases) if (within(e, { x: b.hall[0], y: b.hall[1] }, 1500)) e.base = b.idx;
  }
  return e;
}

export function spawn(s, team, type, x, y) {
  const P = s.players[team];
  const U = UNITS[type];
  const e = addEnt(s, {
    team, type, x, y, hp: U.hp, maxHp: U.hp, atk: U.atk, armor: U.armor, range: U.range, cd: U.cd, speed: U.speed, r: U.r,
    sight: U.sightR, tags: U.tags, flying: U.tags.includes('flying'), splash: tiles(U.splash), heal: U.heal, vs: U.vs, thorns: U.thorns,
    air: canHitAir(U), hidden: U.tags.includes('stealth'),
  });
  for (const up of P.ups) applyUpgrade(e, up);
  if (!isWorker(e)) setOrder(s, e, P.stance.o, P.stance.x, P.stance.y);
  ev(s, { k: 'spawn', id: e.id });
  return e;
}

export const isWorker = (e) => e.kind === K_UNIT && e.tags.includes('worker');
const isArmy = (e) => e.kind === K_UNIT && !e.tags.includes('worker');

function applyUpgrade(e, up) {
  if (up.tag && !e.tags.includes(up.tag)) return;
  if (isWorker(e) && !up.tag) return;
  e.atk += up.atk || 0; e.armor += up.armor || 0;
  if (up.hp) { e.maxHp += up.hp; e.hp += up.hp; }
}

function setOrder(s, e, o, x, y) {
  e.order = o; e.ox = x; e.oy = y;
  if (o === O.HOLD) { e.hx = e.x; e.hy = e.y; }
  if (o === O.DEFEND) e.target = 0;
}

// --- queries ---------------------------------------------------------------------------------------------

const live = (s, f) => s.ents.filter((e) => e.alive && f(e));
export const buildingsOf = (s, team) => live(s, (e) => e.kind === K_BLDG && e.team === team);
export const hallsOf = (s, team) => live(s, (e) => e.kind === K_BLDG && e.team === team && e.done && BUILDINGS[e.type].hall);
export const hasBuilding = (s, team, type) => s.ents.some((e) => e.alive && e.kind === K_BLDG && e.team === team && e.type === type && e.done);
export const tagCount = (s, team, tag) => s.ents.reduce((n, e) => n + (e.alive && e.kind === K_UNIT && e.team === team && e.tags.includes(tag) ? 1 : 0), 0);
export const armyCount = (s, team) => s.ents.reduce((n, e) => n + (e.alive && isArmy(e) && e.team === team ? 1 : 0), 0);
const freeWorkers = (s, team) => s.ents.reduce((n, e) => n + (e.alive && isWorker(e) && e.team === team && e.job !== W_BUILD ? 1 : 0), 0);
export const workerCount = (s, team) => s.ents.reduce((n, e) => n + (e.alive && isWorker(e) && e.team === team ? 1 : 0), 0);
/** Units on the field plus units queued in buildings. */
export function supplyOf(s, team) {
  let n = 0;
  for (const e of s.ents) if (e.alive && e.team === team) n += e.kind === K_UNIT ? 1 : e.kind === K_BLDG ? e.queue.length : 0;
  return n;
}

/** Where a defending army gathers: 3 tiles from your town hall nearest the map centre, towards it. */
export function defensePoint(s, team) {
  const c = { x: W * T / 2, y: H * T / 2 };
  let best = null, bd = Infinity;
  for (const e of s.ents) if (e.alive && e.kind === K_BLDG && e.team === team && BUILDINGS[e.type].hall) { const d = dist2(e, c); if (d < bd) { bd = d; best = e; } }
  if (!best) for (const e of s.ents) if (e.alive && e.kind === K_BLDG && e.team === team) { best = e; break; }
  if (!best) return c;
  const dx = c.x - best.x, dy = c.y - best.y, d = isqrt(dx * dx + dy * dy) || 1, k = best.r + tiles(2.5);
  return { x: best.x + div(dx * k, d), y: best.y + div(dy * k, d) };
}

/** Why a building of `type` cannot go at (x, y) for `team` ('' if it can). */
export function siteError(s, team, type, x, y) {
  const B = BUILDINGS[type], map = buildMap(), r = B.r;
  if (x == null || x < r || y < r || x > W * T - r || y > H * T - r) return 'Off the map';
  const k = div(r * 7, 10);
  for (const [dx, dy] of [[0, 0], [k, k], [-k, k], [k, -k], [-k, -k]]) if (!groundOk(x + dx, y + dy)) return 'Not on open ground';
  const p = { x, y };
  for (const e of s.ents) if (e.alive && (e.kind === K_BLDG || e.kind === K_RES) && within(e, p, e.r + r + 250)) return 'Something is in the way';
  if (!B.hall) for (const b of map.bases) if (within({ x: b.hall[0], y: b.hall[1] }, p, 1300 + r + 500)) return 'Keep base sites free for town halls';
  if (!s.ents.some((e) => e.alive && e.kind === K_BLDG && e.team === team && within(e, p, ECON.buildRange))) return 'Too far from your buildings';
  return '';
}

/** The free base nearest (x, y), within 5 tiles; -1 if none. */
export function baseAt(s, x, y) {
  const map = buildMap();
  let best = -1, bd = Infinity;
  for (const b of map.bases) {
    const h = { x: b.hall[0], y: b.hall[1] }, d = dist2(h, { x, y });
    if (d > tiles(5) * tiles(5) || d >= bd) continue;
    if (s.ents.some((e) => e.alive && e.kind === K_BLDG && within(e, h, e.r + 1300 + 200))) continue;
    best = b.idx; bd = d;
  }
  return best;
}
export const freeBases = (s) => buildMap().bases.filter((b) => baseAt(s, b.hall[0], b.hall[1]) === b.idx).map((b) => b.idx);

/** A place for a new building near `near` (default: your main hall): the free spot nearest the map centre in the closest ring that has one; null if none. */
export function findSite(s, team, type, near) {
  const h = near || hallsOf(s, team)[0] || buildingsOf(s, team)[0];
  if (!h) return null;
  const c = { x: W * T / 2, y: H * T / 2 };
  for (let ring = 3; ring <= 9; ring++) {
    let best = null, bd = Infinity;
    for (let i = -ring; i <= ring; i++) {
      for (const [dx, dy] of [[ring, i], [i, ring], [-ring, i], [i, -ring]]) {
        const p = { x: h.x + dx * 1000, y: h.y + dy * 1000 }, d = dist2(p, c);
        if (d < bd && !siteError(s, team, type, p.x, p.y)) { bd = d; best = p; }
      }
    }
    if (best) return best;
  }
  return null;
}

// --- the round -------------------------------------------------------------------------------------------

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
    P.ap = ECON.actions; P.echo = false; P.commit = null; P.committed = false;
    draw(s, P, ECON.hand);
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
    // Played cards and the rest of the hand all go to the discard pile: a fresh hand each round.
    P.discard.push(...P.hand);
    P.hand = [];
    const pick = P.commit ? P.commit.draft : NO_PICK;
    if (pick !== NO_PICK && pick < P.draft.length) { P.discard.push(P.draft[pick]); ev(s, { k: 'draft', team: P.team, card: P.draft[pick] }); }
    P.draft = [];
    P.commit = null;
  }
  s.phase = P_BATTLE;
  s.phaseEnd = s.tick + BATTLE;
  ev(s, { k: 'battle', round: s.round });
}

/** The planning budget for a side, for cardError and planCheck. */
export function planCtx(s, team) {
  const P = s.players[team];
  return { team, ore: P.ore, aether: P.aether, ap: P.ap, echo: P.echo, add: {}, army: 0, builders: 0, sites: [] };
}

/** Ore and aether a card costs now (Echo doubles the next card). */
export function cardCost(card, ctx) {
  const k = ctx.echo && card.fx[0].op !== 'echo' ? 2 : 1;
  return { ore: card.ore * k, aether: card.aether * k };
}

const NAME_OF = (b) => BUILDINGS[b].name;
/**
 * Why a card cannot be played now ('' if it can). ctx is the planning budget
 * (planCtx): ore, aether, actions, Echo, and what plays earlier in the same
 * plan add (units on the way count for tactics' tags only once trained, so
 * not here; builders already sent; sites already taken).
 */
export function cardError(s, team, card, play, ctx) {
  if (ctx.ap < card.ap) return 'No actions left';
  for (const r of card.req) {
    if (r.bldg) { if (!hasBuilding(s, team, r.bldg)) return `Needs a finished ${NAME_OF(r.bldg)}`; }
    else if (r.tag) { if (tagCount(s, team, r.tag) + (ctx.add[r.tag] || 0) < r.n) return r.n > 1 ? `Needs ${r.n} ${r.tag} units` : `Needs a ${r.tag} unit`; }
    else if (r.units) { if (armyCount(s, team) + ctx.army < r.units) return 'Needs an army'; }
  }
  const cost = cardCost(card, ctx);
  if (ctx.ore < cost.ore) return `Needs ${cost.ore} ore`;
  if (ctx.aether < cost.aether) return `Needs ${cost.aether} aether`;
  const f = card.fx[0];
  if (f.op === 'workers' && !hallsOf(s, team).length) return 'Needs a town hall';
  if (f.op === 'build' || f.op === 'expand') {
    if (freeWorkers(s, team) - ctx.builders <= 0) return 'No worker to send';
    if (f.op === 'build') {
      const why = siteError(s, team, f.bldg, play.x, play.y);
      if (why) return why;
      if (ctx.sites.some((p) => within(p, play, p.r + BUILDINGS[f.bldg].r + 250))) return 'Something is in the way';
    } else {
      const b = play.x == null ? -1 : baseAt(s, play.x, play.y);
      if (b < 0) return 'Pick a free base';
      if (ctx.sites.some((p) => p.base === b)) return 'Pick a free base';
    }
  } else if (card.target === 'point') {
    if (play.x == null || play.x < 0 || play.y < 0 || play.x >= W * T || play.y >= H * T) return 'Needs a target';
  }
  return '';
}

/** Spend a play's budget in ctx (after cardError said yes). */
function spend(s, card, play, ctx) {
  const cost = cardCost(card, ctx);
  ctx.ore -= cost.ore; ctx.aether -= cost.aether; ctx.ap -= card.ap;
  const times = ctx.echo && card.fx[0].op !== 'echo' ? 2 : 1;
  if (card.fx[0].op !== 'echo') ctx.echo = false;
  for (let k = 0; k < times; k++) {
    for (const f of card.fx) {
      if (f.op === 'actions') ctx.ap += f.n;
      else if (f.op === 'echo') ctx.echo = true;
      else if (f.op === 'build') { ctx.builders++; ctx.sites.push({ x: play.x, y: play.y, r: BUILDINGS[f.bldg].r, base: -1 }); }
      else if (f.op === 'expand') { ctx.builders++; ctx.sites.push({ x: play.x, y: play.y, r: 1300, base: baseAt(s, play.x, play.y) }); }
      else if (f.op === 'sacrifice') {
        const n = imin(f.n, tagCount(s, ctx.team, f.tag) + (ctx.add[f.tag] || 0));
        ctx.add[f.tag] = (ctx.add[f.tag] || 0) - n; ctx.army -= n; ctx.ore += n * f.ore;
      }
    }
  }
}

/**
 * Preview a list of plays against the current state: per play {ok, reason,
 * cost}, and the ore, aether and actions left. The sim resolves the same way,
 * except that the other side's plays (interleaved) may change the field
 * first, so a card can still fizzle.
 */
export function planCheck(s, team, plays) {
  const P = s.players[team], ctx = planCtx(s, team), used = new Set(), out = [];
  for (const pl of plays) {
    const ci = P.hand[pl.hand];
    if (ci == null || used.has(pl.hand)) { out.push({ ok: false, reason: 'Not in hand', cost: null }); continue; }
    const card = CARDS[ci];
    const why = cardError(s, team, card, pl, ctx);
    if (why) { out.push({ ok: false, reason: why, cost: null }); continue; }
    used.add(pl.hand);
    const cost = cardCost(card, ctx);
    spend(s, card, pl, ctx);
    out.push({ ok: true, reason: '', cost });
  }
  return { results: out, ore: ctx.ore, aether: ctx.aether, ap: ctx.ap };
}

function resolvePlay(s, P, play, used) {
  const ci = P.hand[play.hand];
  if (ci == null || used.has(play.hand)) return;
  const card = CARDS[ci];
  const ctx = planCtx(s, P.team);
  const why = cardError(s, P.team, card, play, ctx);
  s.plays.push({ team: P.team, card: ci, ok: !why, reason: why, x: play.x, y: play.y });
  ev(s, { k: 'play', team: P.team, card: ci, ok: !why, reason: why, x: play.x, y: play.y });
  if (why) return; // fizzles: nothing spent
  used.add(play.hand);
  const cost = cardCost(card, ctx);
  P.ore -= cost.ore; P.aether -= cost.aether; P.ap -= card.ap;
  P.played++;
  const isEcho = card.fx[0].op === 'echo';
  const times = P.echo && !isEcho ? 2 : 1;
  if (!isEcho) P.echo = false;
  for (let k = 0; k < times; k++) for (const f of card.fx) applyEffect(s, P, f, play, k);
}

/** Units of a side matching an optional tag (living army units, or workers when tag is 'worker'). */
const own = (s, team, tag) => s.ents.filter((e) => e.alive && e.kind === K_UNIT && e.team === team && (tag ? e.tags.includes(tag) : !isWorker(e)));

function nearestWorker(s, team, p) {
  let best = null, bd = Infinity;
  for (const e of s.ents) {
    if (!e.alive || !isWorker(e) || e.team !== team || e.job === W_BUILD) continue;
    const d = dist2(e, p);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

function startBuilding(s, P, type, x, y) {
  const w = nearestWorker(s, P.team, { x, y });
  if (!w) return;
  const b = addBuilding(s, P.team, type, x, y, false);
  w.job = W_BUILD; w.build = b.id; w.carry = 0;
  ev(s, { k: 'site', id: b.id });
}

function applyEffect(s, P, f, play, rep) {
  const team = P.team, map = buildMap();
  switch (f.op) {
    case 'build': {
      // Echo builds a second one nearby.
      let x = play.x, y = play.y;
      if (rep > 0) { const p = findSite(s, team, f.bldg, { x, y, r: 0 }); if (!p) break; x = p.x; y = p.y; }
      startBuilding(s, P, f.bldg, x, y);
      break;
    }
    case 'expand': {
      const bi = rep > 0 ? freeBases(s).sort((a, b) => dist2(baseXY(a), play) - dist2(baseXY(b), play))[0] : baseAt(s, play.x, play.y);
      if (bi == null || bi < 0) break;
      const h = map.bases[bi].hall;
      startBuilding(s, P, RACES[P.race].hall, h[0], h[1]);
      break;
    }
    case 'train': {
      const B = UNITS[f.unit].at;
      const list = live(s, (e) => e.kind === K_BLDG && e.team === team && e.type === B && e.done);
      for (let i = 0; i < f.n; i++) {
        let best = list[0];
        for (const b of list) if (b.queue.length < best.queue.length) best = b;
        if (best) best.queue.push(f.unit);
      }
      break;
    }
    case 'workers': {
      const list = hallsOf(s, team);
      for (let i = 0; i < f.n && list.length; i++) {
        let best = list[0];
        for (const b of list) if (b.queue.length < best.queue.length) best = b;
        best.queue.push(RACES[P.race].worker);
      }
      break;
    }
    case 'order': {
      const pt = play.x != null ? [play.x, play.y] : [0, 0];
      for (const e of own(s, team)) setOrder(s, e, f.order, pt[0], pt[1]);
      P.stance = { o: f.order === O.HOLD ? O.DEFEND : f.order, x: pt[0], y: pt[1] };
      break;
    }
    case 'status':
      for (const e of own(s, team, f.tag)) {
        e.st[f.s] = imax(e.st[f.s], sec(f.dur));
        if (f.s === 'shield') e.shieldAmt = imax(e.shieldAmt, f.amt);
      }
      break;
    case 'hex': {
      const R = tiles(f.radius);
      for (const e of s.ents) if (e.alive && e.kind === K_UNIT && e.team !== team && within(e, play, R + e.r)) e.st[f.s] = imax(e.st[f.s], sec(f.dur));
      ev(s, { k: 'fx', fx: f.s, x: play.x, y: play.y, r: R });
      break;
    }
    case 'strike': {
      const R = tiles(f.radius);
      for (const e of s.ents) if (e.alive && e.kind === K_UNIT && e.team !== team && within(e, play, R + e.r)) damage(s, e, f.dmg, null, true);
      ev(s, { k: 'fx', fx: 'strike', x: play.x, y: play.y, r: R });
      break;
    }
    case 'heal':
      for (const e of own(s, team, f.tag)) e.hp = imin(e.maxHp, e.hp + div(e.maxHp * f.pct, 100));
      ev(s, { k: 'fx', fx: 'heal', team });
      break;
    case 'draw': draw(s, P, f.n); break;
    case 'actions': P.ap += f.n; break;
    case 'research': {
      const up = { tag: f.tag || '', atk: f.atk || 0, armor: f.armor || 0, hp: f.hp || 0 };
      P.ups.push(up);
      for (const e of s.ents) if (e.alive && e.kind === K_UNIT && e.team === team) applyUpgrade(e, up);
      break;
    }
    case 'echo': P.echo = true; break;
    case 'draftMore': P.draftMore += f.n; break;
    case 'sacrifice': {
      const list = own(s, team, f.tag).sort((a, b) => a.hp - b.hp || a.id - b.id).slice(0, f.n);
      for (const e of list) { kill(s, e, null); P.ore += f.ore; }
      break;
    }
  }
}
const baseXY = (i) => { const h = buildMap().bases[i].hall; return { x: h[0], y: h[1] }; };

/** The nearest open ground to (x, y), trying a fixed ring of offsets (k staggers several units). */
function spotNear(s, x, y, k) {
  const ring = [[0, 0], [500, 0], [0, 500], [-500, 0], [0, -500], [500, 500], [-500, 500], [500, -500], [-500, -500], [1000, 0], [0, 1000], [-1000, 0], [0, -1000]];
  for (let i = 0; i < ring.length; i++) {
    const [dx, dy] = ring[(i + k) % ring.length];
    if (groundOk(x + dx, y + dy)) return [x + dx, y + dy];
  }
  return [x, y];
}

// --- commands ----------------------------------------------------------------------------------------------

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

// --- battle --------------------------------------------------------------------------------------------------

const visibleTo = (e) => !e.hidden && !e.st.veil;
function canTarget(a, e) {
  if (!e.alive || e.kind === K_RES || e.team === a.team) return false;
  if (e.flying && !a.air) return false;
  return visibleTo(e);
}
const inRange = (a, e) => within(a, e, a.range + e.r);
const BLDG_PENALTY = 1e12;

function pickTarget(s, a) {
  let best = null, bd = Infinity;
  const guard = a.order === O.DEFEND;
  for (const e of s.ents) {
    if (!canTarget(a, e)) continue;
    const seen = within(a, e, a.sight + e.r) || (guard && e.kind === K_UNIT && nearOwnBuilding(s, a.team, e));
    if (!seen) continue;
    const d = dist2(a, e) + (e.kind === K_BLDG ? BLDG_PENALTY : 0);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}
// Enemy units within 6 tiles of a side's buildings, worked out once per tick (transient, not part of the state).
let THREAT = [new Set(), new Set()], THREAT_TICK = -1, THREAT_STATE = null;
function nearOwnBuilding(s, team, e) {
  if (THREAT_TICK !== s.tick || THREAT_STATE !== s) {
    THREAT = [new Set(), new Set()]; THREAT_TICK = s.tick; THREAT_STATE = s;
    const R = tiles(6);
    for (const b of s.ents) {
      if (!b.alive || b.kind !== K_BLDG) continue;
      for (const u of s.ents) if (u.alive && u.kind === K_UNIT && u.team !== b.team && within(b, u, b.r + R)) THREAT[b.team].add(u.id);
    }
  }
  return THREAT[team].has(e.id);
}
function nearestInRange(s, a) {
  let best = null, bd = Infinity;
  for (const e of s.ents) {
    if (!canTarget(a, e) || !inRange(a, e)) continue;
    const d = dist2(a, e) + (e.kind === K_BLDG ? BLDG_PENALTY : 0);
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
    if (from && from.team >= 0) s.players[from.team].kills++;
  }
  ev(s, { k: 'die', id: e.id, x: e.x, y: e.y, team: e.team, type: e.type, kind: e.kind });
}

function hitFor(a, e) {
  let d = a.atk;
  if (a.st.rage) d = div(d * 150, 100);
  for (const t in a.vs) if (t === 'structure' ? e.kind === K_BLDG : e.tags.includes(t)) d = div(d * a.vs[t], 100);
  return d;
}

function attack(s, a, e) {
  a.cdLeft = a.st.haste ? div(a.cd * 3, 4) : a.cd;
  a.atkAt = s.tick;
  a.target = e.id;
  if (a.hidden) a.hidden = false;
  a.lastAtk = s.bt;
  const ranged = a.range > tiles(1.5);
  ev(s, { k: 'atk', a: a.id, t: e.id, ranged, x: e.x, y: e.y });
  damage(s, e, hitFor(a, e), a, false);
  if (a.splash) {
    for (const o of s.ents) {
      if (o === e || !o.alive || o.team === a.team || o.kind !== K_UNIT || o.flying !== e.flying) continue;
      if (within(o, e, a.splash + o.r)) damage(s, o, hitFor(a, o), a, false);
    }
  }
  if (e.thorns && !ranged && a.alive) damage(s, a, e.thorns, e, true);
}

function heal(s, a) {
  let best = null, bp = 101;
  for (const e of s.ents) {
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
export const groundOk = (x, y) => x >= 0 && y >= 0 && x < W * T && y < H * T && walkable(buildMap().t[tileAt(x, y)]);

function lineClear(ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, d = isqrt(dx * dx + dy * dy), n = div(d, 400) + 1;
  for (let i = 1; i <= n; i++) if (!groundOk(ax + div(dx * i, n), ay + div(dy * i, n))) return false;
  return true;
}

/** Step towards (x, y); returns true when within `stop`. */
function moveTo(s, e, x, y, stop) {
  const dx0 = x - e.x, dy0 = y - e.y, d0 = isqrt(dx0 * dx0 + dy0 * dy0);
  if (d0 <= stop + 8) return true;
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

// --- workers ---------------------------------------------------------------------------------------------------

function assignWorker(s, w) {
  const halls = hallsOf(s, w.team);
  if (!halls.length) { w.job = W_IDLE; return; }
  const bases = new Set(halls.map((h) => h.base));
  const count = new Map();
  for (const e of s.ents) if (e.alive && isWorker(e) && e.job === W_GATHER && e !== w) count.set(e.node, (count.get(e.node) || 0) + 1);
  const gas = workerCount(s, w.team) >= ECON.geyserAfter;
  let best = null, bn = Infinity, bd = Infinity;
  for (const r of s.ents) {
    if (!r.alive || r.kind !== K_RES || !bases.has(r.base)) continue;
    const n = count.get(r.id) || 0;
    let key;
    if (r.type === 'gas') { if (!gas || n >= ECON.perGeyser) continue; key = -1; } // fill geysers first once allowed
    else key = n >= ECON.perNode ? n + 10 : n;
    const d = dist2(r, w);
    if (key < bn || (key === bn && d < bd)) { bn = key; bd = d; best = r; }
  }
  if (!best) { w.job = W_IDLE; return; }
  w.job = W_GATHER; w.node = best.id; w.leg = w.carry ? 2 : 0;
}

function nearestHall(s, w) {
  let best = null, bd = Infinity;
  for (const e of s.ents) if (e.alive && e.kind === K_BLDG && e.team === w.team && e.done && BUILDINGS[e.type].hall) { const d = dist2(e, w); if (d < bd) { bd = d; best = e; } }
  return best;
}

function stepWorker(s, w) {
  const P = s.players[w.team];
  if (w.job === W_BUILD) {
    const b = s.byId.get(w.build);
    if (!b || !b.alive || b.done) { w.job = W_IDLE; return; }
    if (moveTo(s, w, b.x, b.y, b.r + w.r + 150)) {
      const B = BUILDINGS[b.type];
      // Health rises with progress, from a tenth to full (damage taken meanwhile stays).
      b.prog++;
      b.hp = imin(b.maxHp, b.hp + div(b.maxHp * 9 * b.prog, 10 * B.buildTicks) - div(b.maxHp * 9 * (b.prog - 1), 10 * B.buildTicks));
      if (b.prog >= B.buildTicks) { b.done = true; w.job = W_IDLE; ev(s, { k: 'built', id: b.id, team: b.team }); }
    }
    return;
  }
  if (w.job !== W_GATHER) { assignWorker(s, w); if (w.job !== W_GATHER) { const h = nearestHall(s, w); if (h) moveTo(s, w, h.x, h.y, h.r + tiles(1.5)); return; } }
  const node = s.byId.get(w.node);
  if (w.leg === 2 || (w.carry && w.leg !== 1)) {
    const h = nearestHall(s, w);
    if (!h) { w.job = W_IDLE; return; }
    if (moveTo(s, w, h.x, h.y, h.r + w.r + 150)) {
      if (w.carryGas) P.aether += w.carry; else P.ore += w.carry;
      P.mined += w.carry;
      w.carry = 0; w.leg = 0;
      if (!node || !node.alive) w.job = W_IDLE;
    }
    return;
  }
  if (!node || !node.alive) { w.job = W_IDLE; return; }
  if (w.leg === 0) {
    if (moveTo(s, w, node.x, node.y, node.r + w.r + 150)) { w.leg = 1; w.mineLeft = w.st.haste ? div(ECON.mineTime * 2, 3) : ECON.mineTime; }
    return;
  }
  // Mining.
  if (--w.mineLeft > 0) return;
  const gasNode = node.type === 'gas';
  let amt = gasNode ? ECON.carryAether : ECON.carryOre;
  if (P.ctrl < 0) amt = div(amt * DIFFICULTY[s.diff].mine + 50, 100);
  amt = imin(amt, node.hp);
  node.hp -= amt;
  w.carry = amt; w.carryGas = gasNode; w.leg = 2;
  if (node.hp <= 0) { node.alive = false; ev(s, { k: 'depleted', id: node.id }); }
}

// --- buildings ---------------------------------------------------------------------------------------------------

function stepBuilding(s, b) {
  if (!b.done) return;
  if (b.atk && b.cdLeft > 0) b.cdLeft--;
  if (b.atk && b.cdLeft === 0) {
    const e = nearestInRange(s, b);
    if (e && e.kind === K_UNIT) attack(s, b, e);
  }
  if (!b.queue.length) return;
  const U = UNITS[b.queue[0]];
  if (b.prodLeft === 0) b.prodLeft = U.trainTicks;
  if (b.prodLeft > 1) { b.prodLeft--; return; }
  if (s.ents.reduce((n, e) => n + (e.alive && e.kind === K_UNIT && e.team === b.team ? 1 : 0), 0) >= ECON.supply) return; // waits for room
  const type = b.queue.shift();
  b.prodLeft = 0;
  const c = { x: W * T / 2, y: H * T / 2 }, dx = c.x - b.x, dy = c.y - b.y, d = isqrt(dx * dx + dy * dy) || 1, k = b.r + 500;
  const [x, y] = spotNear(s, b.x + div(dx * k, d), b.y + div(dy * k, d), b.id);
  spawn(s, b.team, type, x, y);
}

// --- army ----------------------------------------------------------------------------------------------------

function stepUnit(s, a) {
  if (a.cdLeft > 0) a.cdLeft--;
  if (a.st.stun) return;
  if (isWorker(a)) { stepWorker(s, a); return; }
  if (a.heal && a.cdLeft === 0 && heal(s, a)) return;
  let t = a.target ? s.byId.get(a.target) : null;
  if (t && (!canTarget(a, t) || !(within(a, t, a.sight + tiles(2) + t.r) || (a.order === O.DEFEND && t.kind === K_UNIT && nearOwnBuilding(s, a.team, t))))) t = null;
  if (t && a.order === O.HOLD && !within({ x: a.hx, y: a.hy }, t, a.sight + t.r)) t = null;
  if (t && !inRange(a, t)) { const n = nearestInRange(s, a); if (n) t = n; }
  if (!t) t = pickTarget(s, a);
  if (t && a.order === O.HOLD && !within({ x: a.hx, y: a.hy }, t, a.sight + t.r)) t = null;
  a.target = t ? t.id : 0;
  if (t) {
    if (inRange(a, t)) { if (a.cdLeft === 0) attack(s, a, t); }
    else moveTo(s, a, t.x, t.y, a.range + t.r - 50);
    return;
  }
  switch (a.order) {
    case O.DEFEND: { const p = defensePoint(s, a.team); moveTo(s, a, p.x, p.y, tiles(1.5)); break; }
    case O.HOLD: moveTo(s, a, a.hx, a.hy, 200); break;
    case O.ATTACK: {
      if (a.ox || a.oy) {
        if (moveTo(s, a, a.ox, a.oy, tiles(1.5))) { a.ox = 0; a.oy = 0; }
        break;
      }
      let best = null, bd = Infinity;
      for (const e of s.ents) if (e.alive && e.kind === K_BLDG && e.team !== a.team) { const d = dist2(a, e); if (d < bd) { bd = d; best = e; } }
      if (best) moveTo(s, a, best.x, best.y, a.range + best.r - 50);
      break;
    }
  }
}

function separate(s) {
  const K = s.ents;
  for (let i = 0; i < K.length; i++) {
    const a = K[i];
    if (!a.alive) continue;
    const am = a.kind === K_UNIT;
    for (let j = i + 1; j < K.length; j++) {
      const b = K[j];
      if (!b.alive) continue;
      const bm = b.kind === K_UNIT;
      if (!am && !bm) continue;
      if ((am && a.flying) || (bm && b.flying)) { if (!(am && bm && a.flying && b.flying)) continue; }
      // Workers slip past each other (and past minerals, as they mine).
      if (am && bm && isWorker(a) && isWorker(b)) continue;
      if ((!am && a.kind === K_RES && isWorker(b)) || (!bm && b.kind === K_RES && isWorker(a))) continue;
      const R = a.r + b.r, dx = b.x - a.x, dy = b.y - a.y;
      if (dx >= R || dx <= -R || dy >= R || dy <= -R) continue;
      const d2 = dx * dx + dy * dy;
      if (d2 >= R * R) continue;
      const d = isqrt(d2), over = R - d;
      let ux, uy;
      if (d === 0) { ux = (a.id & 1) ? 1000 : -1000; uy = (b.id & 1) ? 300 : -300; }
      else { ux = div(dx * 1000, d); uy = div(dy * 1000, d); }
      const wa = !am ? 0 : !bm ? 1000 : 400;
      const wb = !bm ? 0 : !am ? 1000 : 400;
      nudge(a, -div(ux * over * wa, 1000000), -div(uy * over * wa, 1000000));
      nudge(b, div(ux * over * wb, 1000000), div(uy * over * wb, 1000000));
    }
  }
}
function nudge(e, dx, dy) {
  if (e.kind !== K_UNIT || (!dx && !dy)) return;
  const nx = imax(0, imin(W * T - 1, e.x + dx)), ny = imax(0, imin(H * T - 1, e.y + dy));
  if (e.flying || groundOk(nx, ny)) { e.x = nx; e.y = ny; }
  else if (groundOk(nx, e.y)) e.x = nx;
  else if (groundOk(e.x, ny)) e.y = ny;
}

function stepStatus(s, e) {
  const st = e.st;
  for (const k in st) if (st[k] > 0) st[k]--;
  if (!st.shield) e.shieldAmt = 0;
  if (st.burn && st.burn % S === 0) damage(s, e, 6, null, true);
  if (e.tags.includes('stealth') && !e.hidden && s.bt - e.lastAtk >= sec(4)) e.hidden = true;
}

/** The value left on the field (unit and building costs, buildings by health): decides a match that runs out of rounds. */
export function score(s, team) {
  let v = 0;
  for (const e of s.ents) {
    if (!e.alive || e.team !== team) continue;
    if (e.kind === K_UNIT) v += UNITS[e.type].ore + UNITS[e.type].aether;
    else if (e.kind === K_BLDG) v += div((BUILDINGS[e.type].ore + BUILDINGS[e.type].aether) * e.hp, e.maxHp);
  }
  return v + div(s.players[team].ore + s.players[team].aether, 2);
}

function stepBattle(s) {
  s.bt++;
  const K = s.ents;
  for (const e of K) if (e.alive && e.kind === K_UNIT) stepStatus(s, e);
  for (let i = 0; i < K.length; i++) {
    const e = K[i];
    if (!e.alive) continue;
    if (e.kind === K_UNIT) stepUnit(s, e);
    else if (e.kind === K_BLDG) stepBuilding(s, e);
  }
  separate(s);
  const alive = [0, 1].map((t) => s.ents.some((e) => e.alive && e.kind === K_BLDG && e.team === t));
  if (!alive[0] || !alive[1]) return end(s, alive[0] ? 0 : alive[1] ? 1 : -1, 'razed');
  if (s.tick % 20 === 0) {
    s.ents = K.filter((e) => e.alive);
    for (const e of K) if (!e.alive) s.byId.delete(e.id);
  }
}

function end(s, winner, why) {
  s.over = true; s.phase = P_OVER; s.winner = winner;
  ev(s, { k: 'over', winner, why });
}

export function step(s, cmds) {
  s.events = [];
  for (const e of s.ents) { e.px = e.x; e.py = e.y; }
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
        const a = score(s, 0), b = score(s, 1);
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
  for (const e of s.ents) { if (!e.alive) continue; mix(e.id); mix(e.x); mix(e.y); mix(e.hp); mix(e.target); mix(e.queue.length); mix(e.carry); }
  for (const P of s.players) { mix(P.ore); mix(P.aether); mix(P.ap); for (const c of P.hand) mix(c); mix(P.deck.length); mix(P.discard.length); mix(P.ctrl); }
  return h >>> 0;
}

export const musterSim = { init, step, hash, ticksPerTurn: TICKS_PER_TURN };
export { BATTLE, PLAN, MAX_ROUNDS };
