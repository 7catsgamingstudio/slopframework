// Muster logic layer (deterministic, lockstep). It plays the war at the
// level of zones and squads; the display layer (display.js) turns that into
// individual soldiers walking and fighting. Integer math only, a seeded RNG
// in the state; every client runs this on the same command stream and the
// server never does. The CPU commander thinks inside it (ai.js).
//
// The round: a planning phase (the field is frozen; each commander commits an
// ordered list of card plays and a draft pick), then a BATTLE in which
// everything runs on its own:
//
//  * Economy. Each zone with your finished town hall mines: workers on
//    minerals (2 per node) and, once you have 8 workers, on the geyser (up to
//    3, a third of the zone's workers). Workers beyond that walk to one of
//    your town halls with room. Workers are counts per zone, not squads,
//    except while they walk somewhere (to build, to scout, to move).
//  * Production. Buildings train their queue one squad at a time; a finished
//    squad walks to your rally zone (or joins the attack, if your army is
//    attacking).
//  * Movement. A squad is in exactly one zone. Marching along a road takes
//    cost × BATTLE / move ticks and it arrives all at once. Squads follow
//    their order (see ORDERS in defs.js); attacking squads stop to fight in
//    any zone that holds something of the enemy's they can hit.
//  * Combat, every COMBAT_EVERY ticks, in each zone that holds both sides, all
//    at once (a Lanchester exchange):
//      - every ranged unit fires (aimed fire: losses grow with the enemy's
//        numbers — the square law);
//      - melee units fight only up to the frontage, 1.5 × the enemy bodies
//        they can reach (one-on-one fighting — the linear law);
//      - a squad's hits are spread over the enemy squads it can hit in
//        proportion to their sizes; with none, over workers; then buildings
//        (siege engines go for buildings first, raiders for workers);
//      - each hit does max(attack − armour, attack / 5) × bonuses; splash
//        hits more units of a big squad; healers heal the wounded instead;
//      - a squad is a pool of health: its size is health ÷ unit health,
//        rounded up.
//    Melee ground units cannot hit fliers. Stealthed and watching units can
//    only be hit, or seen, where the enemy has a detector (a tower, a town
//    hall or a caster).
//  * Fog of war. You see a zone while you have anything in it (or a tower
//    next to it). What you saw last stays in your intel with its time; cards
//    that pick a target (Attack, raids) go by what you know.
//
// Win by destroying every enemy building; after MAX_ROUNDS the side with
// more value left wins.
import {
  BATTLE, PLAN, MAX_ROUNDS, COMBAT_EVERY, ECON, UNITS, BUILDINGS, ORDERS, DIFFICULTY, TICKS_PER_TURN, RACES, S,
  ZONE_COUNT, ZDIST, ZNEXT, NEIGHBOURS, zoneSlots, buildMap, canHitAir, isRanged,
} from './defs.js';
import { CARDS, STARTERS, draftPool } from './cards.js';
import { decodeCmd, NO_PICK } from './cmd.js';
import { aiPlan } from './ai.js';

export const P_PLAN = 0, P_BATTLE = 1, P_OVER = 2;
const O = ORDERS;

const div = (a, b) => Math.trunc(a / b);
const imin = (a, b) => (a < b ? a : b);
const imax = (a, b) => (a > b ? a : b);
const sec = (x) => Math.round(x * S);

