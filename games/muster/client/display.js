// Muster display layer (client only, not deterministic). The logic layer
// (sim.js) plays the war as zones, squads and counts; this turns that into
// a picture: where each zone's building slots stand, the tile paths along the
// roads, one figure per unit in a squad (walking in formation, lunging and
// shooting when the squad fights, falling when it loses health), workers
// walking between the town hall and the crystals, and what the viewer knows
// under the fog of war. Nothing here feeds back into the sim.
import {
  T, W, H, UNITS, BUILDINGS, ORDERS, ZONE_COUNT, ROADS, ECON, buildMap, walkable, zoneSlots, isRanged,
} from './defs.js';
import { P_BATTLE, detects, stealthy, workerSplit } from './sim.js';

const O = ORDERS;
const tiles = (x) => Math.round(x * T);

// --- static geometry -----------------------------------------------------------------------------------------

let GEO = null;
/** Zones of tiles, building slots, road paths: worked out once from the map. */
export function geometry() {
  if (GEO) return GEO;
  const map = buildMap(), bases = map.bases;
  // Each tile belongs to the zone of the nearest town-hall spot.
  const zoneOf = new Int8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const px = x * T + T / 2, py = y * T + T / 2;
    let best = 0, bd = Infinity;
    for (const b of bases) { const d = (b.hall[0] - px) ** 2 + (b.hall[1] - py) ** 2; if (d < bd) { bd = d; best = b.idx; } }
    zoneOf[y * W + x] = best;
  }
  const mid = [W * T / 2, H * T / 2];
  // Where a zone's army stands: in front of the hall, toward the middle of the map.
  const front = bases.map((b) => {
    const dx = mid[0] - b.hall[0], dy = mid[1] - b.hall[1], L = Math.hypot(dx, dy);
    return L < 1 ? [b.hall[0], b.hall[1] - tiles(2.5)] : [b.hall[0] + dx / L * tiles(3), b.hall[1] + dy / L * tiles(3)];
  });
  // Building slots: open ground in the zone, clear of the hall, crystals and each other; nearest the hall first.
  const slots = bases.map((b) => {
    const res = [...b.ore, ...b.gas], out = [];
    const cands = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (zoneOf[y * W + x] !== b.idx || map.t[y * W + x] !== 0) continue;
      const px = x * T + T / 2, py = y * T + T / 2;
      const dh = Math.hypot(px - b.hall[0], py - b.hall[1]);
      if (dh < tiles(2.8)) continue;
      if (res.some(([rx, ry]) => Math.hypot(px - rx, py - ry) < tiles(2.2))) continue;
      // Keep the front (where the army stands) clear.
      if (Math.hypot(px - front[b.idx][0], py - front[b.idx][1]) < tiles(1.6)) continue;
      let ok = true;
      for (let dy = -1; dy <= 1 && ok; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H || map.t[yy * W + xx] !== 0) { ok = false; break; } }
      if (ok) cands.push({ px, py, d: dh });
    }
    cands.sort((a, c) => a.d - c.d);
    for (const c of cands) {
      if (out.length >= zoneSlots(b.idx)) break;
      if (out.some(([x, y]) => Math.hypot(c.px - x, c.py - y) < tiles(2.6))) continue;
      out.push([c.px, c.py]);
    }
    while (out.length < zoneSlots(b.idx)) out.push([b.hall[0] + tiles(2) * out.length, b.hall[1] + tiles(3)]);
    return out;
  });
  // Road paths: shortest walkable tile path between the two fronts (8 ways), smoothed.
  const path = (a, c) => {
    const tx = (p) => Math.max(0, Math.min(W - 1, Math.floor(p[0] / T))), ty = (p) => Math.max(0, Math.min(H - 1, Math.floor(p[1] / T)));
    const s0 = ty(front[a]) * W + tx(front[a]), s1 = ty(front[c]) * W + tx(front[c]);
    const prev = new Int32Array(W * H).fill(-1), dist = new Float64Array(W * H).fill(Infinity);
    dist[s0] = 0;
    const open = [s0];
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (dist[open[i]] < dist[open[bi]]) bi = i;
      const cur = open.splice(bi, 1)[0];
      if (cur === s1) break;
      const cx = cur % W, cy = (cur - cx) / W;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const t = map.t[ny * W + nx];
        if (!walkable(t)) continue;
        if (dx && dy && (!walkable(map.t[cy * W + nx]) || !walkable(map.t[ny * W + cx]))) continue;
        const n = ny * W + nx, d = dist[cur] + (dx && dy ? 1.414 : 1) * (t === 1 ? 1.6 : 1);
        if (d < dist[n]) { if (dist[n] === Infinity) open.push(n); dist[n] = d; prev[n] = cur; }
      }
    }
    const pts = [];
    for (let n = s1; n >= 0; n = prev[n]) { pts.push([(n % W) * T + T / 2, Math.floor(n / W) * T + T / 2]); if (n === s0) break; }
    pts.reverse();
    pts[0] = front[a].slice(); pts[pts.length - 1] = front[c].slice();
    // Smooth the corners a little.
    for (let k = 0; k < 2; k++) for (let i = 1; i < pts.length - 1; i++) pts[i] = [(pts[i - 1][0] + pts[i][0] * 2 + pts[i + 1][0]) / 4, (pts[i - 1][1] + pts[i][1] * 2 + pts[i + 1][1]) / 4];
    return measure(pts);
  };
  const paths = new Map();
  for (const [a, c] of ROADS) {
    const p = path(a, c);
    paths.set(`${a}-${c}`, p);
    paths.set(`${c}-${a}`, measure([...p.pts].reverse()));
  }
  const mains = [bases[map.mains[0]].hall, bases[map.mains[1]].hall];
  const dir = (() => { const dx = mains[1][0] - mains[0][0], dy = mains[1][1] - mains[0][1], L = Math.hypot(dx, dy); return [dx / L, dy / L]; })();
  GEO = { map, bases, zoneOf, front, slots, paths, dir };
  return GEO;
}
function measure(pts) {
  const len = [0];
  for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, len, total: len[len.length - 1] || 1 };
}
/** The point a fraction f along a measured path. */
export function along(p, f) {
  const d = Math.max(0, Math.min(1, f)) * p.total;
  let i = 1;
  while (i < p.len.length - 1 && p.len[i] < d) i++;
  const a = p.pts[i - 1], b = p.pts[i] || a, seg = (p.len[i] - p.len[i - 1]) || 1, k = (d - p.len[i - 1]) / seg;
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}
export const zoneAt = (x, y) => {
  const tx = Math.floor(x / T), ty = Math.floor(y / T);
  return tx < 0 || ty < 0 || tx >= W || ty >= H ? -1 : geometry().zoneOf[ty * W + tx];
};
/** Where a building stands (hall spot, or its slot). */
export const buildingPos = (b) => { const g = geometry(); return b.slot < 0 ? g.bases[b.zone].hall : g.slots[b.zone][b.slot % g.slots[b.zone].length]; };

