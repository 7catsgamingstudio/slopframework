// Muster's low-poly models, on the library rig (Model / Humanoid / PartBatch):
// per race three army units (melee, ranged, cavalry on a mount), a worker, a
// garrison guard, and four buildings (hall, production, barracks, stores),
// plus the scenery (trees, rocks, crystals). Team colour is the 'team' part
// colour. One unit is about 1 m tall at scale 1; the world is in metres.
import { Model, Humanoid } from '../lib/slop/index.js';

const PI = Math.PI;

// --- people ----------------------------------------------------------------------------------------------

class Soldier extends Humanoid {
  dress() {
    const o = this.o, d = this.dims, hs = d.head;
    if (o.helm === 'kettle') {
      this.part('head', 'cyl', [0, hs * 0.95, 0], [hs * 1.08, hs * 0.42, hs * 1.08], o.metal);
      this.part('head', 'cyl', [0, hs * 0.76, 0], [hs * 1.6, 0.03, hs * 1.6], o.metal);
    } else if (o.helm === 'hood') {
      this.part('head', 'cone', [0, hs * 1.0, -hs * 0.08], [hs * 1.2, hs * 0.9, hs * 1.2], o.hood || 'team');
    } else if (o.helm === 'cap') {
      this.part('head', 'ball', [0, hs * 0.82, 0], [hs * 1.06, hs * 0.6, hs * 1.06], o.hood || 'team');
    } else if (o.helm === 'horns') {
      this.part('head', 'cone', [hs * 0.36, hs * 1.05, 0], [0.06, 0.22, 0.06], '#e8dcc0', { rot: [0, 0, -0.5] });
      this.part('head', 'cone', [-hs * 0.36, hs * 1.05, 0], [0.06, 0.22, 0.06], '#e8dcc0', { rot: [0, 0, 0.5] });
    } else if (o.helm === 'crown') {
      for (let i = 0; i < 5; i++) { const a = i / 5 * PI * 2; this.part('head', 'pyr', [Math.cos(a) * hs * 0.38, hs * 1.05, Math.sin(a) * hs * 0.38], [0.06, 0.16, 0.06], '#d8d0ff', { emissive: 0.6 }); }
    }
    if (o.cloak) this.part('spine', 'box', [0, d.torso * 0.45, -d.w * 0.36], [d.w * 1.1, d.torso * 1.05, 0.04], o.cloak);
    if (o.robe) this.part('hips', 'frust', [0, -d.leg * 0.45, 0], [d.w * 1.6, d.leg * 0.95, d.w * 1.4], o.robe, { rot: [PI, 0, 0] });
    if (o.thorns) for (let i = 0; i < 4; i++) this.part('spine', 'cone', [0, d.torso * (0.25 + i * 0.22), -d.w * 0.34], [0.07, 0.18, 0.07], o.thorns, { rot: [-1.1, 0, 0] });
    const W = o.weapon;
    if (W === 'spear') {
      this.part('handR', 'cyl', [0, 0.1, 0.05], [0.035, 1.15, 0.035], '#8a6a44', { rot: [PI / 2 - 0.25, 0, 0] });
      this.part('handR', 'pyr', [0, 0.25, 0.62], [0.07, 0.16, 0.07], o.metal || '#cfd6dc', { rot: [PI / 2 - 0.25, 0, 0] });
    } else if (W === 'sword') {
      this.part('handR', 'box', [0, -0.02, 0.24], [0.04, 0.04, 0.42], o.metal || '#d0d6dc', { rot: [0.35, 0, 0] });
      this.part('handR', 'box', [0, -0.02, 0.04], [0.16, 0.035, 0.035], '#6a4a2a');
    } else if (W === 'club') {
      this.part('handR', 'cyl', [0, -0.02, 0.2], [0.07, 0.4, 0.07], o.club || '#6a4a2a', { rot: [PI / 2 - 0.2, 0, 0] });
      this.part('handR', 'ball', [0, 0.03, 0.4], [0.14, 0.14, 0.14], o.club || '#6a4a2a');
    } else if (W === 'claws') {
      for (const s of ['L', 'R']) for (let i = -1; i <= 1; i++) this.part('hand' + s, 'cone', [i * 0.03, -0.06, 0.06], [0.03, 0.14, 0.03], '#efe8d0', { rot: [0.9, 0, 0] });
    } else if (W === 'crossbow') {
      this.part('handL', 'box', [0, 0, 0.12], [0.06, 0.06, 0.34], '#7a5a34', { rot: [PI / 2, 0, 0] });
      this.part('handL', 'box', [0, 0.02, 0.26], [0.42, 0.03, 0.04], '#4a3a2a', { rot: [PI / 2, 0, 0] });
    } else if (W === 'sac') {
      this.part('spine', 'ball', [0, d.torso * 0.9, -d.w * 0.45], [0.34, 0.3, 0.3], '#c8e85a', { emissive: 0.25 });
    } else if (W === 'orb') {
      this.part('handR', 'cyl', [0, 0.05, 0.04], [0.035, 0.9, 0.035], '#3a3050');
      this.part('handR', 'ball', [0, 0.52, 0.04], [0.14, 0.14, 0.14], '#b8a0ff', { emissive: 0.9 });
    } else if (W === 'pick') {
      this.part('handR', 'cyl', [0, -0.02, 0.14], [0.03, 0.34, 0.03], '#7a5a34', { rot: [PI / 2, 0, 0] });
      this.part('handR', 'box', [0, 0.06, 0.3], [0.03, 0.2, 0.04], '#9aa4ac');
    } else if (W === 'lantern') {
      this.part('handR', 'box', [0, -0.08, 0.04], [0.09, 0.12, 0.09], '#ffe7a0', { emissive: 0.9 });
    }
    if (o.shield) this.part('armL', 'cyl', [0.06, -0.18, 0.08], [0.32, 0.04, 0.32], o.shield, { rot: [PI / 2, 0, PI / 2] });
    if (o.carry) this.part('spine', 'box', [0, d.torso * 0.6, -d.w * 0.5], [0.22, 0.24, 0.14], '#8a6a44');
  }
  extraPose(p) {
    if (this.o.hunch) { this.rot('spine', this.o.hunch + (p.anim === 'walk' ? 0.08 : 0)); this.rot('head', -this.o.hunch * 0.8); }
    if (this.o.float) this.shift('root', 0, 0.12 + Math.sin(p.t * 2.5) * 0.05, 0);
    if (p.anim === 'work') {
      const k = (p.t * 2.2) % 1, sw = k < 0.5 ? -2.4 * (k / 0.5) : -2.4 + 2.9 * Math.min(1, (k - 0.5) / 0.2);
      this.rot('armR', sw, 0, -0.1); this.rot('armL', sw * 0.8, 0, 0.1); this.rot('spine', 0.25);
    }
  }
}

