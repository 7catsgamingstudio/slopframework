// Muster CPU commander. Runs inside the sim (deterministic: integer scores,
// the sim's RNG, ties by hand position), once per planning phase: it builds a
// plan greedily, adding the best-valued card that planCheck says is playable,
// until nothing is worth playing; then it picks a draft card.
import { T, UNITS, ORDERS, DIFFICULTY, ECON } from './defs.js';
import { CARDS } from './cards.js';
import { planCheck, unitCount, tagCount, shrinesOf, keepOf, K_UNIT, randInt, dist2, dropOk } from './sim.js';
import { NO_PICK } from './cmd.js';

const O = ORDERS;
const div = (a, b) => Math.trunc(a / b);

/** Rough army strength: health plus damage. */
function strength(s, team) {
  let v = 0;
  for (const e of s.units) if (e.alive && e.kind === K_UNIT && e.team === team) v += e.hp + div(e.atk * 200, e.cd);
  return v;
}

/** The enemy unit with the most enemies within r (centre of the densest clump), and that count. */
function clump(s, team, r) {
  let best = null, bn = 0;
  const R2 = r * r;
  for (const e of s.units) {
    if (!e.alive || e.kind !== K_UNIT || e.team === team) continue;
    let n = 0;
    for (const o of s.units) if (o.alive && o.kind === K_UNIT && o.team !== team && dist2(e, o) <= R2) n++;
    if (n > bn) { bn = n; best = e; }
  }
  return best ? { x: best.x, y: best.y, n: bn } : null;
}

/** Our unit closest to the enemy keep. */
function front(s, team) {
  const foe = keepOf(s, 1 - team);
  let best = null, bd = Infinity;
  for (const e of s.units) if (e.alive && e.kind === K_UNIT && e.team === team) { const d = dist2(e, foe); if (d < bd) { bd = d; best = e; } }
  return best;
}

function pointFor(s, team, card) {
  const f = card.fx[0];
  if (f.op === 'strike' || f.op === 'hex') {
    const c = clump(s, team, (f.radius || 2) * T);
    return c ? { x: c.x, y: c.y, n: c.n } : null;
  }
  if (f.op === 'summon') {
    const u = front(s, team);
    if (!u) return null;
    const foe = keepOf(s, 1 - team);
    const x = u.x + div((foe.x - u.x), 6), y = u.y + div((foe.y - u.y), 6);
    return dropOk(s, team, x, y) ? { x, y, n: 1 } : { x: u.x, y: u.y, n: 1 };
  }
  // Rally: the nearest shrine we do not hold, else our front line.
  const k = keepOf(s, team);
  let best = null, bd = Infinity;
  for (const sh of s.shrines) if (sh.owner !== team) { const d = dist2(sh, k); if (d < bd) { bd = d; best = sh; } }
  if (best) return { x: best.x, y: best.y, n: 1 };
  const u = front(s, team);
  return u ? { x: u.x, y: u.y, n: 1 } : null;
}

