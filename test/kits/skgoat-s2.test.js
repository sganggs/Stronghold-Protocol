import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VERSIONS } from '../../shared/versions.js';
import { getVersionData } from '../../server/data.js';
import { skillSpecSource } from '../../server/sim/content/index.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { DataSource } from '../../server/sim/simdata.js';
import { kitCoverage } from '../../tools/kit-coverage.mjs';
import { enemyRec, makeBattle } from '../helpers/battleHarness.js';

const CHAR = 'char_183_skgoat';
const S1 = 'skcom_atk_up[2]';
const S2 = 'skchr_skgoat_2';
const NORMAL = 'chess_char_1_11_a';
const ELITE = 'chess_char_1_11_b';

test('地灵 default and selectable skills resolve to her authored specs in every roster', (t) => {
  t.after(() => setGameData(null));
  for (const version of VERSIONS) {
    const data = getVersionData(version.id);
    const records = Object.values(data.chess).filter((c) => c.charId === CHAR);
    assert.equal(records.length, version.season === 'act1autochess' ? 0 : 2, version.id);
    if (!records.length) continue;
    setGameData(data);
    const ds = new DataSource(data);
    for (const record of records) {
      const def = ds.getChess(record.chessId);
      assert.equal(def.skill.id, S1);
      assert.equal(skillSpecSource(def), 'kit');
      for (const skill of record.skills) {
        const selected = ds.getChess(record.chessId, { skillIndex: skill.index });
        assert.equal(selected.skill.id, skill.skillId);
        assert.equal(skillSpecSource(selected), skill.skillId === S1 ? 'kit' : 'skills');
      }
    }
    const base = records.find((r) => !r.isGolden);
    // The default version hides 地灵, so kitCoverage only reports her in the other playable rosters.
    if (base.visible) {
      const row = kitCoverage({ ds, tier: base.tier }).chess.find((c) => c.chessId === base.chessId);
      assert.deepEqual(row.skills.map((s) => [s.skillId, s.covered]), [[S1, true], [S2, true]]);
    }
  }
});

function field(chessId = NORMAL, moduleId) {
  const h = makeBattle({
    units: [{ chessId, row: 10, col: 5, skillIndex: 1, moduleId }],
    defs: { enemies: {
      ground: enemyRec({ key: 'ground', speed: 0, hp: 100000 }),
      air: enemyRec({ key: 'air', speed: 0, hp: 100000, motion: 'FLY' }),
    } },
  });
  h.b.start();
  return h;
}

function pulses(h, enemy) {
  return h.hooksOf('statusApplied').filter((c) => c.source === h.unit(1) && c.status === 'sluggish' && c.target === enemy);
}

const frame = (h, time) => Math.round(time / h.TICK);

for (const [form, id, moduleId, interval, duration, initSp, cost] of [
  ['normal', NORMAL, undefined, 1.7, 0.8, 5, 54],
  ['elite without DEC-Y', ELITE, 'none', 1.6, 0.8 + 0.13, 10, 48],
  ['elite with DEC-Y', ELITE, 'uniequip_002_skgoat', 1.6, 1.2 + 0.13, 10, 48],
]) {
  test(`流沙化 (${form}) casts on a target and pulses for 25 s without attacking`, () => {
    const h = field(id, moduleId);
    const u = h.unit(1);
    const sk = u.skill;
    assert.equal(sk.id, S2);
    assert.equal(u.kit.skillSource, 'skills');
    assert.deepEqual([sk.rule, sk.spType, sk.manual, sk.sp, sk.spCost], ['DEFAULT', 'time', true, initSp, cost]);
    assert.equal(sk.duration, 25);
    const outside = h.spawn('ground', { pos: [10, 9] });
    const hidden = h.spawn('ground', { pos: [10, 6] });
    h.b.applyStatus(hidden, 'stealth');
    sk.setSpTotal(cost);
    h.run(2);
    assert.equal(sk.active, false, 'full SP waits for a selectable enemy in range');
    const air = h.spawn('air', { pos: [11, 6] });
    h.step();
    assert.equal(sk.active, true, 'a flyer alone triggers DEFAULT');
    assert.equal(h.hooksOf('skillStart')[0].reason, 'DEFAULT');
    assert.equal(u.s.flags.disarm, true);
    const ground = h.spawn('ground', { pos: [10, 7] });
    const entered = h.b.time;
    h.step();
    assert.deepEqual(pulses(h, ground).map((c) => c.t), [entered]);
    assert.deepEqual(pulses(h, air).map((c) => c.t), [sk.lastStart]);
    h.step(frame(h, 25) - 2);
    assert.equal(sk.active, true);
    assert.equal(sk.sp, 0);
    assert.equal(u.stats.attacks, 0);
    assert.equal(air.hp, air.s.maxHp);
    assert.equal(ground.hp, ground.s.maxHp);
    h.step();
    assert.equal(sk.active, false);
    const end = h.hooksOf('skillEnd')[0].t;
    assert.equal(frame(h, end - sk.lastStart), frame(h, 25));
    const step = frame(h, interval);
    for (const [enemy, start] of [[air, sk.lastStart], [ground, entered]]) {
      const hits = pulses(h, enemy).filter((c) => c.t < end);
      const expected = [];
      for (let tick = frame(h, start); tick < frame(h, end); tick += step) expected.push(tick);
      assert.deepEqual(hits.map((c) => frame(h, c.t)), expected);
      assert.ok(hits.every((c) => c.duration === duration));
    }
    assert.equal(pulses(h, outside).length, 0);
    assert.equal(pulses(h, hidden).length, 0);
    assert.ok(!u.s.flags.disarm);
    assert.ok(h.runUntil(() => u.stats.attacks > 0 && (ground.hp < ground.s.maxHp || air.hp < air.s.maxHp), 3));
    h.invariants();
    assert.deepEqual(h.b.errors, []);
  });
}

