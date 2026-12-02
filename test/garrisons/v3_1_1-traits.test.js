// 规程·序列Ⅰ 下半 (act3autochess@V3_1_1) operator traits. Prep uses the match data; battle garrison
// records come from the process gameData() singleton. V3_1 stays in test/garrisons/regulation.test.js.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeMatch, give } from '../match/harness.js';
import { createRegistry } from '../../server/match/effectsMeta.js';
import { getVersionData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { makeBattle, chessRec, enemyRec } from '../helpers/battleHarness.js';
import { DataSource } from '../../server/sim/simdata.js';

const QUIET = { warn() {}, error() {}, info() {} };
const RAW = getVersionData('act3autochess@V3_1_1', { log: QUIET });
const REG = createRegistry({ log: QUIET });
setGameData(RAW);
after(() => setGameData(null));

const REMOVED = ['73', '105', '115', '123', '169', '209', '231', '232']
  .flatMap((n) => [`garrison_${n}_a`, `garrison_${n}_b`]);

function setup(seed = 70, mode = 'solo', difficulty = 'FUNNY', modeId = null) {
  const h = makeMatch({
    mode, difficulty, seed, registry: REG, fake: true, data: RAW, humans: mode === 'solo' ? 1 : 2,
    ...(modeId ? { modeId } : {}),
  }).start();
  h.toPrep(1, { band: 'band_sarkazb' });
  const m = h.m;
  const wipe = (ps) => {
    for (const p of [...ps.board.values(), ...ps.hand.filter(Boolean)]) if (p.kind === 'chess') ps.returnCopies(p);
    ps.board.clear();
    ps.hand.fill(null);
    ps.temp.fill(null);
    ps.offers.length = 0;
    ps.funds = 50;
    ps.layers = {};
    ps.pendingFunds = 0;
    ps.shop.freeRefreshes = 0;
    ps.bandId = null;
    ps.recompute();
  };
  const ps = h.ps('p_0');
  wipe(ps);
  if (mode !== 'solo') wipe(h.ps('p_1'));
  const activate = (...bonds) => { for (const b of bonds) if (b !== 'soloShip') ps.bondCountBonus[b] = 20; ps.recompute(); };
  const L = (b) => ps.layers[b] || 0;
  const prepEnd = () => m.dispatch(ps, 'onPrepEnd', { round: m.round });
  const acquire = (id) => ps.acquireChess(id, { source: 'test' });
  const fire = (piece, event, n = 1) => {
    for (let i = 0; i < n; i++) m.dispatcher.triggerGarrisons(ps, piece, event);
  };
  return { h, m, ps, activate, L, prepEnd, acquire, fire, wipe };
}

// 入门协议 leaves every bond activatable. 标准 (FUNNY) statically turns off 突袭 / 卡西米尔 / 灵巧, so an operator whose
// only relevant bond is one of those cannot be acquired, and 「已激活」 never becomes true for that bond.
const train = (seed = 70) => setup(seed, 'solo', 'TRAINING', 'mode_training_2');

function rec(id, garrisonIds, o = {}) {
  return {
    ...chessRec({
      id, charId: o.charId || id, bonds: o.bonds || [], rangeGrid: o.rangeGrid, profession: o.profession, position: o.position,
    }),
    garrisonIds,
    ...(o.stats ? { stats: o.stats } : {}),
  };
}

const B = (layers = 0, active = true) => ({ count: active ? 3 : 0, active, tier: active ? 1 : 0, layers });

function battle(id, bonds = {}, extra = {}) {
  const src = RAW.chess[id];
  assert.ok(src, id);
  const h = makeBattle({
    seed: extra.seed || 1, bonds,
    data: new DataSource({
      ...RAW,
      chess: {
        [id]: rec(id, src.garrisonIds, {
          bonds: src.bonds, charId: src.charId, profession: src.profession, position: src.position,
          rangeGrid: extra.rangeGrid || [[0, 0], [0, 1]],
        }),
      },
      enemies: { e_dummy: enemyRec({ key: 'e_dummy', hp: 8000, speed: 0, atk: 0 }) },
    }),
    units: [{ chessId: id, row: 10, col: 4 }],
    autoFinish: false, timeLimit: 60,
  });
  if (extra.step !== false) h.step(1);
  return h;
}

const lg = (h, bond) => h.result().perPlayer.p1.layerGains[bond] || 0;
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, msg || `${a} ≈ ${b}`);
const itemsOf = (ps) => [...ps.hand, ...ps.temp].filter((p) => p && p.kind === 'item');

function killAt(h, id, pos) {
  return h.b.kill(h.spawn('e_dummy', { pos }));
}

test('removed garrison ids are absent from V3_1_1 chess and garrisons', () => {
  const blob = JSON.stringify({ chess: RAW.chess, garrisons: RAW.garrisons });
  for (const id of REMOVED) assert.equal(blob.includes(`"${id}"`), false, id);
});

