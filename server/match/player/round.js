// server/match/player/round.js — PlayerState methods: the round lifecycle the match calls — startRound (income, pending
// coins, the shop, summon stacks topped up), endPrep (temp resolved, due reward offers lapse: lapseOffers), eliminate (every copy back to the pool), recompute (legality,
// out-of-range summons, temp pieces into free hand slots, bonds; onActiveBonds when the set of active bonds changed),
// the bond views — and battleInput (the player's PlayerBattleInput: board units with their loadout, their 补位 mark or
// their 自选 pick, carried 联防 state, the reached layers).
// Installed on PlayerState.prototype by server/match/PlayerState.js (a method container: never instantiated; `this` is
// the player state).

import { boardOrder, pieceDir } from '../board.js';
import { equippedItemProgress } from '../itemProgress.js';
import { garrisonShowTags } from '../showTags.js';
import { syncCommand, commandBattleInput, commandBondOverrides, keepsFunds } from '../bandCommands.js';
import { computeBonds, bondSnapshot, activatedLayers, bondsWithGains, pieceBonds } from '../bondsMeta.js';

export class PlayerRound {
  /** @returns {boolean} true when the shop was restocked, false when it was frozen (onRoundStart's `restocked`) */
  startRound(r) {
    this.round = { refreshes: 0, buys: 0, sells: 0, spent: 0, gainedChess: 0, arts: 0 };
    this.pendingLayerGains = null; // settled (or lapsed) at the last SETTLE
    if (r > 1) this.shop.upgradePrice = Math.max(0, this.shop.upgradePrice - 1);
    // onIncome handlers may rewrite ev.income / ev.pending (e.g. 老鲤 withholds R1–R2 income until R3)
    const ev = { round: r, income: this.gd.income(r), pending: this.pendingFunds };
    this.pendingFunds = 0;
    this.m.dispatch(this, 'onIncome', ev);
    const nonNeg = (v) => (Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0);
    this.addFunds(nonNeg(ev.income) + nonNeg(ev.pending), { reason: 'income' });
    // temp is NOT wiped here: the last prep's deadline resolved what the player could act on (endPrep); what overflowed
    // after it (battle-result grants, SETTLE merges, returned equipment) is shown and usable in this prep (tempDue).
    // Likewise the queued reward offers: the last prep's deadline lapsed the ones the player could act on (endPrep);
    // what is still queued arrived after that (after Ready, at the prep end, in COMBAT / SETTLE) and is shown in this
    // prep, lapsing at its end (offerDue, DESIGN §37.339)
    this.ready = false;
    // summon stacks removed from temp at the last prep deadline come back (PRTS 卫戍协议/帮助 §手牌区); full hand ⇒ temp
    for (const p of [...this.board.values()]) if (p.kind === 'chess') this.grantTokensFor(p);
    this.rollShop({ keepFrozen: true });
    const restocked = !this.shop.frozen;
    this.shop.frozen = false;
    for (const s of this.shop.slots) if (s) s.frozen = false;
    this.recompute();
    return restocked;
  }

  /**
   * Prep deadline (Match.endPrep, after the <休整期结束时> onPrepEnd effects): the queued reward offers due at this
   * prep lapse; the temp pieces due at it were already resolved before those effects (Match.endPrep, §37.356), so the
   * resolveTemp here finds nothing new — what overflowed or was offered after Ready or during onPrepEnd stays for the
   * next prep, which `prepsEnded` now names.
   */
  endPrep() {
    this.resolveTemp();
    this.lapseOffers();
    this.prepsEnded++;
    for (const uid of [...this._tempDue.keys()]) if (!this.temp.some((p) => p && p.uid === uid)) this._tempDue.delete(uid);
    this.clearUnfrozenShop();
    if (!keepsFunds(this)) this.funds = 0;
    this.ready = true;
    this.dirty();
  }

