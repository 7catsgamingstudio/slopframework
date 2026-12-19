// Muster renderer: a 2D isometric view drawn with Batch2D. The hex ground and
// the fog of war are painted into canvas textures (redrawn only when the map
// or what the viewer sees changes) and drawn under the iso transform; sprites
// from the painted atlas stand upright in screen space, sorted back to front.
// What it draws comes from the display layer (display.js) and, for a player,
// only what their side can see: fogged hexes are dark and show what was last
// seen there.
import { T, HEX, TEAM_COLORS, RACE_ART, TYPE_NAMES, ECON } from './defs.js';
import { P_RESOLVE, targetOf } from './sim.js';
import { unitScale } from './art.js';
import { UNITS } from './defs.js';

/** Text positioned by its baseline (Batch2D's default is the top edge). */
export const txt = (b, str, x, y, o = {}) => b.text(str, x, y, { baseline: 'alphabetic', ...o });

const HALF = 32; // screen px per 1000 world units (half a tile) at zoom 1
const R = HEX;

export class View {
  constructor() {
    this.cx = 0; this.cy = 0; this.zoom = 1;
    this.ox = 0; this.oy = 0; // screen centre of the view
    this.bounds = [-20000, -20000, 20000, 20000];
  }
  get k() { return this.zoom * HALF / T; }
  /** Zoom to fit the bounds into a w×h area. */
  fit(w, h) {
    const [x0, y0, x1, y1] = this.bounds;
    this.cx = (x0 + x1) / 2; this.cy = (y0 + y1) / 2;
    // The iso box of the bounds' corners.
    const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [(x - y), (x + y) / 2]);
    const sw = Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0]));
    const sh = Math.max(...pts.map((p) => p[1])) - Math.min(...pts.map((p) => p[1]));
    this.zoom = Math.min(w / sw, h / sh) * T / HALF;
  }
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
  /** Set the batch to draw in ground (world) space. */
  ground(b) {
    const k = this.k;
    b.setTransform(k, k / 2, -k, k / 2, this.ox - (this.cx - this.cy) * k, this.oy - (this.cx + this.cy) * k / 2);
  }
  clamp() {
    const [x0, y0, x1, y1] = this.bounds;
    this.cx = Math.max(x0, Math.min(x1, this.cx));
    this.cy = Math.max(y0, Math.min(y1, this.cy));
  }
}

/** Client-side effects: projectiles, bursts, rings, floating text (world positions). */
export class Fx {
  constructor() { this.items = []; }
  add(o, now) { this.items.push({ t0: now, dur: 0.4, ...o }); }
  prune(now) { this.items = this.items.filter((f) => now - f.t0 < f.dur); }
}

// --- the ground and the fog, as textures ------------------------------------------------------------------------

const KIND_COL = { main: ['#5f8a45', '#6a9550'], res: ['#557f3e', '#5f8848'], rich: ['#6b8f3a', '#789a44'], plain: ['#4f7a3a', '#567f40'], forest: ['#3a6232', '#41683a'] };
const PX = 40; // world units per texture pixel

function hexPath(g, x, y, r) {
  g.beginPath();
  for (let i = 0; i < 6; i++) { const a = Math.PI / 180 * (60 * i - 90); const px = x + r * Math.cos(a), py = y + r * Math.sin(a); if (i) g.lineTo(px, py); else g.moveTo(px, py); }
  g.closePath();
}

/** Bounds of a map in world units. */
export function mapBounds(geo) {
  const xs = geo.centre.map((c) => c[0]), ys = geo.centre.map((c) => c[1]);
  return [Math.min(...xs) - R * 1.1, Math.min(...ys) - R * 1.1, Math.max(...xs) + R * 1.1, Math.max(...ys) + R * 1.1];
}

