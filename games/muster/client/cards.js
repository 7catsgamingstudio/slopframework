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
//   expand              production-building target +1: the economy builds it when it can pay (a new base when its bases are full)
//   amass               barracks target +1, built the same way
//   fortify {n}         n garrison units in your main (they never move)
//   tech                +1 tech level: barracks make ranged at 1, cavalry at 2 (at 2 already: cavalry now)
//   levy {type, n}      n units of a type in your main, now
//   scout               a runner goes to the enemy main: you see every hex on the way (it stops at enemy army)
//   watch               a hidden watcher on the unseen hex nearest the enemy main: you see it and next door until an army finds it (else a scout)
//   reveal              you see the whole map this round
//   burrow              the enemy cannot see your army this round
//   volley {n}          where your ranged fight, n enemy units fall first (needs ranged)
//   charge              your cavalry kill 3 of the type they beat this round, not 2 (needs cavalry)
//   shieldwall {n}      your melee lose n fewer in each fight this round (needs melee)
//   actions {n}         more actions (echo, unused for now: your next card resolves twice)
import { ECON } from './defs.js';

let cardIdx = 0;
const C = (o) => Object.freeze({ idx: cardIdx++, ap: 1, req: null, race: -1, ...o });

export const CARDS = [
  // Army stances.
  C({ id: 'advance', type: 'stance', name: 'Advance', fx: [{ op: 'stance', s: 'advance' }], text: 'From now on your army marches on the contested front: the nearest region where you know enemy army stands, else enemy buildings. Already advancing: a forced march, two regions this round.' }),
  C({ id: 'retreat', type: 'stance', name: 'Retreat', fx: [{ op: 'stance', s: 'retreat' }], text: 'From now on your army falls back toward your main base. Already retreating: a forced march, two regions this round.' }),
  C({ id: 'harass', type: 'stance', name: 'Harass', fx: [{ op: 'stance', s: 'harass' }], text: 'From now on your army goes for the nearest enemy economy you know of: workers first, then buildings. Already harassing: a forced march.' }),
  C({ id: 'regroup', type: 'stance', name: 'Regroup', fx: [{ op: 'stance', s: 'regroup' }], text: 'From now on your army gathers where it stands on average, into one force. Already regrouping: a forced march.' }),
  // Economy.
  C({ id: 'expand', type: 'economy', name: 'Expand', fx: [{ op: 'expand' }], text: 'Economy +1: your economy builds one more production building (3) when it can pay; a new base if your bases are full.' }),
  C({ id: 'amass', type: 'economy', name: 'Amass', fx: [{ op: 'amass' }], text: 'Army production +1: your economy builds one more barracks (5) as soon as it can pay. Each barracks makes a unit a round.' }),
  C({ id: 'fortify', type: 'economy', name: 'Fortify', fx: [{ op: 'fortify', n: ECON.fortifyAdds }], text: `${ECON.fortifyAdds} garrison units join your main base. They never move, and fight anything that comes.` }),
  C({ id: 'tech', type: 'economy', name: 'Tech', fx: [{ op: 'tech' }], text: `Tech level +1: your barracks make ranged at level 1 and cavalry at level 2. At level 2 already: ${ECON.techMaxLevy} cavalry join your army.` }),
  // Scouting.
  C({ id: 'scout', type: 'scout', name: 'Scout', fx: [{ op: 'scout' }], text: 'A runner heads for the enemy main: this round you see every region on the way, until it meets enemy army.' }),
  C({ id: 'watch', type: 'scout', name: 'Watchers', fx: [{ op: 'watch' }], text: 'A hidden watcher on the unseen region nearest the enemy: you see it and next door until an army finds it. Nothing unseen: it scouts instead.' }),
  // Tactics for this round's fights.
  C({ id: 'volley', type: 'tactic', name: 'Volley', req: { type: 1, n: 2 }, fx: [{ op: 'volley', n: 3 }], text: 'Where your ranged fight this round, 3 enemy units fall before the battle.' }),
  C({ id: 'charge', type: 'tactic', name: 'Charge', req: { type: 2, n: 1 }, fx: [{ op: 'charge' }], text: 'This round each of your cavalry rides down 3 ranged instead of 2.' }),
  C({ id: 'shieldwall', type: 'tactic', name: 'Shield Wall', req: { type: 0, n: 2 }, fx: [{ op: 'shieldwall', n: 2 }], text: 'This round your melee lose 2 fewer in every fight.' }),
  // Actions.
  C({ id: 'multitask', type: 'meta', name: 'Multitask', ap: 0, fx: [{ op: 'actions', n: 2 }], text: 'No action: +2 actions this round.' }),
  // Race cards.
  C({ id: 'levy', race: 0, type: 'race', name: 'Levy', fx: [{ op: 'levy', type: 0, n: 3 }], text: 'Legion: 3 pikemen muster in your main at once.' }),
  C({ id: 'bastion', race: 0, type: 'race', name: 'Bastion', fx: [{ op: 'fortify', n: 6 }], text: 'Legion: 6 garrison units join your main base.' }),
  C({ id: 'swarm', race: 1, type: 'race', name: 'Swarm', fx: [{ op: 'levy', type: 0, n: 4 }], text: 'Brood: 4 thornlings hatch in your main at once.' }),
  C({ id: 'burrow', race: 1, type: 'race', name: 'Burrow', ap: 0, fx: [{ op: 'burrow' }], text: 'Brood, no action: the enemy cannot see your army this round.' }),
  C({ id: 'foresight', race: 2, type: 'race', name: 'Foresight', ap: 0, fx: [{ op: 'reveal' }], text: 'Court, no action: you see the whole map this round.' }),
  C({ id: 'conjure', race: 2, type: 'race', name: 'Conjure', fx: [{ op: 'levy', type: 1, n: 2 }], text: 'Court: 2 sentinels (ranged) rise in your main at once, whatever your tech.' }),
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
