// Muster data: timing, the map (bases, minerals, terrain) and its zones, the
// economy, the three races' units and buildings (with their tech tree). Plain
// data shared by the logic layer (sim.js), the CPU commander (ai.js) and the
// display layer. The logic works in zones and squads; tile positions are only
// for drawing. Positions are in milli-tiles (T per tile), times in sim ticks
// (S per second), costs in ore and aether.

export const T = 1000;               // milli-tiles per tile
export const S = 20;                 // sim ticks per second
export const TICK_RATE = S;
export const TICKS_PER_TURN = 2;     // lockstep: a turn every 2 ticks (server TurnEvery)
export const W = 40, H = 28;         // map size in tiles

const sec = (x) => Math.round(x * S);
const tiles = (x) => Math.round(x * T);

// --- the round -----------------------------------------------------------------------------------------
// The war runs on its own for BATTLE ticks (workers mine, buildings rise and
// train, squads march and fight), then everything freezes and both commanders
// give their orders by playing cards (up to PLAN, or until both are ready).
export const BATTLE = sec(10);
export const PLAN = sec(30);
export const MAX_ROUNDS = 30;        // then the side with more left standing wins (see sim score)
export const COMBAT_EVERY = 10;      // ticks between combat exchanges (20 a battle)

export const ECON = Object.freeze({
  startOre: 250, startAether: 0, startWorkers: 6,
  actions: 2,         // orders (card plays) per planning phase; free cards take none
  hand: 5,            // a fresh hand each round
  draftChoices: 3,    // pick one each round; it joins your discard pile
  supply: 80,         // most units (workers included) a side may field
  // Mining, in milli-ore per worker per tick: 3 ore/s on minerals, 2.4 aether/s on a geyser.
  oreRate: 150, aetherRate: 120,
  hallIncome: 2,      // ore/s every finished town hall brings in on its own (a side is never stuck at 0)
  perNode: 2,         // workers per mineral node before it is saturated
  perGeyser: 3,
  geyserAfter: 8,     // workers start on aether once a side has this many
  nodeOre: 1500, geyserAether: 2500,
  workerHp: 40,
});

// --- terrain -------------------------------------------------------------------------------------------
export const GRASS = 0, FOREST = 1, ROCK = 2, WATER = 3, ROAD = 4;
export const TERRAIN = [
  { name: 'Grass', cost: 10 },
  { name: 'Forest', cost: 20 },        // ground units move at half speed
  { name: 'Cliff', cost: 0 },          // blocked to ground units
  { name: 'Water', cost: 0 },          // blocked to ground units; fliers cross
  { name: 'Ramp', cost: 10 },
];
export const walkable = (t) => t === GRASS || t === FOREST || t === ROAD;

/** Point-symmetric mirror (the map is the same for both sides, rotated 180°). */
export const mirrorTile = (x, y) => [W - 1 - x, H - 1 - y];
export const mirror = (x, y) => [W * T - x, H * T - y];

// Bases on the near half (mirrored for the far half); the centre base mirrors onto itself.
// hall: where a town hall stands (milli-tiles); ore: mineral nodes; gas: aether geysers.
const P = (x, y) => [tiles(x), tiles(y)];
const NEAR_BASES = [
  { name: 'main', hall: P(6, 6), ore: [P(2, 3.2), P(2, 5.2), P(2, 7.2), P(3.4, 1.8), P(5.4, 1.6), P(7.4, 1.8)], gas: [P(10, 2.6)] },
  { name: 'natural', hall: P(6, 18), ore: [P(1.8, 15.6), P(1.8, 17.6), P(1.8, 19.6), P(2.8, 21.6), P(4.8, 22.4)], gas: [P(2.2, 13.6)] },
  { name: 'third', hall: P(17, 23.6), ore: [P(13.2, 26.4), P(15.2, 26.6), P(17.2, 26.6), P(19.2, 26.6), P(21.2, 26.2)], gas: [P(11.6, 24.6)] },
];
const CENTER_BASE = { name: 'centre', hall: P(20, 14), ore: [P(17.6, 11.2), P(19.4, 10.6), P(22.4, 16.8), P(20.6, 17.4)], gas: [] };

