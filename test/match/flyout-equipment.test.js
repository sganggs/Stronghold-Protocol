// 同盟盟约速查: the kinds of the items a board operator carries (`eq`, in equip order: 0 a normal item, 1 a fused 二合一
// one) — the official row draws them as white / yellow bars over the portrait (the owner, 2026-11-30). Only the flags
// travel, never an item id: m.private boardOps (the own row) and m.peek (the others), which re-sends a seat when an
// item is equipped or taken off. The client half (flyOpsFor from on-screen fields, the bars) is in
// test/ui/team-flyout.test.js.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { MetaRegistry } from '../../server/match/effectsMeta.js';
import { registerBuiltins } from '../../server/match/builtinMeta.js';
import { GEO } from '../../shared/constants.js';
import { makeMatch, give, giveItem, legalTileFor } from './harness.js';

const data = getVersionData('act3autochess@V3_1', { log: { warn() {}, error() {}, info() {} } });
const FUSED = Object.values(data.items).find((r) => r.canFuse === true)?.fuseResult;
const OP = 'chess_char_1_11_a';
const NORMAL = 'chess_item_1_01_e_a';
after(() => setGameData(null));

function setup(t) {
  setGameData(data);
  const registry = registerBuiltins(new MetaRegistry(), data);
  const h = makeMatch({ data, registry, mode: 'coop', humans: 2, seed: 4301, fake: true }).start().toPrep(1);
  t.after(() => { assert.equal(h.m.errorCount, 0); h.m.dispose(); });
  const ps = h.ps('p_1');
  for (const p of ps.allChess()) ps.returnCopies(p);
  ps.board.clear(); ps.hand.fill(null); ps.temp = new Array(GEO.TEMP_SIZE).fill(null);
  ps._tempDue.clear(); ps.offers = []; ps.funds = 50;
  ps.recompute();
  return { h, m: h.m, ps };
}

test('the fused item set is every canFuse record\'s fuseResult (规程), and empty without fusion data', () => {
  assert.ok(FUSED, 'the 规程 data has fusion recipes');
  setGameData(data);
  const h = makeMatch({ data, registry: registerBuiltins(new MetaRegistry(), data), mode: 'solo', modeId: 'mode_single_1', seed: 4300, fake: true }).start();
  const fused = h.m.gd.fusedItemIds();
  assert.equal(fused.size, 5, 'five recipes, five results');
  assert.ok(fused.has(FUSED));
  assert.ok(!fused.has(NORMAL));
  assert.equal(h.m.gd.fusedItemIds(), fused, 'cached');
  h.m.dispose();
  setGameData(null);
  const plain = makeMatch({ mode: 'coop', humans: 1, seed: 4302, fake: true }).start();
  assert.equal(plain.m.gd.fusedItemIds().size, 0, 'the 盟约 periods have no fused items');
  plain.m.dispose();
});

test('boardOps eq: one flag per carried item in equip order, 0 normal / 1 fused, never an item id', (t) => {
  const { m, ps } = setup(t);
  const carrier = give(m, ps, OP, 'board', legalTileFor(m, ps, OP));
  assert.deepEqual(ps.privateView().boardOps, [{ id: m.gd.chess(OP).charId }], 'no items: no eq');
  const a = giveItem(m, ps, NORMAL, 'temp');
  assert.ok(ps.equip(a.uid, carrier.uid).ok);
  const f = giveItem(m, ps, FUSED, 'temp');
  assert.ok(ps.equip(f.uid, carrier.uid).ok);
  const ops = ps.privateView().boardOps;
  assert.deepEqual(ops.map((u) => u.eq), [[0, 1]]);
  const text = JSON.stringify(ops);
  assert.ok(!text.includes(NORMAL) && !text.includes(FUSED), 'only the flags travel');
});

test('m.peek carries eq and re-sends the seat when an item is equipped or leaves the carrier', (t) => {
  const { h, m, ps } = setup(t);
  const carrier = give(m, ps, OP, 'board', legalTileFor(m, ps, OP));
  assert.equal(m.handle('p_0', { t: 'g.peek', open: true }).ok, true);
  const first = h.lastTo('p_0', 'm.peek');
  assert.deepEqual(first.ops.p_1, [{ id: m.gd.chess(OP).charId }]);
  const n = h.allTo('p_0', 'm.peek').length;

  const f = giveItem(m, ps, FUSED, 'temp');
  assert.ok(ps.equip(f.uid, carrier.uid).ok);
  m.flush();
  const frames = h.allTo('p_0', 'm.peek');
  assert.equal(frames.length, n + 1, 'equipping changes the row');
  assert.equal(frames.at(-1).seat, 'p_1');
  assert.deepEqual(frames.at(-1).ops, [{ id: m.gd.chess(OP).charId, eq: [1] }]);

  m.flush();
  assert.equal(h.allTo('p_0', 'm.peek').length, n + 1, 'nothing new, nothing sent');

  // 规程 locks equipped items (rules `unequip`), so the item leaves the carrier the way a fusion takes it (ps._detach)
  ps._detach(ps.find(f.uid));
  ps.recompute();
  m.flush();
  assert.deepEqual(h.allTo('p_0', 'm.peek').at(-1).ops, [{ id: m.gd.chess(OP).charId }], 'gone from the carrier: the bar goes');
});
