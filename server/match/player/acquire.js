// server/match/player/acquire.js — PlayerState methods: gains and merges — copy counts, acquireChess (hand, overflow
// temp queue) and the chess merge (3 copies → the elite, on a consumed deployed copy's tile or in the hand;
// the reward offer), promotion, transformation (突变细胞: a destroy, then a gain), item upgrades, reward / item offers,
// acquireItem and the item merges (2 identical → the golden item; deferred same-name upgrades and deferred
// fusion both wait until the next prep start).
// Installed on PlayerState.prototype by server/match/PlayerState.js (a method container: never instantiated; `this` is
// the player state).

import { hasTraitFor } from '../operatorTraits.js';
import { pieceDir, parseDir, mergeTile } from '../board.js';
import { MAX_OFFER_SLOTS } from './common.js';
import { onMerge } from '../botEmotes.js';

/**
 * 精英化 keeps the sale price (the owner, 2026-11-14: 「精英化应该继承售价的」, DESIGN §37.209): the elite takes the highest
 * effect-resolved price among the merged copies (meta.sellPrice, with that copy's sellBonus / sellFixed), when it is
 * above the elite's own table price. A 规程 海沫 that has grown to 4 is a 4 elite and grows on from there (+2, at most 8);
 * an elite whose own 获得时 特质 fixes a price (温蒂 6) still sets it in the gain that follows the merge. [ASSUMED] the
 * highest copy, not the deployed one or a sum: the typical merge has only one grown copy.
 * @param {any} elite the new elite piece
 * @param {any[]} copies the consumed normal copies
 * @param {number} table the elite's catalogue price (gd.sellPrice)
 */
export function carrySellPrice(elite, copies, table) {
  let best = null;
  for (const p of copies) {
    const n = p?.meta?.sellPrice;
    if (typeof n === 'number' && Number.isFinite(n) && (!best || n > best.meta.sellPrice)) best = p;
  }
  if (!best || !(best.meta.sellPrice > table)) return;
  elite.meta.sellPrice = Math.trunc(best.meta.sellPrice);
  if (Number.isFinite(best.meta.sellBonus)) elite.meta.sellBonus = best.meta.sellBonus;
  if (best.meta.sellFixed) elite.meta.sellFixed = true;
}

export class PlayerAcquire {
  /** Normal copies of a base chess currently owned (board/hand/temp). */
  countCopies(baseId) {
    let n = 0;
    for (const loc of this._chessLocations()) {
      const p = loc.piece;
      if (!this.gd.isGolden(p.id) && this.gd.baseIdOf(p.id) === baseId) n++;
    }
    return n;
  }

  /** Would acquiring one more normal copy of `chessId` complete a merge? */
  completesChessMerge(chessId) {
    const rec = this.gd.chess(chessId);
    if (!rec || rec.isGolden) return false;
    const need = this.gd.mergeCount(chessId);
    if (!(need > 1) || !this.gd.goldenIdOf(chessId)) return false;
    return this.countCopies(this.gd.baseIdOf(chessId)) + 1 >= need;
  }

  /**
   * Acquire a chess (buy, reward, effect grant). Takes pool copies (normal 1, elite goldenCopies) when available,
   * merges immediately when it completes a set, otherwise stows it (hand, overflow temp). Fires onGain (for the
   * elite when a merge happened, research 01 §7 "1+1+2"). Returns the owned piece (the elite after a merge) or null.
   * @param {string} chessId
   * @param {{ source?: string, toTemp?: boolean, fromPool?: boolean, silent?: boolean }} [opts]
   */
  acquireChess(chessId, { source = 'grant', toTemp = false, fromPool = true, silent = false } = {}) {
    const rec = this.gd.chess(chessId);
    // a DIY slot is only ever this player's own 自选 piece: a slot it has not filled has no body (甄选干员) to gain
    // nothing is gained while solo 规程's core group can still change (the briefing: a switch rebuilds the pool)
    if (!rec || (rec.isDiy && !rec.diyFor) || this.m.bondChoiceOpen?.() || this.m.chessExcluded(rec)) return null;
    const base = this.gd.baseIdOf(chessId);
    const need = rec.isGolden ? this.gd.goldenCopies : 1;
    // the shared pool, or this player's stock of a slotted 自选 piece (player/diy.js poolOf)
    const taken = fromPool ? this.poolOf(base).take(base, need, { overdraw: true }) : 0;
    const piece = this.newPiece('chess', chessId, { poolCopies: taken });
    this.round.gainedChess++;
    let owned = piece;
    if (!rec.isGolden && this.completesChessMerge(chessId)) {
      owned = this._mergeChess(base, piece);
      if (!owned) return null;
    } else {
      this.stow(piece, { allowTemp: true, toTemp });
    }
    this.recompute();
    // [ASSUMED] Custom gain fires for the acquired copy, not the elite produced by a merge.
    // Silent setup acquisitions are still acquisitions; official gain behavior stays unchanged.
    if (hasTraitFor(this.gd, rec.charId)) this.m.dispatch(this, 'onTraitGain', { piece, kind: 'chess', source });
    if (!silent) this.m.dispatch(this, 'onGain', { piece: owned, kind: 'chess', source });
    this.recompute();
    return owned;
  }

