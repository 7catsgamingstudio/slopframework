// Muster CPU commander. Runs inside the sim (deterministic: integer scores,
// the sim's RNG, ties by hand position), once per planning phase. It values
// each card by a build-order heuristic — workers until the halls are busy,
// a production building first, then tech, expansions when rich, units when
// affordable, attacks when it is stronger or late, tactics on clumps — and
// adds the best playable card until nothing is worth playing; then it drafts
// cards that fit the buildings it owns.
import { T, W, H, UNITS, BUILDINGS, ORDERS, DIFFICULTY } from './defs.js';
import { CARDS } from './cards.js';
import {
  planCheck, tagCount, armyCount, workerCount, hallsOf, buildingsOf, hasBuilding, K_UNIT, K_BLDG, dist2, findSite, freeBases, supplyOf,
} from './sim.js';
import { buildMap } from './defs.js';
import { NO_PICK } from './cmd.js';

const O = ORDERS;
const div = (a, b) => Math.trunc(a / b);

/** Rough army strength: health plus damage rate. */
export function strength(s, team) {
  let v = 0;
  for (const e of s.ents) if (e.alive && e.kind === K_UNIT && e.team === team && !e.tags.includes('worker')) v += e.hp + div(e.atk * 200, e.cd);
  return v;
}

/** The enemy unit with the most enemy units within r, and that count. */
function clump(s, team, r) {
  let best = null, bn = 0;
  const R2 = r * r;
  for (const e of s.ents) {
    if (!e.alive || e.kind !== K_UNIT || e.team === team) continue;
    let n = 0;
    for (const o of s.ents) if (o.alive && o.kind === K_UNIT && o.team !== team && dist2(e, o) <= R2) n++;
    if (n > bn) { bn = n; best = e; }
  }
  return best ? { x: best.x, y: best.y, n: bn } : null;
}

/** The enemy building nearest our main: where an attack heads. */
function attackPoint(s, team) {
  const home = hallsOf(s, team)[0] || buildingsOf(s, team)[0];
  let best = null, bd = Infinity;
  for (const e of s.ents) if (e.alive && e.kind === K_BLDG && e.team !== team) { const d = home ? dist2(e, home) : 0; if (d < bd) { bd = d; best = e; } }
  return best ? { x: best.x, y: best.y } : { x: W * T / 2, y: H * T / 2 };
}

/** The free base nearest our main hall. */
function nextBase(s, team, taken) {
  const home = hallsOf(s, team)[0] || buildingsOf(s, team)[0];
  if (!home) return null;
  const map = buildMap();
  let best = null, bd = Infinity;
  for (const i of freeBases(s)) {
    if (taken.includes(i)) continue;
    const h = { x: map.bases[i].hall[0], y: map.bases[i].hall[1] }, d = dist2(h, home);
    if (d < bd) { bd = d; best = { x: h.x, y: h.y, base: i }; }
  }
  return best;
}

function owned(s, team, type, sites) {
  return s.ents.some((e) => e.alive && e.kind === K_BLDG && e.team === team && e.type === type) || sites.includes(type);
}

/**
 * Value of a card for side `team` now (0 = not worth playing) and where to
 * aim it. plan: what this plan already holds.
 */
