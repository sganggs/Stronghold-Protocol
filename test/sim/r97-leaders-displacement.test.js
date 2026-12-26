// Round 97: which 规程 leaders a teleport or 克莱门莎's cabin may move (owner's 2026-12-03 match: a 失重 假想敌：械 rode
// the cabin; GitHub #1022: 余 S2 teleported 械 and 茧). PRTS 天赋: 械 / 茧 (both sections) hold 自缚 + 不可阻挡 + 失衡免疫,
// 后兽 自缚; 鳍, 矩兽 and 铳 none. PRTS 克莱门莎 S2: no 巨型单位 rides, the load is 8. 失重 is one status (−1 level).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { makeBattle, enemyRec, checkInvariants } from '../helpers/battleHarness.js';
import { REGULATION_SELF_BOUND, SELF_BOUND } from '../../server/sim/content/bosses.js';

const V = getVersionData('act3autochess@V3_1_1');
const MECH = 'enemy_9029_acfnc', COCOON = 'enemy_9035_acspider', EEL = 'enemy_9037_aceel', BEAST = 'enemy_2124_dyjsfg';
const hold = (r, c) => ({ motion: 'WALK', start: [r, c], end: [r, c], steps: [{ t: 'wait', s: 9999 }] });
const done = (h) => { checkInvariants(h.b); assert.deepEqual(h.b.errors, []); };
const weightless = (h, e) => h.b.addBuff(e, { key: 'test:weightless', status: 'weightless', mods: { massFlat: -1 } });

test('规程 leaders get the 自缚 line of their PRTS 天赋; the legacy list (bots, renderer) is unchanged', () => {
  assert.deepEqual(Object.keys(REGULATION_SELF_BOUND).sort(),
    ['enemy_2123_dyjsww', 'enemy_9029_acfnc', 'enemy_9029_acfnc_2', 'enemy_9035_acspider', 'enemy_9035_acspider_2']);
  for (const key of Object.keys(REGULATION_SELF_BOUND)) assert.ok(!SELF_BOUND.includes(key), key);
  for (const key of [MECH, `${MECH}_2`, COCOON, `${COCOON}_2`, 'enemy_2123_dyjsww', EEL, BEAST, 'enemy_9017_achunt']) {
    assert.ok(V.enemies[key], key);
    const h = makeBattle({ seed: 3, autoFinish: false, timeLimit: 30, defs: { enemies: V.enemies }, units: [],
      enemies: [{ key, route: hold(10, 6), time: 0, tag: 'boss' }] });
    h.step(1);
    const e = h.b.enemies.find((x) => x.defId === key);
    const f = e.s.flags, line = REGULATION_SELF_BOUND[key];
    assert.equal(!!f.selfBound, !!line, `${key} 自缚`);
    assert.equal(!!f.noMove, !!line, `${key} cannot walk`);
    // (铳's own kit makes it 不可阻挡; only the listed lines are checked for the other two flags)
    if (line) assert.equal(!!f.unblockable, !!line.unblockable, `${key} 不可阻挡`);
    if (line) assert.equal(!!f.noDisplace, !!line.noDisplace, `${key} 失衡免疫`);
  }
});

test('余 S2 leaves 械 and 茧 (自缚) where they stand and teleports 鳍 and 矩兽 (GitHub #1022)', () => {
  const h = makeBattle({ seed: 5, timeLimit: 60, autoFinish: false, defs: { enemies: V.enemies },
    units: [{ chessId: 'chess_char_6_03_a', row: 10, col: 5, dir: 'RIGHT', skillIndex: 1, carryState: { sp: 0 } }],
    enemies: [[MECH, 10, 7], [COCOON, 9, 4], [EEL, 11, 6], [BEAST, 9, 6]].map(([key, r, c]) => ({ key, route: hold(r, c), time: 0, tag: 'boss' })) });
  h.step(1);
  const yu = h.unit('chess_char_6_03_a');
  const [mech, cocoon, eel, beast] = [MECH, COCOON, EEL, BEAST].map((k) => h.b.enemies.find((e) => e.defId === k));
  const at = (e) => [e.x, e.y];
  const mechAt = at(mech), cocoonAt = at(cocoon);
  yu.skill.gainSp(yu.skill.spCost, 'init', true);
  h.step(1);
  assert.ok(yu.skill.active && yu.skill.id === 'skchr_yu_2');
  h.step(20);   // the burst on frame 16, the pull on frame 20 (§37.520)
  assert.deepEqual(at(mech), mechAt, '械: 自缚');
  assert.deepEqual(at(cocoon), cocoonAt, '茧: 自缚');
  for (const e of [eel, beast]) assert.deepEqual([e.y, e.x], [yu.tileR, yu.tileC], `${e.name}: no 自缚, teleported (PRTS 余 S2)`);
});

