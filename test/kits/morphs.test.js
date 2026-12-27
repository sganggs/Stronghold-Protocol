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

test('S1 是 49 帧的施放：第 17 帧出伤，期间不普攻、不回技力；倍率 ×(1+0.15×层)；打到的卡尔顿必定重生并计层（方舟测评#80、PRTS）', () => {
  const { h, u } = field({ skill: 0 });
  killAt(h, 10, 5);
  h.run(0.12);
  const g = ghosts(u)[0];
  assert.ok(g);
  const tank = foe(h, 10, 4, { res: 0, hp: 500000 });
  // The enemy index is rebuilt at the start of the ally phase. A foe spawned after the last tick is not in it yet.
  h.b._buildEnemyIndex();
  const atk = u.s.atk;
  u.skill.gainSp(9999, 'test');
  assert.equal(u.skill.charges, 2);
  const s1Hits = () => h.hooks.damaged.filter((c) => c.target === tank && c.dmg?.tags?.includes('morphs:s1'));
  const attacks0 = u.stats.attacks;
  assert.equal(u.skill.activate('test'), true);
  assert.equal(s1Hits().length, 0, 'nothing at the press');
  assert.ok(u.skill.cast && u.skill.active, 'the cast clip runs');
  assert.equal(u.skill.activate('test'), false, 'no second cast inside the clip');
  // activated between two steps: the next step runs the press frame's phases (frame 0), so step k is frame k - 1
  h.step(17);
  assert.equal(s1Hits().length, 0, 'frames 0–16: no damage yet');
  h.step(1);
  assert.equal(s1Hits().length, 1, 'frame 17: the hit');
  approx(s1Hits()[0].amount, atk * 5, 1, 'S1 base, no stack');
  // 1697 HP < 5 × ATK: lethal, but 「被莫菲丝击倒则必定重生」 — the same 卡尔顿 at full HP, one stack for the next cast
  assert.equal(g.alive, true);
  assert.equal(g.hp, g.s.maxHp);
  assert.equal(u.mem.morphs.s1, 1);
  const sp0 = u.skill.sp;
  h.step(31);   // frame 48 of the clip
  assert.ok(u.skill.cast, 'still casting on frame 48');
  assert.equal(u.skill.sp, sp0, 'no SP inside the clip');
  assert.equal(u.stats.attacks, attacks0, 'no attack inside the clip');
  h.step(1);    // frame 49: the clip is over
  assert.equal(u.skill.cast, null);
  assert.equal(u.skill.active, false);
  assert.equal(u.skill.charges, 1);
  assert.equal(u.skill.activate('test'), true);
  h.step(18);
  assert.equal(s1Hits().length, 2);
  approx(s1Hits()[1].amount, atk * 5 * 1.15, 1, 'one stack: × 1.15 on the 500 %');
  assert.equal(u.mem.morphs.s1, 1, 'the second cast spent its stack, its own rebirth gave the next one');
  quiet(h);
});

test('S1 打谁在开始施放时就定下：之后走出范围的照样命中，走进来的不算（客户端 `_selectTargetTiming` 0，DESIGN §37.547）', () => {
  const { h, u } = field({ skill: 0 });
  u.atkCd = 99;
  const a = foe(h, 10, 4), b = foe(h, 10, 0);
  h.step();
  u.skill.gainSp(9999, 'test');
  assert.ok(u.skill.activate('test'));
  h.step(3);
  a.x = 0; b.x = 4;
  h.run(1);
  const hit = (e) => h.hooksOf('damaged').some((x) => x.target === e && x.dmg.tags?.includes('morphs:s1'));
  assert.ok(hit(a));
  assert.ok(!hit(b));
  quiet(h);
});

test('S1 的施放被晕眩打断时不出伤，技能照常结束', () => {
  const { h, u } = field({ skill: 0 });
  const tank = foe(h, 10, 4, { res: 0, hp: 500000 });
  h.b._buildEnemyIndex();
  u.skill.gainSp(9999, 'test');
  assert.equal(u.skill.activate('test'), true);
  h.step(5);
  h.b.applyStatus(u, 'stun', { duration: 1, source: u });
  h.step(20);
  assert.equal(h.hooks.damaged.filter((c) => c.target === tank && c.dmg?.tags?.includes('morphs:s1')).length, 0,
    'a stun before frame 17 loses the hit [ASSUMED]');
  h.run(1.5);
  assert.equal(u.skill.cast, null);
  assert.equal(u.skill.charges, 1);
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
  h.step(18);
  assert.ok(sleeper.hp < hp0, 'S1 hits the sleeper');
  h.run(1.2);
  // a 卡尔顿 knocked out beside the sleeper: its random crash (随机撞击) hurts the sleeper too
  killAt(h, 11, 4);
  h.run(0.12);
  const g = ghosts(u).find((x) => x.tileR === 11 && x.tileC === 4);
  assert.ok(g);
  const hp1 = sleeper.hp;
  const n0 = h.hooks.damaged.length;
  h.b.kill(g, null);
  h.run(0.6);
  const crash = h.hooks.damaged.slice(n0).filter((c) => c.target === sleeper && c.dmg?.tags?.includes('morphs:crash'));
  assert.ok(crash.length >= 1 && sleeper.hp < hp1, 'the crash damages the sleeper');
  quiet(h);
});

