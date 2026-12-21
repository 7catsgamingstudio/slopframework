// Low-poly rigged models: a model is a small rig of bones with flat-shaded
// primitive parts (box, ball, bead, cone, cylinder, pyramid, frustum, ring)
// attached; each frame the parts are written as instances into a PartBatch,
// one instanced draw per primitive for the whole scene.
//
//   Model        bones, parts, pose hook, drawing
//   └ Humanoid   hips/spine/head/arms/legs + walk, attack, cast, die animations
//
// To make a character: subclass Humanoid (or Model), set proportions and
// colours in the constructor options, add parts in dress() (or build()), and
// animate bones in pose() / extraPose().
import { MeshBuilder } from './renderer3d.js';

// --- primitives ---------------------------------------------------------------------------------

/**
 * Denser versions of the solid primitives (about 3× the triangles): boxes with
 * chamfered edges, rounder balls, 12-sided cylinders with bevelled rims.
 */
function detailPrims(gl) {
  const P = {};
  /** A face of a convex solid around the origin, wound to face outwards. */
  const face = (mb, ...p) => {
    const [a, b, c] = p, u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    if (n[0] * (a[0] + b[0] + c[0]) + n[1] * (a[1] + b[1] + c[1]) + n[2] * (a[2] + b[2] + c[2]) < 0) p.reverse();
    if (p.length === 4) mb.quad(p[0], p[1], p[2], p[3], '#fff'); else mb.tri(p[0], p[1], p[2], '#fff');
  };
  {
    const mb = new MeshBuilder(), o = 0.5, i = 0.41, S = [1, -1];
    const at = (a, va, b, vb, c, vc) => { const q = [0, 0, 0]; q[a] = va; q[b] = vb; q[c] = vc; return q; };
    for (let a = 0; a < 3; a++) {
      const b = (a + 1) % 3, c = (a + 2) % 3;
      for (const s of S) {
        face(mb, at(a, s * o, b, i, c, i), at(a, s * o, b, -i, c, i), at(a, s * o, b, -i, c, -i), at(a, s * o, b, i, c, -i));
        for (const t of S) face(mb, at(a, i, b, s * o, c, t * i), at(a, -i, b, s * o, c, t * i), at(a, -i, b, s * i, c, t * o), at(a, i, b, s * i, c, t * o));
      }
    }
    for (const x of S) for (const y of S) for (const z of S) face(mb, [x * o, y * i, z * i], [x * i, y * o, z * i], [x * i, y * i, z * o]);
    P.box = mb.build(gl);
  }
  {
    // Icosahedron, each face split in 9.
    const t = (1 + Math.sqrt(5)) / 2, mb = new MeshBuilder(), F = 3;
    const v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
    const f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    for (const [a, b, c] of f) {
      const p = (i, j) => { const k = F - i - j, q = [0, 1, 2].map((d) => (v[a][d] * k + v[b][d] * i + v[c][d] * j) / F), l = Math.hypot(q[0], q[1], q[2]) * 2; return q.map((x) => x / l); };
      for (let i = 0; i < F; i++) for (let j = 0; j < F - i; j++) {
        face(mb, p(i, j), p(i + 1, j), p(i, j + 1));
        if (i + j < F - 1) face(mb, p(i + 1, j), p(i + 1, j + 1), p(i, j + 1));
      }
    }
    P.ball = mb.build(gl);
  }
  /** Rings of (radius, y) from bottom to top, capped. */
  const lathe = (sides, rings) => {
    const mb = new MeshBuilder(), n = rings.length;
    const p = ([r, y], i) => [Math.cos(i / sides * Math.PI * 2) * r, y, Math.sin(i / sides * Math.PI * 2) * r];
    for (let i = 0; i < sides; i++) {
      for (let k = 0; k < n - 1; k++) {
        if (rings[k + 1][0] > 0) face(mb, p(rings[k], i), p(rings[k + 1], i), p(rings[k + 1], i + 1), p(rings[k], i + 1));
        else face(mb, p(rings[k], i), p(rings[k + 1], i), p(rings[k], i + 1));
      }
      face(mb, p(rings[0], i), p(rings[0], i + 1), [0, rings[0][1], 0]);
      if (rings[n - 1][0] > 0) face(mb, p(rings[n - 1], i), p(rings[n - 1], i + 1), [0, rings[n - 1][1], 0]);
    }
    return mb.build(gl);
  };
  P.cyl = lathe(12, [[0.44, -0.5], [0.5, -0.43], [0.5, 0.43], [0.44, 0.5]]);
  P.cone = lathe(12, [[0.44, -0.5], [0.5, -0.44], [0, 0.5]]);
  P.frust = lathe(6, [[0.46, -0.5], [0.5, -0.44], [0.33, 0.43], [0.28, 0.5]]);
  return P;
}

