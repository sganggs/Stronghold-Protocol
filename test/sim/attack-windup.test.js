// test/sim/attack-windup.test.js — an operator's / summon's attack strikes after its wind-up (攻击前摇, DESIGN §37.522):
// the swing starts when its cooldown is over and a target is there, the targets are locked then, and the strike comes on
// the first frame after the clip's strike frame (data/chess.json `attackAnim` / `skillAnims`, from the Spine skeletons;
// server/sim/attackClock.js, ai.js allyWindup / updateAlly). The interval runs on whatever happens to the swing (§37.557). Frame data: 方舟测评#44 娜仁图亚, #34 莱伊, #69 怒潮凛冬 S3,
// #70 凯尔希·思衡托 S2. Enemies keep their own swing (test/sim/feedback5-enemy-swing.test.js), now on the same frame rule.
// Run: node --test test/sim/attack-windup.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeBattle, chessRec, enemyRec, checkInvariants } from '../helpers/battleHarness.js';
import { strikeFrames, allyWindup, attackWindup, attackStand } from '../../server/sim/ai.js';

const T = 1 / 30;
const CLIP = { clip: 'Attack', dur: 1, hit: 16 * T };   // 娜仁图亚's Attack: strike frame 16 of 30
const SPAWN = 15;                                       // the dummy appears in tick 15 (0.5 s)
const done = (h) => { checkInvariants(h.b); assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0])); };

/** An operator 2 tiles from where a dummy appears at 0.5 s. `o`: chessRec options; `kit`: a SkillSpec for its skill. */
function field(o = {}, { kit = null, enemies = null, hp = 1e9 } = {}) {
  const h = makeBattle({
    defs: {
      chess: { t_a: chessRec({ id: 't_a', skill: null, rangeGrid: [[0, 0], [0, 1], [0, 2]], attackAnim: CLIP, ...o,
        stats: { atk: 100, bat: 1, maxHp: 1e9, def: 1e6, ...o.stats } }) },
      enemies: { enemy_dummy: enemyRec({ key: 'enemy_dummy', hp, speed: 0, mass: 0, atk: 0 }) },
    },
    units: [{ chessId: 't_a', row: 10, col: 4 }],
    enemies: enemies ?? [{ key: 'enemy_dummy', pos: [10, 6], time: 0.5 }],
    autoFinish: false, timeLimit: 60, ...(kit ? { kits: { t_a: () => ({ skill: kit }) } } : {}),
  });
  const strikes = [];
  h.b.on('attack', (c) => { if (c.attacker.side === 'ally') strikes.push(h.b.tickCount); });
  return { h, u: h.unit('t_a'), strikes };
}
const gaps = (l) => l.slice(1).map((t, i) => t - l[i]);

test('strikeFrames: the first frame after the clip\'s strike frame, the clip played faster when the attacks come quicker and never slower (方舟测评 #44 / #34 / #69 / #70)', () => {
  const f = (hit, dur, iv) => strikeFrames(hit * T, dur * T, iv * T);
  assert.equal(f(16, 30, 30), 17, '娜仁图亚 「以抬手那一帧为原点，前摇为17帧」');
  assert.equal(f(16, 30, 20), 11, '「攻击间隔20帧时前摇被缩短至11帧」 (16 × 20 / 30 = 10.7)');
  assert.equal(f(16, 30, 43), 17, '寒冷 (43 frames): 「前摇吃加攻速，却不吃减攻速」');
  assert.equal(f(11, 48, 48), 12, '莱伊 「有子弹时前摇为12帧」');
  for (const [hit, want] of [[33, 34], [84, 85], [133, 134], [182, 183], [233, 234]]) assert.equal(f(hit, 277, 277), want, `怒潮凛冬 S3 ${hit}`);
  assert.equal(f(16, 90, 86), 16, '凯尔希·思衡托 S2: 86-frame shots, 15.3 → its first shot 16 frames into the 黄条 (22 → 38)');
  assert.equal(f(30, 30, 30), 30, 'at most one interval');
  assert.equal(f(0, 30, 30), 1, 'a strike frame at 0: the next frame');
});

