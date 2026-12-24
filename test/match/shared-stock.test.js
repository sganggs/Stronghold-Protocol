import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameData } from '../../server/match/gamedata.js';
import { DATA, makeMatch, give, checkInvariants } from './harness.js';
import { getVersionData } from '../../server/data.js';
import { PHASE } from '../../shared/constants.js';
import { cardPickable } from '../../public/js/ui/choiceOverlay.js';

const PACK = 'chess_item_5_07_e_a';
const byName = name => Object.values(DATA.chess).find(c => !c.isGolden && c.name === name).chessId;

test('four already displayed operator offers may exceed stock; selling first repays the deficit', () => {
  const h = makeMatch({ mode: 'coop', humans: 4, seed: 11, fake: true }).start().toPrep();
  const m = h.m, id = byName('溯光星源'), ps = [...m.players.values()];
  assert.equal(m.pool.cap(id), 10);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) ps[i].acquireChess(id);
  assert.equal(m.pool.left(id), 1);
  for (const p of ps) {
    p.funds = 100;
    p.shop.slots[0] = { kind: 'chess', id, basePrice: 3, frozen: true, sold: false };
  }
  assert.equal(m.pool.left(id), 1, 'displaying an offer does not reserve stock');
  for (const p of ps) {
    const funds = p.funds; assert.ok(p.buy(0).ok, 'every pre-existing offer stays purchasable');
    assert.equal(p.funds, funds - 3); assert.equal(p.shop.slots[0].sold, true);
    assert.equal(p.buy(0).error, 'SOLD_OUT', 'the same offer cannot be bought twice');
  }
  assert.equal(m.pool.entries.get(id).left, -3); assert.equal(m.pool.left(id), 0);
  assert.equal(m.pool.roll(m.rngShop, { tier: 6, filter: candidate => candidate === id }), null);
  for (let i = 0; i < 4; i++) {
    const piece = ps[i].allChess().find(c => c.id === id); assert.ok(piece);
    assert.ok(ps[i].sell(piece.uid).ok);
    assert.equal(m.pool.left(id), Math.max(0, i - 2));
    checkInvariants(m);
  }
  m.dispose();
});
test('a duplicate draft card becomes unavailable when the preceding player exhausts equipment stock', () => {
  const h = makeMatch({ mode: 'coop', humans: 2, seed: 11, fake: true }).start().toPrep();
  const m = h.m, a = h.ps('p_0'), b = h.ps('p_1');
  a.acquireItem(PACK);
  m.phase = PHASE.SP_DRAFT;
  m.sp = { cards: [PACK, PACK, 'chess_item_1_01_e_a'].map((id, idx) => ({ idx, id, kind: 'item' })),
    order: ['p_0', 'p_1'], idx: 0, picks: {}, taken: {}, untimed: true };
  assert.ok(m.pickCard(a, 0).ok); assert.equal(m.spTurn(), 'p_1');
  assert.equal(m.pickCard(b, 1).error, 'SOLD_OUT'); assert.equal(m.sp.picks.p_1, undefined);
  const card = m.publicView().sp.cards[1]; assert.equal(card.soldOut, true);
  assert.equal(cardPickable({ turnPid: 'p_1', pickOf: new Map() }, card, { myId: 'p_1', solo: false }), false);
  assert.ok(m.pickCard(b, 2).ok); m.dispose();
});
test('measured operator capacities and exceptions: co-op doubles shared stock and each player\'s private 自选 stock (#650)', () => {
  const solo = new GameData(DATA, 'mode_single_normal'), coop = new GameData(DATA, 'mode_multi_normal');
  for (const [name, n] of [['普罗旺斯', 10], ['跃跃', 10], ['风丸', 8], ['蒂比', 12], ['哈洛德', 14], ['缪尔赛思', 5]]) {
    assert.equal(solo.poolCopies(byName(name)), n, name); assert.equal(coop.poolCopies(byName(name)), 2 * n, name);
  }
  // the maintainer's decision of 2026-10-15 (GitHub #650): the 自选 stock doubles too, or a 自选 operator is diluted
  for (const [slot, n] of [['chess_char_5_diy1_a', 8], ['chess_char_5_diy2_a', 8], ['chess_char_6_diy1_a', 5], ['chess_char_6_diy2_a', 5]]) {
    assert.equal(solo.poolCopies(slot), n, slot); assert.equal(coop.poolCopies(slot), 2 * n, slot);
  }
  assert.equal(solo.itemPoolCopies(PACK), 2); assert.equal(coop.itemPoolCopies(PACK), 2);
});

