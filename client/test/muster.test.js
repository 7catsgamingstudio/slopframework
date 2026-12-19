// Muster logic layer: card data, commands, zones, planning checks, economy,
// construction, production, Lanchester combat, fog of war and scouting,
// fizzles, CPU matches. (The display layer is client-only and not tested here.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  init, step, hash, newSquad, planCheck, hallsOf, workerCount, armyCount, hasBuilding, buildingsOf, P_PLAN, P_BATTLE, mainOf,
  knownZone, rallyZone,
} from '../../games/muster/client/sim.js';
import { encode, decodeCmd, NO_PICK } from '../../games/muster/client/cmd.js';
import { CARDS, CARD_BY_ID, STARTERS, GENERIC, raceCards } from '../../games/muster/client/cards.js';
import {
  UNITS, BUILDINGS, S, BATTLE, buildMap, W, H, walkable, ECON, ORDERS, ZONE_COUNT, ZDIST, NEIGHBOURS, ROADS, mirrorZone, zoneSlots, COMBAT_EVERY,
} from '../../games/muster/client/defs.js';

const slots1 = [{ slot: 0, id: 'a', name: 'A' }];
const OPS = new Set(['build', 'expand', 'train', 'workers', 'research', 'attack', 'fallback', 'raid', 'scout', 'watch', 'reveal', 'status', 'hex', 'strike', 'heal', 'draw', 'actions', 'echo', 'draftMore']);
const solo = (o = {}) => init({ seed: 7, races: [0, 1], humans: 1, plan: 0, ...o }, slots1);
const commit = (s, plays, draft = NO_PICK) => step(s, [{ slot: 0, data: encode.commit(plays, draft) }]);
const mine = (s) => s.plays.filter((p) => p.team === 0);
/** Put cards in side 0's hand (by id) and return their hand indexes. */
const give = (s, ...ids) => ids.map((id) => { s.players[0].hand.push(CARD_BY_ID[id]); return s.players[0].hand.length - 1; });
const runBattle = (s) => { while (s.phase !== P_PLAN && !s.over) step(s, []); };
/** Keep side 1 (the CPU) quiet: an empty hand each round. */
const quiet = (s) => { s.players[1].hand = []; s.players[1].commit = { plays: [], draft: NO_PICK }; };
/** A finished building of `type` for `team` in its main. */
function place(s, team, type, zone = mainOf(team)) {
  const used = new Set(s.bldgs.filter((b) => b.zone === zone && b.slot >= 0).map((b) => b.slot));
  let slot = 0;
  while (used.has(slot)) slot++;
  const B = BUILDINGS[type];
  const b = { id: s.nextId++, team, type, zone, slot: B.hall ? -1 : slot, hp: B.hp, maxHp: B.hp, done: true, started: true, prog: B.buildTicks, queue: [], prodLeft: 0, alive: true, hitAt: -99 };
  s.bldgs.push(b);
  return b;
}
/** Run combat exchanges only (no economy or orders) between whatever stands in a zone. */
function fight(s, exchanges) { for (let i = 0; i < exchanges * COMBAT_EVERY; i++) step(s, []); }

test('muster: 20 cards per race, 6 generic, valid effects, tech tree, starters and zones', () => {
  for (let r = 0; r < 3; r++) assert.equal(raceCards(r).length, 20);
  assert.equal(GENERIC.length, 6);
  assert.equal(CARDS.length, 66);
  assert.equal(new Set(CARDS.map((c) => c.id)).size, 66);
  for (const c of CARDS) {
    assert.ok(c.fx.length && c.text && c.name, c.id);
    assert.equal(c.target, undefined, `${c.id} picks no target`);
    for (const f of c.fx) {
      assert.ok(OPS.has(f.op), `${c.id}: ${f.op}`);
      if (f.op === 'train') { assert.ok(UNITS[f.unit], `${c.id}: ${f.unit}`); assert.ok(c.req.some((r) => r.bldg === UNITS[f.unit].at), `${c.id} needs ${UNITS[f.unit].at}`); }
      if (f.op === 'build') assert.ok(BUILDINGS[f.bldg], c.id);
    }
    assert.ok(c.ore >= 0 && c.aether >= 0, c.id);
  }
  for (const [id, u] of Object.entries(UNITS)) {
    const B = BUILDINGS[u.at];
    assert.ok(B && B.race === u.race && B.trains.includes(id), id);
    assert.ok(u.move >= 1 && u.move <= 3, id);
  }
  for (const [id, B] of Object.entries(BUILDINGS)) for (const r of B.req) assert.equal(BUILDINGS[r].race, B.race, id);
  for (let r = 0; r < 3; r++) for (const [id, B] of Object.entries(BUILDINGS)) if (B.race === r && !B.hall) assert.ok(CARD_BY_ID[`b_${id}`] != null, id);
  STARTERS.forEach((d, r) => {
    assert.equal(d.length, 12);
    for (const ci of d) assert.ok(CARDS[ci].race === r || CARDS[ci].race === -1, CARDS[ci].id);
  });
  // The map is the same for both sides; so is the zone graph, and every zone can reach every other.
  const m = buildMap();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) assert.equal(m.t[y * W + x], m.t[(H - 1 - y) * W + (W - 1 - x)]);
  for (const b of m.bases) assert.ok(walkable(m.t[Math.floor(b.hall[1] / 1000) * W + Math.floor(b.hall[0] / 1000)]), b.name);
  assert.equal(m.bases.length, ZONE_COUNT);
  for (const [a, b, c] of ROADS) assert.ok(ROADS.some(([x, y, k]) => k === c && ((x === mirrorZone(a) && y === mirrorZone(b)) || (x === mirrorZone(b) && y === mirrorZone(a)))), `${a}-${b}`);
  for (let a = 0; a < ZONE_COUNT; a++) for (let b = 0; b < ZONE_COUNT; b++) assert.ok(ZDIST[a][b] < 10, `${a}->${b}`);
  assert.equal(ZDIST[0][6], ZDIST[6][0]);
  assert.ok(NEIGHBOURS[3].length >= 4, 'the centre is a crossroads');
  assert.equal(zoneSlots(0), 8);
});

