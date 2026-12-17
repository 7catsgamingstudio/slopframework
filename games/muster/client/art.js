// Muster art: every sprite is painted at start-up with Canvas2D (no image
// files) into one atlas texture: every unit and building in both team
// colours, mineral nodes, the aether geyser, trees and rocks. Each entry has its rectangle and an anchor
// (the point that stands on the ground).
import { UNIT_IDS, TEAM_COLORS, BUILDING_IDS, BUILDINGS } from './defs.js';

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
  peasant(g, c) {
    line(g, 40, 40, 52, 22, '#7a5530', 3); poly(g, [46, 20, 58, 22, 54, 26], '#b8c0cc');
    person(g, 30, 58, '#9a7a50', c, '#f0c8a0', null);
    g.beginPath(); g.arc(30, 25, 9, Math.PI, 0); g.fillStyle = '#d8c070'; g.fill(); g.lineWidth = 2; g.strokeStyle = INK; g.stroke();
  },
  drone(g, c) {
    for (const x of [20, 28, 36, 44]) line(g, x, 50, x - 3, 58, INK, 3);
    blob(g, 32, 46, 16, 10, '#7a6a3a');
    blob(g, 32, 42, 11, 6, c, null);
    blob(g, 47, 44, 6, 6, '#5a4a2a');
    line(g, 50, 40, 56, 32, INK, 2); line(g, 48, 39, 50, 30, INK, 2);
  },
  acolyte(g, c) {
    poly(g, [22, 58, 42, 58, 38, 28, 26, 28], '#4a4458');
    box(g, 29, 32, 6, 22, c, null);
    blob(g, 32, 24, 7, 7, '#d8d0e8');
    g.beginPath(); g.arc(32, 22, 8, Math.PI * 0.9, Math.PI * 2.1); g.fillStyle = '#3a3448'; g.fill(); g.lineWidth = 2; g.strokeStyle = INK; g.stroke();
    line(g, 42, 38, 46, 46, INK, 2);
    g.save(); g.globalAlpha = 0.5; blob(g, 47, 49, 7, 7, '#ffe080', null); g.restore();
    blob(g, 47, 49, 3, 3, '#fff4c0', INK, 1);
  },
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

