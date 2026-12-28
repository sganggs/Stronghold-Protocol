// test/sim/slowdown.test.js — 迟钝 (ba.slowdown, the client's `slow_down` template): one share off an enemy's move speed, its attack speed and
// the speed of its clips and skill cooldowns (SLOW_DOWN); which clips it stretches (`_affectedBySlowDown`, docs/research/15-attack-timing-official.md §2).
// Run: node --test test/sim/slowdown.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeBattle, chessRec, enemyRec, checkInvariants } from '../helpers/battleHarness.js';
import * as enemiesMod from '../../server/sim/content/enemies.js';
import * as bossesMod from '../../server/sim/content/bosses.js';
import { slowedClip, swingPlan } from '../../server/sim/attackClock.js';
import { SLOWDOWN, slowdownMods } from '../../server/sim/buffs.js';

const read = (p) => JSON.parse(readFileSync(new URL(`../../data/${p}`, import.meta.url), 'utf8'));
const E = read('enemies.json');
const slow = (h, e, v, duration = 600) => h.b.applyStrongest(e, SLOWDOWN, { duration, value: v, source: null, mods: slowdownMods });
const done = (h) => { checkInvariants(h.b); assert.equal(h.b.errors.length, 0, JSON.stringify(h.b.errors[0])); };

/** A wall operator blocking one enemy. */
function field(key, rec = null) {
  const h = makeBattle({
    defs: { chess: { t_wall: chessRec({ id: 't_wall', stats: { maxHp: 1e9, atk: 0, def: 0 }, skill: null }) }, ...(rec ? { enemies: { [key]: rec } } : null) },
    kits: { t_wall: () => ({ trait: { noAttack: true } }) }, units: [{ chessId: 't_wall', row: 10, col: 6 }], enemies: [],
    content: 'generic', extraContent: [enemiesMod, bossesMod], autoFinish: false, timeLimit: 600, hooks: ['attack'], captureNoisy: true,
  });
  h.step();
  return { h, e: h.spawn(key, { pos: [10, 6], mods: { speedMul: 0 } }) };
}

test('slowedClip: 迟钝 lets a clip play as much slower as the enemy is slowed, to at most 2.5 times its length', () => {
  assert.equal(slowedClip({ dur: 1 }, 0.8).max, 1.25);
  assert.equal(slowedClip({ dur: 1, max: 1.1 }, 0.5).max, 2.2);
  assert.equal(slowedClip({ dur: 1 }, 0.2).max, 2.5);
  assert.equal(slowedClip({ dur: 1, max: -1 }, 0.5).max, -1, 'one that fills its interval does so anyway');
  const c = { dur: 1, hit: 0.5, shot: 0 }, plan = (x, T, s) => { const p = swingPlan(slowedClip({ ...c, ...x }, s), T); return [p.wind, p.end]; };
  assert.deepEqual(plan({}, 4, 1), [16, 30], 'a longer interval alone: the clip as it is');
  assert.deepEqual(plan({}, 4, 0.5), [31, 60], 'half the speed: twice as long, the strike with it');
  assert.deepEqual(plan({ fill: 1 }, 4, 0.5), plan({ fill: 1 }, 4, 1), 'an ability without a clip of its own');
});

/** The ticks from the start of a swing begun under 迟钝 `v` (and with the attack speed cut by `aspd`) to its strike and to the next strike. */
function swing(v, { aspd = 0, key = 'enemy_sw' } = {}) {
  const rec = { ...enemyRec({ key, hp: 1e9, atk: 100, bat: 3, speed: 1 }), attackAnim: { clip: 'Attack', dur: 1, hit: 0.5, shot: 0 } };
  const { h, e } = field(key, rec);
  if (v) slow(h, e, v);
  if (aspd) h.b.addBuff(e, { key: 'test:aspd', persist: true, mods: { aspd } });
  assert.ok(h.runUntil(() => !!e.swing, 10));
  const from = h.b.tickCount - 1;
  h.run(12);
  const at = h.hooksOf('attack').filter((c) => c.attacker === e).map((c) => Math.round(c.t * 30) - from);
  done(h);
  return { wind: at[0], gap: at[1] - at[0], move: e.s.moveSpeed / e.base.moveSpeed };
}

test('in a battle: 迟钝 0.4 stretches interval and swing; the clip of 聆风猎手 and a mere loss of attack speed only the interval', () => {
  const plain = swing(0), slowed = swing(0.4);
  assert.equal(plain.wind, 16);
  assert.equal(slowed.wind, 26, '15 ÷ 0.6 = 25 frames, the strike on the next');
  assert.ok(Math.abs(slowed.gap - 150) <= 1, `3 s ÷ 0.6: ${slowed.gap}`);
  const steady = swing(0.4, { key: 'enemy_2135_shkrbt' });
  assert.equal(steady.wind, 16);
  assert.ok(Math.abs(steady.gap - 150) <= 1, `${steady.gap}`);
  const cold = swing(0, { aspd: -40 });
  assert.equal(cold.wind, 16);
  assert.ok(Math.abs(cold.gap - 150) <= 1, `${cold.gap}`);
});

