import test from 'node:test';
import assert from 'node:assert/strict';
import { Emitter } from '../src/core/events.js';
import { CardTable } from '../src/cards/table.js';
import { cardName } from '../src/cards/card.js';

class FakeClient extends Emitter {
  constructor() { super(); this.sent = []; }
  send(e, d) { this.sent.push([e, d]); }
}

const pileView = (id, o, x, y, n, cards, extra = {}) => ({ id, o, x, y, r: 0, l: 'stack', n, c: cards, ...extra });
function view(over = {}) {
  return {
    seat: 0, game: 1, rev: 1, ack: 0, winner: -1, size: 1000,
    seats: [{ name: 'me', x: 0, y: 250 }, { name: 'bot', bot: true, x: 0, y: -250 }],
    piles: [
      pileView('deck0', 0, -90, 330, 52, [{ s: 0, r: 0 }, { s: 0, r: 0 }, { s: 0, r: 0 }], { t: true }),
      pileView('pile0', 0, 90, 330, 0, []),
      pileView('deck1', 1, 90, -330, 52, [{ s: 0, r: 0 }]),
      pileView('pile1', 1, -90, -330, 0, []),
    ],
    ...over,
  };
}

const rect = { x: 0, y: 0, w: 1000, h: 1000 };
const ptr = (x, y, o = {}) => ({ x: x + 500, y: y + 500, down: false, pressed: false, released: false, ...o });

test('card table predicts a pick-up and a drop, then follows the server', () => {
  const c = new FakeClient();
  const t = new CardTable(c);
  c.emit('table', view());
  t.update(0.016, ptr(-90, 330), rect);
  assert.equal(t.hover, 'deck0');
  t.update(0.016, ptr(-90, 330, { pressed: true, down: true }), rect);
  assert.deepEqual(c.sent.at(-1), ['take', { p: 'deck0' }]);
  assert.ok(t.held && t.held.from === 'deck0' && t.held.card === null, 'held (face unknown yet)');
  assert.equal(t._visibleCount(t.pile('deck0')), 51, 'the deck looks one card shorter at once');
  // The server answers with the card's face.
  const v2 = view({ rev: 2, ack: 1 });
  v2.seats[0] = { ...v2.seats[0], held: { i: 7, s: 1, r: 11 }, from: 'deck0' };
  v2.piles[0] = { ...v2.piles[0], n: 51, t: false };
  v2.piles[1] = { ...v2.piles[1], d: true };
  c.emit('table', v2);
  assert.equal(cardName(t.held.card), 'Jack of Diamonds');
  // Drag onto the pile and let go: a drop is sent and the card flies there.
  t.update(0.1, ptr(20, 300, { down: true }), rect);
  t.update(0.016, ptr(85, 330, { released: true }), rect);
  assert.deepEqual(c.sent.at(-1), ['drop', { p: 'pile0' }]);
  assert.equal(t.held, null);
  assert.equal(t.flights.length, 1);
  const v3 = view({ rev: 3, ack: 2, moves: [{ s: 0, c: { i: 7, s: 1, r: 11 }, f: 'deck0', to: 'pile0', ok: true }] });
  v3.piles[0] = { ...v3.piles[0], n: 51 };
  v3.piles[1] = { ...v3.piles[1], n: 1, c: [{ i: 7, s: 1, r: 11 }] };
  c.emit('table', v3);
  assert.equal(t._visibleCount(t.pile('pile0')), 0, 'hidden under its flight until it lands');
  t.update(0.5, ptr(85, 330), rect);
  assert.equal(t.flights.length, 0);
  assert.equal(t._visibleCount(t.pile('pile0')), 1);
});

test('card table: refused takes, other players, quick clicks', () => {
  const c = new FakeClient();
  const t = new CardTable(c);
  c.emit('table', view());
  // Clicking someone else's deck does nothing.
  t.update(0.016, ptr(90, -330, { pressed: true }), rect);
  assert.equal(c.sent.filter(([e]) => e === 'take').length, 0);
  // A quick click picks up and keeps the card on the cursor.
  t.update(0.016, ptr(-90, 330, { pressed: true }), rect);
  t.update(0.05, ptr(-90, 330, { released: true }), rect);
  assert.ok(t.held?.sticky, 'sticky after a quick click');
  // The server refuses the take: the prediction is dropped.
  c.emit('table', view({ rev: 2, ack: 1 }));
  assert.equal(t.held, null);
  // Remote cursors glide to their reported position; their drops fly in.
  c.emit('cur', [[1, 100, -200]]);
  for (let i = 0; i < 60; i++) t.update(1 / 60, ptr(0, 0), rect);
  const cur = t.cursors.get(1);
  assert.ok(Math.abs(cur.x - 100) < 1 && Math.abs(cur.y + 200) < 1);
  const v = view({ rev: 3, ack: 1, moves: [{ s: 1, c: { i: 3, s: 2, r: 5 }, f: 'deck1', to: 'pile1', ok: true }] });
  v.piles[3] = { ...v.piles[3], n: 1, c: [{ i: 3, s: 2, r: 5 }] };
  c.emit('table', v);
  assert.equal(t.flights.length, 1);
  assert.equal(t._visibleCount(t.pile('pile1')), 0);
  // A new game resets everything.
  c.emit('table', view({ game: 2 }));
  assert.equal(t.flights.length, 0);
  t.dispose();
});

test('a quick click near a close neighbour pile picks the card up instead of dropping it', () => {
  const c = new FakeClient();
  const t = new CardTable(c);
  const v = view();
  v.piles[0].x = -74; v.piles[1].x = 74; // a table of eight
  c.emit('table', v);
  t.update(0.016, ptr(-36, 330, { pressed: true, down: true }), rect);
  t.update(0.016, ptr(-36, 330, { released: true }), rect);
  assert.ok(t.held?.sticky, 'still on the cursor');
  t.update(0.3, ptr(60, 330, { pressed: true, down: true }), rect);
  assert.deepEqual(c.sent.at(-1), ['drop', { p: 'pile0' }]);
});
