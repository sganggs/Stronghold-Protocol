// Client issue #18: boss-pair prep — the mate half must be mapped to the opposite half of the shared boss field.
// Pure contract test: server placement and client prep transform must agree tile-for-tile (row shift, mirrored columns)
// for both sides, and a mate unit must never land on the owner's half (except the shared middle column 10).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { bossFieldPlacement } from '../../server/match/finalAssault.js';
import { bossPrepField, MAX_COL } from '../../public/js/render/prepfield.js';

describe('issue #18: the boss mate lands on the other half of the field', () => {
  for (const side of ['L', 'R']) {
    const xf = bossPrepField(side); // mate units are already in field coordinates for their own half
    for (const [row, col] of [[9, 0], [9, 10], [11, 4], [12, 10], [12, 9]]) {
      test(`${side} mate board (${row},${col}) → same display tile by server and client`, () => {
        const p = bossFieldPlacement(side, row, col, 'RIGHT');
        const d = xf.toDisp(row, col);
        assert.deepEqual({ row: p.row, col: p.col }, d, 'server placement == client prep transform');
      });
    }
  }
  test('the shared column is 10, never a whole-half overlap', () => {
    assert.equal(MAX_COL, 20);
    const L = bossPrepField('L'), R = bossPrepField('R');
    assert.deepEqual(L.toDisp(9, 10), { row: 2, col: 10 });
    assert.deepEqual(R.toDisp(9, 10), { row: 2, col: 10 });
    // a non-shared col maps to disjoint halves
    assert.equal(L.toDisp(9, 4).col, 4);
    assert.equal(R.toDisp(9, 4).col, 16);
  });
});
