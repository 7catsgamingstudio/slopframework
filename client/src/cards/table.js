// Client half of the generic card table (server/cards): shows the table as
// the server describes it to this player, rotated so the player's seat is at
// the bottom; picks cards up and drops them with the mouse (predicted, so it
// feels instant); streams the cursor to the server; and draws everyone
// else's cursor and carried card, smoothed between network updates, plus
// short flights for cards landing on piles.
//
//   const table = new CardTable(client);
//   app.run(({ dt, width, height }) => {
//     table.update(dt, input.pointer, { x: 0, y: 0, w: width, h: height }, ui.wantsPointer);
//     table.draw(app.batch);
//   });
//
// Server events: "table" (a View) and "cur" ([[seat, x, y], ...]).
// Room messages: "cur" {x, y}, "take" {p}, "drop" {p}.
import { drawCard } from './card.js';

/** Default seat colours (cursors, labels, card backs). */
export const SEAT_COLORS = ['#e63946', '#2a9d8f', '#e9a03b', '#6c63ff', '#d16ba5', '#3a86ff', '#8ab833', '#8d6e63'];
export const BACK_COLORS = ['#a4161a', '#1f6f66', '#b8691b', '#3d348b', '#8e3b6c', '#1d4e89', '#55751c', '#4e342e'];

/**
 * @typedef {{i?: number, s: number, r: number}} CardView
 * @typedef {{id: string, o: number, x: number, y: number, r: number, l: string, lb?: string, n: number, c: CardView[], t?: boolean, d?: boolean}} PileView
 * @typedef {{name: string, bot?: boolean, held?: CardView, from?: string, x: number, y: number}} SeatView
 * @typedef {{s: number, c: CardView, f: string, to: string, ok: boolean}} MoveView
 * @typedef {{seat: number, game: number, rev: number, ack: number, seats: SeatView[], piles: PileView[], moves?: MoveView[], winner: number, winText?: string, size: number}} TableState
 * @typedef {{x: number, y: number, tx: number, ty: number, tilt: number}} Cursor
 * @typedef {{card: CardView|null, pile: string, x: number, y: number, rot: number, sx: number, sy: number, srot: number,
 *   t: number, dur: number, own: boolean, seq: number, counted: boolean, landed: boolean}} Flight
 */

const easeOut = (t) => 1 - (1 - t) ** 3;
const angleLerp = (a, b, t) => a + (Math.atan2(Math.sin(b - a), Math.cos(b - a))) * t;

export class CardTable {
  /**
   * @param {import('../net/connection.js').GameClient} client
   * @param {{cardW?: number, cardH?: number, magnet?: number, sendHz?: number, zoom?: number,
   *   seatColors?: string[], backColor?: (owner: number) => string, fanSpread?: number}} [o]
   */
  constructor(client, o = {}) {
    this.client = client;
    this.cardW = o.cardW || 84;
    this.cardH = o.cardH || 120;
    /** Drop radius around a pile (table units). */
    this.magnet = o.magnet || 120;
    this.sendHz = o.sendHz || 30;
    this.zoom = o.zoom || 1;
    this.fanSpread = o.fanSpread || 0.5;
    this.seatColors = o.seatColors || SEAT_COLORS;
    this.backColor = o.backColor || ((owner) => BACK_COLORS[(owner < 0 ? 0 : owner) % BACK_COLORS.length]);
    /** @type {TableState|null} */
    this.state = null;
    this.seat = -1;
    /** @type {Map<number, Cursor>} */
    this.cursors = new Map();
    /** The card in our hand (predicted until the server acks). @type {{card: CardView|null, from: string, sticky: boolean, at: number}|null} */
    this.held = null;
    this.seq = 0;
    this.takeSeq = 0;
    /** @type {Flight[]} */
    this.flights = [];
    /** Pointer in table coordinates. */
    this.px = 0; this.py = 0;
    this.tilt = 0;
    this._lastSend = 0; this._sentX = NaN; this._sentY = NaN;
    this._time = 0;
    /** @type {string|null} pile under the pointer */
    this.hover = null;
    /** @type {string|null} where a drop would land */
    this.target = null;
    // view transform
    this.cx = 0; this.cy = 0; this.scale = 1; this.angle = 0;
    /** Called for every finished drop (sounds, effects). @type {(m: MoveView, mine: boolean) => void} */
    this.onMove = () => {};
    /** Called when we pick a card up. @type {(pile: string) => void} */
    this.onTake = () => {};
    this._offs = [
      client.on('table', (v) => this._onState(v)),
      client.on('cur', (cs) => this._onCursors(cs)),
    ];
  }

