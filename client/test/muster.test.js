// Muster sim: card data, commands, planning checks, every card resolving, fizzles, unit rules, CPU matches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { init, step, hash, spawn, planCheck, keepOf, P_PLAN, P_BATTLE } from '../../games/muster/client/sim.js';
import { encode, decodeCmd, NO_PICK } from '../../games/muster/client/cmd.js';
import { CARDS, CARD_BY_ID, STARTERS, GENERIC, raceCards } from '../../games/muster/client/cards.js';
import { UNITS, T, S, BATTLE, MAX_ROUNDS, buildMap, W, H, walkable } from '../../games/muster/client/defs.js';

const slots1 = [{ slot: 0, id: 'a', name: 'A' }];
const OPS = new Set(['summon', 'order', 'status', 'hex', 'strike', 'heal', 'draw', 'energy', 'energyNext', 'actions', 'repair', 'tithe', 'upgrade', 'reveal', 'echo', 'discount', 'sacrifice', 'restealth', 'draftMore']);
const solo = (o = {}) => init({ seed: 7, races: [0, 1], humans: 1, plan: 0, ...o }, slots1);
const commit = (s, plays, draft = NO_PICK) => step(s, [{ slot: 0, data: encode.commit(plays, draft) }]);
const plays = (s) => s.plays.filter((p) => p.team === 0);

test('muster: 20 cards per race, 5 generic, valid effects and starters', () => {
  for (let r = 0; r < 3; r++) assert.equal(raceCards(r).length, 20);
  assert.equal(raceCards(-1).length, 5);
  assert.equal(GENERIC.length, 5);
  assert.equal(CARDS.length, 65);
  assert.equal(new Set(CARDS.map((c) => c.id)).size, 65);
  for (const c of CARDS) {
    assert.ok(c.fx.length && c.text && c.name, c.id);
    for (const f of c.fx) {
      assert.ok(OPS.has(f.op), `${c.id}: ${f.op}`);
      if (f.op === 'summon') assert.ok(UNITS[f.unit], `${c.id}: ${f.unit}`);
    }
    if (c.fx.some((f) => f.op === 'strike' || f.op === 'hex' && f.radius)) assert.equal(c.target, 'point', c.id);
  }
  STARTERS.forEach((d, r) => {
    assert.equal(d.length, 10);
    for (const ci of d) assert.ok(CARDS[ci].race === r || CARDS[ci].race === -1, CARDS[ci].id);
  });
  // The map is the same for both sides (rotated 180°), with ground paths across the river.
  const m = buildMap();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) assert.equal(m.t[y * W + x], m.t[(H - 1 - y) * W + (W - 1 - x)]);
  assert.ok(walkable(m.t[3 * W + 15]) && walkable(m.t[9 * W + 16]));
});

test('muster: commit encoding round-trips', () => {
  const d = decodeCmd(encode.commit([{ hand: 2 }, { hand: 0, x: 12345, y: 6789 }], 1));
  assert.deepEqual(d, { op: 1, plays: [{ hand: 2 }, { hand: 0, x: 12345, y: 6789 }], draft: 1 });
  assert.equal(decodeCmd(Uint8Array.of(1, 3, 0)), null); // truncated
});

test('muster: planning — costs, actions, requirements met by earlier summons, Multitask', () => {
  const s = solo();
  const P = s.players[0];
  assert.equal(s.phase, P_PLAN);
  assert.equal(P.hand.length, 5);
  assert.equal(P.draft.length, 3);
  P.hand = [CARD_BY_ID.volley, CARD_BY_ID.xbows, CARD_BY_ID.multitask, CARD_BY_ID.pikes, CARD_BY_ID.levy];
  P.energy = 12;
  // Volley needs 2 ranged units: not yet…
  assert.equal(planCheck(s, 0, [{ hand: 0, x: 16000, y: 10000 }]).results[0].reason, 'Needs 2 ranged units');
  // …but Crossbow Line first summons them.
  let c = planCheck(s, 0, [{ hand: 1 }, { hand: 0, x: 16000, y: 10000 }]);
  assert.ok(c.results.every((r) => r.ok));
  assert.equal(c.ap, 0);
  assert.equal(c.energy, 8);
  // A third play needs more actions; Multitask (free) gives two.
  assert.equal(planCheck(s, 0, [{ hand: 1 }, { hand: 0, x: 16000, y: 10000 }, { hand: 3 }]).results[2].reason, 'No actions left');
  c = planCheck(s, 0, [{ hand: 2 }, { hand: 1 }, { hand: 0, x: 16000, y: 10000 }, { hand: 3 }]);
  assert.ok(c.results.every((r) => r.ok), JSON.stringify(c));
  assert.equal(c.ap, 1);
  // Resolve it: units appear, the volley lands, cards move to the discard pile with the draft pick.
  commit(s, [{ hand: 2 }, { hand: 1 }, { hand: 0, x: 16000, y: 10000 }, { hand: 3 }], 0);
  assert.equal(s.phase, P_BATTLE);
  assert.deepEqual(plays(s).map((p) => p.ok), [true, true, true, true]);
  assert.equal(s.units.filter((e) => e.alive && e.team === 0 && e.type === 'crossbow').length, 2);
  assert.equal(s.units.filter((e) => e.alive && e.team === 0 && e.type === 'pikeman').length, 3);
  assert.equal(P.energy, 5);
  assert.deepEqual(P.hand, [CARD_BY_ID.levy]);
  assert.equal(P.discard.length, 5);
});