test('棘刺: each active listed bond gets the capped on-board sell total; the bench does not fire', () => {
  const g = RAW.garrisons.garrison_32_a;
  assert.equal(g.bbStr.bond, 'iberiaShip,arcaneShip');
  assert.equal(g.bbStr.conditionkey, 'character_target_inboard');
  assert.equal(g.bb.multi, 1);
  assert.equal(g.bb.max, 16);
  assert.equal(RAW.garrisons.garrison_32_b.bb.multi, 2);
  assert.equal(RAW.garrisons.garrison_32_b.bb.max, 32);

  const both = setup();
  const a = give(both.m, both.ps, 'chess_char_5_04_a', 'board', [10, 4]);
  const b = give(both.m, both.ps, 'chess_char_1_06_a', 'board', [10, 6]);
  const bench = give(both.m, both.ps, 'chess_char_1_02_a', 'hand');
  a.meta.sellPrice = 10;
  b.meta.sellPrice = 10;
  bench.meta.sellPrice = 50;
  both.activate('iberiaShip', 'arcaneShip');
  both.prepEnd();
  assert.equal(both.L('iberiaShip'), 16, '20 sells cap at 16, and the hand price is not in the sum');
  assert.equal(both.L('arcaneShip'), 16, 'the same cap applies to each listed bond');

  const one = setup();
  const carrier = give(one.m, one.ps, 'chess_char_5_04_a', 'board', [10, 4]);
  carrier.meta.sellPrice = 4;
  one.activate('arcaneShip');
  one.prepEnd();
  assert.equal(one.L('iberiaShip'), 0, 'an inactive listed bond is skipped');
  assert.equal(one.L('arcaneShip'), 4, 'the active bond still gains');

  const hand = setup();
  const held = give(hand.m, hand.ps, 'chess_char_5_04_a', 'hand');
  const other = give(hand.m, hand.ps, 'chess_char_1_06_a', 'board', [10, 4]);
  held.meta.sellPrice = 10;
  other.meta.sellPrice = 10;
  hand.activate('iberiaShip', 'arcaneShip');
  hand.prepEnd();
  assert.equal(hand.L('iberiaShip'), 0);
  assert.equal(hand.L('arcaneShip'), 0);

  const elite = setup();
  const e1 = give(elite.m, elite.ps, 'chess_char_5_04_b', 'board', [10, 4]);
  const e2 = give(elite.m, elite.ps, 'chess_char_1_06_a', 'board', [10, 6]);
  e1.meta.sellPrice = 10;
  e2.meta.sellPrice = 10;
  elite.activate('iberiaShip', 'arcaneShip');
  elite.prepEnd();
  assert.equal(elite.L('iberiaShip'), 32);
  assert.equal(elite.L('arcaneShip'), 32);
});

test('棘刺 sell-price sum ignores the teammate board', () => {
  const s = setup(71, 'coop');
  const mate = s.h.ps('p_1');
  const self = give(s.m, s.ps, 'chess_char_5_04_a', 'board', [10, 4]);
  const bench = give(s.m, s.ps, 'chess_char_1_02_a', 'hand');
  const other = give(s.m, mate, 'chess_char_1_02_a', 'board', [10, 4]);
  self.meta.sellPrice = 3;
  bench.meta.sellPrice = 7;
  other.meta.sellPrice = 10;
  for (const ps of [s.ps, mate]) {
    ps.bondCountBonus.iberiaShip = 20;
    ps.bondCountBonus.arcaneShip = 20;
    ps.recompute();
  }
  s.prepEnd();
  assert.equal(s.L('iberiaShip'), 3);
  assert.equal(s.L('arcaneShip'), 3);
  assert.equal(mate.layers.iberiaShip || 0, 0);
});

test('老鲤: prep end queues 1/2 funds for the next prep, from the board and from the bench', () => {
  for (const [id, n] of [['chess_char_5_19_a', 1], ['chess_char_5_19_b', 2]]) {
    for (const where of ['board', 'hand']) {
      const s = setup();
      const before = s.ps.funds;
      if (where === 'board') give(s.m, s.ps, id, 'board', [10, 4]);
      else give(s.m, s.ps, id, 'hand');
      s.prepEnd();
      assert.equal(s.ps.pendingFunds, n, `${id} ${where}`);
      assert.equal(s.ps.funds, before, 'not paid during this prep');
      const income = s.ps.gd.income(2);
      s.ps.startRound(2);
      assert.equal(s.ps.pendingFunds, 0);
      assert.equal(s.ps.funds, before + income + n);
    }
  }
});

test('褐果: selling pays the table price and queues 1/2 funds for the next prep', () => {
  for (const [id, n] of [['chess_char_1_15_a', 1], ['chess_char_1_15_b', 2]]) {
    const s = setup();
    const piece = give(s.m, s.ps, id, 'hand');
    const before = s.ps.funds;
    const sold = s.ps.sell(piece.uid);
    assert.equal(sold.ok, true, id);
    assert.equal(s.ps.funds, before + 1, 'table sell stays 1');
    assert.equal(s.ps.pendingFunds, n);
    const income = s.ps.gd.income(2);
    s.ps.startRound(2);
    assert.equal(s.ps.funds, before + 1 + income + n);
  }
});

