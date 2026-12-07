// The shop after an effect refill, and frozen cards at the round start (DESIGN §37.477, §37.479).
// - 第一期's 寻呼模块 (use_equip_add_goods_rule_with_refresh_shop, server/match/builtinMeta.js) draws same-bond operators
//   into the operator slots and an ordinary equipment card into the equipment slot (§37.479: every 第一期 special refresh
//   in the footage keeps equipment there, as 规程's 人事部记录 does); until then it put an operator there too ([ASSUMED]
//   since 0.3.2).
// - A frozen card keeps its position whatever its kind (§37.477): PlayerState.rollShop kept a frozen card only where its
//   kind matched the position, so an operator an effect had put in the equipment slot (the old pager; a plugin's
//   setShopSlot still can) was replaced at the next round start. Found by the round-103 sweep: tools/matchrun.mjs
//   --version act1autochess@V1_1 --mode coop --players 2 --difficulty FUNNY --seed 107 --check.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, setData, resetData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { resetDefaultRegistry } from '../../server/match/effectsMeta.js';
import { makeMatch, give, giveItem, legalTileFor } from './harness.js';

const OK = { ok: true };
const V1 = getVersionData('act1autochess@V1_1', { log: { warn() {}, error() {}, info() {} } });
// this process runs the version like its version host does: its data is the process's (the effect registry's keys)
setData(V1);
setGameData(V1);
resetDefaultRegistry();
after(() => { setGameData(null); resetData(); resetDefaultRegistry(); });
const PAGER = 'chess_item_5_03_e_a';
const cards = (slots) => slots.map((s) => (s ? { kind: s.kind, id: s.id } : null));

/** R1 prep of a two-human 第一期上半 co-op match, p_0 at shop level 5 (4 or 5 operators + 1 equipment slot). */
function atLevel5(seed) {
  const h = makeMatch({ mode: 'coop', humans: 2, data: V1, fake: true, seed }).start();
  h.toPrep(1);
  const ps = h.ps('p_0');
  ps.funds = 100;
  while (ps.shop.level < 5) assert.deepEqual(h.m.handle('p_0', { t: 'g.levelUp' }), OK);
  ps.rollShop();
  const layout = { ...ps.shop.layout };
  assert.ok(layout.item >= 1, `level 5 has an equipment slot (${JSON.stringify(layout)})`);
  return { h, m: h.m, ps, layout };
}

/** Equip a 寻呼模块 on a deployed operator from the shop (第一期 equips deployed operators only: benchEquip false). */
function usePager(m, ps) {
  const carrierId = ps.shop.slots.find((s) => s?.kind === 'chess').id;
  const carrier = give(m, ps, carrierId, 'board', legalTileFor(m, ps, carrierId));
  assert.deepEqual(m.handle('p_0', { t: 'g.equip', itemUid: giveItem(m, ps, PAGER).uid, targetUid: carrier.uid }), OK);
  return carrierId;
}

test('第一期 寻呼模块: same-bond operators in the operator slots, an equipment card in the equipment slot', () => {
  assert.equal(V1.items[PAGER]?.name, '寻呼模块');
  for (const seed of [5, 6, 7]) {
    const { m, ps, layout } = atLevel5(seed);
    const before = ps.shop.slots.slice();
    const bonds = new Set(m.gd.chess(usePager(m, ps)).bonds || []);
    assert.deepEqual(ps.shop.layout, layout);
    ps.shop.slots.forEach((s, i) => {
      if (i < layout.chess) {
        if (!s) return; // no same-bond operator left for this slot
        assert.equal(s.kind, 'chess', `seed ${seed} slot ${i}`);
        assert.ok((m.gd.chess(s.id).bonds || []).some((b) => bonds.has(b)), `seed ${seed} slot ${i}: ${s.id} shares a bond`);
        assert.ok(m.gd.tierOf(s.id) <= 5, `${s.id} respects the shop level`);
      } else {
        assert.ok(s && s.kind === 'item', `seed ${seed} slot ${i}: equipment, not ${s && s.kind}`);
        assert.ok(m.gd.item(s.id).tier <= 5, `${s.id} respects the shop level`);
        assert.notEqual(s, before[i], 'the equipment slot is rolled anew');
      }
    });
  }
});

test('第一期 寻呼模块 with the equipment pool exhausted leaves the equipment slot empty, never an operator', () => {
  const { m, ps, layout } = atLevel5(8);
  const canGain = m.itemPool.canGain;
  m.itemPool.canGain = () => false;
  try { usePager(m, ps); } finally { m.itemPool.canGain = canGain; }
  for (let i = layout.chess; i < layout.chess + layout.item; i++) assert.equal(ps.shop.slots[i], null, `slot ${i}`);
});

test('a frozen operator in the equipment slot (as an effect can put one there) is kept at the next round start', () => {
  const { h, m, ps, layout } = atLevel5(9);
  const id = ps.shop.slots.find((s) => s?.kind === 'chess').id;
  ps.shop.slots[layout.chess] = { kind: 'chess', id, basePrice: m.gd.chessPrice(id), frozen: false, sold: false };
  assert.deepEqual(m.handle('p_0', { t: 'g.freeze' }), OK);
  const frozen = cards(ps.shop.slots);
  assert.ok(h.drive(() => m.phase === 'PREP' && m.round === 2), `no R2 prep (phase ${m.phase} R${m.round})`);
  assert.deepEqual(ps.shop.layout, layout);
  assert.deepEqual(cards(ps.shop.slots), frozen, 'every frozen card, the operator in the equipment slot included');
});

test('unfrozen, such an operator is rerolled by its position: the equipment slot holds equipment again', () => {
  const { h, m, ps, layout } = atLevel5(10);
  const id = ps.shop.slots.find((s) => s?.kind === 'chess').id;
  ps.shop.slots[layout.chess] = { kind: 'chess', id, basePrice: m.gd.chessPrice(id), frozen: false, sold: false };
  assert.ok(h.drive(() => m.phase === 'PREP' && m.round === 2), `no R2 prep (phase ${m.phase} R${m.round})`);
  ps.shop.slots.forEach((s, i) => { if (s) assert.equal(s.kind, i < layout.chess ? 'chess' : 'item', `slot ${i}`); });
});
