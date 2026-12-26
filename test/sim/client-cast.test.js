// test/sim/client-cast.test.js — SkillSpec `cast: 'client'` and `aim` (DESIGN §37.548, §37.557): a skill cast on the clip the official
// client plays (data `skillCasts`): how long it lasts, when it hits (the tick that reaches the strike frame: frame 12 → the 13th), whom
// it hits, what becomes of the attacks beside it.
// Run: node --test test/sim/client-cast.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, chessRec, enemyRec } from '../helpers/battleHarness.js';
import { clientCast } from '../../server/sim/skills.js';
import { castClipsOf } from '../../server/plugins/officialUnitBuilder.js';

const F = (s) => Math.round(s * 30);
const frames = (c) => [F(c.time), c.hits.map(F)];
const ROW = [[0, 0], [0, 1], [0, 2], [0, 3]];
const dummy = (key) => enemyRec({ key, hp: 1e7, speed: 0, atk: 0, def: 0, res: 0 });

test('clientCast: the clip at its own speed, played faster in a shorter attack interval, stretched over a longer one where the client does', () => {
  const at = (row, iv) => frames(clientCast({ skill: { index: 1 }, skillCasts: { 1: { dur: 1, hits: [0.5], ...row } } }, iv));
  // by the clip: whatever the interval
  assert.deepEqual([at({ by: 'clip' }, 0.5), at({ by: 'clip' }, 2)], [[30, [16]], [30, [16]]]);
  // by the interval: a longer one leaves the clip as it is, a shorter one plays it faster (引星棘刺 S1, 贝洛内 S1)
  assert.deepEqual([at({}, 2), at({}, 0.8), at({}, 0.4)], [[30, [16]], [24, [13]], [12, [7]]]);
  // `_maxAnimScale` -1: as long as the interval both ways (菲亚梅塔 S2)
  assert.deepEqual([at({ fit: 'stretch' }, 2), at({ fit: 'stretch' }, 0.5)], [[60, [31]], [15, [8]]]);
  // a cast of its own is over the tick after its clip (莫菲丝 S1: 48 → 49)
  assert.deepEqual([at({ own: 1 }, 2), at({ own: 1, by: 'clip' }, 0.5)], [[31, [16]], [31, [16]]]);
  assert.equal(clientCast({ skill: { index: 0 }, skillCasts: { 1: { dur: 1, hits: [] } } }, 1), null, 'another skill\'s');
  assert.equal(clientCast({ skill: { index: 1 } }, 1), null, 'a record without any');
});

test('castClipsOf: the begin clip counts, one hit unless the ability waits for every strike frame or repeats itself', () => {
  const model = (timing) => ({ anims: { skills: { 0: { kind: 'cast', timing } } }, animations: { B: 0.2, C: 1 }, hits: { C: [0.2, 0.5, 0.8] } });
  const of = (timing) => castClipsOf(model(timing)).skillCasts[0];
  assert.deepEqual(of({ clip: 'C', begin: 'B', own: 1, by: 'clip' }), { dur: 1.2, hits: [0.4], own: 1, by: 'clip', opens: 1 });
  assert.deepEqual(of({ clip: 'C', events: 1, aim: 'each' }), { dur: 1, hits: [0.2, 0.5, 0.8], aim: 'each' });
  assert.deepEqual(of({ clip: 'C', more: [2, 0.18] }).hits, [0.2, 0.38, 0.56]);
  assert.deepEqual(of({ clip: 'C', more: [2, 0] }).hits, [0.2], 'three shots at once are one hit (复奏 S2)');
  assert.deepEqual(castClipsOf({ anims: { skills: { 0: { kind: 'plain' } } }, animations: {} }), {});
  assert.deepEqual(castClipsOf(model({ clip: 'gone' })), {});
});

/** An operator on (10, 4) facing right, its attack every 1 s, whose skill is `spec`; `cast` = its record's skillCasts row. */
function field(spec, cast, { atkCd = 0, enemies = [[10, 6]], sp = 10 } = {}) {
  const log = [];
  const h = makeBattle({
    defs: { chess: { op: chessRec({ id: 'op', profession: 'SNIPER', attackKind: 'ranged', projectile: 'none', rangeGrid: ROW, stats: { atk: 100, bat: 1 },
      skill: { index: 1, spCost: 10, initSp: sp, spType: 'INCREASE_WITH_TIME', duration: 0 },
      attackAnim: { clip: 'Attack', dur: 1, hit: 0.3 }, ...(cast ? { skillCasts: { 1: cast } } : {}) }) },
    enemies: { e: dummy('e'), late: dummy('late') } },
    units: [{ chessId: 'op', row: 10, col: 4 }], enemies: enemies.map((pos) => ({ key: 'e', pos })), flags: { startOpCooldown: 0 }, timeLimit: 60,
    kits: { op: () => ({ skill: { kind: 'instant', ...spec(log) } }) }, hooks: ['attack', 'skillStart', 'skillEnd', 'damaged'], captureNoisy: true, autoFinish: false,
  });
  const u = h.unit('op');
  u.atkCd = atkCd;
  return { h, u, log, attacks: () => h.hooksOf('attack').filter((c) => c.attacker === u).map((c) => ({ f: F(c.t), skill: !!c.isSkill })) };
}
const OWN = { dur: 0.8, hits: [0.4], own: 1 };