const GROUND = new Map();
function groundCanvas(geo) {
  if (GROUND.has(geo)) return GROUND.get(geo);
  const [x0, y0, x1, y1] = mapBounds(geo);
  const cv = document.createElement('canvas');
  cv.width = Math.ceil((x1 - x0) / PX); cv.height = Math.ceil((y1 - y0) / PX);
  const g = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
  const P = ([x, y]) => [(x - x0) / PX, (y - y0) / PX], r = R / PX;
  // Roads first (under the hexes' edges), then the hexes, then the roads again where they cross the middles.
  const M = geo.M;
  for (const h of M.hexes) {
    const [x, y] = P(geo.centre[h.id]);
    const [c0, c1] = KIND_COL[h.kind];
    hexPath(g, x, y, r * 0.985);
    const gr = g.createRadialGradient(x, y - r * 0.3, r * 0.1, x, y, r);
    gr.addColorStop(0, c1); gr.addColorStop(1, c0);
    g.fillStyle = gr; g.fill();
    g.lineWidth = r * 0.04; g.strokeStyle = '#00000055'; g.stroke();
    // Texture: speckles.
    for (let i = 0; i < 60; i++) {
      const a = (i * 2.399) % (Math.PI * 2), d = r * 0.85 * Math.sqrt((i * 0.618) % 1);
      g.fillStyle = i % 3 ? '#ffffff0c' : '#0000000f';
      g.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.9, r * 0.05, r * 0.03);
    }
  }
  g.lineCap = 'round';
  for (const h of M.hexes) for (const n of h.nb) {
    if (n < h.id) continue;
    const [ax, ay] = P(geo.centre[h.id]), [bx, by] = P(geo.centre[n]);
    g.strokeStyle = '#b8a27088'; g.lineWidth = r * 0.14;
    g.beginPath(); g.moveTo(ax, ay + r * 0.2); g.lineTo(bx, by + r * 0.2); g.stroke();
  }
  const out = { cv, x0, y0, w: cv.width * PX, h: cv.height * PX, tex: null };
  GROUND.set(geo, out);
  return out;
}

const FOG = { key: '', cv: null, tex: null };
function fogCanvas(s, geo, team) {
  const key = `${geo.M.index}:${team}:${s.vis[team] ? s.vis[team].join('') : ''}:${s.hexes.map((h) => h.base).join(',')}`;
  const gc = groundCanvas(geo);
  if (FOG.key === key && FOG.cv) return FOG;
  if (!FOG.cv) FOG.cv = document.createElement('canvas');
  const cv = FOG.cv;
  cv.width = gc.cv.width; cv.height = gc.cv.height;
  const g = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
  g.clearRect(0, 0, cv.width, cv.height);
  const r = R / PX;
  for (const h of geo.M.hexes) {
    const x = (geo.centre[h.id][0] - gc.x0) / PX, y = (geo.centre[h.id][1] - gc.y0) / PX;
    if (team >= 0 && !s.vis[team][h.id]) { hexPath(g, x, y, r); g.fillStyle = '#06080ea0'; g.fill(); }
    const base = s.hexes[h.id].base;
    if (base >= 0 && (team < 0 || base === team || s.vis[team][h.id])) { hexPath(g, x, y, r * 0.93); g.lineWidth = r * 0.05; g.strokeStyle = TEAM_COLORS[base] + 'aa'; g.stroke(); }
  }
  FOG.key = key;
  FOG.dirty = true;
  return FOG;
}

/** Static scenery per hex: trees in forests, boulders on plains. */
const SCENERY = new Map();
function scenery(geo) {
  if (SCENERY.has(geo)) return SCENERY.get(geo);
  const out = [];
  for (const h of geo.M.hexes) {
    const [x, y] = geo.centre[h.id];
    for (let i = 0; i < (h.kind === 'forest' ? 11 : h.kind === 'plain' ? 3 : 0); i++) {
      const a = (i * 2.399 + h.id) % (Math.PI * 2), d = R * (0.25 + 0.55 * ((i * 0.618 + h.id * 0.1) % 1));
      out.push({ spr: h.kind === 'forest' ? `tree_${i % 3}` : `rock_${i % 2}`, x: x + Math.cos(a) * d, y: y + Math.sin(a) * d * 0.85, s: h.kind === 'forest' ? 1.0 : 1.2 });
    }
  }
  SCENERY.set(geo, out);
  return out;
}

