// An operator the 整备区 sends in during the battle (规程: 卡西米尔 6, 阿戈尔 6 of 歌蕾蒂娅's 变约, 耀骑士临光, 历阵锐枪芬) is an ordinary operator:
// the piece the player has, with every bond, strategy, card, 特质 and equipment of the battle (DESIGN §37.555).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData } from '../../server/data.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { itemGrants } from '../../server/sim/content/items/battle.js';
import { createRegistry } from '../../server/match/effectsMeta.js';
import { GameData } from '../../server/match/gamedata.js';
import { validateClientResult } from '../../server/match/fields.js';
import { makeBattle, chessRec } from '../helpers/battleHarness.js';
import { makeMatch, give } from '../match/harness.js';

const QUIET = { warn() {}, error() {}, info() {}, log() {} };
const D = getVersionData('act3autochess@V3_1_1', { log: QUIET });
const EGIR2 = { bondeffect_egir: 'bondeffect_egir_2' };
const on = (count, layers = 0) => ({ count, active: true, tier: count >= 6 ? 2 : 1, layers });
/** Plain pieces without skill, 特质 or talents: whatever an operator holds comes from the battle. */
const plain = (id, bonds, o = {}) => chessRec({ id, bonds, skill: null, profession: 'WARRIOR', stats: { atk: 500, def: 100, maxHp: 2000, bat: 100, res: 0 }, ...o });
const data = (recs) => {
  const out = { ...D, chess: { ...D.chess, ...Object.fromEntries(recs.map((r) => [r.chessId, r])) } };
  setGameData(out);
  return out;
};
after(() => setGameData(null));
const entry = (uid, idx, rec, o = {}) => ({ uid, kind: 'chess', chessId: rec.chessId, idx, dir: 'RIGHT', items: [], bonds: rec.bonds, ...o });
const hand = (bench, chess) => bench.map((e) => ({ slot: e.idx, id: e.chessId, uid: e.uid, bonds: e.bonds, position: chess[e.chessId].position }));
/** A solo field: `units` on the board, `bench` in the 整备区; no layer gains, so two fields keep the same layers. */
function field(d, { units, bench = [], bonds, ...player }, opts = {}) {
  return makeBattle({ seed: 3, data: d, timeLimit: 90, autoFinish: false, flags: { layerGainsEnabled: false }, ...opts, players: [{
    playerId: 'p1', seat: 0, side: 'L', colOffset: 0, bonds, bench, contentInfo: { handPieces: hand(bench, d.chess) },
    units: units.map((u) => ({ kind: 'chess', ...u })), ...player }] });
}
const byUid = (h, uid) => h.b.allyUnits.find((u) => u.uid === uid);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(b)), `${msg}: ${a} is not ${b}`);

