// Muster art: every sprite is painted at start-up with Canvas2D (no image
// files) into one atlas texture: 18 unit types in both team colours, the two
// keeps, shrines, trees and rocks. Each entry has its rectangle and an anchor
// (the point that stands on the ground).
import { UNIT_IDS, TEAM_COLORS } from './defs.js';

const INK = '#1b1424';

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v) => Math.max(0, Math.min(255, Math.round(f >= 0 ? v + (255 - v) * f : v * (1 + f))));
  return `rgb(${c((n >> 16) & 255)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

/** @param {CanvasRenderingContext2D} g */
function blob(g, x, y, rx, ry, fill, stroke = INK, lw = 2) {
  g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  g.fillStyle = fill; g.fill();
  if (stroke) { g.lineWidth = lw; g.strokeStyle = stroke; g.stroke(); }
}
function box(g, x, y, w, h, fill, stroke = INK, lw = 2) {
  g.fillStyle = fill; g.fillRect(x, y, w, h);
  if (stroke) { g.lineWidth = lw; g.strokeStyle = stroke; g.strokeRect(x, y, w, h); }
}
function line(g, x1, y1, x2, y2, col, lw = 2) {
  g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.lineCap = 'round'; g.lineWidth = lw; g.strokeStyle = col; g.stroke();
}
function poly(g, pts, fill, stroke = INK, lw = 2) {
  g.beginPath(); g.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
  g.closePath(); g.fillStyle = fill; g.fill();
  if (stroke) { g.lineWidth = lw; g.strokeStyle = stroke; g.stroke(); }
}
/** A little person: legs, body (tabard in team colour), head; returns the hand positions. */
function person(g, cx, foot, body, tabard, head = '#f0c8a0', helm = null) {
  line(g, cx - 4, foot - 12, cx - 5, foot, INK, 4); line(g, cx + 4, foot - 12, cx + 5, foot, INK, 4);
  poly(g, [cx - 9, foot - 26, cx + 9, foot - 26, cx + 10, foot - 10, cx - 10, foot - 10], body);
  box(g, cx - 4, foot - 25, 8, 14, tabard, null);
  blob(g, cx, foot - 32, 7, 7, head);
  if (helm) { g.beginPath(); g.arc(cx, foot - 33, 7.5, Math.PI, 0); g.fillStyle = helm; g.fill(); g.lineWidth = 2; g.strokeStyle = INK; g.stroke(); }
  return { lx: cx - 10, rx: cx + 10, hy: foot - 20 };
}

const PAINT = {
  pikeman(g, c) {
    line(g, 18, 58, 52, 4, '#7a5530', 3); line(g, 50, 4, 54, 0, '#d8dde8', 4);
    person(g, 32, 58, '#8a8f9a', c, '#f0c8a0', '#9aa3b0');
    blob(g, 22, 40, 7, 9, shade(c, -0.25));
  },
  crossbow(g, c) {
    person(g, 32, 58, '#7a6a5a', c, '#f0c8a0', '#6a5040');
    line(g, 26, 36, 50, 36, '#6a4a2a', 4); line(g, 46, 28, 46, 44, '#3a2a1a', 3);
  },
  knight(g, c) {
    blob(g, 32, 44, 20, 9, '#8a5a34');
    line(g, 16, 50, 16, 60, INK, 4); line(g, 26, 51, 26, 60, INK, 4); line(g, 38, 51, 38, 60, INK, 4); line(g, 48, 50, 48, 60, INK, 4);
    blob(g, 51, 36, 6, 9, '#8a5a34');
    poly(g, [24, 38, 40, 38, 38, 48, 26, 48], c);
    poly(g, [27, 22, 37, 22, 38, 38, 26, 38], '#b8c0cc');
    blob(g, 32, 16, 7, 7, '#c8d0dc'); box(g, 28, 15, 8, 2, INK, null);
    line(g, 20, 30, 62, 18, '#d8dde8', 3);
  },
  trebuchet(g, c) {
    poly(g, [10, 54, 54, 54, 32, 22], '#8a6034');
    line(g, 32, 22, 12, 8, '#6a4424', 4); line(g, 32, 22, 46, 34, '#6a4424', 4);
    box(g, 42, 32, 10, 10, '#5a5a62');
    blob(g, 16, 56, 6, 6, '#4a3420'); blob(g, 48, 56, 6, 6, '#4a3420');
    box(g, 26, 40, 12, 6, c);
  },
  chaplain(g, c) {
    poly(g, [22, 58, 42, 58, 38, 26, 26, 26], '#e8e0cc');
    box(g, 29, 28, 6, 28, c, null);
    blob(g, 32, 20, 7, 7, '#f0c8a0');
    line(g, 46, 58, 46, 14, '#7a5530', 3); blob(g, 46, 12, 5, 5, '#fff2a0', '#c8a030');
  },
  gryphon(g, c) {
    poly(g, [32, 30, 6, 12, 14, 34], '#e8d8a8'); poly(g, [32, 30, 58, 12, 50, 34], '#e8d8a8');
    blob(g, 32, 38, 15, 10, '#c8a060');
    blob(g, 46, 28, 7, 7, '#f0f0e8'); poly(g, [52, 28, 60, 30, 52, 32], '#e8b030');
    poly(g, [26, 30, 36, 30, 36, 22, 26, 22], c); blob(g, 31, 17, 5, 5, '#f0c8a0');
  },
  thornling(g, c) {
    for (let i = 0; i < 7; i++) { const a = Math.PI * (0.1 + i / 7.5); line(g, 32, 48, 32 - Math.cos(a) * 18, 48 - Math.sin(a) * 18, '#5a8a2a', 3); }
    blob(g, 32, 48, 12, 9, '#6fbf3a');
    blob(g, 28, 46, 2.5, 2.5, c, null); blob(g, 36, 46, 2.5, 2.5, c, null);
  },
  spitter(g, c) {
    blob(g, 32, 46, 16, 12, '#a8c83a');
    blob(g, 40, 40, 8, 7, '#c8e05a'); blob(g, 44, 41, 3, 3, '#3a2a1a', null);
    blob(g, 30, 42, 3, 3, c, null);
    line(g, 22, 56, 20, 60, INK, 3); line(g, 40, 56, 42, 60, INK, 3);
  },
  bramblehulk(g, c) {
    blob(g, 32, 40, 26, 20, '#6a5a2a');
    for (let i = 0; i < 9; i++) { const a = Math.PI * (0.05 + i / 9); line(g, 32 + Math.cos(a) * 22, 40 - Math.sin(a) * 16, 32 + Math.cos(a) * 31, 40 - Math.sin(a) * 25, '#3a5a1a', 3); }
    blob(g, 32, 40, 18, 12, '#4a7a2a', null);
    blob(g, 25, 36, 3, 3, c, null); blob(g, 39, 36, 3, 3, c, null);
  },
  stalker(g, c) {
    blob(g, 30, 46, 18, 7, '#2a4a3a');
    blob(g, 48, 40, 7, 6, '#2a4a3a'); poly(g, [46, 34, 49, 28, 52, 34], '#2a4a3a');
    line(g, 16, 50, 14, 60, INK, 3); line(g, 24, 52, 24, 60, INK, 3); line(g, 36, 52, 38, 60, INK, 3); line(g, 44, 50, 46, 60, INK, 3);
    line(g, 12, 44, 4, 36, '#2a4a3a', 3);
    blob(g, 50, 39, 2, 2, c, null);
  },
  shaman(g, c) {
    poly(g, [20, 58, 44, 58, 38, 28, 26, 28], '#5a7a3a');
    for (let i = 0; i < 5; i++) blob(g, 24 + i * 4, 30 + (i % 2) * 3, 4, 3, '#7aa84a', null);
    blob(g, 32, 22, 7, 7, '#a8906a'); box(g, 30, 34, 4, 22, c, null);
    line(g, 18, 58, 16, 16, '#6a4a2a', 3); blob(g, 16, 14, 5, 4, '#8adf5a');
  },
  wasps(g, c) {
    for (const [x, y] of [[20, 26], [42, 20], [34, 40]]) {
      blob(g, x - 3, y - 5, 5, 3, '#e8f4ffcc', '#8aa0b0', 1); blob(g, x + 3, y - 5, 5, 3, '#e8f4ffcc', '#8aa0b0', 1);
      blob(g, x, y, 6, 4, '#f0c020'); line(g, x - 2, y - 3, x - 2, y + 3, INK, 2); line(g, x + 2, y - 3, x + 2, y + 3, INK, 2);
      blob(g, x + 6, y, 2, 2, c, null);
    }
  },
  husk(g, c) {
    line(g, 26, 46, 25, 60, INK, 6); line(g, 38, 46, 39, 60, INK, 6);
    box(g, 20, 24, 24, 24, '#8a8a92');
    box(g, 25, 12, 14, 12, '#9a9aa2'); box(g, 28, 16, 8, 3, c, null);
    line(g, 26, 30, 38, 42, '#b58aff', 2);
    box(g, 12, 26, 8, 18, '#7a7a82'); box(g, 44, 26, 8, 18, '#7a7a82');
  },
  wisp(g, c) {
    g.save(); g.globalAlpha = 0.35; blob(g, 32, 28, 16, 16, c, null); g.restore();
    poly(g, [32, 8, 42, 28, 32, 40, 22, 28], '#fff0a0', '#c89030');
    blob(g, 32, 28, 5, 6, '#ffffff', null);
    line(g, 32, 40, 32, 50, '#a08060', 2); box(g, 28, 50, 8, 6, '#5a4a3a');
  },
  sentinel(g, c) {
    poly(g, [18, 58, 46, 58, 42, 14, 22, 14], '#7a7a86');
    poly(g, [22, 14, 42, 14, 32, 4], '#9a9aa8');
    blob(g, 32, 26, 6, 6, '#b58aff'); blob(g, 32, 26, 3, 3, c, null);
    line(g, 22, 40, 42, 40, '#5a5a66', 2); line(g, 21, 48, 43, 48, '#5a5a66', 2);
  },
  shade(g, c) {
    g.save(); g.globalAlpha = 0.85;
    poly(g, [32, 10, 46, 30, 42, 58, 36, 50, 32, 60, 28, 50, 22, 58, 18, 30], '#2a2038', '#5a3a8a');
    g.restore();
    blob(g, 28, 24, 2.5, 2, '#d0a0ff', null); blob(g, 36, 24, 2.5, 2, '#d0a0ff', null);
    line(g, 46, 34, 56, 24, c, 3);
  },
  arcanist(g, c) {
    poly(g, [20, 58, 44, 58, 38, 26, 26, 26], '#4a3a7a');
    box(g, 29, 30, 6, 26, c, null);
    poly(g, [24, 22, 40, 22, 32, 4], '#3a2a6a'); blob(g, 32, 22, 6, 5, '#c8b0a0');
    box(g, 42, 18, 12, 9, '#e8e0c8'); line(g, 48, 18, 48, 27, INK, 1);
    blob(g, 16, 30, 4, 4, '#b58aff', null);
  },
  colossus(g, c) {
    box(g, 16, 44, 12, 16, '#6a6a74'); box(g, 36, 44, 12, 16, '#6a6a74');
    box(g, 10, 12, 44, 34, '#8a8a96');
    box(g, 24, 2, 16, 12, '#9a9aa6'); box(g, 27, 6, 10, 3, c, null);
    box(g, 2, 16, 8, 26, '#7a7a86'); box(g, 54, 16, 8, 26, '#7a7a86');
    line(g, 18, 20, 30, 38, '#b58aff', 2); line(g, 46, 18, 36, 34, '#b58aff', 2);
  },
};

function keep(g, c, ox, oy) {
  // A square tower on a base (160x160 cell, ground at y=140).
  const w = (x, y) => [ox + x, oy + y];
  poly(g, [...w(20, 120), ...w(80, 150), ...w(140, 120), ...w(80, 92)], '#6a7a5a');
  poly(g, [...w(40, 118), ...w(80, 138), ...w(80, 60), ...w(40, 44)], '#a8a29a');
  poly(g, [...w(80, 138), ...w(120, 118), ...w(120, 44), ...w(80, 60)], '#8a847c');
  for (let i = 0; i < 3; i++) {
    box(g, ox + 44 + i * 12, oy + 34 + i * 5, 7, 10, '#a8a29a');
    box(g, ox + 86 + i * 12, oy + 44 - i * 5, 7, 10, '#8a847c');
  }
  poly(g, [...w(80, 120), ...w(96, 112), ...w(96, 92), ...w(80, 100)], '#3a2a20');
  line(g, ox + 80, oy + 30, ox + 80, oy + 4, '#4a3a2a', 3);
  poly(g, [...w(81, 5), ...w(106, 12), ...w(81, 19)], c);
  g.fillStyle = shade(c, -0.3); g.fillRect(ox + 52, oy + 66, 16, 18);
  g.fillStyle = c; g.fillRect(ox + 55, oy + 69, 10, 12);
}

function shrine(g, c, ox, oy) {
  poly(g, [ox + 8, oy + 82, ox + 32, oy + 94, ox + 56, oy + 82, ox + 32, oy + 70], '#8a8a80');
  poly(g, [ox + 22, oy + 82, ox + 42, oy + 82, ox + 38, oy + 30, ox + 26, oy + 30], '#b8b4a8');
  g.save(); g.globalAlpha = 0.4; blob(g, ox + 32, oy + 20, 16, 16, c, null); g.restore();
  poly(g, [ox + 32, oy + 4, ox + 40, oy + 20, ox + 32, oy + 34, ox + 24, oy + 20], c, '#ffffff', 1.5);
}

function tree(g, ox, oy, k) {
  const greens = ['#2f6a3a', '#3a7a3a', '#2a5a40'];
  line(g, ox + 24, oy + 62, ox + 24, oy + 44, '#5a3a20', 5);
  for (let i = 0; i < 3; i++) poly(g, [ox + 24, oy + 4 + i * 12, ox + 42 - i * 0, oy + 30 + i * 12, ox + 6, oy + 30 + i * 12], greens[(i + k) % 3]);
}
function rock(g, ox, oy, k) {
  poly(g, [ox + 4, oy + 36, ox + 10 + k * 2, oy + 14, ox + 26, oy + 6, ox + 42, oy + 16 - k * 3, ox + 46, oy + 36], '#7a7670');
  poly(g, [ox + 10 + k * 2, oy + 14, ox + 26, oy + 6, ox + 24, oy + 20], '#9a968e', null);
}

/**
 * Paint the atlas. Returns {canvas, sprites: {name: {x, y, w, h, ax, ay}}}.
 * Names: `${unit}_${team}`, keep_0/1, shrine_n (neutral) / shrine_0 / shrine_1, tree_0..2, rock_0..1.
 */
export function paintAtlas() {
  const cv = document.createElement('canvas');
  cv.width = 1024; cv.height = 512;
  const g = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
  const sprites = {};
  UNIT_IDS.forEach((u, i) => {
    for (let t = 0; t < 2; t++) {
      const k = i * 2 + t, x = (k % 16) * 64, y = Math.floor(k / 16) * 64;
      g.save(); g.translate(x, y);
      g.beginPath(); g.rect(0, 0, 64, 64); g.clip();
      PAINT[u](g, TEAM_COLORS[t]);
      g.restore();
      sprites[`${u}_${t}`] = { x, y, w: 64, h: 64, ax: 32, ay: 60 };
    }
  });
  for (let t = 0; t < 2; t++) { keep(g, TEAM_COLORS[t], t * 160, 192); sprites[`keep_${t}`] = { x: t * 160, y: 192, w: 160, h: 160, ax: 80, ay: 135 }; }
  ['#e8e8f0', TEAM_COLORS[0], TEAM_COLORS[1]].forEach((c, i) => {
    shrine(g, c, 320 + i * 64, 192);
    sprites[['shrine_n', 'shrine_0', 'shrine_1'][i]] = { x: 320 + i * 64, y: 192, w: 64, h: 96, ax: 32, ay: 84 };
  });
  for (let i = 0; i < 3; i++) { tree(g, 512 + i * 48, 192, i); sprites[`tree_${i}`] = { x: 512 + i * 48, y: 192, w: 48, h: 64, ax: 24, ay: 60 }; }
  for (let i = 0; i < 2; i++) { rock(g, 656 + i * 48, 192, i); sprites[`rock_${i}`] = { x: 656 + i * 48, y: 192, w: 48, h: 40, ax: 24, ay: 32 }; }
  return { canvas: cv, sprites };
}

/** Display size of a unit sprite relative to the 64 px cell (bigger bodies draw bigger). */
export function unitScale(r) { return 1.0 + (r - 240) / 450; }
