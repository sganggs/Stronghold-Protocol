// test/sim/regulation-enemies.test.js — 规程·序列Ⅰ leaders, the new special-enemy classes, and tile_speedup.
// Battles use content 'generic' plus the enemy / boss modules (devices only for terrain) and the act3 enemy table.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, chessRec, flatStage } from '../helpers/battleHarness.js';
import * as enemiesMod from '../../server/sim/content/enemies.js';
import * as bossesMod from '../../server/sim/content/bosses.js';
import * as devicesMod from '../../server/sim/content/devices.js';
import { REGULATION_KITS } from '../../server/sim/content/enemies/regulation.js';
import { REGULATION_BOSS_KITS } from '../../server/sim/content/regulation-bosses.js';
import { getData, getVersionData } from '../../server/data.js';
import { GameData } from '../../server/match/gamedata.js';
import { buildBossWave, buildNormalWave, buildUniteWave, setupMatchWaves, isFlyKey } from '../../server/match/waves.js';
import { createRng } from '../../server/sim/rng.js';

const V = getVersionData('act3autochess@V3_1');
const V11 = getVersionData('act3autochess@V3_1_1');
const V12 = getVersionData('act3autochess@V3_1_2');
const MECH = 'enemy_9029_acfnc';
const MECH_2 = 'enemy_9029_acfnc_2';
const ARMOR = 'enemy_9027_acfnca';
const SPIDER = 'enemy_9035_acspider';
const SPIDER_2 = 'enemy_9035_acspider_2';
const EEL = 'enemy_9037_aceel';
const EEL_2 = 'enemy_9037_aceel_2';
const BEAST = 'enemy_2124_dyjsfg';
const TAIL = 'enemy_2123_dyjsww';
const CRIT = 'enemy_9040_accrit';
const TITUS = 'enemy_1104_lfkght_3';

const BIG = [];
for (let dr = -4; dr <= 4; dr++) for (let dc = -12; dc <= 12; dc++) BIG.push([dr, dc]);
const CHESS = {
  t_wall: chessRec({ id: 't_wall', profession: 'TANK', stats: { atk: 0, maxHp: 1e7, def: 0, res: 0, blockCnt: 3 }, rangeGrid: [[0, 0]], skill: null }),
  t_gun: chessRec({ id: 't_gun', profession: 'SNIPER', projectile: 'none', stats: { atk: 0, maxHp: 1e7, def: 0, res: 0, blockCnt: 0 }, rangeGrid: BIG, skill: null }),
};

const waitAt = (y, x, motion = 'WALK') => ({ motion, start: [y, x], end: [y, x], steps: [{ t: 'wait', s: 99999 }] });

function fight(o = {}) {
  const { units = [], extraContent = [enemiesMod, bossesMod], stage = null, flat = null, ...rest } = o;
  return makeBattle({
    content: 'generic', extraContent, seed: 1, autoFinish: false, timeLimit: 30,
    stage: stage ?? undefined, flat: flat ?? undefined,
    defs: { enemies: V.enemies, chess: CHESS },
    units, ...rest,
  });
}

const put = (h, key, pos, motion = 'WALK') => h.spawn(key, { pos, route: waitAt(pos[0], pos[1], motion) });
const living = (h, key) => h.enemies().filter((e) => e.defId === key);
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

function tally(slots) {
  const c = {};
  for (const t of slots) c[t] = (c[t] || 0) + 1;
  return c;
}

test('regulation keys stay off the default kit maps and carry fly / beFactor', () => {
  for (const k of Object.keys(REGULATION_KITS)) {
    assert.equal(enemiesMod.KITS[k], undefined, k);
    assert.equal(bossesMod.BOSS_KITS[k], undefined, k);
    const e = V.enemies[k] || V11.enemies[k];
    assert.ok(e, k);
    assert.equal(typeof e.beFactor, 'number', k);
    assert.ok(e.beFactor > 0, k);
    assert.equal(typeof e.isFlyEnemy, 'boolean', k);
  }
  for (const k of Object.keys(REGULATION_BOSS_KITS)) {
    assert.equal(bossesMod.BOSS_KITS[k], undefined, k);
    assert.equal(enemiesMod.KITS[k], undefined, k);
    const e = V.enemies[k] || V11.enemies[k];
    assert.ok(e, k);
    assert.equal(typeof e.beFactor, 'number', k);
    assert.equal(typeof e.isFlyEnemy, 'boolean', k);
  }
  const gd = new GameData(V, 'mode_multi_hard');
  assert.equal(isFlyKey(gd, ARMOR), true);
  assert.equal(gd.enemy(ARMOR).isFlyEnemy, true);
  assert.equal(gd.enemy(ARMOR).beFactor, 1);
  assert.equal(isFlyKey(gd, BEAST), false);
  assert.equal(gd.enemy(BEAST).isFlyEnemy, false);
  assert.equal(gd.enemy(BEAST).beFactor, 0.5);
  assert.equal(gd.factions.types.CRITIC.showEnemyId, CRIT);
  assert.ok(gd.enemy(gd.factions.types.CRITIC.showEnemyId));
  assert.equal(gd.factions.types.REBORN.showEnemyId, 'enemy_9030_acpara');
  assert.ok(gd.enemy('enemy_9030_acpara'));
});

test('hidden 械 summons an untargetable armor pair the moment it enters', () => {
  const h = fight();
  const boss = put(h, MECH_2, [9, 8]);
  const armors = living(h, ARMOR);
  assert.equal(armors.length, 2);
  for (const a of armors) {
    assert.equal(a.s.flags.untargetable, true);
    assert.equal(Math.round(a.y), 9);
    assert.equal(a.mem.regBossId, boss.id);
    assert.equal(a.mem.regLaunch, undefined);
  }
  const xs = armors.map((a) => Math.round(a.x)).sort((a, b) => a - b);
  assert.deepEqual(xs, [7, 9]);
  // LaunchArmor (cd 10, init 10) starts the pair that is already on the field.
  h.run(10);
  assert.equal(living(h, ARMOR).length, 2);
  for (const a of living(h, ARMOR)) assert.equal(a.mem.regLaunch, true);
});

test('械 below half health spawns an untargetable armor pair; hidden 械 does not spawn another', () => {
  const ratio = V.enemies[MECH].talents.bb['Armor.hp_ratio'];
  assert.equal(ratio, 0.5);
  const h = fight();
  const e = put(h, MECH, [9, 8]);
  assert.equal(living(h, ARMOR).length, 0);
  e.hp = e.s.maxHp * 0.49;
  h.step(2);
  const armors = living(h, ARMOR);
  assert.equal(armors.length, 2);
  for (const a of armors) assert.equal(a.s.flags.untargetable, true);
  assert.equal(V.enemies[MECH_2].talents.bb['Armor.hp_ratio'], undefined);
  const h2 = fight();
  const hidden = put(h2, MECH_2, [9, 8]);
  assert.equal(living(h2, ARMOR).length, 2);
  hidden.hp = hidden.s.maxHp * 0.49;
  h2.step(2);
  assert.equal(living(h2, ARMOR).length, 2);
});

test('茧 volley hits the highest-HP operators', () => {
  const h = fight({
    units: [3, 4, 5, 6].map((col, i) => ({ chessId: 't_gun', row: 10, col, uid: i + 1 })),
  });
  h.step(1);
  const ops = h.allies().slice().sort((a, b) => a.tileC - b.tileC);
  assert.equal(ops.length, 4);
  const hp = [5000, 4000, 3000, 1000];
  ops.forEach((u, i) => { u.hp = hp[i]; });
  put(h, SPIDER, [9, 2]);
  h.run(0.2);
  assert.equal(ops[3].hp, 1000);
  assert.ok(ops[0].hp < 5000);
  assert.ok(ops[1].hp < 4000);
  assert.ok(ops[2].hp < 3000);
  assert.equal(ops[0].hp, 4500);
});

for (const [key, chance] of [[SPIDER, 0.5], [SPIDER_2, 0.8]]) {
  test(`${key}: 茧 dodge expires and only a new HP threshold can refresh it`, () => {
    const h = fight({ timeLimit: 60 });
    const e = put(h, key, [9, 8]);
    for (const ratio of [0.75, 0.5, 0.25]) {
      e.hp = e.s.maxHp * ratio;
      h.step(1);
      assert.ok(!e.findBuff('reg:evade'), 'exactly on the threshold');
      h.b.dealDamage(null, e, { amount: 1, type: 'true' });
      h.step(1);
      assert.equal(e.s.dodgePhys, chance);
      assert.equal(e.s.dodgeArts, chance);
      h.run(14);
      assert.ok(e.findBuff('reg:evade'));
      h.b.dealDamage(null, e, { amount: 1, type: 'true' });
      h.run(1.1);
      assert.ok(!e.findBuff('reg:evade'), 'neither ticks nor hits in the same band renew dodge');
    }
  });
}

test('茧 consumes skipped thresholds together and never re-arms them after healing', () => {
  const h = fight();
  const e = put(h, SPIDER, [9, 8]);
  e.hp = e.s.maxHp * 0.49;
  h.step(1);
  assert.equal(e.s.dodgePhys, 0.5);
  h.run(15.1);
  e.hp = e.s.maxHp;
  h.step(1);
  e.hp = e.s.maxHp * 0.74;
  h.step(1);
  assert.ok(!e.findBuff('reg:evade'));
  e.hp = e.s.maxHp * 0.24;
  h.step(1);
  assert.equal(e.s.dodgePhys, 0.5);
});

test('鳍 raises its damage-cut shield after ShieldGen 0.1 s poll and Skill2 wind-up', () => {
  const h = fight();
  const e = put(h, EEL, [9, 8]);
  h.run(0.5);
  assert.ok(near(e.s.physTakenMul, 1), 'no shield before Skill2 OnAttack completes');
  assert.ok(e.findBuff('ab:channel'), 'holds position during Skill2');
  h.run(0.6);
  assert.ok(near(e.s.physTakenMul, 0.6));
  assert.ok(near(e.s.artsTakenMul, 0.6));
  h.run(0.8);
  assert.equal(e.findBuff('ab:channel'), null, 'free to walk after the Skill2 clip');

  const h2 = fight();
  const e2 = put(h2, EEL_2, [9, 8]);
  h2.run(0.5);
  assert.ok(near(e2.s.physTakenMul, 1));
  h2.run(0.6);
  assert.ok(near(e2.s.physTakenMul, 0.3));
  assert.ok(near(e2.s.artsTakenMul, 0.3));
});

test('鳍 ShieldGen: hard CC cancels mid-cast, silence does not, and unblocking requires a fresh wind-up', () => {
  // 1. Mid-cast levitate (Eel is stun/freeze/sleep immune, not levitate immune; weight > 3 halves levitate to 0.5 s) cancels Skill2 on the same frame.
  const h = fight();
  const e = put(h, EEL_2, [9, 8]);
  h.run(0.5);
  assert.ok(e.findBuff('ab:channel'));
  h.b.applyStatus(e, 'levitate', { duration: 1.0 });
  assert.equal(e.findBuff('ab:channel'), null, 'levitate cancels ShieldGen on the same frame');
  h.run(1.0);
  assert.equal(e.findBuff('reg:shield'), null, 'not yet shielded during fresh wind-up after levitate');
  h.run(0.6);
  assert.ok(near(e.s.physTakenMul, 0.3));

  // 2. Silence does not block or interrupt ShieldGen (_ignoreSilence: 1).
  const h2 = fight();
  const e2 = put(h2, EEL_2, [9, 8]);
  h2.b.applyStatus(e2, 'silence', { duration: 5.0 });
  h2.run(1.1);
  assert.ok(near(e2.s.physTakenMul, 0.3), 'silence does not prevent ShieldGen');

  // 3. Blocking drops shield on the same frame; non-KO unblock (retreat) does not restore shield instantaneously.
  const h3 = fight({ units: [{ uid: 1, chessId: 't_wall', row: 9, col: 8 }] });
  h3.step(1);
  const wall = h3.unit(1);
  const e3 = put(h3, EEL_2, [9, 10]);
  h3.run(1.1);
  assert.ok(near(e3.s.physTakenMul, 0.3));
  e3.x = 8;
  h3.step(1);
  assert.equal(e3.blockedBy, wall);
  assert.ok(near(e3.s.physTakenMul, 1), 'shield drops immediately on block');
  h3.b.retreat(wall, { reason: 'retreat', permanent: true });
  h3.step(1);
  assert.equal(e3.blockedBy, null);
  assert.ok(near(e3.s.physTakenMul, 1), 'non-KO unblock does not restore shield immediately');
  h3.run(1.1);
  assert.ok(near(e3.s.physTakenMul, 0.3), 'shield returns after poll + Skill2 wind-up');
});

test('鳍 ShieldGen waits for an attack under way (CheckUnitInCombatState), and is cast on the tick of its poll: up 27 ticks later, over after 50', () => {
  const h = fight({ units: [{ uid: 1, chessId: 't_wall', row: 9, col: 8 }] });
  h.step(1);
  const wall = h.unit(1), e = put(h, EEL, [9, 8]);
  assert.ok(h.runUntil(() => !!e.swing, 5), 'it attacks its blocker');
  const due = e.swing.at;
  h.step(5);
  h.b.retreat(wall, { reason: 'retreat', permanent: true });
  h.step(6);
  assert.ok(e.swing && !e.findBuff('ab:channel'), 'two polls later: still in its attack');
  h.runUntil(() => !!e.findBuff('ab:channel'), 5);
  const from = h.b.tickCount;
  assert.ok(from >= due && from <= due + 40, `once that is over: ${from - due}`);
  h.step(26);
  assert.equal(e.findBuff('reg:shield'), null);
  h.step(1);
  assert.ok(e.findBuff('reg:shield') && e.findBuff('ab:channel'), 'on the tick that reaches frame 26');
  h.step(22);
  assert.ok(e.findBuff('ab:channel') && e.s.flags.disarm, 'it stands to the last of the 50 ticks');
  h.step(1);
  assert.equal(e.findBuff('ab:channel'), null, 'the clip is over');
});

test('矩兽 tramples on its interval, overloads below half health, and 后兽 drops untargetable when 矩兽 dies', () => {
  const h = fight({ units: [{ chessId: 't_gun', row: 9, col: 9 }] });
  put(h, BEAST, [9, 10]);
  assert.equal(h.enemy(TAIL), null, 'level_act3autochess_h07_11 / _s name no 后兽: 矩兽 comes alone');
  h.step(1);
  const gun = h.allies()[0];
  assert.ok(gun);
  const start = gun.hp;
  h.run(2);
  assert.equal(gun.hp, start);
  h.run(0.6);
  assert.ok(gun.hp < start);

  const h2 = fight();
  const beast = put(h2, BEAST, [9, 10]);
  beast.hp = beast.s.maxHp * 0.49;
  h2.step(1);
  assert.ok(near(beast.s.moveSpeed, 0.6));
  assert.ok(near(beast.s.atk, 2250));

  const h3 = fight();
  const b3 = put(h3, BEAST, [9, 10]);
  const t3 = put(h3, TAIL, [9, 11]);
  assert.equal(t3.s.flags.untargetable, true);
  h3.b.kill(b3, null);
  assert.equal(t3.alive, true);
  assert.equal(b3.alive, false);
  assert.ok(!t3.s.flags.untargetable);
});

test('矩兽 alone: escorts walking past it are not 退场ed, and nothing reaches an operator outside its 1.6 trample while it lives', () => {
  const far = chessRec({ id: 't_far', profession: 'SNIPER', projectile: 'none', stats: { atk: 0, maxHp: 1e7, def: 0, res: 0, blockCnt: 0 }, rangeGrid: [[0, 0]], skill: null });
  const h = fight({
    defs: { enemies: V.enemies, chess: { ...CHESS, t_far: far } }, units: [{ chessId: 't_far', row: 12, col: 3 }],
    enemies: [{ key: 'enemy_1000_gopro_2', time: 1, count: 4, interval: 2, route: { motion: 'WALK', start: [9, 12], end: [9, 2], checkpoints: [] } }],
  });
  put(h, BEAST, [9, 10]);
  const dust = [];
  h.b.on('lpLoss', (c) => { if (c.reason === 'returnToDust') dust.push(c); });
  const u = h.unit('t_far');
  const start = u.hp;
  h.run(25);
  assert.equal(living(h, TAIL).length, 0);
  assert.equal(dust.length, 0, 'no 【自化】 exits');
  assert.equal(u.hp, start, '尚同 is a radius-1.6 area, not 全场');
});

