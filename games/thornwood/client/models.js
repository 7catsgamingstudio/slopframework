// Thornwood low-poly characters, built on the library's rig (Model, Humanoid,
// PartBatch in lib/slop gfx/rig.js).
//
// To add a character: subclass Humanoid (or Model), set proportions/colours in
// the constructor options, add parts in dress(), and register it in MODELS.
import { Model, Humanoid, PartBatch } from '../lib/slop/index.js';

const PI = Math.PI;

// --- heroes ----------------------------------------------------------------------------------------

class Warden extends Humanoid {
  constructor() { super({ height: 1.08, bulk: 1.35, skin: '#c99b6d', shirt: '#5f7d3a', sleeves: '#4a6130', pants: '#4b3b2a', boots: '#3a2a1c', gloves: '#6b5236', belt: '#8a6a3a' }); }
  dress() {
    const { torso, w, head } = this.dims;
    // Bark armour, leafy helm with horns, big round shield, mace.
    this.part('spine', 'box', [0, torso * 0.62, 0.02], [w * 1.12, torso * 0.55, w * 0.74], '#7a5a34');
    this.part('armL', 'ball', [0, -0.02, 0], [0.2, 0.16, 0.2], '#6e8f3c');
    this.part('armR', 'ball', [0, -0.02, 0], [0.2, 0.16, 0.2], '#6e8f3c');
    this.part('armL', 'cone', [0.05, 0.08, 0], [0.07, 0.16, 0.07], '#d8c9a3', { rot: [0, 0, -0.5] });
    this.part('armR', 'cone', [-0.05, 0.08, 0], [0.07, 0.16, 0.07], '#d8c9a3', { rot: [0, 0, 0.5] });
    this.part('head', 'ball', [0, head * 0.72, 0], [head * 1.12, head * 0.7, head * 1.12], '#5f7d3a');
    this.part('head', 'cone', [head * 0.5, head * 0.95, 0], [0.06, 0.2, 0.06], '#e8dcc0', { rot: [0, 0, -0.7] });
    this.part('head', 'cone', [-head * 0.5, head * 0.95, 0], [0.06, 0.2, 0.06], '#e8dcc0', { rot: [0, 0, 0.7] });
    this.part('head', 'box', [0, head * 0.36, head * 0.45], [head * 0.7, 0.04, 0.03], '#3a2a1c');
    this.part('handL', 'cyl', [0.06, 0, 0.06], [0.42, 0.06, 0.42], '#8a6a3a', { rot: [0, 0, PI / 2] });
    this.part('handL', 'ball', [0.1, 0, 0.06], [0.1, 0.1, 0.1], 'team');
    this.part('handR', 'box', [0, 0, 0.16], [0.05, 0.05, 0.3], '#6b5236');
    this.part('handR', 'ball', [0, 0, 0.33], [0.15, 0.15, 0.15], '#8d8d8d');
    for (let i = 0; i < 4; i++) this.part('handR', 'cone', [Math.cos(i * PI / 2) * 0.08, Math.sin(i * PI / 2) * 0.08, 0.33], [0.04, 0.09, 0.04], '#cfcfcf', { rot: [0, 0, i * PI / 2 - PI / 2] });
  }
}

class Archer extends Humanoid {
  constructor() { super({ height: 1.02, bulk: 0.92, skin: '#f0c8a0', shirt: '#b5652a', sleeves: '#8c4b1e', pants: '#4a3a2a', boots: '#2e2219', ranged: true }); }
  dress() {
    const { torso, w, head } = this.dims;
    // Hooded cape, feather, quiver, bow.
    this.part('head', 'cone', [0, head * 0.85, -0.02], [head * 1.25, head * 1.1, head * 1.25], '#7a3d16');
    this.part('head', 'box', [head * 0.32, head * 1.15, -0.05], [0.025, 0.26, 0.06], '#ffe9a8', { rot: [-0.4, 0, -0.3] });
    this.part('spine', 'box', [0, torso * 0.45, -w * 0.38], [w * 1.05, torso * 0.95, 0.04], '#7a3d16', { rot: [0.12, 0, 0] });
    this.part('spine', 'cyl', [0.08, torso * 0.7, -w * 0.5], [0.12, 0.34, 0.12], '#6b4a2a', { rot: [0.3, 0, 0.3] });
    for (let i = 0; i < 3; i++) this.part('spine', 'cone', [0.04 + i * 0.04, torso * 0.92, -w * 0.58], [0.04, 0.08, 0.04], '#e0e0e0', { rot: [0.3, 0, 0.3] });
    // Bow in the left hand: three angled staves and a string.
    this.part('handL', 'box', [0, 0, 0.04], [0.035, 0.34, 0.035], '#5a3a1e');
    this.part('handL', 'box', [0, 0.27, -0.02], [0.03, 0.24, 0.03], '#5a3a1e', { rot: [0.5, 0, 0] });
    this.part('handL', 'box', [0, -0.27, -0.02], [0.03, 0.24, 0.03], '#5a3a1e', { rot: [-0.5, 0, 0] });
    this.part('handL', 'box', [0, 0, -0.1], [0.008, 0.72, 0.008], '#eeeeee');
  }
}