test('流沙化 keeps each target’s phase, drops it on exit, and starts fresh on recast', () => {
  const h = field();
  const u = h.unit(1);
  const sk = u.skill;
  const stay = h.spawn('ground', { pos: [10, 6] });
  const mover = h.spawn('ground', { pos: [11, 6] });
  sk.setSpTotal(sk.spCost);
  h.step();
  const start = sk.lastStart;
  const offset = (enemy) => pulses(h, enemy).map((c) => frame(h, c.t - start));
  h.step(9);
  mover.x = 9;
  h.step();
  assert.ok(mover.findBuff('sluggish'), 'leaving keeps the last pulse until it expires');
  h.step(47);
  assert.equal(mover.findBuff('sluggish'), null);
  assert.deepEqual(offset(stay), [0, 51]);
  assert.deepEqual(offset(mover), [0]);
  mover.x = 6;
  h.step(52);
  assert.deepEqual(offset(mover), [0, 58, 109]);
  assert.deepEqual(offset(stay), [0, 51, 102]);
  assert.equal(u.stats.attacks, 0);
  sk.end();
  sk.setSpTotal(sk.spCost);
  h.step();
  assert.equal(sk.active, true);
  assert.equal(pulses(h, mover).at(-1).t, sk.lastStart);
  assert.equal(pulses(h, stay).at(-1).t, sk.lastStart);
  h.invariants();
  assert.deepEqual(h.b.errors, []);
});

test('a pulse due exactly at skill end is cancelled and a late pulse expires naturally', () => {
  const h = field();
  const u = h.unit(1);
  u.skill.setSpTotal(u.skill.spCost);
  h.spawn('ground', { pos: [10, 6] });
  h.step();
  const interval = u.def.skill.bb.interval;
  const duration = u.skill.duration;
  h.step(frame(h, duration - interval) - 1);
  const onBoundary = h.spawn('air', { pos: [11, 7] });
  h.step(frame(h, interval) - 1);
  const last = h.spawn('ground', { pos: [11, 6] });
  // Suppress the resumed normal attack so its trait cannot refresh either target's slow.
  h.b.applyStatus(u, 'disarm', { duration: 4 });
  h.step(2);
  assert.equal(u.skill.active, false);
  assert.deepEqual(pulses(h, onBoundary).map((c) => frame(h, c.t)), [frame(h, duration - interval)]);
  assert.deepEqual(pulses(h, last).map((c) => frame(h, c.t)), [frame(h, duration) - 1]);
  assert.ok(last.findBuff('sluggish'));
  h.run(2);
  assert.equal(last.findBuff('sluggish'), null);
  assert.equal(pulses(h, last).length, 1);
  h.invariants();
  assert.deepEqual(h.b.errors, []);
});