test('克莱门莎 S2 on the 规程 leaders: a 失重 械 / 茧 never rides; a 失重 鳍 (weight 8) rides an empty cabin; 矩兽 and a plain 鳍 never', () => {
  for (const [key, light, rides] of [[MECH, true, false], [COCOON, true, false], [EEL, true, true], [EEL, false, false], [BEAST, true, false]]) {
    const h = makeBattle({ seed: 23, autoFinish: false, timeLimit: 60, defs: { enemies: V.enemies },
      units: [{ uid: 1, diy: { slot: 6, charId: 'char_4231_clemnt', skillIndex: 1 }, elite: true, potential: 6, row: 10, col: 3, dir: 'RIGHT' }],
      enemies: [{ key, route: hold(10, 4), time: 0, tag: 'boss' }] });
    h.step(1);
    const u = h.unit(1), e = h.b.enemies.find((x) => x.defId === key);
    if (light) weightless(h, e);
    const before = [e.x, e.y];
    u.skill.gainSp(999, 'init'); assert.ok(u.skill.activate('test'));
    h.run(0.7 + 18 / 30);   // the cabin from the 黄条 on frame 18 (§37.520)
    const c = u.mem.clemntCabin;
    assert.equal(c.passengers.includes(e), rides, `${key} 失重 ${light}: weight ${e.weight}`);
    if (!rides) assert.deepEqual([e.x, e.y], before, `${key} stays`);
    done(h);
  }
});

test('失重 is one status: 安洁莉娜 adds none while another source’s holds (§37.437)', () => {
  const dummy = enemyRec({ key: 'enemy_dummy', hp: 1e8, atk: 0, speed: 0, mass: 4 });
  const h = makeBattle({ seed: 2, autoFinish: false, timeLimit: 60, defs: { enemies: { enemy_dummy: dummy } },
    units: [{ chessId: 'chess_char_5_20_a', row: 10, col: 4 }],
    enemies: [[10, 5], [10, 6]].map((pos) => ({ key: 'enemy_dummy', pos })) });
  h.step(1);
  const [held, free] = h.b.enemies;
  h.b.addBuff(held, { key: 'aglna2:weightless:test', status: 'weightless', mods: { massFlat: -1 } });
  const u = h.unit('chess_char_5_20_a');
  u.skill.gainSp(1000);
  assert.ok(h.runUntil(() => u.skill.active, 2));
  assert.ok(!held.findBuff('aglina:weightless'), 'no second 失重');
  assert.equal(held.weight, 3, 'one level down, not two');
  assert.ok(free.findBuff('aglina:weightless')); assert.equal(free.weight, 3);
  done(h);
});

test('失重 of two sources: 安洁莉娜 S3 takes over in the tick 霍尔海雅’s ends, and 霍尔海雅’s in the tick S3 ends', () => {
  const dummy = enemyRec({ key: 'enemy_dummy', hp: 1e8, atk: 0, speed: 0, mass: 4 });
  const h = makeBattle({ seed: 2, autoFinish: false, timeLimit: 60, defs: { enemies: { enemy_dummy: dummy } },
    units: [{ uid: 1, chessId: 'chess_char_5_20_a', row: 10, col: 4 },
      { uid: 2, diy: { slot: 'chess_char_5_diy1_a', charId: 'char_4027_heyak', skillIndex: 0, uniEquipId: null }, row: 9, col: 4 }],
    enemies: [{ key: 'enemy_dummy', pos: [10, 6] }] });
  h.step(2);
  const aglina = h.unit(1), heyak = h.unit(2), e = h.b.enemies[0];
  heyak.atkCd = 1e9;
  const holder = () => e.buffs.filter((b) => b.status === 'weightless').map((b) => b.key);
  assert.deepEqual(holder(), ['heyak:weightless']);
  aglina.skill.gainSp(1000);
  assert.ok(h.runUntil(() => aglina.skill.active, 2));
  h.step(3);
  assert.deepEqual(holder(), ['heyak:weightless'], 'one at a time, the first one\'s');
  e.hp = e.s.maxHp * 0.5;   // below 霍尔海雅's 80 %
  h.step();
  assert.deepEqual(holder(), ['aglina:weightless'], '安洁莉娜\'s in the same tick');
  e.hp = e.s.maxHp;
  while (aglina.skill.active) { h.step(); assert.equal(e.weight, 3, 'no gap'); }
  assert.deepEqual(holder(), ['heyak:weightless']);
  done(h);
});