class Mage extends Humanoid {
  constructor() { super({ height: 1.0, bulk: 0.95, skin: '#e8c39e', shirt: '#2f6b5a', sleeves: '#2f6b5a', pants: '#2f6b5a', boots: '#2a2a2a', gloves: '#e8c39e', belt: '#c7a24a' }); }
  dress() {
    const { torso, w, head, leg } = this.dims;
    // Robe skirt, big floppy hat, beard, staff with a glowing orb.
    this.part('hips', 'frust', [0, -leg * 0.45, 0], [w * 1.6, leg * 0.95, w * 1.4], '#2f6b5a');
    this.part('head', 'cyl', [0, head * 0.9, 0], [head * 2.1, 0.035, head * 2.1], '#3d5a2a');
    this.part('head', 'cone', [0, head * 1.4, -0.03], [head * 1.1, head * 1.5, head * 1.1], '#3d5a2a', { rot: [-0.25, 0, 0.1] });
    this.part('head', 'cone', [0, head * 0.12, head * 0.4], [head * 0.7, head * 0.8, head * 0.3], '#e8e8e8', { rot: [PI, 0, 0] });
    this.part('spine', 'box', [0, torso * 0.4, w * 0.33], [w * 0.2, torso * 0.7, 0.02], '#c7a24a');
    this.part('handR', 'box', [0, 0.12, 0.02], [0.04, 0.9, 0.04], '#6b4a2a');
    this.part('handR', 'ball', [0, 0.6, 0.02], [0.14, 0.14, 0.14], '#9dffcf', { emissive: 0.9 });
  }
}

class Druid extends Humanoid {
  constructor() { super({ height: 0.98, bulk: 0.9, skin: '#f3d2b3', shirt: '#e9f0dc', sleeves: '#cfe3b5', pants: '#7aa356', boots: '#5a7a3a', belt: '#7aa356' }); }
  dress() {
    const { torso, w, head, leg } = this.dims;
    // Flowing dress, leaf crown, long hair, flowering staff.
    this.part('hips', 'frust', [0, -leg * 0.42, 0], [w * 1.55, leg * 0.9, w * 1.35], '#a8cf7a');
    this.part('head', 'ball', [0, head * 0.6, -head * 0.12], [head * 1.12, head * 1.0, head * 1.05], '#b0643a');
    this.part('head', 'box', [0, head * 0.1, -head * 0.42], [head * 0.9, head * 1.1, 0.06], '#b0643a');
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * PI * 2;
      this.part('head', 'pyr', [Math.cos(a) * head * 0.5, head * 1.02, Math.sin(a) * head * 0.5], [0.08, 0.13, 0.04], i % 2 ? '#7ed957' : '#5fbf3f', { rot: [0, -a + PI / 2, 0] });
    }
    this.part('spine', 'box', [0, torso * 0.8, 0], [w * 1.2, 0.05, w * 0.7], '#7ed957');
    this.part('handR', 'box', [0, 0.1, 0.02], [0.035, 0.85, 0.035], '#8a6a3a');
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * PI * 2;
      this.part('handR', 'ball', [Math.cos(a) * 0.06, 0.56, 0.02 + Math.sin(a) * 0.06], [0.07, 0.05, 0.07], '#ff9ecf', { emissive: 0.4 });
    }
    this.part('handR', 'ball', [0, 0.57, 0.02], [0.06, 0.06, 0.06], '#ffe36e', { emissive: 0.8 });
  }
}

