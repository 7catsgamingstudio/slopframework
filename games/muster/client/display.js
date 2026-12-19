// Muster display layer (client only, not deterministic). The logic layer
// keeps numbers per tile and resolves a round in one tick; this plays that
// round out over the resolve phase's timeline (s.show): cards first, then the
// armies walk their navmesh paths to the next tile (a forced march walks two
// legs), then the fights (figures strike and fall, ranged ones shoot), then
// the economy (new buildings, workers and units appear). Until a part of the
// timeline is reached, what it changes is still shown as it was. In between
// rounds, workers commute between the hall and the crystals. Nothing here
// feeds back into the sim. Positions are in world metres (see world.js).
import { ECON, S } from './defs.js';
import { P_RESOLVE, P_PLAN } from './sim.js';
import { buildWorld } from './world.js';

export const CAP = 12;     // figures shown per group (the badge gives the real count)
const SPACING = 0.85;
const WALK = 2.2;          // m/s when just shuffling into formation

const keyOf = (hex, team, type) => `${hex}:${team}:${type}`;
const contested = (h) => {
  const a0 = h.p[0].army.some((n) => n), a1 = h.p[1].army.some((n) => n);
  return (a0 && (a1 || h.p[1].gar > 0)) || (a1 && h.p[0].gar > 0);
};

export class Display {
  constructor(mapIndex) {
    this.w = buildWorld(mapIndex);
    /** key -> {n, figs: [], spawnAt} */
    this.groups = new Map();
    /** What is shown of each tile's economy: [hex][team] {base, w, st, prod, bar} and res, lagging the sim until the economy part. */
    this.econ = null;
    this.fights = new Map();   // hex -> {loss}
    this.fx = [];              // {kind, x, z, y, t0, dur, ...} in show time
    this.runs = [];
    this.showT = 0;            // seconds into this round's resolve (or since the plan began)
    this.show = null;
    this.contest = new Set();
    this.minerPaths = new Map();
    this.time = 0;
  }
  group(key) { let g = this.groups.get(key); if (!g) { g = { n: 0, figs: [], spawnAt: 0 }; this.groups.set(key, g); } return g; }

  /** Seconds into the current show for a window edge (ticks from the resolve start). */
  at(ticks) { return ticks / S; }

  /** Take a copy of the economy as the sim has it now. */
  syncEcon(s) {
    this.econ = s.hexes.map((h) => ({ res: h.res, base: h.base, p: h.p.map((d) => ({ w: d.w, st: d.st, prod: d.prod, bar: d.bar })) }));
  }

  /** Handle one logic tick's events (from the session's tick). */
  events(s) {
    if (!this.econ) this.syncEcon(s);
    for (const ev of s.events) if (ev.k === 'battle') this.beginShow(s);
    if (s.events.some((e) => e.k === 'plan')) { this.show = null; this.syncEcon(s); }
  }