test('a bench arrival holds what the same piece holds on the opening board', () => {
  const KZ = plain('arr_kz', ['kazimierzShip']), EG = plain('arr_eg', ['egirShip']);
  const d = data([KZ, EG]);
  const bonds = { ...Object.fromEntries(Object.keys(D.bonds).map((id) => [id, on(9, 40)])), kazimierzShip: on(9) };
  const equips = ['chess_item_1_01_e_a', 'chess_item_3_01_e_a'];
  for (const id of equips) assert.equal(D.items[id]?.itemType, 'EQUIP', id);
  const card = { id: 'allybuff_select_19', key: 'choice:allybuff_select_19', source: null, params: { prepOk: true } };
  const pieces = {
    瑕光: ['kazimierzShip', 'chess_char_3_12_a'], 远牙: ['kazimierzShip', 'chess_char_4_12_a'], 薇薇安娜: ['kazimierzShip', 'chess_char_5_11_a'],
    锏: ['kazimierzShip', 'chess_char_6_14_b'], 深巡: ['egirShip', 'chess_char_3_10_a'], 归溟幽灵鲨: ['egirShip', 'chess_char_4_10_a'],
    浊心斯卡蒂: ['egirShip', 'chess_char_6_03_a'],
  };
  // a bond counts as on with members on the board: one 莱塔尼亚 and one 谢拉格, neither 卡西米尔 nor 阿戈尔
  const member = (b) => Object.keys(D.chess).find((id) => D.chess[id].bonds?.includes(b) && !D.chess[id].bonds.some((x) => x === 'kazimierzShip' || x === 'egirShip'));
  for (const [name, [bond, id]] of Object.entries(pieces)) {
    assert.equal(D.chess[id].name, name);
    const own = entry(77, 5, D.chess[id], { items: equips, skillIndex: 1, potential: 6 });
    // three deployments put 卡西米尔's ATK at its cap
    const others = [{ uid: 2, chessId: member('lethaniaShip'), row: 12, col: 9 }, { uid: 3, chessId: bond === 'egirShip' ? 'arr_kz' : 'arr_eg', row: 9, col: 9 },
      { uid: 4, chessId: member('kjeragShip'), row: 12, col: 7 }];
    const common = { bonds, bandId: 'band_sarkazb', playerEffects: [card], bondEffectOverrides: EGIR2 };
    const ref = field(d, { ...common, units: [{ ...own, row: 10, col: 4 }, ...others] });
    const h = field(d, { ...common, bench: [own], units: [{ uid: 1, chessId: bond === 'egirShip' ? 'arr_eg' : 'arr_kz', row: 10, col: 4 }, ...others] });
    ref.step();
    h.step();
    h.b.kill(byUid(h, 1));
    const a = byUid(ref, 77), b = byUid(h, 77);
    assert.ok(b?.deployed, `${name} came in`);
    assert.deepEqual([b.tileR, b.tileC, b.def.loadout?.skillIndex, b.def.loadout?.potential], [10, 4, 1, 6], `${name}: its tile, skill and potential`);
    const keys = (u) => [...new Set(u.buffs.map((x) => x.key.replace(/:\d+$/, '')))].filter((k) => k !== 'bond:lethania:aura').sort();
    assert.deepEqual(keys(b), keys(a), `${name}: the same bonds, card, equipment and talents`);
    assert.deepEqual(itemGrants(h.b, b).map((g) => g.id), equips, `${name}: its equipment works`);
    const traits = (f, u) => (f.b._garInstances || []).filter((i) => i.unit === u).map((i) => i.gid).sort();
    assert.deepEqual(traits(h, b), traits(ref, a), `${name}: its 特质`);
    for (const k of ['maxHp', 'atk', 'def', 'res', 'blockCnt', 'defIgnorePct', 'redeployMul', 'dmgDealtMul', 'physTakenMul']) near(b.s[k], a.s[k], `${name} ${k}`);
    assert.equal(b.hp, b.s.maxHp, `${name}: deployed at full HP`);
    assert.equal(h.b.errorCount + ref.b.errorCount, 0, JSON.stringify([...h.b.errors, ...ref.b.errors]));
  }
});

test('「编入队伍时，所有…」 talents reach an arrival of that kind: 年 (重装), 黑 with ARC-X (狙击), 银灰 (every operator), 归溟幽灵鲨 (深海猎人)', () => {
  const d = data([plain('arr_kz', ['kazimierzShip']), plain('arr_eg', ['egirShip'])]);
  const slot = Object.keys(D.chess).find((id) => D.chess[id].isDiy && D.chess[id].tier === 6 && D.chess[id].isGolden); // ARC-X stage 3
  const pick = (charId, uniEquipId = null) => ({ chessId: slot, diy: { charId, skillIndex: 0, uniEquipId } });
  // [the holder on the board, the arrival, the buff]
  const cases = [
    [pick('char_2014_nian'), 'chess_char_3_12_a', 'talent:nian:armor'],
    [pick('char_340_shwaz', 'uniequip_002_shwaz'), 'chess_char_4_12_a', 'talent:shwaz:crossfire'],
    [pick('char_172_svrash'), 'chess_char_3_12_a', 'svrash:leader'],
    [{ chessId: 'chess_char_4_10_a' }, 'chess_char_3_11_a', 'ghost2:abyss'],
  ];
  for (const [holder, id, key] of cases) {
    const own = entry(77, 5, D.chess[id]), egir = own.bonds.includes('egirShip');
    const h = field(d, { bonds: { [egir ? 'egirShip' : 'kazimierzShip']: on(6) }, bondEffectOverrides: EGIR2, bench: [own], units: [{ uid: 1, chessId: egir ? 'arr_eg' : 'arr_kz', row: 10, col: 4 }, { uid: 2, row: 12, col: 8, items: [], ...holder }] });
    h.step();
    assert.ok(byUid(h, 2)?.deployed, `${key}: the holder`);
    h.b.kill(byUid(h, 1));
    const u = byUid(h, 77);
    assert.ok(u.buffs.some((b) => b.key.startsWith(key)), `${key}: ${u.buffs.map((b) => b.key).join()}`);
    assert.equal(h.b.errorCount, 0, JSON.stringify(h.b.errors));
  }
});

