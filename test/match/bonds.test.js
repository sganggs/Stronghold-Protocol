// Bond counting modes, tiers, 调和, 独行, 绝技, 助力, layers (DESIGN §6.3, research 02 §2.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameData } from '../../server/match/gamedata.js';
import { computeBonds, tierFor, activatedLayers, bondList, thresholdsOf } from '../../server/match/bondsMeta.js';
import { DATA } from './harness.js';
import { loadData } from '../../server/data.js';
import { fileURLToPath } from 'node:url';
import { commandBondOverrides } from '../../server/match/bandCommands.js';

const gd = new GameData(DATA, 'mode_multi_normal');

test('a mapped bond with no members is a zero row; a mode-off bond stays one grey row without effectId', () => {
  const raw = loadData(fileURLToPath(new URL('../../data/versions/act3autochess-v3_1', import.meta.url)), { log: { warn() {} } });
  const regulation = new GameData(raw, 'mode_multi_normal');
  const mapping = { bondeffect_kazimierz_2: 'bondeffect_kazimierz' };
  const off = { kazimierzShip: { count: 2, layers: 1 } };
  const claimed = bondList(regulation, {}, { off, effectOverrides: mapping });
  const rows = claimed.filter((e) => e.bondId === 'kazimierzShip');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].off, true);
  assert.equal(rows[0].effectId, undefined);
  const empty = bondList(regulation, {}, { effectOverrides: mapping });
  const zero = empty.find((e) => e.bondId === 'kazimierzShip');
  assert.deepEqual(
    { count: zero.count, active: zero.active, tier: zero.tier, layers: zero.layers, effectId: zero.effectId, off: zero.off },
    { count: 0, active: false, tier: 0, layers: 0, effectId: 'bondeffect_kazimierz', off: undefined },
  );
  const plain = bondList(gd, { yanShip: { count: 3, active: true, tier: 1, layers: 0 } });
  assert.ok(plain.every((e) => !('effectId' in e)));
  assert.deepEqual(commandBondOverrides({ gd, bandId: 'band_bldsk' }), {});
  assert.deepEqual(commandBondOverrides({ gd: regulation, bandId: 'nope' }), {});
});
let uid = 1;
const piece = (id, items = []) => ({ uid: uid++, kind: 'chess', id, items: items.map((i) => ({ uid: uid++, kind: 'item', id: i })) });
const state = ({ board = [], hand = [], layers = {} } = {}) => {
  const b = new Map();
  board.forEach((p, i) => b.set(`${9 + (i % 4)},${2 + Math.floor(i / 4)}`, p));
  const h = new Array(10).fill(null);
  hand.forEach((p, i) => { h[9 - i] = p; });
  return { board: b, hand: h, layers };
};
const members = (bond, n, extra = () => true) => Object.values(DATA.chess).filter((c) => c.visible && !c.isGolden && c.bonds.includes(bond) && extra(c)).slice(0, n).map((c) => c.chessId);

test('BOARD: distinct base chess on the board; normal + elite of one operator count once; the hand does not count', () => {
  const [a, b, c] = members('yanShip', 3, (x) => x.bonds.length === 1 || true);
  let s = computeBonds(gd, state({ board: [piece(a), piece(b)], hand: [piece(c)] }));
  assert.equal(s.yanShip.count, 2);
  assert.equal(s.yanShip.active, false);
  s = computeBonds(gd, state({ board: [piece(a), piece(b), piece(c)] }));
  assert.equal(s.yanShip.count, 3);
  assert.equal(s.yanShip.tier, 1);
  assert.equal(s.yanShip.active, true);
  s = computeBonds(gd, state({ board: [piece(a), piece(DATA.chess[a].goldenId), piece(b)] }));
  assert.equal(s.yanShip.count, 2, 'normal + elite of one operator = 1');
  const six = members('yanShip', 6);
  s = computeBonds(gd, state({ board: six.map((x) => piece(x)) }));
  assert.equal(s.yanShip.tier, 2);
  assert.deepEqual(thresholdsOf(DATA.bonds.yanShip), [3, 6, 9]);
});

test('BOARD_AND_DECK (远见/奇迹/投资人) also counts the hand', () => {
  const [a, b] = members('visiShip', 2);
  const s = computeBonds(gd, state({ board: [piece(a)], hand: [piece(b)] }));
  assert.equal(s.visiShip.count, 2);
  assert.equal(s.visiShip.active, true);
  const v = bondList(gd, s, { full: true }).find((x) => x.bondId === 'visiShip');
  assert.equal(v.countsHand, true);
});

