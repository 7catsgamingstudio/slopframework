// Muster renderer: the polygonal world in low-poly 3D (Renderer3D with
// shadows). The ground is the world's Delaunay mesh, flat-shaded and coloured
// by tile kind, with region borders darkened and light baked in from flux,
// beacons and the magma round the map; its vertex colours are redrawn for the
// viewer's fog of war (dim where out of sight, dark where never seen, lit in a
// side's colour round its base). Figures, buildings, flux and scenery are rig
// models drawn as instanced parts; effects are glowing parts on top.
// Counts and labels are projected to the screen and drawn in 2D after.
import { Mesh, MeshBuilder, Camera, PartBatch, RenderTarget } from '../lib/slop/index.js';
import { TEAM_COLORS, TYPE_PLURAL, ECON } from './defs.js';
import { P_RESOLVE, P_PLAN, targetOf } from './sim.js';
import { R } from './world.js';
import { RACE_MODELS, SCENERY } from './models.js';
import { CAP } from './display.js';

/** Text positioned by its baseline (Batch2D's default is the top edge). */
export const txt = (b, str, x, y, o = {}) => b.text(str, x, y, { baseline: 'alphabetic', ...o });
const rgb = (c) => { const n = parseInt(c.slice(1, 7), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
export const TEAM_RGB = TEAM_COLORS.map(rgb);
/** What the far ground fades into, and the clear colour. */
export const DARK = [0.02, 0.022, 0.034];
const TEAM_TEXT = ['#bfe0ff', '#ffc9c4'];
const MAGMA_Y = -1.45;   // the magma's level round the map
const UNIT_SCALE = 0.95, WORKER_SCALE = 0.8;

// --- camera ------------------------------------------------------------------------------------------------

/** A perspective camera over the map, framed on what you can see; pan and zoom. */
export class View {
  constructor() {
    this.cam = new Camera();
    this.cam.fov = 40 * Math.PI / 180; this.cam.near = 0.5; this.cam.far = 400;
    this.x = 0; this.z = 0; this.dist = 60;
    this.pitch = 54 * Math.PI / 180;
    this.yaw = 0;          // the camera looks along +fwd (rotated so your base is at the bottom)
    this.w = 1; this.h = 1;
    this.lift = 0;         // screen px the field's centre sits above the canvas centre
    /** @type {number[][]} */
    this.area = [[-50, -50], [50, 50]];   // ground points the camera may stand over
    this.minDist = 13; this.maxDist = 140;
    /** @type {(x: number, z: number) => number} */
    this.heightAt = () => 0;
    /** @type {{x: number, z: number, dist: number}|null} */
    this.goal = null;      // {x, z, dist}: ease towards it
  }
  get fwd() { return [Math.sin(this.yaw), Math.cos(this.yaw)]; }
  update(w, h, dt = 0) {
    this.w = w; this.h = h;
    if (this.goal) {
      const k = Math.min(1, dt * 3);
      this.x += (this.goal.x - this.x) * k; this.z += (this.goal.z - this.z) * k; this.dist += (this.goal.dist - this.dist) * k;
      if (Math.abs(this.goal.dist - this.dist) < 0.05 && Math.hypot(this.goal.x - this.x, this.goal.z - this.z) < 0.05) this.goal = null;
    }
    const [fx, fz] = this.fwd, c = Math.cos(this.pitch), s = Math.sin(this.pitch);
    // Look at a point a little nearer than (x, z), so (x, z) sits at the field's centre.
    const mpp = 2 * this.dist * Math.tan(this.cam.fov / 2) / h, off = this.lift * mpp / s;
    const tx = this.x - fx * off, tz = this.z - fz * off;
    this.cam.target = /** @type {any} */ ([tx, 0, tz]);
    this.cam.position = /** @type {any} */ ([tx - fx * c * this.dist, s * this.dist, tz - fz * c * this.dist]);
    this.cam.update(w / h);
  }
  /** Frame a box of the ground [x0, z0, x1, z1] in a field fw×fh px. */
  frame(box, fw, fh, now = false) {
    const [x0, z0, x1, z1] = box, [fx, fz] = this.fwd;
    // The box's extent across and along the view.
    const pts = [[x0, z0], [x1, z0], [x0, z1], [x1, z1]];
    const across = pts.map(([x, z]) => x * fz - z * fx), along = pts.map(([x, z]) => x * fx + z * fz);
    const wa = Math.max(...across) - Math.min(...across), wl = Math.max(...along) - Math.min(...along);
    const t = Math.tan(this.cam.fov / 2), aspect = this.w / this.h;
    const dA = (wa / 2) / (t * aspect * (fw / this.w));
    const dL = (wl / 2) * Math.sin(this.pitch) / (t * (fh / this.h));
    const dist = Math.max(this.minDist, Math.min(this.maxDist, Math.max(dA, dL) * 1.04));
    const g = { x: (x0 + x1) / 2, z: (z0 + z1) / 2, dist };
    if (now) { this.x = g.x; this.z = g.z; this.dist = g.dist; this.goal = null; } else this.goal = g;
  }
  /** Screen pixel → ground point [x, z] or null. */
  ground(px, py) {
    const r = this.cam.ray((px / this.w) * 2 - 1, 1 - (py / this.h) * 2);
    if (r.dir[1] > -1e-4) return null;
    let t = -r.origin[1] / r.dir[1];
    for (let i = 0; i < 4; i++) { const x = r.origin[0] + r.dir[0] * t, z = r.origin[2] + r.dir[2] * t; t = (this.heightAt(x, z) - r.origin[1]) / r.dir[1]; }
    return [r.origin[0] + r.dir[0] * t, r.origin[2] + r.dir[2] * t];
  }
  /** World point → screen px [x, y, depth]. */
  screen(x, y, z) {
    const p = this.cam.project(x, y, z);
    return [(p[0] + 1) / 2 * this.w, (1 - p[1]) / 2 * this.h, p[2]];
  }
  /** The ground's unit vectors along the screen: [right x, right z, up x, up z]. */
  get axes() { const [fx, fz] = this.fwd; return [-fz, fx, fx, fz]; }
  /** Move the camera over the ground by screen px: right and up as you see them. */
  pan(right, up) {
    const [rx, rz, ux, uz] = this.axes, k = 2 * this.dist * Math.tan(this.cam.fov / 2) / this.h, u = up / Math.sin(this.pitch);
    this.goal = null;
    this.x += (rx * right + ux * u) * k; this.z += (rz * right + uz * u) * k;
    this.clamp();
  }
  /** The point at height y under a pixel (null looking along or above it). */
  at(px, py, y) {
    const r = this.cam.ray((px / this.w) * 2 - 1, 1 - (py / this.h) * 2);
    if (r.dir[1] > -0.05) return null;
    const t = (y - r.origin[1]) / r.dir[1];
    return [r.origin[0] + r.dir[0] * t, y, r.origin[2] + r.dir[2] * t];
  }
  /** Take hold of the ground under a pixel; drag() then keeps that point under the pointer. */
  grab(px, py) { const g = this.ground(px, py); return g && this.at(px, py, Math.max(MAGMA_Y, this.heightAt(g[0], g[1]))); }
  drag(held, px, py) {
    const q = this.at(px, py, held[1]);
    if (!q) return;
    this.goal = null;
    this.x += held[0] - q[0]; this.z += held[2] - q[2];
    this.clamp();
  }
  zoomBy(f) { this.goal = null; this.dist = Math.max(this.minDist, Math.min(this.maxDist, this.dist * f)); }
  /**
   * Keep the camera over the map. The limits lie along the screen's axes, not
   * the world's: the view is turned, so a world-axis limit would push a
   * sideways pan off at an angle once it was reached.
   */
  clamp() {
    const [rx, rz, ux, uz] = this.axes, over = (ax, az) => {
      let lo = Infinity, hi = -Infinity;
      for (const [x, z] of this.area) { const d = x * ax + z * az; lo = Math.min(lo, d); hi = Math.max(hi, d); }
      return Math.max(lo - R, Math.min(hi + R, this.x * ax + this.z * az));
    };
    const a = over(rx, rz), b = over(ux, uz);
    this.x = rx * a + ux * b; this.z = rz * a + uz * b;
  }
}

/** Client-side effects that are not part of the round's show: floating text, rings (app time). */
export class Fx {
  constructor() { this.items = []; }
  add(o, now) { this.items.push({ t0: now, dur: 0.4, ...o }); }
  prune(now) { this.items = this.items.filter((f) => now - f.t0 < f.dur); }
}

// --- the ground ------------------------------------------------------------------------------------------

const KIND_RGB = { main: '#49443f', res: '#443d3b', rich: '#47384f', plain: '#4c3b31', forest: '#2d3d3b' };
const ROAD_RGB = rgb('#4c4b4e'), PAD_RGB = rgb('#343a42'), CLIFF_RGB = rgb('#3a3236'), BED_RGB = rgb('#241a1c');
const FLUX_RGB = [0.1, 0.85, 0.7], LAMP_RGB = [1, 0.62, 0.25], EMBER_RGB = [1, 0.3, 0.08];
const noise = (i) => { const s = Math.sin(i * 12.9898) * 43758.5453; return s - Math.floor(s); };

/**
 * The drawn ground: each world triangle split in four at its edge middles
 * (world.js edgeY), flat-shaded. base: colours by tile kind; glow: light
 * baked from what shines on it (flux, beacons, the magma below the cliffs).
 */
function terrainMesh(gl, w) {
  const { pts, tris, triTile, triKind, height, edgeY, nav } = w, T0 = tris.length / 3;
  // What lies wholly under the magma is never seen: leave it out.
  const seen = [];
  for (let t = 0; t < T0; t++) if ([0, 1, 2].some((k) => height[tris[t * 3 + k]] > MAGMA_Y - 0.1)) seen.push(t);
  const T = seen.length * 4, tileOf = new Int32Array(T);
  const positions = new Float32Array(T * 9), normals = new Float32Array(T * 9), colors = new Float32Array(T * 12), base = new Float32Array(T * 3), glow = new Float32Array(T * 3), mid = new Float32Array(T * 2);
  const lights = [];
  w.crystals.forEach((list, h) => { if (list.length) { const n = list.length; lights.push([list.reduce((a, c) => a + c[0], 0) / n, list.reduce((a, c) => a + c[1], 0) / n, 3.6, 0.5, FLUX_RGB]); } void h; });
  for (const d of w.decor) if (d.kind === 'beacon') lights.push([d.x, d.z, 2.5, 0.5, LAMP_RGB]);
  let n = 0;
  const put = (v, col) => {
    // CCW in (x, z) seen from above is CW in a right-handed y-up view: swap to face up.
    const [a, c, b] = v;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    [a, b, c].forEach((p, k) => { positions.set(p, n * 9 + k * 3); normals.set([nx, ny, nz], n * 9 + k * 3); });
    const x = (a[0] + b[0] + c[0]) / 3, y = (a[1] + b[1] + c[1]) / 3, z = (a[2] + b[2] + c[2]) / 3, j = 0.84 + noise(n) * 0.32;
    base.set([col[0] * j, col[1] * j, col[2] * j], n * 3);
    mid.set([x, z], n * 2);
    for (const [lx, lz, r, k, c2] of lights) {
      const d = Math.hypot(lx - x, lz - z) / r;
      if (d < 1) { const f = (1 - d) * (1 - d) * k; for (let q = 0; q < 3; q++) glow[n * 3 + q] += c2[q] * f; }
    }
    if (y < -0.35) { const f = Math.min(1, (-0.35 - y) / 1.1); for (let q = 0; q < 3; q++) glow[n * 3 + q] += EMBER_RGB[q] * f * f * 0.9; }
    n++;
  };
  for (const t of seen) {
    const i = [0, 1, 2].map((k) => tris[t * 3 + k]);
    const v = i.map((q) => [pts[q][0], height[q], pts[q][1]]);
    const m = [0, 1, 2].map((k) => [(v[k][0] + v[(k + 1) % 3][0]) / 2, edgeY[t * 3 + k], (v[k][2] + v[(k + 1) % 3][2]) / 2]);
    const kind = triKind[t], tile = triTile[t];
    tileOf.fill(tile, n, n + 4);
    let col;
    if (kind === 'void') col = (height[i[0]] + height[i[1]] + height[i[2]]) / 3 > -1.3 ? CLIFF_RGB : BED_RGB;
    else if (kind === 'road') col = ROAD_RGB;
    else if (kind === 'pad') col = PAD_RGB;
    else col = rgb(KIND_RGB[w.M.hexes[tile].kind]);
    // Darken the pieces that touch a region border.
    const edge = [0, 1, 2].map((k) => { const q = nav.nb[t * 3 + k]; return tile >= 0 && q >= 0 && triTile[q] !== tile; });
    const shade = (dark) => (dark ? col.map((c) => c * 0.55) : col);
    for (let k = 0; k < 3; k++) put([v[k], m[k], m[(k + 2) % 3]], shade(edge[k] || edge[(k + 2) % 3]));
    put([m[0], m[1], m[2]], col);
  }
  for (let q = 0; q < T; q++) for (let k = 0; k < 3; k++) colors.set([base[q * 3], base[q * 3 + 1], base[q * 3 + 2], 1], q * 12 + k * 4);
  const mesh = new Mesh(gl, { positions, normals, colors, dynamic: true });
  return Object.assign(mesh, { tileOf, base, glow, mid, colors, T, fogKey: '' });
}

/** The magma sea: plates of black crust adrift on a glow that dies away from the map. */
function magmaMesh(gl, w) {
  const [x0, z0, x1, z1] = w.bounds, E = 60, C = 3.2, REACH = 24, mb = new MeshBuilder();
  const nx = Math.ceil((x1 - x0 + 2 * REACH) / C), nz = Math.ceil((z1 - z0 + 2 * REACH) / C);
  const at = (i, k) => [x0 - REACH + (i + (noise(i * 7.3 + k * 131.7) - 0.5) * 0.8) * C, z0 - REACH + (k + (noise(i * 57.1 + k * 3.9) - 0.5) * 0.8) * C];
  mb.quad([x0 - E, MAGMA_Y - 0.1, z0 - E], [x0 - E, MAGMA_Y - 0.1, z1 + E], [x1 + E, MAGMA_Y - 0.1, z1 + E], [x1 + E, MAGMA_Y - 0.1, z0 - E], [0.03, 0.025, 0.03, 1]);
  for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) {
    const q = [at(i, k), at(i, k + 1), at(i + 1, k + 1), at(i + 1, k)], cx = (q[0][0] + q[2][0]) / 2, cz = (q[0][1] + q[2][1]) / 2, h = noise(i * 13.7 + k * 91.3);
    const far = Math.hypot(Math.max(x0 + 6 - cx, 0, cx - x1 + 6), Math.max(z0 + 6 - cz, 0, cz - z1 + 6)), g = Math.max(0, 1 - far / 20) * (0.35 + noise(i * 3.3 + k * 7.7) * 0.65);
    const flat = (inset, y, c) => { const v = q.map(([x, z]) => [x + (cx - x) * inset, y, z + (cz - z) * inset]); mb.quad(v[0], v[1], v[2], v[3], c); };
    flat(0, MAGMA_Y - 0.05, [0.025 + 0.6 * g, 0.02 + 0.14 * g, 0.03 + 0.015 * g, 1]);
    flat(0.035 + h * h * 0.11, MAGMA_Y + h * 0.05, [0.055 + h * 0.025, 0.045 + h * 0.02, 0.06 + h * 0.02, 1]);
  }
  return mb.build(gl);
}

// --- card portraits -------------------------------------------------------------------------------------

/** Each race's models rendered once into a texture for the card faces. */
export class Portraits {
  constructor(gl, r3d, canvasSize) {
    const C = 160, cols = 8, rows = 3;
    this.C = C; this.cols = cols;
    this.rt = new RenderTarget(gl, C * cols, C * rows, { depth: true });
    this.cells = {};
    const batch = new PartBatch(gl, { detail: true }), cam = new Camera();
    cam.fov = 30 * Math.PI / 180;
    this.rt.bind();
    // The target's own texture must not stay bound while drawing into it.
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.SCISSOR_TEST);
    const saved = { light: r3d.light, ambient: r3d.ambient, fog: r3d.fog };
    r3d.light = { dir: [-0.5, -0.7, -0.45], color: [0.95, 0.92, 0.9] };
    r3d.ambient = { sky: [0.3, 0.36, 0.48], ground: [0.2, 0.14, 0.12] };
    r3d.fog = { color: [0, 0, 0], near: 0, far: 0 };
    RACE_MODELS.forEach((rm, race) => {
      /** @type {[string, any, number, number][]} */
      const list = [
        ['u0', rm.units[0], 1.1, 0.6], ['u1', rm.units[1], 1.1, 0.6], ['u2', rm.units[2], 1.45, 0.6], ['worker', rm.worker, 0.95, 0.45],
        ['garrison', rm.garrison, 1.3, 0.62], ['hall', rm.buildings.hall, 4.6, 1.5], ['production', rm.buildings.production, 2.7, 0.8], ['barracks', rm.buildings.barracks, 2.9, 0.8],
      ];
      list.forEach(([name, model, size, cy], i) => {
        const x = i * C, y = race * C;
        gl.viewport(x, y, C, C); gl.scissor(x, y, C, C);
        const d = size / Math.tan(cam.fov / 2) * 0.62;
        cam.target = /** @type {any} */ ([0, cy, 0]); cam.position = /** @type {any} */ ([d * 0.62, cy + d * 0.42, d * 0.72]);
        r3d.begin(cam, 1);
        batch.begin();
        model.draw(batch, 0, 0, 0, 0.5, 1, { anim: 'idle', t: 0.4, k: 0 }, { team: TEAM_RGB[0] });
        batch.flush(r3d);
        r3d.end();
        this.cells[`${race}:${name}`] = { sx: x, sy: y, sw: C, sh: C };
      });
    });
    gl.disable(gl.SCISSOR_TEST);
    Object.assign(r3d, saved);
    this.rt.unbind(canvasSize[0], canvasSize[1]);
    this.tex = this.rt.texture;
  }
  /** Draw a portrait into a box (keeps its aspect). */
  draw(b, race, name, x, y, w, h, color = '#ffffff') {
    const c = this.cells[`${race}:${name}`];
    if (!c) return;
    const s = Math.min(w, h);
    b.image(this.tex, x + (w - s) / 2, y + (h - s) / 2, s, s, { ...c, flipY: true, color });
  }
}

