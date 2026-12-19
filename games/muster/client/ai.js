// Muster CPU commander. Runs inside the sim (deterministic: integer scores,
// ties by hand position), once per planning phase, and sees only what a human
// would: its own side, and the enemy through its intel. It grows its economy
// while it is safe, raises its barracks target and tech as income allows, fortifies when
// threatened, scouts when its news is old, and picks the army stance by
// comparing its army with what it knows of the enemy's.
import { DIFFICULTY } from './defs.js';
import { CARDS } from './cards.js';
import {
  planCheck, armyCount, armyByType, workerCount, basesOf, mapOf, knownHex, incomeOf, buildPlan,
} from './sim.js';
import { NO_PICK } from './cmd.js';

const sum3 = (a) => a[0] + a[1] + a[2];

/** What `team` knows of the enemy army (latest intel per hex) and how old the oldest part is. */
export function knownEnemy(s, team) {
  const M = mapOf(s);
  let army = 0, near = 0, oldest = s.round;
  const mine = basesOf(s, team);
  for (let z = 0; z < M.hexes.length; z++) {
    const k = knownHex(s, team, z);
    if (!k) continue;
    const n = sum3(k.army);
    army += n;
    if (n && mine.some((b) => M.dist[b][z] <= 1)) near += n;
    if (!s.vis[team][z]) oldest = Math.min(oldest, k.round);
  }
  return { army, near, stale: s.round - oldest };
}

function value(s, team, card, plan) {
  const P = s.players[team], smart = DIFFICULTY[s.diff].smart, f = card.fx[0];
  const mine = armyCount(s, team) + plan.units, foe = knownEnemy(s, team);
  const income = incomeOf(s, team), workers = workerCount(s, team);
  const bp = buildPlan(s, team);
  const pendProd = bp.wantProd + plan.prod, pendBar = bp.wantBar + plan.bars;
  const threatened = foe.near > 0 && foe.near * 10 > mine * 8;
  switch (f.op) {
    case 'stance': {
      if (plan.stance) return 0;
      const want = (() => {
        if (threatened && mine * 10 < foe.near * 9) return 'retreat';
        if (mine >= 6 && (mine * 10 >= foe.army * 13 || s.round >= 16)) return 'advance';
        if (mine >= 4 && armyByType(s, team)[2] >= 2 && foe.army <= mine) return 'harass';
        if (P.stance === 'advance' && mine * 10 < foe.army * 8) return 'regroup';
        return P.stance === 'hold' && mine >= 3 ? 'regroup' : '';
      })();
      if (P.stance === f.s) return want === f.s && (f.s === 'advance' || f.s === 'retreat') ? 40 : 0; // forced march
      return want === f.s ? 80 : 0;
    }
    case 'expand': return pendProd >= 2 || threatened ? 10 : workers >= income + 1 || s.round <= 3 ? 70 : 45;
    case 'amass': return pendBar >= 1 ? 5 : income >= 4 + 2 * bp.bar ? (threatened ? 75 : 55) : 0;
    case 'tech': return P.tech >= 2 ? 50 : s.round >= (smart ? 3 : 6) ? (P.tech === 0 ? 76 : 62) : 0;
    case 'fortify': return threatened ? 72 : 0;
    case 'levy': return threatened || mine < foe.army ? 65 : 20;
    case 'scout': return !plan.scout && foe.stale >= (smart ? 3 : 5) ? 66 : 0;
    case 'watch': return s.round >= 5 && foe.stale >= 2 ? 40 : 0;
    case 'reveal': return foe.stale >= 2 ? 50 : 0;
    case 'burrow': return P.stance === 'advance' ? 35 : 0;
    case 'volley': case 'charge': case 'shieldwall': return P.stance === 'advance' && foe.army > 0 ? 45 : 0;
    case 'actions': return 70;
    case 'echo': return 30;
  }
  return 0;
}

/** The CPU's commit for this planning phase: {plays, draft}. */
export function aiPlan(s, team) {
  const P = s.players[team], plays = [];
  const plan = { units: 0, bars: 0, prod: 0, stance: false, scout: false };
  for (let guard = 0; guard < 10; guard++) {
    let best = null;
    for (let i = 0; i < P.hand.length; i++) {
      if (plays.some((p) => p.hand === i)) continue;
      const card = CARDS[P.hand[i]];
      const v = value(s, team, card, plan);
      if (v <= 0) continue;
      const chk = planCheck(s, team, [...plays, { hand: i }]);
      if (!chk.results[chk.results.length - 1].ok) continue;
      const score = v * 10 + (card.ap === 0 ? 5 : 0);
      if (!best || score > best.score) best = { score, i, card };
    }
    if (!best || best.score < 150) break;
    plays.push({ hand: best.i });
    for (const g of best.card.fx) {
      if (g.op === 'stance') plan.stance = true;
      if (g.op === 'levy') plan.units += g.n;
      if (g.op === 'amass') plan.bars++;
      if (g.op === 'expand') plan.prod++;
      if (g.op === 'scout') plan.scout = true;
    }
  }
  return { plays, draft: NO_PICK };
}
