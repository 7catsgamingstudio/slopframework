import { verify } from './auth.js';
import { BinaryWriter, OP } from '../../client/src/net/codec.js';
import { now } from './util.js';

/** Messages waiting to be written before a client counts as unable to keep up. */
const MAX_QUEUED = 512;

/** One WebSocket connection; authenticated once `playerID` is set. */
export class Session {
  /** @param {import('./server.js').GameServer} server @param {import('ws').WebSocket} ws @param {number} id */
  constructor(server, ws, id) {
    this.server = server;
    this.id = id;
    this.playerID = '';
    this.name = '';
    /** The room the session is in (as player or spectator). @type {import('./room.js').Room|null} */
    this.room = null;
    /** Aborted when the session ends. */
    this._abort = new AbortController();
    this.signal = this._abort.signal;
    /** Free for the game to use. @type {any} */
    this.data = undefined;
    this._ws = ws;
    this._queued = 0;
    this._closing = false;
    this._ended = false;
    this._helloTimer = setTimeout(() => this._closeWith(1008, 'expected hello'), 10_000);
    ws.on('message', (data, binary) => this._receive(/** @type {Buffer} */ (data), binary));
    ws.on('close', () => this._end());
    ws.on('error', () => {}); // followed by 'close'
  }

  /** @param {Buffer} data @param {boolean} binary */
  _receive(data, binary) {
    if (this._closing || this._ended) return;
    if (!this.playerID) { this._hello(data, binary); return; }
    if (binary) {
      // A plain view: Buffer.slice differs from the Uint8Array.slice that code shared with browsers expects.
      if (data.length) this.room?._binary(this, new Uint8Array(data.buffer, data.byteOffset, data.length));
      return;
    }
    let m;
    try { m = JSON.parse(data.toString()); } catch { return; }
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'ping': this._json({ t: 'pong', c: typeof m.c === 'number' ? m.c : 0, s: now() }); break;
      case 'rpc': {
        const id = typeof m.id === 'number' ? m.id : 0;
        this.server._rpc(this, typeof m.m === 'string' ? m.m : '', m.a ?? null).then(
          (r) => this._json({ t: 'res', id, ok: true, r: r ?? null }),
          (e) => this._json({ t: 'res', id, ok: false, err: e.message }),
        );
        break;
      }
      case 'msg': if (typeof m.e === 'string') this.room?._message(this, m.e, m.d ?? null); break;
    }
  }

  /** The first message must be hello with a valid token. @param {Buffer} data @param {boolean} binary */
  _hello(data, binary) {
    let m;
    try { m = binary ? null : JSON.parse(data.toString()); } catch { /* not JSON */ }
    if (m?.t !== 'hello') { this._closeWith(1008, 'expected hello'); return; }
    let claims;
    try {
      claims = verify(/** @type {any} */ (this.server.publicKey), m.token, this.server.name);
    } catch (e) {
      const msg = 'auth: ' + /** @type {Error} */ (e).message;
      this._json({ t: 'err', err: msg });
      this._closing = true;
      this._shut(4001, msg);
      return;
    }
    clearTimeout(this._helloTimer);
    this.playerID = claims.sub;
    this.name = claims.name;
    this.server._register(this);
    // A match may be holding this player's slot.
    const rejoin = this.server._rejoin.get(this.playerID)?.id;
    this._json({ t: 'welcome', player: { id: this.playerID, name: this.name }, server: { name: this.server.name }, time: now(), rejoin });
  }

  /** The connection is gone: a lockstep match may keep the player's slot. */
  _end() {
    if (this._ended) return;
    this._ended = true;
    clearTimeout(this._helloTimer);
    this._abort.abort();
    if (!this.playerID) return;
    this.room?._remove(this, true);
    this.server._unregister(this);
  }

  _leaveRoom() { this.room?._remove(this, false); }

  /** @param {string|Uint8Array} data */
  _send(data) {
    if (this._ended || this._ws.readyState !== 1) return;
    if (this._queued >= MAX_QUEUED) { this._closeWith(1008, 'send buffer overflow'); return; }
    this._queued++;
    this._ws.send(data, () => { this._queued--; });
  }

  /** @param {object} v */
  _json(v) { this._send(JSON.stringify(v)); }

  /** Pushes an event to the client (client.on(event, fn)). @param {string} event @param {any} [data] */
  sendEvent(event, data) { this._json({ t: 'evt', e: event, d: data ?? null }); }

  /** Sends a raw frame: an opcode byte, then the payload. Don't change the bytes afterwards. @param {Uint8Array} bytes */
  sendBinary(bytes) { this._send(bytes); }

  /** Sends a game-defined binary message (client.onBinary(type, fn)). @param {number} type u16 @param {Uint8Array} payload */
  sendUser(type, payload) { this.sendBinary(userFrame(type, payload)); }

  /** Ends the session. */
  close() { this._closeWith(1000, ''); }

  /** @param {number} code @param {string} reason */
  _closeWith(code, reason) {
    if (this._closing || this._ended) return;
    this._closing = true;
    // Later, so that what is being handled now can finish first (this may be called from inside a room).
    setTimeout(() => this._shut(code, reason), 50);
  }

  /** @param {number} code @param {string} reason */
  _shut(code, reason) {
    this._ws.close(code, reason.slice(0, 120));
    setTimeout(() => this._ws.terminate(), 5000).unref(); // in case the client never answers
    this._end();
  }
}

/** @param {number} type @param {Uint8Array} payload */
export function userFrame(type, payload) {
  return new BinaryWriter(3 + payload.length).u8(OP.USER).u16(type).bytes(payload).finish();
}
