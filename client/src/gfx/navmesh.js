// Delaunay triangulation and a triangle navigation mesh.
//
//   const tris = delaunay(points);                  // points: [[x, y], ...] -> flat index triples
//   const nav = new NavMesh(points, tris, (t, cx, cy) => isGround(cx, cy));
//   const path = nav.findPath(ax, ay, bx, by);      // [[x, y], ...] from a to b, corners pulled tight
//
// Coordinates are 2D (use x and z for a 3D ground). findPath runs A* over the
// walkable triangles (edge-midpoint distances), then the funnel algorithm
// pulls the path tight around corners. Points outside the walkable mesh snap
// to the nearest walkable triangle.

/**
 * Bowyer–Watson Delaunay triangulation (O(n²) worst case: fine for a few
 * thousand points). Returns triangles as index triples, counter-clockwise.
 * Duplicate points are skipped.
 * @param {number[][]} pts
 * @returns {number[]}
 */
export function delaunay(pts) {
  const n = pts.length;
  if (n < 3) return [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) { if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y; }
  const d = Math.max(maxX - minX, maxY - minY) * 20 + 1, mx = (minX + maxX) / 2, my = (minY + maxY) / 2;
  const P = pts.map((p) => [p[0], p[1]]);
  P.push([mx - d, my - d], [mx + d, my - d], [mx, my + d]);
  /** @type {{a: number, b: number, c: number, x: number, y: number, r2: number}[]} */
  let tris = [];
  const make = (a, b, c) => {
    const [ax, ay] = P[a], [bx, by] = P[b], [cx, cy] = P[c];
    // Counter-clockwise.
    if ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax) < 0) { const t = b; b = c; c = t; }
    const A = P[a], B = P[b], C = P[c];
    const D = 2 * (A[0] * (B[1] - C[1]) + B[0] * (C[1] - A[1]) + C[0] * (A[1] - B[1]));
    const a2 = A[0] * A[0] + A[1] * A[1], b2 = B[0] * B[0] + B[1] * B[1], c2 = C[0] * C[0] + C[1] * C[1];
    const x = (a2 * (B[1] - C[1]) + b2 * (C[1] - A[1]) + c2 * (A[1] - B[1])) / D;
    const y = (a2 * (C[0] - B[0]) + b2 * (A[0] - C[0]) + c2 * (B[0] - A[0])) / D;
    return { a, b, c, x, y, r2: (A[0] - x) ** 2 + (A[1] - y) ** 2 };
  };
  tris.push(make(n, n + 1, n + 2));
  const seen = new Set();
  for (let i = 0; i < n; i++) {
    const [px, py] = P[i], key = `${px},${py}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const bad = [], keep = [];
    for (const t of tris) ((px - t.x) ** 2 + (py - t.y) ** 2 < t.r2 * (1 + 1e-12) ? bad : keep).push(t);
    // The hole's boundary: edges of bad triangles not shared by two of them.
    const edges = new Map();
    for (const t of bad) for (const [u, v] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]]) {
      const k = u < v ? `${u},${v}` : `${v},${u}`;
      if (edges.has(k)) edges.set(k, null); else edges.set(k, [u, v]);
    }
    tris = keep;
    for (const e of edges.values()) if (e) tris.push(make(e[0], e[1], i));
  }
  const out = [];
  for (const t of tris) if (t.a < n && t.b < n && t.c < n) out.push(t.a, t.b, t.c);
  return out;
}

const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;

/** A navigation mesh over triangles; see the file comment. */
export class NavMesh {
  /**
   * @param {number[][]} points
   * @param {number[]} tris flat index triples (counter-clockwise)
   * @param {(tri: number, cx: number, cy: number) => boolean} [walkable] decides each triangle (by its centroid); default all
   */
  constructor(points, tris, walkable = () => true) {
    this.points = points;
    this.tris = tris;
    const T = tris.length / 3;
    this.count = T;
    this.centroid = [];
    this.walk = new Uint8Array(T);
    /** neighbour triangle across edge k (k = 0: a-b, 1: b-c, 2: c-a), or -1 */
    this.nb = new Int32Array(T * 3).fill(-1);
    const edge = new Map();
    for (let t = 0; t < T; t++) {
      const a = points[tris[t * 3]], b = points[tris[t * 3 + 1]], c = points[tris[t * 3 + 2]];
      const cx = (a[0] + b[0] + c[0]) / 3, cy = (a[1] + b[1] + c[1]) / 3;
      this.centroid.push([cx, cy]);
      this.walk[t] = walkable(t, cx, cy) ? 1 : 0;
      for (let k = 0; k < 3; k++) {
        const u = tris[t * 3 + k], v = tris[t * 3 + (k + 1) % 3], key = u < v ? `${u},${v}` : `${v},${u}`;
        const o = edge.get(key);
        if (o) { this.nb[t * 3 + k] = o[0]; this.nb[o[0] * 3 + o[1]] = t; } else edge.set(key, [t, k]);
      }
    }
    // A bucket grid for locate().
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of points) { if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y; }
    const G = Math.max(1, Math.ceil(Math.sqrt(T / 2)));
    this.grid = { minX, minY, G, cw: (maxX - minX) / G || 1, ch: (maxY - minY) / G || 1, cells: Array.from({ length: G * G }, () => []) };
    const g = this.grid;
    for (let t = 0; t < T; t++) {
      const ps = [0, 1, 2].map((k) => points[tris[t * 3 + k]]);
      const x0 = Math.min(...ps.map((p) => p[0])), x1 = Math.max(...ps.map((p) => p[0])), y0 = Math.min(...ps.map((p) => p[1])), y1 = Math.max(...ps.map((p) => p[1]));
      const i0 = this._cell(x0, g.minX, g.cw), i1 = this._cell(x1, g.minX, g.cw), j0 = this._cell(y0, g.minY, g.ch), j1 = this._cell(y1, g.minY, g.ch);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) g.cells[j * G + i].push(t);
    }
  }
  _cell(v, min, size) { return Math.max(0, Math.min(this.grid.G - 1, Math.floor((v - min) / size))); }
  /** The corners of triangle t. */
  corners(t) { const p = this.points, q = this.tris; return [p[q[t * 3]], p[q[t * 3 + 1]], p[q[t * 3 + 2]]]; }
  /** The triangle containing (x, y), or -1. */
  locate(x, y) {
    const g = this.grid, cell = g.cells[this._cell(y, g.minY, g.ch) * g.G + this._cell(x, g.minX, g.cw)];
    for (const t of cell) {
      const [a, b, c] = this.corners(t), p = [x, y];
      if (cross(a, b, p) >= -1e-9 && cross(b, c, p) >= -1e-9 && cross(c, a, p) >= -1e-9) return t;
    }
    return -1;
  }
  /** The walkable triangle nearest (x, y) (the one containing it, if walkable). */
  nearest(x, y) {
    const t = this.locate(x, y);
    if (t >= 0 && this.walk[t]) return t;
    let best = -1, bd = Infinity;
    for (let i = 0; i < this.count; i++) {
      if (!this.walk[i]) continue;
      const [cx, cy] = this.centroid[i], d = (cx - x) ** 2 + (cy - y) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  /** Is (x, y) on a walkable triangle? */
  walkable(x, y) { const t = this.locate(x, y); return t >= 0 && this.walk[t] === 1; }

  /**
   * A path from a to b over walkable ground: [[x, y], ...] including both
   * ends (each snapped onto the mesh when off it), or [] when there is none.
   */
  findPath(ax, ay, bx, by) {
    let s = this.nearest(ax, ay), e = this.nearest(bx, by);
    if (s < 0 || e < 0) return [];
    const A = this.walk[this.locate(ax, ay)] ? [ax, ay] : this.centroid[s];
    const B = this.locate(bx, by) === e ? [bx, by] : this.centroid[e];
    if (s === e) return [A, B];
    // A* over triangles; the cost runs between edge midpoints.
    const T = this.count, g = new Float64Array(T).fill(Infinity), from = new Int32Array(T).fill(-1), at = new Array(T);
    const closed = new Uint8Array(T);
    const heap = [];
    const push = (t, f) => { heap.push([f, t]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = i * 2 + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } }
      return top;
    };
    g[s] = 0; at[s] = A;
    push(s, Math.hypot(B[0] - A[0], B[1] - A[1]));
    while (heap.length) {
      const [, t] = pop();
      if (closed[t]) continue;
      closed[t] = 1;
      if (t === e) break;
      for (let k = 0; k < 3; k++) {
        const n = this.nb[t * 3 + k];
        if (n < 0 || !this.walk[n] || closed[n]) continue;
        const u = this.points[this.tris[t * 3 + k]], v = this.points[this.tris[t * 3 + (k + 1) % 3]];
        const m = n === e ? B : [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2], p = at[t];
        const cost = g[t] + Math.hypot(m[0] - p[0], m[1] - p[1]);
        if (cost < g[n]) { g[n] = cost; from[n] = t; at[n] = m; push(n, cost + Math.hypot(B[0] - m[0], B[1] - m[1])); }
      }
    }
    if (from[e] < 0) return [];
    const chain = [e];
    while (chain[chain.length - 1] !== s) chain.push(from[chain[chain.length - 1]]);
    chain.reverse();
    // Portals (left, right as seen walking through them), then the funnel.
    const portals = [[A, A]];
    for (let i = 0; i + 1 < chain.length; i++) {
      const t = chain[i], n = chain[i + 1];
      let k = 0;
      while (this.nb[t * 3 + k] !== n) k++;
      const u = this.points[this.tris[t * 3 + k]], v = this.points[this.tris[t * 3 + (k + 1) % 3]];
      // Triangles are counter-clockwise, so walking out through edge u→v, u is on the right.
      portals.push([v, u]);
    }
    portals.push([B, B]);
    return this.smooth(funnel(portals));
  }

  /** Is the straight segment a→b on walkable ground all the way? */
  clear(a, b) {
    let t = this.locate(a[0], a[1]);
    if (t < 0 || !this.walk[t]) return false;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    for (let guard = 0; guard < this.count; guard++) {
      const [p0, p1, p2] = this.corners(t), q = [b[0], b[1]];
      if (cross(p0, p1, q) >= -1e-9 && cross(p1, p2, q) >= -1e-9 && cross(p2, p0, q) >= -1e-9) return true;
      // Leave through the edge the segment crosses furthest along.
      let best = -1, bt = -Infinity;
      for (let k = 0; k < 3; k++) {
        const u = this.points[this.tris[t * 3 + k]], v = this.points[this.tris[t * 3 + (k + 1) % 3]];
        const ex = v[0] - u[0], ey = v[1] - u[1], den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-12) continue;
        const tt = ((u[0] - a[0]) * ey - (u[1] - a[1]) * ex) / den, ss = ((u[0] - a[0]) * dy - (u[1] - a[1]) * dx) / den;
        if (ss < -1e-9 || ss > 1 + 1e-9) continue;
        if (tt > bt) { bt = tt; best = k; }
      }
      if (best < 0 || bt > 1 + 1e-9) return true;
      const n = this.nb[t * 3 + best];
      if (n < 0 || !this.walk[n]) return false;
      t = n;
    }
    return false;
  }

  /** Drop corners that can be cut with a clear line. */
  smooth(path) {
    if (path.length <= 2) return path;
    const out = [path[0]];
    let i = 0;
    while (i < path.length - 1) {
      let j = path.length - 1;
      while (j > i + 1 && !this.clear(path[i], path[j])) j--;
      out.push(path[j]);
      i = j;
    }
    return out;
  }
}

/** Simple stupid funnel: pull a path through portals [[left, right], ...] tight. */
function funnel(portals) {
  const path = [portals[0][0]];
  let apex = portals[0][0], left = portals[0][0], right = portals[0][1], ai = 0, li = 0, ri = 0;
  for (let i = 1; i < portals.length; i++) {
    const L = portals[i][0], R = portals[i][1];
    // Tighten the right side.
    if (cross(apex, right, R) >= 0) {
      if (same(apex, right) || cross(apex, left, R) < 0) { right = R; ri = i; } else {
        path.push(left); apex = left; ai = li; left = right = apex; li = ri = ai; i = ai; continue;
      }
    }
    // Tighten the left side.
    if (cross(apex, left, L) <= 0) {
      if (same(apex, left) || cross(apex, right, L) > 0) { left = L; li = i; } else {
        path.push(right); apex = right; ai = ri; left = right = apex; li = ri = ai; i = ai; continue;
      }
    }
  }
  const end = portals[portals.length - 1][0];
  if (!same(path[path.length - 1], end)) path.push(end);
  return path;
}
