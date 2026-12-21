// Muster data. The logic layer (sim.js) plays a numeric war on a small hex
// map: each hex holds, per side, counts of workers, buildings (stores,
// production, barracks) and army (melee, ranged, cavalry, plus a garrison
// that never moves). One tick resolves each round, after both commanders have
// played their cards. The display layer (display.js) draws figures, buildings
// and fog from those numbers. On screen the pieces go by their names in the
// fiction: assault, gunners and striders (melee, ranged, cav), turrets
// (garrison), harvesters (workers), hubs (bases), fabricators (production),
// foundries (barracks), silos (stores), and flux (resources).

export const T = 1000;               // milli-units per world unit (display positions)
export const S = 20;                 // lockstep ticks per second
export const TICK_RATE = S;
export const TICKS_PER_TURN = 2;     // lockstep: a turn every 2 ticks (server TurnEvery)

const sec = (x) => Math.round(x * S);
const tiles = (x) => Math.round(x * T);

// --- the round -----------------------------------------------------------------------------------------
// Both commanders plan (up to PLAN, or until both are ready), then the round
// resolves in one logic tick, which the display plays out over a resolve
// phase whose length follows what happened (see SHOW): a quiet round of
// mining and building flashes by, a round of battles takes longer, never more
// than SHOW.max.
export const PLAN = sec(60);
/** The resolve phase's parts, in ticks: cards revealed, armies marching, fights, the economy. */
export const SHOW = Object.freeze({
  cards: sec(1), noCards: sec(0.4), move: sec(2.5), march: sec(3.5),
  fight: sec(4), fightMore: sec(1.5), fightMax: sec(8), raze: sec(1.5), econ: sec(1.5),
  min: sec(2.5), max: sec(15),
});
export const MAX_ROUNDS = 40;        // then the side with more left standing wins (see sim score)

/** The economy and the war, in whole resources and units. */
export const ECON = Object.freeze({
  startBank: 6, startWorkers: 3,
  actions: 2,          // card plays a round; cards marked no-action take none (cards never cost resources)
  hand: 5,             // a fresh hand each round
  deckSize: 15, maxCopies: 3,
  bankBase: 10,        // resources you can hold with no stores; each store holds 5 more
  storeHolds: 5,
  // What the economy pays when it builds or makes something on its own.
  worker: 1, store: 1, production: 3, barracks: 5, unit: 2,
  buildSlots: 6,       // production buildings and barracks on one base hex
  fortifyAdds: 3,      // garrison units per Fortify
  techMaxLevy: 2,      // cavalry that Tech gives once tech is at its highest
  counterKills: 2,     // each unit kills this many of the type it beats before the rest trade
  tradeHalf: true,     // in the trade each side loses half the other's remaining units (rounded up)
  razeWorkers: 1,      // workers an unopposed army unit kills a round
  razeBuilding: 2,     // army units it takes to wreck a building a round
});

// --- the core units: the same three for every race --------------------------------------------------------
// Assault (melee) beats striders (cav), striders beat gunners (ranged), gunners beat assault.
export const TYPES = ['melee', 'ranged', 'cav'];
export const MELEE = 0, RANGED = 1, CAV = 2;
export const TYPE_NAMES = ['Assault', 'Gunner', 'Strider'];
/** Building kinds as the sim's events name them -> what they are called. */
export const BUILD_NAMES = { production: 'fabricator', barracks: 'foundry', store: 'silo' };
export const TYPE_PLURAL = ['assault', 'gunners', 'striders'];
/** BEATS[t]: the type t kills first. */
export const BEATS = [CAV, MELEE, RANGED];
/** Tech level a barracks needs to make each type. */
export const TYPE_TECH = [0, 1, 2];
export const STANCES = ['hold', 'advance', 'retreat', 'harass', 'regroup'];
export const STANCE_NAMES = { hold: 'Holding', advance: 'Advancing', retreat: 'Retreating', harass: 'Harassing', regroup: 'Regrouping' };

