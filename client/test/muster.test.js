// Muster logic layer (the hex model): card data and decks, maps, commands,
// mining and stores, round-robin production, tech, expanding, hard-counter
// combat and razing, stances, fog of war and scouting, fizzles, the win, CPU
// matches. (The display layer is client-only and not tested here.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  init, step, hash, planCheck, workerCount, armyByType, basesOf, bankCap, mainOf, mapOf, P_PLAN, targetOf, regroupHex, snapshot, buildPlan,
} from '../../games/muster/client/sim.js';
import { encode, decodeCmd, NO_PICK } from '../../games/muster/client/cmd.js';
import { CARDS, CARD_BY_ID, GENERIC, raceCards, poolOf, DEFAULT_DECKS, deckError, legalDeck } from '../../games/muster/client/cards.js';
import { ECON, MAPS, buildMap, BEATS, MELEE, RANGED, CAV, RACE_ART, UNITS, BUILDINGS } from '../../games/muster/client/defs.js';

const slots1 = [{ slot: 0, id: 'a', name: 'A' }];
const OPS = new Set(['stance', 'expand', 'amass', 'fortify', 'tech', 'levy', 'scout', 'watch', 'reveal', 'burrow', 'volley', 'charge', 'shieldwall', 'actions', 'echo']);
const solo = (o = {}) => init({ seed: 7, races: [0, 1], map: 0, humans: 1, plan: 0, ...o }, slots1);
const commit = (s, plays) => step(s, [{ slot: 0, data: encode.commit(plays) }]);
/** Put cards in side 0's hand (by id) and return their hand indexes. */
const give = (s, ...ids) => ids.map((id) => { s.players[0].hand.push(CARD_BY_ID[id]); return s.players[0].hand.length - 1; });
const finishRound = (s) => { while (s.phase !== P_PLAN && !s.over) step(s, []); };
/** Keep side 1 (the CPU) quiet this round. */
const quiet = (s) => { s.players[1].commit = { plays: [], draft: NO_PICK }; };
/** Play cards (by id) for side 0 and resolve the round; returns that tick's events. */
function play(s, ...ids) {
  quiet(s);
  const hs = give(s, ...ids);
  commit(s, hs.map((hand) => ({ hand })));
  const evs = s.events;
  finishRound(s);
  return evs;
}
/** A neutral hex (no slots, no base) for staged fights. */
const neutral = (s) => mapOf(s).hexes.find((h) => !h.slots && s.hexes[h.id].base < 0).id;

test('muster: cards, pools and ready-made decks are legal; maps are mirror-symmetric and connected', () => {
  for (const c of CARDS) {
    assert.ok(c.fx.length && c.fx.every((f) => OPS.has(f.op)), c.id);
    assert.ok(c.name && c.text && c.type, c.id);
  }
  assert.equal(GENERIC.length, 14);
  for (let r = 0; r < 3; r++) {
    assert.equal(raceCards(r).length, 2);
    assert.equal(deckError(r, DEFAULT_DECKS[r]), '', `race ${r}`);
    assert.equal(poolOf(r).length, 16);
    // Art for each race's pieces exists.
    for (const u of [...RACE_ART[r].units, RACE_ART[r].worker, RACE_ART[r].garrison]) assert.ok(UNITS[u], u);
    for (const b of ['base', 'production', 'barracks', 'store']) assert.ok(BUILDINGS[RACE_ART[r][b]], RACE_ART[r][b]);
  }
  assert.match(deckError(0, DEFAULT_DECKS[0].slice(1)), /15/);
  assert.match(deckError(0, [...DEFAULT_DECKS[0].slice(1), CARD_BY_ID.swarm]), /another race/);
  assert.match(deckError(0, [...DEFAULT_DECKS[0].slice(4), ...Array(4).fill(CARD_BY_ID.expand)]), /copies/);
  assert.deepEqual(legalDeck(1, [1, 2]), DEFAULT_DECKS[1]);
  assert.deepEqual(BEATS, [CAV, MELEE, RANGED]);
  MAPS.forEach((_, i) => {
    const M = buildMap(i);
    assert.ok(M.hexes.length >= 10 && M.hexes.length <= 16, M.name);
    for (const h of M.hexes) {
      const m = M.hexes[M.mirror[h.id]];
      assert.equal(m.kind, h.kind); assert.equal(m.res, h.res);
      for (const n of h.nb) assert.ok(M.hexes[n].nb.includes(h.id));
      for (const z of M.hexes) assert.ok(M.dist[h.id][z.id] < 99, 'connected');
    }
    assert.equal(M.mirror[M.mains[0]], M.mains[1]);
    assert.ok(M.dist[M.mains[0]][M.mains[1]] >= 3);
  });
});

