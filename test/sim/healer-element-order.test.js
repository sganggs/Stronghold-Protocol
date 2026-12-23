// Who a 行医 heals first (DESIGN §37.538, PR #1116): the lowest HP ratio, then the heaviest element damage — the client's selector
// 37 — then the earliest deployed. An ally in an element burst's cooldown stays a patient.
// Run: node --test test/sim/healer-element-order.test.js

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';

const CHESS = {
  test_guard_a: chessRec({ id: 'test_guard_a', profession: 'WARRIOR', stats: { maxHp: 10000, atk: 300, def: 0, res: 0 } }),
  test_medic_a: chessRec({
    id: 'test_medic_a', profession: 'MEDIC', subProf: 'physician',
    stats: { maxHp: 2000, atk: 100, def: 0, res: 0 },
    rangeGrid: [[0, 0], [0, 1], [0, 2], [0, 3]],
  }),
};

function setup() {
  const h = makeBattle({
    defs: { chess: CHESS }, timeLimit: 600, autoFinish: false, seed: 3,
    units: [
      { uid: 1, chessId: 'test_medic_a', row: 10, col: 3 },
      { uid: 2, chessId: 'test_guard_a', row: 10, col: 4 },
      { uid: 3, chessId: 'test_guard_a', row: 10, col: 5 },
      { uid: 4, chessId: 'test_guard_a', row: 10, col: 6 },
    ],
  });
  h.step();
  const medic = h.unit(1), [a, b, c] = [2, 3, 4].map((uid) => h.unit(uid));
  return { h, medic, a, b, c, patients: (el = true) => h.b.injuredAlliesInKeys(medic.rangeKeys, medic, el) };
}

test('行医: allies of the same HP ratio go by their heaviest element damage, 狂躁 (anger) included; ties by deployment', () => {
  const { a, b, c, patients } = setup();
  a.elem.burn = 300;
  a.elem.erosion = 250;   // the fullest gauge counts, not the sum
  b.elem.neural = 400;
  assert.deepEqual(patients(), [b, a]);
  c.elem.anger = 401;
  assert.deepEqual(patients(), [c, b, a], 'every element counts');
  c.elem.anger = 0;
  b.elem.neural = 300;
  assert.deepEqual(patients(), [a, b], 'equal: the earlier deployed');
  a.deploySeq = c.deploySeq + 1;   // (redeployed since)
  assert.deepEqual(patients(), [b, a], 'by the deployment, not the order in the list');
});

test('行医: the HP ratio comes before the element damage', () => {
  const { a, b, patients } = setup();
  a.elem.burn = 900;
  b.hp = b.s.maxHp * 0.99;
  assert.deepEqual(patients(), [b, a]);
  a.hp = b.hp;
  assert.deepEqual(patients(), [a, b]);
  [a.elem.burn, b.elem.burn] = [0, 900];
  assert.deepEqual(patients(), [b, a], 'the element damage, not the deployment');
});

test('other healers neither heal element damage nor order by it', () => {
  const { a, b, patients } = setup();
  a.hp = b.hp = 5000;
  b.elem.burn = 900;
  assert.deepEqual(patients(false), [a, b]);
  a.hp = a.s.maxHp;
  a.elem.burn = 900;
  assert.deepEqual(patients(false), [b]);
});

test('行医: an ally whose element has burst stays a patient, though nothing recovers its gauges before the cooldown ends', () => {
  const { h, a, b, patients } = setup();
  b.elem.burn = 900;
  h.b.dealElementDamage({ source: null, target: a, element: 'burn', amount: 1000 });
  a.hp = a.s.maxHp;
  assert.ok(a.s.flags.burstLock, 'the burst runs');
  assert.deepEqual(patients(), [a, b]);
  assert.equal(h.b.healElement({ target: a, amount: 500 }), 0);
});
