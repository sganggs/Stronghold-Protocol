// test/sim/cultivate-writeback.test.js — Card-level cultivation writeback.
// Run: node --test test/sim/cultivate-writeback.test.js

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { getVersionData, resetData } from '../../server/data.js';
import { Battle } from '../../server/sim/Battle.js';
import { installContent } from '../../server/sim/content/index.js';
import { DataSource } from '../../server/sim/simdata.js';
import { setGameData } from '../../server/sim/content/support/index.js';
import { unitInfo } from '../../server/sim/snapshot.js';
import { cultivatedStats } from '../../shared/potential.js';
import { unitStatsEntry } from '../../shared/protocol.js';

after(() => { setGameData(null); resetData(); });

function cardBattle(units, opts = {}) {
  const version = opts.version ?? 'act3autochess@V3_1_1';
  const raw = getVersionData(version);
  setGameData(raw);
  const b = new Battle({
    kind: opts.kind ?? 'normal',
    modeId: opts.modeId ?? 'mode_multi_abyss',
    round: opts.round ?? 4,
    data: opts.data ?? new DataSource(raw),
    stageId: opts.stageId ?? version.split('@')[0] + '_m04',
    timeLimit: 30,
    autoFinish: false,
    players: [{
      playerId: 'p1', seat: 0, side: 'L', colOffset: 0,
      units,
      commandReserves: opts.commandReserves ?? [],
      bonds: opts.bonds ?? {},
    }],
    spawns: [],
    routes: [{ start: [9, 9], end: [9, 0], checkpoints: [] }],
  });
  installContent(b);
  if (opts.start !== false) b.start();
  return b;
}

const op = (b, id) => b.allyUnits.find((u) => u.defId === id && u.kind === 'op');

test('V3.1.1 writes rounded cultivated maxHp/atk/def back into integer base stats before deploy', () => {
  // Gravel elite without upgraded module: base stats 1512 HP / 430 ATK / 323 DEF / 0 RES.
  // Tier 2 (aceffect_char_3): ATK x1.1, DEF x1.05, maxHp x1.05 -> 473 / 339 / 1588.
  const b = cardBattle([
    { uid: 1, chessId: 'chess_char_2_06_b', moduleId: 'none', cultivate: 2, row: 10, col: 5 },
  ], { round: 13, start: false });
  const u = op(b, 'chess_char_2_06_b');
  assert.equal(u.cultivate, 2);
  assert.deepEqual([u.base.maxHp, u.base.atk, u.base.def, u.base.res], [1588, 473, 339, 0]);
  assert.equal(u.hp, 1588, 'pre-deploy HP uses written-back integer maxHp');

  b.start();
  assert.equal(u.hp, 1588);
  assert.equal(u.s.maxHp, 1588);
  assert.equal(u.s.atk, 473);
  assert.equal(unitInfo(u).cultivate, 2);
  const entry = unitStatsEntry(u, u.s);
  assert.deepEqual([entry.base.maxHp, entry.base.atk, entry.base.def], [1588, 473, 339]);

  // Advance past Gravel S1 natural expiry (~241 updates after opening); final combat DEF stays exact float: 339 * 1.08 = 366.12.
  for (let i = 0; i < 260; i++) b.step();
  assert.ok(Math.abs(u.s.def - 366.12) < 1e-9, `expected 366.12 after S1 expiry, got ${u.s.def}`);
});

test('摆渡人 receives 拜松’s flat DEF after cultivation (#1157 item 4)', () => {
  // E1 is enough for the observed 5% DEF bonus. Bison has no cultivation bonus.
  const b = cardBattle([
    { uid: 1, chessId: 'chess_char_1_10_a', cultivate: 1, row: 10, col: 5, skillIndex: 0 },
    { uid: 2, chessId: 'chess_char_1_14_a', cultivate: 0, row: 10, col: 6, skillIndex: 0 },
  ]);
  b.step();
  const ally = op(b, 'chess_char_1_10_a');
  const bison = op(b, 'chess_char_1_14_a');
  assert.equal(ally.def.stats.def, 258);
  assert.equal(ally.base.def, 271);
  assert.equal(ally.s.def, 316, 'round(258 × 1.05) + 45');
  assert.equal(bison.base.def, 474);
  assert.equal(bison.s.def, 519, '474 + 45');
});

test('V3.1.1 matches single-precision multiplication and round-half-to-even (both even-down and odd-up)', () => {
  // Even-down / f32-below-.5:
  //   670 * f32(1.05) = 703.49994 -> 703 (not 704); 415 * f32(1.1) = 456.5 -> 456 (even, not 457);
  //   95 * f32(1.1) = 104.5 -> 104 (even, not 105); 1750 * f32(1.05) = 1837.4999 -> 1837 (not 1838).
  // Odd-up (.5 with odd integer part):
  //   1165 * f32(1.1) = 1281.5 -> 1282 (odd -> up); 525 * f32(1.1) = 577.5 -> 578 (odd -> up).
  const b = cardBattle([
    { uid: 1, chessId: 'chess_char_2_07_a', potential: 4, cultivate: 1, row: 10, col: 3 },
    { uid: 2, chessId: 'chess_char_1_07_a', cultivate: 3, row: 10, col: 4 },
    { uid: 3, chessId: 'chess_char_1_15_b', cultivate: 3, row: 10, col: 5 },
    { uid: 4, chessId: 'chess_char_1_05_a', cultivate: 2, row: 10, col: 6 },
    { uid: 5, chessId: 'chess_char_1_07_b', cultivate: 3, row: 10, col: 7 },
  ]);
  const u1 = op(b, 'chess_char_2_07_a');
  assert.equal(u1.base.atk, 703);
  assert.equal(u1.base.maxHp, 1174, 'tier 1 keeps maxHp unchanged (mul === 1)');
  assert.equal(op(b, 'chess_char_1_07_a').base.atk, 456);
  assert.equal(op(b, 'chess_char_1_07_a').base.maxHp, 1282);
  assert.equal(op(b, 'chess_char_1_15_b').base.def, 104);
  assert.equal(op(b, 'chess_char_1_05_a').base.maxHp, 1837);
  assert.equal(op(b, 'chess_char_1_07_b').base.atk, 578);
});

