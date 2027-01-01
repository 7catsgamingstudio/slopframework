// A generic multiplayer card table: piles of cards at positions on a shared
// table, seats that pick cards up, carry them under their cursor and drop them on
// other piles, per-seat visibility (face-down decks, private hands) and game rules
// plugged in. CardRoom runs a Table in a room with a lobby, bots and real-time
// cursor sync. The client half is client/src/cards; the Go twin is server/cards.
//
// Table coordinates: a square TABLE_SIZE units wide centred on (0, 0), y down. Seat
// 0 sits at the bottom edge, the others are spread around the table, and each client
// turns its view so that its own seat is at the bottom. Rules place piles in
// seat-local coordinates with addSeatPile.
import { Lobby, PHASE } from './lobby.js';
import { Random } from './random.js';

/**
 * @typedef {import('./room.js').Room} Room
 * @typedef {import('./room.js').Player} Player
 *
 * @typedef {{id: number, suit: number, rank: number}} Card id is unique on the table, stable while the card
 *   moves, and only shown to players who can see its face
 *
 * @typedef {object} Pile a place on the table that holds cards
 * @property {string} id
 * @property {number} owner seat index, or -1 for a shared pile
 * @property {number} x
 * @property {number} y
 * @property {number} rot radians; cards are upright for a viewer at this angle
 * @property {'stack'|'fan'|'row'} layout squared up, spread sideways (a hand) or laid out with gaps
 * @property {number} vis see VIS
 * @property {string} label
 * @property {number} show how many top cards of a stack clients get (the rest is only a count); 0 = all
 * @property {Card[]} cards bottom first
 * @property {any} [data] free for the rules to use
 *
 * @typedef {object} Seat a place at the table: a person or a bot
 * @property {number} index
 * @property {string} id player id ('' for bots)
 * @property {string} name
 * @property {boolean} bot
 * @property {number} x cursor position in table coordinates
 * @property {number} y
 * @property {Card|null} held the card being carried
 * @property {Pile|null} from where it came from
 * @property {number} ack take/drop actions processed (answers client predictions)
 * @property {boolean} moved the cursor moved since the last movedCursors()
 * @property {any} [data] free for the rules to use
 *
 * @typedef {object} Rules a card game on a Table
 * @property {(t: Table) => void} setup create the piles and deal; t.seats is filled in
 * @property {(t: Table, seat: number, from: Pile) => boolean} canTake may seat pick up the top card of from?
 * @property {(t: Table, seat: number, card: Card, from: Pile, to: Pile) => boolean} canDrop
 * @property {(t: Table, seat: number, card: Card, from: Pile, to: Pile) => void} dropped card landed on to; call t.win to end the game
 * @property {(t: Table, seat: number) => {from: Pile, to: Pile}|null} [botPlan] a bot's next move, null to wait; without this there are no bots
 */

export const TABLE_SIZE = 1000;
export const SUIT = Object.freeze({ CLUBS: 0, DIAMONDS: 1, HEARTS: 2, SPADES: 3 });
/** 2..10 are their own value. */
export const RANK = Object.freeze({ ACE: 1, JACK: 11, QUEEN: 12, KING: 13 });
/** Who can see the faces of a pile's cards: nobody, everybody, or only the seat that owns it. */
export const VIS = Object.freeze({ FACE_DOWN: 0, FACE_UP: 1, OWNER_ONLY: 2 });

/** The 52 cards of a standard deck. @returns {Card[]} */
export function standardDeck() {
  const out = [];
  for (let suit = 0; suit < 4; suit++) for (let rank = 1; rank <= 13; rank++) out.push({ id: 0, suit, rank });
  return out;
}

/** One game: seats, piles and the winner. */
export class Table {
  /** Seats the players, runs rules.setup and numbers the cards. @param {Rules} rules @param {{id?: string, name: string, bot?: boolean}[]} seats @param {Random} [rng] */
  constructor(rules, seats, rng = new Random()) {
    this.rules = rules;
    this.rng = rng;
    /** @type {Pile[]} */
    this.piles = [];
    /** @type {Map<string, Pile>} */
    this._byID = new Map();
    /** Seat index, -1 while playing. */
    this.winner = -1;
    /** Describes the win ("laid the Jack of Diamonds"). */
    this.winText = '';
    /** Numbers the games played in a room (set by the room). */
    this.game = 0;
    /** Increases with every change clients need to see. */
    this.rev = 0;
    /** Finished drops since clearMoves; ok false: refused, the card went back. @type {{seat: number, card: Card, from: Pile, to: Pile, ok: boolean}[]} */
    this.moves = [];
    /** @type {Seat[]} */
    this.seats = seats.map((s, index) => ({ index, id: s.id || '', name: s.name, bot: !!s.bot, x: 0, y: 0, held: null, from: null, ack: 0, moved: false }));
    for (const s of this.seats) Object.assign(s, this.seatPos(s.index, 0, TABLE_SIZE / 4));
    rules.setup(this);
    // In a random order, so that ids say nothing about faces.
    rng.shuffle(this.piles.flatMap((p) => p.cards)).forEach((c, i) => { c.id = i + 1; });
  }

