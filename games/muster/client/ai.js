// Muster CPU commander. Runs inside the sim (deterministic: integer scores,
// ties by hand position), once per planning phase. It sees only what a human
// would: its own side, and of the enemy what its intel says (fog of war). It
// values each card by a build-order heuristic — workers until the halls are
// busy, a production building first, then tech, expansions when rich, units
// when affordable, scouting when its intel is stale, attacks when it thinks
// it is stronger (or late), raids on known workers, tactics in a fight — and
// adds the best playable card until nothing is worth playing; then it drafts
// cards that fit the buildings it owns.
import { UNITS, BUILDINGS, ORDERS, DIFFICULTY, ZONE_COUNT } from './defs.js';
import { CARDS } from './cards.js';
import {
  planCheck, tagCount, armyCount, workerCount, hallsOf, buildingsOf, hasBuilding, supplyOf, knownZone, mainOf,
  raidTarget, fightZone, watchZones, isArmySq,
} from './sim.js';
import { NO_PICK } from './cmd.js';

const O = ORDERS;
const div = (a, b) => Math.trunc(a / b);
const unitValue = (type, n) => { const U = UNITS[type]; return n * (div(U.hp, 2) + div(U.atk * 200, U.cd)); };

/** Rough strength of a side's army. */
export function strength(s, team) {
  let v = 0;
  for (const q of s.squads) if (q.alive && q.team === team && isArmySq(q)) v += div(unitValue(q.type, q.n) * q.hp, q.unitHp * q.n || 1);
  return v;
}
/** What `team` believes the enemy army is worth: the sum of its latest intel per zone. */
export function knownStrength(s, team) {
  let v = 0;
  for (let z = 0; z < ZONE_COUNT; z++) { const k = knownZone(s, team, z); if (k) for (const q of k.squads) if (!UNITS[q.type].tags.includes('worker')) v += unitValue(q.type, q.n); }
  return v;
}
/** Rounds since `team` last saw the enemy main. */
function staleness(s, team) {
  const k = s.intel[team][mainOf(1 - team)];
  return k && k.at > 0 ? s.round - k.round : s.round;
}
const count = (s, team, type) => buildingsOf(s, team).filter((b) => b.type === type).length + s.bldgs.filter((b) => b.alive && b.team === team && !b.started && b.type === type).length;
/** Enemy army seen in one of our town-hall zones while our army is elsewhere. */
function homeThreat(s, team) {
  for (const b of hallsOf(s, team)) {
    if (!s.vis[team][b.zone]) continue;
    const foes = s.squads.some((q) => q.alive && q.team !== team && q.zone === b.zone && isArmySq(q));
    const ours = s.squads.some((q) => q.alive && q.team === team && q.zone === b.zone && isArmySq(q));
    if (foes && !ours) return true;
  }
  return false;
}
const scouting = (s, team) => s.squads.some((q) => q.alive && q.team === team && q.order === O.SCOUT);

