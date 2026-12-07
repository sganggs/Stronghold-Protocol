// A frozen card keeps its shop position whatever its kind (DESIGN §37.477). 第一期's 寻呼模块
// (use_equip_add_goods_rule_with_refresh_shop, server/match/builtinMeta.js) refills every slot with a same-bond
// operator, the equipment slot too [ASSUMED]; that operator, frozen, used to be replaced by an equipment card at the
// next round start (PlayerState.rollShop kept a frozen card only where its kind matched the position). Found by the
// round-103 sweep: tools/matchrun.mjs --version act1autochess@V1_1 --mode coop --players 2 --difficulty FUNNY
// --seed 107 --check.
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

test('第一期 寻呼模块, then freeze: the operator in the equipment slot is kept at the next round start like the rest', () => {
  assert.equal(V1.items[PAGER]?.name, '寻呼模块');
  const h = makeMatch({ mode: 'coop', humans: 2, data: V1, fake: true, seed: 5 }).start();
  h.toPrep(1);
  const { m } = h;
  const ps = h.ps('p_0');
  ps.funds = 100;
  while (ps.shop.level < 5) assert.deepEqual(m.handle('p_0', { t: 'g.levelUp' }), OK);
  ps.rollShop();
  const layout = { ...ps.shop.layout };
  assert.ok(layout.item >= 1, `level 5 has an equipment slot (${JSON.stringify(layout)})`);
  const carrierId = ps.shop.slots.find((s) => s?.kind === 'chess').id;
  // 第一期 equips deployed operators only (config.version.rules.benchEquip false)
  const carrier = give(m, ps, carrierId, 'board', legalTileFor(m, ps, carrierId));
  const pager = giveItem(m, ps, PAGER);
  assert.deepEqual(m.handle('p_0', { t: 'g.equip', itemUid: pager.uid, targetUid: carrier.uid }), OK);
  const refilled = cards(ps.shop.slots);
  assert.equal(refilled[layout.chess]?.kind, 'chess', 'the refill puts an operator in the equipment slot [ASSUMED]');
  assert.deepEqual(m.handle('p_0', { t: 'g.freeze' }), OK);
  assert.ok(h.drive(() => m.phase === 'PREP' && m.round === 2), `no R2 prep (phase ${m.phase} R${m.round})`);
  assert.deepEqual(ps.shop.layout, layout);
  assert.deepEqual(cards(ps.shop.slots), refilled, 'every frozen card, the operator in the equipment slot included');
});

test('an unfrozen shop is rerolled by position kind at the round start: the equipment slot holds equipment again', () => {
  const h = makeMatch({ mode: 'coop', humans: 2, data: V1, fake: true, seed: 6 }).start();
  h.toPrep(1);
  const { m } = h;
  const ps = h.ps('p_0');
  ps.funds = 100;
  while (ps.shop.level < 5) assert.deepEqual(m.handle('p_0', { t: 'g.levelUp' }), OK);
  ps.rollShop();
  const layout = { ...ps.shop.layout };
  const carrierId = ps.shop.slots.find((s) => s?.kind === 'chess').id;
  const carrier = give(m, ps, carrierId, 'board', legalTileFor(m, ps, carrierId));
  assert.deepEqual(m.handle('p_0', { t: 'g.equip', itemUid: giveItem(m, ps, PAGER).uid, targetUid: carrier.uid }), OK);
  assert.equal(ps.shop.slots[layout.chess]?.kind, 'chess');
  assert.ok(h.drive(() => m.phase === 'PREP' && m.round === 2), `no R2 prep (phase ${m.phase} R${m.round})`);
  ps.shop.slots.forEach((s, i) => { if (s) assert.equal(s.kind, i < layout.chess ? 'chess' : 'item', `slot ${i}`); });
});
