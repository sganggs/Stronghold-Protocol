import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeBattle, enemyRec, checkInvariants } from '../helpers/battleHarness.js';
import { KITTED_CHARS } from '../../server/sim/content/kits/index.js';
import { diyPool } from '../../shared/diy.js';
import { performAttack, effectiveProfile } from '../../server/sim/ai.js';
import { canTargetEnemy } from '../../server/sim/targeting.js';
import { flagsOf } from '../../server/sim/snapshot.js';
import { UF } from '../../shared/constants.js';
const C = 'char_4231_clemnt';
const data = Object.fromEntries(['chess', 'backups'].map((f) => [f, JSON.parse(readFileSync(new URL(`../../data/${f}.json`, import.meta.url)))]));
const approx = (a, b, label = '') => assert.ok(Math.abs(a - b) < 1e-5 * Math.max(1, Math.abs(b)), `${label}: ${a} != ${b}`);
const enemy = (key, opts = {}) => enemyRec({ key, hp: 1e8, atk: 0, speed: 0, ...opts });
const defs = { enemies: { dummy: enemy('dummy'), light: enemy('light', { mass: 3 }), mid: enemy('mid', { mass: 4 }), heavy: enemy('heavy', { mass: 9 }),
  five: enemy('five', { mass: 5 }), ten: enemy('ten', { mass: 10 }),
  fly: enemy('fly', { motion: 'FLY' }), zero: enemy('zero', { mass: 0 }), armored: enemy('armored', { def: 100 }) } };
const weightless = (h, e) => h.b.addBuff(e, { key: 'test:weightless', status: 'weightless', mods: { massFlat: -1 } });
function field({ tier = 6, elite = true, skill = 0, potential = 6, dir = 'RIGHT', row = 10, col = 3, flags = {} } = {}) {
  const h = makeBattle({ seed: 23, autoFinish: false, timeLimit: 180, defs, flags,
    hooks: ['damaged', 'attack', 'elementBurst', 'ammoUsed'], captureNoisy: true,
    units: [{ uid: 1, diy: { slot: tier, charId: C, skillIndex: skill }, elite, potential, row, col, dir }] });
  h.step(); return { h, u: h.unit(1) };
}
function done(h) { checkInvariants(h.b); assert.deepEqual(h.b.errors, []); }
/** Cast her skill and run through its 前摇 (§37.520): these tests start at the 黄条 (S2 frame 18, S3 frame 6). */
function start(u) {
  u.skill.gainSp(999, 'init');
  assert.equal(u.skill.activate('test'), true);
  for (let i = 0; i < 30 && u.skill.cast && u.skill.cast.windup; i++) u.skill.battle.step();
  assert.ok(u.skill.active, 'the 黄条');
}
const hits = (h, tag) => h.hooksOf('damaged').filter((c) => c.dmg?.tags?.includes(tag));

for (const tier of [5, 6]) for (const elite of [false, true]) test(`风暴潮 air-only automation retains ground-only normal attacks (${tier}/${elite})`, () => {
  const { h, u } = field({ tier, elite, skill: 1, flags: { startOpCooldown: 3 } });
  const e = h.spawn('fly', { pos: [10, 6] }); u.skill.gainSp(999, 'init');
  h.run(2); assert.equal(u.skill.activations, 0, 'operation cooldown still applies');
  assert.ok(h.runUntil(() => u.skill.active, 2)); h.run(3);
  const damaged = h.hooksOf('damaged').filter(c => c.source === u && c.target === e);
  assert.ok(damaged.length > 0, 'the vortex hits the air-only target');
  assert.ok(damaged.every(c => !c.dmg.isAttack), 'normal attacks remain ground-only'); done(h);
});
test('风暴潮 auto-cast rejects distant/hidden/sleeping flyers and waits through stun', () => {
  const { h, u } = field({ skill: 1 }); u.skill.gainSp(999, 'init');
  h.spawn('fly', { pos: [12, 12] }); h.run(0.3); assert.equal(u.skill.activations, 0);
  const e = h.spawn('fly', { pos: [10, 6] }); h.b.addBuff(e, { key: 'test:hide', flags: { stealth: true } });
  h.run(0.3); assert.equal(u.skill.activations, 0);
  h.b.removeBuff(e, 'test:hide'); h.b.applyStatus(e, 'sleep', { duration: 0.5 });
  h.run(0.3); assert.equal(u.skill.activations, 0);
  h.b.applyStatus(u, 'stun', { duration: 0.6 }); h.run(0.4); assert.equal(u.skill.activations, 0);
  h.run(0.5); assert.equal(u.skill.activations, 1); done(h);
});