test('萨卡兹子裔寄生者: the child follows the fallen host at a fork', () => {
  const h = fight();
  h.step();
  const spawn = (key, col) => h.spawn(key, { pos: [9, 7], route: { motion: 'WALK', start: [9, 7], end: [9, col], checkpoints: [] } });
  spawn('enemy_9030_acpara', 12);
  h.b.kill(spawn('enemy_1000_gopro_2', 3), null);
  const [child] = living(h, 'enemy_1221_dzomg');
  assert.equal(child.route.legs.at(-1).c, 3);
});

test('寄生者 summons one 大君之赐 per nearby knock-down and does not chain off the gift', () => {
  const GIFT = 'enemy_1221_dzomg';
  const PARA = 'enemy_9030_acpara';
  const FODDER = 'enemy_1000_gopro_2';
  const h = fight();
  put(h, PARA, [9, 8]);
  put(h, PARA, [9, 8.2]);
  const nearFodder = put(h, FODDER, [9, 8]);
  h.b.kill(nearFodder, null);
  assert.equal(living(h, GIFT).length, 2);
  const gifts = living(h, GIFT);
  h.b.kill(gifts[0], null);
  h.b.kill(gifts[1], null);
  assert.equal(living(h, GIFT).length, 0);
  const outside = put(h, FODDER, [9, 14]);
  h.b.kill(outside, null);
  assert.equal(living(h, GIFT).length, 0);
  const leaker = put(h, FODDER, [9, 8]);
  h.b.leak(leaker);
  assert.equal(living(h, GIFT).length, 0);
  assert.equal(h.b.errors.length, 0);
});

test('丛生 doubles the first hit and locks healing; 左手泰特斯 revives once', () => {
  const h = fight({ units: [{ chessId: 't_wall', row: 9, col: 9 }] });
  const wall = h.unit('t_wall');
  const start = wall.hp;
  put(h, CRIT, [9, 9]);
  const hit = h.runUntil(() => start - wall.hp >= 2000 && wall.s.flags.healFree && wall.s.flags.noHeal, 20);
  assert.equal(hit, true);

  const h2 = fight();
  const e = put(h2, TITUS, [9, 8]);
  h2.b.kill(e, null);
  assert.equal(e.alive, true);
  assert.equal(e.s.flags.untargetable, true);
});

test('左手泰特斯 halves the highest-ATK operator for 25 s after 10 s and marks it with the weaken status (round 83)', () => {
  const chess = { ...CHESS, t_hit: chessRec({ id: 't_hit', profession: 'SNIPER', projectile: 'none', stats: { atk: 600, maxHp: 1e7, def: 0, res: 0, blockCnt: 0 }, rangeGrid: [[0, 0]], skill: null }) };
  const h = makeBattle({
    content: 'generic', extraContent: [enemiesMod, bossesMod], seed: 1, autoFinish: false, timeLimit: 40,
    defs: { enemies: V.enemies, chess }, units: [{ chessId: 't_hit', row: 9, col: 2 }, { chessId: 't_gun', row: 9, col: 3 }],
  });
  put(h, TITUS, [9, 12]);
  const hit = h.unit('t_hit');
  h.step();
  h.b.addBuff(hit, { key: 'boost', mods: { atkPct: 0.5 } });
  h.run(9);
  assert.equal(hit.s.atk, 900);
  assert.ok(!hit.findBuff('reg:weaken'));
  h.run(2);
  const buff = hit.findBuff('reg:weaken');
  assert.ok(buff, 'the cut lands after the 10 s initial cooldown');
  assert.equal(buff.status, 'weaken');
  assert.ok(near(hit.s.atk, 450), 'halve the boosted ATK');
  assert.ok(h.eventsOf('status').some((e) => e[1] === hit.id && e[2] === 'weaken'), 'the client gets the weaken status');
  assert.ok(!h.unit('t_gun').findBuff('reg:weaken'), 'only the highest ATK');
  const titus = h.enemy(TITUS);
  assert.ok(h.eventsOf('fx').some((e) => e[1] === 'lfkghtHit' && e[4].id === titus.id && e[4].target === hit.id), 'the cut plays the official hit on that operator');
  assert.ok(!h.eventsOf('fx').some((e) => e[1] === 'lfkghtHit' && e[4].target === h.unit('t_gun').id));
});

test('speedup gives allies ASPD only and enemies move speed only; grassland grants stealth; a flyer skips the tile', () => {
  const row = '##hrrzrwrrfrrrrrrrf##';
  assert.equal(row.length, 21);
  assert.equal(row[5], 'z');
  assert.equal(row[7], 'w');
  const stage = flatStage({ rows: { 10: row } });
  stage.special = { speedup: { attack_speed: 25, move_speed: 1.5 } };
  const h = fight({
    extraContent: [enemiesMod, bossesMod, devicesMod],
    stage,
    units: [
      { chessId: 't_gun', row: 10, col: 5, uid: 1 },
      { chessId: 't_gun', row: 10, col: 7, uid: 2 },
    ],
  });
  h.step(1);
  const fast = h.allies().find((u) => u.tileC === 5);
  const grass = h.allies().find((u) => u.tileC === 7);
  const speed = fast.findBuff('terrain:speedup');
  assert.ok(speed);
  assert.equal(speed.mods.aspd, 25);
  assert.equal(speed.mods.moveMul, undefined);
  assert.equal(fast.s.aspd, 125);
  // Operators are created with base move 0. Allies do not get the enemy move scaler.
  assert.equal(fast.s.moveSpeed, 0);
  assert.equal(grass.findBuff('terrain:speedup'), null);
  assert.ok(grass.findBuff('terrain:duelGrass'));
  assert.equal(grass.s.flags.stealth, true);
  assert.equal(grass.s.aspd, 100);
  assert.equal(grass.s.moveSpeed, 0);
  const gear = put(h, 'enemy_9028_acfncb', [10, 5]);
  h.step(1);
  assert.ok(gear.findBuff('terrain:speedup'));
  assert.equal(gear.s.aspd, 100);
  assert.ok(near(gear.s.moveSpeed, 0.6));
  const fly = put(h, ARMOR, [10, 5], 'FLY');
  h.step(1);
  assert.equal(fly.isFlying, true);
  assert.equal(fly.findBuff('terrain:speedup'), null);
});

test('solo schedule uses countSingle and specialEnemyNumSingle; multi and the default season do not', () => {
  const solo = setupMatchWaves(new GameData(V, 'mode_single_funny'), createRng(1));
  assert.equal(solo.factions.length, 2);
  assert.equal(solo.typeSlots.length, 15);
  const soloC = tally(solo.typeSlots);
  for (const f of solo.factions) assert.equal(soloC[f], 4, f);
  assert.equal(soloC.SPECIAL, 7);

  const multi = setupMatchWaves(new GameData(V, 'mode_multi_hard'), createRng(1));
  assert.equal(multi.factions.length, 3);
  const multiC = tally(multi.typeSlots);
  for (const f of multi.factions) assert.equal(multiC[f], 3, f);
  assert.equal(multiC.SPECIAL, 6);

  const def = setupMatchWaves(new GameData(getData(), 'mode_single_funny'), createRng(1));
  assert.equal(def.factions.length, 3);
  const defC = tally(def.typeSlots);
  for (const f of def.factions) assert.equal(defC[f], 3, f);
  assert.equal(defC.SPECIAL, 6);
  assert.equal(getData().factions.generation.specialEnemyNumSingle, undefined);
});

test('投石机 throws one snowball with a plus splash, then only melees', () => {
  const WING = 'enemy_1388_wingnt';
  const h = fight({
    units: [
      { chessId: 't_gun', row: 9, col: 6, uid: 1 },
      { chessId: 't_gun', row: 9, col: 7, uid: 2 },
      { chessId: 't_gun', row: 10, col: 7, uid: 3 },
      { chessId: 't_gun', row: 9, col: 10, uid: 4 },
      { chessId: 't_wall', row: 12, col: 4, uid: 5 },
    ],
  });
  h.step(1);
  const primary = h.allies().find((u) => u.uid === 1);
  const ortho = h.allies().find((u) => u.uid === 2);
  const diag = h.allies().find((u) => u.uid === 3);
  const far = h.allies().find((u) => u.uid === 4);
  const wall = h.allies().find((u) => u.uid === 5);
  const p0 = primary.hp, o0 = ortho.hp, d0 = diag.hp, f0 = far.hp, w0 = wall.hp;
  put(h, WING, [9, 4]);
  const landed = h.runUntil(() => primary.hp < p0, 8);
  assert.equal(landed, true);
  assert.equal(p0 - primary.hp, 1200);
  assert.equal(o0 - ortho.hp, 1200);
  assert.equal(diag.hp, d0);
  assert.equal(far.hp, f0);
  assert.equal(wall.hp, w0);
  const lobs = h.eventsOf('atk').filter((e) => e[3] === 'lob');
  assert.equal(lobs.length, 1);
  const blast = h.eventsOf('fx').filter((e) => e[1] === 'explode');
  assert.equal(blast.length, 1);
  assert.deepEqual(blast[0][4].tiles, [[9, 6], [10, 6], [8, 6], [9, 7], [9, 5]]);
  const wing = h.enemies().find((e) => e.defId === WING);
  assert.equal(wing.form, 'thrown');
  const phases = h.eventsOf('fx').filter((e) => e[1] === 'phase');
  assert.equal(phases.length, 1);
  assert.equal(phases[0][4].form, 'thrown');

  const afterP = primary.hp, afterO = ortho.hp;
  assert.equal(h.b.relocate(wall, 9, 4), true);
  const hit = h.runUntil(() => wall.hp < w0, 8);
  assert.equal(hit, true);
  assert.equal(w0 - wall.hp, 800);
  assert.equal(primary.hp, afterP);
  assert.equal(ortho.hp, afterO);
  assert.equal(h.b.errors.length, 0);
});

test('榴弹炮 uses the same thrown form after its one snowball', () => {
  const h = fight({ units: [{ chessId: 't_gun', row: 9, col: 6, uid: 1 }] });
  h.step(1);
  const primary = h.allies().find((u) => u.uid === 1);
  const p0 = primary.hp;
  const e = put(h, 'enemy_1388_wingnt_2', [9, 4]);
  assert.equal(h.runUntil(() => primary.hp < p0, 8), true);
  assert.equal(e.form, 'thrown');
  const phases = h.eventsOf('fx').filter((ev) => ev[1] === 'phase');
  assert.equal(phases.length, 1);
  assert.equal(phases[0][4].form, 'thrown');
  assert.equal(h.eventsOf('atk').filter((ev) => ev[3] === 'lob').length, 1);
  assert.equal(h.b.errors.length, 0);
});

test('镜波: each projectile adds RES only after landing', () => {
  const h = fight();
  h.step();
  const ally = put(h, 'enemy_1007_slime', [9, 6]);
  const before = ally.s.res;
  for (let i = 0; i < 2; i++) h.b.kill(put(h, 'enemy_9031_acrefd', [9, 5]), null);
  assert.equal(ally.s.res, before);
  h.run(0.4);
  assert.equal(ally.s.res, before + 20);
});

test('聚焦魂灵残迹 picks up to three vortices and spends them on a line laser', () => {
  const WIZ = 'enemy_1429_lrwzrd';
  const SOUL = 'enemy_1428_lrsoul';
  const held = fight();
  put(held, WIZ, [9, 8]);
  const near = [put(held, SOUL, [9, 7]), put(held, SOUL, [9, 8.2]), put(held, SOUL, [9, 6.5]), put(held, SOUL, [9, 7.4])];
  const outside = put(held, SOUL, [12, 10]);
  held.run(1);
  const aliveNear = near.filter((e) => e.alive).length;
  assert.equal(aliveNear, 1);
  assert.equal(outside.alive, true);
  assert.equal(held.b.errors.length, 0);

  const h = fight({
    units: [
      { chessId: 't_gun', row: 9, col: 9, uid: 1 },
      { chessId: 't_gun', row: 9, col: 10, uid: 2 },
      { chessId: 't_gun', row: 10, col: 9, uid: 3 },
    ],
  });
  h.step(1);
  const onLine = h.allies().find((u) => u.uid === 2);
  const off = h.allies().find((u) => u.uid === 3);
  const line0 = onLine.hp, off0 = off.hp;
  put(h, WIZ, [9, 8]);
  const soul = put(h, SOUL, [9, 7]);
  soul.bounty = { coins: 9, ownerPlayerId: 'p1' };
  const fired = h.runUntil(() => onLine.hp < line0, 3);
  assert.equal(fired, true);
  assert.equal(soul.alive, false);
  assert.equal(line0 - onLine.hp, 200);
  assert.equal(off.hp, off0);
  const beams = h.eventsOf('fx').filter((e) => e[1] === 'beam');
  assert.equal(beams.length >= 1, true);
  assert.equal(beams[0][4].kind, 'soulLaser');
  const again = onLine.hp;
  put(h, SOUL, [9, 7]);
  h.run(2);
  assert.equal(onLine.hp, again);
  assert.equal(h.b.errors.length, 0);

  const elite = fight({
    units: [
      { chessId: 't_gun', row: 9, col: 9, uid: 1 },
      { chessId: 't_gun', row: 9, col: 10, uid: 2 },
    ],
  });
  elite.step(1);
  const far = elite.allies().find((u) => u.uid === 2);
  const f0 = far.hp;
  put(elite, 'enemy_1429_lrwzrd_2', [9, 8]);
  put(elite, SOUL, [9, 7]);
  const hit = elite.runUntil(() => far.hp < f0, 3);
  assert.equal(hit, true);
  assert.equal(f0 - far.hp, 280);
  assert.equal(elite.b.errors.length, 0);
});

test('each new kit can spawn for a short step without a handler error', () => {
  const keys = [...Object.keys(REGULATION_KITS), ...Object.keys(REGULATION_BOSS_KITS)];
  for (const key of keys) {
    const h = fight();
    put(h, key, [9, 8]);
    h.run(0.2);
    assert.equal(h.b.errors.length, 0, `${key} ${h.b.errors.map((e) => e.message).join('; ')}`);
  }
});

test('刺胄之弹 / 余音 hits leave out the 补给线 share where the season excludes them (规程), keep it on 下半', () => {
  const D = getData();
  const mods = { hpMul: 2, atkMul: 1, speedMul: 1, supplyHpMul: 1.6 };
  for (const key of ['enemy_9016_acstmr', 'enemy_9023_acdums']) {
    const hits = (season) => {
      const h = makeBattle({
        content: 'generic', extraContent: [enemiesMod, bossesMod], seed: 1, autoFinish: false, timeLimit: 30,
        defs: { enemies: season.enemies, chess: CHESS, effects: season.effects }, units: [],
      });
      const e = h.spawn(key, { pos: [2, 6], route: waitAt(2, 6, 'FLY'), mods });
      return e.base.maxHp;
    };
    const raw = (season) => season.enemies[key].stats.maxHp;
    assert.equal(hits(V), Math.max(1, Math.round(raw(V) * 2 / 1.6)), `${key}: 规程 drops the 补给线 share`);
    assert.equal(hits(D), Math.max(1, Math.round(raw(D) * 2)), `${key}: 下半 keeps the whole multiplier`);
  }
});

