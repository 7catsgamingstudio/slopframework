import { BinaryReader, BinaryWriter, OP } from '../../client/src/net/codec.js';

/**
 * @typedef {import('./room.js').Player} Player
 * @typedef {import('./room.js').Room} Room
 *
 * A command-relay lockstep session. The server never runs the simulation: it
 * clocks turns, stamps each command with the next turn and relays every turn to
 * all members, who run the deterministic sim from the same stream. A slow client
 * only delays its own commands. An empty command is a surrender, which the server
 * also sends for a player who leaves.
 * @typedef {object} LockstepConfig
 * @property {number} [turnEvery] room ticks per turn (default 1)
 * @property {number} [delay] ms before turn 0 is final (gives clients time to load)
 * @property {number} [hashEvery] clients report a state hash after every Nth turn (0 = never); different hashes
 *   are broadcast as "ls.desync" {turn} and passed to onDesync
 * @property {number} [maxTurnBytes] one player's command bytes per turn (default 2048); the rest wait
 * @property {any} [params] game data for every client in ls.start (map, seed...)
 * @property {number} [rejoinWindow] ms to hold the slot of a player whose connection drops: the turn clock pauses
 *   ("ls.pause") until they are back and have caught up, or the time is over and the server surrenders for them.
 *   0 (default): they surrender at once
 * @property {number} [resumeDelay] countdown in ms before play goes on after a pause (default 3000)
 * @property {number} [syncTimeout] ms a rejoining client may take to catch up before play goes on (default 30000)
 */

class Slot {
  /** @param {Player} p */
  constructor(p) {
    /** @type {Player|null} */
    this.player = p;
    this.id = p.id;
    this.name = p.name;
    this.seat = p.slot; // restored on rejoin
    /** @type {Uint8Array[]} */
    this.pending = [];
    this.gone = false;
    /** Either of these pauses the turn clock until the deadline (a tick). */
    this.dropped = false;
    this.syncing = false;
    this.deadline = 0;
  }
  get waiting() { return this.dropped || this.syncing; }
}

const SURRENDER = new Uint8Array(0);

export class Lockstep {
  /** @param {Room} room @param {LockstepConfig} cfg */
  constructor(room, cfg) {
    this.room = room;
    this.turnEvery = Math.max(1, cfg.turnEvery || 1);
    this.maxTurnBytes = cfg.maxTurnBytes || 2048;
    this.hashEvery = cfg.hashEvery || 0;
    this.params = cfg.params ?? null;
    this.rejoinWindow = cfg.rejoinWindow || 0;
    this.resumeDelay = cfg.resumeDelay || 3000;
    this.syncTimeout = cfg.syncTimeout || 30_000;
    this.startTick = room.tick + 1 + room._ticks(cfg.delay || 0);
    this.next = 0; // next turn to finalise
    this.slots = room.players.map((p) => new Slot(p));
    this.infos = room.players.map((p, slot) => ({ slot, id: p.id, name: p.name }));
    this.log = new BinaryWriter(1024); // varu turnDelta, u8 n, n x (u8 slot, varu len, bytes)
    this.logLast = -1;
    /** @type {Map<number, Map<number, number>>} turn -> slot -> hash */
    this.hashes = new Map();
    this.paused = false;
    this.resumeAt = 0; // no turn is final before this tick
  }

  announce() {
    this.slots.forEach((s, i) => s.player?.session.sendEvent('ls.start', this.startMsg(i, false)));
    for (const p of this.room.spectators) p.session.sendEvent('ls.start', this.startMsg(-1, false));
  }

  /** @param {number} slot @param {boolean} withLog */
  startMsg(slot, withLog) {
    return {
      startAt: this.room.tickTime(this.startTick), turnRate: this.room.tickRate / this.turnEvery,
      slot, slots: this.infos, params: this.params, hashEvery: this.hashEvery,
      ...(withLog && { log: Buffer.from(this.log.finish()).toString('base64'), logTurns: this.next }),
      ...(this.paused && { pause: this.pauseMsg() }),
    };
  }

  /** The slots play is waiting for. */
  pauseMsg() {
    return {
      waiting: this.slots.flatMap((s, slot) => (s.waiting
        ? [{ slot, name: s.name, state: s.syncing ? 'syncing' : 'dropped', until: this.room.tickTime(s.deadline) }] : [])),
    };
  }

  /** @param {Player} p */
  _slot(p) { return this.slots.find((s) => s.player === p); }

  /** Holds a disconnected player's slot; false if the session doesn't (then call leave). @param {Player} p */
  drop(p) {
    const s = this._slot(p);
    if (this.rejoinWindow <= 0 || !s || s.gone) return false;
    s.player = null;
    s.dropped = true;
    s.syncing = false;
    s.deadline = this.room.tick + this.room._ticks(this.rejoinWindow);
    this.room.server._rejoin.set(s.id, this.room);
    this.paused = true;
    this.room.broadcast('ls.pause', this.pauseMsg());
    return true;
  }