/** A four-legged mount with a rider on it (cavalry). */
class Rider extends Model {
  build() {
    const o = this.o, body = o.body || '#7a5a3a', legC = o.legs || body, L = o.len || 1;
    this.bone('body', 'root', [0, 0.62, 0]);
    this.bone('neck', 'body', [0, 0.1, 0.42 * L]);
    this.bone('tail', 'body', [0, 0.06, -0.45 * L]);
    for (const [n, x, z] of /** @type {[string, number, number][]} */ ([['fl', 0.15, 0.32], ['fr', -0.15, 0.32], ['bl', 0.15, -0.32], ['br', -0.15, -0.32]])) this.bone(n, 'body', [x, -0.08, z * L]);
    this.bone('seat', 'body', [0, 0.16, -0.02]);
    this.bone('rArmL', 'seat', [0.16, 0.36, 0]);
    this.bone('rArmR', 'seat', [-0.16, 0.36, 0]);
    this.part('body', o.bodyPrim || 'box', [0, 0, 0], [0.38, 0.34, 0.95 * L], body);
    this.part('body', 'box', [0, 0.14, -0.02], [0.42, 0.06, 0.4], 'team');
    this.part('neck', 'box', [0, 0.16, 0.06], [0.18, 0.4, 0.2], body, { rot: [0.5, 0, 0] });
    this.part('neck', o.headPrim || 'box', [0, 0.36, 0.2], [0.18, 0.18, 0.36], o.head || body, { rot: [0.25, 0, 0] });
    if (o.eyes) for (const s of [1, -1]) this.part('neck', 'ball', [s * 0.08, 0.42, 0.3], [0.06, 0.06, 0.06], o.eyes, { emissive: 0.9 });
    if (o.mane) this.part('neck', 'box', [0, 0.32, -0.04], [0.05, 0.36, 0.1], o.mane, { rot: [0.5, 0, 0] });
    if (o.spikes) for (let i = 0; i < 4; i++) this.part('body', 'cone', [0, 0.2, 0.3 - i * 0.22], [0.08, 0.22, 0.08], o.spikes, { rot: [-0.5, 0, 0] });
    this.part('tail', 'box', [0, -0.12, -0.08], [0.06, 0.32, 0.06], o.mane || body, { rot: [-0.5, 0, 0] });
    for (const n of ['fl', 'fr', 'bl', 'br']) {
      this.part(n, 'box', [0, -0.24, 0], [0.1, 0.48, 0.12], legC);
      this.part(n, 'box', [0, -0.47, 0.02], [0.12, 0.06, 0.15], o.hoof || '#2a2018');
    }
    // The rider.
    const r = o.rider || {};
    this.part('seat', 'box', [0, 0.18, 0], [0.28, 0.36, 0.2], r.shirt || 'team');
    this.part('seat', 'ball', [0, 0.47, 0], [0.22, 0.23, 0.22], r.skin || '#f1c27d');
    if (r.helm) this.part('seat', 'cone', [0, 0.62, 0], [0.24, 0.2, 0.24], r.helm);
    if (r.hood) this.part('seat', 'cone', [0, 0.6, -0.02], [0.28, 0.28, 0.28], r.hood);
    if (r.glow) for (const s of [1, -1]) this.part('seat', 'ball', [s * 0.05, 0.49, 0.1], [0.05, 0.05, 0.03], r.glow, { emissive: 1 });
    for (const s of ['L', 'R']) this.part('rArm' + s, 'box', [0, -0.13, 0], [0.08, 0.28, 0.08], r.shirt || 'team');
    for (const s of [1, -1]) this.part('seat', 'box', [s * 0.17, -0.02, 0.04], [0.09, 0.1, 0.26], r.pants || '#4a3a2a');
    if (r.lance) {
      this.part('rArmR', 'cyl', [0, -0.24, 0.42], [0.04, 1.3, 0.04], '#8a6a44', { rot: [PI / 2 - 0.12, 0, 0] });
      this.part('rArmR', 'pyr', [0, -0.16, 1.08], [0.07, 0.16, 0.07], '#d0d6dc', { rot: [PI / 2 - 0.12, 0, 0] });
    }
    if (r.blade) this.part('rArmR', 'box', [0, -0.28, 0.2], [0.04, 0.04, 0.5], r.blade, { rot: [0.3, 0, 0], emissive: r.bladeGlow || 0 });
  }
  pose(p) {
    const t = p.t;
    if (p.anim === 'walk') {
      const c = Math.sin(t * 11), bob = Math.abs(Math.cos(t * 11)) * 0.05;
      this.rot('fl', c * 0.6); this.rot('br', c * 0.6); this.rot('fr', -c * 0.6); this.rot('bl', -c * 0.6);
      this.shift('body', 0, bob, 0); this.rot('neck', c * 0.08); this.rot('tail', 0.3 + c * 0.2);
    } else { this.rot('neck', Math.sin(t * 1.5) * 0.05); this.rot('tail', 0.25 + Math.sin(t * 2) * 0.1); }
    if (this.o.float) this.shift('body', 0, 0.1 + Math.sin(t * 2.4) * 0.05, 0);
    if (p.anim === 'attack') {
      const k = Math.sin(p.k * PI);
      this.rot('rArmR', -0.6 - 1.2 * k); this.rot('body', -0.15 * k); this.rot('fl', -0.6 * k); this.rot('fr', -0.6 * k);
    }
    if (p.anim === 'die') { const k = Math.min(1, p.k * 1.5); this.rot('root', 0, 0, PI / 2 * k); this.shift('root', 0, 0.1 * k, 0); }
  }
}