/**
 * Unit-sized flat-shaded primitives, centred on the origin.
 * @param {WebGL2RenderingContext} gl
 * @param {{detail?: boolean}} [opts] detail: the denser versions (about 3× the triangles)
 */
export function buildPrims(gl, opts = {}) {
  /** @type {Record<string, any>} */
  const P = opts.detail ? detailPrims(gl) : {};
  P.box ||= new MeshBuilder().box(0, 0, 0, 1, 1, 1, '#ffffff').build(gl);
  // Low-poly ball: icosahedron, subdivided once.
  if (!P.ball) {
    const t = (1 + Math.sqrt(5)) / 2;
    let v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
    let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    const norm = (p) => { const l = Math.hypot(p[0], p[1], p[2]); return [p[0] / l * 0.5, p[1] / l * 0.5, p[2] / l * 0.5]; };
    v = v.map(norm);
    const mid = (a, b) => norm([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
    const mb = new MeshBuilder();
    for (const [a, b, c] of f) {
      const A = v[a], B = v[b], C = v[c], ab = mid(A, B), bc = mid(B, C), ca = mid(C, A);
      mb.tri(A, ab, ca, '#fff').tri(B, bc, ab, '#fff').tri(C, ca, bc, '#fff').tri(ab, bc, ca, '#fff');
    }
    P.ball = mb.build(gl);
  }
  // Bead: a plain octahedron, for small lights and studs (8 triangles).
  {
    const mb = new MeshBuilder(), h = 0.5;
    for (const x of [h, -h]) for (const y of [h, -h]) for (const z of [h, -h]) {
      if (x * y * z > 0) mb.tri([x, 0, 0], [0, y, 0], [0, 0, z], '#fff'); else mb.tri([0, y, 0], [x, 0, 0], [0, 0, z], '#fff');
    }
    P.bead = mb.build(gl);
  }
  const radial = (sides, rTop, rBot, cap = true) => {
    const mb = new MeshBuilder();
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2, a1 = ((i + 1) / sides) * Math.PI * 2;
      const p = (a, r, y) => [Math.cos(a) * r, y, Math.sin(a) * r];
      if (rTop > 0) mb.quad(p(a0, rBot, -0.5), p(a0, rTop, 0.5), p(a1, rTop, 0.5), p(a1, rBot, -0.5), '#fff');
      else mb.tri(p(a0, rBot, -0.5), [0, 0.5, 0], p(a1, rBot, -0.5), '#fff');
      if (cap) mb.tri(p(a0, rBot, -0.5), p(a1, rBot, -0.5), [0, -0.5, 0], '#fff');
      if (cap && rTop > 0) mb.tri(p(a1, rTop, 0.5), p(a0, rTop, 0.5), [0, 0.5, 0], '#fff');
    }
    return mb.build(gl);
  };
  P.cone ||= radial(7, 0, 0.5);
  P.cyl ||= radial(7, 0.5, 0.5);
  P.pyr = radial(4, 0, 0.5);
  P.frust ||= radial(6, 0.32, 0.5);
  // Flat ring (annulus) in the XZ plane, facing up: selection and range circles.
  {
    const mb = new MeshBuilder(), n = 40, ri = 0.44;
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
      const P0 = (a, r) => [Math.cos(a) * r, 0, Math.sin(a) * r];
      mb.quad(P0(a0, ri), P0(a1, ri), P0(a1, 0.5), P0(a0, 0.5), '#fff');
    }
    P.ring = mb.build(gl);
  }
  return P;
}

