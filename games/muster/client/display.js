// Muster display layer (client only, not deterministic). The logic layer
// keeps numbers per hex; this deduces a consistent picture from them: where
// the town hall, production buildings, barracks and stores of each hex stand,
// where each side's melee, ranged, cavalry and garrison stand (facing each
// other when a hex is contested), one figure per unit (up to a cap), workers
// walking between the hall and the crystals, figures walking along the roads
// when a stack moves, fighting and falling when the logic says they fought,
// and scouts running their route. Nothing here feeds back into the sim.
import { HEX, ECON, buildMap, hexCentre } from './defs.js';
import { P_RESOLVE } from './sim.js';

const CAP = 12;            // figures shown per group (the badge gives the real count)
const rnd = (n) => Math.floor(Math.random() * n);
const R = HEX;

/** Layout of a map: hex centres, building slots, crystal spots, the axis between the mains. */
const GEO = new Map();
export function geometry(mapIndex) {
  if (GEO.has(mapIndex)) return GEO.get(mapIndex);
  const M = buildMap(mapIndex);
  const centre = M.hexes.map((h) => hexCentre(h));
  const [ax, ay] = centre[M.mains[0]], [bx, by] = centre[M.mains[1]];
  const L = Math.hypot(bx - ax, by - ay) || 1, dir = [(bx - ax) / L, (by - ay) / L];
  const hall = centre.map(([x, y]) => [x, y - R * 0.12]);
  // Building slots: a ring around the hall (production and barracks), stores along the back edge.
  const slots = centre.map(([x, y]) => Array.from({ length: ECON.buildSlots }, (_, i) => {
    const a = Math.PI * (0.15 + i * 0.34);
    return [x + Math.cos(a + Math.PI) * R * 0.5, y - R * 0.12 + Math.sin(a + Math.PI) * R * 0.32];
  }));
  const stores = centre.map(([x, y]) => Array.from({ length: 12 }, (_, i) => [x - R * 0.62 + (i % 6) * R * 0.2, y - R * 0.62 - Math.floor(i / 6) * R * 0.12]));
  const crystals = M.hexes.map((h, id) => {
    if (!h.slots) return [];
    const [x, y] = centre[id];
    return Array.from({ length: 5 }, (_, i) => [x + R * (0.35 + 0.1 * (i % 2)) + (i - 2) * R * 0.04, y + R * (0.18 + i * 0.09)]);
  });
  const g = { M, centre, hall, slots, stores, crystals, dir };
  GEO.set(mapIndex, g);
  return g;
}

/** Where a side's group of a type stands on a hex (type 3: garrison). */
export function groupPos(geo, hex, team, type, contested) {
  const [x, y] = geo.centre[hex], [dx, dy] = geo.dir, sgn = team === 0 ? -1 : 1;
  if (type === 3) return [x - R * 0.05, y + R * 0.18];
  const off = contested ? R * 0.3 : R * 0.12;
  // Melee in front, ranged behind, cavalry on the flank.
  const fwd = type === 0 ? 0 : type === 1 ? -R * 0.22 : -R * 0.05;
  const lat = type === 2 ? R * 0.3 : type === 1 ? -R * 0.05 : -R * 0.1;
  const bx = x + dx * sgn * (off - fwd) + (-dy) * lat * sgn, by = y + dy * sgn * (off - fwd) + dx * lat * sgn;
  return [bx, by + R * 0.2];
}

export class Display {
  constructor(mapIndex) {
    this.geo = geometry(mapIndex);
    /** `${hex}:${team}:${type}` -> {figs: [{x, y, face, atkAt, lx, ly, dieAt}]} */
    this.groups = new Map();
    this.fx = [];
    this.fights = [];      // hexes that fought this round
    this.runs = [];        // scouts running: {team, pts, t0}
    this.battleAt = -99;
  }
  group(key) { let g = this.groups.get(key); if (!g) { g = { figs: [] }; this.groups.set(key, g); } return g; }

