// test/kits/cast-targets.test.js — casts whose targets are picked as the clip starts, not on its strike frame (DESIGN §37.547;
// the client's `_selectTargetTiming` 0, SkillSpec `aim`): an enemy that left the range meanwhile is hit, one that
// came into it is not, a dead one is missed. (莫菲丝 S1: test/kits/morphs.test.js; 引星棘刺 S1 / S3 are the other way round: test/kits/thorn2-alcy.test.js.)
// Run: node --test test/kits/cast-targets.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, enemyRec, chessRec, checkInvariants } from '../helpers/battleHarness.js';

const foe = (key) => enemyRec({ key, hp: 1e9, atk: 0, def: 0, res: 0, speed: 0 });
const diy = (charId, skillIndex) => ({ uid: 1, diy: { slot: 6, charId, skillIndex }, elite: true, row: 10, col: 4 });

/** [label, unit, a column of row 10 in the skill's range, one out of it] — she stands on (10, 4), facing right. */
const CASTS = [
  ['号角 S1', { uid: 1, chessId: 'chess_char_5_08_a', skillIndex: 0, row: 10, col: 4 }, 8, 1],
  ['重岳 S2', diy('char_2024_chyue', 1), 5, 9],
  ['艾丽妮 S2', diy('char_4009_irene', 1), 5, 0],
  ['忍冬 S2', { uid: 1, chessId: 'chess_char_3_18_a', skillIndex: 1, row: 10, col: 4 }, 5, 0],
];

for (const [label, unit, inside, outside] of CASTS) {
  test(`${label}: whom it strikes is settled at the cast`, () => {
    const h = makeBattle({ stageId: 'flat', seed: 5, autoFinish: false, timeLimit: 60, hooks: ['damaged'], captureNoisy: true,
      defs: { enemies: { a: foe('a'), b: foe('b'), c: foe('c') } }, units: [unit] });
    h.step();
    const u = h.unit(1);
    const a = h.spawn('a', { pos: [10, inside] }), b = h.spawn('b', { pos: [10, outside] });
    const dead = h.spawn('c', { pos: [10, inside] });
    u.atkCd = 99;
    h.step();
    u.skill.gainSp(9999, 'test');
    assert.ok(u.skill.activate('test'), u.skill.id);
    const hit = (e) => h.hooksOf('damaged').some((x) => x.source === u && x.target === e && x.dmg.isSkill);
    h.step(3);
    assert.ok(!hit(a), 'the clip has not struck yet');
    a.x = outside;   // out of the range …
    b.x = inside;    // … and one into it
    h.b.kill(dead);
    h.run(1.2);
    assert.ok(hit(a), 'the one picked at the cast');
    assert.ok(!hit(b), 'not the one that came later');
    assert.ok(!hit(dead));
    checkInvariants(h.b);
    assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0]));
  });
}

test('忍冬 S2 and 见行者 S2: a flying enemy is one of the first\'s victims (PRTS 「※可对空」), none of the second\'s (ground selectors)', () => {
  for (const [chessId, skillIndex, hits] of [['chess_char_3_18_a', 1, true], ['chess_char_3_07_a', 1, false]]) {
    const h = makeBattle({ stageId: 'flat', seed: 5, autoFinish: false, timeLimit: 60, hooks: ['statusApplied'],
      defs: { enemies: { fly: enemyRec({ key: 'fly', hp: 1e9, atk: 0, speed: 0, motion: 'FLY' }), a: foe('a') } }, units: [{ uid: 1, chessId, skillIndex, row: 10, col: 4 }] });
    h.step();
    const u = h.unit(1), fly = h.spawn('fly', { pos: [10, 5] }), ground = h.spawn('a', { pos: [10, 5] });
    u.atkCd = 99;
    h.step();
    u.skill.gainSp(9999, 'test');
    assert.ok(u.skill.activate('test'), u.skill.id);
    h.castHits(u);
    const got = (e) => h.hooksOf('statusApplied').some((c) => c.target === e && c.source === u);
    assert.deepEqual([got(ground), got(fly)], [true, hits], u.skill.id);
  }
});

test('冻河 S1: the ally it goes to is the one with the lowest HP at the cast', () => {
  const ally = (id) => chessRec({ id, stats: { maxHp: 10000, atk: 0 }, skill: null });
  const h = makeBattle({ stageId: 'flat', seed: 5, autoFinish: false, timeLimit: 60, defs: { chess: { m1: ally('m1'), m2: ally('m2') } },
    units: [diy('char_4244_tocka', 0), { uid: 2, chessId: 'm1', row: 10, col: 5 }, { uid: 3, chessId: 'm2', row: 11, col: 4 }] });
  h.step();
  const u = h.unit(1), m1 = h.unit(2), m2 = h.unit(3);
  m1.hp = 3000;
  u.skill.gainSp(9999, 'test');
  assert.ok(h.runUntil(() => u.skill.cast, 2), 'cast');
  m1.hp = 10000;
  m2.hp = 1000;
  h.run(0.6);
  const held = (a) => a.buffs.some((x) => x.data?.tocka === u);
  assert.ok(held(m1), 'the lowest when she cast');
  assert.ok(!held(m2));
});
