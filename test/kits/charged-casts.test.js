// 蓄力 skills: "技力达到上限可继续回复，回复至上限2倍时进入蓄力状态，此时开启技能会触发额外效果（任何时候开启均消耗全部技力）"
// (gamedata_const termDescriptionDict `ba.charged`). Every cast of one, charged or not, leaves the bar empty: the stored
// charges and the SP towards the next one are gone (buff templates billro_talent_enhance_judge, gnosis_s_2_enhance_judge,
// lumen_s_2_enhance_judge: ClearCharacterSp).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';
import { getDefaultSource } from '../../server/sim/simdata.js';

const ds = getDefaultSource();
const CHARGED = [
  ['chess_char_4_24', 0, 'skchr_billro_1', '卡涅利安 S1'],
  ['chess_char_4_24', 1, 'skchr_billro_2', '卡涅利安 S2'],
  ['chess_char_4_24', 2, 'skchr_billro_3', '卡涅利安 S3'],
  ['chess_char_4_13', 1, 'skchr_gnosis_2', '灵知 S2'],
  ['chess_char_6_14', 1, 'skchr_lumen_2', '流明 S2'],
];

/** The operator with `stored` charges and half of another, an enemy in front of it and an injured ally beside it. */
function ready(chess, form, skillIndex, stored) {
  const h = makeBattle({
    defs: { enemies: { enemy_dummy: enemyRec({ key: 'enemy_dummy', hp: 1e8, atk: 0, speed: 0 }) } },
    units: [{ chessId: chess + form, row: 10, col: 4, skillIndex }, { chessId: 'chess_char_1_01_a', row: 9, col: 4 }],
    timeLimit: 300, hooks: ['skillStart', 'skillEnd', 'heal'], captureNoisy: true,
  });
  h.step();
  const u = h.unit(chess + form), ally = h.unit('chess_char_1_01_a');
  ally.hp = ally.s.maxHp * 0.3;
  u.skill.setSpTotal(u.skill.spCost * (stored + 0.5));
  assert.equal(u.skill.charges, stored);
  return { h, u, ally };
}

for (const [chess, i, id, name] of CHARGED) {
  test(`${name}: a cast spends all the 技力, charged or not`, () => {
    for (const f of ['_a', '_b']) for (const stored of [1, 2]) {
      const { h, u } = ready(chess, f, i, stored);
      assert.equal(u.skill.id, id);
      assert.equal(u.skill.maxCharges, 2);
      assert.ok(u.skill.activate('test'), `${f}: cast with ${stored}`);
      const c = h.hooksOf('skillStart').at(-1);
      assert.ok(c.unit === u && c.skill === u.skill);
      assert.equal(u.skill.spTotal, 0, `${name}${f}: ${stored}.5 charges stored, none left`);
      assert.equal(h.b.errorCount, 0);
    }
  });
}

test('卡涅利安: a charged skill does not open again as it ends — the next one waits for a whole recharge', () => {
  for (const i of [0, 1, 2]) {
    const { h, u } = ready('chess_char_4_24', '_b', i, 2);
    h.spawn('enemy_dummy', { pos: [10, 5] });
    const starts = () => h.hooksOf('skillStart').filter((c) => c.unit === u);
    assert.ok(h.runUntil(() => starts().length === 1, 5), 'opens on the enemy');
    assert.ok(u.mem.billroCharged, 'charged');
    assert.ok(h.runUntil(() => starts().length === 2, 120));
    const end = h.hooksOf('skillEnd').find((c) => c.unit === u).t, gap = starts()[1].t - end;
    assert.ok(gap > (u.skill.spCost / u.s.spRecovery) * 0.9, `S${i + 1}: ${gap.toFixed(2)} s after the end`);
    assert.ok(!u.mem.billroCharged, 'on one charge');
  }
});

test('卡涅利安 生命之餐: the heal still doubles for a charged cast only', () => {
  const t0 = ds.getChess('chess_char_4_24_a').talents[0].bb;
  for (const stored of [1, 2]) {
    const { h, u } = ready('chess_char_4_24', '_a', 1, stored);
    u.hp = u.s.maxHp * 0.1;
    u.skill.activate('test');
    const heal = h.hooksOf('heal').filter((c) => c.source === u && c.target === u).at(-1);
    const want = stored === 2 ? t0['billro_t_1[enhance].heal_scale'] : t0.heal_scale;
    assert.ok(Math.abs(heal.amount - u.s.maxHp * want) < 1e-6 * u.s.maxHp);
  }
});
