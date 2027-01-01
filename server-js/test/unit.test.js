// What conformance.test.js cannot see from outside, or only exists in Node.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { BinaryWriter, DB, GameServer, Random, Table, VIS, leaderboard, profile, recordMatch, setupRatings, sign, standardDeck, updateRating } from '../src/index.js';
import { InputQueue } from '../src/predict.js';
import { GameClient } from '../../client/src/net/connection.js';

const near = (a, b, eps) => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);

test('input queue (the vectors of server/game/predict_test.go)', () => {
  const q = new InputQueue({ buffer: 2, max: 6 }), p = /** @type {any} */ ({});
  const send = (first, ...ins) => { const w = new BinaryWriter(16).u32(first).u8(ins.length); for (const i of ins) w.varu(i); q.receive(p, w.finish()); };
  const next = () => { const r = q.next(p); return [r.input, r.fresh]; };
  assert.deepEqual(next(), [0, false]);
  send(10, 100);
  assert.deepEqual(next(), [0, false], 'waits for the buffer');
  send(10, 100, 101);
  assert.deepEqual([next(), next(), q.players.get(p)?.ack], [[100, true], [101, true], 11]);
  assert.deepEqual([next(), q.players.get(p)?.ack], [[101, false], 11], 'starved: the last one again');
  send(9, 99, 100, 101, 102, 103);
  assert.deepEqual(next(), [102, true]);
  send(14, 104, 105, 106, 107, 108, 109, 110, 111);
  assert.deepEqual([next(), q.players.get(p)?.ack], [[109, true], 19], 'skips down to the buffer after a burst');
  assert.deepEqual(q.players.get(p)?.stats, { applied: 4, starved: 1, skipped: 6 });
  q.receive(p, Uint8Array.of(1)); // too short: ignored
});

test('ratings', () => {
  const r = updateRating({ r: 1500, rd: 200, vol: 0.06 }, [{ opp: { r: 1400, rd: 30, vol: 0.06 }, score: 1 }, { opp: { r: 1550, rd: 100, vol: 0.06 }, score: 0 }, { opp: { r: 1700, rd: 300, vol: 0.06 }, score: 0 }]);
  near(r.r, 1464.06, 0.1); near(r.rd, 151.52, 0.1); near(r.vol, 0.05999, 0.0001); // Glickman's worked example
  const db = new DB(':memory:');
  setupRatings(db);
  recordMatch(db, [{ id: 'a', name: 'A', place: 1 }, { id: 'b', name: 'B', place: 2 }, { id: '', name: 'bot', place: 3 }]);
  recordMatch(db, [{ id: 'a', name: 'A', place: 1 }, { id: 'b', name: 'B2', place: 1 }]);
  const [a, b] = leaderboard(db, 10);
  assert.deepEqual([a.id, a.wins, a.draws, b.name, b.losses, b.games], ['a', 1, 1, 'B2', 0, 2]);
  assert.equal(profile(db, 'a').rating, a.rating);
});

test('database: migrations and transactions', () => {
  const db = new DB(':memory:'), steps = ['CREATE TABLE t (n INTEGER)', 'INSERT INTO t VALUES (1); INSERT INTO t VALUES (2)'];
  db.migrate(steps);
  db.migrate(steps);
  const count = () => db.prepare('SELECT count(*) AS n FROM t').get()?.n;
  assert.equal(count(), 2, 'each migration runs once');
  assert.throws(() => db.migrate([...steps, 'INSERT INTO t VALUES (3); nonsense']), /migration 2/);
  assert.equal(count(), 2, 'a failed migration leaves nothing behind');
  assert.throws(() => db.tx(() => { db.sql.exec('DELETE FROM t'); throw new Error('no'); }), /no/);
  assert.throws(() => db.tx(async () => { db.sql.exec('DELETE FROM t'); }), /must not be async/);
  assert.equal(count(), 2);
  assert.equal(db.gameGet('k'), undefined);
  db.gameSet('k', { a: [1] });
  assert.deepEqual(db.gameGet('k'), { a: [1] });
});

test('card table: hands are private, ids say nothing, moves are reported', () => {
  const rules = {
    setup(t) {
      const deck = t.rng.shuffle(standardDeck());
      t.seats.forEach((s, i) => t.addSeatPile(i, `h${i}`, 0, 400, { layout: 'fan', vis: VIS.OWNER_ONLY, cards: deck.splice(0, 5) }));
      t.addPile({ id: 'out', vis: VIS.FACE_UP });
    },
    canTake: (t, seat, from) => from.owner === seat,
    canDrop: (t, seat, card, from, to) => to.id === 'out',
    dropped(t, seat, card, from) { if (!from.cards.length) t.win(seat, 'is out'); },
  };
  const make = () => new Table(rules, [{ name: 'A', id: 'a' }, { name: 'B', bot: true }], new Random('seed'));
  const t = make();
  assert.deepEqual(t.viewFor(0), make().viewFor(0), 'a seed decides the deal');
  const hand = (v, i) => t.viewFor(v).piles[i].c;
  assert.ok(hand(0, 0).every((c) => c.i && c.r) && hand(0, 1).every((c) => !c.i && !c.r) && hand(-1, 0).every((c) => !c.r));
  assert.equal(t.take(0, 'h1'), false);
  assert.equal(t.take(0, 'h0'), true);
  assert.equal(t.take(0, 'h0'), false, 'one card at a time');
  assert.equal(t.drop(0, 'nowhere'), false);
  assert.equal(t.piles[0].cards.length, 5, 'it went back');
  for (let i = 0; i < 5; i++) { t.take(0, 'h0'); assert.equal(t.drop(0, 'out'), true); }
  assert.deepEqual([t.winner, t.winText, t.moves.length, t.take(1, 'h1')], [0, 'is out', 6, false]);
});