test('锋盔骑士团学徒 weakens the highest ATK after its own 25 s cooldown and revives once', () => {
  const KEY = 'enemy_1104_lfkght';
  const chess = {
    ...CHESS,
    t_hit: chessRec({ id: 't_hit', profession: 'SNIPER', projectile: 'none', stats: { atk: 600, maxHp: 1e7, def: 0, res: 0, blockCnt: 0 }, rangeGrid: [[0, 0]], skill: null }),
  };
  const h = makeBattle({
    content: 'generic', extraContent: [enemiesMod, bossesMod], seed: 1, autoFinish: false, timeLimit: 40,
    defs: { enemies: V.enemies, chess },
    units: [{ chessId: 't_hit', row: 9, col: 2 }, { chessId: 't_gun', row: 9, col: 3 }],
  });
  const e = put(h, KEY, [9, 12]);
  const hit = h.unit('t_hit');
  h.step();
  h.b.addBuff(hit, { key: 'boost', mods: { atkPct: 0.5 } });
  h.run(24);
  assert.equal(hit.s.atk, 900);
  assert.ok(!hit.findBuff('reg:weaken'), 'still inside the 25 s initial cooldown');
  h.run(2);
  const buff = hit.findBuff('reg:weaken');
  assert.ok(buff, 'the cut lands after 25 s');
  assert.equal(buff.status, 'weaken');
  assert.ok(near(hit.s.atk, 450), 'halve the boosted ATK');
  assert.ok(!h.unit('t_gun').findBuff('reg:weaken'));
  assert.ok(h.eventsOf('fx').some((ev) => ev[1] === 'lfkghtHit' && ev[4].id === e.id && ev[4].target === hit.id), 'the apprentice plays the same hit');
  assert.ok(!h.eventsOf('fx').some((ev) => ev[1] === 'lfkghtHit' && ev[4].target === h.unit('t_gun').id));
  h.b.kill(e, null);
  assert.equal(e.alive, true);
  assert.equal(e.s.flags.untargetable, true);
  assert.equal(h.b.errors.length, 0);
});

test('沙地兽 and 岩蛛 death-split the pinned child and count; silence stops it', () => {
  const cases = [
    ['enemy_1131_sbeast', 'enemy_1137_plasm', 2],
    ['enemy_1131_sbeast_2', 'enemy_1138_tumor', 2],
    ['enemy_1132_sarchn', 'enemy_1137_plasm', 3],
    ['enemy_1132_sarchn_2', 'enemy_1138_tumor', 3],
  ];
  for (const [key, child, n] of cases) {
    assert.equal(V.enemies[key].talents.bbStr['deathrattle.enemy_key'], child, key);
    assert.equal(V.enemies[key].talents.bb['deathrattle.cnt'], n, key);
    const h = fight();
    const e = put(h, key, [9, 8]);
    h.b.kill(e, null);
    h.run(0.3);
    assert.equal(living(h, child).length, n, key);
    assert.equal(h.b.errors.length, 0, key);
  }
  const silenced = fight();
  const e = put(silenced, 'enemy_1131_sbeast', [9, 8]);
  silenced.b.applyStatus(e, 'silence', { duration: 30 });
  silenced.b.kill(e, null);
  silenced.run(0.3);
  assert.equal(living(silenced, 'enemy_1137_plasm').length, 0);
});

test('雪怪小队 deals atkup.atk_scale only against a frozen target', () => {
  const KEY = 'enemy_1064_snsbr';
  const scale = V.enemies[KEY].talents.bb['atkup.atk_scale'];
  assert.equal(scale, 1.5);
  const h = fight({ units: [{ chessId: 't_wall', row: 9, col: 5 }], captureNoisy: true, hooks: ['damaged'] });
  h.step(1);
  const wall = h.unit('t_wall');
  const e = put(h, KEY, [9, 5]);
  assert.equal(h.runUntil(() => e.stats.attacks >= 1, 8), true);
  const first = h.hooksOf('damaged').find((c) => c.source === e);
  assert.ok(near(first.amount, e.s.atk));
  h.b.applyStatus(wall, 'freeze', { duration: 30 });
  assert.equal(h.runUntil(() => e.stats.attacks >= 2, 8), true);
  const second = h.hooksOf('damaged').filter((c) => c.source === e)[1];
  assert.ok(near(second.amount, e.s.atk * scale));
  assert.equal(h.b.errors.length, 0);
});

test('冰原卫法者 and 冰原御法者: only a second cold freezes', () => {
  for (const key of ['enemy_1191_krgrg', 'enemy_1191_krgrg_2']) {
    const h = fight({ units: [{ chessId: 't_wall', row: 9, col: 5 }] });
    h.step();
    const u = h.unit('t_wall');
    h.b.kill(put(h, key, [9, 6]), u);
    assert.ok(u.s.flags.cold);
    assert.ok(!u.s.flags.freeze);
    h.b.kill(put(h, key, [9, 6]), u);
    assert.ok(u.s.flags.freeze);
  }
});

test('冰爆源石虫·α death blast is physical ATK×boom within rawRangeRadius and applies cold', () => {
  const KEY = 'enemy_1067_snslime_2';
  const rec = V.enemies[KEY];
  const h = fight({
    units: [
      { chessId: 't_wall', row: 10, col: 6, uid: 1 },
      { chessId: 't_gun', row: 10, col: 4, uid: 2 },
    ],
  });
  h.step(1);
  const nearW = h.unit('t_wall');
  const far = h.allies().find((u) => u.uid === 2);
  const e = put(h, KEY, [10, 7.6]);
  h.b.kill(e, null);
  assert.ok(near(nearW.stats.taken, rec.stats.atk * rec.talents.bb['boom.atk_scale']));
  assert.equal(far.stats.taken, 0, 'past rawRangeRadius 1.9');
  assert.equal(nearW.s.flags.cold, true);
  assert.equal(h.b.errors.length, 0);
});

test('沸血骑士团精锐 gains ATK and ASPD per enemy knock-down, capped at 10; a leak does not count', () => {
  const KEY = 'enemy_1103_wdkght_2';
  const bb = V.enemies[KEY].talents.bb;
  assert.equal(bb['enhance.atk'], 0.1);
  assert.equal(bb['enhance.attack_speed'], 5);
  assert.equal(bb['enhance.max_stack_cnt'], 10);
  const h = fight();
  const e = put(h, KEY, [9, 8]);
  h.step(1);
  const baseAtk = e.s.atk;
  const baseAspd = e.s.aspd;
  h.b.kill(put(h, 'enemy_1000_gopro_2', [9, 12]), null);
  assert.ok(near(e.s.atk, baseAtk * 1.1));
  assert.equal(e.s.aspd, baseAspd + 5);
  for (let i = 0; i < 12; i++) h.b.kill(put(h, 'enemy_1000_gopro_2', [9, 12]), null);
  assert.ok(near(e.s.atk, baseAtk * 2));
  assert.equal(e.s.aspd, baseAspd + 50);
  const leaked = put(h, 'enemy_1000_gopro_2', [9, 12]);
  h.b.leak(leaked);
  assert.ok(near(e.s.atk, baseAtk * 2));
  assert.equal(e.s.aspd, baseAspd + 50);
  assert.equal(h.b.errors.length, 0);
});

test('械 洪流攻势: one 量变之械 on each walkable side of the highest-block ally (cnt 4 = the four sides)', () => {
  const GEAR = 'enemy_9028_acfncb';
  for (const key of [MECH, MECH_2]) {
    const squad = V.enemies[key].skills.find((s) => s.prefabKey === 'SommonSquad');
    assert.equal(squad.bb.cnt, 4);
    assert.equal(squad.bb.batch_max_target, 2);
    const h = fight({ units: [{ chessId: 't_wall', row: 9, col: 8 }] });
    put(h, key, [9, 12]);
    // Base form is an SP timer of 25 s. Hidden form's cooldown is ready immediately (icd 0).
    h.run(key === MECH ? 25.1 : 0.2);
    const wall = h.allies()[0];
    const sides = [[1, 0], [0, 1], [-1, 0], [0, -1]]
      .map(([dr, dc]) => [wall.tileR + dr, wall.tileC + dc])
      .filter(([r, c]) => h.b.grid.walkable(r, c));
    assert.ok(sides.length >= 2, 'the test tile has walkable sides');
    const gears = living(h, GEAR);
    assert.equal(gears.length, sides.length, key);
    const at = new Set(gears.map((g) => `${Math.round(g.y)},${Math.round(g.x)}`));
    for (const [r, c] of sides) assert.ok(at.has(`${r},${c}`), `${key}: a gear on ${r},${c}`);
    assert.equal(h.b.errors.length, 0, key);
  }
});

test('管 below half HP gains talent 1.prob (10 %) physical and arts dodge; 弦 does not', () => {
  const gun = { chessId: 't_gun', row: 1, col: 1 };
  for (const key of ['enemy_9021_acduml', 'enemy_9021_acduml_2']) {
    assert.equal(V.enemies[key].talents.bb['1.prob'], 0.1);
    const h = fight({ units: [gun], hooks: ['dodge'] });
    const e = put(h, key, [9, 8]);
    const src = h.allies()[0];
    h.step(1);
    assert.equal(e.findBuff('boss:pipeEvade'), null, `${key} above half`);
    e.hp = e.s.maxHp * 0.49;
    h.step(1);
    const buff = e.findBuff('boss:pipeEvade');
    assert.ok(buff, `${key} below half`);
    assert.ok(near(buff.mods.dodgePhys, 0.1) && near(buff.mods.dodgeArts, 0.1), key);
    // A chance, not immunity: some of 200 small hits land, some are dodged.
    const hp = e.hp;
    for (let i = 0; i < 200; i++) h.b.dealDamage(src, e, { amount: 1, type: i % 2 ? 'arts' : 'phys', canDodge: true });
    const dodged = h.hooksOf('dodge').filter((c) => c && c.target === e).length;
    assert.ok(dodged >= 5 && dodged <= 45, `${key}: ${dodged} of 200 dodged`);
    assert.ok(e.hp < hp, `${key}: the rest land`);
    e.hp = e.s.maxHp * 0.6;
    h.step(1);
    assert.equal(e.findBuff('boss:pipeEvade'), null, `${key} back above half`);
    assert.equal(h.b.errors.length, 0, key);
  }
  const h = fight({ units: [gun] });
  const echo = put(h, 'enemy_9022_acdumm', [9, 8]);
  h.step(1);
  echo.hp = echo.s.maxHp * 0.4;
  h.step(1);
  assert.equal(echo.findBuff('boss:pipeEvade'), null, '弦 has no Evade node');
});

test('碎铳之簧 9019 and 9020 are silenced while the shield regenerates and their attack count resets; 9018 is not', () => {
  const h = fight({ timeLimit: 40 });
  const hits = put(h, 'enemy_9020_actrpc', [9, 8]);
  const element = put(h, 'enemy_9019_actrpb', [9, 6]);
  const arts = put(h, 'enemy_9018_actrpa', [9, 4]);
  h.step(1);
  const src = null;
  for (let i = 0; i < 5; i++) h.b.dealDamage(src, hits, { amount: 100, type: 'phys' });
  assert.equal(hits.s.flags.silence, true);
  const hitsSkill = hits.mem.ab.list.find((a) => a && typeof a.attack === 'function');
  hitsSkill.n = 3;
  h.b.emit('elementBurst', { target: element, element: 'erosion', source: null });
  assert.equal(element.s.flags.silence, true);
  const elSkill = element.mem.ab.list.find((a) => a && typeof a.attack === 'function');
  elSkill.n = 4;
  const artsShield = arts.findBuff('boss:springShield');
  h.b.dealDamage(src, arts, { amount: artsShield.shield, type: 'arts' });
  assert.equal(arts.alive, true);
  assert.ok(!arts.s.flags.silence);
  h.run(25.2);
  assert.ok(!hits.s.flags.silence);
  assert.ok(!element.s.flags.silence);
  assert.equal(hitsSkill.n, 0);
  assert.equal(elSkill.n, 0);
  assert.ok(hits.findBuff('boss:springShield'));
  assert.ok(element.findBuff('boss:springShield'));
  assert.ok(arts.findBuff('boss:springShield'));
  assert.equal(h.b.errors.length, 0);
});

test('蕴核饲育者 children gain move_speed on top of base speed', () => {
  const h = fight();
  const e = put(h, 'enemy_1437_dsfull', [9, 8]);
  h.step(1);
  h.b.kill(e, null);
  const kids = h.enemies().filter((u) => u.alive);
  assert.equal(kids.length, 1);
  assert.ok(near(kids[0].s.moveSpeed, kids[0].base.moveSpeed * (1 + V.enemies['enemy_1437_dsfull'].talents.bb['0.move_speed'])));
  h.b.addBuff(kids[0], { key: 't:slow', mods: { movePct: -0.5 } });
  assert.ok(near(kids[0].s.moveSpeed, kids[0].base.moveSpeed * 2.5), 'the percentages add up');
  assert.equal(h.b.errors.length, 0);
});

test('第三期下半 co-op 终极 follows the 2.8.01 live match: no 急行军, no attack speed, HP ×11.19 at R15 (§37.426)', () => {
  const scales = V11.config.modes.mode_multi_abyss.enemyScale;
  // per-round factors read off the published 2.7.91 / 2.8.01 curves (NGA tid 48023613, live co-op 终极 matches)
  const hpStep = [1.2, 1.2, 1.08, 1.2, 1.2, 1.2, 1.2, 1.08, 1.25, 1.25, 1.2, 1.2, 1.15, 1.15, 1.08];
  const atkUp = [1, 1, 0, 1, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 0];
  let hp = 1, atk = 1;
  for (let i = 0; i < 15; i++) {
    hp *= hpStep[i];
    if (atkUp[i]) atk *= 1.1;
    const r = scales[i + 1];
    assert.ok(near(r.hp, hp), `R${i + 1} HP: ${r.hp} vs ${hp}`);
    assert.ok(near(r.atk, atk), `R${i + 1} ATK: ${r.atk} vs ${atk}`);
    assert.equal(r.aspdAdd, 0, `R${i + 1} ASPD`);
    assert.equal(r.speed, 1, `R${i + 1} 移速`);
    assert.equal(r.excludeEffect, 'aceffect_enemy_7', `R${i + 1} excludeEffect`);
  }
  assert.ok(near(scales[7].supplyHp, 1.08 * 1.2), `R7 supplyHp ${scales[7].supplyHp}: R7 is aceffect_enemy_11, whose list is the common one, so its ×1.2 stays out of the 补给线 share (器物 units take it)`);
  assert.ok(near(scales[15].supplyHp, 1.08 * 1.2 * 1.08 * 1.25 * 1.25 * 1.2 * 1.08), `R15 supplyHp ${scales[15].supplyHp}`);
  assert.ok(Math.abs(scales[15].hp - 11.19) < 0.005, `R15 HP ${scales[15].hp}: ×11.19 as published`);
  assert.ok(Math.abs(scales[15].atk - 2.14) < 0.005, `R15 ATK ${scales[15].atk}: ×2.14 as published`);
  // the published 2.8.01 / 2.7.91 HP ratios
  const old = V.config.modes.mode_multi_abyss.enemyScale;
  for (const [r, ratio] of [[3, 1.08], [4, 1.08], [8, 0.9], [12, 0.8], [15, 0.7]]) {
    assert.ok(Math.abs(scales[r].hp / old[r].hp - ratio) < 0.005, `R${r} HP ratio ${scales[r].hp / old[r].hp}`);
  }
  // 绝境 / 险境 / 标准 keep 第三期上半's lists [ASSUMED]: no 2.8.01 measurement of them
  for (const mode of ['mode_multi_hard', 'mode_multi_normal', 'mode_multi_funny']) {
    assert.deepEqual(V11.config.modes[mode].enemyScale, V.config.modes[mode].enemyScale, mode);
  }
});