test('克莱门莎 is selectable with authored skills in both slots, every form and potential', () => {
  assert.ok(KITTED_CHARS.includes(C));
  for (const tier of [5, 6]) {
    assert.ok(diyPool(tier, { data, kitted: KITTED_CHARS }).includes(C));
    for (const elite of [false, true]) for (const skill of [0, 1, 2]) for (const potential of [1, 6]) {
      const { h, u } = field({ tier, elite, skill, potential });
      assert.equal(u.def.charId, C); assert.equal(u.kit.skillSource, 'skills'); assert.ok(!u.kit.generic);
      assert.equal(u.skill.id, `skchr_clemnt_${skill + 1}`);
      assert.deepEqual([u.profile.dmgType, u.profile.canHitFly, u.s.blockCnt, u.base.bat], ['phys', false, 2, 1.2]);
      assert.ok(u.def.bonds.includes('egirShip'));
      assert.equal(u.skill.rule, skill ? 'ACTIVE_RANGE' : 'DEFAULT');
      done(h);
    }
  }
});

test('生死定夺 checks current versus initial DEF for each physical hit; scales before DEF, never elemental damage', () => {
  for (const potential of [1, 3, 6]) {
    const { h, u } = field({ potential });
    const e = h.spawn('armored', { pos: [10, 6] }); h.b.rng = () => 0.3;
    approx(h.b.dealDamage(u, e, { amount: 1000, type: 'phys' }), 900);
    h.b.addBuff(e, { key: 'test:def', mods: { defFlat: -50 } });
    approx(h.b.dealDamage(u, e, { amount: 1000, type: 'phys' }), 1000 * (potential >= 3 ? 1.5 : 1.35) - 50);
    approx(h.b.dealDamage(u, e, { amount: 1000, type: 'elemental' }), 1000);
    const z = h.spawn('dummy', { pos: [10, 7] }); h.b.addBuff(z, { key: 'test:def', mods: { defFlat: -50 } });
    approx(h.b.dealDamage(u, z, { amount: 1000, type: 'phys' }), 1000);
    done(h);
  }
});

test('习得性防御 handles all facings, boundary tiles, blocked enemies, seamonsters, and damage types', () => {
  for (const dir of ['RIGHT', 'LEFT', 'UP', 'DOWN']) {
    const { h, u } = field({ dir, col: 5 });
    const e = h.spawn('dummy', { pos: [10, 5] });
    const take = (type = 'arts') => { u.hp = u.s.maxHp; return h.b.dealDamage(e, u, { amount: 100, type }); };
    approx(take(), 100 * 0.9 * 0.65); // same tile/column belongs to the forward half-plane
    const [dr, dc] = { RIGHT: [0, 1], LEFT: [0, -1], UP: [1, 0], DOWN: [-1, 0] }[dir];
    e.x = 5 - dc; e.y = 10 - dr; approx(take(), 90);
    e.blockedBy = u; u.blocking.push(e); approx(take(), 90 * 0.65);
    e.def = { ...e.def, tags: ['seamonster'] }; approx(take(), 90 * 0.45);
    approx(take('true'), 100); approx(take('elemental'), 100);
    e.blockedBy = null; u.blocking.length = 0; done(h);
  }
});

