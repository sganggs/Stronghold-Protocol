// Round 100 (§37.454): 卫戍协议's 矩兽 takes two block slots. The official level overrides of its 最终攻势 fields
// (level_act3autochess_h07_11 / _s) set `blockVolume: 2` — PRTS 更新记录 2026-11-06 「矩兽在独立模拟与同盟模拟中……占用阻挡数
// 变为2」 — and its kit's Overload drops it to `Overload.block_volume` (1). The import read only `blockCnt`, so it took one slot
// all along (found checking BV1eLkrzaEE6, which shows that update log).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { makeBattle } from '../helpers/battleHarness.js';

const BEAST = 'enemy_2124_dyjsfg';
const hold = (r, c) => ({ motion: 'WALK', start: [r, c], end: [r, c], steps: [{ t: 'wait', s: 9999 }] });

for (const id of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  test(`${id}: 矩兽 takes two block slots in its 最终攻势 fields, one once overloaded`, () => {
    const V = getVersionData(id);
    for (const tid of ['act3autochess_h07_11', 'act3autochess_h07_11_s']) {
      assert.deepEqual(V.waves[tid].overrides[BEAST].stats, { atk: 655, blockCnt: 2 }, tid);
    }
    assert.equal(V.enemies[BEAST].stats.blockCnt, 1, 'the base record (handbook, other fields) keeps one slot');
    const h = makeBattle({
      seed: 3, autoFinish: false, timeLimit: 60, defs: { enemies: V.enemies },
      units: [{ uid: 1, chessId: 'chess_char_1_02_a', row: 10, col: 4, dir: 'RIGHT' }],
      enemies: [{ key: BEAST, route: hold(10, 7), time: 0, tag: 'boss' }],
      setup: (b) => { b.enemyOverrides = V.waves.act3autochess_h07_11.overrides; },
    });
    h.step(1);
    const e = h.b.enemies.find((x) => x.defId === BEAST);
    const u = h.unit(1);
    assert.equal(e.blockWeight, 2, 'two slots');
    const base = u.s.blockCnt;
    // (one buff key: adding it again replaces it)
    const withBlock = (n) => {
      h.b.addBuff(u, { key: 'test:block', mods: { blockCnt: n - base } });
      assert.equal(u.s.blockCnt, n);
      return h.b._blockerFor(u, e, e.blockWeight, false);
    };
    assert.equal(withBlock(1), false, 'a one-block operator cannot block it');
    assert.equal(withBlock(2), true, 'a two-block operator can');
    // Overload (below half health): Overload.block_volume = 1
    e.hp = e.maxHp * 0.4;
    h.step(0.2);
    assert.ok(e.findBuff('reg:overload'), 'overloaded');
    assert.equal(e.blockWeight, 1, 'one slot once overloaded');
    assert.equal(withBlock(1), true, 'now a one-block operator can block it');
  });
}