  beginShow(s) {
    const sh = s.show;
    this.show = sh;
    this.fights.clear();
    this.fx = this.fx.filter((f) => f.persist);
    const mv = [this.at(sh.move[0]), this.at(sh.move[1])], half = (mv[0] + mv[1]) / 2;
    const march = s.events.some((e) => e.k === 'move' && e.pass);
    const ft = [this.at(sh.fight[0]), this.at(sh.fight[1])], econAt = this.at(sh.econ[0]);
    this.econAt = econAt;
    for (const ev of s.events) {
      if (ev.k === 'move') {
        const [a, b] = !march ? mv : ev.pass ? [half, mv[1]] : [mv[0], half];
        for (let k = 0; k < 3; k++) {
          if (!ev.n[k]) continue;
          const src = this.group(keyOf(ev.from, ev.team, k)), dst = this.group(keyOf(ev.to, ev.team, k));
          const live = src.figs.filter((f) => !f.dieAt);
          const take = Math.min(live.length, Math.max(1, Math.round(ev.n[k] * CAP / Math.max(CAP, src.n + ev.n[k]))));
          for (let i = 0; i < take; i++) {
            const f = live[i];
            src.figs.splice(src.figs.indexOf(f), 1);
            f.legs.push({ start: a + Math.random() * 0.25, end: b, to: ev.to });
            dst.figs.push(f);
          }
        }
      } else if (ev.k === 'fight') {
        this.fights.set(ev.hex, { loss: ev.loss });
        for (let t = 0; t < 2; t++) for (let k = 0; k < 4; k++) {
          const n = ev.loss[t][k];
          if (!n) continue;
          const g = this.group(keyOf(ev.hex, t, k)), live = g.figs.filter((f) => !f.dieAt);
          const shown = Math.min(live.length, Math.max(1, Math.round(n * CAP / Math.max(CAP, g.n + n))));
          for (let i = 0; i < shown; i++) {
            const f = live.splice(Math.floor(Math.random() * live.length), 1)[0];
            f.dieAt = ft[0] + 0.4 + Math.random() * Math.max(0.3, ft[1] - ft[0] - 0.8);
          }
        }
      } else if (ev.k === 'made') this.group(keyOf(ev.hex, ev.team, ev.type)).spawnAt = econAt + Math.random() * 0.4;
      else if (ev.k === 'garrison') this.group(keyOf(ev.hex, ev.team, 3)).spawnAt = econAt;
      else if (ev.k === 'run') {
        const pts = [];
        for (let i = 0; i + 1 < ev.path.length; i++) {
          const a = this.w.centre[ev.path[i]], b = this.w.centre[ev.path[i + 1]];
          const p = this.w.nav.findPath(a[0], a[1], b[0], b[1]);
          for (const q of (p.length ? p : [a, b])) pts.push(q);
        }
        if (pts.length > 1) this.runs.push({ team: ev.team, pts, start: 0.2, end: Math.max(mv[1], 2.5) });
      } else if (ev.k === 'raze') {
        const c = this.w.centre[ev.hex];
        const n = Math.min(6, ev.w + ev.st + ev.prod + ev.bar + (ev.base ? 4 : 0));
        for (let i = 0; i < n; i++) this.fx.push({ kind: 'burst', x: c[0] + (Math.random() - 0.5) * 7, z: c[1] + (Math.random() - 0.5) * 7, t0: ft[1] - 0.8 + Math.random() * 0.8, dur: 0.9, size: ev.base ? 2.2 : 1.2 });
      }
    }
    this.contest = new Set(s.hexes.filter(contested).map((h) => h.id));
  }

  /** Where figure i of a group of n stands. */
  slot(hex, team, type, i, n, cont) {
    const [x, z] = this.w.groupSpot(hex, team, type, cont);
    const [dx, dz] = this.w.dir, sgn = team === 0 ? 1 : -1, fx = dx * sgn, fz = dz * sgn;
    const cols = Math.max(1, Math.ceil(Math.sqrt(n * (type === 1 ? 2 : 1.5)))), c = i % cols, r = Math.floor(i / cols);
    const lat = (c - (cols - 1) / 2) * SPACING + (r & 1 ? SPACING / 2 : 0), back = r * SPACING * 0.9;
    return [x + -fz * lat - fx * back, z + fx * lat - fz * back];
  }