// --- the scene -------------------------------------------------------------------------------------------

export class Scene {
  constructor(gl) {
    this.gl = gl;
    this.solid = new PartBatch(gl, { detail: true });
    this.glow = new PartBatch(gl);
    this.worlds = new Map();
    this.shadows = false;
  }
  meshes(w) {
    let m = this.worlds.get(w);
    if (!m) { m = { terrain: terrainMesh(this.gl, w), magma: magmaMesh(this.gl, w) }; this.worlds.set(w, m); }
    return m;
  }

  /** Recolour the ground for the viewer's fog and the bases. */
  fog(s, w, mesh, team) {
    const key = `${team}:${team >= 0 ? s.vis[team].join('') : ''}:${team >= 0 ? s.intel[team].map((k) => (k ? 1 : 0)).join('') : ''}:${s.hexes.map((h) => h.base).join(',')}`;
    if (mesh.fogKey === key) return;
    mesh.fogKey = key;
    const { tileOf, base, glow, mid, colors, T } = mesh, N = w.M.hexes.length;
    const mul = new Float32Array(N * 3), lit = new Float32Array(N), lamps = [];
    for (let h = 0; h < N; h++) {
      const vis = team < 0 || s.vis[team][h], known = vis || (team >= 0 && s.intel[team][h]);
      const k = vis ? 1 : known ? 0.42 : 0.2;
      mul.set([k, k * 1.03, k * 1.16], h * 3);
      lit[h] = vis ? 1 : known ? 0.4 : 0.12;
      // Each base floods its ground with its side's colour.
      const b = s.hexes[h].base;
      if (b >= 0 && (vis || (team >= 0 && s.intel[team][h] && s.intel[team][h].base))) lamps.push([w.hall[h][0], w.hall[h][1], h, TEAM_RGB[b]]);
    }
    for (let t = 0; t < T; t++) {
      const h = tileOf[t];
      let r = base[t * 3], g = base[t * 3 + 1], bl = base[t * 3 + 2], k = team < 0 ? 0.9 : 0.7;
      if (h >= 0) {
        r *= mul[h * 3]; g *= mul[h * 3 + 1]; bl *= mul[h * 3 + 2]; k = lit[h];
        for (const [x, z, tile, c] of lamps) if (tile === h) {
          const d = Math.hypot(mid[t * 2] - x, mid[t * 2 + 1] - z) / 6.5;
          if (d < 1) { const f = (1 - d) * 0.4 * k; r += c[0] * f; g += c[1] * f; bl += c[2] * f; }
        }
      } else { r *= k; g *= k; bl *= k; }
      r += glow[t * 3] * k; g += glow[t * 3 + 1] * k; bl += glow[t * 3 + 2] * k;
      for (let v = 0; v < 3; v++) { const o = t * 12 + v * 4; colors[o] = r; colors[o + 1] = g; colors[o + 2] = bl; }
    }
    mesh.updateColors(colors);
  }

