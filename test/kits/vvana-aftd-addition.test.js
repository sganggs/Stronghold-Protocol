// GitHub #1063: 薇薇安娜's AFT-D 目不能及之处 element hit is an ADDITION hit — vvana_e_002_trait's AdvancedApplyDamage has
// _attackType ADDITION, _applyWay NONE and no IS_CONTINUOUS flag — so the riders that skip ADDITION (奥术
// act3autochess_bond_eff_arcane, 卡西米尔 kazimierz_power[ex_damage], 伊比利亚骨刺刀, 天马) do not answer it. As a BUFF hit
// (tag 'dot') it and the 奥术 rider fed each other every tick: one arts hit gave 61 riders and 62 module hits in 30 ticks
// (the reporter's script); the 卡西米尔 six-member rider did the same (she is 卡西米尔 herself in 第三期下半).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';

const data = getVersionData('act3autochess@V3_1_1');
before(() => setGameData(data));
after(() => setGameData(null));

const VVANA = 'chess_char_5_11_b', AFTD = 'uniequip_002_vvana';
const CHRISTINE = 'chess_char_2_09_a';   // Miss.Christine: 维多利亚, 奥术
const BONE = 'chess_item_3_14_e_a';      // 伊比利亚骨刺刀
const boneBb = () => data.items[BONE].buffs.find((b) => (b.bbStr?.key ?? b.key) === 'act3autochess_equip_acarm133_global_buff').bb;

/** 薇薇安娜 (AFT-D) and, with `arcane`, a second 奥术 member; a dummy out of everyone's reach, in its 灼燃 爆发冷却. */
function field({ arcane = false, kazimierz = false, items = [] } = {}) {
  const h = makeBattle({
    data: new DataSource({ ...data, enemies: { ...data.enemies, enemy_dummy: enemyRec({ key: 'enemy_dummy', hp: 1e7, speed: 0 }) } }),
    units: [
      { chessId: VVANA, uid: 1, row: 10, col: 5, moduleId: AFTD, items },
      ...(arcane ? [{ chessId: CHRISTINE, uid: 2, row: 9, col: 2 }] : []),
    ],
    bonds: {
      ...(arcane ? { arcaneShip: { count: 2, tier: 1, active: true, layers: 0 } } : {}),
      ...(kazimierz ? { kazimierzShip: { count: 6, tier: 2, active: true, layers: 0 } } : {}),
    },
    hooks: [], autoFinish: false,
  });
  h.step();
  const u = h.unit(1);
  const t = h.spawn('enemy_dummy', { pos: [12, 8] });
  h.b.addBuff(t, { key: 'burnBurst', duration: 10 });
  const log = [];
  h.b.on('hpChanged', (c) => { if (c.credit === u && c.target === t) log.push(c.dmg); });
  return { h, u, t, log };
}
const kind = (d) => (d.tags.includes('vvanaAftD') ? 'module' : d.tags.includes('bond:arcane') ? 'arcane'
  : d.tags.includes('bond:kazimierz') ? 'kazimierz' : d.tags.includes('item') ? 'item' : 'direct');
const count = (log) => log.reduce((m, d) => ({ ...m, [kind(d)]: (m[kind(d)] ?? 0) + 1 }), {});

test('AFT-D with 2 奥术: one arts hit on a target in its 灼燃 爆发冷却 → one 奥术 rider and two module hits (the hit\'s and the rider\'s), then nothing (#1063)', () => {
  const { h, u, t, log } = field({ arcane: true });
  h.b.dealDamage({ source: u, target: t, type: 'arts', amount: 100 });
  h.step(30);
  assert.deepEqual(count(log), { direct: 1, module: 2, arcane: 1 });
  for (const d of log.filter((x) => kind(x) === 'module')) {
    assert.equal(d.type, 'elemental');
    assert.equal(d.attackType, 'ADDITION', 'vvana_e_002_trait _attackType ADDITION');
    assert.ok(!d.tags.includes('dot'), 'not a 持续伤害 (no IS_CONTINUOUS flag)');
  }
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('AFT-D with 6 卡西米尔 (her own bond): the hit gets one 卡西米尔 true-damage rider, the module answers both, then nothing (#1063)', () => {
  const { h, u, t, log } = field({ kazimierz: true });
  h.b.dealDamage({ source: u, target: t, type: 'arts', amount: 100 });
  h.step(30);
  assert.deepEqual(count(log), { direct: 1, module: 2, kazimierz: 1 });
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('AFT-D with 伊比利亚骨刺刀: the knife answers her own hit, the module answers both; the module hit (ADDITION) does not wake the knife again (#1063)', () => {
  const hits = 1 + Math.max(0, Math.floor(boneBb().double_damage ?? 0));
  const { h, u, t, log } = field({ items: [BONE] });
  h.b.dealDamage({ source: u, target: t, type: 'true', amount: 100 });
  h.step(30);
  assert.deepEqual(count(log), { direct: 1, item: hits, module: 1 + hits });
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});

test('AFT-D alone: one module hit per hit of hers on a 灼燃 爆发冷却 target, whatever its damage type ("任意非本模组特性的伤害")', () => {
  const { h, u, t, log } = field();
  h.b.dealDamage({ source: u, target: t, type: 'arts', amount: 100 });
  h.b.dealDamage({ source: u, target: t, type: 'phys', amount: 100 });
  h.step(5);
  assert.deepEqual(count(log), { direct: 2, module: 2 });
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
});
