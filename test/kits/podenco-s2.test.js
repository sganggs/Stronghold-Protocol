// test/kits/podenco-s2.test.js — 波登可 S2 孢子扩散 (PR #1113, §37.535): the 33-frame cast clip, the bottle thrown on frame 21 and
// the spore cloud where it lands (chess_char_1_13-podego.js). Built on 第三期下半's records; the kit is one for every version.

import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, checkInvariants, enemyRec } from '../helpers/battleHarness.js';
import { clientCast } from '../../server/sim/skills.js';
import { TICK } from '../../server/sim/constants.js';

/** Throw tick, and the tick the cast is over: frame 21 is reached one tick later, a cast of its own ends the tick after its clip (§37.557). */
function castTicks(u) {
  const c = clientCast(u.def, u.s.intervalExact);
  return { throwAt: Math.round(c.hits[0] / TICK), overAt: Math.round(c.time / TICK) };
}

const source = loadData(fileURLToPath(new URL('../../data/versions/act3autochess-v3_1_1/', import.meta.url)),
  { log: { warn() {}, error() {}, info() {} } });
before(() => setGameData(source));
after(() => setGameData(null));
function wave({ elite = false, skillIndex = 1, version = source.config.version.id, enemy = true, ...opts } = {}) {
  const id = elite ? 'chess_char_2_13_b' : 'chess_char_2_13_a';
  const data = new DataSource({
    ...source, config: { ...source.config, version: { ...source.config.version, id: version } },
    enemies: {
      dummy: enemyRec({ key: 'dummy', speed: 0, hp: 1e6 }),
      drone: enemyRec({ key: 'drone', motion: 'FLY', speed: 0, hp: 1e6 }),
    },
  });
  const h = makeBattle({ data, modeId: 'mode_multi_abyss', round: 5, autoFinish: false,
    units: [{ chessId: id, row: 10, col: 4, dir: 'RIGHT', skillIndex, carryState: { sp: 999 } }],
    enemies: enemy ? [{ key: 'dummy', pos: [10, 6] }] : [], ...opts });
  const u = h.unit(id);
  const hits = [], starts = [], shots = [];
  h.b.on('damaged', ({ target, dmg }) => {
    if (dmg.tags?.includes('zone')) hits.push([h.b.tickCount, target.id, dmg.amount]);
  });
  h.b.on('skillStart', () => starts.push(h.b.tickCount));
  h.b.on('projectileStep', ({ projectile: p }) => {
    if (p.source === u && p.visual === 'bomb' && p.age === h.b.dt) shots.push([h.b.tickCount, p.target?.id]);
  });
  const zones = () => h.eventsOf('fx').filter((e) => e[1] === 'zone' && e[4]?.skill === 'spores');
  h.step();
  if (enemy && u.skill.spec.cast) assert.ok(h.runUntil(() => starts.length === 1, 0.3));
  return { ...h, u, sk: u.skill, target: h.enemies()[0], hits, starts, shots, zones };
}

test('Podenco S2 holds SP for the 33-tick clip, throws at the clip’s strike and resumes natural SP on the next tick', () => {
  const h = wave();
  const [start] = h.starts;
  const { throwAt, overAt } = castTicks(h.u);
  assert.equal(h.b.tickCount, start + 1);
  assert.equal(h.sk.spCost, 32);
  h.step(throwAt - 1); // the strike is the tick that reaches frame 21 (§37.557)
  assert.equal(h.shots.length, 0);
  assert.equal(h.hits.length, 0);
  h.step();
  assert.deepEqual(h.shots, [[start + throwAt, h.target.id]]);
  assert.equal(h.zones().length, 0);
  h.step(overAt - (h.b.tickCount - start));
  assert.equal(h.sk.active, false);
  assert.equal(h.sk.spTotal, 0);
  h.step();
  assert.ok(Math.abs(h.sk.spTotal - 1 / 30) < 1e-8);
  h.step(958);
  assert.ok(Math.abs(h.sk.spTotal - 959 / 30) < 1e-8);
  h.step();
  assert.ok(h.sk.ready || h.starts[1] === start + 993);
  assert.ok(h.runUntil(() => h.starts.length === 2, 3));
  assert.ok(h.starts[1] >= start + 993);
  assert.equal(h.b.errorCount, 0);
  checkInvariants(h.b);
});