test('铸铁: gain fixes the sell price at 2/4, and a merge keeps the elite price', () => {
  const direct = train();
  const normal = direct.acquire('chess_char_2_21_a');
  assert.equal(direct.ps.sellPriceOf(normal), 2);
  const golden = direct.acquire('chess_char_2_21_b');
  assert.equal(direct.ps.sellPriceOf(golden), 4);

  const merged = train();
  let owned = null;
  for (let i = 0; i < 5 && !(owned && merged.ps.gd.isGolden(owned.id)); i++) owned = merged.acquire('chess_char_2_21_a');
  assert.equal(merged.ps.gd.isGolden(owned.id), true);
  assert.equal(merged.ps.sellPriceOf(owned), 4, 'the elite gain runs after carrySellPrice');
});

test('宴: on-board prep end grows the sell price to 3/6 and the bench does not', () => {
  const bench = setup();
  const held = give(bench.m, bench.ps, 'chess_char_2_16_a', 'hand');
  bench.prepEnd();
  assert.equal(bench.ps.sellPriceOf(held), 1);

  const normal = setup();
  const piece = give(normal.m, normal.ps, 'chess_char_2_16_a', 'board', [10, 4]);
  normal.prepEnd();
  assert.equal(normal.ps.sellPriceOf(piece), 2);
  normal.prepEnd();
  assert.equal(normal.ps.sellPriceOf(piece), 3);
  normal.prepEnd();
  assert.equal(normal.ps.sellPriceOf(piece), 3);

  const elite = setup();
  const gold = give(elite.m, elite.ps, 'chess_char_2_16_b', 'board', [10, 4]);
  for (const price of [3, 5, 6, 6]) {
    elite.prepEnd();
    assert.equal(elite.ps.sellPriceOf(gold), price);
  }
});

test('奥斯塔: free refreshes go 1,1,2,2,3 and then stay at 3', () => {
  const g = RAW.garrisons.garrison_74_a;
  assert.equal(g.effectKey, 'SERVER_GAIN_FREE_REFRESH_UPGRADE_COUNT');
  assert.deepEqual(g.bb, RAW.garrisons.garrison_74_b.bb);
  const s = setup();
  const piece = give(s.m, s.ps, 'chess_char_2_08_a', 'hand');
  const got = [];
  for (let i = 0; i < 7; i++) {
    const before = s.ps.shop.freeRefreshes;
    s.fire(piece, 'SERVER_GAIN');
    got.push(s.ps.shop.freeRefreshes - before);
  }
  assert.deepEqual(got, [1, 1, 2, 2, 3, 3, 3]);
});

test('角峰: 谢拉格 grants climb 1..8 without the bond active', () => {
  assert.equal(RAW.chess.chess_char_1_06_a.garrisonIds.join(','), 'garrison_50_a');
  assert.equal(RAW.garrisons.garrison_50_a.bb.max_count, 7);
  const s = setup();
  const piece = give(s.m, s.ps, 'chess_char_1_06_a', 'hand');
  const got = [];
  for (let i = 0; i < 9; i++) {
    const before = s.L('kjeragShip');
    s.fire(piece, 'SERVER_GAIN');
    got.push(s.L('kjeragShip') - before);
  }
  assert.deepEqual(got, [1, 2, 3, 4, 5, 6, 7, 8, 8]);
  assert.equal(Boolean(s.ps.bonds.kjeragShip && s.ps.bonds.kjeragShip.active), false);
});

test('截云: 炎 layers equal the shop level, or twice it, even while 炎 is inactive', () => {
  assert.equal(RAW.chess.chess_char_2_24_a.charId, 'char_4078_bdhkgt');
  assert.equal(RAW.garrisons.garrison_35_a.bbStr.add_method, 'shoplv');
  assert.equal(RAW.garrisons.garrison_35_a.bbStr.bond, 'yanShip');
  for (const [id, multi] of [['chess_char_2_24_a', 1], ['chess_char_2_24_b', 2]]) {
    const s = setup();
    s.ps.shop.level = 4;
    s.fire(give(s.m, s.ps, id, 'hand'), 'SERVER_GAIN');
    assert.equal(s.L('yanShip'), 4 * multi, id);
    assert.equal(s.L('preciShip'), 0);
    assert.equal(Boolean(s.ps.bonds.yanShip && s.ps.bonds.yanShip.active), false);
  }
});

test('诗怀雅: gain gives 1 盟约之币, or 2 which merge into the golden coin', () => {
  const itemId = RAW.garrisons.garrison_136_a.bbStr.chess;
  const item = RAW.items[itemId];
  assert.equal(item.name, '盟约之币');
  const one = setup();
  one.fire(give(one.m, one.ps, 'chess_char_3_27_a', 'hand'), 'SERVER_GAIN');
  const got = itemsOf(one.ps);
  assert.deepEqual(got.map((p) => p.id), [itemId]);

  const two = setup();
  assert.equal(RAW.garrisons.garrison_136_b.bb.count, 2);
  two.fire(give(two.m, two.ps, 'chess_char_3_27_b', 'hand'), 'SERVER_GAIN');
  const elite = itemsOf(two.ps);
  assert.equal(elite.length, 1);
  assert.equal(elite[0].id, item.goldenId);
});

