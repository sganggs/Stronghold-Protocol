// 规程 leader rounds keep IN_BATTLE layer gains; 远见's every-ten-layer funds must settle from those gains too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PHASE } from '../../shared/constants.js';
import { getVersionData } from '../../server/data.js';
import { makeMatch, give } from './harness.js';

const RAW = getVersionData('act3autochess@V3_1', { log: { warn() {}, error() {}, info() {} } });

test('远见 pays from leader-round battle layer gains that cross a ten-layer milestone', () => {
  const h = makeMatch({
    mode: 'coop', difficulty: 'HARD', humans: 2, seed: 83, fake: true, data: RAW,
    script: (b) => (b.kind === 'boss' || b.kind === 'hidden')
      ? { bossDps: 1e9, layerGains: { p_0: { visiShip: 2 }, p_1: {} } }
      : {},
  }).start();
  const m = h.m;
  try {
    h.drive(() => m.phase === PHASE.PREP && m.round === 14, { band: 'band_sarkazb' });
    const p = h.ps('p_0');
    for (const piece of [...p.board.values(), ...p.hand.filter(Boolean), ...p.temp.filter(Boolean)]) {
      if (piece.kind === 'chess') p.returnCopies(piece);
    }
    p.board.clear(); p.hand.fill(null); p.temp.fill(null);
    p.layers = { visiShip: 8 }; p.lp = Math.max(20, p.lp); p.recompute();
    give(m, p, 'chess_char_2_17_a', 'hand');
    give(m, p, 'chess_char_3_16_a', 'hand');
    assert.equal(p.bonds.visiShip.active, true, '远见 active');
    assert.equal(p.layers.visiShip, 8);

    let settled = null;
    const dispatch = m.dispatch.bind(m);
    m.dispatch = (ps, ev, ctx) => {
      const result = dispatch(ps, ev, ctx);
      if (ev === 'onBattleResult' && ctx?.boss && ps.playerId === 'p_0') {
        settled = { funds: ps.funds, layers: ps.layers.visiShip, paid: ps.counters['bondaddon:visi:paid'] };
      }
      return result;
    };

    h.drive(() => m.phase === PHASE.FINAL_ASSAULT, { band: 'band_sarkazb' });
    const fundsAtFinal = p.funds;
    h.drive(() => m.phase === PHASE.PREP && m.round === 15, { band: 'band_sarkazb' });
    assert.equal(settled?.layers, 10, 'the leader-round gain is kept');
    assert.equal(settled?.paid, 1, 'the ten-layer milestone is settled');
    assert.equal(settled?.funds, fundsAtFinal + 2, '远见 paid 2 funds from the leader-round layer gain');
  } finally {
    m.dispose();
  }
});
