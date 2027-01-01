// The Jacky-D server (games/jackyd/server/server.go) on the Node library: an
// example, and what the conformance tests play against. To use something like this
// for a game, save it as games/<name>/server/main.js and end it with runServer:
//
//   runServer({ name: 'jackyd', port: 8207, create: createJackyD });
import { CardRoom, GameServer, RANK, SUIT, VIS, standardDeck } from '../src/index.js';

const MAX_SEATS = 8, BOT_SEATS = 4;
const deck = (/** @type {number} */ seat) => `deck${seat}`;
const pile = (/** @type {number} */ seat) => `pile${seat}`;

/** Where a seat's deck (-x) and pile (+x) stand; narrow wedges push them out and together. @param {number} seats */
function layout(seats) {
  const y = seats > 6 ? 350 : 330;
  return { x: seats > 2 ? Math.min(90, (y - 60) * Math.tan(Math.PI / seats) - 46) : 90, y };
}

/** @type {import('../src/cards.js').Rules} */
export const rules = {
  setup(t) {
    const { x, y } = layout(t.seats.length);
    t.seats.forEach((_, i) => {
      t.addSeatPile(i, deck(i), -x, y, { vis: VIS.FACE_DOWN, show: 3, label: 'Deck', cards: t.rng.shuffle(standardDeck()) });
      t.addSeatPile(i, pile(i), x, y, { vis: VIS.FACE_UP, show: 3, label: 'Pile' });
    });
  },
  canTake: (t, seat, from) => from.id === deck(seat),
  canDrop: (t, seat, card, from, to) => to.id === pile(seat),
  dropped(t, seat, card) { if (card.suit === SUIT.DIAMONDS && card.rank === RANK.JACK) t.win(seat, 'laid down the Jack of Diamonds'); },
  botPlan(t, seat) {
    const from = t.pile(deck(seat)), to = t.pile(pile(seat));
    return from && to && from.cards.length ? { from, to } : null;
  },
};

export const newTableRoom = () => new CardRoom({
  newRules: () => rules,
  lobby: { minPlayers: 1, readyCountdown: 3000, autoCountdown: 8000, resultsDuration: 7000 },
  fillBots: BOT_SEATS,
  botNames: ['Dealer Dee', 'Shuffles', 'Lucky Lou', 'Flip', 'Ace', 'Snap', 'Penny', 'Riffle'],
  botThink: [350, 750],
  botSpeed: 1500,
});

/** @param {import('../src/server.js').ServerConfig} config */
export function createJackyD(config) {
  const srv = new GameServer(config);
  srv.defineRoom('table', MAX_SEATS, newTableRoom);
  return srv;
}