// --- a server in this process ---------------------------------------------------------

const keys = crypto.generateKeyPairSync('ed25519'), logs = [];
const logger = { info() {}, warn: (m, d) => logs.push([m, d]), error: (m, d) => logs.push([m, d]) };
const srv = new GameServer({ name: 'g', publicKey: keys.publicKey, logger });
const clients = [];
after(async () => { for (const c of clients) c.close(); await srv.close(); });
let port = 0;
async function dial(id) {
  port ||= await srv.listen('127.0.0.1:0');
  const token = async () => sign(keys.privateKey, { sub: id, name: id, aud: 'g', iat: 0, exp: Math.floor(Date.now() / 1000) + 60 });
  const c = new GameClient({ game: 'g', url: `ws://127.0.0.1:${port}/ws`, identity: /** @type {any} */ ({ token }), reconnect: false });
  clients.push(c);
  await c.connect();
  return c;
}
const event = (c, name) => new Promise((r) => { const off = c.on(name, (d) => { off?.(); r(d); }); });

test('async RPCs answer when they are done, and hold nothing up', async () => {
  srv.handleRPC('slow', async ({ args }) => { await new Promise((r) => setTimeout(r, args)); return 'slow'; });
  srv.handleRPC('quick', () => 'quick');
  srv.handleRPC('asyncFail', async () => { await null; throw new Error('nope'); });
  srv.handleRPC('asyncBug', async () => { await null; (/** @type {any} */ (null)).x(); });
  const c = await dial('a'), order = [];
  await Promise.all([c.rpc('slow', 80).then((v) => order.push(v)), c.rpc('quick').then((v) => order.push(v))]);
  assert.deepEqual(order, ['quick', 'slow']);
  await assert.rejects(c.rpc('asyncFail'), { message: 'nope' });
  await assert.rejects(c.rpc('asyncBug'), { message: 'internal error' });
  assert.ok(logs.some(([, d]) => d.what === 'asyncBug' && d.err instanceof TypeError), 'the bug is logged');
  assert.throws(() => srv.handleRPC('room.x', () => {}), /reserved/);
});

test('a throwing handler costs neither the room nor the others', async () => {
  let ticks = 0, closed = 0;
  srv.defineRoom('bad', 2, () => ({
    init: (r) => r.setTickRate(100),
    onTick() { ticks++; throw new Error('tick bug'); },
    async onMessage() { throw new Error('async bug'); },
    onClose() { closed++; },
  }));
  srv.defineRoom('asyncJoin', 2, () => ({ async onJoin() {} }));
  const c = await dial('b');
  await c.createRoom('bad');
  c.send('x');
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(ticks >= 5, `${ticks} ticks`);
  assert.equal(await c.rpc('quick'), 'quick');
  for (const what of ['onTick', 'onMessage']) assert.ok(logs.some(([, d]) => d.what === what), what);
  await c.leaveRoom();
  const at = ticks;
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual([ticks, closed, srv.rooms.size], [at, 1, 0], 'an empty room closes and stops ticking');
  await assert.rejects(c.createRoom('asyncJoin'), { message: 'internal error' });
  assert.equal(srv.rooms.size, 0);
});

test('room.after can be cancelled, and ends with the room', async () => {
  const fired = [];
  /** @type {import('../src/index.js').Room|undefined} */
  let room;
  srv.defineRoom('timers', 2, () => ({ init(r) { room = r; } }));
  const c = await dial('t');
  await c.createRoom('timers');
  room?.after(10, () => fired.push('a'));
  room?.after(10, () => fired.push('b'))();
  room?.after(60, () => fired.push('c'));
  await new Promise((r) => setTimeout(r, 35));
  const left = event(c, 'room.left');
  room?.close();
  await left;
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual([fired, c.room, room?.do(() => {})], [['a'], null, false]);
});

test('a client that stops reading is dropped, not buffered without end', async () => {
  const c = await dial('deaf'), s = /** @type {import('../src/index.js').Session} */ (srv.sessionByPlayer('deaf'));
  const gone = new Promise((r) => s.signal.addEventListener('abort', r));
  /** @type {any} */ (s)._ws._socket.cork(); // nothing gets written
  const big = new Uint8Array(1000);
  for (let i = 0; i < 600; i++) s.sendUser(1, big);
  await gone;
  assert.equal(srv.sessionByPlayer('deaf'), null);
  c.close();
});