test('an operator swings when a target appears and strikes 17 frames later (娜仁图亚\'s clip), then once per interval; faster attacks shorten the wind-up, slower ones do not lengthen it', () => {
  // an interval longer than the clip is seen to be over a tick after it is (42.9 → 44); one the clip fills is the nearest number of ticks
  for (const [aspd, ivF, wF, gap] of [[100, 30, 17, 30], [150, 20, 11, 20], [70, 43, 17, 44]]) {
    const { h, u, strikes } = field({ stats: { aspd } });
    h.run(5);
    assert.equal(Math.round(u.s.interval * 30), ivF);
    assert.equal(allyWindup(h.b, u), wF);
    assert.equal(strikes[0], SPAWN + wF, `ASPD ${aspd}: the first strike (it used to land in the tick the target appeared)`);
    assert.ok(strikes.length >= 3 && gaps(strikes).every((g) => g === gap), `ASPD ${aspd}: gaps ${gaps(strikes)}`);
    done(h);
  }
});

test('while it blocks an enemy an operator strikes with the clip it has for that (银灰: Attack 15 of 40, Combat 22 of 40)', () => {
  const clip = { clip: 'Attack', dur: 40 * T, hit: 15 * T, blocked: { clip: 'Combat', dur: 40 * T, hit: 22 * T } };
  const two = { attackAnim: clip, stats: { bat: 1.5, blockCnt: 1 } };
  const far = field(two);
  far.h.run(4);
  assert.equal(far.strikes[0], SPAWN + 16, 'nobody blocked: his ranged clip');
  done(far.h);
  const near = field(two, { enemies: [{ key: 'enemy_dummy', pos: [10, 4], time: 0.5 }] });
  near.h.run(4);
  assert.equal(near.u.blocking.length, 1);
  assert.equal(near.strikes[0], SPAWN + 23);
  assert.ok(gaps(near.strikes).every((g) => g === 46), 'an interval of 45 over a clip of 40');
  done(near.h);
  // the records of the data: only a blow whose timing differs is written
  const C = JSON.parse(readFileSync(new URL('../../data/chess.json', import.meta.url), 'utf8'));
  const of = (name) => Object.values(C).find((c) => c.name === name)?.attackAnim;
  assert.deepEqual(of('银灰'), { clip: 'Attack', dur: 1.333, hit: 0.5, max: 1.1, life: 0.22, blocked: { clip: 'Combat', dur: 1.333, hit: 0.733, max: 1.1, shot: 0 } });
  assert.equal(of('能天使').blocked, undefined);
});

test('attack SP comes with the strike, not with the swing', () => {
  const { h, u, strikes } = field({ skill: { spType: 'INCREASE_WHEN_ATTACK', spCost: 10, initSp: 0, durationType: 'NONE', duration: 10 } },
    { kit: { kind: 'duration', duration: 10, trigger: 'NEVER' } });
  const spAt = [];
  let sp = 0;
  h.b.on('tick', () => { if (u.skill.sp > sp) spAt.push(h.b.tickCount); sp = u.skill.sp; });
  h.run(3);
  assert.ok(strikes.length >= 2);
  assert.deepEqual(spAt.slice(0, strikes.length), strikes, 'one SP on each strike tick');
  done(h);
});

test('a stun during the wind-up cuts the swing: no damage, and its interval runs on — the next swing when that is over, with the whole wind-up', () => {
  const { h, u, strikes } = field();
  h.step(SPAWN + 5);                    // 5 frames into the first swing
  assert.ok(u.swing, 'swinging');
  h.b.applyStatus(u, 'stun', { duration: 0.1 });
  let back = null;
  h.b.on('tick', () => { if (back == null && u.canAct) back = h.b.tickCount; });
  h.run(2);
  assert.ok(back != null);
  assert.ok(!strikes.includes(SPAWN + 17), 'the cut swing never struck');
  assert.ok(back < SPAWN + 30, `able to act again in tick ${back}`);
  assert.equal(strikes[0], SPAWN + 31 + 17, 'one interval after the cut swing\'s start (its clip no longer fills it: seen a tick later)');
  done(h);
});