/** A small beast (the Brood's drones and thornlings run on four legs). */
class Beast extends Model {
  build() {
    const o = this.o, body = o.body || '#5a8a3a', s = o.size || 1;
    this.bone('body', 'root', [0, 0.3 * s, 0]);
    this.bone('head', 'body', [0, 0.05 * s, 0.24 * s]);
    for (const [n, x, z] of /** @type {[string, number, number][]} */ ([['fl', 0.12, 0.14], ['fr', -0.12, 0.14], ['bl', 0.12, -0.14], ['br', -0.12, -0.14]])) this.bone(n, 'body', [x * s, -0.04 * s, z * s]);
    this.part('body', 'ball', [0, 0, 0], [0.36 * s, 0.28 * s, 0.5 * s], body);
    this.part('body', 'ball', [0, 0.1 * s, -0.02 * s], [0.26 * s, 0.12 * s, 0.34 * s], 'team');
    this.part('head', 'ball', [0, 0.02 * s, 0.06 * s], [0.24 * s, 0.2 * s, 0.26 * s], o.headC || body);
    for (const x of [1, -1]) this.part('head', 'ball', [x * 0.07 * s, 0.07 * s, 0.16 * s], [0.06 * s, 0.06 * s, 0.04 * s], o.eyes || '#ffd23f', { emissive: 0.8 });
    if (o.mandibles) for (const x of [1, -1]) this.part('head', 'cone', [x * 0.06 * s, -0.04 * s, 0.2 * s], [0.04 * s, 0.14 * s, 0.04 * s], '#efe8d0', { rot: [1.4, 0, -x * 0.4] });
    if (o.spikes) for (let i = 0; i < 3; i++) this.part('body', 'cone', [0, 0.16 * s, (0.12 - i * 0.12) * s], [0.07 * s, 0.18 * s, 0.07 * s], o.spikes, { rot: [-0.5, 0, 0] });
    if (o.carry) this.part('body', 'ball', [0, 0.2 * s, -0.08 * s], [0.12, 0.1, 0.12], '#7ee6f0', { emissive: 0.6 });
    for (const n of ['fl', 'fr', 'bl', 'br']) this.part(n, 'box', [0, -0.12 * s, 0], [0.06 * s, 0.24 * s, 0.06 * s], o.legs || '#3a5a2a');
  }
  pose(p) {
    const t = p.t;
    if (p.anim === 'walk') {
      const c = Math.sin(t * 16);
      this.rot('fl', c * 0.7); this.rot('br', c * 0.7); this.rot('fr', -c * 0.7); this.rot('bl', -c * 0.7);
      this.shift('body', 0, Math.abs(c) * 0.03, 0);
    }
    if (p.anim === 'attack') { const k = Math.sin(p.k * PI); this.rot('body', -0.5 * k); this.shift('body', 0, 0.08 * k, 0.12 * k); }
    if (p.anim === 'work') { const k = Math.sin(t * 12); this.rot('head', 0.3 + k * 0.25); this.rot('body', 0.15); }
    if (p.anim === 'die') { const k = Math.min(1, p.k * 1.5); this.rot('root', 0, 0, PI * k * 0.9); this.shift('root', 0, 0.2 * k, 0); }
  }
}