test('规程 3.1.2 co-op 终极 follows the 2026-12-23 adjustment: the measured HP, ATK, attack speed and move speed of all 15 rounds (§37.551)', () => {
  // 黑蓑影卫攻略组, BV1fDSnzaEtB 0:10 (2026-12-24), the 平衡性2 columns as printed
  const hp = [1.2, 1.44, 1.51, 1.81, 2.27, 2.72, 3.27, 3.76, 4.51, 5.86, 7.03, 8.79, 9.67, 11.12, 13.34];
  const atk = [1.1, 1.21, 1.21, 1.33, 1.33, 1.46, 1.54, 1.61, 1.61, 1.69, 1.86, 1.86, 1.96, 2.15, 2.15];
  const scales = V12.config.modes.mode_multi_abyss.enemyScale;
  assert.equal(Object.keys(scales).length, 15);
  for (let i = 0; i < 15; i++) {
    const r = scales[i + 1], round = i + 1;
    assert.ok(Math.abs(r.hp - hp[i]) < 0.0051, `R${round} HP: ${r.hp} vs ${hp[i]}`);
    assert.ok(Math.abs(r.atk - atk[i]) < 0.0051, `R${round} ATK: ${r.atk} vs ${atk[i]}`);
    assert.equal(r.aspdAdd, round < 3 ? 5 : round < 11 ? 10 : 15, `R${round} ASPD`);
    assert.ok(near(r.speed, round < 3 ? 1 : 1.15), `R${round} 移速 ${r.speed}`);
    // every effect of the update spares the 器物 units the HP part, so they keep their own number of hits [ASSUMED: all 15 rounds]
    assert.ok(near(r.supplyHp, r.hp), `R${round} 补给线 share ${r.supplyHp}`);
    assert.equal(r.excludeEffect, 'aceffect_enemy_47', `R${round} excludeEffect`);
  }
  // the update's table carries the twelve effects; one a round, 45 and 46 are left over (绝境's, which has no measurement)
  for (let n = 40; n <= 51; n++) assert.ok(V12.effects[`aceffect_enemy_${n}`], `aceffect_enemy_${n}`);
  assert.equal(V11.effects.aceffect_enemy_40, undefined, '3.1.1 has none of them');
  // it lies between 3.1.0's curve and 3.1.1's, as the video sums it up
  const first = V.config.modes.mode_multi_abyss.enemyScale[15], before = V11.config.modes.mode_multi_abyss.enemyScale[15];
  for (const k of ['hp', 'aspdAdd', 'speed']) assert.ok(scales[15][k] > before[k] && scales[15][k] < first[k], `R15 ${k}: ${before[k]} < ${scales[15][k]} < ${first[k]}`);
  // it reaches the match: a normal spawn takes all four, a 器物 unit's hits none of the HP, a leader no HP either
  const gd = new GameData(V12, 'mode_multi_abyss'), s = gd.enemyScale(12);
  assert.ok(near(s.hpMul, 8.788591) && near(s.atkMul, 1.864367) && near(s.speedMul, 1.15) && s.aspdAdd === 15 && near(s.supplyHpMul, s.hpMul), JSON.stringify(s));
  // every other mode keeps 3.1.1's scale: the notice names 绝境 without numbers [ASSUMED], solo and 险境 / 标准 not at all
  for (const [mode, m] of Object.entries(V12.config.modes)) if (mode !== 'mode_multi_abyss') assert.deepEqual(m.enemyScale, V11.config.modes[mode].enemyScale, mode);
});

test('第三期下半 solo 规程等级15–20 follow measured live solo server lists; 规程等级1–14 and 3.1.0 keep the stack table (#1015)', () => {
  // GitHub #1015 (2026-12-12): global_effects of 20 CN solo 规程等级20 matches on 2.8.01, one list whatever the map:
  // 7, 7, —, 7, 2_3, 7, 11, —, 16, 38, 7, 2_3, 27, 27, 2
  const scales = V11.config.modes.mode_single_20.enemyScale;
  const posted = { // the issue's table, two decimals
    hp: [1.20, 1.44, 1.44, 1.73, 2.07, 2.49, 2.99, 2.99, 3.73, 4.67, 5.60, 6.72, 7.73, 8.89, 9.60],
    atk: [1.10, 1.21, 1.21, 1.33, 1.33, 1.46, 1.46, 1.46, 1.46, 1.61, 1.77, 1.77, 1.95, 2.14, 2.14],
  };
  const supply = [null, null, null, null, 1.2, 1.2, 1.2, 1.2, 1.5, 1.875, 1.875, 2.25, 2.25, 2.25, 2.43];
  const abyss = V11.config.modes.mode_multi_abyss.enemyScale;
  assert.equal(Object.keys(scales).length, 15);
  for (let i = 0; i < 15; i++) {
    const r = scales[i + 1];
    assert.ok(Math.abs(r.hp - posted.hp[i]) < 0.006, `R${i + 1} HP ${r.hp}`);
    assert.ok(Math.abs(r.atk - posted.atk[i]) < 0.006, `R${i + 1} ATK ${r.atk}`);
    assert.ok(near(r.atk, abyss[i + 1].atk), `R${i + 1} ATK equals co-op 终极`);
    assert.equal(r.speed, 1, `R${i + 1} 移速`);
    assert.equal(r.aspdAdd, 0, `R${i + 1} ASPD`);
    assert.equal(r.excludeEffect, 'aceffect_enemy_7');
    if (supply[i] == null) assert.equal(r.supplyHp, undefined, `R${i + 1} supply`);
    else assert.ok(near(r.supplyHp, supply[i]), `R${i + 1} supply ${r.supplyHp}`);
  }
  assert.ok(scales[14].hp < abyss[14].hp - 1, 'HP is not co-op 终极 (R14 ×8.89 against ×10.36)');
  // Solo 规程等级15–19 measured R1–R15 server global_effects (no move speed, no ASPD)
  const measured = {
    mode_single_15: {
      excludeEffect: 'aceffect_enemy_31',
      hp: [0.8, 0.96, 0.96, 1.152, 1.24416, 1.343693, 1.451188, 1.741426, 2.089711, 2.256888, 2.708266, 3.249919, 3.899902, 3.899902, 4.211895],
      atk: [0.95, 1.045, 1.045, 1.1495, 1.1495, 1.1495, 1.206975, 1.206975, 1.267324, 1.267324, 1.394056, 1.533462, 1.686808, 1.855489, 1.855489],
      supplyHp: [null, null, null, null, 1.08, 1.1664, 1.259712, 1.259712, 1.259712, 1.360489, 1.360489, 1.360489, 1.360489, 1.360489, 1.469328],
    },
    mode_single_16: {
      excludeEffect: 'aceffect_enemy_23',
      hp: [0.8, 0.96, 0.96, 1.152, 1.24416, 1.343693, 1.451188, 1.741426, 2.089711, 2.256888, 2.708266, 3.249919, 3.737406, 3.737406, 4.036399],
      atk: [1.1, 1.21, 1.21, 1.331, 1.331, 1.4641, 1.4641, 1.4641, 1.4641, 1.61051, 1.771561, 1.771561, 1.948717, 2.143589, 2.143589],
      supplyHp: [null, null, null, null, 1.08, 1.1664, 1.259712, 1.259712, 1.259712, 1.360489, 1.360489, 1.360489, 1.360489, 1.360489, 1.469328],
    },
    mode_single_17: {
      excludeEffect: 'aceffect_enemy_33',
      hp: [0.85, 1.02, 1.02, 1.224, 1.3464, 1.454112, 1.744934, 2.006675, 2.408009, 2.64881, 3.178573, 3.814287, 4.38643, 4.605752, 4.974212],
      atk: [1.1, 1.21, 1.21, 1.331, 1.331, 1.4641, 1.4641, 1.4641, 1.4641, 1.61051, 1.771561, 1.771561, 1.948717, 2.143589, 2.143589],
      supplyHp: [null, null, null, null, 1.1, 1.188, 1.4256, 1.4256, 1.4256, 1.56816, 1.56816, 1.56816, 1.56816, 1.56816, 1.693613],
    },
    mode_single_18: {
      excludeEffect: 'aceffect_enemy_36',
      hp: [0.9, 1.08, 1.08, 1.296, 1.5552, 1.679616, 2.015539, 2.217093, 2.771366, 3.048503, 3.658204, 4.389844, 4.828829, 5.07027, 5.475892],
      atk: [1.1, 1.21, 1.21, 1.331, 1.331, 1.4641, 1.4641, 1.4641, 1.4641, 1.61051, 1.771561, 1.771561, 1.948717, 2.143589, 2.143589],
      supplyHp: [null, null, null, null, 1.2, 1.296, 1.296, 1.296, 1.62, 1.62, 1.62, 1.62, 1.62, 1.62, 1.7496],
    },
    mode_single_19: {
      excludeEffect: 'aceffect_enemy_7',
      hp: [1.2, 1.44, 1.44, 1.728, 1.9008, 2.052864, 2.217093, 2.549657, 3.187071, 3.824486, 4.589383, 5.507259, 6.057985, 6.663784, 7.196886],
      atk: [1.1, 1.21, 1.21, 1.331, 1.331, 1.4641, 1.4641, 1.4641, 1.4641, 1.61051, 1.771561, 1.771561, 1.948717, 2.143589, 2.143589],
      supplyHp: [null, null, null, null, 1.1, 1.188, 1.28304, 1.28304, 1.6038, 1.6038, 1.6038, 1.92456, 1.92456, 1.92456, 2.078525],
    },
  };
  for (const [id, exp] of Object.entries(measured)) {
    const modeScales = V11.config.modes[id].enemyScale;
    assert.equal(Object.keys(modeScales).length, 15, id);
    for (let i = 0; i < 15; i++) {
      const r = modeScales[i + 1];
      assert.ok(near(r.hp, exp.hp[i]), `${id} R${i + 1} HP: ${r.hp}`);
      assert.ok(near(r.atk, exp.atk[i]), `${id} R${i + 1} ATK: ${r.atk}`);
      assert.equal(r.speed, 1, `${id} R${i + 1} speed`);
      assert.equal(r.aspdAdd, 0, `${id} R${i + 1} aspdAdd`);
      assert.equal(r.excludeEffect, exp.excludeEffect, `${id} R${i + 1} excludeEffect`);
      if (exp.supplyHp[i] == null) assert.equal(r.supplyHp, undefined, `${id} R${i + 1} supplyHp`);
      else assert.ok(near(r.supplyHp, exp.supplyHp[i]), `${id} R${i + 1} supplyHp: ${r.supplyHp}`);
    }
    assert.deepEqual(V12.config.modes[id].enemyScale, modeScales, `${id} inherited by 3.1.2`);
  }
  // the stack table stays where no list was measured (1–14), and 规程 3.1.0 keeps its own
  assert.deepEqual(V11.config.modes.mode_single_14.enemyScale, V.config.modes.mode_single_14.enemyScale, 'mode_single_14');
  for (const id of ['mode_single_15', 'mode_single_19', 'mode_single_20']) {
    assert.ok(near(V.config.modes[id].enemyScale[14].hp, 3.583181), `3.1.0 ${id}`);
  }
  // the scale reaches the match: a normal R10 spawn and the leader round's escorts / ATK
  const gd = new GameData(V11, 'mode_single_20');
  assert.ok(near(gd.enemyScale(10).hpMul, 4.6656));
  assert.ok(near(gd.enemyScale(14).atkMul, 2.143589));
  assert.equal(gd.enemyScale(14).speedMul, 1);
});

test('规程 co-op 终极 round stats match the observed R1–R15 global effects', () => {
  const scales = V.config.modes.mode_multi_abyss.enemyScale;
  const hp = [1.2, 1.44, 1.44, 1.728, 2.2464, 2.69568, 3.234816, 3.881779, 4.852224, 6.307891, 7.569469,
    9.840310, 10.233923, 12.280707, 15.964919];
  const atkStacks = [1, 2, 2, 3, 3, 4, 5, 6, 6, 6, 7, 7, 7, 8, 8];
  const aspd = [10, 15, 15, 15, 15, 15, 15, 15, 15, 15, 25, 25, 30, 30, 30];
  for (const [i, expectedHp] of hp.entries()) {
    const r = scales[i + 1];
    assert.ok(near(r.hp, expectedHp), `R${i + 1} HP: ${r.hp}`);
    assert.ok(near(r.atk, 1.1 ** atkStacks[i]), `R${i + 1} ATK: ${r.atk}`);
    assert.equal(r.aspdAdd, aspd[i], `R${i + 1} ASPD`);
    assert.equal(r.speed, i < 2 ? 1 : 1.3, `R${i + 1} 移速`);
  }
  assert.ok(near(scales[15].supplyHp, 1.3 ** 4 * 1.25 * 1.04));
  const covenant = getData().config.modes.mode_multi_abyss.enemyScale[7];
  assert.ok(near(covenant.hp, 1.2 ** 7));
  assert.equal(covenant.aspdAdd, undefined);
});

test('规程 终极 applies the round ASPD to wave enemies and leaders and respects spawn exclusions', () => {
  const gd = new GameData(V, 'mode_multi_abyss');
  const rng = createRng(21);
  const setup = setupMatchWaves(gd, rng);
  const wave = buildNormalWave(gd, rng, setup, 13);
  const spec = wave.spawns[0];
  const h = fight({ defs: { enemies: V.enemies, chess: CHESS, effects: V.effects } });
  const unit = h.spawn(spec.enemyKey, { pos: [9, 8], mods: spec.mods });
  assert.equal(unit.s.aspd, unit.def.aspd + 30);
  assert.ok(near(unit.s.intervalExact, (unit.s.bat * 100) / (unit.def.aspd + 30)));

  const chest = h.spawn('enemy_9038_achest', { pos: [9, 8], mods: spec.mods });
  assert.equal(chest.s.maxHp, chest.def.maxHp);
  assert.equal(chest.s.aspd, chest.def.aspd);
  const token = h.spawn('enemy_1196_msfyin', { pos: [9, 8], mods: spec.mods });
  assert.equal(token.s.maxHp, Math.round(token.def.maxHp * 1.2 ** 7));
  assert.equal(token.s.aspd, token.def.aspd + 30);

  const bossWave = buildBossWave(gd, rng, setup, 15, { bossId: 'boss_8', solo: false });
  const leader = bossWave.spawns.find((s) => s.tag === 'boss');
  assert.ok(leader);
  assert.equal(leader.mods.aspdAdd, 30);
  assert.equal(leader.mods.hpMul, undefined, 'shared leader HP is set by the match');
});

test('规程 终极: a leader whose data attack speed is 0 (铳 / 管 / 弦) keeps the round ASPD on top of its floor (§37.353)', () => {
  // aspdFloor used to subtract the whole base, so the round's +30 (already in e.base.aspd) cancelled out
  const keys = ['enemy_9017_achunt', 'enemy_9021_acduml', 'enemy_9022_acdumm'].filter((k) => V.enemies[k]);
  assert.ok(keys.length >= 2, 'the skill-driven leaders exist in 规程');
  for (const key of keys) {
    assert.equal(V.enemies[key].stats.aspd, 0, `${key}: data attack speed 0`);
    const plain = fight();
    const p = plain.spawn(key, { pos: [9, 8], route: waitAt(9, 8) });
    const boosted = fight();
    const b = boosted.spawn(key, { pos: [9, 8], route: waitAt(9, 8), mods: { aspdAdd: 30 } });
    assert.equal(p.s.aspd, 20, `${key}: the floor without a round bonus`);
    assert.equal(b.s.aspd, p.s.aspd + 30, `${key}: +30 stays on top of the floor`);
    assert.ok(near(b.s.interval, (b.s.bat * 100) / b.s.aspd), key);
  }
});

// Preview lists (路标档案馆 seq1), folded with the 11-05 client blackboards. The CN co-op measurements of 2026-11-29
// (§37.376: 标准 R1–R14, 险境 / 绝境 R1–R15) give the same HP and ATK in every round, and no ASPD or move speed.
// null supply = no HP-only effect yet.
const PREVIEW_SCALES = {
  // 绝境: 7, 7, —, 7, 2_2, 7, 7, —, 2_2, 2_2, 7, 2_3, 21, 21, 2
  mode_multi_hard: {
    atk: [1.1, 1.21, 1.21, 1.331, 1.331, 1.4641, 1.61051, 1.61051, 1.61051, 1.61051, 1.771561, 1.771561, 1.948717, 2.143589, 2.143589],
    hp: [1.2, 1.44, 1.44, 1.728, 2.2464, 2.69568, 3.234816, 3.234816, 4.205261, 5.466839, 6.560207, 7.872248, 8.659473, 9.52542, 10.287454],
    supply: [null, null, null, null, 1.3, 1.3, 1.3, 1.3, 1.69, 2.197, 2.197, 2.6364, 2.6364, 2.6364, 2.847312],
    exclude: 'aceffect_enemy_7',
  },
  // 险境: 4, 7, —, 7, 2, 2, 12, 14, 13, 2, 13, 13, 20, —, 2
  mode_multi_normal: {
    atk: [0.8, 0.88, 0.88, 0.968, 0.968, 0.968, 0.968, 0.97768, 1.104778, 1.104778, 1.2484, 1.410692, 1.438905, 1.438905, 1.438905],
    hp: [0.8, 0.96, 0.96, 1.152, 1.24416, 1.343693, 1.451188, 1.741426, 2.089711, 2.256888, 2.708266, 3.249919, 3.899902, 3.899902, 4.211895],
    supply: [null, null, null, null, 1.08, 1.1664, 1.259712, 1.259712, 1.259712, 1.360489, 1.360489, 1.360489, 1.360489, 1.360489, 1.469328],
    exclude: 'aceffect_enemy_4',
  },
  // 标准, 14 rounds: 4, 2, —, —, —, 2, —, —, —, —, —, 3, —, —
  mode_multi_funny: {
    atk: [0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.888, 0.888, 0.888],
    hp: [0.8, 0.864, 0.864, 0.864, 0.864, 0.93312, 0.93312, 0.93312, 0.93312, 0.93312, 0.93312, 1.119744, 1.119744, 1.119744],
    supply: [null, 1.08, 1.08, 1.08, 1.08, 1.1664, 1.1664, 1.1664, 1.1664, 1.1664, 1.1664, 1.1664, 1.1664, 1.1664],
    exclude: 'aceffect_enemy_4',
  },
};

