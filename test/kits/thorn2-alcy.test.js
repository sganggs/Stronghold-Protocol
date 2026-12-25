import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, enemyRec } from '../helpers/battleHarness.js';
import { clientCast } from '../../server/sim/skills.js';
import { TICK } from '../../server/sim/constants.js';

const data = getVersionData('act3autochess@V3_1_1');
const X = 'uniequip_002_thorn2', Y = 'uniequip_003_thorn2';
before(() => setGameData(data));
after(() => setGameData(null));

function field(skillIndex, { moduleId = Y, dir = 'RIGHT', row = 10, col = 4, allies = [], flat } = {}) {
  const h = makeBattle({
    data: new DataSource(data), flat, autoFinish: false, captureNoisy: true, hooks: ['damaged'],
    units: [
      { uid: 1, chessId: 'chess_char_6_01_b', skillIndex, moduleId, row, col, dir },
      ...allies.map(([r, c], i) => ({ uid: i + 2, chessId: 'chess_char_1_02_a', row: r, col: c })),
    ],
  });
  h.step();
  for (const op of h.allies()) op.atkCd = 999;
  return h;
}

function foe(h, pos, motion = 'WALK') {
  return h.spawn('test_foe', { pos, def: enemyRec({ hp: 1e7, atk: 0, def: 0, res: 0, speed: 0, motion }) });
}

/** The skill cast and its unit thrown on the client's strike tick (clientCast, §37.557). */
function cast(h, u) {
  u.skill.gainSp(999, 'test');
  const from = h.b.tickCount;
  assert.ok(u.skill.activate('manual'), u.skill.id);
  const hit = Math.round(clientCast(u.def, u.s.intervalExact).hits[0] / TICK);
  assert.equal((u.mem.zones ?? []).length, 0);
  assert.ok(h.runUntil(() => (u.mem.zones ?? []).length > 0, 1));
  // activate() sits between ticks, so the strike is seen one tick after clientCast's hit
  assert.equal(h.b.tickCount - from, hit + 1, u.skill.id);
}

const vision = u => u.findBuff('thorn2:vision')?.mods.aspd ?? 0;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `expected ${b}, got ${a}`);

test('ALC-Y throws straight ahead on deployment using the selected range and field edge', () => {
  for (const [dir, skill, col, x, y] of [
    ['RIGHT', 1, 6, 8, 10], ['LEFT', 0, 6, 4, 10], ['UP', 1, 6, 6, 12], ['DOWN', 1, 6, 6, 9],
    ['RIGHT', 2, 4, 8, 10], ['LEFT', 2, 3, 0, 10], ['DOWN', 2, 6, 6, 9],
  ]) {
    const h = field(skill, { dir, col });
    assert.deepEqual(h.unit(1).mem.visionAnchor, { x, y }, `${dir} S${skill + 1}`);
  }
  const edge = field(1, { row: 9, dir: 'DOWN' });
  assert.deepEqual(edge.unit(1).mem.visionAnchor, { x: 4, y: 9 });
});

// Exactly five road tiles through the landing point (10,6). The row above is high ground.
const flat = { rows: { 10: '#####rrrrr###########', 11: 'h'.repeat(21) } };
const probes = [[11, 5], [10, 6], [10, 9], [11, 9]];

for (const [moduleId, expected] of [[Y, [20, 20, 20, 10]], [X, [5, 5, 5, 5]], ['none', [5, 5, 5, 5]]]) {
  test(`${moduleId} 视界 on a diagonal neighbour, overlapping road, road alone and neither`, () => {
    const h = field(1, { moduleId, flat, allies: probes });
    const enemies = probes.map(pos => foe(h, pos, 'FLY'));
    h.run(0.3);
    const allies = probes.map((_, i) => h.unit(i + 2));
    assert.deepEqual(allies.map(vision), expected);
    assert.deepEqual(enemies.map(vision), expected.map(v => -v));
    if (moduleId !== Y) assert.equal(h.unit(1).mem.visionAnchor, undefined);
    h.invariants();
  });
}

for (const exit of ['retreat', 'kill']) {
  test(`ALC-Y ${exit} ends the aura and redeployment throws a fresh unit`, () => {
    const h = field(1, { flat, allies: [probes[0]] });
    const u = h.unit(1), ally = h.unit(2), enemy = foe(h, probes[0], 'FLY');
    h.run(0.3);
    assert.deepEqual([vision(ally), vision(enemy)], [20, -20]);
    h.b[exit](u);
    assert.equal(u.mem.visionAnchor, null);
    assert.deepEqual([vision(ally), vision(enemy)], [0, 0]);
    assert.ok(h.b.redeploy(u, { tile: [9, 8] }));
    h.run(0.3);
    assert.deepEqual(u.mem.visionAnchor, { x: 10, y: 9 });
    assert.deepEqual([vision(ally), vision(enemy)], [10, -10]);
  });
}

for (const skill of [0, 1]) {
  test(`ALC-Y S${skill + 1} snapshots 115% ATK for regeneration and S2 damage`, () => {
    const h = field(skill, { allies: [[10, 5]] });
    const u = h.unit(1), ally = h.unit(2), bb = u.skill.bb;
    const target = foe(h, [10, 5]);
    ally.hp /= 2;
    const atk = u.s.atk;
    cast(h, u);
    near(u.s.atk, atk);
    h.b.addBuff(u, { key: 'test:laterAtk', mods: { atkFlat: 500 } });
    h.run(1.1);
    near(ally.s.hpRegen, atk * 1.15 * (skill ? bb.hp_recovery_per_sec_ratio_chr : bb.hp_recovery_per_sec_ratio));
    if (skill) {
      const hits = h.hooksOf('damaged').filter(hit => hit.target === target && hit.dmg.tags.includes('alchemy'));
      assert.equal(hits.length, 1);
      near(hits[0].amount, atk * 1.15 * bb.atk_scale);
      assert.equal(hits[0].source, u, 'her damage (§37.449: a source-less pulse lost her damage-dealt multipliers)');
      assert.equal(hits[0].credit, u);
    }
    assert.equal(u.findBuff('thorn2:module'), null);
    h.invariants();
  });
}

