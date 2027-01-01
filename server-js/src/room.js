import { BinaryReader, BinaryWriter, OP } from '../../client/src/net/codec.js';
import { InputQueue } from './predict.js';
import { Rollback } from './rollback.js';
import { Lockstep } from './lockstep.js';
import { userFrame } from './session.js';
import { clientError, now } from './util.js';

/**
 * @typedef {import('./session.js').Session} Session
 * @typedef {import('./server.js').RPCFunc} RPCFunc
 *
 * @typedef {object} Player a member of a room (a playing slot or a spectator)
 * @property {Session} session
 * @property {string} id
 * @property {string} name
 * @property {number} slot stable seat index; -1 for spectators
 * @property {boolean} spectator
 * @property {boolean} ready
 * @property {any} data free for the game to use
 *
 * @typedef {{id: string, code: string, kind: string, private: boolean, phase: string, open: boolean, max: number,
 *   players: {slot: number, id: string, name: string, ready: boolean}[], spectators: number, meta: any}} RoomInfo
 */

/**
 * What a game implements; every method is optional. An exception is logged and
 * the room carries on. Only onJoin has to answer at once, the others may be async.
 * @typedef {object} RoomHandler
 * @property {(r: Room) => void} [init] the room was created: set the tick rate, RPCs...
 * @property {(r: Room, p: Player) => void} [onJoin] throw an Error to refuse a player (not asked for spectators)
 * @property {(r: Room, p: Player) => void} [onJoined] a player or spectator was added; room.update comes after this
 * @property {(r: Room, p: Player) => void} [onLeave] a player or spectator left
 * @property {(r: Room, tick: number) => void} [onTick]
 * @property {(r: Room, p: Player, event: string, data: any) => void} [onMessage] client.send(event, data); check the data
 * @property {(r: Room, p: Player, type: number, payload: Uint8Array) => void} [onBinary] client.sendBinary(type, payload)
 * @property {(r: Room, frame: number, inputs: number[]) => void} [onFrame] a final rollback frame: step your sim
 * @property {(r: Room, turn: number, cmds: {slot: number, data: Uint8Array}[]) => void} [onTurn] a lockstep turn with commands
 * @property {(r: Room, turn: number, hashes: Map<number, number>) => void} [onDesync] players reported different hashes (by slot)
 * @property {(r: Room, p: Player) => void} [onDrop] instead of onLeave: the connection dropped, lockstep holds the slot
 * @property {(r: Room, p: Player) => void} [onRejoin] a dropped player took their slot back
 * @property {(r: Room) => void} [onClose]
 */

/** A match instance. */
export class Room {
  /**
   * @param {import('./server.js').GameServer} server
   * @param {{id: string, code: string, kind: string, isPrivate: boolean, maxPlayers: number, handler: RoomHandler}} o
   */
  constructor(server, { id, code, kind, isPrivate, maxPlayers, handler }) {
    this.server = server;
    this.id = id;
    this.code = code;
    this.kind = kind;
    this.private = isPrivate;
    this.maxPlayers = maxPlayers;
    this.handler = handler;
    /** A free-form label shown in room lists and room.update. */
    this.phase = 'lobby';
    /** Game data published with room.update. @type {any} */
    this.meta = null;
    /** May new players join? (Spectators always may.) */
    this.open = true;
    /** Playing members by slot. Replaced, never changed, so it is safe to loop over while someone leaves. @type {readonly Player[]} */
    this.players = [];
    /** @type {readonly Player[]} */
    this.spectators = [];
    this.closed = false;
    /** @type {Map<string, RPCFunc>} */
    this.rpcs = new Map();
    /** Ticks per second; see setTickRate. */
    this.tickRate = 0;
    this.tick = 0;
    this._epoch = 0;
    /** @type {any} */
    this._timer = null;
    /** @type {Set<any>} */
    this._timers = new Set();
    /** @type {Rollback|null} */
    this._rb = null;
    /** @type {Lockstep|null} */
    this._ls = null;
    /** @type {InputQueue|null} */
    this._iq = null;
    /** @type {{every: number, spectatorsOnly: boolean, encode: () => Uint8Array|null|undefined}|null} */
    this._sync = null;
    this._relay = false;
  }

  get log() { return this.server.log; }

  /** Runs fn, logging what it throws (now or, if async, later). @param {string} what @param {() => any} fn */
  _safe(what, fn) {
    const fail = (/** @type {any} */ e) => this.log.error('room handler failed', { room: this.id, what, err: e });
    try {
      const v = fn();
      if (v && typeof v.then === 'function') v.then(null, fail);
    } catch (e) { fail(e); }
  }