test('muster: commit encoding round-trips', () => {
  const c = decodeCmd(encode.commit([{ hand: 3 }, { hand: 0 }]));
  assert.deepEqual(c.plays.map((p) => p.hand), [3, 0]);
});

test('muster: start state — a base with production, barracks and workers in each main; a hand of 5; you know where the enemy starts', () => {
  const s = solo();
  const M = mapOf(s);
  for (let t = 0; t < 2; t++) {
    const d = s.hexes[M.mains[t]].p[t];
    assert.equal(s.hexes[M.mains[t]].base, t);
    assert.deepEqual([d.w, d.prod, d.bar], [ECON.startWorkers, 1, 1]);
    assert.equal(s.players[t].bank, ECON.startBank);
    assert.equal(s.players[t].hand.length, ECON.hand);
    assert.equal(s.players[t].hand.length + s.players[t].deck.length, ECON.deckSize);
    assert.ok(s.vis[t][M.mains[t]]);
    assert.ok(!s.vis[t][M.mains[1 - t]]);
    assert.ok(s.intel[t][M.mains[1 - t]].base);
  }
  assert.equal(s.phase, P_PLAN);
  assert.equal(s.round, 1);
  // A deck passed in is used (when legal).
  const deck = Array(3).fill(CARD_BY_ID.expand).concat(Array(3).fill(CARD_BY_ID.amass), Array(3).fill(CARD_BY_ID.advance), Array(3).fill(CARD_BY_ID.tech), Array(3).fill(CARD_BY_ID.levy));
  const s2 = solo({ decks: [deck, null] });
  assert.deepEqual([...s2.players[0].hand, ...s2.players[0].deck].sort((a, b) => a - b), deck.slice().sort((a, b) => a - b));
});

test('muster: workers mine; production makes workers and barracks make army, taking turns', () => {
  const s = solo();
  const main = mainOf(s, 0);
  const evs = play(s);
  // 3 mined, a worker (1) and a melee (2): 6 + 3 - 3.
  assert.equal(s.players[0].mined, 3);
  assert.equal(s.players[0].bank, 6);
  assert.equal(s.hexes[main].p[0].w, 4);
  assert.deepEqual(s.hexes[main].p[0].army, [1, 0, 0]);
  assert.equal(s.hexes[main].res, buildMap(0).hexes[main].res - 3);
  assert.ok(evs.some((e) => e.k === 'worker') && evs.some((e) => e.k === 'made' && e.type === MELEE));
  // Round robin: which building goes first rotates each round.
  const order = (es) => es.filter((e) => e.k === 'worker' || e.k === 'made').map((e) => e.k);
  const first = order(evs);
  const second = order(play(s));
  assert.notDeepEqual(first, second);
});

test('muster: resources past what you can hold build stores', () => {
  const s = solo();
  s.players[0].bank = bankCap(s, 0);
  const evs = play(s);
  assert.equal(s.hexes[mainOf(s, 0)].p[0].st, 1);
  assert.equal(bankCap(s, 0), ECON.bankBase + ECON.storeHolds);
  assert.ok(evs.some((e) => e.k === 'build' && e.kind === 'store'));
});