// --- buildings ------------------------------------------------------------------------------------------
// One painter per race; the type picks size, height and an emblem. Cell 128x128,
// ground diamond centred at (64, 100), half-width 56 (the footprint radius).
const RACE_STYLE = [
  { wallL: '#c2b49a', wallR: '#9c8e76', roof: '#a8483a', roofD: '#7e3428', trim: '#6a4a2a' },  // Legion: stone and tile
  { wallL: '#7a6a42', wallR: '#5e5030', roof: '#4f7a3a', roofD: '#3a5e2a', trim: '#c8e05a' },  // Brood: hide and moss
  { wallL: '#5a5470', wallR: '#423c56', roof: '#2e2a3e', roofD: '#221e30', trim: '#b58aff' },  // Court: dusk stone
];
const EMBLEM = {
  barracks: 'sword', pit: 'fang', forge: 'anvil', stable: 'shoe', den: 'eye', lantern: 'flame', chapel: 'sun', grove: 'leaf',
  athenaeum: 'book', workshop: 'gear', thicket: 'thorn', gate: 'moon', aerie: 'wing', nest: 'wing', vault: 'gem',
};
function emblem(g, kind, x, y, col) {
  g.save(); g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 2.5; g.lineCap = 'round';
  const L = (a, b, c, d) => { g.beginPath(); g.moveTo(x + a, y + b); g.lineTo(x + c, y + d); g.stroke(); };
  switch (kind) {
    case 'sword': L(0, -8, 0, 7); L(-4, 3, 4, 3); break;
    case 'fang': g.beginPath(); g.moveTo(x - 5, y - 6); g.lineTo(x + 5, y - 6); g.lineTo(x, y + 8); g.closePath(); g.fill(); break;
    case 'anvil': g.fillRect(x - 6, y - 4, 12, 4); g.fillRect(x - 2, y, 4, 5); g.fillRect(x - 5, y + 5, 10, 2); break;
    case 'shoe': g.beginPath(); g.arc(x, y, 6, Math.PI * 0.15, Math.PI * 1.85, true); g.stroke(); break;
    case 'eye': g.beginPath(); g.ellipse(x, y, 7, 4, 0, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.arc(x, y, 2, 0, 7); g.fill(); break;
    case 'flame': g.beginPath(); g.moveTo(x, y - 8); g.quadraticCurveTo(x + 7, y + 2, x, y + 7); g.quadraticCurveTo(x - 7, y + 2, x, y - 8); g.fill(); break;
    case 'sun': g.beginPath(); g.arc(x, y, 3.5, 0, 7); g.fill(); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; L(Math.cos(a) * 5, Math.sin(a) * 5, Math.cos(a) * 8, Math.sin(a) * 8); } break;
    case 'leaf': g.beginPath(); g.ellipse(x, y, 4, 8, 0.5, 0, Math.PI * 2); g.fill(); break;
    case 'book': g.fillRect(x - 7, y - 5, 6, 10); g.fillRect(x + 1, y - 5, 6, 10); break;
    case 'gear': g.beginPath(); g.arc(x, y, 5, 0, 7); g.stroke(); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; L(Math.cos(a) * 5, Math.sin(a) * 5, Math.cos(a) * 8, Math.sin(a) * 8); } break;
    case 'thorn': L(-6, 6, 6, -6); L(-2, 2, -6, -2); L(2, -2, 6, 2); break;
    case 'moon': g.beginPath(); g.arc(x, y, 7, 0.6, Math.PI * 2 - 0.6); g.stroke(); break;
    case 'wing': g.beginPath(); g.moveTo(x - 8, y + 4); g.quadraticCurveTo(x - 2, y - 10, x + 8, y - 6); g.quadraticCurveTo(x + 2, y - 2, x - 8, y + 4); g.fill(); break;
    case 'gem': g.beginPath(); g.moveTo(x, y - 8); g.lineTo(x + 6, y); g.lineTo(x, y + 8); g.lineTo(x - 6, y); g.closePath(); g.fill(); break;
  }
  g.restore();
}

/** An iso box: footprint half-width hw (half-height hw/2) at (cx, cy), wall height h; returns the roof corners. */
function isoBox(g, cx, cy, hw, h, left, right) {
  const hh = hw / 2;
  poly(g, [cx - hw, cy, cx, cy + hh, cx, cy + hh - h, cx - hw, cy - h], left);
  poly(g, [cx, cy + hh, cx + hw, cy, cx + hw, cy - h, cx, cy + hh - h], right);
  return { l: [cx - hw, cy - h], f: [cx, cy + hh - h], r: [cx + hw, cy - h], b: [cx, cy - hh - h] };
}

