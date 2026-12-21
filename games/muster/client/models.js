// Muster's models, on the library rig (Model / Humanoid / PartBatch): per race
// three army units (assault, gunner, strider), a harvester, a turret, and four
// buildings (hub, fabricator, foundry, silo), plus the scenery. Team colour is
// the 'team' part colour. One unit is about 1 m tall at scale 1; the world is
// in metres. The look is worn industrial and dark, with small bright lights
// carrying the side's colour, so figures read on dark ground.
//
//   Meridian Combine   hard-suits, four-legged mining rigs, prefab steel
//   Mycel Bloom        walking fungus: caps, stalks, coral blades, spore light
//   The Lattice        machine minds: floating ceramic shells round a lit core
import { Model, Humanoid } from '../lib/slop/index.js';

const PI = Math.PI, TAU = PI * 2;
/** Call fn(x, z, angle, i) for n points round a circle. */
const ring = (n, r, fn, a0 = 0) => { for (let i = 0; i < n; i++) { const a = a0 + i / n * TAU; fn(Math.cos(a) * r, Math.sin(a) * r, a, i); } };
const LIT = { emissive: 0.9 }, DIM = { emissive: 0.35 };

// --- the Combine: people in hard-suits ----------------------------------------------------------------------

const STEEL = '#6f7a86', STEEL_D = '#3c444e', STEEL_L = '#97a3ae', RUBBER = '#23272d', HAZARD = '#d79a2b', LAMP = '#ffd27a';

class Suit extends Humanoid {
  dress() {
    const o = this.o, d = this.dims, w = d.w, T = d.torso, hs = d.head, plate = o.plate || STEEL;
    // Chest, collar, belt pack, and a boxy helmet with a slit visor.
    this.part('spine', 'box', [0, T * 0.66, w * 0.2], [w * 1.02, T * 0.5, w * 0.52], plate);
    this.part('spine', 'box', [0, T * 0.3, w * 0.22], [w * 0.66, T * 0.24, w * 0.34], STEEL_D);
    this.part('spine', 'cyl', [0, T * 1.0, 0], [w * 0.92, 0.07, w * 0.8], STEEL_D);
    this.part('spine', 'box', [w * 0.24, T * 0.74, w * 0.47], [0.06, 0.05, 0.03], LAMP, LIT);
    this.part('head', 'box', [0, hs * 0.58, 0], [hs * 1.12, hs * 1.02, hs * 1.18], plate);
    this.part('head', 'box', [0, hs * 0.62, hs * 0.58], [hs * 0.86, hs * 0.24, 0.05], o.visor || '#7fe0ff', LIT);
    this.part('head', 'box', [0, hs * 1.12, -hs * 0.05], [hs * 0.3, hs * 0.16, hs * 1.0], 'team');
    this.part('head', 'cyl', [0, hs * 0.2, hs * 0.56], [hs * 0.36, 0.07, hs * 0.36], RUBBER, { rot: [PI / 2, 0, 0] });
    // Life-support pack with two vents.
    this.part('spine', 'box', [0, T * 0.62, -w * 0.52], [w * 0.86, T * 0.74, w * 0.42], STEEL_D);
    for (const s of [1, -1]) {
      this.part('spine', 'cyl', [s * w * 0.24, T * 1.08, -w * 0.56], [0.075, 0.2, 0.075], STEEL_L);
      this.part('spine', 'cyl', [s * w * 0.24, T * 1.08 + 0.1, -w * 0.56], [0.055, 0.02, 0.055], '#ff8a3c', LIT);
    }
    for (const [s, k] of /** @type {[string, number][]} */ ([['L', 1], ['R', -1]])) {
      this.part('arm' + s, 'box', [k * 0.035, 0.0, 0], [0.19 * d.bulk, 0.16, 0.22 * d.bulk], 'team', { rot: [0, 0, -k * 0.25] });
      this.part('arm' + s, 'box', [k * 0.035, 0.075, 0], [0.12 * d.bulk, 0.04, 0.16 * d.bulk], STEEL_D, { rot: [0, 0, -k * 0.25] });
      this.part('arm' + s, 'box', [0, -d.H * 0.22, 0.01], [0.13 * d.bulk, 0.16, 0.14 * d.bulk], plate);
      this.part('leg' + s, 'box', [0, -d.leg * 0.66, 0.04], [0.13 * d.bulk, d.leg * 0.42, 0.11 * d.bulk], plate);
      this.part('leg' + s, 'box', [0, -d.leg * 0.4, 0.065], [0.09 * d.bulk, 0.07, 0.06], HAZARD);
    }
    const W = o.weapon;
    if (W === 'pike') {
      // A breaching lance: shaft, coils and a live arc at the tip.
      this.part('handR', 'cyl', [0, 0.12, 0.1], [0.05, 1.1, 0.05], STEEL_D, { rot: [PI / 2 - 0.25, 0, 0] });
      for (const k of [0.36, 0.44, 0.52]) this.part('handR', 'cyl', [0, 0.12 + (k - 0.1) * 0.25, k], [0.1, 0.035, 0.1], STEEL_L, { rot: [PI / 2 - 0.25, 0, 0] });
      this.part('handR', 'pyr', [0, 0.27, 0.72], [0.09, 0.26, 0.09], '#9fe8ff', { rot: [PI / 2 - 0.25, 0, 0], emissive: 1 });
    } else if (W === 'rifle') {
      // A coil rifle, held along the left arm (level when it is raised).
      this.part('handL', 'box', [-0.03, 0.02, 0.05], [0.09, 0.34, 0.1], STEEL_D);
      this.part('handL', 'box', [-0.03, -0.24, 0.06], [0.05, 0.36, 0.06], STEEL);
      this.part('handL', 'box', [-0.03, 0.06, -0.03], [0.05, 0.14, 0.08], RUBBER);
      for (const y of [-0.16, -0.25, -0.34]) this.part('handL', 'cyl', [-0.03, y, 0.06], [0.1, 0.03, 0.1], '#ff9a4a', { emissive: 0.7 });
      this.part('handL', 'box', [-0.03, -0.02, 0.12], [0.035, 0.12, 0.05], '#7fe0ff', LIT);
    } else if (W === 'cutter') {
      this.part('handR', 'box', [0, -0.02, 0.1], [0.09, 0.09, 0.26], HAZARD);
      this.part('handR', 'cyl', [0, -0.02, 0.27], [0.05, 0.12, 0.05], STEEL_D, { rot: [PI / 2, 0, 0] });
      this.part('handR', 'cone', [0, -0.02, 0.38], [0.05, 0.13, 0.05], '#9fe8ff', { rot: [PI / 2, 0, 0], emissive: 1 });
    }
    if (o.shield) {
      this.part('armL', 'box', [0.1, -0.2, 0.1], [0.05, 0.56, 0.4], STEEL_D);
      this.part('armL', 'box', [0.13, -0.2, 0.1], [0.03, 0.42, 0.3], 'team');
      this.part('armL', 'box', [0.14, -0.06, 0.1], [0.03, 0.05, 0.26], HAZARD);
    }
    if (o.carry) {
      this.part('spine', 'box', [0, T * 1.0, -w * 0.95], [0.34, 0.3, 0.2], STEEL);
      this.part('spine', 'cyl', [0, T * 1.0, -w * 0.95], [0.2, 0.34, 0.2], '#4fe8c8', LIT);
    }
  }
  extraPose(p) {
    if (p.anim === 'work') { this.rot('armR', -1.1 + Math.sin(p.t * 9) * 0.08, 0, -0.1); this.rot('armL', -0.7, 0, 0.1); this.rot('spine', 0.22); }
  }
}
const suit = (o) => new Suit({ height: 1, bulk: 1.18, eyes: false, skin: STEEL_D, shirt: STEEL_D, sleeves: RUBBER, gloves: RUBBER, pants: RUBBER, boots: STEEL_D, belt: STEEL_D, ...o });