  /** Handle one logic tick's events (call from the session's tick). */
  events(s, now) {
    const geo = this.geo;
    for (const ev of s.events) {
      if (ev.k === 'battle') { this.battleAt = now; this.fights = []; }
      else if (ev.k === 'move') {
        for (let k = 0; k < 3; k++) {
          if (!ev.n[k]) continue;
          const src = this.group(`${ev.from}:${ev.team}:${k}`), dst = this.group(`${ev.to}:${ev.team}:${k}`);
          const live = src.figs.filter((f) => !f.dieAt);
          const take = Math.min(live.length, Math.max(1, Math.round(ev.n[k] * CAP / Math.max(CAP, ev.n[k]))));
          for (let i = 0; i < take; i++) {
            const f = live[i];
            src.figs.splice(src.figs.indexOf(f), 1);
            f.walkAt = now + Math.random() * 0.4;
            dst.figs.push(f);
          }
        }
      } else if (ev.k === 'fight') {
        this.fights.push(ev.hex);
        for (let t = 0; t < 2; t++) for (let k = 0; k < 4; k++) {
          const n = ev.loss[t][k];
          if (!n) continue;
          const g = this.group(`${ev.hex}:${t}:${k}`), live = g.figs.filter((f) => !f.dieAt);
          for (let i = 0; i < Math.min(n, live.length); i++) live[rnd(live.length)].dieAt = now + 0.9 + Math.random() * 2.2;
        }
      } else if (ev.k === 'made') {
        const g = this.group(`${ev.hex}:${ev.team}:${ev.type}`);
        g.spawn = geo.slots[ev.hex][ECON.buildSlots - 1];
      } else if (ev.k === 'garrison') {
        this.group(`${ev.hex}:${ev.team}:3`).spawn = geo.hall[ev.hex];
      } else if (ev.k === 'run') {
        this.runs.push({ team: ev.team, pts: ev.path.map((h) => geo.centre[h]), t0: now });
      } else if (ev.k === 'raze') {
        const [x, y] = geo.centre[ev.hex];
        for (let i = 0; i < Math.min(5, ev.w + ev.st + ev.prod + ev.bar + (ev.base ? 3 : 0)); i++) {
          this.fx.push({ kind: 'burst', x: x + (Math.random() - 0.5) * R, y: y + (Math.random() - 0.5) * R * 0.8, t: -Math.random() * 2, size: ev.base ? 3 : 1.4 });
        }
      }
    }
  }

  /** Bring the figures in line with the numbers (call once a frame). */
  update(s, dt, now) {
    const geo = this.geo, seen = new Set();
    for (const h of s.hexes) {
      const contested = h.p[0].army.some((n) => n) && (h.p[1].army.some((n) => n) || h.p[1].gar) || h.p[1].army.some((n) => n) && h.p[0].gar > 0;
      for (let t = 0; t < 2; t++) for (let k = 0; k < 4; k++) {
        const n = k < 3 ? h.p[t].army[k] : h.p[t].gar, key = `${h.id}:${t}:${k}`;
        seen.add(key);
        const g = this.group(key);
        g.n = n;
        const want = Math.min(n, CAP);
        let live = g.figs.filter((f) => !f.dieAt);
        while (live.length < want) {
          const sp = g.spawn || groupPos(geo, h.id, t, k, contested);
          const f = { x: sp[0] + (Math.random() - 0.5) * 400, y: sp[1] + (Math.random() - 0.5) * 300, face: t === 0 ? 1 : -1, atkAt: -9 };
          g.figs.push(f); live.push(f);
        }
        while (live.length > want) { const f = live.pop(); g.figs.splice(g.figs.indexOf(f), 1); }
        g.spawn = null;
        // Formation.
        const [ax, ay] = groupPos(geo, h.id, t, k, contested);
        const cols = Math.max(1, Math.ceil(Math.sqrt(g.figs.length * 1.5))), sp = R * 0.085;
        g.figs.forEach((f, i) => {
          if (f.walkAt && now < f.walkAt) return;
          const c = i % cols, r = Math.floor(i / cols);
          const tx = ax + (c - (cols - 1) / 2) * sp + (r & 1 ? sp / 2 : 0), ty = ay + r * sp * 0.6;
          const ox = f.x, oy = f.y, dist = Math.hypot(tx - f.x, ty - f.y), stepLen = R * 0.55 * dt;
          if (dist > stepLen) { f.x += (tx - f.x) / dist * stepLen; f.y += (ty - f.y) / dist * stepLen; } else { f.x = tx; f.y = ty; }
          f.moving = dist > 30;
          if (Math.abs(f.x - ox - (f.y - oy)) > 1) f.face = f.x - ox - (f.y - oy) > 0 ? 1 : -1;
        });
        // The fallen.
        for (const f of g.figs.slice()) if (f.dieAt && now >= f.dieAt) {
          g.figs.splice(g.figs.indexOf(f), 1);
          this.fx.push({ kind: 'fall', team: t, type: k, x: f.x, y: f.y, face: f.face, t: 0 });
        }
      }
    }
    for (const key of this.groups.keys()) if (!seen.has(key)) this.groups.delete(key);
    for (const f of this.fx) f.t += dt;
    this.fx = this.fx.filter((f) => f.t < (f.kind === 'fall' ? 1.2 : 0.8));
    this.runs = this.runs.filter((r) => now - r.t0 < 3.6);
  }