  /** The dropped slot waiting for a player, or -1. @param {string} id */
  rejoinSlot(id) { return this.slots.findIndex((s) => s.dropped && s.id === id); }

  /** Gives slot i to p, who now fast-forwards through the log. @param {number} i @param {Player} p */
  rejoin(i, p) {
    const s = this.slots[i];
    s.player = p;
    s.dropped = false;
    s.syncing = true;
    s.deadline = this.room.tick + this.room._ticks(this.syncTimeout);
    this._release(s);
    p.session.sendEvent('ls.start', this.startMsg(i, true));
    this.room.broadcast('ls.pause', this.pauseMsg());
  }

  /** @param {Slot} s */
  _release(s) { const m = this.room.server._rejoin; if (m.get(s.id) === this.room) m.delete(s.id); }
  /** The session is over: nobody can come back to it. */
  releaseSlots() { for (const s of this.slots) if (s.dropped) this._release(s); }

  /** A rejoined player has caught up. @param {Player} p */
  ready(p) {
    const s = this._slot(p);
    if (s?.syncing) { s.syncing = false; this._update(); }
  }

  /** Expires deadlines, and resumes once nobody is waited for. */
  _update() {
    const { room } = this;
    let changed = false;
    for (const s of this.slots) {
      if (!s.waiting || room.tick < s.deadline) continue;
      changed = true;
      if (s.dropped) { // didn't come back in time
        s.dropped = false;
        s.gone = true;
        s.pending.push(SURRENDER);
        this._release(s);
      } else s.syncing = false; // too slow: it goes on from wherever it is
    }
    if (this.slots.some((s) => s.waiting)) {
      if (changed) room.broadcast('ls.pause', this.pauseMsg());
      return;
    }
    // startTick moves so that turn timing stays startTick + turn * turnEvery.
    this.paused = false;
    this.resumeAt = room.tick + room._ticks(this.resumeDelay);
    this.startTick = this.resumeAt - this.next * this.turnEvery;
    room.broadcast('ls.resume', { startAt: room.tickTime(this.startTick), resumeAt: room.tickTime(this.resumeAt) });
    if (!room.players.length && !room.spectators.length) room.close();
  }

  /** A player who left surrenders. @param {Player} p */
  leave(p) {
    const s = this._slot(p);
    if (!s || s.gone) return;
    s.gone = true;
    s.pending.push(SURRENDER);
    // They may have left while catching up after a rejoin: don't wait for them.
    if (s.syncing) { s.syncing = false; this._update(); }
  }

  /** LS_CMD: one command. @param {Player} p @param {Uint8Array} b */
  cmd(p, b) {
    const s = this._slot(p);
    if (s && !s.gone && s.pending.length < 64) s.pending.push(b);
  }

  /** LS_HASH: u32 turn, u32 hash. @param {Player} p @param {Uint8Array} b */
  hash(p, b) {
    const i = this.slots.findIndex((s) => s.player === p);
    if (i < 0 || this.hashEvery <= 0 || b.length < 8) return;
    const rd = new BinaryReader(b), turn = rd.u32(), h = rd.u32();
    if (turn >= this.next || this.next - turn > 10_000) return;
    let m = this.hashes.get(turn);
    if (!m) this.hashes.set(turn, (m = new Map()));
    m.set(i, h);
    if (m.size < this.slots.filter((s) => !s.gone).length) return;
    this.hashes.delete(turn);
    if (new Set(m.values()).size > 1) {
      this.room.broadcast('ls.desync', { turn });
      this.room._call('onDesync', turn, m);
    }
  }

  step() {
    const { room } = this;
    if (this.paused) { this._update(); return; }
    if (room.tick < this.resumeAt || (room.tick - this.startTick) % this.turnEvery !== 0) return;
    const turn = this.next;
    /** @type {{slot: number, data: Uint8Array}[]} */
    const cmds = [];
    this.slots.forEach((s, slot) => {
      let used = 0, k = 0;
      for (; k < s.pending.length && k < 32 && cmds.length < 255; k++) {
        const c = s.pending[k];
        if (used > 0 && used + c.length > this.maxTurnBytes) break;
        used += c.length;
        cmds.push({ slot, data: c });
      }
      s.pending.splice(0, k);
    });
    const w = new BinaryWriter(64).u8(OP.LS_TURN).u32(turn).u8(cmds.length);
    for (const c of cmds) w.u8(c.slot).varu(c.data.length).bytes(c.data);
    const frame = w.finish();
    if (cmds.length) {
      this.log.varu(turn - this.logLast).bytes(frame.subarray(5));
      this.logLast = turn;
    }
    room.broadcastBinary(frame);
    this.next++;
    // Forget hash reports that can no longer complete.
    if (this.hashes.size > 64) for (const t of this.hashes.keys()) if (this.next - t > 600) this.hashes.delete(t);
    if (cmds.length) room._call('onTurn', turn, cmds);
  }
}