const seeHex = (s, team, z) => team < 0 || s.vis[team][z];

/**
 * Draw the battlefield.
 * @param {any} b Batch2D
 * @param {any} s sim state
 * @param {View} view
 * @param {{tex: any, sprites: any, gl: any, Texture: any}} atlas
 * @param {{now: number, team: number, fx: Fx, disp: any, hover?: number}} o  team: whose fog applies (-1: none). hover: a hex id or -1.
 */
export function drawWorld(b, s, view, atlas, o) {
  const disp = o.disp, geo = disp.geo, now = o.now, team = o.team, zm = view.zoom;
  const gc = groundCanvas(geo);
  if (!gc.tex) gc.tex = new atlas.Texture(atlas.gl, gc.cv);
  const fog = fogCanvas(s, geo, team);
  if (!fog.tex) { fog.tex = new atlas.Texture(atlas.gl, fog.cv); fog.dirty = false; }
  else if (fog.dirty) { fog.tex.update(fog.cv); fog.dirty = false; }
  // --- ground ---------------------------------------------------------------------------------------------------
  b.push();
  view.ground(b);
  b.image(gc.tex, gc.x0, gc.y0, gc.w, gc.h);
  if (o.hover >= 0) {
    const [x, y] = geo.centre[o.hover];
    b.circle(x, y, R * 0.8, '#ffffff10');
  }
  // Where your army goes next round (your stance).
  for (const h of s.hexes) {
    for (let t = 0; t < 2; t++) {
      if (team >= 0 && t !== team) continue;
      if (!h.p[t].army.some((n) => n)) continue;
      const goal = targetOf(s, t, h.id);
      if (goal === h.id) continue;
      const nx = geo.M.next[h.id][goal], [ax, ay] = geo.centre[h.id], [bx, by] = geo.centre[nx];
      const k = 0.62, ex = ax + (bx - ax) * k, ey = ay + (by - ay) * k;
      b.line(ax, ay + R * 0.25, ex, ey + R * 0.25, TEAM_COLORS[t] + '99', R * 0.05);
      b.circle(ex, ey + R * 0.25, R * 0.07, TEAM_COLORS[t] + 'cc');
    }
  }
  for (const f of o.fx.items) {
    if (f.kind !== 'ring' || now < f.t0) continue;
    const p = (now - f.t0) / f.dur;
    b.ring(f.x, f.y, f.r * (0.4 + 0.6 * p), alphaHex(f.color, 1 - p), 120);
  }
  b.image(fog.tex, gc.x0, gc.y0, gc.w, gc.h);
  b.pop();

  // --- sprites -------------------------------------------------------------------------------------------
  /** @type {any[]} */
  const list = [];
  for (const sc of scenery(geo)) list.push({ d: sc.x + sc.y, spr: sc.spr, x: sc.x, y: sc.y, s: sc.s });
  const M = geo.M;
  for (const h of s.hexes) {
    const H0 = M.hexes[h.id], vis = seeHex(s, team, h.id);
    // Crystals: fewer as the hex runs dry.
    if (H0.slots) {
      const left = Math.ceil(5 * h.res / H0.res);
      geo.crystals[h.id].forEach(([x, y], i) => { if (i < left) list.push({ d: x + y, spr: `ore_${(i + h.id) % 3}`, x, y, s: 0.95, flip: (i & 1) === 1, tint: vis ? '#ffffff' : '#8890a0' }); });
    }
    // Buildings: the true ones for your side and where you see; what you last saw elsewhere.
    for (let t = 0; t < 2; t++) {
      const art = RACE_ART[s.players[t].race];
      let d = h.p[t], base = h.base === t, ghost = false;
      if (team >= 0 && t !== team && !vis) {
        const k = s.intel[team][h.id];
        if (!k) continue;
        d = k; base = k.base; ghost = true;
      }
      const tint = ghost ? '#7a7a8a90' : '#ffffff';
      if (base) list.push({ d: geo.hall[h.id][0] + geo.hall[h.id][1], bld: `${art.base}_${t}`, x: geo.hall[h.id][0], y: geo.hall[h.id][1], s: 0.95, tint });
      let k = 0;
      for (let i = 0; i < d.prod && k < ECON.buildSlots; i++, k++) { const [x, y] = geo.slots[h.id][k]; list.push({ d: x + y, bld: `${art.production}_${t}`, x, y, s: 0.55, tint }); }
      for (let i = 0; i < d.bar && k < ECON.buildSlots; i++, k++) { const [x, y] = geo.slots[h.id][k]; list.push({ d: x + y, bld: `${art.barracks}_${t}`, x, y, s: 0.6, tint }); }
      for (let i = 0; i < Math.min(d.st, 12); i++) { const [x, y] = geo.stores[h.id][i]; list.push({ d: x + y, bld: `${art.store}_${t}`, x, y, s: 0.32, tint }); }
    }
    // Workers.
    if (vis) for (let t = 0; t < 2; t++) for (const m of disp.miners(s, h.id, t, s.phase === P_RESOLVE ? now : now * 0.25)) list.push({ d: m.x + m.y, m, t });
  }
  // Army figures.
  for (const [key, g] of disp.groups) {
    const [hex, t, k] = key.split(':').map(Number);
    if (team >= 0 && t !== team && (!s.vis[team][hex] || s.players[t].burrow)) continue;
    const art = RACE_ART[s.players[t].race], type = k === 3 ? art.garrison : art.units[k];
    for (const f of g.figs) list.push({ d: f.x + f.y, f, t, type, gar: k === 3 });
  }
  for (const r of disp.runners(now)) if (team < 0 || r.team === team) list.push({ d: r.x + r.y, run: r });
  if (team >= 0) for (const w of s.watchers) if (w.team === team) { const [x, y] = geo.centre[w.hex]; list.push({ d: x + y, watch: true, x: x - R * 0.4, y: y + R * 0.35, t: w.team }); }
  for (const f of disp.fx) if (f.kind === 'fall') list.push({ d: f.x + f.y, fall: f });
  list.sort((a, c) => a.d - c.d);
  for (const it of list) {
    if (it.spr) { sprite(b, atlas, it.spr, ...view.toScreen(it.x, it.y), zm * it.s, !!it.flip, it.tint); continue; }
    if (it.bld) { sprite(b, atlas, it.bld, ...view.toScreen(it.x, it.y), zm * it.s, false, it.tint); continue; }
    if (it.m) {
      const m = it.m, type = RACE_ART[s.players[it.t].race].worker, [sx, sy0] = view.toScreen(m.x, m.y), sc = zm * unitScale(UNITS[type].r) * 0.85;
      const sy = sy0 - (!m.idle && !m.work ? Math.abs(Math.sin(now * 11 + m.x)) * 2 * zm : 0);
      sprite(b, atlas, `${type}_${it.t}`, sx, sy, sc, m.face < 0);
      if (m.carry) b.circle(sx + 7 * zm * (m.face < 0 ? -1 : 1), sy - 26 * sc, Math.max(2, 3 * zm), '#7ee6f0');
      if (m.work && Math.sin(now * 20 + m.x) > 0.6) b.circle(sx + 9 * zm * (m.face < 0 ? -1 : 1), sy - 12 * sc, Math.max(1.5, 2 * zm), '#ffffffaa');
      continue;
    }
    if (it.run || it.watch) {
      const r = it.run || it, type = RACE_ART[s.players[r.team ?? it.t].race].worker, [sx, sy] = view.toScreen(r.x, r.y);
      const bob = it.run ? Math.abs(Math.sin(now * 14)) * 3 * zm : 0;
      sprite(b, atlas, `${type}_${r.team ?? it.t}`, sx, sy - bob, zm * 0.9, (r.face || 1) < 0, it.watch ? '#ffffff90' : '#ffffff');
      txt(b, it.run ? 'scout' : 'watcher', sx, sy - 52 * zm, { size: Math.max(9, 10 * zm), weight: 800, align: 'center', color: '#bcd6ff' });
      continue;
    }
    if (it.fall) {
      const f = it.fall, p = Math.min(1, f.t / 1.2), art = RACE_ART[s.players[f.team].race], type = f.type === 3 ? art.garrison : art.units[f.type];
      const [sx, sy] = view.toScreen(f.x, f.y);
      sprite(b, atlas, `${type}_${f.team}`, sx, sy + p * 6 * zm, zm * unitScale(UNITS[type].r) * 0.8 * (1 - p * 0.3), f.face < 0, alphaHex('#ff8070', (1 - p) * 0.8));
      continue;
    }
    // A soldier.
    const f = it.f, U = UNITS[it.type];
    let [sx, sy] = view.toScreen(f.x, f.y);
    if (f.moving) sy -= Math.abs(Math.sin(now * 11 + f.x)) * 3 * zm;
    const la = now - f.atkAt;
    if (la >= 0 && la < 0.25 && f.lx != null) {
      const [tx, ty] = view.toScreen(f.lx, f.ly), L = Math.hypot(tx - sx, ty - sy) || 1, k = Math.sin(la / 0.25 * Math.PI) * 7 * zm;
      sx += (tx - sx) / L * k; sy += (ty - sy) / L * k;
    }
    const sc = zm * unitScale(U.r) * 0.8;
    b.circle(sx, sy, 9 * sc, '#00000040');
    sprite(b, atlas, `${it.type}_${it.t}`, sx, sy, sc, f.face < 0, it.gar ? '#d8d0c0' : f.dieAt ? '#ffd0c0' : '#ffffff');
    if (it.gar) b.ring(sx, sy - 26 * sc, 12 * sc, '#ffe68066', Math.max(1, 1.5 * zm));
  }

  // --- projectiles and bursts -----------------------------------------------------------------------------------
  for (const f of o.fx.items) {
    if (now < f.t0) continue;
    const p = Math.min(1, (now - f.t0) / f.dur);
    if (f.kind === 'shot') {
      const [ax, ay] = view.toScreen(f.ax, f.ay), [bx, by] = view.toScreen(f.bx, f.by);
      const x = ax + (bx - ax) * p, y = ay + (by - ay) * p - Math.sin(p * Math.PI) * f.arc * zm - 20 * zm;
      b.circle(x, y, Math.max(1.5, f.size * zm), f.color);
    } else if (f.kind === 'burst') {
      const [x, y] = view.toScreen(f.x, f.y);
      b.setBlend('add'); b.glow(x, y - 12 * zm, (10 + 26 * p) * zm * f.size, alphaHex(f.color, 1 - p)); b.setBlend('alpha');
    } else if (f.kind === 'text') {
      const [x, y] = view.toScreen(f.x, f.y);
      txt(b, f.text, x, y - 50 * zm - p * 30, { size: Math.max(11, 14 * Math.min(1.2, zm)), weight: 800, align: 'center', color: alphaHex(f.color, 1 - p * p) });
    }
  }
  for (const f of disp.fx) {
    if (f.kind !== 'burst' || f.t < 0) continue;
    const p = f.t / 0.8, [x, y] = view.toScreen(f.x, f.y);
    b.setBlend('add'); b.glow(x, y - 12 * zm, (10 + 26 * p) * zm * f.size, alphaHex('#ffb040', 1 - p)); b.setBlend('alpha');
  }

  // --- per-hex badges: army by type for each side, and the economy ------------------------------------------------
  for (const h of s.hexes) {
    const vis = seeHex(s, team, h.id), [cx, cy] = geo.centre[h.id];
    const [sx, sy] = view.toScreen(cx, cy - R * 0.72);
    const rows = [];
    for (let t = 0; t < 2; t++) {
      let a = h.p[t].army, gar = h.p[t].gar, old = '';
      if (team >= 0 && t !== team) {
        if (!vis || s.players[t].burrow) {
          const k = s.intel[team][h.id];
          if (!k || (!k.army.some((n) => n) && !k.gar)) continue;
          a = k.army; gar = k.gar; old = vis ? '' : ` r${k.round}`;
        }
      }
      if (!a.some((n) => n) && !gar) continue;
      rows.push({ t, a, gar, old });
    }
    rows.forEach((r, i) => {
      const parts = r.a.map((n, k) => (n ? `${'MRC'[k]}${n}` : '')).filter(Boolean);
      if (r.gar) parts.push(`G${r.gar}`);
      const label = parts.join(' ') + r.old;
      const w = Math.max(34, label.length * 6.4 + 10), y = sy - 2 - i * 17 * Math.min(1, zm + 0.3);
      b.rect(sx - w / 2, y - 12, w, 15, alphaHex(TEAM_COLORS[r.t], r.old ? 0.45 : 0.85), 7);
      txt(b, label, sx, y, { size: 10.5, weight: 900, align: 'center', color: '#ffffff' });
    });
    // Economy line for bases you see.
    const owner = h.base;
    if (owner >= 0 && vis && (team < 0 || owner === team)) {
      const d = h.p[owner], [ex, ey] = view.toScreen(cx - R * 0.1, cy + R * 0.75);
      txt(b, `${d.w}/${M.hexes[h.id].slots} workers · ${h.res} left`, ex, ey, { size: 10, weight: 800, align: 'center', color: '#efe6d2cc' });
    } else if (!owner || owner < 0) {
      if (M.hexes[h.id].slots && vis) { const [ex, ey] = view.toScreen(cx - R * 0.1, cy + R * 0.75); txt(b, `${h.res} resources`, ex, ey, { size: 10, align: 'center', color: '#c8bca4aa' }); }
    }
  }
}

