// The Node half of conformance.test.js; the Go half is server/conformance/main.go.
// Change them together.
import { parseArgs } from 'node:util';
import { BinaryWriter, DB, GameServer, Lobby, leaderboard, profile, recordMatch, setupRatings } from '../src/index.js';
import { newTableRoom } from '../examples/jackyd.js';

const { values } = parseArgs({ options: { key: { type: 'string' }, db: { type: 'string' } } });
const db = new DB(values.db);
setupRatings(db);

/** Relay, messages, binary messages, room RPCs and rollback. */
class Basic {
  init(r) {
    r.setTickRate(60);
    r.enableRelay();
    r.handleRPC('echo', (c) => c.player.name);
    r.handleRPC('refuse', () => { throw new Error('not today'); });
    r.handleRPC('last', () => this.last);
  }
  onJoin(r, p) { if (p.id === 'banned') throw new Error('you are banned'); }
  onMessage(r, p, e, d) {
    if (e === 'say') r.broadcast('said', { from: p.slot, d });
    if (e === 'kick') r.kick(r.playerByID(d));
    if (e === 'go') r.startRollback({ delay: 50, hashEvery: 10, hash: () => 0xdeadbeef, params: { seed: 5 }, spectators: true });
    if (e === 'stop') r.stopRollback({ winner: 1 });
  }
  onBinary(r, p, type, b) { r.broadcastUser(type + 1, b); }
  onFrame(r, f, inputs) { this.last = inputs; }
}

/** The match flow; "end" finishes the match. */
class Flow extends Lobby {
  constructor() { super({ minPlayers: 1, readyCountdown: 100, autoCountdown: 300, resultsDuration: 200 }, { extra: 'x' }); }
  init(r) { super.init(r); r.setTickRate(30); }
  onMessage(r, p, e, d) { if (!this.handleLobby(r, p, e, d) && e === 'end') this.finish(r); }
}

/** Queued inputs, snapshotting the last one applied. */
class Predict {
  last = 0;
  init(r) {
    r.setTickRate(60);
    r.enableInputQueue({ buffer: 1 });
    r.enableStateSync(2, () => new BinaryWriter(4).u32(this.last).finish());
    r.handleRPC('stats', ({ player }) => ({ applied: r.inputStats(player).applied, ack: r.inputAck(player) }));
  }
  onTick(r) { for (const p of r.players) { const { input, fresh } = r.nextInput(p); if (fresh) this.last = input; } }
}

/** Lockstep with rejoining. */
class Lock {
  init(r) { r.setTickRate(20); }
  onMessage(r, p, e) {
    if (e === 'go') r.startLockstep({ turnEvery: 2, delay: 50, hashEvery: 5, params: 'map1', maxTurnBytes: 10, rejoinWindow: 700, resumeDelay: 200, syncTimeout: 2000 });
    if (e === 'stop') r.stopLockstep('done');
  }
  onTurn(r, turn, cmds) { r.broadcast('turn', { turn, n: cmds.length }); }
  onDrop(r, p) { r.broadcast('dropped', p.id); }
  onRejoin(r, p) { r.broadcast('rejoined', p.id); }
}

const srv = new GameServer({ name: 'test', publicKey: values.key, db, originPatterns: ['*.friend.example'] });
srv.defineRoom('basic', 2, () => new Basic());
srv.defineRoom('lobby', 4, () => new Flow());
srv.defineRoom('predict', 2, () => new Predict());
srv.defineRoom('lock', 3, () => new Lock());
srv.defineRoom('table', 8, () => { const r = newTableRoom(); r.lobby.readyCountdown = 100; return r; });
srv.handleRPC('add', ({ args }) => args.a + args.b);
srv.handleRPC('bug', () => { const m = null; m.x = 1; });
srv.handleRPC('nothing', () => {});
srv.handleRPC('kv', ({ session, args }) => { // stores args, returns what was there
  const old = db.playerGet(session.playerID, 'k');
  db.playerSet(session.playerID, 'k', args);
  return old;
});
srv.handleRPC('record', () => recordMatch(db, [{ id: 'a', name: 'A', place: 1, team: 1 }, { id: 'b', name: 'B', place: 2, team: 2 }, { id: 'c', name: 'C', place: 1, team: 1 }, { id: '', name: 'bot', place: 2 }]));
srv.handleRPC('leaderboard', () => leaderboard(db, 10));
srv.handleRPC('profile', () => profile(db, 'nobody'));
console.log('port', await srv.listen('127.0.0.1:0'));