let MAP = null;
/** The battlefield (built once; a pure function of nothing). */
export function buildMap() {
  if (MAP) return MAP;
  const t = new Uint8Array(W * H);
  const set = (x, y, v) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    t[y * W + x] = v;
    const [mx, my] = mirrorTile(x, y);
    t[my * W + mx] = v;
  };
  // The main sits on a plateau walled by cliffs, with a ramp down to the natural.
  for (let i = 0; i <= 12; i++) { set(12, i, ROCK); set(i, 12, ROCK); }
  for (const x of [4, 5, 6, 7]) set(x, 12, ROAD);
  // Cliffs and woods across the middle; ponds.
  const rocks = [[17, 8], [17, 9], [18, 9], [13, 16], [14, 16], [14, 17], [9, 25], [26, 13], [27, 13], [27, 14]];
  for (const [x, y] of rocks) set(x, y, ROCK);
  const woods = [[15, 3], [15, 4], [16, 4], [14, 7], [15, 7], [9, 20], [10, 20], [10, 21], [21, 21], [22, 21], [22, 20], [8, 14], [9, 14],
    [25, 8], [26, 8], [26, 9], [30, 17], [31, 17], [3, 25], [4, 25], [4, 26], [11, 9], [12, 14]];
  for (const [x, y] of woods) set(x, y, FOREST);
  for (const [x, y] of [[13, 10], [14, 10], [13, 11], [14, 11], [15, 11]]) set(x, y, WATER);
  const bases = [];
  for (const b of NEAR_BASES) bases.push({ ...b, side: 0 });
  bases.push({ ...CENTER_BASE, side: -1 });
  for (const b of [...NEAR_BASES].reverse()) {
    bases.push({ name: b.name, side: 1, hall: mirror(...b.hall), ore: b.ore.map((p) => mirror(...p)), gas: b.gas.map((p) => mirror(...p)) });
  }
  bases.forEach((b, i) => { b.idx = i; });
  MAP = { t, bases, mains: [0, bases.length - 1] };
  return MAP;
}

// --- zones ----------------------------------------------------------------------------------------------
// The logic plays on a graph of zones, one per base. A squad is in exactly one
// zone at a time; marching along a road takes `cost` × BATTLE / move ticks
// (move: zones a round), and it arrives all at once. Everything on both sides
// in a zone fights. Long roads (cost 2) skirt the centre.
// Zone i is base i of buildMap(); team 0's main is 0, team 1's main is 6.
export const ZONE_SLOTS = { main: 8, natural: 4, third: 4, centre: 3 };
export const ROADS = [[0, 1, 1], [1, 2, 1], [1, 3, 1], [2, 3, 1], [3, 4, 1], [3, 5, 1], [4, 5, 1], [5, 6, 1], [2, 5, 2], [1, 4, 2]];
export const ZONE_COUNT = 7;
export const mirrorZone = (z) => ZONE_COUNT - 1 - z;
/** Neighbours of each zone: [[zone, cost]…]. */
export const NEIGHBOURS = (() => {
  const n = Array.from({ length: ZONE_COUNT }, () => []);
  for (const [a, b, c] of ROADS) { n[a].push([b, c]); n[b].push([a, c]); }
  for (const l of n) l.sort((x, y) => x[0] - y[0]);
  return n;
})();
/** Road cost between every pair of zones (Floyd–Warshall) and the next hop on a cheapest route (ties: lowest zone). */
export const ZDIST = [], ZNEXT = [];
(() => {
  const N = ZONE_COUNT, INF = 1e9;
  for (let i = 0; i < N; i++) { ZDIST.push(Array(N).fill(INF)); ZNEXT.push(Array(N).fill(-1)); ZDIST[i][i] = 0; ZNEXT[i][i] = i; }
  for (const [a, b, c] of ROADS) { ZDIST[a][b] = ZDIST[b][a] = c; }
  for (let k = 0; k < N; k++) for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if (ZDIST[i][k] + ZDIST[k][j] < ZDIST[i][j]) ZDIST[i][j] = ZDIST[i][k] + ZDIST[k][j];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    if (i === j) continue;
    for (const [n, c] of NEIGHBOURS[i]) if (c + ZDIST[n][j] === ZDIST[i][j]) { ZNEXT[i][j] = n; break; }
  }
})();
/** The zone kind for a base. */
export const zoneKind = (z) => buildMap().bases[z].name;
export const zoneSlots = (z) => ZONE_SLOTS[zoneKind(z)];

