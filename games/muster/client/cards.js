// Muster cards: the orders a commander can give. 20 per race and 5 generic,
// as data. Nothing appears from thin air: building cards send a worker to
// raise a structure, training cards queue units at a building (which takes
// time during the battle), and both are paid for with the ore and aether your
// workers mine. A card also takes an action (ap, default 1); you have 3 a
// round, and free cards (ap 0) take none.
//
// Requirements (req), checked when the card resolves:
//   {bldg}       you have that building finished (tech prerequisites)
//   {tag, n}     you field at least n units with that capability
//   {units: n}   you field at least n army units
// A card that fails when it resolves fizzles: it goes back to your hand and
// nothing is spent.
//
// Targets: 'site' (where to build: open ground near your buildings),
// 'base' (a free base for a new town hall), 'point' (anywhere on the map).
//
// Effects (op):
//   build {bldg}             a worker walks to the site and raises the building
//   expand                   a worker raises a town hall at the chosen free base
//   train {unit, n}          queue units at the building that trains them
//   workers {n}              queue workers at your town halls
//   research {tag?, atk?, armor?, hp?}   permanent, for current and future units
//   order {order}            army orders: attack (towards the target), defend, fall back, hold
//   status {s, dur, tag?, amt?}          a status on your units (shield: amt absorbs)
//   hex {s, dur, radius}     a status on enemy units near the target
//   strike {dmg, radius}     damage to enemy units near the target (ignores armour)
//   heal {pct, tag?}         heal your units by % of their health
//   draw {n}, actions {n}, echo, draftMore {n}
//   sacrifice {tag, n, ore}  your n weakest units with the tag are recycled for ore

import { ORDERS, UNITS, BUILDINGS } from './defs.js';

const O = ORDERS;
let cardIdx = 0;
/** Fill in the ore/aether cost from what the card builds or trains (unless given). */
function C(o) {
  let ore = 0, aether = 0;
  for (const f of o.fx) {
    if (f.op === 'train') { ore += UNITS[f.unit].ore * f.n; aether += UNITS[f.unit].aether * f.n; }
    if (f.op === 'workers') ore += 50 * f.n;
    if (f.op === 'build') { ore += BUILDINGS[f.bldg].ore; aether += BUILDINGS[f.bldg].aether; }
    if (f.op === 'expand') ore += 400;
  }
  return Object.freeze({ idx: cardIdx++, ap: 1, req: [], target: 'none', type: 'tactic', ore, aether, ...o });
}
const build = (race, id, bldg, text) => C({ id, race, type: 'build', name: `Build ${BUILDINGS[bldg].name}`, target: 'site',
  req: BUILDINGS[bldg].req.map((b) => ({ bldg: b })), fx: [{ op: 'build', bldg }], text });
const train = (race, id, name, list, text, extra = {}) => C({ id, race, type: 'train', name,
  req: [...new Set(list.map(([u]) => UNITS[u].at))].map((b) => ({ bldg: b })), fx: list.map(([unit, n]) => ({ op: 'train', unit, n })), text, ...extra });