  /** Shots and lunges in this round's fights (call once a frame while resolving). */
  fightFx(s, now, fx, team) {
    if (s.phase !== P_RESOLVE || now - this.battleAt > 3.4) return;
    for (const hex of this.fights) {
      if (team >= 0 && !s.vis[team][hex]) continue;
      if (Math.random() > 0.35) continue;
      const t = rnd(2), mine = [], theirs = [];
      for (let k = 0; k < 4; k++) {
        const a = this.groups.get(`${hex}:${t}:${k}`), b = this.groups.get(`${hex}:${1 - t}:${k}`);
        if (a) for (const f of a.figs) mine.push({ f, k });
        if (b) for (const f of b.figs) theirs.push(f);
      }
      if (!mine.length || !theirs.length) continue;
      const { f, k } = mine[rnd(mine.length)], tgt = theirs[rnd(theirs.length)];
      if (k === 1) fx.add({ kind: 'shot', ax: f.x, ay: f.y, bx: tgt.x, by: tgt.y, arc: 14, size: 2, color: '#f0e8d0', dur: 0.3 }, now);
      else { f.atkAt = now; f.lx = tgt.x; f.ly = tgt.y; }
    }
  }

  /** Where scouts are now: [{team, x, y, face}]. */
  runners(now) {
    const out = [];
    for (const r of this.runs) {
      const p = Math.min(1, (now - r.t0) / 3.2) * (r.pts.length - 1), i = Math.min(r.pts.length - 2, Math.floor(p)), k = p - i;
      if (r.pts.length < 2) continue;
      const a = r.pts[i], b = r.pts[i + 1];
      out.push({ team: r.team, x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k + R * 0.3, face: b[0] - a[0] - (b[1] - a[1]) > 0 ? 1 : -1 });
    }
    return out;
  }

  /** Worker figures commuting on a hex for `team`: [{x, y, carry, face, work}]. */
  miners(s, hex, team, now) {
    const geo = this.geo, n = s.hexes[hex].p[team].w;
    if (!n) return [];
    const out = [], hall = geo.hall[hex], cr = geo.crystals[hex];
    const shown = Math.min(n, 8);
    for (let i = 0; i < shown; i++) {
      if (!cr.length || s.hexes[hex].res <= 0) { out.push({ x: hall[0] + R * 0.25 + (i % 4) * 200, y: hall[1] + R * 0.3 + Math.floor(i / 4) * 200, face: 1, idle: true }); continue; }
      const c = cr[i % cr.length], ph = (now * 0.3 + i * 0.381) % 1, tri = ph < 0.5 ? ph * 2 : 2 - ph * 2;
      const e = tri < 0.1 ? 0 : tri > 0.9 ? 1 : (tri - 0.1) / 0.8;
      const ax = hall[0] + R * 0.15, ay = hall[1] + R * 0.12;
      out.push({ x: ax + (c[0] - ax) * e, y: ay + (c[1] - ay) * e, carry: ph >= 0.5, face: (ph < 0.5 ? c[0] - ax - (c[1] - ay) : ay - c[1] - (ax - c[0])) > 0 ? 1 : -1, work: tri > 0.9 });
    }
    return out;
  }
}
