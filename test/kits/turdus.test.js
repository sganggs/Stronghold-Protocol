// 乌啾 (char_4224_turdus, DESIGN §37.542): the talent's factor stays on every later hop of a chain, any 乌啾 the chain reaches
// triggers it (PRTS 久病良医 备注, client projectile_chr_turdus), and S2 is a cast of 1.5 s whose heal leaves her on 0.6 s.
// The effects S2 leaves on the healed are in camou-blocking.test.js.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle } from '../helpers/battleHarness.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA = loadData(path.join(ROOT, 'data/versions/act3autochess-v3_1'), { log: { warn() {}, error() {}, info() {} } });
const TURDUS = 'chess_char_3_03_b', ALLY = 'chess_char_1_05_a';
/** Her talent's factor and the elite's falloff (「每次跳跃治疗量降低15%」). */
const UP = 1.25, FALL = 0.85;

after(() => setGameData(null));

/** `units` = [chess, row, col, HP ratio] (uid = place in the list), nobody acts by itself; `heals` = [uid, share of 乌啾's ATK]. */
function setup(units, skillIndex = 1) {
  setGameData(DATA);
  const h = makeBattle({
    data: new DataSource(DATA), seed: 1, timeLimit: 60, autoFinish: false, captureNoisy: true, flags: { dpInit: 0, dpPerSec: 0 },
    units: units.map(([chessId, row, col], i) => ({ uid: i + 1, chessId, skillIndex: chessId === TURDUS ? skillIndex : 0, row, col })),
  });
  h.step();
  units.forEach(([, , , ratio], i) => {
    const u = h.unit(i + 1);
    u.atkCd = 1e9;
    u.skill?.setSpTotal(0);
    u.hp = u.s.maxHp * ratio;
  });
  const u = h.unit(1), heals = [];
  h.b.on('heal', (ctx) => {
    if (ctx.source === u && !ctx.opts?.regen && !ctx.opts?.turdusHoT) heals.push([ctx.target.uid, Math.round(ctx.amount / u.s.atk * 1e4) / 1e4]);
  }, { priority: -100 });
  return { h, u, heals, at: (uid) => h.unit(uid) };
}
const round = (x) => Math.round(x * 1e4) / 1e4;
/** What she has healed once everything is there: her heal flies to the first ally (§37.558), the chain goes on from there. */
const settled = (h, heals) => { h.landed(); return heals; };
/** The four tiles of a square: every one is next to every other. */
const SQUARE = [[10, 4], [10, 5], [11, 4], [11, 5]];

test('PRTS\'s examples: she is the chain\'s first, second, third — her heal, one hop more without falloff and every later hop carry the factor', () => {
  const own = { 1: 0.05, 2: 0.15, 3: 0.25 };   // her HP ratio puts her at that place, the others are at 0.1, 0.2, 0.6
  const expected = {
    1: [[1, UP], [2, UP], [3, UP * FALL], [4, UP * FALL ** 2]],
    2: [[2, 1], [1, UP * FALL], [3, UP * FALL], [4, UP * FALL ** 2]],
    3: [[2, 1], [3, FALL], [1, UP * FALL ** 2], [4, UP * FALL ** 2]],
  };
  for (const [place, chain] of Object.entries(expected)) {
    const { h, heals, u, at } = setup(SQUARE.map(([r, c], i) => [i ? ALLY : TURDUS, r, c, [own[place], 0.1, 0.2, 0.6][i]]));
    h.b.forceAttack(u, [at(chain[0][0])]);
    assert.deepEqual(settled(h, heals), chain.map(([uid, x]) => [uid, round(x)]), `place ${place}`);
  }
});

