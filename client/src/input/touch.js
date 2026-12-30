// On-screen buttons and swipes for touch screens. They press ordinary input
// codes ("Touch:left"), so a game binds them like keys and the rest of its
// code does not change:
//
//   input.bind('left', ['ArrowLeft', 'Touch:left']);
//   const touch = new TouchControls(input);
//   app.run(() => {
//     touch.buttons = playing && touch.visible ? [{ code: 'Touch:left', x, y, w, h, icon: 'left' }, ...] : [];
//     touch.update();                   // before reading the input
//     ...
//     touch.draw(app.batch);
//   });
//
// Any number of fingers work at once, and a finger may slide from one button
// to the next. Quick presses queue up, each lasting at least `hold` seconds
// with as long a gap after it, so a fixed-step simulation never misses one.
// Better still, give `tick` the simulation's step count: then a press lasts
// exactly until the simulation has seen it, and nothing waits longer.

/**
 * @typedef {'left'|'right'|'down'|'drop'|'cw'|'ccw'|'menu'} TouchIcon
 * @typedef {{code: string, x: number, y: number, w: number, h: number, icon?: TouchIcon, label?: string, color?: string}} TouchButton
 *
 * Swipes anywhere outside the buttons. `step` is the distance in CSS px that
 * counts as one press of left/right (so a piece can follow the finger). Leave
 * out the codes you don't need.
 * @typedef {{step: number, left?: string, right?: string, down?: string, tap?: string, flickDown?: string, flickUp?: string}} SwipePad
 *
 * @typedef {{x: number, y: number, x0: number, y0: number, t0: number, button: string|null, swipe: boolean,
 *   axis: ''|'x'|'y', stepX: number, holding: string|null}} Finger
 * @typedef {{down: boolean, since: number, tick: number, held: number, taps: number}} CodeState
 */

const TAP_TIME = 0.25, FLICK_TIME = 0.28, SLOP = 10;

