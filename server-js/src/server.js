// The server half of slopframework for Node: the same protocol and features
// as the Go library (server/game), so client/src/net works with either.
//
//   const srv = new GameServer({ name: 'mygame', identityURL: 'http://127.0.0.1:8100' });
//   srv.defineRoom('match', 4, () => new Match());
//   srv.handleRPC('hello', (c) => 'hi ' + c.session.name);
//   await srv.listen('127.0.0.1:8201');
//
// Node runs one thing at a time, so room code needs no locks; it also means
// that a slow callback holds up every room in the process.
import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import { decodePublicKey } from './auth.js';
import { Room } from './room.js';
import { Session } from './session.js';
import { callRPC, makeLogger } from './util.js';

/**
 * @typedef {import('./util.js').Logger} Logger
 * @typedef {import('./room.js').RoomHandler} RoomHandler
 * @typedef {import('./room.js').RoomInfo} RoomInfo
 *
 * @typedef {object} ServerConfig
 * @property {string} name the game's name: the JWT audience, also shown in /status
 * @property {string|crypto.KeyObject} [publicKey] of the identity server; if missing it is fetched from identityURL
 * @property {string} [identityURL] e.g. "http://127.0.0.1:8100"
 * @property {import('./store.js').DB} [db] optional storage, available to handlers as server.db
 * @property {Logger} [logger] default: lines on stderr
 * @property {string[]} [originPatterns] extra WebSocket origins allowed (host patterns with *); the same host always is
 *
 * @typedef {object} Call the context of one RPC
 * @property {Session} session
 * @property {Room} [room] set for room RPCs
 * @property {import('./room.js').Player} [player] set for room RPCs
 * @property {string} method
 * @property {any} args the decoded arguments: whatever the client sent, so check them
 *
 * @typedef {(call: Call) => any} RPCFunc
 *   returns the result, or a promise of it; throw an Error to fail the call with its message
 *   (bugs such as a TypeError are logged and reported as "internal error")
 *
 * @typedef {{id: string, code?: string, kind: string, phase: string, players: number, max: number,
 *   spectators: number, open: boolean, host?: string}} RoomSummary
 */

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const randomCode = (/** @type {number} */ n) => Array.from(crypto.randomBytes(n), (b) => ALPHABET[b % ALPHABET.length]).join('');

