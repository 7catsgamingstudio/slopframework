// Muster renderer: the polygonal world in low-poly 3D (Renderer3D with
// shadows). The ground is the world's Delaunay mesh, flat-shaded and coloured
// by tile kind, with region borders darkened; its vertex colours are redrawn
// for the viewer's fog of war (dim where out of sight, dark where never seen,
// tinted where a side has a base). Figures, buildings, crystals and scenery
// are rig models drawn as instanced parts; effects are glowing parts on top.
// Counts and labels are projected to the screen and drawn in 2D after.
import { Mesh, MeshBuilder, Camera, PartBatch, RenderTarget } from '../lib/slop/index.js';
import { TEAM_COLORS, TYPE_NAMES, ECON } from './defs.js';
import { P_RESOLVE, P_PLAN, targetOf } from './sim.js';
import { R } from './world.js';
import { RACE_MODELS, SCENERY } from './models.js';
import { CAP } from './display.js';

/** Text positioned by its baseline (Batch2D's default is the top edge). */
export const txt = (b, str, x, y, o = {}) => b.text(str, x, y, { baseline: 'alphabetic', ...o });
const rgb = (c) => { const n = parseInt(c.slice(1, 7), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
export const TEAM_RGB = TEAM_COLORS.map(rgb);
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
    this.bounds = [-50, -50, 50, 50];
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
  /** Pan by a screen drag (px). */
  pan(dx, dy) {
    const [fx, fz] = this.fwd, k = 2 * this.dist * Math.tan(this.cam.fov / 2) / this.h, sp = Math.sin(this.pitch);
    this.goal = null;
    this.x -= (fz * dx - fx * dy / sp) * k;
    this.z -= (-fx * dx - fz * dy / sp) * k;
    this.clamp();
  }
  zoomBy(f) { this.goal = null; this.dist = Math.max(this.minDist, Math.min(this.maxDist, this.dist * f)); }
  clamp() {
    const [x0, z0, x1, z1] = this.bounds;
    this.x = Math.max(x0, Math.min(x1, this.x)); this.z = Math.max(z0, Math.min(z1, this.z));
  }
}

/** Client-side effects that are not part of the round's show: floating text, rings (app time). */
export class Fx {
  constructor() { this.items = []; }
  add(o, now) { this.items.push({ t0: now, dur: 0.4, ...o }); }
  prune(now) { this.items = this.items.filter((f) => now - f.t0 < f.dur); }
}

// --- the ground ------------------------------------------------------------------------------------------

const KIND_RGB = { main: '#6b9a52', res: '#5f8a48', rich: '#7c9c46', plain: '#5a8a44', forest: '#3f6a38' };
const ROAD_RGB = rgb('#a89066'), PAD_RGB = rgb('#958a6c'), CLIFF_RGB = rgb('#7a7062'), BED_RGB = rgb('#3a5a62');
const noise = (i) => { const s = Math.sin(i * 12.9898) * 43758.5453; return s - Math.floor(s); };

function terrainMesh(gl, w) {
  const { pts, tris, triTile, triKind, height, nav } = w, T = tris.length / 3;
  const positions = new Float32Array(T * 9), normals = new Float32Array(T * 9), colors = new Float32Array(T * 12), base = new Float32Array(T * 3);
  for (let t = 0; t < T; t++) {
    const v = [0, 1, 2].map((k) => { const i = tris[t * 3 + k]; return [pts[i][0], height[i], pts[i][1]]; });
    // CCW in (x, z) seen from above is CW in a right-handed y-up view: swap to face up.
    const [a, c, b] = v;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    [a, b, c].forEach((p, k) => { positions.set(p, t * 9 + k * 3); normals.set([nx, ny, nz], t * 9 + k * 3); });
    const kind = triKind[t], tile = triTile[t], j = 0.92 + noise(t) * 0.16;
    let col;
    if (kind === 'void') { const y = (a[1] + b[1] + c[1]) / 3; col = y > -1.3 ? CLIFF_RGB : BED_RGB; }
    else if (kind === 'road') col = ROAD_RGB;
    else if (kind === 'pad') col = PAD_RGB;
    else col = rgb(KIND_RGB[w.M.hexes[tile].kind]);
    // Darken triangles on a region border.
    let edge = 1;
    if (tile >= 0) for (let k = 0; k < 3; k++) { const n = nav.nb[t * 3 + k]; if (n >= 0 && triTile[n] !== tile) edge = 0.78; }
    base.set([col[0] * j * edge, col[1] * j * edge, col[2] * j * edge], t * 3);
  }
  for (let i = 0; i < T; i++) for (let k = 0; k < 3; k++) colors.set([base[i * 3], base[i * 3 + 1], base[i * 3 + 2], 1], i * 12 + k * 4);
  const m = new Mesh(gl, { positions, normals, colors, dynamic: true });
  return Object.assign(m, { base, colors, T, fogKey: '' });
}

function waterMesh(gl, w) {
  const [x0, z0, x1, z1] = w.bounds, E = 60, y = -1.45, c = '#2f7290';
  return new MeshBuilder().quad([x0 - E, y, z0 - E], [x0 - E, y, z1 + E], [x1 + E, y, z1 + E], [x1 + E, y, z0 - E], c).build(gl);
}

// --- card portraits -------------------------------------------------------------------------------------

/** Each race's models rendered once into a texture for the card faces. */
export class Portraits {
  constructor(gl, r3d, canvasSize) {
    const C = 160, cols = 8, rows = 3;
    this.C = C; this.cols = cols;
    this.rt = new RenderTarget(gl, C * cols, C * rows, { depth: true });
    this.cells = {};
    const batch = new PartBatch(gl), cam = new Camera();
    cam.fov = 30 * Math.PI / 180;
    this.rt.bind();
    // The target's own texture must not stay bound while drawing into it.
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.SCISSOR_TEST);
    const saved = { light: r3d.light, ambient: r3d.ambient, fog: r3d.fog };
    r3d.light = { dir: [0.4, -0.7, -0.6], color: [1, 0.96, 0.86] };
    r3d.ambient = { sky: [0.62, 0.64, 0.7], ground: [0.3, 0.28, 0.24] };
    r3d.fog = { color: [0, 0, 0], near: 0, far: 0 };
    RACE_MODELS.forEach((rm, race) => {
      /** @type {[string, any, number, number][]} */
      const list = [
        ['u0', rm.units[0], 1.25, 0.75], ['u1', rm.units[1], 1.25, 0.75], ['u2', rm.units[2], 1.8, 1.0], ['worker', rm.worker, 1.1, 0.6],
        ['garrison', rm.garrison, 1.3, 0.75], ['hall', rm.buildings.hall, 6.5, 2.0], ['production', rm.buildings.production, 3.4, 1.0], ['barracks', rm.buildings.barracks, 3.4, 1.0],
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
    this.solid = new PartBatch(gl);
    this.glow = new PartBatch(gl);
    this.worlds = new Map();
    this.shadows = false;
  }
  meshes(w) {
    let m = this.worlds.get(w);
    if (!m) { m = { terrain: terrainMesh(this.gl, w), water: waterMesh(this.gl, w) }; this.worlds.set(w, m); }
    return m;
  }

  /** Recolour the ground for the viewer's fog and the bases. */
  fog(s, w, mesh, team) {
    const key = `${team}:${team >= 0 ? s.vis[team].join('') : ''}:${team >= 0 ? s.intel[team].map((k) => (k ? 1 : 0)).join('') : ''}:${s.hexes.map((h) => h.base).join(',')}`;
    if (mesh.fogKey === key) return;
    mesh.fogKey = key;
    const { base, colors, T } = mesh, N = w.M.hexes.length;
    const mul = new Float32Array(N * 3), tint = new Float32Array(N * 4);
    for (let h = 0; h < N; h++) {
      const vis = team < 0 || s.vis[team][h], known = vis || (team >= 0 && s.intel[team][h]);
      const k = vis ? 1 : known ? 0.5 : 0.3;
      mul.set([k, k * 1.02, k * 1.12], h * 3);
      const b = s.hexes[h].base;
      if (b >= 0 && (vis || (team >= 0 && s.intel[team][h] && s.intel[team][h].base))) tint.set([...TEAM_RGB[b], 0.1], h * 4);
    }
    for (let t = 0; t < T; t++) {
      const h = w.triTile[t];
      let r = base[t * 3], g = base[t * 3 + 1], bl = base[t * 3 + 2];
      if (h >= 0) {
        const a = tint[h * 4 + 3];
        if (a) { r += (tint[h * 4] - r) * a; g += (tint[h * 4 + 1] - g) * a; bl += (tint[h * 4 + 2] - bl) * a; }
        r *= mul[h * 3]; g *= mul[h * 3 + 1]; bl *= mul[h * 3 + 2];
      } else { const k = team < 0 ? 1 : 0.75; r *= k; g *= k; bl *= k; }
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
    if (!this.shadows) { r3d.enableShadows({ size: 2048, darkness: 0.5, blur: 1.5 }); this.shadows = true; }
    const [fx, fz] = view.fwd;
    const lx = fx * 0.35 - fz * 0.55, lz = fz * 0.35 + fx * 0.55, ll = Math.hypot(lx, 1.2, lz);
    r3d.light.dir = [lx / ll, -1.2 / ll, lz / ll];

    const S = this.solid, G = this.glow, now = o.now;
    S.begin(); G.begin();
    const sees = (h) => team < 0 || s.vis[team][h];
    // Scenery (dimmed under fog).
    for (const d of w.decor) {
      const lit = d.tile < 0 ? 0.8 : sees(d.tile) ? 1 : 0.55;
      const m = d.kind === 'tree' ? (d.rot > 3 ? SCENERY.tree : SCENERY.oak) : d.kind === 'cliffTree' ? SCENERY.tree : SCENERY[d.kind];
      if (m) m.draw(S, d.x, w.heightAt(d.x, d.z) - 0.05, d.z, d.rot, d.s || 1, { anim: 'idle', t: 0, k: 0 }, { light: lit });
    }
    // Crystals: fewer as the tile runs dry.
    for (const h of s.hexes) {
      const H0 = w.M.hexes[h.id];
      if (!H0.slots) continue;
      const res = disp.econ ? disp.econ[h.id].res : h.res, left = Math.ceil(5 * res / H0.res), lit = sees(h.id) ? 1 : 0.55;
      w.crystals[h.id].forEach(([x, z], i) => { if (i < left) SCENERY.crystal.draw(S, x, w.heightAt(x, z), z, i * 1.3 + h.id, 1 + (i % 2) * 0.3, { anim: 'idle', t: 0, k: 0 }, { light: lit }); });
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
        if (base) { const [x, z] = w.hall[h.id]; B.hall.draw(S, x, w.heightAt(x, z), z, face, 1, { anim: 'idle', t: 0, k: 0 }, look); }
        let k = 0;
        const slotYaw = (x, z) => Math.atan2(w.hall[h.id][0] - x, w.hall[h.id][1] - z);
        for (let i = 0; i < d.prod && k < ECON.buildSlots; i++, k++) { const [x, z] = w.slots[h.id][k]; B.production.draw(S, x, w.heightAt(x, z), z, slotYaw(x, z), 1, { anim: 'idle', t: 0, k: 0 }, look); }
        for (let i = 0; i < d.bar && k < ECON.buildSlots; i++, k++) { const [x, z] = w.slots[h.id][k]; B.barracks.draw(S, x, w.heightAt(x, z), z, slotYaw(x, z), 1, { anim: 'idle', t: 0, k: 0 }, look); }
        if (base || d.st) for (let i = 0; i < Math.min(d.st, 12); i++) { const [x, z] = w.stores[h.id][i]; B.store.draw(S, x, w.heightAt(x, z), z, i * 0.7, 1, { anim: 'idle', t: 0, k: 0 }, look); }
        // Workers.
        if (vis && (team < 0 || t === team || vis)) for (const m of disp.miners(h.id, t)) {
          const model = m.carry ? rm.carrier : rm.worker, anim = m.work ? 'work' : m.walk ? 'walk' : 'idle';
          model.draw(S, m.x, w.heightAt(m.x, m.z), m.z, m.yaw, WORKER_SCALE, { anim, t: now + m.x, k: 0 }, { team: TEAM_RGB[t] });
          if (m.carry) G.push('ball', m.x, w.heightAt(m.x, m.z) + 0.75, m.z, 0.16, 0.16, 0.16, 0.5, 0.95, 1, 1, 0, 0, 0, 0.9);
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
    if (o.hover >= 0) { const [x, z] = w.centre[o.hover]; G.push('ring', x, w.heightAt(x, z) + 0.15, z, R * 1.7, 1, R * 1.7, 1, 0.95, 0.7, 0.12 + 0.04 * Math.sin(now * 4), 0, 0, 0, 1); }
    // Shots and bursts.
    for (const f of disp.fx) {
      const p = (disp.showT - f.t0) / f.dur;
      if (p < 0 || p > 1) continue;
      if (f.kind === 'shot') {
        const x = f.ax + (f.bx - f.ax) * p, z = f.az + (f.bz - f.az) * p, y = w.heightAt(x, z) + 0.6 + Math.sin(p * Math.PI) * 1.2;
        const c = f.team === 0 ? [0.8, 0.95, 1] : [1, 0.85, 0.7];
        G.push('ball', x, y, z, 0.14, 0.14, 0.14, c[0], c[1], c[2], 1, 0, 0, 0, 1);
      } else if (f.kind === 'burst') {
        const y = w.heightAt(f.x, f.z) + 0.6 + p * 1.2, sz = f.size * (0.6 + p * 1.8);
        G.push('ball', f.x, y, f.z, sz, sz, sz, 1, 0.6 + 0.3 * (1 - p), 0.25, 1 - p, 0, 0, 0, 1);
      }
    }
    for (const f of o.fx || []) {
      if (f.kind !== 'ring' || now < f.t0) continue;
      const p = (now - f.t0) / f.dur, [x, z] = [f.x, f.z], sz = f.r * (0.4 + 0.6 * p);
      G.push('ring', x, w.heightAt(x, z) + 0.2, z, sz, 1, sz, 1, 0.7, 0.3, 1 - p, 0, 0, 0, 1);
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
    r3d.draw(M.water, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, Math.sin(now * 0.7) * 0.05, 0, 1]), { color: [1, 1, 1, 0.75], transparent: true, emissive: 0.1 });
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
        const parts = r.a.map((n, k) => (n ? `${'MRC'[k]}${n}` : '')).filter(Boolean);
        if (r.gar) parts.push(`G${r.gar}`);
        const label = parts.join(' ') + r.old, size = 11 * sc;
        const bw = Math.max(34, label.length * 6.6 * sc + 12), y = sy - i * 19 * sc;
        b.rect(sx - bw / 2, y - 13 * sc, bw, 17 * sc, r.old ? alphaHex(TEAM_COLORS[r.t], 0.45) : alphaHex(TEAM_COLORS[r.t], 0.9), 8 * sc);
        txt(b, label, sx, y, { size, weight: 900, align: 'center', color: '#ffffff' });
      });
      const owner = h.base;
      const [ex, ey] = view.screen(cx, w.heightAt(cx, cz), cz + R * 0.72);
      if (owner >= 0 && vis && (team < 0 || owner === team)) {
        const d = h.p[owner];
        txt(b, `${d.w}/${w.M.hexes[h.id].slots} workers · ${h.res} left`, ex, ey, { size: 10.5 * sc, weight: 800, align: 'center', color: '#fff6e0dd' });
      } else if (w.M.hexes[h.id].slots && vis && owner < 0) txt(b, `${h.res} resources`, ex, ey, { size: 10.5 * sc, weight: 700, align: 'center', color: '#efe6d2bb' });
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
  const kind = { main: 'Main base', res: 'Resource field', rich: 'Rich resource field', plain: 'Open ground', forest: 'Forest' }[H0.kind];
  lines.push(kind);
  if (H0.slots) lines.push(`${h.res} resources left · ${H0.slots} worker slots`);
  for (let t = 0; t < 2; t++) {
    const mine = team < 0 || t === team, who = team < 0 ? ['Blue', 'Red'][t] : mine ? 'You' : 'Enemy';
    const k = mine || s.vis[team][hex] ? { ...h.p[t], base: h.base === t, round: s.round, live: true } : s.intel[team][hex];
    if (!k) continue;
    const hidden = !mine && s.players[t].burrow;
    const army = hidden ? [0, 0, 0] : k.army;
    const bits = [];
    if (k.base) bits.push('base');
    if (k.w) bits.push(`${k.w} workers`);
    if (k.prod) bits.push(`${k.prod} production`);
    if (k.bar) bits.push(`${k.bar} barracks`);
    if (k.st) bits.push(`${k.st} stores`);
    const a = army.map((n, i) => (n ? `${n} ${TYPE_NAMES[i].toLowerCase()}` : '')).filter(Boolean);
    if (k.gar) a.push(`${k.gar} garrison`);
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
