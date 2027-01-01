import { createHash, randomBytes } from 'node:crypto';

/** A seedable random generator (sfc32). Without a seed it starts from 128 random bits. */
export class Random {
  /** @param {string|number|bigint} [seed] */
  constructor(seed) {
    const b = seed === undefined ? randomBytes(16) : createHash('sha256').update(String(seed)).digest();
    this._s = Int32Array.from([0, 4, 8, 12], (o) => b.readInt32LE(o));
    for (let i = 0; i < 12; i++) this.float();
  }
  /** 0 <= x < 1 */
  float() {
    const s = this._s;
    const t = (((s[0] + s[1]) | 0) + s[3]) | 0;
    s[3] += 1;
    s[0] = s[1] ^ (s[1] >>> 9);
    s[1] = s[2] + (s[2] << 3);
    s[2] = ((s[2] << 21) | (s[2] >>> 11)) + t;
    return (t >>> 0) / 4294967296;
  }
  /** 0 <= integer < n. @param {number} n */
  int(n) { return Math.floor(this.float() * n); }
  /** Shuffles in place. @template T @param {T[]} a */
  shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) { const j = this.int(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
}