test('承曦格雷伊: gain rolls the three-item pool once, and the elite rolls it twice', () => {
  const pool = RAW.choices.pools.pool_equip_greyy;
  assert.deepEqual(pool.items.map((id) => RAW.items[id].name).sort(), ['灵巧涡轮手套', '精准狙击镜', '随身身份牌'].sort());
  const bases = new Set(pool.items);
  const copies = (ps) => itemsOf(ps).reduce((n, it) => n + (ps.gd.item(it.id).isGolden ? 2 : 1), 0);
  const normal = setup(3);
  normal.fire(give(normal.m, normal.ps, 'chess_char_2_14_a', 'hand'), 'SERVER_GAIN');
  assert.equal(copies(normal.ps), 1);
  for (const it of itemsOf(normal.ps)) assert.equal(bases.has(normal.ps.gd.item(it.id).isGolden ? normal.ps.gd.baseIdOf(it.id) : it.id) || bases.has(it.id), true);

  const elite = setup(3);
  elite.fire(give(elite.m, elite.ps, 'chess_char_2_14_b', 'hand'), 'SERVER_GAIN');
  assert.equal(copies(elite.ps), 2);
  for (const it of itemsOf(elite.ps)) {
    const rec = elite.ps.gd.item(it.id);
    const base = rec.isGolden ? elite.ps.gd.baseIdOf(it.id) : it.id;
    assert.equal(bases.has(base), true, it.id);
  }
});

test('镜匠: prep end adds 1 to each active listed add-on bond; the normal form ignores the bench', () => {
  const listed = RAW.garrisons.garrison_252_a.bbStr.bond.split(',');
  assert.equal(listed.includes('maniShip'), false);
  assert.equal(listed.includes('emptyShip'), false);
  assert.equal(listed.includes('yanShip'), false);
  assert.equal(RAW.garrisons.garrison_252_a.bbStr.conditionkey, 'character_target_inboard');
  assert.equal(RAW.garrisons.garrison_252_b.bbStr.conditionkey, undefined);

  const board = setup();
  give(board.m, board.ps, 'chess_char_1_20_a', 'board', [10, 4]);
  board.activate('arcaneShip', 'swiftShip', 'yanShip', 'maniShip', 'emptyShip');
  board.prepEnd();
  assert.equal(board.L('arcaneShip'), 1);
  assert.equal(board.L('swiftShip'), 1);
  assert.equal(board.L('yanShip'), 0);
  assert.equal(board.L('maniShip'), 0);
  assert.equal(board.L('emptyShip'), 0);
  assert.equal(board.L('soloShip'), 0);

  const held = setup();
  give(held.m, held.ps, 'chess_char_1_20_a', 'hand');
  held.activate('arcaneShip');
  held.prepEnd();
  assert.equal(held.L('arcaneShip'), 0);

  const elite = setup();
  give(elite.m, elite.ps, 'chess_char_1_20_b', 'hand');
  elite.activate('arcaneShip', 'yanShip');
  elite.prepEnd();
  assert.equal(elite.L('arcaneShip'), 1);
  assert.equal(elite.L('yanShip'), 0);
});

test('焰尾: board prep end pays hand chess into 卡西米尔 and 迅捷, and the bench does not fire', () => {
  const board = train();
  give(board.m, board.ps, 'chess_char_5_24_a', 'board', [10, 4]);
  give(board.m, board.ps, 'chess_char_1_02_a', 'hand');
  give(board.m, board.ps, 'chess_char_1_06_a', 'hand');
  board.activate('kazimierzShip', 'swiftShip');
  board.prepEnd();
  assert.equal(board.L('kazimierzShip'), 4);
  assert.equal(board.L('swiftShip'), 2);

  const off = train();
  give(off.m, off.ps, 'chess_char_5_24_a', 'board', [10, 4]);
  give(off.m, off.ps, 'chess_char_1_02_a', 'hand');
  off.activate('kazimierzShip');
  off.prepEnd();
  assert.equal(off.L('kazimierzShip'), 2);
  assert.equal(off.L('swiftShip'), 0);

  const held = train();
  give(held.m, held.ps, 'chess_char_5_24_a', 'hand');
  give(held.m, held.ps, 'chess_char_1_02_a', 'hand');
  held.activate('kazimierzShip', 'swiftShip');
  held.prepEnd();
  assert.equal(held.L('kazimierzShip'), 0);
  assert.equal(held.L('swiftShip'), 0);

  const elite = train();
  give(elite.m, elite.ps, 'chess_char_5_24_b', 'board', [10, 4]);
  give(elite.m, elite.ps, 'chess_char_1_02_a', 'hand');
  give(elite.m, elite.ps, 'chess_char_1_06_a', 'hand');
  elite.activate('kazimierzShip', 'swiftShip');
  elite.prepEnd();
  assert.equal(elite.L('kazimierzShip'), 8);
  assert.equal(elite.L('swiftShip'), 4);
});

