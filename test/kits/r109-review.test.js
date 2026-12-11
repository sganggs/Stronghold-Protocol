// Round 109 (DESIGN §37.508): the owner's review after round 108 — fixes found by re-checking rounds 107–108 and by the
// stuck sweep (every selectable skill on six versions, SP full, one enemy in range: does the unit still attack?).
// File-level setGameData: run this file in its own `node --test` process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadData, resetData, getVersionData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec, chessRec } from '../helpers/battleHarness.js';
import * as enemiesMod from '../../server/sim/content/enemies.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const QUIET = Object.freeze({ warn() {}, error() {}, info() {}, log() {} });
const V31 = loadData(path.join(ROOT, 'data/versions/act3autochess-v3_1'), { log: QUIET });
const WALK = enemyRec({ key: 'enemy_walk', motion: 'WALK', hp: 1e6, def: 0, res: 0, speed: 0, atk: 0 });

after(() => { setGameData(null); resetData(); });

/** 矩 (char_4221_ju) on [10, 5] facing right with S1 selected, one immobile ground enemy on [10, 8] (in her range). */
function ju(V, chessId) {
  setGameData(V);
  const h = makeBattle({
    data: new DataSource(V), autoFinish: false, timeLimit: 60, flags: { dpPerSec: 0, dpMax: 999, startOpCooldown: 0 },
    units: [{ uid: 1, row: 10, col: 5, chessId, skillIndex: 0 }],
  });
  h.step();
  const e = h.spawn('enemy_walk', { pos: [10, 8], def: WALK });
  return { h, u: h.unit(1), e };
}