test('冲蚀 is every fourth attack and fills erosion from actual post-mitigation damage, with no air target', () => {
  for (const elite of [false, true]) {
    const { h, u } = field({ elite }); const e = h.spawn('dummy', { pos: [10, 4] }); h.b.rng = () => 0.99;
    h.run(5);
    const dealt = h.hooksOf('damaged').filter((c) => c.source === u && c.dmg.isAttack);
    assert.ok(dealt.length >= 4);
    dealt.forEach((c, i) => assert.equal(c.dmg.isSkill, i % 4 === 3));
    const r = hits(h, 'clemnt:rider'); assert.ok(r.length > 0);
    const first = dealt.find((c) => c.dmg.isSkill);
    approx(r[0].amount, first.amount * (elite ? 0.3 : 0.25));
    assert.ok(e.elem.erosion > 0); done(h);
  }
});

test('风暴潮 carries at most eight total weight, excludes flyers/self-bound enemies and releases after three tiles', () => {
  const { h, u } = field({ skill: 1 });
  const es = [0, 1, 2].map(() => h.spawn('light', { pos: [10, 4] }));
  const heavy = h.spawn('heavy', { pos: [10, 4] }), fly = h.spawn('fly', { pos: [10, 4] });
  const bound = h.spawn('zero', { pos: [10, 4] }); h.b.addBuff(bound, { key: 'test:bound', flags: { selfBound: true, noMove: true } });
  start(u); assert.ok(u.s.flags.disarm); h.run(0.7);
  assert.equal(u.mem.clemntCabin.passengers.length, 2);
  assert.equal(u.mem.clemntCabin.mass, 2);
  assert.ok(es[0].s.flags.unblockable && es[0].s.flags.exile && es[0].s.flags.invulnerable && es[0].s.flags.untargetable);
  for (const e of [heavy, fly, bound]) assert.ok(!u.mem.clemntCabin.passengers.includes(e));
  h.run(0.9); assert.ok(u.mem.clemntCabin.stopped); approx(u.mem.clemntCabin.x, 6);
  assert.ok(!u.s.flags.disarm); assert.ok(!es[0].s.flags.unblockable);
  approx(es[0].x, 6); done(h);
});

test('风暴潮 caps passengers at fifteen and cleans them on early skill end', () => {
  const { h, u } = field({ skill: 1 });
  for (let n = 0; n < 20; n++) h.spawn('zero', { pos: [10, 4] });
  start(u); h.run(0.4); assert.equal(u.mem.clemntCabin.passengers.length, 15);
  const es = [...u.mem.clemntCabin.passengers]; u.skill.stop();
  assert.ok(es.every((e) => !e.s.flags.disarm && !e.s.flags.unblockable && !e.s.flags.noMove));
  assert.equal(u.mem.clemntCabin, null); done(h);
});

for (const reason of ['death', 'hidden', 'self-bound', 'teleport-immune', 'no-path']) {
  test(`风暴潮 releases ${reason} passengers before admitting a replacement in the same tick`, () => {
    const { h, u } = field({ skill: 1 });
    const victim = h.spawn('light', { pos: [10, 4] });
    const survivor = h.spawn('light', { pos: [10, 4] });
    start(u); h.run(0.7);
    const c = u.mem.clemntCabin, carry = `clemnt:carry:${u.id}`;
    assert.deepEqual(c.passengers.map((e) => e.id), [victim.id, survivor.id]);
    assert.equal(c.mass, 2);
    // 放逐 holds 无敌: no hit kills a rider; a forced kill (an enemy's own 退场 effect …) still can
    if (reason === 'death') h.b.kill(victim, null);
    if (reason === 'hidden') victim.hidden = true;
    if (reason === 'self-bound') h.b.addBuff(victim, { key: 'test:bound', flags: { selfBound: true } });
    if (reason === 'teleport-immune') victim.def = { ...victim.def, immune: new Set(['teleport']) };
    if (reason === 'no-path') {
      victim.x = 7; victim.y = 12;
      for (const [r, col] of [[11, 6], [11, 7], [11, 8], [12, 6], [12, 8]]) h.b.grid.setObstacle(r, col, true);
      assert.equal(h.b.grid.findPath(12, 7, Math.round(c.y), Math.round(c.x)), null);
    }
    const replacement = h.spawn('light', { pos: [c.y, c.x] });
    h.step();
    assert.deepEqual(c.passengers.map((e) => e.id), [survivor.id, replacement.id]);
    assert.equal(c.mass, 2);
    assert.ok(!victim.findBuff(carry));
    assert.ok(replacement.findBuff(carry));
    approx(replacement.x, c.x); approx(survivor.x, c.x);
    h.step(); assert.equal(c.mass, 2, 'released weight is returned only once');
    done(h);
  });
}