test('锏: gain adds 8/16 to her own bonds without activation; deploy adds 8/16 to active bonds up to 24/48', () => {
  assert.equal(RAW.chess.chess_char_6_14_a.charId, 'char_4116_blkkgt');
  const bonds = RAW.chess.chess_char_6_14_a.bonds;
  const gain = setup();
  gain.acquire('chess_char_6_14_a');
  for (const b of bonds) assert.equal(gain.L(b), 8, b);
  const gainE = setup();
  gainE.acquire('chess_char_6_14_b');
  for (const b of RAW.chess.chess_char_6_14_b.bonds) assert.equal(gainE.L(b), 16, b);

  const bondState = {};
  for (const b of bonds) bondState[b] = B(0, b === 'kazimierzShip');
  const h = battle('chess_char_6_14_a', bondState);
  assert.equal(lg(h, 'kazimierzShip'), 8);
  assert.equal(lg(h, 'kjeragShip'), 0, 'an inactive own bond is skipped');
  killAt(h, 'chess_char_6_14_a', [10, 5]);
  assert.equal(lg(h, 'kazimierzShip'), 8, 'a kill is not a deploy');
  h.b.kill(h.unit('chess_char_6_14_a'));
  assert.equal(h.b.redeploy(h.unit('chess_char_6_14_a'), { free: true }), true);
  assert.equal(lg(h, 'kazimierzShip'), 16);
  h.b.kill(h.unit('chess_char_6_14_a'));
  assert.equal(h.b.redeploy(h.unit('chess_char_6_14_a'), { free: true }), true);
  assert.equal(lg(h, 'kazimierzShip'), 24);
  h.b.kill(h.unit('chess_char_6_14_a'));
  assert.equal(h.b.redeploy(h.unit('chess_char_6_14_a'), { free: true }), true);
  assert.equal(lg(h, 'kazimierzShip'), 24);

  const eliteBonds = {};
  for (const b of bonds) eliteBonds[b] = B(0);
  const elite = battle('chess_char_6_14_b', eliteBonds);
  for (const b of bonds) assert.equal(lg(elite, b), 16, b);
});

test('史尔特尔: deploy grants 突袭 and 不屈; a kill does not; the cap is per bond', () => {
  const h = battle('chess_char_6_13_a', { raidShip: B(0), indomShip: B(0, false) });
  assert.equal(lg(h, 'raidShip'), 4);
  assert.equal(lg(h, 'indomShip'), 0);
  killAt(h, 'chess_char_6_13_a', [10, 5]);
  assert.equal(lg(h, 'raidShip'), 4);
  for (let i = 0; i < 4; i++) {
    h.b.kill(h.unit('chess_char_6_13_a'));
    assert.equal(h.b.redeploy(h.unit('chess_char_6_13_a'), { free: true }), true);
  }
  assert.equal(lg(h, 'raidShip'), 16);

  const elite = battle('chess_char_6_13_b', { raidShip: B(0), indomShip: B(0) });
  assert.equal(lg(elite, 'raidShip'), 8);
  assert.equal(lg(elite, 'indomShip'), 8);
});

test('冻河: every second in-range kill grants 乌萨斯 and 迅捷, with caps 16 and 8', () => {
  assert.equal(RAW.garrisons.garrison_190_a.bb.kill_count, 2);
  assert.equal(RAW.garrisons.garrison_190_a.bbStr.bond_id, 'ursusShip');
  assert.equal(RAW.garrisons.garrison_246_a.bb.kill_count, 2);
  assert.equal(RAW.garrisons.garrison_246_a.bbStr.bond_id, 'swiftShip');
  assert.equal(RAW.garrisons.garrison_246_a.bb.max_add_count_per_battle, 8);
  const h = battle('chess_char_5_25_a', { ursusShip: B(0), swiftShip: B(0) });
  killAt(h, 'chess_char_5_25_a', [12, 8]);
  killAt(h, 'chess_char_5_25_a', [10, 5]);
  assert.equal(lg(h, 'ursusShip'), 0, 'one in-range kill is not enough, and a far kill does not count');
  killAt(h, 'chess_char_5_25_a', [10, 5]);
  assert.equal(lg(h, 'ursusShip'), 1);
  assert.equal(lg(h, 'swiftShip'), 1);
  for (let i = 0; i < 30; i++) killAt(h, 'chess_char_5_25_a', [10, 5]);
  assert.equal(lg(h, 'swiftShip'), 8);
  assert.equal(lg(h, 'ursusShip'), 16);

  const elite = battle('chess_char_5_25_b', { ursusShip: B(0), swiftShip: B(0) });
  killAt(elite, 'chess_char_5_25_b', [10, 5]);
  killAt(elite, 'chess_char_5_25_b', [10, 5]);
  assert.equal(lg(elite, 'ursusShip'), 2);
  assert.equal(lg(elite, 'swiftShip'), 2);
});

test('杰克: attack and max HP are ×1.25 / ×1.5, and the weakness-damage garrison stays', () => {
  const h = battle('chess_char_1_12_a', { raidShip: B(0) });
  const buff = h.unit('chess_char_1_12_a').findBuff('gar:garrison_249_a');
  assert.equal(buff.mods.atkMul, 1.25);
  assert.equal(buff.mods.hpMul, 1.25);
  assert.ok(h.b._garInstances.some((it) => it.gid === 'garrison_131_a'));
  const elite = battle('chess_char_1_12_b', { raidShip: B(0) });
  const eb = elite.unit('chess_char_1_12_b').findBuff('gar:garrison_249_b');
  assert.equal(eb.mods.atkMul, 1.5);
  assert.equal(eb.mods.hpMul, 1.5);
});