/** The hex under a screen point, or -1. */
export function hexAt(view, geo, px, py) {
  const [x, y] = view.toWorld(px, py);
  let best = -1, bd = Infinity;
  geo.centre.forEach(([cx, cy], i) => { const d = Math.hypot(cx - x, cy - y); if (d < bd) { bd = d; best = i; } });
  return bd < R ? best : -1;
}

/** Tooltip lines for a hex, from what `team` knows. */
export function hexInfo(s, geo, team, hex) {
  const H0 = geo.M.hexes[hex], h = s.hexes[hex], lines = [];
  const kind = { main: 'Main base hex', res: 'Resource hex', rich: 'Rich resource hex', plain: 'Open ground', forest: 'Forest' }[H0.kind];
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



export function sprite(b, atlas, name, x, y, scale, flip, color = '#ffffff') {
  const sp = atlas.sprites[name];
  if (!sp) return;
  const w = sp.w * scale, h = sp.h * scale;
  const ax = (flip ? sp.w - sp.ax : sp.ax) * scale;
  b.image(atlas.tex, x - ax, y - sp.ay * scale, w, h, { sx: sp.x, sy: sp.y, sw: sp.w, sh: sp.h, flipX: flip, color });
}

export function alphaHex(hex, a) {
  const v = Math.max(0, Math.min(255, Math.round(a * 255)));
  return hex.slice(0, 7) + v.toString(16).padStart(2, '0');
}
