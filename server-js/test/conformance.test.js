// The same checks against a Go server and a Node server, made with the
// browser's own GameClient. What each server sends is also compared by shape at
// the end, so the two libraries cannot drift apart unnoticed. Without Go
// installed only the Node half runs.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { WebSocket as WS } from 'ws';
import { BinaryReader, BinaryWriter, INPUT_FORFEIT, OP, decodeInputHistory, encodePublicKey, sign } from '../src/index.js';
import { GameClient } from '../../client/src/net/connection.js';
import { RollbackSession } from '../../client/src/net/rollback.js';
import { LockstepSession } from '../../client/src/net/lockstep.js';

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const repo = fileURLToPath(new URL('../..', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'slop-conformance-'));
const env = { ...process.env, GOTOOLCHAIN: 'local' };
const hasGo = spawnSync('go', ['version'], { env }).status === 0;
const goBin = join(tmp, process.platform === 'win32' ? 'server.exe' : 'server');
if (!hasGo && process.env.CI) throw new Error('CI must have Go, or the two servers are not compared');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = new Set();
after(() => { for (const p of procs) p.kill('SIGKILL'); rmSync(tmp, { recursive: true, force: true }); });

/** Starts a backend and resolves to its port. */
async function start(kind, db) {
  const args = ['-key', encodePublicKey(publicKey), '-db', join(tmp, db)];
  const p = kind === 'go' ? spawn(goBin, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(repo, 'server-js/test/conformance-server.js'), '--key', args[1], '--db', args[3]], { stdio: ['ignore', 'pipe', 'pipe'] });
  procs.add(p);
  let err = '';
  p.stderr.on('data', (d) => { err += d; });
  const line = await Promise.race([new Promise((r) => createInterface(p.stdout).once('line', r)), new Promise((r) => p.once('exit', () => r('')))]);
  assert.match(line, /^port \d+$/, `${kind} server did not start: ${err}`);
  return { port: Number(line.slice(5)), stop: () => { procs.delete(p); p.kill('SIGKILL'); return new Promise((r) => p.once('exit', r)); } };
}

const token = (sub, o = {}) => sign(o.key || privateKey, { sub, name: 'N' + sub, aud: 'test', iat: 1, exp: Math.floor(Date.now() / 1000) + 60, ...o.claims });

/** What a value looks like, without the values. */
function shape(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return [...new Set(v.map((x) => JSON.stringify(shape(x))))].sort().map((s) => JSON.parse(s));
  if (typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, shape(v[k])]));
  return typeof v;
}
const shapes = { go: {}, node: {} };

/** A GameClient that remembers everything it receives, in order. */
class Client extends GameClient {
  constructor(port, sub, opts = {}) {
    super({ game: 'test', url: `ws://127.0.0.1:${port}/ws`, identity: /** @type {any} */ ({ token: async () => token(sub) }), reconnect: false, ...opts });
    this.got = []; this.frames = []; this.wake = new Set();
  }
  emit(e, d) { super.emit(e, d); this.got?.push([e, d]); this.poke(); }
  _onBinary(b) { super._onBinary(b); this.frames.push(b); this.poke(); }
  poke() { for (const f of this.wake ?? []) f(); }
  /** The next item of a log that matches (earlier ones are dropped). */
  next(log, match, what, ms = 4000) {
    return new Promise((resolve, reject) => {
      const done = (fn, v) => { clearTimeout(timer); this.wake.delete(look); fn(v); };
      const look = () => { const i = log.findIndex(match); if (i >= 0) done(resolve, log.splice(0, i + 1)[i]); };
      const timer = setTimeout(() => done(reject, new Error(`${this.player?.id}: no ${what}`)), ms);
      this.wake.add(look);
      look();
    });
  }
  async event(name, match = (_d) => true) { return (await this.next(this.got, ([e, d]) => e === name && match(d), name))[1]; }
  /** The next binary frame with this opcode, as a reader after it. */
  async frame(op, ms) { return new BinaryReader((await this.next(this.frames, (b) => b[0] === op, `frame 0x${op.toString(16)}`, ms)).subarray(1)); }
  async turn(ms) {
    const r = await this.frame(OP.LS_TURN, ms), turn = r.u32();
    return { turn, cmds: Array.from({ length: r.u8() }, () => ({ slot: r.u8(), data: Buffer.from(r.bytes(r.varu())).toString() })) };
  }
  async turnWithCmds() { for (;;) { const t = await this.turn(); if (t.cmds.length) return t; } }
  cmd(s) { this.sendRaw(new BinaryWriter(8).u8(OP.LS_CMD).bytes(Buffer.from(s)).finish()); }
}

