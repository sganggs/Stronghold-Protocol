// test/sim/feedback5-enemy-swing.test.js — an enemy's normal attack strikes at its clip's damage frame, and a stun before the
// frame cuts the swing (GitHub #187 point 1 「短轴眩晕无法打断敌人攻击，比如：六卡西米尔、异德三、忍冬三」, #170; PRTS 状态机
// ATTACK / COMBAT "每帧检查异常状态，若有则切换到异常状态的状态", PRTS 异常效果 STUNNED / DISARMED "正在进行的普通攻击将被中断") —
// server/sim/ai.js updateEnemy / enemyAttack / attackWindup. The damage frame is data/enemies.json `attackAnim.hit` (the
// clip's strike frame), shortened with the clip when the attacks come quicker than it; no clip known ⇒ no wind-up. Its interval runs
// from the start of each swing whatever happens to it (§37.557): a cut swing costs the attack, a stun between two costs nothing.
// Run: node --test test/sim/feedback5-enemy-swing.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, enemyRec, chessRec, checkInvariants } from '../helpers/battleHarness.js';
import { TICK } from '../../server/sim/constants.js';
import { attackWindup, strikeFrames } from '../../server/sim/ai.js';

const HIT = 0.4;      // the clip's strike frame
const BAT = 2;        // attack interval
const GAP = 61 * TICK;   // … one tick more: it is longer than the 1 s clip (attackClock.js)
const near = (a, b, msg, ticks = 2) => assert.ok(Math.abs(a - b) <= ticks * TICK + 1e-9, `${msg}: ${a.toFixed(3)} vs ${b.toFixed(3)}`);

/** A wall operator and one enemy (melee on the wall's tile — blocked at once —, or ranged 3 tiles away). */
function field({ ranged = false, clip = true, blocked = null } = {}) {
  const rec = {
    ...enemyRec({ key: 'enemy_sw', hp: 1e9, atk: 100, bat: BAT, speed: 0, ...(ranged ? { range: 3 } : null) }),
    ...(clip ? { attackAnim: { clip: 'Attack', dur: 1, hit: HIT, ...(blocked ? { blocked } : null) } } : null),
  };
  const h = makeBattle({
    defs: { chess: { t_wall: chessRec({ id: 't_wall', stats: { maxHp: 1e9, atk: 0, def: 0 }, skill: null }) }, enemies: { enemy_sw: rec } },
    units: [{ chessId: 't_wall', row: 10, col: 6 }], enemies: [{ key: 'enemy_sw', pos: ranged ? [10, 9] : [10, 6] }],
    content: 'none', autoFinish: false, timeLimit: 60, hooks: ['attack', 'damaged'], captureNoisy: true,
  });
  h.step();
  return { h, e: h.enemy('enemy_sw'), wall: h.unit('t_wall') };
}
const strikes = (h, e) => h.hooksOf('attack').filter((c) => c.attacker === e).map((c) => c.t);
const hits = (h, e) => h.hooksOf('damaged').filter((c) => c.source === e && c.dmg.isAttack).map((c) => c.t);
const done = (h) => { checkInvariants(h.b); assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0])); };

test('attackWindup: the first frame after the clip\'s strike frame (§37.522), shortened with the clip when the attacks come quicker than it; 0 with no clip', () => {
  const w = (anim, interval) => attackWindup({ def: { attackAnim: anim }, s: { interval } });
  // 0.4 s hit → 12 frames, then one frame: 13 frames = 13/30
  assert.equal(strikeFrames(0.4, 1, 2), 13);
  assert.equal(w({ dur: 1, hit: 0.4 }, 2), 13 * TICK);
  // shortened clip: 1 s hit of a 2 s clip played in a 1 s interval → floor(30 × 30/60) + 1 = 16 frames
  assert.equal(strikeFrames(1, 2, 1), 16);
  assert.equal(w({ dur: 2, hit: 1 }, 1), 16 * TICK);
  // no strike frame named: half the clip (0.5 s = 15 frames) + 1 frame = 16 frames
  assert.equal(strikeFrames(0.5, 1, 2), 16);
  assert.equal(w({ dur: 1 }, 2), 16 * TICK, 'no strike frame named: half the clip, then one frame');
  assert.equal(w(undefined, 2), 0);
});

test('a blocked enemy swings when its cooldown is over and strikes at the damage frame: the first strike one wind-up after the block (its cooldown long over), then one per attack interval', () => {
  const { h, e } = field();
  const t0 = h.b.time;   // blocked in the first tick
  h.run(4.6);
  const s = strikes(h, e);
  assert.ok(s.length >= 3, `${s.length} strikes`);
  near(s[0], t0 + HIT, 'the first strike: the whole wind-up from the block (it used to land at once)');
  near(s[1] - s[0], BAT, 'then one per interval', 1);
  near(s[2] - s[1], BAT, 'then one per interval', 1);
  assert.deepEqual(hits(h, e), s, 'melee: the damage at the strike');
  done(h);
});