test('a CastSkill is a cast beside the attacks: the cooldown runs on, no attack and no SP until the clip ends', () => {
  const { h, u, log, attacks } = field((L) => ({ cast: 'client', onCast: ({ battle, hit, hits }) => L.push([F(battle.time), hit, hits]) }), OWN);
  h.run(3);
  const t0 = F(h.hooksOf('skillStart')[0].t);
  assert.deepEqual(log[0], [t0 + 13, 0, 1], 'on the strike frame');
  // the attack it was cast before: ready all along, its swing (9 + 1 frames) starts as the clip ends
  assert.equal(attacks()[0].f, t0 + 25 + 10);
  assert.equal(F(h.hooksOf('skillEnd')[0].t), t0 + 25);
  // cast from outside right after an attack: the cooldown goes on under the clip
  const b = field(() => ({ cast: 'client', trigger: 'NEVER' }), OWN);
  assert.ok(b.h.runUntil(() => b.attacks().length === 1, 2));
  const cd = b.u.atkCd, sp = b.u.skill.sp;
  assert.ok(b.u.skill.activate('test', { free: true }));
  b.h.step(10);
  assert.ok(Math.abs(b.u.atkCd - (cd - 10 / 30)) < 1e-6);
  assert.equal(b.u.skill.sp, sp, 'no SP meanwhile');
});

test('a ReplacementSkill takes an attack\'s place: its interval starts at the cast', () => {
  const { h, attacks } = field((L) => ({ cast: 'client', onCast: ({ battle }) => L.push(F(battle.time)) }), { ...OWN, own: undefined });
  h.run(3);
  const t0 = F(h.hooksOf('skillStart')[0].t);
  // (a clip shorter than the interval: a tick after it is over)
  assert.equal(attacks()[0].f, t0 + 31 + 10, 'the next swing one interval after the cast, not at the clip\'s end');
});

test('a cast that fills the interval it takes (the clip\'s own, or slowed down to it) is over with it: the next attack starts right then, however its hit gets there', () => {
  for (const cast of [{ by: 'clip' }, { fit: 'stretch' }]) for (const way of [{}, { shot: 0 }, { life: 0.2 }]) {
    const { h, u } = field((L) => ({ cast: 'client', attack: { atkScale: 3 } }), { dur: 0.8, hits: [0.4], ...cast, ...way });
    h.runUntil(() => u.skill.activations === 1, 2);
    const t0 = F(h.hooksOf('skillStart')[0].t), T = cast.by ? 24 : 30;
    h.runUntil(() => u.swing, 3);
    assert.equal(F(h.b.time) - t0, T + 1, JSON.stringify({ ...cast, ...way }));
  }
});

test('opened in the middle of a swing: that attack is not made, its interval runs on under a CastSkill; a ReplacementSkill sets its own', () => {
  for (const own of [1, undefined]) {
    const { h, u, attacks } = field(() => ({ cast: 'client', trigger: 'NEVER' }), { ...OWN, own });
    let swung = null;
    h.b.on('tick', () => { if (swung == null && u.swing) swung = F(h.b.time); });
    assert.ok(h.runUntil(() => swung != null, 2), 'a swing under way');
    h.step(4);   // 4 of its 10 frames
    assert.ok(u.skill.activate('test', { free: true }));
    const t0 = F(u.skill.lastStart);
    h.run(2);
    const from = own ? swung : t0;
    assert.ok(own ? from + 31 > t0 + 25 : true, 'the clip is over before the interval');
    // (cast between two ticks: the interval counts from the tick to come)
    assert.equal(attacks()[0].f, from + 31 + 10, own ? 'one interval after the cut swing\'s start' : 'one interval after the cast');
  }
});