export function rand(s) {
  let t = (s.rng = (s.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const randInt = (s, n) => Math.floor(rand(s) * n);
const ev = (s, o) => s.events.push(o);

export const mainOf = (team) => (team === 0 ? 0 : ZONE_COUNT - 1);
export const isWorkerType = (type) => UNITS[type].tags.includes('worker');
/** Army squads: not workers, not scouts or watchers. */
export const isArmySq = (q) => !isWorkerType(q.type) && q.order !== O.SCOUT && q.order !== O.WATCH;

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
    zones: [], bldgs: [], squads: [], players: [], vis: [[], []], intel: [[], []], fights: [], events: [], plays: [],
  };
  for (const b of map.bases) {
    s.zones.push({
      id: b.idx, ore: b.ore.length * ECON.nodeOre, gas: b.gas.length * ECON.geyserAether, nodes: b.ore.length, geysers: b.gas.length,
      workers: [0, 0], acc: [0, 0], gacc: [0, 0], wdmg: [0, 0],
    });
    s.fights.push(0);
  }
  for (let t = 0; t < 2; t++) {
    let race = p.races ? p.races[t] : -1;
    if (!(race >= 0 && race < 3)) race = randInt(s, 3);
    const deck = STARTERS[race].slice();
    shuffle(s, deck);
    s.players.push({
      team: t, race, ctrl: t < humans ? t : -1, left: false,
      ore: ECON.startOre, aether: ECON.startAether, ap: 0, echo: false, draftMore: 0, reveal: false,
      hand: [], deck, discard: [], draft: [], commit: null, committed: false,
      stance: { o: O.DEFEND, dest: mainOf(t) }, ups: [], kills: 0, lost: 0, played: 0, mined: 0,
    });
  }
  for (let t = 0; t < 2; t++) {
    addBuilding(s, t, RACES[s.players[t].race].hall, mainOf(t), true);
    s.zones[mainOf(t)].workers[t] = ECON.startWorkers;
    for (let z = 0; z < ZONE_COUNT; z++) { s.intel[t].push(null); s.vis[t].push(false); }
    // Both sides know where the other starts.
    s.intel[t][mainOf(1 - t)] = { at: 0, round: 0, squads: [], bldgs: [{ type: RACES[s.players[1 - t].race].hall, slot: -1, done: true, pct: 100 }], workers: 0 };
  }
  updateVision(s);
  beginPlan(s);
  return s;
}

function shuffle(s, a) {
  for (let i = a.length - 1; i > 0; i--) { const j = randInt(s, i + 1); const t = a[i]; a[i] = a[j]; a[j] = t; }
}

function addBuilding(s, team, type, zone, done) {
  const B = BUILDINGS[type];
  let slot = -1;
  if (!B.hall) {
    const used = new Set(s.bldgs.filter((b) => b.alive && b.zone === zone && b.slot >= 0).map((b) => b.slot));
    for (slot = 0; used.has(slot); slot++);
  }
  const b = {
    id: s.nextId++, team, type, zone, slot, hp: done ? B.hp : imax(1, div(B.hp, 10)), maxHp: B.hp, done, started: done,
    prog: done ? B.buildTicks : 0, queue: [], prodLeft: 0, alive: true, hitAt: -99,
  };
  s.bldgs.push(b);
  return b;
}

/** A new squad; stats include the side's research. */
export function newSquad(s, team, type, n, zone, order = O.DEFEND, dest = zone) {
  const U = UNITS[type], P = s.players[team];
  const q = {
    id: s.nextId++, team, type, n, zone, order, dest, route: [], next: -1, prog: 0, leg: 0,
    unitHp: U.hp, atk: U.atk, armor: U.armor, hp: 0, alive: true, job: 0,
    st: { haste: 0, rage: 0, shield: 0, stun: 0, burn: 0, slow: 0, veil: 0 }, shieldAmt: 0, fought: -99, hitAt: -99,
  };
  for (const up of P.ups) applyUpgrade(q, up, false);
  q.hp = q.unitHp * n;
  s.squads.push(q);
  return q;
}

function applyUpgrade(q, up, live) {
  const tags = UNITS[q.type].tags;
  if (up.tag ? !tags.includes(up.tag) : tags.includes('worker')) return;
  q.atk += up.atk || 0; q.armor += up.armor || 0;
  if (up.hp) { q.unitHp += up.hp; if (live) q.hp += up.hp * q.n; }
}

// --- queries ---------------------------------------------------------------------------------------------

export const buildingsOf = (s, team) => s.bldgs.filter((b) => b.alive && b.team === team && b.started);
export const hallsOf = (s, team) => s.bldgs.filter((b) => b.alive && b.team === team && b.done && BUILDINGS[b.type].hall);
export const hasBuilding = (s, team, type) => s.bldgs.some((b) => b.alive && b.team === team && b.type === type && b.done);
export const squadsOf = (s, team) => s.squads.filter((q) => q.alive && q.team === team);
export const tagCount = (s, team, tag) => s.squads.reduce((n, q) => n + (q.alive && q.team === team && isArmySq(q) && UNITS[q.type].tags.includes(tag) ? q.n : 0), 0);
export const armyCount = (s, team) => s.squads.reduce((n, q) => n + (q.alive && q.team === team && isArmySq(q) ? q.n : 0), 0);
/** Workers: mining in zones plus walking. */
export const workerCount = (s, team) => s.zones.reduce((n, z) => n + z.workers[team], 0)
  + s.squads.reduce((n, q) => n + (q.alive && q.team === team && isWorkerType(q.type) ? q.n : 0), 0);
/** Units on the field, workers included. */
export function fieldedOf(s, team) {
  let n = s.zones.reduce((a, z) => a + z.workers[team], 0);
  for (const q of s.squads) if (q.alive && q.team === team) n += q.n;
  return n;
}
/** Units on the field plus units queued. */
export function supplyOf(s, team) {
  let n = fieldedOf(s, team);
  for (const b of s.bldgs) if (b.alive && b.team === team) for (const it of b.queue) n += it.n;
  return n;
}
/** The side whose town hall stands (or rises) in a zone, else -1. */
export function zoneOwner(s, z) {
  for (const b of s.bldgs) if (b.alive && b.zone === z && b.started && BUILDINGS[b.type].hall) return b.team;
  return -1;
}
export const hallZones = (s, team) => hallsOf(s, team).map((b) => b.zone);
/** Where your army gathers to defend: your town-hall zone nearest the enemy main (else any zone you hold). */
export function rallyZone(s, team) {
  const foe = mainOf(1 - team);
  let best = -1, bd = 1e9;
  const cands = hallZones(s, team);
  if (!cands.length) for (const b of buildingsOf(s, team)) cands.push(b.zone);
  for (const z of cands) if (ZDIST[z][foe] < bd || (ZDIST[z][foe] === bd && z < best)) { bd = ZDIST[z][foe]; best = z; }
  return best >= 0 ? best : mainOf(team);
}
/** Building slots left in a zone. */
export const freeSlots = (s, z) => zoneSlots(z) - s.bldgs.filter((b) => b.alive && b.zone === z && b.slot >= 0).length;
/** Where a new building of yours goes: your main if it has room and is yours, then your other town-hall zones nearest it. */
export function buildZone(s, team, taken = []) {
  const main = mainOf(team);
  const zs = hallZones(s, team);
  if (!zs.includes(main) && buildingsOf(s, team).some((b) => b.zone === main)) zs.push(main);
  zs.sort((a, b) => ZDIST[main][a] - ZDIST[main][b] || a - b);
  for (const z of zs) if (freeSlots(s, z) - taken.filter((t) => t === z).length > 0) return z;
  return -1;
}
/** The free base nearest your main (no town hall of anyone, standing or on its way), or -1. */
export function expandZone(s, team, taken = []) {
  const main = mainOf(team);
  let best = -1, bd = 1e9;
  for (let z = 0; z < ZONE_COUNT; z++) {
    if (taken.includes(z)) continue;
    if (s.bldgs.some((b) => b.alive && b.zone === z && BUILDINGS[b.type].hall)) continue;
    if (ZDIST[main][z] < bd) { bd = ZDIST[main][z]; best = z; }
  }
  return best;
}
/** The zone with the most of your workers (to take a builder or a scout from), or -1. */
function workerZone(s, team, used = {}) {
  let best = -1, bn = 0;
  for (const z of s.zones) { const n = z.workers[team] - (used[z.id] || 0); if (n > bn) { bn = n; best = z.id; } }
  return best;
}
/** What a side knows of a zone: the true state where it sees, else its last intel (or null). */
export function knownZone(s, team, z) { return s.vis[team][z] ? snapshot(s, team, z) : s.intel[team][z]; }
/** Zones you know (by intel) to hold enemy buildings, nearest your rally zone first. */
export function knownEnemyZones(s, team) {
  const from = rallyZone(s, team), out = [];
  for (let z = 0; z < ZONE_COUNT; z++) { const k = knownZone(s, team, z); if (k && k.bldgs.length) out.push(z); }
  return out.sort((a, b) => ZDIST[from][a] - ZDIST[from][b] || a - b);
}
/** The enemy zone you know has workers, the fewest known defenders first (then nearest); -1 if none. */
export function raidTarget(s, team) {
  const from = rallyZone(s, team);
  let best = -1, bk = 1e9;
  for (let z = 0; z < ZONE_COUNT; z++) {
    const k = knownZone(s, team, z);
    if (!k || !k.workers) continue;
    const key = k.squads.reduce((a, q) => a + q.n, 0) * 100 + ZDIST[from][z];
    if (key < bk) { bk = key; best = z; }
  }
  return best;
}
/** The zone where your squads with `tag` face the most enemy units you can hit (-1 if none). */
export function fightZone(s, team, tag) {
  let best = -1, bn = 0;
  for (let z = 0; z < ZONE_COUNT; z++) {
    if (!s.squads.some((q) => q.alive && q.team === team && q.zone === z && isArmySq(q) && (!tag || UNITS[q.type].tags.includes(tag)))) continue;
    let n = 0;
    for (const q of s.squads) if (q.alive && q.team !== team && q.zone === z && hittable(s, team, q)) n += q.n;
    if (n > bn) { bn = n; best = z; }
  }
  return best;
}
/** Zones for watchers: not yours, not known to hold enemy buildings, not watched yet; nearest the enemy main first. */
export function watchZones(s, team, n) {
  const foe = mainOf(1 - team), own = mainOf(team), out = [];
  for (let z = 0; z < ZONE_COUNT; z++) {
    if (z === foe || buildingsOf(s, team).some((b) => b.zone === z)) continue;
    const k = knownZone(s, team, z);
    if (k && k.bldgs.length) continue;
    if (s.squads.some((q) => q.alive && q.team === team && q.order === O.WATCH && q.dest === z)) continue;
    out.push(z);
  }
  out.sort((a, b) => ZDIST[foe][a] - ZDIST[foe][b] || ZDIST[own][a] - ZDIST[own][b] || a - b);
  return out.slice(0, n);
}

/** Does `team` have a detector in zone z? */
export function detects(s, team, z) {
  for (const b of s.bldgs) if (b.alive && b.team === team && b.zone === z && b.done && BUILDINGS[b.type].atk) return true;
  for (const q of s.squads) if (q.alive && q.team === team && q.zone === z && UNITS[q.type].tags.includes('caster') && isArmySq(q)) return true;
  return false;
}
export const stealthy = (q) => UNITS[q.type].tags.includes('stealth') || q.order === O.WATCH;
/** Can `team` hit (and see) squad q? */
export function hittable(s, team, q) {
  if (!q.alive || q.team === team || q.st.veil) return false;
  return !stealthy(q) || detects(s, team, q.zone);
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
    P.ap = ECON.actions; P.echo = false; P.commit = null; P.committed = false; P.reveal = false;
    draw(s, P, ECON.hand);
    const pool = draftPool(P.race), n = ECON.draftChoices + P.draftMore;
    P.draftMore = 0;
    P.draft = [];
    for (let k = 0; k < 40 && P.draft.length < n; k++) {
      const c = pool[randInt(s, pool.length)];
      if (!P.draft.includes(c)) P.draft.push(c);
    }
  }
  updateVision(s);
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
    // The whole hand goes to the discard pile: a fresh hand each round.
    P.discard.push(...P.hand);
    P.hand = [];
    const pick = P.commit ? P.commit.draft : NO_PICK;
    if (pick !== NO_PICK && pick < P.draft.length) { P.discard.push(P.draft[pick]); ev(s, { k: 'draft', team: P.team, card: P.draft[pick] }); }
    P.draft = [];
    P.commit = null;
  }
  s.phase = P_BATTLE;
  s.phaseEnd = s.tick + BATTLE;
  updateVision(s);
  ev(s, { k: 'battle', round: s.round });
}