  /**
   * Merge `need` normal copies of `baseId` (the incoming, not yet stowed piece first, then temp, hand, board) into
   * the elite — PRTS 卫戍协议/帮助 §干员的获得与精锐化: "发送1名【精锐】状态的该干员至手牌区（若消耗已部署至作战区的干员，
   * 则发送至作战区对应位置）" (the user's playtest #6 follow-up confirms it). The tile (`mergeTile`): when a consumed copy
   * stood on the board the elite takes its tile and facing — of several, an equipped copy's first, then the top
   * row's, then the right column's. The incoming copy is never deployed (a 突变细胞 transformation
   * destroyed its carrier before the gain: that tile is no copy's). It replaces a deployed copy, so the deploy count
   * never grows. Otherwise the elite goes to the hand, overflow temp — outside PREP too (a SETTLE merge's elite waits in
   * temp through the next prep, tempDue). The copies' equipment returns to the hand ("干员晋级后已配发装备会回收至整备区";
   * overflowing into the expandable temp queue) and an identical normal pair among it merges like any gain
   * (checkItemMerges); their summons are removed, and an elite on the board
   * gets its own summon stack (grantTokensFor: its loadout, like any deployment). Returns the elite piece,
   * or null when the recipe is invalid or there are too few normal copies.
   * @param {string} baseId
   * @param {any} incoming the acquired, not yet stowed copy (null: only owned copies)
   */
  _mergeChess(baseId, incoming) {
    const need = this.gd.mergeCount(baseId);
    const goldenId = this.gd.goldenIdOf(baseId);
    if (!(need > 1) || !goldenId) return null;
    const locs = this._chessLocations().filter((l) => !this.gd.isGolden(l.piece.id) && this.gd.baseIdOf(l.piece.id) === baseId);
    const consumed = [];
    if (incoming) consumed.push({ piece: incoming, area: 'new' });
    for (const l of locs) { if (consumed.length >= need) break; consumed.push(l); }
    if (consumed.length < need) return null;
    let copies = 0;
    const items = [];
    const equipped = new Set(consumed.filter((l) => l.piece.items?.length).map((l) => l.piece.uid));
    for (const l of consumed) {
      copies += l.piece.poolCopies || 0;
      if (l.area !== 'new') this._detach(l);
      this.removeTokensOf(l.piece.uid);
      for (const it of l.piece.items || []) items.push(it);
      l.piece.items = [];
    }
    // a new piece: this round's per-piece counters start at 0, none is carried over from the copies — a newly merged
    // elite 拉普兰德 is a new 拉普兰德 and fires +8 on its own first manual refresh this round (GitHub #169; the owner's
    // decision of 2026-10-06; pieceRoundCount). Only the sale price carries over (carrySellPrice).
    copies += this.poolOf(baseId).take(baseId, Math.max(0, this.gd.goldenCopies - copies), { overdraw: true });
    const elite = this.newPiece('chess', goldenId, { poolCopies: copies });
    carrySellPrice(elite, consumed.map((l) => l.piece), this.gd.sellPrice(goldenId));
    // the copies are gone; a refresh dispatch that saw them still runs their 刷新时 特质 (effectsMeta.js _garrisons, #627)
    for (const l of consumed) if (l.area !== 'new') l.piece.mergedInto = elite.uid;
    const deployed = consumed.filter((l) => l.key && !this.board.has(l.key)).map((l) => ({ key: l.key, dir: pieceDir(l.piece), equipped: equipped.has(l.piece.uid) }));
    const toTile = (t) => { elite.dir = parseDir(t.dir) || 'RIGHT'; this.board.set(t.key, elite); return 'board'; };
    const tile = mergeTile(deployed, (r, c) => this._legal(elite, r, c));
    const where = tile ? toTile(tile) : this.stow(elite, { allowTemp: true });
    for (const it of items) this.stow(it, { allowTemp: true });
    // the returned equipment follows the auto-merge rule like any other gain ("已拥有2件同一初始装备时…自动合并")
    this.checkItemMerges();
    // A deployed elite receives its summon stacks after the returned equipment.
    if (where === 'board') this.grantTokensFor(elite);
    this.stats.merges++;
    this.pushRewardOffer('merge');
    // (named as everyone sees the elite: a chess this player fields as its stand-in by the stand-in's name — 0.2.0 补位,
    // the owner's recall of the official mode, 2026-10-06 [ASSUMED for the ticker])
    const rec = this.gd.chess(goldenId);
    const shown = rec ? this.fieldRecord(rec) || rec : null;
    this.m.tickerFor('GOLDEN_CHAR', [this.name, shown ? shown.name : goldenId], { playerId: this.playerId });
    this.m.dispatch(this, 'onMerge', { kind: 'chess', piece: elite, baseId, consumed: consumed.map((l) => l.piece.uid), area: where });
    onMerge(this.m, this, { kind: 'chess' }); // AI bot says "害怕" on its 3rd chess merge of a round (enabled by default; SP_BOT_EMOTES=0 silences it)
    return elite;
  }