/** Accepts WebSocket sessions, authenticates them and hosts rooms. */
export class GameServer {
  /** @param {ServerConfig} config */
  constructor(config) {
    this.config = config;
    this.name = config.name;
    this.db = config.db || null;
    this.log = makeLogger(config.logger, { game: config.name });
    /** @type {crypto.KeyObject|null} */
    this.publicKey = typeof config.publicKey === 'string' ? decodePublicKey(config.publicKey) : config.publicKey || null;
    /** @type {Map<string, Session>} by player id */
    this.sessions = new Map();
    /** @type {Map<string, Room>} */
    this.rooms = new Map();
    /** @type {Map<string, Room>} */
    this._codes = new Map();
    /** @type {Map<string, {max: number, factory: () => RoomHandler}>} */
    this._kinds = new Map();
    /** @type {Map<string, RPCFunc>} */
    this._rpcs = new Map();
    /** @type {Map<string, Room>} player id -> lockstep match holding their slot */
    this._rejoin = new Map();
    /** @type {((s: Session) => void)|null} */
    this._onConnect = null;
    /** @type {((s: Session) => void)|null} */
    this._onDisconnect = null;
    this._nextID = 0;
    /** @type {http.Server|null} */
    this.http = null;
    this._wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20, perMessageDeflate: false });
  }

  /** Registers a room kind that clients can create, join and quick-match. @param {string} kind @param {number} maxPlayers @param {() => RoomHandler} factory */
  defineRoom(kind, maxPlayers, factory) { this._kinds.set(kind, { max: maxPlayers, factory }); }

  /** Registers a server-wide RPC: client.rpc(method, args). @param {string} method @param {RPCFunc} fn */
  handleRPC(method, fn) {
    if (method.startsWith('room.')) throw new Error('rpc names starting with room. are reserved');
    this._rpcs.set(method, fn);
  }

  /** @param {(s: Session) => void} fn */
  onConnect(fn) { this._onConnect = fn; }
  /** @param {(s: Session) => void} fn */
  onDisconnect(fn) { this._onDisconnect = fn; }

  // --- HTTP -----------------------------------------------------------------------

  /** Serves /status (and refuses the rest); use with handleUpgrade to add the game to your own http.Server. @param {http.IncomingMessage} req @param {http.ServerResponse} res */
  handleRequest(req, res) {
    const path = (req.url || '').split('?')[0];
    const end = (/** @type {number} */ code, /** @type {string} */ text) => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(text + '\n'); };
    if (path !== '/status' && path !== '/ws') end(404, 'not found');
    else if (req.method !== 'GET' && req.method !== 'HEAD') end(405, 'method not allowed');
    else if (path === '/ws') end(426, 'WebSocket only');
    else {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ name: this.name, players: this.sessions.size, rooms: this.rooms.size }) + '\n');
    }
  }

  /** Accepts WebSockets on /ws. @param {http.IncomingMessage} req @param {import('node:stream').Duplex} socket @param {Buffer} head */
  handleUpgrade(req, socket, head) {
    socket.on('error', () => {}); // a reset while refusing must not crash the process
    const refuse = (/** @type {string} */ status) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    if ((req.url || '').split('?')[0] !== '/ws') return refuse('404 Not Found');
    if (!this.publicKey) return refuse('503 Service Unavailable');
    if (!this._originAllowed(req)) return refuse('403 Forbidden');
    this._wss.handleUpgrade(req, /** @type {any} */ (socket), head, (ws) => new Session(this, ws, ++this._nextID));
  }

  /** @param {http.IncomingMessage} req */
  _originAllowed(req) {
    const origin = req.headers.origin;
    if (!origin) return true; // not a browser
    let host;
    try { host = new URL(origin).host.toLowerCase(); } catch { return false; }
    if (host === (req.headers.host || '').toLowerCase()) return true;
    return (this.config.originPatterns || []).some((p) => {
      const re = p.toLowerCase().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
      return new RegExp(`^${re}$`).test(host);
    });
  }

  /**
   * Fetches the identity key if needed and serves.
   * @param {string} addr "host:port", or ":port" for all interfaces; port 0 picks a free one
   * @returns {Promise<number>} the port
   */
  async listen(addr) {
    await this.ensureKey();
    const i = addr.lastIndexOf(':');
    const host = addr.slice(0, Math.max(0, i)).replace(/^\[|\]$/g, ''), port = Number(addr.slice(i + 1));
    if (i < 0 || !Number.isInteger(port)) throw new Error(`bad address ${JSON.stringify(addr)}, want host:port`);
    const srv = http.createServer({ headersTimeout: 10_000 }, (req, res) => this.handleRequest(req, res));
    srv.on('upgrade', (req, socket, head) => this.handleUpgrade(req, socket, head));
    await new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(port, host || undefined, () => resolve(null)); });
    this.http = srv;
    const bound = /** @type {import('node:net').AddressInfo} */ (srv.address()).port;
    this.log.info('listening', { addr: `${host}:${bound}` });
    return bound;
  }

  /** Stops listening and closes every room and connection. */
  async close() {
    for (const r of [...this.rooms.values()]) r.close();
    for (const ws of this._wss.clients) ws.terminate();
    const srv = this.http;
    this.http = null;
    if (srv) await new Promise((resolve) => { srv.close(() => resolve(null)); srv.closeAllConnections(); });
  }

  /** Fetches the identity public key, retrying for up to 60 seconds (the identity server may still be starting). */
  async ensureKey() {
    if (this.publicKey) return;
    const base = this.config.identityURL;
    if (!base) throw new Error('GameServer needs publicKey or identityURL');
    for (const deadline = Date.now() + 60_000; ;) {
      try {
        const res = await fetch(base.replace(/\/+$/, '') + '/api/pubkey', { signal: AbortSignal.timeout(5000) });
        this.publicKey = decodePublicKey(/** @type {any} */ (await res.json()).key);
        return;
      } catch (e) {
        if (Date.now() > deadline) throw new Error('fetching the identity key failed', { cause: e });
        this.log.warn('identity key unavailable, retrying', { err: e });
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  // --- sessions ---------------------------------------------------------------------

  /** The connected session of a player, or null. @param {string} id */
  sessionByPlayer(id) { return this.sessions.get(id) || null; }

  /** Binds an authenticated session, replacing an older one of the same player (a reconnect, a second tab). @param {Session} s */
  _register(s) {
    const old = this.sessions.get(s.playerID);
    this.sessions.set(s.playerID, s);
    if (old) old._closeWith(1008, 'replaced by a newer connection');
    this._hook(this._onConnect, s);
  }

  /** @param {Session} s */
  _unregister(s) {
    if (this.sessions.get(s.playerID) === s) this.sessions.delete(s.playerID);
    this._hook(this._onDisconnect, s);
  }

  /** @param {((s: Session) => any)|null} fn @param {Session} s */
  _hook(fn, s) {
    if (!fn) return;
    const fail = (/** @type {any} */ e) => this.log.error('session hook failed', { err: e });
    try { Promise.resolve(fn(s)).catch(fail); } catch (e) { fail(e); }
  }

  // --- rooms --------------------------------------------------------------------------

  /** Creates a room. Most games let clients do this through room.create / room.quick. @param {string} kind @param {boolean} [isPrivate] */
  createRoom(kind, isPrivate = false) {
    const k = this._kinds.get(kind);
    if (!k) throw new Error(`unknown room kind ${JSON.stringify(kind)}`);
    let code;
    do code = randomCode(5); while (this._codes.has(code));
    const r = new Room(this, { id: randomCode(10), code, kind, isPrivate, maxPlayers: k.max, handler: k.factory() });
    this.rooms.set(r.id, r);
    this._codes.set(code, r);
    try { r.handler.init?.(r); } catch (e) { r.close(); throw e; }
    return r;
  }

  /** @param {Room} r */
  _removeRoom(r) { this.rooms.delete(r.id); this._codes.delete(r.code); }

  /** Public rooms of a kind (all without one), fullest first. @param {string} [kind] @returns {RoomSummary[]} */
  listRooms(kind) {
    return [...this.rooms.values()].filter((r) => !r.private && (!kind || r.kind === kind))
      .map((r) => ({
        id: r.id, kind: r.kind, phase: r.phase, players: r.players.length, max: r.maxPlayers,
        spectators: r.spectators.length, open: r.open && r.players.length < r.maxPlayers, host: r.players[0]?.name || undefined,
      }))
      .sort((a, b) => b.players - a.players || (a.id < b.id ? -1 : 1));
  }

  /** @param {string} idOrCode */
  findRoom(idOrCode) { return this.rooms.get(idOrCode) || this._codes.get(idOrCode.trim().toUpperCase()) || null; }

  /** @param {Session} s @param {string} method @param {any} args */
  _rpc(s, method, args) {
    if (method.startsWith('room.')) return callRPC(() => this._builtin(s, method, args), this.log, method);
    const r = s.room, inRoom = r?.rpcs.get(method);
    if (r && inRoom) return callRPC(() => inRoom({ session: s, room: r, player: r._member(s), method, args }), this.log, method);
    const fn = this._rpcs.get(method);
    if (!fn) return Promise.reject(new Error('unknown method ' + method));
    return callRPC(() => fn({ session: s, method, args }), this.log, method);
  }

  /** @param {Session} s @param {string} method @param {any} args @returns {any} */
  _builtin(s, method, args) {
    const { kind = '', private: priv = false, code = '', id = '' } = args ?? {};
    if (typeof (args ?? {}) !== 'object' || [kind, code, id].some((v) => typeof v !== 'string') || typeof priv !== 'boolean') throw new Error('bad arguments');
    switch (method) {
      case 'room.list': return this.listRooms(kind);
      case 'room.leave': s._leaveRoom(); return true;
      case 'room.create': {
        s._leaveRoom();
        return this._joinNew(s, kind, priv);
      }
      case 'room.join': case 'room.spectate': {
        const r = this.findRoom(code || id);
        if (!r) throw new Error('room not found');
        if (s.room === r) return r.info();
        s._leaveRoom();
        return r._join(s, method === 'room.spectate');
      }
      case 'room.quick':
        s._leaveRoom();
        for (const sum of this.listRooms(kind)) {
          if (!sum.open) continue;
          try { return this.rooms.get(sum.id)?._join(s, false); } catch { /* it refused: try the next */ }
        }
        return this._joinNew(s, kind, false);
    }
    throw new Error(`unknown method ${JSON.stringify(method)}`);
  }

  /** @param {Session} s @param {string} kind @param {boolean} priv */
  _joinNew(s, kind, priv) {
    const r = this.createRoom(kind, priv);
    try { return r._join(s, false); } catch (e) { if (!r.members().length) r.close(); throw e; }
  }
}