/** The planning budget for a side, for cardError and planCheck. */
export function planCtx(s, team) {
  const P = s.players[team];
  return { team, ore: P.ore, aether: P.aether, ap: P.ap, echo: P.echo, workers: {}, slots: [], bases: [], gone: {}, units: 0 };
}

/** Ore and aether a card costs now (Echo doubles the next card). */
export function cardCost(card, ctx) {
  const k = ctx.echo && card.fx[0].op !== 'echo' ? 2 : 1;
  return { ore: card.ore * k, aether: card.aether * k };
}

const NAME_OF = (b) => BUILDINGS[b].name;
const unitsOf = (card) => card.fx.reduce((a, f) => a + (f.op === 'train' || f.op === 'workers' ? f.n : 0), 0);
/**
 * Why a card cannot be played now ('' if it can). ctx is the planning budget
 * (planCtx): ore, aether, actions, Echo, and what plays earlier in the same
 * plan use up (workers sent, building slots, bases, units detached, supply).
 */
export function cardError(s, team, card, ctx) {
  if (ctx.ap < card.ap) return 'No actions left';
  for (const r of card.req) {
    if (r.bldg) { if (!hasBuilding(s, team, r.bldg)) return `Needs a finished ${NAME_OF(r.bldg)}`; }
    else if (r.tag) { if (tagCount(s, team, r.tag) - (ctx.gone[r.tag] || 0) < r.n) return r.n > 1 ? `Needs ${r.n} ${r.tag} units` : `Needs a ${r.tag} unit`; }
    else if (r.units) { if (armyCount(s, team) < r.units) return 'Needs an army'; }
  }
  const cost = cardCost(card, ctx);
  if (ctx.ore < cost.ore) return `Needs ${cost.ore} ore`;
  if (ctx.aether < cost.aether) return `Needs ${cost.aether} aether`;
  const mul = ctx.echo && card.fx[0].op !== 'echo' ? 2 : 1;
  if (unitsOf(card) && supplyOf(s, team) + ctx.units + unitsOf(card) * mul > ECON.supply) return `Supply full (${ECON.supply})`;
  for (const f of card.fx) {
    switch (f.op) {
      case 'build':
        if (workerZone(s, team, ctx.workers) < 0) return 'No worker to send';
        if (buildZone(s, team, ctx.slots) < 0) return 'No room to build';
        break;
      case 'expand':
        if (workerZone(s, team, ctx.workers) < 0) return 'No worker to send';
        if (expandZone(s, team, ctx.bases) < 0) return 'No free base';
        break;
      case 'workers': if (!hallsOf(s, team).length) return 'Needs a town hall'; break;
      case 'raid': if (raidTarget(s, team) < 0) return 'No known enemy workers: scout first'; break;
      case 'scout':
        if (f.from === 'worker' ? workerZone(s, team, ctx.workers) < 0 : tagCount(s, team, f.from) - (ctx.gone[f.from] || 0) < 1) return 'No unit to send';
        break;
      case 'watch':
        if (!watchZones(s, team, 1).length) return 'Nowhere left to watch';
        if (f.from === 'worker' ? workerZone(s, team, ctx.workers) < 0 : tagCount(s, team, f.from) - (ctx.gone[f.from] || 0) < 1) return 'No unit to send';
        break;
      case 'strike': case 'hex': if (fightZone(s, team, f.tag) < 0) return 'No fight to join'; break;
    }
  }
  return '';
}