// --- tags and units ------------------------------------------------------------------------------------
// Tags are capabilities. A tactic that needs a capability (say two ranged
// units) can only be played while you field units with that tag.
export const TAG_NAMES = {
  infantry: 'infantry', ranged: 'ranged', mounted: 'mounted', armored: 'armored', siege: 'siege',
  healer: 'healer', caster: 'caster', flying: 'flying', stealth: 'stealth', beast: 'beast', swarm: 'swarm',
  construct: 'construct', spirit: 'spirit', worker: 'worker',
};

export const MELEE = tiles(0.75);

/**
 * Unit stats: hp, atk (damage per hit), armor (taken off every hit, min a
 * fifth of it), range (ranged when over 1.5 tiles: every one fires; melee units
 * are limited by frontage), cd (ticks between hits), spd (tiles/s, for the
 * display), move (zones a round), r (body radius, for the display), cost {ore,
 * aether}, time (s to train), at (the building that trains it), and extras:
 * splash (tiles: more damage against bigger squads), heal (hp per cast on
 * wounded allies in the zone, instead of attacking), vs (damage % against a
 * tag or 'structure'), thorns (damage back to melee attackers), groundOnly
 * (cannot hit fliers). Stealth units cannot be hit, or seen in intel, unless
 * the enemy has a detector in the zone (towers, halls and casters detect).
 */
let unitIdx = 0;
const U = (o) => Object.freeze({
  idx: unitIdx++, armor: 0, range: MELEE, cd: 20, spd: 1, move: 2, sight: 6, r: 300, splash: 0, heal: 0, vs: {}, thorns: 0, groundOnly: false, aether: 0, ...o,
  speed: Math.round((o.spd ?? 1) * T / S), trainTicks: sec(o.time / 2),
});
export const isRanged = (u) => u.range > tiles(1.5);