test('no enemy means no cast, and the committed target wins over a new one', () => {
  const h = wave({ enemy: false });
  assert.equal(h.sk.activate(), false);
  assert.equal(h.sk.ready, true);
  const lock = h.spawn('dummy', { pos: [10, 6] });
  assert.ok(h.runUntil(() => h.starts.length === 1, 0.3));
  h.spawn('dummy', { pos: [10, 5] });
  const { throwAt } = castTicks(h.u);
  h.step(throwAt); // the tick that reaches frame 21 (§37.557)
  assert.deepEqual(h.shots, [[h.starts[0] + throwAt, lock.id]]);
  lock.x = 7;
  h.step(11);
  assert.equal(h.zones()[0][2], 7);
  checkInvariants(h.b);
});

test('an out-of-range flyer cannot trigger the throw, an in-range flyer can be hit', () => {
  const h = wave({ enemy: false });
  const flyer = h.spawn('drone', { routeIndex: 2, pos: [10, 8] });
  h.step(12);
  assert.equal(flyer.isFlying, true);
  assert.equal(h.starts.length, 0);
  flyer.x = 6;
  assert.ok(h.runUntil(() => h.hits.length > 0, 3));
  assert.deepEqual(h.shots, [[h.starts[0] + castTicks(h.u).throwAt, flyer.id]]);
  assert.equal(h.hits[0][1], flyer.id);
  checkInvariants(h.b);
});

test('losing a target before or after release keeps the destination, without retargeting', () => {
  for (const inFlight of [false, true]) {
    const h = wave();
    h.target.x = 5.5;
    h.step(inFlight ? 21 : 20); // the bottle is created here; its first move is the next tick (§37.558)
    h.b.kill(h.target);
    h.spawn('dummy', { pos: [10, 5] });
    h.step(12);
    assert.equal(h.zones().length, 1);
    assert.equal(h.zones()[0][2], inFlight ? 5.5 : 6);
    checkInvariants(h.b);
  }
});

test('an interruption before release cancels the bottle, after release it survives retreat and redeployment', () => {
  for (const fired of [false, true]) {
    const h = wave();
    h.step(fired ? 21 : 20); // created on this tick; the shot is seen moving a tick later (§37.558)
    h.b.retreat(h.u);
    h.b.redeploy(h.u);
    h.step(172);
    assert.equal(h.zones().length, fired ? 1 : 0);
    assert.equal(h.hits.length, fired ? 5 : 0);
    assert.equal(h.b.errorCount, 0);
    checkInvariants(h.b);
  }
});

test('contacts are counted per enemy, stop at five seconds, and do not erase other sources on exit', () => {
  const h = wave();
  assert.ok(h.runUntil(() => h.hits.length === 1, 2));
  const t0 = h.hits[0][0];
  // Keep the normal attack's own slow out of the checks after the cloud expires.
  h.b.addBuff(h.u, { key: 'test:blockAttack', flags: { disarm: true }, duration: 8 });
  const late = h.spawn('dummy', { pos: [10, 6] });
  h.step();
  assert.equal(h.hits[1][0], t0 + 1);
  assert.equal(h.hits[1][1], late.id);
  assert.ok(late.s.flags.silence && late.findBuff('sluggish'));
  h.b.applyStatus(late, 'silence', { duration: 3 });
  late.x = 9;
  h.step();
  assert.ok(!late.findBuff('sluggish'));
  assert.ok(late.s.flags.silence);
  late.x = 6;
  h.step(28);
  assert.ok(!late.findBuff('sluggish'), 're-entry before the next hit does not reattach the slow');
  h.step();
  assert.ok(late.findBuff('sluggish'));
  h.step(120);
  for (const [e, start] of [[h.target, t0], [late, t0 + 1]]) {
    assert.deepEqual(h.hits.filter(x => x[1] === e.id).map(x => x[0]), [0, 30, 60, 90, 120].map(n => n + start));
    assert.ok(!e.s.flags.silence && !e.findBuff('sluggish'));
  }
  checkInvariants(h.b);
});

