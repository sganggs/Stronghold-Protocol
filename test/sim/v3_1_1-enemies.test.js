// 第三期下半 enemy, leader, wave and stage changes (act3autochess@V3_1_1).
// Numbers are the built tables. V3_1 stays on its own table.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, chessRec, enemyRec } from '../helpers/battleHarness.js';
import * as enemiesMod from '../../server/sim/content/enemies.js';
import { REGULATION_KITS } from '../../server/sim/content/enemies/regulation.js';
import { getVersionData } from '../../server/data.js';
import { GameData } from '../../server/match/gamedata.js';
import { pickRoundEntry, replacedCount, setupMatchWaves } from '../../server/match/waves.js';
import { createRng } from '../../server/sim/rng.js';
import { setGameData } from '../../server/sim/content/support/index.js';

const V31 = getVersionData('act3autochess@V3_1');
const V = getVersionData('act3autochess@V3_1_1');
const UCOMMD = 'enemy_1111_ucommd_2';
const POG = 'enemy_1401_pogpro_2';
const NOTE = 'enemy_9025_aclts';
const GIANT = 'enemy_9024_acsgnt';
const QUIET = Object.freeze({ warn() {}, error() {}, info() {}, log() {} });

const BIG = [];
for (let dr = -4; dr <= 4; dr++) for (let dc = -12; dc <= 12; dc++) BIG.push([dr, dc]);
const CHESS = {
  t_one: chessRec({ id: 't_one', profession: 'TANK', stats: { atk: 0, maxHp: 1e7, def: 0, res: 0, blockCnt: 1 }, rangeGrid: [[0, 0]], skill: null }),
  t_two: chessRec({ id: 't_two', profession: 'TANK', stats: { atk: 0, maxHp: 1e7, def: 0, res: 0, blockCnt: 2 }, rangeGrid: [[0, 0]], skill: null }),
  t_gun: chessRec({ id: 't_gun', profession: 'SNIPER', projectile: 'none', stats: { atk: 0, maxHp: 1e7, def: 0, res: 0, blockCnt: 0 }, rangeGrid: BIG, skill: null }),
};

const waitAt = (y, x) => ({ motion: 'WALK', start: [y, x], end: [y, x], steps: [{ t: 'wait', s: 99999 }] });

function fight(o = {}) {
  const { units = [], setup = null, kind = 'normal', ...rest } = o;
  return makeBattle({
    content: 'generic', extraContent: [enemiesMod], seed: 1, autoFinish: false, timeLimit: 30, kind,
    defs: { enemies: V.enemies, chess: CHESS },
    units, setup, ...rest,
  });
}

function bond(count, layers = 0) {
  return { count, active: true, tier: count >= 6 ? 2 : 1, layers };
}

function piece(id, bonds, o = {}) {
  const rec = chessRec({
    id, bonds, profession: 'WARRIOR', skill: null,
    stats: { atk: 500, def: 0, maxHp: 2000, bat: 100, res: 0 },
  });
  return { rec, place: { chessId: id, row: o.row ?? 10, col: o.col ?? 4 } };
}

function bondFight(t, spec) {
  const chess = { ...V.chess };
  for (const p of spec.pieces) chess[p.rec.chessId] = p.rec;
  let bonds = V.bonds;
  if (spec.effectId) {
    const id = spec.bondId;
    bonds = { ...V.bonds, [id]: { ...V.bonds[id], effectId: spec.effectId } };
  }
  const data = {
    ...V, chess, bonds,
    enemies: { ...V.enemies, reg_tank: enemyRec({ key: 'reg_tank', hp: 1e7, def: 0, res: 0, atk: 0, speed: 0 }) },
  };
  setGameData(data);
  t.after(() => setGameData(null));
  return makeBattle({
    seed: 1, data, timeLimit: 40, autoFinish: false,
    players: [{
      playerId: 'p1', seat: 0, side: 'L', colOffset: 0, bonds: spec.bonds,
      units: spec.pieces.map((p, i) => ({ uid: i + 1, kind: 'chess', ...p.place })),
    }],
    logger: QUIET,
  });
}