  /** Calls a handler method if the game has it. @param {keyof RoomHandler} name @param {...any} args */
  _call(name, ...args) {
    const h = /** @type {any} */ (this.handler);
    if (typeof h[name] === 'function') this._safe(name, () => h[name](this, ...args));
  }

  /** Runs fn soon, unless the room has closed by then (false: it already has). @param {() => void} fn */
  do(fn) { return !this.closed && !!this.after(0, fn); }

  /** Runs fn after ms unless the room closes first. Returns a function that cancels it. @param {number} ms @param {() => void} fn */
  after(ms, fn) {
    if (this.closed) return () => {};
    const t = setTimeout(() => { this._timers.delete(t); this._safe('after', fn); }, ms);
    this._timers.add(t);
    return () => { clearTimeout(t); this._timers.delete(t); };
  }

  // --- ticks ------------------------------------------------------------------------

  /** Starts (hz > 0) or stops (0) the room tick. @param {number} hz */
  setTickRate(hz) {
    this.tickRate = hz;
    if (hz > 0) { this._epoch = now(); this.tick = 0; }
    this._schedule();
  }

  /** The server time (unix ms) at which tick n happens. @param {number} n */
  tickTime(n) { return this._epoch + (n * 1000) / this.tickRate; }

  /** Whole ticks in ms. @param {number} ms */
  _ticks(ms) { return Math.floor((ms * this.tickRate) / 1000 + 1e-6); }

  _schedule() {
    clearTimeout(this._timer);
    if (this.closed || this.tickRate <= 0) return;
    this._timer = setTimeout(() => this._run(), Math.max(0, this.tickTime(this.tick + 1) - now()));
  }

  _run() {
    for (let n = 0; !this.closed && this.tickRate > 0 && now() >= this.tickTime(this.tick + 1);) {
      this.tick++;
      this._tick();
      if (++n > 30) {
        // Hopelessly behind (the machine was suspended, or a debugger): skip ahead.
        this.log.warn('room tick overrun, skipping', { room: this.id });
        this._epoch = now() - (this.tick * 1000) / this.tickRate;
        break;
      }
    }
    this._schedule();
  }

  _tick() {
    this._call('onTick', this.tick);
    if (this._rb && this.tick >= this._rb.startTick) this._safe('rollback', () => this._rb?.step());
    if (this._ls && (this._ls.paused || this.tick >= this._ls.startTick)) this._safe('lockstep', () => this._ls?.step());
    if (this._sync && this.tick % this._sync.every === 0) this._safe('state sync', () => this._snapshot());
  }

  // --- members ------------------------------------------------------------------------

  /** Players, then spectators. */
  members() { return [...this.players, ...this.spectators]; }

  /** @param {string} id */
  playerByID(id) { return this.members().find((p) => p.id === id) || null; }

  /** @param {Session} s */
  _member(s) { return this.players.find((p) => p.session === s) || this.spectators.find((p) => p.session === s); }

  /** Registers a room RPC: client.rpc(method, args) while in the room. @param {string} method @param {RPCFunc} fn */
  handleRPC(method, fn) { this.rpcs.set(method, fn); }

  /** Sends an event to every member. @param {string} event @param {any} [data] */
  broadcast(event, data) {
    const text = JSON.stringify({ t: 'evt', e: event, d: data ?? null });
    for (const p of this.members()) p.session._send(text);
  }

  /** Sends a raw frame (opcode first) to every member but `except`. Don't change the bytes afterwards. @param {Uint8Array} bytes @param {Player|null} [except] */
  broadcastBinary(bytes, except = null) { for (const p of this.members()) if (p !== except) p.session.sendBinary(bytes); }

  /** Sends a game-defined binary message to every member. @param {number} type u16 @param {Uint8Array} payload */
  broadcastUser(type, payload) { this.broadcastBinary(userFrame(type, payload)); }

  /** @returns {RoomInfo} */
  info() {
    return {
      id: this.id, code: this.code, kind: this.kind, private: this.private, phase: this.phase, open: this.open, max: this.maxPlayers,
      players: this.players.map(({ slot, id, name, ready }) => ({ slot, id, name, ready })), spectators: this.spectators.length, meta: this.meta,
    };
  }