/** A zone's name from the viewer's side. */
export function zoneName(z, team) {
  const g = geometry(), b = g.bases[z];
  const kind = b.name === 'centre' ? 'Centre' : b.name === 'main' ? 'main' : b.name === 'natural' ? 'natural' : 'third';
  if (b.side < 0) return 'Centre';
  if (team < 0) return `${b.side === 0 ? 'Blue' : 'Red'} ${kind}`;
  return `${b.side === team ? 'Your' : 'Enemy'} ${kind}`;
}

// --- the moving picture ---------------------------------------------------------------------------------------

const rnd = (n) => Math.floor(Math.random() * n);

export class Display {
  constructor() {
    /** squad id -> {figs: [{x, y, face, atkAt, lx, ly}], seen} */
    this.sq = new Map();
    this.fx = [];
  }

  /** Can viewer `team` (-1: sees all) see squad q now? */
  canSee(s, team, q) {
    if (team < 0 || q.team === team) return true;
    const vis = s.vis[team];
    if (!vis[q.zone] && !(q.next >= 0 && vis[q.next] && q.prog * 2 > q.leg)) return false;
    return !stealthy(q) || detects(s, team, q.zone);
  }

  /** Where squad q's formation centre is now, and the way it faces. */
  anchor(s, q, alpha) {
    const g = geometry();
    if (q.next >= 0) {
      const f = (q.prog + (s.phase === P_BATTLE ? alpha * 100 : 0)) / (q.leg || 1);
      if (UNITS[q.type].tags.includes('flying')) {
        const a = g.front[q.zone], b = g.front[q.next];
        return { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, march: true, to: b };
      }
      const p = g.paths.get(`${q.zone}-${q.next}`);
      const [x, y] = along(p, f);
      return { x, y, march: true, to: p.pts[p.pts.length - 1] };
    }
    // Standing: the side's squads in the zone line up toward the enemy, ranged behind, workers by the hall.
    const z = q.zone, sgn = q.team === 0 ? 1 : -1, dx = g.dir[0] * sgn, dy = g.dir[1] * sgn;
    const contested = s.squads.some((o) => o.alive && o.zone === z && o.team !== q.team && o.next < 0) || s.bldgs.some((b) => b.alive && b.zone === z && b.team !== q.team);
    let [fx, fy] = g.front[z];
    if (UNITS[q.type].tags.includes('worker') && !(q.order === O.SCOUT || q.order === O.WATCH)) {
      const h = g.bases[z].hall;
      if (q.job) { const b = s.bldgs.find((x) => x.id === q.job); if (b) { const [bx, by] = buildingPos(b); return { x: bx + tiles(0.9), y: by + tiles(0.9) }; } }
      return { x: h[0] + tiles(1.4), y: h[1] + tiles(1.4) };
    }
    if (q.order === O.WATCH) { fx += -dy * tiles(3); fy += dx * tiles(3); }
    const mates = s.squads.filter((o) => o.alive && o.zone === z && o.team === q.team && o.next < 0 && !UNITS[o.type].tags.includes('worker'));
    const front = mates.filter((o) => !isRanged(UNITS[o.type])), back = mates.filter((o) => isRanged(UNITS[o.type]));
    const row = isRanged(UNITS[q.type]) ? back : front, k = row.indexOf(q);
    const lat = (k - (row.length - 1) / 2) * tiles(2.2);
    const fwd = (contested ? -tiles(1.4) : 0) - (isRanged(UNITS[q.type]) ? tiles(1.6) : 0);
    return { x: fx + dx * fwd - dy * lat, y: fy + dy * fwd + dx * lat };
  }