  /** Promote a normal chess piece to its elite in place (升华, 博士投影). Takes extra pool copies when available. */
  promote(piece) {
    if (!piece || piece.kind !== 'chess' || this.gd.isGolden(piece.id)) return false;
    const goldenId = this.gd.goldenIdOf(piece.id);
    if (!goldenId) return false;
    const base = this.gd.baseIdOf(piece.id);
    const extra = Math.max(0, this.gd.goldenCopies - (piece.poolCopies || 0));
    piece.poolCopies = (piece.poolCopies || 0) + this.poolOf(base).take(base, extra, { overdraw: true });
    piece.id = goldenId;
    this.recompute();
    // an elite on the board tops its summon stacks up to the elite's deploy limit, like an elite merged onto a tile
    // (_mergeChess → grantTokensFor): 麦哲伦 / 令 3 → 4, 望 6 → 7 with their modules (0.2.0 review round 17)
    if ([...this.board.values()].includes(piece)) this.grantTokensFor(piece);
    return true;
  }

  /**
   * Transformation (突变细胞 "战斗结束后，装备者替换为高一阶的随机干员"; PRTS 卫戍协议：盟约 下半/PRTS盟约记录 备注 "生效时，原
   * 干员销毁，获得一名高一阶的随机初始干员（最高六阶）"): a destroy followed by a gain. The carrier is destroyed wherever it
   * stands — a board tile is freed (the deploy count drops), its summons are removed, its pool copies return. Its
   * equipment, the cell included, comes off first (PRTS 卫戍协议/帮助 "在失去该干员（干员出售、销毁、合并等）…时自动卸除"): to
   * the hand, overflowing into temp, auto-merging like any gain. Then `newId` is gained like any other gained operator
   * (acquireChess, onGain source 'transform'): the hand, then the expandable temp queue; it gets no summon card in the hand (only a deployment
   * brings one), and a merge it completes follows the ordinary rule (_mergeChess: the elite on a consumed deployed copy's
   * tile, else the hand — the carrier's freed tile is no copy's). Returned equipment waits in the same queue.
   * Official footage (bilibili BV1vzyVBuEN9, BV1Qkw1zMEoR; pointed out in PR #2): at the
   * next prep the carrier's tile is empty, one more deployment is left and the new operator waits in the 整备区.
   * @param {any} piece the carrier (an owned chess piece)
   * @param {string} newId chess id gained in its place
   * @returns {any} the gained piece (the elite when it completed a merge) or null
   */
  transformChess(piece, newId) {
    const loc = this.find(piece.uid);
    if (!loc || loc.piece.kind !== 'chess' || !this.gd.chess(newId) || this.m.chessExcluded(this.gd.chess(newId))) return null;
    // Remove the original carrier, its summons, and its pool occupation.
    this._detach(loc);
    this.removeTokensOf(piece.uid);
    const items = piece.items || [];
    piece.items = [];
    this.returnCopies(piece);
    // Returned equipment is stowed. morphSlotPolicy is not applied: this path does not check equip slots
    // (the workshop names a recycle read point this codebase does not have).
    for (const it of items) this.stow(it, { allowTemp: true });
    this.checkItemMerges();
    // The replacement follows the ordinary acquisition path.
    const np = this.acquireChess(newId, { source: 'transform' });
    this.recompute();
    return np;
  }

