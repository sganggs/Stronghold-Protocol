import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle } from '../helpers/battleHarness.js';
import { getVersionData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { validateClientResult } from '../../server/match/fields.js';
import { GameData } from '../../server/match/gamedata.js';

const data = getVersionData('act3autochess@V3_1', { log: { warn() {}, error() {}, info() {} } });
const VIVIANA = 'chess_char_5_11_a', BOND = 'sargonShip';   // 薇薇安娜 (garrison_156_a: every cap +7), 艾丝黛尔's bond
const B = (layers = 0) => ({ count: 4, active: true, tier: 1, layers });
before(() => setGameData(data));
after(() => setGameData(null));

// 艾丝黛尔 garrison_42_a: base per-battle cap 2. Mon3tr's stack-max factor is +30 % (rounded up) and a 坚雷 command adds 10.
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

// 野鬃 garrison_68_a: at most 2 as well; she shares 【卡西米尔】 with 薇薇安娜.
test('several raises: the percentages add up and scale the original cap once; 薇薇安娜\'s fixed raise for those who share a bond with her comes after; a trait without a cap stays without', () => {
  const h = makeBattle({
    data, seed: 1, kind: 'normal', bonds: { kazimierzShip: B(), deputShip: B() },
    units: [
      { chessId: 'chess_char_1_04_a', row: 10, col: 4, commandLayerCapBonus: 10 },
      { chessId: 'chess_char_5_20_a', row: 10, col: 5 }, { chessId: 'chess_char_5_20_a', row: 9, col: 4 },
      { chessId: VIVIANA, row: 12, col: 8 },
    ],
    enemies: [], autoFinish: false, timeLimit: 100,
  });
  h.step(1);
  const inst = h.b._garInstances.find((it) => it.unit.uid === 1 && it.gid === 'garrison_68_a');
  assert.equal(inst?.cap, Math.ceil(2 * 1.6) + 10 + 7, 'not ceil(ceil(2 × 1.3) × 1.3), whoever comes first');
  for (const it of h.b._garInstances) if (!(it.bb.max_add_count_per_battle > 0)) assert.equal(it.cap, Infinity, it.gid);
});

test('the server allows a client\'s result the same cap (match/fields.js layerAllowanceOf)', () => {
  const gd = new GameData(data, 'mode_multi_funny'), round = 3;
  const check = (units, gains) => {
    const spec = { kind: 'normal', round, timeLimit: 60, spawns: [], flags: { layerGainsEnabled: true },
      players: [{ playerId: 'p_0', units: units.map((u, i) => ({ uid: i + 1, kind: 'chess', row: 9 + i, col: 3, ...u })), bonds: {} }] };
    const v = validateClientResult(spec, { reason: 'cleared', time: 10, perPlayer: { p_0: { killed: 0, total: 0, leaked: [], perfect: true, layerGains: gains, coins: 0, unitsEnd: [], unitStats: [] } } }, { gd });
    return v.ok ? 'ok' : v.reason;
  };
  const flat = 60 + 4 * round, estelle = { chessId: 'chess_char_1_02_a', commandLayerCapBonus: 10 }, mon3tr = { chessId: 'chess_char_5_20_a' };
  for (const [units, cap] of [[[estelle], 12], [[estelle, mon3tr], 13], [[estelle, mon3tr, mon3tr, { chessId: VIVIANA }], 21]]) {
    assert.equal(check(units, { [BOND]: flat + cap }), 'ok', `${units.length}: ${cap}`);
    assert.equal(check(units, { [BOND]: flat + cap + 1 }), 'layer bound', `${units.length}: ${cap} + 1`);
  }
});