test('艾丽妮: 2 伊比利亚 layers are +1% ATK, and 1 layer is nothing until the elite', () => {
  const none = battle('chess_char_5_03_a', { iberiaShip: B(1) });
  assert.equal(none.unit('chess_char_5_03_a').findBuff('gar:garrison_167_a'), null);
  const h = battle('chess_char_5_03_a', { iberiaShip: B(2), soloShip: B(10) });
  assert.equal(h.unit('chess_char_5_03_a').findBuff('gar:garrison_167_a').mods.atkPct, 0.01);
  const elite = battle('chess_char_5_03_b', { iberiaShip: B(1) });
  assert.equal(elite.unit('chess_char_5_03_b').findBuff('gar:garrison_167_b').mods.atkPct, 0.01);
});

test('蕾缪安: 5 layers of 精准+迅捷 are +1% / +2% ATK and no longer SP per second', () => {
  const h = battle('chess_char_6_18_a', { preciShip: B(3), swiftShip: B(2) });
  const buff = h.unit('chess_char_6_18_a').findBuff('gar:garrison_234_a');
  assert.equal(buff.mods.atkPct, 0.01);
  assert.equal(buff.mods.spRecoveryFlat, undefined);
  const low = battle('chess_char_6_18_a', { preciShip: B(4), swiftShip: B(0) });
  assert.equal(low.unit('chess_char_6_18_a').findBuff('gar:garrison_234_a'), null);
  const elite = battle('chess_char_6_18_b', { preciShip: B(3), swiftShip: B(2) });
  assert.equal(elite.unit('chess_char_6_18_b').findBuff('gar:garrison_234_b').mods.atkPct, 0.02);
});

test('贝洛内: 2 layers of 叙拉古+突袭 are +1% / +2% ATK', () => {
  const h = battle('chess_char_5_13_a', { siracusaShip: B(1), raidShip: B(1) });
  assert.equal(h.unit('chess_char_5_13_a').findBuff('gar:garrison_78_a').mods.atkPct, 0.01);
  const elite = battle('chess_char_5_13_b', { siracusaShip: B(2), raidShip: B(0) });
  assert.equal(elite.unit('chess_char_5_13_b').findBuff('gar:garrison_78_b').mods.atkPct, 0.02);
});

test('哈洛德: gain adds 4/8 to his own bonds without activation, and the layer ATK buff remains', () => {
  const bonds = RAW.chess.chess_char_2_10_a.bonds;
  const s = setup();
  s.acquire('chess_char_2_10_a');
  for (const b of bonds) assert.equal(s.L(b), 4, b);
  const elite = setup();
  elite.acquire('chess_char_2_10_b');
  for (const b of RAW.chess.chess_char_2_10_b.bonds) assert.equal(elite.L(b), 8, b);
  const state = {};
  for (const b of bonds) state[b] = B(0);
  state[bonds[0]] = B(5);
  const h = battle('chess_char_2_10_a', state);
  assert.equal(h.unit('chess_char_2_10_a').findBuff('gar:garrison_89_a').mods.atkPct, 0.01);
});

test('忍冬: gain adds 6/12 to her own bonds without activation', () => {
  const s = setup();
  s.acquire('chess_char_3_13_a');
  for (const b of RAW.chess.chess_char_3_13_a.bonds) assert.equal(s.L(b), 6, b);
  const elite = setup();
  elite.acquire('chess_char_3_13_b');
  for (const b of RAW.chess.chess_char_3_13_b.bonds) assert.equal(elite.L(b), 12, b);
});

test('隐德来希 and W: prep-end layers are board-only and need the bond active', () => {
  const hid = train();
  give(hid.m, hid.ps, 'chess_char_5_16_a', 'hand');
  hid.activate('skillfulShip', 'indomShip');
  hid.prepEnd();
  assert.equal(hid.L('skillfulShip'), 0);
  assert.equal(hid.L('indomShip'), 0);

  const board = train();
  give(board.m, board.ps, 'chess_char_5_16_a', 'board', [10, 4]);
  board.activate('skillfulShip');
  board.prepEnd();
  assert.equal(board.L('skillfulShip'), 12);
  assert.equal(board.L('indomShip'), 0);
  const elite = train();
  give(elite.m, elite.ps, 'chess_char_5_16_b', 'board', [10, 4]);
  elite.activate('skillfulShip', 'indomShip');
  elite.prepEnd();
  assert.equal(elite.L('skillfulShip'), 24);
  assert.equal(elite.L('indomShip'), 24);

  const w = setup();
  give(w.m, w.ps, 'chess_char_4_17_a', 'board', [10, 4]);
  w.activate('swiftShip');
  w.prepEnd();
  assert.equal(w.L('swiftShip'), 12);
  const wh = setup();
  give(wh.m, wh.ps, 'chess_char_4_17_b', 'hand');
  wh.activate('swiftShip');
  wh.prepEnd();
  assert.equal(wh.L('swiftShip'), 0);
});