// --- 3x3 rotation helpers (row-major) --------------------------------------------------------------

/** R = Ry(y) · Rx(x) · Rz(z) into o (9 floats). */
function eulerMat(o, x, y, z) {
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  // Ry·Rx
  const a00 = cy, a01 = sy * sx, a02 = sy * cx;
  const a10 = 0, a11 = cx, a12 = -sx;
  const a20 = -sy, a21 = cy * sx, a22 = cy * cx;
  // · Rz
  o[0] = a00 * cz + a01 * sz; o[1] = -a00 * sz + a01 * cz; o[2] = a02;
  o[3] = a10 * cz + a11 * sz; o[4] = -a10 * sz + a11 * cz; o[5] = a12;
  o[6] = a20 * cz + a21 * sz; o[7] = -a20 * sz + a21 * cz; o[8] = a22;
  return o;
}
function mul3(o, a, b) {
  const r0 = a[0] * b[0] + a[1] * b[3] + a[2] * b[6], r1 = a[0] * b[1] + a[1] * b[4] + a[2] * b[7], r2 = a[0] * b[2] + a[1] * b[5] + a[2] * b[8];
  const r3 = a[3] * b[0] + a[4] * b[3] + a[5] * b[6], r4 = a[3] * b[1] + a[4] * b[4] + a[5] * b[7], r5 = a[3] * b[2] + a[4] * b[5] + a[5] * b[8];
  const r6 = a[6] * b[0] + a[7] * b[3] + a[8] * b[6], r7 = a[6] * b[1] + a[7] * b[4] + a[8] * b[7], r8 = a[6] * b[2] + a[7] * b[5] + a[8] * b[8];
  o[0] = r0; o[1] = r1; o[2] = r2; o[3] = r3; o[4] = r4; o[5] = r5; o[6] = r6; o[7] = r7; o[8] = r8;
  return o;
}