test('乌萨斯突击者队长 takes block weight 2 and the escort override raises maxHp to 24000', () => {
  assert.equal(V.enemies[UCOMMD].stats.blockCnt, 1);
  assert.equal(V.enemies[UCOMMD].stats.maxHp, 10000);
  assert.equal(typeof REGULATION_KITS[UCOMMD], 'function');
  const names = Object.values(V.enemies).map((e) => e.name || '');
  assert.equal(names.some((n) => n.includes('平民') || n.includes('塔露拉')), false);

  const blocked = (chessId) => {
    const h = fight({ units: [{ chessId, row: 9, col: 6 }] });
    h.step(1);
    const e = h.spawn(UCOMMD, { pos: [9, 6], route: waitAt(9, 6) });
    assert.equal(e.blockWeight, 2);
    h.run(0.2);
    return e.blockedBy && e.blockedBy.defId;
  };
  assert.equal(blocked('t_one'), null);
  assert.equal(blocked('t_two'), 't_two');

  for (const id of ['act3autochess_h07_08', 'act3autochess_h07_08_s', 'act3autochess_h08_04', 'act3autochess_h08_04_s']) {
    const h = fight({ setup(b) { b.enemyOverrides = V.waves[id].overrides; } });
    const e = h.spawn(UCOMMD, { pos: [9, 8], route: waitAt(9, 8) });
    assert.equal(e.s.maxHp, 24000, id);
    assert.equal(e.hp, 24000, id);
  }
});

test('联合政府军犬pro is a plain fast melee; the removed escorts are gone from the 下半 tables', () => {
  const dog = V.enemies[POG];
  assert.equal(dog.stats.moveSpeed, 1.9);
  assert.equal(dog.applyWay, 'MELEE');
  assert.deepEqual(dog.tags, ['infection']);
  assert.equal(dog.skills.length, 0);
  assert.equal(REGULATION_KITS[POG], undefined);
  const h = fight();
  const e = h.spawn(POG, { pos: [9, 10], route: { motion: 'WALK', start: [9, 10], end: [9, 2], steps: [{ t: 'move', p: [9, 8] }] } });
  assert.equal(e.blockWeight, 1);
  assert.equal(e.motion, 'WALK');
  h.run(0.5);
  assert.ok(e.x < 10, 'it walks');
  assert.equal(h.b.errors.length, 0);

  for (const key of ['enemy_10163_mnctur_2', 'enemy_10196_ubba_2', 'enemy_1405_boomer_2']) {
    assert.equal(V.enemies[key], undefined, key);
    assert.ok(V31.enemies[key], `${key} stays on the 上半 table`);
  }
  const text = JSON.stringify({ factions: V.factions, waves: V.waves });
  assert.equal(text.includes('enemy_10163_mnctur_2'), false);
  assert.equal(text.includes('enemy_10196_ubba_2'), false);
  assert.equal(text.includes('enemy_1405_boomer_2'), false);
  assert.equal(text.includes(UCOMMD), true);
  assert.equal(text.includes(POG), true);
});

test('weight 0 keeps 左手 and 魂灵法骸 out of the draw; 魂灵法骸 moves to the second half', () => {
  const gd = new GameData(V, 'mode_multi_hard');
  assert.equal(V.factions.entries.enemy_1104_lfkght_3.weight, 0);
  assert.equal(V.factions.entries.enemy_1431_lrmzrd_2.weight, 0);
  assert.equal(V.factions.entries.enemy_1431_lrmzrd.firstHalf, false);
  for (const row of Object.values(V.factions.entries)) {
    const attached = [...(row.N || []), ...(row.E || [])].map((x) => (typeof x === 'string' ? x : x && x.key));
    assert.equal(attached.includes('enemy_1104_lfkght_3'), false, row.key);
    assert.equal(attached.includes('enemy_1431_lrmzrd_2'), false, row.key);
  }
  let wizard = 0;
  for (let i = 0; i < 400; i++) {
    const late = pickRoundEntry(gd, createRng(i + 11), 'REBORN', 8);
    assert.notEqual(late && late.key, 'enemy_1104_lfkght_3');
    const early = pickRoundEntry(gd, createRng(i + 900), 'CRITIC', 1);
    assert.notEqual(early && early.key, 'enemy_1431_lrmzrd');
    assert.notEqual(early && early.key, 'enemy_1431_lrmzrd_2');
    const second = pickRoundEntry(gd, createRng(i + 1700), 'CRITIC', 8);
    assert.notEqual(second && second.key, 'enemy_1431_lrmzrd_2');
    if (second && second.key === 'enemy_1431_lrmzrd') wizard++;
  }
  assert.ok(wizard > 0, '魂灵法骸 is in the second-half critic draw');
});

