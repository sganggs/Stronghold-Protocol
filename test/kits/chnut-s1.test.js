// 褐果 S1 积微成著 as the client casts it (DESIGN §37.537; skill prefab skchr_chnut_1, template chnut_t_1, PRTS 仇恨 ids 37 / 38):
// a 28-frame clip of its own with the heal on frame 14, the patient picked at the cast by the heaviest element damage, never
// cast without a patient; 脚踏实地 for patients on low-ground tiles only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const QUIET = Object.freeze({ warn() {}, error() {}, info() {} });
const V3 = loadData(path.join(ROOT, 'data/versions/act3autochess-v3_1'), { log: QUIET });
const CHNUT = 'chess_char_1_15_a', ALLY = 'chess_char_1_05_a';

before(() => setGameData(V3));
after(() => setGameData(null));

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);

/** 褐果 (uid 1) at row 10 with allies (uid 2 …) that cannot act, so only she changes anyone's HP or element. */
function setup(allies, { col = 4, s1 = true } = {}) {
  const h = makeBattle({
    data: new DataSource(V3), seed: 1, autoFinish: false, timeLimit: 60, flags: { dpInit: 0, dpPerSec: 0 },
    units: [{ uid: 1, chessId: CHNUT, skillIndex: s1 ? 0 : 1, row: 10, col }, ...allies.map(([r, c], i) => ({ uid: i + 2, chessId: ALLY, row: r, col: c }))],
  });
  h.step();
  const u = h.unit(1);
  assert.equal(u.def.charId, 'char_4041_chnut');
  return { h, u, a: allies.map((_, i) => h.unit(i + 2)) };
}
const fill = (u) => u.skill.gainSp(9999, 'test');
/** S1 cast between two steps: the next step is its frame 0, the heal comes on frame 14. */
function castS1(h, u) {
  fill(u);
  assert.equal(u.skill.activate('test'), true);
  h.step(15);
}

test('褐果 S1: a 28-frame clip of its own — one heal on frame 14, no SP and no normal heal until it ends, then the normal heal', () => {
  const { h, u, a: [a] } = setup([[10, 5]]);
  a.hp = 100;
  a.elem.burn = 800;
  fill(u);
  u.atkCd = 0;
  h.step();                                   // ready to heal: S1 is cast in the normal heal's place
  assert.ok(u.skill.cast, 'S1 is cast as she is about to heal');
  const at = h.b.tickCount;
  assert.deepEqual([a.hp, a.elem.burn, u.swing ?? null], [100, 800, null], 'the cast heals nothing and no normal heal follows');
  h.step(13);
  assert.equal(a.hp, 100, 'frame 13: not yet');
  const sp = u.skill.sp;
  h.step();
  near(a.hp, 100 + u.s.atk, 'frame 14: ATK as HP');
  near(800 - a.elem.burn, u.s.atk * 0.5 * u.skill.bb.trait_scale * 1.13, 'and the element at trait_scale × the talent');
  h.step(13);
  assert.ok(u.skill.cast, 'the clip runs to frame 28');
  assert.equal(u.skill.sp, sp, 'no SP during the clip');
  near(a.hp, 100 + u.s.atk, 'one heal only');
  h.step();
  assert.equal(u.skill.cast, null);
  assert.equal(h.b.tickCount - at, 28);
  assert.ok(u.swing, 'the heal it was cast before was not spent: it starts as the clip ends');
});

test('褐果 S1: the patient is the one with the heaviest element damage, then the lowest HP ratio; her normal heal goes by HP first', () => {
  for (const s1 of [true, false]) {
    const { h, u, a: [low, burnt, burntLow] } = setup([[10, 5], [10, 6], [9, 5]], { s1 });
    low.hp = low.s.maxHp * 0.1;
    burnt.hp = burnt.s.maxHp * 0.9;
    burnt.elem.neural = 600;
    burntLow.hp = burntLow.s.maxHp * 0.8;
    burntLow.elem.burn = 600;
    const hp = [low, burnt, burntLow].map((x) => x.hp);
    if (s1) castS1(h, u); else { u.atkCd = 0; assert.ok(h.runUntil(() => u.stats.heal > 0, 5)); }
    const healed = [low, burnt, burntLow].map((x, i) => x.hp > hp[i]);
    assert.deepEqual(healed, s1 ? [false, false, true] : [true, false, false], s1 ? 'S1' : 'the normal heal');
  }
});

test('褐果 S1: never cast without a patient — the charge stays; the heal is lost when the patient is gone by frame 14', () => {
  const { h, u, a: [a] } = setup([[10, 5]]);
  fill(u);
  const charges = u.skill.charges;
  assert.equal(u.skill.activate('test'), false, 'everyone is healthy');
  assert.equal(u.skill.charges, charges);
  a.elem.burn = 1;
  assert.equal(u.skill.activate('test'), true, 'a full-HP ally with element damage is a patient');
  u.hp = u.s.maxHp * 0.5;                     // she is hurt meanwhile: the patient was picked at the cast
  h.step(3);
  h.b.kill(a, null, 'test');
  h.step(12);
  near(u.hp, u.s.maxHp * 0.5, 'the heal of a lost patient goes to nobody else');

  const again = setup([[10, 5]]), p = again.a[0];
  p.hp = 100;
  fill(again.u);
  assert.equal(again.u.skill.activate('test'), true);
  again.h.step(3);
  p.deploySeq = (again.h.b._deploySeq ?? 100) + 1;   // left and came back: a new deployment
  again.h.step(12);
  assert.equal(p.hp, 100, 'nor to the same operator deployed again');
});

test('褐果 脚踏实地: only patients standing on a low-ground tile get the higher element recovery', () => {
  for (const [cell, ground] of [[[11, 3], true], [[11, 2], false]]) {   // the flat stage's column 2 is 高台 (tile_wall)
    const { h, u, a: [a] } = setup([cell], { col: 2 });
    assert.equal(!!a.ground, ground, `tile ${cell}`);
    a.elem.burn = 900;
    castS1(h, u);
    near(900 - a.elem.burn, u.s.atk * 0.5 * u.skill.bb.trait_scale * (ground ? 1.13 : 1), `S1 on ${ground ? 'low ground' : '高台'}`);
    const before = a.elem.burn;
    h.step(14);
    u.atkCd = 0;
    assert.ok(h.runUntil(() => a.elem.burn < before, 5));
    near(before - a.elem.burn, u.s.atk * 0.5 * (ground ? 1.13 : 1), `the normal heal on ${ground ? 'low ground' : '高台'}`);
  }
});
