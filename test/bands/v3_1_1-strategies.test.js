// 第三期下半 strategy rows (act3autochess@V3_1_1). V3_1 stays on its own data: regulation-commands.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { SharedPool } from '../../server/match/pool.js';
import { createRegistry } from '../../server/match/effectsMeta.js';
import { makeMatch, checkInvariants } from '../match/harness.js';
import { GameData } from '../../server/match/gamedata.js';
import { BAND_TURN_SECONDS } from '../../server/match/Match.js';
import { allowedBands } from '../../public/js/screens/bandDraft.js';
import { beginCommandPrep, commandView, commandBattleInput, commandBondOverrides } from '../../server/match/bandCommands.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const quiet = { log: { warn() {} } };
const data = loadData(path.join(ROOT, 'data/versions/act3autochess-v3_1_1'), quiet);
const v31 = loadData(path.join(ROOT, 'data/versions/act3autochess-v3_1'), quiet);
const RAW_KEY = /^[A-Za-z][A-Za-z0-9_]*$/;
const KJERA = 'chess_char_3_08_a';
const PITH = 'chess_char_3_22_a';

before(() => setGameData(data));
after(() => setGameData(null));

function setup(t, band, round = 1) {
  const h = makeMatch({ data, mode: 'coop', humans: 2, bots: 0, fake: true, seed: 137, registry: createRegistry() }).start();
  t.after(() => { assert.equal(h.m.errorCount, 0); h.m.dispose(); });
  h.m.disabledBonds = [];
  h.m.bannedChess = [];
  h.m.pool = new SharedPool(h.m.gd);
  h.toPrep(1);
  const ps = h.ps('p_0');
  h.m.round = round;
  ps.bandId = band;
  ps.funds = 100;
  ps.offers = [];
  ps.commandDrafts = [];
  ps.recompute();
  beginCommandPrep(ps);
  return { h, ps };
}

const owned = (ps, id) => [...ps.hand, ...ps.temp, ...ps.board.values()].filter((p) => p?.id === id);

test('耶拉 不融信念 grants one 谢拉格 operator at prep of rounds 4/7/10/13, and a full bench overflows', (t) => {
  const gain = data.bands.band_kjerag2.skills[0].buffs.filter((b) => b.key === 'preparation_start_gain_chess_from_round');
  assert.deepEqual(gain.map((b) => b.bbStr.type), ['char', 'char', 'char', 'char']);
  assert.ok(gain.every((b) => b.bbStr.chess === KJERA && b.bb.count === 1));
  assert.equal(data.chess[KJERA].charId, 'char_4013_kjera');
  assert.equal(data.chess[KJERA].name, '耶拉');
  assert.equal(v31.bands.band_kjerag2.buffs.find((b) => b.key === 'preparation_start_gain_chess_from_round').bbStr.type, 'equip');
  assert.equal(v31.bands.band_kjerag2.buffs.find((b) => b.key === 'preparation_start_gain_chess_from_round').bbStr.chess, 'chess_item_4_10_e_a');

  for (const round of [3, 4, 5, 7, 10, 13]) {
    const { h, ps } = setup(t, 'band_kjerag2', round);
    h.m.dispatch(ps, 'onPrepStart', {});
    const got = owned(ps, KJERA);
    assert.equal(got.length, [4, 7, 10, 13].includes(round) ? 1 : 0, `R${round}`);
    if (got.length) assert.equal(got[0].kind, 'chess');
  }

  const { h, ps } = setup(t, 'band_kjerag2', 4);
  for (const c of Object.values(data.chess)) {
    if (ps.hand.every(Boolean)) break;
    if (c.isGolden || c.isDiy || c.chessId === KJERA) continue;
    ps.acquireChess(c.chessId, { silent: true, fromPool: false });
  }
  assert.ok(ps.hand.every(Boolean), 'operator bench is full');
  h.m.dispatch(ps, 'onPrepStart', {});
  assert.equal(ps.hand.filter((p) => p?.id === KJERA).length, 0);
  assert.equal(ps.temp.filter((p) => p?.id === KJERA).length, 1, 'full bench uses the overflow queue');

  assert.equal(commandBattleInput(ps, []).bondEffectOverrides.bondeffect_kjerag, 'bondeffect_kjerag_2');
  assert.equal(v31.bands.band_kjerag2.buffs.find((b) => b.key === 'auto_chess_effect_replace').bbStr.bondeffect_kjerag_2, 'bondeffect_kjerag');
});