test('绝技 (BOARD_ALL_CHESS): every elite on the board, duplicates included', () => {
  const g = Object.values(DATA.chess).filter((c) => c.visible && c.isGolden !== true).slice(0, 5).map((c) => c.goldenId);
  let s = computeBonds(gd, state({ board: [piece(g[0]), piece(g[0])] }));
  assert.equal(s.suntShip.count, 2);
  assert.equal(s.suntShip.active, true);
  s = computeBonds(gd, state({ board: g.map((x) => piece(x)) }));
  assert.equal(s.suntShip.tier, 2);
  s = computeBonds(gd, state({ hand: [piece(g[0]), piece(g[1])] }));
  assert.equal(s.suntShip.count, 0, 'hand elites do not count');
});

test('调和: +1 to core bonds with ≥ 1 real member on the board while active', () => {
  const mani = members('maniShip', 1)[0];
  assert.ok(mani, 'a visible 调和 chess exists');
  const yan = members('yanShip', 2, (c) => !c.bonds.includes('maniShip'));
  let s = computeBonds(gd, state({ board: [piece(mani), ...yan.map((x) => piece(x))] }));
  assert.equal(s.maniShip.active, true);
  assert.equal(s.yanShip.count, 3, '2 real + 1');
  assert.equal(s.yanShip.active, true);
  const noMember = s.sargonShip ? s.sargonShip.count : 0;
  assert.equal(noMember, members('sargonShip', 99).includes(mani) ? 1 : 0, 'no +1 without a real member');
  s = computeBonds(gd, state({ board: yan.map((x) => piece(x)) }));
  assert.equal(s.yanShip.count, 2);
});

test('actual normal/elite 缪尔赛思 activates every available core bond at two real members; duplicates add only one', () => {
  for (const id of gd.bondIds.filter(id => gd.bond(id).isCore && !gd.modeInactiveBonds.has(id))) {
    const two = members(id, 2, c => !c.bonds.includes('maniShip'));
    assert.equal(two.length, 2, id);
    for (const mu of ['chess_char_6_11_a', 'chess_char_6_11_b']) {
      const s = computeBonds(gd, state({ board: [piece(mu), ...two.map(id => piece(id))] }));
      assert.equal(s[id].count, 3, `${id}: two operators plus ${mu}`); assert.ok(s[id].active);
    }
    const dup = computeBonds(gd, state({ board: [piece('chess_char_6_11_a'), piece('chess_char_6_11_b'), ...two.map(id => piece(id))] }));
    assert.equal(dup[id].count, 3, `${id}: duplicate harmony is not +2`);
    const hand = computeBonds(gd, state({ board: two.map(id => piece(id)), hand: [piece('chess_char_6_11_a')] }));
    assert.equal(hand[id].count, 2, `${id}: harmony needs deployment`);
  }
});

test('独行 (downward): active only while exactly 1 distinct 独行 operator is on the board', () => {
  const solo = members('soloShip', 2);
  assert.equal(tierFor(DATA.bonds.soloShip, 1), 1);
  assert.equal(tierFor(DATA.bonds.soloShip, 2), 0);
  assert.equal(tierFor(DATA.bonds.soloShip, 0), 0);
  let s = computeBonds(gd, state({ board: [piece(solo[0])] }));
  assert.equal(s.soloShip.active, true);
  s = computeBonds(gd, state({ board: [piece(solo[0]), piece(DATA.chess[solo[0]].goldenId)] }));
  assert.equal(s.soloShip.active, true, 'two copies of the same operator do not break it');
  s = computeBonds(gd, state({ board: [piece(solo[0]), piece(solo[1])] }));
  assert.equal(s.soloShip.active, false);
});

test('助力: both tiers count distinct operators, including in the third-season lower half', () => {
  const raw = loadData(fileURLToPath(new URL('../../data/versions/act3autochess-v3_1_1', import.meta.url)), { log: { warn() {} } });
  const regulation = new GameData(raw, 'mode_multi_abyss');
  const [a, b, c] = members('deputShip', 3);
  for (const [data, ids] of [
    [gd, [a, DATA.chess[a].goldenId, b, c]],
    [regulation, ['chess_char_5_15_a', 'chess_char_5_15_b', 'chess_char_6_20_a', 'chess_char_1_11_a']],
  ]) {
    const board = ids.map(id => piece(id));
    const expected = [[1, 0], [2, 1], [3, 2]];
    for (const [index, [count, tier]] of expected.entries()) {
      const s = computeBonds(data, state({ board: board.slice(0, index + 2), hand: index < 2 ? [board[3]] : [] }));
      assert.deepEqual(s.deputShip, { count, active: tier > 0, tier, layers: 0 });
    }
  }
});

test('layers persist on every bond; Σ activated layers only counts active bonds; FUNNY inactive bonds omitted', () => {
  const [a, b, c] = members('yanShip', 3);
  const s = computeBonds(gd, state({ board: [piece(a), piece(b), piece(c)], layers: { yanShip: 40, egirShip: 100 } }));
  assert.equal(s.yanShip.layers, 40);
  assert.equal(s.egirShip.layers, 100);
  assert.equal(activatedLayers(s), 40);
  const list = bondList(gd, s);
  assert.equal(list[0].bondId, 'yanShip', 'active first');
  assert.ok(list.some((x) => x.bondId === 'egirShip' && !x.active), 'inactive bonds with layers are listed');
  const funny = new GameData(DATA, 'mode_multi_funny');
  const f = computeBonds(funny, state({ board: [piece(a)] }));
  for (const off of DATA.config.modes.mode_multi_funny.inactiveBondIds) assert.ok(!(off in f), `${off} omitted in FUNNY`);
});