export const UNITS = {
  // Ironbound Legion
  peasant: U({ move: 2, race: 0, name: 'Peasant', hp: 45, atk: 4, cd: 24, spd: 2.4, r: 220, ore: 50, time: 3.5, at: 'townhall', tags: ['worker'] }),
  pikeman: U({ race: 0, name: 'Pikeman', hp: 100, atk: 12, armor: 1, cd: 20, spd: 1.2, ore: 50, time: 4, at: 'barracks', tags: ['infantry'], vs: { mounted: 200 } }),
  crossbow: U({ race: 0, name: 'Crossbowman', hp: 65, atk: 14, range: tiles(4.5), cd: 30, spd: 1.1, ore: 60, time: 5, at: 'barracks', tags: ['infantry', 'ranged'] }),
  knight: U({ move: 3, race: 0, name: 'Knight', hp: 220, atk: 24, armor: 4, cd: 24, spd: 1.9, r: 380, ore: 100, aether: 25, time: 7, at: 'stable', tags: ['mounted', 'armored'] }),
  chaplain: U({ race: 0, name: 'Chaplain', hp: 80, atk: 6, range: tiles(3.5), cd: 30, spd: 1.1, heal: 14, ore: 60, aether: 40, time: 6, at: 'chapel', tags: ['caster', 'healer'] }),
  trebuchet: U({ move: 1, race: 0, name: 'Trebuchet', hp: 140, atk: 50, armor: 1, range: tiles(7), cd: 80, spd: 0.6, r: 420, splash: 1.2, sight: 8, groundOnly: true, ore: 150, aether: 75, time: 10, at: 'workshop', tags: ['siege'], vs: { structure: 250 } }),
  gryphon: U({ move: 3, race: 0, name: 'Gryphon Rider', hp: 150, atk: 18, armor: 1, cd: 20, spd: 2.3, r: 380, ore: 125, aether: 75, time: 9, at: 'aerie', tags: ['flying', 'mounted'] }),
  // Verdant Brood
  drone: U({ move: 2, race: 1, name: 'Drone', hp: 40, atk: 4, cd: 22, spd: 2.5, r: 220, ore: 50, time: 3.5, at: 'hive', tags: ['worker', 'beast'] }),
  thornling: U({ race: 1, name: 'Thornling', hp: 55, atk: 9, cd: 16, spd: 1.6, r: 240, ore: 35, time: 2.5, at: 'pit', tags: ['beast', 'swarm'] }),
  spitter: U({ race: 1, name: 'Spitter', hp: 65, atk: 13, range: tiles(4), cd: 26, spd: 1.2, ore: 50, aether: 10, time: 4, at: 'pit', tags: ['beast', 'ranged'] }),
  stalker: U({ move: 3, race: 1, name: 'Stalker', hp: 90, atk: 22, cd: 18, spd: 2.1, ore: 75, aether: 25, time: 6, at: 'den', tags: ['beast', 'stealth'] }),
  shaman: U({ race: 1, name: 'Root Shaman', hp: 85, atk: 7, range: tiles(3.5), cd: 30, spd: 1.1, heal: 12, ore: 50, aether: 50, time: 6, at: 'grove', tags: ['caster', 'healer'] }),
  bramblehulk: U({ move: 1, race: 1, name: 'Bramblehulk', hp: 340, atk: 20, armor: 3, cd: 30, spd: 0.8, r: 450, thorns: 4, ore: 175, aether: 50, time: 10, at: 'thicket', tags: ['beast', 'armored'] }),
  wasps: U({ move: 3, race: 1, name: 'Wasp Cloud', hp: 60, atk: 10, range: tiles(0.9), cd: 12, spd: 2.5, r: 260, ore: 50, aether: 25, time: 4, at: 'nest', tags: ['flying', 'swarm', 'beast'] }),
  // Hollow Court
  acolyte: U({ move: 2, race: 2, name: 'Acolyte', hp: 45, atk: 4, cd: 24, spd: 2.4, r: 220, ore: 50, time: 3.5, at: 'sanctum', tags: ['worker', 'spirit'] }),
  husk: U({ race: 2, name: 'Husk', hp: 125, atk: 12, armor: 1, cd: 20, spd: 1.0, ore: 60, time: 4.5, at: 'forge', tags: ['construct', 'infantry'] }),
  sentinel: U({ move: 1, race: 2, name: 'Sentinel', hp: 240, atk: 15, armor: 3, range: tiles(4), cd: 28, spd: 0.8, r: 380, ore: 125, aether: 25, time: 8, at: 'forge', tags: ['construct', 'armored', 'ranged'] }),
  wisp: U({ move: 3, race: 2, name: 'Lantern Wisp', hp: 65, atk: 12, range: tiles(3.5), cd: 24, spd: 2.1, r: 240, ore: 60, aether: 40, time: 5, at: 'lantern', tags: ['flying', 'caster', 'ranged', 'spirit'] }),
  shade: U({ move: 3, race: 2, name: 'Shade', hp: 80, atk: 26, cd: 22, spd: 2.0, ore: 75, aether: 50, time: 6, at: 'gate', tags: ['stealth', 'spirit'] }),
  arcanist: U({ race: 2, name: 'Arcanist', hp: 75, atk: 20, range: tiles(5), cd: 40, spd: 0.9, splash: 1.0, ore: 75, aether: 75, time: 7, at: 'athenaeum', tags: ['caster'] }),
  colossus: U({ move: 1, race: 2, name: 'Colossus', hp: 420, atk: 45, armor: 4, range: tiles(1.2), cd: 50, spd: 0.5, r: 520, splash: 1.0, ore: 250, aether: 150, time: 14, at: 'vault', tags: ['construct', 'siege', 'armored'], vs: { structure: 200 } }),
};
export const UNIT_IDS = Object.keys(UNITS);
// Ranged units and fliers (and towers) can hit fliers; melee ground units cannot.
export const canHitAir = (u) => !u.groundOnly && (u.tags.includes('ranged') || u.tags.includes('flying') || u.range >= tiles(2));
export const WORKERS = ['peasant', 'drone', 'acolyte'];

