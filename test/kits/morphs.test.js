// 莫菲丝 (char_4152_morphs) on 第三期下半 data, fielded as a 自选 pick.
// File-level setGameData: node:test runs the tests in one file concurrently. Run this file in its own
// `node --test` process, apart from test/versions-keying.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec, checkInvariants } from '../helpers/battleHarness.js';
import { GHOST } from '../../server/sim/content/kits/ops/op-morphs.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const QUIET = Object.freeze({ warn() {}, error() {}, info() {} });
const V31 = loadData(path.join(ROOT, 'data/versions/act3autochess-v3_1_1'), { log: QUIET });
const CHAR = 'char_4152_morphs';
const MOD = 'uniequip_002_morphs';
const SLOT = { 5: 'chess_char_5_diy1_a', 6: 'chess_char_6_diy1_a' };

before(() => setGameData(V31));
after(() => { setGameData(null); resetData(); });

function approx(actual, expected, eps = 1, msg = '') {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < eps,
    `${msg} expected ${expected} got ${actual} (eps ${eps})`);
}

function field({ tier = 6, elite = true, mod = null, skill = 0, row = 10, col = 3, seed = 1 } = {}) {
  const h = makeBattle({
    seed, autoFinish: false, timeLimit: 80,
    data: new DataSource(V31),
    flags: { dpPerSec: 0, dpMax: 99, startOpCooldown: 30 },
    hooks: ['damaged', 'death', 'attack'], captureNoisy: true,
    units: [{ uid: 1, diy: { slot: SLOT[tier], charId: CHAR, skillIndex: skill, uniEquipId: mod }, elite, row, col }],
  });
  h.step();
  return { h, u: h.unit(1) };
}

function foe(h, row, col, o = {}) {
  return h.spawn('enemy_reg_b2', {
    pos: [row, col],
    def: enemyRec({
      hp: o.hp ?? 80000, def: 0, res: o.res ?? 0, atk: o.atk ?? 100, speed: 0, mass: 0,
    }),
  });
}

function killAt(h, row, col) {
  const e = foe(h, row, col);
  h.b.kill(e, null);
  return e;
}

const ghosts = (u) => (u.mem.morphs?.ghosts ?? []).filter((g) => g.alive);
function quiet(h) {
  checkInvariants(h.b);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
}

function otherChess() {
  const id = Object.keys(V31.chess).find((k) => {
    const c = V31.chess[k];
    return c && !c.isDiy && c.chessType === 'NORMAL' && k.endsWith('_a') && c.charId && c.charId !== CHAR;
  });
  if (!id) throw new Error('no chess to deploy onto 卡尔顿');
  return id;
}

test('莫菲丝 is fielded from a 自选 pick: kit, stats, bonds, three skills, 卡尔顿 stats', () => {
  const { h, u } = field({ skill: 0, mod: MOD });
  assert.equal(u.def.charId, CHAR);
  assert.equal(!!u.kit.generic, false);
  assert.equal(u.skill.id, 'skchr_morphs_1');
  assert.equal(u.skill.kind, 'charges');
  assert.equal(u.skill.maxCharges, 2);
  assert.deepEqual([u.base.maxHp, u.base.atk, u.base.def, u.base.res], [1586 + 180, 666 + 60, 130, 20]);
  assert.equal(u.profile.dmgType, 'arts');
  assert.equal(u.profile.attack, 'ranged');
  assert.equal(u.profile.canHitFly, true);
  // S1's 「可以攻击沉睡的敌人」 is its own damage (PRTS 备注), not her normal attacks (round 109, DESIGN §37.508)
  assert.ok(!u.profile.hitSleep);
  assert.deepEqual(u.def.bonds, ['victoriaShip']);
  assert.equal(u.def.profession, 'CASTER');
  const form = V31.backups.units[CHAR].forms['2/60/7/3'];
  assert.deepEqual(Object.keys(u.kit.skills).sort(), form.skills.map((s) => s.skillId).sort());
  killAt(h, 10, 5);
  h.run(0.12);
  const g = ghosts(u)[0];
  assert.ok(g);
  assert.equal(g.defId, GHOST);
  assert.deepEqual([g.base.maxHp, g.base.atk, g.base.def, g.base.res, g.s.blockCnt], [1697, 141, 207, 0, 1]);
  assert.equal(g.profile.dmgType, 'arts');
  assert.equal(g.profile.attack, 'melee');
  quiet(h);
});

test('击倒召唤卡尔顿直到上限，再堆一层阻挡；范围外不召唤；她离场召唤物退场', () => {
  const { h, u } = field({ skill: 1 });
  const tiles = [[10, 5], [10, 4], [9, 4], [11, 4]];
  for (const [r, c] of tiles) {
    killAt(h, r, c);
    h.run(0.2);
  }
  assert.equal(ghosts(u).length, 4);
  const first = ghosts(u).slice().sort((a, b) => a.deploySeq - b.deploySeq)[0];
  assert.equal(first.s.blockCnt, 1);
  killAt(h, 10, 6);
  h.run(0.2);
  assert.equal(ghosts(u).length, 4);
  assert.equal(first.mem.morphsStacks, 1);
  assert.equal(first.s.blockCnt, 2);
  const before = ghosts(u).length;
  killAt(h, 10, 8);
  h.run(0.2);
  assert.equal(ghosts(u).length, before);
  h.b.kill(u, null);
  assert.equal(ghosts(u).length, 0);
  quiet(h);
});