test('the swing locks its target: one that dies before the strike is a miss (空A) — no attack, no interval: the next swing at once', () => {
  const { h, u, strikes } = field();
  h.step(SPAWN + 5);
  const e = h.enemy('enemy_dummy');
  assert.ok(u.swing && u.swing.targets.includes(e));
  h.b.dealDamage(null, e, { amount: 1e12, type: 'true' });
  assert.ok(!e.alive);
  h.spawn('enemy_dummy', { pos: [10, 6] });   // another target at once
  h.run(3);
  assert.ok(!strikes.includes(SPAWN + 17), 'no strike at the dead target');
  assert.equal(strikes[0], SPAWN + 17 + 17, 'the next swing starts as the missed one would have struck');
  done(h);
});

test('a range-locked attack (allInRange) takes the targets in range at the strike; any other attack the ones its swing locked', () => {
  for (const allInRange of [true, false]) {
    const { h } = field({}, {
      kit: allInRange ? { kind: 'passive', targeting: { allInRange: true } } : null,
      enemies: [{ key: 'enemy_dummy', pos: [10, 6], time: 0.5 }, { key: 'enemy_dummy', pos: [10, 5], time: 0.5 + 8 * T }],
    });
    const hitIds = [];
    h.b.on('attack', (c) => { if (c.attacker.side === 'ally' && !hitIds.length) hitIds.push(...c.targets.map((t) => t.id)); });
    h.run(1.5);
    assert.equal(hitIds.length, allInRange ? 2 : 1, allInRange ? 'both: the second came into range during the wind-up' : 'the one locked at the swing');
    done(h);
  }
});

test('a running skill swings with its own clip (`skillAnims`); a skill clip with no strike frame has no wind-up (逻各斯 S2\'s beam, 伊芙利特 S2)', () => {
  for (const [clip, wF] of [[{ clip: 'Skill_1_Loop', dur: 1, hit: 8 * T }, 9], [{ clip: 'Skill_1_Loop', dur: 1 }, 0]]) {
    const { h, u, strikes } = field({ skillAnims: { 1: clip }, skill: { spCost: 1, initSp: 1, durationType: 'NONE', duration: 30 } },
      { kit: { kind: 'duration', duration: 30 } });
    h.run(2);
    assert.ok(u.skill.active, 'cast at the first swing (DEFAULT: about to attack)');
    assert.equal(allyWindup(h.b, u), wF);
    assert.equal(strikes[0], SPAWN + wF, wF ? 'the skill clip\'s wind-up' : 'no wind-up: the strike as the swing starts');
    done(h);
  }
});

test('the stance of a carried skill is its operator\'s attack clip all along (`skillAnims[].carried`: 引星棘刺 with S3 strikes on frame 22, with S2 on 16; 傀影 with S2, a passive, on 13, with S1 on 9)', () => {
  const swing = (unit, active) => {
    const h = makeBattle({ units: [{ uid: 1, row: 10, col: 3, ...unit }], autoFinish: false, timeLimit: 30 });
    h.step();
    const u = h.unit(1);
    assert.equal(u.skill.active, active);
    return [allyWindup(h.b, u), u.def.skillAnims?.[unit.skillIndex ?? unit.diy.skillIndex]?.carried];
  };
  const thorns = (skillIndex) => swing({ chessId: 'chess_char_5_15_a', skillIndex }, false);
  const phantom = (skillIndex) => swing({ diy: { slot: 'chess_char_5_diy1_a', charId: 'char_250_phatom', skillIndex }, elite: true }, true);
  assert.deepEqual([thorns(2), thorns(1)], [[22, true], [16, undefined]]);
  assert.deepEqual([phantom(1), phantom(0)], [[13, true], [9, undefined]]);
});

test('an ammo skill\'s tail runs to the end of its last attack\'s cycle: the interval from that swing, less its wind-up', () => {
  const { h, strikes } = field({ skillAnims: { 1: { clip: 'Skill_1_Loop', dur: 1, hit: 8 * T } }, skill: { spCost: 1, initSp: 1, durationType: 'NONE' } },
    { kit: { kind: 'ammo', ammo: 2 } });
  let end = null;
  h.b.on('skillEnd', () => { if (end == null) end = h.b.tickCount; });
  h.run(3);
  assert.deepEqual(strikes.slice(0, 2), [SPAWN + 9, SPAWN + 30 + 9]);
  assert.equal(end, SPAWN + 60, 'the skill ends when the next swing could start (it used to end one whole interval after the strike)');
  done(h);
});