// --- striders: four jointed legs under whatever each race puts on top --------------------------------------------

/** o: {len, wide, hip, make(m)}. Bones: body, head, u0-3 (upper legs), k0-3 (lower legs). */
class Strider extends Model {
  build() {
    const o = this.o, hip = o.hip || 0.72, L = o.len || 0.36, W = o.wide || 0.24;
    this.bone('body', 'root', [0, hip, 0]);
    this.bone('head', 'body', [0, 0.16, 0.18]);
    [[W, L], [-W, L], [W, -L], [-W, -L]].forEach(([x, z], i) => { this.bone('u' + i, 'body', [x, 0, z]); this.bone('k' + i, 'u' + i, [Math.sign(x) * 0.2, 0.02, Math.sign(z) * 0.1]); });
    o.make(this);
  }
  pose(p) {
    const t = p.t, walk = p.anim === 'walk';
    for (let i = 0; i < 4; i++) {
      const c = walk ? Math.sin(t * 9 + (i === 0 || i === 3 ? 0 : PI)) : 0;
      this.rot('u' + i, c * 0.42); this.rot('k' + i, -Math.max(0, -c) * 0.35);
    }
    this.shift('body', 0, walk ? Math.abs(Math.cos(t * 9)) * 0.05 : Math.sin(t * 1.7) * 0.015, 0);
    this.rot('head', 0, walk ? 0 : Math.sin(t * 0.7) * 0.25);
    if (p.anim === 'attack') { const k = Math.sin(p.k * PI); this.rot('body', -0.2 * k); this.shift('body', 0, 0.04 * k, 0.16 * k); this.rot('u0', -0.8 * k); this.rot('u1', -0.8 * k); this.rot('head', 0.3 * k); }
    if (p.anim === 'die') { const k = Math.min(1, p.k * 1.5); this.rot('root', 0.1 * k, 0, 0.35 * k); this.shift('body', 0, -0.45 * k, 0); for (let i = 0; i < 4; i++) this.rot('u' + i, 0, 0, (i % 2 ? -1 : 1) * 0.8 * k); }
  }
}
const RIG = new Strider({
  make(m) {
    m.part('body', 'box', [0, 0.04, 0], [0.42, 0.22, 0.86], STEEL_D);
    m.part('body', 'box', [0, 0.17, -0.18], [0.36, 0.16, 0.42], STEEL);
    m.part('body', 'box', [0, 0.27, -0.2], [0.26, 0.06, 0.3], 'team');
    for (const s of [1, -1]) {
      m.part('body', 'cyl', [s * 0.13, 0.32, -0.38], [0.08, 0.26, 0.08], STEEL_L);
      m.part('body', 'cyl', [s * 0.13, 0.45, -0.38], [0.06, 0.02, 0.06], '#ff8a3c', LIT);
      m.part('body', 'box', [s * 0.22, 0.06, 0.02], [0.04, 0.12, 0.5], HAZARD);
      // A mass driver on each side of the cab.
      m.part('head', 'box', [s * 0.24, 0.06, 0.1], [0.12, 0.13, 0.32], STEEL);
      m.part('head', 'cyl', [s * 0.24, 0.06, 0.4], [0.07, 0.38, 0.07], STEEL_D, { rot: [PI / 2, 0, 0] });
      m.part('head', 'cyl', [s * 0.24, 0.06, 0.58], [0.09, 0.05, 0.09], '#ff9a4a', { rot: [PI / 2, 0, 0], emissive: 0.7 });
    }
    m.part('head', 'box', [0, 0.08, 0.08], [0.32, 0.26, 0.38], STEEL);
    m.part('head', 'box', [0, 0.12, 0.27], [0.24, 0.1, 0.04], '#7fe0ff', LIT);
    m.part('head', 'box', [0, 0.23, 0.02], [0.24, 0.05, 0.26], 'team');
    m.part('head', 'box', [0.1, 0.29, -0.04], [0.02, 0.26, 0.02], RUBBER);
    for (let i = 0; i < 4; i++) {
      const s = i % 2 ? -1 : 1, f = i < 2 ? 1 : -1;
      m.part('u' + i, 'ball', [0, 0, 0], [0.18, 0.18, 0.18], RUBBER);
      m.part('u' + i, 'box', [s * 0.1, 0.03, f * 0.05], [0.26, 0.12, 0.13], STEEL);
      m.part('k' + i, 'box', [s * 0.03, -0.3, f * 0.02], [0.1, 0.62, 0.12], STEEL_D);
      m.part('k' + i, 'box', [s * 0.07, -0.16, f * 0.03], [0.06, 0.3, 0.14], 'team');
      m.part('k' + i, 'frust', [s * 0.03, -0.68, f * 0.03], [0.22, 0.1, 0.24], RUBBER);
    }
  },
});

/** A gun or a growth that stays put; the 'head' bone looks about and kicks when it fires. */
class Turret extends Model {
  build() { this.bone('head', 'root', [0, this.o.neck || 0.7, 0]); this.o.make(this); }
  pose(p) {
    this.rot('head', 0, Math.sin(p.t * 0.6) * (p.anim === 'attack' ? 0 : 0.5));
    if (p.anim === 'attack') this.shift('head', 0, 0, -0.1 * Math.sin(p.k * PI));
    if (p.anim === 'die') { const k = Math.min(1, p.k * 1.5); this.rot('head', 0.7 * k, 0, 0.4 * k); this.shift('root', 0, -0.25 * k, 0); }
  }
}
const COMBINE_TURRET = new Turret({
  neck: 0.66,
  make(m) {
    m.part('root', 'frust', [0, 0.1, 0], [0.8, 0.2, 0.8], STEEL_D);
    m.part('root', 'cyl', [0, 0.36, 0], [0.3, 0.5, 0.3], STEEL);
    ring(3, 0.34, (x, z, a) => m.part('root', 'box', [x, 0.2, z], [0.3, 0.12, 0.12], HAZARD, { rot: [0, -a, 0.5] }));
    m.part('head', 'box', [0, 0.06, -0.02], [0.44, 0.3, 0.42], STEEL);
    m.part('head', 'box', [0, 0.23, -0.04], [0.3, 0.06, 0.3], 'team');
    m.part('head', 'box', [0, 0.1, 0.2], [0.14, 0.08, 0.04], '#7fe0ff', LIT);
    for (const s of [1, -1]) {
      m.part('head', 'cyl', [s * 0.15, 0.02, 0.42], [0.08, 0.5, 0.08], STEEL_D, { rot: [PI / 2, 0, 0] });
      m.part('head', 'cyl', [s * 0.15, 0.02, 0.66], [0.11, 0.08, 0.11], RUBBER, { rot: [PI / 2, 0, 0] });
      m.part('head', 'box', [s * 0.27, 0.02, -0.02], [0.1, 0.2, 0.26], STEEL_D);
    }
  },
});

// --- the Bloom: fungus that walks ---------------------------------------------------------------------------------

