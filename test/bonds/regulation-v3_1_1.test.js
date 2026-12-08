// 规程下半 (act3autochess@V3_1_1) bond effects. Numbers and effect ids come from
// data/versions/act3autochess-v3_1_1. A strategy swap is input.bondEffectOverrides
// (effect id → effect id), the same map bandCommands.commandBondOverrides writes.
// setGameData is process-global, so this file is serial.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadData } from '../../server/data.js';
import { setGameData, playerBondRecord } from '../../server/sim/content/support/index.js';
import { makeBattle, chessRec, enemyRec } from '../helpers/battleHarness.js';
import { payKjeragIce } from '../../server/sim/content/bonds/regulation.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const QUIET = Object.freeze({ warn() {}, error() {}, info() {}, log() {} });
const GIANT = 'enemy_9024_acsgnt';
const DIR = path.join(ROOT, 'data/versions');

let V311 = null;
let V31 = null;
function load(dir) {
  return loadData(path.join(DIR, dir), { log: QUIET });
}
function v311() {
  if (!V311) V311 = load('act3autochess-v3_1_1');
  return V311;
}
function v31() {
  if (!V31) V31 = load('act3autochess-v3_1');
  return V31;
}

function params(rec, key) {
  for (const b of rec?.buffs || []) {
    const k = b?.bbStr?.key || b?.key;
    if (k === key) return { ...(b.bb || {}), ...(b.bbStr || {}) };
  }
  return null;
}
function flat(rec) {
  const o = {};
  for (const b of rec?.buffs || []) Object.assign(o, b.bb || {}, b.bbStr || {});
  return o;
}
function close(a, b, msg, eps = 0.05) {
  assert.ok(Number.isFinite(a) && Math.abs(a - b) <= eps, `${msg}: expected ${b}, got ${a}`);
}
function gauges(u) {
  const e = u.elem || {};
  return (e.burn || 0) + (e.neural || 0) + (e.necrosis || 0) + (e.apoptosis || 0) + (e.erosion || 0) + (e.anger || 0);
}
function bond(count, layers = 0) {
  return { count, active: true, tier: count >= 6 ? 2 : 1, layers };
}
function piece(id, bonds, o = {}) {
  const rec = chessRec({
    id, bonds, golden: false,
    position: o.position,
    profession: o.profession ?? 'WARRIOR',
    skill: o.skill === undefined ? { spCost: 100, duration: 10, skillType: 'MANUAL', initSp: 0 } : o.skill,
    rangeGrid: o.rangeGrid,
    stats: { atk: 500, def: o.def ?? 0, maxHp: o.hp ?? 2000, bat: o.bat ?? 100, res: 0, ...(o.stats || {}) },
  });
  return { rec, ownerId: 'p1', place: { chessId: id, row: o.row ?? 10, col: o.col ?? 4, uid: o.uid } };
}
function fight(t, spec) {
  const base = v311();
  const chess = { ...base.chess };
  for (const p of spec.pieces || []) chess[p.rec.chessId] = p.rec;
  const data = {
    ...base, chess,
    enemies: {
      ...base.enemies,
      reg_tank: enemyRec({ key: 'reg_tank', hp: 1e7, def: 0, res: 0, atk: 0, speed: 0 }),
    },
  };
  setGameData(data);
  t.after(() => setGameData(null));
  let nextUid = 1;
  const units = [];
  for (const p of spec.pieces || []) {
    units.push({ uid: p.place.uid ?? nextUid, kind: 'chess', ...p.place });
    nextUid++;
  }
  return makeBattle({
    seed: spec.seed ?? 1,
    data,
    timeLimit: spec.timeLimit ?? 90,
    autoFinish: false,
    players: [{
      playerId: 'p1', seat: 0, side: 'L', colOffset: 0,
      bonds: spec.bonds,
      contentInfo: spec.contentInfo,
      bondEffectOverrides: spec.bondEffectOverrides,
      units,
    }],
  });
}
function tank(h, pos) {
  const e = h.spawn('reg_tank', { pos });
  assert.ok(e && e.alive, `tank at ${pos}`);
  return e;
}
function forceRng(h) {
  const orig = h.b.rng;
  h.b.rng = Object.assign(() => 0, orig);
}

