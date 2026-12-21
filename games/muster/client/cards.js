// Muster cards. Cards are orders. Army stances (Advance, Retreat, Harass,
// Regroup) set what your whole army does each round until another is played.
// Economy cards (Expand, Amass, Fortify, Tech) are one-off and stack. Then
// there are scouting, tactics for the fights this round, actions, and a few
// cards only one race has. Before a match you build a deck of 15 from your
// race's pool (at most 3 copies of a card); a fresh hand of 5 is drawn each
// round and you may play 2 (some take no action). Cards never cost resources:
// each gives you something now or changes a behaviour, and the economy pays
// for what it builds on its own.
//
// Effects (fx):
//   stance {s}          your army's stance from now on (see STANCES in defs.js); the same stance again: a forced march
//   expand              fabricator (production building) target +1: the economy builds it when it can pay (a new hub when its hubs are full)
//   amass               foundry (barracks) target +1, built the same way
//   fortify {n}         n turrets (garrison) in your main (they never move)
//   tech                +1 tech level: foundries make gunners (ranged) at 1, striders (cav) at 2 (at 2 already: striders now)
//   levy {type, n}      n units of a type in your main, now
//   scout               a drone goes to the enemy main: you see every hex on the way (it stops at enemy army)
//   watch               a hidden watcher on the unseen hex nearest the enemy main: you see it and next door until an army finds it (else a scout)
//   reveal              you see the whole map this round
//   burrow              the enemy cannot see your army this round
//   volley {n}          where your gunners fight, n enemy units fall first (needs gunners)
//   charge              your striders kill 3 of the type they beat this round, not 2 (needs striders)
//   shieldwall {n}      your assault units lose n fewer in each fight this round (needs assault)
//   actions {n}         more actions (echo, unused for now: your next card resolves twice)
import { ECON } from './defs.js';

let cardIdx = 0;
const C = (o) => Object.freeze({ idx: cardIdx++, ap: 1, req: null, race: -1, ...o });

