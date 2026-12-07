import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeMatch, give } from './harness.js';
import { createRegistry } from '../../server/match/effectsMeta.js';

import { fileURLToPath } from 'node:url';
import { loadData } from '../../server/data.js';
import { syncCommand } from '../../server/match/bandCommands.js';
import { SharedPool } from '../../server/match/pool.js';

const quiet = { warn() {}, error() {}, info() {} };
const regulation = loadData(fileURLToPath(new URL('../../data/versions/act3autochess-v3_1_1', import.meta.url)), { log: quiet });
function setup(t, bandId = 'band_chiave') {
  const h = makeMatch({ mode: 'solo', seed: 17, fake: true, registry: createRegistry({ log: quiet }) }).start();
  t.after(() => h.m.dispose()); h.toPrep(1);
  const ps = h.ps('p_0'); ps.bandId = bandId; ps.shop.level = 4; ps.funds = 200;
  const effect = () => ps.effectsView().find(e => e.iconKind === 'band');
  const refresh = n => { for (let i = 0; i < n; i++) assert.deepEqual(h.m.handle('p_0', { t: 'g.refresh' }), { ok: true }); };
  return { h, ps, effect, refresh };
}

test('Chiave shows the actual six-refresh cycle and the two-reward round cap', t => {
  const { h, ps, effect, refresh } = setup(t);
  assert.deepEqual(effect().progress, { current: 0, total: 6 });
  refresh(5);
  assert.deepEqual(effect().progress, { current: 5, total: 6 });
  assert.deepEqual(effect().roundProgress, { current: 0, total: 2 });
  refresh(1);
  assert.deepEqual(effect().progress, { current: 0, total: 6 });
  assert.deepEqual(effect().roundProgress, { current: 1, total: 2 });
  refresh(14);
  assert.deepEqual(effect().progress, { current: 2, total: 6 });
  assert.deepEqual(effect().roundProgress, { current: 2, total: 2 });
  const before = { ...ps.counters };
  assert.deepEqual(h.m.prepFieldMeta(ps).effects.find(e => e.id === effect().id), effect());
  assert.deepEqual(ps.battleInput().bandProgress, { progress: effect().progress, roundProgress: effect().roundProgress });
  h.m.round++;
  assert.deepEqual(effect().progress, { current: 2, total: 6 }, 'remainder continues across rounds');
  assert.deepEqual(effect().roundProgress, { current: 0, total: 2 }, 'old lazily-reset rewards are not shown in a new round');
  assert.deepEqual(ps.counters, before, 'reading views never resets the game counters');
  refresh(4);
  assert.deepEqual(effect().roundProgress, { current: 1, total: 2 });
});

test('automatic rolls do not advance Chiave and unrelated strategies have no display counters', t => {
  const { ps, effect, refresh } = setup(t);
  refresh(3); ps.rollShop();
  assert.deepEqual(effect().progress, { current: 3, total: 6 });
  ps.bandId = 'band_bldsk';
  assert.equal(ps.bandProgressView(), null);
  assert.equal(Object.hasOwn(ps.battleInput(), 'bandProgress'), false);
});

function setupRegulation(t, bandId) {
  const h = makeMatch({ data: regulation, mode: 'coop', humans: 2, seed: 137, fake: true, registry: createRegistry({ log: quiet }) }).start();
  t.after(() => h.m.dispose()); h.toPrep(1);
  h.m.disabledBonds = []; h.m.bannedChess = []; h.m.pool = new SharedPool(h.m.gd);
  const ps = h.ps('p_0'); ps.shop.level = 4; ps.funds = 200;
  const select = id => { ps.bandId = id; syncCommand(ps); };
  select(bandId);
  return { h, ps, select, effect: () => ps.effectsView().find(e => e.command), counter: () => ps.bandProgressView() };
}

test('regulation Chiave counts four manual refreshes per round and preserves the earned reward in watched views', t => {
  const { h, ps, effect, counter } = setupRegulation(t, 'band_bond');
  const check = (current, awarded) => {
    assert.deepEqual(effect().progress, { current, total: 4 });
    assert.deepEqual(effect().roundProgress, { current: awarded, total: 1 });
  };
  const refresh = n => { for (let i = 0; i < n; i++) assert.ok(ps.refresh().ok); };
  check(0, 0);
  refresh(3); ps.rollShop(); check(3, 0);
  ps.startRound(++h.m.round); check(0, 0);
  refresh(3); check(3, 0);
  refresh(1); check(4, 1);
  refresh(4); check(4, 1);
  assert.deepEqual(h.m.prepFieldMeta(ps).effects.find(e => e.command), effect());
  assert.deepEqual(ps.battleInput().bandProgress, counter());

  ps.startRound(++h.m.round);
  const acquire = ps.acquireChess;
  ps.acquireChess = () => null;
  refresh(4); check(0, 0);
  ps.acquireChess = acquire;
  refresh(4); check(4, 1);
});