for (const [kind, count] of [['zero', 15], ['mid', 1]]) {
  test(`风暴潮 frees the ${kind === 'zero' ? 'fifteenth slot' : 'four-weight budget'} after a passenger dies`, () => {
    const { h, u } = field({ skill: 1 });
    const riders = Array.from({ length: count }, () => h.spawn(kind, { pos: [10, 4] }));
    start(u); h.run(0.7);
    const c = u.mem.clemntCabin;
    assert.equal(c.passengers.length, count);
    h.b.kill(riders[0], null);
    const replacement = h.spawn(kind, { pos: [c.y, c.x] });
    h.step();
    assert.equal(c.passengers.length, count);
    assert.ok(!c.passengers.includes(riders[0]));
    assert.ok(c.passengers.includes(replacement));
    assert.equal(c.mass, kind === 'zero' ? 8 : 4);
    done(h);
  });
}

test('风暴潮 gives a released rider’s boarding load back, never its current weight', () => {
  const { h, u } = field({ skill: 1 });
  const victim = h.spawn('light', { pos: [10, 4] });
  start(u); h.run(0.7);
  const c = u.mem.clemntCabin;
  assert.equal(c.mass, 5);
  h.b.addBuff(victim, { key: 'test:lighter', mods: { massFlat: -1 }, flags: { selfBound: true } });
  assert.equal(victim.weight, 2);
  h.step();
  assert.equal(c.passengers.length, 0);
  assert.equal(c.mass, 8, 'the 3 it took at boarding, not its current 2');
  done(h);
});

test('风暴潮: a 失重 that ends mid-ride never raises the load above eight', () => {
  const { h, u } = field({ skill: 1 });
  const rider = h.spawn('light', { pos: [10, 4] }); weightless(h, rider);
  start(u); h.run(0.7);
  const c = u.mem.clemntCabin;
  assert.equal(c.mass, 6, 'boarded at weight 2');
  h.b.removeBuff(rider, 'test:weightless'); assert.equal(rider.weight, 3);
  h.b.kill(rider, null); h.step();
  assert.equal(c.mass, 8, 'gives back the 2 it took');
  done(h);
});

test('风暴潮 load per rider and in total (PRTS: current weight ≤ the load left, 8 at launch)', () => {
  // [weights in spawn order, the indexes expected to ride, the load left]
  for (const [keys, rides, left] of [
    [['five', 'mid'], [0], 3],               // 8 − 5 = 3 < 4: the four waits
    [['mid', 'mid'], [0, 1], 0],             // 4 + 4 = 8
    [['heavy'], [], 8],                      // 9 > 8
    [['light', 'zero', 'five'], [0, 1, 2], 0],
  ]) {
    const { h, u } = field({ skill: 1 });
    const es = keys.map((k) => h.spawn(k, { pos: [10, 4] }));
    start(u); h.run(0.7);
    const c = u.mem.clemntCabin;
    assert.deepEqual(c.passengers, rides.map((i) => es[i]), keys.join('+'));
    assert.equal(c.mass, left, keys.join('+'));
    es.forEach((e, i) => assert.equal(!!e.findBuff(`clemnt:carry:${u.id}`), rides.includes(i)));
    done(h);
  }
});

test('风暴潮: 失重 counts — a weightless nine fits an empty cabin, a weightless ten never does', () => {
  for (const [key, rides] of [['heavy', true], ['ten', false]]) {
    const { h, u } = field({ skill: 1 });
    const e = h.spawn(key, { pos: [10, 4] }); weightless(h, e);
    start(u); h.run(0.7);
    assert.equal(u.mem.clemntCabin.passengers.includes(e), rides, key);
    assert.equal(u.mem.clemntCabin.mass, rides ? 0 : 8);
    done(h);
  }
});