// --- buildings -----------------------------------------------------------------------------------------
/**
 * Buildings: hp, armor, r (footprint radius), cost, time (s to build), req
 * (buildings you must have finished first), trains (unit types), and for
 * defences atk/range/cd. hall: a town hall (workers, drop-off; built with
 * Expand at a free base). tier: 0 hall, 1 first production, 2-3 tech, 9 tower.
 */
let bIdx = 0;
const B = (o) => Object.freeze({ idx: bIdx++, armor: 1, aether: 0, req: [], trains: [], atk: 0, range: 0, cd: 20, hall: false, ...o, buildTicks: sec(o.time / 2) });
export const BUILDINGS = {
  townhall: B({ race: 0, name: 'Town Hall', hall: true, tier: 0, hp: 1500, armor: 2, r: 1300, ore: 400, time: 30, trains: ['peasant'], atk: 8, range: tiles(5), cd: 20 }),
  barracks: B({ race: 0, name: 'Barracks', tier: 1, hp: 800, r: 1050, ore: 150, time: 15, req: ['townhall'], trains: ['pikeman', 'crossbow'] }),
  stable: B({ race: 0, name: 'Stable', tier: 2, hp: 700, r: 1000, ore: 150, aether: 50, time: 18, req: ['barracks'], trains: ['knight'] }),
  chapel: B({ race: 0, name: 'Chapel', tier: 2, hp: 650, r: 900, ore: 125, aether: 75, time: 18, req: ['barracks'], trains: ['chaplain'] }),
  workshop: B({ race: 0, name: 'Siege Workshop', tier: 3, hp: 750, r: 1050, ore: 200, aether: 100, time: 22, req: ['stable'], trains: ['trebuchet'] }),
  aerie: B({ race: 0, name: 'Gryphon Aerie', tier: 3, hp: 700, r: 1000, ore: 200, aether: 125, time: 22, req: ['stable', 'chapel'], trains: ['gryphon'] }),
  watchtower: B({ race: 0, name: 'Watchtower', tier: 9, hp: 500, armor: 2, r: 650, ore: 100, time: 10, req: ['barracks'], atk: 14, range: tiles(6), cd: 20, sight: 8 }),

  hive: B({ race: 1, name: 'Hive', hall: true, tier: 0, hp: 1500, armor: 2, r: 1300, ore: 400, time: 30, trains: ['drone'], atk: 8, range: tiles(5), cd: 20 }),
  pit: B({ race: 1, name: 'Spawning Pit', tier: 1, hp: 800, r: 1050, ore: 150, time: 15, req: ['hive'], trains: ['thornling', 'spitter'] }),
  den: B({ race: 1, name: 'Stalker Den', tier: 2, hp: 700, r: 950, ore: 150, aether: 50, time: 18, req: ['pit'], trains: ['stalker'] }),
  grove: B({ race: 1, name: 'Root Grove', tier: 2, hp: 650, r: 950, ore: 125, aether: 75, time: 18, req: ['pit'], trains: ['shaman'] }),
  thicket: B({ race: 1, name: 'Bramble Thicket', tier: 3, hp: 800, r: 1100, ore: 200, aether: 100, time: 22, req: ['den'], trains: ['bramblehulk'] }),
  nest: B({ race: 1, name: 'Wasp Nest', tier: 3, hp: 650, r: 950, ore: 150, aether: 100, time: 20, req: ['grove'], trains: ['wasps'] }),
  spire: B({ race: 1, name: 'Thorn Spire', tier: 9, hp: 500, armor: 2, r: 650, ore: 100, time: 10, req: ['pit'], atk: 14, range: tiles(6), cd: 20, sight: 8 }),

  sanctum: B({ race: 2, name: 'Sanctum', hall: true, tier: 0, hp: 1500, armor: 2, r: 1300, ore: 400, time: 30, trains: ['acolyte'], atk: 8, range: tiles(5), cd: 20 }),
  forge: B({ race: 2, name: 'Soul Forge', tier: 1, hp: 850, r: 1050, ore: 150, time: 15, req: ['sanctum'], trains: ['husk', 'sentinel'] }),
  lantern: B({ race: 2, name: 'Lantern Spire', tier: 2, hp: 650, r: 900, ore: 150, aether: 75, time: 18, req: ['forge'], trains: ['wisp'] }),
  athenaeum: B({ race: 2, name: 'Athenaeum', tier: 2, hp: 700, r: 1000, ore: 150, aether: 100, time: 20, req: ['forge'], trains: ['arcanist'] }),
  gate: B({ race: 2, name: 'Shadow Gate', tier: 3, hp: 650, r: 950, ore: 150, aether: 100, time: 20, req: ['lantern'], trains: ['shade'] }),
  vault: B({ race: 2, name: 'Colossus Vault', tier: 3, hp: 900, r: 1150, ore: 250, aether: 150, time: 25, req: ['athenaeum', 'gate'], trains: ['colossus'] }),
  obelisk: B({ race: 2, name: 'Warding Obelisk', tier: 9, hp: 500, armor: 2, r: 650, ore: 100, time: 10, req: ['forge'], atk: 14, range: tiles(6), cd: 20, sight: 8 }),
};
export const BUILDING_IDS = Object.keys(BUILDINGS);
export const HALLS = ['townhall', 'hive', 'sanctum'];

