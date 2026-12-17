// Muster sim: card data, commands, planning checks, economy, construction, production, tech, fizzles, CPU matches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  init, step, hash, spawn, planCheck, siteError, findSite, freeBases, hallsOf, workerCount, armyCount, hasBuilding, K_BLDG, P_PLAN, P_BATTLE,
} from '../../games/muster/client/sim.js';
import { encode, decodeCmd, NO_PICK } from '../../games/muster/client/cmd.js';
import { CARDS, CARD_BY_ID, STARTERS, GENERIC, raceCards } from '../../games/muster/client/cards.js';
import { UNITS, BUILDINGS, S, BATTLE, buildMap, W, H, walkable, ECON } from '../../games/muster/client/defs.js';

const slots1 = [{ slot: 0, id: 'a', name: 'A' }];
const OPS = new Set(['build', 'expand', 'train', 'workers', 'research', 'order', 'status', 'hex', 'strike', 'heal', 'draw', 'actions', 'echo', 'draftMore', 'sacrifice']);
const solo = (o = {}) => init({ seed: 7, races: [0, 1], humans: 1, plan: 0, ...o }, slots1);
const commit = (s, plays, draft = NO_PICK) => step(s, [{ slot: 0, data: encode.commit(plays, draft) }]);
const mine = (s) => s.plays.filter((p) => p.team === 0);
/** Put cards in side 0's hand (by id) and return their hand indexes. */
const give = (s, ...ids) => ids.map((id) => { s.players[0].hand.push(CARD_BY_ID[id]); return s.players[0].hand.length - 1; });
const runBattle = (s) => { while (s.phase !== P_PLAN && !s.over) step(s, []); };
const finished = (s, team, type) => s.ents.filter((e) => e.alive && e.kind === K_BLDG && e.team === team && e.type === type && e.done);
/** A finished building placed for a test. */
function place(s, team, type) {
  const p = findSite(s, team, type);
  assert.ok(p, `site for ${type}`);
  const P = s.players[team];
  P.ore += BUILDINGS[type].ore; P.aether += BUILDINGS[type].aether;
  const h = give(s, `b_${type}`)[0];
  commit(s, [{ hand: h, ...p }]);
  const b = s.ents.find((e) => e.kind === K_BLDG && e.team === team && e.type === type && !e.done);
  assert.ok(b, `started ${type}`);
  b.done = true; b.hp = b.maxHp; b.prog = BUILDINGS[type].buildTicks;
  return b;
}

test('muster: 20 cards per race, 5 generic, valid effects, tech tree and starters', () => {
  for (let r = 0; r < 3; r++) assert.equal(raceCards(r).length, 20);
  assert.equal(GENERIC.length, 5);
  assert.equal(CARDS.length, 65);
  assert.equal(new Set(CARDS.map((c) => c.id)).size, 65);
  for (const c of CARDS) {
    assert.ok(c.fx.length && c.text && c.name, c.id);
    for (const f of c.fx) {
      assert.ok(OPS.has(f.op), `${c.id}: ${f.op}`);
      if (f.op === 'train') { assert.ok(UNITS[f.unit], `${c.id}: ${f.unit}`); assert.ok(c.req.some((r) => r.bldg === UNITS[f.unit].at), `${c.id} needs ${UNITS[f.unit].at}`); }
      if (f.op === 'build') { assert.ok(BUILDINGS[f.bldg], c.id); assert.equal(c.target, 'site', c.id); }
    }
    if (c.fx.some((f) => f.op === 'strike' || f.op === 'hex')) assert.equal(c.target, 'point', c.id);
    assert.ok(c.ore >= 0 && c.aether >= 0, c.id);
  }
  // Every unit has a building of its race that trains it; every requirement is a building of the same race.
  for (const [id, u] of Object.entries(UNITS)) { const B = BUILDINGS[u.at]; assert.ok(B && B.race === u.race && B.trains.includes(id), id); }
  for (const [id, B] of Object.entries(BUILDINGS)) for (const r of B.req) assert.equal(BUILDINGS[r].race, B.race, id);
  // Each race can build every one of its buildings with its own cards.
  for (let r = 0; r < 3; r++) for (const [id, B] of Object.entries(BUILDINGS)) if (B.race === r && !B.hall) assert.ok(CARD_BY_ID[`b_${id}`] != null, id);
  STARTERS.forEach((d, r) => {
    assert.equal(d.length, 12);
    for (const ci of d) assert.ok(CARDS[ci].race === r || CARDS[ci].race === -1, CARDS[ci].id);
  });
  // The map is the same for both sides (rotated 180°); bases are on open ground, minerals clear of cliffs.
  const m = buildMap();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) assert.equal(m.t[y * W + x], m.t[(H - 1 - y) * W + (W - 1 - x)]);
  for (const b of m.bases) {
    assert.ok(walkable(m.t[Math.floor(b.hall[1] / 1000) * W + Math.floor(b.hall[0] / 1000)]), b.name);
    for (const [x, y] of b.ore) assert.ok(walkable(m.t[Math.floor(y / 1000) * W + Math.floor(x / 1000)]), `${b.name} ore`);
  }
});