function building(g, type, B, c, ox, oy) {
  const st = RACE_STYLE[B.race], cx = ox + 64, cy = oy + 100;
  const tower = B.tier === 9, hall = B.hall;
  // Ground pad.
  poly(g, [cx - 58, cy, cx, cy + 29, cx + 58, cy, cx, cy - 29], B.race === 1 ? '#5a4a2a' : '#7a7462', null);
  if (tower) {
    const t = isoBox(g, cx, cy - 4, 20, 64, st.wallL, st.wallR);
    if (B.race === 0) poly(g, [t.l[0] - 4, t.l[1], t.f[0], t.f[1] + 4, t.r[0] + 4, t.r[1], cx, t.b[1] - 24], st.roof);
    else if (B.race === 1) { blob(g, cx, t.b[1] + 4, 16, 12, st.roof); for (const dx of [-10, 0, 10]) poly(g, [cx + dx - 3, t.b[1] + 2, cx + dx, t.b[1] - 14, cx + dx + 3, t.b[1] + 2], '#e8e0b0'); }
    else { poly(g, [cx - 8, t.b[1] + 14, cx, t.b[1] - 22, cx + 8, t.b[1] + 14], st.trim); }
    blob(g, cx - 10, cy - 34, 3, 4, c, null); blob(g, cx + 10, cy - 34, 3, 4, c, null);
    return;
  }
  const hw = hall ? 54 : 44, h = hall ? 40 : B.tier >= 3 ? 34 : 28;
  if (B.race === 1) {
    // A living mound.
    blob(g, cx, cy - 10, hw, hw * 0.62, st.wallR);
    blob(g, cx - 6, cy - 16, hw * 0.8, hw * 0.5, st.wallL, null);
    blob(g, cx, cy - 28 - (hall ? 8 : 0), hw * 0.55, hw * 0.38, st.roof);
    for (let i = 0; i < (hall ? 7 : 5); i++) {
      const a = Math.PI * (0.15 + i * 0.7 / (hall ? 6 : 4)), x = cx - Math.cos(a) * hw * 0.85, y = cy - 18 - Math.sin(a) * hw * 0.45;
      poly(g, [x - 3, y + 2, x - (cx - x) * 0.08, y - 12, x + 3, y + 2], '#e8e0b0', INK, 1.5);
    }
    blob(g, cx, cy - 2, 12, 8, '#2a2014');
    for (const [dx, dy] of [[-22, -12], [20, -16], [0, -30]]) { g.save(); g.globalAlpha = 0.85; blob(g, cx + dx, cy + dy, 4, 3, c, null); g.restore(); }
    if (EMBLEM[type]) emblem(g, EMBLEM[type], cx + 24, cy - 2, st.trim);
    if (hall) { g.save(); g.globalAlpha = 0.6; blob(g, cx, cy - 46, 8, 8, '#c8f04a', null); g.restore(); }
    return;
  }
  const t = isoBox(g, cx, cy - 4, hw, h, st.wallL, st.wallR);
  if (B.race === 0) {
    // Gabled tile roof.
    const rh = hall ? 30 : 22;
    poly(g, [t.l[0] - 3, t.l[1], t.f[0], t.f[1] + 2, cx - hw / 2, (t.l[1] + t.f[1]) / 2 - rh], st.roof);
    poly(g, [t.f[0], t.f[1] + 2, t.r[0] + 3, t.r[1], cx + hw / 2, (t.r[1] + t.b[1]) / 2 - rh, cx - hw / 2, (t.l[1] + t.f[1]) / 2 - rh], st.roofD);
    // Door and banner.
    poly(g, [cx + 8, cy + 14, cx + 18, cy + 9, cx + 18, cy - 7, cx + 8, cy - 2], '#3a2a20');
    box(g, cx - 30, cy - 26, 8, 14, c);
    if (hall) { line(g, cx + hw / 2, (t.r[1] + t.b[1]) / 2 - rh, cx + hw / 2, (t.r[1] + t.b[1]) / 2 - rh - 26, st.trim, 3); poly(g, [cx + hw / 2 + 1, (t.r[1] + t.b[1]) / 2 - rh - 26, cx + hw / 2 + 20, (t.r[1] + t.b[1]) / 2 - rh - 21, cx + hw / 2 + 1, (t.r[1] + t.b[1]) / 2 - rh - 16], c); }
  } else {
    // Flat dark roof with a glowing crystal.
    poly(g, [t.l[0], t.l[1], t.f[0], t.f[1], t.r[0], t.r[1], t.b[0], t.b[1]], st.roof);
    const ch = hall ? 40 : 26;
    g.save(); g.globalAlpha = 0.35; blob(g, cx, t.f[1] - hw / 2 - ch / 2, 16, 16, st.trim, null); g.restore();
    poly(g, [cx, t.f[1] - hw / 2 - ch, cx + 9, t.f[1] - hw / 2 - ch / 2, cx, t.f[1] - hw / 2 + 4, cx - 9, t.f[1] - hw / 2 - ch / 2], st.trim, '#ffffff', 1.5);
    box(g, cx - 34, cy - 24, 6, 16, c, null); box(g, cx + 26, cy - 24, 6, 16, c, null);
    poly(g, [cx - 6, cy + 18, cx + 6, cy + 18, cx + 6, cy + 2, cx - 6, cy + 2], '#18141f');
  }
  if (EMBLEM[type]) emblem(g, EMBLEM[type], cx - hw / 2, cy - h / 2 - 2, B.race === 0 ? '#3a2a20' : st.trim);
}