test('规程 co-op 标准 / 险境 / 绝境 round stats match the preview lists and the CN measurements; solo stays on the stack table', () => {
  for (const [mode, exp] of Object.entries(PREVIEW_SCALES)) {
    const scales = V.config.modes[mode].enemyScale;
    assert.equal(Object.keys(scales).length, exp.hp.length, mode);
    for (let i = 0; i < exp.hp.length; i++) {
      const r = scales[i + 1];
      assert.ok(near(r.atk, exp.atk[i]), `${mode} R${i + 1} ATK ${r.atk}`);
      assert.ok(near(r.hp, exp.hp[i]), `${mode} R${i + 1} HP ${r.hp}`);
      assert.equal(r.speed, 1, `${mode} R${i + 1} 移速`);
      assert.equal(r.aspdAdd, 0, `${mode} R${i + 1} ASPD`);
      assert.equal(r.excludeEffect, exp.exclude, mode);
      if (exp.supply[i] == null) assert.equal(r.supplyHp, undefined, `${mode} R${i + 1} supply`);
      else assert.ok(near(r.supplyHp, exp.supply[i]), `${mode} R${i + 1} supply ${r.supplyHp}`);
    }
  }
  const solo1 = V.config.modes.mode_single_1.enemyScale;
  assert.equal(solo1[1].atk, 0.7);
  assert.equal(solo1[1].hp, 0.75);
  assert.equal(solo1[14].atk, 0.7);
  assert.equal(solo1[1].aspdAdd, undefined);
  const solo20 = V.config.modes.mode_single_20.enemyScale;
  assert.ok(near(solo20[1].atk, 1.11));
  assert.equal(solo20[3].speed, 1.3);
  assert.ok(near(solo20[14].atk, 2.07616));
  assert.ok(near(solo20[14].hp, 3.583181));
  assert.equal(solo20[14].aspdAdd, undefined);
  assert.equal(V.config.modes.mode_multi_abyss.enemyScale[14].aspdAdd, 30);
});

test('规程 绝境: the preview scale reaches waves, 器物 and the chest follow the exclude lists, and the leader pool does not', () => {
  const gd = new GameData(V, 'mode_multi_hard');
  const rng = createRng(21);
  const setup = setupMatchWaves(gd, rng);
  // R14 is the boss round (no normal template). Its scale is what escorts and the leader's ATK use.
  const scale = gd.enemyScale(14);
  assert.ok(near(scale.hpMul, 9.52542));
  assert.ok(near(scale.atkMul, 2.143589));
  assert.equal(scale.speedMul, 1);
  assert.equal(scale.aspdAdd, undefined, 'aspdAdd 0 is not a spawn bonus');
  assert.ok(near(scale.supplyHpMul, 2.6364));
  const wave = buildNormalWave(gd, rng, setup, 13);
  const spec = wave.spawns[0];
  assert.ok(spec, 'R13 has a spawn');
  const r13 = gd.enemyScale(13);
  assert.equal(spec.mods.hpMul, r13.hpMul);
  assert.equal(spec.mods.atkMul, r13.atkMul);
  assert.equal(spec.mods.supplyHpMul, r13.supplyHpMul);
  assert.equal(spec.mods.aspdAdd, undefined);

  const h = fight({ defs: { enemies: V.enemies, chess: CHESS, effects: V.effects } });
  const unit = h.spawn(MECH, { pos: [9, 8], mods: scale });
  assert.equal(unit.s.aspd, unit.def.aspd);
  assert.ok(near(unit.base.maxHp, unit.def.maxHp * scale.hpMul));
  assert.ok(near(unit.base.atk, unit.def.atk * scale.atkMul));
  assert.ok(near(unit.s.moveSpeed, unit.def.moveSpeed * scale.speedMul));

  const chest = h.spawn('enemy_9038_achest', { pos: [9, 6], mods: scale });
  assert.equal(chest.base.maxHp, chest.def.maxHp, '模拟宝藏 is on the short exclude list');
  assert.equal(chest.s.aspd, chest.def.aspd);

  const mirrorKey = 'enemy_1200_msfjin';
  assert.ok(V.enemies[mirrorKey]);
  const mirror = h.spawn(mirrorKey, { pos: [9, 4], mods: scale });
  const rawHits = V.enemies[mirrorKey].stats.maxHp;
  assert.equal(mirror.base.maxHp, Math.max(1, Math.round(rawHits * scale.hpMul / scale.supplyHpMul)));

  const late = gd.enemyScale(15);
  const tokenMods = { hpMul: late.hpMul, atkMul: late.atkMul, speedMul: late.speedMul, supplyHpMul: late.supplyHpMul, roundEnemyExcludeEffect: 'aceffect_enemy_7' };
  for (const key of ['enemy_9016_acstmr', 'enemy_9023_acdums']) {
    const token = h.spawn(key, { pos: [2, 6], route: waitAt(2, 6, 'FLY'), mods: tokenMods });
    const raw = V.enemies[key].stats.maxHp;
    assert.equal(token.base.maxHp, Math.max(1, Math.round(raw * late.hpMul / late.supplyHpMul)), `${key}: 补给线VI share included`);
  }

  const bossId = Object.keys(V.config.modes.mode_multi_hard.bossWeights)[0];
  const bossWave = buildBossWave(gd, rng, setup, 14, { bossId, solo: false });
  const leader = bossWave.spawns.find((s) => s.tag === 'boss');
  assert.ok(leader);
  assert.equal(leader.mods.hpMul, undefined);
  assert.ok(near(leader.mods.atkMul, scale.atkMul));
  assert.equal(leader.mods.aspdAdd, undefined);
  const boss = V.bosses[bossId];
  const base = boss.bloodByMode?.mode_multi_hard ?? boss.bloodPoint.HARD;
  assert.equal(gd.bossPoolHp(bossId, 4), Math.max(1, Math.round(base * gd.bossPoolShare(4))));
  assert.notEqual(gd.bossPoolHp(bossId, 4), Math.max(1, Math.round(base * gd.bossPoolShare(4) * scale.hpMul)));

  for (const key of ['enemy_9017_achunt', 'enemy_9021_acduml', 'enemy_9022_acdumm']) {
    if (!V.enemies[key]) continue;
    const gun = h.spawn(key, { pos: [9, 2], route: waitAt(9, 2), mods: scale });
    assert.equal(gun.s.aspd, 20, `${key}: 绝境 adds no attack speed, so the floor stays 20`);
  }

  const leaked = buildUniteWave(gd, [{ enemyKey: MECH, mods: scale, sourcePlayerId: 'p1' }], 1, 120);
  assert.equal(leaked.spawns[0].mods.hpMul, scale.hpMul, '联防 keeps the round mods the leaker already had');
  assert.equal(h.b.errors.length, 0);
});

// --- round 84: the companions whose abilities come from their PRTS pages (regulation.js kitGunsho … kitDsdivi) ---------

const T_WALL1 = chessRec({ id: 't_wall1', profession: 'TANK', stats: { atk: 0, maxHp: 1e7, def: 0, res: 0, blockCnt: 1 }, rangeGrid: [[0, 0]], skill: null });
/** A target that never hits the enemy (its range is its own tile): no zero-damage hits that would count as 受到伤害. */
const T_POST = chessRec({ id: 't_post', profession: 'SNIPER', projectile: 'none', stats: { atk: 0, maxHp: 1e7, def: 0, res: 0, blockCnt: 0 }, rangeGrid: [[0, 0]], skill: null });
const walkLeft = (y, x) => ({ motion: 'WALK', start: [y, x], end: [9, 2], checkpoints: [] });
const byUid = (h, uid) => h.allies().find((u) => u.uid === uid);
const bySource = (h, e) => h.hooksOf('damaged').filter((c) => c.source === e);

test('寻路者狙击手 spends its single round on the first attack', () => {
  const h = fight({ units: [{ chessId: 't_wall', row: 9, col: 5 }] });
  h.step();
  const u = h.unit('t_wall'), e = put(h, 'enemy_1213_mtrsnp', [9, 6]);
  const hits = [];
  h.b.on('damaged', c => { if (c.source === e && c.target === u) hits.push(c.amount); });
  h.run(5);
  assert.deepEqual(hits, [600, 300]);
});

test('速射轻弩手 / 劲弩手 直击: three 100 % ATK physical bolts at the first ally in its row or column, after initCooldown 2 s and then every cooldown + clip (PRTS)', () => {
  for (const key of ['enemy_1403_gunsho', 'enemy_1403_gunsho_2']) {
    const rec = V.enemies[key];
    const sk = rec.skills.find((s) => s.prefabKey === 'CrossAttack');
    assert.deepEqual([sk.initCooldown, sk.cooldown], [2, 5], key);
    const h = fight({
      units: [
        { chessId: 't_gun', row: 9, col: 5, uid: 1 },   // the nearest in its row: the direction, and the first a bolt meets
        { chessId: 't_gun', row: 9, col: 3, uid: 2 },   // behind it on the same line
        { chessId: 't_gun', row: 10, col: 6, uid: 3 },  // on neither line
      ],
      hooks: ['damaged'], captureNoisy: true,
    });
    h.step(1);
    const first = byUid(h, 1), behind = byUid(h, 2), off = byUid(h, 3);
    const e = put(h, key, [9, 8]);
    h.run(1.9);
    assert.equal(bySource(h, e).length, 0, `${key}: nothing inside the initial cooldown`);
    h.run(1.5);
    const hits = bySource(h, e);
    assert.equal(hits.length, 3, key);
    for (const c of hits) {
      assert.equal(c.target, first, key);
      assert.equal(c.type, 'phys', key);
      assert.ok(near(c.amount, rec.stats.atk), `${key}: ${c.amount}`);
    }
    assert.equal(behind.stats.taken, 0, `${key}: the first ally takes every bolt`);
    assert.equal(off.stats.taken, 0, key);
    // an attack-class skill: its clip (Skill 1.567 s) on the cast event, its cooldown counted from the clip's end
    assert.deepEqual(h.eventsOf('cast').filter((ev) => ev[1] === e.id).map((ev) => ev[4]), [1.567], key);
    h.run(5);
    assert.equal(bySource(h, e).length, 3, `${key}: not again before cooldown + clip`);
    h.run(1.2);
    assert.equal(bySource(h, e).length, 6, `${key}: the second volley`);
    assert.equal(h.b.errors.length, 0, key);
  }
});

test('无畏掷弹兵: once, the first damage while not silenced and not blocked throws four 200 % ATK bombs (1.1 blast), then speed +0.7 and weight −2 (PRTS)', () => {
  const KEY = 'enemy_1405_boomer_2';
  const rec = V.enemies[KEY];
  const bomb = rec.skills.find((s) => s.prefabKey === 'Bomb');
  assert.deepEqual([bomb.bb.atk_scale, bomb.bb.projectile_range], [2, 1.1]);
  assert.deepEqual([rec.talents.bb['Light.move_speed'], rec.talents.bb['Light.mass_level']], [0.7, -2]);
  const h = fight({
    defs: { enemies: V.enemies, chess: { ...CHESS, t_post: T_POST } },
    units: [
      { chessId: 't_post', row: 9, col: 5, uid: 1 },   // the first on the left: its bomb bursts here
      { chessId: 't_post', row: 9, col: 4, uid: 2 },   // 1.0 from that burst: inside 1.1
      { chessId: 't_post', row: 9, col: 3, uid: 3 },   // 2.0 from it: outside
      { chessId: 't_post', row: 11, col: 8, uid: 4 },  // the first upwards (row + 1)
      { chessId: 't_post', row: 10, col: 9, uid: 5 },  // diagonal: no bomb flies there
    ],
    hooks: ['damaged'], captureNoisy: true,
  });
  h.step(1);
  const e = put(h, KEY, [9, 8]);
  h.step(1);
  const speed0 = e.s.moveSpeed, mass0 = e.weight;
  h.b.applyStatus(e, 'silence', { duration: 0.3 });
  h.b.dealDamage(null, e, { amount: 10, type: 'true' });
  h.run(1);
  assert.equal(e.findBuff('reg:boomerBomb'), null, 'silenced: no 掷弹模式');
  assert.equal(bySource(h, e).length, 0);
  h.b.dealDamage(null, e, { amount: 10, type: 'true' });
  assert.equal(e.s.flags.unblockable, true, '掷弹模式: cannot be blocked');
  assert.equal(e.s.flags.disarm, true, '掷弹模式: cannot attack');
  h.run(1);
  const atk = rec.stats.atk * 2;
  for (const uid of [1, 2, 4]) assert.ok(near(byUid(h, uid).stats.taken, atk), `uid ${uid}: ${byUid(h, uid).stats.taken}`);
  for (const uid of [3, 5]) assert.equal(byUid(h, uid).stats.taken, 0, `uid ${uid}`);
  h.run(0.6);
  assert.ok(near(e.s.moveSpeed, speed0 + 0.7), `${speed0} → ${e.s.moveSpeed}`);
  assert.equal(e.weight, mass0 - 2);
  assert.ok(!e.s.flags.unblockable, 'blockable again');
  const n = bySource(h, e).length;
  h.b.dealDamage(null, e, { amount: 10, type: 'true' });
  h.run(1.5);
  assert.equal(bySource(h, e).length, n, 'only once');

  const blocked = fight({ units: [{ chessId: 't_wall', row: 9, col: 6 }] });
  blocked.step(1);
  const b2 = put(blocked, KEY, [9, 6]);
  blocked.step(1);
  assert.ok(b2.blockedBy);
  blocked.b.dealDamage(null, b2, { amount: 10, type: 'true' });
  assert.equal(b2.findBuff('reg:boomerBomb'), null, 'blocked: no 掷弹模式');
  assert.equal(h.b.errors.length + blocked.b.errors.length, 0);
});

test('萨卡兹子裔补给车: each 重生造物 gets ATK +10 % per cart of a kind (5 at most) and that many 10 % 凋亡 riders on its attacks; 改装 counts apart; silence stops a cart (PRTS)', () => {
  const CART = 'enemy_1224_dsuply', CART_2 = 'enemy_1224_dsuply_2', TOUCH = 'enemy_1220_dzoms';
  const bb = V.enemies[CART].talents.bb;
  assert.deepEqual([bb['aura.enemy_dsuply_t[attr_buff].atk'], bb['aura.enemy_dsuply_t[attr_buff].max_valid_stack_cnt'], bb['aura.ep_damage_ratio']], [0.1, 5, 0.1]);
  const h = fight({ units: [{ chessId: 't_wall', row: 9, col: 5 }], hooks: ['damaged'], captureNoisy: true });
  h.step(1);
  const z = put(h, TOUCH, [9, 5]);
  h.step(2);
  const a0 = z.s.atk;
  assert.equal(a0, V.enemies[TOUCH].stats.atk);
  const carts = [put(h, CART, [12, 8]), put(h, CART, [12, 9])];
  put(h, CART_2, [12, 10]);
  h.step(2);
  assert.ok(near(z.s.atk, a0 * 1.3), `2 + 1 carts: ${z.s.atk}`);
  const from = bySource(h, z).length;
  assert.equal(h.runUntil(() => bySource(h, z).length >= from + 3, 6), true);
  const hit = bySource(h, z).slice(from);
  const phys = hit.find((c) => c.type === 'phys');
  assert.ok(near(phys.amount, z.s.atk), 'the boosted ATK hits (wall DEF 0)');
  const riders = hit.filter((c) => c.type === 'element' && c.dmg.element === 'apoptosis').map((c) => c.amount).sort((p, q) => p - q);
  assert.equal(riders.length, 2, 'one 凋亡 instance per cart kind');
  assert.ok(near(riders[0], z.s.atk * 0.1) && near(riders[1], z.s.atk * 0.2), riders.join(', '));
  h.b.applyStatus(carts[0], 'silence', { duration: 30 });
  h.run(0.3);
  assert.ok(near(z.s.atk, a0 * 1.2), `a silenced cart counts for nothing: ${z.s.atk}`);
  for (let i = 0; i < 6; i++) put(h, CART, [12, 3 + i * 0.5]);
  h.step(2);
  assert.ok(near(z.s.atk, a0 * (1 + 0.5 + 0.1)), `at most 5 stacks of a kind: ${z.s.atk}`);
  assert.equal(carts[0].profile.canTarget({ isFlying: true }), false, '不会攻击飞行单位');
  assert.equal(h.b.errors.length, 0);
});

