// Round 110 (DESIGN §37.509): 简易通讯机 on 第三期 gives ANOTHER operator of the carrier's first bond when one can be had
// (GitHub #1088: official play never hands back the carrier for 复奏 / 渡桥); the carrier's own operator stays the
// fallback when nobody else of that bond is within the shop level (§37.214: 第三期上半 暴躁铁皮 at shop II recruits 铁皮).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { createRegistry } from '../../server/match/effectsMeta.js';
import { registerBuiltins } from '../../server/match/builtinMeta.js';
import { makeMatch, give, giveItem } from './harness.js';

const V311 = getVersionData('act3autochess@V3_1_1');
const PHONE = 'chess_item_2_06_e_a', GOLD_PHONE = 'chess_item_2_06_e_b';
const BRIDGE = Object.keys(V311.chess).find((k) => V311.chess[k].name === '渡桥' && k.endsWith('_a'));

function setup(t, seed, level) {
  const registry = createRegistry({ builtins: false, content: false });
  registerBuiltins(registry, V311);
  const h = makeMatch({ data: V311, mode: 'solo', modeId: 'mode_single_1', seed, fake: true, registry }).start();
  t.after(() => h.m.dispose());
  h.toPrep(1, { band: 'band_amiya' });
  const ps = h.ps('p_0');
  ps.shop.level = level;
  const equip = (it, p) => h.m.handle('p_0', { t: 'g.equip', itemUid: it.uid, targetUid: p.uid });
  return { h, m: h.m, ps, equip };
}

const chessOf = (ps) => [...ps.board.values(), ...ps.hand, ...ps.temp].filter((p) => p?.kind === 'chess');

test('第三期下半 简易通讯机 on 渡桥 (visiShip first): another 远见 operator every time, never 渡桥 itself', (t) => {
  assert.ok(BRIDGE, '渡桥 is sold on 第三期下半');
  const own = V311.chess[BRIDGE].charId;
  const got = new Set();
  for (let seed = 1; seed <= 24; seed++) {
    for (const phone of [PHONE, GOLD_PHONE]) {
      const { h, m, ps, equip } = setup(t, seed, 3);
      const target = give(m, ps, BRIDGE);
      const before = new Set(chessOf(ps).map((p) => p.uid));
      assert.deepEqual(equip(giveItem(m, ps, phone), target), { ok: true });
      const fresh = chessOf(ps).filter((p) => !before.has(p.uid));
      assert.ok(fresh.length >= 1, `seed ${seed} ${phone}: a recruit`);
      for (const p of fresh) {
        const rec = ps.gd.chess(p.id);
        assert.notEqual(rec.charId, own, `seed ${seed} ${phone}: not the carrier's own operator`);
        assert.ok(rec.bonds.includes('visiShip'), `seed ${seed} ${phone}: ${rec.name} has 远见`);
        assert.ok(ps.gd.tierOf(p.id) <= 3, `seed ${seed} ${phone}: tier ≤ shop level`);
        got.add(rec.name);
      }
      h.invariants();
    }
  }
  assert.ok(got.size >= 2, `several 远见 operators come up (${[...got].join(' ')})`);
});