  dispose() { this._offs.forEach((f) => f()); }

  /** Forget the current game (a new one starts with the next "table"). */
  reset() {
    this.state = null; this.held = null; this.flights = []; this.cursors.clear();
    this.seq = 0; this.takeSeq = 0;
  }

  /** @param {string} id @returns {PileView|undefined} */
  pile(id) { return this.state?.piles.find((p) => p.id === id); }

  /** Rotation of a seat around the table (matches Table.SeatAngle). */
  seatAngle(i) { const n = this.state?.seats.length || 1; return i * 2 * Math.PI / n; }

  /** Seat-local (x right, y towards the seat's edge) to table coordinates. */
  seatPos(seat, lx, ly) {
    const a = this.seatAngle(seat), c = Math.cos(a), s = Math.sin(a);
    return [lx * c - ly * s, lx * s + ly * c];
  }

  // --- network ---------------------------------------------------------------------

  /** @param {TableState} v */
  _onState(v) {
    const fresh = !this.state || v.game !== this.state.game;
    if (fresh) this.reset();
    this.state = v;
    this.seat = v.seat;
    v.seats.forEach((s, i) => {
      if (!this.cursors.has(i)) this.cursors.set(i, { x: s.x, y: s.y, tx: s.x, ty: s.y, tilt: 0 });
    });
    for (const m of v.moves || []) {
      const mine = m.s === this.seat;
      if (mine) {
        // Our own drop: the flight is already under way; confirm or send it home.
        const f = this.flights.find((f) => f.own && !f.counted);
        if (f) {
          f.counted = true;
          if (!m.ok && f.pile !== m.to) { this._retarget(f, m.to); }
          if (m.c.r) f.card = m.c;
        }
      } else {
        const cur = this.cursors.get(m.s);
        const p = this.pile(m.to);
        if (cur && p) this._fly(m.c, p, cur.x, cur.y + 8, -this.angle + cur.tilt, false, true);
      }
      this.onMove(m, mine);
    }
    if (v.ack >= this.seq) {
      // Everything we sent is answered: the server's word on our hand stands.
      const me = v.seats[this.seat];
      if (me?.held) this.held = { card: me.held, from: me.from || '', sticky: this.held?.sticky || false, at: this.held?.at || this._time };
      else this.held = null;
      this.flights = this.flights.filter((f) => !f.own || f.counted);
    } else if (this.held && v.seats[this.seat]?.held?.r && v.seats[this.seat].from === this.held.from) {
      this.held.card = v.seats[this.seat].held; // the face of a predicted pick-up
    }
  }

  /** @param {number[][]} cs */
  _onCursors(cs) {
    for (const [s, x, y] of cs) {
      if (s === this.seat) continue;
      const c = this.cursors.get(s);
      if (c) { c.tx = x; c.ty = y; } else this.cursors.set(s, { x, y, tx: x, ty: y, tilt: 0 });
    }
  }

  // --- flights ------------------------------------------------------------------------

  _fly(card, p, x, y, rot, own, counted) {
    const [tx, ty] = this._topPos(p, own ? 1 : 0);
    this.flights.push({ card, pile: p.id, x: tx, y: ty, rot: p.r, sx: x, sy: y, srot: rot, t: 0, dur: own ? 0.12 : 0.18, own, seq: this.seq, counted, landed: false });
  }

  _retarget(f, pileId) {
    const p = this.pile(pileId);
    if (!p) return;
    const k = easeOut(Math.min(1, f.t / f.dur));
    f.sx += (f.x - f.sx) * k; f.sy += (f.y - f.sy) * k; f.srot = angleLerp(f.srot, f.rot, k);
    const [x, y] = this._topPos(p, 0);
    f.pile = p.id; f.x = x; f.y = y; f.rot = p.r; f.t = 0; f.dur = 0.22; f.landed = false;
  }