/** Spend a play's budget in ctx (after cardError said yes). */
function spend(s, card, ctx) {
  const cost = cardCost(card, ctx);
  ctx.ore -= cost.ore; ctx.aether -= cost.aether; ctx.ap -= card.ap;
  const isEcho = card.fx[0].op === 'echo';
  const times = ctx.echo && !isEcho ? 2 : 1;
  if (!isEcho) ctx.echo = false;
  const useWorker = () => { const z = workerZone(s, ctx.team, ctx.workers); if (z >= 0) ctx.workers[z] = (ctx.workers[z] || 0) + 1; };
  for (let k = 0; k < times; k++) {
    ctx.units += unitsOf(card);
    for (const f of card.fx) {
      if (f.op === 'actions') ctx.ap += f.n;
      else if (f.op === 'echo') ctx.echo = true;
      else if (f.op === 'build') { useWorker(); const z = buildZone(s, ctx.team, ctx.slots); if (z >= 0) ctx.slots.push(z); }
      else if (f.op === 'expand') { useWorker(); const z = expandZone(s, ctx.team, ctx.bases); if (z >= 0) ctx.bases.push(z); }
      else if (f.op === 'scout' || f.op === 'watch') {
        const n = f.op === 'watch' ? f.n : 1;
        for (let i = 0; i < n; i++) { if (f.from === 'worker') useWorker(); else ctx.gone[f.from] = (ctx.gone[f.from] || 0) + 1; }
      }
    }
  }
}

/**
 * Preview a list of plays against the current state: per play {ok, reason,
 * cost}, and the ore, aether and actions left. The sim resolves the same way,
 * except that the other side's plays (interleaved) may change things first,
 * so a card can still fizzle.
 */
export function planCheck(s, team, plays) {
  const P = s.players[team], ctx = planCtx(s, team), used = new Set(), out = [];
  for (const pl of plays) {
    const ci = P.hand[pl.hand];
    if (ci == null || used.has(pl.hand)) { out.push({ ok: false, reason: 'Not in hand', cost: null }); continue; }
    const card = CARDS[ci];
    const why = cardError(s, team, card, ctx);
    if (why) { out.push({ ok: false, reason: why, cost: null }); continue; }
    used.add(pl.hand);
    const cost = cardCost(card, ctx);
    spend(s, card, ctx);
    out.push({ ok: true, reason: '', cost });
  }
  return { results: out, ore: ctx.ore, aether: ctx.aether, ap: ctx.ap };
}

function resolvePlay(s, P, play, used) {
  const ci = P.hand[play.hand];
  if (ci == null || used.has(play.hand)) return;
  const card = CARDS[ci];
  const ctx = planCtx(s, P.team);
  const why = cardError(s, P.team, card, ctx);
  s.plays.push({ team: P.team, card: ci, ok: !why, reason: why });
  ev(s, { k: 'play', team: P.team, card: ci, ok: !why, reason: why });
  if (why) return; // fizzles: nothing spent
  used.add(play.hand);
  const cost = cardCost(card, ctx);
  P.ore -= cost.ore; P.aether -= cost.aether; P.ap -= card.ap;
  P.played++;
  const isEcho = card.fx[0].op === 'echo';
  const times = P.echo && !isEcho ? 2 : 1;
  if (!isEcho) P.echo = false;
  for (let k = 0; k < times; k++) for (const f of card.fx) applyEffect(s, P, f);
}

/** A walking worker squad, taken from the zone with the most workers. */
function sendWorker(s, team, order, dest) {
  const z = workerZone(s, team);
  if (z < 0) return null;
  s.zones[z].workers[team]--;
  const q = newSquad(s, team, RACES[s.players[team].race].worker, 1, z, order, dest);
  ev(s, { k: 'spawn', id: q.id });
  return q;
}
/** One unit with `tag` detached from your army (idle squads first, then the biggest, then lowest id). */
function detach(s, team, tag, order, dest) {
  let best = null;
  for (const q of s.squads) {
    if (!q.alive || q.team !== team || !isArmySq(q) || !UNITS[q.type].tags.includes(tag)) continue;
    const key = (q.next < 0 ? 1000 : 0) + q.n;
    if (!best || key > best.key) best = { q, key };
  }
  if (!best) return null;
  const src = best.q;
  if (src.n === 1) { src.order = order; src.dest = dest; src.route = []; return src; }
  const per = div(src.hp, src.n);
  src.n--; src.hp -= per;
  const q = newSquad(s, team, src.type, 1, src.zone, order, dest);
  q.hp = per;
  return q;
}
/** A tour of every zone from `from`: nearest unvisited next (ties lowest id). */
function sweepRoute(from) {
  const left = new Set([...Array(ZONE_COUNT).keys()].filter((z) => z !== from)), route = [];
  let at = from;
  while (left.size) {
    let best = -1;
    for (const z of left) if (best < 0 || ZDIST[at][z] < ZDIST[at][best]) best = z;
    route.push(best); left.delete(best); at = best;
  }
  return route;
}

