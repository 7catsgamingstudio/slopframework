// Muster renderer: a 2D isometric view drawn with Batch2D. The ground is
// drawn in tile space under an affine iso transform (a square tile becomes a
// diamond, a circle an ellipse); sprites from the painted atlas stand upright
// in screen space, sorted back to front.
import { T, W, H, GRASS, FOREST, ROCK, WATER, ROAD, buildMap, TEAM_COLORS, STATUS, UNITS, BUILDINGS } from './defs.js';
import { K_UNIT, K_BLDG, K_RES } from './sim.js';
import { unitScale } from './art.js';

/** Text positioned by its baseline (Batch2D's default is the top edge). */
export const txt = (b, str, x, y, o = {}) => b.text(str, x, y, { baseline: 'alphabetic', ...o });

const HALF = 32; // screen px of half a tile's width at zoom 1

export class View {
  constructor() {
    this.cx = W * T / 2; this.cy = H * T / 2; this.zoom = 1;
    this.ox = 0; this.oy = 0; // screen centre of the view
  }
  get k() { return this.zoom * HALF / T; }
  /** Zoom to fit the whole field into a w×h area centred at (ox, oy). */
  fit(w, h) { this.zoom = Math.min(w / ((W + H) * HALF), h / ((W + H) * HALF / 2)); }
  /** @returns {[number, number]} */
  toScreen(x, y) {
    const k = this.k, dx = x - this.cx, dy = y - this.cy;
    return [this.ox + (dx - dy) * k, this.oy + (dx + dy) * k / 2];
  }
  /** @returns {[number, number]} */
  toWorld(sx, sy) {
    const k = this.k, a = (sx - this.ox) / k, b = (sy - this.oy) / (k / 2);
    return [this.cx + (a + b) / 2, this.cy + (b - a) / 2];
  }
  /** Set the batch to draw in ground (milli-tile) space. */
  ground(b) {
    const k = this.k;
    b.setTransform(k, k / 2, -k, k / 2, this.ox - (this.cx - this.cy) * k, this.oy - (this.cx + this.cy) * k / 2);
  }
  clamp() {
    this.cx = Math.max(0, Math.min(W * T, this.cx));
    this.cy = Math.max(0, Math.min(H * T, this.cy));
  }
}

const TILE_COL = {
  [GRASS]: ['#4f7a3a', '#557f3e'], [FOREST]: ['#3a6232', '#3e6634'], [ROCK]: ['#6a6a5a', '#6e6e5e'],
  [WATER]: ['#2c5a8a', '#2f5e8e'], [ROAD]: ['#a89468', '#ad996c'],
};

/** Static scenery (trees on forest tiles, boulders on rock), placed once. */
let SCENERY = null;
function scenery() {
  if (SCENERY) return SCENERY;
  const map = buildMap();
  SCENERY = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const t = map.t[y * W + x], h = (x * 7 + y * 13) % 3;
    if (t === FOREST) {
      SCENERY.push({ spr: `tree_${h}`, x: x * T + 300, y: y * T + 350, s: 0.9 });
      SCENERY.push({ spr: `tree_${(h + 1) % 3}`, x: x * T + 720, y: y * T + 700, s: 0.75 });
    } else if (t === ROCK) SCENERY.push({ spr: `rock_${h % 2}`, x: x * T + 500, y: y * T + 550, s: 1.2 });
  }
  return SCENERY;
}

/** Client-side effects driven by sim events: projectiles, bursts, rings, floating text. */
export class Fx {
  constructor() { this.items = []; }
  add(o, now) { this.items.push({ t0: now, dur: 0.4, ...o }); }
  prune(now) { this.items = this.items.filter((f) => now - f.t0 < f.dur); }
}

/** Per-unit animation memory (facing). */
const FACE = new Map();

/**
 * Draw the battlefield.
 * @param {any} b Batch2D
 * @param {any} s sim state
 * @param {View} view
 * @param {{tex: any, sprites: any}} atlas
 * @param {{alpha: number, now: number, team: number, fx: Fx, hover?: any, aim?: {x: number, y: number, r: number, color: string, ok: boolean}|null, marks?: {x: number, y: number, n: number, color: string}[]}} o
 */
