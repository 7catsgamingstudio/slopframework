// Input queues for server-authoritative games with client-side prediction.
//
// Each client numbers its inputs (one per simulation tick) and streams them,
// repeating the last few against loss. onTick takes exactly one input per
// player per tick with room.nextInput, so the server applies the same inputs in
// the same order as the client predicted with. Before every snapshot a player
// gets the number of the last input applied; the client rewinds its own entity
// to the snapshot and replays what came after.
//
//   room.setTickRate(60);
//   room.enableInputQueue();
//   room.enableStateSync(3, encode);
//   // onTick: for (const p of room.players) applyInput(p, room.nextInput(p).input);
import { BinaryReader, BinaryWriter, OP } from '../../client/src/net/codec.js';

/**
 * @typedef {import('./room.js').Player} Player
 * @typedef {object} InputConfig
 * @property {number} [buffer] inputs to hold back before applying the first one, against jitter (default 1)
 * @property {number} [max] queue depth above which old inputs are skipped, so that a client that runs fast
 *   or bursts after a stall doesn't drift behind (default buffer + 7)
 * @typedef {{inputs: Map<number, number>, next: number, newest: number, started: boolean, last: number, ack: number,
 *   stats: {applied: number, starved: number, skipped: number}}} Queue
 */

export class InputQueue {
  /** @param {InputConfig} [cfg] */
  constructor({ buffer = 1, max = 0 } = {}) {
    this.buffer = Math.max(1, buffer);
    this.max = max > this.buffer ? max : this.buffer + 7;
    /** @type {Map<Player, Queue>} */
    this.players = new Map();
  }

  /** @param {Player} p */
  next(p) {
    const q = this.players.get(p);
    if (!q?.started) return { input: 0, fresh: false };
    const depth = (q.newest - q.next) | 0;
    if (depth >= this.max) {
      const skip = depth - this.buffer;
      for (let i = 0; i < skip; i++) q.inputs.delete((q.next + i) >>> 0);
      q.next = (q.next + skip) >>> 0;
      q.stats.skipped += skip;
    }
    const input = q.inputs.get(q.next);
    if (input === undefined) { q.stats.starved++; return { input: q.last, fresh: false }; }
    q.inputs.delete(q.next);
    q.last = input;
    q.ack = q.next;
    q.next = (q.next + 1) >>> 0;
    q.stats.applied++;
    return { input, fresh: true };
  }

  /** INPUT: u32 firstSeq, u8 count, count x varu. @param {Player} p @param {Uint8Array} b */
  receive(p, b) {
    if (p.spectator) return;
    let q = this.players.get(p);
    if (!q) this.players.set(p, (q = { inputs: new Map(), next: 0, newest: 0, started: false, last: 0, ack: 0, stats: { applied: 0, starved: 0, skipped: 0 } }));
    try {
      const rd = new BinaryReader(b), first = rd.u32(), n = rd.u8();
      for (let i = 0; i < n; i++) {
        const input = rd.varu() >>> 0, seq = (first + i) >>> 0;
        if (q.started && ((seq - q.next) | 0) < 0) continue; // already applied or skipped
        if (q.started && ((seq - q.newest) | 0) > 64) continue; // absurdly far ahead
        if (!q.inputs.has(seq)) q.inputs.set(seq, input);
        if (!q.started || ((seq - q.newest) | 0) > 0) q.newest = seq;
      }
    } catch { return; } // too short
    if (!q.started && q.inputs.size >= this.buffer) {
      // Start at the oldest input held.
      let oldest = q.newest;
      for (const s of q.inputs.keys()) if (((s - oldest) | 0) < 0) oldest = s;
      q.next = oldest;
      q.ack = (oldest - 1) >>> 0;
      q.started = true;
    }
  }

  /** @param {Player} p */
  sendAck(p) {
    const q = this.players.get(p);
    if (q?.started) p.session.sendBinary(new BinaryWriter(5).u8(OP.INPUT_ACK).u32(q.ack).finish());
  }
}