function baseChess(data, charId) {
  for (const [id, c] of Object.entries(data.chess)) {
    if (!c || c.isGolden || c.charId !== charId) continue;
    if (c.baseId && c.baseId !== id) continue;
    if (!id.endsWith('_a')) continue;
    return { id, bonds: c.bonds || [] };
  }
  return null;
}
function bondNames(data, charId) {
  const row = baseChess(data, charId);
  if (!row) return null;
  return { id: row.id, names: row.bonds.map((bondId) => data.bonds[bondId]?.name).sort() };
}

describe('act3autochess@V3_1_1 bond effects', { concurrency: false }, () => {
  test('下半 publishes the hidden 叙拉古 and the cold-wind 谢拉格, with the swapped blackboards', () => {
    const data = v311();
    assert.equal(data.bonds.siracusaShip.effectId, 'bondeffect_siracusa');
    assert.equal(data.bonds.kjeragShip.effectId, 'bondeffect_kjerag');
    assert.equal(data.bonds.yanShip.effectId, 'bondeffect_yan_2');
    assert.equal(data.bonds.sargonShip.effectId, 'bondeffect_sargon_2');
    assert.equal(data.bonds.kazimierzShip.effectId, 'bondeffect_kazimierz_2');
    const sir = flat(data.bonds.siracusaShip);
    assert.equal(sir.key, 'act2autochess_bond_eff_siracusa');
    assert.equal(sir.base_damage, 5000);
    assert.equal(sir.damage_per_stack, 50);
    assert.equal(sir.prob, 0.03);
    assert.equal(sir.fear, 3);
    assert.equal(sir.end_duration, 10);
    assert.equal(sir.power_bond_char_cnt, 6);
    assert.equal(sir.base_duration, 32);
    const sir2 = flat(data.effects.bondeffect_siracusa_2);
    assert.equal(sir2.prob, 0.65);
    assert.equal(sir2.damage_value_base, 1400);
    assert.equal(sir2.damage_value_per_stack, 12);
    assert.equal(sir2.ab_buff_duration_base, 1.5);
    assert.equal(sir2.ab_buff_duration_per_stack, 0.003);
    const wind = flat(data.bonds.kjeragShip);
    assert.equal(wind['bond_eff_kjerag[storm].interval'], 25);
    assert.equal(wind['bond_eff_kjerag[storm].base_time'], 20);
    assert.equal(wind['bond_eff_kjerag[storm].time_per_stack'], 0.1);
    assert.equal(wind.power_bond_char_cnt, 6);
    const ice = params(data.bonds.kjeragShip, 'bond_layer_added_reward_equip');
    assert.deepEqual(ice && { layer: ice.layer, count: ice.count, pool: ice.pool }, {
      layer: 100, count: 1, pool: 'pool_equip_kjeragbond2',
    });
    assert.equal(params(data.effects.bondeffect_kjerag_2, 'bond_layer_added_reward_equip'), null);
    const yan = flat(data.effects.bondeffect_yan_2);
    assert.equal(yan.ex_atk_scale_base, 0.2);
    const enemy = params(data.effects.bondeffect_yan_2, 'act3autochess_bond_eff_yan[enemy]');
    assert.equal(enemy.ep_break_recover_speed_base, 0.8);
    assert.equal(enemy.ep_break_recover_speed_per_stack, 0.015);
    assert.equal(enemy.ep_break_recover_speed_max, 30);
    const tile = params(data.effects.bondeffect_sargon_2, 'act3autochess_bond_eff_sargon_power[tile_listener]');
    const mag2 = 'act3autochess_bond_eff_sargon_power[tile_buff][mag_damage_2]';
    assert.equal(tile[`${mag2}.magic_damage_base`], 1200);
    assert.equal(tile[`${mag2}.magic_damage_per_stack`], 8);
    const kaz = flat(data.effects.bondeffect_kazimierz_2);
    assert.equal(kaz.ex_atk_scale_base, 0.55);
    const giant = data.enemies[GIANT];
    assert.equal(giant.stats.atk, 1500);
    assert.equal(giant.stats.maxHp, 33000);
    assert.equal(giant.talents.bb['BondBuff.stackStep'], 1);
    assert.equal(giant.talents.bb['BlockEnemy.block_cnt'], 5);
    const attract = (giant.skills || []).find((s) => s.key === 'Attract' || s.prefabKey === 'Attract');
    assert.equal(attract && attract.spCost, 14);
  });

  test('默认叙拉古六人隐匿，真伤 5000 与恐惧 3 秒，隐匿结束后再持续 end_duration', (t) => {
    const h = fight(t, {
      bonds: { siracusaShip: bond(6, 0) },
      timeLimit: 80,
      pieces: [piece('reg_sir', ['siracusaShip'])],
    });
    h.step();
    const u = h.unit('reg_sir');
    assert.equal(playerBondRecord(h.b, 'p1', 'siracusaShip').effectId, 'bondeffect_siracusa');
    assert.equal(!!u.s.flags.stealth, true);
    const quiet = tank(h, [2, 18]);
    const hp0 = quiet.hp;
    h.b.applyStatus(quiet, 'stun', { duration: 5, source: null });
    h.b.applyStatus(quiet, 'cold', { duration: 5, source: null });
    h.run(1.1);
    assert.equal(quiet.hp, hp0, 'the hidden variant has no abnormal pulse');
    h.run(33);
    assert.equal(!!u.s.flags.stealth, false, 'stealth lasts base_duration');
    forceRng(h);
    const e = tank(h, [2, 17]);
    const hp = e.hp;
    h.b.dealDamage({ source: u, target: e, amount: 100, type: 'phys', canDodge: false });
    close(hp - e.hp, 5100, 'still in the 10s window: 100 plus base_damage 5000');
    const fear = e.findBuff('fear');
    assert.ok(fear, 'fear');
    close(fear.timeLeft, 3, 'fear duration', 0.2);
    h.run(12);
    const late = e.hp;
    h.b.dealDamage({ source: u, target: e, amount: 100, type: 'phys', canDodge: false });
    close(e.hp, late - 100, 'past end_duration the proc is off');
  });

  test('裁度把叙拉古换成异常与真伤光环，读下半黑板', (t) => {
    const h = fight(t, {
      bondEffectOverrides: { bondeffect_siracusa: 'bondeffect_siracusa_2' },
      bonds: { siracusaShip: bond(6, 0) },
      pieces: [piece('reg_sir2', ['siracusaShip'])],
    });
    h.step();
    const u = h.unit('reg_sir2');
    assert.equal(playerBondRecord(h.b, 'p1', 'siracusaShip').effectId, 'bondeffect_siracusa_2');
    assert.equal(!!u.s.flags.stealth, false);
    const a = tank(h, [9, 8]);
    const b = tank(h, [9, 9]);
    h.b.applyStatus(a, 'stun', { duration: 5, source: null });
    h.b.applyStatus(a, 'cold', { duration: 5, source: null });
    const ha = a.hp;
    const hb = b.hp;
    h.run(1.1);
    close(ha - a.hp, 1400, 'pulse uses damage_value_base 1400');
    close(hb - b.hp, 1400, 'neighbour inside 1.1');
    forceRng(h);
    const e = tank(h, [9, 4]);
    h.b.dealDamage({ source: u, target: e, amount: 10, type: 'phys', canDodge: false });
    const stun = e.findBuff('stun');
    assert.ok(stun, 'rng 0 picks the first abnormal');
    close(stun.timeLeft, 1.5, 'ab_buff_duration_base', 0.15);

    const layered = fight(t, {
      bondEffectOverrides: { bondeffect_siracusa: 'bondeffect_siracusa_2' },
      bonds: { siracusaShip: bond(6, 50) },
      pieces: [piece('reg_sir2b', ['siracusaShip'])],
    });
    layered.step();
    const p = tank(layered, [9, 8]);
    const q = tank(layered, [9, 9]);
    layered.b.applyStatus(p, 'stun', { duration: 5, source: null });
    layered.b.applyStatus(p, 'cold', { duration: 5, source: null });
    const hp = p.hp;
    layered.run(1.1);
    close(hp - p.hp, 1400 + 12 * 50, 'damage_value_per_stack 12');
    assert.ok(q.hp < 1e7);
  });

  test('默认谢拉格刮寒风，不招巨人；时长随层数', (t) => {
    const h = fight(t, {
      bonds: { kjeragShip: bond(6, 0) },
      timeLimit: 40,
      pieces: [piece('reg_kj', ['kjeragShip'])],
    });
    h.step();
    assert.equal(playerBondRecord(h.b, 'p1', 'kjeragShip').effectId, 'bondeffect_kjerag');
    assert.equal(h.b.allyUnits.filter((u) => u.defId === GIANT).length, 0);
    const e = tank(h, [2, 18]);
    h.run(1);
    assert.equal(!!e.s.flags.cold, false);
    h.run(24.1);
    assert.equal(!!e.s.flags.cold, true);
    close(e.findBuff('cold').timeLeft, 20, 'base_time 20', 0.2);

    const layered = fight(t, {
      bonds: { kjeragShip: bond(6, 10) },
      timeLimit: 40,
      pieces: [piece('reg_kj10', ['kjeragShip'])],
    });
    layered.step();
    const far = tank(layered, [2, 18]);
    layered.run(25.1);
    assert.equal(!!far.s.flags.cold, true);
    close(far.findBuff('cold').timeLeft, 21, 'time_per_stack 0.1', 0.2);
  });

  test('耶拉把谢拉格换成不眠雪山：下半巨人面板，没有寒风', (t) => {
    const h = fight(t, {
      bondEffectOverrides: { bondeffect_kjerag: 'bondeffect_kjerag_2' },
      bonds: { kjeragShip: bond(6, 1) },
      timeLimit: 40,
      pieces: [piece('reg_giant', ['kjeragShip'])],
    });
    h.step();
    assert.equal(playerBondRecord(h.b, 'p1', 'kjeragShip').effectId, 'bondeffect_kjerag_2');
    const g = h.b.allyUnits.find((u) => u.defId === GIANT && u.alive);
    assert.ok(g, '雪山巨人');
    // stackStep 1: one layer is one step. atk 1500*(1.5+0.01), hp 33000*1.02, block 5.
    close(g.s.atk, 1500 * 1.51, 'giant atk');
    close(g.s.maxHp, 33000 * 1.02, 'giant hp');
    assert.equal(g.s.blockCnt, 5);
    const far = tank(h, [2, 18]);
    h.run(26);
    assert.equal(!!far.s.flags.cold, false, 'kjerag_2 does not start the wind');
    assert.equal(!!far.s.flags.freeze, false);
  });

  test('谢拉格不融冰按赛季盟约记录发，不读策略替换', (t) => {
    setGameData(v311());
    t.after(() => setGameData(null));
    const ice = (layers, data) => {
      const counters = {};
      const granted = [];
      const n = payKjeragIce({
        bondActive: () => true,
        data: data ?? v311(),
        layers: () => layers,
        counter: (k) => counters[k] || 0,
        setCounter: (k, v) => { counters[k] = v; },
        rollItem: () => 'ice_item',
        grantItem: (id) => { granted.push(id); return true; },
        toast: () => {},
      });
      return { n, granted };
    };
    assert.equal(ice(100).n, 1);
    assert.deepEqual(ice(100).granted, ['ice_item']);
    assert.equal(ice(99).n, 0);
    // The swapped effect's own record has no reward buff. payKjeragIce still pays, because it
    // reads the season bond record and never bondEffectOverrides. V3_1 耶拉 reaches 105 layers
    // in the golden coop match; following the active effect would stop that payout.
    const swapped = {
      bonds: {
        kjeragShip: {
          effectId: 'bondeffect_kjerag_2',
          buffs: v311().effects.bondeffect_kjerag_2.buffs,
        },
      },
    };
    assert.equal(ice(500, swapped).n, 0);
    assert.equal(ice(100).n, 1);
  });

  test('炎六人元素比例 0.2，破防回复速度读下半黑板', (t) => {
    const h = fight(t, {
      bonds: { yanShip: bond(6, 0) },
      pieces: [piece('reg_yan', ['yanShip'], { rangeGrid: [[0, 0], [-1, 0]] })],
    });
    h.step();
    const u = h.unit('reg_yan');
    const e = tank(h, [9, 4]);
    h.b.dealDamage({ source: u, target: e, amount: 100, type: 'phys' });
    close(gauges(e), 0.2 * u.s.atk, 'ex_atk_scale_base 0.2');
    const lock = h.b.addBuff(e, { key: 'lock', duration: 100, flags: { burstLock: true } });
    const left0 = (lock && lock.timeLeft) || e.findBuff('lock').timeLeft;
    h.run(0.55);
    const shrink = left0 - e.findBuff('lock').timeLeft;
    assert.ok(shrink > 0.85 && shrink < 1.15, `L0 ep_break shrink ${shrink}`);

    const mid = fight(t, {
      bonds: { yanShip: bond(6, 100) },
      pieces: [piece('reg_yan100', ['yanShip'], { rangeGrid: [[0, 0], [-1, 0]] })],
    });
    mid.step();
    const e2 = tank(mid, [9, 4]);
    const lock2 = mid.b.addBuff(e2, { key: 'lock', duration: 100, flags: { burstLock: true } });
    const left2 = (lock2 && lock2.timeLeft) || e2.findBuff('lock').timeLeft;
    mid.run(0.55);
    const shrink2 = left2 - e2.findBuff('lock').timeLeft;
    assert.ok(shrink2 > 1.45 && shrink2 < 2.05, `L100 ep_break shrink ${shrink2}`);

    const capped = fight(t, {
      bonds: { yanShip: bond(6, 10000) },
      pieces: [piece('reg_yan_cap', ['yanShip'], { rangeGrid: [[0, 0], [-1, 0]] })],
    });
    capped.step();
    const e3 = tank(capped, [9, 4]);
    const lock3 = capped.b.addBuff(e3, { key: 'lock', duration: 100, flags: { burstLock: true } });
    const left3 = (lock3 && lock3.timeLeft) || e3.findBuff('lock').timeLeft;
    capped.run(0.55);
    const shrink3 = left3 - e3.findBuff('lock').timeLeft;
    assert.ok(shrink3 > 12 && shrink3 < 20, `capped ep_break shrink ${shrink3}`);
  });

  test('萨尔贡流沙施法每秒法伤 1200，随层数 +8', (t) => {
    const cast = (layers, id) => {
      const h = fight(t, {
        bonds: { sargonShip: bond(6, layers) },
        pieces: [piece(id, ['sargonShip'], {
          col: 7, rangeGrid: [[0, 1]], stats: { atk: 0, blockCnt: 0 },
        })],
      });
      h.step();
      const e = tank(h, [10, 8]);
      assert.ok(h.unit(id).skill.activate('test', { free: true }));
      const hp = e.hp;
      h.run(1.1);
      return hp - e.hp;
    };
    close(cast(0, 'reg_sar0'), 1200, 'mag_damage_2 base');
    close(cast(10, 'reg_sar10'), 1200 + 8 * 10, 'mag_damage_2 per stack');
  });

  test('卡西米尔六人真伤比例 0.55', (t) => {
    const h = fight(t, {
      bonds: { kazimierzShip: bond(6, 0) },
      pieces: [piece('reg_kz', ['kazimierzShip'], { rangeGrid: [[0, 0], [-1, 0]] })],
    });
    h.step();
    const u = h.unit('reg_kz');
    const e = tank(h, [9, 4]);
    const hp = e.hp;
    h.b.dealDamage({ source: u, target: e, amount: 100, type: 'phys' });
    close(hp - e.hp, 100 + 0.55 * u.s.atk, 'ex_atk_scale_base 0.55');
  });

  test('成员变化按 charId 落在 chess.bonds，且该棋子在盟约 members 里', () => {
    const oldData = v31();
    const data = v311();
    // add / remove are bond names relative to V3_1. exact is the whole V3_1_1 set (new operators).
    const deltas = [
      ['char_143_ghost', { add: ['不屈'] }],
      ['char_140_whitew', { add: ['独行'] }],
      ['char_325_bison', { add: ['坚守'] }],
      ['char_219_meteo', { add: ['灵巧'] }],
      ['char_328_cammou', { add: ['灵巧'] }],
      ['char_195_glassb', { add: ['奥术'] }],
      ['char_135_halo', { add: ['奇迹'] }],
      ['char_499_kaitou', { add: ['精准'] }],
      ['char_174_slbell', { add: ['迅捷'] }],
      ['char_4066_highmo', { add: ['灵巧'], remove: ['不屈'] }],
      ['char_2026_yu', { remove: ['坚守'] }],
      ['char_206_gnosis', { remove: ['迅捷'] }],
      ['char_4226_veen', { remove: ['奥术'] }],
      ['char_4046_ebnhlz', { remove: ['精准'] }],
      ['char_1047_halo2', { add: ['迅捷'] }],
      ['char_358_lisa', { add: ['聚合'] }],
      ['char_4078_bdhkgt', { exact: ['精准', '炎'] }],
      ['char_308_swire', { exact: ['炎'] }],
      ['char_4169_caledo', { exact: ['协防干员'] }],
      ['char_4009_irene', { add: ['独行'] }],
      ['char_1023_ghost2', { remove: ['不屈'] }],
      ['char_4193_lemuen', { add: ['迅捷'] }],
      ['char_1038_whitw2', { add: ['奥术'] }],
      ['char_4221_ju', { gone: true }],
      ['char_455_nothin', { gone: true }],
    ];
    const changed = new Set();
    for (const [charId, spec] of deltas) {
      changed.add(charId);
      const before = bondNames(oldData, charId);
      const after = bondNames(data, charId);
      if (spec.gone) {
        assert.ok(before, `${charId} was in V3_1`);
        assert.equal(after, null, `${charId} left the roster`);
        continue;
      }
      let expect;
      if (spec.exact) expect = spec.exact.slice().sort();
      else {
        assert.ok(before, charId);
        const set = new Set(before.names);
        for (const name of spec.add || []) set.add(name);
        for (const name of spec.remove || []) set.delete(name);
        expect = [...set].sort();
      }
      assert.ok(after, charId);
      assert.deepEqual(after.names, expect, charId);
      for (const bondId of baseChess(data, charId).bonds) {
        assert.ok(data.bonds[bondId].members.includes(after.id), `${charId} ${bondId}`);
      }
    }
    const seen = new Set();
    const ids = new Set([...Object.values(oldData.chess), ...Object.values(data.chess)].map((c) => c && c.charId).filter(Boolean));
    for (const charId of ids) {
      const a = bondNames(oldData, charId);
      const b = bondNames(data, charId);
      const as = a ? a.names.join('|') : '';
      const bs = b ? b.names.join('|') : '';
      if (as !== bs) seen.add(charId);
    }
    assert.deepEqual([...seen].sort(), [...changed].sort());
  });

  test('战斗分发不按棋子 id，也不读 visibleMembers', () => {
    const dir = path.join(ROOT, 'server/sim/content/bonds');
    const files = fs.readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.js'));
    assert.ok(files.length > 3);
    for (const file of files) {
      const text = fs.readFileSync(path.join(dir, file), 'utf8');
      assert.equal(text.includes('chess_char_'), false, `${file} keys a chess id`);
      assert.equal(text.includes('visibleMembers'), false, `${file} reads visibleMembers`);
    }
  });
});