test('one 迟钝 at a time, the strongest; the share comes off the attack speed after its flat changes and adds to the other percentages', () => {
  const { h, e } = field('enemy_sw', enemyRec({ key: 'enemy_sw', hp: 1e9, atk: 100, bat: 3, speed: 1 }));
  slow(h, e, 0.4);
  slow(h, e, 0.2);
  assert.equal(e.s.slowDown, 0.6);
  assert.equal(e.s.aspd, 60);
  h.b.addBuff(e, { key: 'test:aspd', persist: true, mods: { aspd: 50 } });
  assert.equal(e.s.aspd, 90);
  h.b.addBuff(e, { key: 'test:walk', persist: true, mods: { moveFlat: 1 } });
  const rush = (v) => { h.b.addBuff(e, { key: 'test:rush', persist: true, mods: { movePct: v } }); return e.s.moveSpeed; };
  assert.ok(Math.abs(rush(0.2) - 0.8) < 1e-9, '1 + 0.2 − 0.4');
  assert.ok(Math.abs(rush(2) - 2.6) < 1e-9, '1 + 2 − 0.4');
  assert.equal(rush(-0.7), 0, 'never below 0');
  done(h);
});

/** The ticks between two casts of ability `pick(e)` of enemy `key`, 迟钝 `v` on it all along. */
function castGap(key, prefabKey, v) {
  const { h, e } = field(key);
  if (v) slow(h, e, v);
  const a = e.mem.ab.list.find((x) => x?.sk === e.mem.ab.sk[prefabKey]);
  h.b.dealDamage = () => {};
  const at = [];
  let n = a.casts ?? 0;
  assert.ok(h.runUntil(() => { if ((a.casts ?? 0) > n) { n = a.casts; at.push([h.b.tickCount, a.left, a.castLeft]); } return at.length > 1; }, 200), `${key} ${prefabKey}`);
  done(h);
  return { ticks: at[1][0] - at[0][0], left: at[0][1], clip: at[0][2] };
}

test('an enemy skill under 迟钝: its cooldown runs slower, its clip takes longer; “自在”\'s CrossAttack clip does not', () => {
  // 迷路的巨像: cooldown and a 2.333 s clip
  const cd = E.enemy_2003_rockman.skills.find((s) => s.prefabKey === 'StunAttack').cooldown;
  const plain = castGap('enemy_2003_rockman', 'StunAttack', 0), slowed = castGap('enemy_2003_rockman', 'StunAttack', 0.5);
  assert.ok(Math.abs(plain.clip - 2.333) < 0.05, `${plain.clip}`);
  assert.ok(Math.abs(slowed.clip - 4.667) < 0.05, `${slowed.clip}`);
  assert.ok(plain.ticks >= (cd + 2.333) * 30 - 1, `${plain.ticks}`);
  assert.ok(slowed.ticks >= (cd + 2.333) * 60 - 1, `${slowed.ticks}`);
  const xi = castGap('enemy_1517_xi', 'CrossAttack', 0.5);
  assert.ok(Math.abs(xi.clip - 1.333) < 0.05, `${xi.clip}`);
});

test('the gap between the three shots of 假想敌：管 grows under 迟钝', () => {
  for (const [v, gap] of [[0, 8], [0.4, 13]]) {
    const { h, e } = field('enemy_9021_acduml');
    const echo = h.spawn('enemy_9023_acdums', { pos: [e.y, e.x - 3], mods: { speedMul: 0 } }), at = [], fx = h.b.fx.bind(h.b);
    if (v) slow(h, e, v);
    h.b.fx = (kind, o) => { if (o?.kind === 'echoPulse' && o.x === echo.x) at.push(h.b.tickCount); return fx(kind, o); };
    assert.ok(h.runUntil(() => at.length === 3, 20));
    assert.deepEqual([at[1] - at[0], at[2] - at[1]], [gap, gap], `${v}`);
    done(h);
  }
});

test('SP of an enemy skill does not slow (扎罗\'s FearCage)', () => {
  const { h, e } = field('enemy_1535_wlfmster');
  const a = e.mem.ab.list.find((x) => x?.sk && x.sk === e.mem.ab.sk.FearCage);
  assert.equal(a.sp, true);
  slow(h, e, 0.5);
  const left = a.left;
  h.run(2);
  assert.ok(Math.abs(left - a.left - 2) < 1e-6 || a.left > left, `${left} → ${a.left}`);
  done(h);
});

test('a skill with its strike frame (变异巨岩蛛\'s SummonToken, 0.567 s into a 1 s clip) strikes as much later under 迟钝, and it stands as long', () => {
  const at = (v) => {
    const { h, e } = field('enemy_1133_harchn', read('versions/act3autochess-v3_1_2/enemies.json').enemy_1133_harchn);
    if (v) slow(h, e, v);
    const a = e.mem.ab.list.find((x) => x?.sk === e.mem.ab.sk.SummonToken), from = h.b.tickCount;
    assert.ok(h.runUntil(() => a.casts === 1, 60));
    const cast = h.b.tickCount;
    assert.ok(cast > from);
    assert.ok(h.runUntil(() => h.enemies().length > 1, 10));
    const kid = h.b.tickCount - cast;
    assert.ok(h.runUntil(() => !e.findBuff('ab:channel'), 10));
    done(h);
    return [kid, h.b.tickCount - cast];
  };
  assert.deepEqual(at(0), [18, 30]);
  assert.deepEqual(at(0.5), [35, 60]);
});