test('muster: commit encoding round-trips', () => {
  const d = decodeCmd(encode.commit([{ hand: 2 }, { hand: 0 }], 1));
  assert.deepEqual(d.plays.map((p) => p.hand), [2, 0]);
  assert.equal(d.draft, 1);
  assert.equal(decodeCmd(new Uint8Array([1, 5])), null);
});

test('muster: start state — a town hall and workers in each main; a fresh hand; you know where the enemy starts', () => {
  const s = solo();
  assert.equal(s.phase, P_PLAN);
  for (let t = 0; t < 2; t++) {
    const P = s.players[t];
    assert.equal(hallsOf(s, t).length, 1);
    assert.equal(hallsOf(s, t)[0].zone, mainOf(t));
    assert.equal(s.zones[mainOf(t)].workers[t], ECON.startWorkers);
    assert.equal(P.ore, ECON.startOre);
    assert.equal(P.ap, ECON.actions);
    assert.equal(P.hand.length, ECON.hand);
    assert.equal(P.draft.length, ECON.draftChoices);
    assert.equal(P.hand.length + P.deck.length, 12);
  }
  // Side 0 sees its main, not the enemy's; it knows the enemy town hall from the start.
  assert.ok(s.vis[0][0] && !s.vis[0][6]);
  const k = knownZone(s, 0, 6);
  assert.equal(k.bldgs.length, 1);
  assert.equal(k.at, 0);
});

test('muster: workers mine ore, and aether once there are enough of them', () => {
  const s = solo();
  quiet(s);
  commit(s, []);
  runBattle(s);
  const P = s.players[0];
  // 6 workers on minerals for a battle, plus the town hall's own trickle.
  const expect = ECON.startOre + Math.floor(6 * ECON.oreRate * BATTLE / 1000) + ECON.hallIncome * Math.floor(BATTLE / S);
  assert.ok(Math.abs(P.ore - expect) <= ECON.hallIncome + 2, `${P.ore} vs ${expect}`);
  assert.equal(P.aether, 0);
  s.zones[0].workers[0] = 12;
  quiet(s);
  commit(s, []);
  runBattle(s);
  assert.ok(P.aether > 0, 'aether with 12 workers');
});

test('muster: planCheck tracks ore, actions, tech requirements and supply', () => {
  const s = solo();
  const P = s.players[0];
  P.hand = [];
  P.ore = 1000;
  const [bar, pikes, wk, multi, wk2] = give(s, 'b_barracks', 'pikes', 'workers', 'multitask', 'workers');
  let c = planCheck(s, 0, [{ hand: pikes }]);
  assert.match(c.results[0].reason, /Barracks/);
  c = planCheck(s, 0, [{ hand: bar }, { hand: wk }, { hand: wk2 }]);
  assert.deepEqual(c.results.map((r) => r.ok), [true, true, false]);
  assert.match(c.results[2].reason, /actions/);
  c = planCheck(s, 0, [{ hand: multi }, { hand: bar }, { hand: wk }, { hand: wk2 }]);
  assert.ok(c.results.every((r) => r.ok), JSON.stringify(c.results));
  assert.equal(c.ore, 1000 - 150 - 300);
  assert.equal(c.ap, 1); // Multitask gives 2
  // Supply: the field is full.
  place(s, 0, 'barracks');
  newSquad(s, 0, 'pikeman', ECON.supply - workerCount(s, 0) - 1, 0);
  c = planCheck(s, 0, [{ hand: pikes }]);
  assert.match(c.results[0].reason, /Supply/);
});

