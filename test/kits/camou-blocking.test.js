// 迷彩 that is off while its holder blocks an enemy (DESIGN §37.541, server/sim/content/kits/shared/camou.js): 暴雨 S1 / S2
// (checked every 0.2 s), 乌啾 S2 (0.1 s), 忍冬 S3 (0.5 s) — client templates zebra_s_1 / zebra_s_2, turdus_s2[try_camouflage],
// vulpis_s_3[cam]; PRTS 乌啾 S2 「迷彩检测Buff：每0.1秒检测一次」. 寒芒克洛丝 S1 and 伪装服 keep theirs. And 乌啾 S2's heal over time.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { canTargetAlly } from '../../server/sim/targeting.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const load = (v) => loadData(path.join(ROOT, 'data/versions', v), { log: { warn() {}, error() {}, info() {} } });
const V1 = load('act1autochess'), V3 = load('act3autochess-v3_1');
const DOG = 'enemy_1000_gopro_2';
const TICK = 1 / 30;

after(() => setGameData(null));

/** Units that act only when told to, on `data`; `holder` = uid 2, on (10, 5), the skill's owner uid 1 on (10, 4) (or alone). */
function setup(data, units) {
  setGameData(data);
  const h = makeBattle({
    data: new DataSource(data), seed: 1, timeLimit: 120, autoFinish: false, captureNoisy: true, flags: { dpInit: 0, dpPerSec: 0 },
    units: units.map(([chessId, skillIndex, row, col], i) => ({ uid: i + 1, chessId, skillIndex, row, col })),
  });
  h.step();
  for (const u of h.b.allyUnits) { u.atkCd = 1e9; u.skill?.setSpTotal(0); }
  return { h, at: (uid) => h.unit(uid) };
}
const cast = (u) => { u.skill.gainSp(9999, 'test'); assert.equal(u.skill.activate('test'), true, `${u.def.name} casts`); };
/** A dog standing on `u`'s tile, which it blocks. */
function block(h, u) {
  h.spawn(DOG, { pos: [u.tileR, u.tileC], mods: { hpMul: 1e6, atkMul: 0 } });
  assert.ok(h.runUntil(() => u.blocking.length > 0, 2), 'blocks it');
  return u.blocking[0];
}
/** Frames until `pred` (at most a second and a half). */
function frames(h, pred) {
  let n = 0;
  while (!pred() && n < 45) { h.step(); n++; }   // loop-cap: test guard
  return n;
}

const CASES = [
  { name: '暴雨 S1', charId: 'char_304_zebra', data: V1, every: 0.2, units: [['chess_char_2_08_a', 0, 10, 4], ['chess_char_1_13_a', 0, 10, 5]],
    start: (h, u, a) => { a.hp = a.s.maxHp * 0.3; cast(u); assert.ok(h.runUntil(() => a.findBuff('zebra:camou'), 1)); }, ends: 4 },
  { name: '暴雨 S2', charId: 'char_304_zebra', data: V1, every: 0.2, units: [['chess_char_2_08_a', 1, 10, 4], ['chess_char_1_13_a', 0, 10, 5]],
    start: (h, u) => { cast(u); h.step(); }, ends: 16 },
  { name: '乌啾 S2', charId: 'char_4224_turdus', data: V3, every: 0.1, units: [['chess_char_3_03_a', 1, 10, 4], ['chess_char_1_05_a', 0, 10, 5]],
    start: (h, u, a) => { a.hp = a.s.maxHp * 0.3; cast(u); assert.ok(h.runUntil(() => a.findBuff('turdus:camou'), 1)); }, ends: 10 },
  { name: '忍冬 S3', charId: 'char_4026_vulpis', data: V3, every: 0.5, units: [['chess_char_3_13_a', 2, 10, 5]], self: true,
    start: (h, u) => { cast(u); h.begun(u); u.mem.vulpisKill = true; assert.ok(h.runUntil(() => !u.skill.active, 60)); }, ends: Infinity },
];

for (const c of CASES) {
  test(`${c.name}: the 迷彩 comes one check in (${c.every} s), goes within a check of blocking, comes back after it, ends with the skill's effect`, () => {
    const { h, at } = setup(c.data, c.units);
    const u = at(1), a = c.self ? u : at(2);
    assert.equal(u.def.charId, c.charId);
    c.start(h, u, a);
    const t0 = h.b.time, n = Math.round(c.every * 30);
    assert.equal(!!a.s.flags.camou, false, '「初始为失效状态」');
    const first = frames(h, () => a.s.flags.camou);
    assert.ok(first >= n - 1 && first <= n, `${first} frames, a check is ${n}`);
    const shooter = { side: 'enemy', blockedBy: null, profile: {}, s: { flags: {} } };
    assert.equal(canTargetAlly(shooter, a, true), false, 'no enemy it does not block may target it');
    const dog = block(h, a);
    assert.ok(frames(h, () => !a.s.flags.camou) <= n, 'gone within a check');
    assert.equal(canTargetAlly(shooter, a, true), true, 'everybody may target the blocker');
    h.run(1.5);
    assert.equal(!!a.s.flags.camou, false, 'and stays off while it blocks');
    h.b.kill(dog, null);
    assert.ok(frames(h, () => a.s.flags.camou) <= n + 1, 'back within a check');
    const status = h.eventsOf('status').filter((e) => e[1] === a.id && e[2] === 'camou').map((e) => e[3]);
    assert.deepEqual(status, [1, 0, 1], 'the clients hear of each change');
    if (Number.isFinite(c.ends)) {
      assert.ok(h.runUntil(() => !a.s.flags.camou, 30));
      assert.ok(Math.abs(h.b.time - t0 - c.ends) < 3 * TICK, `ends with the effect: ${h.b.time - t0}`);
      h.run(1);
      assert.equal(!!a.s.flags.camou, false);
    } else {
      h.run(20);
      assert.equal(a.s.flags.camou, true, 'lasts');
      cast(u);
      assert.ok(h.begun(u));
      assert.equal(!!a.s.flags.camou, false, 'until her skill starts again (after its start clip, §37.550)');
    }
  });
}