test('战场#09 and #12 weight 10 is what the match draw uses', () => {
  assert.equal(V.stages.act3autochess_m09.weight, 10);
  assert.equal(V.stages.act3autochess_m12.weight, 10);
  assert.equal(V31.stages.act3autochess_m09.weight, 50);
  const gd = new GameData(V, 'mode_multi_hard');
  const N = 2000;
  const count = new Map();
  for (let i = 0; i < N; i++) {
    const id = setupMatchWaves(gd, createRng(i + 3)).stageId;
    count.set(id, (count.get(id) || 0) + 1);
  }
  assert.ok(count.get('act3autochess_m09') < 120, `m09 ${count.get('act3autochess_m09')}`);
  assert.ok(count.get('act3autochess_m12') < 120, `m12 ${count.get('act3autochess_m12')}`);
  assert.ok(count.get('act3autochess_m02') > 180, `m02 ${count.get('act3autochess_m02')}`);
});

test('leader pools read bloodByMode, including a 规程等级 whose pool is not the difficulty bloodPoint', () => {
  const gd = new GameData(V, 'mode_single_10');
  assert.equal(gd.difficulty, 'HARD');
  assert.equal(gd.boss('boss_2').bloodPoint.HARD, 1215000);
  assert.equal(gd.boss('boss_2').bloodByMode.mode_single_10, 729000);
  assert.equal(gd.bossPoolHp('boss_2', 1), 729000);
  assert.notEqual(new GameData(V31, 'mode_single_10').bossPoolHp('boss_2', 1), 729000);
});

test('a stronger 下半 enemy replaces fewer placeholder copies', () => {
  const tpl = 'enemy_1422_lrsldr';
  const key = 'enemy_1005_yokai_2';
  assert.equal(V.enemies[key].be, 5957);
  assert.equal(V.enemies[key].beFactor, 0.47);
  assert.equal(V31.enemies[key].be, 4000);
  const next = replacedCount(new GameData(V, 'mode_multi_hard'), tpl, 1, key);
  const prev = replacedCount(new GameData(V31, 'mode_multi_hard'), tpl, 1, key);
  assert.equal(prev, 2);
  assert.equal(next, 1);
});

test('一个小节 bleeds 15% of maxHp per second; the giant uses stackStep 1 and block 5', (t) => {
  assert.equal(V.enemies[NOTE].talents.bb['Bleeding.hp_ratio'], 0.15);
  assert.equal(V.enemies['enemy_9026_acltm'].talents.bb['Bleeding.hp_ratio'], 0.15);
  assert.equal(V31.enemies[NOTE].talents.bb['Bleeding.hp_ratio'], 0.1);
  const noteHp = V.enemies[NOTE].stats.maxHp;
  const h = bondFight(t, {
    bonds: { lethaniaShip: bond(3, 0) },
    pieces: [piece('reg_le', ['lethaniaShip'])],
  });
  h.step();
  const tank = h.spawn('reg_tank', { pos: [10, 8] });
  h.b.dealDamage({ source: h.unit('reg_le'), target: tank, amount: 1e9, type: 'true' });
  const note = h.b.allyUnits.find((u) => u.defId === NOTE && u.alive);
  assert.ok(note);
  assert.equal(note.s.maxHp, noteHp);
  h.run(1.1);
  assert.ok(Math.abs(note.hp - (noteHp - noteHp * 0.15)) < 0.05, `bleed left ${note.hp}`);

  const tb = V.enemies[GIANT].talents.bb;
  assert.equal(tb['BondBuff.stackStep'], 1);
  assert.equal(tb['BlockEnemy.block_cnt'], 5);
  assert.equal(V.enemies[GIANT].stats.atk, 1500);
  assert.equal(V.enemies[GIANT].stats.maxHp, 33000);
  assert.equal(V.enemies[GIANT].skills[1].spCost, 14);
  // The live 下半 bond is the cold wind and summons no giant. The giant's new blackboard
  // still applies when the effect id is bondeffect_kjerag_2 (the 上半 default).
  assert.equal(V.bonds.kjeragShip.effectId, 'bondeffect_kjerag');
  const g = bondFight(t, {
    bondId: 'kjeragShip',
    effectId: 'bondeffect_kjerag_2',
    bonds: { kjeragShip: bond(6, 3) },
    pieces: [piece('reg_kj', ['kjeragShip'])],
  });
  g.step();
  const giant = g.b.allyUnits.find((u) => u.defId === GIANT && u.alive);
  assert.ok(giant);
  assert.equal(giant.s.blockCnt, 5);
  assert.ok(Math.abs(giant.s.atk - 2295) < 0.05, giant.s.atk);
  assert.ok(Math.abs(giant.s.maxHp - 34980) < 0.05, giant.s.maxHp);
});