test('S1 打到范围内的敌人和卡尔顿，击倒层数加上下一次', () => {
  const { h, u } = field({ skill: 0 });
  killAt(h, 10, 5);
  h.run(0.12);
  const g = ghosts(u)[0];
  assert.ok(g);
  const tank = foe(h, 10, 4, { res: 0 });
  // The enemy index is rebuilt at the start of the ally phase. A foe spawned after the last tick is not in it yet.
  h.b._buildEnemyIndex();
  const atk = u.s.atk;
  u.skill.gainSp(9999, 'test');
  assert.equal(u.skill.charges, 2);
  const hp0 = tank.hp;
  assert.equal(u.skill.activate('test'), true);
  approx(hp0 - tank.hp, atk * 5, 1, 'S1 base');
  assert.equal(g.alive, false);
  assert.equal(u.mem.morphs.s1, 1);
  assert.equal(u.skill.charges, 1);
  const hp1 = tank.hp;
  assert.equal(u.skill.activate('test'), true);
  approx(hp1 - tank.hp, atk * 5.15, 1, 'S1 next cast');
  assert.equal(u.mem.morphs.s1, 0);
  assert.equal(u.skill.charges, 0);
  quiet(h);
});

test('S1 的技能伤害打得到沉睡的敌人，她的普通攻击打不到；卡尔顿的随机撞击伤害得到沉睡单位（PRTS 备注，round 109）', () => {
  const { h, u } = field({ skill: 0, mod: MOD });
  const sleeper = foe(h, 10, 4, { res: 0, hp: 200000 });
  h.b._buildEnemyIndex();
  h.b.applyStatus(sleeper, 'sleep', { duration: 60, source: null });
  assert.ok(sleeper.findBuff('sleep'));
  const hp0 = sleeper.hp;
  h.run(2);
  assert.equal(sleeper.hp, hp0, 'a sleeper is no target of her normal attacks');
  assert.equal(u.stats.attacks, 0);
  u.skill.gainSp(9999, 'test');
  assert.equal(u.skill.activate('test'), true);
  assert.ok(sleeper.hp < hp0, 'S1 hits the sleeper');
  // a 卡尔顿 knocked out beside the sleeper: its random crash (随机撞击) hurts the sleeper too
  killAt(h, 11, 4);
  h.run(0.12);
  const g = ghosts(u).find((x) => x.tileR === 11 && x.tileC === 4);
  assert.ok(g);
  const hp1 = sleeper.hp;
  h.b.kill(g, null);
  h.run(0.25);
  const crash = h.hooks.damaged.filter((c) => c.target === sleeper && c.dmg?.tags?.includes('morphs:crash'));
  assert.ok(crash.length >= 1 && sleeper.hp < hp1, 'the crash damages the sleeper');
  quiet(h);
});

test('S2 沉睡变为噩梦，优先打噩梦，醒来溅射，进入时多一个卡尔顿', () => {
  const { h, u } = field({ skill: 1 });
  const bb = V31.backups.units[CHAR].forms['2/60/7/3'].skills.find((s) => s.skillId === 'skchr_morphs_2').bb;
  assert.equal(bb['attack@sleep_prob'], 0.2);
  assert.equal(bb['attack@sleep'], 3.5);
  killAt(h, 9, 3);
  h.run(0.12);
  const g = ghosts(u)[0];
  assert.ok(g);
  u.skill.gainSp(9999, 'test');
  assert.equal(u.skill.activate('test'), true);
  approx(u.s.atk, u.base.atk * (1 + bb.atk), 1, 'S2 atk');
  approx(u.s.aspd, u.base.aspd + bb.attack_speed, 1, 'S2 aspd');
  const orig = h.b.rng.chance;
  h.b.rng.chance = (p) => (p >= 0.2 ? true : orig(p));
  const sleeper = foe(h, 10, 6, { res: 0 });
  const near = foe(h, 10, 4, { res: 0 });
  const neighbor = foe(h, 10, 7, { res: 0 });
  h.b.dealDamage(g, sleeper, { amount: 40, type: 'arts' });
  assert.ok(sleeper.findBuff('sleep'));
  assert.ok(sleeper.buffs.some((b) => String(b.key).startsWith('morphs:nightmare')));
  h.b._buildEnemyIndex();
  u.atkCd = 99;
  const nAtk = h.hooks.attack.length;
  assert.equal(h.b.forceAttack(u), true);
  const volley = h.hooks.attack.slice(nAtk).find((c) => c.attacker === u);
  assert.equal(volley.targets[0], sleeper);
  assert.ok(volley.targets.includes(near));
  assert.equal(volley.targets.includes(neighbor), false);
  const n0 = h.hooks.damaged.length;
  h.run(0.4);
  const hers = h.hooks.damaged.slice(n0).filter((c) => c.source === u && c.target && c.target.side === 'enemy');
  assert.ok(hers.some((c) => c.target === near));
  assert.equal(hers.some((c) => c.target === neighbor), false);
  h.b.applyStatus(u, 'stun', { duration: 30, source: u });
  h.run(0.12);
  assert.ok(ghosts(u).some((x) => x.tileR === 10 && x.tileC === 6));
  const mark = h.hooks.damaged.length;
  h.run(4);
  const wake = h.hooks.damaged.slice(mark).filter((c) => c.target === neighbor && c.dmg?.tags?.includes('morphs:wake'));
  assert.ok(wake.length >= 1);
  approx(wake[0].amount, u.s.atk * bb['attack@wake_atk_scale'], 1, 'wake splash');
  quiet(h);
});

