import test from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../server/data.js';
import { GameData } from '../server/match/gamedata.js';

test('only V3_1_1 solo level 20 borrows the complete abyss round effects; original rows remain available', () => {
  const raw = getVersionData('act3autochess@V3_1_1');
  const solo = new GameData(raw, 'mode_single_20');
  const abyss = new GameData(raw, 'mode_multi_abyss');
  const atk = [1.1, 1.21, 1.21, 1.331, 1.331, 1.4641, 1.4641, 1.4641, 1.4641, 1.61051, 1.771561, 1.771561, 1.948717, 2.143589, 2.143589];
  const hp = [1.2, 1.44, 1.5552, 1.86624, 2.239488, 2.687386, 3.224863, 3.482852, 4.353565, 5.441956, 6.530347, 7.836416, 9.011879, 10.363661, 11.192754];
  const original = { ...raw, config: { ...raw.config, version: { ...raw.config.version, rules: { ...raw.config.version.rules, solo20EnemyScaleSource: null } } } };
  for (let r = 1; r <= 15; r++) {
    const row = solo.enemyScale(r);
    assert.deepEqual(row, abyss.enemyScale(r));
    assert.ok(Math.abs(row.atkMul - atk[r - 1]) < 1e-6 && Math.abs(row.hpMul - hp[r - 1]) < 1e-6);
    assert.equal(row.speedMul, 1);
    assert.equal(row.aspdAdd ?? 0, 0);
    assert.equal(new GameData(original, 'mode_single_20').enemyScale(r).hpMul, solo.mode.enemyScale[r].hp);
    for (let level = 15; level < 20; level++) {
      const gd = new GameData(raw, 'mode_single_' + level);
      assert.equal(gd.enemyScale(r).hpMul, gd.mode.enemyScale[r].hp);
    }
    const old = new GameData(getVersionData('act3autochess@V3_1'), 'mode_single_20');
    assert.equal(old.enemyScale(r).hpMul, old.mode.enemyScale[r].hp);
  }
  assert.equal(solo.mode, raw.config.modes.mode_single_20);
});