class Boar extends Humanoid {
  constructor() { super({ height: 1.06, bulk: 1.45, head: 1.15, skin: '#8a5a44', shirt: '#6b3a2a', sleeves: '#8a5a44', gloves: '#8a5a44', pants: '#4a3020', boots: '#2a1a10', eyes: true, eyeColor: '#ff3b1f', eyeGlow: 0.6 }); }
  dress() {
    const { torso, w, head } = this.dims;
    // Boar head: snout, tusks, ears, bristly mane; fur kilt; big axe.
    this.part('head', 'box', [0, head * 0.38, head * 0.5], [head * 0.55, head * 0.42, head * 0.45], '#a06c52');
    this.part('head', 'box', [0, head * 0.38, head * 0.74], [head * 0.4, head * 0.3, 0.03], '#5a3426');
    this.part('head', 'cone', [head * 0.25, head * 0.3, head * 0.62], [0.05, 0.16, 0.05], '#fff6dc', { rot: [0.3, 0, -0.5] });
    this.part('head', 'cone', [-head * 0.25, head * 0.3, head * 0.62], [0.05, 0.16, 0.05], '#fff6dc', { rot: [0.3, 0, 0.5] });
    this.part('head', 'pyr', [head * 0.38, head * 0.95, 0], [0.09, 0.14, 0.05], '#7a4a34', { rot: [0, 0, -0.5] });
    this.part('head', 'pyr', [-head * 0.38, head * 0.95, 0], [0.09, 0.14, 0.05], '#7a4a34', { rot: [0, 0, 0.5] });
    for (let i = 0; i < 4; i++) this.part('spine', 'pyr', [0, torso * (0.55 + i * 0.13), -w * 0.34], [0.12, 0.14, 0.08], '#3a2218', { rot: [-0.9, 0, 0] });
    this.part('hips', 'frust', [0, -0.08, 0], [w * 1.25, 0.2, w * 0.9], '#5a3a24');
    this.part('handR', 'box', [0, 0, 0.2], [0.05, 0.05, 0.5], '#5a3a24');
    this.part('handR', 'box', [0.1, 0, 0.42], [0.22, 0.03, 0.16], '#bfc4c9');
  }
}

class Shade extends Humanoid {
  constructor() { super({ height: 1.0, bulk: 0.95, skin: '#6b6f8a', shirt: '#2a2440', sleeves: '#1e1a30', pants: '#1e1a30', boots: '#141020', gloves: '#2a2440', eyeColor: '#c2a3ff', eyeGlow: 1.2 }); }
  dress() {
    const { torso, w, head } = this.dims;
    // Deep hood, scarf, twin glowing daggers.
    this.part('head', 'cone', [0, head * 0.8, -0.03], [head * 1.3, head * 1.3, head * 1.3], '#2a2440');
    this.part('head', 'box', [0, head * 0.25, head * 0.36], [head * 0.95, head * 0.3, head * 0.3], '#6b3fb3');
    this.part('spine', 'box', [w * 0.2, torso * 0.8, -w * 0.45], [0.08, torso * 0.9, 0.03], '#6b3fb3', { rot: [0.35, 0, 0.1] });
    for (const s of ['L', 'R']) {
      this.part('hand' + s, 'box', [0, 0, 0.1], [0.03, 0.03, 0.08], '#3a3050');
      this.part('hand' + s, 'pyr', [0, 0, 0.26], [0.06, 0.26, 0.025], '#b98cff', { rot: [PI / 2, 0, 0], emissive: 0.5 });
    }
  }
}

// --- creeps ----------------------------------------------------------------------------------------

class Footman extends Humanoid {
  constructor(team) { super({ height: 0.76, bulk: 1.05, skin: '#f0c8a0', shirt: 'team', pants: '#4a3a2a', team }); }
  dress() {
    const { head } = this.dims;
    this.part('head', 'ball', [0, head * 0.72, 0], [head * 1.08, head * 0.6, head * 1.08], '#8d8d8d');
    this.part('handL', 'cyl', [0.05, 0, 0.04], [0.28, 0.05, 0.28], 'team', { rot: [0, 0, PI / 2] });
    this.part('handR', 'box', [0, 0, 0.17], [0.035, 0.035, 0.32], '#cfd4d9');
  }
}