test('aim: whom it hits is picked as the clip starts, on its first strike frame, anew on every one or when the first of them is gone', () => {
  const run = (aim, hits = [0.4]) => {
    const got = [];
    const { h, u } = field(() => ({ cast: 'client', aim: ({ battle, unit }) => battle.enemiesInKeys(unit.rangeKeys, unit, unit.profile),
      onCast: ({ hit, targets }) => got.push([hit, targets.map((e) => e.defId.replace('enemy_', '')).sort()]) }), { ...OWN, hits, aim }, { enemies: [[10, 6], [10, 5], [10, 7]], atkCd: 99, sp: 0 });
    h.step();
    const [stays, leaves, dies] = h.enemies();
    u.skill.gainSp(99);
    assert.ok(u.skill.activate('test'));
    h.step(3);
    leaves.x = 12; h.b.kill(dies);
    h.spawn('late', { pos: [10, 7] });
    h.run(0.4);   // past the first strike frame
    stays.x = 12;
    h.run(1);
    return got;
  };
  assert.deepEqual(run(undefined), [[0, ['e', 'e']]], 'at the cast: the one that left is still hit, the dead one missed, the newcomer spared');
  assert.deepEqual(run('hit'), [[0, ['e', 'late']]]);
  assert.deepEqual(run('hit', [0.4, 0.7]), [[0, ['e', 'late']], [1, ['e', 'late']]], 'on the first strike frame, for all of them');
  assert.deepEqual(run('each', [0.4, 0.7]), [[0, ['e', 'late']], [1, ['late']]]);
  assert.deepEqual(run('lost', [0.4, 0.7]), [[0, ['e', 'e']], [1, ['e', 'e']]], 'its first target lives: the same ones all along');
});

test('with an attack of its own: made on the strike frame at the skill\'s numbers; onCast before it; the skill ends with its clip', () => {
  const { h, u, log, attacks } = field((L) => ({ cast: 'client', attack: { atkScale: 3 }, onCast: ({ targets }) => L.push(targets.length) }), OWN);
  h.run(3);
  const t0 = F(h.hooksOf('skillStart')[0].t);
  assert.deepEqual(attacks().slice(0, 2), [{ f: t0 + 13, skill: true }, { f: t0 + 25 + 10, skill: false }]);
  assert.equal(h.hooksOf('damaged').find((c) => c.source === u).amount, 300);
  assert.deepEqual([log, F(h.hooksOf('skillEnd')[0].t)], [[1], t0 + 25]);
  // a stun over the strike frame loses it; the clip runs out all the same
  const s = field(() => ({ cast: 'client', attack: { atkScale: 3 } }), OWN);
  assert.ok(s.h.runUntil(() => s.u.skill.cast, 2));
  const c0 = F(s.u.skill.lastStart);
  s.h.b.applyStatus(s.u, 'stun', { duration: 0.5, force: true });
  s.h.run(2.5);
  assert.ok(s.attacks().every((a) => !a.skill), 'no strike');
  assert.equal(F(s.h.hooksOf('skillEnd')[0].t), c0 + 25);
});

test('缴械 over the strike frame stops ordinary attacks only: a CastSkill\'s blow comes, one that takes an attack\'s place (ReplacementSkill) is lost', () => {
  for (const attack of [{ atkScale: 3 }, undefined]) {
    for (const own of [1, undefined]) {
      const { h, u, log, attacks } = field((L) => ({ cast: 'client', attack, aim: ({ battle }) => battle.enemies.slice(), onCast: ({ targets }) => L.push(targets.length) }), { ...OWN, own });
      assert.ok(h.runUntil(() => u.skill.cast, 2));
      h.b.addBuff(u, { key: 'test:disarm', flags: { disarm: true }, duration: 1 });
      h.castHits(u);
      assert.deepEqual([log, attacks().length], own ? [[1], attack ? 1 : 0] : [[], 0], `${own ? 'its own cast' : 'in an attack\'s place'}, ${attack ? 'an attack' : 'an effect'}`);
      h.run(0.8);
      assert.equal(h.hooksOf('skillEnd').length, 1, 'the clip runs out all the same');
    }
  }
});

test('no clip known (a plugin\'s operator): its effect at the cast, its attack in place of the next one', () => {
  const moment = field((L) => ({ cast: 'client', aim: ({ battle, unit }) => battle.enemiesInKeys(unit.rangeKeys, unit, unit.profile),
    onCast: ({ battle, targets, hits }) => L.push([F(battle.time), targets.length, hits]) }), null);
  moment.h.run(1);
  assert.deepEqual(moment.log, [[F(moment.h.hooksOf('skillStart')[0].t), 1, 1]]);
  assert.equal(moment.u.skill.cast, null);
  const next = field((L) => ({ cast: 'client', attack: { atkScale: 3 }, onCast: () => L.push('cast') }), null);
  next.h.run(1);
  assert.deepEqual(next.attacks()[0], { f: F(next.h.hooksOf('skillStart')[0].t) + 10, skill: true });
  assert.deepEqual(next.log, ['cast']);
});

test('the \'skill\' event tells the client how fast the clip plays when that is not its own speed', () => {
  const on = (row, bat = 1) => {
    const { h } = field(() => ({ cast: 'client' }), { ...OWN, ...row });
    h.unit('op').base.bat = bat;
    h.run(1);
    return h.eventsOf('skill')[0].slice(2);
  };
  assert.deepEqual(on({}), [1]);
  assert.deepEqual(on({ dur: 2 }), [1, 2], 'twice as fast');
  assert.deepEqual(on({ dur: 0.5, hits: [0.2], fit: 'stretch' }), [1, 0.5], 'half as fast');
  assert.deepEqual(on({ dur: 2, by: 'clip' }), [1]);
});