function applyEffect(s, P, f) {
  const team = P.team;
  switch (f.op) {
    case 'build': case 'expand': {
      const z = f.op === 'build' ? buildZone(s, team) : expandZone(s, team);
      if (z < 0) break;
      const b = addBuilding(s, team, f.op === 'build' ? f.bldg : RACES[P.race].hall, z, false);
      const w = sendWorker(s, team, O.RETREAT, z);
      if (!w) { b.alive = false; break; }
      w.job = b.id;
      ev(s, { k: 'site', id: b.id, team });
      break;
    }
    case 'train': {
      let best = null;
      for (const b of s.bldgs) if (b.alive && b.team === team && b.type === UNITS[f.unit].at && b.done && (!best || queueTicks(b) < queueTicks(best))) best = b;
      if (best) best.queue.push({ unit: f.unit, n: f.n });
      break;
    }
    case 'workers': {
      const list = hallsOf(s, team);
      for (let i = 0; i < f.n && list.length; i++) {
        let best = list[0];
        for (const b of list) if (queueTicks(b) < queueTicks(best)) best = b;
        best.queue.push({ unit: RACES[P.race].worker, n: 1 });
      }
      break;
    }
    case 'attack': {
      const known = knownEnemyZones(s, team);
      const dest = known.length ? known[0] : mainOf(1 - team);
      for (const q of s.squads) if (q.alive && q.team === team && isArmySq(q)) { q.order = O.ATTACK; q.dest = dest; }
      P.stance = { o: O.ATTACK, dest };
      ev(s, { k: 'order', team, o: O.ATTACK, dest });
      break;
    }
    case 'fallback': {
      const dest = rallyZone(s, team);
      for (const q of s.squads) {
        if (!q.alive || q.team !== team || !isArmySq(q)) continue;
        q.order = O.RETREAT; q.dest = dest;
        q.hp = imin(q.unitHp * q.n, q.hp + div(q.unitHp * q.n * f.pct, 100));
      }
      P.stance = { o: O.DEFEND, dest };
      ev(s, { k: 'order', team, o: O.RETREAT, dest });
      break;
    }
    case 'raid': {
      const dest = raidTarget(s, team);
      if (dest < 0) break;
      for (const q of s.squads) if (q.alive && q.team === team && isArmySq(q) && UNITS[q.type].tags.includes(f.tag)) { q.order = O.RAID; q.dest = dest; }
      break;
    }
    case 'scout': {
      const start = f.from === 'worker' ? workerZone(s, team) : -1;
      const q = f.from === 'worker' ? sendWorker(s, team, O.SCOUT, mainOf(1 - team)) : detach(s, team, f.from, O.SCOUT, mainOf(1 - team));
      if (!q) break;
      const home = start >= 0 ? start : rallyZone(s, team);
      q.route = f.route === 'sweep' ? [...sweepRoute(q.zone), home] : [mainOf(1 - team), home];
      q.dest = q.route[0];
      ev(s, { k: 'scout', id: q.id, team });
      break;
    }
    case 'watch': {
      for (const z of watchZones(s, team, f.n)) {
        const q = f.from === 'worker' ? sendWorker(s, team, O.WATCH, z) : detach(s, team, f.from, O.WATCH, z);
        if (!q) break;
        ev(s, { k: 'scout', id: q.id, team });
      }
      break;
    }
    case 'reveal': P.reveal = true; break;
    case 'status':
      for (const q of s.squads) {
        if (!q.alive || q.team !== team || (f.tag !== 'worker' && !isArmySq(q)) || (f.tag && !UNITS[q.type].tags.includes(f.tag))) continue;
        q.st[f.s] = imax(q.st[f.s], sec(f.dur));
        if (f.s === 'shield') q.shieldAmt = imax(q.shieldAmt, f.amt * q.n);
      }
      ev(s, { k: 'fx', fx: f.s, team, zone: -1 });
      break;
    case 'strike': case 'hex': {
      const z = fightZone(s, team, f.tag);
      if (z < 0) break;
      for (const q of s.squads) {
        if (q.zone !== z || !hittable(s, team, q)) continue;
        if (f.op === 'strike') hurt(s, q, f.dmg * 1000 * q.n, team);
        else q.st[f.s] = imax(q.st[f.s], sec(f.dur));
      }
      if (f.bldg) for (const b of s.bldgs) if (b.alive && b.started && b.team !== team && b.zone === z) hurtBuilding(s, b, f.bldg * 1000, team);
      ev(s, { k: 'fx', fx: f.op === 'strike' ? 'strike' : f.s, team, zone: z });
      break;
    }
    case 'heal':
      for (const q of s.squads) {
        if (!q.alive || q.team !== team || !isArmySq(q) || (f.tag && !UNITS[q.type].tags.includes(f.tag))) continue;
        q.hp = imin(q.unitHp * q.n, q.hp + div(q.unitHp * q.n * f.pct, 100));
      }
      ev(s, { k: 'fx', fx: 'heal', team, zone: -1 });
      break;
    case 'draw': draw(s, P, f.n); break;
    case 'actions': P.ap += f.n; break;
    case 'research': {
      const up = { tag: f.tag || '', atk: f.atk || 0, armor: f.armor || 0, hp: f.hp || 0 };
      P.ups.push(up);
      for (const q of s.squads) if (q.alive && q.team === team) applyUpgrade(q, up, true);
      break;
    }
    case 'echo': P.echo = true; break;
    case 'draftMore': P.draftMore += f.n; break;
  }
  s.squads = s.squads.filter((q) => q.alive);
  s.bldgs = s.bldgs.filter((b) => b.alive);
}
export const queueTicks = (b) => b.queue.reduce((a, it) => a + UNITS[it.unit].trainTicks * it.n, 0) - (b.prodLeft && b.queue.length ? UNITS[b.queue[0].unit].trainTicks * b.queue[0].n - b.prodLeft : 0);

// --- commands ----------------------------------------------------------------------------------------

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

// --- battle: economy and production ---------------------------------------------------------------------

/** How a zone's workers of `team` split: {ore, gas, idle}. */
export function workerSplit(s, team, zone) {
  const z = s.zones[zone], W = z.workers[team];
  if (!s.bldgs.some((b) => b.alive && b.team === team && b.zone === zone && b.done && BUILDINGS[b.type].hall)) return { ore: 0, gas: 0, idle: W };
  const total = workerCount(s, team);
  const gas = total >= ECON.geyserAfter && z.gas > 0 ? imin(ECON.perGeyser * z.geysers, div(W, 3)) : 0;
  const nodes = imin(z.nodes, Math.ceil(z.ore / ECON.nodeOre));
  const ore = imin(W - gas, ECON.perNode * nodes);
  return { ore, gas, idle: W - gas - ore };
}

function stepEconomy(s) {
  if (s.bt % S === 0) for (const b of s.bldgs) if (b.alive && b.done && BUILDINGS[b.type].hall) { s.players[b.team].ore += ECON.hallIncome; s.players[b.team].mined += ECON.hallIncome; }
  for (const z of s.zones) {
    for (let t = 0; t < 2; t++) {
      if (!z.workers[t]) continue;
      const sp = workerSplit(s, t, z.id), P = s.players[t];
      const k = P.ctrl < 0 ? DIFFICULTY[s.diff].mine : 100;
      z.acc[t] += div(sp.ore * ECON.oreRate * k, 100);
      z.gacc[t] += div(sp.gas * ECON.aetherRate * k, 100);
      const ore = imin(div(z.acc[t], 1000), z.ore), gas = imin(div(z.gacc[t], 1000), z.gas);
      z.acc[t] -= ore * 1000; z.gacc[t] -= gas * 1000;
      z.ore -= ore; z.gas -= gas;
      P.ore += ore; P.aether += gas; P.mined += ore + gas;
    }
  }
}

/** Idle workers walk to your town hall with the most room (every combat step). */
function balanceWorkers(s) {
  for (let t = 0; t < 2; t++) {
    const halls = hallZones(s, t);
    if (!halls.length) continue;
    for (const z of s.zones) {
      const idle = workerSplit(s, t, z.id).idle;
      if (idle <= 0) continue;
      let best = -1, room = 0;
      for (const h of halls) {
        if (h === z.id) continue;
        const zz = s.zones[h];
        const cap = ECON.perNode * imin(zz.nodes, Math.ceil(zz.ore / ECON.nodeOre)) + (zz.gas > 0 ? ECON.perGeyser * zz.geysers : 0);
        const want = cap - zz.workers[t] - incoming(s, t, h);
        if (want > room) { room = want; best = h; }
      }
      if (best < 0) continue;
      const n = imin(idle, room);
      z.workers[t] -= n;
      const q = newSquad(s, t, RACES[s.players[t].race].worker, n, z.id, O.RETREAT, best);
      ev(s, { k: 'spawn', id: q.id });
    }
  }
}
const incoming = (s, t, z) => s.squads.reduce((a, q) => a + (q.alive && q.team === t && isWorkerType(q.type) && q.order === O.RETREAT && q.dest === z && !q.job ? q.n : 0), 0);