/** Mineral node and aether geyser. */
export const RES = Object.freeze({ ore: { amount: 1500, r: 450 }, gas: { amount: 2500, r: 600 } });

// Status effects on squads (ticks).
export const STATUS = Object.freeze({
  haste: { name: 'Haste', color: '#7fe3ff' },     // marches 50% faster, attacks 25% faster; workers mine 50% faster
  rage: { name: 'Rage', color: '#ff6a4a' },       // +50% damage
  shield: { name: 'Shield', color: '#ffe680' },   // absorbs damage (amount per unit in sq.shieldAmt)
  stun: { name: 'Stunned', color: '#c0a0ff' },    // neither fights nor marches
  burn: { name: 'Burning', color: '#ff9a3c' },    // 6 damage per unit per second, ignores armour
  slow: { name: 'Slowed', color: '#6aa0ff' },     // marches 40% slower
  veil: { name: 'Veiled', color: '#b0b0d0' },     // cannot be hit
});

// Squad orders.
//  DEFEND: stay (new squads defend where they are trained).
//  ATTACK: march to the target zone, stopping to fight in any zone on the way
//          that holds enemy units, workers or buildings; when the target is
//          clear, on to the next zone you know holds enemy buildings.
//  RETREAT: march home without stopping, then defend.
//  RAID: like attack, but goes for workers first and heads home when they are gone.
//  SCOUT: walk a route without fighting, seeing every zone on the way.
//  WATCH: stand hidden in a zone and see it every tick.
export const ORDERS = Object.freeze({ DEFEND: 0, ATTACK: 1, RETREAT: 2, RAID: 3, SCOUT: 4, WATCH: 5 });
export const ORDER_NAMES = ['Defending', 'Attacking', 'Falling back', 'Raiding', 'Scouting', 'Watching'];

export const RACES = [
  { name: 'Ironbound Legion', short: 'Legion', color: '#d8b25a', hall: 'townhall', worker: 'peasant', blurb: 'Drilled infantry, heavy horse, siege engines and gryphon riders. Upgrades that last all match.' },
  { name: 'Verdant Brood', short: 'Brood', color: '#7bd36a', hall: 'hive', worker: 'drone', blurb: 'Cheap, fast swarms, burrowing stalkers and huge bramblehulks. Floods the field.' },
  { name: 'Hollow Court', short: 'Court', color: '#a98cff', hall: 'sanctum', worker: 'acolyte', blurb: 'Slow stone constructs, lantern wisps and shades. Expensive, powerful, full of card tricks.' },
];
export const TEAM_COLORS = ['#4aa3ff', '#ff5a5a'];
export const TEAM_NAMES = ['Blue', 'Red'];

// CPU commander difficulty: Warlord mines faster.
export const DIFFICULTY = [
  { name: 'Recruit', mine: 100, smart: false },
  { name: 'Captain', mine: 100, smart: true },
  { name: 'Warlord', mine: 125, smart: true },
];