test('风暴潮 never takes a 巨型单位 (PRTS 非巨型单位), even weight 0 with the whole load free', () => {
  const { h, u } = field({ skill: 1 });
  const huge = h.spawn('zero', { pos: [10, 4] }); huge.hitArea = { w: 2.95, h: 2.95, dx: 0, dy: 0 };
  const small = h.spawn('zero', { pos: [10, 4] });
  start(u); h.run(0.7);
  const c = u.mem.clemntCabin;
  assert.deepEqual(c.passengers, [small]);
  assert.ok(!huge.findBuff(`clemnt:carry:${u.id}`));
  approx(huge.x, 4, 'it stays where it stood');
  done(h);
});

test('风暴潮: a rider is 放逐 — no walk, attack or skill, 无敌 and unselectable, no 晕眩 icon; all lifted at the stop', () => {
  const { h, u } = field({ skill: 1 });
  const rider = h.spawn('light', { pos: [10, 4] });
  start(u); h.run(0.4);
  assert.ok(u.mem.clemntCabin.passengers.includes(rider));
  const f = rider.s.flags;
  assert.ok(f.exile && f.stun && f.noMove && f.invulnerable && f.untargetable && f.unblockable);
  assert.equal(rider.canAct, false);
  assert.equal(canTargetEnemy(u, rider, effectiveProfile(u)), false);
  const hp = rider.hp;
  h.b.dealDamage(u, rider, { amount: 1e6, type: 'true' });
  assert.equal(rider.hp, hp, '无敌: no damage');
  const bits = flagsOf(rider);
  assert.equal(bits & UF.STUNNED, 0, 'PRTS 无法行动 has no icon');
  assert.ok(bits & UF.INVULN);
  h.run(1.2); assert.ok(u.mem.clemntCabin.stopped);
  assert.ok(!rider.s.flags.exile && !rider.s.flags.invulnerable && !rider.s.flags.untargetable && rider.canAct);
  done(h);
});

test('风暴潮 moves a rider onto the cabin only once it is behind it (PRTS "落后")', () => {
  const { h, u } = field({ skill: 1 }); // the cabin starts on x = 3 and flies right at 2 tiles/s
  const rider = h.spawn('light', { pos: [10.4, 4.5] });
  start(u); h.run(0.6);
  const c = u.mem.clemntCabin;
  assert.ok(c.passengers.includes(rider), 'boarded: within the 1.1 square');
  assert.ok(c.x < 4.5);
  approx(rider.x, 4.5, 'ahead of the cabin: not moved'); approx(rider.y, 10.4);
  h.run(0.4);
  assert.ok(c.x > 4.5);
  approx(rider.x, c.x, 'behind it now: carried'); approx(rider.y, c.y);
  done(h);
});

test('风暴潮 stops before a blocked tile; vortex keeps its continuous stop point, hits air and applies normal erosion resistance', () => {
  const { h, u } = field({ skill: 1 }); h.b.grid.setObstacle(10, 5, true);
  const fly = h.spawn('fly', { pos: [10, 5.55] });
  fly.def = { ...fly.def, epResistance: 99 };
  start(u); h.run(0.7); assert.ok(u.mem.clemntCabin.stopped);
  approx(u.mem.clemntCabin.x, 4.1); h.run(1.3);   // the first vortex damage 40 frames after the stop (§37.520)
  approx(fly.findBuff(`clemnt:vortex:${u.id}`).mods.moveMul, 0.3); approx(fly.elem.erosion, 10); // damage formula's 5% floor at 99 resistance
  assert.ok(hits(h, 'clemnt:vortex').some((c) => c.target === fly)); done(h);
});