  /**
   * Prep deadline: every queued reward offer due at this prep (offerDue ≤ prepsEnded) lapses unpicked — nothing is
   * picked for the player, and a multi-pick offer (规程 促销券 golden: 2 of 6) goes as a whole, its open picks too. The
   * official client tip 「晋级的特殊奖励无法被刷新、冻结，也不会保留至下一回合」 (autoChessData.gameTipsList, every season)
   * names the promotion reward; the strategies' special refreshes and the item / 调度中心 offers follow it [ASSUMED]
   * (the owner's decision of 2026-11-22, DESIGN §37.339 — it reverses the keep-until-picked rule of §32.14.32). Offers
   * queued after the player could no longer act in this prep (after Ready, during onPrepEnd) wait for the next prep
   * [ASSUMED: the tip does not cover them].
   * The Final Assault and Hidden Core preps end the same way [ASSUMED, as before].
   */
  lapseOffers() {
    const kept = this.offers.filter((o) => this.offerDue(o) > this.prepsEnded);
    if (kept.length === this.offers.length) return;
    this.offers = kept;
    this.dirty();
  }

  // `effects` are kept: a 信标 gift still pending is delivered to the teammate at the next round start (builtin_gift is
  // flagged afterElimination — GitHub #86); nothing else of an eliminated player is dispatched.
  eliminate(round) {
    delete this.tempLayers;
    this.alive = false;
    this.ready = false;
    this.eliminatedRound = round;
    const all = [];
    for (const p of this.board.values()) all.push(p);
    for (const p of this.hand) if (p) all.push(p);
    for (const p of this.temp) if (p) all.push(p);
    for (const p of all) {
      this.returnCopies(p);
      if (p.kind === 'item') this.releaseItemStock(p);
      for (const it of p.items || []) this.releaseItemStock(it);
    }
    this.board.clear();
    this.hand.fill(null);
    this.temp.fill(null);
    this._tempDue.clear();
    this.offers = [];
    this.bounties = [];
    this.personalChoice = null;
    this.shop.slots = [];
    this.funds = 0;
    this.pendingFunds = 0;
    this.recompute();
  }

  recompute() {
    this.deployMap(); // a change of the deploy field (a boss round's prep) marks the legality stale
    if (this._legalityStale) this._evictIllegal();
    this._liftOutOfRange();
    // a free regular hand slot pulls a temp piece in (PRTS 卫戍协议/帮助 §手牌区 "常规手牌区出现空位时自动移入")
    this._fillHandFromTemp();
    // the states the last recompute stored: the change since then is reported once (_reportActiveBonds)
    const before = this.bonds;
    // Drop obsolete hidden counts, including pending reports and the temporary ledger, before rebuilding views.
    for (const id of this.gd.bondIds) if (this.gd.regulationLayers && this.gd.bond(id)?.noStack) {
      for (const ledger of [this.layers, this.pendingLayerGains, this.tempLayers]) if (ledger) delete ledger[id];
    }
    this.bonds = computeBonds(this.gd, this);
    syncCommand(this);
    this.dirty();
    this._reportActiveBonds(before, this.bonds);
  }

  /**
   * onActiveBonds (docs/META.md §2.2): the set of active bonds differs between `before` and `after` — every path that
   * changes what the bonds count ends in recompute (a board edit in prep: place, move, swap, withdraw; buys, sells,
   * merges, transformations, temp moves, equipment, effects, an eviction). Bonds that light up pay their owed layer
   * milestones at once (维多利亚's hammers, 远见 / 奇迹's funds — the maintainer's report of 2026-10-15). Each recompute
   * reports the difference to the previous computed state, so a handler's own recompute (a hammer's onGain) reports
   * only what changed after it, and nothing twice. Never for an eliminated player (eliminate clears the board) nor a
   * detached copy (preview.js previewPlayer).
   */
  _reportActiveBonds(before, after) {
    if (!this.alive || typeof this.m.dispatch !== 'function') return;
    if (this.m.players && this.m.players.get(this.playerId) !== this) return;
    const activated = [];
    const deactivated = [];
    for (const id of this.gd.bondIds) {
      const was = !!(before && before[id] && before[id].active);
      const is = !!(after && after[id] && after[id].active);
      if (is && !was) activated.push(id);
      else if (was && !is) deactivated.push(id);
    }
    if (activated.length || deactivated.length) this.m.dispatch(this, 'onActiveBonds', { activated, deactivated });
  }

  activatedLayers() { return activatedLayers(this.bonds); }