  /**
   * Seat-local coordinates (x right, y towards the seat's own table edge, as if it
   * sat at the bottom) in table coordinates. @param {number} seat @param {number} lx @param {number} ly
   */
  seatPos(seat, lx, ly) {
    const rot = (seat * 2 * Math.PI) / this.seats.length || 0, c = Math.cos(rot), s = Math.sin(rot);
    return { x: lx * c - ly * s, y: lx * s + ly * c, rot };
  }

  /** Adds a pile; its id must be unique. @param {Partial<Pile> & {id: string}} p @returns {Pile} */
  addPile(p) {
    /** @type {Pile} */
    const pile = { owner: -1, x: 0, y: 0, rot: 0, layout: 'stack', vis: VIS.FACE_DOWN, label: '', show: 0, cards: [], ...p };
    this.piles.push(pile);
    this._byID.set(pile.id, pile);
    return pile;
  }

  /** Adds a pile owned by seat at seat-local (lx, ly). @param {number} seat @param {string} id @param {number} lx @param {number} ly @param {Partial<Pile>} [p] */
  addSeatPile(seat, id, lx, ly, p = {}) {
    const { x, y, rot } = this.seatPos(seat, lx, ly);
    return this.addPile({ ...p, id, owner: seat, x, y, rot });
  }

  /** @param {string} id */
  pile(id) { return this._byID.get(id) || null; }

  get over() { return this.winner >= 0; }

  /** Ends the game. @param {number} seat @param {string} text */
  win(seat, text) { if (!this.over) { this.winner = seat; this.winText = text; this.rev++; } }

  /** Moves a seat's cursor (clamped to the table). @param {number} seat @param {number} x @param {number} y */
  cursor(seat, x, y) {
    const s = this.seats[seat], h = TABLE_SIZE / 2;
    if (!s || !Number.isFinite(x) || !Number.isFinite(y)) return;
    s.x = Math.max(-h, Math.min(h, x));
    s.y = Math.max(-h, Math.min(h, y));
    s.moved = true;
  }

  /** Picks up the top card of a pile; false while holding one, after the end, or when the rules refuse. @param {number} seat @param {string} pile */
  take(seat, pile) {
    const s = this.seats[seat], p = this.pile(pile);
    if (!s) return false;
    s.ack++;
    this.rev++; // the ack changed even when the take fails
    if (!p || s.held || this.over || !p.cards.length || !this.rules.canTake(this, seat, p)) return false;
    s.held = p.cards.pop() || null;
    s.from = p;
    return true;
  }

  /**
   * Puts the held card on a pile. On the pile it came from, an unknown one ('' too) or where the
   * rules refuse, it goes back; only a real move returns true. @param {number} seat @param {string} pile
   */
  drop(seat, pile) {
    const s = this.seats[seat];
    if (!s) return false;
    s.ack++;
    this.rev++;
    const card = s.held, from = s.from, want = this.pile(pile);
    if (!card || !from) return false;
    const ok = !!want && want !== from && !this.over && this.rules.canDrop(this, seat, card, from, want);
    const to = ok && want ? want : from;
    to.cards.push(card);
    s.held = s.from = null;
    this.moves.push({ seat, card, from, to, ok });
    if (ok) this.rules.dropped(this, seat, card, from, to);
    return ok;
  }

  /** Puts a seat's held card back where it came from (a player left). @param {number} seat */
  release(seat) {
    const s = this.seats[seat];
    if (!s?.held) return;
    s.from?.cards.push(s.held);
    s.held = s.from = null;
    this.rev++;
  }

  clearMoves() { this.moves = []; }

  /** @param {Pile} p @param {number} viewer */
  _canSee(p, viewer) { return p.vis === VIS.FACE_UP || (p.vis === VIS.OWNER_ONLY && viewer >= 0 && p.owner === viewer); }