function stepBuildings(s) {
  for (const b of s.bldgs) {
    if (!b.alive || !b.done || !b.queue.length) continue;
    const it = b.queue[0], U = UNITS[it.unit];
    if (b.prodLeft === 0) b.prodLeft = U.trainTicks * it.n;
    if (b.prodLeft > 1) { b.prodLeft--; continue; }
    if (fieldedOf(s, b.team) + it.n > ECON.supply) continue; // waits for room
    b.queue.shift();
    b.prodLeft = 0;
    if (isWorkerType(it.unit)) { s.zones[b.zone].workers[b.team] += it.n; ev(s, { k: 'worker', team: b.team, zone: b.zone, bldg: b.id }); continue; }
    const st = s.players[b.team].stance;
    const q = st.o === O.ATTACK ? newSquad(s, b.team, it.unit, it.n, b.zone, O.ATTACK, st.dest) : newSquad(s, b.team, it.unit, it.n, b.zone, O.RETREAT, rallyZone(s, b.team));
    ev(s, { k: 'spawn', id: q.id, bldg: b.id });
  }
}

// --- battle: orders and movement --------------------------------------------------------------------------

/** Is there anything of the enemy's in squad q's zone that it could fight? */
function enemyHere(s, q) {
  const z = q.zone;
  for (const o of s.squads) if (o.alive && o.zone === z && hittable(s, q.team, o) && canHit(q.type, o)) return true;
  if (s.zones[z].workers[1 - q.team] > 0) return true;
  for (const b of s.bldgs) if (b.alive && b.started && b.team !== q.team && b.zone === z) return true;
  return false;
}
const canHit = (type, target) => !UNITS[target.type].tags.includes('flying') || canHitAir(UNITS[type]);

/** Choose what a squad that is not marching does next. */
function think(s, q) {
  if (q.st.stun) return;
  const go = (dest) => { if (dest !== q.zone) startLeg(s, q, ZNEXT[q.zone][dest]); };
  switch (q.order) {
    case O.DEFEND: return;
    case O.RETREAT:
      if (q.zone !== q.dest) return go(q.dest);
      return arrive(s, q);
    case O.WATCH:
      if (q.zone !== q.dest) go(q.dest);
      return;
    case O.SCOUT:
      while (q.route.length && q.route[0] === q.zone) q.route.shift();
      if (!q.route.length) { q.order = O.RETREAT; q.dest = q.zone; return arrive(s, q); }
      q.dest = q.route[0];
      return go(q.route[0]);
    case O.RAID:
      if (s.zones[q.zone].workers[1 - q.team] > 0) return;
      if (q.zone !== q.dest) return go(q.dest);
      q.order = O.RETREAT; q.dest = rallyZone(s, q.team);
      return;
    case O.ATTACK: {
      if (enemyHere(s, q)) return;
      if (q.zone !== q.dest) return go(q.dest);
      // Target clear: on to the next zone known to hold enemy buildings.
      const next = knownEnemyZones(s, q.team).filter((z) => z !== q.zone);
      if (next.length) { q.dest = next[0]; if (s.players[q.team].stance.o === O.ATTACK) s.players[q.team].stance.dest = next[0]; go(q.dest); }
      return;
    }
  }
}

/** A squad at the end of its walk: builders build, workers join the mining, the rest defend. */
function arrive(s, q) {
  if (isWorkerType(q.type) && q.order !== O.WATCH && q.order !== O.SCOUT) {
    if (q.job) {
      const b = s.bldgs.find((x) => x.id === q.job);
      if (b && b.alive && !b.done) {
        if (BUILDINGS[b.type].hall && zoneOwner(s, q.zone) >= 0 && zoneOwner(s, q.zone) !== q.team) { b.alive = false; q.job = 0; }
        else { if (!b.started) { b.started = true; ev(s, { k: 'started', id: b.id, team: b.team }); } return; }
      } else q.job = 0;
    }
    const halls = hallZones(s, q.team);
    if (halls.includes(q.zone) || !halls.length) {
      s.zones[q.zone].workers[q.team] += q.n;
      q.alive = false; q.n = 0;
      ev(s, { k: 'home', id: q.id, zone: q.zone, team: q.team });
      return;
    }
    q.order = O.RETREAT; q.dest = rallyZone(s, q.team);
    if (q.dest !== q.zone) startLeg(s, q, ZNEXT[q.zone][q.dest]);
    return;
  }
  q.order = O.DEFEND; q.dest = q.zone;
}

function stepConstruction(s) {
  for (const q of s.squads) {
    if (!q.alive || !q.job || q.next >= 0 || q.zone !== q.dest) continue;
    const b = s.bldgs.find((x) => x.id === q.job);
    if (!b || !b.alive || !b.started) continue;
    const B = BUILDINGS[b.type];
    b.prog++;
    b.hp = imin(b.maxHp, b.hp + div(b.maxHp * 9 * b.prog, 10 * B.buildTicks) - div(b.maxHp * 9 * (b.prog - 1), 10 * B.buildTicks));
    if (b.prog >= B.buildTicks) {
      b.done = true; q.job = 0;
      ev(s, { k: 'built', id: b.id, team: b.team });
      arrive(s, q);
    }
  }
}

/** Ticks a squad of `type` takes from zone a to its neighbour b. */
export function legTicks(type, a, b) {
  const c = NEIGHBOURS[a].find((x) => x[0] === b)[1];
  return div(c * BATTLE, UNITS[type].move);
}
function startLeg(s, q, to) {
  if (to < 0 || to === q.zone) return;
  q.next = to; q.prog = 0; q.leg = legTicks(q.type, q.zone, to) * 100;
  ev(s, { k: 'depart', id: q.id, from: q.zone, to });
}
function stepMarch(s) {
  for (const q of s.squads) {
    if (!q.alive || q.next < 0 || q.st.stun) continue;
    q.prog += q.st.haste ? 150 : q.st.slow ? 60 : 100;
    if (q.prog < q.leg) continue;
    const from = q.zone;
    q.zone = q.next; q.next = -1; q.prog = 0; q.leg = 0;
    ev(s, { k: 'arrive', id: q.id, from, zone: q.zone });
    seeZone(s, q.team, q.zone);
  }
}

