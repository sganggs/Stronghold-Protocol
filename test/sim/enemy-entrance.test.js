// test/sim/enemy-entrance.test.js — the entrance of some enemies (content/enemies/born.js BORN_DELAY): no move and no attack
// until it is over; the enemy can be blocked, selected and damaged meanwhile.
// Run: node --test test/sim/enemy-entrance.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';
import * as enemiesMod from '../../server/sim/content/enemies.js';
import * as bossesMod from '../../server/sim/content/bosses.js';
import { getVersionData } from '../../server/data.js';
import { BORN_DELAY } from '../../server/sim/content/enemies/born.js';

const V = getVersionData('act3autochess@V3_1');
const WALL = chessRec({ id: 't_wall', profession: 'TANK', stats: { atk: 0, maxHp: 1e7, def: 0, res: 0, blockCnt: 3 }, rangeGrid: [[0, 0]], skill: null });
const field = (units = []) => makeBattle({
  content: 'generic', extraContent: [enemiesMod, bossesMod], seed: 1, autoFinish: false, timeLimit: 60,
  defs: { enemies: V.enemies, chess: { t_wall: WALL } }, units, captureNoisy: true,
});
const walk = { motion: 'WALK', start: [9, 9], end: [9, 2], checkpoints: [] };

/** The first tick (from the spawn) the enemy has moved at, and the first it starts an attack at. */
function firstActs(key, units, ticks = 150) {
  const h = field(units);
  h.step();
  const e = h.spawn(key, { pos: [9, 9], route: walk });
  const x = e.x;
  let moved = null, swung = null;
  for (let i = 1; i <= ticks && (moved == null || swung == null); i++) {
    h.step();
    if (moved == null && e.x !== x) moved = i;
    if (swung == null && (e.swing || e.stats.attacks > 0)) swung = i;
  }
  assert.equal(h.b.errors.length, 0, key);
  return { h, e, moved, swung };
}

test('an enemy with an entrance stands until it is over, one without walks at once', () => {
  for (const key of ['enemy_10027_vtsk', 'enemy_9028_acfncb', 'enemy_1221_dzomg', 'enemy_1220_dzoms_2']) {
    const { moved } = firstActs(key, []);
    const ticks = Math.ceil(BORN_DELAY[key] * 30 - 1e-6);
    assert.ok(moved >= ticks && moved <= ticks + 2, `${key}: moved at tick ${moved}, entrance ${ticks}`);
  }
  assert.ok(firstActs('enemy_1000_gopro_2', []).moved <= 2);
});

test('it is blocked and damaged during its entrance, but attacks only after it', () => {
  for (const key of ['enemy_10027_vtsk', 'enemy_1221_dzomg']) {
    const h = field([{ chessId: 't_wall', row: 9, col: 9 }]);
    h.step();
    const e = h.spawn(key, { pos: [9, 9], route: walk });
    h.run(0.5);
    assert.equal(e.blockedBy, h.unit('t_wall'), key);
    const hp = e.hp;
    h.b.dealDamage(h.unit('t_wall'), e, { amount: 100, type: 'true' });
    assert.equal(e.hp, hp - 100, key);
    assert.ok(!e.swing && e.stats.attacks === 0, `${key}: no attack`);
    assert.ok(h.runUntil(() => e.swing || e.stats.attacks > 0, 5), key);
    assert.ok(h.b.time >= BORN_DELAY[key], `${key}: attacks at ${h.b.time}`);
  }
});