test('S3 开场召唤不超过提高后的上限，溅射，伤害转移，模组倍率与穿透，部署击倒卡尔顿', () => {
  const { h, u } = field({ skill: 2, mod: MOD });
  assert.ok(!u.profile.hitSleep, 'S3 attacks sleeping enemies only during the skill');
  u.skill.gainSp(9999, 'test');
  assert.equal(u.skill.activate('test'), true);
  assert.equal(u.profile.hitSleep, true);
  assert.equal(ghosts(u).length, 4);
  assert.equal(u.skill.active, true);
  const list = ghosts(u);
  const low = list[0];
  const high = list[1];
  low.hp = 1000;
  high.hp = high.s.maxHp;
  const foeSrc = foe(h, 9, 5, { atk: 1000, res: 0 });
  const hp0 = u.hp;
  h.b.dealDamage(foeSrc, u, { amount: 1000, type: 'arts' });
  approx(hp0 - u.hp, 80, 1, 'she keeps 10%');
  approx(1000 - low.hp, 720, 1, 'lowest 卡尔顿 takes 90%');
  assert.equal(high.hp, high.s.maxHp);
  const main = foe(h, 10, 6, { res: 0 });
  const neighbor = foe(h, 10, 7, { res: 0 });
  u.atkCd = 99;
  const n0 = h.hooks.damaged.length;
  assert.equal(h.b.forceAttack(u, [main]), true);
  h.run(0.4);
  const splash = h.hooks.damaged.slice(n0).filter((c) => c.target === neighbor && c.dmg?.tags?.includes('morphs:s3splash'));
  assert.ok(splash.length >= 1);
  approx(splash[0].amount, u.s.atk * 1.05, 1, 'S3 splash');
  quiet(h);

  const modBattle = field({ skill: 2, mod: MOD, row: 10, col: 3, seed: 2 });
  const mu = modBattle.u;
  assert.equal(mu.base.atk, 726);
  killAt(modBattle.h, 10, 4);
  modBattle.h.run(0.12);
  const summoned = ghosts(mu)[0];
  assert.ok(summoned);
  assert.deepEqual([summoned.tileR, summoned.tileC], [10, 4]);
  const victim = foe(modBattle.h, 10, 6, { res: 10, hp: 200000 });
  modBattle.h.b.dealDamage(summoned, victim, { amount: 10, type: 'arts' });
  assert.equal(victim.mem.morphsPen[mu.id], 1);
  victim.blockedBy = summoned;
  const before = victim.hp;
  modBattle.h.b.dealDamage(mu, victim, { amount: mu.s.atk, type: 'arts' });
  const penRes = Math.max(0, 10 - 1.2);
  const expected = mu.s.atk * 1.15 * (1 - penRes / 100);
  approx(before - victim.hp, expected, 1, 'trait ×1.15 and one pen stack');
  const beside = foe(modBattle.h, 11, 4, { res: 0, hp: 200000 });
  modBattle.h.b.kill(summoned, null);
  modBattle.h.run(0.25);
  const crashHits = modBattle.h.hooks.damaged.filter((c) => c.target === beside && c.dmg?.tags?.includes('morphs:crash'));
  assert.ok(crashHits.length >= 1);
  approx(crashHits[0].amount, mu.s.atk * 0.19, 1, 'module crash');
  quiet(modBattle.h);

  const dep = field({ skill: 2, seed: 3 });
  killAt(dep.h, 10, 5);
  dep.h.run(0.12);
  const standing = ghosts(dep.u)[0];
  assert.ok(standing);
  const cid = otherChess();
  const op = dep.h.b.spawnOperator('p1', cid, standing.tileR, standing.tileC);
  assert.ok(op);
  assert.equal(standing.alive, false);
  assert.equal(op.tileR, 10);
  assert.equal(op.tileC, 5);
  assert.equal(dep.h.b.unitAt(10, 5), op);
  quiet(dep.h);

  const held = field({ skill: 0, seed: 4 });
  killAt(held.h, 10, 5);
  held.h.run(0.12);
  const kept = ghosts(held.u)[0];
  assert.equal(held.h.b.spawnOperator('p1', cid, kept.tileR, kept.tileC), null);
  assert.equal(kept.alive, true);
  quiet(held.h);
});