  /** What a viewer (a seat index, or -1 for a spectator) may see: the "table" event. @param {number} viewer */
  viewFor(viewer) {
    /** Hidden cards have r 0 and no id. @param {Card} c @param {boolean} see */
    const card = (c, see) => (see ? { i: c.id, s: c.suit, r: c.rank } : { s: 0, r: 0 });
    const me = this.seats[viewer];
    return {
      seat: viewer, game: this.game, rev: this.rev, ack: me?.ack ?? 0,
      seats: this.seats.map((s) => ({
        name: s.name, bot: s.bot || undefined, x: s.x, y: s.y,
        held: s.held ? card(s.held, s.index === viewer) : undefined, from: s.from?.id, // a carried card is private
      })),
      piles: this.piles.map((p) => {
        const see = this._canSee(p, viewer);
        const cards = p.layout === 'stack' && p.show > 0 ? p.cards.slice(-p.show) : p.cards;
        const take = !!me && !this.over && !me.held && p.cards.length > 0 && this.rules.canTake(this, viewer, p);
        const drop = !!me?.held && !!me.from && !this.over && p !== me.from && this.rules.canDrop(this, viewer, me.held, me.from, p);
        return {
          id: p.id, o: p.owner, x: p.x, y: p.y, r: p.rot, l: p.layout, lb: p.label || undefined, n: p.cards.length,
          c: cards.map((c) => card(c, see)), t: take || undefined, d: drop || undefined,
        };
      }),
      moves: this.moves.length
        ? this.moves.map((m) => ({ s: m.seat, c: card(m.card, m.seat === viewer || this._canSee(m.to, viewer)), f: m.from.id, to: m.to.id, ok: m.ok })) : undefined,
      winner: this.winner, winText: this.winText || undefined, size: TABLE_SIZE,
    };
  }

  /** [seat, x, y] of every cursor that moved since the last call. */
  movedCursors() {
    const moved = this.seats.filter((s) => s.moved), r = (/** @type {number} */ v) => Math.round(v * 10) / 10;
    for (const s of moved) s.moved = false;
    return moved.map((s) => [s.index, r(s.x), r(s.y)]);
  }
}

/**
 * @typedef {object} CardRoomConfig
 * @property {() => Rules} newRules makes the rules for each game
 * @property {import('./lobby.js').LobbyConfig} [lobby]
 * @property {number} [fillBots] seat bots until the table has this many seats (the rules need botPlan)
 * @property {string[]} [botNames]
 * @property {[number, number]} [botThink] a bot's pause before each move in ms (min, max; default 250, 600)
 * @property {number} [botSpeed] table units per second a bot's cursor travels (default 1600)
 * @property {number} [tickRate] bots and cursor updates run per tick (default 30)
 * @property {() => string|number|bigint} [seed] the seed for each game's shuffle (default: random)
 * @property {(r: Room, t: Table) => void} [onFinish] a game ended (after meta.result is set)
 */

/**
 * A room handler that runs a Table: lobby -> game -> results.
 *
 * Client messages: "cur" {x, y} moves your cursor, "take" {p} picks up the top card of
 * pile p, "drop" {p} puts the held card on pile p ('' = back where it came from).
 * Events: "table" (your view, whenever it changes) and "cur" ([[seat, x, y], ...], every tick).
 */
export class CardRoom extends Lobby {
  /** @param {CardRoomConfig} cfg */
  constructor(cfg) {
    super(cfg.lobby, { fill: cfg.fillBots || undefined });
    this.cfg = { tickRate: 30, botSpeed: 1600, botNames: ['Bot'], .../** @type {{botThink: [number, number]}} */ ({ botThink: [250, 600] }), ...cfg };
    /** @type {Table|null} */
    this.table = null;
    /** @type {Map<string, number>} player id -> seat */
    this._seats = new Map();
    /** @type {Map<number, Bot>} */
    this._bots = new Map();
    this._rng = new Random();
    this._sent = -1;
    this._done = false;
    this._games = 0;
  }

  /** @param {Room} room */
  init(room) { super.init(room); room.setTickRate(this.cfg.tickRate); }

  /** @param {Room} room */
  onStart(room) {
    this._rng = new Random(this.cfg.seed?.());
    const rules = this.cfg.newRules();
    /** @type {{id?: string, name: string, bot?: boolean}[]} */
    const seats = room.players.map((p) => ({ id: p.id, name: p.name }));
    this._seats = new Map(room.players.map((p, i) => [p.id, i]));
    this._bots = new Map();
    if (rules.botPlan) {
      const names = this._rng.shuffle([...this.cfg.botNames]);
      for (let i = 0; seats.length < (this.cfg.fillBots || 0); i++) {
        this._bots.set(seats.length, this._newBot());
        seats.push({ name: names[i % names.length], bot: true });
      }
    }
    this.table = new Table(rules, seats, this._rng);
    this.table.game = ++this._games;
    this.meta.seats = this.table.seats.map((s) => ({ seat: s.index, id: s.id || undefined, name: s.name, bot: s.bot || undefined }));
    this.meta.result = undefined;
    this._done = false;
    this._sent = -1;
    this._flush(room);
  }

  _newBot() {
    const [lo, hi] = this.cfg.botThink;
    return new Bot(this._rng, lo / 1000, hi / 1000, this.cfg.botSpeed * (0.8 + 0.4 * this._rng.float()));
  }