// --- buildings ---------------------------------------------------------------------------------------------

class Building extends Model {
  build() { this.o.make(this); }
  pose(p) { if (p.anim === 'die') { this.shift('root', 0, -p.k * 0.8, 0); this.rot('root', p.k * 0.15, 0, p.k * 0.1); } }
}
const B = (make) => new Building({ make });

const STONE = '#a8a092', STONE_D = '#7e776c', WOOD = '#8a6a44', ROOF = '#6a3a2a', PLANK = '#b08a5a';
const LEGION_BUILDINGS = {
  hall: B((m) => {
    m.part('root', 'box', [0, 0.1, 0], [3.0, 0.2, 2.6], STONE_D);
    m.part('root', 'box', [0, 0.85, 0], [2.6, 1.3, 2.0], STONE);
    m.part('root', 'pyr', [0, 2.05, 0], [3.3, 1.1, 2.6], ROOF, { rot: [0, PI / 4, 0] });
    m.part('root', 'box', [0.85, 1.55, -0.55], [0.6, 2.9, 0.6], STONE_D);
    m.part('root', 'pyr', [0.85, 3.25, -0.55], [0.8, 0.6, 0.8], ROOF, { rot: [0, PI / 4, 0] });
    m.part('root', 'box', [0, 0.55, 1.02], [0.6, 0.85, 0.06], '#3a2a1a');
    m.part('root', 'box', [0.85, 3.7, -0.55], [0.03, 0.6, 0.03], '#3a2a1a');
    m.part('root', 'box', [0.85 + 0.2, 3.85, -0.55], [0.4, 0.26, 0.02], 'team');
  }),
  production: B((m) => {
    m.part('root', 'box', [0, 0.5, 0], [1.5, 1.0, 1.3], PLANK);
    m.part('root', 'pyr', [0, 1.3, 0], [1.9, 0.7, 1.7], ROOF, { rot: [0, PI / 4, 0] });
    m.part('root', 'box', [0.45, 1.5, 0.2], [0.22, 0.6, 0.22], STONE_D);
    m.part('root', 'box', [0, 0.35, 0.66], [0.36, 0.7, 0.04], '#3a2a1a');
    m.part('root', 'box', [0, 0.95, 0.66], [1.5, 0.08, 0.06], 'team');
  }),
  barracks: B((m) => {
    m.part('root', 'box', [0, 0.6, 0], [1.7, 1.2, 1.5], STONE);
    for (let i = 0; i < 4; i++) for (const [x, z] of [[-0.75 + i * 0.5, 0.75], [-0.75 + i * 0.5, -0.75]]) m.part('root', 'box', [x, 1.3, z], [0.22, 0.24, 0.12], STONE_D);
    m.part('root', 'box', [0, 0.45, 0.76], [0.5, 0.9, 0.04], '#3a2a1a');
    m.part('root', 'box', [0.5, 1.7, 0], [0.03, 0.9, 0.03], '#3a2a1a');
    m.part('root', 'box', [0.5 + 0.18, 1.95, 0], [0.36, 0.3, 0.02], 'team');
  }),
  store: B((m) => {
    m.part('root', 'box', [0, 0.16, 0], [0.36, 0.32, 0.36], WOOD);
    m.part('root', 'box', [0, 0.33, 0], [0.38, 0.03, 0.38], '#5a4028');
  }),
};
const ORGANIC = '#6a7a3a', FLESH = '#8a5a6a', BARK = '#5a4632';
const BROOD_BUILDINGS = {
  hall: B((m) => {
    m.part('root', 'ball', [0, 0.6, 0], [3.0, 2.0, 2.8], ORGANIC);
    m.part('root', 'ball', [0.6, 1.5, 0.3], [1.4, 1.6, 1.4], '#7a8a44');
    m.part('root', 'cone', [0.6, 2.6, 0.3], [0.7, 1.0, 0.7], '#7a8a44');
    m.part('root', 'ball', [-0.2, 0.4, 1.3], [0.8, 0.6, 0.3], '#2a1a14');
    for (let i = 0; i < 6; i++) { const a = i / 6 * PI * 2; m.part('root', 'ball', [Math.cos(a) * 1.25, 0.9 + (i % 2) * 0.4, Math.sin(a) * 1.15], [0.34, 0.34, 0.34], 'team', { emissive: 0.35 }); }
  }),
  production: B((m) => {
    m.part('root', 'cyl', [0, 0.5, 0], [0.36, 1.0, 0.36], BARK);
    m.part('root', 'ball', [0, 1.3, 0], [1.6, 1.0, 1.6], '#4a8a3a');
    m.part('root', 'ball', [0.4, 1.0, 0.3], [0.9, 0.7, 0.9], '#5a9a44');
    for (let i = 0; i < 3; i++) m.part('root', 'ball', [Math.cos(i * 2.1) * 0.6, 0.9, Math.sin(i * 2.1) * 0.6], [0.2, 0.2, 0.2], 'team', { emissive: 0.4 });
  }),
  barracks: B((m) => {
    m.part('root', 'cyl', [0, 0.15, 0], [1.8, 0.3, 1.8], FLESH);
    m.part('root', 'cyl', [0, 0.18, 0], [1.2, 0.32, 1.2], '#2a1a14');
    for (let i = 0; i < 7; i++) { const a = i / 7 * PI * 2; m.part('root', 'cone', [Math.cos(a) * 0.8, 0.6, Math.sin(a) * 0.8], [0.18, 0.9, 0.18], '#d8d0a0', { rot: [Math.sin(a) * 0.3, 0, -Math.cos(a) * 0.3] }); }
    m.part('root', 'ball', [0, 0.36, 0], [0.6, 0.3, 0.6], 'team', { emissive: 0.3 });
  }),
  store: B((m) => {
    m.part('root', 'ball', [0, 0.18, 0], [0.36, 0.36, 0.36], '#c8b86a');
    m.part('root', 'ball', [0, 0.36, 0], [0.12, 0.08, 0.12], 'team');
  }),
};
const DARK = '#3a3450', DARK2 = '#4a4466', GLOW = '#b8a0ff';
const COURT_BUILDINGS = {
  hall: B((m) => {
    m.part('root', 'cyl', [0, 0.12, 0], [3.2, 0.24, 3.2], DARK);
    for (let i = 0; i < 6; i++) { const a = i / 6 * PI * 2; m.part('root', 'box', [Math.cos(a) * 1.25, 1.0, Math.sin(a) * 1.25], [0.26, 1.8, 0.26], DARK2); }
    m.part('root', 'cyl', [0, 1.95, 0], [2.9, 0.18, 2.9], DARK);
    m.part('root', 'pyr', [0, 2.8, 0], [1.3, 1.6, 1.3], DARK2);
    m.part('root', 'ball', [0, 1.1, 0], [0.8, 0.8, 0.8], GLOW, { emissive: 1 });
    m.part('root', 'ball', [0, 3.75, 0], [0.32, 0.32, 0.32], 'team', { emissive: 0.8 });
  }),
  production: B((m) => {
    m.part('root', 'box', [0, 0.6, 0], [1.4, 1.2, 1.2], DARK2);
    m.part('root', 'frust', [0, 1.45, 0], [1.5, 0.5, 1.3], DARK);
    m.part('root', 'box', [0, 0.6, 0.61], [0.3, 0.7, 0.04], GLOW, { emissive: 0.8 });
    m.part('root', 'box', [0, 1.8, 0], [0.2, 0.3, 0.2], 'team', { emissive: 0.5 });
  }),
  barracks: B((m) => {
    m.part('root', 'box', [0, 0.45, 0], [1.6, 0.9, 1.4], DARK);
    m.part('root', 'box', [0.45, 1.3, -0.3], [0.34, 1.0, 0.34], DARK2);
    m.part('root', 'ball', [0.45, 1.85, -0.3], [0.3, 0.3, 0.3], '#ff9a5a', { emissive: 1 });
    m.part('root', 'box', [-0.3, 0.95, 0.3], [0.6, 0.1, 0.4], '#8a8a9a');
    m.part('root', 'box', [0, 0.9, 0.71], [1.6, 0.1, 0.04], 'team');
  }),
  store: B((m) => {
    m.part('root', 'box', [0, 0.04, 0], [0.32, 0.08, 0.32], DARK);
    m.part('root', 'box', [0, 0.28, 0], [0.14, 0.42, 0.14], DARK2);
    m.part('root', 'ball', [0, 0.54, 0], [0.16, 0.16, 0.16], 'team', { emissive: 0.7 });
  }),
};