  /** Bring the figures in line with the numbers and move them along (once a frame). */
  update(s, alpha, dt) {
    this.time += dt;
    const resolving = s.phase === P_RESOLVE && this.show;
    this.showT = resolving ? (s.tick - this.show.t0 + alpha) / S : this.showT + dt;
    const T = this.showT, w = this.w, seen = new Set();
    if (resolving && T >= this.econAt && !this.econSynced) { this.syncEcon(s); this.econSynced = true; }
    if (!resolving) { this.econSynced = false; if (s.phase === P_PLAN) this.syncEcon(s); }
    const fighting = resolving && T >= this.at(this.show.fight[0]) && T < this.at(this.show.fight[1]);
    for (const h of s.hexes) {
      const cont = this.contest.has(h.id) || contested(h);
      for (let t = 0; t < 2; t++) for (let k = 0; k < 4; k++) {
        const n = k < 3 ? h.p[t].army[k] : h.p[t].gar, key = keyOf(h.id, t, k);
        seen.add(key);
        const g = this.group(key);
        g.n = n;
        const want = Math.min(n, CAP);
        const live = g.figs.filter((f) => !f.dieAt);
        if (live.length < want && (!resolving || T >= g.spawnAt)) {
          const home = k === 3 ? w.hall[h.id] : k < 3 && g.spawnAt ? (w.slots[h.id][ECON.buildSlots - 1] || w.centre[h.id]) : null;
          while (live.length < want) {
            const [sx, sz] = home ? w.snap(home[0] + (Math.random() - 0.5) * 1.5, home[1] + (Math.random() - 0.5) * 1.5) : this.slot(h.id, t, k, live.length, want, cont);
            const f = { x: sx, z: sz, yaw: t === 0 ? Math.atan2(w.dir[0], w.dir[1]) : Math.atan2(-w.dir[0], -w.dir[1]), legs: [], path: null, pi: 0, speed: WALK, born: T, moving: false, atk: Math.random(), team: t, type: k };
            g.figs.push(f); live.push(f);
          }
        }
        if (live.length > want && !resolving) for (const f of live.slice(want)) g.figs.splice(g.figs.indexOf(f), 1);
        g.spawnAt = resolving ? g.spawnAt : 0;
        // Formation targets and walking.
        let idx = 0;
        const m = g.figs.length;
        for (const f of g.figs) {
          const i = idx++;
          let leg = f.legs[0];
          while (leg && T >= leg.end + 0.6 && f.legs.length > 1) { f.legs.shift(); leg = f.legs[0]; }
          if (leg && T >= leg.start && !leg.go) {
            leg.go = true;
            const [tx, tz] = this.slot(leg.to, t, k, i, m, cont);
            f.path = w.nav.findPath(f.x, f.z, tx, tz);
            if (!f.path.length) f.path = [[tx, tz]];
            f.pi = 0;
            let L = 0, px = f.x, pz = f.z;
            for (const [qx, qz] of f.path) { L += Math.hypot(qx - px, qz - pz); px = qx; pz = qz; }
            f.speed = Math.max(1.5, L / Math.max(0.4, leg.end - T));
          }
          if (leg && leg.go && f.pi >= (f.path ? f.path.length : 0)) f.legs.shift();
          if (!f.legs.length || !f.legs[0].go) {
            if (!f.legs.length) {
              // In formation (closing in on the enemy while a fight is on).
              let [tx, tz] = this.slot(h.id, t, k, i, m, cont);
              if (fighting && this.fights.has(h.id) && k !== 1) {
                const c = w.centre[h.id];
                tx += (c[0] - tx) * 0.55; tz += (c[1] - tz) * 0.55;
                [tx, tz] = w.snap(tx, tz);
              }
              const d = Math.hypot(tx - f.x, tz - f.z);
              if (!f.path || f.pi >= f.path.length) {
                if (d > 4) { f.path = w.nav.findPath(f.x, f.z, tx, tz); f.pi = 0; if (!f.path.length) f.path = [[tx, tz]]; f.speed = WALK * 1.6; }
                else if (d > 0.05) { f.path = [[tx, tz]]; f.pi = 0; f.speed = WALK; }
              }
            }
          }
          // Walk the path.
          f.moving = false;
          if (f.path && f.pi < f.path.length) {
            let stepLen = f.speed * dt;
            while (stepLen > 0 && f.pi < f.path.length) {
              const [qx, qz] = f.path[f.pi], dx = qx - f.x, dz = qz - f.z, d = Math.hypot(dx, dz);
              if (d < 1e-4) { f.pi++; continue; }
              if (d > 0.02) f.yaw = turn(f.yaw, Math.atan2(dx, dz), dt * 10);
              if (d <= stepLen) { f.x = qx; f.z = qz; f.pi++; stepLen -= d; } else { f.x += dx / d * stepLen; f.z += dz / d * stepLen; stepLen = 0; }
              f.moving = d > 0.03;
            }
          } else if (cont || fighting) {
            // Face the enemy.
            const sgn = t === 0 ? 1 : -1;
            f.yaw = turn(f.yaw, Math.atan2(w.dir[0] * sgn, w.dir[1] * sgn), dt * 4);
          }
          f.fighting = fighting && this.fights.has(h.id) && !f.moving;
        }
        // The fallen.
        for (const f of g.figs.slice()) if (f.dieAt && T >= f.dieAt) {
          g.figs.splice(g.figs.indexOf(f), 1);
          this.fx.push({ kind: 'fall', fig: f, x: f.x, z: f.z, t0: T, dur: 1.6 });
        }
      }
    }
    for (const key of this.groups.keys()) if (!seen.has(key)) this.groups.delete(key);
    this.fx = this.fx.filter((f) => T < f.t0 + f.dur || T < f.t0);
    this.runs = this.runs.filter((r) => resolving && T < r.end + 0.3);
  }

  /** Shots and lunges in this round's fights (call once a frame). Pushes shot fx. */
  fightFx(s, team) {
    if (!this.show || s.phase !== P_RESOLVE) return;
    const T = this.showT;
    if (T < this.at(this.show.fight[0]) || T >= this.at(this.show.fight[1])) return;
    for (const [hex] of this.fights) {
      if (team >= 0 && !s.vis[team][hex]) continue;
      for (let t = 0; t < 2; t++) {
        const shooters = this.groups.get(keyOf(hex, t, 1));
        if (!shooters || Math.random() > 0.3) continue;
        const foes = [];
        for (let k = 0; k < 4; k++) { const g = this.groups.get(keyOf(hex, 1 - t, k)); if (g) foes.push(...g.figs); }
        if (!foes.length || !shooters.figs.length) continue;
        const a = shooters.figs[Math.floor(Math.random() * shooters.figs.length)], b = foes[Math.floor(Math.random() * foes.length)];
        a.yaw = Math.atan2(b.x - a.x, b.z - a.z);
        a.shotAt = this.time;
        this.fx.push({ kind: 'shot', team: t, ax: a.x, az: a.z, bx: b.x, bz: b.z, t0: T, dur: 0.45 });
      }
    }
  }