test('规程 copies: 缪尔赛思 4 in solo and 8 in co-op, 16 items with a cap of their own, everything else its tier\'s (BV1fDSnzaEtB, §37.551)', () => {
  // 0:50 – 1:26 of the video, item by item; an item it does not name apart is in its tier's row
  const tier = { 1: 4, 2: 6, 3: 7, 4: 8, 5: 7, 6: 3 };
  const own = {
    简易通讯机: 5, 定期存折: 5, 不退者之盾: 6, 寻呼模块: 7, 蜂鸣器: 6, 动能单手弩: 6, 汲取者之喙: 6, 驱逐者警棍: 6,
    天马之盔: 6, 投机骰子: 5, 人事部记录: 5, 驱逐者瓦斯: 5, 不退者力场: 5, 天马之枪: 5, 动能加速器: 5, 汲取者之心: 5,
  };
  for (const version of ['act3autochess@V3_1', 'act3autochess@V3_1_1', 'act3autochess@V3_1_2']) {
    const D = getVersionData(version);
    const solo = new GameData(D, 'mode_single_20'), coop = new GameData(D, 'mode_multi_abyss');
    const seen = new Set();
    for (const ids of Object.values(coop.shopItemsByTier)) for (const id of ids) {
      const it = D.items[id], want = own[it.name] ?? tier[it.tier];
      assert.equal(coop.itemPoolCopies(id), want, `${version} ${it.name}`);
      assert.equal(solo.itemPoolCopies(id), want, `${version} ${it.name}: solo and co-op have the same equipment pool`);
      if (own[it.name]) seen.add(it.name);
    }
    assert.deepEqual([...seen].sort(), Object.keys(own).sort(), `${version}: every named item is on sale`);
    const chess = (name) => Object.values(D.chess).find((c) => !c.isGolden && c.name === name).chessId;
    assert.deepEqual([solo.poolCopies(chess('缪尔赛思')), coop.poolCopies(chess('缪尔赛思'))], [4, 8], version);
    assert.deepEqual([solo.poolCopies(chess('蕾缪安')), coop.poolCopies(chess('蕾缪安'))], [5, 10], `${version}: another 阶位Ⅵ operator`);
  }
});
test('an operator reward shown before stock exhaustion still arrives and records its copy', () => {
  const h = makeMatch({ mode: 'coop', humans: 2, seed: 11, fake: true }).start().toPrep();
  const m = h.m, a = h.ps('p_0'), b = h.ps('p_1'), id = byName('溯光星源');
  a.pushRewardOffer('test', { ids: [id] });
  for (let i = 0; i < m.pool.cap(id); i++) b.acquireChess(id);
  assert.equal(m.pool.left(id), 0);
  assert.ok(a.pickReward(0).ok); assert.equal(a.offers.length, 0);
  assert.ok(a.allChess().some(c => c.id === id));
  assert.equal(m.pool.entries.get(id).left, -1); checkInvariants(m); m.dispose();
});

test('shared equipment occupancy includes hand/equipped/elite, never displayed offers; destroying frees stock', () => {
  const h = makeMatch({ mode: 'coop', humans: 2, seed: 11, fake: true }).start().toPrep();
  const m = h.m, a = h.ps('p_0'), b = h.ps('p_1');
  assert.equal(m.itemPool.left(PACK), 2);
  a.funds = 10; const slot = a.shop.slots.findIndex(s => s?.kind === 'item');
  assert.ok(slot >= 0); a.shop.slots[slot] = { kind: 'item', id: PACK, basePrice: 1, sold: false, frozen: true };
  a.pushItemOffer([PACK]); assert.equal(m.itemPool.left(PACK), 2, 'display reserves nothing');
  const x = a.acquireItem(PACK), y = b.acquireItem(PACK); assert.ok(x && y);
  assert.equal(m.itemPool.left(PACK), 0);
  // Buying or claiming those displayed cards while empty is the debt test below. This one keeps them on screen
  // and checks occupancy: equipping and selling do not free stock.
  const id = [...m.pool.entries.keys()].find(id => m.gd.tierOf(id) === 1), owner = give(m, a, id);
  assert.ok(a.equip(x.uid, owner.uid).ok); assert.equal(m.itemPool.held(PACK), 2);
  assert.ok(a.sell(owner.uid).ok); assert.equal(m.itemPool.held(PACK), 2, 'selling returns equipment to hand, not to stock');
  assert.ok(a.destroy(x.uid).ok); assert.equal(m.itemPool.left(PACK), 1);
  assert.ok(a.buy(slot).ok, 'a third purchase is legal after one of the two owned copies was destroyed');
  assert.equal(m.itemPool.left(PACK), 0);
  b.eliminate(1); assert.equal(m.itemPool.left(PACK), 1);
  const gold = a.acquireItem(PACK); assert.ok(gold && m.gd.isGolden(gold.id));
  assert.equal(m.itemPool.held(PACK), 2, 'one upgraded item occupies two normal copies');
  assert.ok(a.destroy(gold.uid).ok); assert.equal(m.itemPool.left(PACK), 2);
  checkInvariants(m); m.dispose();
});