test('muster: commit encoding round-trips', () => {
  const d = decodeCmd(encode.commit([{ hand: 2 }, { hand: 0, x: 12345, y: 6789 }], 1));
  assert.deepEqual(d.plays, [{ hand: 2 }, { hand: 0, x: 12345, y: 6789 }]);
  assert.equal(d.draft, 1);
  assert.equal(decodeCmd(new Uint8Array([1, 5])), null);
});

test('muster: start state — a town hall, workers, ore; a fresh hand and a draft', () => {
  const s = solo();
  for (const t of [0, 1]) {
    assert.equal(hallsOf(s, t).length, 1);
    assert.equal(workerCount(s, t), ECON.startWorkers);
    assert.equal(s.players[t].ore, ECON.startOre);
  }
  assert.equal(s.players[0].hand.length, ECON.hand);
  assert.equal(s.players[0].draft.length, ECON.draftChoices);
  assert.equal(s.phase, P_PLAN);
});

test('muster: workers mine ore, and aether once there are enough of them', () => {
  const s = solo();
  commit(s, []);
  const ore0 = s.players[0].ore;
  runBattle(s);
  assert.ok(s.players[0].ore > ore0 + 60, `ore ${ore0} -> ${s.players[0].ore}`);
  assert.equal(s.players[0].aether, 0);
  // With 8 workers, some go to the geyser.
  const h = hallsOf(s, 0)[0];
  for (let i = 0; i < 3; i++) spawn(s, 0, 'peasant', h.x + 1600, h.y);
  commit(s, []);
  runBattle(s);
  assert.ok(s.players[0].aether > 0);
});

test('muster: planCheck tracks ore, actions, tech requirements and sites', () => {
  const s = solo();
  const P = s.players[0];
  P.hand = [];
  const [bar, pikes, mt, knights] = give(s, 'b_barracks', 'pikes', 'multitask', 'knights');
  const site = findSite(s, 0, 'barracks');
  // Needs a site; then ore; pikes need a finished barracks.
  let r = planCheck(s, 0, [{ hand: bar }]).results[0];
  assert.equal(r.ok, false);
  r = planCheck(s, 0, [{ hand: bar, ...site }]);
  assert.ok(r.results[0].ok);
  assert.equal(r.ore, ECON.startOre - BUILDINGS.barracks.ore);
  assert.equal(r.ap, ECON.actions - 1);
  assert.match(planCheck(s, 0, [{ hand: pikes }]).results[0].reason, /Barracks/);
  assert.match(planCheck(s, 0, [{ hand: knights }]).results[0].reason, /Stable/);
  // A site must be near your buildings and on open ground.
  assert.equal(siteError(s, 0, 'barracks', 30000, 20000), 'Too far from your buildings');
  // Actions run out; Multitask adds two.
  const xs = give(s, 'workers', 'workers', 'workers');
  P.ore = 2000;
  r = planCheck(s, 0, xs.map((hand) => ({ hand })));
  assert.deepEqual(r.results.map((x) => x.ok), [true, true, true]);
  const four = give(s, 'workers')[0];
  r = planCheck(s, 0, [...xs, four].map((hand) => ({ hand })));
  assert.equal(r.results[3].reason, 'No actions left');
  r = planCheck(s, 0, [{ hand: mt }, ...[...xs, four].map((hand) => ({ hand }))]);
  assert.ok(r.results.every((x) => x.ok));
});

test('muster: a building card sends a worker who raises it; then units train there over time', () => {
  const s = solo();
  const P = s.players[0];
  P.hand = []; P.ore = 1000;
  const [bar] = give(s, 'b_barracks');
  const site = findSite(s, 0, 'barracks');
  commit(s, [{ hand: bar, ...site }]);
  assert.ok(mine(s)[0].ok);
  assert.equal(P.ore, 1000 - BUILDINGS.barracks.ore);
  const b = s.ents.find((e) => e.kind === K_BLDG && e.type === 'barracks');
  assert.ok(b && !b.done);
  assert.equal(s.ents.filter((e) => e.team === 0 && e.job === 2).length, 1);
  runBattle(s);
  assert.ok(b.done, `built ${b.prog}/${BUILDINGS.barracks.buildTicks}`);
  assert.ok(hasBuilding(s, 0, 'barracks'));
  // Train: paid up front, queued, out within the battle.
  P.hand = [];
  const [pikes] = give(s, 'pikes');
  const ore = P.ore;
  commit(s, [{ hand: pikes }]);
  assert.equal(P.ore, ore - 3 * UNITS.pikeman.ore);
  assert.equal(b.queue.length, 3);
  assert.equal(armyCount(s, 0), 0);
  runBattle(s);
  assert.equal(armyCount(s, 0), 3);
});

