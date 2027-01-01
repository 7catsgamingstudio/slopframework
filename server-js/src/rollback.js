import { BinaryReader, BinaryWriter, INPUT_FORFEIT, OP } from '../../client/src/net/codec.js';

/**
 * @typedef {import('./room.js').Player} Player
 * @typedef {import('./room.js').Room} Room
 *
 * A server-clocked rollback session: every tick makes one frame final from the
 * inputs that have arrived (repeating a player's last one if theirs is late) and
 * sends it to everyone. The handler's onFrame steps the authoritative sim, which
 * can be the very module the client runs.
 * @typedef {object} RollbackConfig
 * @property {number} [delay] ms before frame 0 is final; gives clients time to receive rb.start
 * @property {number} [hashEvery] send a state hash every N frames (needs hash)
 * @property {() => number} [hash] checksum (u32) of the authoritative state after the frame just stepped
 * @property {any} [params] game data for every client in rb.start (seed, mode...)
 * @property {boolean} [spectators] stream frames to spectators, who run the match themselves; late ones get
 *   the input history in rb.start and fast-forward
 */

const RING = 256, MAX_AHEAD = 240;

class Slot {
  /** @param {Player} player */
  constructor(player) {
    this.player = player;
    this.frames = new Float64Array(RING).fill(-1);
    this.inputs = new Uint32Array(RING);
    this.last = 0;
    this.latest = -1; // newest frame received from the client
    this.forfeit = false;
  }
}

export class Rollback {
  /** @param {Room} room @param {RollbackConfig} cfg */
  constructor(room, cfg) {
    this.room = room;
    this.cfg = cfg;
    this.startTick = room.tick + 1 + room._ticks(cfg.delay || 0);
    this.next = 0;
    this.slots = room.players.map((p) => new Slot(p));
    this.infos = room.players.map((p, slot) => ({ slot, id: p.id, name: p.name }));
    /** @type {number[]} n inputs per final frame (only with cfg.spectators) */
    this.history = [];
  }

  announce() {
    this.slots.forEach((s, i) => s.player.session.sendEvent('rb.start', this.startMsg(i, false)));
    for (const p of this.room.spectators) p.session.sendEvent('rb.start', this.startMsg(-1, false));
  }

  /** @param {number} slot @param {boolean} withHistory */
  startMsg(slot, withHistory) {
    const n = this.slots.length;
    return {
      startAt: this.room.tickTime(this.startTick), tickRate: this.room.tickRate, slot, slots: this.infos, params: this.cfg.params ?? null,
      ...(withHistory && { history: Buffer.from(encodeInputHistory(this.history, n)).toString('base64'), historyFrames: this.history.length / Math.max(1, n) }),
    };
  }

  /** @param {Player} p */
  addSpectator(p) { p.session.sendEvent('rb.start', this.startMsg(-1, !!this.cfg.spectators)); }

  /** @param {Player} p */
  forfeit(p) { const s = this.slots.find((o) => o.player === p); if (s) s.forfeit = true; }

  /** RB_INPUT: u32 firstFrame, u8 count, count x u32. @param {Player} p @param {Uint8Array} b */
  input(p, b) {
    const s = this.slots.find((o) => o.player === p);
    if (!s || s.forfeit) return;
    try {
      const rd = new BinaryReader(b), first = rd.u32(), n = rd.u8();
      for (let i = 0; i < n; i++) {
        const v = rd.u32(), f = first + i;
        if (f < this.next || f >= this.next + MAX_AHEAD) continue;
        s.frames[f % RING] = f;
        s.inputs[f % RING] = v & ~INPUT_FORFEIT;
      }
      if (n > 0) s.latest = Math.max(s.latest, first + n - 1);
    } catch { /* too short */ }
  }

  /** @param {number} slack @param {number} frame @param {number[]} inputs */
  _frame(slack, frame, inputs) {
    const w = new BinaryWriter(8 + 4 * inputs.length).u8(OP.RB_FRAME).u32(frame).i16(slack).u8(inputs.length);
    for (const v of inputs) w.u32(v);
    return w.finish();
  }

  step() {
    const { room, cfg } = this, f = this.next, idx = f % RING;
    const inputs = this.slots.map((s) => {
      if (s.frames[idx] === f) s.last = s.inputs[idx];
      return s.forfeit ? (s.last | INPUT_FORFEIT) >>> 0 : s.last;
    });
    if (cfg.spectators) {
      this.history.push(...inputs);
      if (room.spectators.length) {
        const frame = this._frame(0, f, inputs);
        for (const p of room.spectators) p.session.sendBinary(frame);
      }
    }
    for (const s of this.slots) {
      if (!s.forfeit) s.player.session.sendBinary(this._frame(Math.max(-32768, Math.min(32767, s.latest - f)), f, inputs));
    }
    this.next++;
    room._call('onFrame', f, inputs);
    if (room._rb !== this) return; // the handler stopped the session
    if (cfg.hash && cfg.hashEvery && (f + 1) % cfg.hashEvery === 0) {
      const frame = new BinaryWriter(9).u8(OP.RB_HASH).u32(f).u32(cfg.hash()).finish();
      for (const s of this.slots) if (!s.forfeit) s.player.session.sendBinary(frame);
      if (cfg.spectators) for (const p of room.spectators) p.session.sendBinary(frame);
    }
  }
}

/**
 * Run-length encodes frames of n inputs each: repeated (varu runLength, n x varu input).
 * codec.js decodeInputHistory reads it. @param {ArrayLike<number>} history @param {number} n
 */
export function encodeInputHistory(history, n) {
  const w = new BinaryWriter(64), frames = n ? Math.floor(history.length / n) : 0;
  const same = (/** @type {number} */ a, /** @type {number} */ b) => { for (let i = 0; i < n; i++) if (history[a * n + i] !== history[b * n + i]) return false; return true; };
  for (let f = 0; f < frames;) {
    let run = 1;
    while (f + run < frames && same(f + run, f)) run++;
    w.varu(run);
    for (let i = 0; i < n; i++) w.varu(history[f * n + i] >>> 0);
    f += run;
  }
  return w.finish();
}