  /** Broadcasts room.update with the current info and meta. */
  publish() { if (!this.closed) this.broadcast('room.update', this.info()); }

  /** Throws when refused. @param {Session} s @param {boolean} spectate */
  _join(s, spectate) {
    if (this.closed) throw new Error('room closed');
    /** @type {Player} */
    const p = { session: s, id: s.playerID, name: s.name, slot: -1, spectator: spectate, ready: false, data: undefined };
    const seat = () => { this.players = [...this.players, p].sort((a, b) => a.slot - b.slot); s.room = this; };
    // A player whose connection dropped mid-match takes their seat back.
    const held = spectate || !this._ls ? -1 : this._ls.rejoinSlot(p.id);
    if (held >= 0 && this._ls) {
      p.slot = this._ls.slots[held].seat;
      seat();
      this._ls.rejoin(held, p);
      this._call('onRejoin', p);
      this.publish();
      return this.info();
    }
    if (spectate) {
      this.spectators = [...this.spectators, p];
      s.room = this;
      this._rb?.addSpectator(p);
      if (this._ls) s.sendEvent('ls.start', this._ls.startMsg(-1, true));
    } else {
      if (!this.open) throw new Error('room is not accepting players');
      if (this.players.length >= this.maxPlayers) throw new Error('room is full');
      p.slot = 0;
      while (this.players.some((o) => o.slot === p.slot)) p.slot++;
      if (this.handler.onJoin) {
        let v;
        try { v = /** @type {any} */ (this.handler.onJoin(this, p)); } catch (e) { throw clientError(e, this.log, 'onJoin'); }
        if (v && typeof v.then === 'function') {
          v.then(null, () => {});
          throw clientError(new TypeError('onJoin must not be async'), this.log, 'onJoin');
        }
      }
      seat();
    }
    this._call('onJoined', p);
    this.publish();
    return this.info();
  }

  /** @param {Session} s @param {boolean} dropped the connection closed, rather than an explicit leave */
  _remove(s, dropped) {
    const gone = this._member(s);
    if (!gone) return;
    this.players = this.players.filter((p) => p !== gone);
    this.spectators = this.spectators.filter((p) => p !== gone);
    s.room = null;
    s.sendEvent('room.left', { id: this.id });
    this._rb?.forfeit(gone);
    this._iq?.players.delete(gone);
    const held = !!this._ls && dropped && !gone.spectator && this._ls.drop(gone);
    if (!held) this._ls?.leave(gone);
    this._call(held && this.handler.onDrop ? 'onDrop' : 'onLeave', gone);
    // An empty room stays open while it waits for a dropped player.
    if (!this.players.length && !this.spectators.length && !this._ls?.paused) this.close();
    else this.publish();
  }

  /** Removes a member from the room. @param {Player} p */
  kick(p) { this._remove(p.session, false); }

  /** Shuts the room down, removing all members. */
  close() {
    if (this.closed) return;
    this.closed = true;
    const members = this.members();
    this.players = this.spectators = [];
    for (const p of members) { p.session.room = null; p.session.sendEvent('room.left', { id: this.id }); }
    clearTimeout(this._timer);
    for (const t of this._timers) clearTimeout(t);
    this._timers.clear();
    this._ls?.releaseSlots();
    this._call('onClose');
    this.server._removeRoom(this);
  }

  // --- messages -------------------------------------------------------------------------

  /** @param {Session} s @param {string} event @param {any} data */
  _message(s, event, data) {
    const p = this._member(s);
    if (!p) return;
    if (event === 'ls.ready' && this._ls) this._ls.ready(p);
    else this._call('onMessage', p, event, data);
  }

  /** @param {Session} s @param {Uint8Array} data */
  _binary(s, data) {
    const p = this._member(s);
    if (!p) return;
    const body = data.subarray(1);
    switch (data[0]) {
      case OP.RB_INPUT: this._rb?.input(p, body); break;
      case OP.INPUT: this._iq?.receive(p, body); break;
      case OP.LS_CMD: this._ls?.cmd(p, body); break;
      case OP.LS_HASH: this._ls?.hash(p, body); break;
      case OP.RELAY:
        if (this._relay) this.broadcastBinary(new BinaryWriter(data.length + 1).u8(OP.RELAY).u8(p.slot).bytes(body).finish(), p);
        break;
      case OP.USER:
        if (data.length >= 3) { const rd = new BinaryReader(body); this._call('onBinary', p, rd.u16(), rd.rest()); }
        break;
    }
  }

