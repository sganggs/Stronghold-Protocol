// Element-healing target selection must ignore gauges during an element burst cooldown: all gauges are locked at their
// shown value and healElement cannot reduce them (attack/element.js burstLocked / healElement).
// Run: node --test test/sim/healer-element-burst-lock.test.js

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
    ],
  });
  h.step();
  return { h, medic: h.unit(1), a: h.unit(2), b: h.unit(3) };
}

test('a burst-locked full-HP ally is not an element-heal candidate', () => {
  const { h, medic, a, b } = setup();
  a.elem.burn = 1000;
  b.elem.burn = 500;
  a.burstPending = { burn: true };
  assert.deepEqual(h.b.injuredAlliesInKeys(medic.rangeKeys, medic, true), [b],
    'lock excludes a gauges that healElement cannot reduce');
  assert.deepEqual(h.b.injuredAlliesInKeys(medic.rangeKeys, medic), [], 'no ordinary HP healing needed');
});

test('burst-locked element values do not sort a healing target ahead', () => {
  const { h, medic, a, b } = setup();
  a.hp = 1000;
  b.hp = 1000;
  a.elem.burn = 1000;
  b.elem.burn = 100;
  a.burstPending = { burn: true };
  assert.deepEqual(h.b.injuredAlliesInKeys(medic.rangeKeys, medic, true), [b, a],
    'equal HP ratio: unlocked ally element loss comes first; locked ally stays via injured HP');
});
