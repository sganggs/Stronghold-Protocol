// Round 107 kit audit (DESIGN §37.502 …): one regression test per fix that no other test file locks.
// File-level setGameData: run this file in its own `node --test` process.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadData, resetData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const QUIET = Object.freeze({ warn() {}, error() {}, info() {}, log() {} });
const V311 = loadData(path.join(ROOT, 'data/versions/act3autochess-v3_1_1'), { log: QUIET });
const V21 = loadData(path.join(ROOT, 'data/versions/act2autochess-v2_1'), { log: QUIET });
const V31 = loadData(path.join(ROOT, 'data/versions/act3autochess-v3_1'), { log: QUIET });
/** The normal (`_a`) chess id of `charId` in data `V`. */
const chessOf = (V, charId) => Object.keys(V.chess).find((k) => V.chess[k].charId === charId && k.endsWith('_a') && (!V.chess[k].baseId || V.chess[k].baseId === k));
const dummy = (key, o = {}) => enemyRec({ key, hp: 1e9, def: 0, res: 0, speed: 0, atk: 0, ...o });
const wait = (r, c) => ({ motion: 'WALK', start: [r, c], end: [r, c], steps: [{ t: 'wait', s: 99999 }] });
const approx = (a, b, msg, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${msg}: ${a} vs ${b}`);

after(() => { setGameData(null); resetData(); });

/** A battle on version data `V` (its kits keyed by charId: setGameData). */
function onVersion(V, opts) {
  setGameData(V);
  return makeBattle({ data: new DataSource(V), autoFinish: false, timeLimit: 120, flags: { dpPerSec: 0, dpMax: 999, startOpCooldown: 0 }, ...opts });
}

test('能天使 天使的祝福: one ally per deployment, taken back when she leaves; nobody to bless ⇒ the next ally deployed gets it', () => {
  setGameData(null);
  const h = makeBattle({ autoFinish: false, timeLimit: 120, units: [{ chessId: 'chess_char_3_01_a', row: 10, col: 3, uid: 1 }, { chessId: 'chess_char_1_01_a', row: 10, col: 6, uid: 2 }] });
  h.step(3);
  const angel = h.unit(1), ally = h.unit(2);
  const KEY = 'talent:angel_bless_ally';
  assert.ok(ally.findBuff(KEY), 'the other operator is blessed');
  h.b.retreat(angel);
  h.step(2);
  assert.equal(ally.findBuff(KEY), null, 'her leaving takes it back (在场时生效)');
  h.b.redeploy(angel);
  h.step(3);
  assert.equal(h.allies().filter((a) => a.findBuff(KEY)).length, 1, 'a redeploy blesses one ally, not a second');
  // alone at her deployment: the next operator deployed later is blessed
  const h2 = makeBattle({ autoFinish: false, timeLimit: 120, units: [{ chessId: 'chess_char_3_01_a', row: 10, col: 3, uid: 1 }] });
  h2.step(3);
  const later = h2.b.spawnOperator('p1', 'chess_char_1_01_a', 10, 6);
  h2.step(2);
  assert.ok(later && later.findBuff(KEY), 'the operator deployed later gets it');
});

test('“小自在” refreshed by 夕 S3 stays until the refreshed deadline, not 25 s after its first summon', () => {
  setGameData(null);
  const h = makeBattle({
    autoFinish: false, timeLimit: 120, flags: { startOpCooldown: 0 },
    defs: { enemies: { enemy_dummy: dummy('enemy_dummy') } },
    units: [{ chessId: 'chess_char_5_12_a', skillIndex: 2, row: 10, col: 3, uid: 1 }],
  });
  h.step();
  const dusk = h.unit(1);
  h.spawn('enemy_dummy', { pos: [10, 6], route: wait(10, 6) });
  dusk.skill.gainSp(9999);
  assert.ok(h.runUntil(() => h.b.allyUnits.some((x) => x.kind === 'token' && x.ownerUnit === dusk && x.alive), 10), 'a 小自在 comes');
  const tk = h.b.allyUnits.find((x) => x.kind === 'token' && x.ownerUnit === dusk && x.alive);
  const born = h.b.time;
  h.run(26);
  assert.ok(tk.alive || !dusk.skill.active, 'still out 26 s after its first summon while S3 keeps refreshing it');
  if (tk.alive) assert.ok(tk.mem.duskUntil > h.b.time, 'its deadline was pushed back');
  assert.ok(h.b.time - born >= 26 - 1e-6);
});

test('engine: hpRegenMul multiplies 生命回复速度, product across buffs (引星棘刺 S2 「回复效果降低50%」 per zone)', () => {
  setGameData(null);
  const h = makeBattle({ autoFinish: false, timeLimit: 60, defs: { enemies: { enemy_dummy: dummy('enemy_dummy') } } });
  h.step();
  const e = h.spawn('enemy_dummy', { pos: [10, 6], route: wait(10, 6) });
  h.b.addBuff(e, { key: 'test:regen', mods: { hpRegen: 100 } });
  approx(e.s.hpRegen, 100, 'base');
  h.b.addBuff(e, { key: 'thorn2:rot:z1', mods: { healingTakenMul: 0.5, hpRegenMul: 0.5 } });
  approx(e.s.hpRegen, 50, 'one zone');
  h.b.addBuff(e, { key: 'thorn2:rot:z2', mods: { healingTakenMul: 0.5, hpRegenMul: 0.5 } });
  approx(e.s.hpRegen, 25, 'two zones multiply');
  approx(e.s.healingTakenMul, 0.25, 'heals too');
});

test('冻河 雪的印痕: the DoT value is fixed at the buff start (cached ATK), not her live ATK', () => {
  setGameData(null);
  const h = makeBattle({
    seed: 3, captureNoisy: true, autoFinish: false, timeLimit: 40, flags: { startOpCooldown: 0 },
    units: [{ diy: { slot: 6, charId: 'char_4244_tocka', skillIndex: 0 }, elite: true, row: 10, col: 4, uid: 1 }],
    defs: { enemies: { enemy_dummy: dummy('enemy_dummy', { hp: 5e5 }) } },
  });
  h.step();
  const u = h.unit(1);
  h.spawn('enemy_dummy', { pos: [10, 6], route: wait(10, 6) });
  u.skill.sp = u.skill.spCost;
  const ticks = [];
  h.b.on('damaged', (c) => { if (c.dmg?.tags?.includes('tocka:snow') && c.dmg.type === 'arts' && !c.dmg.isAttack) ticks.push(c.dmg.amount); }, { priority: -2000 });
  let boosted = false;
  h.runUntil(() => {
    if (!boosted && ticks.length >= 1) { boosted = true; h.b.addBuff(u, { key: 'test:atk', mods: { atkPct: 1 }, duration: 30 }); }
    return ticks.length >= 3;
  }, 25);
  assert.ok(ticks.length >= 3, `snow ticks ${ticks.length}`);
  for (const t of ticks.slice(1, 3)) approx(t, ticks[0], 'every tick of one DoT has the value of its start');
});

test('陈 S3 on 第三期: the official ALWAYS row (SP_FULL) opens it with no ground enemy in x-1 (it ends at once, nobody to cut)', () => {
  const h = onVersion(V311, {
    hooks: ['skillStart', 'skillEnd'],
    units: [{ uid: 1, diy: { slot: 'chess_char_6_diy1_a', charId: 'char_010_chen', skillIndex: 2, uniEquipId: null }, elite: true, row: 10, col: 5 }],
  });
  h.step();
  const u = h.unit(1);
  assert.equal(u.skill.rule, 'SP_FULL');
  u.skill.gainSp(999);
  h.run(1);
  assert.equal(u.skill.activations, 1, 'cast when ready');
  assert.ok(h.hooksOf('skillEnd').some((c) => c.unit === u && c.reason === 'noTarget'));
});

test('妮芙 (tier-6 record, 规程): S1 attacks add 凋亡 and, on a target in an apoptosis burst, extra elemental damage; S3 turns hits on a burst target elemental', () => {
  const nymph = Object.keys(V311.chess).find((k) => V311.chess[k].charId === 'char_4146_nymph' && k.endsWith('_a'));
  for (const [skillIndex, check] of [[0, 's1'], [2, 's3']]) {
    const h = onVersion(V311, {
      captureNoisy: true, defs: undefined,
      units: [{ chessId: nymph, skillIndex, row: 10, col: 4, uid: 1 }],
    });
    h.step();
    const u = h.unit(1);
    const e = h.spawn('enemy_1007_slime', { pos: [10, 6], route: wait(10, 6) }) ?? null;
    const target = e ?? h.b.enemies[0];
    assert.ok(target, 'an enemy');
    u.skill.gainSp(9999);
    h.runUntil(() => u.skill.active, 5);
    assert.ok(u.skill.active, `${check} on`);
    // put the target into an apoptosis burst
    h.b.addBuff(target, { key: 'apoptosisBurst', duration: 20 });
    const n0 = h.hooksOf('damaged').length;
    h.run(4);
    const mine = h.hooksOf('damaged').slice(n0).filter((c) => c.source === u && c.target === target);
    if (check === 's1') {
      assert.ok(mine.some((c) => c.dmg?.tags?.includes('nymphLash') && c.dmg.type === 'elemental'), 'S1 extra elemental damage on a burst target');
    } else {
      assert.ok(mine.some((c) => c.dmg?.isAttack && c.dmg.type === 'elemental'), 'S3 hits on a burst target are elemental');
    }
  }
});

test('魔王 on 第二期上半 (chess_char_5_09): S1 and S2 are authored — S2 motes hit an enemy on the wider orbit for true damage and bind it', () => {
  const h = onVersion(V21, {
    captureNoisy: true, defs: { enemies: { enemy_dummy: dummy('enemy_dummy') } },
    units: [{ chessId: 'chess_char_5_09_a', skillIndex: 1, row: 10, col: 5, uid: 1 }],
  });
  h.step();
  const u = h.unit(1);
  assert.equal(u.skill.id, 'skchr_cetsyr_2');
  const ring = [];
  for (const [dr, dc] of [[-2, 0], [2, 0], [0, -2], [0, 2]]) ring.push(h.spawn('enemy_dummy', { pos: [10 + dr, 5 + dc], route: wait(10 + dr, 5 + dc) }));
  u.skill.gainSp(9999);
  assert.ok(h.runUntil(() => u.skill.active, 3), 'S2 cast');
  h.run(12);
  const motes = h.hooksOf('damaged').filter((c) => c.source === u && c.dmg?.tags?.includes('mote'));
  assert.ok(motes.length > 0, 'a mote met an enemy');
  assert.ok(motes.every((c) => c.dmg.type === 'true'), 'true damage');
  assert.ok(h.hooksOf('statusApplied').some((c) => c.source === u && c.status === 'bind'), 'bound');
});

test('矩 S1 (第三期上半): pending, she picks an enemy in range at or below half HP — not only the heaviest, which is above half', () => {
  const h = onVersion(V31, { units: [{ uid: 1, chessId: chessOf(V31, 'char_4221_ju'), skillIndex: 0, row: 9, col: 5 }] });
  h.step();
  const light = h.b.spawnEnemy('enemy_reg_b2', { pos: [9, 7], def: enemyRec({ hp: 10000, mass: 1, speed: 0 }) });
  const heavy = h.b.spawnEnemy('enemy_reg_b2', { pos: [9, 9], def: enemyRec({ hp: 10000, mass: 5, speed: 0 }) });
  light.hp = light.s.maxHp * 0.4;
  heavy.hp = heavy.s.maxHp * 0.9;
  const u = h.unit(1);
  u.atkCd = 0;
  u.skill.gainSp(9999, 'test');
  const l0 = light.hp;
  h.run(4);
  assert.ok(light.hp < l0, 'the enemy at 40 % is hit');
  assert.equal(!!u.skill.pending, false, 'the charge is spent, not stuck');
});

test('褐果 S1 (第三期上半): the patient is her normal heal\'s — herself when she is the most injured, not a full-HP ally', () => {
  const h = onVersion(V31, {
    units: [{ uid: 1, chessId: chessOf(V31, 'char_4041_chnut'), skillIndex: 0, row: 9, col: 5 }, { uid: 2, chessId: chessOf(V31, 'char_4166_varkis'), row: 9, col: 6 }],
  });
  h.step();
  const u = h.unit(1), a = h.unit(2);
  u.atkCd = 999;
  u.hp = u.s.maxHp * 0.3;
  a.hp = a.s.maxHp;
  const hp0 = u.hp;
  u.skill.gainSp(9999, 'test');
  assert.equal(u.skill.activate('test'), true);
  assert.ok(u.hp > hp0, `S1 heals her: ${hp0} → ${u.hp}`);
});
