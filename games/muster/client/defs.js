// Muster data: timing, the battlefield, the three races and their units.
// Everything here is plain data shared by the deterministic sim (sim.js), the
// CPU commander (ai.js) and the client. Positions are in milli-tiles (T per
// tile), times in sim ticks (S per second), speeds in milli-tiles per tick.

export const T = 1000;               // milli-tiles per tile
export const S = 20;                 // sim ticks per second
export const TICK_RATE = S;
export const TICKS_PER_TURN = 2;     // lockstep: a turn every 2 ticks (server TurnEvery)
export const W = 32, H = 20;         // map size in tiles

const sec = (x) => Math.round(x * S);
const tiles = (x) => Math.round(x * T);

// --- the round ---------------------------------------------------------------------------------------
// The army fights on its own for BATTLE seconds, then the battlefield freezes
// and both commanders plan (up to PLAN seconds, or until both are ready).
export const BATTLE = sec(20);
export const PLAN = sec(30);
export const MAX_ROUNDS = 18;        // after the last battle the higher keep (by % hp) wins

// --- the commander's economy -------------------------------------------------------------------------
export const ECON = Object.freeze({
  startEnergy: 2,
  income: 3,          // energy at the start of every planning phase
  perShrine: 1,       // + per shrine held
  maxEnergy: 12,
  actions: 2,         // actions (plays) per planning phase; most cards take one
  hand: 5,            // draw up to this many at each planning phase
  maxHand: 8,
  draftChoices: 3,    // pick one of these each round; it joins your discard pile
  maxUnits: 40,       // per side
});

// --- terrain -----------------------------------------------------------------------------------------
export const GRASS = 0, FOREST = 1, ROCK = 2, WATER = 3, ROAD = 4;
export const TERRAIN = [
  { name: 'Grass', cost: 10 },
  { name: 'Forest', cost: 20 },        // slow: ground units move at half speed
  { name: 'Rock', cost: 0 },           // blocked to ground units
  { name: 'Water', cost: 0 },          // blocked to ground units; fliers cross
  { name: 'Ford', cost: 10 },
];
export const walkable = (t) => t === GRASS || t === FOREST || t === ROAD;

/** Point-symmetric mirror of a tile (the map is the same for both sides, rotated 180°). */
export const mirrorTile = (x, y) => [W - 1 - x, H - 1 - y];
export const mirror = (x, y) => [W * T - x, H * T - y];

let MAP = null;
/** The battlefield (built once; pure function of nothing). */
export function buildMap() {
  if (MAP) return MAP;
  const t = new Uint8Array(W * H);
  const set = (x, y, v) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    t[y * W + x] = v;
    const [mx, my] = mirrorTile(x, y);
    t[my * W + mx] = v;
  };
  // A river down the middle with three fords (north, centre, south).
  for (let y = 0; y < H; y++) { set(15, y, WATER); set(16, y, WATER); }
  for (const y of [3, 4, 9, 10]) { set(15, y, ROAD); set(16, y, ROAD); }
  // Woods (left half; mirrored).
  const woods = [
    [5, 2], [6, 2], [6, 3], [7, 2], [5, 16], [6, 16], [6, 17], [9, 6], [10, 6], [10, 7], [11, 7],
    [9, 13], [10, 13], [10, 12], [12, 1], [13, 1], [13, 2], [12, 17], [13, 18], [12, 18], [3, 14], [4, 14],
    [13, 11], [13, 12], [14, 12], [14, 7],
  ];
  for (const [x, y] of woods) set(x, y, FOREST);
  // Rocks.
  const rocks = [[8, 9], [8, 10], [7, 10], [11, 4], [11, 15], [12, 15], [4, 5], [4, 6]];
  for (const [x, y] of rocks) set(x, y, ROCK);
  const keeps = [[tiles(2.5), tiles(10)], mirror(tiles(2.5), tiles(10))];
  const shrines = [[tiles(16), tiles(4)], [tiles(16), tiles(10)], [tiles(16), tiles(16)]];
  MAP = { t, keeps, shrines };
  return MAP;
}