for (const id of ['chess_char_2_18_a', 'chess_char_2_18_b']) {
  test(`第三期上半 矩 S1 (${id}): with no enemy at half HP the charge waits and she keeps attacking`, () => {
    assert.equal(V31.chess[id].charId, 'char_4221_ju');
    const { h, u, e } = ju(V31, id);
    assert.equal(u.skill.id, 'skchr_ju_1');
    assert.equal(u.skill.def.skillType, 'AUTO');
    u.skill.gainSp(999);
    const charges = u.skill.charges;
    assert.ok(charges >= 1);
    const hp0 = e.hp;
    h.run(8);
    // the basic strategy cast it on her next attack, the attack found nobody at half HP, and she stood still for good
    assert.ok(u.stats.attacks >= 3, `normal attacks go on (${u.stats.attacks})`);
    assert.ok(e.hp < hp0, 'the full-HP enemy takes her normal attacks');
    assert.equal(u.skill.activations, 0, 'no cast without a target its selector accepts');
    assert.equal(u.skill.pending, false);
    assert.equal(u.skill.charges, charges, 'the charges stay');
    assert.equal(u.skill.activate('manual'), false, 'a direct activation is refused too');
    assert.deepEqual(h.b.errors, []);
  });

  test(`第三期上半 矩 S1 (${id}): once the enemy is at half HP the kept charges go on it`, () => {
    const { h, u, e } = ju(V31, id);
    u.skill.gainSp(999);
    h.run(3);
    assert.equal(u.skill.activations, 0);
    e.hp = e.s.maxHp * 0.5; // at half: 「不会选择生命值高于一半的敌人」 — exactly half is fine (`_maxHpExcludeEqual` 0)
    const hp0 = e.hp;
    h.run(4);
    assert.ok(u.skill.activations >= 1, 'S1 casts on the half-HP enemy');
    assert.ok(e.hp < hp0);
    assert.deepEqual(h.b.errors, []);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The review's other findings (Grok 4.7 re-review of rounds 107–108, each checked against the client prefab / PRTS)

const V21 = loadData(path.join(ROOT, 'data/versions/act2autochess-v2_1'), { log: QUIET });

test('第二期上半 见行者 S1: 「目标撞到高台时晕眩」 — a push stopped by a high tile stuns, one stopped by the low-ground field edge does not', () => {
  const id = Object.keys(V21.chess).find((k) => V21.chess[k].charId === 'char_4036_forcer' && k.endsWith('_a'));
  const s1 = V21.chess[id].skills.findIndex((s) => s.skillId === 'skchr_forcer_1');
  const stunOf = (rows, enemyCol) => {
    setGameData(V21);
    const h = makeBattle({
      data: new DataSource(V21), autoFinish: false, timeLimit: 30, flags: { dpPerSec: 0, dpMax: 999, startOpCooldown: 0 },
      flat: rows ? { rows } : {}, hooks: ['statusApplied'],
      units: [{ uid: 1, row: 10, col: enemyCol - 1, chessId: id, skillIndex: s1 }], // her range: her tile and the next
    });
    h.step();
    const u = h.unit(1);
    const e = h.spawn('enemy_walk', { pos: [10, enemyCol], def: enemyRec({ key: 'enemy_walk', motion: 'WALK', hp: 1e9, def: 0, res: 0, speed: 0, atk: 0, mass: 1 }) });
    assert.equal(u.skill.id, 'skchr_forcer_1');
    u.skill.gainSp(999);
    assert.ok(h.runUntil(() => u.skill.activations >= 1 && !u.skill.pending, 6), 'S1 cast and its attack made');
    h.run(0.5);
    const st = h.hooksOf('statusApplied').find((c) => c.target === e && c.status === 'stun' && c.source === u);
    assert.deepEqual(h.b.errors, []);
    return st ? st.duration : 0;
  };
  approx(stunOf({ 10: '##hrrrrhrrfrrrrrrrf##' }, 6), V21.chess[id].skills[s1].bb.stun, 'a high tile (h) right behind it');
  assert.equal(stunOf(null, 10), 0, 'the field edge (col 10 | col 11, low ground outside the rect) is no 高台');
  assert.equal(stunOf(null, 5), 0, 'open ground: no stun');
});

function approx(a, b, msg) { assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`); }

// 规程 enemies (content 'generic' + the enemy module, as test/sim/regulation-enemies.test.js)
const VE = getVersionData('act3autochess@V3_1_1');
const BIG = [];
for (let dr = -4; dr <= 4; dr++) for (let dc = -12; dc <= 12; dc++) BIG.push([dr, dc]);
const CHESS = {
  t_wall: chessRec({ id: 't_wall', profession: 'TANK', stats: { atk: 0, maxHp: 1e7, def: 0, res: 0, blockCnt: 3 }, rangeGrid: [[0, 0]], skill: null }),
  t_gun: chessRec({ id: 't_gun', profession: 'SNIPER', projectile: 'none', stats: { atk: 0, maxHp: 1e7, def: 0, res: 0, blockCnt: 0 }, rangeGrid: BIG, skill: null }),
};
const waitAt = (y, x) => ({ motion: 'WALK', start: [y, x], end: [y, x], steps: [{ t: 'wait', s: 99999 }] });
function fight(units) {
  setGameData(null);
  return makeBattle({
    content: 'generic', extraContent: [enemiesMod], seed: 1, autoFinish: false, timeLimit: 30,
    defs: { enemies: VE.enemies, chess: CHESS }, units, hooks: ['damaged'], captureNoisy: true,
  });
}
const shotsOf = (h, e) => h.hooksOf('damaged').filter((c) => c.source === e && c.dmg && !c.dmg.isAttack);
const uidOf = (h, uid) => h.allies().find((u) => u.uid === uid);

// PRTS 特殊机制 §直击: only while not blocked; along the whole row / column; the shots ignore 迷彩 (not 隐匿)
for (const key of ['enemy_1409_bdguad_2', 'enemy_1403_gunsho', 'enemy_1404_msnip']) {
  test(`${key} 直击: an ally 9 tiles down its row is shot, a 迷彩 one is shot, a 隐匿 one is not, and nothing while it is blocked`, () => {
    assert.ok(VE.enemies[key], key);
    const far = fight([{ chessId: 't_gun', row: 9, col: 0, uid: 1 }]);
    far.step(1);
    const e1 = far.spawn(key, { pos: [9, 9], route: waitAt(9, 9) });
    far.run(6);
    assert.ok(shotsOf(far, e1).some((c) => c.target === uidOf(far, 1)), `${key}: 9 tiles away (the old reach was 6)`);

    const camo = fight([{ chessId: 't_gun', row: 9, col: 6, uid: 1 }]);
    camo.step(1);
    uidOf(camo, 1).s.flags.camou = true;
    const e2 = camo.spawn(key, { pos: [9, 8], route: waitAt(9, 8) });
    camo.run(6);
    assert.ok(shotsOf(camo, e2).some((c) => c.target === uidOf(camo, 1)), `${key}: 迷彩 does not hide it`);

    const hid = fight([{ chessId: 't_gun', row: 9, col: 6, uid: 1 }]);
    hid.step(1);
    uidOf(hid, 1).s.flags.stealth = true;
    const e3 = hid.spawn(key, { pos: [9, 8], route: waitAt(9, 8) });
    hid.run(6);
    assert.equal(shotsOf(hid, e3).length, 0, `${key}: 隐匿 does`);

    const blocked = fight([{ chessId: 't_wall', row: 9, col: 6, uid: 1 }, { chessId: 't_gun', row: 9, col: 3, uid: 2 }]);
    blocked.step(1);
    const e4 = blocked.spawn(key, { pos: [9, 6], route: waitAt(9, 6) });
    blocked.step(1);
    assert.ok(e4.blockedBy, `${key}: blocked`);
    blocked.run(6);
    assert.equal(shotsOf(blocked, e4).length, 0, `${key}: no 直击 while blocked`);
    for (const h of [far, camo, hid, blocked]) assert.equal(h.b.errors.length, 0, key);
  });
}

test('马特奥的近卫 直击: the two bombs are 0.1 s apart (prefab MultiRangedAttack triggerDelta 0.1)', () => {
  const h = fight([{ chessId: 't_gun', row: 9, col: 6, uid: 1 }]);
  h.step(1);
  const e = h.spawn('enemy_1409_bdguad_2', { pos: [9, 8], route: waitAt(9, 8) });
  const times = [];
  h.b.on('damaged', (c) => { if (c.source === e && c.dmg && !c.dmg.isAttack) times.push(h.b.time); });
  h.run(6);
  assert.ok(times.length >= 2);
  assert.ok(Math.abs(times[1] - times[0] - 0.1) < 0.05, `impacts ${times.slice(0, 2).map((t) => t.toFixed(3)).join(', ')}`);
});

test('管乐家: one stack of 最终攻击 +30 every 0.5 s while unblocked (PRTS 「每0.5秒检测一次」)', () => {
  for (const key of ['enemy_1375_ltnclr', 'enemy_1375_ltnclr_2']) {
    const h = fight([]);
    h.step(0.05);
    const e = h.spawn(key, { pos: [9, 8], route: waitAt(9, 8) });
    h.run(1.02);
    const b = e.findBuff('reg:boost');
    assert.ok(b, key);
    assert.equal(b.mods.atkFinal, 2 * 30, `${key}: two stacks after one second`);
  }
});

test('元核孽生者: its first damage ends a WAIT checkpoint it stands at (EnemySkipWaitCheckPoint), and a lone stay route is no checkpoint', () => {
  setGameData(null);
  const D = getVersionData('act2autochess');
  const h = makeBattle({
    content: 'generic', extraContent: [enemiesMod], seed: 1, autoFinish: false, timeLimit: 30,
    defs: { enemies: D.enemies, chess: CHESS }, units: [],
  });
  h.step(0.05);
  const route = { motion: 'WALK', start: [9, 8], end: [9, 2], checkpoints: [{ type: 'WAIT', time: 99999, pos: [9, 8] }] };
  const e = h.spawn('enemy_1439_dslntf', { pos: [9, 8], route });
  h.run(1);
  const x0 = e.x;
  assert.ok(Math.abs(x0 - 8) < 0.05, 'waiting at its checkpoint');
  h.b.dealDamage(null, e, { amount: 1, type: 'true' });
  h.run(1);
  assert.ok(e.x < x0 - 0.5 || !e.alive, `it walks on (${x0} → ${e.x})`);
  const stay = h.spawn('enemy_1439_dslntf', { pos: [11, 8], route: waitAt(11, 8) });
  h.run(0.5);
  h.b.dealDamage(null, stay, { amount: 1, type: 'true' });
  h.run(1);
  assert.ok(stay.alive && Math.abs(stay.x - 8) < 0.05, 'a stay route keeps it there (no leak)');
  assert.equal(h.b.errors.length, 0);
});

test('第二期上半 魔王 S2 orbit per PRTS 备注: 0.9 rad/s, radius → 2.0 at 0.01 / frame; after it 1.0 rad/s, radius → 1.0, three motes at once (round 110)', () => {
  const id = Object.keys(V21.chess).find((k) => V21.chess[k].charId === 'char_4134_cetsyr' && k.endsWith('_a') && k.startsWith('chess_char_5_09'));
  const s2 = V21.chess[id].skills.findIndex((s) => s.skillId === 'skchr_cetsyr_2');
  setGameData(V21);
  const h = makeBattle({
    data: new DataSource(V21), autoFinish: false, timeLimit: 80, flags: { dpPerSec: 0, dpMax: 999, startOpCooldown: 0 },
    units: [{ uid: 1, row: 10, col: 5, chessId: id, skillIndex: s2 }],
  });
  h.step();
  const u = h.unit(1);
  assert.equal(u.skill.id, 'skchr_cetsyr_2');
  const ring = () => u.mem.cetsyrRing;
  near(ring().r, 1.15, 'talent radius');
  const p0 = ring().phase;
  h.run(2);
  near((ring().phase - p0) / 2, Math.PI / 6, 'talent: 30°/s', 0.03);
  u.skill.gainSp(999);
  assert.equal(u.skill.activate('test'), true);
  h.run(0.3); // the ring is updated on the aura pulse: start measuring after the first one
  const q0 = ring().phase, r0 = ring().r;
  h.run(1);
  near(ring().r - r0, 0.3, 'S2: +0.01 tile per frame', 0.08);
  near(ring().phase - q0, 0.9, 'S2: 0.9 rad/s', 0.08);
  h.run(3);
  near(ring().r, 2, 'S2: radius 2.0');
  u.skill.end('test');
  h.run(0.3);
  const w0 = ring().phase;
  h.run(1);
  near(ring().phase - w0, 1, 'after S2: 1.0 rad/s', 0.08);
  h.run(4);
  near(ring().r, 1, 'after S2: radius 1.0');
  assert.deepEqual(h.b.errors, []);
});

function near(a, b, msg, eps = 1e-6) { assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`); }