test('上半 耶拉 still grants the 不融冰 equipment at those preps', (t) => {
  setGameData(v31);
  t.after(() => setGameData(data));
  const h = makeMatch({ data: v31, mode: 'coop', humans: 2, bots: 0, fake: true, seed: 137, registry: createRegistry() }).start();
  t.after(() => { assert.equal(h.m.errorCount, 0); h.m.dispose(); });
  h.m.disabledBonds = [];
  h.m.bannedChess = [];
  h.m.pool = new SharedPool(h.m.gd);
  h.toPrep(1);
  const ps = h.ps('p_0');
  h.m.round = 4;
  ps.bandId = 'band_kjerag2';
  ps.funds = 100;
  ps.offers = [];
  ps.commandDrafts = [];
  ps.recompute();
  beginCommandPrep(ps);
  h.m.dispatch(ps, 'onPrepStart', {});
  const item = 'chess_item_4_10_e_a';
  assert.equal(owned(ps, item).length, 1);
  assert.equal(owned(ps, item)[0].kind, 'item');
  assert.equal(owned(ps, KJERA).length, 0);
});

test('引星棘刺 出航时刻 is active from the start and replaces a shop chess with 伊比利亚', (t) => {
  assert.equal(data.effects.aceffect_band_85, undefined);
  assert.equal(data.bands.band_iberia.skills.length, 1);
  const row = data.bands.band_iberia.skills[0];
  assert.equal(row.effectId, 'aceffect_band_84');
  assert.equal(row.type, 'ACTIVE');
  assert.equal(row.unlockType, 'band_skill_load');
  assert.deepEqual(row.unlockParam, []);
  const buff = row.buffs.find((b) => b.key === 'skill_remove_gain_bond_char');
  assert.equal(buff.bb.in_shop, 1);
  assert.equal(buff.bbStr.bond, 'iberiaShip');
  assert.equal(v31.bands.band_iberia.skills[1].effectId, 'aceffect_band_85');
  assert.deepEqual(v31.bands.band_iberia.skills[0].unlockParam.map(String), ['iberiaShip', '4']);

  const { ps } = setup(t, 'band_iberia', 1);
  ps.bonds = {};
  beginCommandPrep(ps);
  const view = commandView(ps);
  assert.equal(view.effectId, 'aceffect_band_84');
  assert.equal(view.type, 'ACTIVE');
  assert.equal(view.reason, null);
  assert.equal(view.usesLeft, 2);
  assert.equal(view.currentCost, 1);
  const shopId = Object.values(data.chess).find((c) => !c.isGolden && !c.isDiy && c.tier === 4 && !(c.bonds || []).includes('iberiaShip')).chessId;
  ps.shop.slots[0] = { kind: 'chess', id: shopId, basePrice: 3, sold: false };
  const spent = ps.funds;
  assert.equal(ps.useCommand(view.effectId, { slot: 0 }).ok, true);
  const now = ps.shop.slots[0];
  assert.equal(now.kind, 'chess');
  assert.ok((data.chess[now.id].bonds || []).includes('iberiaShip'), now.id);
  assert.ok(data.chess[now.id].tier <= data.chess[shopId].tier);
  assert.notEqual(now.id, shopId);
  assert.equal(ps.funds, spent - 1);
  assert.equal(commandView(ps).usesLeft, 1);
});

test('裁度 wires the 6-member replacement to bondeffect_siracusa_2', (t) => {
  const { ps } = setup(t, 'band_siracusa', 1);
  assert.equal(commandBondOverrides(ps).bondeffect_siracusa, 'bondeffect_siracusa_2');
  assert.equal(commandBattleInput(ps, []).bondEffectOverrides.bondeffect_siracusa, 'bondeffect_siracusa_2');
  assert.equal(v31.bands.band_siracusa.buffs.find((b) => b.key === 'auto_chess_effect_replace').bbStr.bondeffect_siracusa_2, 'bondeffect_siracusa');
});