test('muster: a building card sends a worker who raises it; then units train there and walk to the rally zone', () => {
  const s = solo();
  quiet(s);
  const P = s.players[0];
  P.hand = [];
  const [bar] = give(s, 'b_barracks');
  commit(s, [{ hand: bar }]);
  assert.ok(mine(s)[0].ok);
  assert.equal(P.ore, ECON.startOre - 150);
  assert.equal(s.zones[0].workers[0], ECON.startWorkers - 1);
  const site = s.bldgs.find((b) => b.type === 'barracks');
  assert.ok(site && !site.done && site.slot >= 0);
  let rounds = 0;
  while (!hasBuilding(s, 0, 'barracks') && rounds++ < 6) { runBattle(s); quiet(s); commit(s, []); }
  assert.ok(hasBuilding(s, 0, 'barracks'), 'barracks done');
  runBattle(s);
  assert.equal(workerCount(s, 0), ECON.startWorkers, 'the builder went back to mining');
  // Train: units come out during the battle as a squad.
  P.hand = []; P.ore = 500;
  const [pk] = give(s, 'pikes');
  quiet(s);
  commit(s, [{ hand: pk }]);
  runBattle(s);
  const q = s.squads.find((x) => x.team === 0 && x.type === 'pikeman');
  assert.ok(q, 'a pike squad');
  assert.equal(q.n, 3);
  assert.equal(q.zone, rallyZone(s, 0));
});

test('muster: expanding walks a worker to the nearest free base; workers then mine there', () => {
  const s = solo();
  quiet(s);
  const P = s.players[0];
  P.hand = []; P.ore = 1000;
  const [ex] = give(s, 'expand');
  commit(s, [{ hand: ex }]);
  assert.ok(mine(s)[0].ok, mine(s)[0].reason);
  const hall = s.bldgs.find((b) => b.team === 0 && b.zone === 1);
  assert.ok(hall, 'a town hall at the natural');
  for (let r = 0; r < 6 && !hall.done; r++) { runBattle(s); quiet(s); commit(s, []); }
  assert.ok(hall.done);
  assert.equal(hallsOf(s, 0).length, 2);
  // Too many workers in the main: the extra ones walk over.
  s.zones[0].workers[0] = 24;
  for (let r = 0; r < 2; r++) { runBattle(s); quiet(s); commit(s, []); }
  runBattle(s);
  assert.ok(s.zones[1].workers[0] > 0, 'workers moved to the natural');
});

test('muster: combat — ranged follow the square law, melee the linear law', () => {
  const loss = (nA, nB, type) => {
    const s = solo();
    quiet(s); commit(s, []);
    const a = newSquad(s, 0, type, nA, 3, ORDERS.DEFEND), b = newSquad(s, 1, type, nB, 3, ORDERS.DEFEND);
    for (let i = 0; i < 400 && a.alive && b.alive; i++) { if (s.phase === P_PLAN) { quiet(s); commit(s, []); } step(s, []); }
    return { aLeft: a.alive ? a.n : 0, bLeft: b.alive ? b.n : 0 };
  };
  const r = loss(20, 10, 'crossbow');
  assert.equal(r.bLeft, 0);
  // Square law: about sqrt(20² − 10²) ≈ 17 survive; linear would leave 10.
  assert.ok(r.aLeft >= 15, `ranged 20 v 10 leaves ${r.aLeft}`);
  const m = loss(20, 10, 'pikeman');
  assert.equal(m.bLeft, 0);
  // Linear law (frontage-limited): the bigger melee squad loses noticeably more.
  assert.ok(m.aLeft < r.aLeft && m.aLeft >= 7, `melee 20 v 10 leaves ${m.aLeft}`);
});

test('muster: melee cannot hit fliers; units in an enemy zone fight its buildings and workers', () => {
  const s = solo();
  quiet(s); commit(s, []);
  const pikes = newSquad(s, 0, 'pikeman', 6, 3, ORDERS.DEFEND);
  const wasps = newSquad(s, 1, 'wasps', 4, 3, ORDERS.DEFEND);
  fight(s, 4);
  assert.equal(wasps.hp, wasps.unitHp * wasps.n, 'the wasps are untouched');
  assert.ok(pikes.hp < pikes.unitHp * 6);
  const s2 = solo();
  quiet(s2); commit(s2, []);
  const x = newSquad(s2, 0, 'knight', 8, 6, ORDERS.ATTACK, 6);
  const hall = hallsOf(s2, 1)[0];
  const w0 = s2.zones[6].workers[1];
  for (let i = 0; i < BATTLE - 2; i++) step(s2, []);
  assert.ok(s2.zones[6].workers[1] < w0 || hall.hp < hall.maxHp, 'damage done');
  assert.ok(x.fought > 0);
});

