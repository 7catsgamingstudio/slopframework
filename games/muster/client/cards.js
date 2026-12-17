// Muster cards: 20 per race and 5 generic, as data. A card has an energy cost,
// an action cost (ap, default 1), optional requirements (req) checked against
// your army when it resolves, an optional map target, and a list of effects
// (fx) run in order by the sim (sim.js applyEffect).
//
// Requirements:
//   {tag, n}     you field at least n living units with that tag
//   {units: n}   you field at least n units
//   {shrines: n} you hold at least n shrines
// A card whose requirement fails when it resolves fizzles: it goes back to
// your hand and its energy and action are refunded.
//
// Effects (op):
//   summon {unit, n, at?: 'point'}      units appear at your keep (or at the target, near your army)
//   order {order, tag?}                 orders for your units (and, with no tag, for new ones too)
//   status {s, dur, tag?, amt?}         a status on your units (shield: amt absorbs damage)
//   hex {s, dur, radius?}               a status on enemy units near the target (or all)
//   strike {dmg, radius}                damage to enemy units near the target (ignores armour)
//   heal {pct, tag?}                    heal your units by % of their health
//   draw {n}, energy {n}, energyNext {n}, actions {n}
//   repair {n}, tithe {n}               heal / damage your keep
//   upgrade {tag?, atk?, armor?, hp?}   permanent, for current and future units
//   reveal {dur}                        enemy stealth and veils fail
//   echo                                the next card you play resolves twice
//   discount {n}                        your next unit card costs n less
//   sacrifice {tag, n, energy}          your n weakest units with the tag perish; gain energy each
//   restealth {tag?}                    your stealth units vanish again
//   draftMore {n}                       more draft choices next round

import { ORDERS } from './defs.js';

const O = ORDERS;
let cardIdx = 0;
const C = (o) => Object.freeze({ idx: cardIdx++, ap: 1, req: [], target: 'none', type: 'tactic', ...o });