test('寻路者信使: the opening shot spends no target SP', () => {
  const t = chessRec({ id: 'receiver', stats: { maxHp: 10000, def: 0, res: 0, atk: 0 },
    skill: { spCost: 50, initSp: 10, spType: 'attack', duration: 10 }, rangeGrid: [[0, 0]] });
  const h = fight({ defs: { enemies: V11.enemies, chess: { receiver: t } },
    units: [{ chessId: 'receiver', row: 9, col: 5 }] });
  h.step();
  const u = h.unit('receiver');
  put(h, 'enemy_1219_mtrbty', [9, 7]);
  assert.ok(h.runUntil(() => u.s.flags.disarm, 3));
  assert.equal(u.skill.sp, 10);
  assert.equal(u.s.flags.silence, true);
  h.run(14.8);
  assert.ok(u.s.flags.disarm && u.s.flags.silence);
  h.run(0.4);
  assert.ok(!u.s.flags.disarm && !u.s.flags.silence);
});

test('寻路者信使: a dodged opening shot is spent, and leaves neither disarm nor silence', () => {
  const t = chessRec({ id: 'receiver', stats: { maxHp: 10000, def: 0, res: 0, atk: 0 }, rangeGrid: [[0, 0]] });
  const h = fight({ defs: { enemies: V11.enemies, chess: { receiver: t } }, units: [{ chessId: 'receiver', row: 9, col: 5 }], hooks: ['damaged'], captureNoisy: true });
  h.step();
  const u = h.unit('receiver');
  h.b.addBuff(u, { key: 't:dodge', mods: { dodgeArts: 1 }, duration: 3 });
  const e = put(h, 'enemy_1219_mtrbty', [9, 7]);
  h.run(2.9);
  assert.equal(e.stats.attacks, 1);
  assert.equal(e.profile.melee, true);
  assert.ok(!u.s.flags.disarm && !u.s.flags.silence);
  assert.equal(u.hp, u.s.maxHp);
  e.x = 5;
  assert.ok(h.runUntil(() => bySource(h, e).length, 10));
  assert.equal(bySource(h, e)[0].amount, e.s.atk, 'the next one is a plain melee attack');
  assert.ok(!u.s.flags.disarm && !u.s.flags.silence);
  assert.equal(h.b.errors.length, 0);
});

test('新生血裔: melee arts at ATK × (1 + 0.2 × the enemies its target blocks), heals 220 % of the damage dealt, leaves a 血珀 (PRTS)', () => {
  const KEY = 'enemy_1360_dfello';
  const rec = V.enemies[KEY];
  assert.deepEqual([rec.talents.bb['DamageUp.scale_ratio'], rec.talents.bb['DamageUp.add_on'], rec.talents.bb['vampire.heal_scale']], [0.2, 1, 2.2]);
  const h = fight({ units: [{ chessId: 't_wall', row: 9, col: 5 }], hooks: ['damaged', 'heal'], captureNoisy: true });
  h.step(1);
  const wall = h.unit('t_wall');
  const e = put(h, KEY, [9, 5]);
  put(h, 'enemy_1000_gopro_2', [9, 5]);
  h.step(2);
  assert.equal(wall.blocking.length, 2);
  e.hp = e.s.maxHp * 0.5;
  assert.equal(h.runUntil(() => bySource(h, e).length >= 1, 5), true);
  const c = bySource(h, e)[0];
  assert.equal(c.type, 'arts');
  assert.ok(near(c.amount, rec.stats.atk * 1.4), `${c.amount}`);
  const healed = h.hooksOf('heal').filter((x) => x.target === e);
  assert.equal(healed.length, 1);
  assert.ok(near(healed[0].amount, c.amount * 2.2), `${healed[0].amount}`);
  const total = h.b.total;
  h.b.kill(e, null);
  h.step(1);
  const seeds = living(h, 'enemy_1367_dseed');
  assert.equal(seeds.length, 1, 'one 血珀 (Summon.cnt)');
  assert.equal(seeds[0].counted, false);
  assert.equal(h.b.total, total);
  assert.equal(h.b.errors.length, 0);
});

test('萨卡兹子裔轰击者 / 毁击者: the shell lands where the target stood and blows up 4 s later on every ally within 1.1 (PRTS)', () => {
  for (const key of ['enemy_1361_dthrow', 'enemy_1361_dthrow_2']) {
    const rec = V.enemies[key];
    assert.deepEqual([rec.talents.bb['Attack.attack@projectile_delay_time'], rec.talents.bb['Attack.attack@projectile_radius']], [4, 1.1], key);
    const h = fight({
      units: [
        { chessId: 't_gun', row: 9, col: 7, uid: 1 },   // the target (nearest)
        { chessId: 't_gun', row: 10, col: 7, uid: 2 },  // 1.0 from it
        { chessId: 't_gun', row: 11, col: 7, uid: 3 },  // 2.0 from it, out of the dthrow's reach too
      ],
      hooks: ['damaged'], captureNoisy: true,
    });
    h.step(1);
    const e = put(h, key, [9, 8.5]);
    assert.equal(h.runUntil(() => h.eventsOf('atk').some((ev) => ev[1] === e.id), 5), true, key);
    const t0 = h.b.time;
    assert.equal(h.eventsOf('atk').find((ev) => ev[1] === e.id)[3], 'bomb', key);
    h.run(3.9);
    assert.equal(bySource(h, e).length, 0, `${key}: nothing before the 4 s fuse`);
    h.runUntil(() => h.b.time >= t0 + 4.5, 2);
    for (const uid of [1, 2]) assert.ok(near(byUid(h, uid).stats.taken, rec.stats.atk), `${key} uid ${uid}: ${byUid(h, uid).stats.taken}`);
    assert.equal(byUid(h, 3).stats.taken, 0, key);
    assert.equal(h.b.errors.length, 0, key);
  }
});

test('萨卡兹骸骨卫士长: an ally that damages it loses 40 ASPD for 5 s, neither stacked nor restarted by more hits; a 无来源 hit names nobody (PRTS)', () => {
  const KEY = 'enemy_1363_spnshd_2';
  assert.deepEqual([V.enemies[KEY].talents.bb['Summon.attack_speed'], V.enemies[KEY].talents.bb['Summon.duration']], [-40, 5]);
  const chess = { ...CHESS, t_post: T_POST, t_hit: chessRec({ id: 't_hit', profession: 'SNIPER', projectile: 'none', stats: { atk: 100, maxHp: 1e7, def: 0, res: 0, blockCnt: 0, bat: 1 }, rangeGrid: BIG, skill: null }) };
  const h = fight({ defs: { enemies: V.enemies, chess }, units: [{ chessId: 't_hit', row: 9, col: 4 }, { chessId: 't_post', row: 10, col: 4 }] });
  h.step(1);
  const u = h.unit('t_hit');
  const aspd0 = u.s.aspd;
  const e = put(h, KEY, [9, 8]);
  assert.equal(h.runUntil(() => !!u.findBuff('reg:spnshdSlow'), 5), true);
  const t0 = h.b.time;
  const first = u.findBuff('reg:spnshdSlow');
  assert.equal(u.s.aspd, aspd0 - 40);
  h.run(4.5);
  assert.ok(e.stats.taken > 0);
  assert.equal(u.findBuff('reg:spnshdSlow'), first, 'the same instance (later hits do not restart it)');
  assert.equal(u.s.aspd, aspd0 - 40, 'not stacked');
  h.runUntil(() => u.findBuff('reg:spnshdSlow') !== first, 1);
  assert.ok(h.b.time - t0 <= 5.05, `the first one ran out after ${h.b.time - t0} s`);
  const post = h.unit('t_post');
  assert.equal(post.findBuff('reg:spnshdSlow'), null, 'an ally that never hit it');
  h.b.dealDamage(null, e, { amount: 10, type: 'true' });
  assert.equal(post.findBuff('reg:spnshdSlow'), null, 'a 无来源 hit names nobody');
  assert.equal(h.b.errors.length, 0);
});

test('狂暴凶豕兽: weight 2; rush layers +33.3 % after the 3 s predelay; the crash on a low-ground ally and the first hit while rushing deal move speed × 800 / × 600; the hit ends the rush (PRTS)', () => {
  const KEY = 'enemy_1309_mhboar_2';
  const bb = V.enemies[KEY].talents.bb;
  assert.deepEqual([bb['Crash.atk_scale'], bb['FirstAttack.atk_scale'], bb['Rush.mhboar_t_predelay.predelay']], [800, 600, 3]);
  const h = fight({
    defs: { enemies: V.enemies, chess: { ...CHESS, t_wall1: T_WALL1 } },
    units: [{ chessId: 't_wall1', row: 9, col: 6 }, { chessId: 't_wall', row: 9, col: 3 }],
  });
  const extra = [];
  h.b.on('damaged', (c) => {
    const tag = c.dmg && c.dmg.tags.find((t) => t === 'boarCrash' || t === 'boarRush');
    if (tag) extra.push({ tag, amount: c.amount, speed: c.source.s.moveSpeed, target: c.target, calc: c.dmg.calculation, way: c.dmg.applyWay });
  });
  h.step(1);
  const low = h.unit('t_wall1'), wall = h.unit('t_wall');
  const e = h.spawn(KEY, { pos: [9, 10], route: walkLeft(9, 10) });
  assert.equal(e.blockWeight, 2);
  const base = e.s.moveSpeed;
  h.run(3.15);
  assert.ok(near(e.s.moveSpeed, base), 'every try inside the predelay fails');
  h.run(0.3);
  assert.ok(near(e.s.moveSpeed, base * (1 + bb['Rush.mhboar_t[trigger].move_speed'])), `the first layer: ${e.s.moveSpeed}`);
  assert.equal(h.runUntil(() => e.blockedBy === wall, 20), true, 'the blockCnt-3 wall blocks it');
  const crash = extra.filter((x) => x.tag === 'boarCrash');
  assert.equal(crash.length, 1, 'the blockCnt-1 ally it passed: once');
  assert.equal(crash[0].target, low);
  assert.ok(near(crash[0].amount, crash[0].speed * 800), `${crash[0].amount} vs ${crash[0].speed}`);
  assert.deepEqual([crash[0].calc, crash[0].way], ['precomputed', 'MELEE']);
  assert.ok(crash[0].speed > base * 2, 'it had accelerated by then');
  assert.equal(h.runUntil(() => extra.some((x) => x.tag === 'boarRush'), 6), true);
  const rush = extra.find((x) => x.tag === 'boarRush');
  assert.equal(rush.target, wall);
  assert.ok(near(rush.amount, rush.speed * 600));
  h.step(1);
  assert.ok(near(e.s.moveSpeed, base), 'the hit ended the rush and its layers');
  h.run(4);
  assert.ok(near(e.s.moveSpeed, base), 'blocked: no new rush');
  assert.equal(extra.filter((x) => x.tag === 'boarRush').length, 1);

  const s = fight();
  const b2 = s.spawn(KEY, { pos: [9, 10], route: { motion: 'WALK', start: [9, 10], end: [9, 2], steps: [{ t: 'move', p: [9, 9.9] }, { t: 'wait', s: 999 }] } });
  s.run(5);
  assert.ok(b2.findBuff('reg:boarRush'), 'layers while rushing in place');
  s.b.applyStatus(b2, 'stun', { duration: 1 });
  s.run(0.15);
  assert.equal(b2.findBuff('reg:boarRush'), null, '晕眩 ends the rush');
  assert.equal(h.b.errors.length + s.b.errors.length, 0);
});

test('神勇的帕拉杜利斯 冲锋: with an ally ahead in its row it marks that tile, charges unblockable and hits the first ground ally for 200 % ATK once, then walks and fights again (PRTS)', () => {
  const KEY = 'enemy_10163_mnctur_2';
  const rec = V.enemies[KEY];
  const rush = rec.skills.find((s) => s.prefabKey === 'rush');
  assert.deepEqual([rush.initCooldown, rush.cooldown, rec.talents.bb['CollideChar.atk_scale_collide']], [5, 10, 2]);
  const h = fight({ units: [{ chessId: 't_wall', row: 9, col: 4 }], hooks: ['damaged'], captureNoisy: true });
  h.step(1);
  const wall = h.unit('t_wall');
  const e = h.spawn(KEY, { pos: [9, 8], route: walkLeft(9, 8) });
  h.run(4.8);
  assert.equal(e.findBuff('reg:mncturMark'), null, 'inside the initial cooldown');
  assert.equal(h.runUntil(() => !!e.findBuff('reg:mncturRun'), 2), true, 'the charge starts after the 1 s mark');
  assert.equal(e.s.flags.unblockable, true);
  assert.equal(e.s.flags.disarm, true);
  const charge = h.eventsOf('fx').find((ev) => ev[1] === 'charge' && ev[4].id === e.id);
  assert.ok(charge && charge[4].tx === 4 && charge[4].ty === 9, 'at the marked tile');
  assert.equal(h.runUntil(() => bySource(h, e).length >= 1, 10), true);
  const hit = bySource(h, e)[0];
  assert.equal(hit.target, wall);
  assert.ok(hit.dmg.tags.includes('mncturRush'));
  assert.ok(near(hit.amount, rec.stats.atk * 2), `${hit.amount}`);
  assert.ok(Math.hypot(e.x - wall.x, e.y - wall.y) <= 0.45 + 1e-6);
  h.step(1);
  assert.equal(e.findBuff('reg:mncturRun'), null, 'back to its initial mode');
  assert.equal(e.blockedBy, wall);
  assert.equal(h.runUntil(() => bySource(h, e).length >= 2, 6), true);
  assert.ok(near(bySource(h, e)[1].amount, rec.stats.atk), 'a normal attack');
  assert.equal(bySource(h, e).filter((c) => c.dmg.tags.includes('mncturRush')).length, 1);
  assert.equal(h.b.errors.length, 0);
});