test('S2 沉睡变为噩梦（只是无法行动：可受伤、可阻挡），固定 6 秒或受 40% 最大生命伤害惊醒，惊醒按进入时攻击力溅射半径 1.0；优先打噩梦，进入时多一个卡尔顿', () => {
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
  h.begun(u);
  approx(u.s.atk, u.base.atk * (1 + bb.atk), 1, 'S2 atk');
  approx(u.s.aspd, u.base.aspd + bb.attack_speed, 1, 'S2 aspd');
  const orig = h.b.rng.chance;
  h.b.rng.chance = (p) => (p >= 0.2 ? true : orig(p));
  const sleeper = foe(h, 10, 6, { res: 0, hp: 100000 });
  const near = foe(h, 10, 4, { res: 0 });
  const neighbor = foe(h, 10, 7, { res: 0 });
  const far = foe(h, 10, 8, { res: 0 });
  h.b.dealDamage(g, sleeper, { amount: 40, type: 'arts' });
  // 噩梦 instead of the sleep: 无法行动 only (PRTS 异常组合 NIGHTMARE), so not 无敌 and blockable
  assert.equal(sleeper.findBuff('sleep'), null, 'the sleep became the 噩梦');
  const night = sleeper.buffs.find((b) => String(b.key).startsWith('morphs:nightmare'));
  assert.ok(night);
  approx(night.timeLeft, 6, 1e-6, 'a fixed 6 s, whatever the sleep');
  assert.equal(sleeper.s.flags.nightmare, true);
  assert.equal(sleeper.s.flags.stun, true, '无法行动');
  assert.ok(!sleeper.s.flags.sleep && !sleeper.s.flags.invulnerable && !sleeper.s.flags.unblockable);
  assert.equal(h.b.applyStatus(sleeper, 'sleep', { duration: 5, source: null }), false, 'no sleep inside a 噩梦');
  h.b._buildEnemyIndex();
  u.atkCd = 99;
  const nAtk = h.hooks.attack.length;
  assert.equal(h.b.forceAttack(u), true);
  const volley = h.hooks.attack.slice(nAtk).find((c) => c.attacker === u);
  assert.equal(volley.targets[0], sleeper);
  assert.ok(volley.targets.includes(near));
  assert.equal(volley.targets.includes(neighbor), false);
  // the 噩梦 summon lands on its tile
  h.b.applyStatus(u, 'stun', { duration: 30, source: u });
  h.run(0.12);
  assert.ok(ghosts(u).some((x) => x.tileR === 10 && x.tileC === 6));
  // anyone's damage counts; 40 % of the max HP it had on entering wakes it, the wake hits radius 1.0 at 300 % of the
  // ATK she had then (her ATK changes meanwhile: the recorded one is used)
  const atkThen = night.data.atk;
  approx(atkThen, u.base.atk * (1 + bb.atk), 1);
  h.b.addBuff(u, { key: 'test:atk', mods: { atkPct: 1 } });
  // from here no 20 % sleep (the wake's own damage would put the sleeper to sleep again: her damage, S2 still on)
  h.b.rng.chance = (p) => (p >= 0.2 ? false : orig(p));
  const mark = h.hooks.damaged.length;
  h.b.dealDamage(near, sleeper, { amount: 39000, type: 'true' });
  assert.ok(sleeper.buffs.some((b) => String(b.key).startsWith('morphs:nightmare')), '39 %: still asleep');
  h.b.dealDamage(near, sleeper, { amount: 1000, type: 'true' });
  assert.equal(sleeper.buffs.some((b) => String(b.key).startsWith('morphs:nightmare')), false, '40 %: awake');
  const wake = h.hooks.damaged.slice(mark).filter((c) => c.dmg?.tags?.includes('morphs:wake'));
  assert.ok(wake.some((c) => c.target === neighbor), 'radius 1.0 reaches the next tile');
  assert.equal(wake.some((c) => c.target === far), false, 'two tiles away is outside radius 1.0');
  approx(wake.find((c) => c.target === neighbor).amount, atkThen * bb['attack@wake_atk_scale'], 1, 'wake at the recorded ATK');
  // a 噩梦 nobody hits ends after its 6 s, with its wake
  const second = foe(h, 11, 8, { res: 0, hp: 100000 });
  h.b.applyStatus(second, 'sleep', { duration: 1, source: u });
  assert.ok(second.buffs.some((b) => String(b.key).startsWith('morphs:nightmare')));
  const mark2 = h.hooks.damaged.length;
  h.run(5.9);
  assert.ok(second.buffs.some((b) => String(b.key).startsWith('morphs:nightmare')), 'still on at 5.9 s');
  h.run(0.2);
  assert.equal(second.buffs.some((b) => String(b.key).startsWith('morphs:nightmare')), false, 'off after 6 s');
  assert.ok(h.hooks.damaged.slice(mark2).some((c) => c.target === second && c.dmg?.tags?.includes('morphs:wake')));
  h.b.rng.chance = orig;
  quiet(h);
});

