// Muster's polygonal world (display only, not deterministic across builds of
// the code but the same for every client running it: seeded by the map).
//
// The logic layer's map is a graph of tiles. Here each tile becomes an
// irregular region: tile centres are jittered off the hex lattice and the
// regions are their Voronoi cells, with a ring of off-map "ghost" cells (a
// cliff down to the magma) around them. The ground is a Delaunay
// triangulation of points sampled over the map, along every region border
// (so borders come out as clean polygon edges) and around obstacles (stalks,
// boulders, building pads, crystals). Every triangle knows its tile; the
// walkable ones form the NavMesh the display's figures path over, around the
// obstacles. Roads run between neighbouring tiles' centres.
import { delaunay, NavMesh } from '../lib/slop/index.js';
import { buildMap, ECON } from './defs.js';

/** Region size: the hex lattice's circumradius, in metres. */
export const R = 7;
const SPACING = 1.45;   // ground sample spacing
const ROAD = 0.85;      // road half-width
const HALL_R = 1.9, SLOT_R = 1.05, CRYSTAL_R = 0.45;

function rng(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const axial = (q, r) => [R * Math.sqrt(3) * (q + r / 2), R * 1.5 * r];
const AX = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];
/** Distance from p to segment a-b. */
function segDist(p, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], L = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L));
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t);
}

const WORLDS = new Map();

/**
 * The world for a map index (cached).
 * @returns {any}
 */
