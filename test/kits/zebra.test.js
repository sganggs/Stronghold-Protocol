// 暴雨 (第一期, ops/ver-zebra.js; DESIGN §37.540): S1 a cast of its own in the place of her attack, S2 an aura, T1 by the
// operator's own deploy type. The 迷彩 check itself: test/kits/camou-blocking.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const V1 = loadData(path.join(ROOT, 'data/versions/act1autochess'), { log: { warn() {}, error() {}, info() {} } });
const ZEBRA = 'chess_char_2_08_a';
const DOG = 'enemy_1000_gopro_2';
const MELEE = 'chess_char_1_13_a', RANGED = 'chess_char_1_01_a', HOOK = 'chess_char_5_06_a';   // 暴行, 隐现, 歌蕾蒂娅 (钩索师)

before(() => setGameData(V1));
after(() => setGameData(null));

/** 暴雨 (uid 1) on (10,4), S1 or S2 picked, beside `others` = [[row, col, chessId?], …] (uid 2 …) that never act. */
function setup(others = [], { s2 = false, enemies = [], at = [10, 4] } = {}) {
  const h = makeBattle({
    data: new DataSource(V1), seed: 1, timeLimit: 60, autoFinish: false, captureNoisy: true, flags: { dpInit: 0, dpPerSec: 0 },
    units: [{ uid: 1, chessId: ZEBRA, row: at[0], col: at[1], skillIndex: s2 ? 1 : 0 },
      ...others.map(([row, col, chessId = MELEE], i) => ({ uid: i + 2, chessId, row, col }))],
    enemies: enemies.map((pos) => ({ key: DOG, time: 0, pos, mods: { hpMul: 400, atkMul: 0 } })),
  });
  h.step();
  const u = h.unit(1);
  assert.equal(u.def.charId, 'char_304_zebra');
  const a = others.map((_, i) => h.unit(i + 2));
  for (const x of a) { x.atkCd = 1e9; x.skill?.setSpTotal(0); x.skill.baseSpCost = 1e6; }
  return { h, u, a };
}
const fill = (u) => u.skill.gainSp(9999, 'test');
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);
const under = (a) => a.findBuff('zebra:camou');

test('暴雨 S1 needs no enemy: at her attack it goes to the operator around her with the lowest HP ratio at or below half, herself included', () => {
  const { h, u, a: [half, low, far] } = setup([[10, 5], [11, 5], [10, 6]]);
  half.hp = half.s.maxHp * 0.5;
  low.hp = low.s.maxHp * 0.3;
  far.hp = 1;
  u.hp = u.s.maxHp * 0.4;
  const who = { half, low, far, herself: u }, helped = [];
  for (let i = 0; i < 3; i++) {
    fill(u);
    assert.ok(h.runUntil(() => u.skill.cast, 3), `cast ${i + 1}`);
    h.step(8);
    for (const k of Object.keys(who)) if (under(who[k]) && !helped.includes(k)) helped.push(k);
    assert.ok(h.runUntil(() => !u.skill.cast, 2));
  }
  assert.deepEqual(helped, ['low', 'herself', 'half'], 'the lowest ratio first, never one under the effect again, nobody out of her 3×3');
  for (const x of Object.values(who)) x.hp = x.s.maxHp;
  fill(u);
  h.run(5);
  assert.deepEqual([u.skill.cast, u.skill.charges], [null, 1], 'no patient: it waits with its charge');
});

test('暴雨 S1: a 30-frame clip in the place of the attack, the effect on frame 7, the next attack one interval after the cast', () => {
  const { h, u, a: [a] } = setup([[10, 5]], { enemies: [[10, 4]] });
  a.hp = a.s.maxHp * 0.5;
  u.swing = null;
  u.atkCd = 0;
  fill(u);
  h.step();
  assert.ok(u.skill.cast, 'cast at the attack check, an enemy in front or not');
  assert.equal(u.swing ?? null, null, 'and no attack with it');
  const atks = u.stats.attacks, at = h.b.tickCount;
  h.step(6);
  assert.equal(under(a), null, 'frame 6: not yet');
  h.step();
  const b = under(a);
  assert.ok(b, 'frame 7');
  near(b.mods.hpRegen, u.skill.bb.hp_recovery_per_sec, '生命回复速度');
  near(b.duration, 4, 'its 4 s');
  assert.equal(h.eventsOf('atk').filter((e) => e[1] === u.id && h.b.tickCount - at < 8).length, 0, 'the clip hits nobody');
  assert.ok(h.runUntil(() => !u.skill.cast, 2));
  assert.equal(h.b.tickCount - at, 30, 'the clip has 30 frames');
  assert.ok(h.runUntil(() => u.swing, 2));
  // the cast's timer is the clip (1 s), and that clip fills it, so the next swing starts as the clip ends (§37.557)
  assert.equal(h.b.tickCount - at, 30, 'the attack it replaced took the clip');
  assert.equal(u.stats.attacks, atks);
  const hp = a.hp;
  h.run(1);
  assert.ok(a.hp > hp + 35 && a.hp < hp + 45, `about 40 HP in a second: ${a.hp - hp}`);
  h.run(3);
  assert.equal(under(a), null, 'over after 4 s');
});