  /** Where scouts are now: [{team, x, z, yaw}]. */
  runners() {
    const out = [], T = this.showT;
    for (const r of this.runs) {
      if (T < r.start) continue;
      const k = Math.min(1, (T - r.start) / (r.end - r.start));
      let L = 0;
      const seg = [];
      for (let i = 1; i < r.pts.length; i++) { const d = Math.hypot(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][1] - r.pts[i - 1][1]); seg.push(d); L += d; }
      let want = k * L, i = 0;
      while (i < seg.length - 1 && want > seg[i]) { want -= seg[i]; i++; }
      const a = r.pts[i], b = r.pts[i + 1], u = seg[i] ? Math.min(1, want / seg[i]) : 1;
      out.push({ team: r.team, x: a[0] + (b[0] - a[0]) * u, z: a[1] + (b[1] - a[1]) * u, yaw: Math.atan2(b[0] - a[0], b[1] - a[1]) });
    }
    return out;
  }

  /** The way from a tile's hall door to one of its crystals (navmesh, cached). */
  minerPath(hex, i) {
    const key = hex * 16 + i;
    let p = this.minerPaths.get(key);
    if (!p) {
      const w = this.w, h = w.hall[hex], c = w.crystals[hex][i];
      const a = w.snap(h[0] + (c[0] - h[0]) * 0.3, h[1] + (c[1] - h[1]) * 0.3), b = w.snap(c[0] + (h[0] - c[0]) * 0.12, c[1] + (h[1] - c[1]) * 0.12);
      const q = w.nav.findPath(a[0], a[1], b[0], b[1]);
      p = [a, ...(q.length ? q : [b])];
      const seg = [];
      let L = 0;
      for (let k = 1; k < p.length; k++) { const d = Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]); seg.push(d); L += d; }
      p = { pts: p, seg, L, crystal: c };
      this.minerPaths.set(key, p);
    }
    return p;
  }

  /** Workers on a tile for a side, as shown: [{x, z, yaw, carry, work, idle}]. */
  miners(hex, team) {
    const e = this.econ[hex], n = e.p[team].w, w = this.w;
    if (!n || !w.M.hexes[hex].slots) return [];
    const out = [], shown = Math.min(n, 8), cr = w.crystals[hex], dry = e.res <= 0;
    for (let i = 0; i < shown; i++) {
      if (dry || !cr.length) {
        const h = w.hall[hex];
        out.push({ x: h[0] + 2.4 + (i % 4) * 0.5, z: h[1] + 2.4 + Math.floor(i / 4) * 0.5, yaw: 0, idle: true });
        continue;
      }
      const p = this.minerPath(hex, i % cr.length), cyc = 3 + p.L / 1.6;
      const ph = ((this.time / cyc) + i * 0.381) % 1;
      // There, work, back, unload: 40% walking out, 15% mining, 40% back, 5% at the door.
      let d, work = false, carry = false, back = false;
      if (ph < 0.4) d = ph / 0.4 * p.L;
      else if (ph < 0.55) { d = p.L; work = true; }
      else if (ph < 0.95) { d = (1 - (ph - 0.55) / 0.4) * p.L; carry = true; back = true; }
      else d = 0;
      let k = 0;
      while (k < p.seg.length - 1 && d > p.seg[k]) { d -= p.seg[k]; k++; }
      const a = p.pts[k], b = p.pts[k + 1] || a, u = p.seg[k] ? Math.min(1, d / p.seg[k]) : 0;
      const x = a[0] + (b[0] - a[0]) * u, z = a[1] + (b[1] - a[1]) * u;
      const yaw = work ? Math.atan2(p.crystal[0] - x, p.crystal[1] - z) : back ? Math.atan2(a[0] - b[0], a[1] - b[1]) : Math.atan2(b[0] - a[0], b[1] - a[1]);
      out.push({ x, z, yaw, carry, work, walk: !work && ph < 0.95 });
    }
    return out;
  }
}

function turn(a, b, k) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * Math.min(1, k);
}