test('resistance does not expire attached effects before movement, and a rejected silence stays off', () => {
  const h = wave();
  h.b.applyStatus(h.target, 'resist', { value: 0.5 });
  const immune = h.spawn('dummy', { pos: [10, 6] });
  h.b.on('beforeStatus', c => { if (c.target === immune && c.status === 'silence') c.cancel = true; });
  assert.ok(h.runUntil(() => h.hits.length >= 2, 2));
  assert.ok(h.target.s.flags.silence && h.target.findBuff('sluggish'));
  assert.ok(!immune.s.flags.silence && immune.findBuff('sluggish'));
  h.step(10);
  assert.ok(h.target.s.flags.silence && h.target.findBuff('sluggish'));
  h.target.x = 9;
  h.step();
  assert.ok(!h.target.s.flags.silence && !h.target.findBuff('sluggish'));
  checkInvariants(h.b);
});

test('a stun on the release tick suppresses the bottle, without a delayed shot on recovery', () => {
  const h = wave();
  h.step(20);
  h.b.applyStatus(h.u, 'stun', { duration: 0.2 });
  h.step(46);
  assert.equal(h.sk.active, false);
  assert.equal(h.shots.length, 0);
  assert.equal(h.zones().length, 0);
  checkInvariants(h.b);
});

test('a projectile removed in flight never creates a cloud', () => {
  const h = wave();
  h.b.on('projectileStep', (c) => { if (c.projectile.visual === 'bomb') c.cancel = true; });
  h.step(65);
  assert.equal(h.shots.length, 1);
  assert.equal(h.zones().length, 0);
  assert.equal(h.hits.length, 0);
  checkInvariants(h.b);
});

test('normal and elite use the selected blackboard and a collider contact', () => {
  for (const elite of [false, true]) {
    const h = wave({ elite });
    const near = h.spawn('dummy', { pos: [10, 5] });
    const far = h.spawn('dummy', { pos: [10, 7] });
    h.step(180);
    assert.equal(h.hits.filter(x => x[1] === near.id).length, 5);
    assert.equal(h.hits.filter(x => x[1] === far.id).length, 0);
    assert.ok(Math.abs(h.hits[0][2] - h.u.s.atk * (elite ? 0.6 : 0.5)) < 1e-6);
    checkInvariants(h.b);
  }
});

test('each hit follows her ATK of the moment; once she has left, the ATK cached at the throw', () => {
  const h = wave();
  assert.ok(h.runUntil(() => h.shots.length === 1, 2));
  const thrown = h.u.s.atk;
  assert.ok(h.runUntil(() => h.hits.length === 1, 2));
  const double = () => h.b.addBuff(h.u, { key: 'test:atk', mods: { atkPct: 1 } });
  double();
  const live = h.u.s.atk;
  assert.ok(live > 1.5 * thrown);
  h.step(30);
  h.b.retreat(h.u);
  h.step(30);
  assert.equal(h.b.redeploy(h.u, { free: true }), true);
  double();   // back on the field: another deployment, not the one that threw the bottle
  h.step(30);
  assert.deepEqual(h.hits.map((x) => Math.round(2 * x[2])), [thrown, live, thrown, thrown].map(Math.round));
  checkInvariants(h.b);
});

test('S2 plays the same in every version, mode, round and battle kind; S1 has no cast clip', () => {
  const a = wave({ skillIndex: 0 });
  assert.equal(a.sk.id, 'skchr_podego_1');
  assert.equal(a.sk.kind, 'duration');
  assert.equal(a.sk.spec.cast, undefined);
  for (const opts of [{ version: 'act3autochess@V3_1' }, { modeId: 'mode_single_abyss' }, { kind: 'unite' },
    { kind: 'boss' }, { round: 14 }]) {
    const h = wave({ ...opts, enemy: false }), lb = JSON.stringify(opts);
    assert.equal(h.sk.id, 'skchr_podego_2', lb);
    // two tiles in front of her: a boss field stands its units on its own rows
    const foe = h.spawn('dummy', { pos: [h.u.tileR + 2 * h.u.fwd[0], h.u.tileC + 2 * h.u.fwd[1]] });
    assert.ok(h.runUntil(() => h.starts.length === 1, 1), `${lb}: cast`);
    const { throwAt, overAt } = castTicks(h.u);
    h.step(throwAt); // the tick that reaches frame 21 (§37.557)
    assert.deepEqual(h.shots, [[h.starts[0] + throwAt, foe.id]], `${lb}: thrown on the strike tick`);
    h.step(overAt - (h.b.tickCount - h.starts[0]));
    assert.equal(h.sk.active, false, `${lb}: over the tick after the 33-frame clip`);
    assert.equal(h.b.errorCount, 0, lb);
    checkInvariants(h.b);
  }
});