const STALK = '#a89a86', STALK_D = '#6c5f55', GILL = '#d8c8a8', CAP_D = '#4a2f3e', CORAL = '#c9785c', SPORE = '#c8ff6a';

/** A mushroom cap with gills under it and lit spots on top, at pos on a bone. 'team': a dark cap whose rim and spots carry the side's colour. */
function cap(m, bone, [x, y, z], r, color, spots = 5, rot = [0, 0, 0]) {
  const team = color === 'team';
  m.part(bone, 'ball', [x, y, z], [r * 2, r * 0.95, r * 2], team ? CAP_D : color, { rot });
  m.part(bone, 'cyl', [x, y - r * 0.16, z], [r * 2.02, r * 0.2, r * 2.02], team ? 'team' : GILL, { rot, emissive: team ? 0.15 : 0 });
  ring(spots, r * 0.62, (px, pz, a, i) => m.part(bone, 'bead', [x + px, y + r * 0.35, z + pz], [r * 0.34, r * 0.22, r * 0.34], team ? 'team' : SPORE, { emissive: 0.4 + (i % 2) * 0.4 }), 0.4);
}
class Sporeling extends Humanoid {
  dress() {
    const o = this.o, d = this.dims, hs = d.head, T = d.torso, w = d.w;
    cap(this, 'head', [0, hs * 1.02, -0.01], hs * (o.cap || 1.0), o.capC || 'team', 5);
    for (const s of [1, -1]) this.part('head', 'bead', [s * hs * 0.24, hs * 0.5, hs * 0.44], [0.055, 0.055, 0.04], SPORE, { emissive: 1 });
    // A trunk of twisted stalk with shelf fungus on the shoulders.
    this.part('spine', 'cyl', [0, T * 0.45, 0], [w * 1.1, T * 0.95, w * 0.95], STALK);
    this.part('spine', 'cyl', [0, T * 0.14, 0], [w * 1.3, T * 0.2, w * 1.1], STALK_D);
    for (const [s, k] of /** @type {[string, number][]} */ ([['L', 1], ['R', -1]])) {
      this.part('arm' + s, 'cyl', [k * 0.05, 0.03, -0.02], [0.24, 0.05, 0.24], CORAL, { rot: [0.2, 0, -k * 0.4] });
      this.part('arm' + s, 'cyl', [k * 0.06, -0.04, -0.03], [0.17, 0.05, 0.17], CAP_D, { rot: [0.2, 0, -k * 0.4] });
      this.part('leg' + s, 'frust', [0, -d.leg + 0.08, 0.01], [0.24, 0.16, 0.26], STALK_D);
    }
    ring(3, w * 0.5, (x, z, a, i) => this.part('spine', 'bead', [x, T * (0.35 + i * 0.16), z], [0.08, 0.08, 0.08], SPORE, DIM), 0.8);
    if (o.weapon === 'coral') {
      for (const s of ['L', 'R']) {
        this.part('hand' + s, 'cone', [0, -0.02, 0.2], [0.09, 0.46, 0.06], CORAL, { rot: [PI / 2 - 0.35, 0, 0] });
        this.part('hand' + s, 'cone', [0.03, -0.06, 0.12], [0.06, 0.26, 0.05], GILL, { rot: [PI / 2 + 0.2, 0.25, 0] });
        this.part('hand' + s, 'cone', [-0.03, -0.06, 0.12], [0.06, 0.24, 0.05], GILL, { rot: [PI / 2 + 0.2, -0.25, 0] });
      }
    } else if (o.weapon === 'puff') {
      // Pressure sacs on the back and a spout along the left arm.
      this.part('spine', 'ball', [0, T * 0.85, -w * 0.75], [0.44, 0.4, 0.36], CAP_D);
      this.part('spine', 'ball', [0.13, T * 1.1, -w * 0.7], [0.22, 0.22, 0.2], SPORE, { emissive: 0.6 });
      this.part('spine', 'ball', [-0.12, T * 0.98, -w * 0.95], [0.2, 0.2, 0.18], SPORE, { emissive: 0.4 });
      this.part('handL', 'frust', [0, -0.12, 0], [0.18, 0.34, 0.18], STALK_D, { rot: [PI, 0, 0] });
      this.part('handL', 'bead', [0, -0.28, 0], [0.12, 0.08, 0.12], SPORE, { emissive: 1 });
    }
  }
  extraPose(p) { const h = this.o.hunch || 0.25; this.rot('spine', h + (p.anim === 'walk' ? 0.08 : Math.sin(p.t * 1.8) * 0.03)); this.rot('head', -h * 0.8, 0, Math.sin(p.t * 2.3) * 0.06); }
}
const spore = (o) => new Sporeling({ eyes: false, skin: STALK, shirt: STALK_D, sleeves: STALK, gloves: STALK_D, pants: STALK_D, boots: '#3d342f', belt: CAP_D, ...o });