test('寒芒克洛丝 S1 and 伪装服 keep their 迷彩 while they block (their buffs hold the flag itself)', () => {
  const { h, at } = setup(V1, [['chess_char_4_06_a', 0, 10, 5], ['chess_char_1_13_a', 0, 11, 5]]);
  const kroos = at(1), op = at(2);
  assert.equal(kroos.def.charId, 'char_1021_kroos2');
  cast(kroos);
  h.b.applyStatus(op, 'camou', { duration: 25, source: op });   // content/items/battle.js 伪装服, 第一期
  kroos.base.blockCnt = Math.max(1, kroos.base.blockCnt);
  kroos.markDirty();
  h.step();
  for (const u of [kroos, op]) block(h, u);
  h.run(1);
  assert.deepEqual([kroos, op].map((u) => [u.blocking.length > 0, !!u.s.flags.camou]), [[true, true], [true, true]]);
});

test('乌啾 S2: the heal over time takes the ATK she had when it began, goes on when she leaves, and a new one ends the old one and its 迷彩', () => {
  const { h, at } = setup(V3, [['chess_char_3_03_a', 1, 10, 4], ['chess_char_1_05_a', 0, 10, 5]]);
  const u = at(1), a = at(2);
  const ticks = [];
  h.b.on('heal', (ctx) => { if (ctx.opts?.turdusHoT && ctx.target === a) ticks.push([Math.round((h.b.time - t0) * 30), ctx.amount]); }, { priority: -100 });
  let t0 = 0;
  const hurt = () => { a.hp = a.s.maxHp * 0.1; };
  /** S2, up to its heal (the clip's frame 18). */
  const burst = () => { const old = a.findBuff('turdus:camou'); cast(u); assert.ok(h.runUntil(() => a.findBuff('turdus:camou') !== old, 1)); t0 = h.b.time; };
  hurt();
  burst();
  const bb = u.skill.bb, each = u.s.atk * bb['turdus_s2[continues_heal].heal_scale'];
  h.b.addBuff(u, { key: 'test:atk', mods: { atkPct: 1 } });
  h.run(2.05);
  assert.equal(ticks.length, 2, 'one a second, the first after a second');
  for (const [, x] of ticks) assert.ok(Math.abs(x - each) < 1e-6, `${x}: her ATK at the start (${each}), not now`);
  hurt();
  assert.equal(a.s.flags.camou, true);
  burst();
  ticks.length = 0;
  assert.equal(!!a.s.flags.camou, false, 'the new check buff ends the old 迷彩');
  h.step(3);
  assert.equal(a.s.flags.camou, true, 'and gives its own at its first check');
  h.run(1);
  assert.equal(ticks.length, 1, 'one heal over time, not two');
  assert.ok(Math.abs(ticks[0][1] - each * 2) < 1e-6, 'from her ATK now');
  h.b.kill(u, null);
  h.run(bb.bonus_duration);
  assert.equal(ticks.length, bb.bonus_duration, 'every second of it, she being gone');
  assert.equal(!!a.s.flags.camou, false);
});

test('乌啾 S2 heals first the injured ally of the lowest HP ratio, of two equal ones the nearest; all its heal reaches get both effects', () => {
  const { h, at } = setup(V3, [['chess_char_3_03_a', 1, 10, 4], ['chess_char_1_05_a', 0, 11, 3], ['chess_char_1_05_a', 0, 10, 5], ['chess_char_1_05_a', 0, 12, 10]]);
  const u = at(1), far = at(2), close = at(3), away = at(4);
  assert.ok(far.deploySeq < close.deploySeq, 'the deploy order would take the far one');
  for (const x of [far, close]) x.hp = x.s.maxHp * 0.2;
  const order = [];
  h.b.on('heal', (ctx) => { if (ctx.source === u && !ctx.opts?.regen && !ctx.opts?.turdusHoT) order.push(ctx.target.uid); }, { priority: -100 });
  cast(u);
  assert.ok(h.runUntil(() => order.length, 1));
  assert.equal(order[0], close.uid);
  assert.deepEqual([...new Set(order)].sort(), [1, 2, 3], 'the chain reaches the other one and herself');
  const both = (x) => [`turdus:hot:${u.id}`, 'turdus:camou'].map((k) => !!x.findBuff(k));
  assert.deepEqual([u, far, close, away].map(both), [[true, true], [true, true], [true, true], [false, false]]);
});
