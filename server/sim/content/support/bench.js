// server/sim/content/support/bench.js — a chess of the 整备区 that takes the field during the battle.
//
// The client has one node for it, AutoChessMarkSwitchWithHand (卡西米尔 6 and 阿戈尔 6 of 规程, 耀骑士临光, 历阵锐枪芬: 「离场，并召唤
// 整备区最右侧的…上场」): the card of the bench itself is deployed. The match sends the bench of a player who may need it as
// `input.bench` — the fields of a board unit (loadout, potential, 练度, equipment, skin) and `idx`, the hand slot
// (server/match/player/round.js regulationBench).

/**
 * The bench entry of a hand piece `{ id, slot, uid? }` (contentInfo.handPieces), or null when the input carries none: by the
 * inventory uid, else by the hand slot.
 * @param {any} battle @param {string} pid @param {{ id: string, slot?: number, uid?: number|null }} piece
 */
export function benchEntryOf(battle, pid, piece) {
  const bench = battle.getPlayer(pid)?.input?.bench;
  if (!Array.isArray(bench)) return null;
  const own = bench.filter((e) => e && e.kind === 'chess' && e.chessId === piece.id);
  if (Number.isInteger(piece.uid) && piece.uid > 0) return own.find((e) => e.uid === piece.uid) ?? null;
  return own.find((e) => (Number(e.idx) || 0) === (Number(piece.slot) || 0)) ?? null;
}

/**
 * Field a bench entry in the place of `fell`, an operator of the same player: on the tile it fell on and facing as it did (_putType
 * ORIGINAL; [ASSUMED] the facing: a bench piece has none, and 消解空间, the same node, already does so — server/match/
 * bandCommands.js). It is the piece as the player has it — skill, module, potential, 练度, equipment, skin, 特质 — with the bonds,
 * strategies and cards of the battle (Battle.onArrival). The caller has checked the tile and taken `fell` off the field.
 * null when it was not deployed.
 * @param {any} battle @param {any} fell @param {any} entry
 */
export function fieldBenchEntry(battle, fell, entry) {
  const tile = [fell.tileR, fell.tileC];
  const u = battle._createAllyFromInput(battle.getPlayer(fell.ownerId), { ...entry, row: tile[0], col: tile[1], dir: fell.dir, abs: true });
  if (!u) return null;
  const pending = battle._benchCuts && battle._benchCuts[u.uid];
  if (Array.isArray(pending)) {
    u.mem.respawnCut = pending.slice();
    delete battle._benchCuts[u.uid];
  }
  battle._setupUnit(u);
  battle._arrive(u);
  if (!battle.redeploy(u, { free: true, tile })) {
    u.removed = true;
    battle.offOwner(u);
    return null;
  }
  return u;
}