test('no attack clip known: the strike as the swing starts (the rule before §37.522)', () => {
  const { h, u, strikes } = field({ attackAnim: undefined });
  h.run(2);
  assert.equal(allyWindup(h.b, u), 0);
  assert.equal(strikes[0], SPAWN);
  done(h);
});

test('enemies: the strike on the first frame after the clip\'s strike frame too (attackWindup)', () => {
  const w = (anim, interval) => Math.round(attackWindup({ def: { attackAnim: anim }, s: { interval } }) * 30);
  assert.equal(w({ dur: 1, hit: 16 * T }, 1), 17);
  assert.equal(w({ dur: 1, hit: 16 * T }, 20 * T), 11);
  assert.equal(w(undefined, 1), 0);
});

// ---- Grok review of §37.522 (each failed before its fix) ----

test('a swing keeps the attack it started with: a skill attack stays one when the skill ends during the wind-up; a "next attack" cast meanwhile waits for the next swing', () => {
  // a 40-frame duration skill with ×5 attacks cast at the first swing (tick 15): the swing at 45 strikes at 62, after the end at 55
  const hits = (h, u) => { const l = []; h.b.on('damaged', (c) => { if (c.source === u && c.dmg?.isAttack) l.push(Math.round(c.amount)); }); return l; };
  {
    const { h, u } = field({ skill: { spCost: 1, initSp: 1, durationType: 'NONE', duration: 40 / 30 } },
      { kit: { kind: 'duration', duration: 40 / 30, attack: { atkScale: 5 } } });
    const got = hits(h, u);
    let end = null;
    h.b.on('skillEnd', () => { end ??= h.b.tickCount; });
    h.run(3.5);
    assert.equal(end, SPAWN + 40);
    assert.deepEqual(got.slice(0, 3), [500, 500, 100], 'the swing started under the skill (tick 45) strikes as a skill attack at 62');
    done(h);
  }
  {
    const { h, u } = field({ skill: { spCost: 1, initSp: 0, durationType: 'NONE' } }, { kit: { kind: 'instant', trigger: 'NEVER', attack: { atkScale: 5 } } });
    const got = hits(h, u);
    h.step(SPAWN + 5);                  // 5 frames into the first swing
    assert.ok(u.swing);
    u.skill.gainSp(1, 'init');
    assert.ok(u.skill.activate('test'));
    h.run(3);
    assert.deepEqual(got.slice(0, 3), [100, 500, 100], 'the swing in the air stays plain; the next one is the skill attack');
    done(h);
  }
});

test('a passive\'s deployment window (`skillAnimUntil`) does not pick the skill clip: the first swing after deployment is a plain one', () => {
  const { h, u, strikes } = field({ skillAnims: { 1: { clip: 'Skill_1', dur: 1, hit: 4 * T } }, skill: { spCost: 0, initSp: 0, durationType: 'NONE', duration: 0 } },
    { kit: { kind: 'passive', duration: 0 }, enemies: [{ key: 'enemy_dummy', pos: [10, 6], time: 0 }] });
  let swingAt = null;
  h.b.on('tick', () => { if (swingAt == null && u.swing) swingAt = h.b.tickCount; });
  h.run(1);
  assert.ok(u.skillAnimUntil > 0, 'the passive opened its window');
  assert.equal(strikes[0], swingAt + 17, 'the attack clip\'s wind-up (17), not the skill clip\'s (5)');
  done(h);
});

test('an enemy stands for its clip: the strike a frame after the strike frame, the rest of the clip after it, and two ticks back to walking (one after a blow at its blocker)', () => {
  for (const [interval, clipF] of [[1, 30], [20 * T, 20]]) {
    for (const [blockedBy, back] of [[null, 2], [{}, 1]]) {
      const out = attackStand({ def: { attackAnim: { dur: 1, hit: 16 * T } }, s: { interval }, blockedBy });
      assert.equal(Math.round((out.wind + out.rest) * 30 * 1000) / 1000, clipF + back, `interval ${interval}`);
    }
  }
});

test('a wind-up as long as the interval: one strike per interval, not per interval + 1 frame', () => {
  const { h, strikes } = field({ attackAnim: { clip: 'Attack', dur: 1, hit: 29 * T } });
  h.run(4);
  assert.ok(strikes.length >= 3);
  assert.equal(strikes[0], SPAWN + 30);
  assert.ok(gaps(strikes).every((g) => g === 30), `gaps ${gaps(strikes)}`);
  done(h);
});

