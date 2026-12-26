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
/** The 规程 chess of `charId`. */
const regulationChess = (charId, elite = false) => Object.keys(REGULATION.chess).find((id) => {
  const c = REGULATION.chess[id];
  return c.charId === charId && !!c.isGolden === elite && c.chessType === 'NORMAL';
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