for (const dur of [0.1, 0.2]) {
  test(`a ${dur} s stun before the damage frame cuts the swing: no strike at that frame, the next one an interval later (卡西米尔 6's pulse, 忍冬 S3)`, () => {
    const { h, e } = field();
    assert.ok(h.runUntil(() => strikes(h, e).length === 1, 2));
    const t1 = strikes(h, e)[0];
    // its next swing starts at t1 + BAT − HIT; the stun lands 0.2 s into it
    h.runUntil(() => h.b.time >= t1 + BAT - HIT + 0.2 - 1e-9, 3);
    assert.ok(e.swing, 'swinging');
    const tStun = h.b.time;
    h.b.applyStatus(e, 'stun', { duration: dur });
    h.run(GAP + 0.3);
    const s = strikes(h, e);
    assert.equal(s.filter((t) => t > t1 && t < tStun + dur).length, 0, 'the cut swing never struck');
    near(s[1], t1 + 2 * GAP, 'the next strike: the interval of the cut swing ran on, one attack is lost', 0);
    done(h);
  });
}

test('a stun during the cooldown (before the swing) does not hold it up; 缴械 cuts a swing like a stun; a strike already made stays made (a ranged shot in flight lands)', () => {
  // the cooldown: a 0.5 s stun 0.5 s after a strike is over before the next swing starts
  const a = field();
  assert.ok(a.h.runUntil(() => strikes(a.h, a.e).length === 1, 2));
  const t1 = strikes(a.h, a.e)[0];
  a.h.run(0.5);
  a.h.b.applyStatus(a.e, 'stun', { duration: 0.5 });
  a.h.run(BAT + 0.3);
  near(strikes(a.h, a.e)[1], t1 + GAP, 'the interval ran on under the stun', 0);
  done(a.h);
  // 缴械 mid-swing: the swing is cut, the next one an interval after its start
  const b = field();
  assert.ok(b.h.runUntil(() => strikes(b.h, b.e).length === 1, 2));
  const u1 = strikes(b.h, b.e)[0];
  b.h.runUntil(() => b.h.b.time >= u1 + BAT - HIT + 0.2 - 1e-9, 3);
  b.h.b.addBuff(b.e, { key: 'test:disarm', duration: 0.1, flags: { disarm: true } });
  b.h.run(GAP + 0.3);
  near(strikes(b.h, b.e)[1], u1 + 2 * GAP, '缴械 "正在进行的普通攻击将被中断": that attack is lost', 0);
  done(b.h);
  // ranged: stunned just after the strike — the shot flies on and lands
  const c = field({ ranged: true });
  assert.ok(c.h.runUntil(() => strikes(c.h, c.e).length === 1, 3));
  assert.equal(hits(c.h, c.e).length, 0, 'the shot is in flight');
  c.h.b.applyStatus(c.e, 'stun', { duration: 1 });
  c.h.run(0.6);
  assert.equal(hits(c.h, c.e).length, 1, 'a strike already made is not undone');
  done(c.h);
});

test('no attack clip known: no wind-up — it strikes as its swing starts; one that is due under a stun comes right after it', () => {
  const { h, e } = field({ clip: false });
  assert.equal(attackWindup(e), 0);
  h.step();
  assert.equal(strikes(h, e).length, 1, 'struck in its first tick blocked');
  const t1 = strikes(h, e)[0];
  h.runUntil(() => h.b.time >= t1 + BAT - 0.1 - 1e-9, 3);
  h.b.applyStatus(e, 'stun', { duration: 0.1 });
  h.run(0.5);
  near(strikes(h, e)[1], t1 + BAT, 'the interval ran on under the stun', 2);
  done(h);
});

// two attacks: the client's `_attack` with nobody blocking the enemy, `_combat` at its blocker, each with its clip and its interval
const COMBAT = { clip: 'Combat', dur: 1.5, hit: 1 };
const framesOf = (h, e) => strikes(h, e).map((t) => Math.round(t / TICK));

test('an enemy with another blow at its blocker strikes it on that clip\'s frame; free, on its own attack\'s', () => {
  const near1 = field({ blocked: COMBAT }), t0 = near1.h.b.tickCount;
  near1.h.run(6);
  const s = framesOf(near1.h, near1.e);
  assert.ok(Math.abs(s[0] - t0 - 31) <= 1, `blocked: frame 30, the next tick (${s[0] - t0})`);
  assert.deepEqual([s[1] - s[0], s[2] - s[1]], [61, 61]);
  done(near1.h);
  const far = field({ ranged: true, blocked: COMBAT }), t1 = far.h.b.tickCount;
  far.h.run(6);
  assert.ok(Math.abs(framesOf(far.h, far.e)[0] - t1 - 13) <= 1, 'free: frame 12, the next tick');
  done(far.h);
});

test('blocked or let go in the middle: the attack under way is played out on its clip, then the other one follows, in an interval of its own', () => {
  const { h, e, wall } = field({ ranged: true, blocked: COMBAT });
  const hold = (n, on) => { for (let i = 0; i < n; i++) { e.blockedBy = on ? wall : null; h.step(); } };
  assert.ok(h.runUntil(() => e.swing, 1));
  const start = h.b.tickCount - 1;   // (the hook's time is that of the tick's start)
  hold(3, false);
  hold(40, true);     // blocked 3 frames into its shot (1 s long): the blow starts 32 frames after it did (back in MOVE first), long before the shot is ready again
  hold(140, false);   // let go 11 frames into the blow, 45 frames long
  assert.deepEqual(framesOf(h, e).slice(0, 4).map((t) => t - start), [13, 32 + 31, 32 + 45 + 13, 32 + 45 + 61 + 13]);
  done(h);
});
