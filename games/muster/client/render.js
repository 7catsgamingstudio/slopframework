// Muster renderer: a 2D isometric view drawn with Batch2D. The ground is
// drawn in tile space under an affine iso transform (a square tile becomes a
// diamond, a circle an ellipse); sprites from the painted atlas stand upright
// in screen space, sorted back to front. What it draws comes from the display
// layer (display.js): figures per unit, buildings in their slots, workers on
// their rounds, and, for a player, only what their side can see — fogged
// zones are dark and show the buildings last seen there.
import { T, W, H, GRASS, FOREST, ROCK, WATER, ROAD, TEAM_COLORS, STATUS, UNITS, BUILDINGS, ORDERS, ECON, ZONE_COUNT, RACES, buildMap } from './defs.js';
import { P_BATTLE } from './sim.js';
import { unitScale } from './art.js';
import { geometry, buildingPos, zoneName } from './display.js';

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

/** Client-side effects driven by sim events: projectiles, bursts, rings, floating text (world positions). */
export class Fx {
  constructor() { this.items = []; }
  add(o, now) { this.items.push({ t0: now, dur: 0.4, ...o }); }
  prune(now) { this.items = this.items.filter((f) => now - f.t0 < f.dur); }
}

const seeZ = (s, team, z) => team < 0 || s.vis[team][z];
const FOG = '#05070c9c';

/**
 * Draw the battlefield.
 * @param {any} b Batch2D
 * @param {any} s sim state
 * @param {View} view
 * @param {{tex: any, sprites: any}} atlas
 * @param {{alpha: number, now: number, team: number, fx: Fx, disp: any, hover?: any, picks?: any[]}} o
 *   team: the side whose fog of war applies (-1: see everything). picks: filled with what can be hovered.
 */