test('饲育者 with prob1 0 never summons the first child; 近卫 shots use atk_scale 0.4', () => {
  assert.equal(V.enemies.enemy_1437_dsfull.talents.bb['0.prob1'], 0);
  assert.equal(V31.enemies.enemy_1437_dsfull.talents.bb['0.prob1'], 0.2);
  for (let i = 0; i < 24; i++) {
    const h = fight({ seed: i + 1 });
    const e = h.spawn('enemy_1437_dsfull', { pos: [9, 8], route: waitAt(9, 8) });
    h.b.kill(e, null);
    const kids = h.enemies().map((k) => k.defId);
    assert.equal(kids.includes('enemy_1434_dsshel'), false, `seed ${i}`);
    assert.equal(kids.length, 1, `seed ${i} ${kids}`);
  }

  const h = fight({ units: [{ chessId: 't_gun', row: 9, col: 9 }] });
  h.step(1);
  const gun = h.unit('t_gun');
  const hp = gun.hp;
  h.spawn('enemy_1409_bdguad_2', { pos: [9, 8], route: waitAt(9, 8) });
  assert.equal(h.runUntil(() => gun.hp < hp, 4), true);
  assert.ok(Math.abs(hp - gun.hp - 520) < 0.05, hp - gun.hp);
});

test('马特奥的近卫 直击 bursts on the first ally down its row, 1.1 around the impact, twice (round 107)', () => {
  const h = fight({
    units: [
      { chessId: 't_gun', row: 9, col: 6, uid: 1 },   // two tiles along its row: the bombs' target
      { chessId: 't_gun', row: 10, col: 6, uid: 2 },  // beside the impact, off its row and column
      { chessId: 't_gun', row: 12, col: 3, uid: 3 },  // off the line, far from the impact
    ],
  });
  h.step(1);
  const [a, b, c] = [h.unit(1), h.unit(2), h.unit(3)];
  const hp = [a.hp, b.hp, c.hp];
  const e = h.spawn('enemy_1409_bdguad_2', { pos: [9, 8], route: waitAt(9, 8) });
  const per = e.s.atk * V.enemies.enemy_1409_bdguad_2.skills.find((x) => x.key === 'CrossBomb' || x.prefabKey === 'CrossBomb')?.bb?.atk_scale;
  h.run(4);
  assert.ok(Math.abs(hp[0] - a.hp - 2 * per) < 0.05, `target lost ${hp[0] - a.hp}, expected ${2 * per}`);
  assert.ok(Math.abs(hp[1] - b.hp - 2 * per) < 0.05, `impact neighbour lost ${hp[1] - b.hp}`);
  assert.equal(hp[2] - c.hp, 0);
});

test('马特奥的近卫 throws no bombs while it is blocked (round 107)', () => {
  const h = fight({ units: [{ chessId: 't_two', row: 9, col: 8, uid: 1 }, { chessId: 't_gun', row: 9, col: 5, uid: 2 }], captureNoisy: true });
  h.step(1);
  const gun = h.unit(2);
  const hp = gun.hp;
  const e = h.spawn('enemy_1409_bdguad_2', { pos: [9, 8], route: waitAt(9, 8) });
  h.run(6);
  assert.ok(e.blockedBy, 'blocked by the tank on its tile');
  assert.equal(hp - gun.hp, 0);
  // the blocker takes its melee hits only: no bomb (any non-attack damage from it)
  assert.equal(h.hooksOf('damaged').filter((x) => x.source === e && !x.dmg?.isAttack).length, 0);
});

test('管乐家: unblocked ATK stacks are a final addition and the hit that spends them does not stun (round 107)', () => {
  for (const key of ['enemy_1375_ltnclr', 'enemy_1375_ltnclr_2']) {
    const h = fight({ units: [{ chessId: 't_one', row: 9, col: 4, uid: 1 }] });
    h.step(1);
    const tank = h.unit(1);
    const hp = tank.hp;
    const e = h.spawn(key, { pos: [9, 8] });
    h.run(1.5);
    const boost = e.findBuff('reg:boost');
    assert.ok(boost && boost.mods.atkFinal > 0 && !boost.mods.atkFlat, `${key} stacks as atkFinal`);
    assert.equal(h.runUntil(() => tank.hp < hp, 25), true, `${key} hits the tank`);
    h.step(2);
    assert.ok(!tank.s.flags.stun, `${key} must not stun outside 沉郁变奏`);
    assert.equal(e.findBuff('reg:boost'), null);
  }
});