/** A walking cap on stubby roots (the Bloom's harvester). */
class Crawler extends Model {
  build() {
    const o = this.o;
    this.bone('body', 'root', [0, 0.26, 0]);
    this.bone('head', 'body', [0, 0.02, 0.14]);
    ring(6, 0.17, (x, z, a, i) => {
      this.bone('l' + i, 'body', [x, -0.02, z]);
      this.part('l' + i, 'cone', [Math.cos(a) * 0.05, -0.12, Math.sin(a) * 0.05], [0.09, 0.28, 0.09], STALK_D, { rot: [PI - Math.sin(a) * 0.35, 0, Math.cos(a) * 0.35] });
    }, 0.5);
    this.part('body', 'cyl', [0, 0.04, 0], [0.34, 0.2, 0.34], STALK);
    cap(this, 'body', [0, 0.22, -0.02], 0.3, 'team', 6);
    cap(this, 'body', [0.16, 0.34, -0.16], 0.12, CORAL, 3);
    this.part('head', 'ball', [0, 0, 0.04], [0.2, 0.17, 0.2], STALK);
    for (const s of [1, -1]) {
      this.part('head', 'bead', [s * 0.06, 0.04, 0.13], [0.05, 0.05, 0.03], SPORE, { emissive: 1 });
      this.part('head', 'cone', [s * 0.06, -0.05, 0.18], [0.05, 0.2, 0.05], CORAL, { rot: [PI / 2 + 0.3, s * 0.3, 0] });
    }
    if (o.carry) this.part('body', 'cyl', [-0.06, 0.46, -0.04], [0.15, 0.26, 0.15], '#4fe8c8', { rot: [0.3, 0, 0.4], emissive: 0.9 });
  }
  pose(p) {
    const t = p.t, walk = p.anim === 'walk';
    for (let i = 0; i < 6; i++) this.rot('l' + i, walk ? Math.sin(t * 14 + i * PI) * 0.5 : 0);
    if (walk) this.shift('body', 0, Math.abs(Math.sin(t * 14)) * 0.03, 0);
    if (p.anim === 'work') { this.rot('head', 0.35 + Math.sin(t * 12) * 0.25); this.rot('body', 0.15); }
    if (p.anim === 'die') { const k = Math.min(1, p.k * 1.5); this.rot('root', 0, 0, PI * 0.9 * k); this.shift('root', 0, 0.3 * k, 0); }
  }
}
const LOPER = new Strider({
  hip: 0.62, len: 0.3, wide: 0.18,
  make(m) {
    m.part('body', 'ball', [0, 0.04, 0], [0.46, 0.4, 0.98], STALK);
    m.part('body', 'ball', [0, -0.04, -0.05], [0.4, 0.3, 0.7], STALK_D);
    cap(m, 'body', [0, 0.27, -0.12], 0.36, 'team', 7, [-0.12, 0, 0]);
    cap(m, 'body', [0.13, 0.5, -0.26], 0.16, CORAL, 3);
    cap(m, 'body', [-0.12, 0.44, 0.04], 0.12, CORAL, 3);
    m.part('head', 'ball', [0, 0.06, 0.3], [0.3, 0.28, 0.38], STALK);
    m.part('head', 'cyl', [0, 0.17, 0.24], [0.36, 0.06, 0.4], CAP_D, { rot: [0.2, 0, 0] });
    for (const s of [1, -1]) {
      m.part('head', 'bead', [s * 0.1, 0.1, 0.45], [0.06, 0.06, 0.05], SPORE, { emissive: 1 });
      // Branching coral horns.
      m.part('head', 'cone', [s * 0.13, 0.12, 0.62], [0.1, 0.56, 0.08], CORAL, { rot: [PI / 2 - 0.25, s * 0.15, 0] });
      m.part('head', 'cone', [s * 0.2, 0.22, 0.5], [0.07, 0.3, 0.06], GILL, { rot: [PI / 2 - 0.9, s * 0.4, 0] });
    }
    m.part('body', 'cone', [0, 0.02, -0.58], [0.14, 0.4, 0.12], STALK_D, { rot: [-PI / 2 - 0.2, 0, 0] });
    for (let i = 0; i < 4; i++) {
      const s = i % 2 ? -1 : 1, f = i < 2 ? 1 : -1;
      m.part('u' + i, 'ball', [s * 0.04, 0, 0], [0.24, 0.26, 0.28], STALK);
      m.part('k' + i, 'frust', [-s * 0.06, -0.26, -f * 0.04], [0.16, 0.5, 0.16], STALK_D, { rot: [PI, 0, 0] });
      m.part('k' + i, 'frust', [-s * 0.06, -0.56, -f * 0.03], [0.2, 0.12, 0.24], '#3d342f');
      m.part('k' + i, 'bead', [s * 0.02, -0.16, 0], [0.07, 0.07, 0.07], SPORE, DIM);
    }
  },
});
const BLOOM_TURRET = new Turret({
  neck: 0.86,
  make(m) {
    ring(6, 0.3, (x, z, a) => m.part('root', 'cone', [x, 0.08, z], [0.16, 0.42, 0.14], STALK_D, { rot: [Math.sin(a) * 1.2, 0, -Math.cos(a) * 1.2] }));
    m.part('root', 'frust', [0, 0.36, 0], [0.4, 0.74, 0.4], STALK);
    m.part('root', 'cyl', [0.12, 0.42, 0.06], [0.26, 0.05, 0.26], CORAL, { rot: [0, 0, -0.2] });
    m.part('root', 'cyl', [-0.12, 0.28, -0.04], [0.26, 0.05, 0.26], CAP_D, { rot: [0, 0, 0.2] });
    m.part('head', 'ball', [0, 0.02, 0], [0.5, 0.44, 0.52], CAP_D);
    cap(m, 'head', [0, 0.18, -0.04], 0.32, 'team', 5, [-0.25, 0, 0]);
    m.part('head', 'frust', [0, -0.02, 0.32], [0.26, 0.3, 0.26], CORAL, { rot: [PI / 2, 0, 0] });
    m.part('head', 'ball', [0, -0.02, 0.46], [0.16, 0.16, 0.08], SPORE, { emissive: 1 });
    for (const s of [1, -1]) m.part('head', 'cone', [s * 0.22, -0.02, 0.36], [0.08, 0.4, 0.07], GILL, { rot: [PI / 2, -s * 0.25, 0] });
  },
});

// --- the Lattice: shells round a lit core -----------------------------------------------------------------------

const SHELL = '#a9adb8', SHELL_D = '#5b6070', JET = '#1d1f2a', CORE = '#b48cff';

/** A floating machine. o: {hover, make(m)}. Bones: core, spin (turns), armL / armR (blades or tools). */
class Drone extends Model {
  build() {
    this.bone('core', 'root', [0, this.o.hover || 0.7, 0]);
    this.bone('spin', 'core', [0, 0, 0]);
    this.bone('armL', 'core', [0.3, 0, 0]);
    this.bone('armR', 'core', [-0.3, 0, 0]);
    this.o.make(this);
  }
  pose(p) {
    const t = p.t, k = p.anim === 'attack' ? Math.sin(p.k * PI) : 0;
    this.shift('core', 0, Math.sin(t * 2.3) * 0.05, k * (this.o.lunge || 0));
    this.rot('core', p.anim === 'walk' ? 0.22 : 0.02);
    this.rot('spin', 0, t * (p.anim === 'attack' ? 7 : 1.3));
    this.rot('armL', -k * 1.3, 0, 0.12 + Math.sin(t * 1.9) * 0.06); this.rot('armR', -Math.sin(Math.min(1, p.k * 1.4) * PI) * (k ? 1.5 : 0), 0, -0.12 - Math.sin(t * 1.9) * 0.06);
    if (p.anim === 'work') { this.rot('core', 0.35); this.rot('armL', -0.9 + Math.sin(t * 14) * 0.12); this.rot('armR', -0.9 - Math.sin(t * 14) * 0.12); }
    if (p.anim === 'die') { const q = Math.min(1, p.k * 1.6); this.shift('core', 0, -(this.o.hover || 0.7) * 0.8 * q * q, 0); this.rot('core', 0.9 * q, 0.6 * q, 1.2 * q); }
  }
}
/** A broken ring of plates round a bone. */
const plates = (m, bone, n, r, size, color, y = 0, a0 = 0) => ring(n, r, (x, z, a) => m.part(bone, 'box', [x, y, z], size, color, { rot: [0, -a, 0] }), a0);