  /** The seat of a player, or -1. @param {Player} p */
  seatOf(p) {
    const s = this._seats.get(p.id);
    return s !== undefined && this.table && !this.table.seats[s].bot ? s : -1;
  }

  /** @param {Room} room @param {Player} p */
  onJoined(room, p) {
    super.onJoined(room, p);
    if (this.table) p.session.sendEvent('table', this.table.viewFor(this.seatOf(p)));
  }

  /** A bot takes over the seat of a player who leaves. @param {Room} room @param {Player} p */
  onLeave(room, p) {
    super.onLeave(room, p);
    const s = this.seatOf(p), t = this.table;
    if (s < 0 || !t || room.phase !== PHASE.PLAYING) return;
    t.release(s);
    t.seats[s].bot = true;
    t.seats[s].name += ' (bot)';
    t.rev++;
    this.meta.seats[s].bot = true;
    if (t.rules.botPlan) this._bots.set(s, this._newBot());
    room.publish();
    this._flush(room);
  }

  /** @param {Room} room @param {Player} p @param {string} event @param {any} data */
  onMessage(room, p, event, data) {
    if (this.handleLobby(room, p, event, data) || room.phase !== PHASE.PLAYING || !this.table) return;
    const s = this.seatOf(p), pile = typeof data?.p === 'string' ? data.p : '';
    if (s < 0) return;
    if (event === 'cur') this.table.cursor(s, data?.x, data?.y);
    else if (event === 'take') { this.table.take(s, pile); this._flush(room); }
    else if (event === 'drop') { this.table.drop(s, pile); this._flush(room); }
  }

  /** @param {Room} room @param {number} tick */
  onTick(room, tick) {
    super.onTick(room, tick);
    if (room.phase !== PHASE.PLAYING || !this.table) return;
    for (const [seat, b] of this._bots) b.step(this.table, seat, 1 / this.cfg.tickRate);
    const cursors = this.table.movedCursors();
    if (cursors.length) room.broadcast('cur', cursors);
    this._flush(room);
  }

  /** Sends everyone their view if the table changed, and ends the game once there is a winner. @param {Room} room */
  _flush(room) {
    const t = this.table;
    if (!t) return;
    if (t.rev !== this._sent) {
      this._sent = t.rev;
      for (const p of room.members()) p.session.sendEvent('table', t.viewFor(this.seatOf(p)));
      t.clearMoves();
    }
    if (t.over && !this._done && room.phase === PHASE.PLAYING) {
      this._done = true;
      this.meta.result = { winner: t.winner, name: t.seats[t.winner].name, text: t.winText };
      this.cfg.onFinish?.(room, t);
      this.finish(room);
    }
  }
}

/** Plays a seat through rules.botPlan, moving its cursor like a person would. */
class Bot {
  /** @param {Random} rng @param {number} lo @param {number} hi @param {number} speed */
  constructor(rng, lo, hi, speed) {
    this.rng = rng;
    this.lo = lo;
    this.hi = hi;
    this.speed = speed;
    this.think = 1 + rng.float();
    this.carrying = false;
    /** @type {{from: Pile, to: Pile}|null} */
    this.plan = null;
    this.jx = this.jy = 0;
  }

  _jitter() { this.jx = (this.rng.float() - 0.5) * 30; this.jy = (this.rng.float() - 0.5) * 40; }
  /** @param {number} s */
  _wait(s) { this.plan = null; this.carrying = false; this.think = s; }

  /** @param {Table} t @param {number} seat @param {number} dt */
  step(t, seat, dt) {
    if (t.over) return;
    if (!this.plan) {
      if ((this.think -= dt) > 0) return;
      this.plan = t.rules.botPlan?.(t, seat) || null;
      if (this.plan) this._jitter(); else this._wait(0.3);
    } else if (!this._reach(t, t.seats[seat], this.carrying ? this.plan.to : this.plan.from, dt)) {
      // still on the way
    } else if (this.carrying) {
      t.drop(seat, this.plan.to.id);
      this._wait(this.lo + (this.hi - this.lo) * this.rng.float());
    } else if (t.take(seat, this.plan.from.id)) {
      this.carrying = true;
      this._jitter();
    } else this._wait(this.lo);
  }

  /** Moves the cursor towards p (eased) and reports arrival. @param {Table} t @param {Seat} s @param {Pile} p @param {number} dt */
  _reach(t, s, p, dt) {
    const dx = p.x + this.jx - s.x, dy = p.y + this.jy - s.y, d = Math.hypot(dx, dy);
    const k = Math.min(1, (this.speed * dt * Math.min(1, 0.25 + d / 200)) / (d || 1));
    t.cursor(s.index, s.x + dx * k, s.y + dy * k);
    return k === 1 || d === 0;
  }
}