test('方舟测评#77 frame charts (§37.520): S2 — the 黄条 (cabin, ASPD) on frame 18 of the cast, the vortex\'s first damage 40 frames after the cabin stops, then every 30; S3 — the bullets on frame 6, a bombardment\'s three blasts 31 frames apart', () => {
  {
    const { h, u } = field({ skill: 1 });
    const fly = h.spawn('fly', { pos: [10, 6] });   // the vortex hits air; the cabin takes no flyer
    u.skill.gainSp(999, 'init');
    assert.ok(u.skill.activate('test'));
    const t0 = u.skill.lastStart;
    assert.ok(!u.mem.clemntCabin && !u.skill.active && u.skill.sp === 0, 'the SP spent, nothing else before the 黄条');
    assert.ok(h.runUntil(() => u.skill.active, 1));
    assert.equal(Math.round((u.skill.lastStart - t0) * 30), 18, 'the 黄条 on frame 18');
    assert.ok(u.mem.clemntCabin, 'the cabin from the 黄条');
    assert.ok(h.runUntil(() => u.mem.clemntCabin.stopped, 3));
    const stop = h.b.time - 1 / 30;
    assert.ok(h.runUntil(() => hits(h, 'clemnt:vortex').length > 0, 3));
    const ts = () => [...new Set(hits(h, 'clemnt:vortex').filter((c) => c.target === fly).map((c) => c.t))];
    assert.equal(Math.round((ts()[0] - stop) * 30), 40, 'the first vortex damage 40 frames after the stop');
    h.run(1.05);
    assert.equal(Math.round((ts()[1] - ts()[0]) * 30), 30, 'then every 30 frames');
    done(h);
  }
  {
    const { h, u } = field({ skill: 2 });
    u.skill.gainSp(999, 'init');
    assert.ok(u.skill.activate('test'));
    const t0 = u.skill.lastStart;
    assert.equal(u.skill.ammoLeft, 0, 'no bullets before the 黄条');
    assert.ok(h.runUntil(() => u.skill.active, 1));
    assert.equal(Math.round((u.skill.lastStart - t0) * 30), 6, 'the bullets on frame 6');
    const e = h.spawn('dummy', { pos: [9, 16] });
    h.b.emit('elementBurst', { source: null, target: e, element: 'erosion' });
    h.step();
    const lock = h.b.time - 1 / 30;
    h.run(3.2);
    const ts = [...new Set(hits(h, 'clemnt:bomb').filter((c) => c.target === e).map((c) => c.t))];
    assert.deepEqual(ts.map((t) => Math.round((t - lock) * 30)), [31, 62, 93], 'three blasts 31 frames apart');
    done(h);
  }
});

test('风暴潮 normal attack hits five ground enemies in total, never all neighbours or a flyer', () => {
  const { h, u } = field({ skill: 1 }); start(u); h.run(1.6);
  const es = Array.from({ length: 9 }, () => h.spawn('heavy', { pos: [10, 4] }));
  const fly = h.spawn('fly', { pos: [10, 4] });
  const before = h.hooksOf('damaged').length;
  performAttack(h.b, u, effectiveProfile(u), [es[0]]);
  const victims = new Set(h.hooksOf('damaged').slice(before).filter((c) => c.dmg.isAttack).map((c) => c.target));
  assert.equal(victims.size, 5); assert.ok(!victims.has(fly)); done(h);
});

for (const elite of [false, true]) test(`风暴潮 splash uses the published 1.1 collision radius and 100% ATK (${elite})`, () => {
  const { h, u } = field({ skill: 1, elite }); start(u); h.run(1.6); h.b.rng = () => 0.99;
  const main = h.spawn('dummy', { pos: [10, 4] });
  const near = h.spawn('dummy', { pos: [10, 5] });
  // 0.3.0: the collision test takes an enemy's 0.1 collider — a centre 1.15 away is splashed, 1.25 away is not
  const edge = h.spawn('dummy', { pos: [10, 5.15] });
  const outside = h.spawn('dummy', { pos: [10, 5.25] });
  const body = h.spawn('dummy', { pos: [10, 5.8] });
  body.hitArea = { w: 1.6, h: 1, dx: 0, dy: 0 };
  const hp = [main, near, outside, body, edge].map(e => e.hp);
  performAttack(h.b, u, effectiveProfile(u), [main]);
  approx(hp[0] - main.hp, u.s.atk * u.skill.bb['attack@aoe_atk_scale']);
  approx(hp[1] - near.hp, u.s.atk);
  assert.equal(outside.hp, hp[2], 'a collider outside radius 1.1 is not splashed');
  approx(hp[3] - body.hp, u.s.atk, 'a large collision body overlapping radius 1.1 is splashed');
  approx(hp[4] - edge.hp, u.s.atk, 'a 0.1 collider overlapping radius 1.1 is splashed');
  done(h);
});