test('muster: tech lets barracks make ranged, then cavalry; past the top it gives cavalry; cards cost nothing', () => {
  const s = solo();
  s.players[0].bank = 0;
  play(s, 'tech');
  assert.equal(s.players[0].tech, 1);
  play(s, 'tech');
  assert.equal(s.players[0].tech, 2);
  for (let i = 0; i < 4; i++) { s.players[0].bank = 30; play(s); }
  const a = armyByType(s, 0);
  assert.ok(a[MELEE] > 0 && a[RANGED] > 0 && a[CAV] > 0, String(a));
  const cav = a[CAV];
  s.players[0].bank = 0;
  const evs = play(s, 'tech');
  assert.ok(evs.some((e) => e.k === 'made' && e.type === CAV && e.n === ECON.techMaxLevy));
  assert.ok(armyByType(s, 0)[CAV] >= cav + ECON.techMaxLevy);
  // No card in any pool asks for resources.
  for (const c of CARDS) assert.equal(c.cost, undefined, c.id);
});

test('muster: Expand and Amass raise targets the economy builds toward when it can pay; a full base founds a new one', () => {
  const s = solo();
  const main = mainOf(s, 0);
  s.players[0].bank = 0;
  play(s, 'expand', 'amass');
  assert.equal(s.players[0].econ, 2);
  assert.equal(s.players[0].mil, 2);
  // Mined 3 this round: only the production building (3) could be paid; the barracks waits.
  assert.deepEqual([buildPlan(s, 0).wantProd, buildPlan(s, 0).wantBar], [0, 1]);
  s.players[0].bank = 20;
  const evs = play(s);
  assert.equal(s.hexes[main].p[0].prod, 2);
  assert.equal(s.hexes[main].p[0].bar, 2);
  assert.deepEqual(evs.filter((e) => e.k === 'build' && e.kind !== 'store').map((e) => e.kind), ['barracks']);
  // Fill the main; the next production building founds a base.
  s.hexes[main].p[0].prod = 4; s.hexes[main].p[0].bar = 2;
  s.players[0].econ = 4; s.players[0].mil = 2;
  s.players[0].bank = 10;
  const evs2 = play(s, 'expand');
  const b = evs2.find((e) => e.k === 'base');
  assert.ok(b, 'a new base');
  assert.equal(s.hexes[b.hex].base, 0);
  assert.equal(basesOf(s, 0).length, 2);
  assert.equal(mapOf(s).dist[main][b.hex], 1);
  // Losing a building leaves the target: the economy rebuilds it.
  s.hexes[main].p[0].bar = 1;
  s.players[0].bank = 10;
  play(s);
  assert.equal(s.hexes[main].p[0].bar, 2);
});

test('muster: combat — each counter kills 2 of the type it beats, then the rest trade evenly', () => {
  const fightAt = (a, b, mods) => {
    const s = solo();
    const z = neutral(s);
    s.hexes[z].p[0].army = a.slice(); s.hexes[z].p[1].army = b.slice();
    if (mods) Object.assign(s.players[0], mods);
    const evs = play(s);
    return { a: s.hexes[z].p[0].army, b: s.hexes[z].p[1].army, ev: evs.find((e) => e.k === 'fight') };
  };
  // 3 melee ride down 3 cavalry and lose none.
  let r = fightAt([3, 0, 0], [0, 0, 3]);
  assert.deepEqual(r.a, [3, 0, 0]); assert.deepEqual(r.b, [0, 0, 0]);
  // 1 ranged kill 2 melee; the last 2 melee and the ranged trade: each side loses half the other's (rounded up).
  r = fightAt([0, 1, 0], [4, 0, 0]);
  assert.deepEqual(r.b, [1, 0, 0]); assert.deepEqual(r.a, [0, 0, 0]);
  // Even trade: 4 melee against 2.
  r = fightAt([4, 0, 0], [2, 0, 0]);
  assert.deepEqual(r.a, [3, 0, 0]); assert.deepEqual(r.b, [0, 0, 0]);
  assert.deepEqual(r.ev.loss, [[1, 0, 0, 0], [2, 0, 0, 0]]);
});