test('诡核 / 异光体集养者: below half HP after a hit, one split of its own key around its tile centre with its HP ratio, counted outside the wave and unable to split; silence waits; once (PRTS)', () => {
  for (const key of ['enemy_1436_dsdivi', 'enemy_1436_dsdivi_2']) {
    const rec = V.enemies[key];
    assert.equal(rec.talents.bb['0.hp_ratio'], 0.5, key);
    assert.equal(rec.skills[0].bb.offset_bound, 0.3, key);
    const h = fight();
    const e = put(h, key, [9, 8]);
    h.step(1);
    h.b.dealDamage(null, e, { amount: e.s.maxHp * 0.3, type: 'true' });
    assert.equal(h.enemies().length, 1, `${key}: still above half`);
    h.b.dealDamage(null, e, { amount: e.s.maxHp * 0.3, type: 'true' });
    const kids = h.enemies().filter((o) => o !== e);
    assert.equal(kids.length, 1, key);
    const k = kids[0];
    assert.equal(k.defId, key);
    assert.ok(Math.abs(k.x - 8) <= 0.3 + 1e-9 && Math.abs(k.y - 9) <= 0.3 + 1e-9, `${key}: ${k.x}, ${k.y}`);
    assert.ok(near(k.hpRatio, e.hpRatio), `${key}: ${k.hpRatio}`);
    assert.deepEqual([k.counted, k.inTotal], [true, false]);
    h.b.dealDamage(null, k, { amount: 1, type: 'true' });
    h.b.dealDamage(null, e, { amount: 1, type: 'true' });
    assert.equal(h.enemies().length, 2, `${key}: neither splits again`);
    assert.equal(h.b.errors.length, 0, key);
  }
  const s = fight();
  const e = put(s, 'enemy_1436_dsdivi', [9, 8]);
  s.step(1);
  s.b.applyStatus(e, 'silence', { duration: 1 });
  s.b.dealDamage(null, e, { amount: e.s.maxHp * 0.6, type: 'true' });
  assert.equal(s.enemies().length, 1, 'silenced: no split');
  s.run(1.2);
  assert.equal(s.enemies().length, 1, 'no new modifier yet');
  s.b.dealDamage(null, e, { amount: 1, type: 'true' });
  assert.equal(s.enemies().length, 2, 'the next hit after the silence splits it');
  assert.equal(s.b.errors.length, 0);
});

test('炫目刀技厨师: ground enemies within 2.5 (including self) gain +50 ASPD and +25 RES, stackable, not silenceable, flyers and out-of-range skipped', () => {
  const h = fight({ defs: { enemies: V11.enemies, chess: CHESS } });
  const chef = put(h, 'enemy_10229_agactr_2', [9, 8]);
  const nearGround = put(h, 'enemy_1000_gopro_2', [9, 10]); // dist 2.0 <= 2.5
  const farGround = put(h, 'enemy_1000_gopro_2', [9, 5]);   // dist 3.0 > 2.5
  const flyer = put(h, 'enemy_1005_yokai_2', [9, 8], 'FLY');
  h.run(0.3);
  assert.ok(near(chef.s.aspd, V11.enemies.enemy_10229_agactr_2.stats.aspd + 50));
  assert.ok(near(chef.s.res, V11.enemies.enemy_10229_agactr_2.stats.res + 25));
  assert.ok(near(nearGround.s.aspd, V11.enemies.enemy_1000_gopro_2.stats.aspd + 50));
  assert.ok(near(nearGround.s.res, V11.enemies.enemy_1000_gopro_2.stats.res + 25));
  assert.ok(near(farGround.s.aspd, V11.enemies.enemy_1000_gopro_2.stats.aspd));
  assert.ok(near(flyer.s.aspd, V11.enemies.enemy_1005_yokai_2.stats.aspd));
  // format NORMAL: silence does not suppress the aura
  h.b.applyStatus(chef, 'silence', { duration: 2 });
  h.run(0.5);
  assert.ok(near(nearGround.s.aspd, V11.enemies.enemy_1000_gopro_2.stats.aspd + 50));
  // stackable across two chefs
  const chef2 = put(h, 'enemy_10229_agactr_2', [9, 8.5]);
  h.run(0.3);
  assert.ok(near(nearGround.s.aspd, V11.enemies.enemy_1000_gopro_2.stats.aspd + 100));
  assert.ok(near(nearGround.s.res, V11.enemies.enemy_1000_gopro_2.stats.res + 50));
  // killing both clears buffs immediately
  h.b.kill(chef, null);
  h.b.kill(chef2, null);
  assert.ok(near(nearGround.s.aspd, V11.enemies.enemy_1000_gopro_2.stats.aspd));
  assert.ok(near(nearGround.s.res, V11.enemies.enemy_1000_gopro_2.stats.res));
  assert.equal(h.b.errors.length, 0);
});

// PRs #1084 (【责罚】's damage) and #1085 (charging under silence), merged by hand (DESIGN §37.498 / §37.499): the charged
// attack turn casts the skill in the strike's place — PRTS 「自身半径1.0范围内存在我方单位时可触发：对范围内的我方单位造成
// 4s晕眩与攻击力100%的物理伤害」, 「大多数技能自动触发会占用攻击间隔」
const wall2 = () => chessRec({ id: 't_wall2', profession: 'TANK', stats: { atk: 0, maxHp: 1e7, def: 0, res: 0, blockCnt: 3 }, rangeGrid: [[0, 0]], skill: null });
function punishField(key) {
  const h = fight({
    defs: { enemies: V11.enemies, chess: { ...CHESS, t_wall2: wall2() } },
    units: [{ chessId: 't_wall', row: 9, col: 8, uid: 1 }, { chessId: 't_wall2', row: 10, col: 8, uid: 2 }],
    timeLimit: 60,
  });
  h.step(1);
  const w1 = h.allies().find((u) => u.uid === 1);
  const w2 = h.allies().find((u) => u.uid === 2);
  const e = put(h, key, [9, 8]);
  return { h, w1, w2, e, taken: (u) => u.s.maxHp - u.hp };
}

test('萨卡兹子裔责罚者 / 惩戒者: the charged 4th attack turn casts 【责罚】 instead of striking — 100% ATK physical skill damage and the stun to every ally within 1.0, the struck one once', () => {
  for (const key of ['enemy_1362_dfat', 'enemy_1362_dfat_2']) {
    const { h, w1, w2, e, taken } = punishField(key);
    const atk = e.s.atk;
    h.runUntil(() => e.stats.attacks >= 3, 25);
    assert.equal(taken(w2), 0, `${key}: no splash before the skill`);
    assert.ok(near(taken(w1), atk * 3), `${key}: three strikes on the blocker`);
    assert.ok(h.runUntil(() => taken(w2) > 0, 15), `${key}: the skill is cast`);
    assert.equal(e.stats.attacks, 3, `${key}: the cast took the 4th turn's strike`);
    assert.ok(near(taken(w1), atk * 4), `${key}: the blocker takes the skill hit, no strike beside it`);
    assert.ok(near(taken(w2), atk), `${key}: the ally 1.0 away takes 100% ATK physical`);
    assert.ok(w1.s.flags.stun && w2.s.flags.stun, `${key}: both stunned`);
    assert.equal(h.b.errors.length, 0, key);
  }
});

test('萨卡兹子裔责罚者: silence blocks the cast, not the charging — silenced strikes fill the bar, a charged attack under silence is a plain strike, the first turn after it casts', () => {
  const { h, w1, w2, e, taken } = punishField('enemy_1362_dfat');
  const atk = e.s.atk;
  // silence over strikes 1–4 (bat 4 s): the bar fills by strike 3, strike 4 is still a strike (no splash, no stun)
  h.b.applyStatus(e, 'silence', { duration: 13 });
  h.runUntil(() => e.stats.attacks >= 4, 30);
  assert.ok(near(taken(w1), atk * 4), 'four plain strikes');
  assert.equal(taken(w2), 0, 'no splash while silenced');
  assert.ok(!w1.s.flags.stun && !w2.s.flags.stun, 'no stun while silenced');
  assert.ok(h.runUntil(() => taken(w2) > 0, 15), 'the first attack turn after the silence casts');
  assert.equal(e.stats.attacks, 4, 'that turn is the skill, not a strike');
  assert.ok(w1.s.flags.stun && w2.s.flags.stun, 'both stunned');
  assert.equal(h.b.errors.length, 0);
});

test('萨卡兹子裔责罚者: a silence over the first two strikes does not delay the skill (attack SP keeps charging)', () => {
  const { h, w1, e } = punishField('enemy_1362_dfat');
  h.b.applyStatus(e, 'silence', { duration: 7 });
  h.runUntil(() => e.stats.attacks >= 3, 25);
  assert.ok(!w1.s.flags.stun, 'no stun before the charged turn');
  assert.ok(h.runUntil(() => w1.s.flags.stun, 6), 'the 4th attack turn casts and stuns');
  assert.equal(e.stats.attacks, 3);
  assert.equal(h.b.errors.length, 0);
});

test('畸变恶性瘤 (enemy_1138_tumor): blocking reduces blocker ASPD by ×0.2 directly, non-stacking across tumors, cleared when last tumor dies', () => {
  const h = fight({
    defs: { enemies: V11.enemies, chess: CHESS },
    units: [{ chessId: 't_wall', row: 9, col: 8, uid: 1 }],
  });
  h.step(1);
  const wall = h.allies().find((u) => u.uid === 1);
  // Give blocker +68 flat ASPD (168 total, mirroring 海沫 with 灵巧) to prove direct multiplication rather than -80 flat.
  h.b.addBuff(wall, { key: 'test:aspd', duration: Infinity, mods: { aspd: 68 } });
  assert.ok(near(wall.s.aspd, 168));

  const t1 = put(h, 'enemy_1138_tumor', [9, 8]);
  h.step(2);
  assert.equal(t1.blockedBy, wall);
  assert.ok(near(wall.s.aspd, 168 * 0.2), `1 tumor: expected 33.6, got ${wall.s.aspd}`);

  // Second tumor blocked by the same unit does not stack (stays ×0.2, not ×0.04 → floor 20).
  const t2 = put(h, 'enemy_1138_tumor', [9, 8]);
  h.step(2);
  assert.equal(t2.blockedBy, wall);
  assert.ok(near(wall.s.aspd, 168 * 0.2), `2 tumors non-stacking: expected 33.6, got ${wall.s.aspd}`);

  // Killing only one tumor keeps the debuff active while the second is still blocked.
  h.b.kill(t1, null);
  h.step(1);
  assert.ok(near(wall.s.aspd, 168 * 0.2), `1 tumor left: expected 33.6, got ${wall.s.aspd}`);

  // Killing the last tumor clears the debuff immediately.
  h.b.kill(t2, null);
  h.step(1);
  assert.ok(near(wall.s.aspd, 168), `all tumors dead: expected 168, got ${wall.s.aspd}`);
  assert.equal(h.b.errors.length, 0);
});

test('聆风猎手 lands beside its attacker on its own side, and stays when it is there already', () => {
  const h = fight({ units: [{ chessId: 't_gun', row: 10, col: 5 }], defs: { enemies: V11.enemies, chess: CHESS } });
  h.step();
  const u = h.unit('t_gun');
  u.atkCd = 999;
  const spawn = (pos) => h.spawn('enemy_2135_shkrbt', { pos, route: { motion: 'WALK', start: pos, end: [10, 3], steps: [{ t: 'wait', s: 60 }] } });
  const e = spawn([10, 9]);
  h.b.dealDamage(u, e, { type: 'true', amount: 10 });
  h.run(0.9);
  assert.deepEqual([e.y, e.x], [10, 6]);
  const beside = spawn([10, 6]);
  h.b.dealDamage(u, beside, { type: 'true', amount: 10 });
  assert.ok(!beside.findBuff('reg:hunterBlink'));
  [beside.y, beside.x] = [10, 9];
  h.b.dealDamage(u, beside, { type: 'true', amount: 10 });
  assert.ok(beside.findBuff('reg:hunterBlink'), 'no cooldown from the blink it did not make');
  assert.equal(h.b.errors.length, 0);
});

test('聆风猎手 blinks to the only reachable landing tile, never the exit', () => {
  const h = fight({ units: [{ chessId: 't_gun', row: 10, col: 6 }], defs: { enemies: V11.enemies, chess: CHESS } });
  h.step();
  const u = h.unit('t_gun');
  u.atkCd = 999;
  const e = h.spawn('enemy_2135_shkrbt', {
    pos: [10, 9], route: { motion: 'WALK', start: [10, 9], end: [10, 5], steps: [{ t: 'wait', s: 60 }] },
  });
  for (let r = 9; r <= 11; r++) for (let c = 4; c <= 7; c++) {
    if (r !== 10 || (c !== 5 && c !== 6)) h.b.grid.setObstacle(r, c, true);
  }
  h.b.dealDamage(null, e, { type: 'true', amount: 10 });
  h.run(0.9);
  assert.equal(e.x, 9);
  h.b.dealDamage(u, e, { type: 'phys', amount: 1000, isAttack: true });
  h.run(0.9);
  assert.deepEqual([e.y, e.x], [10, 6]);
  assert.ok(!e.s.flags.invulnerable);
  h.b.grid.setObstacle(10, 7, false);
  h.b.dealDamage(u, e, { type: 'true', amount: 10 });
  assert.ok(!e.findBuff('reg:hunterBlink'), 'on cooldown');
});

test('聆风猎手 does not blink while blocked', () => {
  const units = [{ chessId: 't_wall', row: 10, col: 9 }, { chessId: 't_gun', row: 10, col: 6 }];
  const h = fight({ units, defs: { enemies: V11.enemies, chess: CHESS } });
  h.step();
  const e = put(h, 'enemy_2135_shkrbt', [10, 9]);
  assert.ok(h.runUntil(() => e.blockedBy, 1));
  h.b.dealDamage(h.unit('t_gun'), e, { type: 'true', amount: 10 });
  h.run(0.9);
  assert.equal(e.x, 9);
});

test('畸变恶性瘤: a block that ends without a kill (block count drop, push) lifts the ×0.2 before the blocker swings (§37.514)', () => {
  const h = fight({
    defs: { enemies: V11.enemies, chess: CHESS },
    units: [{ chessId: 't_wall', row: 9, col: 8, uid: 1 }],
  });
  h.step(1);
  const wall = h.allies().find((u) => u.uid === 1);
  h.b.addBuff(wall, { key: 'test:aspd', duration: Infinity, mods: { aspd: 68 } });
  const fast = wall.s.intervalExact, fastIv = wall.s.interval;   // the stat, and its whole frames (§37.521)
  const t1 = put(h, 'enemy_1138_tumor', [9, 8]);
  h.step(2);
  assert.equal(t1.blockedBy, wall);
  assert.ok(near(wall.s.intervalExact, fast * 5), `slowed interval ${wall.s.interval}`);

  // The wall's block count drops to 0 on a tick where its attack is ready: ai.js enforceBlockCapacity releases the
  // tumor at the top of updateAlly ('unblocked'), so the swing that follows stores the normal interval, not ×5.
  h.b.addBuff(wall, { key: 'test:noblock', duration: Infinity, mods: { blockCnt: -3 } });
  wall.atkCd = 0;
  h.step(1);
  assert.equal(t1.blockedBy, null);
  assert.ok(!wall.findBuff('reg:tumorSlow'));
  assert.ok(near(wall.s.aspd, 168), `released: ${wall.s.aspd}`);
  assert.ok(wall.atkCd > 0 && wall.atkCd <= fastIv + 1e-9, `the swing after the release: atkCd ${wall.atkCd} vs ${fastIv}`);

  // Any release path (displacement and hiding call Battle._unblock) ends it at once, not at the end of the tick.
  h.b.removeBuff(wall, 'test:noblock');
  h.step(2);
  assert.equal(t1.blockedBy, wall);
  assert.ok(wall.findBuff('reg:tumorSlow'));
  h.b._unblock(t1);
  assert.ok(!wall.findBuff('reg:tumorSlow'), 'cleared inside _unblock');
  assert.ok(near(wall.s.aspd, 168));
  assert.equal(h.b.errors.length, 0);
});