  /** Normal item → golden version in place (整备). A golden occupies two shared copies and this piece
   * already occupies one, so the upgrade waits when no second copy is free. The caller keeps its charge. */
  upgradeItem(piece) {
    const rec = this.gd.item(piece.id);
    if (!rec || rec.isGolden) return false;
    const gid = rec.upgradeChessId || rec.goldenId;
    if (!gid || !this.gd.item(gid)) return false;
    if (this.m.itemPool.left(piece.id) < 1) return false;
    piece.id = gid;
    this.recompute();
    return true;
  }

  /**
   * Queue a reward offer: `count` DIFFERENT chess of tier min(level + offset, maxTier) at price 0 (pick 1). Each is a
   * copy-weighted roll from the shared pool excluding the ones already drawn; a tier left without another chess tops
   * up from the tier below (user playtest #6 item 19: the official promotion reward never offers one operator twice —
   * the user's first-hand report; the normal shop's slots may repeat). The offer reserves no copies (the pick takes one).
   * The player's slotted 自选 pieces of the reward tier join the draw (player/diy.js diyStockEntries: copies left, then
   * the roll's tier — not the ordinary shop's shopLevel gate). 卫戍协议/帮助 干员晋升 names one temporary refresh one tier
   * above the 调度中心 and no separate pool; the owner decided on 2026-10-12 that the refresh includes 自选 of the newly
   * reached tier. 0.2.0 had [ASSUMED] the shop-level gate on this refresh too (DESIGN §25); §30.23 reverses that.
   * An offer built from explicit `ids` does not roll. Like every queued offer it lapses, unpicked, at the end of the
   * prep in which the player could act on it (`due`, offerDue: this prep before Ready, else the next — DESIGN §37.339).
   */
  pushRewardOffer(source = 'merge', { tier = null, ids = null, label = null, picks = null } = {}) {
    const ro = this.gd.rewardOffer();
    const t = Number.isInteger(tier) ? tier : Math.min(this.shop.level + ro.tierOffset, ro.maxTier);
    // an offer never shows one operator twice, whoever built the list (user playtest #6 item 19)
    let list = Array.isArray(ids) ? [...new Set(ids)].filter((id) => this.gd.chess(id) && !this.m.chessExcluded(this.gd.chess(id))) : null;
    if (!list) {
      list = [];
      const fresh = (id) => !list.includes(id);
      for (let i = 0; i < ro.count; i++) { // loop-cap: rewardOffer().count ≤ MAX_OFFER_SLOTS
        let id = null;
        for (let tt = t; tt >= 1 && !id; tt--) id = this.m.pool.roll(this.m.rngShop, { tier: tt, filter: fresh, extra: this.diyStockEntries() });
        if (id) list.push(id);
      }
    }
    if (!list.length) return null;
    const offer = { tier: t, source, label: typeof label === 'string' && label ? label : null, slots: list.slice(0, MAX_OFFER_SLOTS).map((id) => ({ kind: 'chess', id, price: ro.price, sold: false })), due: this._tempDueNow() };
    if (Number.isInteger(picks) && picks > 1) offer.picks = Math.min(picks, offer.slots.length);
    this.offers.push(offer);
    this.dirty();
    return offer;
  }