  /**
   * The bond states the views show (m.private bonds, m.public players[].bonds): the computed states plus the pending
   * in-battle gains of this round's finished normal battle (bondsMeta.bondsWithGains). The 联防 field fights with them too
   * (battleInput `reached`); no other rule reads them.
   */
  bondsView() { return bondsWithGains(this.bonds, this.pendingLayerGains, this.gd); }

  /**
   * `reached`: the bonds carry the layers this round's own combat reached (bondsView: the pending in-battle gains, capped
   * like settle()) — the 联防 field (unite.js; PRTS 卫戍协议/帮助 §联防阶段 "将以其阵地当前的状态", [ASSUMED] the current
   * state includes those layers, as the strip shows them). The gains stay pending: settle() adds them once.
   */
  battleInput({ side = 'L', colOffset = 0, carry = null, reached = false } = {}) {
    // a terrain change not yet followed by a recompute (a content hook at the prep end) never fields an illegal board
    this.deployMap();
    if (this._legalityStale) this.recompute();
    const units = [];
    for (const { r, c, piece } of boardOrder(this.board)) {
      if (piece.kind === 'chess') {
        const u = { uid: piece.uid, kind: 'chess', chessId: piece.id, row: r, col: c, dir: pieceDir(piece), items: (piece.items || []).map((i) => i.id) };
        const progress = equippedItemProgress(this, piece);
        if (progress) u.itemProgress = progress;
        const tags = garrisonShowTags(this, piece);
        if (tags) u.garrisonTags = tags;
        const pick = this.diyPickOf(piece.id);
        if (pick) {
          // 0.2.0 自选编队: a slotted DIY slot fights as its pick (sim getChess(id, { diy }): the operator's body, the pick's
          // skill and module — no loadout fields, docs/SIM.md §12)
          u.diy = { charId: pick.charId, skillIndex: pick.skillIndex, uniEquipId: pick.uniEquipId };
        } else if (this.fieldsStandIn(piece.id)) {
          // 0.2.0 补位: a chess this player does not own fights as its stand-in (sim getChess(id, { standIn: true }): the
          // backup skill / module — no loadout fields, docs/SIM.md §12)
          u.standIn = true;
        } else {
          // DESIGN §16: the equipped skill / module (elite only) from the loadout (defaults when absent)
          const lo = this.loadoutFor(this.gd.chess(piece.id));
          u.skillIndex = lo.skillIndex;
          u.moduleId = lo.moduleId;
        }
        // 0.2.2: the potential / 练度 of an operator the player owns (the chess as itself, an owned 自选 pick — the player's
        // 干员调配 settings, 潜能 6 / 精英2 Lv.60 by default and for bots; never a stand-in's nor a prototype pick's)
        const cv = u.standIn ? null : this.cultivationFor(this.gd.chess(piece.id));
        if (cv) { u.potential = cv.potential; u.cultivate = cv.cultivate; }
        // 皮肤 (docs/SKINS.md): the appearance this player wears for the operator the piece fields, carried into the sim
        // so it reaches Unit.skin and the snapshot every client draws from. A 自选 slot's own record has no charId (its
        // appearance is the PICK's operator), so the pick's operator decides the key first.
        const skinId = this.skinFor(this.gd.chess(piece.id), pick ? pick.charId : null);
        if (skinId) u.skin = skinId;
        if (carry && carry.has(piece.uid)) u.carryState = carry.get(piece.uid);
        units.push(u);
      } else if (piece.kind === 'token') {
        const u = { uid: piece.uid, kind: 'token', tokenId: piece.id, row: r, col: c, dir: pieceDir(piece), ownerUid: piece.ownerUid };
        if (carry && carry.has(piece.uid)) u.carryState = carry.get(piece.uid); // 联防: { sp } (unite.js)
        units.push(u);
      }
    }
    const bandProgress = this.bandProgressView();
    const input = {
      playerId: this.playerId,
      seat: this.seat,
      side,
      colOffset,
      units,
      ...commandBattleInput(this, units),
      bonds: bondSnapshot(reached ? this.bondsView() : this.bonds),
      bandId: this.bandId,
      ...(bandProgress ? { bandProgress } : {}),
      playerEffects: this.effects.filter((e) => e.battle !== false).map((e) => ({
        id: e.id, key: e.key ?? null, source: e.iconKind ?? null, params: e.params ?? null, counter: e.counter ?? null, data: e.data ?? null,
      })),
      deviceOverrides: { ...this.deviceOverrides },
    };
    // 规程 bench summons. The other tables have none of these effects, so the field is absent and the input stays as before.
    const bench = regulationBench(this);
    if (bench) input.bench = bench;
    return input;
  }
}