class Slinger extends Humanoid {
  constructor(team) { super({ height: 0.72, bulk: 0.9, skin: '#f0c8a0', shirt: 'team', pants: '#5a4a3a', ranged: true, team }); }
  dress() {
    const { head } = this.dims;
    this.part('head', 'cone', [0, head * 0.85, 0], [head * 1.2, head * 0.9, head * 1.2], 'team');
    this.part('handL', 'box', [0, 0.12, 0.03], [0.03, 0.4, 0.03], '#6b4a2a');
    this.part('handL', 'ball', [0, 0.34, 0.03], [0.07, 0.07, 0.07], '#ffd166', { emissive: 0.6 });
  }
}

// --- neutrals --------------------------------------------------------------------------------------

class Gnome extends Humanoid {
  constructor(caster) {
    super({ height: 0.62, bulk: 1.1, head: 1.35, skin: '#f2b38c', shirt: caster ? '#6b4fbf' : '#b5452a', pants: '#3f5a8a', boots: '#4a2a1a', ranged: caster, caster });
  }
  dress() {
    const { head, torso } = this.dims;
    // Tall pointy hat, white beard, big nose.
    this.part('head', 'cone', [0, head * 1.35, -0.02], [head * 1.05, head * 1.6, head * 1.05], this.o.caster ? '#3a2a7a' : '#c22f2f', { rot: [-0.18, 0, 0] });
    this.part('head', 'cone', [0, head * 0.05, head * 0.34], [head * 0.8, head * 0.9, head * 0.35], '#f4f4f4', { rot: [PI, 0, 0] });
    this.part('head', 'ball', [0, head * 0.45, head * 0.5], [head * 0.26, head * 0.24, head * 0.3], '#f09a7a');
    this.part('spine', 'box', [0, torso * 0.2, 0], [0.32, 0.05, 0.22], '#3a2a1a');
    if (this.o.caster) {
      this.part('handR', 'box', [0, 0.1, 0.02], [0.03, 0.5, 0.03], '#5a3a1e');
      this.part('handR', 'ball', [0, 0.36, 0.02], [0.09, 0.09, 0.09], '#c77dff', { emissive: 0.9 });
    } else {
      this.part('handR', 'box', [0, 0, 0.12], [0.04, 0.04, 0.22], '#5a3a1e');
      this.part('handR', 'box', [0, 0.04, 0.24], [0.14, 0.12, 0.05], '#9aa0a6');
    }
  }
}

class Spider extends Model {
  build() {
    const big = this.o.big;
    const body = big ? '#3b2f4a' : '#4a3f2f', mark = big ? '#ff4f7a' : '#e0b84a';
    this.bone('body', 'root', [0, 0.32, 0]);
    this.part('body', 'ball', [0, 0.06, -0.26], [0.5, 0.38, 0.56], body);
    this.part('body', 'ball', [0, 0.18, -0.3], [0.16, 0.1, 0.2], mark);
    this.part('body', 'ball', [0, 0, 0.1], [0.3, 0.24, 0.3], body);
    this.part('body', 'ball', [0.06, 0.04, 0.25], [0.06, 0.06, 0.06], '#ff2b2b', { emissive: 0.9 });
    this.part('body', 'ball', [-0.06, 0.04, 0.25], [0.06, 0.06, 0.06], '#ff2b2b', { emissive: 0.9 });
    this.part('body', 'cone', [0.05, -0.08, 0.26], [0.03, 0.1, 0.03], '#d8d8d8', { rot: [PI, 0, 0] });
    this.part('body', 'cone', [-0.05, -0.08, 0.26], [0.03, 0.1, 0.03], '#d8d8d8', { rot: [PI, 0, 0] });
    for (let i = 0; i < 8; i++) {
      const side = i < 4 ? 1 : -1, k = i % 4;
      const z = 0.18 - k * 0.12;
      const hip = `hip${i}`, knee = `knee${i}`;
      this.bone(hip, 'body', [side * 0.12, 0, z]);
      this.bone(knee, hip, [side * 0.3, 0.12, 0]);
      this.part(hip, 'box', [side * 0.15, 0.06, 0], [0.32, 0.045, 0.045], body, { rot: [0, 0, side * 0.4] });
      this.part(knee, 'box', [side * 0.07, -0.2, 0], [0.04, 0.42, 0.04], body, { rot: [0, 0, side * 0.35] });
    }
  }
  pose(p) {
    const walk = p.anim === 'walk';
    for (let i = 0; i < 8; i++) {
      const side = i < 4 ? 1 : -1, k = i % 4;
      const phase = (k + (side > 0 ? 0 : 1)) % 2 ? 0 : PI;
      const c = walk ? Math.sin(p.t * 14 + phase) : Math.sin(p.t * 2 + k) * 0.05;
      this.rot(`hip${i}`, 0, (k - 1.5) * 0.35 * side + c * 0.3, c > 0 ? c * 0.25 * side : 0);
    }
    if (p.anim === 'attack') this.rot('body', -0.4 * Math.sin(p.k * PI));
    if (p.anim === 'die') { this.rot('root', 0, 0, PI * Math.min(1, p.k * 2)); this.shift('root', 0, 0.3 * Math.min(1, p.k * 2), 0); }
    this.shift('body', 0, walk ? Math.abs(Math.sin(p.t * 14)) * 0.03 : Math.sin(p.t * 2) * 0.01, 0);
  }
}