test('already displayed equipment stays buyable after stock runs out; release repays the debt first', () => {
  const h = makeMatch({ mode: 'coop', humans: 2, seed: 11, fake: true }).start().toPrep();
  const m = h.m, a = h.ps('p_0'), b = h.ps('p_1');
  assert.equal(m.itemPool.cap(PACK), 2);
  a.funds = 50; b.funds = 50;
  const slotA = a.shop.slots.findIndex((s) => s?.kind === 'item');
  const slotB = b.shop.slots.findIndex((s) => s?.kind === 'item');
  assert.ok(slotA >= 0 && slotB >= 0);
  a.shop.slots[slotA] = { kind: 'item', id: PACK, basePrice: 1, sold: false, frozen: true };
  b.shop.slots[slotB] = { kind: 'item', id: PACK, basePrice: 1, sold: false, frozen: true };
  a.pushItemOffer([PACK]);
  assert.equal(a.offers[0].slots[0].id, PACK);
  assert.equal(m.itemPool.left(PACK), 2, 'display reserves nothing');
  assert.ok(b.acquireItem(PACK));
  assert.ok(b.acquireItem(PACK), 'the second copy merges into the golden and fills the cap');
  assert.equal(m.itemPool.left(PACK), 0);
  assert.equal(m.itemPool.debtOf(PACK), 0);
  const funds = a.funds;
  assert.ok(a.buy(slotA).ok, 'the displayed shop card stays purchasable');
  assert.equal(a.funds, funds - 1);
  assert.equal(a.shop.slots[slotA].sold, true);
  assert.equal(a.buy(slotA).error, 'SOLD_OUT', 'the same card cannot be bought twice');
  assert.equal(a.funds, funds - 1);
  assert.equal(m.itemPool.debtOf(PACK), 1);
  assert.equal(m.itemPool.rawLeft(PACK), -1);
  assert.equal(m.itemPool.left(PACK), 0);
  const normal = [...a.hand, ...a.temp].find((p) => p && m.gd.baseIdOf(p.id) === PACK);
  assert.ok(normal && !m.gd.isGolden(normal.id));
  assert.equal(a.upgradeItem(normal), false, '整备 stays limited once nothing is free');
  assert.equal(m.gd.isGolden(normal.id), false);
  assert.equal(a.acquireItem(PACK), null, 'a random grant is still refused');
  assert.equal(m.itemPool.debtOf(PACK), 1);
  assert.ok(a.pickReward(0).ok, 'the displayed reward stays claimable');
  assert.equal(a.offers.length, 0);
  // The reward completes a's pair, so the two normals become one golden: occupancy +1, the same as the incoming need.
  assert.equal(m.itemPool.debtOf(PACK), 2);
  assert.equal(m.itemPool.held(PACK), 4);
  assert.equal(m.itemPool.left(PACK), 0);
  checkInvariants(m);
  for (let i = 0; i < 40; i++) {
    assert.notEqual(m.pool.rollItem(m.rngShop, 6, m.itemPool), PACK);
    assert.notEqual(m.rollItemId({ pool: 'pool_equip_normal', shopLevel: 6 }), PACK);
  }
  const beforeB = b.funds;
  assert.ok(b.buy(slotB).ok, 'the other player\'s displayed card is its own purchase');
  assert.equal(b.funds, beforeB - 1);
  assert.equal(b.buy(slotB).error, 'SOLD_OUT');
  // b already holds the golden, so this normal does not merge.
  assert.equal(m.itemPool.debtOf(PACK), 3);
  assert.equal(m.itemPool.held(PACK), 5);
  checkInvariants(m);
  const carrierId = [...m.pool.entries.keys()].find((id) => m.gd.tierOf(id) === 1);
  const carrier = give(m, b, carrierId);
  const worn = [...b.hand, ...b.temp].find((p) => p && p.kind === 'item' && !m.gd.isGolden(p.id) && m.gd.baseIdOf(p.id) === PACK);
  assert.ok(b.equip(worn.uid, carrier.uid).ok);
  assert.equal(m.itemPool.debtOf(PACK), 3, 'equipping moves the copy; it does not repay');
  assert.ok(b.sell(carrier.uid).ok);
  assert.equal(m.itemPool.held(PACK), 5, 'selling returns equipment to the hand');
  assert.equal(m.itemPool.debtOf(PACK), 3);
  const returned = [...b.hand, ...b.temp].find((p) => p && p.kind === 'item' && !m.gd.isGolden(p.id) && m.gd.baseIdOf(p.id) === PACK);
  const tempAt = b.temp.findIndex((p) => p == null);
  assert.ok(tempAt >= 0);
  const handAt = b.hand.indexOf(returned);
  assert.ok(handAt >= 0);
  b.hand[handAt] = null;
  b._putTemp(tempAt, returned);
  b.resolveTemp();
  assert.equal(m.itemPool.debtOf(PACK), 2, 'a temp wipe repays one copy and leaves the rest of the debt');
  assert.equal(m.itemPool.held(PACK), 4);
  assert.equal(m.itemPool.left(PACK), 0);
  checkInvariants(m);
  const aGold = [...a.hand, ...a.temp].find((p) => p && m.gd.isGolden(p.id) && m.gd.baseIdOf(p.id) === PACK);
  assert.ok(a.destroy(aGold.uid).ok);
  assert.equal(m.itemPool.debtOf(PACK), 0);
  assert.equal(m.itemPool.held(PACK), 2);
  assert.equal(m.itemPool.left(PACK), 0, 'stock stays empty until the debt is cleared and a copy is actually free');
  checkInvariants(m);
  b.eliminate(1);
  assert.equal(m.itemPool.debtOf(PACK), 0);
  assert.equal(m.itemPool.held(PACK), 0);
  assert.equal(m.itemPool.left(PACK), 2);
  assert.equal(m.itemPool.canGain(PACK), true);
  checkInvariants(m);
  m.dispose();
});