  /**
   * Queue a free pick-one offer of items (凯瑟琳 定向投放, 娜仁图亚 见者有份); shown as shop.rewardOffer with slots of kind
   * 'item' under its `label` (the effect's name; player report #6 after 0.1.0). It lapses like pushRewardOffer's (`due`).
   */
  pushItemOffer(ids, { source = 'effect', tier = null, label = null, picks = null } = {}) {
    const list = [...new Set(Array.isArray(ids) ? ids : [])].filter((id) => this.gd.item(id) && this.m.itemPool.canGain(id)).slice(0, MAX_OFFER_SLOTS);
    if (!list.length) return null;
    const offer = { tier: Number.isInteger(tier) ? tier : null, source, label: typeof label === 'string' && label ? label : null, slots: list.map((id) => ({ kind: 'item', id, price: 0, sold: false })), due: this._tempDueNow() };
    if (Number.isInteger(picks) && picks > 1) offer.picks = Math.min(picks, offer.slots.length);
    this.offers.push(offer);
    this.dirty();
    return offer;
  }

  /** Item merge candidates: normal, mergeable, with a golden version. */
  _itemMergeable(id) {
    const rec = this.gd.item(id);
    if (!rec || rec.isGolden || rec.itemType !== 'EQUIP' || !rec.mergeable) return false;
    const n = Number.isInteger(rec.upgradeNum) ? rec.upgradeNum : this.gd.itemMergeCount;
    if (!(n > 1 && n < 100)) return false;
    const gid = rec.upgradeChessId || rec.goldenId;
    return !!(gid && this.gd.item(gid));
  }

  _itemLocations(id) {
    const out = [];
    for (let i = 0; i < this.temp.length; i++) if (this.temp[i] && this.temp[i].kind === 'item' && this.temp[i].id === id) out.push({ piece: this.temp[i], area: 'temp', idx: i });
    for (let i = 0; i < this.hand.length; i++) if (this.hand[i] && this.hand[i].kind === 'item' && this.hand[i].id === id) out.push({ piece: this.hand[i], area: 'hand', idx: i });
    for (const holder of this.allChess()) for (const it of holder.items || []) if (it.id === id) out.push({ piece: it, area: 'equipped', holder });
    return out;
  }

  completesItemMerge(id) {
    if (!this._itemMergeable(id)) return false;
    const rec = this.gd.item(id);
    const n = Number.isInteger(rec.upgradeNum) ? rec.upgradeNum : this.gd.itemMergeCount;
    return this._itemLocations(id).length + 1 >= n;
  }

  /**
   * Acquire an item (buy, supply card, grant). Merges with an identical normal copy (hand/temp/equipped) into the
   * golden item (to the hand). Fusion partners combine on acquisition, including an equipped partner, and the
   * result is stowed unequipped (official playtest reported 2026-11-14). Returns the owned piece or null.
   * `deferMerge` (effectsMeta, while onPrepEnd is on the stack, and a scroll copy): stow it — hand, else temp — and do
   * not merge or fuse in this call. An identical normal copy, and a fusion partner including one already equipped, stays
   * where it is for the fight about to start. The next prep's start runs checkItemMerges({ releaseDeferred: true }).
   * Overflow waits in the expandable temp queue.
   * [ASSUMED] every prep-end item grant, not only Victoria's hammer (owner's decision 2026-10-04). Fusion uses the same
   * deferral (maintainer, round 81): do not unequip a partner before the fight.
   * `displayed` (a shop slot or a reward offer already on screen, #624): skip the stock refusal and, once the piece
   * is actually kept, record the copies that did not fit (`need` minus `left` before the gain). A failed stow or
   * merge records nothing. Fixed gift families stay unlimited without a debt entry. Every other grant still refuses.
   */
  acquireItem(itemId, { source = 'grant', toTemp = false, silent = false, deferMerge = false, requirePool = true, displayed = false } = {}) {
    const rec = this.gd.item(itemId);
    if (!rec) return null;
    // Only the fixed operator-gift families can overdraw. Several unrelated strategy grants also pass
    // requirePool:false; they must retain their stock limit (for example commercial packaging).
    const unlimitedGift = !requirePool && this.gd.isUnlimitedGiftItem(itemId);
    const pool = this.m.itemPool;
    const leftBefore = pool.left(itemId);
    const need = pool.need(itemId);
    if (!unlimitedGift && !displayed && !pool.canGain(itemId)) {
      this.m.toast(this, 'warn', '装备库存不足，未获得该装备');
      return null;
    }
    let piece = this.newPiece('item', itemId);
    // A prep-end grant may sit beside an identical copy until the next prep. The invariant counts only copies
    // without this mark, so the fight that is about to start is not reported as a missed merge.
    if (deferMerge) {
      piece.deferMerge = true;
      // The mark is what checkItemMerges refuses to fuse until the next prep releases it. Same-name upgrades do not
      // read it; they simply are not scanned again before the fight, except a scroll's equipDirect, which must still
      // leave a deferred partner equipped.
      if (rec.canFuse === true) piece.pendingFusion = true;
    }
    // Fusion consumes the incoming component without stowing it: only the final result may need overflow notices.
    const fusion = deferMerge ? null : this._itemFusionPartner(itemId);
    if (!fusion && !deferMerge && this.completesItemMerge(itemId)) {
      piece = this._mergeItem(itemId, piece);
      if (!piece) return null;
    } else if (!fusion) {
      this.stow(piece, { allowTemp: true, toTemp });
    }
    if (displayed && !unlimitedGift) {
      const shortfall = leftBefore === Infinity ? 0 : Math.max(0, need - leftBefore);
      if (shortfall > 0) pool.owe(itemId, shortfall);
    }
    if (fusion) piece = this._fuseItem(piece, fusion);
    this.recompute();
    if (!silent) this.m.dispatch(this, 'onGain', { piece, kind: 'item', source });
    return piece;
  }