class Shroom extends Model {
  build() {
    this.bone('stalk', 'root', [0, 0.22, 0]);
    this.bone('cap', 'stalk', [0, 0.28, 0]);
    this.bone('footL', 'root', [0.1, 0.05, 0]);
    this.bone('footR', 'root', [-0.1, 0.05, 0]);
    this.part('stalk', 'cyl', [0, 0.06, 0], [0.28, 0.4, 0.28], '#efe6d2');
    this.part('stalk', 'box', [0.06, 0.12, 0.13], [0.04, 0.06, 0.02], '#2a1a10');
    this.part('stalk', 'box', [-0.06, 0.12, 0.13], [0.04, 0.06, 0.02], '#2a1a10');
    this.part('cap', 'ball', [0, 0.08, 0], [0.7, 0.36, 0.7], '#d94a3a');
    for (let i = 0; i < 6; i++) {
      const a = i * 1.9;
      this.part('cap', 'ball', [Math.cos(a) * 0.2, 0.2 + (i % 2) * 0.02, Math.sin(a) * 0.2], [0.09, 0.05, 0.09], '#fff4e0');
    }
    this.part('footL', 'ball', [0, 0, 0.04], [0.12, 0.08, 0.16], '#c8b89a');
    this.part('footR', 'ball', [0, 0, 0.04], [0.12, 0.08, 0.16], '#c8b89a');
  }
  pose(p) {
    if (p.anim === 'walk') {
      const c = Math.sin(p.t * 12);
      this.shift('stalk', 0, Math.abs(c) * 0.08, 0);
      this.shift('footL', 0, Math.max(0, c) * 0.06, 0); this.shift('footR', 0, Math.max(0, -c) * 0.06, 0);
    } else this.shift('stalk', 0, Math.sin(p.t * 3) * 0.015, 0);
    if (p.anim === 'attack') this.rot('cap', 0.7 * Math.sin(p.k * PI));
    if (p.anim === 'die') { this.rot('root', -PI / 2 * Math.min(1, p.k * 2)); }
  }
}