// --- tags and units ----------------------------------------------------------------------------------
// Tags are capabilities. A card that needs a capability (say a flying unit)
// can only be played while you field a unit with that tag.
export const TAGS = {
  infantry: 'infantry', ranged: 'ranged', mounted: 'mounted', armored: 'armored', siege: 'siege',
  healer: 'healer', caster: 'caster', flying: 'flying', stealth: 'stealth', beast: 'beast', swarm: 'swarm',
  construct: 'construct', spirit: 'spirit',
};
export const TAG_NAMES = {
  infantry: 'infantry', ranged: 'ranged unit', mounted: 'mounted unit', armored: 'armored unit', siege: 'siege engine',
  healer: 'healer', caster: 'caster', flying: 'flying unit', stealth: 'stealthed unit', beast: 'beast', swarm: 'swarm unit',
  construct: 'construct', spirit: 'spirit',
};

export const MELEE = tiles(0.75);

/**
 * Unit stats. hp, atk (damage per hit), armor (subtracted from every hit, min
 * 1 damage), range (milli-tiles, centre to centre), cd (ticks between hits),
 * spd (tiles per second), sight (tiles), r (body radius, milli-tiles), tags,
 * and extras: splash (tiles), heal (hp per cast instead of attacking a wounded
 * ally), vs (damage % against units with a tag or 'structure'), thorns (damage
 * reflected to melee attackers), groundOnly (cannot hit fliers).
 */
let unitIdx = 0;
const U = (o) => Object.freeze({ idx: unitIdx++,
  armor: 0, range: MELEE, cd: 20, spd: 1, sight: 6, r: 300, splash: 0, heal: 0, vs: {}, thorns: 0, groundOnly: false, ...o,
  speed: Math.round((o.spd ?? 1) * T / S), sightR: tiles(o.sight ?? 6),
});

export const UNITS = {
  // Ironbound Legion: drilled soldiers, horses, war machines and their gryphons.
  pikeman: U({ race: 0, name: 'Pikeman', hp: 100, atk: 12, armor: 1, cd: 20, spd: 1.1, tags: ['infantry'], vs: { mounted: 200 } }),
  crossbow: U({ race: 0, name: 'Crossbowman', hp: 65, atk: 14, range: tiles(4.5), cd: 30, spd: 1.0, tags: ['infantry', 'ranged'] }),
  knight: U({ race: 0, name: 'Knight', hp: 220, atk: 24, armor: 4, cd: 24, spd: 1.8, r: 380, tags: ['mounted', 'armored'] }),
  trebuchet: U({ race: 0, name: 'Trebuchet', hp: 140, atk: 50, armor: 1, range: tiles(7), cd: 80, spd: 0.6, r: 420, splash: 1.2, sight: 8, groundOnly: true, tags: ['siege'], vs: { structure: 250 } }),
  chaplain: U({ race: 0, name: 'Chaplain', hp: 80, atk: 6, range: tiles(3.5), cd: 30, spd: 1.0, heal: 14, tags: ['caster', 'healer'] }),
  gryphon: U({ race: 0, name: 'Gryphon Rider', hp: 150, atk: 18, armor: 1, cd: 20, spd: 2.2, r: 380, tags: ['flying', 'mounted'] }),
  // Verdant Brood: a living swarm, from thornlings to bramblehulks.
  thornling: U({ race: 1, name: 'Thornling', hp: 60, atk: 10, cd: 14, spd: 1.5, r: 240, tags: ['beast', 'swarm'] }),
  spitter: U({ race: 1, name: 'Spitter', hp: 65, atk: 13, range: tiles(4), cd: 26, spd: 1.1, tags: ['beast', 'ranged'] }),
  bramblehulk: U({ race: 1, name: 'Bramblehulk', hp: 340, atk: 20, armor: 3, cd: 30, spd: 0.8, r: 450, thorns: 4, tags: ['beast', 'armored'] }),
  stalker: U({ race: 1, name: 'Stalker', hp: 90, atk: 22, cd: 18, spd: 2.0, tags: ['beast', 'stealth'] }),
  shaman: U({ race: 1, name: 'Root Shaman', hp: 85, atk: 7, range: tiles(3.5), cd: 30, spd: 1.0, heal: 12, tags: ['caster', 'healer'] }),
  wasps: U({ race: 1, name: 'Wasp Cloud', hp: 60, atk: 10, range: tiles(0.9), cd: 12, spd: 2.4, r: 260, tags: ['flying', 'swarm', 'beast'] }),
  // Hollow Court: animated stone, lantern spirits and their arcane masters.
  husk: U({ race: 2, name: 'Husk', hp: 125, atk: 12, armor: 1, cd: 20, spd: 1.0, tags: ['construct', 'infantry'] }),
  wisp: U({ race: 2, name: 'Lantern Wisp', hp: 65, atk: 12, range: tiles(3.5), cd: 24, spd: 2.0, r: 240, tags: ['flying', 'caster', 'ranged', 'spirit'] }),
  sentinel: U({ race: 2, name: 'Sentinel', hp: 240, atk: 15, armor: 3, range: tiles(4), cd: 28, spd: 0.8, r: 380, tags: ['construct', 'armored', 'ranged'] }),
  shade: U({ race: 2, name: 'Shade', hp: 80, atk: 26, cd: 22, spd: 1.9, tags: ['stealth', 'spirit'] }),
  arcanist: U({ race: 2, name: 'Arcanist', hp: 75, atk: 20, range: tiles(5), cd: 40, spd: 0.9, splash: 1.0, tags: ['caster'] }),
  colossus: U({ race: 2, name: 'Colossus', hp: 420, atk: 45, armor: 4, range: tiles(1.2), cd: 50, spd: 0.5, r: 520, splash: 1.0, tags: ['construct', 'siege', 'armored'], vs: { structure: 200 } }),
};
export const UNIT_IDS = Object.keys(UNITS);
// Ranged and flying units (and keeps) can hit fliers; melee ground units cannot.
export const canHitAir = (u) => !u.groundOnly && (u.tags.includes('ranged') || u.tags.includes('flying') || u.range >= tiles(2));