for (const [label, version] of [['V3_1', V], ['V3_1_1', V11]]) {
  test(label + ' · 遮天面包机 (enemy_10147_nsbomb): drops 200% ATK phys splash bombs every 2.5s onto ground allies within radius 1 (+collider) while unblocked', () => {
    const groundNear = chessRec({ id: 't_ns_near', profession: 'DEFENDER', position: 'MELEE', projectile: 'none', stats: { atk: 0, maxHp: 1e6, def: 0, res: 0, blockCnt: 3 }, rangeGrid: [[0, 0]], skill: null });
    const groundFar = chessRec({ id: 't_ns_far', profession: 'DEFENDER', position: 'MELEE', projectile: 'none', stats: { atk: 0, maxHp: 1e6, def: 0, res: 0, blockCnt: 0 }, rangeGrid: [[0, 0]], skill: null });
    const h = fight({
      defs: { enemies: version.enemies, chess: { ...CHESS, t_ns_near: groundNear, t_ns_far: groundFar } },
      units: [
        { chessId: 't_ns_near', row: 9, col: 9, uid: 1 }, // dist 1.0 from (9, 8) → inside 1.0 + 0.25
        { chessId: 't_ns_far', row: 9, col: 5, uid: 2 },  // dist 3.0 → outside
      ],
    });
    h.step(1);
    const nearU = h.allies().find((u) => u.uid === 1);
    const farU = h.allies().find((u) => u.uid === 2);
    assert.ok(nearU && farU, 'both test units deployed');
    // Stand still at (9, 8) so bomb lands deterministically at (9, 8).
    const e = put(h, 'enemy_10147_nsbomb', [9, 8], 'FLY');
    const expected = e.s.atk * 2;
    // WaitFirstTriggerInterval: no damage before 2.5s + 0.5s drop delay.
    h.run(2.4);
    assert.equal(nearU.s.maxHp - nearU.hp, 0, 'no bomb before interval');
    // Trigger at 2.5s, lands at 3.0s (even if silenced — not silenceable).
    h.b.applyStatus(e, 'silence', { duration: 10 });
    h.run(0.7);
    assert.ok(near(nearU.s.maxHp - nearU.hp, expected), `expected ${expected}, got ${nearU.s.maxHp - nearU.hp}`);
    assert.equal(farU.s.maxHp - farU.hp, 0, 'far ally not splashed');
    // The second bomb was released at 5s. Its source can disappear before impact.
    h.run(2.1);
    assert.ok(near(nearU.s.maxHp - nearU.hp, expected), 'second bomb still in flight');
    h.b.kill(e, null);
    h.run(0.5);
    assert.ok(near(nearU.s.maxHp - nearU.hp, 2 * expected), 'released bomb survives source death');
    assert.equal(h.b.errors.length, 0);
  });
}

for (const [label, version] of [['act1', getVersionData('act1autochess')], ['act1 V1_1', getVersionData('act1autochess@V1_1')], ['V3_1', V], ['V3_1_1', V11]]) {
  test(label + ' · 残党/巫王乐团圆号手 (enemy_1373_ltnhor/_2): every 3rd attack hits 2 targets in range, silence delays without losing SP', () => {
    for (const key of label.startsWith('act1') ? ['enemy_1373_ltnhor_2'] : ['enemy_1373_ltnhor', 'enemy_1373_ltnhor_2']) {
      const t1 = chessRec({ id: 't_hor_1', profession: 'GUARD', position: 'MELEE', projectile: 'none', stats: { atk: 0, maxHp: 1e6, def: 0, res: 0, blockCnt: 0 }, rangeGrid: [[0, 0]], skill: null });
      const t2 = chessRec({ id: 't_hor_2', profession: 'GUARD', position: 'MELEE', projectile: 'none', stats: { atk: 0, maxHp: 1e6, def: 0, res: 0, blockCnt: 0 }, rangeGrid: [[0, 0]], skill: null });
      const h = fight({
        defs: { enemies: version.enemies, chess: { ...CHESS, t_hor_1: t1, t_hor_2: t2 } },
        units: [
          { chessId: 't_hor_1', row: 9, col: 9, uid: 1 }, // deployed earlier
          { chessId: 't_hor_2', row: 9, col: 7, uid: 2 }, // deployed later → higher ranged aggro
        ],
        timeLimit: 40,
      });
      h.step(1);
      const u1 = h.allies().find((u) => u.uid === 1);
      const u2 = h.allies().find((u) => u.uid === 2);
      assert.ok(u1 && u2, `${key}: both test units deployed`);
      const e = put(h, key, [9, 8], 'WALK');
      const atk = e.s.atk;
      // First 2 attacks hit only the highest-aggro ally.
      h.runUntil(() => e.stats.attacks >= 2, 15);
      // Silence across the 3rd attack (bat=3s): blocks the extra target without losing charge.
      h.b.applyStatus(e, 'silence', { duration: 4.0 });
      h.run(0.5); // let 2nd ranged projectile land
      const [pri, sec] = u1.hp < u1.s.maxHp ? [u1, u2] : [u2, u1];
      assert.equal(sec.s.maxHp - sec.hp, 0, `${key}: secondary ally untouched on first 2 attacks`);
      assert.ok(near(pri.s.maxHp - pri.hp, atk * 2), `${key}: primary ally took 2 normal hits`);
      h.runUntil(() => e.stats.attacks >= 3, 10);
      h.run(0.5);
      assert.equal(sec.s.maxHp - sec.hp, 0, `${key}: silenced 3rd attack hits only 1 target`);
      assert.ok(near(pri.s.maxHp - pri.hp, atk * 3), `${key}: primary took 3rd normal hit while silenced`);
      // Once silence ends (4s total < 6s for 4th attack), the held charge fires 2 targets on the 4th attack.
      h.runUntil(() => e.stats.attacks >= 4, 10);
      h.run(0.5);
      assert.ok(near(sec.s.maxHp - sec.hp, atk), `${key}: secondary ally hit once silence expires`);
      assert.ok(near(pri.s.maxHp - pri.hp, atk * 4), `${key}: primary ally also hit on empowered attack`);
      h.runUntil(() => e.stats.attacks >= 6, 10);
      h.run(0.5);
      assert.ok(near(sec.s.maxHp - sec.hp, atk), 'two single-target attacks recharge the skill');
      h.runUntil(() => e.stats.attacks >= 7, 5);
      h.run(0.5);
      assert.ok(near(sec.s.maxHp - sec.hp, atk * 2), 'next unsilenced cycle hits both targets on its third attack');
      assert.ok(near(pri.s.maxHp - pri.hp, atk * 7));
      assert.equal(h.b.errors.length, 0, key);
    }
  });
}

test('赏金猎人“骑士” gains additive speed up to 25 times, stun and bind reset in the same frame', () => {
  for (const defs of [V, V11]) {
    const h = fight({ defs: { enemies: defs.enemies, chess: CHESS } });
    const e = put(h, 'enemy_1413_mmstck', [9, 9]);
    const base = e.s.moveSpeed;
    h.run(0.4);
    assert.ok(near(e.s.moveSpeed, base));
    h.run(0.2);
    assert.ok(near(e.s.moveSpeed, base * 1.5));
    h.run(13);
    assert.ok(near(e.s.moveSpeed, base * 13.5));
    for (const status of ['stun', 'bind']) {
      h.b.applyStatus(e, status, { duration: 0.6 });
      assert.equal(e.findBuff('reg:mmstckRush'), null);
      h.run(0.4);
      assert.equal(e.findBuff('reg:mmstckRush'), null);
      h.run(0.8);
      assert.ok(near(e.s.moveSpeed, base * 1.5));
    }
    assert.equal(h.b.errors.length, 0);
  }
});

test('赏金猎人“骑士” keeps its rush through silence, freeze, sleep and levitation', () => {
  for (const status of ['silence', 'freeze', 'sleep', 'levitate']) {
    const h = fight();
    const e = put(h, 'enemy_1413_mmstck', [9, 9]);
    h.run(0.6);
    const speed = e.s.moveSpeed;
    if (status === 'silence') assert.equal(h.b.applyStatus(e, status, { duration: 1 }), false);
    h.b.applyStatus(e, status, { duration: 1, force: status === 'silence' });
    assert.ok(e.s.flags[status], status);
    assert.ok(near(e.s.moveSpeed, speed), status);
    h.run(0.5);
    assert.ok(near(e.s.moveSpeed, e.base.moveSpeed * 2), status);
    h.b.applyStatus(e, 'bind', { duration: 1 });
    assert.equal(e.findBuff('reg:mmstckRush'), null, 'bind still resets an overlapping status');
    assert.equal(h.b.errors.length, 0);
  }
});

test('赏金猎人“骑士” deals one extra arts hit per rush using current speed and no extra SP', () => {
  const h = fight({ units: [{ chessId: 't_wall', row: 9, col: 5 }] });
  h.step(1);
  const e = h.spawn('enemy_1413_mmstck', { pos: [9, 10], route: walkLeft(9, 10) });
  const hits = [];
  let speedAtHit = null;
  h.b.on('damaged', (c) => {
    if (c.source === e && c.dmg.isAttack && speedAtHit === null) speedAtHit = e.s.moveSpeed;
  }, { priority: 100 });
  h.b.on('damaged', (c) => { if (c.source === e && c.dmg.tags.includes('mmstckRush')) hits.push(c); });
  assert.ok(h.runUntil(() => !!e.blockedBy, 10));
  const speedAtBlock = e.s.moveSpeed;
  assert.ok(speedAtBlock > e.base.moveSpeed);
  h.b.applyStatus(e, 'silence', { duration: 5, force: true });
  h.b.addBuff(e, { key: 'test:slow', mods: { moveMul: 0.5 } });
  assert.ok(h.runUntil(() => hits.length > 0, 5));
  assert.ok(speedAtHit != null && speedAtHit >= speedAtBlock * 0.5 - 1e-9);
  assert.deepEqual([hits[0].type, hits[0].dmg.noSp, hits[0].dmg.applyWay], ['arts', true, 'MELEE']);
  assert.equal(hits[0].dmg.attackType, 'NORMAL');
  assert.equal(hits[0].dmg.canDodge, false);
  assert.ok(near(hits[0].amount, speedAtHit * 550), 'read current speed at impact');
  h.b.removeBuff(e, 'test:slow');
  assert.ok(near(e.s.moveSpeed, e.base.moveSpeed));
  h.run(5);
  assert.equal(hits.length, 1);
  assert.ok(near(e.s.moveSpeed, e.base.moveSpeed), 'no new rush while still blocked');
  h.b._unblock(e);
  assert.ok(h.runUntil(() => hits.length === 2, 6), 'non-lethal release re-arms even on immediate reblock');
  assert.equal(h.b.errors.length, 0);
});

test('赏金猎人“骑士” keeps accelerating while blocked until hit, and a bind cancels it without restarting while blocked', () => {
  const h = fight({ units: [{ chessId: 't_wall', row: 9, col: 5 }] });
  h.step();
  const e = h.spawn('enemy_1413_mmstck', { pos: [9, 10], route: walkLeft(9, 10) });
  e.atkCd = 10;
  const hits = [];
  h.b.on('damaged', (c) => { if (c.source === e) hits.push(c); });
  assert.ok(h.runUntil(() => !!e.blockedBy, 8));
  const speedAtBlock = e.s.moveSpeed;
  h.run(1);
  assert.ok(speedAtBlock > e.base.moveSpeed);
  assert.ok(near(e.s.moveSpeed, speedAtBlock + e.base.moveSpeed), 'adds two 50% layers over 1 s while blocked');
  assert.equal(hits.length, 0);
  h.b.applyStatus(e, 'bind', { duration: 0.5 });
  assert.equal(e.findBuff('reg:mmstckRush'), null);
  h.run(1.2);
  assert.ok(near(e.s.moveSpeed, e.base.moveSpeed), 'still blocked after bind ends: rush does not restart');
  assert.ok(h.runUntil(() => hits.length > 0, 10));
  assert.equal(hits.length, 1);
  assert.ok(hits[0].dmg.isAttack);
  assert.equal(h.b.errors.length, 0);
});

test('赏金猎人“骑士” re-arms on lost block capacity, push and pull without a kill', () => {
  for (const cause of ['capacity', 'push', 'pull']) {
    const h = fight({ units: [{ chessId: 't_wall', row: 9, col: 5 }] });
    h.step(1);
    const e = h.spawn('enemy_1413_mmstck', { pos: [9, 10], route: walkLeft(9, 10) });
    let hits = 0;
    h.b.on('damaged', (c) => { if (c.source === e && c.dmg.tags.includes('mmstckRush')) hits++; });
    assert.ok(h.runUntil(() => hits === 1, 12));
    const wall = e.blockedBy;
    if (cause === 'capacity') {
      h.b.addBuff(wall, { key: 'test:release', mods: { blockCnt: -3 } });
      h.step();
    } else if (cause === 'push') {
      h.b.push(e, 3, { dir: { x: 1, y: 0 }, fixed: true });
    } else {
      h.b.pull(e, 3, { to: { x: e.x + 3, y: e.y } });
    }
    assert.equal(e.blockedBy, null, cause);
    h.run(0.6);
    assert.ok(e.s.moveSpeed > e.base.moveSpeed, cause);
    if (cause === 'capacity') h.b.removeBuff(wall, 'test:release');
    assert.ok(h.runUntil(() => hits === 2, 10), cause);
    assert.ok(wall.alive && e.alive);
    assert.equal(h.b.errors.length, 0);
  }
});

test('搏命养家者 cuts physical and arts hits after defence, itself included, once however many sources cover the target', () => {
  for (const defs of [V, V11]) {
    const h = fight({ defs: { enemies: defs.enemies, chess: CHESS } });
    const e = put(h, 'enemy_10196_ubba', [9, 9]);
    const hit = type => h.b.dealDamage({ source: null, target: e, amount: type === 'phys' ? 1400 : 400, type });
    let atInjury;
    h.b.addBuff(e, { key: 'test:observe', injury(c) { atInjury = c.amount; } });
    assert.ok(near(hit('phys'), (1400 - e.s.def) * 0.75));
    assert.ok(near(atInjury, (1400 - e.s.def) * 0.75));
    assert.ok(near(hit('arts'), 400 * (1 - e.s.res / 100) * 0.75));
    assert.ok(near(hit('true'), 400));
    assert.ok(near(hit('elemental'), 400));
    assert.ok(near(h.b.dealHPLose({ target: e, amount: 1400, type: 'phys' }), 1400 - e.s.def));
    assert.ok(near(e.s.moveSpeed, e.base.moveSpeed));
    // same-key official buffs override each other (overrideType DEFAULT, disableOverride false, as 庇护): a second
    // source in range does not cut again (DESIGN §37.528)
    put(h, 'enemy_10196_ubba', [9, 8]);
    assert.ok(near(hit('arts'), 400 * (1 - e.s.res / 100) * 0.75));
    assert.equal(h.b.errors.length, 0);
  }
});

test('搏命养家者 aura tracks position, hiding, status immunity and source death before the next tick', () => {
  const h = fight();
  const e = put(h, 'enemy_10196_ubba', [9, 9]);
  const t = put(h, 'enemy_1005_yokai', [9, 8], 'FLY');
  const hit = () => h.b.dealDamage({ source: null, target: t, amount: 40, type: 'arts' });
  const full = 40 * (1 - t.s.res / 100);
  for (const sign of [-1, 1]) {
    t.x = e.x + sign * 1.7;
    assert.ok(near(hit(), full * 0.75), 'inclusive radius on both sides');
    t.x = e.x + sign * 1.700001;
    assert.ok(near(hit(), full), 'outside the radius');
  }
  t.x = e.x;
  h.b._setHidden(e, true);
  assert.ok(near(hit(), full));
  h.b._setHidden(e, false);
  h.b.applyStatus(e, 'stun', { duration: 1 });
  h.b.applyStatus(e, 'silence', { duration: 1 });
  assert.ok(!e.s.flags.stun && !e.s.flags.silence);
  assert.ok(near(hit(), full * 0.75));
  h.b.kill(e, null);
  assert.ok(near(hit(), full));
  assert.equal(h.b.errors.length, 0);
});

test('搏命养家者 stops protecting while carried, resumes on unload and ends on leak in the same frame', () => {
  const h = fight({ units: [{ chessId: 't_wall', row: 9, col: 8 }] });
  const e = put(h, 'enemy_10196_ubba', [9, 9]);
  const t = put(h, 'enemy_1005_yokai', [9, 8], 'FLY');
  const hit = () => h.b.dealDamage({ source: h.unit('t_wall'), target: t, amount: 40, type: 'arts' });
  const full = 40 * (1 - t.s.res / 100);
  assert.ok(near(hit(), full * 0.75));
  const bus = put(h, 'enemy_1302_ymtro_2', [9, 9]);
  h.step(1);
  assert.ok(e.mem.carrier === bus && e.hidden);
  assert.ok(near(hit(), full));
  h.b.kill(bus, null);
  assert.ok(!e.mem.carrier && !e.hidden);
  assert.ok(near(hit(), full * 0.75));
  assert.ok(near(h.b.dealDamage({ source: e, target: h.unit('t_wall'), amount: 40, type: 'arts' }), 40));
  h.b.leak(e);
  assert.ok(near(hit(), full));
  assert.equal(h.b.errors.length, 0);
});
