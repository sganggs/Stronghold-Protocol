import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getVersionData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { DataSource } from '../../server/sim/simdata.js';
import { kitCoverage } from '../../tools/kit-coverage.mjs';
import { chessRec, makeBattle } from '../helpers/battleHarness.js';

for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1']) {
  test(`${version} counts Rosesa S1 as authored for both forms`, (t) => {
    const data = getVersionData(version);
    setGameData(data);
    t.after(() => setGameData(null));
    const base = Object.values(data.chess).find((c) => c.charId === 'char_4163_rosesa' && !c.isGolden);
    const report = kitCoverage({ ds: new DataSource(data), tier: base.tier });
    const row = report.chess.find((c) => c.chessId === base.chessId);
    const s1 = row.skills.find((s) => s.skillId === 'skchr_rosesa_1');
    assert.deepEqual([s1.normal, s1.elite, s1.covered], ['skills', 'skills', true]);
  });
}

const patient = chessRec({ id: 'test_patient', skill: null, stats: { maxHp: 10000, def: 0, res: 0 } });

function field(chessId, skillIndex, tiles) {
  const h = makeBattle({
    defs: { chess: { test_patient: patient } },
    units: [
      { chessId, skillIndex, row: 10, col: 3 },
      ...tiles.map(([row, col]) => ({ chessId: 'test_patient', row, col })),
    ],
    hooks: ['damaged'], captureNoisy: true,
  });
  h.step();
  return h;
}

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `expected ${expected}, got ${actual}`);
}

for (const [form, id, scale] of [['normal', 'chess_char_4_08_a', 1.5], ['elite RIN-X', 'chess_char_4_08_b', 1.65]]) {
  test(`Rosesa S1 (${form}) spends one charge on the next three-target heal`, () => {
    // The most injured patient is three tiles ahead, inside only the RIN-X range.
    const h = field(id, 0, [[10, 6], [10, 4], [10, 5], [11, 4]]);
    const u = h.unit(1);
    const patients = [2, 3, 4, 5].map((uid) => h.unit(uid));
    assert.equal(u.skill.id, 'skchr_rosesa_1');
    assert.equal(u.skill.rule, 'DEFAULT');
    assert.equal(u.skill.maxCharges, 1);
    assert.equal(u.skill.spCost, 10);
    h.run(10.1);
    assert.equal(u.skill.charges, 1, 'time SP fills while all allies are healthy');
    assert.equal(u.skill.activations, 0);

    for (const [i, p] of patients.entries()) p.hp = 1000 * (i + 1);
    const startingHp = patients.map((p) => p.hp);
    const selected = form === 'normal' ? patients.slice(1) : patients.slice(0, 3);
    assert.ok(h.runUntil(() => u.stats.attacks === 1, 1));
    assert.equal(u.skill.activations, 1);
    assert.equal(u.skill.charges, 0);
    for (const [i, p] of patients.entries()) {
      const baseHeal = u.s.atk * p.s.healingTakenMul;
      close(p.hp - startingHp[i], selected.includes(p) ? scale * baseHeal : 0);
    }
    const afterSkill = patients.map((p) => p.hp);
    assert.ok(h.runUntil(() => u.stats.attacks === 2, 4));
    assert.equal(u.skill.activations, 1);
    for (const [i, p] of patients.entries()) {
      close(p.hp - afterSkill[i], selected.includes(p) ? u.s.atk * p.s.healingTakenMul : 0);
    }
  });
}

for (const type of ['phys', 'arts']) {
  test(`an ally takes the full ${type} hit without rosesa:dot while Rosesa S1 is armed`, () => {
    const h = field('chess_char_4_08_a', 0, [[10, 4]]);
    const u = h.unit(1), target = h.unit(2);
    u.skill.gainSp(10);
    assert.ok(u.skill.activate('test'));
    assert.ok(u.skill.active && u.skill.pending, 'next heal is armed when the hit lands');
    const before = target.hp;
    h.b.dealDamage({ source: null, target, type, amount: 1000 });
    close(before - target.hp, 1000);
    assert.ok(!target.findBuff('rosesa:dot'));
    h.run(5.1);
    assert.equal(h.hooksOf('damaged').filter((c) => c.target === target).length, 1);
  });

  test(`Rosesa S2 defers 20% of an in-range operator's ${type} hit in five HP-loss ticks`, () => {
    const h = field('chess_char_4_08_a', 1, [[10, 4]]);
    const u = h.unit(1), target = h.unit(2);
    const hit = () => h.b.dealDamage({ source: null, target, type, amount: 1000 });
    close(hit(), 1000);
    assert.ok(!target.findBuff('rosesa:dot'), 'S2 must be active');
    assert.ok(u.skill.activate('test', { free: true }));
    h.begun(u);
    const start = h.b.time;
    close(hit(), 800);
    assert.ok(target.findBuff('rosesa:dot'));
    h.run(6.1);
    const ticks = h.hooksOf('damaged').filter((c) => c.target === target && c.dmg.tags.includes('hpLoss'));
    assert.equal(ticks.length, 5);
    for (const [i, tick] of ticks.entries()) {
      // Hooks record the start of the simulation step in which the one-second timer expires.
      assert.ok(Math.abs(tick.t - start - (i + 1)) <= h.TICK + 1e-9);
      close(tick.amount, 40);
    }
    assert.ok(!target.findBuff('rosesa:dot'));
  });
}