// PR #999 (§37.346): bondsMeta caches the base id / elite flag / bonds of an item-less piece per GameData object and the
// thresholds per bond record. The caches must never change a count.
const ISO = 'chess_item_6_09_e_a'; // 变形同构体
const HAMMER = 'chess_item_1_01_e_a'; // with 变形同构体: the wearer counts as a 【维多利亚】 member
const outsider = (bond) => Object.values(DATA.chess).find((c) => c.visible && !c.isGolden && c.tier <= 2 && !c.bonds.includes(bond) && !c.bonds.includes('maniShip')).chessId;

test('cache: an item-less piece, then the same id with a morph pair, then without it again, on one GameData', () => {
  const g = new GameData(DATA, 'mode_multi_normal');
  const id = outsider('victoriaShip');
  const own = DATA.chess[id].bonds[0];
  const p = piece(id);
  const st = () => state({ board: [p] });
  let s = computeBonds(g, st());
  assert.equal(s.victoriaShip.count, 0);
  assert.equal(s[own].count, 1);
  p.items = [ISO, HAMMER].map((i) => ({ uid: uid++, kind: 'item', id: i }));
  s = computeBonds(g, st());
  assert.equal(s.victoriaShip.count, 1, 'the granted bond counts although the item-less entry is cached');
  assert.equal(s[own].count, 1);
  assert.ok(computeBonds(g, state({ board: [piece(id)] })).victoriaShip.count === 0, 'another copy without items does not count it');
  p.items = [];
  s = computeBonds(g, st());
  assert.equal(s.victoriaShip.count, 0, 'losing the pair loses the bond');
  assert.equal(s[own].count, 1);
  assert.deepEqual(g.chess(id).bonds, DATA.chess[id].bonds, 'the record keeps its own bonds');
});

test('cache: the same id under the match GameData and a 自选 view each gets its own bonds', async () => {
  const { diyGameData } = await import('../../server/match/player/diy.js');
  const g = new GameData(DATA, 'mode_multi_normal');
  const id = outsider('victoriaShip');
  const own = DATA.chess[id].bonds[0];
  const records = new Map([[id, Object.freeze({ ...g.chess(id), bonds: ['victoriaShip'] })]]);
  const view = diyGameData(g, records);
  const st = () => state({ board: [piece(id)] });
  for (let round = 0; round < 2; round++) { // the second pass reads the cached entries
    let s = computeBonds(g, st());
    assert.deepEqual([s[own].count, s.victoriaShip.count], [1, 0], `match data, pass ${round}`);
    s = computeBonds(view, st());
    assert.deepEqual([s[own].count, s.victoriaShip.count], [0, 1], `自选 view, pass ${round}`);
  }
  // the record check: the same view object resolving the id to another record is recomputed, not served the old entry
  records.set(id, Object.freeze({ ...g.chess(id), bonds: ['yanShip'] }));
  const s = computeBonds(view, st());
  assert.deepEqual([s[own].count, s.victoriaShip.count, s.yanShip.count], [0, 0, 1]);
});

test('cache: thresholdsOf returns equal, frozen lists on repeated calls; bondList views carry them unchanged', () => {
  const yan = DATA.bonds.yanShip;
  const a = thresholdsOf(yan);
  const b = thresholdsOf(yan);
  assert.deepEqual(a, [3, 6, 9]);
  assert.deepEqual(b, a);
  assert.ok(Object.isFrozen(a) && Object.isFrozen(b));
  assert.throws(() => a.push(12), TypeError);
  assert.throws(() => a.sort((x, y) => y - x), TypeError);
  assert.deepEqual(thresholdsOf(yan), [3, 6, 9], 'a failed edit changes nothing');
  for (const [bond, want] of [[{ thresholds: [6, Number.NaN, 3] }, [3, 6]], [{ activeCount: 4 }, [4]], [{}, [2]]]) {
    assert.deepEqual(thresholdsOf(bond), want);
    assert.ok(Object.isFrozen(thresholdsOf(bond)));
  }
  const [x, y, z] = members('yanShip', 3);
  const s = computeBonds(gd, state({ board: [piece(x), piece(y), piece(z)] }));
  const e = bondList(gd, s, { full: true }).find((v) => v.bondId === 'yanShip');
  assert.equal(JSON.stringify(e.thresholds), '[3,6,9]');
  assert.equal(JSON.parse(JSON.stringify(e)).thresholds.length, 3);
  assert.deepEqual(structuredClone(e).thresholds, [3, 6, 9]);
});