  /** Bring the figures in line with the squads (call once a frame). */
  update(s, dt, alpha) {
    const live = new Set();
    for (const q of s.squads) {
      if (!q.alive) continue;
      live.add(q.id);
      const U = UNITS[q.type];
      let d = this.sq.get(q.id);
      const a = this.anchor(s, q, alpha);
      if (!d) { d = { figs: [], from: null }; this.sq.set(q.id, d); }
      while (d.figs.length < q.n) {
        const p = d.from || [a.x, a.y];
        d.figs.push({ x: p[0] + (Math.random() - 0.5) * 300, y: p[1] + (Math.random() - 0.5) * 300, face: q.team === 0 ? 1 : -1, atkAt: -9, moving: false });
      }
      while (d.figs.length > q.n) {
        const f = d.figs.splice(rnd(d.figs.length), 1)[0];
        this.fx.push({ kind: 'fall', type: q.type, team: q.team, x: f.x, y: f.y, face: f.face, t: 0 });
      }
      // Formation: rows across the way the squad faces.
      const n = d.figs.length, cols = Math.max(1, Math.ceil(Math.sqrt(n * 1.6))), sp = Math.max(U.r * 2.1, 520);
      let hx = a.to ? a.to[0] - a.x : geometry().dir[0] * (q.team === 0 ? 1 : -1), hy = a.to ? a.to[1] - a.y : geometry().dir[1] * (q.team === 0 ? 1 : -1);
      const L = Math.hypot(hx, hy) || 1; hx /= L; hy /= L;
      const k = Math.min(1, dt * (a.march ? 6 : 3));
      d.figs.forEach((f, i) => {
        const c = i % cols, r = Math.floor(i / cols), rows = Math.ceil(n / cols);
        const lat = (c - (cols - 1) / 2) * sp + (r & 1 ? sp / 3 : 0), back = (r - (rows - 1) / 2) * sp * 0.9;
        const tx = a.x - hy * lat - hx * back, ty = a.y + hx * lat - hy * back;
        const ox = f.x, oy = f.y;
        f.x += (tx - f.x) * k; f.y += (ty - f.y) * k;
        f.moving = Math.hypot(f.x - ox, f.y - oy) > 30 * dt * 60 * 0.2;
        if (Math.abs(f.x - ox - (f.y - oy)) > 2) f.face = f.x - ox - (f.y - oy) > 0 ? 1 : -1;
      });
      d.anchor = a;
    }
    for (const id of this.sq.keys()) if (!live.has(id)) this.sq.delete(id);
    for (const f of this.fx) f.t += dt;
    this.fx = this.fx.filter((f) => f.t < (f.kind === 'fall' ? 1.2 : 1));
  }