test('与海为敌 normal attacks hit three and spend no ammunition; remote erosion bursts fire three cross-shaped mixed hits', () => {
  const { h, u } = field({ skill: 2 }); start(u); h.b.rng = () => 0.99;
  const close = Array.from({ length: 3 }, () => h.spawn('dummy', { pos: [10, 4] }));
  performAttack(h.b, u, effectiveProfile(u), close);
  assert.equal(u.skill.ammoLeft, 10);
  const remote = h.spawn('dummy', { pos: [11, 9] }), near = h.spawn('dummy', { pos: [12, 9] });
  const diagonal = h.spawn('dummy', { pos: [12, 8] }), fly = h.spawn('fly', { pos: [11, 9] });
  h.b.dealDamage(u, remote, { amount: 1000, type: 'element', element: 'erosion' }); h.step();
  assert.equal(u.skill.ammoLeft, 9); u.skill.stop(); h.run(3.2);
  const bombs = hits(h, 'clemnt:bomb');
  for (const e of [remote, near]) {
    assert.equal(bombs.filter((c) => c.target === e && c.type === 'phys').length, 3);
    assert.equal(bombs.filter((c) => c.target === e && c.type === 'elemental').length, 3);
  }
  assert.ok(!bombs.some((c) => c.target === diagonal || c.target === fly)); done(h);
});

test('与海为敌 selects nearest marked enemy, suppresses duplicate bombing tiles and does not mark air or sleeping units', () => {
  const { h, u } = field({ skill: 2 }); start(u);
  const far = h.spawn('dummy', { pos: [12, 9] }), near = h.spawn('dummy', { pos: [11, 7] });
  const same = h.spawn('dummy', { pos: [11, 7] }), fly = h.spawn('fly', { pos: [11, 8] });
  const asleep = h.spawn('dummy', { pos: [11, 6] }); h.b.applyStatus(asleep, 'sleep', { duration: 5 });
  for (const target of [far, near, same, fly, asleep]) h.b.emit('elementBurst', { source: null, target, element: 'erosion' });
  h.step(); assert.equal(u.skill.ammoLeft, 9); assert.ok(!u.mem.clemntBombs.marks.has(near));
  h.step(); assert.equal(u.skill.ammoLeft, 8); assert.ok(!u.mem.clemntBombs.marks.has(far));
  h.run(1.1); assert.equal(u.skill.ammoLeft, 8); assert.equal(u.mem.clemntBombs.marks.size, 0); done(h);
});

test('与海为敌 keeps a bombed tile locked for the S3 blackboard\'s projectile_life_time (3.5 s since CN 2.7.91), then bombs it again', () => {
  for (const tier of [5, 6]) {
    const { h, u } = field({ tier, skill: 2 }); start(u);
    const life = u.skill.bb.projectile_life_time;
    const form = data.backups.units[C].forms[tier === 6 ? '2/60/7/3' : '2/60/7/1'];
    assert.equal(life, form.skills.find((s) => s.skillId === 'skchr_clemnt_3').bb.projectile_life_time);
    // out of her attack range (no erosion of her own builds up there); a marked enemy is bombed wherever it stands
    const [a, b, c] = [0, 1, 2].map(() => h.spawn('dummy', { pos: [9, 16] }));
    const burst = (e) => h.b.emit('elementBurst', { source: null, target: e, element: 'erosion' });
    burst(a); h.step(); assert.equal(u.skill.ammoLeft, 9);
    const t0 = h.b.time;
    h.run(t0 + life - 1.2 - h.b.time); burst(b); h.run(1.1);
    assert.equal(u.skill.ammoLeft, 9, `${tier}: the mark lapses while the tile is locked`);
    h.run(t0 + life + 0.1 - h.b.time); burst(c); h.step();
    assert.equal(u.skill.ammoLeft, 8, `${tier}: bombed again after projectile_life_time`);
    done(h);
  }
});