function mineral(g, ox, oy, k) {
  const cols = ['#5fd0e0', '#7ee6f0', '#3fa8c0'];
  poly(g, [ox + 6, oy + 50, ox + 26, oy + 58, ox + 46, oy + 50, ox + 26, oy + 42], '#4a4a44', null);
  const shards = [[14, 48, 10, 30], [26, 52, 12, 40 - k * 4], [38, 48, 9, 26 + k * 3], [20, 54, 7, 18], [33, 56, 7, 16]];
  shards.forEach(([x, y, w, h], i) => poly(g, [ox + x - w / 2, oy + y, ox + x, oy + y - h, ox + x + w / 2, oy + y], cols[(i + k) % 3]));
}
function geyser(g, ox, oy) {
  poly(g, [ox + 4, oy + 60, ox + 36, oy + 76, ox + 68, oy + 60, ox + 36, oy + 44], '#4a4458');
  poly(g, [ox + 18, oy + 60, ox + 36, oy + 68, ox + 54, oy + 60, ox + 36, oy + 52], '#221a30');
  g.save(); g.globalAlpha = 0.45; blob(g, ox + 36, oy + 40, 14, 22, '#c08aff', null); g.restore();
  g.save(); g.globalAlpha = 0.7; blob(g, ox + 36, oy + 50, 7, 12, '#e8d0ff', null); g.restore();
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
 * Names: `${unit}_${team}`, `${building}_${team}`, ore_0..2, gas, tree_0..2, rock_0..1.
 */
export function paintAtlas() {
  const cv = document.createElement('canvas');
  cv.width = 2048; cv.height = 1024;
  const g = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
  const sprites = {};
  UNIT_IDS.forEach((u, i) => {
    for (let t = 0; t < 2; t++) {
      const k = i * 2 + t, x = (k % 32) * 64, y = Math.floor(k / 32) * 64;
      g.save(); g.translate(x, y);
      g.beginPath(); g.rect(0, 0, 64, 64); g.clip();
      PAINT[u](g, TEAM_COLORS[t]);
      g.restore();
      sprites[`${u}_${t}`] = { x, y, w: 64, h: 64, ax: 32, ay: 60 };
    }
  });
  BUILDING_IDS.forEach((id, i) => {
    for (let t = 0; t < 2; t++) {
      const k = i * 2 + t, x = (k % 16) * 128, y = 128 + Math.floor(k / 16) * 128;
      g.save(); g.beginPath(); g.rect(x, y, 128, 128); g.clip();
      building(g, id, BUILDINGS[id], TEAM_COLORS[t], x, y);
      g.restore();
      sprites[`${id}_${t}`] = { x, y, w: 128, h: 128, ax: 64, ay: 100 };
    }
  });
  const Y = 128 + 3 * 128;
  for (let i = 0; i < 3; i++) { mineral(g, i * 56, Y, i); sprites[`ore_${i}`] = { x: i * 56, y: Y, w: 52, h: 64, ax: 26, ay: 50 }; }
  geyser(g, 176, Y); sprites.gas = { x: 176, y: Y, w: 72, h: 80, ax: 36, ay: 60 };
  for (let i = 0; i < 3; i++) { tree(g, 256 + i * 48, Y, i); sprites[`tree_${i}`] = { x: 256 + i * 48, y: Y, w: 48, h: 64, ax: 24, ay: 60 }; }
  for (let i = 0; i < 2; i++) { rock(g, 400 + i * 48, Y, i); sprites[`rock_${i}`] = { x: 400 + i * 48, y: Y, w: 48, h: 40, ax: 24, ay: 32 }; }
  return { canvas: cv, sprites };
}

/** Display size of a unit sprite relative to the 64 px cell (bigger bodies draw bigger). */
export function unitScale(r) { return 1.0 + (r - 240) / 450; }