export function buildWorld(mapIndex) {
  if (WORLDS.has(mapIndex)) return WORLDS.get(mapIndex);
  const M = buildMap(mapIndex), rand = rng(9173 + mapIndex * 7919);
  const jit = (k) => (rand() - 0.5) * 2 * k;
  // Region centres: the tiles, then two rings of ghosts (off the map).
  const centre = M.hexes.map((h) => { const [x, z] = axial(h.q, h.r); return [x + jit(R * 0.2), z + jit(R * 0.2)]; });
  // Keep the map point-symmetric: mirror tiles get mirrored jitter.
  M.hexes.forEach((h, i) => { const m = M.mirror[i]; if (m < i) centre[i] = [-centre[m][0], -centre[m][1]]; });
  const taken = new Set(M.hexes.map((h) => `${h.q},${h.r}`));
  const ghosts = [];
  for (let ring = 0; ring < 2; ring++) {
    const base = ring === 0 ? M.hexes.map((h) => [h.q, h.r]) : ghosts.map((g) => g.qr);
    for (const [q, r] of base) for (const [dq, dr] of AX) {
      const k = `${q + dq},${r + dr}`;
      if (taken.has(k)) continue;
      taken.add(k);
      const [x, z] = axial(q + dq, r + dr);
      ghosts.push({ qr: [q + dq, r + dr], c: [x + jit(R * 0.2), z + jit(R * 0.2)], ring });
    }
  }
  const N = centre.length;
  const cells = [...centre, ...ghosts.map((g) => g.c)];
  /** The region (tile id, or -1 - ghost index) nearest a point. */
  const regionAt = (x, z) => {
    let best = 0, bd = Infinity;
    for (let i = 0; i < cells.length; i++) { const d = (cells[i][0] - x) ** 2 + (cells[i][1] - z) ** 2; if (d < bd) { bd = d; best = i; } }
    return best < N ? best : -1 - (best - N);
  };

  // --- layout per tile: hall, building slots, crystals, stores ---------------------------------------
  const roads = [];
  for (const h of M.hexes) for (const n of h.nb) if (n > h.id) roads.push([h.id, n]);
  const roadDirs = M.hexes.map((h) => h.nb.map((n) => Math.atan2(centre[n][1] - centre[h.id][1], centre[n][0] - centre[h.id][0])));
  const angDist = (a, b) => { const d = Math.abs(((a - b) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI); return d; };
  const hall = [], slots = [], crystals = [], stores = [], spots = [];
  for (const h of M.hexes) {
    const [cx, cz] = centre[h.id], dirs = roadDirs[h.id];
    const away = (a) => Math.min(...dirs.map((d) => angDist(a, d)), 9);
    // The crystals go where the roads are not.
    let ca = 0, cbest = -1;
    for (let a = 0; a < 2 * Math.PI; a += Math.PI / 24) if (away(a) > cbest) { cbest = away(a); ca = a; }
    hall.push([cx - Math.cos(ca) * 0.6, cz - Math.sin(ca) * 0.6]);
    crystals.push(h.slots ? Array.from({ length: 5 }, (_, i) => {
      const a = ca + (i - 2) * 0.3, r = R * 0.62 + (i % 2) * 0.6;
      return [cx + Math.cos(a) * r, cz + Math.sin(a) * r];
    }) : []);
    // Six building slots in a ring, kept off the roads and the crystals.
    const cand = [];
    for (let a = 0; a < 2 * Math.PI; a += Math.PI / 18) cand.push({ a, d: Math.min(away(a), angDist(a, ca) * 0.8) });
    cand.sort((p, q) => q.d - p.d);
    const pick = [];
    for (const c of cand) if (pick.length < ECON.buildSlots && pick.every((p) => angDist(p, c.a) > 0.75)) pick.push(c.a);
    while (pick.length < ECON.buildSlots) pick.push(pick.length * 1.05);
    pick.sort((p, q) => angDist(p, ca + Math.PI) - angDist(q, ca + Math.PI));
    slots.push(pick.map((a) => [hall[h.id][0] + Math.cos(a) * 3.5, hall[h.id][1] + Math.sin(a) * 3.5]));
    // Stores: a little yard beside the hall.
    const sa = ca + Math.PI * 0.62, sx = hall[h.id][0] + Math.cos(sa) * 2.1, sz = hall[h.id][1] + Math.sin(sa) * 2.1;
    stores.push(Array.from({ length: 12 }, (_, i) => [sx + ((i % 4) - 1.5) * 0.55 * Math.cos(sa + 1.57) + Math.floor(i / 4) * 0.5 * Math.cos(sa), sz + ((i % 4) - 1.5) * 0.55 * Math.sin(sa + 1.57) + Math.floor(i / 4) * 0.5 * Math.sin(sa)]));
    spots.push(ca);
  }

  // --- obstacles: pads, flux crystals, stalks, boulders ----------------------------------------------------------
  /** @type {{x: number, z: number, r: number, kind: string, tile: number, s?: number, rot?: number}[]} */
  const obst = [];
  const nearRoad = (x, z, pad) => roads.some(([a, b]) => segDist([x, z], centre[a], centre[b]) < ROAD + pad);
  const clearOf = (x, z, r) => obst.every((o) => Math.hypot(o.x - x, o.z - z) > o.r + r + 0.3);
  for (const h of M.hexes) {
    if (!h.slots) continue;
    obst.push({ x: hall[h.id][0], z: hall[h.id][1], r: HALL_R, kind: 'pad', tile: h.id });
    for (const [x, z] of slots[h.id]) obst.push({ x, z, r: SLOT_R, kind: 'pad', tile: h.id });
    for (const [x, z] of crystals[h.id]) obst.push({ x, z, r: CRYSTAL_R, kind: 'crystal', tile: h.id });
  }
  const decor = [];
  for (const h of M.hexes) {
    const [cx, cz] = centre[h.id];
    const want = h.kind === 'forest' ? 16 : h.kind === 'plain' ? 5 : 3;
    for (let k = 0, tries = 0; k < want && tries < 400; tries++) {
      const a = rand() * Math.PI * 2, d = Math.sqrt(rand()) * R * 0.82, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      if (regionAt(x, z) !== h.id) continue;
      const tree = h.kind === 'forest' ? rand() < 0.85 : rand() < 0.3;
      const r = tree ? 0.55 + rand() * 0.25 : 0.5 + rand() * 0.45;
      if (nearRoad(x, z, r + 0.5) || !clearOf(x, z, r + (h.slots ? 0.6 : 0.2))) continue;
      const o = { x, z, r, kind: tree ? 'stalk' : 'rock', tile: h.id, s: tree ? 0.9 + rand() * 0.5 : r * 1.6, rot: rand() * 6.28 };
      obst.push(o); decor.push(o); k++;
    }
    // Small scenery that does not block: sprouts and debris.
    for (let k = 0; k < 10; k++) {
      const a = rand() * Math.PI * 2, d = Math.sqrt(rand()) * R * 0.85, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      if (regionAt(x, z) !== h.id || nearRoad(x, z, 0.2) || !clearOf(x, z, 0.1)) continue;
      decor.push({ x, z, r: 0, kind: rand() < 0.6 ? 'sprout' : 'pebble', tile: h.id, s: 0.6 + rand() * 0.5, rot: rand() * 6.28 });
    }
  }
  // Ghost-ring scenery: rock spikes on the cliff tops just off the map.
  for (const g of ghosts) if (g.ring === 0) for (let k = 0; k < 4; k++) {
    const x = g.c[0] + jit(R * 0.6), z = g.c[1] + jit(R * 0.6);
    if (regionAt(x, z) >= 0) continue;
    decor.push({ x, z, r: 0, kind: 'spike', tile: -1, s: 0.9 + rand() * 0.6, rot: rand() * 6.28 });
  }

  // Beacons light the roads.
  for (const [a, b] of roads) for (const [k, side] of [[0.36, 1], [0.64, -1]]) {
    const [ax, az] = centre[a], [bx, bz] = centre[b], L = Math.hypot(bx - ax, bz - az) || 1;
    const x = ax + (bx - ax) * k - (bz - az) / L * side * (ROAD + 0.25), z = az + (bz - az) * k + (bx - ax) / L * side * (ROAD + 0.25), tile = regionAt(x, z);
    if (tile >= 0 && clearOf(x, z, 0.1) && !nearRoad(x, z, 0)) decor.push({ x, z, r: 0, kind: 'beacon', tile, s: 1, rot: Math.atan2(bx - ax, bz - az) });
  }

  // --- sample points -------------------------------------------------------------------------------------------
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const c of centre) { minX = Math.min(minX, c[0]); minZ = Math.min(minZ, c[1]); maxX = Math.max(maxX, c[0]); maxZ = Math.max(maxZ, c[1]); }
  const E = R * 2.4;
  const pts = [], key = new Set();
  const add = (x, z) => { const k = `${Math.round(x * 50)},${Math.round(z * 50)}`; if (!key.has(k)) { key.add(k); pts.push([x, z]); } };
  const inObst = (x, z, pad) => obst.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + pad);
  for (let z = minZ - E; z <= maxZ + E; z += SPACING * 0.866) {
    const row = Math.round((z - minZ) / (SPACING * 0.866));
    for (let x = minX - E; x <= maxX + E; x += SPACING) {
      const px = x + (row & 1 ? SPACING / 2 : 0) + jit(SPACING * 0.22), pz = z + jit(SPACING * 0.22);
      if (inObst(px, pz, 0.25)) continue;
      add(px, pz);
    }
  }
  // Region borders: the Voronoi edges of the centres, sampled.
  const ctris = delaunay(cells);
  const edgeTris = new Map();
  for (let t = 0; t < ctris.length; t += 3) {
    const [a, b, c] = [ctris[t], ctris[t + 1], ctris[t + 2]];
    const A = cells[a], B = cells[b], C = cells[c];
    const D = 2 * (A[0] * (B[1] - C[1]) + B[0] * (C[1] - A[1]) + C[0] * (A[1] - B[1]));
    const a2 = A[0] ** 2 + A[1] ** 2, b2 = B[0] ** 2 + B[1] ** 2, c2 = C[0] ** 2 + C[1] ** 2;
    const cc = [(a2 * (B[1] - C[1]) + b2 * (C[1] - A[1]) + c2 * (A[1] - B[1])) / D, (a2 * (C[0] - B[0]) + b2 * (A[0] - C[0]) + c2 * (B[0] - A[0])) / D];
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const k = u < v ? `${u},${v}` : `${v},${u}`;
      if (!edgeTris.has(k)) edgeTris.set(k, []);
      edgeTris.get(k).push(cc);
    }
  }
  for (const [k, ccs] of edgeTris) {
    if (ccs.length !== 2) continue;
    const [u, v] = k.split(',').map(Number);
    if (u >= N && v >= N) continue;
    const [p, q] = ccs, L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.max(1, Math.round(L / (SPACING * 0.8)));
    for (let i = 0; i <= n; i++) {
      const x = p[0] + (q[0] - p[0]) * i / n, z = p[1] + (q[1] - p[1]) * i / n;
      if (x < minX - E || x > maxX + E || z < minZ - E || z > maxZ + E || inObst(x, z, 0.15)) continue;
      add(x, z);
    }
  }
  // Obstacle outlines.
  for (const o of obst) {
    const n = Math.max(6, Math.round(o.r * 2 * Math.PI / 0.7));
    for (let i = 0; i < n; i++) add(o.x + Math.cos(i / n * Math.PI * 2) * (o.r + 0.05), o.z + Math.sin(i / n * Math.PI * 2) * (o.r + 0.05));
    if (o.r > 1) add(o.x, o.z);
  }

  const tris = delaunay(pts);
  const T = tris.length / 3;
  const triTile = new Int32Array(T), triKind = [];
  const roadDist = (x, z) => Math.min(...roads.map(([a, b]) => segDist([x, z], centre[a], centre[b])));
  for (let t = 0; t < T; t++) {
    const a = pts[tris[t * 3]], b = pts[tris[t * 3 + 1]], c = pts[tris[t * 3 + 2]];
    const x = (a[0] + b[0] + c[0]) / 3, z = (a[1] + b[1] + c[1]) / 3;
    const r = regionAt(x, z);
    triTile[t] = r;
    let kind = r < 0 ? 'void' : 'ground';
    if (r >= 0) {
      const ob = obst.find((o) => Math.hypot(o.x - x, o.z - z) < o.r);
      if (ob) kind = ob.kind;
      else if (roadDist(x, z) < ROAD) kind = 'road';
    }
    triKind.push(kind);
  }
  const nav = new NavMesh(pts, tris, (t) => triKind[t] === 'ground' || triKind[t] === 'road');

  // --- heights ---------------------------------------------------------------------------------------------
  const hRand = (x, z) => Math.sin(x * 0.37 + z * 0.11) * 0.18 + Math.sin(x * 0.13 - z * 0.29) * 0.22 + Math.sin(z * 0.71 + x * 0.53) * 0.06;
  const KIND_H = { main: 0.35, res: 0.1, rich: 0.2, plain: 0, forest: 0.3 };
  const height = pts.map(([x, z]) => {
    const r = regionAt(x, z);
    if (r < 0) {
      // Off the map: a cliff down to the magma, then a far shore.
      let d = Infinity;
      for (const c of centre) d = Math.min(d, Math.hypot(c[0] - x, c[1] - z));
      return d < R * 1.25 ? -0.4 - (d - R) * 0.6 + hRand(x, z) * 0.6 : -2.6 + hRand(x, z) * 0.8;
    }
    let y = KIND_H[M.hexes[r].kind] + hRand(x, z);
    // Flatten the pads.
    for (const o of obst) if (o.kind === 'pad' && Math.hypot(o.x - x, o.z - z) < o.r + 0.8) y = KIND_H[M.hexes[o.tile].kind] + hRand(o.x, o.z) * 0.5;
    return y;
  });
  // Smooth across region borders a little (two passes over triangle neighbours).
  for (let pass = 0; pass < 2; pass++) {
    const sum = new Float64Array(pts.length), cnt = new Float64Array(pts.length);
    for (let t = 0; t < T; t++) for (let k = 0; k < 3; k++) {
      const i = tris[t * 3 + k];
      for (let j = 0; j < 3; j++) { sum[i] += height[tris[t * 3 + j]]; cnt[i]++; }
    }
    for (let i = 0; i < pts.length; i++) if (height[i] > -0.5) height[i] = height[i] * 0.5 + (sum[i] / cnt[i]) * 0.5;
  }
  // The drawn ground splits every triangle in four; the new points (one per
  // edge) are nudged up or down a little off the roads and pads. edgeY[t * 3 + k]
  // is the height at the middle of triangle t's edge from corner k to k + 1.
  const edgeY = new Float32Array(T * 3), rough = (t) => triKind[t] === 'void' ? 0.3 : triKind[t] === 'ground' ? 0.11 : 0;
  for (let t = 0; t < T; t++) for (let k = 0; k < 3; k++) {
    const i = tris[t * 3 + k], j = tris[t * 3 + (k + 1) % 3], n = nav.nb[t * 3 + k];
    const h = Math.sin(Math.min(i, j) * 12.9898 + Math.max(i, j) * 78.233) * 43758.5453, amp = Math.min(rough(t), n >= 0 ? rough(n) : 0);
    edgeY[t * 3 + k] = (height[i] + height[j]) / 2 + (h - Math.floor(h) - 0.5) * 2 * amp;
  }
  /** Ground height at (x, z), on the split triangles. */
  const heightAt = (x, z) => {
    const t = nav.locate(x, z);
    if (t < 0) return -2.5;
    const [i, j, k] = [tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]], a = pts[i], b = pts[j], c = pts[k];
    const det = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]) || 1;
    const l1 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (z - c[1])) / det, l2 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (z - c[1])) / det;
    const l = [l1, l2, 1 - l1 - l2], y = [height[i], height[j], height[k]], m = edgeY, o = t * 3;
    // In a corner's quarter: that corner and the middles of its two edges; else the middle quarter.
    for (let c = 0; c < 3; c++) if (l[c] >= 0.5) return y[c] * (2 * l[c] - 1) + m[o + c] * 2 * l[(c + 1) % 3] + m[o + (c + 2) % 3] * 2 * l[(c + 2) % 3];
    return m[o] * (1 - 2 * l[2]) + m[o + 1] * (1 - 2 * l[0]) + m[o + 2] * (1 - 2 * l[1]);
  };

  const dir = (() => { const [a, b] = M.mains.map((m) => centre[m]), L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; })();

  /**
   * Where a side's group of a type stands on a tile (type 3: garrison):
   * assault in front, gunners behind, striders on the flank, facing the enemy
   * when the tile is contested; on its walkable ground.
   */
  const groupSpot = (tile, team, type, contested) => {
    const [cx, cz] = centre[tile], sgn = team === 0 ? -1 : 1;
    if (type === 3) return snap(hall[tile][0] + Math.cos(spots[tile] + Math.PI) * 2.6, hall[tile][1] + Math.sin(spots[tile] + Math.PI) * 2.6);
    const off = contested ? 1.6 : 0.6;
    const fwd = type === 0 ? 0 : type === 1 ? -1.4 : -0.4, lat = type === 2 ? 2.0 : type === 1 ? -0.3 : -0.7;
    const [dx, dz] = dir;
    return snap(cx + dx * sgn * (off - fwd) + (-dz) * lat * sgn, cz + dz * sgn * (off - fwd) + dx * lat * sgn);
  };
  /** The nearest walkable point (a triangle centroid when off the mesh). */
  const snap = (x, z) => { if (nav.walkable(x, z)) return [x, z]; const t = nav.nearest(x, z); return t < 0 ? [x, z] : nav.centroid[t].slice(); };
  /** The tile under a ground point, or -1. */
  const tileAt = (x, z) => regionAt(x, z);

  const w = {
    M, centre, cells, ghosts, hall, slots, stores, crystals, decor, obst, roads, pts, tris, triTile, triKind, height, edgeY,
    nav, heightAt, groupSpot, snap, tileAt, dir, bounds: [minX - R, minZ - R, maxX + R, maxZ + R],
  };
  WORLDS.set(mapIndex, w);
  return w;
}