function value(s, team, card, plan) {
  const P = s.players[team], smart = DIFFICULTY[s.diff].smart, f = card.fx[0];
  const workers = workerCount(s, team) + plan.workers, halls = hallsOf(s, team).length;
  const army = armyCount(s, team), mine = strength(s, team), foe = strength(s, 1 - team);
  const rich = P.ore - plan.ore > 400;
  switch (f.op) {
    case 'workers':
      if (supplyOf(s, team) + plan.units >= 70) return null;
      return workers < 14 * halls + 4 && workers < 40 ? { v: workers < 12 ? 90 : 55 } : null;
    case 'expand': {
      if (plan.expand || halls >= 4) return null;
      const b = nextBase(s, team, []);
      if (!b) return null;
      const want = halls < 2 ? (s.round >= 4 || rich ? 70 : 20) : rich && workers >= 14 * halls - 2 ? 50 : 5;
      return { v: want, x: b.x, y: b.y };
    }
    case 'build': {
      const B = BUILDINGS[f.bldg];
      if (B.tier === 9) {
        if (owned(s, team, f.bldg, plan.sites) && (!smart || foe < mine * 2 || buildingsOf(s, team).filter((e) => e.type === f.bldg).length >= halls)) return null;
        if (s.round < 6) return null;
        const p = findSite(s, team, f.bldg);
        return p ? { v: foe > mine ? 35 : 12, ...p } : null;
      }
      const count = s.ents.filter((e) => e.alive && e.kind === K_BLDG && e.team === team && e.type === f.bldg).length + plan.sites.filter((t) => t === f.bldg).length;
      let v;
      if (B.tier === 1) v = count === 0 ? 100 : count === 1 && workers >= 16 ? 45 : count < halls + 1 && rich ? 30 : 0;
      else v = count > 0 ? 0 : s.round >= 3 + B.tier * 2 ? (smart ? 60 : 40) - B.tier * 5 : 0;
      if (!v) return null;
      const p = findSite(s, team, f.bldg);
      return p ? { v, ...p } : null;
    }
    case 'train': {
      if (supplyOf(s, team) + plan.units >= 78) return null;
      let n = 0, cost = 0;
      for (const g of card.fx) if (g.op === 'train') { n += g.n; cost += UNITS[g.unit].ore + UNITS[g.unit].aether; }
      // Prefer the strongest the tech allows; keep some ore for workers early.
      const tier = Math.max(...card.req.map((r) => (r.bldg ? BUILDINGS[r.bldg].tier : 1)));
      let v = 40 + tier * 8 + div(cost, 40 * n);
      if (workers < 10 && s.round < 4) v -= 25;
      return { v };
    }
    case 'research':
      return army >= 6 && smart ? { v: 45 } : army >= 10 ? { v: 30 } : null;
    case 'order': {
      if (f.order === O.ATTACK) {
        const late = s.round >= 10, big = army >= 18;
        const attacking = P.stance.o === O.ATTACK;
        if (attacking && mine > div(foe * 3, 5)) return null;
        if (mine > div(foe * 13, 10) && (big || late || mine > foe * 2) && army >= 6) return { v: 80, ...attackPoint(s, team) };
        return null;
      }
      // Fall back when losing an attack.
      if (P.stance.o === O.ATTACK && mine * 10 < foe * 7) return { v: 75 };
      return null;
    }
    case 'strike': case 'hex': {
      const c = clump(s, team, (f.radius || 2) * T);
      const need = f.op === 'strike' ? 4 : 3;
      return c && c.n >= need ? { v: 40 + c.n * (smart ? 8 : 5), x: c.x, y: c.y } : null;
    }
    case 'status': {
      if (f.tag === 'worker') return workers >= 12 ? { v: 30 } : null;
      const near = clump(s, team, 6 * T);
      return near && near.n >= 4 ? { v: 45 } : null;
    }
    case 'heal': return null;
    case 'draw': return { v: 35 };
    case 'actions': return { v: 70 };
    case 'draftMore': return { v: 25 };
    case 'echo': return P.ore - plan.ore > 300 ? { v: 30 } : null;
    case 'sacrifice': return P.ore - plan.ore < 50 && tagCount(s, team, f.tag) >= 10 ? { v: 30 } : null;
  }
  return null;
}

/** The CPU's commit for this planning phase: {plays, draft}. */
export function aiPlan(s, team) {
  const P = s.players[team];
  const plays = [];
  const plan = { workers: 0, units: 0, sites: [], expand: false, ore: 0 };
  for (let guard = 0; guard < 12; guard++) {
    let best = null;
    for (let i = 0; i < P.hand.length; i++) {
      if (plays.some((p) => p.hand === i)) continue;
      const card = CARDS[P.hand[i]];
      const v = value(s, team, card, plan);
      if (!v || v.v <= 0) continue;
      const play = { hand: i };
      if (card.target !== 'none') { if (v.x == null) continue; play.x = v.x; play.y = v.y; }
      const chk = planCheck(s, team, [...plays, play]);
      if (!chk.results[chk.results.length - 1].ok) continue;
      // Spend actions on the best cards: free cards first among equals.
      const score = v.v * 10 + (card.ap === 0 ? 5 : 0);
      if (!best || score > best.score) best = { score, play, card };
    }
    if (!best) break;
    // Hold a little back for a better card next round if this one is weak.
    if (best.score < 150) break;
    plays.push(best.play);
    const f = best.card.fx[0];
    if (f.op === 'workers') plan.workers += f.n;
    if (f.op === 'train') for (const g of best.card.fx) if (g.op === 'train') plan.units += g.n;
    if (f.op === 'build') plan.sites.push(f.bldg);
    if (f.op === 'expand') plan.expand = true;
    plan.ore += best.card.ore;
  }
  return { plays, draft: draftPick(s, team) };
}

function draftPick(s, team) {
  const P = s.players[team];
  if (!P.draft.length) return NO_PICK;
  let best = NO_PICK, bv = -1;
  P.draft.forEach((ci, i) => {
    const c = CARDS[ci];
    let v = 10;
    const haveReq = c.req.every((r) => !r.bldg || hasBuilding(s, team, r.bldg));
    if (c.type === 'train') v = haveReq ? 60 + c.ore / 20 : 25;
    else if (c.fx[0].op === 'expand') v = 30;
    else if (c.type === 'build') v = owned(s, team, c.fx[0].bldg, []) ? 5 : haveReq ? 75 - BUILDINGS[c.fx[0].bldg].tier * 2 : 15;
    else if (c.type === 'research') v = haveReq ? 35 : 5;
    else if (c.type === 'meta') v = 30;
    else if (c.type === 'order') v = 20;
    else v = haveReq ? 30 : 8;
    if (v > bv) { bv = v; best = i; }
  });
  return best;
}