test('聚焦魂灵残迹 laser uses the 下半 atk_scale 0.2', () => {
  assert.equal(V.enemies.enemy_1429_lrwzrd.skills[0].bb.atk_scale, 0.2);
  assert.equal(V.enemies.enemy_1429_lrwzrd.skills[0].bb.atk_step, 0.2);
  assert.equal(V31.enemies.enemy_1429_lrwzrd.skills[0].bb.atk_scale, 0.4);
  const h = fight({ units: [{ chessId: 't_gun', row: 9, col: 9 }] });
  h.step(1);
  const gun = h.unit('t_gun');
  const hp = gun.hp;
  h.spawn('enemy_1429_lrwzrd', { pos: [9, 8], route: waitAt(9, 8) });
  h.spawn('enemy_1428_lrsoul', { pos: [9, 7], route: waitAt(9, 7) });
  assert.equal(h.runUntil(() => gun.hp < hp, 4), true);
  // atk 400 × scale 0.2 × (1 + min(step 0.2, ladder 0.25))
  assert.ok(Math.abs(hp - gun.hp - 96) < 0.05, hp - gun.hp);
});

test('大君之赐 chain jump uses atk_scale 0.6', () => {
  assert.equal(V.enemies.enemy_1225_dkmage.talents.bb['epdamage.attack@chain.atk_scale'], 0.6);
  assert.equal(V.enemies.enemy_1225_dkmage_2.talents.bb['epdamage.attack@chain.atk_scale'], 0.6);
  assert.equal(V31.enemies.enemy_1225_dkmage.talents.bb['epdamage.attack@chain.atk_scale'], 0.85);
  const h = fight({
    units: [
      { chessId: 't_gun', row: 9, col: 7, uid: 1 },
      { chessId: 't_gun', row: 10, col: 8, uid: 2 },
    ],
  });
  h.step(1);
  const near = h.allies().find((u) => u.uid === 1);
  const far = h.allies().find((u) => u.uid === 2);
  const nearHp = near.hp;
  const farHp = far.hp;
  h.spawn('enemy_1225_dkmage', { pos: [9, 6], route: waitAt(9, 6) });
  assert.equal(h.runUntil(() => near.hp < nearHp && far.hp < farHp, 8), true);
  // atk 420 on the locked operator, then one jump at ×0.6. Both stand inside the 2.2 radius, so which
  // one is locked is the attack picker; the two losses are the full hit and the chain.
  const losses = [nearHp - near.hp, farHp - far.hp].sort((a, b) => a - b);
  assert.ok(Math.abs(losses[0] - 252) < 0.05, losses.join(','));
  assert.ok(Math.abs(losses[1] - 420) < 0.05, losses.join(','));
});

test('铳 / 鳍 / 矩兽 patrols stay on the lower checkpoints, and 铳 attack range follows the wave override', () => {
  const id = 'act3autochess_h07_11';
  const next = V.waves[id].extraRoutes[4];
  const prev = V31.waves[id].extraRoutes[4];
  assert.deepEqual(prev.checkpoints[0], [5, 11]);
  assert.deepEqual(next.start, [3, 10]);
  assert.deepEqual(next.checkpoints, [[2, 11], [2, 17]]);
  assert.deepEqual(next.end, [2, 18]);
  for (const tpl of ['act3autochess_h07_02', 'act3autochess_h07_10', 'act3autochess_h08_02', 'act3autochess_h08_06']) {
    const cps = V.waves[tpl].extraRoutes[4].checkpoints;
    assert.ok(cps.every((p) => p[0] <= 2), `${tpl} ${JSON.stringify(cps)}`);
  }

  const h = fight({ kind: 'boss', timeLimit: 8 });
  const e = h.spawn(POG, { pos: next.start, route: next });
  let maxY = e.y;
  while (h.b.time < 2.5 && e.alive) {
    h.step(1);
    if (e.y > maxY) maxY = e.y;
  }
  assert.ok(maxY <= 3.05, `climbed to row ${maxY}`);
  assert.ok(e.x !== next.start[1] || e.y !== next.start[0], 'left the start');
  assert.equal(h.b.errors.length, 0);

  const gun = fight({ setup(b) { b.enemyOverrides = V.waves.act3autochess_h07_02.overrides; } });
  const achunt = gun.spawn('enemy_9017_achunt', { pos: [9, 8], route: waitAt(9, 8) });
  assert.equal(achunt.base.rangeRadius, 0.8);
  assert.equal(V.enemies.enemy_9017_achunt.stats.rangeRadius, 2);
});