export class TouchControls {
  /**
   * @param {import('./input.js').Input} input
   * @param {{hold?: number, now?: () => number}} [o]
   */
  constructor(input, { hold = 0.036, now = () => performance.now() / 1000 } = {}) {
    this.input = input;
    this.hold = hold;
    /** The simulation's step count, if there is one (see above). @type {(() => number)|null} */
    this.tick = null;
    this.now = now;
    /** The buttons on screen now; set them every frame (none = off). @type {TouchButton[]} */
    this.buttons = [];
    /** Swipes outside the buttons (null = off). @type {SwipePad|null} */
    this.swipe = null;
    /** Show touch controls? True on touch devices, until a key, mouse or gamepad is used. */
    this.visible = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    /** @type {Map<number, Finger>} */
    this.fingers = new Map();
    /** @type {Map<string, CodeState>} */
    this.codes = new Map();

    const el = input.element;
    if (!el) return;
    const at = (/** @type {PointerEvent} */ e) => { const r = el.getBoundingClientRect(); return /** @type {[number, number]} */ ([e.clientX - r.left, e.clientY - r.top]); };
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') { this.visible = false; return; }
      this.visible = true;
      this.start(e.pointerId, ...at(e), e.timeStamp / 1000);
    });
    el.addEventListener('pointermove', (e) => { if (e.pointerType !== 'mouse') this.move(e.pointerId, ...at(e)); });
    el.addEventListener('pointerup', (e) => this.end(e.pointerId, false, e.timeStamp / 1000));
    el.addEventListener('pointercancel', (e) => this.end(e.pointerId, true));
    window.addEventListener('keydown', () => { if (!input.textFocused()) this.visible = false; });
    window.addEventListener('blur', () => this.reset());
    // No text selection, magnifier or callout when a finger rests on the canvas.
    Object.assign(el.style, { userSelect: 'none', webkitUserSelect: 'none', webkitTouchCallout: 'none' });
    el.addEventListener('touchstart', (e) => { if (this.on) e.preventDefault(); }, { passive: false });
  }

  /** Are there controls on screen? */
  get on() { return this.buttons.length > 0 || !!this.swipe; }

  /** Let go of everything. */
  reset() {
    this.fingers.clear();
    for (const [code, s] of this.codes) if (s.down) this.input.release(code);
    this.codes.clear();
  }

  /** Is this code's button or swipe held down? @param {string} code */
  isHeld(code) { return (this.codes.get(code)?.held || 0) > 0; }

  // --- fingers ---------------------------------------------------------------------

  /** @param {number} id @param {number} x @param {number} y @param {number} [time] seconds: when it happened, which a slow frame may report late */
  start(id, x, y, time = this.now()) {
    if (!this.on) return;
    const b = this._at(x, y, 0);
    /** @type {Finger} */
    const f = { x, y, x0: x, y0: y, t0: time, button: null, swipe: !b && !!this.swipe, axis: '', stepX: x, holding: null };
    this.fingers.set(id, f);
    if (b) this._button(f, b.code);
  }

  /** @param {number} id @param {number} x @param {number} y */
  move(id, x, y) {
    const f = this.fingers.get(id);
    if (!f) return;
    f.x = x; f.y = y;
    const p = this.swipe;
    if (!f.swipe) {
      // Slide between buttons; a little outside still counts as the same one.
      const same = f.button && this.buttons.find((b) => b.code === f.button);
      if (same && inside(same, x, y, 0)) return;
      const b = this._at(x, y, 0) || (same && inside(same, x, y, 16) ? same : null);
      this._button(f, b ? b.code : null);
      return;
    }
    if (!p) return;
    const dx = x - f.x0, dy = y - f.y0;
    if (!f.axis && Math.hypot(dx, dy) > SLOP) {
      f.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      f.stepX = f.x0;
    }
    if (f.axis === 'x') {
      while (Math.abs(x - f.stepX) >= p.step) {
        const right = x > f.stepX;
        f.stepX += right ? p.step : -p.step;
        // Turning back takes back moves still waiting in the queue.
        const back = this.codes.get((right ? p.left : p.right) || '');
        if (back && back.taps > 0) back.taps--;
        else this.tap(right ? p.right : p.left);
      }
    } else if (f.axis === 'y' && p.down && !f.holding && dy > p.step * 1.5) {
      f.holding = p.down;
      this._hold(p.down);
    }
  }

  /** @param {number} id @param {boolean} [cancelled] @param {number} [time] */
  end(id, cancelled = false, time = this.now()) {
    const f = this.fingers.get(id);
    if (!f) return;
    this.fingers.delete(id);
    this._button(f, null);
    if (f.holding) this._unhold(f.holding);
    const p = this.swipe;
    if (cancelled || !f.swipe || !p) return;
    const t = time - f.t0, dy = f.y - f.y0;
    if (!f.axis) { if (t < TAP_TIME) this.tap(p.tap); return; }
    if (f.axis !== 'y' || t > FLICK_TIME || Math.abs(dy) < p.step * 2) return;
    this.tap(dy > 0 ? p.flickDown : p.flickUp);
  }

  /** The nearest button within `slack` px of a point. */
  _at(x, y, slack) { return this.buttons.find((b) => inside(b, x, y, slack)); }

  _button(f, code) {
    if (f.button === code) return;
    if (f.button) this._unhold(f.button);
    f.button = code;
    if (code) this._hold(code);
  }

  // --- codes -----------------------------------------------------------------------

  /** @returns {CodeState} */
  _code(code) {
    let s = this.codes.get(code);
    if (!s) this.codes.set(code, s = { down: false, since: -Infinity, tick: NaN, held: 0, taps: 0 });
    return s;
  }

  /** Press a code once (queued after the presses already waiting). @param {string} [code] */
  tap(code) {
    if (!code) return;
    const s = this._code(code);
    s.taps++;
    this._step(code, s, false);
  }

  _hold(code) { this._code(code).held++; this.tap(code); }
  _unhold(code) { const s = this._code(code); s.held = Math.max(0, s.held - 1); }

  /** Move a code along its queue of presses. */
  _step(code, s, mayRelease) {
    const t = this.now(), tick = this.tick ? this.tick() : NaN;
    // Has the game had time to see the last change?
    if (this.tick ? tick === s.tick : t - s.since < this.hold) return;
    if (s.down) {
      if (!mayRelease || (s.held && !s.taps)) return;
      s.down = false;
      this.input.release(code);
    } else {
      if (!s.taps) return;
      s.taps--; s.down = true;
      this.input.press(code);
    }
    s.since = t; s.tick = tick;
  }

  /** Call once a frame, before reading the input. */
  update() {
    if (!this.on) { if (this.codes.size || this.fingers.size) this.reset(); return; }
    if (this.input.padActive) this.visible = false;
    // A finger on a button that is gone lets go of it.
    for (const f of this.fingers.values()) if (f.button && !this.buttons.some((b) => b.code === f.button)) this._button(f, null);
    for (const [code, s] of this.codes) this._step(code, s, true);
  }

  // --- drawing ---------------------------------------------------------------------

  /** @param {import('../gfx/batch2d.js').Batch2D} b @param {{font?: string}} [o] */
  draw(b, o = {}) {
    for (const k of this.buttons) {
      const held = this.isHeld(k.code), c = held ? '#ffffff' : k.color || '#e8ecf5';
      const r = Math.min(k.w, k.h) * 0.24;
      b.rect(k.x, k.y, k.w, k.h, held ? '#5a6480e0' : '#0b0e1ab0', r);
      b.rectOutline(k.x, k.y, k.w, k.h, held ? '#ffffffcc' : '#ffffff3a', 1.5, r);
      const cx = k.x + k.w / 2, cy = k.y + k.h / 2, small = Math.min(k.w, k.h);
      const both = !!(k.icon && k.label);
      if (k.icon) drawIcon(b, k.icon, cx, both ? cy - small * 0.12 : cy, small * (both ? 0.2 : 0.24), c);
      if (k.label) b.text(k.label, cx, both ? k.y + k.h - small * 0.2 : cy, { size: both ? Math.max(9, small * 0.17) : Math.max(11, small * 0.24), weight: 800, font: o.font, align: 'center', baseline: 'middle', color: c });
    }
  }
}

