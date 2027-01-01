// 规程 简易通讯机 with no first-bond operator left to draw: the carrier's own normal copy is granted instead, above the shop
// level and beyond the stock (#1161, official-game screenshots; PRTS 装备数据库 备注: 无符合条件的干员时获得同名干员).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { createRegistry } from '../../server/match/effectsMeta.js';
import { registerBuiltins } from '../../server/match/builtinMeta.js';
import { SharedPool } from '../../server/match/pool.js';
import { makeMatch, give, giveItem } from './harness.js';

const data = getVersionData('act3autochess@V3_1_1');
const PHONE = 'chess_item_2_06_e_a', GOLD_PHONE = 'chess_item_2_06_e_b';
const CIVILIGHT = 'chess_char_6_12_a'; // 魔王, tier VI, the only operator of maniShip in the pool
const CALEIDO = 'chess_char_1_20_a', CALEIDO_ELITE = 'chess_char_1_20_b'; // 镜匠, tier I, 12 copies
const MUELSYSE = 'chess_char_6_19_a'; // 缪尔赛思, tier VI, shares 镜匠's only bond

function setup(t, shopLevel) {
  const registry = createRegistry({ builtins: false, content: false });
  registerBuiltins(registry, data);
  const h = makeMatch({ data, mode: 'solo', modeId: 'mode_single_20', seed: 41, fake: true, registry }).start();
  t.after(() => { assert.equal(h.m.errorCount, 0); h.m.dispose(); });
  h.toPrep(1, { band: 'band_amiya' });
  const m = h.m, ps = h.ps('p_0');
  ps.board.clear();
  ps.hand.fill(null);
  ps.temp.fill(null);
  m.disabledBonds = [];
  m.bannedChess = [];
  m.pool = new SharedPool(m.gd);
  ps.shop.level = shopLevel;
  ps.recompute();
  const warns = [];
  const toast = m.toast.bind(m);
  m.toast = (who, kind, text) => { if (kind === 'warn') warns.push(text?.msgid ?? text); return toast(who, kind, text); };
  const use = (phone, target) => {
    const it = giveItem(m, ps, phone);
    assert.deepEqual(m.handle('p_0', { t: 'g.equip', itemUid: it.uid, targetUid: target.uid }), { ok: true });
    assert.equal(ps.find(it.uid), null, 'the communicator is used up');
    assert.deepEqual(warns, [], 'no toast says that nothing was available');
    h.invariants();
  };
  const owned = () => ps.allChess().map((p) => p.id).sort();
  return { m, ps, use, owned };
}

test('规程 简易通讯机: 魔王 at shop V has no other candidate and recruits 魔王', (t) => {
  const { m, ps, use, owned } = setup(t, 5);
  const target = give(m, ps, CIVILIGHT);
  assert.ok(m.pool.left(CIVILIGHT) > 0, 'only the shop level is in the way');
  use(PHONE, target);
  assert.deepEqual(owned(), [CIVILIGHT, CIVILIGHT]);
});

test('规程 简易通讯机: four elite 镜匠 hold all the stock and a 13th, normal 镜匠 is still granted', (t) => {
  const { m, ps, use, owned } = setup(t, 2);
  const [target] = [0, 1, 2, 3].map(() => give(m, ps, CALEIDO_ELITE));
  assert.equal(m.pool.left(CALEIDO), 0, 'only the stock is in the way');
  use(PHONE, target);
  assert.deepEqual(owned(), [CALEIDO, ...Array(4).fill(CALEIDO_ELITE)]);
  assert.equal(m.pool.entries.get(CALEIDO).left, -1, 'the extra copy occupies the pool as an overdraw'); // left() clamps at 0
});

test('规程 进阶 简易通讯机: each copy draws on its own, the last other operator first and then the carrier', (t) => {
  const { m, ps, use, owned } = setup(t, 2);
  const target = give(m, ps, MUELSYSE);
  m.pool.entries.get(CALEIDO).cap = m.pool.entries.get(CALEIDO).left = 1; // the only candidate of tier ≤ II, one copy
  use(GOLD_PHONE, target);
  assert.deepEqual(owned(), [CALEIDO, MUELSYSE, MUELSYSE]);
});