test('ALC-X S2 retains live ATK and its SP bonus during a throw', () => {
  const h = field(1, { moduleId: X, allies: [[10, 5]] });
  const u = h.unit(1), ally = h.unit(2);
  foe(h, [10, 5]);
  assert.equal(u.findBuff('thorn2:module'), null);
  cast(h, u);
  h.b.addBuff(u, { key: 'test:laterAtk', mods: { atkFlat: 500 } });
  h.run(1.1);
  near(ally.s.hpRegen, u.s.atk * u.skill.bb.hp_recovery_per_sec_ratio_chr);
  near(u.findBuff('thorn2:module').mods.spRecoveryFlat, 0.1);
});

test('ALC-Y S3 uses its deployment unit as a vertex until the cast expires, including after exit', () => {
  // The deployment unit at (10,8) closes a triangle with the two operators at (10,4) and (12,4).
  const h = field(2, { allies: [[12, 4]], flat: { rows: { 10: 'h'.repeat(21) } } });
  const u = h.unit(1), bb = u.skill.bb;
  const inside = foe(h, [10, 7], 'FLY'), outside = foe(h, [12, 8], 'FLY');
  const atk = u.s.atk;
  cast(h, u);
  h.b.addBuff(u, { key: 'test:laterAtk', mods: { atkFlat: 500 } });
  h.run(0.3);
  const hits = () => h.hooksOf('damaged').filter(hit => hit.target === inside && hit.dmg.tags.includes('mySea'));
  assert.equal(hits().length, 1);
  near(hits()[0].amount, atk * 1.15 * bb.atk_scale);
  assert.equal(hits()[0].source, u);
  assert.equal(hits()[0].credit, u);
  assert.ok(inside.findBuff('thorn2:sea'));
  assert.equal(outside.findBuff('thorn2:sea'), null);
  h.b.kill(u);
  assert.equal(vision(inside), 0);
  h.run(1);
  assert.equal(hits().length, 2);
  near(hits()[1].amount, atk * 1.15 * (bb.atk_scale + bb.atk_scale_per_interval));
  assert.ok(h.b.redeploy(u, { tile: [9, 9] }));
  h.run(0.3);
  assert.equal(vision(inside), -20, 'the old vertex is still on the field');
  h.run(bb.projectile_delay_time + 6);
  assert.equal(inside.findBuff('thorn2:sea'), null);
  assert.equal(vision(inside), -10, 'the old vertex expired with its cast');
  const count = hits().length;
  h.run(1);
  assert.equal(hits().length, count);
  h.invariants();
});

test('ALC-Y S3 with only the caster connects the deployment unit with a strip 0.65 tiles wide', () => {
  const h = field(2);
  const u = h.unit(1);
  const inside = foe(h, [10, 6], 'FLY'), outside = foe(h, [10, 6], 'FLY');
  inside.y += 0.32;
  outside.y += 0.33;
  cast(h, u);
  h.run(0.3);
  assert.ok(inside.findBuff('thorn2:sea'));
  assert.equal(outside.findBuff('thorn2:sea'), null);
  h.b.retreat(u, { permanent: true });
  const hp = inside.hp;
  h.run(1);
  assert.ok(inside.hp < hp, 'an attached special unit persists through permanent retreat');
  assert.equal(vision(inside), 0);
});

test('ALC-Y pulses keep her damage-dealt multipliers and RES ignore; only the ATK of the throw is fixed (PR #1041 review, §37.449)', () => {
  const h = field(1, { allies: [[10, 5]] });
  const u = h.unit(1), bb = u.skill.bb;
  const target = h.spawn('test_foe', { pos: [10, 5], def: enemyRec({ hp: 1e7, atk: 0, def: 0, res: 20, speed: 0, motion: 'WALK' }) });
  const atk = u.s.atk;
  cast(h, u);
  h.b.addBuff(u, { key: 'test:laterAtk', mods: { atkFlat: 500, artsDealtMul: 1.5, resIgnoreFlat: 20 } });
  h.run(1.1);
  const hits = h.hooksOf('damaged').filter(hit => hit.target === target && hit.dmg.tags.includes('alchemy'));
  assert.equal(hits.length, 1);
  // RES 20 ignored in full, ×1.5 arts dealt; the +500 ATK after the throw never counts
  near(hits[0].amount, atk * 1.15 * bb.atk_scale * 1.5);
  h.invariants();
});

test('ALC-Y S3 on a single landing point (the caster alone, facing off the field: the unit lands on her tile) covers the usual disc', () => {
  const h = field(2, { col: 0, dir: 'LEFT' });
  const u = h.unit(1);
  assert.deepEqual(u.mem.visionAnchor, { x: 0, y: 10 }, 'the 视界 unit on her own tile');
  const near1 = foe(h, [10, 1], 'FLY'), far = foe(h, [10, 2], 'FLY');
  cast(h, u);
  h.run(0.3);
  assert.ok(near1.findBuff('thorn2:sea'), 'one tile away: inside the RING1 disc');
  assert.equal(far.findBuff('thorn2:sea'), null, 'two tiles away: outside');
  h.invariants();
});