const SHARD = new Drone({
  hover: 0.72, lunge: 0.2,
  make(m) {
    m.part('core', 'pyr', [0, 0.24, 0], [0.42, 0.5, 0.36], SHELL);
    m.part('core', 'pyr', [0, -0.3, 0], [0.38, 0.62, 0.32], SHELL_D, { rot: [PI, 0, 0] });
    m.part('core', 'ball', [0, 0, 0.13], [0.2, 0.2, 0.14], CORE, { emissive: 1 });
    m.part('core', 'box', [0, 0.1, 0.16], [0.24, 0.05, 0.06], 'team', DIM);
    m.part('core', 'box', [0, -0.12, 0.14], [0.18, 0.04, 0.05], 'team', DIM);
    plates(m, 'spin', 4, 0.27, [0.05, 0.12, 0.2], JET);
    for (const [b, s] of /** @type {[string, number][]} */ ([['armL', 1], ['armR', -1]])) {
      m.part(b, 'box', [s * 0.06, 0.06, 0], [0.13, 0.34, 0.24], SHELL);
      m.part(b, 'box', [s * 0.12, 0.08, 0], [0.04, 0.26, 0.18], 'team');
      m.part(b, 'cyl', [s * 0.05, -0.14, 0.02], [0.09, 0.12, 0.09], JET);
      m.part(b, 'box', [s * 0.05, -0.2, 0.22], [0.04, 0.08, 0.6], CORE, { rot: [0.25, 0, 0], emissive: 0.8 });
      m.part(b, 'box', [s * 0.05, -0.24, 0.16], [0.06, 0.05, 0.44], JET, { rot: [0.25, 0, 0] });
    }
  },
});
const PRISM = new Drone({
  hover: 0.86,
  make(m) {
    m.part('core', 'ball', [0, 0, 0], [0.4, 0.4, 0.4], SHELL);
    m.part('core', 'cyl', [0, 0, 0.18], [0.26, 0.08, 0.26], JET, { rot: [PI / 2, 0, 0] });
    m.part('core', 'ball', [0, 0, 0.22], [0.17, 0.17, 0.12], CORE, { emissive: 1 });
    m.part('core', 'pyr', [0, -0.34, -0.02], [0.24, 0.36, 0.24], SHELL_D, { rot: [PI, 0, 0] });
    m.part('core', 'box', [0, 0.21, -0.02], [0.12, 0.05, 0.28], 'team', DIM);
    plates(m, 'spin', 6, 0.38, [0.05, 0.09, 0.24], SHELL_D);
    plates(m, 'spin', 6, 0.4, [0.04, 0.04, 0.16], 'team');
    for (const [b, s] of /** @type {[string, number][]} */ ([['armL', 1], ['armR', -1]])) {
      m.part(b, 'box', [s * 0.2, 0.02, 0.06], [0.07, 0.09, 0.52], SHELL);
      m.part(b, 'cyl', [s * 0.2, 0.02, 0.36], [0.05, 0.14, 0.05], CORE, { rot: [PI / 2, 0, 0], emissive: 0.9 });
      m.part(b, 'box', [s * 0.24, 0.02, 0.0], [0.03, 0.06, 0.34], 'team');
    }
  },
});
const GLIDER = new Drone({
  hover: 0.78, lunge: 0.5,
  make(m) {
    m.part('core', 'box', [0, 0, 0], [0.32, 0.16, 1.0], SHELL);
    m.part('core', 'pyr', [0, 0, 0.72], [0.3, 0.52, 0.16], SHELL, { rot: [PI / 2, 0, 0] });
    m.part('core', 'box', [0, 0.1, -0.1], [0.18, 0.1, 0.6], JET);
    m.part('core', 'ball', [0, 0.12, 0.26], [0.18, 0.12, 0.3], CORE, { emissive: 0.9 });
    m.part('core', 'box', [0, 0.17, -0.2], [0.1, 0.05, 0.4], 'team', DIM);
    plates(m, 'spin', 3, 0.16, [0.05, 0.05, 0.14], CORE, -0.16);
    for (const [b, s] of /** @type {[string, number][]} */ ([['armL', 1], ['armR', -1]])) {
      m.part(b, 'box', [s * 0.1, 0, -0.02], [0.44, 0.08, 0.5], SHELL_D, { rot: [0, -s * 0.5, 0] });
      m.part(b, 'box', [s * 0.36, 0, -0.2], [0.36, 0.06, 0.34], SHELL, { rot: [0, -s * 0.75, 0] });
      m.part(b, 'box', [s * 0.22, 0.05, -0.08], [0.44, 0.04, 0.14], 'team', { rot: [0, -s * 0.6, 0] });
      m.part(b, 'box', [s * 0.46, 0, 0.12], [0.04, 0.05, 0.86], CORE, { rot: [0, -s * 0.12, 0], emissive: 0.8 });
      m.part(b, 'cyl', [s * -0.12, 0, -0.52], [0.13, 0.14, 0.13], JET, { rot: [PI / 2, 0, 0] });
      m.part(b, 'cyl', [s * -0.12, 0, -0.6], [0.09, 0.04, 0.09], CORE, { rot: [PI / 2, 0, 0], emissive: 1 });
    }
  },
});
const tender = (carry) => new Drone({
  hover: 0.5,
  make(m) {
    m.part('core', 'box', [0, 0, 0], [0.32, 0.26, 0.32], SHELL);
    m.part('core', 'box', [0, 0.15, 0], [0.24, 0.06, 0.24], 'team');
    m.part('core', 'cyl', [0, 0, 0.16], [0.16, 0.06, 0.16], JET, { rot: [PI / 2, 0, 0] });
    m.part('core', 'bead', [0, 0, 0.19], [0.1, 0.1, 0.07], CORE, { emissive: 1 });
    m.part('core', 'frust', [0, -0.18, 0], [0.26, 0.14, 0.26], JET, { rot: [PI, 0, 0] });
    plates(m, 'spin', 4, 0.25, [0.04, 0.05, 0.16], SHELL_D);
    for (const [b, s] of /** @type {[string, number][]} */ ([['armL', 1], ['armR', -1]])) {
      m.part(b, 'cyl', [-s * 0.08, -0.02, 0.02], [0.08, 0.1, 0.08], JET, { rot: [0, 0, PI / 2] });
      m.part(b, 'box', [-s * 0.06, -0.14, 0.04], [0.05, 0.24, 0.06], SHELL_D);
      m.part(b, 'cone', [-s * 0.06, -0.3, 0.05], [0.06, 0.14, 0.06], CORE, { rot: [PI, 0, 0], emissive: 0.9 });
    }
    if (carry) { m.part('core', 'cyl', [0, 0.32, 0], [0.16, 0.26, 0.16], '#4fe8c8', { rot: [0.3, 0, 0.3], emissive: 0.9 }); m.part('core', 'box', [0, 0.2, 0], [0.26, 0.05, 0.26], JET); }
  },
});
const LATTICE_TURRET = new Turret({
  neck: 1.12,
  make(m) {
    m.part('root', 'frust', [0, 0.08, 0], [0.76, 0.16, 0.76], JET);
    plates(m, 'root', 4, 0.26, [0.1, 0.7, 0.16], SHELL_D, 0.42);
    plates(m, 'root', 4, 0.32, [0.03, 0.46, 0.08], 'team', 0.4);
    m.part('root', 'cyl', [0, 0.4, 0], [0.18, 0.6, 0.18], CORE, { emissive: 0.7 });
    m.part('head', 'pyr', [0, 0.16, 0], [0.42, 0.4, 0.42], SHELL);
    m.part('head', 'pyr', [0, -0.14, 0], [0.42, 0.26, 0.42], SHELL_D, { rot: [PI, 0, 0] });
    m.part('head', 'ball', [0, 0.04, 0.16], [0.2, 0.16, 0.14], CORE, { emissive: 1 });
    for (const s of [1, -1]) m.part('head', 'box', [s * 0.24, 0.02, 0.1], [0.06, 0.08, 0.5], SHELL);
  },
});

// --- buildings ---------------------------------------------------------------------------------------------

/** Bones named 'spin' turn and 'bob' float while the building stands. */
class Building extends Model {
  build() { this.o.make(this); }
  pose(p) {
    if (this.B.spin) this.rot('spin', 0, p.t * 0.9);
    if (this.B.bob) this.shift('bob', 0, Math.sin(p.t * 1.6) * 0.08, 0);
    if (p.anim === 'die') { this.shift('root', 0, -p.k * 0.8, 0); this.rot('root', p.k * 0.15, 0, p.k * 0.1); }
  }
}
const B = (make) => new Building({ make });
const R = (m, prim, pos, size, color, extra) => m.part('root', prim, pos, size, color, extra);

