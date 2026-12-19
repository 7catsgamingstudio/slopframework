// Muster data. The logic layer (sim.js) plays a numeric war on a small hex
// map: each hex holds, per side, counts of workers, buildings (stores,
// production, barracks) and army (melee, ranged, cavalry, plus a garrison
// that never moves). One tick resolves each round, after both commanders have
// played their cards. The display layer (display.js) draws figures, buildings
// and fog from those numbers; the unit and building catalogue further down is
// the art for that (each race's look of the same three core units).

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
// Melee beats cavalry (spears), cavalry beats ranged (riders), ranged beats melee (arrows).
export const TYPES = ['melee', 'ranged', 'cav'];
export const MELEE = 0, RANGED = 1, CAV = 2;
export const TYPE_NAMES = ['Melee', 'Ranged', 'Cavalry'];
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
    name: 'Twin Fords', blurb: '13 hexes around a rich centre; mains four steps apart.',
    hexes: side0([H(0, 0, 'rich'), H(-2, 2, 'main'), H(-1, 1, 'res'), H(-1, 2, 'res'), H(-2, 1, 'plain'), H(-1, 0, 'plain'), H(0, 1, 'forest')]),
  },
  {
    name: 'Long Road', blurb: '12 hexes in a long band with two crossings; mains six steps apart.',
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

// --- art catalogue ------------------------------------------------------------------------------------------
// The painted units and buildings of the earlier, unit-level version of the
// game. The hex game uses one look per race for each core unit, worker and
// building kind (RACE_ART); the stats below only size and paint the sprites.
const MELEE_R = tiles(0.75);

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
  idx: unitIdx++, armor: 0, range: MELEE_R, cd: 20, spd: 1, move: 2, sight: 6, r: 300, splash: 0, heal: 0, vs: {}, thorns: 0, groundOnly: false, aether: 0, ...o,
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


/** Each race's look: sprites for the core units, workers and building kinds. */
export const RACE_ART = [
  { units: ['pikeman', 'crossbow', 'knight'], worker: 'peasant', garrison: 'pikeman', base: 'townhall', production: 'chapel', barracks: 'barracks', store: 'stable', tower: 'watchtower' },
  { units: ['thornling', 'spitter', 'stalker'], worker: 'drone', garrison: 'thornling', base: 'hive', production: 'grove', barracks: 'pit', store: 'den', tower: 'spire' },
  { units: ['husk', 'sentinel', 'shade'], worker: 'acolyte', garrison: 'husk', base: 'sanctum', production: 'athenaeum', barracks: 'forge', store: 'lantern', tower: 'obelisk' },
];
export const KIND_NAMES = { base: 'Town hall', production: 'Production', barracks: 'Barracks', store: 'Stores' };

export const RACES = [
  { name: 'Ironbound Legion', short: 'Legion', color: '#d8b25a', hall: 'townhall', worker: 'peasant', blurb: 'Pikemen, crossbows and knights. Levies on demand and stone bastions.' },
  { name: 'Verdant Brood', short: 'Brood', color: '#7bd36a', hall: 'hive', worker: 'drone', blurb: 'Thornlings, spitters and stalkers. Floods the field and hides its army.' },
  { name: 'Hollow Court', short: 'Court', color: '#a98cff', hall: 'sanctum', worker: 'acolyte', blurb: 'Husks, sentinels and shades. Sees everything and echoes its orders.' },
];
export const TEAM_COLORS = ['#4aa3ff', '#ff5a5a'];
export const TEAM_NAMES = ['Blue', 'Red'];

// CPU commander difficulty: Warlord mines faster.
export const DIFFICULTY = [
  { name: 'Recruit', mine: 100, smart: false },
  { name: 'Captain', mine: 100, smart: true },
  { name: 'Warlord', mine: 134, smart: true },
];
