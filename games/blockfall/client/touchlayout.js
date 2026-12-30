// Where everything goes on a touch screen: the board, the opponents and the
// on-screen buttons. Portrait has the buttons under the board; landscape has
// them on both sides. Kept apart from main.js so that it can be tested.
import { W, H, HIDDEN } from './sim.js';

const ROWS = H - HIDDEN;
/** Room each side of the board for hold / next (see drawBoard): 24 + 2.8 cells. */
export const sideW = (s) => 24 + 2.8 * s;

/** @typedef {import('../lib/slop/index.js').TouchButton} TouchButton */

/** Small boards in `cols` columns inside a box. */
function smallBoards(slots, x, y, w, h, max) {
  const k = slots.length;
  if (!k) return [];
  let best = { s: 0, cols: 1 };
  for (let cols = 1; cols <= k; cols++) {
    const s = Math.min(max, Math.floor(Math.min((w / cols - 14) / W, (h / Math.ceil(k / cols) - 26) / ROWS)));
    if (s > best.s) best = { s, cols };
  }
  const { s, cols } = best;
  if (s < 2) return []; // no room worth drawing in
  // Each has a 6 px frame, and its name below.
  const cw = W * s + 14, ch = ROWS * s + 26, rows = Math.ceil(k / cols);
  return slots.map((slot, i) => {
    const row = Math.floor(i / cols), inRow = row === rows - 1 ? k - row * cols : cols;
    return { slot, x: Math.round(x + w / 2 - (inRow * cw) / 2 + (i % cols) * cw + 7), y: Math.round(y + row * ch), s };
  });
}

/**
 * @param {number} n boards in the match
 * @param {number} mine my slot
 * @param {number} width
 * @param {number} height
 * @returns {{own: {x: number, y: number, s: number}, others: {slot: number, x: number, y: number, s: number}[], buttons: TouchButton[]}}
 */
export function touchLayout(n, mine, width, height) {
  const slots = [...Array(n).keys()].filter((i) => i !== mine);
  const gap = 8, m = 10;
  /** @type {TouchButton} */
  const menu = { code: 'Touch:menu', x: m, y: m, w: 44, h: 40, icon: 'menu' };
  const button = (code, icon, label, color) => ({ code: 'Touch:' + code, icon, label, color });
  const left = button('left', 'left'), right = button('right', 'right'), soft = button('soft', 'down');
  const ccw = button('ccw', 'ccw'), cw = button('cw', 'cw'), hold = button('hold', undefined, 'HOLD', '#ffe14f'), hard = button('hard', 'drop', undefined, '#ff7ae2');

  if (height >= width) {
    // Two rows of four under the board: moves by the left thumb, turns by the right.
    const bw = Math.min(120, (width - 2 * m - 3 * gap) / 4), bh = Math.max(48, Math.min(76, height * 0.095));
    const x0 = width / 2 - (4 * bw + 3 * gap) / 2, y0 = height - m - 2 * bh - gap;
    const at = (b, col, row, cols = 1) => ({ ...b, x: x0 + col * (bw + gap), y: y0 + row * (bh + gap), w: bw * cols + gap * (cols - 1), h: bh });
    const strip = slots.length ? Math.min(126, height * 0.165) : 0;
    const top = m + Math.max(strip, 40) + 10, bottom = y0 - 16;
    // The widest cell with hold and next beside the board.
    const s = Math.max(6, Math.floor(Math.min((bottom - top) / ROWS, (width - 2 * (24 + 6)) / (W + 5.6))));
    const own = { x: Math.round(width / 2 - (W * s) / 2), y: Math.round(top + (bottom - top - ROWS * s) / 2), s };
    return {
      own,
      others: smallBoards(slots, m + 50, m, width - 2 * m - 50, strip, 6),
      buttons: [menu, at(soft, 0, 0, 2), at(hold, 2, 0), at(hard, 3, 0), at(left, 0, 1), at(right, 1, 1), at(ccw, 2, 1), at(cw, 3, 1)],
    };
  }
  // Landscape: a 2 x 2 block of buttons at each side, opponents above them.
  const s = Math.max(6, Math.floor(Math.min((height - 28) / ROWS, (width * 0.5) / (W + 5.6))));
  const own = { x: Math.round(width / 2 - (W * s) / 2), y: Math.round((height - ROWS * s) / 2), s };
  const free = own.x - sideW(s) - 6 - m;
  const bw = Math.min(104, (free - gap) / 2), bh = Math.max(44, Math.min(84, height * 0.21));
  const y0 = height - m - 2 * bh - gap - Math.min(24, height * 0.04);
  const L = (b, col, row, cols = 1) => ({ ...b, x: m + col * (bw + gap), y: y0 + row * (bh + gap), w: bw * cols + gap * (cols - 1), h: bh });
  const R = (b, col, row) => ({ ...b, x: width - m - 2 * bw - gap + col * (bw + gap), y: y0 + row * (bh + gap), w: bw, h: bh });
  const half = Math.ceil(slots.length / 2), boxH = y0 - m - 8;
  return {
    own,
    others: [
      ...smallBoards(slots.slice(0, half), m + 50, m, free - 50, boxH, 7),
      ...smallBoards(slots.slice(half), width - m - free, m, free, boxH, 7),
    ],
    buttons: [menu, L(soft, 0, 0, 2), L(left, 0, 1), L(right, 1, 1), R(hold, 0, 0), R(hard, 1, 0), R(ccw, 0, 1), R(cw, 1, 1)],
  };
}