const COMBINE_BUILDINGS = {
  hall: B((m) => {
    R(m, 'box', [0, 0.14, 0], [3.3, 0.28, 2.9], STEEL_D);
    for (const x of [1.45, -1.45]) for (const z of [1.25, -1.25]) { R(m, 'box', [x, 0.3, z], [0.5, 0.6, 0.5], STEEL); R(m, 'box', [x, 0.63, z], [0.3, 0.08, 0.3], LAMP, { emissive: 0.7 }); }
    R(m, 'box', [0, 0.8, -0.1], [2.5, 1.1, 1.9], STEEL);
    R(m, 'frust', [0, 1.55, -0.1], [2.6, 0.5, 2.1], STEEL_D);
    R(m, 'cyl', [-0.35, 1.95, -0.1], [1.1, 0.5, 1.1], STEEL);
    R(m, 'cyl', [-0.35, 2.02, -0.1], [1.14, 0.14, 1.14], '#7fe0ff', { emissive: 0.7 });
    R(m, 'cyl', [-0.35, 2.24, -0.1], [0.9, 0.12, 0.9], 'team');
    // The comms mast and its dish.
    R(m, 'box', [0.95, 1.8, -0.6], [0.42, 2.2, 0.42], STEEL_D);
    R(m, 'box', [0.95, 2.2, -0.36], [0.3, 0.7, 0.06], 'team');
    m.bone('spin', 'root', [0.95, 3.0, -0.6]);
    m.part('spin', 'cyl', [0, 0, 0], [0.18, 0.24, 0.18], STEEL_L);
    m.part('spin', 'frust', [0, 0.24, 0.22], [0.9, 0.24, 0.9], STEEL_L, { rot: [-PI / 2 - 0.5, 0, 0] });
    m.part('spin', 'cyl', [0, 0.36, 0.5], [0.05, 0.5, 0.05], '#ff9a4a', { rot: [PI / 2 - 0.5, 0, 0], emissive: 0.6 });
    // The hangar door, hazard stripes, side vents, cargo.
    R(m, 'box', [0, 0.62, 0.86], [1.1, 0.8, 0.12], RUBBER);
    for (let i = 0; i < 3; i++) R(m, 'box', [0, 0.42 + i * 0.2, 0.93], [0.96, 0.06, 0.05], STEEL_D);
    for (let i = 0; i < 5; i++) R(m, 'box', [-0.48 + i * 0.24, 1.08, 0.92], [0.13, 0.1, 0.05], i % 2 ? RUBBER : HAZARD);
    for (const s of [1, -1]) { R(m, 'box', [s * 1.27, 0.85, 0.2], [0.1, 0.5, 0.8], STEEL_D); for (let i = 0; i < 3; i++) R(m, 'box', [s * 1.33, 0.7 + i * 0.15, 0.2], [0.04, 0.05, 0.66], '#ff8a3c', { emissive: 0.6 }); R(m, 'box', [s * 0.95, 1.18, 0.88], [0.44, 0.16, 0.06], 'team'); }
    R(m, 'cyl', [-1.0, 1.9, -0.75], [0.3, 0.9, 0.3], STEEL_L); R(m, 'cyl', [-1.0, 2.36, -0.75], [0.22, 0.04, 0.22], '#ff8a3c', LIT);
  }),
  production: B((m) => {
    R(m, 'box', [0, 0.08, 0], [1.8, 0.16, 1.6], STEEL_D);
    R(m, 'box', [-0.15, 0.55, 0], [1.2, 0.85, 1.2], STEEL);
    R(m, 'box', [-0.15, 1.02, 0], [1.26, 0.12, 1.0], 'team');
    R(m, 'cyl', [0.62, 0.62, -0.3], [0.5, 1.1, 0.5], STEEL_L);
    R(m, 'cyl', [0.62, 0.7, -0.3], [0.54, 0.12, 0.54], '#4fe8c8', { emissive: 0.7 });
    R(m, 'cyl', [0.62, 1.32, -0.3], [0.2, 0.4, 0.2], STEEL_D);
    R(m, 'cyl', [0.62, 1.52, -0.3], [0.14, 0.03, 0.14], '#ff8a3c', LIT);
    R(m, 'box', [-0.15, 0.42, 0.62], [0.5, 0.56, 0.08], RUBBER);
    R(m, 'box', [-0.15, 0.76, 0.63], [0.6, 0.08, 0.08], HAZARD);
    R(m, 'box', [0.6, 0.3, 0.42], [0.34, 0.3, 0.34], HAZARD);
    m.bone('spin', 'root', [-0.3, 1.14, -0.1]);
    m.part('spin', 'cyl', [0, 0, 0], [0.5, 0.1, 0.5], RUBBER);
    for (let i = 0; i < 2; i++) m.part('spin', 'box', [0, 0.07, 0], [0.46, 0.03, 0.1], STEEL_L, { rot: [0, i * PI / 2, 0] });
  }),
  barracks: B((m) => {
    R(m, 'box', [0, 0.08, 0], [2.0, 0.16, 1.8], STEEL_D);
    R(m, 'box', [0, 0.65, -0.1], [1.7, 1.0, 1.4], STEEL);
    R(m, 'frust', [0, 1.3, -0.1], [2.0, 0.36, 1.6], STEEL_D);
    R(m, 'box', [0, 0.55, 0.62], [0.84, 0.86, 0.12], RUBBER);
    R(m, 'box', [0, 0.55, 0.69], [0.05, 0.8, 0.04], '#ff9a4a', { emissive: 0.7 });
    for (const s of [1, -1]) {
      R(m, 'box', [s * 0.62, 0.62, 0.64], [0.24, 1.0, 0.24], STEEL_D);
      R(m, 'box', [s * 0.62, 1.0, 0.78], [0.14, 0.14, 0.05], LAMP, LIT);
      R(m, 'box', [s * 0.9, 0.7, -0.1], [0.12, 0.5, 1.0], 'team');
      R(m, 'cyl', [s * 0.55, 1.6, -0.5], [0.22, 0.6, 0.22], STEEL_L);
      R(m, 'cyl', [s * 0.55, 1.9, -0.5], [0.16, 0.03, 0.16], '#ff8a3c', LIT);
    }
    R(m, 'box', [0, 1.06, 0.66], [0.9, 0.12, 0.1], HAZARD);
    R(m, 'box', [0, 1.52, 0.1], [0.5, 0.16, 0.5], 'team');
  }),
  store: B((m) => {
    R(m, 'cyl', [0, 0.24, 0], [0.38, 0.46, 0.38], STEEL);
    R(m, 'cyl', [0, 0.24, 0], [0.4, 0.08, 0.4], '#4fe8c8', { emissive: 0.6 });
    R(m, 'cyl', [0, 0.49, 0], [0.26, 0.06, 0.26], 'team');
  }),
};