test('regulation gains, purchases and spending follow the actual shop level and current command', t => {
  const { h, ps, select, effect, counter } = setupRegulation(t, 'band_sargon');
  const id = bond => Object.values(regulation.chess).find(c => !c.isGolden && c.bonds.includes(bond)).chessId;
  const gain = bond => h.m.dispatch(ps, 'onGain', { kind: 'chess', piece: { id: id(bond) } });
  const purchase = bond => h.m.dispatch(ps, 'onBuy', { kind: 'chess', slot: { id: id(bond) } });
  ps.shop.level = 3; ps.shop.upgradePrice = 11;
  gain('victoriaShip'); gain('sargonShip'); gain('sargonShip');
  assert.deepEqual(counter(), { progressType: 'shop-discount', progress: { current: 2, total: 3 } });
  assert.ok(ps.levelUp().ok);
  assert.deepEqual(counter(), { progressType: 'shop-discount', progress: { current: 2, total: 3 } });
  const priceBefore = ps.shop.upgradePrice;
  gain('sargonShip'); gain('sargonShip');
  assert.deepEqual(effect().progress, { current: 3, total: 3 });
  assert.equal(ps.shop.upgradePrice, Math.max(0, priceBefore - 3));
  assert.ok(ps.levelUp().ok);
  assert.equal(effect().progress.current, 0);
  assert.ok(ps.levelUp().ok);
  assert.equal(counter(), null);

  select('band_random');
  const selected = regulation.bands.band_victoria.effectId;
  ps.commandDrafts = [{ id: 'swap', choiceId: 'skill_change_2', cards: [selected] }];
  assert.ok(ps.pickCommand('swap', 0).ok);
  purchase('sargonShip'); purchase('victoriaShip'); purchase('victoriaShip');
  assert.equal(effect().id, selected);
  assert.deepEqual(effect().progress, { current: 2, total: 3 });
  assert.equal(ps.effectsView().find(e => e.id === regulation.bands.band_random.effectId).progress, undefined);
  ps.startRound(++h.m.round);
  assert.equal(effect().progress.current, 2);
  purchase('victoriaShip');
  assert.equal(effect().progress.current, 0);

  select('band_rich'); ps.stats.gold = 59;
  assert.deepEqual(effect().progress, { current: 59, total: 60 });
  assert.ok(ps.spend(1)); ps._afterSpend(1, 'test');
  assert.deepEqual(effect().progress, { current: 60, total: 120 });
  assert.ok(ps.spend(60)); ps._afterSpend(60, 'test');
  assert.equal(counter(), null);
});

test('regulation per-round uses and queued refreshes read their existing match state', t => {
  const { h, ps, select, counter } = setupRegulation(t, 'band_siracusa');
  const check = (progressType, current, total = 1) => assert.deepEqual(counter(), { progressType, progress: { current, total } });
  check('refresh-income', 0);
  ps.rollShop(); check('refresh-income', 0);
  assert.ok(ps.refresh().ok); check('refresh-income', 1);
  ps.startRound(++h.m.round); check('refresh-income', 0);

  select('band_bonus'); check('promotion', 0);
  h.m.dispatch(ps, 'onMerge', { kind: 'chess' }); check('promotion', 1);
  select('band_equipment'); check('equipment-merge', 0);
  h.m.dispatch(ps, 'onMerge', { kind: 'item' }); check('equipment-merge', 1);

  select('band_substitute');
  const piece = give(h.m, ps, Object.values(regulation.chess).find(c => !c.isGolden && c.tier === 2).chessId);
  check('exchange', 0); assert.ok(ps.sell(piece.uid).ok); check('exchange', 1);
  const buyBond = bond => h.m.dispatch(ps, 'onBuy', { kind: 'chess', slot: {
    id: Object.values(regulation.chess).find(c => !c.isGolden && c.bonds.includes(bond)).chessId,
  } });
  select('band_mlynar'); buyBond('kazimierzShip'); check('income', 1, 3);
  select('band_kjerag'); check('discount', 0); buyBond('kjeragShip'); check('discount', 1);
  select('band_pepe');
  h.m.dispatch(ps, 'onLevelUp', { level: 4 });
  assert.deepEqual(counter(), { progressType: 'special-refresh', remaining: 1 });
  assert.ok(ps.refresh().ok);
  assert.equal(counter().remaining, 0);
});