test('muster: a card whose requirement fails fizzles back to the hand at no cost', () => {
  const s = solo();
  const P = s.players[0];
  P.hand = [CARD_BY_ID.raid];
  P.energy = 5;
  commit(s, [{ hand: 0 }]);
  assert.equal(plays(s)[0].ok, false);
  assert.equal(plays(s)[0].reason, 'Needs a flying unit');
  assert.deepEqual(P.hand, [CARD_BY_ID.raid]);
  assert.equal(P.energy, 5);
});

test('muster: every card resolves when its requirements are met', () => {
  for (const card of CARDS) {
    const s = solo({ races: [Math.max(0, card.race), 1] });
    const P = s.players[0];
    // Field an army with every tag near the middle, and enemies to hit.
    for (const u of ['pikeman', 'crossbow', 'crossbow', 'knight', 'trebuchet', 'chaplain', 'gryphon', 'gryphon', 'thornling', 'thornling', 'thornling', 'thornling', 'thornling', 'thornling',
      'stalker', 'bramblehulk', 'wisp', 'arcanist', 'husk', 'husk']) spawn(s, 0, u, 8000, 10000);
    for (let i = 0; i < 4; i++) spawn(s, 1, 'husk', 12000, 10000);
    P.hand = [card.idx]; P.energy = 12; P.ap = 3;
    const play = { hand: 0 };
    if (card.target === 'point') { play.x = card.fx.some((f) => f.at === 'point') ? 9000 : 12000; play.y = 10000; }
    const before = s.units.length;
    commit(s, [play]);
    const r = plays(s)[0];
    assert.ok(r && r.ok, `${card.id}: ${r && r.reason}`);
    for (let i = 0; i < 40; i++) step(s, []);
    assert.ok(hash(s) >>> 0 >= 0);
    if (card.type === 'unit') assert.ok(s.units.length > before || s.nextId > before + 1, card.id);
  }
});

test('muster: unit rules — melee cannot hit fliers, ranged can; keeps shoot', () => {
  const s = solo();
  commit(s, []);
  const pike = spawn(s, 0, 'pikeman', 16000, 4000), gry = spawn(s, 1, 'gryphon', 16500, 4000);
  const xb = spawn(s, 0, 'crossbow', 13000, 16000), wasp = spawn(s, 1, 'wasps', 14000, 16000);
  for (let i = 0; i < 60; i++) step(s, []);
  assert.ok(pike.hp < pike.maxHp, 'the gryphon attacks the pikeman');
  assert.equal(gry.hp, gry.maxHp, 'the pikeman cannot reach the gryphon');
  assert.ok(wasp.hp < wasp.maxHp || !wasp.alive, 'the crossbow shoots the wasps');
  void xb;
  // The keep turret shoots an enemy in range.
  const s2 = solo();
  commit(s2, []);
  const k = keepOf(s2, 0), foe = spawn(s2, 1, 'husk', k.x + 2500, k.y);
  foe.order = 1; // hold
  for (let i = 0; i < 30; i++) step(s2, []);
  assert.ok(foe.hp < foe.maxHp);
});

test('muster: rounds — 20 s battles, planning time limit, CPU takes over a player who leaves', () => {
  const s = init({ seed: 3, races: [0, 2], humans: 1, plan: 5 }, slots1);
  assert.equal(s.phase, P_PLAN);
  for (let i = 0; i <= 5 * S; i++) step(s, []);
  assert.equal(s.phase, P_BATTLE, 'planning ends when time runs out');
  for (let i = 0; i < BATTLE; i++) step(s, []);
  assert.equal(s.phase, P_PLAN);
  assert.equal(s.round, 2);
  step(s, [{ slot: 0, data: new Uint8Array(0) }]);
  assert.equal(s.players[0].ctrl, -1);
  assert.equal(s.phase, P_BATTLE, 'the CPU commits for the player who left');
});

test('muster: CPU vs CPU is deterministic and ends with a result', () => {
  const run = (seed) => {
    const s = init({ seed, races: [-1, -1], humans: 0 }, []);
    const hs = [];
    while (!s.over) { step(s, []); if (s.tick % 500 === 0) hs.push(hash(s)); }
    return { s, hs };
  };
  const a = run(11), b = run(11), c = run(12);
  assert.deepEqual(a.hs, b.hs);
  assert.notDeepEqual(a.hs, c.hs);
  assert.ok(a.s.round <= MAX_ROUNDS);
  assert.ok(a.s.players.every((P) => P.played > 5));
  assert.ok(a.s.winner >= -1 && a.s.winner <= 1);
});