test('复奏 starting LP is the band totalHp, 18 in 下半 and 24 in 上半', (t) => {
  assert.equal(data.bands.band_bonus.totalHp, 18);
  assert.equal(v31.bands.band_bonus.totalHp, 24);
  const { h } = setup(t, 'band_bonus', 1);
  assert.equal(h.m.gd.startLp('band_bonus'), 18);
  assert.equal(h.m.gd.startLp('band_amiya'), data.bands.band_amiya.totalHp);
});

test('aceffect_band_14 still grants the same 盟约·辅助干员 after the chess id moved', (t) => {
  assert.equal(data.chess[PITH].charId, 'char_616_pithst');
  assert.equal(data.chess[PITH].name, '盟约·辅助干员');
  assert.notEqual(data.chess.chess_char_3_23_a.charId, 'char_616_pithst');
  assert.equal(v31.chess.chess_char_3_23_a.charId, 'char_616_pithst');
  assert.equal(v31.chess[PITH].charId, 'char_4162_cathy');
  const gain = data.bands.band_pith.skills[0].buffs.find((b) => b.key === 'preparation_start_gain_chess_from_round');
  assert.equal(gain.bbStr.chess, PITH);
  assert.equal(gain.bbStr.type, 'char');
  assert.equal(gain.bb.round, 1);
  const { h, ps } = setup(t, 'band_pith', 1);
  h.m.dispatch(ps, 'onPrepStart', {});
  const got = owned(ps, PITH);
  assert.equal(got.length, 1);
  assert.equal(data.chess[got[0].id].charId, 'char_616_pithst');
});

test('下半 unlockDesc is the 上半 Chinese sentence, never the raw string-table key', () => {
  let copied = 0;
  for (const [id, band] of Object.entries(data.bands)) {
    if (band.unlockDesc == null) continue;
    assert.equal(RAW_KEY.test(band.unlockDesc), false, `${id} shows ${band.unlockDesc}`);
    const prior = v31.bands[id]?.unlockDesc;
    if (prior && !RAW_KEY.test(prior)) {
      assert.equal(band.unlockDesc, prior, id);
      copied++;
    }
  }
  assert.equal(copied, 45);
  assert.equal(data.bands.band_kjerag2.unlockDesc, '累计获得50名【谢拉格】干员解锁');
  assert.equal(data.bands.band_bonus.unlockDesc, v31.bands.band_bonus.unlockDesc);
  assert.match(v31.bands.band_bonus.unlockDesc, /奇迹/);
});

test('极速模拟 offers only the 31 strategies the mode leaves on, and the default falls back to the first', () => {
  const gd = new GameData(data, 'mode_single_funny');
  const wall = allowedBands(Object.values(data.bands), 'SINGLE', 'mode_single_funny').map((b) => b.bandId);
  assert.deepEqual(wall, gd.bandIds(), 'the draft wall is the server list');
  assert.equal(wall.length, 31, '61 strategies minus the 30 switched off');
  assert.ok(!wall.includes('band_bonus'), '复奏 is switched off in 极速模拟');
  assert.ok(allowedBands(Object.values(data.bands), 'SINGLE').some((b) => b.bandId === 'band_bonus'), 'other modes still offer it');
  // the 盟约-era default id went away with 序列Ⅰ's new strategy ids: the fallback is the first strategy the mode offers
  assert.equal(gd.bandDraft.timeoutBandId, 'band_amiya');
  assert.equal(gd.defaultBandId, 'band_amiya');
});

test('同盟模拟 without a highlight: the timeout assigns the first free strategy (阿米娅), not an unknown id', (t) => {
  const h = makeMatch({ data, mode: 'coop', humans: 2, fake: true, seed: 5 }).start();
  t.after(() => { assert.equal(h.m.errorCount, 0); h.m.dispose(); });
  for (const ps of h.m.players.values()) if (!ps.isBot) h.m.handle(ps.playerId, { t: 'g.infoReady' });
  h.sched.advance(1);
  const first = h.m.draftTurn();
  assert.equal(h.m.defaultBand(first), 'band_amiya');
  h.sched.advance(BAND_TURN_SECONDS * 1000 + 10);
  assert.equal(h.m.players.get(first).bandId, 'band_amiya');
  assert.equal(h.m.players.get(first).lp, data.bands.band_amiya.totalHp);
  checkInvariants(h.m);
});