/** Value of a card for side `team` now (0 or null = not worth playing). plan: what this plan already holds. */
function value(s, team, card, plan) {
  const P = s.players[team], smart = DIFFICULTY[s.diff].smart, f = card.fx[0];
  const workers = workerCount(s, team) + plan.workers, halls = hallsOf(s, team).length + (plan.expand ? 1 : 0);
  const army = armyCount(s, team), mine = strength(s, team) + plan.power, foe = knownStrength(s, team);
  const rich = P.ore - plan.ore > 400;
  const stale = staleness(s, team);
  switch (f.op) {
    case 'workers':
      if (supplyOf(s, team) + plan.units >= 66) return 0;
      return workers < 14 * halls + 2 && workers < 44 ? (workers < 12 ? 90 : 55) : 0;
    case 'expand': {
      if (plan.expand || halls >= 4) return 0;
      if (halls < 2) return s.round >= 4 || rich ? 70 : 15;
      return rich && workers >= 13 * halls ? 50 : 5;
    }
    case 'build': {
      const B = BUILDINGS[f.bldg], n = count(s, team, f.bldg) + plan.sites.filter((t) => t === f.bldg).length;
      if (B.tier === 9) {
        if (s.round < 6 || n >= (smart ? halls : 1)) return 0;
        return foe > mine ? 35 : 15;
      }
      if (B.tier === 1) return n === 0 ? 100 : n === 1 && workers >= 16 ? 45 : n < halls + 1 && rich ? 30 : 0;
      return n > 0 ? 0 : s.round >= 2 + B.tier * 2 ? (smart ? 60 : 40) - B.tier * 5 : 0;
    }
    case 'train': {
      if (supplyOf(s, team) + plan.units >= 78) return 0;
      let n = 0, cost = 0;
      for (const g of card.fx) if (g.op === 'train') { n += g.n; cost += UNITS[g.unit].ore + UNITS[g.unit].aether; }
      const tier = Math.max(...card.req.map((r) => (r.bldg ? BUILDINGS[r.bldg].tier : 1)));
      let v = 40 + tier * 8 + div(cost, 40 * n);
      if (workers < 10 && s.round < 4) v -= 25;
      if (rich) v += div(cost * n, 100);
      return v;
    }
    case 'research': return army >= 6 && smart ? 45 : army >= 10 ? 30 : 0;
    case 'scout':
      if (plan.scout || scouting(s, team)) return 0;
      return s.round >= 2 && stale >= (smart ? 3 : 5) ? 65 : 0;
    case 'watch': return s.round >= 4 && watchZones(s, team, 1).length && P.aether - plan.aether >= 0 ? (smart ? 35 : 15) : 0;
    case 'reveal': return stale >= 2 && army >= 8 ? 40 : 0;
    case 'attack': {
      if (plan.attack || army < 6) return 0;
      const attacking = P.stance.o === O.ATTACK;
      if (attacking) return 0;
      // Do not trust old intel: unknown means assume a guard of a few units a round.
      const guess = stale >= 4 ? imax(foe, s.round * 300) : foe;
      if (mine > div(guess * 13, 10) && (army >= 16 || s.round >= 10 || mine > guess * 2)) return 80;
      if (s.round >= 14 && mine * 10 >= guess * 9 && army >= 12) return 80;
      if (s.round >= 20 || supplyOf(s, team) >= 74) return 80;
      return 0;
    }
    case 'fallback': {
      if (P.stance.o !== O.ATTACK) return 0;
      if (homeThreat(s, team)) return 85;
      return mine * 10 < foe * 7 ? 75 : 0;
    }
    case 'raid': return raidTarget(s, team) >= 0 && tagCount(s, team, f.tag) >= 3 && P.stance.o !== O.ATTACK ? 50 : 0;
    case 'strike': case 'hex': {
      const z = fightZone(s, team, f.tag);
      if (z < 0) return 0;
      let n = 0;
      for (const q of s.squads) if (q.alive && q.team !== team && q.zone === z) n += q.n;
      return n >= 4 ? 40 + n * (smart ? 6 : 4) : 0;
    }
    case 'status': {
      if (f.tag === 'worker') return workers >= 12 ? 30 : 0;
      return P.stance.o === O.ATTACK && army >= 6 ? 45 : 0;
    }
    case 'heal': return P.stance.o === O.ATTACK && army >= 6 ? 30 : 0;
    case 'draw': return 35;
    case 'actions': return 70;
    case 'draftMore': return 25;
    case 'echo': return P.ore - plan.ore > 300 ? 30 : 0;
  }
  return 0;
}
const imax = (a, b) => (a > b ? a : b);

/** The CPU's commit for this planning phase: {plays, draft}. */
export function aiPlan(s, team) {
  const P = s.players[team];
  const plays = [];
  const plan = { workers: 0, units: 0, sites: [], expand: false, ore: 0, aether: 0, power: 0, scout: false, attack: false };
  for (let guard = 0; guard < 12; guard++) {
    let best = null;
    for (let i = 0; i < P.hand.length; i++) {
      if (plays.some((p) => p.hand === i)) continue;
      const card = CARDS[P.hand[i]];
      const v = value(s, team, card, plan);
      if (!v || v <= 0) continue;
      const play = { hand: i };
      const chk = planCheck(s, team, [...plays, play]);
      if (!chk.results[chk.results.length - 1].ok) continue;
      // Spend actions on the best cards: free cards first among equals.
      const score = v * 10 + (card.ap === 0 ? 5 : 0);
      if (!best || score > best.score) best = { score, play, card };
    }
    if (!best || best.score < 150) break;
    plays.push(best.play);
    const c = best.card;
    for (const g of c.fx) {
      if (g.op === 'workers') plan.workers += g.n;
      if (g.op === 'train') { plan.units += g.n; plan.power += unitValue(g.unit, g.n); }
      if (g.op === 'build') plan.sites.push(g.bldg);
      if (g.op === 'expand') plan.expand = true;
      if (g.op === 'scout') plan.scout = true;
      if (g.op === 'attack') plan.attack = true;
    }
    plan.ore += c.ore; plan.aether += c.aether;
  }
  return { plays, draft: draftPick(s, team) };
}

function draftPick(s, team) {
  const P = s.players[team];
  if (!P.draft.length) return NO_PICK;
  let best = NO_PICK, bv = -1;
  P.draft.forEach((ci, i) => {
    const c = CARDS[ci];
    let v;
    const haveReq = c.req.every((r) => !r.bldg || hasBuilding(s, team, r.bldg));
    if (c.type === 'train') v = haveReq ? 60 + div(c.ore, 20) : 25;
    else if (c.fx[0].op === 'expand') v = 30;
    else if (c.type === 'build') v = count(s, team, c.fx[0].bldg) ? 5 : haveReq ? 75 - BUILDINGS[c.fx[0].bldg].tier * 2 : 15;
    else if (c.type === 'research') v = haveReq ? 35 : 5;
    else if (c.type === 'scout') v = 28;
    else if (c.type === 'meta') v = 30;
    else if (c.type === 'order') v = 20;
    else v = haveReq ? 30 : 8;
    if (v > bv) { bv = v; best = i; }
  });
  return best;
}