  /** Where the top card of a pile sits (extra = cards about to land on it). */
  _topPos(p, extra) {
    const n = p.n + extra;
    if (p.l === 'stack') {
      const d = Math.min(8, Math.ceil(n / 7)) * 0.9;
      return [p.x + Math.sin(p.r) * d, p.y - Math.cos(p.r) * d];
    }
    const [x, y] = this._cardOffset(p, n - 1, n);
    return [p.x + x, p.y + y];
  }

  /** Offset of card i of n in a fan or row, rotated with the pile. */
  _cardOffset(p, i, n) {
    const gap = p.l === 'row' ? this.cardW * 1.1 : Math.min(this.cardW * this.fanSpread, (this.cardW * 5) / Math.max(1, n));
    const lx = (i - (n - 1) / 2) * gap, c = Math.cos(p.r), s = Math.sin(p.r);
    return [lx * c, lx * s];
  }

  // --- input ---------------------------------------------------------------------------

  /** Screen -> table coordinates. */
  toTable(x, y) {
    const dx = (x - this.cx) / this.scale, dy = (y - this.cy) / this.scale, c = Math.cos(-this.angle), s = Math.sin(-this.angle);
    return [dx * c - dy * s, dx * s + dy * c];
  }

  /** Table -> screen coordinates. */
  toScreen(x, y) {
    const c = Math.cos(this.angle), s = Math.sin(this.angle);
    return [this.cx + (x * c - y * s) * this.scale, this.cy + (x * s + y * c) * this.scale];
  }

  /** Is table point (x, y) on pile p (any of its visible cards)? */
  _hit(p, x, y) {
    const c = Math.cos(-p.r), s = Math.sin(-p.r);
    const n = Math.max(1, p.c.length);
    const w = this.cardW / 2 + 6, h = this.cardH / 2 + 6;
    for (let i = 0; i < (p.l === 'stack' ? 1 : n); i++) {
      const [ox, oy] = p.l === 'stack' ? [0, 0] : this._cardOffset(p, i + (p.n - n), p.n);
      const dx = x - p.x - ox, dy = y - p.y - oy;
      const lx = dx * c - dy * s, ly = dx * s + dy * c;
      if (Math.abs(lx) <= w && Math.abs(ly) <= h + 8) return true;
    }
    return false;
  }

  /** The best pile to drop the held card on (null: put it back). */
  _dropTarget() {
    if (!this.state || !this.held) return null;
    const known = this.state.ack >= this.seq; // drop flags describe this card
    let best = null, bd = Infinity;
    // Still over the pile it came from: that one wins unless another is nearer.
    const from = this.pile(this.held.from);
    if (from && this._hit(from, this.px, this.py)) {
      const [fx, fy] = this._topPos(from, 0);
      bd = Math.hypot(fx - this.px, fy - this.py);
    }
    for (const p of this.state.piles) {
      if (p.id === this.held.from) continue;
      const ok = known ? p.d : (p.o === this.seat || p.o < 0);
      if (!ok) continue;
      const [tx, ty] = this._topPos(p, 0);
      const d = Math.hypot(tx - this.px, ty - this.py);
      if (d < bd && (d <= this.magnet || this._hit(p, this.px, this.py))) { best = p; bd = d; }
    }
    return best;
  }