export function drawWorld(b, s, view, atlas, o) {
  const map = buildMap(), now = o.now, team = o.team;
  // --- ground -------------------------------------------------------------------------------------------
  b.push();
  view.ground(b);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const t = map.t[y * W + x];
    let col = TILE_COL[t][(x + y) & 1];
    b.rect(x * T, y * T, T, T, col);
    if (t === WATER) {
      const w = Math.sin(now * 1.6 + x * 0.9 + y * 0.6) * 0.5 + 0.5;
      b.rect(x * T + 150, y * T + 200 + w * 400, 500, 60, '#ffffff22', 30);
    }
  }
  // Free base sites (where Expand can put a town hall).
  for (const bs of map.bases) {
    const taken = s.ents.some((e) => e.alive && e.kind === K_BLDG && Math.abs(e.x - bs.hall[0]) < 1500 && Math.abs(e.y - bs.hall[1]) < 1500);
    if (!taken) b.ring(bs.hall[0], bs.hall[1], 1300, '#ffffff22', 40);
  }
  // Shadows and team rings under units.
  for (const e of s.ents) {
    if (!e.alive || e.kind !== K_UNIT || !shown(s, e, team)) continue;
    const [x, y] = lerpPos(e, o.alpha);
    b.circle(x, y, e.r * 0.9, e.flying ? '#00000022' : '#00000044');
    b.ring(x, y, e.r, TEAM_COLORS[e.team] + (e === o.hover ? 'ff' : '88'), e === o.hover ? 70 : 40);
  }
  if (o.marks) for (const m of o.marks) { b.circle(m.x, m.y, m.r || 600, m.color + '22'); b.ring(m.x, m.y, m.r || 600, m.color, 80); }
  if (o.aim) {
    b.circle(o.aim.x, o.aim.y, o.aim.r, (o.aim.ok ? o.aim.color : '#ff4040') + '30');
    b.ring(o.aim.x, o.aim.y, o.aim.r, o.aim.ok ? o.aim.color : '#ff4040', 70);
  }
  for (const f of o.fx.items) {
    if (f.kind !== 'ring') continue;
    const p = (now - f.t0) / f.dur;
    b.ring(f.x, f.y, f.r * (0.4 + 0.6 * p), alphaHex(f.color, 1 - p), 120);
  }
  b.pop();

  // --- sprites -------------------------------------------------------------------------------------------
  const list = [];
  for (const sc of scenery()) list.push({ d: sc.x + sc.y, sc });
  for (const e of s.ents) if (e.alive && shown(s, e, team)) { const [x, y] = lerpPos(e, o.alpha); list.push({ d: x + y + (e.flying ? 1500 : 0), e, x, y }); }
  list.sort((a, c) => a.d - c.d);
  const z = view.zoom;
  for (const it of list) {
    if (it.sc) { sprite(b, atlas, it.sc.spr, ...view.toScreen(it.sc.x, it.sc.y), z * it.sc.s, false); continue; }
    const e = it.e;
    let [sx, sy] = view.toScreen(it.x, it.y);
    if (e.kind === K_RES) {
      const sc = z * (e.type === 'gas' ? 1.1 : 0.95) * (0.55 + 0.45 * e.hp / e.maxHp);
      sprite(b, atlas, e.type === 'gas' ? 'gas' : `ore_${e.id % 3}`, sx, sy, sc, (e.id & 1) === 1);
      continue;
    }
    if (e.kind === K_BLDG) {
      const B = BUILDINGS[e.type], sc = z * e.r / (B.tier === 9 ? 760 : 1100), name = `${e.type}_${e.team}`;
      if (!e.done) {
        const p = e.prog / B.buildTicks;
        sprite(b, atlas, name, sx, sy, sc, false, '#ffffff' + Math.round(80 + 120 * p).toString(16).padStart(2, '0'));
        bar(b, sx - 40 * z, sy + 8 * z, 80 * z, Math.max(3, 5 * z), p, '#e0c060');
      } else sprite(b, atlas, name, sx, sy, sc, false);
      if (s.tick - e.hitAt < 3) { b.setBlend('add'); sprite(b, atlas, name, sx, sy, sc, false, '#ffffff40'); b.setBlend('alpha'); }
      const top = sy - 100 * sc - 8 * z;
      if (e.hp < e.maxHp || e === o.hover) bar(b, sx - 40 * z, top, 80 * z, Math.max(3, 6 * z), e.hp / e.maxHp, TEAM_COLORS[e.team]);
      if (e.queue.length) {
        const U = UNITS[e.queue[0]], p = e.prodLeft ? 1 - e.prodLeft / U.trainTicks : 0;
        bar(b, sx - 30 * z, top + 8 * z, 60 * z, Math.max(2, 4 * z), p, '#f0e8d0');
        txt(b, `${e.queue.length}`, sx + 34 * z, top + 14 * z, { size: Math.max(10, 12 * z), weight: 800, color: '#f0e8d0' });
      }
      continue;
    }
    const moving = e.x !== e.px || e.y !== e.py;
    let face = FACE.get(e.id) ?? (e.team === 0 ? 1 : -1);
    const [px] = view.toScreen(e.px, e.py), [nx] = view.toScreen(e.x, e.y);
    if (Math.abs(nx - px) > 0.05) face = nx > px ? 1 : -1;
    FACE.set(e.id, face);
    if (moving) sy -= Math.abs(Math.sin(now * 11 + e.id)) * 3 * z;
    if (e.flying) sy -= (24 + Math.sin(now * 3 + e.id) * 3) * z;
    if (s.tick - e.atkAt < 5 && e.target) {
      const t = s.byId.get(e.target);
      if (t) { const [tx, ty] = view.toScreen(t.x, t.y), L = Math.hypot(tx - sx, ty - sy) || 1, f = (5 - (s.tick - e.atkAt)) * 1.2 * z; sx += (tx - sx) / L * f; sy += (ty - sy) / L * f; }
    }
    const sc = z * unitScale(e.r);
    const hidden = e.hidden || e.st.veil > 0;
    const tint = hidden ? '#ffffff70' : e.st.stun ? '#c0b0ff' : '#ffffff';
    sprite(b, atlas, `${e.type}_${e.team}`, sx, sy, sc, face < 0, tint);
    if (s.tick - e.hitAt < 3) { b.setBlend('add'); sprite(b, atlas, `${e.type}_${e.team}`, sx, sy, sc, face < 0, '#ffffff60'); b.setBlend('alpha'); }
    const top = sy - 62 * sc;
    if (e.hp < e.maxHp || e === o.hover) bar(b, sx - 14 * z, top - 6 * z, 28 * z, Math.max(3, 4 * z), e.hp / e.maxHp, TEAM_COLORS[e.team]);
    let k = 0;
    for (const st in e.st) {
      if (!e.st[st] || st === 'veil') continue;
      b.circle(sx - 12 * z + k * 6 * z, top - 12 * z, Math.max(2, 2.5 * z), STATUS[st].color);
      k++;
    }
    if (e.st.shield) b.ring(sx, sy - 28 * sc, 26 * sc, '#ffe68088', Math.max(1, 2 * z));
    if (e.carry) b.circle(sx + 9 * z * (face < 0 ? -1 : 1), sy - 30 * sc, Math.max(2, 3.5 * z), e.carryGas ? '#d0a0ff' : '#7ee6f0');
  }

  // --- projectiles, bursts and text ----------------------------------------------------------------------------
  for (const f of o.fx.items) {
    const p = Math.min(1, (now - f.t0) / f.dur);
    if (f.kind === 'shot') {
      const [ax, ay] = view.toScreen(f.ax, f.ay), [bx, by] = view.toScreen(f.bx, f.by);
      const x = ax + (bx - ax) * p, y = ay + (by - ay) * p - Math.sin(p * Math.PI) * f.arc * z - 20 * z;
      b.circle(x, y, Math.max(1.5, f.size * z), f.color);
    } else if (f.kind === 'burst') {
      const [x, y] = view.toScreen(f.x, f.y);
      b.setBlend('add');
      b.glow(x, y - 12 * z, (10 + 26 * p) * z * f.size, alphaHex(f.color, 1 - p));
      b.setBlend('alpha');
    } else if (f.kind === 'text') {
      const [x, y] = view.toScreen(f.x, f.y);
      txt(b, f.text, x, y - 50 * z - p * 30, { size: Math.max(11, 14 * Math.min(1.2, z)), weight: 800, align: 'center', color: alphaHex(f.color, 1 - p * p) });
    }
  }
}