  /** Forwards client.relay payloads to the other members. */
  enableRelay() { this._relay = true; }

  // --- state sync -------------------------------------------------------------------------

  /**
   * Broadcasts encode() as a snapshot every `everyTicks` ticks (none when it returns nothing).
   * @param {number} everyTicks @param {() => Uint8Array|null|undefined} encode @param {{spectatorsOnly?: boolean}} [o]
   */
  enableStateSync(everyTicks, encode, { spectatorsOnly = false } = {}) { this._sync = { every: Math.max(1, everyTicks), encode, spectatorsOnly }; }
  disableStateSync() { this._sync = null; }

  _snapshot() {
    const ss = this._sync;
    if (!ss) return;
    const to = ss.spectatorsOnly ? this.spectators : this.members();
    const payload = to.length ? ss.encode() : null;
    if (!payload) return;
    const frame = new BinaryWriter(5 + payload.length).u8(OP.SNAPSHOT).u32(this.tick).bytes(payload).finish();
    for (const p of to) {
      if (!p.spectator) this._iq?.sendAck(p);
      p.session.sendBinary(frame);
    }
  }

  // --- input queues (prediction) -------------------------------------------------------------

  /** Starts accepting input streams from players (client: InputPredictor). See predict.js. @param {import('./predict.js').InputConfig} [cfg] */
  enableInputQueue(cfg) { this._iq = new InputQueue(cfg); }
  /**
   * The input to apply for p this tick; fresh is false when none had arrived (the last one is
   * repeated). Call it once per player per tick. @param {Player} p @returns {{input: number, fresh: boolean}}
   */
  nextInput(p) { return this._iq ? this._iq.next(p) : { input: 0, fresh: false }; }
  /** The sequence number of p's last applied input. @param {Player} p */
  inputAck(p) { return this._iq?.players.get(p)?.ack ?? 0; }
  /** Queue counters, for debugging. @param {Player} p */
  inputStats(p) { return { ...(this._iq?.players.get(p)?.stats ?? { applied: 0, starved: 0, skipped: 0 }) }; }
  /** Forgets all queued inputs (e.g. between races); each queue restarts at the next input seen. */
  resetInputs() { this._iq?.players.clear(); }

  // --- rollback ------------------------------------------------------------------------------

  /**
   * Begins a rollback session with the current players, in slot order, as rollback slots 0..n-1
   * (client: RollbackSession). Needs a tick rate, which is the frame rate. See rollback.js.
   * @param {import('./rollback.js').RollbackConfig} [cfg]
   */
  startRollback(cfg = {}) {
    if (this.tickRate <= 0) throw new TypeError('startRollback needs setTickRate');
    this._rb = new Rollback(this, cfg);
    this._rb.announce();
  }
  /** Ends the session; clients get rb.end with the result. @param {any} [result] */
  stopRollback(result) {
    if (!this._rb) return;
    this._rb = null;
    this.broadcast('rb.end', result);
  }
  get rollbackActive() { return !!this._rb; }
  /** The next frame to be final. */
  get rollbackFrame() { return this._rb?.next ?? 0; }
  /** @param {Player} p @returns {number} p's rollback slot, or -1 */
  rollbackSlot(p) { return this._rb ? this._rb.slots.findIndex((s) => s.player === p) : -1; }

  // --- lockstep ------------------------------------------------------------------------------

  /**
   * Begins a lockstep session with the current players as slots 0..n-1 (client: LockstepSession).
   * Needs a tick rate. See lockstep.js. @param {import('./lockstep.js').LockstepConfig} [cfg]
   */
  startLockstep(cfg = {}) {
    if (this.tickRate <= 0) throw new TypeError('startLockstep needs setTickRate');
    this._ls?.releaseSlots();
    this._ls = new Lockstep(this, cfg);
    this._ls.announce();
  }
  /** Ends the session; clients get ls.end with the result. @param {any} [result] */
  stopLockstep(result) {
    if (!this._ls) return;
    this._ls.releaseSlots();
    this._ls = null;
    this.broadcast('ls.end', result);
  }
  get lockstepActive() { return !!this._ls; }
  /** The next turn to be final. */
  get lockstepTurn() { return this._ls?.next ?? 0; }
  /** @param {Player} p @returns {number} p's lockstep slot, or -1 */
  lockstepSlot(p) { return this._ls ? this._ls.slots.findIndex((s) => s.player === p) : -1; }

  toString() { return `room(${this.kind} ${this.id})`; }
}