// The keep: a structure with a turret.
export const KEEP = Object.freeze({ hp: 3000, atk: 16, armor: 2, range: tiles(5), cd: 20, r: 900, sightR: tiles(5) });
export const SHRINE = Object.freeze({ r: tiles(1.6), capture: sec(3) });

// Status effects: ticks unless stated.
export const STATUS = Object.freeze({
  haste: { name: 'Haste', color: '#7fe3ff' },     // +50% speed, attacks 25% faster
  rage: { name: 'Rage', color: '#ff6a4a' },       // +50% damage
  shield: { name: 'Shield', color: '#ffe680' },   // absorbs damage (amount in e.shield)
  stun: { name: 'Stunned', color: '#c0a0ff' },    // does nothing
  burn: { name: 'Burning', color: '#ff9a3c' },    // 6 damage per second, ignores armor
  slow: { name: 'Slowed', color: '#6aa0ff' },     // -40% speed
  veil: { name: 'Veiled', color: '#b0b0d0' },     // cannot be targeted
  hunt: { name: 'Hunting', color: '#ffb0f0' },    // seeks the enemy back line anywhere on the map
});

export const ORDERS = Object.freeze({ ADVANCE: 0, HOLD: 1, RETREAT: 2, RALLY: 3, CAPTURE: 4 });
export const ORDER_NAMES = ['Advance', 'Hold', 'Fall back', 'Rally', 'Seize shrines'];

export const RACES = [
  { name: 'Ironbound Legion', short: 'Legion', color: '#d8b25a', blurb: 'Drilled infantry, heavy horse, siege engines and gryphon riders. Upgrades that last all match.' },
  { name: 'Verdant Brood', short: 'Brood', color: '#7bd36a', blurb: 'Cheap swarms, burrowing stalkers and huge bramblehulks. Floods the field and feeds on it.' },
  { name: 'Hollow Court', short: 'Court', color: '#a98cff', blurb: 'Slow stone constructs, lantern wisps and shades. Arcane tricks and card magic.' },
];
export const TEAM_COLORS = ['#4aa3ff', '#ff5a5a'];
export const TEAM_NAMES = ['Blue', 'Red'];

// CPU commander difficulty.
export const DIFFICULTY = [
  { name: 'Recruit', bonus: 0, smart: false },
  { name: 'Captain', bonus: 0, smart: true },
  { name: 'Warlord', bonus: 1, smart: true },  // +1 energy per round
];
