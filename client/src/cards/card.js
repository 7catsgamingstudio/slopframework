// Procedural playing cards for Batch2D: faces (rank, suit pips, court cards)
// and patterned backs, drawn centred on the origin of the current transform
// so they can be placed, rotated and scaled freely. Mirrors the card model of
// server/cards (suits 0-3 = clubs, diamonds, hearts, spades; ranks 1-13; a
// card with rank 0 is face down / hidden).

export const SUITS = Object.freeze({ CLUBS: 0, DIAMONDS: 1, HEARTS: 2, SPADES: 3 });
export const SUIT_GLYPHS = ['♣', '♦', '♥', '♠'];
export const SUIT_NAMES = ['Clubs', 'Diamonds', 'Hearts', 'Spades'];
const RANK_LABELS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const RANK_NAMES = ['', 'Ace', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King'];

/** @typedef {{i?: number, s: number, r: number}} CardFace  r = 0: hidden */

/** @param {CardFace} c */
export const isRed = (c) => c.s === 1 || c.s === 2;
/** @param {number} r */
export const rankLabel = (r) => RANK_LABELS[r] || '?';
/** "Jack of Diamonds" @param {CardFace} c */
export const cardName = (c) => (c && c.r ? `${RANK_NAMES[c.r]} of ${SUIT_NAMES[c.s]}` : 'a face-down card');

const INK_RED = '#c8102e', INK_BLACK = '#1b1b22';

// Pip positions (fractions of the inner face) for 2..10.
const PIPS = {
  2: [[0, -1], [0, 1]], 3: [[0, -1], [0, 0], [0, 1]],
  4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
  7: [[-1, -1], [1, -1], [0, -0.5], [-1, 0], [1, 0], [-1, 1], [1, 1]],
  8: [[-1, -1], [1, -1], [0, -0.5], [-1, 0], [1, 0], [0, 0.5], [-1, 1], [1, 1]],
  9: [[-1, -1], [1, -1], [-1, -1 / 3], [1, -1 / 3], [0, 0], [-1, 1 / 3], [1, 1 / 3], [-1, 1], [1, 1]],
  10: [[-1, -1], [1, -1], [0, -2 / 3], [-1, -1 / 3], [1, -1 / 3], [-1, 1 / 3], [1, 1 / 3], [0, 2 / 3], [-1, 1], [1, 1]],
};

/**
 * Text drawn at the screen's pixel density: `px` is screen pixels per local
 * unit, so the glyphs are rasterised at their on-screen size (crisp at any zoom).
 */
function text(b, str, x, y, size, color, px, o = {}) {
  b.push();
  b.scale(1 / px);
  b.text(str, x * px, y * px, { size: size * px, color, align: 'center', baseline: 'middle', weight: 700, font: o.font || 'Georgia, "Times New Roman", serif', ...o });
  b.pop();
}

/**
 * Draw a card centred on (0, 0) of the current transform.
 * @param {import('../gfx/batch2d.js').Batch2D} b
 * @param {CardFace|null} c  null or r = 0 draws the back
 * @param {{w?: number, h?: number, px?: number, back?: string, lift?: number, highlight?: string|null, alpha?: number}} [o]
 *   px = screen pixels per unit (for crisp text); lift raises the shadow (held cards).
 */
export function drawCard(b, c, o = {}) {
  const w = o.w || 84, h = o.h || 120, px = o.px || 1, rad = w * 0.09;
  const lift = o.lift || 0;
  b.rect(-w / 2 + 1 + lift * 4, -h / 2 + 2 + lift * 7, w, h, `rgba(0,0,0,${0.22 + lift * 0.1})`, rad + 1);
  if (!c || !c.r) drawBack(b, w, h, rad, o.back || '#2b4a9b');
  else drawFace(b, c, w, h, rad, px);
  if (o.highlight) b.rectOutline(-w / 2 - 3, -h / 2 - 3, w + 6, h + 6, o.highlight, 3, rad + 3);
}

function drawBack(b, w, h, rad, color) {
  b.rect(-w / 2, -h / 2, w, h, '#f7f3ea', rad);
  b.rect(-w / 2 + 4, -h / 2 + 4, w - 8, h - 8, color, rad * 0.6);
  // Diamond lattice.
  const cols = 4, rows = 6, cw = (w - 16) / cols, ch = (h - 16) / rows;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      b.push();
      b.translate(-w / 2 + 8 + cw * (i + 0.5), -h / 2 + 8 + ch * (j + 0.5));
      b.rotate(Math.PI / 4);
      const s = Math.min(cw, ch) * 0.42;
      b.rect(-s / 2, -s / 2, s, s, 'rgba(255,255,255,0.16)');
      b.pop();
    }
  }
  b.rectOutline(-w / 2 + 7, -h / 2 + 7, w - 14, h - 14, 'rgba(255,255,255,0.45)', 1.5, rad * 0.4);
  b.rectOutline(-w / 2, -h / 2, w, h, 'rgba(0,0,0,0.25)', 1, rad);
}

function drawFace(b, c, w, h, rad, px) {
  const ink = isRed(c) ? INK_RED : INK_BLACK, glyph = SUIT_GLYPHS[c.s] || '?';
  b.rect(-w / 2, -h / 2, w, h, '#fffdf7', rad);
  b.rectOutline(-w / 2, -h / 2, w, h, 'rgba(0,0,0,0.28)', 1, rad);
  const cs = w * 0.2;
  // Corner indices (and the same, upside down).
  for (const flip of [0, 1]) {
    b.push();
    if (flip) b.rotate(Math.PI);
    text(b, rankLabel(c.r), -w / 2 + w * 0.14, -h / 2 + h * 0.1, c.r === 10 ? cs * 0.85 : cs, ink, px);
    text(b, glyph, -w / 2 + w * 0.14, -h / 2 + h * 0.22, cs * 0.85, ink, px, { font: 'system-ui, sans-serif' });
    b.pop();
  }
  const iw = w * 0.26, ih = h * 0.3;
  if (c.r === 1) {
    text(b, glyph, 0, 0, w * 0.55, ink, px, { font: 'system-ui, sans-serif' });
  } else if (c.r >= 11) {
    // Court card: a framed panel with the rank letter and suit.
    const fw = w * 0.56, fh = h * 0.64;
    b.rect(-fw / 2, -fh / 2, fw, fh, isRed(c) ? '#fde4e4' : '#e4e8f4', 4);
    b.rect(-fw / 2, -fh / 2, fw, fh * 0.18, isRed(c) ? '#f2b544' : '#7a8bc4', 4);
    b.rectOutline(-fw / 2, -fh / 2, fw, fh, ink, 1.5, 4);
    text(b, rankLabel(c.r), 0, -fh * 0.02, w * 0.4, ink, px, { weight: 900 });
    text(b, glyph, 0, fh * 0.3, w * 0.2, ink, px, { font: 'system-ui, sans-serif' });
  } else {
    for (const [px0, py0] of PIPS[c.r] || []) {
      b.push();
      b.translate(px0 * iw, py0 * ih);
      if (py0 > 0) b.rotate(Math.PI);
      text(b, glyph, 0, 0, w * 0.2, ink, px, { font: 'system-ui, sans-serif' });
      b.pop();
    }
  }
}