test('muster: an army on a hex the enemy holds with no forces razes workers and buildings; taking the main wins', () => {
  const s = solo();
  const M = mapOf(s), foe = M.mains[1];
  s.hexes[foe].p[1].army = [0, 0, 0];
  s.hexes[foe].p[1].gar = 0;
  s.hexes[foe].p[0].army = [6, 0, 0];
  const evs = play(s);
  assert.ok(evs.some((e) => e.k === 'raze' && e.hex === foe));
  assert.ok(s.over);
  assert.equal(s.winner, 0);
  assert.equal(s.why, 'taken');
});

test('muster: a garrison never moves and defends the main', () => {
  const s = solo();
  s.players[0].bank = 20;
  play(s, 'fortify');
  const main = mainOf(s, 0);
  assert.equal(s.hexes[main].p[0].gar, ECON.fortifyAdds);
  s.players[0].stance = 'advance';
  play(s);
  assert.equal(s.hexes[main].p[0].gar, ECON.fortifyAdds);
  // Enemy melee walk in: the garrison fights (losses come from the garrison last, but here it is all there is).
  s.hexes[main].p[0].army = [0, 0, 0];
  s.hexes[main].p[1].army = [2, 0, 0];
  s.players[0].stance = 'hold';
  const evs = play(s);
  assert.ok(evs.some((e) => e.k === 'fight' && e.hex === main));
  assert.ok(!s.over || s.winner !== 1);
});

test('muster: stances — advance marches a hex a round toward known enemy, retreat goes home, regroup gathers', () => {
  const s = solo();
  const M = mapOf(s), main = M.mains[0];
  s.hexes[main].p[0].army = [4, 0, 0];
  s.players[0].stance = 'advance';
  const goal = targetOf(s, 0, main);
  assert.equal(goal, M.mains[1], 'the enemy main is the only enemy it knows of');
  const evs = play(s);
  const mv = evs.find((e) => e.k === 'move' && e.team === 0);
  assert.equal(mv.from, main);
  assert.equal(M.dist[mv.to][M.mains[1]], M.dist[main][M.mains[1]] - 1);
  const at = mv.to;
  s.players[0].stance = 'retreat';
  assert.equal(targetOf(s, 0, at), main);
  // Regroup: two stacks meet near their average.
  s.hexes[at].p[0].army = [0, 0, 0];
  const far = M.hexes.find((h) => M.dist[main][h.id] === 2).id;
  s.hexes[main].p[0].army = [3, 0, 0]; s.hexes[far].p[0].army = [3, 0, 0];
  s.players[0].stance = 'regroup';
  const mid = regroupHex(s, 0, main);
  assert.ok(M.dist[main][mid] <= 2 && M.dist[far][mid] <= 2);
});

test('muster: fog of war — you see near your things; Scout runs to the enemy main and leaves intel behind', () => {
  const s = solo();
  const M = mapOf(s), foe = M.mains[1];
  s.hexes[foe].p[1].w = 5;
  assert.ok(!s.vis[0][foe]);
  const evs = play(s, 'scout');
  const run = evs.find((e) => e.k === 'run');
  assert.equal(run.path[0], M.mains[0]);
  assert.equal(run.path[run.path.length - 1], foe);
  assert.ok(s.intel[0][foe].w >= 5);
  // After the round the runner is gone: the main is out of sight, and what was seen stays as intel.
  play(s);
  assert.ok(!s.vis[0][foe]);
  assert.ok(s.intel[0][foe].w >= 5);
  // Burrow hides the Brood army from the other side's eyes.
  const b = init({ seed: 3, races: [1, 0], map: 0, humans: 1, plan: 0 }, slots1);
  const z = neutral(b);
  b.hexes[z].p[0].army = [3, 0, 0];
  b.hexes[z].p[1].army = [0, 0, 0];
  assert.deepEqual(snapshot(b, 1, z).army, [3, 0, 0]);
  b.players[0].burrow = true;
  assert.deepEqual(snapshot(b, 1, z).army, [0, 0, 0]);
});