test('统御号令: an elite takes the count of the line-up it comes into, with the one it replaces and without itself; the others keep theirs', () => {
  const kz = plain('arr_kz', ['kazimierzShip']), kzElite = { ...kz, chessId: 'arr_kz_e', baseId: 'arr_kz', isGolden: true };
  const d = data([kz, kzElite]);
  const band = Object.values(D.bands).find((b) => JSON.stringify(b).includes('act2autochess_band3_buff'));
  /** The elites each one counted, as `fell` operators are replaced by `bench` ones in turn. */
  const run = (board, bench) => {
    const h = field(d, { bandId: band.bandId, bonds: { kazimierzShip: on(6) }, bondEffectOverrides: EGIR2,
      bench: bench.map((id, i) => entry(77 - i, 9 - i, d.chess[id])), units: board.map((chessId, i) => ({ uid: 1 + i, chessId, row: 10, col: 4 + i })) });
    h.step();
    const one = h.b.allyUnits.map((u) => u.findBuff(`band:${band.bandId}`)?.mods.atkPct).find(Boolean) / board.filter((id) => d.chess[id].isGolden).length;
    const counts = () => h.b.allyUnits.filter((u) => !u.removed).map((u) => [u.uid, Math.round((u.findBuff(`band:${band.bandId}`)?.mods.atkPct ?? 0) / one)]);
    const out = [counts()];
    bench.forEach((_, i) => {
      h.b.kill(byUid(h, 1 + i));
      assert.ok(byUid(h, 77 - i)?.deployed);
      out.push(counts());
    });
    assert.equal(h.b.errorCount, 0, JSON.stringify(h.b.errors));
    return out;
  };
  assert.deepEqual(run(['arr_kz', 'arr_kz', 'arr_kz_e'], ['arr_kz_e', 'arr_kz_e']),
    [[[1, 0], [2, 0], [3, 1]], [[2, 0], [3, 1], [77, 1]], [[3, 1], [77, 1], [76, 2]]], 'two normal ones replaced by elites');
  assert.deepEqual(run(['arr_kz_e', 'arr_kz_e'], ['arr_kz', 'arr_kz_e']), [[[1, 2], [2, 2]], [[2, 2], [77, 0]], [[77, 0], [76, 1]]], 'an elite by a normal one, then by an elite');
});