// --- the races ---------------------------------------------------------------------------------------------

const LEGION_METAL = '#b8c0c8';
/** RACE_MODELS[race]: {units: [melee, ranged, cav], worker, carrier (a worker carrying), garrison, buildings, scale}. */
export const RACE_MODELS = [
  {
    units: [
      new Soldier({ height: 1, bulk: 1.05, helm: 'kettle', metal: LEGION_METAL, weapon: 'spear', shield: 'team', pants: '#4a4a52', boots: '#2a2a2a' }),
      new Soldier({ height: 0.98, helm: 'cap', hood: '#6a5040', weapon: 'crossbow', ranged: true, cloak: 'team', pants: '#5b4636' }),
      new Rider({ body: '#8a6440', mane: '#3a2a1a', rider: { shirt: 'team', helm: LEGION_METAL, lance: true, pants: '#4a4a52' } }),
    ],
    worker: new Soldier({ height: 0.9, helm: 'cap', hood: '#8a7a5a', weapon: 'pick', shirt: '#9a8a6a', sleeves: 'team' }),
    carrier: new Soldier({ height: 0.9, helm: 'cap', hood: '#8a7a5a', weapon: 'pick', shirt: '#9a8a6a', sleeves: 'team', carry: true }),
    garrison: new Soldier({ height: 1.05, bulk: 1.15, helm: 'kettle', metal: '#8a929a', weapon: 'sword', shield: '#8a929a', shirt: '#6a6a72', sleeves: 'team' }),
    buildings: LEGION_BUILDINGS,
  },
  {
    units: [
      new Soldier({ height: 0.85, bulk: 1.1, head: 1.15, skin: '#6a9a3a', shirt: '#5a8a34', pants: '#4a6a2a', boots: '#3a4a22', sleeves: '#6a9a3a', gloves: '#6a9a3a', weapon: 'claws', thorns: 'team', hunch: 0.35, eyeGlow: 0.8, eyeColor: '#ffd23f', helm: 'horns' }),
      new Soldier({ height: 0.95, bulk: 1.2, head: 1.1, skin: '#7aa04a', shirt: 'team', pants: '#4a6a2a', boots: '#3a4a22', sleeves: '#7aa04a', gloves: '#7aa04a', weapon: 'sac', ranged: true, hunch: 0.2, eyeGlow: 0.8, eyeColor: '#c8ff5a' }),
      new Rider({ len: 1.15, body: '#4a6a2a', legs: '#3a4a22', hoof: '#2a2018', head: '#5a7a34', eyes: '#ffd23f', spikes: 'team', headPrim: 'ball', rider: { shirt: '#5a8a34', skin: '#6a9a3a', pants: '#4a6a2a', blade: '#efe8d0' } }),
    ],
    worker: new Beast({ size: 0.9, body: '#8a9a4a', mandibles: true }),
    carrier: new Beast({ size: 0.9, body: '#8a9a4a', mandibles: true, carry: true }),
    garrison: new Beast({ size: 1.5, body: '#4a6a2a', spikes: 'team', mandibles: true, eyes: '#ff6a3a' }),
    buildings: BROOD_BUILDINGS,
  },
  {
    units: [
      new Soldier({ height: 1.02, bulk: 1.1, skin: '#8a8aa0', shirt: '#4a4466', pants: '#3a3450', boots: '#2a2438', sleeves: '#5a5478', gloves: '#6a6a80', weapon: 'club', club: '#5a5478', shield: 'team', eyeGlow: 1, eyeColor: '#b8a0ff' }),
      new Soldier({ height: 1.05, skin: '#a8a8c0', shirt: 'team', robe: '#3a3450', weapon: 'orb', helm: 'hood', hood: '#4a4466', eyeGlow: 1, eyeColor: '#d8d0ff', float: true }),
      new Rider({ body: '#2a2438', legs: '#3a3450', mane: '#8a7aff', head: '#3a3450', eyes: '#b8a0ff', float: true, rider: { shirt: 'team', skin: '#6a6a80', hood: '#2a2438', glow: '#d8d0ff', blade: '#b8a0ff', bladeGlow: 0.9 } }),
    ],
    worker: new Soldier({ height: 0.9, skin: '#a8a8c0', shirt: '#5a5478', robe: '#4a4466', helm: 'hood', hood: 'team', weapon: 'lantern', eyeGlow: 1, eyeColor: '#d8d0ff' }),
    carrier: new Soldier({ height: 0.9, skin: '#a8a8c0', shirt: '#5a5478', robe: '#4a4466', helm: 'hood', hood: 'team', weapon: 'lantern', carry: true, eyeGlow: 1, eyeColor: '#d8d0ff' }),
    garrison: new Soldier({ height: 1.2, bulk: 1.3, skin: '#6a6a80', shirt: '#3a3450', sleeves: '#4a4466', weapon: 'sword', metal: '#b8a0ff', helm: 'crown', shield: 'team', eyeGlow: 1, eyeColor: '#b8a0ff' }),
    buildings: COURT_BUILDINGS,
  },
];