test('a displayed golden reward records only the copies that did not fit', () => {
  const h = makeMatch({ mode: 'coop', humans: 2, seed: 11, fake: true }).start().toPrep();
  const m = h.m, a = h.ps('p_0'), b = h.ps('p_1');
  const gold = m.gd.item(PACK).goldenId || m.gd.item(PACK).upgradeChessId;
  assert.ok(gold && m.gd.isGolden(gold));
  assert.equal(m.itemPool.need(gold), 2);
  assert.ok(a.pushItemOffer([gold]), 'a golden still fits while both copies are free');
  assert.ok(b.acquireItem(PACK));
  assert.equal(m.itemPool.left(PACK), 1);
  assert.ok(a.pickReward(0).ok);
  assert.equal(m.itemPool.debtOf(PACK), 1);
  assert.equal(m.itemPool.held(PACK), 3);
  assert.equal(m.itemPool.left(PACK), 0);
  checkInvariants(m);
  m.dispose();
});

test('整备 does not upgrade a purchase that would exceed the shared item cap', () => {
  const h = makeMatch({ mode: 'coop', humans: 2, seed: 11, fake: true }).start().toPrep();
  const m = h.m, a = h.ps('p_0'), b = h.ps('p_1');
  const KEY = 'effect:builtin_next_buy_golden_item';
  assert.ok(b.acquireItem(PACK));
  assert.equal(m.itemPool.left(PACK), 1);
  a.effects.push({ id: 'zb', key: KEY, name: '整备', counter: 1, battle: false });
  a.funds = 50;
  const slot = a.shop.slots.findIndex((s) => s?.kind === 'item');
  assert.ok(slot >= 0);
  a.shop.slots[slot] = { kind: 'item', id: PACK, basePrice: 1, sold: false, frozen: true };
  assert.ok(a.buy(slot).ok);
  const piece = [...a.hand, ...a.temp].find((p) => p && m.gd.baseIdOf(p.id) === PACK);
  assert.ok(piece);
  assert.equal(m.gd.isGolden(piece.id), false, 'the last copy stays normal');
  assert.equal(a.effects.find((e) => e.key === KEY).counter, 1, 'the charge is kept');
  assert.equal(m.itemPool.held(PACK), m.itemPool.cap(PACK));
  checkInvariants(m);
  const owned = [...b.hand, ...b.temp].find((p) => p && m.gd.baseIdOf(p.id) === PACK);
  assert.ok(b.destroy(owned.uid).ok);
  assert.equal(m.itemPool.left(PACK), 1, 'the freed copy is available again');
  checkInvariants(m);
  m.dispose();
});