  /**
   * A fusion partner may be anywhere in this player's inventory, including an equipped or hidden copy.
   * No item pool → no combination (the old short-circuit; do not throw). A partner still marked deferMerge waits
   * for the next prep, so a later grant during the fight cannot take it off.
   */
  _itemFusionPartner(itemId) {
    const rec = this.gd.item(itemId);
    if (rec?.canFuse !== true || typeof rec.fuseWith !== 'string' || typeof rec.fuseResult !== 'string') return null;
    const result = this.gd.item(rec.fuseResult);
    const pool = this.m?.itemPool;
    if (!result || result.itemType !== 'EQUIP' || !pool || !pool.canGain(result.id)) return null;
    return this._itemLocations(rec.fuseWith).find((loc) => !loc.piece.deferMerge) || null;
  }

  /**
   * Combine an incoming (not yet stowed) component and an owned partner into an unequipped result. No carrier slot
   * is needed. The same item-merge event
   * drives Mechanist's per-round reward (official playtest reported 2026-11-14); do not dispatch onEquip.
   * A deferred grant does not reach here: the component is stowed, and _fusePending combines it at the next prep.
   * [ASSUMED] Multiple owned partners use the existing temp / hand / equipped merge preference; result stock keeps its gate.
   */
  _fuseItem(incoming, partner) {
    const result = this.gd.item(this.gd.item(incoming.id).fuseResult);
    const consumed = [{ piece: incoming, area: 'new' }, partner];
    this._detach(partner);
    const piece = this.newPiece('item', result.id);
    this.stow(piece, { allowTemp: true });
    // Release both component families before hooks can grant another component or inspect shared stock.
    for (const loc of consumed) this.releaseItemStock(loc.piece);
    for (const loc of consumed) {
      const holder = loc.holder || null;
      this.m.dispatchItem(this, loc.piece, holder, 'onDestroy', { item: loc.piece, holder, reason: 'fuse' });
    }
    this.stats.itemMerges++;
    this.m.dispatch(this, 'onMerge', { kind: 'item', piece, itemId: incoming.id, consumed: consumed.map((l) => l.piece.uid) });
    return piece;
  }

  _mergeItem(itemId, incoming = null) {
    const rec = this.gd.item(itemId);
    const need = Number.isInteger(rec.upgradeNum) ? rec.upgradeNum : this.gd.itemMergeCount;
    const locs = this._itemLocations(itemId);
    const consumed = incoming ? [{ piece: incoming, area: 'new' }] : [];
    for (const l of locs) { if (consumed.length >= need) break; consumed.push(l); }
    if (consumed.length < need) return null;
    for (const l of consumed) if (l.area !== 'new') this._detach(l);
    const golden = this.newPiece('item', rec.upgradeChessId || rec.goldenId);
    this.stow(golden, { allowTemp: true });
    this.stats.itemMerges++;
    this.m.dispatch(this, 'onMerge', { kind: 'item', piece: golden, itemId, consumed: consumed.map((l) => l.piece.uid) });
    return golden;
  }