const SWITCH_EFFECTS = new Set([
  'act3autochess_gar_effect_switchcharinhand[trigger]',
  'act3autochess_gar_effect_switchhand_triggergar',
]);

/** 规程 bond effects that call a bench operator in for a knocked-out one (sim/content/bonds/regulation.js handSwitch). */
const SWITCH_BOND_EFFECTS = new Set(['bondeffect_kazimierz_2', 'bondeffect_egir_2']);

/** One of them is on at its 6-member tier (a strategy may have swapped the bond's effect: 歌蕾蒂娅, commandBondOverrides). */
function bondNeedsBench(ps) {
  const swapped = commandBondOverrides(ps) || {};
  return Object.entries(ps.bonds || {}).some(([id, b]) => {
    if (!b?.active || !(b.tier >= 2)) return false;
    const effect = ps.gd.bond(id)?.effectId;
    return SWITCH_BOND_EFFECTS.has(swapped[effect] ?? effect);
  });
}

function boardNeedsBench(ps) {
  if (bondNeedsBench(ps)) return true;
  for (const { piece } of boardOrder(ps.board)) {
    if (!piece || piece.kind !== 'chess') continue;
    const rec = ps.gd.chess(piece.id);
    const gids = rec && rec.garrisonIds;
    if (!Array.isArray(gids)) continue;
    for (const gid of gids) {
      const g = ps.gd.garrison(gid);
      if (g && SWITCH_EFFECTS.has(g.effectKey)) return true;
    }
  }
  return false;
}

/** Operators whose talent counts from the 整备区 too (「编入队伍时」: kit.squad, sim/content/index.js installBenchSquads): 安哲拉. */
const SQUAD_TALENT_CHARS = new Set(['char_218_cuttle']);

function handHasSquadTalent(ps) {
  return ps.hand.some((piece) => {
    if (piece?.kind !== 'chess') return false;
    const pick = ps.diyPickOf(piece.id);
    if (!pick && ps.fieldsStandIn(piece.id)) return false;
    return SQUAD_TALENT_CHARS.has(pick ? pick.charId : ps.gd.chess(piece.id)?.charId);
  });
}

/**
 * The hand's chess, when the switch garrisons and bonds may summon one or one of them acts from the 整备区. Same loadout fields as
 * a board unit. Rightmost is the highest index.
 */
function regulationBench(ps) {
  if (!boardNeedsBench(ps) && !handHasSquadTalent(ps)) return null;
  const bench = [];
  for (let i = 0; i < ps.hand.length; i++) {
    const piece = ps.hand[i];
    if (!piece || piece.kind !== 'chess') continue;
    const rec = ps.gd.chess(piece.id);
    const u = {
      uid: piece.uid, kind: 'chess', chessId: piece.id, idx: i, dir: pieceDir(piece),
      items: (piece.items || []).map((it) => it.id),
      bonds: pieceBonds(ps.gd, piece, ps.m?.rules), // 变形同构体 grants included, as contentInfo.handPieces has them
    };
    const progress = equippedItemProgress(ps, piece);
    if (progress) u.itemProgress = progress;
    const tags = garrisonShowTags(ps, piece);
    if (tags) u.garrisonTags = tags;
    const pick = ps.diyPickOf(piece.id);
    if (pick) {
      u.diy = { charId: pick.charId, skillIndex: pick.skillIndex, uniEquipId: pick.uniEquipId };
    } else if (ps.fieldsStandIn(piece.id)) {
      u.standIn = true;
    } else {
      const lo = ps.loadoutFor(rec);
      u.skillIndex = lo.skillIndex;
      u.moduleId = lo.moduleId;
    }
    const cv = u.standIn ? null : ps.cultivationFor(rec);
    if (cv) { u.potential = cv.potential; u.cultivate = cv.cultivate; }
    const skinId = ps.skinFor(rec, pick ? pick.charId : null);
    if (skinId) u.skin = skinId;
    bench.push(u);
  }
  return bench;
}
