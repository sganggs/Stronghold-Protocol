// test/sim/official-timing.test.js — engine timing rules taken from the official client via the 方舟测评 frame charts
// (DESIGN §37.521, §37.557): attack intervals rounded to whole frames where the attack fills them, natural SP held on the tick a skill that held it ends,
// every ammo skill's tail, the 凋亡 burst's per-second effects from the frame after the burst.
// Run: node --test test/sim/official-timing.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, chessRec, enemyRec, checkInvariants } from '../helpers/battleHarness.js';
import { frameInterval } from '../../server/sim/units.js';
import { ELEMENT } from '../../server/sim/constants.js';
import { unitStatsEntry } from '../../shared/protocol.js';

const frames = (s) => Math.round(s * 30);
const dummy = (o = {}) => enemyRec({ key: 'enemy_dummy', hp: 1e9, speed: 0, mass: 0, ...o });
const done = (h) => { checkInvariants(h.b); assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0])); };

test('attack intervals are whole frames, rounded to the nearest (方舟测评#2 澄闪 / #6 艾丽妮, §37.521), when the attack lasts as long; one longer than its clip is seen to be over a frame after it is (§37.557); a half frame rounds up; at least one frame', () => {
  for (const [sec, want] of [[1.3 / 1.21, 32], [1.3 / 1.42, 27], [1.3 / 1.5, 26], [1.3 / 1.2, 33], [1.6 / 1.28, 38], [1, 30], [0.01, 1]]) {
    assert.equal(frames(frameInterval(sec)), want, `${sec.toFixed(4)} s`);
    assert.ok(Math.abs(frameInterval(sec) * 30 - want) < 1e-9, 'a whole number of ticks');
  }
  // an operator and an enemy attack on those frames
  const h = makeBattle({
    defs: {
      chess: { t_a: chessRec({ id: 't_a', stats: { atk: 100, bat: 1.3, aspd: 121, maxHp: 1e9, def: 1e6 }, skill: null }) },
      enemies: { enemy_dummy: dummy({ atk: 10, bat: 1.7, aspd: 87 }) },
    },
    units: [{ chessId: 't_a', row: 10, col: 4 }], enemies: [{ key: 'enemy_dummy', pos: [10, 4] }],   // on its tile: blocked
    autoFinish: false, timeLimit: 30,
  });
  const ours = [], theirs = [];
  h.b.on('attack', (c) => (c.attacker.side === 'ally' ? ours : theirs).push(h.b.tickCount));
  h.run(10);
  const u = h.unit('t_a'), e = h.enemy('enemy_dummy');
  assert.equal(frames(u.s.interval), 32);
  assert.equal(frames(e.s.interval), 59, '1.7 s at ASPD 87 = 58.6 frames → 59');
  const gaps = (l) => l.slice(1).map((t, i) => t - l[i]);
  assert.ok(ours.length >= 8 && gaps(ours).every((g) => g === 32), `ally gaps ${gaps(ours)}`);
  assert.ok(theirs.length >= 4 && gaps(theirs).every((g) => g === 59), `enemy gaps ${gaps(theirs)}`);
  done(h);
});

test('the detail card shows the interval stat, not its frames: an unbuffed 1.05 s is 1.05 next to its own 1.05 (§37.521)', () => {
  const h = makeBattle({
    defs: { chess: { t_a: chessRec({ id: 't_a', stats: { bat: 1.05 }, skill: null }) } },
    units: [{ chessId: 't_a', row: 10, col: 4 }], autoFinish: false,
  });
  h.step();
  const u = h.unit('t_a');
  assert.equal(frames(u.s.interval), 32, '31.5 frames → 32 for the attacks');
  const e = unitStatsEntry(u, u.s);
  assert.deepEqual([e.interval, e.base.interval], [1.05, 1.05], 'no change shown');
  done(h);
});

/** A sniper with a MANUAL time-SP skill from `kit`, its first cast at once (initSp = cost), a dummy in range. */
function sniper(skill, kit) {
  const h = makeBattle({
    defs: {
      chess: { t_sn: chessRec({ id: 't_sn', profession: 'SNIPER', stats: { atk: 100, bat: 1, spRecovery: 1 }, rangeGrid: [[0, 0], [0, 1], [0, 2], [0, 3]],
        skill: { spCost: 30, initSp: 30, spType: 'INCREASE_WITH_TIME', ...skill } }) },
      enemies: { enemy_dummy: dummy() },
    },
    units: [{ chessId: 't_sn', row: 10, col: 4 }], enemies: [{ key: 'enemy_dummy', pos: [10, 6] }],
    flags: { startOpCooldown: 0 }, autoFinish: false, timeLimit: 60,
    kits: { t_sn: () => ({ skill: kit }) },
    hooks: ['skillStart', 'skillEnd'],
  });
  return { h, u: h.unit('t_sn') };
}