test('黍 四名【岁】: counted once as the battle starts, on the board and in the 整备区, 黍 herself too', () => {
  // 岁 pieces without the talents of 年 / 夕 …, so whatever they hold is 黍's
  const sui = (n, bonds = []) => plain(`arr_sui_${n}`, bonds, { charId: ['char_2014_nian', 'char_2015_dusk', 'char_2026_yu', 'char_2023_ling'][n] });
  const shuId = Object.keys(D.chess).find((id) => D.chess[id].charId === 'char_2025_shu');
  const d = data([plain('arr_kz', ['kazimierzShip']), sui(0), sui(1), sui(2, ['kazimierzShip']), sui(3, ['kazimierzShip'])]);
  const shuKz = { ...D.chess[shuId], chessId: 'arr_shu', bonds: [...D.chess[shuId].bonds, 'kazimierzShip'] };
  const run = (board, late, fell = 'arr_kz') => {
    const chess = { ...d.chess, arr_shu: shuKz };
    const dd = { ...d, chess };
    setGameData(dd);
    const h = field(dd, { bonds: { kazimierzShip: on(6) }, bondEffectOverrides: EGIR2, bench: [entry(77, 5, chess[late])],
      units: [{ uid: 1, chessId: fell, row: 10, col: 4 }, ...board.map((chessId, i) => ({ uid: 2 + i, chessId, row: 12, col: 4 + i }))] });
    h.step();
    const holds = () => h.b.allyUnits.filter((u) => u.deployed && u.findBuff('talent:shu:sui') && u.findBuff('talent:shu:suiSp')).map((u) => u.uid).sort((x, y) => x - y);
    const before = holds();
    h.b.kill(byUid(h, 1));
    assert.ok(byUid(h, 77)?.deployed, late);
    assert.equal(h.b.errorCount, 0, JSON.stringify(h.b.errors));
    return [before, holds()];
  };
  assert.deepEqual(run(['arr_shu', 'arr_sui_0', 'arr_sui_1', 'arr_sui_2'], 'chess_char_3_12_a'), [[1, 2, 3, 4, 5], [2, 3, 4, 5, 77]], 'any arrival takes it');
  assert.deepEqual(run(['arr_shu', 'arr_sui_0', 'arr_sui_1'], 'arr_sui_3'), [[1, 2, 3, 4], [2, 3, 4, 77]], 'the fourth 岁 in the 整备区');
  assert.deepEqual(run(['arr_sui_0', 'arr_sui_1', 'arr_sui_2'], 'arr_shu'), [[1, 2, 3, 4], [2, 3, 4, 77]], '黍 in the 整备区');
  assert.deepEqual(run(['arr_shu', 'arr_sui_0', 'arr_sui_1'], 'chess_char_3_12_a'), [[], []], 'three are not enough');
  assert.deepEqual(run(['arr_shu', 'arr_sui_0', 'arr_sui_1'], 'chess_char_3_12_a', 'arr_sui_3'), [[1, 2, 3, 4], [2, 3, 4, 77]], 'one of the four falls and is replaced');
});

test('黍 四名【岁】: each player counts the own squad, the operators of both on the field take it', () => {
  const sui = (n) => plain(`arr_sui_${n}`, [], { charId: ['char_2014_nian', 'char_2015_dusk', 'char_2026_yu'][n] });
  const shuId = Object.keys(D.chess).find((id) => D.chess[id].charId === 'char_2025_shu');
  const d = data([plain('arr_kz', []), sui(0), sui(1), sui(2)]);
  const holds = (a, b) => {
    const side = (playerId, seat, ids) => ({ playerId, seat, side: 'L', colOffset: 0, bonds: {}, units: ids.map((chessId, i) => ({ uid: 10 * (seat + 1) + i, kind: 'chess', chessId, row: 9 + 2 * seat, col: 4 + i })) });
    const h = makeBattle({ seed: 3, data: d, timeLimit: 90, autoFinish: false, players: [side('p1', 0, a), side('p2', 1, b)] });
    h.step();
    assert.equal(h.b.errorCount, 0, JSON.stringify(h.b.errors));
    return h.b.allyUnits.filter((u) => u.findBuff('talent:shu:sui')).length;
  };
  assert.equal(holds([shuId, 'arr_sui_0', 'arr_sui_1', 'arr_sui_2'], ['arr_kz']), 5);
  assert.equal(holds([shuId, 'arr_sui_0'], ['arr_sui_1', 'arr_sui_2']), 0);
});