test('极光: the first hit applies 4/8 seconds of cold and a second hit does not refresh it', () => {
  const h = battle('chess_char_3_07_a');
  const u = h.unit('chess_char_3_07_a');
  const e = h.spawn('e_dummy', { pos: [10, 5] });
  h.b.dealDamage(u, e, { amount: 10, type: 'true' });
  near(e.findBuff('cold').timeLeft, 4);
  h.step(1);
  h.b.dealDamage(u, e, { amount: 10, type: 'true' });
  assert.ok(e.findBuff('cold').timeLeft < 4);
  const other = h.spawn('e_dummy', { pos: [10, 5] });
  h.b.dealDamage(u, other, { amount: 10, type: 'true' });
  near(other.findBuff('cold').timeLeft, 4);

  const elite = battle('chess_char_3_07_b');
  const foe = elite.spawn('e_dummy', { pos: [10, 5] });
  elite.b.dealDamage(elite.unit('chess_char_3_07_b'), foe, { amount: 10, type: 'true' });
  near(foe.findBuff('cold').timeLeft, 8);
});

test('地灵、黑键、艾丝黛尔、泡泡、陨星、霍尔海雅、森蚺 follow the new amounts and caps', () => {
  const di = battle('chess_char_1_19_a', { lethaniaShip: B(0) });
  killAt(di, 'chess_char_1_19_a', [12, 8]);
  assert.equal(lg(di, 'lethaniaShip'), 0);
  killAt(di, 'chess_char_1_19_a', [10, 5]);
  assert.equal(lg(di, 'lethaniaShip'), 2);
  killAt(di, 'chess_char_1_19_a', [10, 5]);
  killAt(di, 'chess_char_1_19_a', [10, 5]);
  assert.equal(lg(di, 'lethaniaShip'), 4);

  const hk = battle('chess_char_4_01_a', { lethaniaShip: B(0), preciShip: B(0) });
  killAt(hk, 'chess_char_4_01_a', [10, 5]);
  assert.equal(lg(hk, 'lethaniaShip'), 1);
  assert.equal(lg(hk, 'preciShip'), 0);
  for (let i = 0; i < 20; i++) killAt(hk, 'chess_char_4_01_a', [10, 5]);
  assert.equal(lg(hk, 'lethaniaShip'), 14);

  const est = battle('chess_char_1_02_a', { sargonShip: B(0) });
  est.b.emit('skillStart', { unit: est.unit('chess_char_1_02_a'), skill: est.unit('chess_char_1_02_a').skill });
  assert.equal(lg(est, 'sargonShip'), 3);
  est.b.emit('skillStart', { unit: est.unit('chess_char_1_02_a'), skill: est.unit('chess_char_1_02_a').skill });
  assert.equal(lg(est, 'sargonShip'), 3);

  const bub = battle('chess_char_2_03_a', { sargonShip: B(0), steadShip: B(0) });
  bub.b.emit('skillStart', { unit: bub.unit('chess_char_2_03_a'), skill: bub.unit('chess_char_2_03_a').skill });
  assert.equal(lg(bub, 'sargonShip'), 5);
  assert.equal(lg(bub, 'steadShip'), 5);
  bub.b.emit('skillStart', { unit: bub.unit('chess_char_2_03_a'), skill: bub.unit('chess_char_2_03_a').skill });
  assert.equal(lg(bub, 'sargonShip'), 5);

  const met = battle('chess_char_1_17_a', { swiftShip: B(0), skillfulShip: B(0) });
  const u = met.unit('chess_char_1_17_a');
  met.b.emit('skillStart', { unit: u, skill: u.skill });
  assert.equal(lg(met, 'swiftShip'), 1);
  assert.equal(lg(met, 'skillfulShip'), 1);
  met.b.emit('skillStart', { unit: u, skill: u.skill });
  met.b.emit('skillStart', { unit: u, skill: u.skill });
  assert.equal(lg(met, 'swiftShip'), 2);
  assert.equal(lg(met, 'skillfulShip'), 2);

  const hey = RAW.chess.chess_char_4_18_a;
  const heyBonds = {};
  for (const b of hey.bonds) heyBonds[b] = B(0);
  const hy = battle('chess_char_4_18_a', heyBonds);
  const op = hy.unit('chess_char_4_18_a');
  hy.b.emit('skillStart', { unit: op, skill: op.skill });
  for (const b of hey.bonds) assert.equal(lg(hy, b), 4, b);
  hy.b.emit('skillStart', { unit: op, skill: op.skill });
  hy.b.emit('skillStart', { unit: op, skill: op.skill });
  for (const b of hey.bonds) assert.equal(lg(hy, b), 8, b);

  const snake = battle('chess_char_4_08_a', { sargonShip: B(0), indomShip: B(0) });
  assert.equal(lg(snake, 'sargonShip'), 6);
  assert.equal(lg(snake, 'indomShip'), 6);
  // 不屈 redeploys a knocked-out ground operator by itself, so the cap is re-fired with 不屈 inactive.
  const cap = battle('chess_char_4_08_a', { sargonShip: B(0), indomShip: B(0, false) });
  assert.equal(lg(cap, 'sargonShip'), 6);
  assert.equal(lg(cap, 'indomShip'), 0);
  cap.b.kill(cap.unit('chess_char_4_08_a'));
  assert.equal(cap.b.redeploy(cap.unit('chess_char_4_08_a'), { free: true }), true);
  assert.equal(lg(cap, 'sargonShip'), 12);
  cap.b.kill(cap.unit('chess_char_4_08_a'));
  assert.equal(cap.b.redeploy(cap.unit('chess_char_4_08_a'), { free: true }), true);
  assert.equal(lg(cap, 'sargonShip'), 12);

  const snakeE = battle('chess_char_4_08_b', { sargonShip: B(0), indomShip: B(0) });
  assert.equal(lg(snakeE, 'sargonShip'), 12);
  assert.equal(lg(snakeE, 'indomShip'), 12);
  const capE = battle('chess_char_4_08_b', { sargonShip: B(0), indomShip: B(0, false) });
  capE.b.kill(capE.unit('chess_char_4_08_b'));
  assert.equal(capE.b.redeploy(capE.unit('chess_char_4_08_b'), { free: true }), true);
  assert.equal(lg(capE, 'sargonShip'), 24);
  capE.b.kill(capE.unit('chess_char_4_08_b'));
  assert.equal(capE.b.redeploy(capE.unit('chess_char_4_08_b'), { free: true }), true);
  assert.equal(lg(capE, 'sargonShip'), 24);
});