function cardValue(s, team, card, pt, ctx) {
  const P = s.players[team], foe = 1 - team;
  const mine = unitCount(s, team), theirs = unitCount(s, foe);
  const my = strength(s, team), their = strength(s, foe);
  const keep = keepOf(s, team);
  let v = 0;
  for (const f of card.fx) {
    switch (f.op) {
      case 'summon': v += 30 + (theirs - mine) * 2 + card.cost * 6; break;
      case 'strike': v += pt && pt.n >= 2 ? div(pt.n * f.dmg, 3) : -50; break;
      case 'hex': v += pt && pt.n >= 2 ? pt.n * (f.s === 'stun' ? 14 : 9) : (f.radius ? -50 : 5); break;
      case 'status': {
        const n = f.tag ? tagCount(s, team, f.tag) : mine;
        v += theirs && n ? 12 + n * (f.s === 'hunt' ? 8 : 6) : 0;
        break;
      }
      case 'heal': {
        let miss = 0;
        for (const e of s.units) if (e.alive && e.kind === K_UNIT && e.team === team && (!f.tag || e.tags.includes(f.tag))) miss += e.maxHp - e.hp;
        v += div(miss * f.pct, 250);
        break;
      }
      case 'order':
        if (f.tag) break;
        if (f.order === O.ADVANCE) v += P.stance.o !== O.ADVANCE && my * 10 > their * 12 ? 60 : 4;
        else if (f.order === O.RETREAT) v += my * 2 < their && keep.hp * 3 < keep.maxHp * 2 ? 45 : -40;
        else if (f.order === O.HOLD) v += my * 10 < their * 8 && P.stance.o === O.ADVANCE ? 25 : -10;
        else if (f.order === O.CAPTURE) v += shrinesOf(s, team) < 2 && P.stance.o !== O.CAPTURE && my * 10 >= their * 8 ? 35 : -20;
        else if (f.order === O.RALLY) v += 5;
        break;
      case 'upgrade': v += s.round <= 12 ? 25 + 3 * (f.tag ? tagCount(s, team, f.tag) : mine) : 0; break;
      case 'actions': v += ctx.energy >= 3 ? 45 : -10; break;
      case 'draw': v += 18 * f.n; break;
      case 'energy': v += 25 * f.n; break;
      case 'energyNext': v += ctx.energy <= 3 ? 12 * f.n : 6 * f.n; break;
      case 'discount': v += P.hand.some((c) => CARDS[c].type === 'unit' && CARDS[c].cost >= 2) ? 40 : -10; break;
      case 'echo': v += ctx.energy >= 4 ? 30 : -10; break;
      case 'tithe': v += keep.hp * 10 > keep.maxHp * 6 ? 0 : -60; break;
      case 'repair': v += keep.hp * 10 < keep.maxHp * 7 ? 45 : -20; break;
      case 'reveal': v += s.units.some((e) => e.alive && e.team === foe && e.tags.includes('stealth')) ? 35 : 2; break;
      case 'sacrifice': v += ctx.energy <= 2 ? 15 : -30; break;
      case 'restealth': v += 5; break;
      case 'draftMore': v += 8; break;
    }
  }
  return v;
}

/** The CPU's plan for this round: {plays: [{hand, x?, y?}], draft}. */
export function aiPlan(s, team) {
  const P = s.players[team];
  const smart = DIFFICULTY[s.diff].smart || P.left;
  const plays = [];
  const used = new Set();
  for (let guard = 0; guard < 12; guard++) {
    const now = planCheck(s, team, plays);
    let best = null, bv = 0;
    for (let i = 0; i < P.hand.length; i++) {
      if (used.has(i)) continue;
      const card = CARDS[P.hand[i]];
      const play = { hand: i };
      let pt = null;
      if (card.target === 'point') {
        pt = pointFor(s, team, card);
        if (!pt) continue;
        play.x = pt.x; play.y = pt.y;
      }
      const chk = planCheck(s, team, [...plays, play]);
      if (!chk.results[chk.results.length - 1].ok) continue;
      let v = cardValue(s, team, card, pt, now);
      if (!smart && v > 0) v = 10 + randInt(s, 40);
      if (v > bv) { bv = v; best = play; }
    }
    if (!best) break;
    plays.push(best);
    used.add(best.hand);
  }
  return { op: 1, plays, draft: draftPick(s, P) };
}

function draftPick(s, P) {
  if (!P.draft.length) return NO_PICK;
  const all = [...P.hand, ...P.deck, ...P.discard].map((c) => CARDS[c]);
  const units = all.filter((c) => c.type === 'unit').length;
  const tags = new Set();
  for (const c of all) for (const f of c.fx) if (f.op === 'summon') for (const t of UNITS[f.unit].tags) tags.add(t);
  let best = 0, bv = -1e9;
  P.draft.forEach((ci, i) => {
    const c = CARDS[ci];
    let v = randInt(s, 12);
    if (c.type === 'unit') v += units * 2 < all.length ? 30 : 10;
    for (const r of c.req) if (r.tag) v += tags.has(r.tag) ? 8 : -25;
    if (c.fx.some((f) => f.op === 'summon')) for (const f of c.fx) if (f.op === 'summon') for (const t of UNITS[f.unit].tags) if (!tags.has(t)) v += 6;
    if (c.type === 'meta') v += all.length > 14 ? 8 : -4;
    if (v > bv) { bv = v; best = i; }
  });
  return best;
}
export { ECON };