const inside = (b, x, y, m) => x >= b.x - m && x < b.x + b.w + m && y >= b.y - m && y < b.y + b.h + m;

/** Line icons, r = half their size. */
function drawIcon(b, icon, x, y, r, c) {
  const w = Math.max(2, r * 0.28);
  const path = (/** @type {number[]} */ ...p) => {
    for (let i = 0; i + 3 < p.length; i += 2) b.line(x + p[i] * r, y + p[i + 1] * r, x + p[i + 2] * r, y + p[i + 3] * r, c, w);
  };
  switch (icon) {
    case 'left': path(0.5, -1, -0.5, 0, 0.5, 1); break;
    case 'right': path(-0.5, -1, 0.5, 0, -0.5, 1); break;
    case 'down': path(-1, -0.5, 0, 0.5, 1, -0.5); break;
    case 'drop': path(-0.8, -0.35, 0, 0.45, 0.8, -0.35); path(0, -1, 0, 0.45); path(-0.8, 0.95, 0.8, 0.95); break;
    case 'menu': for (const dy of [-0.7, 0, 0.7]) path(-0.9, dy, 0.9, dy); break;
    case 'cw': case 'ccw': {
      // Most of a circle, with an arrow head on its end at the top.
      const d = icon === 'cw' ? 1 : -1, pts = [], end = Math.PI * 1.72;
      for (let i = 0; i <= 18; i++) { const a = Math.PI * 0.12 + (i / 18) * (end - Math.PI * 0.12); pts.push(d * Math.cos(a) * 0.9, Math.sin(a) * 0.9); }
      path(...pts);
      const ex = pts[pts.length - 2], ey = pts[pts.length - 1], along = end + Math.PI / 2;
      const wing = (/** @type {number} */ a) => path(ex, ey, ex + d * Math.cos(a) * 0.7, ey + Math.sin(a) * 0.7);
      wing(along + Math.PI * 0.8); wing(along - Math.PI * 0.72);
      break;
    }
  }
}
