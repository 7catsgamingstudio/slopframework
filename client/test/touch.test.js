import test from 'node:test';
import assert from 'node:assert/strict';
import { TouchControls } from '../src/input/touch.js';
import { touchLayout, sideW } from '../../games/blockfall/client/touchlayout.js';

/** Controls on a fake input and clock; frame() returns the codes a game would see. */
function rig() {
  const log = [], down = new Set();
  let t = 0;
  const input = { press: (c) => { down.add(c); log.push(c); }, release: (c) => { down.delete(c); } };
  const c = new TouchControls(/** @type {any} */ (input), { now: () => t });
  c.buttons = [{ code: 'L', x: 0, y: 100, w: 50, h: 50 }, { code: 'R', x: 60, y: 100, w: 50, h: 50 }];
  c.swipe = { step: 20, left: 'L', right: 'R', down: 'D', tap: 'CW', flickDown: 'HARD', flickUp: 'HOLD' };
  const wait = (s) => { for (const end = t + s; t < end - 1e-9;) { t += 1 / 60; c.update(); } };
  return { c, log, down, wait };
}

test('buttons hold, work with several fingers and pass a finger on', () => {
  const { c, log, down, wait } = rig();
  c.start(1, 10, 110);
  assert.deepEqual([...down], ['L'], 'pressed at once');
  wait(0.5);
  assert.deepEqual([...down], ['L'], 'and held');
  c.start(2, 200, 20); c.end(2);
  wait(0.03);
  assert.ok(down.has('CW') && down.has('L'), 'a tap with a second finger');
  c.move(1, 70, 110);
  wait(0.1);
  assert.deepEqual([...down], ['R'], 'slid to the other button');
  c.end(1); wait(0.1);
  assert.equal(down.size, 0);
  assert.deepEqual(log, ['L', 'CW', 'R']);
});

test('quick taps are never lost or merged', () => {
  const { c, log, down, wait } = rig();
  for (let i = 0; i < 3; i++) { c.start(1, 10, 110); c.end(1); }
  assert.ok(down.has('L'), 'still down after the finger left');
  wait(0.4);
  assert.deepEqual(log, ['L', 'L', 'L']);
  assert.equal(down.size, 0);
});

test('swipes: drag steps, soft drop, flicks', () => {
  const { c, log, down, wait } = rig();
  c.start(1, 200, 20);
  for (let x = 200; x <= 262; x += 2) c.move(1, x, 22);
  c.move(1, 240, 22);
  c.end(1); wait(1);
  assert.deepEqual(log.splice(0), ['R', 'R'], 'three right, one of them taken back in time');
  c.start(1, 200, 20); wait(0.1); c.move(1, 202, 60); wait(0.5);
  assert.deepEqual([...down], ['D']);
  c.end(1); wait(0.1);
  assert.deepEqual(log.splice(0), ['D'], 'a slow pull is no hard drop');
  assert.equal(down.size, 0);
  c.start(1, 200, 20); wait(0.05); c.move(1, 202, 90); wait(0.05); c.end(1); wait(0.1);
  assert.deepEqual(log.splice(0), ['D', 'HARD']);
  c.start(1, 200, 90); wait(0.05); c.move(1, 202, 20); c.end(1); wait(0.1);
  assert.deepEqual(log.splice(0), ['HOLD']);
});

test('with a tick, presses last exactly one simulation step', () => {
  const { c, log, down } = rig();
  let tick = 5;
  c.tick = () => tick;
  c.start(1, 200, 20); c.move(1, 300, 22); // five columns at once
  const seen = [];
  for (let i = 0; i < 30; i++) {
    c.update();
    if (i % 3 !== 2) { seen.push(down.has('R') ? 1 : 0); tick++; } // some frames run no step
  }
  assert.deepEqual(seen.slice(0, 11), [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 0]);
  assert.equal(log.length, 5);
});

test('taking the controls away lets go of everything', () => {
  const { c, down, wait } = rig();
  c.start(1, 10, 110);
  c.buttons = []; c.swipe = null;
  wait(0.02);
  assert.equal(down.size, 0);
});

test('Blockfall fits phone screens without overlaps', () => {
  for (const [w, h] of [[320, 480], [320, 568], [375, 553], [390, 664], [430, 932], [568, 320], [750, 342], [844, 390], [932, 430], [820, 1180], [1180, 820]]) {
    for (const n of [1, 2, 4, 8]) {
      const L = touchLayout(n, 0, w, h), where = `${w}x${h}, ${n} players`;
      const s = L.own.s, side = sideW(s);
      const boxes = [
        ...L.buttons.map((b) => [b.code, b.x, b.y, b.w, b.h]),
        ['board', L.own.x - 6, L.own.y - 6, 10 * s + 12, 20 * s + 12],
        // Hold and next hang beside the board; the statistics end about 60% down.
        ['sides', L.own.x - side, L.own.y, 10 * s + 2 * side, 11 * s],
        ...L.others.map((o) => ['small' + o.slot, o.x - 6, o.y - 6, 10 * o.s + 12, 20 * o.s + 12]),
      ];
      assert.equal(L.others.length, n - 1, `${where}: everyone is shown`);
      for (const [name, x, y, bw, bh] of boxes) {
        assert.ok(x >= 0 && y >= 0 && x + bw <= w && y + bh <= h, `${where}: ${name} is on screen (${[x, y, bw, bh]})`);
      }
      for (const b of L.buttons) assert.ok(b.w >= 40 && b.h >= 40, `${where}: ${b.code} is big enough (${b.w} x ${b.h})`);
      boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
        if (a[0] === 'board' && b[0] === 'sides') return;
        assert.ok(a[1] + a[3] <= b[1] + 1 || b[1] + b[3] <= a[1] + 1 || a[2] + a[4] <= b[2] + 1 || b[2] + b[4] <= a[2] + 1, `${where}: ${a[0]} and ${b[0]} overlap`);
      }));
    }
  }
});