test('S3 开场召唤不超过提高后的上限，溅射，伤害转移，模组倍率与穿透，部署击倒卡尔顿', () => {
  const { h, u } = field({ skill: 2, mod: MOD });
  assert.ok(!u.profile.hitSleep, 'S3 attacks sleeping enemies only during the skill');
  u.skill.gainSp(9999, 'test');
  assert.equal(u.skill.activate('test'), true);
  h.begun(u);
  assert.equal(u.profile.hitSleep, true);
  // the opening summons: 4 frames after the cast, then one every 3 frames (方舟测评#80 11:57)
  assert.equal(ghosts(u).length, 0);
  h.step(5);
  assert.equal(ghosts(u).length, 1);
  h.step(3);
  assert.equal(ghosts(u).length, 2);
  h.step(6);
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
  modBattle.h.run(0.8);
  const crashHits = modBattle.h.hooks.damaged.filter((c) => (c.target === beside || c.target === victim) && c.dmg?.tags?.includes('morphs:crash'));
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

test('卡尔顿：禁疗、能打沉睡；堆叠回满血、挡 2、每次攻击多一段法伤；致命伤先掷重生（同一只回满血，莫菲丝打的必定），失败则降级或被击倒；三者都计 S1 层（PRTS 备注）', () => {
  const { h, u } = field({ skill: 0 });
  for (const [r, c] of [[10, 5], [10, 4], [9, 4], [11, 4]]) {
    killAt(h, r, c);
    h.run(0.2);
  }
  assert.equal(ghosts(u).length, 4);
  const g = ghosts(u).find((x) => x.tileR === 10 && x.tileC === 4);
  assert.ok(g.s.flags.noHeal, '持有禁疗');
  assert.equal(g.profile.hitSleep, true, '可以攻击沉睡的单位');
  // past the cap: one 卡尔顿 stacks — the lowest HP — at full HP, block 2
  g.hp = 100;
  killAt(h, 10, 6);
  h.run(0.2);
  assert.equal(ghosts(u).length, 4);
  assert.equal(g.mem.morphsStacks, 1);
  assert.equal(g.hp, g.s.maxHp, '成功堆叠时立刻回复全部生命值');
  assert.equal(g.s.blockCnt, 2);
  // a stacked 卡尔顿 hits twice: its attack and one more melee arts hit
  const tgt = foe(h, 10, 3, { res: 0, hp: 200000 });
  h.b._buildEnemyIndex();
  const n0 = h.hooks.damaged.length;
  g.atkCd = 99;
  assert.equal(h.b.forceAttack(g, [tgt]), true);
  h.run(0.05);
  const hits = h.hooks.damaged.slice(n0).filter((c) => c.source === g && c.target === tgt);
  assert.equal(hits.length, 2);
  assert.ok(hits.some((c) => c.dmg?.tags?.includes('morphs:double')));
  const orig = h.b.rng.chance;
  const roll = (ok) => { h.b.rng.chance = (p) => (Math.abs(p - 0.68) < 1e-9 ? ok : orig(p)); };
  // an enemy's lethal hit, no rebirth: the stacked one turns back (降级) at full HP — not knocked out
  const s1a = u.mem.morphs.s1;
  roll(false);
  h.b.dealDamage(tgt, g, { amount: 99999, type: 'true' });
  assert.equal(g.alive, true);
  assert.equal(g.mem.morphsStacks, 0);
  assert.equal(g.s.blockCnt, 1);
  assert.equal(g.hp, g.s.maxHp);
  assert.equal(u.mem.morphs.s1, s1a + 1, '降级 counts for S1');
  // the rebirth roll succeeds: the same 卡尔顿 at full HP
  roll(true);
  h.b.dealDamage(tgt, g, { amount: 99999, type: 'true' });
  assert.equal(g.alive, true);
  assert.equal(g.hp, g.s.maxHp);
  assert.equal(u.mem.morphs.s1, s1a + 2, 'a rebirth counts for S1');
  // 莫菲丝's own lethal damage: always a rebirth (no roll)
  roll(false);
  h.b.dealDamage(u, g, { amount: 99999, type: 'true' });
  assert.equal(g.alive, true);
  assert.equal(u.mem.morphs.s1, s1a + 3);
  // the roll fails on a normal one: knocked out
  h.b.dealDamage(tgt, g, { amount: 99999, type: 'true' });
  assert.equal(g.alive, false);
  assert.equal(u.mem.morphs.s1, Math.min(5, s1a + 4));
  h.b.rng.chance = orig;
  quiet(h);
});

test('随机撞击：弹道速度 3.0 打周围 12 格的随机敌人，每次伤害给一层圆舞曲；部署强制击倒撞两次（PRTS 备注）', () => {
  const { h, u } = field({ skill: 2, mod: MOD });
  killAt(h, 10, 4);
  h.run(0.12);
  const g = ghosts(u).find((x) => x.tileR === 10 && x.tileC === 4);
  assert.ok(g);
  const inReach = foe(h, 10, 6, { res: 0, hp: 200000 });   // two tiles: inside the 12
  const outside = foe(h, 10, 7, { res: 0, hp: 200000 });   // three tiles: outside
  h.b._buildEnemyIndex();
  const crashes = (t, from = 0) => h.hooks.damaged.slice(from).filter((c) => c.target === t && c.dmg?.tags?.includes('morphs:crash'));
  const n0 = h.hooks.damaged.length;
  h.b.kill(g, null);
  assert.equal(h.b.projectiles.list.filter((p) => p.source === u).length, 1, 'one crash projectile');
  h.run(0.6);
  assert.equal(crashes(inReach, n0).length, 0, 'still flying: 2 tiles at 3.0/s is 0.67 s');
  h.run(1);
  assert.equal(crashes(inReach, n0).length, 5, 'every 0.1 s for 0.5 s');
  assert.equal(crashes(outside, n0).length, 0);
  assert.equal(inReach.mem.morphsPen[u.id], 5, 'each crash damage gives one 【圆舞曲】');
  // forced knock-out: an operator deployed on a 卡尔顿 (S3) crashes twice
  killAt(h, 11, 4);
  h.run(0.2);
  const k = ghosts(u).find((x) => x.tileR === 11 && x.tileC === 4);
  assert.ok(k);
  foe(h, 11, 5, { res: 0, hp: 200000 });
  h.b._buildEnemyIndex();
  const before = h.b.projectiles.list.filter((p) => p.source === u).length;
  const op = h.b.spawnOperator('p1', otherChess(), 11, 4);
  assert.ok(op);
  assert.equal(k.alive, false);
  assert.equal(h.b.projectiles.list.filter((p) => p.source === u).length - before, 2, '被强制击倒时触发两次随机撞击');
  quiet(h);
});

test('随机撞击的范围是卡尔顿所在格加周围 12 格，按敌人的受击区域是否碰到这些格子算（x-1，MorphsGhostDeadSelector）', () => {
  /** The enemy at (row, col), alone on the field with a 卡尔顿 knocked out on (10, 4): is it crashed into? */
  const crashed = (row, col, hitArea = null) => {
    const { h, u } = field({ skill: 2, mod: MOD });
    killAt(h, 10, 4);
    h.run(0.12);
    const g = ghosts(u).find((x) => x.tileR === 10 && x.tileC === 4);
    const e = foe(h, row, col, { hp: 200000 });
    e.x = col; e.y = row;
    if (hitArea) e.hitArea = hitArea;
    h.b._buildEnemyIndex();
    h.b.kill(g, null);
    const shots = h.b.projectiles.list.filter((p) => p.source === u);
    assert.ok(shots.every((p) => p.target === e));
    quiet(h);
    return shots.length;
  };
  assert.equal(crashed(10, 4), 1, 'its own tile');
  assert.equal(crashed(11, 5), 1, 'a diagonal neighbour');
  assert.equal(crashed(12, 4), 1, 'two tiles away');
  assert.equal(crashed(12, 5), 0, 'a knight\'s move away');
  assert.equal(crashed(10, 6.55), 1, 'centre on the third tile, its 0.1 circle over the edge of the second');
  assert.equal(crashed(10, 6.65), 0, 'past the edge by more than 0.1');
  assert.equal(crashed(12, 8, { w: 4.95, h: 2.95, dx: 0, dy: 1 }), 0, 'a huge body on tiles (12–14, 6–10): none of the 13');
  assert.equal(crashed(9, 8, { w: 4.95, h: 2.95, dx: 0, dy: 1 }), 1, 'on (9–11, 6–10): it covers (10, 6), its centre 4 tiles away');
});

test('随机撞击：「假想敌：械」的受击区域盖住卡尔顿所在格就是候选，盖住几格都只算一次（GitHub #1130）', () => {
  // board (row, col) of the 整备区; the Hidden Core field is 7 rows below: 莫菲丝 (12, 5), 铁钳号·原型机 (11, 7), 械 (10, 10)
  const h = makeBattle({
    seed: 1, kind: 'hidden', stageId: 'act3autochess_m05', round: 15, autoFinish: false, data: new DataSource(V31),
    units: [
      { uid: 1, diy: { slot: SLOT[6], charId: CHAR, skillIndex: 2, uniEquipId: MOD }, elite: true, row: 12, col: 5, dir: 'RIGHT', carryState: { sp: 999 } },
      { uid: 2, chessId: 'chess_char_4_15_b', row: 11, col: 6 },
      { uid: 3, kind: 'token', tokenId: 'token_10027_ironmn_pile3', ownerUid: 2, row: 11, col: 7, dir: 'LEFT' },
    ],
  });
  h.step();
  const u = h.unit(1);
  assert.deepEqual([u.tileR, u.tileC], [5, 5]);
  const boss = h.spawn('enemy_9029_acfnc_2', { pos: [3, 10], route: { motion: 'WALK', start: [3, 10], end: [3, 10], steps: [{ t: 'wait', s: 999 }] } });
  assert.deepEqual(boss.hitArea, { w: 4.95, h: 2.95, dx: 0, dy: 1 }, 'field rows 3–5 × cols 8–12');
  assert.ok(h.runUntil(() => u.skill.active, 10), 'S3: her range reaches (11, 8)');
  killAt(h, 4, 8);
  h.run(0.12);
  const g = ghosts(u).find((x) => x.tileR === 4 && x.tileC === 8);
  assert.ok(g, 'a 卡尔顿 on (11, 8)');
  assert.deepEqual(h.b.allyUnits.filter((x) => x.defId === 'token_10027_ironmn_pile3').map((x) => [x.tileR, x.tileC, x.alive]), [[4, 7, true]]);
  h.b._buildEnemyIndex();
  const drawn = [];
  const pick = h.b.rng.pick;
  h.b.rng.pick = function (list) { drawn.push([...list]); return pick.call(this, list); };
  h.b.kill(g, null);
  h.b.rng.pick = pick;
  assert.equal(drawn.length, 1, 'one crash');
  assert.equal(drawn[0].filter((e) => e === boss).length, 1, '械 is drawn from, listed once');
  quiet(h);
});

test('随机撞击的持续伤害不叠加：第二次撞击在第一次持续中到达时重新计时（方舟测评#80 6:47）', () => {
  const { h, u } = field({ skill: 0 });
  killAt(h, 10, 4);
  killAt(h, 10, 5);
  h.run(0.25);
  const far = ghosts(u).find((x) => x.tileR === 10 && x.tileC === 4);
  const close = ghosts(u).find((x) => x.tileR === 10 && x.tileC === 5);
  assert.ok(far && close);
  const t = foe(h, 10, 6, { res: 0, hp: 500000 });   // the only enemy in reach of both
  h.b._buildEnemyIndex();
  const n0 = h.hooks.damaged.length;
  h.b.kill(far, null);      // 2 tiles: lands at 0.67 s
  h.run(0.5);
  h.b.kill(close, null);    // 1 tile: lands at 0.83 s, while the first DoT runs
  h.run(1.5);
  const ticks = h.hooks.damaged.slice(n0).filter((c) => c.target === t && c.dmg?.tags?.includes('morphs:crash')).length;
  assert.ok(ticks > 5 && ticks < 10, `one DoT restarted: ${ticks} ticks (not 5, not two full DoTs)`);
  quiet(h);
});
