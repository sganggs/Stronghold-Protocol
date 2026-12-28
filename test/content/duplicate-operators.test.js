// Two copies of one operator on the field: which effects they share and which each counts on its own (kits/README.md
// "Two copies of one operator"). A shared effect: one per target, the first (or the highest-ranked) copy's, the other
// takes over when it ends. An own effect: one per copy.
// Run: node --test test/content/duplicate-operators.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { COLS } from '../../server/sim/constants.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec, checkInvariants } from '../helpers/battleHarness.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const QUIET = Object.freeze({ warn() {}, error() {}, info() {} });
const REGULATION = loadData(path.join(ROOT, 'data/versions/act3autochess-v3_1'), { log: QUIET });
const close = (a, b, msg, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${msg}: ${a} vs ${b}`);
/** The buffs of `unit` whose key starts with `prefix`. */
const held = (unit, prefix) => unit.buffs.filter((b) => b.key.startsWith(prefix));

/** A quiet field: nobody attacks or charges unless the test says so. `regulation` = the 规程·序列Ⅰ data. */
function field(units, { regulation = null, ...opts } = {}) {
  if (regulation) { setGameData(REGULATION); regulation.after(() => setGameData(null)); }
  const h = makeBattle({
    ...(regulation ? { data: new DataSource(REGULATION) } : {}), timeLimit: 900, autoFinish: false, seed: 5,
    flags: { dpPerSec: 0, dpMax: 999 }, hooks: ['damaged'], captureNoisy: true, units, ...opts,
  });
  h.battle.start();
  for (const u of h.battle.allyUnits) rest(u);
  return h;
}
const rest = (u) => { u.atkCd = 1e9; if (u.skill && !(u.skill.active && u.skill.isTimed)) u.skill.setSpTotal(0); };
const foe = (h, row, col, o = {}) => h.battle.spawnEnemy('enemy_dup', { pos: [row, col], def: enemyRec({ hp: 1e9, speed: 0, mass: 0, ...o }) });
/** One attack of `u`, with its next-attack skill ready. */
function strike(h, u) {
  const n = h.hooks.damaged.length;
  u.skill.setSpTotal(999);
  u.atkCd = 0;
  assert.ok(h.runUntil(() => h.hooks.damaged.slice(n).some((c) => c.source === u && c.dmg.isAttack), 5));
  rest(u);
}
/** A 自选 pick of the tier-5 slot. */
const diy = (charId, skillIndex, uniEquipId = null) => ({ slot: 'chess_char_5_diy1_a', charId, skillIndex, uniEquipId });
/** The 规程 chess of `charId`. */
const regulationChess = (charId, elite = false) => Object.keys(REGULATION.chess).find((id) => {
  const c = REGULATION.chess[id];
  return c.charId === charId && !!c.isGolden === elite && id.startsWith('chess_char_');
});
const damageOf = (h, tag) => h.hooks.damaged.filter((c) => c.dmg.tags?.includes(tag));
function done(h) {
  checkInvariants(h.b);
  assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
}

test('莫斯提马 主观缓时: one slow per enemy, the first copy\'s; the other\'s takes over when she leaves', () => {
  const id = 'chess_char_4_02_a';
  const h = field([{ uid: 1, chessId: id, row: 10, col: 3 }, { uid: 2, chessId: id, row: 9, col: 3 }]);
  const [a, b] = [h.unit(1), h.unit(2)], slow = 1 + a.def.talents[1].bb.move_speed;
  const e = foe(h, 10, 4);
  h.run(0.5);
  assert.deepEqual(held(e, 'mostma:slow').map((x) => x.source), [a]);
  close(e.s.moveMul ?? held(e, 'mostma:slow')[0].mods.moveMul, slow, 'one slow');
  assert.ok(b.skill.activate('test', { free: true }));
  h.run(1);
  assert.ok(b.skill.active, 'the second copy\'s ×3 waits: the first one\'s stays');
  assert.deepEqual(held(e, 'mostma:slow').map((x) => [x.source, x.mods.moveMul]), [[a, slow]]);
  h.b.retreat(a);
  h.step();
  assert.deepEqual(held(e, 'mostma:slow').map((x) => [x.source, x.mods.moveMul]), [[b, 1 + b.def.talents[1].bb.move_speed * b.skill.bb.talent_scale]]);
  done(h);
});

test('莫斯提马 主观缓时: starting or ending S3 puts her slow behind the other copy\'s', () => {
  const id = 'chess_char_4_02_a';
  const h = field([{ uid: 1, chessId: id, row: 10, col: 3 }, { uid: 2, chessId: id, row: 9, col: 3 }]);
  const [a, b] = [h.unit(1), h.unit(2)], e = foe(h, 10, 4, { mass: 10 }), v = a.def.talents[1].bb.move_speed;
  const slow = () => held(e, 'mostma:slow').map((x) => [x.source, x.mods.moveMul]);
  h.run(0.5);
  assert.deepEqual(slow(), [[a, 1 + v]]);
  assert.ok(a.skill.activate('test', { free: true }));
  h.run(1);
  assert.ok(a.skill.active);
  assert.deepEqual(slow(), [[b, 1 + v]], 'her ×3 waits');
  h.b.retreat(b);
  h.step();
  assert.deepEqual(slow(), [[a, 1 + v * a.skill.bb.talent_scale]]);
  h.b.redeploy(b, { free: true });
  h.step();
  a.skill.end('test');
  h.step();
  assert.deepEqual(slow(), [[b, 1 + v]], 'after her S3 too');
  done(h);
});

test('深巡 细胞活性抑制剂: one DoT per enemy; the other copy\'s hit extends it', () => {
  const id = 'chess_char_1_04_a';
  const h = field([{ uid: 1, chessId: id, row: 10, col: 3 }, { uid: 2, chessId: id, row: 9, col: 3 }]);
  const [a, b] = [h.unit(1), h.unit(2)], t = a.def.talents[0].bb, e = foe(h, 10, 4);
  const hit = (u) => h.b.dealDamage(u, e, { amount: 1, type: 'phys', isAttack: true });
  hit(a);
  h.run(1.5);
  hit(b);
  const dots = held(e, 'udflow:dot');
  assert.deepEqual(dots.map((x) => x.source), [a]);
  close(dots[0].timeLeft, t.duration, 'extended to the full duration', 0.05);
  h.run(t.duration + 1);
  const ticks = damageOf(h, 'dot');
  assert.equal(ticks.length, Math.floor((1.5 + t.duration) / t.interval), 'one tick a second');
  assert.ok(ticks.every((c) => c.source === a));
  done(h);
});

test('玛恩纳 S3 未照耀的荣光: one mark per enemy — a Kazimierz attack sets off one true damage; the other\'s takes over when his skill ends', () => {
  const id = 'chess_char_5_19_a';
  const h = field([{ uid: 1, chessId: id, row: 10, col: 3 }, { uid: 2, chessId: id, row: 9, col: 3 }]);
  const [a, b] = [h.unit(1), h.unit(2)], e = foe(h, 10, 4);
  for (const u of [a, b]) { assert.ok(u.skill.activate('test', { free: true })); h.begun(u); rest(u); }
  h.step();
  const marks = () => {
    const n = h.hooks.damaged.length;
    h.b.dealDamage(a, e, { amount: 1, type: 'phys', isAttack: true });
    return h.hooks.damaged.slice(n).filter((c) => c.dmg.tags?.includes('mlynarMark')).map((c) => c.source);
  };
  assert.deepEqual(marks(), [a]);
  a.skill.end('test');
  h.step();
  assert.deepEqual(marks(), [b]);
  done(h);
});

test('烛煌 S1 炙手之援: one aura per carrier, a second cast extends the first; S2 沸血燎原: one burning ground per enemy, gone from it when either skill ends', () => {
  const id = 'chess_char_5_03_a';
  const pair = (skillIndex) => field([{ uid: 1, chessId: id, row: 10, col: 3, skillIndex }, { uid: 2, chessId: id, row: 9, col: 3, skillIndex }]);
  const h = pair(0), [a, b] = [h.unit(1), h.unit(2)], carrier = a;
  const e = foe(h, 10, 4);
  const cast = (u) => { assert.ok(u.skill.activate('test', { free: true })); h.castHits(u); rest(u); };
  cast(a);
  h.run(3);
  cast(b);
  const auras = held(carrier, 'blaze2:aid').concat(held(b, 'blaze2:aid'));
  assert.deepEqual(auras.map((x) => x.data.src), [a]);
  close(auras[0].timeLeft, a.skill.bb.max_duration, 'extended to the full duration', 0.05);
  const n = h.hooks.damaged.length;
  h.run(4 * a.skill.bb.interval);
  assert.equal(h.hooks.damaged.slice(n).filter((c) => c.target === e && c.type === 'arts' && c.dmg.tags?.includes('blazeAid')).length, 4);
  done(h);

  const g = pair(1), [c, d] = [g.unit(1), g.unit(2)], f = foe(g, 10, 4);
  for (const u of [c, d]) { assert.ok(u.skill.activate('test', { free: true })); g.begun(u); u.mem.blazeTiles.add(10 * COLS + 4); rest(u); }
  g.run(4);
  assert.deepEqual(held(f, 'blaze2:ground').map((x) => x.source), [c]);
  const burns = () => damageOf(g, 'blazeGround').filter((x) => x.type === 'arts');
  assert.ok(burns().length >= 3 && burns().every((x) => x.source === c));
  c.skill.end('test');
  assert.deepEqual(held(f, 'blaze2:ground'), []);
  const m = burns().length;
  g.run(2);
  assert.deepEqual(held(f, 'blaze2:ground'), [], 'the other\'s fire does not take over by itself');
  assert.equal(burns().length, m);
  // it steps off the tile and on again
  const x = f.x;
  f.x = x + 3;
  g.step();
  f.x = x;
  g.step();
  assert.deepEqual(held(f, 'blaze2:ground').map((b) => b.source), [d]);
  assert.equal(burns().length, m + 1, 'a hit at once');
  // or an attack of hers lands on the tile
  assert.ok(c.skill.activate('test', { free: true }));
  g.begun(c);
  c.skill.end('test');
  assert.deepEqual(held(f, 'blaze2:ground'), []);
  d.mem.blazeStruck.add(10 * COLS + 4);
  g.step();
  assert.deepEqual(held(f, 'blaze2:ground').map((b) => b.source), [d]);
  assert.ok(burns().slice(m).every((b) => b.source === d));
  done(g);
});

test('可露希尔 S2 模型扩展: a 援军 of two holds one DEF / block bonus; the other\'s takes over when the first skill ends', () => {
  const pick = diy('char_4228_closur', 1);
  const base = (uid, ownerUid, row, col) => ({ uid, kind: 'token', tokenId: 'token_10066_closur_ourbase', ownerUid, row, col });
  const h = field([{ uid: 1, diy: pick, row: 10, col: 4 }, { uid: 2, diy: pick, row: 9, col: 4 }, base(3, 1, 10, 6), base(4, 2, 9, 6), { uid: 5, chessId: 'chess_char_1_02_a', row: 10, col: 7 }]);
  h.step();
  const [a, b, x] = [h.unit(1), h.unit(2), h.unit(5)], def = x.s.def, block = x.s.blockCnt;
  for (const u of [a, b]) { assert.ok(u.skill.activate('test', { free: true })); h.begun(u); rest(u); }
  h.step();
  const bonus = () => [x.s.blockCnt - block, held(x, 'closur:s2').map((y) => y.source)];
  assert.deepEqual(bonus(), [1, [a]]);
  close(x.s.def - def, x.base.def * a.skill.bb.def, 'one DEF bonus');
  a.skill.end('test');
  h.step();
  assert.deepEqual(bonus(), [1, [b]]);
  b.skill.end('test');
  assert.deepEqual(bonus(), [0, []]);
  done(h);
});

test('可露希尔 S2 【返费】: beside another copy the second refund comes when hers takes over, if the operator has stayed', () => {
  const pick = diy('char_4228_closur', 1);
  const base = (uid, ownerUid, row, col) => ({ uid, kind: 'token', tokenId: 'token_10066_closur_ourbase', ownerUid, row, col });
  const play = (stays) => {
    const h = field([{ uid: 1, diy: pick, row: 10, col: 4 }, { uid: 2, diy: pick, row: 9, col: 4 }, base(3, 1, 10, 6), base(4, 2, 9, 6), { uid: 5, chessId: 'chess_char_1_02_a', row: 10, col: 7 }]);
    h.step();
    const [a, b, x] = [h.unit(1), h.unit(2), h.unit(5)];
    for (const u of [a, b]) { assert.ok(u.skill.activate('test', { free: true })); h.begun(u); rest(u); }
    h.step();
    const paid = [], addDp = h.b.addDp;
    h.b.addDp = function (owner, n, ...rest) { if (n > 1) paid.push(n); return addDp.call(this, owner, n, ...rest); };
    const back = Math.ceil(x.base.cost * a.skill.bb.cost_return);
    assert.ok(back > 1);
    h.b.retreat(x);
    h.b.redeploy(x, { free: true });
    h.run(1);
    assert.deepEqual(paid, [back], 'one refund');
    if (!stays) { h.b.moveRedeploy(x, 12, 4); h.step(); h.b.moveRedeploy(x, 10, 7); h.step(); }
    a.skill.end('test');
    h.run(1);
    assert.deepEqual(held(x, 'closur:s2').map((y) => y.source), [b]);
    assert.deepEqual(paid, stays ? [back, back] : [back]);
    done(h);
  };
  play(true);
  play(false);
});

test('烈夏: one ASPD bonus per 乌萨斯学生自治团 operator, the higher of two; it goes with the skill that gives it', (t) => {
  const id = regulationChess('char_194_leto'), elite = regulationChess('char_194_leto', true);
  const h = field([{ uid: 1, chessId: id, row: 10, col: 3 }, { uid: 2, chessId: elite, row: 9, col: 3 }, { uid: 3, chessId: regulationChess('char_195_glassb'), row: 11, col: 3 }], { regulation: t });
  const [a, b, x] = [h.unit(1), h.unit(2), h.unit(3)];
  const aspd = (u) => u.def.talents[0].bb.attack_speed;
  const bonus = () => held(x, 'leto:rush').map((y) => [y.source, y.mods.aspd]);
  assert.ok(a.skill.activate('test', { free: true }));
  h.step();
  assert.deepEqual(bonus(), [[a, aspd(a)]]);
  assert.ok(b.skill.activate('test', { free: true }));
  h.step();
  assert.deepEqual(bonus(), [aspd(b) > aspd(a) ? [b, aspd(b)] : [a, aspd(a)]]);
  h.b.kill(bonus()[0][0], null);
  h.step();
  assert.equal(bonus().length, 1);
  assert.ok(bonus()[0][0].alive, 'the other one\'s takes over');
  h.b.kill(bonus()[0][0], null);
  assert.deepEqual(bonus(), [], 'gone with her');
  done(h);
});

test('凯瑟琳 S1 岁月锻打: an operator with a device shield holds one ATK / DEF bonus, the first copy\'s even beside an elite; the other\'s comes with his next shield', () => {
  const h = field([{ uid: 1, chessId: 'chess_char_4_11_a', row: 10, col: 3, skillIndex: 0 }, { uid: 2, chessId: 'chess_char_4_11_b', row: 9, col: 3, skillIndex: 0 }, { uid: 3, chessId: 'chess_char_1_02_a', row: 10, col: 6 }]);
  const [a, b, x] = [h.unit(1), h.unit(2), h.unit(3)];
  const shield = () => h.b.addBuff(x, { key: 'cathy:shield', shield: 1e6 });
  shield();
  h.run(0.5);
  const bonus = () => held(x, 'cathy:forge').map((y) => [y.source, y.mods.atkPct]);
  assert.ok(b.skill.bb.s1_atk > a.skill.bb.s1_atk);
  assert.deepEqual(bonus(), [[a, a.skill.bb.s1_atk]]);
  h.b.retreat(a);
  h.run(1);
  assert.deepEqual(bonus(), [], 'the same shield: nothing more');
  h.b.removeBuff(x, 'cathy:shield');
  h.step();
  shield();
  h.step();
  assert.deepEqual(bonus(), [[b, b.skill.bb.s1_atk]]);
  done(h);
});

test('凯瑟琳 S1 岁月锻打: a 凯瑟琳 with a device shield keeps her own bonus only', () => {
  const id = 'chess_char_4_11_a';
  const h = field([{ uid: 1, chessId: id, row: 10, col: 3, skillIndex: 0 }, { uid: 2, chessId: id, row: 9, col: 3, skillIndex: 0 }]);
  const a = h.unit(1);
  h.step();
  const atk = a.s.atk;
  h.b.addBuff(a, { key: 'cathy:shield', shield: 1e6 });
  h.run(0.5);
  close(a.s.atk, atk, 'ATK');
  close(atk, a.base.atk * (1 + a.skill.bb.s1_atk), 'one bonus');
  done(h);
});

test('艾雅法拉 S2 点燃: each copy\'s RES cut counts', () => {
  const pick = diy('char_180_amgoat', 1);
  const h = field([{ uid: 1, diy: pick, row: 10, col: 3 }, { uid: 2, diy: pick, row: 9, col: 3 }]);
  const [a, b] = [h.unit(1), h.unit(2)], e = foe(h, 10, 4, { res: 50 }), mr = a.skill.bb.magic_resistance;
  strike(h, a);
  close(e.s.res, 50 * (1 + mr), 'one cut');
  strike(h, b);
  close(e.s.res, 50 * (1 + mr) ** 2, 'both cuts');
  strike(h, b);
  close(e.s.res, 50 * (1 + mr) ** 2, 'her own is refreshed, not added');
  done(h);
});

test('伊芙利特: the RES cuts of 精神融解 and 灼地 and the DEF cut and 灼伤 of 炎爆 are each copy\'s own', () => {
  const pair = (skill) => {
    const pick = diy('char_134_ifrit', skill);
    const h = field([{ uid: 1, diy: pick, row: 10, col: 3 }, { uid: 2, diy: pick, row: 10, col: 2 }]);
    return { h, a: h.unit(1), b: h.unit(2), e: foe(h, 10, 4, { res: 80, def: 1000 }) };
  };
  const { h, a, b, e } = pair(1), melt = a.def.talents[0].bb.magic_resistance, bb = a.skill.bb;
  h.run(0.5);
  close(e.s.res, 80 * (1 + melt) ** 2, '精神融解 ×2');
  strike(h, a);
  strike(h, b);
  close(e.s.def, 1000 + 2 * bb.def, '炎爆 DEF cut ×2');
  h.run(1.5);
  assert.deepEqual(new Set(damageOf(h, 'ifrit:burn').map((c) => c.source)), new Set([a, b]), 'both 灼伤 tick');
  done(h);

  const s3 = pair(2);
  for (const u of [s3.a, s3.b]) { assert.ok(u.skill.activate('test', { free: true })); s3.h.begun(u); }
  assert.ok(s3.h.runUntil(() => [s3.a, s3.b].every((u) => damageOf(s3.h, 'ifrit:scorch').some((c) => c.source === u)), 3));
  close(s3.e.s.res, (80 + 2 * s3.a.skill.bb.magic_resistance) * (1 + melt) ** 2, '灼地 ×2');
  done(s3.h);
});

test('慕斯 S1: each copy\'s ATK cut counts', (t) => {
  const id = regulationChess('char_185_frncat');
  const h = field([{ uid: 1, chessId: id, row: 10, col: 3, skillIndex: 0 }, { uid: 2, chessId: id, row: 10, col: 5, dir: 'LEFT', skillIndex: 0 }], { regulation: t });
  const [a, b] = [h.unit(1), h.unit(2)], e = foe(h, 10, 4, { atk: 1000 }), cut = a.skill.bb['frncat_s_1[debuff].atk'];
  strike(h, a);
  close(e.s.atk, 1000 * (1 + cut), 'one cut');
  strike(h, b);
  close(e.s.atk, 1000 * (1 + 2 * cut), 'both cuts');
  done(h);
});

test('Mon3tr T2 战术协同: the ASPD bonuses of two copies add up; each one\'s own is refreshed', () => {
  const pick = diy('char_4179_monstr', 0);
  const h = field([{ uid: 1, diy: pick, row: 10, col: 3 }, { uid: 2, diy: pick, row: 9, col: 3 }, { uid: 3, chessId: 'chess_char_1_02_a', row: 10, col: 5 }]);
  const [a, b, x] = [h.unit(1), h.unit(2), h.unit(3)], up = a.def.talents.find((t) => t.bb.attack_speed).bb.attack_speed;
  const bonus = () => x.s.aspd - x.base.aspd;
  x.hp = 1;
  h.b.heal(a, x, 10);
  h.b.heal(a, x, 10);
  close(bonus(), up, 'one copy');
  h.b.heal(b, x, 10);
  close(bonus(), 2 * up, 'two copies');
  done(h);
});

test('Mon3tr T2 战术协同: healing another Mon3tr speeds up the healed one only', () => {
  const pick = diy('char_4179_monstr', 0);
  const h = field([{ uid: 1, diy: pick, row: 10, col: 3 }, { uid: 2, diy: pick, row: 9, col: 3 }]);
  const [a, b] = [h.unit(1), h.unit(2)], up = a.def.talents.find((t) => t.bb.attack_speed).bb.attack_speed;
  b.hp = 1;
  h.b.heal(a, b, 10);
  close(b.s.aspd - b.base.aspd, up, 'healed');
  close(a.s.aspd - a.base.aspd, 0, 'healer');
  done(h);
});

test('迷迭香 感知稳定: a caster picked by two copies holds both ATK bonuses, each copy her own', () => {
  const id = 'chess_char_6_12_a', caster = 'chess_char_4_14_a';
  const h = field([{ uid: 1, chessId: id, row: 10, col: 3 }, { uid: 2, chessId: id, row: 9, col: 3 }, { uid: 3, chessId: caster, row: 11, col: 3 }]);
  h.run(0.2);
  const atk = h.unit(1).def.talents[1].bb.atk, sum = (u) => held(u, 'rosmon:stable').reduce((n, x) => n + x.mods.atkPct, 0);
  close(sum(h.unit(3)), 2 * atk, 'the only caster');
  close(sum(h.unit(1)), atk, 'herself');
  close(sum(h.unit(2)), atk, 'herself');
  h.b.retreat(h.unit(1));
  close(sum(h.unit(3)), atk, 'the first copy takes hers with her');
  done(h);
});

test('冻河 S1 一无所有之人: a hit fires the effects of both copies; the two barriers add up', () => {
  const pick = diy('char_4244_tocka', 0);
  const h = field([{ uid: 1, diy: pick, row: 10, col: 3 }, { uid: 2, diy: pick, row: 9, col: 3 }, { uid: 3, chessId: 'chess_char_1_02_a', row: 10, col: 5 }]);
  const [a, b, x] = [h.unit(1), h.unit(2), h.unit(3)];
  x.hp = x.s.maxHp * 0.5;
  for (const u of [a, b]) { u.skill.setSpTotal(999); assert.ok(h.runUntil(() => x.findBuff(`tocka:s1:${u.id}`), 5)); }
  h.b.dealDamage(foe(h, 10, 9), x, { amount: 1, type: 'true' });
  const shields = held(x, 'tocka:s1:barrier');
  assert.deepEqual(shields.map((y) => y.source), [a, b]);
  for (const y of shields) close(y.shield, y.source.s.atk * y.source.skill.bb.shield_atk_scale, 'her own barrier');
  done(h);
});

test('冻河 S1 一无所有之人: a new barrier takes the higher of her new amount and what is left of the oldest one there', () => {
  const pick = diy('char_4244_tocka', 0);
  const h = field([{ uid: 1, diy: pick, row: 10, col: 3 }, { uid: 2, diy: pick, row: 9, col: 3 }, { uid: 3, chessId: 'chess_char_1_02_a', row: 10, col: 5 }]);
  const [a, b, x] = [h.unit(1), h.unit(2), h.unit(3)];
  const barrier = (u) => held(x, 'tocka:s1:barrier').find((y) => y.source === u);
  const fire = (u) => {
    x.hp = x.s.maxHp * 0.5;
    u.skill.setSpTotal(999);
    assert.ok(h.runUntil(() => x.findBuff(`tocka:s1:${u.id}`), 5));
    rest(u);
    const left = held(x, 'tocka:s1:barrier')[0]?.shield;
    h.b.dealDamage(foe(h, 10, 9), x, { amount: 1, type: 'true' });
    return left;
  };
  const full = a.s.atk * a.skill.bb.shield_atk_scale;
  fire(a);
  barrier(a).shield = 3 * full;
  const oldest = barrier(a);
  fire(b);
  close(barrier(b).shield, full, 'her first one there: her own amount');
  oldest.shield = 3 * full;
  const left = fire(b);
  assert.ok(left > 2 * full);
  close(barrier(b).shield, left, 'the first copy\'s is the oldest', 1e-3);
  done(h);
});

test('夜莺 S2 法术护盾: the RES bonuses of two copies add up; each goes with its own copy\'s last barrier', () => {
  const pick = diy('char_179_cgbird', 1);
  const h = field([{ uid: 1, diy: pick, row: 10, col: 3 }, { uid: 2, diy: pick, row: 9, col: 3 }, { uid: 3, chessId: 'chess_char_1_02_a', row: 10, col: 4 }]);
  const [a, b, x] = [h.unit(1), h.unit(2), h.unit(3)], bb = a.skill.bb;
  h.run(0.5);
  const res = x.s.res;
  const heal = (u) => { x.hp = 100; u.skill.setSpTotal(999); u.atkCd = 0; assert.ok(h.runUntil(() => held(x, 'cgbird:barrier:').some((y) => y.source === u), 5)); rest(u); u.skill.setSpTotal(0); };
  heal(a);
  close(x.s.res, res + bb.magic_resistance, 'one bonus');
  h.run(1);
  heal(b);
  close(x.s.res, res + 2 * bb.magic_resistance, 'two bonuses');
  assert.ok(h.runUntil(() => !held(x, 'cgbird:barrier:').some((y) => y.source === a), bb.duration));
  close(x.s.res, res + bb.magic_resistance, 'the first copy\'s gone with her barrier');
  done(h);
});

test('佩佩, 赫德雷, 铸铁, 星极: what their auras give is gone two ticks after they leave the field', (t) => {
  const leave = (h, u, x, prefixes) => {
    h.run(1);
    for (const p of prefixes) assert.ok(held(x, p).length, `${p} held`);
    h.b.retreat(u);
    h.step(2);
    for (const p of prefixes) assert.deepEqual(held(x, p), [], `${p} gone`);
    done(h);
  };
  const guard = 'chess_char_1_08_a';
  const p = field([{ uid: 1, chessId: 'chess_char_6_06_a', row: 10, col: 3 }, { uid: 2, chessId: 'chess_char_5_19_a', row: 9, col: 3 }]);
  leave(p, p.unit(1), p.unit(2), ['pepe:lotus']);

  const r = field([{ uid: 1, diy: { ...diy('char_4088_hodrer', 0, 'uniequip_002_hodrer'), slot: 'chess_char_6_diy1_a' }, elite: true, row: 10, col: 4 }, { uid: 2, chessId: guard, row: 10, col: 3 }]);
  leave(r, r.unit(1), r.unit(2), ['protect', 'talent:hodrer:dmgUp']);

  for (const charId of ['char_333_sidero', 'char_274_astesi']) {
    const h = field([{ uid: 1, chessId: regulationChess(charId, true), row: 10, col: 4 }], { regulation: t });
    const e = foe(h, 10, 4);
    assert.ok(h.runUntil(() => e.blockedBy === h.unit(1), 3), `${charId} blocks`);
    leave(h, h.unit(1), e, ['artsFragile']);
  }
});