// --- scenery ---------------------------------------------------------------------------------------------

const prop = (make) => new Building({ make });
export const SCENERY = {
  tree: prop((m) => {
    m.part('root', 'cyl', [0, 0.45, 0], [0.18, 0.9, 0.18], '#5a4030');
    m.part('root', 'cone', [0, 1.3, 0], [1.1, 1.2, 1.1], '#2f5a2a');
    m.part('root', 'cone', [0, 1.9, 0], [0.8, 1.0, 0.8], '#376a30');
  }),
  oak: prop((m) => {
    m.part('root', 'cyl', [0, 0.5, 0], [0.22, 1.0, 0.22], '#5a4030');
    m.part('root', 'ball', [0, 1.4, 0], [1.4, 1.1, 1.4], '#3f7030');
    m.part('root', 'ball', [0.3, 1.75, 0.2], [0.8, 0.7, 0.8], '#4a7a36');
  }),
  rock: prop((m) => {
    m.part('root', 'ball', [0, 0.15, 0], [1, 0.7, 0.85], '#8a8478');
    m.part('root', 'ball', [0.3, 0.1, 0.2], [0.5, 0.4, 0.5], '#9a9488');
  }),
  tuft: prop((m) => {
    for (let i = 0; i < 3; i++) m.part('root', 'cone', [Math.cos(i * 2.1) * 0.06, 0.1, Math.sin(i * 2.1) * 0.06], [0.06, 0.22, 0.06], '#6a9a40', { rot: [Math.sin(i * 2.1) * 0.3, 0, Math.cos(i * 2.1) * 0.3] });
  }),
  pebble: prop((m) => { m.part('root', 'ball', [0, 0.03, 0], [0.16, 0.09, 0.13], '#9a9488'); }),
  crystal: prop((m) => {
    m.part('root', 'pyr', [0, 0.35, 0], [0.32, 0.8, 0.32], '#5fd0e0', { emissive: 0.45 });
    m.part('root', 'pyr', [0.16, 0.22, 0.08], [0.18, 0.46, 0.18], '#7ee6f0', { rot: [0, 0, -0.4], emissive: 0.45 });
    m.part('root', 'pyr', [-0.14, 0.18, -0.06], [0.16, 0.38, 0.16], '#4ab8d0', { rot: [0.3, 0, 0.4], emissive: 0.45 });
  }),
  rubble: prop((m) => {
    for (let i = 0; i < 5; i++) m.part('root', 'box', [Math.cos(i * 1.3) * 0.4, 0.08, Math.sin(i * 1.7) * 0.35], [0.3, 0.16, 0.25], '#6a645a', { rot: [0, i, 0.2] });
  }),
  flag: prop((m) => {
    m.part('root', 'cyl', [0, 0.6, 0], [0.04, 1.2, 0.04], '#3a2a1a');
    m.part('root', 'box', [0.18, 1.05, 0], [0.36, 0.24, 0.02], 'team');
  }),
};