// --- maps ------------------------------------------------------------------------------------------------
// Hexes in axial coordinates (q, r), pointy-top. Every map is point-symmetric:
// hex (q, r) mirrors onto (-q, -r), and side 1 starts on the mirror of side
// 0's main. kind: main (a starting base), res (resources to found a base on),
// plain, forest (looks only). res: resources in the hex; slots: workers that
// can mine it at once.
const H = (q, r, kind, res = 0, slots = 0) => ({ q, r, kind, res, slots });
const KIND = { main: [140, 6], res: [70, 4], rich: [90, 5] };
const side0 = (list) => {
  const out = [];
  for (const h of list) {
    const [res, slots] = KIND[h.kind] || [0, 0];
    out.push({ ...h, res, slots });
    if (h.q || h.r) out.push({ ...h, q: -h.q, r: -h.r, res, slots });
  }
  return out;
};
export const MAPS = [
  {
    name: 'Twin Vents', blurb: '13 regions around a rich flux field; mains four steps apart.',
    hexes: side0([H(0, 0, 'rich'), H(-2, 2, 'main'), H(-1, 1, 'res'), H(-1, 2, 'res'), H(-2, 1, 'plain'), H(-1, 0, 'plain'), H(0, 1, 'forest')]),
  },
  {
    name: 'Long Haul', blurb: '12 regions in a long band with two crossings; mains six steps apart.',
    hexes: side0([H(-3, 2, 'main'), H(-2, 2, 'res'), H(-2, 1, 'plain'), H(-1, 1, 'res'), H(-1, 0, 'forest'), H(0, 1, 'plain')]),
  },
];
const AX = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];
/** Built map: hexes with ids, neighbours, BFS distances, next hops, mains. */
const BUILT = new Map();
export function buildMap(m = 0) {
  if (BUILT.has(m)) return BUILT.get(m);
  const src = MAPS[m] || MAPS[0];
  const hexes = src.hexes.map((h, id) => ({ ...h, id }));
  const at = new Map(hexes.map((h) => [`${h.q},${h.r}`, h.id]));
  for (const h of hexes) h.nb = AX.map(([dq, dr]) => at.get(`${h.q + dq},${h.r + dr}`)).filter((x) => x != null).sort((a, b) => a - b);
  const N = hexes.length, dist = [], next = [];
  for (let i = 0; i < N; i++) {
    const d = Array(N).fill(1e9), q = [i];
    d[i] = 0;
    for (let k = 0; k < q.length; k++) for (const n of hexes[q[k]].nb) if (d[n] > d[q[k]] + 1) { d[n] = d[q[k]] + 1; q.push(n); }
    dist.push(d);
  }
  // next[i][j]: the neighbour of i on a shortest way to j (lowest id on ties).
  for (let i = 0; i < N; i++) next.push(dist[i].map((dj, j) => (i === j ? i : hexes[i].nb.find((n) => dist[n][j] === dj - 1) ?? i)));
  const m0 = hexes.find((h) => h.kind === 'main' && (h.q < 0 || (h.q === 0 && h.r > 0)));
  const m1 = hexes.find((h) => h.kind === 'main' && h.q === -m0.q && h.r === -m0.r);
  const mirror = hexes.map((h) => at.get(`${-h.q},${-h.r}`));
  const out = { index: m, name: src.name, hexes, dist, next, mains: [m0.id, m1.id], mirror };
  BUILT.set(m, out);
  return out;
}
/** A hex's centre in world units (milli). */
export const HEX = tiles(4.2);
export function hexCentre(h) { return [Math.round(HEX * Math.sqrt(3) * (h.q + h.r / 2)), Math.round(HEX * 1.5 * h.r)]; }

// --- the races and the sides ----------------------------------------------------------------------------------
export const RACES = [
  { name: 'Meridian Combine', short: 'Combine', color: '#ffb04a', blurb: 'A mining cartel in hard-suits. Drops assault crews on demand and rings its hub with turrets.' },
  { name: 'Mycel Bloom', short: 'Bloom', color: '#a8e05a', blurb: 'An engineered fungus that outgrew its makers. Fruits in numbers and hides its army in spore cloud.' },
  { name: 'The Lattice', short: 'Lattice', color: '#b48cff', blurb: 'Machine minds in ceramic shells. Sees the whole map and prints gunners from nothing.' },
];
export const TEAM_COLORS = ['#4aa3ff', '#ff5a5a'];
export const TEAM_NAMES = ['Blue', 'Red'];

// CPU commander difficulty: Warmind mines faster.
export const DIFFICULTY = [
  { name: 'Cadet', mine: 100, smart: false },
  { name: 'Captain', mine: 100, smart: true },
  { name: 'Warmind', mine: 134, smart: true },
];