test('the battle input carries the 整备区 while 黍 is on the board or in it', () => {
  const shuId = Object.keys(D.chess).find((id) => D.chess[id].charId === 'char_2025_shu' && id.endsWith('_a'));
  const h = makeMatch({ mode: 'solo', difficulty: 'HARD', modeId: 'mode_single_12', seed: 70, registry: createRegistry({ log: QUIET }), fake: true, data: D }).start();
  h.toPrep(1, { band: 'band_sarkazb' });
  const ps = h.ps('p_0');
  for (const [where, other] of [['board', 'hand'], ['hand', 'board']]) {
    for (const p of [...ps.board.values(), ...ps.hand.filter(Boolean)]) if (p.kind === 'chess') ps.returnCopies(p);
    ps.board.clear();
    ps.hand.fill(null);
    give(h.m, ps, 'chess_char_1_06_a', other, other === 'board' ? [10, 4] : undefined);
    assert.equal(ps.battleInput().bench, undefined);
    give(h.m, ps, shuId, where, where === 'board' ? [10, 4] : undefined);
    assert.deepEqual(ps.battleInput().bench.map((u) => u.chessId), [where === 'hand' ? shuId : 'chess_char_1_06_a']);
  }
});

test('阿戈尔_2: the arrival is a member and is replaced in turn, three times in all, each on its first knock-out', () => {
  const recs = ['a', 'b', 'c', 'd', 'e', 'f'].map((x) => plain(`arr_eg_${x}`, ['egirShip']));
  const d = data(recs);
  const bench = recs.slice(2).map((r, i) => entry(20 + i, i, r)); // c d e f, f the rightmost
  const h = field(d, { bonds: { egirShip: on(6) }, bondEffectOverrides: EGIR2, bench,
    units: [{ uid: 1, chessId: 'arr_eg_a', row: 10, col: 4 }, { uid: 2, chessId: 'arr_eg_b', row: 12, col: 4 }] });
  h.step();
  for (const [from, to] of [[1, 23], [23, 22], [22, 21]]) {
    const u = byUid(h, from);
    near(u.s.maxHp, 2700, 'the bond HP');
    h.b.kill(u);
    assert.equal(u.removed, true);
    assert.deepEqual([byUid(h, to).tileR, byUid(h, to).tileC, byUid(h, to).deployed], [10, 4, true]);
  }
  h.b.kill(byUid(h, 21));
  h.b.kill(byUid(h, 2));
  assert.equal(byUid(h, 20), undefined, 'three switches a battle (switch_cnt_max)');
  assert.ok(!byUid(h, 21).removed && !byUid(h, 2).removed, 'they wait to redeploy');
  assert.equal(h.b.errorCount, 0, JSON.stringify(h.b.errors));
});

test('阿戈尔 (first direction): an operator fielded during the battle takes one of the three revives on its first knock-out', () => {
  const recs = ['a', 'b', 'c', 'd'].map((x) => plain(`arr_eg_${x}`, ['egirShip']));
  const h = field(data(recs), { bonds: { egirShip: on(6) }, units: recs.slice(0, 3).map((r, i) => ({ uid: i + 1, chessId: r.chessId, row: 9 + i, col: 4 })) });
  h.step();
  const late = h.b.spawnOperator('p1', 'arr_eg_d', 12, 8);
  const down = (u) => { h.b.kill(u); return !u.alive; };
  assert.equal(down(late), false, 'revived at once');
  assert.equal(down(late), true, 'its first knock-out only');
  assert.deepEqual([1, 2, 3].map((uid) => down(byUid(h, uid))), [false, false, true], 'two slots are left');
  assert.equal(h.b.errorCount, 0, JSON.stringify(h.b.errors));
});

test('阿戈尔_2: a member knocked out before is not replaced later (egir_first_finish_flag)', () => {
  const recs = [plain('arr_eg_a', ['egirShip']), plain('arr_eg_b', ['egirShip'])];
  const h = field(data(recs), { bonds: { egirShip: on(6) }, bondEffectOverrides: EGIR2, bench: [entry(20, 0, recs[1])],
    units: [{ uid: 1, chessId: 'arr_eg_a', row: 10, col: 4 }] });
  h.step();
  const u = byUid(h, 1);
  const grid = h.b.grid, canStand = grid.canStand;
  grid.canStand = () => false; // nobody can be deployed there now
  h.b.kill(u);
  grid.canStand = canStand;
  assert.equal(u.removed, false);
  h.b.redeploy(u, { free: true });
  h.b.kill(u);
  assert.equal(u.removed, false, 'not its first knock-out any more');
  assert.equal(byUid(h, 20), undefined);
});