export function drawWorld(b, s, view, atlas, o) {
  const geo = geometry(), map = geo.map, now = o.now, team = o.team, disp = o.disp;
  const picks = o.picks || [];
  picks.length = 0;
  // --- ground -------------------------------------------------------------------------------------------
  b.push();
  view.ground(b);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const t = map.t[y * W + x];
    b.rect(x * T, y * T, T, T, TILE_COL[t][(x + y) & 1]);
    if (t === WATER) {
      const w = Math.sin(now * 1.6 + x * 0.9 + y * 0.6) * 0.5 + 0.5;
      b.rect(x * T + 150, y * T + 200 + w * 400, 500, 60, '#ffffff22', 30);
    }
  }
  // Roads between zones (dirt trails; the long ones fainter).
  for (const [key, p] of geo.paths) {
    const [a, c] = key.split('-').map(Number);
    if (a > c) continue;
    for (let i = 1; i < p.pts.length; i++) b.line(p.pts[i - 1][0], p.pts[i - 1][1], p.pts[i][0], p.pts[i][1], '#c8b07a30', 520);
  }
  // Zone borders.
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const z = geo.zoneOf[y * W + x];
    if (x + 1 < W && geo.zoneOf[y * W + x + 1] !== z) b.rect((x + 1) * T - 25, y * T, 50, T, '#00000040');
    if (y + 1 < H && geo.zoneOf[(y + 1) * W + x] !== z) b.rect(x * T, (y + 1) * T - 25, T, 50, '#00000040');
  }
  // Free base sites (where Expand can put a town hall).
  for (const bs of map.bases) {
    if (!s.bldgs.some((e) => e.alive && e.zone === bs.idx && BUILDINGS[e.type].hall)) b.ring(bs.hall[0], bs.hall[1], 1300, '#ffffff22', 40);
  }
  // Shadows and team rings under the figures, and the way marching squads go.
  for (const q of s.squads) {
    const d = disp.sq.get(q.id);
    if (!d || !disp.canSee(s, team, q)) continue;
    const fly = UNITS[q.type].tags.includes('flying'), r = UNITS[q.type].r;
    const hov = o.hover && o.hover.kind === 'squad' && o.hover.ref.id === q.id;
    for (const f of d.figs) {
      b.circle(f.x, f.y, r * 0.9, fly ? '#00000022' : '#00000044');
      b.ring(f.x, f.y, r, TEAM_COLORS[q.team] + (hov ? 'ff' : '77'), hov ? 70 : 35);
    }
    if (d.anchor && d.anchor.march && (team < 0 || q.team === team)) {
      const a = d.anchor, to = a.to;
      b.line(a.x, a.y, to[0], to[1], TEAM_COLORS[q.team] + '55', 90);
      b.circle(to[0], to[1], 220, TEAM_COLORS[q.team] + '77');
    }
  }
  for (const f of o.fx.items) {
    if (f.kind !== 'ring' || now < f.t0) continue;
    const p = (now - f.t0) / f.dur;
    b.ring(f.x, f.y, f.r * (0.4 + 0.6 * p), alphaHex(f.color, 1 - p), 120);
  }
  // Fog of war: zones the viewer cannot see now.
  if (team >= 0) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!s.vis[team][geo.zoneOf[y * W + x]]) b.rect(x * T, y * T, T, T, FOG);
  }
  b.pop();

  // --- sprites -------------------------------------------------------------------------------------------
  /** @type {any[]} */
  const list = [];
  for (const sc of scenery()) list.push({ d: sc.x + sc.y, sc });
  // Crystals and geysers (fewer crystals as a base runs dry).
  for (const bs of map.bases) {
    const Z = s.zones[bs.idx], nodes = Math.ceil(Z.ore / ECON.nodeOre);
    bs.ore.forEach((p, i) => { if (i < nodes) list.push({ d: p[0] + p[1], res: `ore_${(i + bs.idx) % 3}`, x: p[0], y: p[1], s: 0.95, flip: (i & 1) === 1, fog: !seeZ(s, team, bs.idx) }); });
    bs.gas.forEach((p) => list.push({ d: p[0] + p[1], res: 'gas', x: p[0], y: p[1], s: Z.gas > 0 ? 1.1 : 0.7, fog: !seeZ(s, team, bs.idx) }));
  }
  // Buildings: the real ones where seen (and your own), the last seen elsewhere.
  for (const e of s.bldgs) {
    if (!e.alive || (!e.started && e.team !== team && team >= 0)) continue;
    if (team >= 0 && e.team !== team && !s.vis[team][e.zone]) continue;
    const [x, y] = buildingPos(e);
    list.push({ d: x + y, bl: e, x, y });
  }
  if (team >= 0) {
    for (let z = 0; z < ZONE_COUNT; z++) {
      if (s.vis[team][z] || !s.intel[team][z]) continue;
      const k = s.intel[team][z];
      for (const gb of k.bldgs) {
        const [x, y] = buildingPos({ zone: z, slot: gb.slot ?? -1 });
        list.push({ d: x + y, ghost: gb, team: 1 - team, x, y, z, k });
      }
    }
  }
  // Squads (figures) and miners.
  for (const q of s.squads) {
    const d = disp.sq.get(q.id);
    if (!d || !disp.canSee(s, team, q)) continue;
    for (const f of d.figs) list.push({ d: f.x + f.y + (UNITS[q.type].tags.includes('flying') ? 1500 : 0), q, f });
  }
  for (let z = 0; z < ZONE_COUNT; z++) {
    if (!seeZ(s, team, z)) continue;
    for (let t = 0; t < 2; t++) for (const m of disp.miners(s, z, t, s.phase === P_BATTLE ? now : 0)) list.push({ d: m.x + m.y, m, t, z });
  }
  for (const f of disp.fx) if (f.kind === 'fall') list.push({ d: f.x + f.y, fall: f });
  list.sort((a, c) => a.d - c.d);
  const zm = view.zoom;
  for (const it of list) {
    if (it.sc) { sprite(b, atlas, it.sc.spr, ...view.toScreen(it.sc.x, it.sc.y), zm * it.sc.s, false); continue; }
    if (it.res) { sprite(b, atlas, it.res, ...view.toScreen(it.x, it.y), zm * it.s, !!it.flip, it.fog ? '#8890a0' : '#ffffff'); continue; }
    let [sx, sy] = view.toScreen(it.x ?? (it.f || it.m || it.fall).x, it.y ?? (it.f || it.m || it.fall).y);
    if (it.bl || it.ghost) {
      const type = it.bl ? it.bl.type : it.ghost.type, B = BUILDINGS[type], tm = it.bl ? it.bl.team : it.team;
      const sc = zm * B.r / (B.tier === 9 ? 760 : 1100), name = `${type}_${tm}`;
      if (it.ghost) {
        sprite(b, atlas, name, sx, sy, sc, false, '#7a7a8a90');
        picks.push({ kind: 'ghost', ref: it.ghost, z: it.z, k: it.k, team: tm, sx, sy: sy - 40 * sc, r: 60 * sc });
        continue;
      }
      const e = it.bl, hov = o.hover && o.hover.kind === 'bldg' && o.hover.ref.id === e.id;
      if (!e.started) {
        // A site waiting for its builder.
        sprite(b, atlas, name, sx, sy, sc, false, '#ffffff40');
      } else if (!e.done) {
        const p = e.prog / B.buildTicks;
        sprite(b, atlas, name, sx, sy, sc, false, '#ffffff' + Math.round(80 + 120 * p).toString(16).padStart(2, '0'));
        bar(b, sx - 40 * zm, sy + 8 * zm, 80 * zm, Math.max(3, 5 * zm), p, '#e0c060');
      } else sprite(b, atlas, name, sx, sy, sc, false);
      if (s.tick - e.hitAt < 4) { b.setBlend('add'); sprite(b, atlas, name, sx, sy, sc, false, '#ffffff40'); b.setBlend('alpha'); }
      const top = sy - 100 * sc - 8 * zm;
      if (e.hp < e.maxHp || hov) bar(b, sx - 40 * zm, top, 80 * zm, Math.max(3, 6 * zm), e.hp / e.maxHp, TEAM_COLORS[e.team]);
      if (e.queue.length && (team < 0 || e.team === team)) {
        const it0 = e.queue[0], tot = UNITS[it0.unit].trainTicks * it0.n, p = e.prodLeft ? 1 - e.prodLeft / tot : 0;
        bar(b, sx - 30 * zm, top + 8 * zm, 60 * zm, Math.max(2, 4 * zm), p, '#f0e8d0');
        txt(b, `${e.queue.reduce((a, q) => a + q.n, 0)}`, sx + 34 * zm, top + 14 * zm, { size: Math.max(10, 12 * zm), weight: 800, color: '#f0e8d0' });
      }
      picks.push({ kind: 'bldg', ref: e, sx, sy: sy - 40 * sc, r: 60 * sc });
      continue;
    }
    if (it.fall) {
      const f = it.fall, p = Math.min(1, f.t / 1.2);
      sprite(b, atlas, `${f.type}_${f.team}`, sx, sy + p * 6 * zm, zm * unitScale(UNITS[f.type].r) * (1 - p * 0.3), f.face < 0, alphaHex('#ff8070', (1 - p) * 0.8));
      continue;
    }
    if (it.m) {
      const m = it.m, type = RACES[s.players[it.t].race].worker;
      const sc = zm * unitScale(UNITS[type].r);
      if (!m.idle && !m.work) sy -= Math.abs(Math.sin(now * 11 + m.x)) * 2 * zm;
      sprite(b, atlas, `${type}_${it.t}`, sx, sy, sc, m.face < 0);
      if (m.carry) b.circle(sx + 8 * zm * (m.face < 0 ? -1 : 1), sy - 28 * sc, Math.max(2, 3 * zm), m.gas ? '#d0a0ff' : '#7ee6f0');
      if (m.work && Math.sin(now * 20 + m.x) > 0.6) b.circle(sx + 10 * zm * (m.face < 0 ? -1 : 1), sy - 14 * sc, Math.max(1.5, 2 * zm), '#ffffffaa');
      continue;
    }
    // A unit of a squad.
    const q = it.q, f = it.f, U = UNITS[q.type];
    const fly = U.tags.includes('flying');
    if (f.moving && s.phase === P_BATTLE) sy -= Math.abs(Math.sin(now * 11 + f.x)) * 3 * zm;
    if (fly) sy -= (24 + Math.sin(now * 3 + f.x) * 3) * zm;
    const la = now - f.atkAt;
    if (la >= 0 && la < 0.25 && f.lx != null) {
      const [tx, ty] = view.toScreen(f.lx, f.ly), L = Math.hypot(tx - sx, ty - sy) || 1, k = Math.sin(la / 0.25 * Math.PI) * 7 * zm;
      sx += (tx - sx) / L * k; sy += (ty - sy) / L * k;
    }
    const sc = zm * unitScale(U.r);
    const faint = (stealthLike(q) && q.team === team) || q.st.veil > 0;
    const tint = faint ? '#ffffff70' : q.st.stun ? '#c0b0ff' : '#ffffff';
    sprite(b, atlas, `${q.type}_${q.team}`, sx, sy, sc, f.face < 0, tint);
    if (s.tick - q.hitAt < 4) { b.setBlend('add'); sprite(b, atlas, `${q.type}_${q.team}`, sx, sy, sc, f.face < 0, '#ffffff50'); b.setBlend('alpha'); }
    if (q.st.shield) b.ring(sx, sy - 28 * sc, 26 * sc, '#ffe68088', Math.max(1, 2 * zm));
    picks.push({ kind: 'squad', ref: q, sx, sy: sy - 24 * sc, r: Math.max(12, 22 * sc) });
  }
  // Squad banners: size, health and order, above the formation.
  for (const q of s.squads) {
    const d = disp.sq.get(q.id);
    if (!d || !d.figs.length || !disp.canSee(s, team, q)) continue;
    let mx = 0, my = 0, top = Infinity;
    for (const f of d.figs) { mx += f.x; my += f.y; }
    mx /= d.figs.length; my /= d.figs.length;
    for (const f of d.figs) top = Math.min(top, view.toScreen(f.x, f.y)[1]);
    const [bx] = view.toScreen(mx, my), sc = zm * unitScale(UNITS[q.type].r);
    let by = top - 66 * sc - (UNITS[q.type].tags.includes('flying') ? 26 * zm : 0);
    const hov = o.hover && o.hover.kind === 'squad' && o.hover.ref.id === q.id;
    const worker = UNITS[q.type].tags.includes('worker');
    if (worker && q.order !== ORDERS.SCOUT && q.order !== ORDERS.WATCH && !hov) continue;
    const w = Math.max(30, Math.min(70, 20 + q.n * 4)) * Math.min(1.3, zm);
    bar(b, bx - w / 2, by, w, Math.max(3, 4 * zm), q.hp / (q.unitHp * q.n || 1), TEAM_COLORS[q.team]);
    const label = q.order === ORDERS.SCOUT ? 'scout' : q.order === ORDERS.WATCH ? 'watch' : q.order === ORDERS.RAID ? `${q.n} · raid` : String(q.n);
    txt(b, label, bx, by - 3 * zm, { size: Math.max(9, 11 * Math.min(1.3, zm)), weight: 900, align: 'center', color: '#fff2d0' });
    let k = 0;
    for (const st in q.st) {
      if (!q.st[st] || st === 'veil') continue;
      b.circle(bx + w / 2 + 6 + k * 7, by + 2, Math.max(2, 2.5 * zm), STATUS[st].color);
      k++;
    }
  }

  // --- projectiles, bursts and text ----------------------------------------------------------------------------
  for (const f of o.fx.items) {
    if (now < f.t0) continue;
    const p = Math.min(1, (now - f.t0) / f.dur);
    if (f.kind === 'shot') {
      const [ax, ay] = view.toScreen(f.ax, f.ay), [bx, by] = view.toScreen(f.bx, f.by);
      const x = ax + (bx - ax) * p, y = ay + (by - ay) * p - Math.sin(p * Math.PI) * f.arc * zm - 20 * zm;
      b.circle(x, y, Math.max(1.5, f.size * zm), f.color);
    } else if (f.kind === 'burst') {
      const [x, y] = view.toScreen(f.x, f.y);
      b.setBlend('add');
      b.glow(x, y - 12 * zm, (10 + 26 * p) * zm * f.size, alphaHex(f.color, 1 - p));
      b.setBlend('alpha');
    } else if (f.kind === 'text') {
      const [x, y] = view.toScreen(f.x, f.y);
      txt(b, f.text, x, y - 50 * zm - p * 30, { size: Math.max(11, 14 * Math.min(1.2, zm)), weight: 800, align: 'center', color: alphaHex(f.color, 1 - p * p) });
    }
  }
  // Zone names (and, in the fog, how old your news is).
  for (const bs of map.bases) {
    const [x, y] = view.toScreen(bs.hall[0] - tiles2(2.6), bs.hall[1] + tiles2(2.6));
    const own = s.bldgs.find((e) => e.alive && e.zone === bs.idx && BUILDINGS[e.type].hall);
    const col = own && (team < 0 || own.team === team || s.vis[team][bs.idx]) ? TEAM_COLORS[own.team] : '#e8dcc4';
    txt(b, zoneName(bs.idx, team), x, y, { size: Math.max(10, 12 * Math.min(1.2, zm)), weight: 800, align: 'center', color: alphaHex(col, 0.75) });
    if (team >= 0 && !s.vis[team][bs.idx]) {
      const k = s.intel[team][bs.idx];
      txt(b, k && k.at > 0 ? `seen round ${k.round}` : 'unscouted', x, y + 13, { size: 10, align: 'center', color: '#a89a80b0' });
    }
  }
}
const tiles2 = (x) => Math.round(x * T);
const stealthLike = (q) => UNITS[q.type].tags.includes('stealth') || q.order === ORDERS.WATCH;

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

