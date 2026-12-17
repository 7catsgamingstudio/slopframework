// Muster command encoding: the bytes relayed by the lockstep server. A
// commander sends one COMMIT per planning phase: the ordered list of plays
// (hand index and optional map point) and the draft pick. The sim validates
// everything when it resolves. Self-contained so the sim runs under Node.

class Writer {
  constructor() { this.b = []; }
  u8(v) { this.b.push(v & 255); return this; }
  u16(v) { this.b.push(v & 255, (v >> 8) & 255); return this; }
  finish() { return Uint8Array.from(this.b); }
}
class Reader {
  constructor(d) { this.d = d; this.p = 0; }
  u8() { if (this.p >= this.d.length) throw new RangeError('short'); return this.d[this.p++]; }
  u16() { return this.u8() | (this.u8() << 8); }
}

export const C = Object.freeze({ COMMIT: 1 });
export const NO_PICK = 255;
export const MAX_PLAYS = 16;

const u16 = (v) => Math.max(0, Math.min(65535, Math.round(v)));

export const encode = {
  /**
   * @param {{hand: number, x?: number, y?: number}[]} plays in order; x/y in milli-tiles for targeted cards
   * @param {number} draft index into the draft choices, or NO_PICK
   */
  commit(plays, draft = NO_PICK) {
    const w = new Writer().u8(C.COMMIT).u8(Math.min(plays.length, MAX_PLAYS));
    for (const p of plays.slice(0, MAX_PLAYS)) {
      w.u8(p.hand);
      if (p.x == null) w.u8(0); else w.u8(1).u16(u16(p.x)).u16(u16(p.y));
    }
    return w.u8(draft).finish();
  },
  /** Leave the match: the CPU commands your side from now on. */
  surrender: () => new Uint8Array(0),
};

/** @param {Uint8Array} data */
export function decodeCmd(data) {
  try {
    const r = new Reader(data);
    const op = r.u8();
    if (op === C.COMMIT) {
      const n = Math.min(r.u8(), MAX_PLAYS), plays = [];
      for (let i = 0; i < n; i++) {
        const p = { hand: r.u8() };
        if (r.u8() === 1) { p.x = r.u16(); p.y = r.u16(); }
        plays.push(p);
      }
      return { op, plays, draft: r.u8() };
    }
  } catch { /* malformed */ }
  return null;
}