  /** Squad merges keep their figures; spawns start at their building. Call with each tick's events. */
  events(s) {
    for (const ev of s.events) {
      if (ev.k === 'merge') {
        const a = this.sq.get(ev.into), b = this.sq.get(ev.id);
        if (a && b) a.figs.push(...b.figs);
        this.sq.delete(ev.id);
      } else if (ev.k === 'spawn' && ev.bldg) {
        const b = s.bldgs.find((x) => x.id === ev.bldg);
        if (b) this.sq.set(ev.id, { figs: [], from: buildingPos(b) });
      } else if (ev.k === 'spawn') {
        const q = s.squads.find((x) => x.id === ev.id);
        if (q) { const h = geometry().bases[q.zone].hall; this.sq.set(ev.id, { figs: [], from: [h[0] + tiles(1.2), h[1] + tiles(1.2)] }); }
      }
    }
  }

  /** A figure of squad or building `id` (for shots): a random one. */
  figOf(s, id) {
    const d = this.sq.get(id);
    if (d && d.figs.length) return d.figs[rnd(d.figs.length)];
    const b = s.bldgs.find((x) => x.id === id);
    if (b) { const [x, y] = buildingPos(b); return { x, y: y - 1, bldg: true }; }
    return null;
  }

  /** Worker figures commuting at zone z for `team`: [{x, y, carry, gas, face}]. */
  miners(s, z, team, now) {
    const g = geometry(), base = g.bases[z], W0 = s.zones[z].workers[team];
    if (!W0) return [];
    const sp = workerSplit(s, team, z), out = [];
    const h = base.hall;
    const nodes = Math.max(0, Math.min(base.ore.length, Math.ceil(s.zones[z].ore / ECON.nodeOre)));
    const shown = Math.min(W0, 18);
    for (let i = 0; i < shown; i++) {
      let target = null, gas = false;
      if (i < sp.gas && base.gas.length) { target = base.gas[i % base.gas.length]; gas = true; }
      else if (i < sp.gas + sp.ore && nodes) target = base.ore[(i - sp.gas) % nodes];
      if (!target) { out.push({ x: h[0] + tiles(1.6) + (i % 4) * 260, y: h[1] + tiles(1.8) + Math.floor(i / 4) * 260, carry: false, gas: false, face: 1, idle: true }); continue; }
      const ph = (now * 0.32 + i * 0.381) % 1, tri = ph < 0.5 ? ph * 2 : 2 - ph * 2;
      const dx = target[0] - h[0], dy = target[1] - h[1], L = Math.hypot(dx, dy) || 1;
      const ax = h[0] + dx / L * tiles(1.3), ay = h[1] + dy / L * tiles(1.3), bx = target[0] - dx / L * tiles(0.5), by = target[1] - dy / L * tiles(0.5);
      const e = tri < 0.12 ? 0 : tri > 0.88 ? 1 : (tri - 0.12) / 0.76;
      const side = ((i * 37) % 7 - 3) * 60;
      out.push({ x: ax + (bx - ax) * e - dy / L * side, y: ay + (by - ay) * e + dx / L * side, carry: ph >= 0.5, gas, face: (ph < 0.5 ? dx - dy : dy - dx) > 0 ? 1 : -1, work: tri > 0.88 });
    }
    return out;
  }
}