class Dragon extends Model {
  build() {
    const scale = '#3f8a4f', belly = '#c9d98a', wing = '#2d6b3e', horn = '#efe3c2';
    this.bone('body', 'root', [0, 0.75, 0]);
    this.bone('neck', 'body', [0, 0.18, 0.45]);
    this.bone('head', 'neck', [0, 0.38, 0.22]);
    this.bone('jaw', 'head', [0, -0.06, 0.12]);
    this.bone('tail1', 'body', [0, 0.02, -0.55]);
    this.bone('tail2', 'tail1', [0, 0, -0.42]);
    this.bone('wingL', 'body', [0.25, 0.28, 0.1]);
    this.bone('wingR', 'body', [-0.25, 0.28, 0.1]);
    this.bone('tipL', 'wingL', [0.75, 0, 0]);
    this.bone('tipR', 'wingR', [-0.75, 0, 0]);
    for (const [n, x, z] of [['legFL', 0.25, 0.3], ['legFR', -0.25, 0.3], ['legBL', 0.28, -0.3], ['legBR', -0.28, -0.3]]) this.bone(n, 'body', [x, -0.15, z]);
    this.part('body', 'ball', [0, 0, 0], [0.75, 0.62, 1.15], scale);
    this.part('body', 'ball', [0, -0.12, 0.05], [0.6, 0.42, 0.9], belly);
    for (let i = 0; i < 5; i++) this.part('body', 'pyr', [0, 0.3, 0.35 - i * 0.18], [0.1, 0.16, 0.08], horn);
    this.part('neck', 'box', [0, 0.18, 0.08], [0.24, 0.45, 0.24], scale, { rot: [0.5, 0, 0] });
    this.part('head', 'box', [0, 0.02, 0.1], [0.32, 0.24, 0.42], scale);
    this.part('head', 'box', [0, 0.04, 0.34], [0.24, 0.14, 0.2], scale);
    this.part('jaw', 'box', [0, -0.03, 0.2], [0.22, 0.07, 0.36], belly);
    this.part('head', 'ball', [0.12, 0.1, 0.18], [0.07, 0.07, 0.07], '#ffd23f', { emissive: 1 });
    this.part('head', 'ball', [-0.12, 0.1, 0.18], [0.07, 0.07, 0.07], '#ffd23f', { emissive: 1 });
    this.part('head', 'cone', [0.1, 0.2, -0.08], [0.06, 0.28, 0.06], horn, { rot: [-0.9, 0, -0.2] });
    this.part('head', 'cone', [-0.1, 0.2, -0.08], [0.06, 0.28, 0.06], horn, { rot: [-0.9, 0, 0.2] });
    this.part('tail1', 'box', [0, 0, -0.2], [0.24, 0.2, 0.46], scale);
    this.part('tail2', 'box', [0, 0, -0.18], [0.14, 0.12, 0.4], scale);
    this.part('tail2', 'pyr', [0, 0, -0.44], [0.2, 0.2, 0.06], horn, { rot: [-PI / 2, 0, 0] });
    for (const s of ['L', 'R']) {
      const d = s === 'L' ? 1 : -1;
      this.part('wing' + s, 'box', [d * 0.38, 0, 0], [0.75, 0.05, 0.08], scale);
      this.part('wing' + s, 'box', [d * 0.38, 0, -0.25], [0.72, 0.02, 0.5], wing);
      this.part('tip' + s, 'box', [d * 0.3, 0, -0.2], [0.6, 0.02, 0.45], wing, { rot: [0, d * 0.3, 0] });
      this.part('tip' + s, 'box', [d * 0.3, 0, 0], [0.6, 0.04, 0.06], scale, { rot: [0, d * 0.3, 0] });
    }
    for (const n of ['legFL', 'legFR', 'legBL', 'legBR']) {
      this.part(n, 'box', [0, -0.22, 0], [0.16, 0.42, 0.18], scale);
      this.part(n, 'box', [0, -0.42, 0.06], [0.2, 0.06, 0.26], belly);
    }
  }
  pose(p) {
    const flap = Math.sin(p.t * (p.anim === 'walk' ? 6 : 2.2));
    this.rot('wingL', 0, 0, 0.25 + flap * 0.35); this.rot('wingR', 0, 0, -0.25 - flap * 0.35);
    this.rot('tipL', 0, 0, flap * 0.3); this.rot('tipR', 0, 0, -flap * 0.3);
    this.rot('tail1', 0, Math.sin(p.t * 1.7) * 0.3); this.rot('tail2', 0, Math.sin(p.t * 1.7 - 0.8) * 0.4);
    this.rot('neck', Math.sin(p.t * 1.3) * 0.06);
    if (p.anim === 'walk') {
      const c = Math.sin(p.t * 7);
      this.rot('legFL', c * 0.5); this.rot('legBR', c * 0.5); this.rot('legFR', -c * 0.5); this.rot('legBL', -c * 0.5);
    }
    if (p.anim === 'attack') {
      const k = Math.sin(p.k * PI);
      this.rot('neck', -0.5 * k); this.rot('head', 0.5 * k); this.rot('jaw', 0.6 * k);
    }
    if (p.anim === 'die') { const k = Math.min(1, p.k * 1.5); this.rot('root', 0, 0, PI / 2 * k); this.shift('root', 0, 0.2 * k, 0); }
  }
}

// --- structures ------------------------------------------------------------------------------------