test('the rightmost piece that can be deployed on the tile takes it: a melee piece never a ranged-only tile', () => {
  const far = plain('arr_far', ['egirShip'], { position: 'RANGED', profession: 'SNIPER' });
  const near2 = plain('arr_near', ['egirShip']), far2 = plain('arr_far2', ['egirShip'], { position: 'RANGED', profession: 'SNIPER' });
  const h = field(data([far, near2, far2]), { bonds: { egirShip: on(6) }, bondEffectOverrides: EGIR2,
    bench: [entry(20, 1, far2), entry(21, 2, near2)], units: [{ uid: 1, chessId: 'arr_far', row: 10, col: 4 }] });
  h.b.grid.setObstacle(10, 4, true, 'block'); // a 射击台: ranged operators only
  h.step();
  h.b.kill(byUid(h, 1));
  assert.equal(byUid(h, 21), undefined, 'the melee piece cannot stand there');
  assert.ok(byUid(h, 20)?.deployed);
});

test('the arrival faces as the operator it replaces, on the mirrored half of a boss field too', () => {
  const recs = [plain('arr_kz', ['kazimierzShip']), plain('arr_kz2', ['kazimierzShip'])];
  const d = data(recs);
  const kill = (h) => { h.step(); const u = byUid(h, 1), dir = u.dir; h.b.kill(u); return [dir, byUid(h, 20).dir]; };
  const player = { bonds: { kazimierzShip: on(6) }, bench: [entry(20, 0, recs[1])] };
  assert.deepEqual(kill(field(d, { ...player, units: [{ uid: 1, chessId: 'arr_kz', row: 10, col: 4, dir: 'UP' }] })), ['UP', 'UP']);
  assert.deepEqual(kill(field(d, { ...player, side: 'R', units: [{ uid: 1, chessId: 'arr_kz', row: 10, col: 4 }] }, { kind: 'boss' })), ['LEFT', 'LEFT']);
});

test('the match sends the bench while 卡西米尔 6 or 阿戈尔_2 6 is on, with the 变形同构体 bonds counted', () => {
  const h = makeMatch({ mode: 'solo', difficulty: 'HARD', modeId: 'mode_single_12', seed: 70, registry: createRegistry({ log: QUIET }), fake: true, data: D }).start();
  h.toPrep(1, { band: 'band_sarkazb' });
  const ps = h.ps('p_0');
  for (const p of [...ps.board.values(), ...ps.hand.filter(Boolean)]) if (p.kind === 'chess') ps.returnCopies(p);
  ps.board.clear();
  ps.hand.fill(null);
  give(h.m, ps, 'chess_char_1_04_a', 'board', [10, 4]); // 野鬃
  give(h.m, ps, 'chess_char_2_06_a', 'hand');
  for (const id of ['kazimierzShip', 'egirShip']) assert.ok(id in ps.bonds, `${id} is not banned in this match`);
  const count = (bonds) => { ps.bondCountBonus = bonds; ps.recompute(); return ps.battleInput().bench; };
  assert.equal(count({ kazimierzShip: 4 }), undefined, 'five members');
  const bench = count({ kazimierzShip: 5 });
  assert.equal(bench.length, 1);
  assert.equal(bench[0].chessId, 'chess_char_2_06_a');
  assert.deepEqual(bench[0].bonds, D.chess.chess_char_2_06_a.bonds);
  assert.equal(count({ egirShip: 6 }), undefined, 'bondeffect_egir revives; it calls nobody');
  const band = Object.values(D.bands).find((b) => b.buffs.some((x) => x.key === 'auto_chess_effect_replace' && x.bbStr?.bondeffect_egir === 'bondeffect_egir_2'));
  ps.bandId = band.bandId;
  assert.equal(count({ egirShip: 6 }).length, 1, `${band.name}: bondeffect_egir_2`);
});