function mergeSquads(s) {
  const L = s.squads;
  for (let i = 0; i < L.length; i++) {
    const a = L[i];
    if (!a.alive || a.next >= 0 || !isArmySq(a) || a.order === O.RAID) continue;
    for (let j = i + 1; j < L.length; j++) {
      const b = L[j];
      if (!b.alive || b.next >= 0 || b.team !== a.team || b.type !== a.type || b.zone !== a.zone || b.order !== a.order || b.dest !== a.dest || !isArmySq(b)) continue;
      if (a.n + b.n > 20) continue;
      a.n += b.n; a.hp += b.hp; a.shieldAmt += b.shieldAmt;
      for (const k in a.st) a.st[k] = imax(a.st[k], b.st[k]);
      b.alive = false; b.n = 0;
      ev(s, { k: 'merge', id: b.id, into: a.id });
    }
  }
}

// --- battle: combat ---------------------------------------------------------------------------------------

/** Damage (milli-hp) to a squad: shields first. */
function hurt(s, q, dmgM, by) {
  if (!q.alive || dmgM <= 0) return;
  let d = div(dmgM, 1000);
  if (q.st.shield && q.shieldAmt > 0) { const a = imin(q.shieldAmt, d); q.shieldAmt -= a; d -= a; }
  if (d <= 0) return;
  const before = q.n;
  q.hp -= d;
  q.hitAt = s.tick;
  q.n = q.hp > 0 ? Math.ceil(q.hp / q.unitHp) : 0;
  const lost = before - q.n;
  if (lost > 0) {
    s.players[q.team].lost += lost;
    if (by >= 0) s.players[by].kills += lost;
    ev(s, { k: 'loss', id: q.id, n: lost, zone: q.zone, team: q.team, type: q.type });
  }
  if (q.n <= 0) { q.alive = false; ev(s, { k: 'die', id: q.id, zone: q.zone, team: q.team, type: q.type }); }
}
function hurtBuilding(s, b, dmgM, by) {
  if (!b.alive) return;
  b.hp -= div(dmgM, 1000);
  b.hitAt = s.tick;
  if (b.hp <= 0) { b.alive = false; b.hp = 0; ev(s, { k: 'bdie', id: b.id, zone: b.zone, slot: b.slot, team: b.team, type: b.type, by }); }
}
function hurtWorkers(s, z, team, dmgM, by) {
  const Z = s.zones[z];
  Z.wdmg[team] += dmgM;
  const per = ECON.workerHp * 1000, n = imin(Z.workers[team], div(Z.wdmg[team], per));
  if (n > 0) {
    Z.workers[team] -= n; Z.wdmg[team] -= n * per;
    s.players[team].lost += n;
    if (by >= 0) s.players[by].kills += n;
    ev(s, { k: 'wloss', zone: z, team, n });
  }
  if (!Z.workers[team]) Z.wdmg[team] = 0;
}

/**
 * One Lanchester exchange in every contested zone. All damage is worked out
 * from the state before the exchange, then applied together.
 */
function combat(s) {
  const dt = COMBAT_EVERY;
  for (let z = 0; z < ZONE_COUNT; z++) s.fights[z] = 0;
  const pending = new Map(), pendB = new Map(), pendW = [], from = new Map();
  const add = (m, k, v) => m.set(k, (m.get(k) || 0) + v);
  for (let z = 0; z < ZONE_COUNT; z++) {
    const here = s.squads.filter((q) => q.alive && q.zone === z);
    const bl = s.bldgs.filter((b) => b.alive && b.started && b.zone === z);
    const present = (t) => here.some((q) => q.team === t) || bl.some((b) => b.team === t) || s.zones[z].workers[t] > 0;
    if (!present(0) || !present(1)) continue;
    // Healers heal the most wounded first (they do not attack).
    for (const h of here) {
      const U = UNITS[h.type];
      if (!U.heal || h.st.stun || !isArmySq(h)) continue;
      let amt = div(h.n * U.heal * dt, U.cd);
      const hurtList = here.filter((q) => q.team === h.team && isArmySq(q) && q.hp < q.unitHp * q.n)
        .sort((a, b) => div(a.hp * 1000, a.unitHp * a.n) - div(b.hp * 1000, b.unitHp * b.n) || a.id - b.id);
      for (const q of hurtList) {
        if (amt <= 0) break;
        const g = imin(q.unitHp * q.n - q.hp, amt);
        q.hp += g; amt -= g;
        ev(s, { k: 'heal', a: h.id, t: q.id, zone: z });
      }
    }
    for (let t = 0; t < 2; t++) {
      const foe = 1 - t;
      const targets = here.filter((q) => q.team === foe && hittable(s, t, q));
      const fb = bl.filter((b) => b.team === foe);
      const fw = s.zones[z].workers[foe];
      if (!targets.length && !fb.length && !fw) continue;
      const atks = here.filter((q) => q.team === t && isArmySq(q) && !q.st.stun && !UNITS[q.type].heal && q.atk > 0 && q.next < 0);
      const towers = bl.filter((b) => b.team === t && b.done && BUILDINGS[b.type].atk);
      if (!atks.length && !towers.length) continue;
      // Frontage for melee: 1.5 × the enemy bodies on the ground.
      let bodies = fw + fb.length * 3;
      for (const q of targets) if (!UNITS[q.type].tags.includes('flying')) bodies += q.n;
      let melee = 0;
      for (const q of atks) if (!isRanged(UNITS[q.type])) melee += q.n;
      const front = imin(melee, div(bodies * 3 + 1, 2));
      // n1000: units that fight × 1000. U: unit type (null for a building).
      const fire = (src, n1000, U, atk, cd, raider, air, isSq) => {
        const sq = targets.filter((q) => air || !UNITS[q.type].tags.includes('flying'));
        let mode = sq.length ? 'sq' : fw ? 'w' : fb.length ? 'b' : '';
        if (U && U.vs.structure && fb.length) mode = 'b';
        if (raider && fw) mode = 'w';
        if (!mode) return;
        let a = atk;
        if (isSq && src.st.rage) a = div(a * 3, 2);
        if (isSq && src.st.haste) cd = div(cd * 3, 4);
        s.fights[z] = 1;
        if (isSq) src.fought = s.tick;
        const ranged = U ? isRanged(U) : true;
        if (mode === 'sq') {
          let tot = 0;
          for (const q of sq) tot += q.n;
          for (const q of sq) {
            let per = imax(a - q.armor, Math.ceil(a / 5));
            if (U) for (const tag in U.vs) if (tag !== 'structure' && UNITS[q.type].tags.includes(tag)) per = div(per * U.vs[tag], 100);
            let dm = div(n1000 * per * dt * q.n, cd * tot);
            if (U && U.splash) dm = div(dm * (100 + div(Math.round(U.splash * 100) * imin(q.n - 1, 4), 8)), 100);
            add(pending, q.id, dm);
            if (!from.has(q.id)) from.set(q.id, t);
            ev(s, { k: 'hit', a: src.id, t: q.id, zone: z, team: t, ranged });
            const th = UNITS[q.type].thorns;
            if (th && U && !ranged && isSq) add(pending, src.id, div(n1000 * th * dt * q.n, cd * tot));
          }
        } else if (mode === 'w') {
          pendW.push([z, foe, div(n1000 * a * dt, cd), t]);
          ev(s, { k: 'hit', a: src.id, t: -1, zone: z, team: t, ranged });
        } else {
          let per = imax(a - 1, Math.ceil(a / 5));
          if (U && U.vs.structure) per = div(per * U.vs.structure, 100);
          for (const b of fb) {
            add(pendB, b.id, div(n1000 * per * dt, cd * fb.length));
            ev(s, { k: 'hit', a: src.id, t: b.id, zone: z, team: t, ranged });
          }
        }
      };
      for (const q of atks) {
        const U = UNITS[q.type];
        const n1000 = isRanged(U) ? q.n * 1000 : melee ? div(q.n * 1000 * front, melee) : 0;
        if (n1000 > 0) fire(q, n1000, U, q.atk, U.cd, q.order === O.RAID, canHitAir(U), true);
      }
      for (const b of towers) fire(b, 1000, null, BUILDINGS[b.type].atk, BUILDINGS[b.type].cd, false, true, false);
    }
  }
  for (const q of s.squads) {
    const d = pending.get(q.id);
    if (d) hurt(s, q, d, from.has(q.id) ? from.get(q.id) : 1 - q.team);
    // Burning: 6 damage per unit per second.
    if (q.alive && q.st.burn) hurt(s, q, div(q.n * 6000 * dt, S), -1);
  }
  for (const b of s.bldgs) { const d = pendB.get(b.id); if (d) hurtBuilding(s, b, d, 1 - b.team); }
  for (const [z, team, d, by] of pendW) hurtWorkers(s, z, team, d, by);
  // Sites whose builder died before arriving are dropped.
  for (const b of s.bldgs) if (b.alive && !b.started && !s.squads.some((q) => q.alive && q.job === b.id)) b.alive = false;
}