  /**
   * Draw the battlefield in 3D.
   * @param {any} r3d @param {any} s sim state @param {View} view
   * @param {{team: number, disp: any, now: number, hover: number, fx?: any[]}} o
   */
  draw(r3d, s, view, o) {
    const disp = o.disp, w = disp.w, team = o.team, gl = this.gl;
    const M = this.meshes(w);
    view.heightAt = w.heightAt;
    this.fog(s, w, M.terrain, team);
    if (!this.shadows) { r3d.enableShadows({ size: 2048, darkness: 0.45, blur: 1.2 }); this.shadows = true; }
    const [fx, fz] = view.fwd;
    const lx = fx * 0.35 - fz * 0.55, lz = fz * 0.35 + fx * 0.55, ll = Math.hypot(lx, 1.2, lz);
    r3d.light.dir = [lx / ll, -1.2 / ll, lz / ll];
    // The dark closes in past what the camera frames, however far it is pulled back.
    r3d.fog = { color: DARK, near: view.dist * 1.05, far: view.dist * 2 + 10 };

    const S = this.solid, G = this.glow, now = o.now;
    S.begin(); G.begin();
    const sees = (h) => team < 0 || s.vis[team][h];
    // Scenery (dimmed under fog).
    for (const d of w.decor) {
      const lit = d.tile < 0 ? 0.8 : sees(d.tile) ? 1 : 0.55;
      const m = d.kind === 'stalk' && d.rot > 3.6 ? SCENERY.bulb : SCENERY[d.kind];
      if (m) m.draw(S, d.x, w.heightAt(d.x, d.z) - 0.05, d.z, d.rot, d.s || 1, { anim: 'idle', t: now, k: 0 }, { light: lit });
    }
    // Flux: fewer prisms as the tile runs dry.
    for (const h of s.hexes) {
      const H0 = w.M.hexes[h.id];
      if (!H0.slots) continue;
      const res = disp.econ ? disp.econ[h.id].res : h.res, left = Math.ceil(5 * res / H0.res), lit = sees(h.id) ? 1 : 0.55;
      w.crystals[h.id].forEach(([x, z], i) => { if (i < left) SCENERY.crystal.draw(S, x, w.heightAt(x, z), z, i * 1.3 + h.id, 1 + (i % 2) * 0.3, { anim: 'idle', t: now, k: 0 }, { light: lit }); });
    }
    // Buildings: the true ones for your side and where you see; what you last saw elsewhere.
    for (const h of s.hexes) {
      const vis = sees(h.id), e = disp.econ[h.id];
      for (let t = 0; t < 2; t++) {
        const rm = RACE_MODELS[s.players[t].race], B = rm.buildings;
        let d = e.p[t], base = e.base === t, light = 1;
        if (team >= 0 && t !== team && !vis) {
          const k = s.intel[team][h.id];
          if (!k) continue;
          d = k; base = k.base; light = 0.5;
        } else if (!vis) light = 0.6;
        const look = { team: TEAM_RGB[t], light };
        const face = Math.atan2(w.centre[h.id][0] - w.hall[h.id][0], w.centre[h.id][1] - w.hall[h.id][1]) + Math.PI;
        if (base) { const [x, z] = w.hall[h.id]; B.hall.draw(S, x, w.heightAt(x, z), z, face, 1, { anim: 'idle', t: now, k: 0 }, look); }
        let k = 0;
        const slotYaw = (x, z) => Math.atan2(w.hall[h.id][0] - x, w.hall[h.id][1] - z);
        for (let i = 0; i < d.prod && k < ECON.buildSlots; i++, k++) { const [x, z] = w.slots[h.id][k]; B.production.draw(S, x, w.heightAt(x, z), z, slotYaw(x, z), 1, { anim: 'idle', t: now, k: 0 }, look); }
        for (let i = 0; i < d.bar && k < ECON.buildSlots; i++, k++) { const [x, z] = w.slots[h.id][k]; B.barracks.draw(S, x, w.heightAt(x, z), z, slotYaw(x, z), 1, { anim: 'idle', t: now, k: 0 }, look); }
        if (base || d.st) for (let i = 0; i < Math.min(d.st, 12); i++) { const [x, z] = w.stores[h.id][i]; B.store.draw(S, x, w.heightAt(x, z), z, i * 0.7, 1, { anim: 'idle', t: now, k: 0 }, look); }
        // Workers.
        if (vis && (team < 0 || t === team || vis)) for (const m of disp.miners(h.id, t)) {
          const model = m.carry ? rm.carrier : rm.worker, anim = m.work ? 'work' : m.walk ? 'walk' : 'idle';
          model.draw(S, m.x, w.heightAt(m.x, m.z), m.z, m.yaw, WORKER_SCALE, { anim, t: now + m.x, k: 0 }, { team: TEAM_RGB[t] });
          if (m.carry) G.push('ball', m.x, w.heightAt(m.x, m.z) + 0.65, m.z, 0.5, 0.5, 0.5, 0.1, 0.5, 0.4, 0.35, 0, 0, 0, 0);
        }
      }
    }
    // Army figures.
    for (const [key, g] of disp.groups) {
      const [hex, t, k] = key.split(':').map(Number);
      if (team >= 0 && t !== team && (!s.vis[team][hex] || s.players[t].burrow)) continue;
      const rm = RACE_MODELS[s.players[t].race], model = k === 3 ? rm.garrison : rm.units[k];
      for (const f of g.figs) {
        if (team >= 0 && t !== team && !s.vis[team][w.tileAt(f.x, f.z)] ) continue;
        let anim = f.moving ? 'walk' : 'idle', kk = 0;
        if (f.fighting) { anim = 'attack'; kk = ((now * (k === 2 ? 1.1 : 1.4)) + f.atk) % 1; }
        if (k === 1 && f.shotAt && disp.time - f.shotAt < 0.5) { anim = 'attack'; kk = (disp.time - f.shotAt) / 0.5; }
        const sc = k === 3 ? UNIT_SCALE * 1.1 : UNIT_SCALE;
        model.draw(S, f.x, w.heightAt(f.x, f.z), f.z, f.yaw, sc, { anim, t: now + f.atk * 3, k: kk }, { team: TEAM_RGB[t], flash: f.dieAt && disp.showT > f.dieAt - 0.35 ? 0.4 : 0 });
      }
    }
    for (const f of disp.fx) {
      if (f.kind !== 'fall' || disp.showT < f.t0) continue;
      const fig = f.fig, rm = RACE_MODELS[s.players[fig.team].race], model = fig.type === 3 ? rm.garrison : rm.units[fig.type];
      if (team >= 0 && fig.team !== team && !s.vis[team][w.tileAt(f.x, f.z)]) continue;
      const p = (disp.showT - f.t0) / f.dur;
      model.draw(S, f.x, w.heightAt(f.x, f.z) - Math.max(0, p - 0.6) * 0.8, f.z, fig.yaw, UNIT_SCALE, { anim: 'die', t: now, k: Math.min(1, p * 1.5) }, { team: TEAM_RGB[fig.team], light: 1 - p * 0.4 });
    }
    for (const r of disp.runners()) if (team < 0 || r.team === team) RACE_MODELS[s.players[r.team].race].worker.draw(S, r.x, w.heightAt(r.x, r.z), r.z, r.yaw, WORKER_SCALE, { anim: 'walk', t: now * 1.4, k: 0 }, { team: TEAM_RGB[r.team] });
    if (team >= 0) for (const wt of s.watchers) if (wt.team === team) {
      const [cx, cz] = w.centre[wt.hex], x = cx - 2.5, z = cz + 2;
      RACE_MODELS[s.players[team].race].worker.draw(S, x, w.heightAt(x, z), z, now * 0.3, WORKER_SCALE, { anim: 'idle', t: now, k: 0 }, { team: TEAM_RGB[team], alpha: 1, light: 0.8 });
      G.push('ring', x, w.heightAt(x, z) + 0.05, z, 1.4, 1, 1.4, 0.7, 0.85, 1, 0.5, 0, 0, 0, 1);
    }
    // Where each army goes next round (your stance), and the hovered tile.
    for (const h of s.hexes) for (let t = 0; t < 2; t++) {
      if (team >= 0 && t !== team) continue;
      if (s.phase !== P_PLAN || !h.p[t].army.some((n) => n)) continue;
      const goal = targetOf(s, t, h.id);
      if (goal === h.id) continue;
      const nx = w.M.next[h.id][goal], [ax, az] = w.centre[h.id], [bx, bz] = w.centre[nx], c = TEAM_RGB[t];
      for (let i = 1; i <= 6; i++) {
        const k = i / 7, x = ax + (bx - ax) * k, z = az + (bz - az) * k, pulse = 0.5 + 0.5 * Math.sin(now * 5 - i);
        G.push('ball', x, w.heightAt(x, z) + 0.25, z, 0.3, 0.12, 0.3, c[0], c[1], c[2], 0.5 + pulse * 0.4, 0, 0, 0, 1);
      }
      const yaw = Math.atan2(bx - ax, bz - az), x = ax + (bx - ax) * 0.88, z = az + (bz - az) * 0.88;
      G.push('cone', x, w.heightAt(x, z) + 0.3, z, 0.6, 0.9, 0.6, c[0], c[1], c[2], 0.9, Math.PI / 2, yaw, 0, 1);
    }
    if (o.hover >= 0) { const [x, z] = w.centre[o.hover]; G.push('ring', x, w.heightAt(x, z) + 0.15, z, R * 1.7, 1, R * 1.7, 0.5, 0.85, 1, 0.12 + 0.04 * Math.sin(now * 4), 0, 0, 0, 1); }
    // Shots and bursts.
    for (const f of disp.fx) {
      const p = (disp.showT - f.t0) / f.dur;
      if (p < 0 || p > 1) continue;
      if (f.kind === 'shot') {
        // Each race's fire: bolts, lobbed spore globs, long beams.
        const race = s.players[f.team].race, c = RACE_MODELS[race].shot, lob = race === 1 ? 1.1 : 0;
        const x = f.ax + (f.bx - f.ax) * p, z = f.az + (f.bz - f.az) * p, y = w.heightAt(x, z) + 0.65 + Math.sin(p * Math.PI) * lob, yaw = Math.atan2(f.bx - f.ax, f.bz - f.az);
        if (race === 1) { G.push('ball', x, y, z, 0.22, 0.22, 0.22, c[0], c[1], c[2], 1, 0, 0, 0, 1); G.push('ball', x, y, z, 0.46, 0.46, 0.46, c[0] * 0.4, c[1] * 0.4, c[2] * 0.4, 0.5, 0, 0, 0, 0); }
        else { const L = race === 2 ? 1.6 : 0.7, T = race === 2 ? 0.05 : 0.08; G.push('box', x, y, z, T, T, L, c[0], c[1], c[2], 1, 0, yaw, 0, 1); G.push('box', x, y, z, T * 3.2, T * 3.2, L * 1.1, c[0] * 0.35, c[1] * 0.35, c[2] * 0.35, 0.5, 0, yaw, 0, 0); }
        if (p < 0.2) G.push('ball', f.ax, w.heightAt(f.ax, f.az) + 0.65, f.az, 0.4, 0.4, 0.4, c[0], c[1], c[2], 0.6, 0, 0, 0, 0);
      } else if (f.kind === 'burst') {
        const y = w.heightAt(f.x, f.z) + 0.6 + p * 1.2, sz = f.size * (0.6 + p * 1.8);
        G.push('ball', f.x, y, f.z, sz, sz, sz, 1, 0.6 + 0.3 * (1 - p), 0.25, 1 - p, 0, 0, 0, 1);
      }
    }
    for (const f of o.fx || []) {
      if (f.kind !== 'ring' || now < f.t0) continue;
      const p = (now - f.t0) / f.dur, [x, z] = [f.x, f.z], sz = f.r * (0.4 + 0.6 * p);
      G.push('ring', x, w.heightAt(x, z) + 0.2, z, sz, 1, sz, 0.55, 0.14, 0.06, (1 - p) * 0.4, 0, 0, 0, 1);
    }
    S.upload(); G.upload();

    // Shadows over what the camera shows, then the colour pass.
    const aspect = view.w / view.h;
    const rad = view.dist * Math.tan(view.cam.fov / 2) * Math.max(1, aspect) * 1.5 + 6;
    r3d.beginShadows([view.x, 0, view.z], rad);
    S.render(r3d);
    r3d.endShadows();
    r3d.begin(view.cam, aspect);
    r3d.draw(M.terrain);
    r3d.draw(M.magma, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, Math.sin(now * 0.5) * 0.04, 0, 1]), { emissive: 0.75 + 0.15 * Math.sin(now * 0.9) });
    S.render(r3d);
    G.render(r3d, { additive: true, unlit: true, cull: false });
    r3d.end();
    gl.disable(gl.BLEND);
  }

  /**
   * Per-tile badges in 2D: army by type for each side, the economy line.
   * @param {any} b Batch2D
   */
  labels(b, s, view, o) {
    const disp = o.disp, w = disp.w, team = o.team;
    for (const h of s.hexes) {
      const vis = team < 0 || s.vis[team][h.id], [cx, cz] = w.centre[h.id];
      const [sx, sy, depth] = view.screen(cx, w.heightAt(cx, cz) + 3.2, cz);
      if (depth > 1 || sx < -60 || sx > view.w + 60 || sy < -40 || sy > view.h + 40) continue;
      const sc = Math.max(0.75, Math.min(1.15, 50 / view.dist));
      const rows = [];
      for (let t = 0; t < 2; t++) {
        let a = h.p[t].army, gar = h.p[t].gar, old = '';
        if (team >= 0 && t !== team && (!vis || s.players[t].burrow)) {
          const k = s.intel[team][h.id];
          if (!k || (!k.army.some((n) => n) && !k.gar)) continue;
          a = k.army; gar = k.gar; old = vis ? '' : ` r${k.round}`;
        }
        if (!a.some((n) => n) && !gar) continue;
        rows.push({ t, a, gar, old });
      }
      rows.forEach((r, i) => {
        const parts = r.a.map((n, k) => (n ? `${'AGS'[k]}${n}` : '')).filter(Boolean);
        if (r.gar) parts.push(`T${r.gar}`);
        const label = parts.join(' ') + r.old, size = 11 * sc;
        const bw = Math.max(34, label.length * 6.6 * sc + 12), y = sy - i * 19 * sc;
        b.rect(sx - bw / 2, y - 13 * sc, bw, 17 * sc, '#070c12e0', 3 * sc);
        b.rect(sx - bw / 2, y - 13 * sc, 3 * sc, 17 * sc, alphaHex(TEAM_COLORS[r.t], r.old ? 0.5 : 1));
        txt(b, label, sx, y, { size, weight: 900, align: 'center', color: r.old ? '#9aa8b4' : TEAM_TEXT[r.t] });
      });
      const owner = h.base;
      const [ex, ey] = view.screen(cx, w.heightAt(cx, cz), cz + R * 0.72);
      if (owner >= 0 && vis && (team < 0 || owner === team)) {
        const d = h.p[owner];
        txt(b, `${d.w}/${w.M.hexes[h.id].slots} harvesters · ${h.res} flux`, ex, ey, { size: 10.5 * sc, weight: 800, align: 'center', color: '#d8f4ecdd' });
      } else if (w.M.hexes[h.id].slots && vis && owner < 0) txt(b, `${h.res} flux`, ex, ey, { size: 10.5 * sc, weight: 700, align: 'center', color: '#7fe0ccbb' });
    }
    for (const f of o.fx.items) {
      if (f.kind !== 'text' || o.now < f.t0) continue;
      const p = (o.now - f.t0) / f.dur, [x, y] = view.screen(f.x, w.heightAt(f.x, f.z) + 2.5, f.z);
      txt(b, f.text, x, y - p * 34, { size: 14, weight: 900, align: 'center', color: alphaHex(f.color, 1 - p * p) });
    }
  }
}