class Tower extends Model {
  build() {
    this.bone('top', 'root', [0, 2.5, 0]);
    this.part('root', 'frust', [0, 0.35, 0], [1.6, 0.7, 1.6], '#8a8f86');
    this.part('root', 'cyl', [0, 1.3, 0], [1.05, 1.3, 1.05], '#9a9f94');
    for (let i = 0; i < 6; i++) { const a = i / 6 * PI * 2; this.part('root', 'box', [Math.cos(a) * 0.5, 1.3, Math.sin(a) * 0.5], [0.14, 1.32, 0.14], '#6b4a2a', { rot: [0, -a, 0] }); }
    this.part('root', 'cyl', [0, 2.05, 0], [1.3, 0.22, 1.3], '#6b4a2a');
    this.part('root', 'cone', [0, 2.55, 0], [1.5, 0.85, 1.5], 'team');
    this.part('top', 'pyr', [0, 0.55, 0], [0.32, 0.6, 0.32], 'team', { emissive: 0.8 });
    this.part('top', 'pyr', [0, 0.05, 0], [0.32, 0.4, 0.32], 'team', { emissive: 0.8, rot: [PI, 0, 0] });
  }
  pose(p) { this.rot('top', 0, p.t * 1.2); this.shift('top', 0, 0.4 + Math.sin(p.t * 2) * 0.08, 0); if (p.anim === 'die') this.shift('root', 0, -1.8 * Math.min(1, p.k), 0); }
}

class Core extends Model {
  build() {
    this.bone('crystal', 'root', [0, 2.2, 0]);
    this.part('root', 'frust', [0, 0.25, 0], [3.4, 0.5, 3.4], '#8a8f86');
    this.part('root', 'frust', [0, 0.7, 0], [2.6, 0.4, 2.6], '#a3a89c');
    for (let i = 0; i < 4; i++) { const a = i / 4 * PI * 2 + PI / 4; this.part('root', 'pyr', [Math.cos(a) * 1.1, 1.4, Math.sin(a) * 1.1], [0.35, 1.4, 0.35], '#7a6a5a', { rot: [0, -a, 0] }); }
    this.part('crystal', 'pyr', [0, 0.6, 0], [0.9, 1.4, 0.9], 'team', { emissive: 0.7 });
    this.part('crystal', 'pyr', [0, -0.4, 0], [0.9, 0.7, 0.9], 'team', { emissive: 0.7, rot: [PI, 0, 0] });
  }
  pose(p) { this.rot('crystal', 0, p.t * 0.6); this.shift('crystal', 0, Math.sin(p.t * 1.5) * 0.12, 0); if (p.anim === 'die') this.shift('crystal', 0, -2.4 * Math.min(1, p.k), 0); }
}

class Fountain extends Model {
  build() {
    this.bone('orb', 'root', [0, 1.6, 0]);
    this.part('root', 'cyl', [0, 0.15, 0], [3, 0.3, 3], '#9aa097');
    this.part('root', 'cyl', [0, 0.22, 0], [2.5, 0.3, 2.5], 'team', { emissive: 0.45 });
    this.part('root', 'cyl', [0, 0.8, 0], [0.4, 1.2, 0.4], '#b8bdb2');
    this.part('orb', 'ball', [0, 0, 0], [0.6, 0.6, 0.6], 'team', { emissive: 1 });
  }
  pose(p) { this.shift('orb', 0, Math.sin(p.t * 2) * 0.15, 0); }
}

// --- registry --------------------------------------------------------------------------------------

/** Hero looks (HEROES[i].look) → model class. */
export const HERO_MODELS = { warden: Warden, archer: Archer, mage: Mage, druid: Druid, boar: Boar, shade: Shade };

/** Shared model instances (models are stateless between draws). */
export function makeModels() {
  const heroes = {};
  for (const [k, M] of Object.entries(HERO_MODELS)) heroes[k] = new M();
  return {
    heroes,
    creeps: [new Footman(), new Slinger()],
    neutrals: {
      spiderBig: new Spider({ big: true }), spider: new Spider({}), gnome: new Gnome(false), hexer: new Gnome(true), shroom: new Shroom(), dragon: new Dragon(),
    },
    tower: new Tower(), core: new Core(), fountain: new Fountain(),
  };
}

export { PartBatch };
export { Footman, Slinger, Gnome, Spider, Shroom, Dragon, Tower, Core, Fountain, Warden, Archer, Mage, Druid, Boar, Shade };