test('S1 adds a hop with one more falloff; she not reached: three plain heals, none for a fourth ally', () => {
  const { h, heals, u } = setup([[TURDUS, 10, 4, 0.1], [ALLY, 11, 4, 0.2], [ALLY, 10, 5, 0.3], [ALLY, 11, 5, 0.4], [ALLY, 10, 6, 0.5]], 0);
  u.skill.gainSp(9999, 'test');
  assert.equal(u.skill.activate('test'), true);
  assert.ok(h.begun(u));   // (its start clip, §37.550)
  h.b.forceAttack(u, [u]);
  assert.deepEqual(settled(h, heals), [[1, UP], [2, UP], [3, UP * FALL], [4, UP * FALL ** 2], [5, UP * FALL ** 3]].map(([uid, x]) => [uid, round(x)]));

  const far = setup([[TURDUS, 10, 2, 0.1], [ALLY, 10, 5, 0.2], [ALLY, 11, 5, 0.3], [ALLY, 11, 4, 0.4], [ALLY, 10, 4, 0.5]]);
  far.h.b.forceAttack(far.u, [far.at(2)]);
  assert.deepEqual(settled(far.h, far.heals), [[2, 1], [3, FALL], [4, round(FALL ** 2)]]);
});

test('another 乌啾 the chain reaches triggers both effects too, on top of hers', () => {
  const { h, heals, u, at } = setup([[TURDUS, 10, 4, 0.1], [TURDUS, 10, 5, 0.2], [ALLY, 11, 4, 0.3], [ALLY, 11, 5, 0.4], [ALLY, 10, 6, 0.5]]);
  h.b.forceAttack(u, [at(1)]);
  assert.deepEqual(settled(h, heals), [[1, UP], [2, UP ** 2], [3, UP ** 2], [4, UP ** 2 * FALL], [5, UP ** 2 * FALL ** 2]].map(([uid, x]) => [uid, round(x)]));

  const only = setup([[TURDUS, 10, 2, 0.9], [TURDUS, 10, 5, 0.1], [ALLY, 11, 5, 0.2], [ALLY, 11, 4, 0.3], [ALLY, 10, 4, 0.4]]);
  only.h.b.forceAttack(only.u, [only.at(2)]);
  assert.deepEqual(settled(only.h, only.heals), [[2, UP], [3, UP], [4, UP * FALL], [5, UP * FALL ** 2]].map(([uid, x]) => [uid, round(x)]), 'she herself is out of reach');
});

test('S2 is a cast of 1.5 s: the HP is paid at its start, the heal leaves on 0.6 s and picks its target then; no attack in the clip', () => {
  const { h, heals, u, at } = setup([[TURDUS, 10, 4, 1], [ALLY, 10, 5, 0.3], [ALLY, 11, 4, 0.5]]);
  const { skillAnims } = DATA.chess[TURDUS];
  assert.deepEqual([skillAnims[1].dur, skillAnims[1].hit], [1.5, 0.6]);
  const hp = u.hp, cost = u.skill.bb['turdus_s2[self_damage].hp_ratio'];
  u.skill.gainSp(9999, 'test');
  u.atkCd = 0;
  assert.ok(h.runUntil(() => u.skill.active, 1), 'cast in place of her next heal');
  assert.ok(Math.abs(u.hp - hp * (1 - cost)) < 1e-6, 'paid at the start');
  assert.deepEqual(heals, [], 'nothing healed yet');
  at(3).hp = at(3).s.maxHp * 0.1;   // now the one in the greatest need
  let n = 0;
  while (!heals.length && n < 60) { h.step(); n++; }   // loop-cap: test guard
  assert.equal(n, 18 + 3, 'it leaves her on frame 18 and flies one tile');
  assert.equal(heals[0][0], 3, 'the target of the moment it leaves her');
  const chain = heals.length;
  for (const uid of [2, 3]) at(uid).hp = at(uid).s.maxHp * 0.1;
  while (u.skill.active && n < 60) { h.step(); n++; }   // loop-cap: test guard
  assert.equal(n, 45, 'frames of the clip');
  assert.equal(heals.length, chain, 'no attack in the clip');
  assert.ok(u.swing, 'her heal starts as the clip ends: a cast of its own (`CastSkill`) leaves her attack interval alone');
  assert.ok(h.runUntil(() => heals.length > chain, 1), 'then she heals as before');
});