test('prep-end and gain amounts: 慕斯、深靛、卡达、拜松、折光、拉普兰德、复奏、引星棘刺', () => {
  const mus = setup();
  give(mus.m, mus.ps, 'chess_char_1_05_a', 'board', [10, 4]);
  mus.prepEnd();
  assert.equal(mus.L('victoriaShip'), 0, '慕斯 names 已激活');
  mus.activate('victoriaShip');
  mus.prepEnd();
  assert.equal(mus.L('victoriaShip'), 3);
  const musE = setup();
  give(musE.m, musE.ps, 'chess_char_1_05_b', 'board', [10, 4]);
  musE.activate('victoriaShip');
  musE.prepEnd();
  assert.equal(musE.L('victoriaShip'), 6);

  const ind = setup();
  give(ind.m, ind.ps, 'chess_char_1_08_a', 'board', [10, 4]);
  ind.activate('iberiaShip');
  ind.prepEnd();
  assert.equal(ind.L('iberiaShip'), 3);

  const kada = train();
  give(kada.m, kada.ps, 'chess_char_1_09_a', 'board', [10, 4]);
  kada.activate('arcaneShip', 'skillfulShip');
  kada.prepEnd();
  assert.equal(kada.L('arcaneShip'), 1);
  assert.equal(kada.L('skillfulShip'), 1);
  const kadaE = train();
  give(kadaE.m, kadaE.ps, 'chess_char_1_09_b', 'board', [10, 4]);
  kadaE.activate('arcaneShip', 'skillfulShip');
  kadaE.prepEnd();
  assert.equal(kadaE.L('arcaneShip'), 2);
  assert.equal(kadaE.L('skillfulShip'), 2);

  const bai = setup();
  bai.fire(give(bai.m, bai.ps, 'chess_char_1_14_a', 'hand'), 'SERVER_GAIN');
  assert.equal(bai.L('yanShip'), 2);
  assert.equal(bai.L('steadShip'), 2);
  const baiE = setup();
  baiE.fire(give(baiE.m, baiE.ps, 'chess_char_1_14_b', 'hand'), 'SERVER_GAIN');
  assert.equal(baiE.L('yanShip'), 4);
  assert.equal(baiE.L('steadShip'), 4);

  const zhe = setup();
  give(zhe.m, zhe.ps, 'chess_char_2_01_a', 'board', [10, 4]);
  zhe.activate('lethaniaShip', 'preciShip');
  zhe.prepEnd();
  assert.equal(zhe.L('lethaniaShip'), 3);
  assert.equal(zhe.L('preciShip'), 3);

  const lap = setup();
  lap.acquire('chess_char_1_18_a');
  assert.equal(lap.L('siracusaShip'), 3);
  assert.equal(lap.L('soloShip'), 0);
  const lapE = setup();
  lapE.acquire('chess_char_1_18_b');
  assert.equal(lapE.L('siracusaShip'), 6);

  const fu = setup();
  give(fu.m, fu.ps, 'chess_char_2_07_a', 'hand');
  fu.activate('lethaniaShip', 'siracusaShip');
  assert.equal(fu.ps.refresh().ok, true);
  assert.equal(fu.L('lethaniaShip'), 3);
  assert.equal(fu.L('siracusaShip'), 3);
  assert.equal(fu.ps.refresh().ok, true);
  assert.equal(fu.L('lethaniaShip'), 3, 'only the first manual refresh of this copy');
  const fuE = setup();
  give(fuE.m, fuE.ps, 'chess_char_2_07_b', 'board', [10, 4]);
  fuE.activate('lethaniaShip', 'siracusaShip');
  fuE.ps.refresh();
  assert.equal(fuE.L('lethaniaShip'), 6);
  assert.equal(fuE.L('siracusaShip'), 6);

  const th = setup();
  give(th.m, th.ps, 'chess_char_6_01_a', 'board', [10, 4]);
  th.activate('iberiaShip', 'swiftShip');
  th.prepEnd();
  assert.equal(th.L('iberiaShip'), 16);
  assert.equal(th.L('swiftShip'), 16);
  const thE = setup();
  give(thE.m, thE.ps, 'chess_char_6_01_b', 'board', [10, 4]);
  thE.activate('iberiaShip', 'swiftShip');
  thE.prepEnd();
  assert.equal(thE.L('iberiaShip'), 32);
  assert.equal(thE.L('swiftShip'), 32);
});