const BLOOM_BUILDINGS = {
  hall: B((m) => {
    ring(9, 1.45, (x, z, a, i) => R(m, 'cone', [x, 0.1, z], [0.5, 1.5, 0.4], STALK_D, { rot: [Math.sin(a) * 1.25, 0, -Math.cos(a) * 1.25] }));
    R(m, 'frust', [0, 0.7, 0], [2.6, 1.4, 2.6], STALK);
    R(m, 'frust', [0, 1.5, 0], [1.5, 1.3, 1.5], STALK_D);
    cap(m, 'root', [0, 2.35, 0], 1.4, 'team', 9);
    R(m, 'ball', [0, 2.7, 0], [1.7, 0.75, 1.7], '#35212d');
    cap(m, 'root', [1.05, 1.25, 0.55], 0.6, CORAL, 5);
    R(m, 'cyl', [1.0, 0.8, 0.5], [0.26, 0.9, 0.26], STALK);
    cap(m, 'root', [-1.1, 1.0, 0.35], 0.5, CAP_D, 4);
    R(m, 'cyl', [-1.05, 0.6, 0.3], [0.22, 0.8, 0.22], STALK);
    cap(m, 'root', [-0.6, 0.85, -1.15], 0.45, CORAL, 4);
    // The mouth the spawn walk out of, ringed with light.
    R(m, 'ball', [0, 0.5, 1.02], [0.9, 0.9, 0.5], '#1c1216');
    ring(7, 0.46, (x, y, a) => { if (y > -0.35) R(m, 'bead', [x, 0.52 + y, 1.2], [0.13, 0.13, 0.13], SPORE, LIT); });
    m.bone('bob', 'root', [0, 3.35, 0]);
    ring(4, 0.45, (x, z, a, i) => m.part('bob', 'bead', [x, (i % 2) * 0.3, z], [0.14, 0.14, 0.14], SPORE, LIT));
  }),
  production: B((m) => {
    ring(5, 0.62, (x, z, a) => R(m, 'cone', [x, 0.06, z], [0.24, 0.7, 0.2], STALK_D, { rot: [Math.sin(a) * 1.25, 0, -Math.cos(a) * 1.25] }));
    R(m, 'frust', [0, 0.5, 0], [0.8, 1.0, 0.8], STALK);
    cap(m, 'root', [0, 1.15, 0], 0.78, 'team', 7);
    ring(3, 0.6, (x, z, a, i) => { R(m, 'ball', [x, 0.36, z], [0.46, 0.56, 0.46], CAP_D); R(m, 'ball', [x * 1.18, 0.4, z * 1.18], [0.24, 0.32, 0.24], '#4fe8c8', { emissive: 0.5 }); }, 0.5);
    R(m, 'ball', [0, 1.55, 0], [0.4, 0.28, 0.4], CORAL);
  }),
  barracks: B((m) => {
    R(m, 'frust', [0, 0.22, 0], [2.1, 0.44, 2.1], STALK_D);
    R(m, 'cyl', [0, 0.42, 0], [1.3, 0.12, 1.3], '#1c1216');
    R(m, 'ball', [0, 0.44, 0], [0.9, 0.26, 0.9], SPORE, { emissive: 0.5 });
    ring(8, 0.82, (x, z, a, i) => {
      R(m, 'cone', [x, 0.85, z], [0.26, 1.3, 0.22], i % 2 ? CORAL : GILL, { rot: [-Math.sin(a) * 0.35, 0, Math.cos(a) * 0.35] });
      if (i % 2) R(m, 'ball', [x * 1.12, 0.44, z * 1.12], [0.26, 0.22, 0.26], 'team', DIM);
    });
    cap(m, 'root', [0.85, 0.85, -0.6], 0.36, 'team', 4);
    R(m, 'cyl', [0.82, 0.55, -0.58], [0.16, 0.6, 0.16], STALK);
  }),
  store: B((m) => {
    R(m, 'ball', [0, 0.18, 0], [0.4, 0.36, 0.4], CAP_D);
    R(m, 'ball', [0, 0.28, 0], [0.28, 0.24, 0.28], '#4fe8c8', { emissive: 0.6 });
    R(m, 'cyl', [0, 0.1, 0], [0.44, 0.08, 0.44], 'team');
  }),
};

const LATTICE_BUILDINGS = {
  hall: B((m) => {
    R(m, 'frust', [0, 0.14, 0], [3.6, 0.28, 3.6], JET);
    R(m, 'cyl', [0, 0.32, 0], [2.6, 0.1, 2.6], SHELL_D);
    ring(6, 1.25, (x, z, a) => {
      R(m, 'box', [x, 0.95, z], [0.3, 1.4, 0.5], SHELL, { rot: [0, -a, 0] });
      R(m, 'pyr', [x * 0.96, 1.95, z * 0.96], [0.5, 0.8, 0.5], SHELL_D, { rot: [0, -a, 0] });
      R(m, 'box', [x * 1.13, 1.0, z * 1.13], [0.05, 1.0, 0.16], 'team', { rot: [0, -a, 0], emissive: 0.35 });
      R(m, 'box', [x * 0.6, 0.4, z * 0.6], [1.0, 0.05, 0.08], CORE, { rot: [0, -a, 0], emissive: 0.7 });
    });
    R(m, 'cyl', [0, 0.7, 0], [0.7, 0.7, 0.7], JET);
    m.bone('bob', 'root', [0, 2.1, 0]);
    m.part('bob', 'pyr', [0, 0.62, 0], [1.1, 1.3, 1.1], SHELL);
    m.part('bob', 'pyr', [0, -0.5, 0], [1.1, 0.9, 1.1], SHELL_D, { rot: [PI, 0, 0] });
    m.part('bob', 'cyl', [0, 0, 0], [0.9, 0.12, 0.9], CORE, { emissive: 1 });
    m.part('bob', 'ball', [0, 1.45, 0], [0.2, 0.2, 0.2], 'team', LIT);
    m.bone('spin', 'root', [0, 2.1, 0]);
    plates(m, 'spin', 8, 1.05, [0.08, 0.16, 0.6], SHELL_D);
    plates(m, 'spin', 8, 1.1, [0.05, 0.06, 0.4], 'team');
  }),
  production: B((m) => {
    R(m, 'frust', [0, 0.1, 0], [1.9, 0.2, 1.9], JET);
    ring(4, 0.62, (x, z, a) => { R(m, 'box', [x, 0.62, z], [0.2, 1.0, 0.5], SHELL, { rot: [0, -a, 0] }); R(m, 'box', [x * 1.17, 0.6, z * 1.17], [0.04, 0.6, 0.2], 'team', { rot: [0, -a, 0] }); }, PI / 4);
    R(m, 'frust', [0, 1.26, 0], [1.5, 0.34, 1.5], SHELL_D);
    R(m, 'cyl', [0, 0.6, 0], [0.6, 0.8, 0.6], '#4fe8c8', { emissive: 0.6 });
    m.bone('spin', 'root', [0, 1.65, 0]);
    plates(m, 'spin', 4, 0.32, [0.08, 0.14, 0.36], SHELL);
    m.part('spin', 'ball', [0, 0, 0], [0.3, 0.3, 0.3], CORE, { emissive: 1 });
  }),
  barracks: B((m) => {
    R(m, 'frust', [0, 0.12, 0], [2.2, 0.24, 2.2], JET);
    for (const s of [1, -1]) {
      R(m, 'box', [s * 0.72, 0.75, 0], [0.34, 1.2, 1.3], SHELL);
      R(m, 'pyr', [s * 0.72, 1.62, -0.3], [0.5, 0.7, 0.5], SHELL_D);
      R(m, 'box', [s * 0.91, 0.8, 0], [0.05, 0.3, 1.0], 'team', DIM);
      R(m, 'box', [s * 0.5, 0.75, 0.3], [0.1, 0.8, 0.12], CORE, { emissive: 0.8 });
    }
    R(m, 'box', [0, 0.65, -0.5], [1.2, 1.0, 0.24], SHELL_D);
    R(m, 'box', [0, 1.3, -0.1], [1.2, 0.16, 0.5], SHELL);
    m.bone('bob', 'root', [0, 0.72, 0.1]);
    m.part('bob', 'pyr', [0, 0.16, 0], [0.4, 0.4, 0.4], CORE, { emissive: 0.7 });
    m.part('bob', 'pyr', [0, -0.16, 0], [0.4, 0.3, 0.4], CORE, { rot: [PI, 0, 0], emissive: 0.7 });
  }),
  store: B((m) => {
    R(m, 'frust', [0, 0.06, 0], [0.42, 0.12, 0.42], JET);
    R(m, 'box', [0, 0.28, 0], [0.2, 0.34, 0.2], '#4fe8c8', { emissive: 0.6 });
    plates(m, 'root', 4, 0.15, [0.04, 0.36, 0.1], SHELL, 0.28);
    R(m, 'box', [0, 0.49, 0], [0.24, 0.05, 0.24], 'team');
  }),
};

