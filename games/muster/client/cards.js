// Muster cards: the orders a commander can give. 20 per race and 6 generic,
// as data. Nothing appears from thin air: building cards send a worker to
// raise a structure, training cards queue a squad at a building (it takes
// time during the battle), and both are paid with the ore and aether your
// workers mine. No card asks for a target: each one says what it does and the
// logic picks the place by fixed rules. A card also takes an action (ap,
// default 1); you have 2 a round, and free cards (ap 0) take none.
//
// Requirements (req), checked when the card resolves:
//   {bldg}       you have that building finished (tech prerequisites)
//   {tag, n}     you field at least n units with that capability
//   {units: n}   you field at least n army units
// A card that fails when it resolves fizzles: nothing is spent.
//
// Effects (op):
//   build {bldg}         a worker raises it in the first of your zones with a free slot (main first)
//   expand               a worker raises a town hall in the free base zone nearest your main
//   train {unit, n}      a squad of n queued at the least busy building that trains it
//   workers {n}          workers queued at your town halls
//   research {tag?, atk?, armor?, hp?}   permanent, for current and future units
//   attack               every army squad marches on the nearest zone you know holds enemy buildings
//   fallback {pct}       every army squad marches home (to your town hall zone nearest the enemy), healing pct%
//   raid {tag}           your squads with the tag raid the enemy zone you know has workers and the fewest defenders
//   scout {from, route}  one unit (a worker, or one with the tag `from`) walks the route, seeing every zone:
//                        'enemy' (to the enemy main and back), 'sweep' (every base zone, then home)
//   watch {from, n}      units with the tag `from` (or workers) stand hidden in the n zones nearest the enemy you do not hold
//   reveal               you see the whole map for this battle
//   status {s, dur, tag?, amt?}   a status on your squads (shield: amt absorbed per unit)
//   strike {dmg, tag?, bldg?}     in the zone where your units with the tag fight the most enemies:
//                                 dmg to every enemy unit there (no armour), bldg to every building
//   hex {s, dur, tag?}   a status on the enemy squads in that zone
//   heal {pct, tag?}     heal your squads by % of their health
//   draw {n}, actions {n}, echo, draftMore {n}