export const CARDS = [
  // ---------------------------------------------------------------- Ironbound Legion (race 0)
  build(0, 'b_barracks', 'barracks', 'Trains Pikemen and Crossbowmen. Unlocks the Stable, Chapel and Watchtower.'),
  build(0, 'b_stable', 'stable', 'Trains Knights. Needs a Barracks. Unlocks the Siege Workshop.'),
  build(0, 'b_chapel', 'chapel', 'Trains Chaplains. Needs a Barracks.'),
  build(0, 'b_workshop', 'workshop', 'Trains Trebuchets. Needs a Stable.'),
  build(0, 'b_aerie', 'aerie', 'Trains Gryphon Riders. Needs a Stable and a Chapel.'),
  build(0, 'b_watchtower', 'watchtower', 'A tower that shoots ground and air within 6 tiles.'),
  train(0, 'pikes', 'Levy Pikemen', [['pikeman', 3]], '3 Pikemen. Double damage against mounted units.'),
  train(0, 'xbows', 'Crossbow Company', [['crossbow', 3]], '3 Crossbowmen. Ranged; they shoot fliers.'),
  train(0, 'combined', 'Combined Arms', [['pikeman', 2], ['crossbow', 2]], '2 Pikemen and 2 Crossbowmen.'),
  train(0, 'knights', 'Knightly Oath', [['knight', 2]], '2 Knights: fast, armoured, mounted.'),
  train(0, 'chaplains', 'Ordain Chaplains', [['chaplain', 2]], '2 Chaplains, who heal the most wounded ally in range.'),
  train(0, 'trebuchet', 'Siege Train', [['trebuchet', 1]], 'A Trebuchet: long-range splash, heavy damage to buildings. Cannot hit fliers.'),
  train(0, 'gryphons', 'Gryphon Wing', [['gryphon', 2]], '2 Gryphon Riders: flying cavalry.'),
  C({ id: 'drill', race: 0, type: 'research', name: 'Drill Regimen', ore: 100, aether: 50, req: [{ bldg: 'barracks' }], fx: [{ op: 'research', tag: 'infantry', atk: 3 }],
    text: 'Research: your infantry deal +3 damage for the rest of the match.' }),
  C({ id: 'plate', race: 0, type: 'research', name: 'Forge Plate', ore: 150, aether: 100, req: [{ bldg: 'stable' }], fx: [{ op: 'research', armor: 1 }],
    text: 'Research: all your units gain +1 armour.' }),
  C({ id: 'shieldwall', race: 0, name: 'Shield Wall', ore: 25, req: [{ tag: 'infantry', n: 4 }],
    fx: [{ op: 'status', s: 'shield', amt: 40, dur: 10, tag: 'infantry' }], text: 'Your infantry raise shields: 40 damage absorbed each, for 10s.' }),
  C({ id: 'volley', race: 0, name: 'Volley', aether: 25, target: 'point', req: [{ tag: 'ranged', n: 3 }],
    fx: [{ op: 'strike', dmg: 40, radius: 2.5 }], text: 'Your archers loose together: 40 damage to enemies within 2.5 tiles of the target.' }),
  C({ id: 'bombard', race: 0, name: 'Bombardment', aether: 50, target: 'point', req: [{ tag: 'siege', n: 1 }],
    fx: [{ op: 'strike', dmg: 80, radius: 2 }], text: 'Your siege engines shell an area: 80 damage within 2 tiles.' }),
  C({ id: 'council', race: 0, type: 'meta', name: 'War Council', ap: 0, fx: [{ op: 'draw', n: 2 }],
    text: 'Free. Draw 2 cards.' }),
  C({ id: 'overtime', race: 0, type: 'meta', name: 'Overtime', fx: [{ op: 'status', s: 'haste', dur: 20, tag: 'worker' }],
    text: 'Your workers work faster for this whole battle (+50% mining).' }),

  // ---------------------------------------------------------------- Verdant Brood (race 1)
  build(1, 'b_pit', 'pit', 'Spawns Thornlings and Spitters. Unlocks the Den, the Grove and the Thorn Spire.'),
  build(1, 'b_den', 'den', 'Spawns Stalkers. Needs a Spawning Pit. Unlocks the Bramble Thicket.'),
  build(1, 'b_grove', 'grove', 'Spawns Root Shamans. Needs a Spawning Pit. Unlocks the Wasp Nest.'),
  build(1, 'b_thicket', 'thicket', 'Grows Bramblehulks. Needs a Stalker Den.'),
  build(1, 'b_nest', 'nest', 'Hatches Wasp Clouds. Needs a Root Grove.'),
  build(1, 'b_spire', 'spire', 'A spine tower that shoots ground and air within 6 tiles.'),
  train(1, 'brood', 'Thornling Brood', [['thornling', 4]], '4 Thornlings: cheap, fast swarm.'),
  train(1, 'spitters', 'Spitter Clutch', [['spitter', 3]], '3 Spitters. Ranged; they hit fliers.'),
  train(1, 'swarm', 'Endless Swarm', [['thornling', 6], ['spitter', 2]], '6 Thornlings and 2 Spitters.'),
  train(1, 'stalkers', 'Stalker Pack', [['stalker', 2]], '2 Stalkers: stealthed until they strike; hide again after 4s.'),
  train(1, 'shamans', 'Root Shamans', [['shaman', 2]], '2 Root Shamans, who heal the most wounded ally in range.'),
  train(1, 'hulk', 'Bramblehulk', [['bramblehulk', 1]], 'A Bramblehulk: huge and armoured; hurts what strikes it in melee.'),
  train(1, 'hive', 'Wasp Hive', [['wasps', 3]], '3 Wasp Clouds: a flying swarm.'),
  C({ id: 'glands', race: 1, type: 'research', name: 'Adrenal Glands', ore: 100, aether: 50, req: [{ bldg: 'pit' }], fx: [{ op: 'research', tag: 'swarm', atk: 2 }],
    text: 'Research: your swarm deals +2 damage for the rest of the match.' }),
  C({ id: 'hide', race: 1, type: 'research', name: 'Thick Hide', ore: 150, aether: 100, req: [{ bldg: 'den' }], fx: [{ op: 'research', tag: 'beast', armor: 1, hp: 15 }],
    text: 'Research: your beasts gain +1 armour and +15 health.' }),
  C({ id: 'frenzy', race: 1, name: 'Frenzy', ore: 25, req: [{ tag: 'swarm', n: 6 }],
    fx: [{ op: 'status', s: 'rage', dur: 6, tag: 'swarm' }, { op: 'status', s: 'haste', dur: 6, tag: 'swarm' }], text: 'Your swarm gains Rage and Haste for 6s.' }),
  C({ id: 'entangle', race: 1, name: 'Entangle', aether: 50, target: 'point', req: [{ tag: 'caster', n: 1 }],
    fx: [{ op: 'hex', s: 'stun', dur: 3, radius: 2.5 }], text: 'Your shamans root enemies within 2.5 tiles: stunned for 3s.' }),
  C({ id: 'acid', race: 1, name: 'Acid Rain', aether: 50, target: 'point', req: [{ tag: 'ranged', n: 3 }],
    fx: [{ op: 'hex', s: 'burn', dur: 6, radius: 2.5 }, { op: 'strike', dmg: 15, radius: 2.5 }], text: 'Your spitters drench an area: 15 damage and Burning for 6s within 2.5 tiles.' }),
  C({ id: 'hivemind', race: 1, type: 'meta', name: 'Hive Mind', ap: 0, req: [{ tag: 'swarm', n: 8 }],
    fx: [{ op: 'actions', n: 1 }, { op: 'draw', n: 1 }], text: 'Free. +1 action and draw a card.' }),
  C({ id: 'devour', race: 1, type: 'meta', name: 'Devour the Weak', ap: 0, req: [{ tag: 'swarm', n: 4 }],
    fx: [{ op: 'sacrifice', tag: 'swarm', n: 4, ore: 40 }], text: 'Free. Your 4 weakest swarm units are recycled: +40 ore each.' }),

  // ---------------------------------------------------------------- Hollow Court (race 2)
  build(2, 'b_forge', 'forge', 'Shapes Husks and Sentinels. Unlocks the Lantern Spire, the Athenaeum and the Obelisk.'),
  build(2, 'b_lantern', 'lantern', 'Lights Lantern Wisps. Needs a Soul Forge. Unlocks the Shadow Gate.'),
  build(2, 'b_athenaeum', 'athenaeum', 'Teaches Arcanists. Needs a Soul Forge.'),
  build(2, 'b_gate', 'gate', 'Calls Shades. Needs a Lantern Spire.'),
  build(2, 'b_vault', 'vault', 'Wakes Colossi. Needs an Athenaeum and a Shadow Gate.'),
  build(2, 'b_obelisk', 'obelisk', 'A warding tower that shoots ground and air within 6 tiles.'),
  train(2, 'husks', 'Husk Cohort', [['husk', 3]], '3 Husks: sturdy stone infantry.'),
  train(2, 'sentinels', 'Sentinels', [['sentinel', 2]], '2 Sentinels: armoured ranged constructs.'),
  train(2, 'wisps', 'Lantern Wisps', [['wisp', 3]], '3 Lantern Wisps: flying casters that shoot.'),
  train(2, 'shades', 'Shade Pair', [['shade', 2]], '2 Shades: stealthed assassins.'),
  train(2, 'arcanists', 'Arcanists', [['arcanist', 2]], '2 Arcanists: long-range splash casters.'),
  train(2, 'colossus', 'Waken Colossus', [['colossus', 1]], 'A Colossus: slow, enormous, double damage to buildings.'),
  C({ id: 'reassemble', race: 2, type: 'train', name: 'Reassemble', ore: 120, req: [{ bldg: 'forge' }, { tag: 'construct', n: 1 }],
    fx: [{ op: 'train', unit: 'husk', n: 2 }, { op: 'heal', pct: 25, tag: 'construct' }], text: '2 Husks; your constructs on the field heal 25%.' }),
  C({ id: 'runes', race: 2, type: 'research', name: 'Runic Plating', ore: 150, aether: 100, req: [{ bldg: 'forge' }], fx: [{ op: 'research', tag: 'construct', armor: 2 }],
    text: 'Research: your constructs gain +2 armour.' }),
  C({ id: 'focus', race: 2, type: 'research', name: 'Arcane Focus', ore: 100, aether: 100, req: [{ bldg: 'athenaeum' }], fx: [{ op: 'research', tag: 'caster', atk: 4 }],
    text: 'Research: your casters deal +4 damage.' }),
  C({ id: 'barrage', race: 2, name: 'Arcane Barrage', aether: 75, target: 'point', req: [{ tag: 'caster', n: 2 }],
    fx: [{ op: 'strike', dmg: 70, radius: 2 }], text: 'Your casters strike as one: 70 damage within 2 tiles.' }),
  C({ id: 'veil', race: 2, name: 'Veil of Dusk', aether: 50, req: [{ tag: 'spirit', n: 2 }],
    fx: [{ op: 'status', s: 'veil', dur: 4 }], text: 'Your spirits veil the army for 4s: enemies cannot target it.' }),
  C({ id: 'fog', race: 2, name: 'Mind Fog', aether: 50, target: 'point', req: [{ tag: 'flying', n: 2 }],
    fx: [{ op: 'hex', s: 'slow', dur: 8, radius: 3 }], text: 'Your wisps spread fog: enemies within 3 tiles are Slowed for 8s.' }),
  C({ id: 'echo', race: 2, type: 'meta', name: 'Echo', ap: 0, fx: [{ op: 'echo' }],
    text: 'Free. Your next card resolves twice (and costs twice) for one action.' }),
  C({ id: 'foresight', race: 2, type: 'meta', name: 'Foresight', ap: 0, fx: [{ op: 'draftMore', n: 2 }, { op: 'draw', n: 1 }],
    text: 'Free. Draw a card; next round, draft from 2 extra choices.' }),

  // ---------------------------------------------------------------- Generic (race -1)
  C({ id: 'multitask', race: -1, type: 'meta', name: 'Multitask', ap: 0, fx: [{ op: 'actions', n: 2 }],
    text: 'Free. +2 actions this round: give more orders at once.' }),
  C({ id: 'workers', race: -1, type: 'train', name: 'Train Workers', fx: [{ op: 'workers', n: 3 }],
    text: 'Your town halls train 3 workers. Workers mine on their own.' }),
  C({ id: 'expand', race: -1, type: 'build', name: 'Expand', target: 'base', fx: [{ op: 'expand' }],
    text: 'A worker raises a new town hall at a free base. More minerals, more income.' }),
  C({ id: 'attack', race: -1, type: 'order', name: 'Attack!', target: 'point', req: [{ units: 1 }], fx: [{ op: 'order', order: O.ATTACK }],
    text: 'Your army attacks towards the target, then on to the nearest enemy building. New units join.' }),
  C({ id: 'fallback', race: -1, type: 'order', name: 'Fall Back', req: [{ units: 1 }], fx: [{ op: 'order', order: O.DEFEND }, { op: 'heal', pct: 10 }],
    text: 'Your army returns to defend your bases (and heals 10%).' }),
];

export const CARD_BY_ID = Object.fromEntries(CARDS.map((c) => [c.id, c.idx]));
export const raceCards = (race) => CARDS.filter((c) => c.race === race).map((c) => c.idx);
export const GENERIC = raceCards(-1);

/** Each race's starting deck (12 cards). */
export const STARTERS = [
  ['b_barracks', 'b_barracks', 'pikes', 'pikes', 'xbows', 'workers', 'workers', 'expand', 'attack', 'attack', 'fallback', 'multitask'],
  ['b_pit', 'b_pit', 'brood', 'brood', 'spitters', 'workers', 'workers', 'expand', 'attack', 'attack', 'fallback', 'multitask'],
  ['b_forge', 'b_forge', 'husks', 'husks', 'sentinels', 'workers', 'workers', 'expand', 'attack', 'attack', 'fallback', 'multitask'],
].map((d) => d.map((k) => CARD_BY_ID[k]));

/** Draft pool for a race: its 20 cards twice, and the generic ones once. */
export function draftPool(race) {
  return [...raceCards(race), ...raceCards(race), ...GENERIC];
}