// --- the races ---------------------------------------------------------------------------------------------

const harvester = { height: 0.92, plate: HAZARD, visor: LAMP, weapon: 'cutter' };
/** RACE_MODELS[race]: {units: [assault, gunner, strider], worker, carrier (a harvester with a load), garrison (the turret), buildings, shot (its fire's colour)}. */
export const RACE_MODELS = [
  {
    units: [suit({ weapon: 'pike', shield: true }), suit({ height: 0.98, bulk: 1.08, weapon: 'rifle', ranged: true, plate: '#59636f' }), RIG],
    worker: suit(harvester), carrier: suit({ ...harvester, carry: true }),
    garrison: COMBINE_TURRET, buildings: COMBINE_BUILDINGS, shot: [1, 0.7, 0.3],
  },
  {
    units: [spore({ height: 0.92, bulk: 1.05, weapon: 'coral', hunch: 0.32 }), spore({ height: 0.98, bulk: 1.2, cap: 0.85, weapon: 'puff', ranged: true, hunch: 0.2 }), LOPER],
    worker: new Crawler(), carrier: new Crawler({ carry: true }),
    garrison: BLOOM_TURRET, buildings: BLOOM_BUILDINGS, shot: [0.7, 1, 0.35],
  },
  {
    units: [SHARD, PRISM, GLIDER],
    worker: tender(false), carrier: tender(true),
    garrison: LATTICE_TURRET, buildings: LATTICE_BUILDINGS, shot: [0.75, 0.55, 1],
  },
];

// --- scenery ---------------------------------------------------------------------------------------------

const ROCK = '#4a4246', ROCK_D = '#332e33', FLUX = '#3fe0c0';
export const SCENERY = {
  /** Petrified alien stalks, some still alight. */
  stalk: B((m) => {
    R(m, 'frust', [0, 0.5, 0], [0.42, 1.0, 0.42], '#4a3a44');
    R(m, 'frust', [0.06, 1.3, 0.02], [0.3, 0.9, 0.3], '#54424e', { rot: [0, 0.5, -0.12] });
    for (const [x, y, z, r] of [[0.2, 1.75, 0.05, 0.62], [-0.22, 1.2, 0.12, 0.44], [0.12, 0.85, -0.2, 0.34]]) { R(m, 'cyl', [x, y, z], [r * 2, 0.12, r * 2], '#3d5a58', { rot: [0.12, 0, 0.1] }); R(m, 'frust', [x, y - 0.09, z], [r * 1.5, 0.06, r * 1.5], '#5ad0b8', { rot: [0.12, 0, 0.1], emissive: 0.3 }); }
  }),
  bulb: B((m) => {
    ring(4, 0.24, (x, z, a) => R(m, 'cone', [x, 0.1, z], [0.2, 0.7, 0.16], '#3a2e38', { rot: [Math.sin(a) * 1.0, 0, -Math.cos(a) * 1.0] }));
    R(m, 'cyl', [0, 0.6, 0], [0.16, 1.1, 0.16], '#54424e');
    R(m, 'ball', [0, 1.35, 0], [0.8, 0.9, 0.8], '#4a3350');
    ring(5, 0.36, (x, z, a, i) => R(m, 'bead', [x, 1.35 + (i % 2) * 0.24 - 0.1, z], [0.2, 0.26, 0.2], '#c070d8', { emissive: 0.55 }));
    R(m, 'cone', [0, 1.86, 0], [0.34, 0.5, 0.34], '#3a2e38');
  }),
  rock: B((m) => {
    R(m, 'ball', [0, 0.16, 0], [1, 0.76, 0.86], ROCK, { rot: [0.2, 0, 0.15] });
    R(m, 'frust', [0.34, 0.12, 0.22], [0.6, 0.4, 0.56], ROCK_D, { rot: [0.2, 0.4, 0] });
    R(m, 'pyr', [-0.2, 0.36, -0.1], [0.5, 0.76, 0.42], ROCK, { rot: [0.15, 0.6, 0.25] });
  }),
  spike: B((m) => {
    R(m, 'pyr', [0, 0.9, 0], [0.9, 2.2, 0.8], ROCK_D, { rot: [0.08, 0.3, 0.1] });
    R(m, 'pyr', [0.42, 0.45, 0.2], [0.6, 1.3, 0.5], ROCK, { rot: [0.1, 0.9, -0.3] });
    R(m, 'pyr', [-0.36, 0.35, -0.16], [0.5, 1.0, 0.5], ROCK, { rot: [-0.2, 0.2, 0.35] });
  }),
  sprout: B((m) => {
    ring(3, 0.07, (x, z, a, i) => { R(m, 'pyr', [x, 0.1, z], [0.05, 0.24, 0.05], '#4a5a54', { rot: [Math.sin(a) * 0.4, 0, -Math.cos(a) * 0.4] }); R(m, 'bead', [x * 1.8, 0.22, z * 1.8], [0.06, 0.06, 0.06], '#5ad0b8', { emissive: 0.5 }); });
  }),
  pebble: B((m) => { R(m, 'box', [0, 0.04, 0], [0.22, 0.08, 0.16], '#565c64', { rot: [0.2, 0, 0.1] }); R(m, 'box', [0.12, 0.05, 0.08], [0.1, 0.12, 0.05], '#3c4148', { rot: [0.5, 0.4, 0.3] }); }),
  /** Flux: glowing prisms, the resource harvesters cut. */
  crystal: B((m) => {
    R(m, 'frust', [0, 0.04, 0], [0.9, 0.2, 0.84], ROCK_D);
    for (const [x, z, h, r, rx, rz] of [[0, 0, 0.95, 0.24, 0, 0.06], [0.2, 0.1, 0.62, 0.18, 0.2, -0.38], [-0.18, -0.06, 0.56, 0.17, -0.15, 0.42], [0.02, -0.2, 0.46, 0.15, -0.45, 0]]) {
      R(m, 'frust', [x - Math.sin(rz) * h * 0.5, h * 0.42, z + Math.sin(rx) * h * 0.5], [r * 1.5, h, r * 1.5], FLUX, { rot: [rx, 0, rz], emissive: 0.3 });
    }
  }),
  beacon: B((m) => {
    R(m, 'frust', [0, 0.06, 0], [0.26, 0.12, 0.26], STEEL_D);
    R(m, 'box', [0, 0.36, 0], [0.06, 0.56, 0.06], STEEL_D);
    R(m, 'box', [0, 0.66, 0], [0.13, 0.12, 0.13], LAMP, LIT);
    R(m, 'frust', [0, 0.74, 0], [0.22, 0.06, 0.22], STEEL_D);
  }),
};