/** Turn this tick's sim events into effects (only what the viewer can see). */
export function eventsToFx(s, fx, disp, now, team, sfx) {
  const geo = geometry();
  for (const ev of s.events) {
    switch (ev.k) {
      case 'hit': {
        if (!seeZ(s, team, ev.zone)) break;
        const a = disp.sq.get(ev.a);
        const tgt = () => (ev.t >= 0 ? disp.figOf(s, ev.t) : (() => { const h = geo.bases[ev.zone].hall; return { x: h[0] + (Math.random() - 0.5) * 2500, y: h[1] + (Math.random() - 0.5) * 2500 }; })());
        const shooters = a ? a.figs : [disp.figOf(s, ev.a)].filter(Boolean);
        const n = Math.min(shooters.length, 3);
        const src = a ? s.squads.find((q) => q.id === ev.a) : null;
        const U = src ? UNITS[src.type] : null;
        for (let i = 0; i < n; i++) {
          const f = shooters[Math.floor(Math.random() * shooters.length)], t = tgt();
          if (!f || !t) continue;
          const delay = Math.random() * 0.45;
          if (ev.ranged) {
            const siege = U && (U.splash > 0);
            const color = !U ? '#ffe680' : U.tags.includes('caster') ? '#d0a0ff' : U.tags.includes('beast') ? '#c8f04a' : '#f0e8d0';
            fx.add({ kind: 'shot', ax: f.x, ay: f.y, bx: t.x, by: t.y, arc: siege ? 60 : 10, size: siege ? 4 : 2, color, dur: siege ? 0.6 : 0.25, t0: now + delay }, now);
            if (siege) fx.add({ kind: 'burst', x: t.x, y: t.y, color: '#ffb060', size: 1.4, dur: 0.4, t0: now + delay + 0.6 }, now);
          } else { f.atkAt = now + delay; f.lx = t.x; f.ly = t.y; }
        }
        if (sfx) sfx.hit(ev.ranged);
        break;
      }
      case 'heal': { if (!seeZ(s, team, ev.zone)) break; const t = disp.figOf(s, ev.t); if (t) fx.add({ kind: 'burst', x: t.x, y: t.y, color: '#80ff90', size: 0.7, dur: 0.5, t0: now + Math.random() * 0.4 }, now); break; }
      case 'loss': if (seeZ(s, team, ev.zone) && sfx) sfx.die(); break;
      case 'wloss': if (seeZ(s, team, ev.zone)) { const h = geo.bases[ev.zone].hall; for (let i = 0; i < Math.min(4, ev.n); i++) fx.add({ kind: 'burst', x: h[0] + (Math.random() - 0.5) * 3000, y: h[1] + (Math.random() - 0.5) * 3000, color: '#ff8060', size: 1, dur: 0.6 }, now); } break;
      case 'bdie': if (seeZ(s, team, ev.zone)) { const [x, y] = buildingPos(ev); fx.add({ kind: 'burst', x, y, color: '#ffb040', size: 4, dur: 0.9 }, now); if (sfx) sfx.boom(); } break;
      case 'fx': {
        if (ev.zone < 0) break;
        if (!seeZ(s, team, ev.zone)) break;
        const col = ev.fx === 'strike' ? '#ffb040' : (STATUS[ev.fx] || { color: '#ffffff' }).color, [x, y] = geo.front[ev.zone];
        fx.add({ kind: 'ring', x, y, r: 3000, color: col, dur: 0.8 }, now);
        fx.add({ kind: 'burst', x, y, color: col, size: 3, dur: 0.6 }, now);
        if (sfx) sfx.boom();
        break;
      }
      case 'built': {
        const e = s.bldgs.find((x) => x.id === ev.id);
        if (e && (ev.team === team || team < 0)) { const [x, y] = buildingPos(e); fx.add({ kind: 'text', x, y, text: `${BUILDINGS[e.type].name} ready`, color: TEAM_COLORS[ev.team], dur: 1.8 }, now); }
        break;
      }
    }
  }
  fx.prune(now);
}
