import test from 'node:test';
import assert from 'node:assert/strict';
import { UI } from '../src/ui/ui.js';

/** A UI on a fake batch and input, showing one panel of ten buttons. */
function rig(height) {
  const pointer = { x: 100, y: 100, down: false, pressed: false, released: false, wheel: 0, active: true, type: 'touch' };
  const keys = new Set(), at = new Map(), clicks = [];
  const batch = new Proxy({}, { get: (_, k) => (k === 'text' ? (t, x, y) => at.set(t, y) : k === 'measureText' ? () => ({ width: 10, height: 10 }) : () => {}), set: () => true });
  const input = { pointer, pressed: (a) => keys.has(a), isDown: () => false };
  const ui = new UI(/** @type {any} */ ({ batch, input }));
  const frame = (p = {}) => {
    Object.assign(pointer, { pressed: false, released: false, wheel: 0 }, p);
    ui.begin(1 / 60, 400, height);
    ui.panel('p', {}, () => { for (let i = 0; i < 10; i++) if (ui.button('b' + i)) clicks.push(i); });
    ui.end();
    keys.clear();
  };
  frame(); frame();
  return { frame, at, clicks, keys, ui };
}

test('a panel that fits stays centred and does not scroll', () => {
  const { frame, at } = rig(900);
  const y = at.get('b0');
  frame({ wheel: 200 }); frame();
  assert.equal(at.get('b0'), y);
  assert.ok(Math.abs((at.get('b0') + at.get('b9')) / 2 - 450) < 2);
});

test('a panel that is too tall scrolls by drag, wheel and focus', () => {
  const { frame, at, clicks, keys, ui } = rig(300);
  assert.ok(at.get('b0') > 0 && at.get('b0') < 60, 'starts at the top');
  assert.ok(at.get('b9') > 300);
  const y = at.get('b3');
  frame({ y, pressed: true, down: true });
  frame({ y: y - 60 });
  assert.equal(at.get('b3'), y - 60, 'follows the finger');
  frame({ y: y - 60, down: false, released: true }); frame();
  assert.deepEqual(clicks, [], 'a drag is no click');
  assert.equal(at.get('b3'), y - 60, 'and stays there');
  frame({ wheel: 9999 });
  assert.ok(at.get('b9') < 300 && at.get('b9') > 240, 'stops at the end');
  const y9 = at.get('b9');
  frame({ y: y9, pressed: true, down: true }); frame({ y: y9 + 3 }); frame({ y: y9 + 3, down: false, released: true });
  assert.deepEqual(clicks, [9], 'a tap with a small wobble clicks');
  frame({ wheel: -9999 });
  ui.focus = null;
  for (let i = 0; i < 10; i++) {
    keys.add('ui_down'); frame(); frame();
    const f = at.get('b' + i);
    assert.ok(f > 10 && f < 290, `b${i} is brought into view when focused (${f})`);
  }
});