const hex = (c) => {
  if (Array.isArray(c)) return c;
  const n = parseInt(c.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

// --- the instance batch ---------------------------------------------------------------------------

/** Collects part instances for the frame; one instanced draw per primitive. */
export class PartBatch {
  /** @param {WebGL2RenderingContext} gl @param {{detail?: boolean}} [opts] see buildPrims() */
  constructor(gl, opts = {}) {
    this.prims = buildPrims(gl, opts);
    this.data = {};
    this.count = {};
    for (const k of Object.keys(this.prims)) { this.data[k] = new Float32Array(16 * 512); this.count[k] = 0; }
    this.glow = { data: new Float32Array(16 * 128), count: 0 };
  }
  begin() { for (const k in this.count) this.count[k] = 0; }
  /** Push one instance. rot = shader euler (x, y, z: R = Rz·Ry·Rx). */
  push(prim, x, y, z, sx, sy, sz, r, g, b, a, rx, ry, rz, emissive = 0) {
    let d = this.data[prim];
    const n = this.count[prim];
    if ((n + 1) * 16 > d.length) { const nd = new Float32Array(d.length * 2); nd.set(d); d = this.data[prim] = nd; }
    const o = n * 16;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = emissive;
    d[o + 4] = sx; d[o + 5] = sy; d[o + 6] = sz; d[o + 7] = 0;
    d[o + 8] = r; d[o + 9] = g; d[o + 10] = b; d[o + 11] = a;
    d[o + 12] = rx; d[o + 13] = ry; d[o + 14] = rz; d[o + 15] = 0;
    this.count[prim] = n + 1;
  }
  /** Send the pushed instances to the GPU (once per frame, before render()). */
  upload() {
    for (const k in this.prims) this.prims[k].setInstances(this.data[k], this.count[k]);
  }
  /** Draw the uploaded instances (may be called twice: shadow pass, then colour). @param {import('./renderer3d.js').Renderer3D} r3d */
  render(r3d, material = {}) {
    for (const k in this.prims) if (this.count[k]) r3d.drawInstanced(this.prims[k], material);
  }
  /** upload() + render(). @param {import('./renderer3d.js').Renderer3D} r3d */
  flush(r3d, material = {}) { this.upload(); this.render(r3d, material); }
}

// --- Model -----------------------------------------------------------------------------------------

const TMP = new Float32Array(9), TMP2 = new Float32Array(9);

/**
 * Base class: a rig of bones with primitive parts. Subclasses add bones and
 * parts in build() and animate bone rotations in pose().
 */
export class Model {
  /** @param {any} [opts] */
  constructor(opts = {}) {
    this.o = opts;
    /** @type {{name: string, parent: number, pos: number[], rx: number, ry: number, rz: number, ox: number, oy: number, oz: number, w: Float32Array}[]} */
    this.bones = [];
    /** @type {Record<string, number>} */
    this.B = {};
    /** @type {{bone: number, prim: string, pos: number[], size: number[], color: any, rot: Float32Array|null, emissive: number, team: boolean}[]} */
    this.parts = [];
    this.bone('root', null, [0, 0, 0]);
    this.build();
  }
  /** Add a bone at pos relative to its parent (by name). */
  bone(name, parent, pos) {
    this.B[name] = this.bones.length;
    this.bones.push({ name, parent: parent == null ? -1 : this.B[parent], pos, rx: 0, ry: 0, rz: 0, ox: 0, oy: 0, oz: 0, w: new Float32Array(12) });
    return this.B[name];
  }
  /**
   * Attach a primitive to a bone. color: '#rrggbb', [r, g, b] or 'team'.
   * @param {{rot?: number[], emissive?: number}} [extra]
   */
  part(bone, prim, pos, size, color, extra = {}) {
    this.parts.push({
      bone: this.B[bone], prim, pos, size, color: color === 'team' ? null : hex(color), team: color === 'team',
      rot: extra.rot ? eulerMat(new Float32Array(9), extra.rot[0], extra.rot[1], extra.rot[2]) : null, emissive: extra.emissive || 0,
    });
    return this;
  }
  build() {}
  /** Set bone rotations/offsets for an animation state. @param {Pose} p */
  pose(p) {}
  /** Rotate a bone (radians: x pitch, y yaw, z roll), relative to its rest pose. */
  rot(name, x = 0, y = 0, z = 0) { const b = this.bones[this.B[name]]; b.rx = x; b.ry = y; b.rz = z; }
  /** Offset a bone from its rest position. */
  shift(name, x = 0, y = 0, z = 0) { const b = this.bones[this.B[name]]; b.ox = x; b.oy = y; b.oz = z; }

  /**
   * Draw at world (x, y, z) facing yaw (0 = +z), scaled.
   * @param {PartBatch} batch @param {Pose} p
   * @param {{team?: number[], light?: number, flash?: number, alpha?: number}} [look]
   */
  draw(batch, x, y, z, yaw, scale, p, look = {}) {
    for (const b of this.bones) { b.rx = b.ry = b.rz = 0; b.ox = b.oy = b.oz = 0; }
    this.pose(p);
    const team = look.team || [1, 1, 1], light = look.light ?? 1, flash = look.flash || 0, alpha = look.alpha ?? 1;
    // Bone world transforms: w = [rot 9, pos 3].
    for (const b of this.bones) {
      const w = b.w;
      eulerMat(TMP, b.rx, b.ry, b.rz);
      const px = (b.pos[0] + b.ox) * scale, py = (b.pos[1] + b.oy) * scale, pz = (b.pos[2] + b.oz) * scale;
      if (b.parent < 0) {
        eulerMat(TMP2, 0, yaw, 0);
        mul3(w, TMP2, TMP);
        w[9] = x + TMP2[0] * px + TMP2[1] * py + TMP2[2] * pz;
        w[10] = y + TMP2[3] * px + TMP2[4] * py + TMP2[5] * pz;
        w[11] = z + TMP2[6] * px + TMP2[7] * py + TMP2[8] * pz;
      } else {
        const q = this.bones[b.parent].w;
        mul3(w, q, TMP);
        w[9] = q[9] + q[0] * px + q[1] * py + q[2] * pz;
        w[10] = q[10] + q[3] * px + q[4] * py + q[5] * pz;
        w[11] = q[11] + q[6] * px + q[7] * py + q[8] * pz;
      }
    }
    for (const pt of this.parts) {
      const w = this.bones[pt.bone].w;
      const px = pt.pos[0] * scale, py = pt.pos[1] * scale, pz = pt.pos[2] * scale;
      const wx = w[9] + w[0] * px + w[1] * py + w[2] * pz;
      const wy = w[10] + w[3] * px + w[4] * py + w[5] * pz;
      const wz = w[11] + w[6] * px + w[7] * py + w[8] * pz;
      const m = pt.rot ? mul3(TMP, w, pt.rot) : w;
      // Shader euler (R = Rz·Ry·Rx) from the world rotation.
      const ey = Math.asin(Math.max(-1, Math.min(1, -m[6])));
      const ex = Math.atan2(m[7], m[8]);
      const ez = Math.atan2(m[3], m[0]);
      const c = pt.team ? team : pt.color;
      batch.push(pt.prim, wx, wy, wz, pt.size[0] * scale, pt.size[1] * scale, pt.size[2] * scale,
        c[0] * light + flash, c[1] * light + flash, c[2] * light + flash, alpha, ex, ey, ez, pt.emissive);
    }
  }
}

/**
 * @typedef {{anim: string, t: number, k: number, ranged?: boolean}} Pose
 * anim: 'idle', 'walk', 'attack', 'cast', 'die' (or a subclass's own); t: seconds
 * (for cycles), k: 0..1 progress through attack / cast / death.
 */

const PI = Math.PI;
const swing = (k) => (k < 0.45 ? -2.3 * (k / 0.45) : -2.3 + 3.0 * Math.min(1, (k - 0.45) / 0.25));

// --- Humanoid --------------------------------------------------------------------------------------

/**
 * Two arms, two legs, a head. Options: height (1 ≈ hero), bulk, head, skin,
 * shirt, pants, boots ('team' allowed for any colour).
 */
export class Humanoid extends Model {
  build() {
    const o = this.o;
    const H = o.height || 1, bulk = o.bulk || 1, head = o.head || 1;
    const leg = 0.36 * H, torso = 0.36 * H, w = 0.3 * bulk;
    this.dims = { H, bulk, leg, torso, w, head: 0.24 * head };
    this.bone('hips', 'root', [0, leg, 0]);
    this.bone('spine', 'hips', [0, 0.02, 0]);
    this.bone('head', 'spine', [0, torso + 0.02, 0]);
    this.bone('armL', 'spine', [w * 0.62 + 0.04, torso - 0.04, 0]);
    this.bone('armR', 'spine', [-w * 0.62 - 0.04, torso - 0.04, 0]);
    this.bone('handL', 'armL', [0, -0.3 * H, 0]);
    this.bone('handR', 'armR', [0, -0.3 * H, 0]);
    this.bone('legL', 'hips', [w * 0.26, 0, 0]);
    this.bone('legR', 'hips', [-w * 0.26, 0, 0]);
    const skin = o.skin || '#f1c27d', shirt = o.shirt || 'team', pants = o.pants || '#5b4636', boots = o.boots || '#3b2a20';
    // Torso, belt, head, limbs.
    this.part('spine', 'box', [0, torso / 2, 0], [w, torso, w * 0.62], shirt);
    this.part('spine', 'box', [0, 0.03, 0], [w * 1.04, 0.07, w * 0.66], o.belt || '#4a3222');
    const hs = this.dims.head;
    this.part('head', 'ball', [0, hs / 2 + 0.02, 0], [hs, hs * 1.05, hs], skin);
    if (o.eyes !== false) {
      // Big cartoon eyes sitting on the face.
      for (const sx of [1, -1]) {
        this.part('head', 'ball', [sx * hs * 0.2, hs * 0.6, hs * 0.43], [hs * 0.26, hs * 0.3, hs * 0.12], o.eyeGlow ? o.eyeColor : '#ffffff', { emissive: o.eyeGlow || 0 });
        if (!o.eyeGlow) this.part('head', 'ball', [sx * hs * 0.2, hs * 0.58, hs * 0.49], [hs * 0.14, hs * 0.18, hs * 0.06], o.eyeColor || '#1b1b1b');
      }
    }
    const arm = 0.3 * H, aw = 0.09 * bulk;
    for (const s of ['L', 'R']) {
      this.part('arm' + s, 'box', [0, -arm / 2, 0], [aw, arm, aw], o.sleeves || shirt);
      this.part('hand' + s, 'ball', [0, -0.02, 0], [aw * 1.15, aw * 1.15, aw * 1.15], o.gloves || skin);
      this.part('leg' + s, 'box', [0, -leg / 2 + 0.03, 0], [aw * 1.15, leg - 0.04, aw * 1.2], pants);
      this.part('leg' + s, 'box', [0, -leg + 0.04, 0.03], [aw * 1.3, 0.08, aw * 1.8], boots);
    }
    this.dress();
  }
  /** Clothes, hats and weapons. Override in subclasses. */
  dress() {}
  pose(p) {
    const t = p.t, d = this.dims;
    const ranged = this.o.ranged;
    // Breathing / idle sway.
    const breathe = Math.sin(t * 2.2) * 0.03;
    this.rot('armL', breathe, 0, 0.08);
    this.rot('armR', -breathe, 0, -0.08);
    if (p.anim === 'walk') {
      const c = Math.sin(t * 10), bob = Math.abs(Math.cos(t * 10)) * 0.04;
      this.rot('legL', c * 0.7); this.rot('legR', -c * 0.7);
      this.rot('armL', -c * 0.55, 0, 0.08); this.rot('armR', c * 0.55, 0, -0.08);
      this.shift('hips', 0, bob, 0);
      this.rot('spine', 0.08);
    }
    if (p.anim === 'attack') {
      const k = p.k;
      if (ranged) {
        // Draw and release: left arm forward, right arm pulls back.
        const pull = k < 0.6 ? k / 0.6 : 1 - (k - 0.6) / 0.4;
        this.rot('armL', -PI / 2, 0, 0.0);
        this.rot('armR', -PI / 2 + 0.1, 0, -0.1 - pull * 0.3);
        this.shift('armR', 0, 0, -pull * 0.12);
        this.rot('spine', 0, 0.25 * pull);
      } else {
        this.rot('armR', swing(k), 0, -0.15);
        this.rot('spine', 0.1 * Math.sin(k * PI), -0.4 * Math.sin(k * PI));
        this.rot('armL', -0.4, 0, 0.2);
      }
    }
    if (p.anim === 'cast') {
      const k = Math.sin(Math.min(1, p.k) * PI);
      this.rot('armL', -PI * 0.75 * k - 0.2, 0, 0.3 * k);
      this.rot('armR', -PI * 0.75 * k - 0.2, 0, -0.3 * k);
      this.rot('head', -0.2 * k);
    }
    if (p.anim === 'die') {
      const k = Math.min(1, p.k * 1.6);
      this.rot('root', -PI / 2 * k);
      this.shift('root', 0, 0.1 * k, 0);
      this.rot('armL', -PI * 0.9 * k, 0, 0.4); this.rot('armR', -PI * 0.9 * k, 0, -0.4);
    }
    this.extraPose(p, d);
  }
  /** Extra animation for subclasses (wings, tails, ...). */
  extraPose(p, d) {}
}