test('第一期 海沟实验体 with 阿戈尔重刃: the devoured HP is a 最终加算 like the devoured ATK (egir_bond_hp FINAL_ADDITION)', () => {
  const V1 = getVersionData('act1autochess', { log: QUIET });
  const food = plain('arr_food', ['preciShip'], { stats: { atk: 300, def: 0, maxHp: 90000, bat: 100, res: 0 } }), eater = plain('arr_eg', ['egirShip']);
  const d = { ...V1, chess: { ...V1.chess, arr_food: food, arr_eg: eater } };
  setGameData(d);
  // the holder faces an empty tile; the food stands beside it
  const h = field(d, { bonds: { egirShip: { count: 3, active: true, tier: 1, layers: 0 } },
    units: [{ uid: 1, chessId: 'arr_eg', row: 10, col: 4, items: ['chess_item_6_03_e_a', 'chess_item_1_02_e_a'] }, { uid: 2, chessId: 'arr_food', row: 11, col: 4 }] });
  h.step();
  const u = byUid(h, 1), devoured = u.findBuff('bond:egir:devour');
  assert.deepEqual([devoured.mods.atkFinal, devoured.mods.hpFinal], [300, 90000]);
  const { hpFlat = 0, hpPct = 0 } = Object.fromEntries(['hpFlat', 'hpPct'].map((k) => [k, u.buffs.reduce((n, b) => n + (b.mods?.[k] ?? 0), 0)]));
  assert.ok(hpPct >= V1.bonds.egirShip.bb.base_max_hp);
  near(u.s.maxHp, (2000 + hpFlat) * (1 + hpPct) + 90000, 'the bond HP% does not scale it');
  assert.equal(h.b.errorCount, 0, JSON.stringify(h.b.errors));
});

test('the server accepts what an arrival adds to the battle result: the layers of its 特质, its statistics', () => {
  const gd = new GameData(D, 'mode_multi_hard');
  const NEARL = 'chess_char_6_05_a'; // 耀骑士临光: +6 layers a knock-out, at most 12 a battle
  const host = Object.keys(D.chess).find((id) => !D.chess[id].isDiy && (D.chess[id].garrisonIds || []).every((g) => D.garrisons[g].eventType !== 'IN_BATTLE'));
  const units = [{ uid: 1, kind: 'chess', chessId: host, row: 10, col: 4, items: [] }];
  const spec = (bench) => ({ kind: 'normal', round: 3, timeLimit: 60, spawns: [], flags: { layerGainsEnabled: true },
    players: [{ playerId: 'p1', units, bonds: { kazimierzShip: on(6) }, ...(bench ? { bench } : {}) }] });
  const result = (n) => ({ reason: 'cleared', time: 10, perPlayer: { p1: { killed: 0, total: 0, leaked: [], perfect: true, layerGains: { kazimierzShip: n }, coins: 0,
    unitsEnd: [{ uid: 1, hpPct: 0, sp: 0, alive: false }, { uid: 20, hpPct: 1, sp: 0, alive: true }],
    unitStats: [{ uid: 1, defId: host, kind: 'op', dmg: 5 }, { uid: 20, defId: NEARL, kind: 'op', dmg: 700, kills: 2 }] } } });
  const flat = 60 + 4 * 3, bench = [entry(20, 0, D.chess[NEARL])];
  assert.equal(validateClientResult(spec(null), result(flat + 1), { gd }).reason, 'layer bound');
  assert.equal(validateClientResult(spec(bench), result(flat + 13), { gd }).reason, 'layer bound');
  const v = validateClientResult(spec(bench), result(flat + 12), { gd });
  assert.equal(v.ok, true, v.reason);
  const me = v.result.perPlayer.p1;
  assert.deepEqual(me.unitStats.map((u) => [u.uid, u.name, u.dmg]), [[1, D.chess[host].name, 5], [20, '耀骑士临光', 700]]);
  assert.deepEqual(me.unitsEnd.map((u) => u.uid), [1], '联防 carries the board only');
});