  /**
   * Fit the table into rect, follow the pointer, and pick up / drop cards.
   * @param {number} dt
   * @param {{x: number, y: number, down: boolean, pressed: boolean, released: boolean}} pointer
   * @param {{x: number, y: number, w: number, h: number}} rect  screen area for the table
   * @param {boolean} [blocked]  the pointer is over UI: don't pick anything up
   */
  update(dt, pointer, rect, blocked = false) {
    this._time += dt;
    const v = this.state;
    const size = v?.size || 1000;
    this.cx = rect.x + rect.w / 2; this.cy = rect.y + rect.h / 2;
    this.scale = Math.min(rect.w, rect.h) / size * this.zoom;
    this.angle = v ? -this.seatAngle(Math.max(0, this.seat)) : 0;
    const [x, y] = this.toTable(pointer.x, pointer.y);
    const vx = (x - this.px) / Math.max(dt, 1e-3);
    this.px = x; this.py = y;
    this.tilt += (Math.max(-0.35, Math.min(0.35, vx * 0.0006)) - this.tilt) * (1 - Math.exp(-dt * 14));
    // Remote cursors glide towards their latest reported position.
    const k = 1 - Math.exp(-dt * 18);
    for (const [s, c] of this.cursors) {
      if (s === this.seat) continue;
      const px = c.x;
      c.x += (c.tx - c.x) * k; c.y += (c.ty - c.y) * k;
      c.tilt += (Math.max(-0.35, Math.min(0.35, (c.x - px) / Math.max(dt, 1e-3) * 0.0006)) - c.tilt) * (1 - Math.exp(-dt * 14));
    }
    for (const f of this.flights) {
      f.t += dt;
      if (f.t >= f.dur) f.landed = true;
    }
    this.flights = this.flights.filter((f) => !f.landed || (f.own && !f.counted));
    if (!v || this.seat < 0 || v.winner >= 0) { this.hover = this.target = null; if (v?.winner >= 0) this.held = null; return; }

    // Stream the cursor.
    const now = performance.now();
    if ((x !== this._sentX || y !== this._sentY) && now - this._lastSend >= 1000 / this.sendHz) {
      this._lastSend = now; this._sentX = x; this._sentY = y;
      this.client.send('cur', { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
    }

    this.hover = null;
    for (let i = v.piles.length - 1; i >= 0; i--) {
      if (this._hit(v.piles[i], x, y)) { this.hover = v.piles[i].id; break; }
    }
    this.target = this.held ? this._dropTarget()?.id || null : null;

    if (!this.held) {
      const p = this.hover ? this.pile(this.hover) : null;
      if (pointer.pressed && !blocked && p && p.t && this._visibleCount(p) > 0) {
        this.seq++;
        this.takeSeq = this.seq;
        this.client.send('take', { p: p.id });
        const top = p.c[p.c.length - 1];
        this.held = { card: top && top.r ? top : null, from: p.id, sticky: false, at: this._time };
        this.onTake(p.id);
      }
    } else if (pointer.released || (pointer.pressed && this.held.sticky)) {
      // A quick click picks the card up and keeps it on the cursor until the next click.
      if (pointer.released && !this.held.sticky && this._time - this.held.at < 0.2 && !this.target) {
        this.held.sticky = true;
      } else {
        this._drop();
      }
    }
  }

  _drop() {
    const target = this._dropTarget();
    const to = target || this.pile(this.held.from);
    this.seq++;
    this.client.send('drop', { p: target ? target.id : '' });
    if (to) this._fly(this.held.card, to, this.px, this.py + 8, this.tilt, true, false);
    this.held = null;
  }

  /** Cards to draw for a pile after our predictions and flights. */
  _visibleCount(p) {
    let n = p.n;
    const v = this.state;
    if (this.held && this.held.from === p.id && v && v.ack < this.takeSeq) n--; // predicted pick-up
    for (const f of this.flights) if (f.pile === p.id && f.counted && !f.landed) n--;
    return Math.max(0, n);
  }

  // --- drawing ---------------------------------------------------------------------------

  /**
   * Draw the table's cards and cursors (the game draws the felt underneath).
   * @param {import('../gfx/batch2d.js').Batch2D} b
   * @param {{decorate?: (b: any, p: PileView, t: CardTable) => void, names?: boolean}} [o]
   */
  draw(b, o = {}) {
    const v = this.state;
    if (!v) return;
    const W = this.cardW, H = this.cardH, px = this.scale;
    b.push();
    b.translate(this.cx, this.cy);
    b.rotate(this.angle);
    b.scale(this.scale);
    for (const p of v.piles) {
      const n = this._visibleCount(p);
      const glow = this.held && this.target === p.id ? '#ffe066' : this.held && p.d ? 'rgba(255,224,102,0.45)'
        : !this.held && this.hover === p.id && p.t ? 'rgba(255,255,255,0.7)' : null;
      b.push();
      b.translate(p.x, p.y);
      b.rotate(p.r);
      // Empty slot.
      b.rectOutline(-W / 2 - 2, -H / 2 - 2, W + 4, H + 4, 'rgba(255,255,255,0.22)', 2, W * 0.1);
      o.decorate?.(b, p, this);
      b.pop();
      // Cards (the top len(c) of them; the rest is depth).
      const shown = p.c.slice(0, Math.max(0, p.c.length - (p.n - n)));
      const back = this.backColor(p.o);
      if (p.l === 'stack') {
        const depth = Math.min(8, Math.ceil(n / 7));
        b.push();
        b.translate(p.x, p.y);
        b.rotate(p.r);
        for (let i = 0; i < depth - 1; i++) {
          b.rect(-W / 2, -H / 2 - i * 0.9, W, H, i % 2 ? '#e8e2d4' : '#d6cfbf', W * 0.09);
        }
        const top = n > 0 ? -(depth - 1) * 0.9 : 0;
        shown.forEach((c, i) => {
          if (n === 0) return;
          b.push();
          b.translate(0, top);
          drawCard(b, c, { w: W, h: H, px, back, highlight: i === shown.length - 1 ? glow : null });
          b.pop();
        });
        if (n === 0 && glow) b.rectOutline(-W / 2 - 3, -H / 2 - 3, W + 6, H + 6, glow, 3, W * 0.1);
        b.pop();
      } else {
        shown.forEach((c, i) => {
          const [ox, oy] = this._cardOffset(p, i + (n - shown.length), n);
          b.push();
          b.translate(p.x + ox, p.y + oy);
          b.rotate(p.r);
          drawCard(b, c, { w: W, h: H, px, back, highlight: i === shown.length - 1 ? glow : null });
          b.pop();
        });
      }
    }
    // Cards in flight.
    for (const f of this.flights) {
      const k = f.landed ? 1 : easeOut(Math.min(1, f.t / f.dur));
      b.push();
      b.translate(f.sx + (f.x - f.sx) * k, f.sy + (f.y - f.sy) * k);
      b.rotate(angleLerp(f.srot, f.rot, k));
      drawCard(b, f.card, { w: W, h: H, px, back: this.backColor(this.pile(f.pile)?.o ?? -1), lift: 1 - k });
      b.pop();
    }
    // Other people's carried cards.
    v.seats.forEach((s, i) => {
      if (i === this.seat || !s.held) return;
      const c = this.cursors.get(i);
      if (!c) return;
      b.push();
      b.translate(c.x, c.y + 8);
      b.rotate(-this.angle + c.tilt);
      drawCard(b, s.held, { w: W, h: H, px, back: this.backColor(i), lift: 1 });
      b.pop();
    });
    // Ours.
    if (this.held) {
      b.push();
      b.translate(this.px, this.py + 8);
      b.rotate(-this.angle + this.tilt);
      b.scale(1.04);
      drawCard(b, this.held.card, { w: W, h: H, px: px * 1.04, back: this.backColor(this.seat), lift: 1 });
      b.pop();
    }
    b.pop();
    // Cursors, upright on screen.
    v.seats.forEach((s, i) => {
      if (i === this.seat) return;
      const c = this.cursors.get(i);
      if (!c) return;
      const [x, y] = this.toScreen(c.x, c.y);
      const col = this.seatColors[i % this.seatColors.length];
      b.circle(x, y, 7, '#ffffff');
      b.circle(x, y, 5, col);
      if (o.names !== false) {
        const label = s.name;
        const tw = b.measureText(label, { size: 12, weight: 700 }).width;
        b.rect(x + 9, y + 6, tw + 10, 18, col, 9);
        b.text(label, x + 14, y + 15, { size: 12, weight: 700, color: '#ffffff', baseline: 'middle' });
      }
    });
  }

  /** A CSS cursor for the canvas: grab over something you can take, grabbing while carrying. */
  get cssCursor() {
    if (this.held) return 'grabbing';
    const p = this.hover && this.pile(this.hover);
    return p && p.t ? 'grab' : 'default';
  }
}