/** The tile under a screen point, or -1. */
export function hexAt(view, disp, px, py) {
  const g = view.ground(px, py);
  return g ? disp.w.tileAt(g[0], g[1]) : -1;
}

/** Ground boxes: the whole map, and the tiles a side can see (with a margin). */
export function mapBox(w) { const [x0, z0, x1, z1] = w.bounds; return [x0, z0, x1, z1]; }
export function seenBox(s, w, team) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let h = 0; h < s.hexes.length; h++) {
    if (team >= 0 && !s.vis[team][h]) continue;
    const [x, z] = w.centre[h];
    x0 = Math.min(x0, x - R); z0 = Math.min(z0, z - R); x1 = Math.max(x1, x + R); z1 = Math.max(z1, z + R);
  }
  return x0 < x1 ? [x0, z0, x1, z1] : mapBox(w);
}

/** What to frame: the tiles where a side has anything (and, while resolving, the fights it sees). */
export function focusBox(s, w, team, fights = []) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  const add = (h) => { const [x, z] = w.centre[h]; x0 = Math.min(x0, x - R * 0.75); z0 = Math.min(z0, z - R * 0.75); x1 = Math.max(x1, x + R * 0.75); z1 = Math.max(z1, z + R * 0.75); };
  for (const h of s.hexes) {
    const sides = team < 0 ? [0, 1] : [team];
    if (sides.some((t) => h.base === t || h.p[t].w || h.p[t].army.some((n) => n) || h.p[t].gar)) add(h.id);
  }
  for (const h of fights) if (team < 0 || s.vis[team][h]) add(h);
  return x0 < x1 ? [x0, z0, x1, z1] : seenBox(s, w, team);
}