import { UNITS, BUILDINGS } from './defs.js';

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
  return Object.freeze({ idx: cardIdx++, ap: 1, req: [], type: 'tactic', ore, aether, ...o });
}
const build = (race, id, bldg, text) => C({ id, race, type: 'build', name: `Build ${BUILDINGS[bldg].name}`,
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
  build(0, 'b_watchtower', 'watchtower', 'A tower: shoots into its zone, detects stealth and sees the zones next to it.'),
  train(0, 'pikes', 'Levy Pikemen', [['pikeman', 3]], 'A squad of 3 Pikemen. Double damage against mounted units.'),
  train(0, 'xbows', 'Crossbow Company', [['crossbow', 3]], 'A squad of 3 Crossbowmen. Ranged; they shoot fliers.'),
  train(0, 'combined', 'Combined Arms', [['pikeman', 2], ['crossbow', 2]], 'A squad of 2 Pikemen and one of 2 Crossbowmen.'),
  train(0, 'knights', 'Knightly Oath', [['knight', 2]], '2 Knights: armoured, mounted, march 3 zones a round.'),
  train(0, 'chaplains', 'Ordain Chaplains', [['chaplain', 2]], '2 Chaplains: heal your wounded in their zone; they detect stealth.'),
  train(0, 'trebuchet', 'Siege Train', [['trebuchet', 1]], 'A Trebuchet: heavy splash, 2.5× against buildings. Slow; cannot hit fliers.'),
  train(0, 'gryphons', 'Gryphon Wing', [['gryphon', 2]], '2 Gryphon Riders: flying cavalry, 3 zones a round.'),
  C({ id: 'drill', race: 0, type: 'research', name: 'Drill Regimen', ore: 100, aether: 50, req: [{ bldg: 'barracks' }], fx: [{ op: 'research', tag: 'infantry', atk: 3 }],
    text: 'Research: your infantry deal +3 damage for the rest of the match.' }),
  C({ id: 'plate', race: 0, type: 'research', name: 'Forge Plate', ore: 150, aether: 100, req: [{ bldg: 'stable' }], fx: [{ op: 'research', armor: 1 }],
    text: 'Research: all your units gain +1 armour.' }),
  C({ id: 'shieldwall', race: 0, name: 'Shield Wall', ore: 25, req: [{ tag: 'infantry', n: 4 }],
    fx: [{ op: 'status', s: 'shield', amt: 40, dur: 10, tag: 'infantry' }], text: 'Your infantry raise shields: each absorbs 40 damage this battle.' }),
  C({ id: 'volley', race: 0, name: 'Volley', aether: 25, req: [{ tag: 'ranged', n: 3 }],
    fx: [{ op: 'strike', dmg: 35, tag: 'ranged' }], text: 'Where your archers fight the most enemies: 35 damage to every enemy unit there.' }),
  C({ id: 'bombard', race: 0, name: 'Bombardment', aether: 50, req: [{ tag: 'siege', n: 1 }],
    fx: [{ op: 'strike', dmg: 60, tag: 'siege', bldg: 300 }], text: 'Where your siege engines fight: 60 damage to every enemy unit and 300 to every building.' }),
  C({ id: 'outriders', race: 0, type: 'scout', name: 'Outriders', req: [{ tag: 'mounted', n: 1 }], fx: [{ op: 'scout', from: 'mounted', route: 'sweep' }],
    text: 'A rider sweeps every base on the map and comes back: you see each zone as it passes.' }),
  C({ id: 'council', race: 0, type: 'meta', name: 'War Council', ap: 0, fx: [{ op: 'actions', n: 1 }, { op: 'draw', n: 1 }],
    text: 'Free. +1 action and draw a card.' }),

  // ---------------------------------------------------------------- Verdant Brood (race 1)
  build(1, 'b_pit', 'pit', 'Spawns Thornlings and Spitters. Unlocks the Den, the Grove and the Thorn Spire.'),
  build(1, 'b_den', 'den', 'Spawns Stalkers. Needs a Spawning Pit. Unlocks the Bramble Thicket.'),
  build(1, 'b_grove', 'grove', 'Spawns Root Shamans. Needs a Spawning Pit. Unlocks the Wasp Nest.'),
  build(1, 'b_thicket', 'thicket', 'Grows Bramblehulks. Needs a Stalker Den.'),
  build(1, 'b_nest', 'nest', 'Hatches Wasp Clouds. Needs a Root Grove.'),
  build(1, 'b_spire', 'spire', 'A spine tower: shoots into its zone, detects stealth and sees the zones next to it.'),
  train(1, 'brood', 'Thornling Brood', [['thornling', 4]], 'A squad of 4 Thornlings: cheap, fast swarm.'),
  train(1, 'spitters', 'Spitter Clutch', [['spitter', 3]], 'A squad of 3 Spitters. Ranged; they hit fliers.'),
  train(1, 'swarm', 'Endless Swarm', [['thornling', 6], ['spitter', 2]], '6 Thornlings and 2 Spitters.'),
  train(1, 'stalkers', 'Stalker Pack', [['stalker', 2]], '2 Stalkers: stealthed, 3 zones a round. Unseen and unhittable without a detector.'),
  train(1, 'shamans', 'Root Shamans', [['shaman', 2]], '2 Root Shamans: heal your wounded in their zone; they detect stealth.'),
  train(1, 'hulk', 'Bramblehulk', [['bramblehulk', 1]], 'A Bramblehulk: huge and armoured; hurts what strikes it in melee. Slow.'),
  train(1, 'hive', 'Wasp Hive', [['wasps', 3]], '3 Wasp Clouds: a flying swarm, 3 zones a round.'),
  C({ id: 'glands', race: 1, type: 'research', name: 'Adrenal Glands', ore: 100, aether: 50, req: [{ bldg: 'pit' }], fx: [{ op: 'research', tag: 'swarm', atk: 2 }],
    text: 'Research: your swarm deals +2 damage for the rest of the match.' }),
  C({ id: 'hide', race: 1, type: 'research', name: 'Thick Hide', ore: 150, aether: 100, req: [{ bldg: 'den' }], fx: [{ op: 'research', tag: 'beast', armor: 1, hp: 15 }],
    text: 'Research: your beasts gain +1 armour and +15 health.' }),
  C({ id: 'frenzy', race: 1, name: 'Frenzy', ore: 25, req: [{ tag: 'swarm', n: 6 }],
    fx: [{ op: 'status', s: 'rage', dur: 6, tag: 'swarm' }, { op: 'status', s: 'haste', dur: 6, tag: 'swarm' }], text: 'Your swarm gains Rage and Haste for 6s.' }),
  C({ id: 'acid', race: 1, name: 'Acid Rain', aether: 50, req: [{ tag: 'ranged', n: 3 }],
    fx: [{ op: 'strike', dmg: 15, tag: 'ranged' }, { op: 'hex', s: 'burn', dur: 6, tag: 'ranged' }], text: 'Where your spitters fight the most enemies: 15 damage to each, and Burning for 6s.' }),
  C({ id: 'stalkraid', race: 1, type: 'order', name: 'Night Hunt', req: [{ tag: 'stealth', n: 1 }], fx: [{ op: 'raid', tag: 'stealth' }],
    text: 'Your stalkers raid the enemy base you know has workers and the fewest defenders.' }),
  C({ id: 'eyes', race: 1, type: 'scout', name: 'Burrowed Eyes', ore: 50, fx: [{ op: 'watch', from: 'worker', n: 2 }],
    text: 'Two drones burrow, hidden, in the 2 zones nearest the enemy that you do not hold: you see them every moment until found.' }),
  C({ id: 'hivemind', race: 1, type: 'meta', name: 'Hive Mind', ap: 0, req: [{ tag: 'swarm', n: 8 }],
    fx: [{ op: 'actions', n: 1 }, { op: 'draw', n: 1 }], text: 'Free. +1 action and draw a card.' }),

  // ---------------------------------------------------------------- Hollow Court (race 2)
  build(2, 'b_forge', 'forge', 'Shapes Husks and Sentinels. Unlocks the Lantern Spire, the Athenaeum and the Obelisk.'),
  build(2, 'b_lantern', 'lantern', 'Lights Lantern Wisps. Needs a Soul Forge. Unlocks the Shadow Gate.'),
  build(2, 'b_athenaeum', 'athenaeum', 'Teaches Arcanists. Needs a Soul Forge.'),
  build(2, 'b_gate', 'gate', 'Calls Shades. Needs a Lantern Spire.'),
  build(2, 'b_vault', 'vault', 'Wakes Colossi. Needs an Athenaeum and a Shadow Gate.'),
  build(2, 'b_obelisk', 'obelisk', 'A warding tower: shoots into its zone, detects stealth and sees the zones next to it.'),
  train(2, 'husks', 'Husk Cohort', [['husk', 3]], 'A squad of 3 Husks: sturdy stone infantry.'),
  train(2, 'sentinels', 'Sentinels', [['sentinel', 2]], '2 Sentinels: armoured ranged constructs. Slow.'),
  train(2, 'wisps', 'Lantern Wisps', [['wisp', 3]], '3 Lantern Wisps: flying casters that shoot; they detect stealth.'),
  train(2, 'shades', 'Shade Pair', [['shade', 2]], '2 Shades: stealthed assassins, 3 zones a round.'),
  train(2, 'arcanists', 'Arcanists', [['arcanist', 2]], '2 Arcanists: splash casters; they detect stealth.'),
  train(2, 'colossus', 'Waken Colossus', [['colossus', 1]], 'A Colossus: enormous, splash, double damage to buildings. Slow.'),
  C({ id: 'reassemble', race: 2, type: 'train', name: 'Reassemble', ore: 120, req: [{ bldg: 'forge' }, { tag: 'construct', n: 1 }],
    fx: [{ op: 'train', unit: 'husk', n: 2 }, { op: 'heal', pct: 25, tag: 'construct' }], text: '2 Husks; your constructs on the field heal 25%.' }),
  C({ id: 'runes', race: 2, type: 'research', name: 'Runic Plating', ore: 150, aether: 100, req: [{ bldg: 'forge' }], fx: [{ op: 'research', tag: 'construct', armor: 2 }],
    text: 'Research: your constructs gain +2 armour.' }),
  C({ id: 'focus', race: 2, type: 'research', name: 'Arcane Focus', ore: 100, aether: 100, req: [{ bldg: 'athenaeum' }], fx: [{ op: 'research', tag: 'caster', atk: 4 }],
    text: 'Research: your casters deal +4 damage.' }),
  C({ id: 'barrage', race: 2, name: 'Arcane Barrage', aether: 75, req: [{ tag: 'caster', n: 2 }],
    fx: [{ op: 'strike', dmg: 60, tag: 'caster' }], text: 'Where your casters fight the most enemies: 60 damage to every enemy unit there.' }),
  C({ id: 'veil', race: 2, name: 'Veil of Dusk', aether: 50, req: [{ tag: 'spirit', n: 2 }],
    fx: [{ op: 'status', s: 'veil', dur: 4 }], text: 'Your army is veiled for 4s: nothing can hit it.' }),
  C({ id: 'foresight', race: 2, type: 'scout', name: 'Foresight', ap: 0, aether: 50, fx: [{ op: 'reveal' }],
    text: 'Free. You see the whole map for this battle.' }),
  C({ id: 'lanterns', race: 2, type: 'scout', name: 'Lantern Watch', req: [{ tag: 'flying', n: 1 }], fx: [{ op: 'watch', from: 'flying', n: 3 }],
    text: 'Up to 3 wisps float to the 3 zones nearest the enemy that you do not hold, and watch.' }),
  C({ id: 'echo', race: 2, type: 'meta', name: 'Echo', ap: 0, fx: [{ op: 'echo' }],
    text: 'Free. Your next card resolves twice (and costs twice) for one action.' }),

  // ---------------------------------------------------------------- Generic (race -1)
  C({ id: 'multitask', race: -1, type: 'meta', name: 'Multitask', ap: 0, fx: [{ op: 'actions', n: 2 }],
    text: 'Free. +2 actions this round: give more orders at once.' }),
  C({ id: 'workers', race: -1, type: 'train', name: 'Train Workers', fx: [{ op: 'workers', n: 3 }],
    text: 'Your town halls train 3 workers. Workers mine on their own and move to bases with room.' }),
  C({ id: 'expand', race: -1, type: 'build', name: 'Expand', fx: [{ op: 'expand' }],
    text: 'A worker raises a town hall in the free base nearest your main. More minerals, more income.' }),
  C({ id: 'scout', race: -1, type: 'scout', name: 'Scout', fx: [{ op: 'scout', from: 'worker', route: 'enemy' }],
    text: 'A worker runs to the enemy main and back: you see every zone it passes. It may not come back.' }),
  C({ id: 'attack', race: -1, type: 'order', name: 'Attack!', req: [{ units: 1 }], fx: [{ op: 'attack' }],
    text: 'Your army marches on the nearest zone you know holds enemy buildings, fighting through what it meets.' }),
  C({ id: 'fallback', race: -1, type: 'order', name: 'Fall Back', req: [{ units: 1 }], fx: [{ op: 'fallback', pct: 10 }],
    text: 'Your army marches home to your forward town hall, without stopping, and heals 10%.' }),
];

export const CARD_BY_ID = Object.fromEntries(CARDS.map((c) => [c.id, c.idx]));
export const raceCards = (race) => CARDS.filter((c) => c.race === race).map((c) => c.idx);
export const GENERIC = raceCards(-1);

/** Each race's starting deck (12 cards). */
export const STARTERS = [
  ['b_barracks', 'b_barracks', 'pikes', 'pikes', 'xbows', 'workers', 'workers', 'expand', 'scout', 'attack', 'fallback', 'multitask'],
  ['b_pit', 'b_pit', 'brood', 'brood', 'spitters', 'workers', 'workers', 'expand', 'scout', 'attack', 'fallback', 'multitask'],
  ['b_forge', 'b_forge', 'husks', 'husks', 'sentinels', 'workers', 'workers', 'expand', 'scout', 'attack', 'fallback', 'multitask'],
].map((d) => d.map((k) => CARD_BY_ID[k]));

/** Draft pool for a race: its 20 cards twice, and the generic ones once. */
export function draftPool(race) {
  return [...raceCards(race), ...raceCards(race), ...GENERIC];
}