test('a retreat clears a swing under way', () => {
  const { h, u } = field();
  h.step(SPAWN + 5);
  assert.ok(u.swing);
  h.b.retreat(u);
  assert.equal(u.swing, null);
  done(h);
});

test('凯尔希·思衡托 S2 against 方舟测评#70\'s frame chart: 黄条 22, first shot 38, one every 86 frames, the tenth 812, the end 882 (the video 883; before §37.522 the shots came 16 frames early and the end at 898)', () => {
  for (const [slot, elite] of [['chess_char_5_diy1_a', false], ['chess_char_6_diy1_a', true]]) {
    const h = makeBattle({
      defs: { enemies: { enemy_dummy: enemyRec({ key: 'enemy_dummy', hp: 1e9, speed: 0, mass: 0 }) } }, timeLimit: 900, autoFinish: false, seed: 5,
      flags: { dpInit: 99, dpPerSec: 0, dpMax: 999 },
      units: [{ uid: 1, diy: { slot, charId: 'char_1052_kalts2', skillIndex: 1 }, elite, row: 10, col: 4 }, { uid: 3, chessId: 'chess_char_1_02_a', row: 10, col: 7 }],
    });
    h.step();
    const u = h.unit(1), yak = h.unit(3);
    h.spawn('enemy_dummy', { pos: [10, 6] });
    h.run(3);                           // idle, her attack ready
    u.skill.gainSp(999);
    yak.hp = yak.s.maxHp * 0.3;         // an injured ally on her y-11: the cast
    let cast = null;
    const ev = [];
    h.b.on('tick', () => { if (cast == null && (u.skill.cast || u.skill.active)) cast = h.b.tickCount; });
    h.b.on('skillStart', (c) => { if (c.unit === u) ev.push(['bar', h.b.tickCount]); });
    h.b.on('attack', (c) => { if (c.attacker === u) ev.push(['shot', h.b.tickCount]); });
    h.b.on('skillEnd', (c) => { if (c.unit === u) ev.push(['end', h.b.tickCount]); });
    h.run(40);
    const at = (k) => ev.filter(([x]) => x === k).map(([, t]) => t - cast);
    assert.deepEqual(at('bar').slice(0, 1), [22], `elite ${elite}: 黄条`);
    const shots = at('shot').filter((t) => t <= at('end')[0]);
    assert.deepEqual(shots, Array.from({ length: 10 }, (_, i) => 38 + 86 * i), `elite ${elite}: ten shots, 38 … 812`);
    assert.equal(at('end')[0], 882, `elite ${elite}: the end (the video 883)`);
    done(h);
  }
});

test('a timed skill whose 黄条 starts during a swing (not cast "about to attack") resets the attack: the swing is cut and the next one, the skill\'s, starts at once (方舟测评#44 「二三技能开启时都会重置攻击动画和投掷物」)', () => {
  const { h, u, strikes } = field({ skillAnims: { 1: { clip: 'Skill_1_Loop', dur: 1, hit: 8 * T } }, skill: { spCost: 10, initSp: 0, durationType: 'NONE', duration: 30 } },
    { kit: { kind: 'duration', duration: 30, trigger: 'SP_FULL', attack: { atkScale: 5 } } });
  const got = [];
  h.b.on('damaged', (c) => { if (c.source === u && c.dmg?.isAttack) got.push([h.b.tickCount, Math.round(c.amount)]); });
  let start = null;
  h.b.on('skillStart', () => { start ??= h.b.tickCount; });
  h.step(SPAWN + 5);                  // 5 frames into the first swing (a plain one)
  assert.ok(u.swing && !u.skill.active);
  u.skill.gainSp(10, 'init');         // SP_FULL: the cast in the next tick's skill update, before the attack update
  h.run(1.5);
  assert.equal(start, SPAWN + 5);
  assert.ok(!strikes.includes(SPAWN + 17), 'the plain swing was cut');
  assert.deepEqual(got[0], [start + 9, 500], 'the skill\'s swing from the 黄条 on, its clip\'s 9-frame wind-up');
  done(h);
});