test('tier 0, zero base stats, RES preservation, and flat/percentage buff order', () => {
  const b = cardBattle([
    { uid: 1, chessId: 'chess_char_1_07_a', cultivate: 0, row: 10, col: 3 },
    { uid: 2, chessId: 'chess_char_1_07_a', cultivate: 2, row: 10, col: 4 },
    { uid: 3, chessId: 'chess_char_4_21_a', cultivate: 3, row: 10, col: 5 },
  ]);
  const [t0, t2] = b.allyUnits.filter((u) => u.defId === 'chess_char_1_07_a');
  const zeroDef = op(b, 'chess_char_4_21_a');
  assert.equal(t0.cultivate, 0);
  assert.deepEqual([t0.base.atk, t0.base.def, t0.base.maxHp], [415, 120, 1165]);
  assert.equal(zeroDef.base.def, 0, 'zero base DEF stays 0');
  assert.equal(zeroDef.base.res, zeroDef.def.stats.res, 'RES is not scaled by cultivation');

  // Tier 2 (1.1 / 1.05 / 1.05): 456 / 126 / 1223
  assert.deepEqual([t2.base.atk, t2.base.def, t2.base.maxHp], [456, 126, 1223]);
  // (126 + 101) * 1.5 = 340.5 (flat +101 is not scaled by 1.05; combat decimal preserved)
  b.addBuff(t2, { key: 'test:flat-pct', mods: { defFlat: 101, defPct: 0.5 }, duration: Infinity });
  assert.equal(t2.s.def, 340.5);
});

test('owned DIY picks and command reserves use written-back bases; stand-ins and prototypes do not', () => {
  const b = cardBattle(
    [
      { uid: 1, chessId: 'chess_char_3_02_a', standIn: true, cultivate: 3, row: 10, col: 3 },
      { uid: 2, chessId: 'chess_char_6_diy1_a', diy: { charId: 'char_609_acguad' }, cultivate: 3, row: 10, col: 4 },
      { uid: 3, chessId: 'chess_char_6_diy1_a', diy: { charId: 'char_003_kalts', skillIndex: 0 }, potential: 1, cultivate: 3, row: 10, col: 5 },
    ],
    {
      commandReserves: [
        { uid: 4, chessId: 'chess_char_1_07_a', cultivate: 3, row: 10, col: 6, commandReserveFor: 1 },
      ],
    },
  );
  const standIn = b.allyUnits.find((u) => u.uid === 1);
  const proto = b.allyUnits.find((u) => u.uid === 2);
  const ownedDiy = b.allyUnits.find((u) => u.uid === 3);
  const reserve = b.allyUnits.find((u) => u.uid === 4);
  assert.equal(standIn.cultivate, null);
  assert.equal(proto.cultivate, null);
  // Owned Kal'tsit pot 1: base ATK 392 -> 392 * f32(1.1) = 431.2 -> 431
  assert.equal(ownedDiy.cultivate, 3);
  assert.equal(ownedDiy.base.atk, 431);
  assert.equal(reserve.cultivate, 3);
  assert.deepEqual([reserve.base.atk, reserve.base.def, reserve.base.maxHp], [456, 132, 1282]);

  assert.equal(b.errorCount, 0);
});

test('card and battle use the same base; all seven versions preserve the shared record', () => {
  const card = { atk: 670, maxHp: 1165, def: 95, cost: 8 };
  const mul = { atk: 1.05, hp: 1.1, def: 1.1 };
  assert.deepEqual(cultivatedStats(card, mul), { atk: 703, maxHp: 1282, def: 104, cost: 8 });
  assert.deepEqual(card, { atk: 670, maxHp: 1165, def: 95, cost: 8 });
  for (const version of ['act1autochess', 'act1autochess@V1_1', 'act2autochess', 'act2autochess@V2_1',
    'act3autochess@V3_1', 'act3autochess@V3_1_1', 'act3autochess@V3_1_2']) {
    const id = 'chess_char_1_07_a';
    const b = cardBattle([{ uid: 1, chessId: id, cultivate: 3, row: 10, col: 5 }], { version, start: false });
    const u = op(b, id);
    const m = b.data.cultivateMul(3);
    assert.ok(u && m, version);
    const expected = {
      act1autochess: [606, 317, 1935], // 拉普兰德
      act2autochess: [659, 163, 1336], // 普罗旺斯
      act3autochess: [456, 132, 1282], // 灰喉
    }[version.split('@')[0]];
    const shown = cultivatedStats(u.def.stats, m);
    assert.deepEqual([shown.atk, shown.def, shown.maxHp], expected, version);
    assert.deepEqual([u.base.atk, u.base.def, u.base.maxHp], expected, version);
    assert.equal(u.hp, u.base.maxHp, version);
  }
});