test('整备 upgrades when the extra golden copy fits, including an uncapped item', () => {
  const h = makeMatch({ mode: 'coop', humans: 2, seed: 11, fake: true }).start().toPrep();
  const m = h.m, a = h.ps('p_0');
  const KEY = 'effect:builtin_next_buy_golden_item';
  const uncapped = 'chess_item_2_03_e_a';
  assert.equal(m.itemPool.cap(uncapped), null);
  assert.equal(m.itemPool.left(PACK), 2);
  a.effects.push({ id: 'zb', key: KEY, name: '整备', counter: 1, battle: false });
  a.funds = 50;
  const slot = a.shop.slots.findIndex((s) => s?.kind === 'item');
  assert.ok(slot >= 0);
  a.shop.slots[slot] = { kind: 'item', id: PACK, basePrice: 1, sold: false, frozen: true };
  assert.ok(a.buy(slot).ok);
  const piece = [...a.hand, ...a.temp].find((p) => p && m.gd.baseIdOf(p.id) === PACK);
  assert.ok(piece && m.gd.isGolden(piece.id));
  assert.equal(m.itemPool.held(PACK), 2);
  assert.equal(a.effects.some((e) => e.key === KEY), false, 'the charge is spent');
  a.effects.push({ id: 'zb2', key: KEY, name: '整备', counter: 1, battle: false });
  const slot2 = slot === 0 ? 1 : 0;
  assert.ok(a.shop.slots.length > slot2);
  a.shop.slots[slot2] = { kind: 'item', id: uncapped, basePrice: 1, sold: false, frozen: true };
  assert.ok(a.buy(slot2).ok);
  const free = [...a.hand, ...a.temp].find((p) => p && m.gd.baseIdOf(p.id) === uncapped);
  assert.ok(free && m.gd.isGolden(free.id), 'an uncapped item may still become golden');
  checkInvariants(m);
  m.dispose();
});

test('consumed equipment releases its stock; effect-only items have no shared shop cap', () => {
  const h = makeMatch({ mode: 'solo', seed: 11, fake: true }).start().toPrep();
  const m = h.m, p = h.ps('p_0'), id = [...m.pool.entries.keys()][0], owner = give(m, p, id);
  const item = 'chess_item_1_04_e_a', before = m.itemPool.left(item);
  const piece = p.acquireItem(item); assert.ok(piece); assert.equal(m.itemPool.left(item), before - 1);
  assert.ok(p.equip(piece.uid, owner.uid).ok); assert.equal(p.find(piece.uid), null); assert.equal(m.itemPool.left(item), before);
  assert.equal(m.itemPool.cap('chess_item_2_03_e_a'), null);
  checkInvariants(m); m.dispose();
});

test('Mimic can exceed the pool; excess copies keep stock empty until enough ownership leaves', () => {
  const h = makeMatch({ mode: 'solo', difficulty: 'NORMAL', seed: 11, fake: true }).start().toPrep();
  const m = h.m, p = h.ps('p_0');
  const id = [...m.pool.entries.keys()].find(id => m.gd.tierOf(id) === 6);
  assert.equal(m.pool.cap(id), 5);
  for (let i = 0; i < 5; i++) p.acquireChess(id);
  const target = p.allChess().find(c => c.id === id);
  assert.ok(target); assert.equal(m.pool.left(id), 0);
  const mimic = p.acquireItem('chess_item_5_05_e_a'); assert.ok(mimic);
  assert.ok(p.equip(mimic.uid, target.uid).ok);
  assert.equal(p.allChess().filter(c => m.gd.baseIdOf(c.id) === id).length, 2);
  assert.equal(m.pool.entries.get(id).left, -1);
  assert.equal(m.pool.left(id), 0); checkInvariants(m);
  const elite = p.allChess().find(c => m.gd.baseIdOf(c.id) === id);
  assert.ok(p.sell(elite.uid).ok); assert.equal(m.pool.left(id), 2); checkInvariants(m); m.dispose();
});