test('muster: expanding raises a town hall at a free base; workers then mine there', () => {
  const s = solo();
  const P = s.players[0];
  P.hand = []; P.ore = 1000;
  const [ex] = give(s, 'expand');
  const nat = buildMap().bases[1];
  assert.ok(freeBases(s).includes(1));
  commit(s, [{ hand: ex, x: nat.hall[0] + 800, y: nat.hall[1] - 500 }]);
  assert.ok(mine(s)[0].ok, mine(s)[0].reason);
  for (let i = 0; i < 3 && s.phase !== P_PLAN; i++) { runBattle(s); if (hallsOf(s, 0).length < 2) commit(s, []); }
  assert.equal(hallsOf(s, 0).length, 2);
  assert.ok(!freeBases(s).includes(1));
  const hall = hallsOf(s, 0).find((h) => h.base === 1);
  assert.ok(hall);
});

test('muster: research, tactics and orders', () => {
  const s = solo();
  const P = s.players[0];
  P.hand = []; P.ore = 2000; P.aether = 500;
  place(s, 0, 'barracks');
  runBattle(s);
  const h = hallsOf(s, 0)[0];
  for (let i = 0; i < 4; i++) spawn(s, 0, 'crossbow', h.x + 2500, h.y + i * 400);
  P.hand = [];
  const [drill, volley, attack] = give(s, 'drill', 'volley', 'attack');
  const foe = { x: 34000, y: 22000 };
  // An enemy clump to volley.
  const e1 = spawn(s, 1, 'thornling', foe.x, foe.y), e2 = spawn(s, 1, 'thornling', foe.x + 300, foe.y);
  commit(s, [{ hand: drill }, { hand: volley, ...foe }, { hand: attack, ...foe }]);
  assert.deepEqual(mine(s).map((p) => p.ok), [true, true, true]);
  const xb = s.ents.find((e) => e.alive && e.type === 'crossbow' && e.team === 0);
  assert.equal(xb.atk, UNITS.crossbow.atk + 3);
  assert.ok(e1.hp < e1.maxHp && e2.hp < e2.maxHp);
  assert.equal(xb.order, 1);
  // New units come out with the research and the stance.
  const late = spawn(s, 0, 'pikeman', h.x + 2500, h.y);
  assert.equal(late.atk, UNITS.pikeman.atk + 3);
  assert.equal(late.order, 1);
});

test('muster: a card whose need is gone when it resolves fizzles at no cost', () => {
  const s = solo();
  const P = s.players[0];
  P.hand = []; P.aether = 100;
  const h = hallsOf(s, 0)[0];
  const xs = [0, 1, 2].map((i) => spawn(s, 0, 'crossbow', h.x + 2500, h.y + i * 400));
  const [volley] = give(s, 'volley');
  assert.ok(planCheck(s, 0, [{ hand: volley, x: 20000, y: 14000 }]).results[0].ok);
  xs[0].alive = false;
  commit(s, [{ hand: volley, x: 20000, y: 14000 }]);
  assert.equal(mine(s)[0].ok, false);
  assert.match(mine(s)[0].reason, /ranged/);
  assert.equal(P.aether, 100);
});

test('muster: the CPU builds, trains and the match ends; same seed, same game', () => {
  const run = (seed) => {
    const s = init({ seed, races: [seed % 3, (seed + 1) % 3], difficulty: 1, humans: 0 }, []);
    let h = 0, maxBld = 0, maxArmy = 0;
    while (!s.over && s.tick < 40 * (BATTLE + 2)) {
      step(s, []);
      if (s.tick % 97 === 0) h = (h * 31 + hash(s)) >>> 0;
      if (s.phase === P_BATTLE) { maxBld = Math.max(maxBld, s.ents.filter((e) => e.alive && e.kind === K_BLDG && e.team === 0).length); maxArmy = Math.max(maxArmy, armyCount(s, 0)); }
    }
    return { h, over: s.over, maxBld, maxArmy, round: s.round };
  };
  const a = run(3), b = run(3);
  assert.deepEqual(a, b);
  assert.ok(a.over, `round ${a.round}`);
  assert.ok(a.maxBld >= 3 && a.maxArmy >= 6, JSON.stringify(a));
});

test('muster: leaving hands the side to the CPU; the planning timer runs out', () => {
  const s = init({ seed: 5, races: [0, 2], humans: 2, plan: 5 }, [{ slot: 0, id: 'a', name: 'A' }, { slot: 1, id: 'b', name: 'B' }]);
  step(s, [{ slot: 1, data: encode.surrender() }]);
  assert.equal(s.players[1].ctrl, -1);
  assert.ok(s.players[1].committed);
  for (let i = 0; i <= 5 * S && s.phase === P_PLAN; i++) step(s, []);
  assert.equal(s.phase, P_BATTLE);
  void ECON;
});
