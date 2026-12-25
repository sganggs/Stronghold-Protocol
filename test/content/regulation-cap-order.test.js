import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle } from '../helpers/battleHarness.js';
import { getVersionData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';

const data = getVersionData('act3autochess@V3_1', { log: { warn() {}, error() {}, info() {} } });
const B = (layers = 0) => ({ count: 4, active: true, tier: 1, layers });
before(() => setGameData(data));
after(() => setGameData(null));

// 艾丝黛尔 garrison_42_a: base per-battle cap 2. Mon3tr's stack-max factor is +30% (floor) and a 坚雷 command adds 10.
// The +30% applies to the original cap, not to the flat command bonus already included in inst.cap.
test('层数上限: max_factor scales the original cap before commandLayerCapBonus is added', () => {
  const h = makeBattle({
    data, seed: 1, kind: 'normal', bonds: { sargonShip: B(), soloShip: B() },
    units: [
      { chessId: 'chess_char_1_02_a', row: 10, col: 4, commandLayerCapBonus: 10 },
      { chessId: 'chess_char_5_20_a', row: 10, col: 5 },
    ],
    enemies: [], autoFinish: false, timeLimit: 100,
  });
  h.step(0.1);
  const inst = h.b._garInstances.find((it) => it.unit.uid === 1 && it.gid === 'garrison_42_a');
  assert.equal(inst?.cap, Math.ceil(2 * 1.3 - 1e-9) + 10, '2 × 1.3 = 2.6 → ceil 3, then +10 = 13');
});