export const CARDS = [
  // Army stances.
  C({ id: 'advance', type: 'stance', name: 'Advance', fx: [{ op: 'stance', s: 'advance' }], text: 'From now on your army marches on the contested front: the nearest region with known enemy army, else enemy buildings. Again: a forced march, two regions.' }),
  C({ id: 'retreat', type: 'stance', name: 'Retreat', fx: [{ op: 'stance', s: 'retreat' }], text: 'From now on your army falls back toward your main hub. Again: a forced march, two regions.' }),
  C({ id: 'harass', type: 'stance', name: 'Harass', fx: [{ op: 'stance', s: 'harass' }], text: 'From now on your army goes for the nearest enemy economy you know of: harvesters first, then buildings. Again: a forced march, two regions.' }),
  C({ id: 'regroup', type: 'stance', name: 'Regroup', fx: [{ op: 'stance', s: 'regroup' }], text: 'From now on your army gathers where it stands on average, into one force. Again: a forced march, two regions.' }),
  // Economy.
  C({ id: 'expand', type: 'economy', name: 'Expand', fx: [{ op: 'expand' }], text: 'Economy +1: your economy builds one more fabricator (3 flux) when it can pay; a new hub if your hubs are full.' }),
  C({ id: 'amass', type: 'economy', name: 'Amass', fx: [{ op: 'amass' }], text: 'Army production +1: your economy builds one more foundry (5 flux) as soon as it can pay. Each foundry makes a unit a round.' }),
  C({ id: 'fortify', type: 'economy', name: 'Fortify', fx: [{ op: 'fortify', n: ECON.fortifyAdds }], text: `${ECON.fortifyAdds} turrets drop in round your main hub. They never move, and fire on anything that comes.` }),
  C({ id: 'tech', type: 'economy', name: 'Tech', fx: [{ op: 'tech' }], text: `Tech level +1: your foundries make gunners at level 1 and striders at level 2. At level 2 already: ${ECON.techMaxLevy} striders join your army.` }),
  // Scouting.
  C({ id: 'scout', type: 'scout', name: 'Recon Drone', fx: [{ op: 'scout' }], text: 'A drone heads for the enemy main: this round you see every region on the way, until it meets enemy army.' }),
  C({ id: 'watch', type: 'scout', name: 'Listening Post', fx: [{ op: 'watch' }], text: 'A hidden post on the unseen region nearest the enemy: you see it and next door until an army finds it. Nothing unseen: it sends a drone instead.' }),
  // Tactics for this round's fights.
  C({ id: 'volley', type: 'tactic', name: 'Barrage', req: { type: 1, n: 2 }, fx: [{ op: 'volley', n: 3 }], text: 'Where your gunners fight this round, 3 enemy units fall before the battle.' }),
  C({ id: 'charge', type: 'tactic', name: 'Overdrive', req: { type: 2, n: 1 }, fx: [{ op: 'charge' }], text: 'This round each of your striders runs down 3 gunners instead of 2.' }),
  C({ id: 'shieldwall', type: 'tactic', name: 'Hardlight Wall', req: { type: 0, n: 2 }, fx: [{ op: 'shieldwall', n: 2 }], text: 'This round your assault units lose 2 fewer in every fight.' }),
  // Actions.
  C({ id: 'multitask', type: 'meta', name: 'Parallel Orders', ap: 0, fx: [{ op: 'actions', n: 2 }], text: 'No action: +2 actions this round.' }),
  // Race cards.
  C({ id: 'levy', race: 0, type: 'race', name: 'Drop Pods', fx: [{ op: 'levy', type: 0, n: 3 }], text: 'Combine: 3 assault suits land in your main at once.' }),
  C({ id: 'bastion', race: 0, type: 'race', name: 'Firebase', fx: [{ op: 'fortify', n: 6 }], text: 'Combine: 6 turrets drop in round your main hub.' }),
  C({ id: 'swarm', race: 1, type: 'race', name: 'Fruiting', fx: [{ op: 'levy', type: 0, n: 4 }], text: 'Bloom: 4 assault sporelings break ground in your main at once.' }),
  C({ id: 'burrow', race: 1, type: 'race', name: 'Spore Cloud', ap: 0, fx: [{ op: 'burrow' }], text: 'Bloom, no action: the enemy cannot see your army this round.' }),
  C({ id: 'foresight', race: 2, type: 'race', name: 'Uplink', ap: 0, fx: [{ op: 'reveal' }], text: 'Lattice, no action: you see the whole map this round.' }),
  C({ id: 'conjure', race: 2, type: 'race', name: 'Print Run', fx: [{ op: 'levy', type: 1, n: 2 }], text: 'Lattice: 2 gunners are printed in your main at once, whatever your tech.' }),
];

export const CARD_BY_ID = Object.fromEntries(CARDS.map((c) => [c.id, c.idx]));
export const raceCards = (race) => CARDS.filter((c) => c.race === race).map((c) => c.idx);
export const GENERIC = raceCards(-1);
/** The cards a race may put in its deck. */
export const poolOf = (race) => [...GENERIC, ...raceCards(race)];

const D = (...ids) => ids.map((k) => CARD_BY_ID[k]);
/** Each race's ready-made deck (15 cards). */
export const DEFAULT_DECKS = [
  D('advance', 'advance', 'retreat', 'harass', 'regroup', 'expand', 'expand', 'expand', 'amass', 'amass', 'tech', 'fortify', 'scout', 'multitask', 'levy'),
  D('advance', 'advance', 'retreat', 'harass', 'regroup', 'expand', 'expand', 'expand', 'amass', 'amass', 'tech', 'scout', 'multitask', 'swarm', 'burrow'),
  D('advance', 'advance', 'retreat', 'harass', 'regroup', 'expand', 'expand', 'expand', 'amass', 'amass', 'tech', 'fortify', 'scout', 'foresight', 'conjure'),
];

/** Why a deck is not legal for a race ('' if it is). */
export function deckError(race, deck) {
  if (!Array.isArray(deck) || deck.length !== ECON.deckSize) return `A deck has ${ECON.deckSize} cards`;
  const pool = new Set(poolOf(race)), n = {};
  for (const c of deck) {
    if (!pool.has(c)) return 'A card from another race';
    n[c] = (n[c] || 0) + 1;
    if (n[c] > ECON.maxCopies) return `At most ${ECON.maxCopies} copies of ${CARDS[c].name}`;
  }
  return '';
}
/** The deck to play: the given one if legal, else the race's default. */
export const legalDeck = (race, deck) => (deckError(race, deck) ? DEFAULT_DECKS[race].slice() : deck.slice());