// --- vision -----------------------------------------------------------------------------------------------

/** What `team` sees in zone z right now (its own things are not listed). */
export function snapshot(s, team, z) {
  const det = detects(s, team, z);
  const squads = [];
  for (const q of s.squads) if (q.alive && q.zone === z && q.team !== team && (!stealthy(q) || det)) squads.push({ type: q.type, n: q.n, order: q.order });
  const bldgs = [];
  for (const b of s.bldgs) if (b.alive && b.started && b.zone === z && b.team !== team) bldgs.push({ type: b.type, slot: b.slot, done: b.done, pct: div(b.hp * 100, b.maxHp) });
  return { at: s.tick, round: s.round, squads, bldgs, workers: s.zones[z].workers[1 - team] };
}
function seeZone(s, team, z) {
  s.vis[team][z] = true;
  s.intel[team][z] = snapshot(s, team, z);
}
export function updateVision(s) {
  for (let t = 0; t < 2; t++) {
    const see = Array(ZONE_COUNT).fill(s.players[t].reveal);
    for (const q of s.squads) if (q.alive && q.team === t) see[q.zone] = true;
    for (const b of s.bldgs) {
      if (!b.alive || b.team !== t || !b.started) continue;
      see[b.zone] = true;
      if (b.done && BUILDINGS[b.type].tier === 9) for (const [n] of NEIGHBOURS[b.zone]) see[n] = true;
    }
    for (const Z of s.zones) if (Z.workers[t]) see[Z.id] = true;
    for (let z = 0; z < ZONE_COUNT; z++) { s.vis[t][z] = see[z]; if (see[z]) s.intel[t][z] = snapshot(s, t, z); }
  }
}

/** The value left on the field (units, workers, buildings by health, half the bank): decides a match that runs out of rounds. */
export function score(s, team) {
  let v = 0;
  for (const q of s.squads) if (q.alive && q.team === team) v += (UNITS[q.type].ore + UNITS[q.type].aether) * q.n;
  for (const z of s.zones) v += z.workers[team] * 50;
  for (const b of s.bldgs) if (b.alive && b.team === team && b.started) v += div((BUILDINGS[b.type].ore + BUILDINGS[b.type].aether) * b.hp, b.maxHp);
  return v + div(s.players[team].ore + s.players[team].aether, 2);
}

function stepBattle(s) {
  s.bt++;
  for (const q of s.squads) {
    if (!q.alive) continue;
    for (const k in q.st) if (q.st[k] > 0) q.st[k]--;
    if (!q.st.shield) q.shieldAmt = 0;
  }
  stepEconomy(s);
  stepBuildings(s);
  for (const q of s.squads) if (q.alive && q.next < 0) think(s, q);
  stepMarch(s);
  stepConstruction(s);
  if (s.bt % COMBAT_EVERY === 0) {
    combat(s);
    mergeSquads(s);
    balanceWorkers(s);
    s.squads = s.squads.filter((q) => q.alive);
    s.bldgs = s.bldgs.filter((b) => b.alive);
    updateVision(s);
    const alive = [0, 1].map((t) => s.bldgs.some((b) => b.team === t && b.started));
    if (!alive[0] || !alive[1]) end(s, alive[0] ? 0 : alive[1] ? 1 : -1, 'razed');
  }
}

function end(s, winner, why) {
  s.over = true; s.phase = P_OVER; s.winner = winner;
  ev(s, { k: 'over', winner, why });
}

export function step(s, cmds) {
  s.events = [];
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
  for (const q of s.squads) { if (!q.alive) continue; mix(q.id); mix(q.zone); mix(q.n); mix(q.hp); mix(q.next); mix(q.prog); mix(q.order); }
  for (const b of s.bldgs) { if (!b.alive) continue; mix(b.id); mix(b.hp); mix(b.prog); mix(b.queue.length); }
  for (const z of s.zones) { mix(z.workers[0]); mix(z.workers[1]); mix(z.ore); mix(z.gas); }
  for (const P of s.players) { mix(P.ore); mix(P.aether); mix(P.ap); for (const c of P.hand) mix(c); mix(P.deck.length); mix(P.discard.length); mix(P.ctrl); }
  return h >>> 0;
}

export const musterSim = { init, step, hash, ticksPerTurn: TICKS_PER_TURN };
export { BATTLE, PLAN, MAX_ROUNDS };