test('暴雨 S1: no patient above half HP or 孤立 — she attacks as usual; 禁疗 does not matter, and a patient that falls before frame 7 gives the charge back', () => {
  const { h, u, a: [a] } = setup([[10, 5]], { enemies: [[10, 4]] });
  a.hp = a.s.maxHp * 0.51;
  fill(u);
  u.atkCd = 0;
  h.step();
  assert.equal(u.skill.cast, null);
  assert.ok(u.swing, 'the attack goes on');
  a.hp = a.s.maxHp * 0.2;
  h.b.addBuff(a, { key: 'test:alone', flags: { isolated: true } });
  h.run(2);
  assert.equal(u.skill.charges, 1, '孤立: no patient');
  h.b.removeBuff(a, 'test:alone');
  h.b.addBuff(a, { key: 'test:noheal', flags: { noHeal: true } });
  assert.ok(h.runUntil(() => u.skill.cast, 2), '禁疗 is no obstacle');
  assert.equal(u.skill.charges, 0);
  h.step(3);
  h.b.kill(a, null);
  h.step(6);
  assert.equal(u.skill.charges, 1, 'the charge came back');
  assert.ok(u.skill.cast, 'the clip runs on');
});

test('暴雨 S1: two of them never help the same operator at once, and a summon is no 干员', () => {
  const { h, u, a: [other, a] } = setup([[10, 6, ZEBRA], [10, 5]]);
  other.skill.baseSpCost = u.skill.baseSpCost;
  a.hp = a.s.maxHp * 0.2;
  for (const z of [u, other]) { z.atkCd = 0; fill(z); }
  h.step();
  assert.ok(u.skill.cast && other.skill.cast, 'both see the patient at the cast');
  h.run(1.5);
  for (const z of [u, other]) fill(z);
  h.run(1);
  assert.deepEqual([u.skill.charges, other.skill.charges], [1, 1], 'neither casts again while the effect of one lasts');
  h.b.removeBuff(a, 'zebra:camou');
  a.kind = 'summon';
  h.run(1.5);
  assert.deepEqual([u.skill.charges, other.skill.charges], [1, 1], 'not a summon');
  a.kind = 'op';
  assert.ok(h.runUntil(() => under(a), 3));
});

test('暴雨 S2: the operators of the cross around her hold the effect while they stand there and it runs, 孤立 ones too, no summon', () => {
  const { h, u, a: [near1, corner, alone, summon] } = setup([[10, 5], [11, 5], [11, 4], [9, 4]], { s2: true });
  h.b.addBuff(alone, { key: 'test:alone', flags: { isolated: true } });
  summon.kind = 'summon';
  const key = `zebra:camou2:${u.id}`;
  const held = () => [u, near1, corner, alone, summon].map((x) => !!x.findBuff(key));
  const hp0 = u.s.maxHp, def0 = u.s.def;
  fill(u);
  u.skill.activate('test');
  h.step();
  near(u.s.maxHp, hp0 * (1 + u.skill.bb.max_hp), 'max HP');
  near(u.s.def, def0 * (1 + u.skill.bb.def), 'DEF');
  assert.deepEqual(held(), [true, true, false, true, false]);
  h.b.kill(near1, null);
  h.step(2);
  h.b.redeploy(near1, { free: true });
  h.step(2);
  assert.deepEqual(held(), [true, true, false, true, false], 'an operator deployed there during the skill gets it');
  const [r, c] = [corner.tileR, corner.tileC];
  corner.tileR = corner.y = 10; corner.tileC = corner.x = 3;
  h.step();
  assert.equal(held()[2], true, 'one that comes gets it');
  corner.tileR = corner.y = r; corner.tileC = corner.x = c;
  h.step();
  assert.equal(held()[2], false, 'one that goes loses it');
  assert.ok(h.runUntil(() => !u.skill.active, 20));
  assert.deepEqual(held(), [false, false, false, false, false], 'it ends with the skill');
  assert.ok(![u, near1, alone].some((x) => x.s.flags.camou), 'the 迷彩 too');
});

test('暴雨 T1: 物理闪避 by the operator\'s own deploy type — 远程位 on any tile, a 钩索师 too, no melee operator on a high tile; two 暴雨 give one', () => {
  const { h, u, a } = setup([[10, 5, RANGED], [11, 5, HOOK], [9, 5], [10, 7, RANGED], [9, 3, 'chess_char_2_08_b']]);
  const [low, hooker, melee, away, second] = a;
  const dodge = (x) => x.buffs.filter((b) => b.key === 'zebra:dodge').map((b) => b.mods.dodgePhys);
  h.step(20);
  const p = V1.chess[ZEBRA].talents[0].bb.prob, pB = V1.chess.chess_char_2_08_b.talents[0].bb.prob;
  assert.ok(pB > p);
  assert.deepEqual([u, low, hooker, melee, away, second].map(dodge), [[p], [p], [p], [], [], [pB]], 'her own, the 远程位 one on low ground, the 钩索师');
  second.tileR = second.y = 10; second.tileC = second.x = 6;   // now beside `low` too
  h.run(1.5);
  assert.deepEqual(dodge(low), [pB], 'one dodge, the higher');
  h.b.kill(second, null);
  h.run(1.5);
  assert.deepEqual(dodge(low), [p], 'the other one goes on');
});

test('暴雨\'s clips: S1 throws the camouflage with "Skill" (the kit\'s cast clip), S2 stands behind her shield with Skill_1_* — her prefab\'s table, not the names', () => {
  const assets = JSON.parse(readFileSync(path.join(ROOT, 'data/assets.json'), 'utf8')).chars.char_304_zebra.spine;
  for (const side of ['front', 'back']) {
    const { skill, skills } = assets[side].anims;
    assert.deepEqual([skill.loop, skills[0].loop, skills[1].begin, skills[1].loop, skills[1].end], ['Skill', 'Skill', 'Skill_1_Begin', 'Skill_1_Loop', 'Skill_1_End'], side);
  }
  const { skillAnims } = V1.chess[ZEBRA];
  assert.equal(skillAnims[0].clip, 'Skill');
  const { time, hit } = setup().u.skill.spec.cast;
  assert.deepEqual([time, Math.round(hit * 1000) / 1000], [skillAnims[0].dur, skillAnims[0].hit]);
});