/** Run to the skill's end; [the end's tick, the first tick with natural SP after it] (tickCount of the tick that ran). */
function endAndSp(h, u) {
  let endTick = null, spTick = null, sp = null;
  h.b.on('skillEnd', () => { if (endTick == null) { endTick = h.b.tickCount; sp = u.skill.sp; } });
  h.b.on('tick', () => { if (endTick != null && spTick == null && u.skill.sp > sp + 1e-12) spTick = h.b.tickCount; });
  h.run(30);
  return [endTick, spTick];
}

test('natural SP comes back on the tick after a skill that held it ends — every frame chart has 「结束 X / 第 X+1 帧回复SP」 (塔露拉 S1 37 / 38, 冻河 S3 626 / 627, §37.521)', () => {
  // a duration skill
  {
    const { h, u } = sniper({ duration: 2 }, { kind: 'duration' });
    const [end, sp] = endAndSp(h, u);
    assert.ok(end != null && h.hooksOf('skillEnd')[0].reason === 'duration');
    assert.equal(sp - end, 1, 'duration: SP from the next tick');
    done(h);
  }
  // a cast clip (the clip ends in the skill tick, before the SP step of that tick)
  {
    const { h, u } = sniper({ duration: 0 }, { kind: 'instant', cast: { time: 37 / 30, hit: 10 / 30 } });
    const [end, sp] = endAndSp(h, u);
    assert.equal(sp - end, 1, 'clip: SP from the next tick');
    const t0 = h.hooksOf('skillStart')[0].t;
    assert.equal(end - frames(t0), 37, 'the clip ends on frame 37 of the cast, SP on 38');
    done(h);
  }
  // an ammo tail (§37.521: every ammo skill)
  {
    const { h, u } = sniper({ duration: 0 }, { kind: 'ammo', ammo: 2, attack: { atkScale: 1.5 } });
    const [end, sp] = endAndSp(h, u);
    assert.equal(h.hooksOf('skillEnd')[0].reason, 'ammo');
    assert.equal(sp - end, 1, 'tail: SP from the next tick');
    done(h);
  }
  // an ammo skill that ends with its last attack (ammoTail 0): that end comes in the attack, after the tick's SP step —
  // SP from the next tick as before
  {
    const { h, u } = sniper({ duration: 0 }, { kind: 'ammo', ammo: 2, attack: { atkScale: 1.5 }, ammoTail: 0 });
    const [end, sp] = endAndSp(h, u);
    assert.equal(sp - end, 1);
    done(h);
  }
  // a keepSp clip never held SP: it keeps coming on its last tick (凛御银灰 S1 「没有阻回」)
  {
    const { h, u } = sniper({ duration: 0 }, { kind: 'instant', cast: { time: 1, hit: 0.5, keepSp: true } });
    let endTick = null, before = null, at = null;
    h.b.on('skillEnd', () => { if (endTick == null) { endTick = h.b.tickCount; before = u.skill.sp; } });
    h.b.on('tick', () => { if (endTick === h.b.tickCount) at = u.skill.sp; });
    h.run(5);
    assert.ok(endTick != null && at > before - 1e-12 && u.skill.sp > 0, 'SP on its end tick too');
    done(h);
  }
});

test('an operator\'s 凋亡 burst: the −1 SP and the 100 arts damage from the frame after the burst, then every second — fifteen (方舟测评#42, §37.521)', () => {
  const h = makeBattle({
    defs: {
      chess: { t_op: chessRec({ id: 't_op', profession: 'CASTER', stats: { atk: 0, maxHp: 1e6, def: 0, res: 0, blockCnt: 0, spRecovery: 0 },
        skill: { spCost: 40, initSp: 30, spType: 'INCREASE_WITH_TIME', duration: 5 } }) },
      enemies: { enemy_dummy: dummy() },
    },
    units: [{ chessId: 't_op', row: 10, col: 4 }], autoFinish: false, timeLimit: 30, content: 'generic',
  });
  h.step();
  const u = h.unit('t_op');
  const f0 = h.b.tickCount;
  h.b.dealDamage(null, u, { type: 'element', element: 'apoptosis', amount: u.gaugeMax });
  assert.ok(u.findBuff('apoptosisBurst'));
  const ticks = [];
  let hp = u.hp;
  h.b.on('tick', () => { if (u.hp < hp - 1e-9) { ticks.push([h.b.tickCount - f0, u.skill.spTotal]); hp = u.hp; } });
  h.run(16);
  assert.deepEqual(ticks.map(([f]) => f), Array.from({ length: ELEMENT.apoptosis.ally.duration }, (_, k) => 1 + 30 * k));
  assert.deepEqual(ticks.slice(0, 3).map(([, sp]) => sp), [29, 28, 27], '−1 SP with each');
  done(h);
});
