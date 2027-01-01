// Glicko-2 ratings with a ready-made table (Go: server/rating): call setup
// once, record after each match, and serve leaderboard / profile from RPCs.

/**
 * @typedef {{r: number, rd: number, vol: number}} Rating  on the familiar 1500 scale
 * @typedef {{opp: Rating, score: number}} Outcome  score: 1 win, 0.5 draw, 0 loss
 * @typedef {{id: string, name: string, place: number, team?: number}} Entry
 *   place 1 is best and equal places draw; id '' is a bot (rated against, not stored);
 *   entries with the same non-zero team are not rated against each other
 * @typedef {{id: string, rating: number, delta: number}} Change
 * @typedef {{id: string, name: string, rating: number, games: number, wins: number, losses: number, draws: number}} Row
 * @typedef {import('./store.js').DB} DB
 */

const SCALE = 173.7178, TAU = 0.5;

/** The rating of a new player. @type {Readonly<Rating>} */
export const DEFAULT_RATING = Object.freeze({ r: 1500, rd: 350, vol: 0.06 });

const gFn = (/** @type {number} */ phi) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
/** Halves away from zero, like Go. @param {number} v */
const round = (v) => Math.sign(v) * Math.round(Math.abs(v)) || 0;

/** r after one rating period with the given games. @param {Rating} r @param {Outcome[]} games @returns {Rating} */
export function updateRating(r, games) {
  const mu = (r.r - 1500) / SCALE, phi = r.rd / SCALE;
  if (!games.length) return { r: r.r, rd: Math.min(Math.sqrt(phi * phi + r.vol * r.vol), 350 / SCALE) * SCALE, vol: r.vol };
  let vInv = 0, deltaSum = 0;
  for (const { opp, score } of games) {
    const g = gFn(opp.rd / SCALE);
    const e = 1 / (1 + Math.exp(-g * (mu - (opp.r - 1500) / SCALE)));
    vInv += g * g * e * (1 - e);
    deltaSum += g * (score - e);
  }
  const v = 1 / vInv, delta = v * deltaSum, a = Math.log(r.vol * r.vol);
  const f = (/** @type {number} */ x) => {
    const ex = Math.exp(x);
    return (ex * (delta * delta - phi * phi - v - ex)) / (2 * (phi * phi + v + ex) ** 2) - (x - a) / (TAU * TAU);
  };
  let A = a, B;
  if (delta * delta > phi * phi + v) B = Math.log(delta * delta - phi * phi - v);
  else {
    let k = 1;
    while (f(a - k * TAU) < 0) k++;
    B = a - k * TAU;
  }
  let fA = f(A), fB = f(B);
  for (let i = 0; i < 100 && Math.abs(B - A) > 1e-6; i++) {
    const C = A + ((A - B) * fA) / (fB - fA), fC = f(C);
    if (fC * fB <= 0) { A = B; fA = fB; } else fA /= 2;
    B = C; fB = fC;
  }
  const vol = Math.exp(A / 2), phiStar2 = phi * phi + vol * vol;
  const phiNew = 1 / Math.sqrt(1 / phiStar2 + 1 / v);
  return { r: (mu + phiNew * phiNew * deltaSum) * SCALE + 1500, rd: phiNew * SCALE, vol };
}

/** Creates the ratings table if needed. @param {DB} db */
export function setupRatings(db) {
  db.sql.exec(`CREATE TABLE IF NOT EXISTS ratings (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    rating REAL NOT NULL DEFAULT 1500,
    rd REAL NOT NULL DEFAULT 350,
    vol REAL NOT NULL DEFAULT 0.06,
    games INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    losses INTEGER NOT NULL DEFAULT 0,
    draws INTEGER NOT NULL DEFAULT 0,
    updated INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS ratings_rating ON ratings(rating DESC);`);
}

/**
 * Updates ratings pairwise by placement in one transaction.
 * @param {DB} db @param {Entry[]} entries @returns {Change[]} in the order of entries
 */
export function recordMatch(db, entries) {
  return db.tx(() => {
    const before = entries.map((e) => {
      if (!e.id) return DEFAULT_RATING;
      db.prepare('INSERT INTO ratings(id,name) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name').run(e.id, e.name);
      return /** @type {Rating} */ (/** @type {unknown} */ (db.prepare('SELECT rating AS r, rd, vol FROM ratings WHERE id=?').get(e.id)));
    });
    return entries.map((e, i) => {
      const games = [];
      let best = true, worst = true;
      entries.forEach((o, j) => {
        if (i === j) return;
        if (o.place < e.place) best = false;
        if (o.place > e.place) worst = false;
        if ((o.id === e.id && e.id) || (e.team && o.team === e.team)) return;
        games.push({ opp: before[j], score: e.place < o.place ? 1 : e.place > o.place ? 0 : 0.5 });
      });
      const after = updateRating(before[i], games);
      if (e.id) {
        db.prepare('UPDATE ratings SET rating=?, rd=?, vol=?, games=games+1, wins=wins+?, losses=losses+?, draws=draws+?, updated=? WHERE id=?')
          .run(after.r, after.rd, after.vol, +(best && !worst), +(worst && !best), +(best && worst), Math.floor(Date.now() / 1000), e.id);
      }
      return { id: e.id, rating: round(after.r), delta: round(after.r - before[i].r) };
    });
  });
}

/** The top players by rating. @param {DB} db @param {number} [limit] @returns {Row[]} */
export function leaderboard(db, limit = 20) {
  return /** @type {any[]} */ (db.prepare('SELECT id, name, rating, games, wins, losses, draws FROM ratings WHERE games > 0 ORDER BY rating DESC LIMIT ?').all(limit))
    .map((r) => ({ ...r, rating: round(r.rating) }));
}

/** One player's row (defaults if they have not played). @param {DB} db @param {string} id @returns {Row} */
export function profile(db, id) {
  const r = /** @type {any} */ (db.prepare('SELECT id, name, rating, games, wins, losses, draws FROM ratings WHERE id=?').get(id));
  return r ? { ...r, rating: round(r.rating) } : { id, name: '', rating: DEFAULT_RATING.r, games: 0, wins: 0, losses: 0, draws: 0 };
}