test('muster: every base card can always be played; the same stance again is a forced march; a tactic whose units are gone fizzles', () => {
  const s = solo();
  s.players[0].bank = 0;
  quiet(s);
  for (const id of ['advance', 'retreat', 'harass', 'regroup', 'expand', 'amass', 'fortify', 'tech', 'scout', 'watch', 'multitask']) {
    const [h] = give(s, id);
    assert.ok(planCheck(s, 0, [{ hand: h }]).results[0].ok, id);
  }
  s.players[0].hand = [];
  // Forced march: two hexes in one round.
  const M = mapOf(s), main = M.mains[0];
  s.hexes[main].p[0].army = [4, 0, 0];
  s.players[0].stance = 'advance';
  const evs = play(s, 'advance');
  const mv = evs.filter((e) => e.k === 'move' && e.team === 0);
  assert.equal(mv.length, 2);
  assert.equal(M.dist[main][mv[1].to], 2);
  // Volley with no fight is refused in the plan; one committed anyway fizzles.
  const t = solo();
  const z = neutral(t);
  t.hexes[z].p[0].army = [0, 3, 0]; t.hexes[z].p[1].army = [2, 0, 0];
  quiet(t);
  const [v] = give(t, 'volley');
  assert.ok(planCheck(t, 0, [{ hand: v }]).results[0].ok);
  t.hexes[z].p[1].army = [0, 0, 0];
  assert.equal(planCheck(t, 0, [{ hand: v }]).results[0].reason, 'No fight for your ranged');
  commit(t, [{ hand: v }]);
  assert.deepEqual(t.plays.filter((p) => p.team === 0).map((p) => p.ok), [false]);
  finishRound(t);
  assert.equal(t.players[0].played, 0);
});

test('muster: CPU matches end; same seed, same game', () => {
  const run = (seed) => {
    const s = init({ seed, races: [-1, -1], map: -1, humans: 0, plan: 0 }, []);
    let guard = 0;
    while (!s.over && guard++ < 200000) step(s, []);
    return s;
  };
  const a = run(11), b = run(11);
  assert.ok(a.over);
  assert.equal(hash(a), hash(b));
  assert.equal(a.winner, b.winner);
  assert.ok(workerCount(a, 0) + workerCount(a, 1) > 0);
});

test('muster: leaving hands the side to the CPU; the planning timer runs out', () => {
  const s = init({ seed: 5, races: [0, 2], map: 1, humans: 2, plan: 30 }, [{ slot: 0 }, { slot: 1 }]);
  step(s, [{ slot: 1, data: encode.surrender() }]);
  assert.equal(s.players[1].ctrl, -1);
  assert.ok(s.players[1].committed, 'the CPU planned for it');
  let guard = 0;
  while (s.phase === P_PLAN && guard++ < 2000) step(s, []);
  assert.ok(guard <= 30 * 20 + 2, 'the planning timer ran out');
  assert.equal(s.round, 1);
});

test('muster: the resolve phase is short when quiet, longer with fights, never over 15 s; the turn timer is 60 s', () => {
  const s = solo({ plan: 60 });
  assert.equal(s.phaseEnd - s.tick, 60 * 20);
  quiet(s);
  commit(s, []);
  assert.ok(s.show.len <= 3 * 20, `quiet: ${s.show.len}`);
  assert.equal(s.show.fight[1] - s.show.fight[0], 0);
  finishRound(s);
  const z = neutral(s);
  for (const h of [z, ...mapOf(s).hexes.filter((x) => x.kind === 'plain').map((x) => x.id)]) { s.hexes[h].p[0].army = [3, 0, 0]; s.hexes[h].p[1].army = [0, 3, 0]; }
  quiet(s);
  commit(s, []);
  assert.ok(s.show.fights >= 2);
  assert.ok(s.show.len > 5 * 20 && s.show.len <= 15 * 20, `fights: ${s.show.len}`);
  assert.ok(s.show.fight[0] >= s.show.move[1] && s.show.econ[0] >= s.show.fight[1]);
  assert.equal(s.phaseEnd, s.show.t0 + s.show.len);
});
