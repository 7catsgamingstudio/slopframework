// A live list of a game's public rooms (private rooms are never listed), for
// menus: open lobbies to join with one click, and matches in progress to watch.
//
//   const rooms = new RoomList(client, { kinds: ['race'] });
//   // in a menu panel, every frame:
//   const r = drawOpenRooms(ui, rooms);
//   if (r) act(async () => { await client.joinRoom(r.id); screen = 'lobby'; });

/**
 * @typedef {{id: string, kind: string, phase: string, players: number, max: number, spectators: number,
 *   open: boolean, host?: string}} RoomSummary
 */

export class RoomList {
  /**
   * @param {import('../net/connection.js').GameClient} client
   * @param {{kinds?: string[], every?: number}} [o]  kinds to list (default all); every = refresh seconds while shown
   */
  constructor(client, o = {}) {
    this.client = client;
    this.kinds = o.kinds || null;
    this.every = o.every || 3;
    /** @type {RoomSummary[]} */
    this.all = [];
    this.loaded = false;
    this._at = -Infinity;
    this._busy = false;
  }

  /** Call every frame the list is on screen: refreshes it every few seconds. */
  poll() {
    const now = performance.now() / 1000;
    if (this._busy || now - this._at < this.every || !this.client.connected) return;
    this.refresh();
  }

  /** Fetch now. */
  async refresh() {
    this._busy = true;
    this._at = performance.now() / 1000;
    try {
      const list = (await this.client.listRooms('')) || [];
      this.all = list.filter((r) => !this.kinds || this.kinds.includes(r.kind));
      this.loaded = true;
    } catch { /* keep the last list */ }
    this._busy = false;
  }

  /** Public rooms of our kinds, fullest first. */
  get rooms() { return this.all; }

  /** Lobbies with a free place. */
  get open() { return this.all.filter((r) => RoomList.joinable(r)); }

  /** @param {RoomSummary} r */
  static joinable(r) { return r.open && r.phase === 'lobby' && r.players < r.max; }

  /** "Sam's game" @param {RoomSummary} r */
  static title(r) { return r.host ? `${r.host}'s game` : 'Open game'; }
}

/**
 * Draw the open lobbies inside the current panel (heading and up to `max`
 * rows). Returns the room clicked, or null.
 * @param {import('./ui.js').UI} ui
 * @param {RoomList} list
 * @param {{max?: number, title?: string, empty?: string, upper?: boolean, size?: number, short?: boolean, kindLabel?: (kind: string) => string}} [o]
 *   short: narrow menus: only the host's name (cut to 12 letters) and the player count
 * @returns {RoomSummary|null}
 */
export function drawOpenRooms(ui, list, o = {}) {
  list.poll();
  const up = (s) => (o.upper ? s.toUpperCase() : s);
  const open = list.open.slice(0, o.max || 3);
  let picked = null;
  const size = o.size || 14;
  ui.label(up(o.title || 'Open games'), { weight: 800, size });
  if (!open.length) {
    ui.label(up(list.loaded ? (o.empty || 'None right now — Quick Play starts one.') : 'Looking…'), { dim: true, size: size - 1 });
  }
  for (const r of open) {
    const kind = o.kindLabel ? `${o.kindLabel(r.kind)} · ` : '';
    const name = o.short ? (r.host || 'Open game').slice(0, 12) : `${kind}${RoomList.title(r)}`;
    if (ui.selectable(up(name), false, { id: 'open:' + r.id, right: up(o.short ? `${r.players}/${r.max}` : `${r.players}/${r.max} · Join`) })) picked = r;
  }
  return picked;
}

/**
 * Draw every listed room (lobbies to join, matches to watch). Returns
 * {room, join} for the row clicked (join = false: spectate), or null.
 * @param {import('./ui.js').UI} ui
 * @param {RoomList} list
 * @param {{empty?: string, upper?: boolean, kindLabel?: (kind: string) => string}} [o]
 * @returns {{room: RoomSummary, join: boolean}|null}
 */
export function drawRoomList(ui, list, o = {}) {
  list.poll();
  const up = (s) => (o.upper ? s.toUpperCase() : s);
  let picked = null;
  if (!list.rooms.length) ui.label(up(list.loaded ? (o.empty || 'No public games right now.') : 'Looking…'), { dim: true });
  for (const r of list.rooms) {
    const join = RoomList.joinable(r);
    const kind = o.kindLabel ? `${o.kindLabel(r.kind)} · ` : '';
    const state = r.phase === 'lobby' ? 'in lobby' : r.phase === 'playing' ? 'playing' : r.phase;
    if (ui.selectable(up(`${kind}${RoomList.title(r)} · ${r.players}/${r.max} · ${state}`), false, { id: 'room:' + r.id, right: up(join ? 'Join' : 'Watch') })) {
      picked = { room: r, join };
    }
  }
  return picked;
}