if (hasGo) before(() => {
  const b = spawnSync('go', ['build', '-o', goBin, './server/conformance'], { cwd: repo, env, encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
});

for (const kind of hasGo ? ['go', 'node'] : ['node']) describe(`${kind} server`, { concurrency: true }, () => {
  let port = 0, server;
  const clients = [];
  before(async () => { server = await start(kind, `${kind}.db`); port = server.port; });
  after(async () => { for (const c of clients) c.close(); await server?.stop(); });
  const dial = async (sub, opts) => { const c = new Client(port, sub, opts); clients.push(c); c.welcome = await c.connect(); return c; };
  const see = (label, v) => { shapes[kind][label] = shape(v); return v; };
  const fails = (p, msg) => assert.rejects(p, (e) => { assert.equal(e.message, msg); return true; });

  test('status, origins and refused connections', async () => {
    const http = `http://127.0.0.1:${port}`;
    const res = await fetch(http + '/status');
    assert.equal(res.headers.get('content-type'), 'application/json');
    assert.equal(see('status', await res.json()).name, 'test');
    assert.equal((await fetch(http + '/nope')).status, 404);
    assert.equal((await fetch(http + '/ws')).status, 426);
    const raw = (origin) => new Promise((resolve) => {
      const ws = new WS(`ws://127.0.0.1:${port}/ws`, { headers: origin ? { Origin: origin } : {} });
      ws.on('open', () => { ws.terminate(); resolve(101); });
      ws.on('unexpected-response', (_, r) => resolve(r.statusCode));
      ws.on('error', () => {});
    });
    assert.deepEqual(await Promise.all([raw(''), raw(http), raw('https://a.friend.example'), raw('https://evil.example'), raw('https://a.friend.example.evil.example')]), [101, 101, 101, 403, 403]);

    /** Sends a first message; resolves to what comes back and the close code. */
    const hello = (first) => new Promise((resolve) => {
      const ws = new WS(`ws://127.0.0.1:${port}/ws`), texts = [];
      ws.on('open', () => ws.send(first));
      ws.on('message', (d) => texts.push(JSON.parse(d.toString())));
      ws.on('close', (code, reason) => resolve([texts[0]?.err, code, reason.toString()]));
    });
    const say = (t) => hello(JSON.stringify({ t: 'hello', token: t, v: 1 }));
    const other = crypto.generateKeyPairSync('ed25519').privateKey;
    const bad = (why) => [`auth: auth: ${why}`, 4001, `auth: auth: ${why}`];
    assert.deepEqual(await Promise.all([
      say(token('x', { key: other })), say(token('x', { claims: { exp: 5 } })), say(token('x', { claims: { aud: 'else' } })), say('a.b'), hello('{"t":"rpc"}'), hello('junk'),
    ]), [bad('bad signature'), bad('token expired'), bad('wrong audience'), bad('malformed token'), [undefined, 1008, 'expected hello'], [undefined, 1008, 'expected hello']]);
  });

  test('rpc, storage and ratings', async () => {
    const a = await dial('r1');
    see('welcome', a.welcome);
    assert.deepEqual(a.player, { id: 'r1', name: 'Nr1' });
    assert.ok(Math.abs(a.serverNow() - Date.now()) < 1000, 'clock');
    assert.equal(await a.rpc('add', { a: 2, b: 3 }), 5);
    assert.equal(await a.rpc('nothing'), null);
    await fails(a.rpc('nope'), 'unknown method nope');
    await fails(a.rpc('bug'), 'internal error');
    await fails(a.rpc('room.create', { kind: 'nope' }), 'unknown room kind "nope"');
    await fails(a.rpc('room.create', { kind: 5 }), 'bad arguments');
    await fails(a.rpc('room.join', { code: 'nope' }), 'room not found');
    assert.equal(await a.rpc('kv', { deep: ['é', 1.5, null] }), null);
    assert.deepEqual(await a.rpc('kv', 7), { deep: ['é', 1.5, null] });
    assert.equal(await a.rpc('kv', null), 7);
    assert.deepEqual(see('record', await a.rpc('record')), [['a', 247], ['b', -200], ['c', 247], ['', -200]].map(([id, delta]) => ({ id, rating: 1500 + delta, delta })));
    const board = see('leaderboard', await a.rpc('leaderboard'));
    assert.deepEqual([board.length, board[2].id, board[0].wins, board[2].losses], [3, 'b', 1, 1]);
    assert.deepEqual(see('profile', await a.rpc('profile')), { id: 'nobody', name: '', rating: 1500, games: 0, wins: 0, losses: 0, draws: 0 });
  });

  test('rooms: create, join, list, spectate, kick, leave', async () => {
    const [a, b, c, x] = await Promise.all(['m1', 'm2', 'm3', 'banned'].map((s) => dial(s)));
    const room = see('room info', await a.createRoom('basic', true));
    assert.match(room.code, /^[A-HJ-NP-Z2-9]{5}$/);
    assert.deepEqual(room.players, [{ slot: 0, id: 'm1', name: 'Nm1', ready: false }]);
    await fails(x.joinRoom(room.code), 'you are banned');
    await b.joinRoom(` ${room.code.toLowerCase()} `);
    assert.equal((await a.event('room.update', (d) => d.players.length === 2)).players[1].slot, 1);
    await fails(c.joinRoom(room.code), 'room is full');
    await c.spectate(room.id);
    assert.equal((await a.event('room.update', (d) => d.spectators === 1)).players.length, 2);
    assert.ok(!(await a.listRooms('basic')).some((r) => r.id === room.id), 'private rooms are not listed');

    assert.equal(await b.rpc('echo'), 'Nm2');
    await fails(b.rpc('refuse'), 'not today');
    b.send('say', { hi: [1] });
    for (const o of [a, b, c]) assert.deepEqual(await o.event('said'), { from: 1, d: { hi: [1] } });
    b.send('say');
    assert.deepEqual(await a.event('said'), { from: 1, d: null });
    b.relay(Uint8Array.of(9, 8));
    for (const o of [a, c]) assert.deepEqual([...(await o.frame(OP.RELAY)).rest()], [1, 9, 8]);
    a.sendBinary(300, Uint8Array.of(7));
    const u = await b.frame(OP.USER);
    assert.deepEqual([u.u16(), ...u.rest()], [301, 7]);
    assert.ok(!b.frames.some((f) => f[0] === OP.RELAY), 'no echo to the sender');

    a.send('kick', 'm2');
    assert.deepEqual(await b.event('room.left'), { id: room.id });
    assert.equal(b.room, null);
    await fails(b.rpc('echo'), 'unknown method echo');
    await b.joinRoom(room.id);
    assert.equal(await a.leaveRoom().then(() => a.room), null);
    const up = await b.event('room.update', (d) => d.players.length === 1);
    assert.equal(up.players[0].slot, 1, 'seats are stable');
    c.close();
    await b.event('room.update', (d) => d.spectators === 0);
    await b.leaveRoom();
    await fails(a.joinRoom(room.code), 'room not found');
  });

  test('quick match, lists, and one connection per player', async () => {
    const [a, b, c] = await Promise.all(['q1', 'q2', 'q3'].map((s) => dial(s)));
    const ra = await a.quickMatch('basic'), rb = await b.quickMatch('basic'), rc = await c.quickMatch('basic');
    assert.equal(ra.id, rb.id);
    assert.notEqual(rc.id, ra.id, 'full rooms are passed over');
    const list = see('room list', (await c.listRooms('basic')).filter((r) => [ra.id, rc.id].includes(r.id)));
    assert.deepEqual(list[0], { id: ra.id, kind: 'basic', phase: 'lobby', players: 2, max: 2, spectators: 0, open: false, host: 'Nq1' });
    assert.deepEqual([list[1].id, list[1].open], [rc.id, true]);
    const a2 = await dial('q1');
    assert.deepEqual(await a.event('close'), { code: 1008, reason: 'replaced by a newer connection' });
    await b.event('room.update', (d) => d.players.length === 1);
    assert.equal(await a2.rpc('add', { a: 1, b: 1 }), 2);
  });

  test('rollback: frames, slack, hashes, spectators and forfeit', async () => {
    const [a, b, c] = await Promise.all(['b1', 'b2', 'b3'].map((s) => dial(s)));
    const { code } = await a.createRoom('basic', true);
    await b.joinRoom(code);
    a.send('go');
    const st = see('rb.start', await a.event('rb.start'));
    assert.deepEqual([st.slot, st.tickRate, st.params, st.slots], [0, 60, { seed: 5 }, [{ slot: 0, id: 'b1', name: 'Nb1' }, { slot: 1, id: 'b2', name: 'Nb2' }]]);
    assert.ok(Math.abs(st.startAt - a.serverNow()) < 500);
    const w = new BinaryWriter(64).u8(OP.RB_INPUT).u32(0).u8(20);
    for (let i = 0; i < 20; i++) w.u32(i === 3 ? 0xffffffff : 7); // the forfeit bit is the server's alone
    a.sendRaw(w.finish());
    for (let f = 0; f < 25; f++) {
      const r = await a.frame(OP.RB_FRAME);
      assert.deepEqual([r.u32(), r.i16(), r.u8(), r.u32(), r.u32(), r.remaining], [f, 19 - f, 2, f === 3 ? 0x7fffffff : 7, 0, 0]);
    }
    const h = await b.frame(OP.RB_HASH);
    assert.deepEqual([h.u32() % 10, h.u32()], [9, 0xdeadbeef]);
    await c.spectate(code);
    const late = see('rb.start late', await c.event('rb.start'));
    const hist = decodeInputHistory(late.history, 2);
    assert.ok(late.slot === -1 && hist.length === late.historyFrames && hist.length >= 25);
    assert.deepEqual([hist[0], hist[3], hist[19]], [[7, 0], [0x7fffffff, 0], [7, 0]]);
    assert.equal((await c.frame(OP.RB_FRAME)).u32(), hist.length, 'the live stream continues the history');
    await b.leaveRoom();
    for (;;) { const last = await a.rpc('last'); if (last[1] === INPUT_FORFEIT) { assert.equal(last[0], 7); break; } await sleep(20); }
    a.send('stop');
    assert.deepEqual(await a.event('rb.end'), { winner: 1 });
  });

  test('rollback: the browser session stays in sync', async () => {
    const sim = { init: () => ({ sum: 0 }), step: (s, inputs) => { s.sum = (s.sum + inputs[0] + 3 * inputs[1]) >>> 0; }, clone: (s) => ({ ...s }), hash: () => 0xdeadbeef };
    const two = await Promise.all(['s1', 's2'].map((s) => dial(s)));
    const { code } = await two[0].createRoom('basic', true);
    await two[1].joinRoom(code);
    two[0].send('go');
    const ss = await Promise.all(two.map(async (c) => new RollbackSession(c, /** @type {any} */ (sim), await c.event('rb.start'))));
    let desyncs = 0;
    for (const s of ss) /** @type {any} */ (s).on?.('desync', () => { desyncs++; });
    for (const end = Date.now() + 1500; Date.now() < end; await sleep(8)) ss.forEach((s, i) => s.update(1 + i));
    assert.equal(desyncs, 0);
    assert.ok(ss[0].frame > 60, `ran ${ss[0].frame} frames`);
    const last = await two[0].rpc('last');
    assert.deepEqual(last, [1, 2], 'both inputs arrive in time');
    for (const s of ss) /** @type {any} */ (s).dispose?.();
  });

  test('lobby: host, countdowns, results', async () => {
    const [a, b] = await Promise.all(['l1', 'l2'].map((s) => dial(s)));
    const r = see('lobby info', await a.createRoom('lobby'));
    assert.deepEqual(r.meta, { host: 'l1', countdown: 0, extra: 'x' });
    await sleep(500);
    assert.equal(a.room?.phase, 'lobby', 'nobody starts alone by waiting');
    await b.joinRoom(r.code);
    const counting = await a.event('room.update', (d) => d.meta.countdown > 0);
    assert.ok(counting.meta.countdown <= 0.3);
    await a.leaveRoom();
    await b.event('room.update', (d) => d.meta.host === 'l2' && d.meta.countdown === 0);
    await sleep(400);
    assert.equal(b.room?.phase, 'lobby', 'the countdown stopped when the other one left');
    b.send('ready', { ready: true });
    assert.equal((await b.event('room.update', (d) => d.players[0].ready)).phase, 'lobby');
    const playing = await b.event('room.update', (d) => d.phase === 'playing');
    assert.deepEqual([playing.open, playing.meta.countdown], [false, 0]);
    await fails(a.joinRoom(r.code), 'room is not accepting players');
    b.send('end');
    assert.equal((await b.event('room.update', (d) => d.phase === 'results')).players[0].ready, false);
    await b.event('room.update', (d) => d.phase === 'lobby' && d.open);
    await a.joinRoom(r.code);
    a.send('start'); // not the host
    b.send('start');
    await a.event('room.update', (d) => d.phase === 'playing');
  });

  test('prediction: inputs are acknowledged before each snapshot', async () => {
    const a = await dial('p1');
    await a.quickMatch('predict');
    for (let seq = 1; seq <= 20; seq++) {
      const first = Math.max(1, seq - 2), w = new BinaryWriter(32).u8(OP.INPUT).u32(first).u8(seq - first + 1);
      for (let s = first; s <= seq; s++) w.varu(s === 20 ? 0xffffffff : s * 1000);
      a.sendRaw(w.finish());
      await sleep(12);
    }
    let ack = 0;
    while (ack < 20) {
      const b = await a.next(a.frames, (f) => f[0] === OP.SNAPSHOT || f[0] === OP.INPUT_ACK, 'snapshot');
      const r = new BinaryReader(b.subarray(1));
      if (b[0] === OP.INPUT_ACK) { ack = r.u32(); continue; }
      assert.equal(r.u32() % 2, 0);
      if (ack) assert.equal(r.u32(), ack === 20 ? 0xffffffff : ack * 1000);
    }
    const s = await a.rpc('stats');
    assert.ok(s.ack === 20 && s.applied > 5 && s.applied <= 20, JSON.stringify(s));
  });

  test('lockstep: turns, log, hashes, desync, surrender', async () => {
    const [a, b, o] = await Promise.all(['k1', 'k2', 'k3'].map((s) => dial(s)));
    const { code } = await a.createRoom('lock', true);
    await b.joinRoom(code);
    a.send('go');
    const st = see('ls.start', await a.event('ls.start'));
    assert.deepEqual([st.slot, st.turnRate, st.params, st.hashEvery], [0, 10, 'map1', 5]);
    assert.equal((await b.event('ls.start')).slot, 1);
    a.cmd('hi');
    const ta = await a.turnWithCmds();
    assert.deepEqual([ta, await b.turnWithCmds()], [{ turn: ta.turn, cmds: [{ slot: 0, data: 'hi' }] }, ta]);
    assert.deepEqual(await a.event('turn'), { turn: ta.turn, n: 1 });
    b.cmd('12345678'); b.cmd('abcd'); b.cmd('e'); // more than maxTurnBytes: the rest waits a turn
    const t1 = await a.turnWithCmds(), t2 = await a.turnWithCmds();
    assert.deepEqual([t1.cmds, t2], [[{ slot: 1, data: '12345678' }], { turn: t1.turn + 1, cmds: [{ slot: 1, data: 'abcd' }, { slot: 1, data: 'e' }] }]);
    const hash = (c, turn, v) => c.sendRaw(new BinaryWriter(9).u8(OP.LS_HASH).u32(turn).u32(v).finish());
    hash(a, 0, 5); hash(b, 0, 5); hash(a, 1, 1); hash(b, 1, 2);
    assert.deepEqual(await a.event('ls.desync'), { turn: 1 });
    await o.spectate(code);
    const late = see('ls.start late', await o.event('ls.start'));
    const log = new BinaryReader(Buffer.from(late.log, 'base64')), seen = [];
    for (let turn = -1; log.remaining;) { turn += log.varu(); for (let n = log.u8(); n > 0; n--) { log.u8(); seen.push([turn, Buffer.from(log.bytes(log.varu())).toString()]); } }
    assert.deepEqual(seen, [[ta.turn, 'hi'], [t1.turn, '12345678'], [t2.turn, 'abcd'], [t2.turn, 'e']]);
    assert.ok(late.slot === -1 && late.logTurns > t2.turn);
    await b.leaveRoom();
    assert.deepEqual((await a.turnWithCmds()).cmds, [{ slot: 1, data: '' }]);
    a.send('stop');
    assert.equal(await a.event('ls.end'), 'done');
  });

  test('lockstep: dropping out and coming back', async () => {
    const [a, b] = await Promise.all(['j1', 'j2'].map((s) => dial(s)));
    const { code, id } = await a.createRoom('lock', true);
    await b.joinRoom(code);
    a.send('go');
    await b.event('ls.start');
    a.cmd('x');
    let last = (await a.turnWithCmds()).turn;
    b.ws.close();
    const p = see('ls.pause', await a.event('ls.pause'));
    assert.deepEqual([p.waiting.length, p.waiting[0].slot, p.waiting[0].name, p.waiting[0].state], [1, 1, 'Nj2', 'dropped']);
    assert.equal(await a.event('dropped'), 'j2');
    for (;;) { try { last = (await a.turn(250)).turn; } catch { break; } } // turns in flight; then none
    // The browser client takes the slot back by itself, and a real session catches up.
    const b2 = await dial('j2');
    see('welcome rejoin', b2.welcome);
    assert.equal(b2.welcome.rejoin, id);
    const st = see('ls.start rejoin', await b2.event('ls.start'));
    assert.deepEqual([st.slot, st.logTurns, st.pause.waiting[0].state], [1, last + 1, 'syncing']);
    assert.equal(await a.event('rejoined'), 'j2');
    const session = new LockstepSession(b2, /** @type {any} */ ({ tickRate: 20, init: () => ({ n: 0 }), step: (s) => { s.n++; }, hash: (s) => s.n }), st);
    const pump = setInterval(() => session.update(), 10);
    const resume = see('ls.resume', await a.event('ls.resume'));
    assert.ok(Math.abs(resume.resumeAt - a.serverNow() - 200) < 100);
    assert.equal((await a.turn()).turn, last + 1, 'play goes on where it stopped');
    clearInterval(pump);
    b2.cmd('back');
    assert.deepEqual((await a.turnWithCmds()).cmds, [{ slot: 1, data: 'back' }]);
    // Gone for good this time: the server surrenders for them.
    b2.ws.close();
    await a.event('ls.pause');
    await a.event('ls.resume');
    assert.deepEqual((await a.turnWithCmds()).cmds, [{ slot: 1, data: '' }]);
    assert.equal((await dial('j2')).welcome.rejoin, undefined);
  });

  test('card table: views, privacy, cursors, bots and a winner', async () => {
    const [a, b] = await Promise.all(['c1', 'c2'].map((s) => dial(s)));
    const { code } = see('table info', await a.createRoom('table', true));
    await b.joinRoom(code);
    for (const c of [a, b]) c.send('ready', { ready: true });
    const view = (c, match = (_v) => true) => c.event('table', match);
    const pile = (v, id) => v.piles.find((p) => p.id === id);
    const v = see('table view', await view(a));
    assert.deepEqual([v.seat, v.seats.length, v.seats[2].bot, v.size], [0, 4, true, 1000]);
    assert.deepEqual([pile(v, 'deck0').n, pile(v, 'deck0').t, pile(v, 'deck0').c, pile(v, 'deck1').t], [52, true, Array(3).fill({ s: 0, r: 0 }), undefined]);
    assert.deepEqual([pile(v, 'deck0').x, pile(v, 'deck0').y], [-90, 330]);
    a.send('take', { p: 'deck0' });
    const mine = see('table held', await view(a, (w) => w.ack === 1));
    assert.ok(mine.seats[0].held.r > 0 && mine.seats[0].held.i > 0 && pile(mine, 'pile0').d && !pile(mine, 'pile1').d);
    assert.deepEqual((await view(b, (w) => w.seats[0].held)).seats[0].held, { s: 0, r: 0 }, 'the carried card is private');
    a.send('cur', { x: 12.54, y: 9999 });
    assert.deepEqual((await b.event('cur', (d) => d.some((c) => c[0] === 0))).find((c) => c[0] === 0), [0, 12.5, 500]);
    a.send('drop', { p: 'pile1' });
    const home = see('table refused', await view(a, (w) => w.ack === 2));
    assert.deepEqual([pile(home, 'deck0').n, home.moves.find((m) => m.s === 0).ok], [52, false]);
    await b.leaveRoom();
    assert.ok((await view(a, (w) => w.seats[1].bot)).seats[1].name.endsWith('(bot)'));
    let w = home;
    for (let ack = 4; w.winner < 0; ack += 2) {
      a.send('take', { p: 'deck0' }); a.send('drop', { p: 'pile0' });
      w = await view(a, (q) => q.ack >= ack || q.winner >= 0);
    }
    if (w.winner === 0) assert.deepEqual([pile(w, 'pile0').c.at(-1).s, pile(w, 'pile0').c.at(-1).r], [1, 11]);
    const res = (await a.event('room.update', (d) => d.meta.result)).meta;
    assert.deepEqual([see('table result', res).result.winner, res.result.text], [w.winner, 'laid down the Jack of Diamonds']);
  });
});

test('both servers send the same messages', { skip: !hasGo }, () => {
  // Cards in a view may or may not be visible/held depending on the bots' luck, so only the start is compared.
  delete shapes.go['table refused']; delete shapes.node['table refused'];
  assert.ok(Object.keys(shapes.go).length > 15);
  assert.deepEqual(shapes.node, shapes.go);
});

test('each server can open the other\'s database', { skip: !hasGo }, async () => {
  for (const [kind, db] of [['node', 'go.db'], ['go', 'node.db']]) {
    const s = await start(kind, db), c = new Client(s.port, 'r1');
    await c.connect();
    assert.deepEqual((await c.rpc('leaderboard')).map((r) => r.id).sort(), ['a', 'b', 'c'], `${kind} reading ${db}`);
    c.close();
    await s.stop();
  }
});