/** Tooltip lines for a tile, from what `team` knows. */
export function hexInfo(s, w, team, hex) {
  const H0 = w.M.hexes[hex], h = s.hexes[hex], lines = [];
  const kind = { main: 'Main base', res: 'Flux field', rich: 'Rich flux field', plain: 'Badlands', forest: 'Stalk grove' }[H0.kind];
  lines.push(kind);
  if (H0.slots) lines.push(`${h.res} flux left · room for ${H0.slots} harvesters`);
  for (let t = 0; t < 2; t++) {
    const mine = team < 0 || t === team, who = team < 0 ? ['Blue', 'Red'][t] : mine ? 'You' : 'Enemy';
    const k = mine || s.vis[team][hex] ? { ...h.p[t], base: h.base === t, round: s.round, live: true } : s.intel[team][hex];
    if (!k) continue;
    const hidden = !mine && s.players[t].burrow;
    const army = hidden ? [0, 0, 0] : k.army;
    const bits = [];
    if (k.base) bits.push('base');
    if (k.w) bits.push(`${k.w} harvesters`);
    if (k.prod) bits.push(`${k.prod} fabricators`);
    if (k.bar) bits.push(`${k.bar} foundries`);
    if (k.st) bits.push(`${k.st} silos`);
    const a = army.map((n, i) => (n ? `${n} ${TYPE_PLURAL[i]}` : '')).filter(Boolean);
    if (k.gar) a.push(`${k.gar} turrets`);
    if (!bits.length && !a.length) continue;
    lines.push(`${who}: ${[...bits, ...a].join(', ')}${k.live ? '' : ` (seen round ${k.round})`}`);
  }
  if (team >= 0) lines.push(s.vis[team][hex] ? 'In sight' : s.intel[team][hex] ? `Out of sight since round ${s.intel[team][hex].round}` : 'Never seen');
  return lines;
}

export function alphaHex(hex, a) {
  const v = Math.max(0, Math.min(255, Math.round(a * 255)));
  return hex.slice(0, 7) + v.toString(16).padStart(2, '0');
}
void P_RESOLVE; void CAP;
