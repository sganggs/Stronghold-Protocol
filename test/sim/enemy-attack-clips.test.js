// test/sim/enemy-attack-clips.test.js — enemies whose attack plays another clip than their model's name for it, or than the model they are
// drawn with (tools/assets/spine.mjs PREFAB_SPINE_ROLES, tools/build-data.mjs enemyAttackAnim). Ticks from the start of the swing: the
// strike frame n of a clip is reached in the (n + 1)th tick (server/sim/attackClock.js reachTicks).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';
import * as enemiesMod from '../../server/sim/content/enemies.js';
import { getVersionData } from '../../server/data.js';

const V = getVersionData('act3autochess@V3_1_2');

/** Ticks from the start of the first swing of enemy `key` on [9, 7] at an operator on [9, `col`] to its strike. */
function firstStrike(key, col) {
  const wall = chessRec({ id: 't_wall', profession: 'TANK', stats: { atk: 0, maxHp: 1e7, def: 0, res: 0, blockCnt: 3 }, rangeGrid: [[0, 0]], skill: null });
  const h = makeBattle({ content: 'generic', extraContent: [enemiesMod], seed: 1, autoFinish: false, timeLimit: 200, captureNoisy: true,
    defs: { enemies: V.enemies, chess: { t_wall: wall } }, units: [{ chessId: 't_wall', row: 9, col }] });
  h.step();
  const e = h.spawn(key, { pos: [9, 7], route: { motion: 'WALK', start: [9, 7], end: [9, 7], steps: [{ t: 'wait', s: 99999 }] } });
  for (let i = 0; i < 3000 && !e.swing; i++) h.step();
  let n = 0;
  while (!e.stats.attacks && n < 300) { h.step(); n++; }
  return n;
}

test('大鲍勃 strikes in the 25th tick of the clip its prefab plays, Attack2 (1.9 s, slowed down to 1.1 times its length)', () => {
  assert.deepEqual(V.enemies.enemy_1001_bigbo.attackAnim, { clip: 'Attack2', dur: 1.9, hit: 0.733, max: 1.1, shot: 0 });
  assert.equal(firstStrike('enemy_1001_bigbo', 7), 25);
});

test('灼热 / 炽焰源石虫 fire in the 21st tick of their own model\'s clip (1 s), not the plain 源石虫\'s they are drawn with on the web', () => {
  for (const key of ['enemy_1305_mhslim', 'enemy_1305_mhslim_2']) {
    const { dur, hit } = V.enemies[key].attackAnim;
    assert.deepEqual([dur, hit], [1, 0.667]);
    assert.equal(firstStrike(key, 6), 21, key);
  }
});
