/**
 * @typedef {import('./room.js').Room} Room
 * @typedef {import('./room.js').Player} Player
 *
 * @typedef {object} LobbyConfig times are in ms
 * @property {number} [minPlayers] needed for the countdown (default 2)
 * @property {number} [minHostStart] players the host needs to force a start (default minPlayers)
 * @property {number} [readyCountdown] once everyone is ready or the host presses start (default 3000)
 * @property {number} [autoCountdown] starts in public rooms once minPlayers, and at least two players, are
 *   present (0 = never). A player alone starts by readying up
 * @property {number} [resultsDuration] how long the results phase lasts before the lobby reopens (default 6000)
 */

/** Lobby phases (room.phase). */
export const PHASE = Object.freeze({ LOBBY: 'lobby', PLAYING: 'playing', RESULTS: 'results' });

/**
 * The common match flow as a room handler to extend: lobby (host, ready flags,
 * countdowns) -> playing -> results -> lobby. Implement onStart(room) to begin the
 * match and call finish(room) when it ends. A method you override should call
 * super's. Clients send the room messages "ready" {ready: bool} and "start" (host only).
 *
 * this.meta becomes the room's meta: add your game's fields next to `host` and `countdown`.
 *
 * @example
 * class Match extends Lobby {
 *   constructor() { super({ minPlayers: 2, autoCountdown: 8000 }); }
 *   init(room) { super.init(room); room.setTickRate(60); }
 *   onStart(room) { this.state = sim.init({ seed }); room.startRollback({ params: { seed }, hashEvery: 60, hash: () => sim.hash(this.state) }); }
 *   onFrame(room, frame, inputs) { sim.step(this.state, inputs, frame); if (this.state.over) { room.stopRollback(); this.finish(room); } }
 * }
 */
export class Lobby {
  /** @param {LobbyConfig} [cfg] @param {Record<string, any>} [meta] */
  constructor(cfg = {}, meta = {}) {
    const minPlayers = cfg.minPlayers || 2;
    this.lobby = {
      minPlayers, minHostStart: cfg.minHostStart || minPlayers, readyCountdown: cfg.readyCountdown || 3000,
      autoCountdown: cfg.autoCountdown || 0, resultsDuration: cfg.resultsDuration || 6000,
    };
    /** @type {{host: string, countdown: number, [key: string]: any}} host: player id; countdown: seconds until the start, 0 = none */
    this.meta = Object.assign(meta, { host: '', countdown: 0 });
    this._startAt = 0; // performance.now() of the start, 0 = no countdown
    this._auto = false; // the running countdown is the automatic one
    this._shown = -1;
  }

  /** The countdown has ended: start the match here. @param {Room} room */
  onStart(room) {} // eslint-disable-line no-unused-vars

  /** @param {Room} room */
  init(room) {
    room.phase = PHASE.LOBBY;
    room.open = true;
    room.meta = this.meta;
  }

  /** Refuses players while a match runs, and assigns a host. @param {Room} room @param {Player} p */
  onJoin(room, p) {
    if (room.phase !== PHASE.LOBBY) throw new Error('match in progress');
    if (!this.meta.host) this.meta.host = p.id;
  }

  /** @param {Room} room @param {Player} p */
  onJoined(room, p) { if (!p.spectator) this._update(room); }

  /** Hands the host role on. @param {Room} room @param {Player} p */
  onLeave(room, p) {
    if (this.meta.host === p.id) this.meta.host = room.players[0]?.id || '';
    if (room.phase === PHASE.LOBBY) this._update(room);
  }

  /** @param {Room} room @param {Player} p @param {string} event @param {any} data */
  onMessage(room, p, event, data) { this.handleLobby(room, p, event, data); }

  /** onMessage with a result (was it a lobby message?), for handlers with messages of their own. @param {Room} room @param {Player} p @param {string} event @param {any} data */
  handleLobby(room, p, event, data) {
    if (p.spectator || (event !== 'ready' && event !== 'start')) return false;
    if (room.phase !== PHASE.LOBBY) return true;
    if (event === 'ready') {
      p.ready = data?.ready === true;
      this._update(room);
    } else if (p.id === this.meta.host && room.players.length >= this.lobby.minHostStart) {
      this._count(this.lobby.readyCountdown, false);
      this._publish(room);
    }
    return true;
  }

  /** Runs the countdown. @param {Room} room @param {number} tick */
  onTick(room, tick) { // eslint-disable-line no-unused-vars
    if (room.phase !== PHASE.LOBBY || !this._startAt) return;
    const left = this._startAt - performance.now();
    if (left > 0) {
      const s = Math.floor(left / 1000);
      if (s !== this._shown) { this._shown = s; this._publish(room); }
      return;
    }
    this._count(0);
    this.meta.countdown = 0;
    if (!room.players.length) return;
    room.phase = PHASE.PLAYING;
    room.open = false;
    room._safe('onStart', () => this.onStart(room));
    room.publish();
  }

  /** Ends the match: results, and after resultsDuration the lobby again. Publishes the room. @param {Room} room */
  finish(room) {
    room.phase = PHASE.RESULTS;
    for (const p of room.players) p.ready = false;
    room.publish();
    room.after(this.lobby.resultsDuration, () => {
      if (room.phase !== PHASE.RESULTS) return;
      room.phase = PHASE.LOBBY;
      room.open = true;
      this._update(room);
    });
  }

  /** @param {number} ms 0 stops the countdown @param {boolean} [auto] */
  _count(ms, auto = false) { this._startAt = ms ? performance.now() + ms : 0; this._auto = auto; }

  /** Starts or stops the countdown, and publishes. @param {Room} room */
  _update(room) {
    const ps = room.players, { minPlayers, minHostStart, readyCountdown, autoCountdown } = this.lobby;
    if (ps.length < minPlayers) {
      // The host may still have forced a start with fewer players.
      if (ps.length < minHostStart || this._auto) this._count(0);
    } else if (ps.every((p) => p.ready)) {
      if (!this._startAt || this._startAt - performance.now() > readyCountdown) this._count(readyCountdown);
    } else if (!room.private && autoCountdown > 0 && ps.length >= 2) {
      if (!this._startAt) this._count(autoCountdown, true);
    } else if (this._auto) this._count(0); // too few people for the automatic start (someone left)
    this._publish(room);
  }

  /** @param {Room} room */
  _publish(room) {
    this.meta.countdown = this._startAt ? (this._startAt - performance.now()) / 1000 : 0;
    room.publish();
  }
}