/** Should the viewer on `team` see this unit? Own stealthed units show faintly; enemy ones not at all. */
export function shown(s, e, team) {
  if (e.kind !== K_UNIT || team < 0 || e.team === team) return true;
  return !e.hidden;
}

function lerpPos(e, a) { return [e.px + (e.x - e.px) * a, e.py + (e.y - e.py) * a]; }

export function sprite(b, atlas, name, x, y, scale, flip, color = '#ffffff') {
  const sp = atlas.sprites[name];
  if (!sp) return;
  const w = sp.w * scale, h = sp.h * scale;
  const ax = (flip ? sp.w - sp.ax : sp.ax) * scale;
  b.image(atlas.tex, x - ax, y - sp.ay * scale, w, h, { sx: sp.x, sy: sp.y, sw: sp.w, sh: sp.h, flipX: flip, color });
}

function bar(b, x, y, w, h, f, color) {
  b.rect(x - 1, y - 1, w + 2, h + 2, '#000000aa');
  b.rect(x, y, w * Math.max(0, f), h, color);
}

export function alphaHex(hex, a) {
  const v = Math.max(0, Math.min(255, Math.round(a * 255)));
  return hex.slice(0, 7) + v.toString(16).padStart(2, '0');
}

/** Turn this tick's sim events into effects. */
export function eventsToFx(s, fx, now, team, sfx) {
  for (const ev of s.events) {
    switch (ev.k) {
      case 'atk': {
        const a = s.byId.get(ev.a);
        if (!a) break;
        if (ev.ranged) {
          const U = UNITS[a.type] || { splash: 0 };
          const siege = a.type === 'trebuchet' || a.type === 'arcanist';
          fx.add({ kind: 'shot', ax: a.x, ay: a.y, bx: ev.x, by: ev.y, arc: siege ? 60 : 10, size: siege ? 4 : 2, color: a.kind === K_BLDG ? '#ffe680' : a.tags.includes('caster') ? '#d0a0ff' : a.tags.includes('beast') ? '#c8f04a' : '#f0e8d0', dur: siege ? 0.6 : 0.25 }, now);
          if (U.splash) fx.add({ kind: 'burst', x: ev.x, y: ev.y, color: '#ffb060', size: 1.4, dur: 0.4, t0: now + 0.5 }, now);
        }
        if (sfx) sfx.hit(ev.ranged);
        break;
      }
      case 'heal': { const t = s.byId.get(ev.t); if (t) fx.add({ kind: 'burst', x: t.x, y: t.y, color: '#80ff90', size: 0.7, dur: 0.5 }, now); break; }
      case 'die': fx.add({ kind: 'burst', x: ev.x, y: ev.y, color: ev.kind === K_BLDG ? '#ffb040' : '#ff8060', size: ev.kind === K_BLDG ? 4 : 1.2, dur: ev.kind === K_BLDG ? 0.9 : 0.6 }, now); if (sfx) sfx.die(); break;
      case 'fx': {
        const col = ev.fx === 'strike' ? '#ffb040' : ev.fx === 'heal' ? '#80ff90' : (STATUS[ev.fx] || { color: '#ffffff' }).color;
        if (ev.fx === 'heal') break;
        fx.add({ kind: 'ring', x: ev.x, y: ev.y, r: ev.r || 2000, color: col, dur: 0.8 }, now);
        fx.add({ kind: 'burst', x: ev.x, y: ev.y, color: col, size: 3, dur: 0.6 }, now);
        if (sfx) sfx.boom();
        break;
      }
      case 'spawn': { const e = s.byId.get(ev.id); if (e && !e.tags.includes('worker')) fx.add({ kind: 'burst', x: e.x, y: e.y, color: TEAM_COLORS[e.team], size: 0.8, dur: 0.4 }, now); break; }
      case 'built': { const e = s.byId.get(ev.id); if (e && (ev.team === team || team < 0)) fx.add({ kind: 'text', x: e.x, y: e.y, text: `${BUILDINGS[e.type].name} ready`, color: TEAM_COLORS[ev.team], dur: 1.8 }, now); break; }
    }
  }
  fx.prune(now);
}