export const CARDS = [
  // ---------------------------------------------------------------- Ironbound Legion (race 0)
  C({ id: 'levy', race: 0, type: 'unit', name: 'Militia Levy', cost: 1, fx: [{ op: 'summon', unit: 'pikeman', n: 1 }, { op: 'summon', unit: 'crossbow', n: 1 }],
    text: 'Summon a Pikeman and a Crossbowman.' }),
  C({ id: 'pikes', race: 0, type: 'unit', name: 'Muster Pikemen', cost: 2, fx: [{ op: 'summon', unit: 'pikeman', n: 3 }],
    text: 'Summon 3 Pikemen. Double damage against mounted units.' }),
  C({ id: 'xbows', race: 0, type: 'unit', name: 'Crossbow Line', cost: 2, fx: [{ op: 'summon', unit: 'crossbow', n: 2 }],
    text: 'Summon 2 Crossbowmen. Ranged; can shoot fliers.' }),
  C({ id: 'knights', race: 0, type: 'unit', name: 'Knightly Oath', cost: 3, fx: [{ op: 'summon', unit: 'knight', n: 2 }],
    text: 'Summon 2 Knights: fast, armored, mounted.' }),
  C({ id: 'trebuchet', race: 0, type: 'unit', name: 'Raise Trebuchet', cost: 4, fx: [{ op: 'summon', unit: 'trebuchet', n: 1 }],
    text: 'Summon a Trebuchet: long range splash, triple damage to keeps. Cannot hit fliers.' }),
  C({ id: 'chaplain', race: 0, type: 'unit', name: 'Field Chaplain', cost: 2, fx: [{ op: 'summon', unit: 'chaplain', n: 1 }],
    text: 'Summon a Chaplain who heals the most wounded ally in range.' }),
  C({ id: 'gryphons', race: 0, type: 'unit', name: 'Gryphon Eyrie', cost: 4, fx: [{ op: 'summon', unit: 'gryphon', n: 2 }],
    text: 'Summon 2 Gryphon Riders: flying, mounted. Only ranged units and fliers can hit them.' }),
  C({ id: 'shieldwall', race: 0, name: 'Shield Wall', cost: 1, req: [{ tag: 'infantry', n: 3 }],
    fx: [{ op: 'status', s: 'shield', amt: 40, dur: 10, tag: 'infantry' }, { op: 'order', order: O.HOLD, tag: 'infantry' }],
    text: 'Your infantry hold their ground and gain a 40 shield for 10s.' }),
  C({ id: 'lance', race: 0, name: 'Lance Charge', cost: 2, req: [{ tag: 'mounted', n: 1 }],
    fx: [{ op: 'status', s: 'haste', dur: 6, tag: 'mounted' }, { op: 'status', s: 'rage', dur: 6, tag: 'mounted' }, { op: 'order', order: O.ADVANCE, tag: 'mounted' }],
    text: 'Mounted units advance with Haste and Rage for 6s.' }),
  C({ id: 'bombard', race: 0, name: 'Bombardment', cost: 3, target: 'point', req: [{ tag: 'siege', n: 1 }],
    fx: [{ op: 'strike', dmg: 80, radius: 2 }],
    text: 'Your siege engines shell an area: 80 damage to enemies within 2 tiles.' }),
  C({ id: 'volley', race: 0, name: 'Volley', cost: 2, target: 'point', req: [{ tag: 'ranged', n: 2 }],
    fx: [{ op: 'strike', dmg: 40, radius: 2.5 }],
    text: 'Your archers loose together: 40 damage to enemies within 2.5 tiles.' }),
  C({ id: 'mending', race: 0, name: 'Prayer of Mending', cost: 2, req: [{ tag: 'healer', n: 1 }],
    fx: [{ op: 'heal', pct: 35 }],
    text: 'Heal all your units by 35% of their health.' }),
  C({ id: 'raid', race: 0, name: 'Gryphon Raid', cost: 2, req: [{ tag: 'flying', n: 1 }],
    fx: [{ op: 'status', s: 'hunt', dur: 12, tag: 'flying' }, { op: 'status', s: 'rage', dur: 6, tag: 'flying' }],
    text: 'Your fliers hunt the enemy back line (ranged, casters, siege) anywhere on the field for 12s.' }),
  C({ id: 'drill', race: 0, name: 'Drill Sergeant', cost: 2, fx: [{ op: 'upgrade', tag: 'infantry', atk: 3 }],
    text: 'Permanent: your infantry deal +3 damage.' }),
  C({ id: 'plate', race: 0, name: 'Forge Plate', cost: 3, fx: [{ op: 'upgrade', armor: 1 }],
    text: 'Permanent: all your units gain +1 armor.' }),
  C({ id: 'holdline', race: 0, type: 'order', name: 'Hold the Line', cost: 0, fx: [{ op: 'order', order: O.HOLD }, { op: 'draw', n: 1 }],
    text: 'All units hold their position. Draw a card.' }),
  C({ id: 'banner', race: 0, type: 'order', name: 'Rally Banner', cost: 1, target: 'point',
    fx: [{ op: 'order', order: O.RALLY }, { op: 'status', s: 'rage', dur: 5 }],
    text: 'All units rally to the banner and gain Rage for 5s.' }),
  C({ id: 'council', race: 0, type: 'meta', name: 'War Council', cost: 0, ap: 0, fx: [{ op: 'discount', n: 2 }],
    text: 'Free action. Your next unit card this round costs 2 less.' }),
  C({ id: 'requisition', race: 0, type: 'meta', name: 'Requisition', cost: 0, fx: [{ op: 'energyNext', n: 3 }],
    text: 'Gain 3 energy next round.' }),
  C({ id: 'masonry', race: 0, name: 'Mortar and Stone', cost: 2, fx: [{ op: 'repair', n: 400 }],
    text: 'Repair your keep by 400.' }),

  // ---------------------------------------------------------------- Verdant Brood (race 1)
  C({ id: 'brood', race: 1, type: 'unit', name: 'Thornling Brood', cost: 1, fx: [{ op: 'summon', unit: 'thornling', n: 3 }],
    text: 'Summon 3 Thornlings: fast, weak swarm.' }),
  C({ id: 'spitters', race: 1, type: 'unit', name: 'Spitter Nest', cost: 2, fx: [{ op: 'summon', unit: 'spitter', n: 2 }],
    text: 'Summon 2 Spitters. Ranged; can hit fliers.' }),
  C({ id: 'hulk', race: 1, type: 'unit', name: 'Bramblehulk', cost: 3, fx: [{ op: 'summon', unit: 'bramblehulk', n: 1 }],
    text: 'Summon a Bramblehulk: huge, armored, hurts whatever strikes it in melee.' }),
  C({ id: 'stalkers', race: 1, type: 'unit', name: 'Stalker Pack', cost: 3, fx: [{ op: 'summon', unit: 'stalker', n: 2 }],
    text: 'Summon 2 Stalkers. Stealthed until they strike; hide again after 4s out of combat.' }),
  C({ id: 'shaman', race: 1, type: 'unit', name: 'Root Shaman', cost: 2, fx: [{ op: 'summon', unit: 'shaman', n: 1 }],
    text: 'Summon a Root Shaman who heals the most wounded ally in range.' }),
  C({ id: 'hive', race: 1, type: 'unit', name: 'Wasp Hive', cost: 2, fx: [{ op: 'summon', unit: 'wasps', n: 3 }],
    text: 'Summon 3 Wasp Clouds: flying swarm.' }),
  C({ id: 'swarm', race: 1, type: 'unit', name: 'Endless Swarm', cost: 4, fx: [{ op: 'summon', unit: 'thornling', n: 5 }, { op: 'summon', unit: 'wasps', n: 2 }],
    text: 'Summon 5 Thornlings and 2 Wasp Clouds.' }),
  C({ id: 'tunnel', race: 1, type: 'unit', name: 'Tunnel Ambush', cost: 3, target: 'point', req: [{ units: 1 }],
    fx: [{ op: 'summon', unit: 'stalker', n: 2, at: 'point' }],
    text: 'Summon 2 Stalkers at the target, within 4 tiles of your units, keep or shrines.' }),
  C({ id: 'frenzy', race: 1, name: 'Frenzy', cost: 2, req: [{ tag: 'swarm', n: 4 }],
    fx: [{ op: 'status', s: 'rage', dur: 6, tag: 'swarm' }, { op: 'status', s: 'haste', dur: 6, tag: 'swarm' }],
    text: 'Your swarm gains Rage and Haste for 6s.' }),
  C({ id: 'ambush', race: 1, name: 'Lie in Wait', cost: 1, req: [{ tag: 'stealth', n: 1 }],
    fx: [{ op: 'restealth', tag: 'stealth' }, { op: 'status', s: 'rage', dur: 8, tag: 'stealth' }],
    text: 'Your stealth units vanish again and gain Rage for 8s.' }),
  C({ id: 'entangle', race: 1, name: 'Entangle', cost: 2, target: 'point', req: [{ tag: 'caster', n: 1 }],
    fx: [{ op: 'hex', s: 'stun', dur: 3, radius: 2.5 }],
    text: 'Roots seize enemies within 2.5 tiles: stunned for 3s.' }),
  C({ id: 'acid', race: 1, name: 'Acid Rain', cost: 3, target: 'point', req: [{ tag: 'ranged', n: 2 }],
    fx: [{ op: 'hex', s: 'burn', dur: 6, radius: 2.5 }, { op: 'strike', dmg: 15, radius: 2.5 }],
    text: 'Your spitters drench an area: 15 damage and Burning for 6s within 2.5 tiles.' }),
  C({ id: 'regrowth', race: 1, name: 'Regrowth', cost: 1, req: [{ tag: 'healer', n: 1 }],
    fx: [{ op: 'heal', pct: 30 }],
    text: 'Heal all your units by 30% of their health.' }),
  C({ id: 'hide', race: 1, name: 'Thick Hide', cost: 2, fx: [{ op: 'upgrade', tag: 'beast', armor: 1, hp: 15 }],
    text: 'Permanent: your beasts gain +1 armor and +15 health.' }),
  C({ id: 'scent', race: 1, type: 'order', name: 'Bloodscent', cost: 1, req: [{ tag: 'beast', n: 3 }],
    fx: [{ op: 'order', order: O.ADVANCE }, { op: 'status', s: 'haste', dur: 5, tag: 'beast' }],
    text: 'Everything advances; beasts gain Haste for 5s.' }),
  C({ id: 'hivemind', race: 1, type: 'meta', name: 'Hive Mind', cost: 0, ap: 0, req: [{ tag: 'swarm', n: 6 }],
    fx: [{ op: 'actions', n: 1 }, { op: 'draw', n: 1 }],
    text: 'Free action. +1 action and draw a card.' }),
  C({ id: 'devour', race: 1, type: 'meta', name: 'Devour the Weak', cost: 0, req: [{ tag: 'swarm', n: 3 }],
    fx: [{ op: 'sacrifice', tag: 'swarm', n: 3, energy: 1 }],
    text: 'Your 3 weakest swarm units perish: gain 1 energy for each.' }),
  C({ id: 'growth', race: 1, type: 'meta', name: 'Wild Growth', cost: 1, fx: [{ op: 'energyNext', n: 2 }, { op: 'draw', n: 1 }],
    text: 'Gain 2 energy next round. Draw a card.' }),
  C({ id: 'trail', race: 1, type: 'order', name: 'Pheromone Trail', cost: 1, target: 'point',
    fx: [{ op: 'order', order: O.RALLY }, { op: 'status', s: 'haste', dur: 4 }],
    text: 'All units rally to the target with Haste for 4s.' }),
  C({ id: 'roar', race: 1, name: 'Primal Roar', cost: 3, target: 'point', req: [{ tag: 'armored', n: 1 }],
    fx: [{ op: 'hex', s: 'stun', dur: 1.5, radius: 3 }, { op: 'status', s: 'rage', dur: 6, tag: 'beast' }],
    text: 'Stun enemies within 3 tiles for 1.5s; your beasts gain Rage for 6s.' }),

  // ---------------------------------------------------------------- Hollow Court (race 2)
  C({ id: 'husks', race: 2, type: 'unit', name: 'Husk Cohort', cost: 2, fx: [{ op: 'summon', unit: 'husk', n: 3 }],
    text: 'Summon 3 Husks: sturdy stone infantry.' }),
  C({ id: 'wisps', race: 2, type: 'unit', name: 'Lantern Wisps', cost: 2, fx: [{ op: 'summon', unit: 'wisp', n: 2 }],
    text: 'Summon 2 Lantern Wisps: flying casters that shoot.' }),
  C({ id: 'sentinel', race: 2, type: 'unit', name: 'Sentinel', cost: 3, fx: [{ op: 'summon', unit: 'sentinel', n: 1 }],
    text: 'Summon a Sentinel: armored ranged construct.' }),
  C({ id: 'shades', race: 2, type: 'unit', name: 'Shade Pair', cost: 3, fx: [{ op: 'summon', unit: 'shade', n: 2 }],
    text: 'Summon 2 Shades: stealthed assassins.' }),
  C({ id: 'arcanist', race: 2, type: 'unit', name: 'Arcanist', cost: 2, fx: [{ op: 'summon', unit: 'arcanist', n: 1 }],
    text: 'Summon an Arcanist: long range splash caster.' }),
  C({ id: 'colossus', race: 2, type: 'unit', name: 'Waken Colossus', cost: 5, fx: [{ op: 'summon', unit: 'colossus', n: 1 }],
    text: 'Summon a Colossus: slow, enormous, double damage to keeps.' }),
  C({ id: 'reassemble', race: 2, type: 'unit', name: 'Reassemble', cost: 2, req: [{ tag: 'construct', n: 1 }],
    fx: [{ op: 'summon', unit: 'husk', n: 2 }, { op: 'heal', pct: 20, tag: 'construct' }],
    text: 'Summon 2 Husks; your constructs heal 20%.' }),
  C({ id: 'barrage', race: 2, name: 'Arcane Barrage', cost: 3, target: 'point', req: [{ tag: 'caster', n: 2 }],
    fx: [{ op: 'strike', dmg: 70, radius: 2 }],
    text: '70 damage to enemies within 2 tiles.' }),
  C({ id: 'veil', race: 2, name: 'Veil of Dusk', cost: 2, fx: [{ op: 'status', s: 'veil', dur: 4 }],
    text: 'All your units are veiled for 4s: enemies cannot target them.' }),
  C({ id: 'phase', race: 2, name: 'Phase Step', cost: 1, req: [{ tag: 'stealth', n: 1 }],
    fx: [{ op: 'restealth', tag: 'stealth' }, { op: 'status', s: 'haste', dur: 6, tag: 'stealth' }, { op: 'status', s: 'rage', dur: 6, tag: 'stealth' }],
    text: 'Your stealth units vanish again and gain Haste and Rage for 6s.' }),
  C({ id: 'ward', race: 2, name: 'Warding Glyphs', cost: 2, req: [{ tag: 'construct', n: 2 }],
    fx: [{ op: 'status', s: 'shield', amt: 60, dur: 8 }],
    text: 'All your units gain a 60 shield for 8s.' }),
  C({ id: 'siphon', race: 2, name: 'Siphon', cost: 2, target: 'point', req: [{ tag: 'caster', n: 1 }],
    fx: [{ op: 'strike', dmg: 40, radius: 2 }, { op: 'heal', pct: 15 }],
    text: '40 damage to enemies within 2 tiles; all your units heal 15%.' }),
  C({ id: 'fog', race: 2, name: 'Mind Fog', cost: 2, target: 'point', req: [{ tag: 'flying', n: 2 }],
    fx: [{ op: 'hex', s: 'slow', dur: 8, radius: 3 }],
    text: 'Your wisps spread fog: enemies within 3 tiles are Slowed for 8s.' }),
  C({ id: 'runes', race: 2, name: 'Runic Plating', cost: 3, fx: [{ op: 'upgrade', tag: 'construct', armor: 2 }],
    text: 'Permanent: your constructs gain +2 armor.' }),
  C({ id: 'echo', race: 2, type: 'meta', name: 'Echo', cost: 1, ap: 0, fx: [{ op: 'echo' }],
    text: 'Free action. The next card you play this round resolves twice (one cost).' }),
  C({ id: 'tithe', race: 2, type: 'meta', name: 'Hollow Tithe', cost: 0, ap: 0, fx: [{ op: 'tithe', n: 200 }, { op: 'energy', n: 3 }],
    text: 'Free action. Your keep takes 200 damage; gain 3 energy now.' }),
  C({ id: 'foresight', race: 2, type: 'meta', name: 'Foresight', cost: 1, fx: [{ op: 'draftMore', n: 2 }, { op: 'draw', n: 1 }],
    text: 'Next round, draft from 2 extra choices. Draw a card.' }),
  C({ id: 'gaze', race: 2, name: 'Gaze of the Court', cost: 1, fx: [{ op: 'reveal', dur: 20 }, { op: 'draw', n: 1 }],
    text: 'Enemy stealth and veils fail this battle. Draw a card.' }),
  C({ id: 'lanterns', race: 2, name: 'Soul Lanterns', cost: 2, req: [{ tag: 'flying', n: 2 }],
    fx: [{ op: 'status', s: 'hunt', dur: 12, tag: 'flying' }, { op: 'status', s: 'haste', dur: 6, tag: 'flying' }],
    text: 'Your fliers hunt the enemy back line anywhere on the field for 12s.' }),
  C({ id: 'judgement', race: 2, name: 'Court’s Judgement', cost: 4, target: 'point', req: [{ units: 8 }],
    fx: [{ op: 'strike', dmg: 60, radius: 3 }, { op: 'hex', s: 'stun', dur: 2, radius: 3 }],
    text: '60 damage and a 2s stun to enemies within 3 tiles.' }),

  // ---------------------------------------------------------------- Generic (race -1)
  C({ id: 'multitask', race: -1, type: 'meta', name: 'Multitask', cost: 1, ap: 0, fx: [{ op: 'actions', n: 2 }],
    text: 'Free action. +2 actions this round: play more cards at once.' }),
  C({ id: 'advance', race: -1, type: 'order', name: 'Advance!', cost: 1, fx: [{ op: 'order', order: O.ADVANCE }, { op: 'status', s: 'haste', dur: 3 }],
    text: 'All units advance on the enemy keep, with Haste for 3s.' }),
  C({ id: 'fallback', race: -1, type: 'order', name: 'Fall Back', cost: 1, fx: [{ op: 'order', order: O.RETREAT }, { op: 'heal', pct: 15 }],
    text: 'All units retreat to the keep (where they heal) and heal 15% now.' }),
  C({ id: 'secondwind', race: -1, type: 'meta', name: 'Second Wind', cost: 1, fx: [{ op: 'draw', n: 2 }],
    text: 'Draw 2 cards.' }),
  C({ id: 'seize', race: -1, type: 'order', name: 'Seize the Shrines', cost: 1, fx: [{ op: 'order', order: O.CAPTURE }],
    text: 'All units march on the nearest shrine you do not hold. Shrines give +1 energy each round.' }),
];

export const CARD_BY_ID = Object.fromEntries(CARDS.map((c, i) => [c.id, i]));
export const raceCards = (race) => CARDS.filter((c) => c.race === race).map((c) => c.idx);
export const GENERIC = ['multitask', 'advance', 'fallback', 'secondwind', 'seize'].map((k) => CARD_BY_ID[k]);

/** Each race's starting deck (10 cards). */
export const STARTERS = [
  ['pikes', 'pikes', 'xbows', 'levy', 'levy', 'chaplain', 'advance', 'holdline', 'requisition', 'seize'],
  ['brood', 'brood', 'brood', 'spitters', 'hive', 'shaman', 'advance', 'trail', 'growth', 'seize'],
  ['husks', 'husks', 'wisps', 'wisps', 'arcanist', 'sentinel', 'echo', 'advance', 'fallback', 'seize'],
].map((d) => d.map((k) => CARD_BY_ID[k]));

/** Draft pool for a race: its 20 cards, and the generic ones (each twice as rare). */
export function draftPool(race) {
  return [...raceCards(race), ...raceCards(race), ...GENERIC];
}