  /** Drop deferMerge on owned items. pendingFusion stays until _fusePending consumes the component. */
  _clearDeferredItemMarks() {
    const clear = (p) => { if (p && p.kind === 'item') delete p.deferMerge; };
    for (const p of this.hand) clear(p);
    for (const p of this.temp) clear(p);
    for (const holder of this.allChess()) for (const it of holder.items || []) clear(it);
  }

  /**
   * Combine one released deferred component with a partner that is not itself still deferred.
   * Preference is temp, then hand, then equipped. No item pool → no combination and no throw.
   * Result stock that cannot be taken keeps the mark for a later check. The result is stowed unequipped:
   * one onMerge, onDestroy reason fuse on both components, no onEquip and no second onGain.
   * @returns {boolean} true when one pair was combined
   */
  _fusePending() {
    if (!this.m?.itemPool) return false;
    const pending = [];
    const take = (p) => { if (p && p.kind === 'item' && p.pendingFusion && !p.deferMerge) pending.push(p); };
    for (const p of this.temp) take(p);
    for (const p of this.hand) take(p);
    for (const holder of this.allChess()) for (const it of holder.items || []) take(it);
    for (const piece of pending) {
      if (!piece.pendingFusion || piece.deferMerge) continue;
      const rec = this.gd.item(piece.id);
      if (!rec || rec.canFuse !== true || typeof rec.fuseWith !== 'string' || typeof rec.fuseResult !== 'string') {
        delete piece.pendingFusion;
        continue;
      }
      const result = this.gd.item(rec.fuseResult);
      if (!result || result.itemType !== 'EQUIP') { delete piece.pendingFusion; continue; }
      if (!this.m.itemPool.canGain(result.id)) continue;
      const self = this.find(piece.uid);
      if (!self) continue;
      const partner = this._itemLocations(rec.fuseWith).find((loc) => loc.piece.uid !== piece.uid && !loc.piece.deferMerge);
      if (!partner) continue;
      const consumed = [
        { piece, holder: self.holder || null },
        { piece: partner.piece, holder: partner.holder || null },
      ];
      this._detach(self);
      const partnerNow = this.find(partner.piece.uid);
      if (!partnerNow) {
        this.stow(piece, { allowTemp: true });
        continue;
      }
      this._detach(partnerNow);
      const out = this.newPiece('item', result.id);
      this.stow(out, { allowTemp: true });
      for (const loc of consumed) this.releaseItemStock(loc.piece);
      for (const loc of consumed) {
        this.m.dispatchItem(this, loc.piece, loc.holder, 'onDestroy', { item: loc.piece, holder: loc.holder, reason: 'fuse' });
      }
      this.stats.itemMerges++;
      this.m.dispatch(this, 'onMerge', { kind: 'item', piece: out, itemId: piece.id, consumed: consumed.map((l) => l.piece.uid) });
      return true;
    }
    return false;
  }

  /**
   * Merge every identical normal item pair currently owned (after equips / returns).
   * `releaseDeferred` (enterPrep only) clears deferMerge first, then deferred fusion runs ahead of same-name
   * upgrades. Other callers leave the mark, so a scroll's equipDirect cannot fuse a partner off before the fight.
   */
  checkItemMerges({ releaseDeferred = false } = {}) {
    if (releaseDeferred) this._clearDeferredItemMarks();
    // Bound the work by the actual inventory, including hidden overflow and equipped items.
    // A fixed twenty-merge limit left large batches of deferred prep-end rewards unmerged.
    const limit = this.hand.length + this.temp.length + this.allChess().reduce((n, p) => n + (p.items || []).length, 0);
    for (let guard = 0; guard < limit; guard++) {
      if (this._fusePending()) continue;
      const counts = new Map();
      const scan = (p) => { if (p && p.kind === 'item' && this._itemMergeable(p.id)) counts.set(p.id, (counts.get(p.id) || 0) + 1); };
      for (const p of this.hand) scan(p);
      for (const p of this.temp) scan(p);
      for (const holder of this.allChess()) for (const it of holder.items || []) scan(it);
      let did = false;
      for (const [id, n] of counts) {
        const rec = this.gd.item(id);
        const need = Number.isInteger(rec.upgradeNum) ? rec.upgradeNum : this.gd.itemMergeCount;
        if (n >= need) { if (this._mergeItem(id, null)) did = true; break; }
      }
      if (!did) return;
    }
  }
}