test('muster: fog of war — scouting reveals the enemy main and leaves intel behind', () => {
  const s = solo();
  quiet(s);
  const P = s.players[0];
  P.hand = [];
  place(s, 1, 'pit', 6);
  const [sc] = give(s, 'scout');
  commit(s, [{ hand: sc }]);
  assert.ok(mine(s)[0].ok);
  assert.ok(s.squads.find((x) => x.team === 0 && x.order === ORDERS.SCOUT), 'a scout walks');
  let saw = false;
  for (let r = 0; r < 6 && !saw; r++) {
    while (s.phase === P_BATTLE) { step(s, []); if (s.vis[0][6]) saw = true; }
    quiet(s); commit(s, []);
  }
  assert.ok(saw, 'the scout saw the enemy main');
  const k = s.intel[0][6];
  assert.ok(k.at > 0 && k.bldgs.some((b) => b.type === 'pit'), 'intel holds the pit');
  for (let r = 0; r < 3; r++) { runBattle(s); quiet(s); commit(s, []); }
  if (!s.vis[0][6]) assert.ok(s.intel[0][6].bldgs.some((b) => b.type === 'pit'));
});

test('muster: Attack marches the army on the nearest known enemy zone', () => {
  const s = solo();
  quiet(s);
  const P = s.players[0];
  P.hand = [];
  const a = newSquad(s, 0, 'knight', 6, 0, ORDERS.DEFEND);
  const [at] = give(s, 'attack');
  commit(s, [{ hand: at }]);
  assert.ok(mine(s)[0].ok);
  assert.equal(a.order, ORDERS.ATTACK);
  assert.equal(a.dest, 6, 'the enemy main is the only zone known to hold enemy buildings');
  step(s, []);
  assert.ok(a.next >= 0, 'marching');
});

test('muster: a card whose need is gone when it resolves fizzles at no cost', () => {
  const s = solo();
  quiet(s);
  const P = s.players[0];
  P.hand = []; P.aether = 100;
  const xs = newSquad(s, 0, 'crossbow', 3, 3, ORDERS.DEFEND);
  newSquad(s, 1, 'thornling', 4, 3, ORDERS.DEFEND);
  const [volley] = give(s, 'volley');
  assert.ok(planCheck(s, 0, [{ hand: volley }]).results[0].ok);
  xs.alive = false;
  s.squads = s.squads.filter((q) => q.alive);
  commit(s, [{ hand: volley }]);
  assert.equal(mine(s)[0].ok, false);
  assert.equal(P.aether, 100);
});

test('muster: the CPU builds, trains, scouts and the match ends; same seed, same game', () => {
  const run = (seed) => {
    const s = init({ seed, races: [seed % 3, (seed + 1) % 3], difficulty: 1, humans: 0 }, []);
    let h = 0, maxBld = 0, maxArmy = 0, scouted = false;
    while (!s.over && s.tick < 40 * (BATTLE + 2)) {
      step(s, []);
      if (s.tick % 97 === 0) h = (h * 31 + hash(s)) >>> 0;
      if (s.squads.some((q) => q.order === ORDERS.SCOUT)) scouted = true;
      if (s.phase === P_BATTLE) { maxBld = Math.max(maxBld, buildingsOf(s, 0).length); maxArmy = Math.max(maxArmy, armyCount(s, 0)); }
    }
    return { h, over: s.over, maxBld, maxArmy, round: s.round, scouted };
  };
  const a = run(3), b = run(3);
  assert.deepEqual(a, b);
  assert.ok(a.over, `round ${a.round}`);
  assert.ok(a.maxBld >= 3 && a.maxArmy >= 6 && a.scouted, JSON.stringify(a));
});

test('muster: leaving hands the side to the CPU; the planning timer runs out', () => {
  const s = init({ seed: 5, races: [0, 2], humans: 2, plan: 5 }, [{ slot: 0, id: 'a', name: 'A' }, { slot: 1, id: 'b', name: 'B' }]);
  step(s, [{ slot: 1, data: encode.surrender() }]);
  assert.equal(s.players[1].ctrl, -1);
  assert.ok(s.players[1].committed);
  for (let i = 0; i <= 5 * S && s.phase === P_PLAN; i++) step(s, []);
  assert.equal(s.phase, P_BATTLE);
});
