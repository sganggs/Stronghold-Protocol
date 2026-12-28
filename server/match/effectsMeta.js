// server/match/effectsMeta.js — registry + dispatcher of prep-phase ("SERVER_*") effects (DESIGN §6.4).
// Full API reference with examples: docs/META.md.
//
// Registry keys (one handler object per key; a later register() of the same key replaces the earlier one, so content
// registered by server/sim/content/*.js → registerMeta(registry) overrides the engine's built-in defaults):
//   garrison:<effectKey>   特质 prep effects (data/garrisons.json effectKey, e.g. 'garrison:SERVER_ADD_BOND_METHOD')
//   band:<bandId>          strategy (band) effects
//   bond:<bondId>          bond meta effects (助力 per-round layers, 远见 milestones, …)
//   item:<itemKey>         equipment / Arts (itemKey = item id without the _a/_b suffix, e.g. 'item:chess_item_1_03_e')
//   choice:<effectId>      机变 card application (overrides the family default in choices.js)
//   effect:<id>            persistent EffectRefs added with ctx.addEffect({ key: 'effect:<id>' … })
//   global:<name>          runs for every player on every hook
//
// Hooks (handler methods; all optional, signature (ctx, ev)):
//   onRoundStart onIncome onPrepStart onPrepEnd onGain onSold onRefresh onPrice onBuy onSpend onMerge onLevelUp
//   onBattleStart onBattleResult onChoicePick onEquip onArt onDestroy onLayers onActiveBonds
// (onActiveBonds: the set of active bonds changed — PlayerState.recompute, player/round.js _reportActiveBonds.)
// Garrisons fire only on the hook of their eventType (SERVER_GAIN→onGain of the gained piece, SERVER_PREP_START→
// onPrepStart — 「进入休整期时」, after a 机变 draft (DESIGN §35.53; the strategies' grants §35.24) —, SERVER_PREP_FIN→onPrepEnd, SERVER_CHESS_SOLD→onSold of the sold piece, SERVER_PRICE→onPrice of the
// slot's chess, SERVER_REFRESH_SHOP→onRefresh); the dispatcher calls `handler[hook] ?? handler.run`. A handler may
// widen that per garrison with `garrisonHooks(garrison) → hook[]` (e.g. "<进入休整期时><休整期结束时>"). Owned-piece
// garrisons fire for board pieces, and for hand pieces unless bbStr.conditionkey is 'character_target_inboard'. A
// refresh (onRefresh) runs those that stood on the board / in the hand when it happened (taken before its first
// handler): a chess gained during its dispatch — 贾维's gift, the elite that gift completes — waits for the next refresh.
// 投资人 (investShip) active ⇒ SERVER_GAIN garrisons run ×2 (×3 at ≥ 100 layers) — owned by the dispatcher.
// ctx.triggerGarrisons(uid, eventType) re-runs another piece's garrisons (铃兰, "触发…的获得时效果", 特质相同).
// Items: onEquip / onArt / onDestroy go to the item's own handler only; every other hook runs for items equipped on
// owned chess (ev.source.holder). That step walks a snapshot — the owned chess and each holder's items as they stand
// when it begins (every [holder, item] pair, taken before the first item runs) — and runs an item only if, when its
// turn comes, it is still equipped on that holder and the holder is still owned: handlers move and destroy pieces
// mid-walk (突变细胞 destroys its holder, returns the equipment to the hand and gains an operator; normal 博士投影
// destroys itself, which splices holder.items), and a live walk skipped the next item or ran it with a holder that was
// gone. Pieces gained or equipped during the walk wait for the next dispatch; an item moved during it runs at most once
// (on the holder it stood on, if its turn came before the move).
// Dispatch order per player: global → band → bonds → garrisons (board reading order,
// then hand) → equipped items → effects (insertion order); onPrice runs the priced chess's own 特质 first (购买价格为N
// sets the price the discounts and caps of bonds / strategies then act on — user playtest #5). Every call is
// try/catch-guarded; nested dispatch depth is capped (MAX_DEPTH) so content can never loop the server.
// An eliminated player gets no dispatch, except the persistent effects whose handler sets `afterElimination: true`
// (onRoundStart, EffectDispatcher.dispatchEliminated: 信标's gift — GitHub #86).

import { dispatchOperatorTraits, operatorTraitHandler } from './operatorTraits.js';
import { itemKey } from './gamedata.js';
import { boardOrder, parseKey, tileKey } from './board.js';
import { pieceBonds as bondsOfPiece } from './bondsMeta.js';
import { charge } from '../sim/content/dsl/budget.js';
import { registerExtensionMeta, extensionMetaOwner } from '../sim/content/extensions.js';
import { registerAllMeta } from '../sim/content/index.js';
import { registerBuiltins } from './builtinMeta.js';
import { msg, dn } from '../../shared/i18n.js';
import { onGiftTicker } from './botEmotes.js';
import { previewContext } from './preview.js';
import { deriveSeed } from '../sim/rng.js';
import { commandMetaHandler, openSkillChangeDraft } from './bandCommands.js';

export const HOOKS = Object.freeze([
  'onRoundStart', 'onIncome', 'onPrepStart', 'onPrepEnd', 'onGain', 'onSold', 'onRefresh', 'onPrice', 'onBuy',
  'onSpend', 'onMerge', 'onLevelUp', 'onBattleStart', 'onBattleResult', 'onChoicePick', 'onEquip', 'onArt',
  'onDestroy', 'onLayers', 'onActiveBonds',
]);
/** Non-hook members a handler object may carry. */
const HANDLER_EXTRAS = new Set(['run', 'garrisonHooks']);

/** Garrison eventType → dispatcher hook. */
export const GARRISON_HOOK = Object.freeze({
  SERVER_GAIN: 'onGain',
  SERVER_PREP_START: 'onPrepStart',   // 「进入休整期时」: PREP opens, after the 机变 draft (DESIGN §35.53; was onRoundStart)
  SERVER_PREP_FIN: 'onPrepEnd',
  SERVER_CHESS_SOLD: 'onSold',
  SERVER_PRICE: 'onPrice',
  SERVER_REFRESH_SHOP: 'onRefresh',
  SERVER_BATTLE_FIN: 'onBattleResult',
});

const KEY_RE = /^(garrison|band|bond|item|choice|effect|global):[A-Za-z0-9_\-.:#]+$/;
export const MAX_DEPTH = 6;

export class MetaRegistry {
  constructor() {
    /** @type {Map<string, object>} */
    this._h = new Map();
    /** registration problems that do not throw (unknown hook names — usually a typo) */
    this.warnings = [];
  }

  /**
   * Register a handler object (or a bare function = { run }) under a key. Replaces an existing registration.
   * @param {string} key
   * @param {object|Function} handler
   */
  register(key, handler) {
    if (typeof key !== 'string' || !KEY_RE.test(key)) throw new TypeError(`MetaRegistry.register: bad key ${String(key)}`);
    const h = typeof handler === 'function' ? { run: handler } : handler;
    if (!h || typeof h !== 'object') throw new TypeError(`MetaRegistry.register(${key}): handler must be an object or function`);
    for (const name of Object.keys(h)) {
      if (typeof h[name] === 'function' && !HOOKS.includes(name) && !HANDLER_EXTRAS.has(name) && this.warnings.length < 200) {
        this.warnings.push(`${key}: '${name}' is not a hook (${HOOKS.join(' ')})`);
      }
    }
    this._h.set(key, h);
    return this;
  }

  unregister(key) { return this._h.delete(key); }
  get(key) { return this._h.get(key) ?? null; }
  has(key) { return this._h.has(key); }
  keys() { return [...this._h.keys()]; }

  // sugar
  garrison(effectKey, h) { return this.register(`garrison:${effectKey}`, h); }
  band(bandId, h) { return this.register(`band:${bandId}`, h); }
  bond(bondId, h) { return this.register(`bond:${bondId}`, h); }
  item(key, h) { return this.register(`item:${itemKey(key)}`, h); }
  choice(effectId, h) { return this.register(`choice:${effectId}`, h); }
  effect(id, h) { return this.register(`effect:${id}`, h); }
  global(name, h) { return this.register(`global:${name}`, h); }

  globals() {
    const out = [];
    for (const [k, h] of this._h) if (k.startsWith('global:')) out.push([k, h]);
    return out;
  }
}

let defaultRegistry = null;

/** Build a registry: engine built-ins first, then every content module's registerMeta (content wins). */
export function createRegistry({ builtins = true, content = true, log = console } = {}) {
  const reg = new MetaRegistry();
  if (builtins) {
    try { registerBuiltins(reg); } catch (e) { log.error?.('[meta] registerBuiltins failed', e); }
  }
  if (content) {
    try { registerAllMeta(reg); } catch (e) { log.error?.('[meta] registerAllMeta failed', e); }
  }
  if (content) registerExtensionMeta(reg);
  if (reg.warnings.length) log.warn?.(`[meta] ${reg.warnings.length} handler method(s) are not hooks and will never run, e.g. ${reg.warnings.slice(0, 3).join('; ')}`);
  return reg;
}

/** Process-wide registry (server boot): built-ins + content. */
export function getDefaultRegistry() {
  if (!defaultRegistry) defaultRegistry = createRegistry();
  return defaultRegistry;
}

/** Tests: drop the singleton. */
export function resetDefaultRegistry() { defaultRegistry = null; }

// =====================================================================================================
// dispatcher

export class EffectDispatcher {
  /**
   * @param {import('./Match.js').Match} m
   * @param {MetaRegistry} registry
   */
  constructor(m, registry) {
    this.m = m;
    this.registry = registry;
    this.depth = 0;
    this.errors = 0;
    this._errKeys = new Set();
    /** `${key}.${hook}: message` → { count, stack } (diagnostics, tools/matchrun.mjs --errors) */
    this.errorsByKey = new Map();
  }

  _report(key, hook, e) {
    if (this.preview) return;
    this.errors++;
    const msg = `${key}.${hook}: ${e && e.message ? e.message : e}`;
    const rec = this.errorsByKey.get(msg);
    if (rec) rec.count++;
    else if (this.errorsByKey.size < 500) this.errorsByKey.set(msg, { count: 1, stack: e && e.stack ? String(e.stack) : null });
    if (this._errKeys.has(msg)) return;
    this._errKeys.add(msg);
    if (this._errKeys.size > 500) this._errKeys.clear();
    this.m.log.error?.(`[match ${this.m.roomCode}] meta handler error ${msg}`, e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : '');
  }

  _allowScript(handler, hook) {
    const pluginId = extensionMetaOwner(handler);
    if (pluginId && this.scriptRound !== this.m.round) {
      this.scriptRound = this.m.round;
      // [ASSUMED] Prep shares one deterministic per-plugin counter per round across all seats.
      this.scriptBudget = {units:[], _handlerError:(label,unit,e) => this._report(label,hook,e)};
    }
    return !pluginId || charge(this.scriptBudget,null,pluginId);
  }

  _call(ps, key, handler, hook, source, ev, repeat = 1) {
    const fn = typeof handler[hook] === 'function' ? handler[hook] : source.kind === 'garrison' && typeof handler.run === 'function' ? handler.run : null;
    if (!fn) return;
    let ctx;
    if (this.preview) {
      try { ctx = makeCtx(this.m, ps, source, hook, ev, this.preview); }
      catch (e) { this._report(key, hook, e); return; }
    } else ctx = makeCtx(this.m, ps, source, hook, ev);
    for (let i = 0; i < repeat; i++) {
      if (!this._allowScript(handler,hook)) break;
      try { fn.call(handler, ctx, ev); } catch (e) { this._report(key, hook, e); }
    }
  }

  /** 获得时 multiplier from 投资人 (investShip): ×2 while active, ×3 at ≥ 100 layers (research 02 §3.17). */
  investRepeat(ps) {
    const b = ps.bonds && ps.bonds.investShip;
    if (!b || !b.active) return 1;
    const bond = this.m.gd.bond('investShip');
    const bb = bond && bond.bb ? bond.bb : {};
    // data: bb.count 2 ("每次触发2次"), layerMilestones [{ layer: 100 }] ("<达到100层>…每次触发3次")
    const base = Number.isInteger(bb.count) && bb.count > 1 ? bb.count : 2;
    const ms = bond && Array.isArray(bond.layerMilestones) ? bond.layerMilestones.find((x) => x && Number(x.layer) > 0) : null;
    const hi = ms ? Number(ms.layer) : Number.isFinite(bb.layer) && bb.layer > 0 ? bb.layer : 100;
    return b.layers >= hi ? base + 1 : base;
  }

  /**
   * Dispatch a hook for one player. `ev` is passed to every handler (mutable: onPrice writes ev.price, onSold
   * ev.gain, onBattleStart ev.input, …) and returned.
   */
  dispatch(ps, hook, ev = {}, { quiet = false, skipKey = null } = {}) {
    if (ev.preview && !this.preview) {
      // Fresh dispatcher per preview: scripts share a local budget, and errors never enter the match diagnostics.
      // Clone the entire event, including nested effect data and spawn mods, before giving it to any handler.
      const isolated = new EffectDispatcher(this.m, this.registry);
      isolated.preview = { rng: this.m.rngMeta.clone(), data: new Map(), players: new Map([[ps.playerId, ps]]) };
      const result = isolated.dispatch(ps, hook, structuredClone(ev), { quiet: true, skipKey });
      Object.assign(ev, result);
      return ev;
    }
    if (!ps || this.depth >= MAX_DEPTH) {
      if (ps && !quiet) this.m.log.warn?.(`[match ${this.m.roomCode}] meta dispatch depth limit (${hook})`);
      return ev;
    }
    this.depth++;
    // An item granted while 休整期结束 is on the stack (this hook, or onGain re-entering it — 维多利亚 pays the next
    // milestone from the grant's onGain) is stowed and not merged until the next prep start. [ASSUMED] every such
    // item, not only the 战栗维式重锤 (owner's decision 2026-10-04: "an item that arrives at 休整期结束").
    const deferItems = hook === 'onPrepEnd';
    if (deferItems) ps._deferItemMerge = (ps._deferItemMerge || 0) + 1;
    try {
      const reg = this.registry;
      // onRefresh: the board / hand chess as they stood when the refresh happened, taken before any handler runs — a
      // chess gained during this dispatch (贾维's gift on the 6th refresh, the elite its copy completes) was not there
      // when it happened: its 刷新时 特质 waits for the next manual refresh (拉普兰德's "本回合首次主动刷新", PR #196);
      // the copies that elite consumed were there, and still fire (GitHub #627)
      const refreshed = hook === 'onRefresh' ? refreshPieces(ps) : null;
      // 0. onPrice: the priced chess's own 特质 first — 购买价格为N defines the price every other modifier acts on
      if (hook === 'onPrice') this._garrisons(ps, hook, ev);
      // 1. globals
      for (const [key, h] of reg.globals()) this._call(ps, key, h, hook, { kind: 'global', key }, ev);
      // 2. band
      if (ps.bandId) {
        const key = `band:${ps.bandId}`;
        const h = commandMetaHandler(ps) ?? reg.get(key) ?? reg.get(`band:${this.m.gd.band(ps.bandId)?.effectRef}`);
        if (h) this._call(ps, key, h, hook, { kind: 'band', key, bandId: ps.bandId, band: this.m.gd.band(ps.bandId) }, ev);
      }
      // 3. bonds
      for (const bondId of this.m.gd.bondIds) {
        const key = `bond:${bondId}`;
        const h = reg.get(key);
        if (h) this._call(ps, key, h, hook, { kind: 'bond', key, bondId, bond: ps.bonds[bondId] ?? null }, ev);
      }
      dispatchOperatorTraits(this, ps, hook, ev);
      // 4. garrisons (onPrice: already run as step 0)
      if (hook !== 'onPrice') this._garrisons(ps, hook, ev, refreshed);
      // 5. equipped items (not for the item-specific hooks): every [holder, item] pair of the owned chess, taken before
      // the first item runs; each runs only while still equipped on its still-owned holder — handlers move / destroy
      // pieces (header). Taking the pairs per holder as the walk reached it ran an item equipped meanwhile onto a later
      // holder, and twice an item moved from a holder already walked to a later one.
      if (hook !== 'onEquip' && hook !== 'onArt' && hook !== 'onDestroy') {
        const pairs = [];
        for (const holder of ownedChess(ps)) for (const it of holder.items || []) pairs.push([holder, it]);
        for (const [holder, it] of pairs) {
          const key = `item:${itemKey(this.m.gd.item(it.id)?.effectRef ?? it.id)}`;
          const h = reg.get(key);
          if (h && stillEquipped(ps, holder, it)) this._call(ps, key, h, hook, { kind: 'item', key, piece: it, holder, item: this.m.gd.item(it.id) }, ev);
        }
      }
      // 6. persistent effects
      for (const ref of ps.effects.slice()) {
        if (!ref || typeof ref.key !== 'string' || ref.key === skipKey) continue;
        const h = reg.get(ref.key);
        if (h) this._call(ps, ref.key, h, hook, { kind: 'effect', key: ref.key, ref }, ev);
      }
    } finally {
      if (deferItems) ps._deferItemMerge--;
      this.depth--;
    }
    return ev;
  }

  /**
   * `hook` for an ELIMINATED player (Match.startRound: onRoundStart): only its persistent effects whose handler sets
   * `afterElimination: true` run — 信标's gift still reaches the teammate when its sender is out (builtinMeta.js
   * builtin_gift, GitHub #86). Nothing else of an eliminated player is dispatched.
   */
  dispatchEliminated(ps, hook, ev = {}) {
    if (!ps || ps.alive || this.depth >= MAX_DEPTH) return ev;
    this.depth++;
    try {
      for (const ref of ps.effects.slice()) {
        if (!ref || typeof ref.key !== 'string') continue;
        const h = this.registry.get(ref.key);
        if (h && h.afterElimination === true) this._call(ps, ref.key, h, hook, { kind: 'effect', key: ref.key, ref }, ev);
      }
    } finally {
      this.depth--;
    }
    return ev;
  }

  /** Hooks a garrison handler runs on: its eventType's hook, or what `handler.garrisonHooks(garrison)` returns. */
  _garrisonHooks(h, g) {
    if (typeof h.garrisonHooks === 'function') {
      try {
        const list = h.garrisonHooks(g);
        if (Array.isArray(list) && list.length) return list;
      } catch (e) { this._report(`garrison:${g.effectKey}`, 'garrisonHooks', e); }
    }
    return [GARRISON_HOOK[g.eventType]];
  }

  /**
   * Run the owned chess's garrisons of `hook`. `refreshed` (onRefresh): the board / hand chess taken when the dispatch
   * began (refreshPieces) — each runs if it is still on the board or in the hand (where it stands now), or, consumed by
   * a merge during this dispatch (`mergedInto`: 贾维's gift completing the elite), where it stood — it witnessed the
   * refresh (GitHub #627: two 拉普兰德 merged by the round's first refresh still add their layers); a chess gained
   * meanwhile does not run, nor one that left otherwise (sold, moved to the 临时整备区).
   */
  _garrisons(ps, hook, ev, refreshed = null) {
    const gd = ps.gd || this.m.gd;
    const run = (piece, where) => {
      const rec = gd.chess(piece.id);
      if (!rec || !Array.isArray(rec.garrisonIds)) return;
      for (const gid of rec.garrisonIds) {
        const g = gd.garrison(gid);
        if (!g) continue;
        const key = `garrison:${g.effectKey}`;
        const h = this.registry.get(key);
        if (!h || !this._garrisonHooks(h, g).includes(hook)) continue;
        if (where === 'hand' && g.bbStr && g.bbStr.conditionkey === 'character_target_inboard') continue;
        const repeat = hook === 'onGain' ? this.investRepeat(ps) : 1;
        this._call(ps, key, h, hook, { kind: 'garrison', key, piece, garrisonId: gid, garrison: g, bb: g.bb || {}, bbStr: g.bbStr || {}, where }, ev, repeat);
      }
    };
    if (hook === 'onGain' || hook === 'onSold') {
      if (ev && ev.piece && ev.piece.kind === 'chess') run(ev.piece, hook === 'onGain' ? 'gained' : 'sold');
      return;
    }
    if (hook === 'onPrice') {
      if (ev && ev.slot && ev.slot.kind === 'chess') run({ uid: 0, kind: 'chess', id: ev.slot.id, items: [] }, 'shop');
      return;
    }
    if (hook !== 'onPrepStart' && hook !== 'onRoundStart' && hook !== 'onPrepEnd' && hook !== 'onRefresh' && hook !== 'onBattleResult') return;
    if (refreshed) {
      for (const { piece, area } of refreshed) {
        const loc = ps.find(piece.uid);
        if (loc && loc.piece === piece && (loc.area === 'board' || loc.area === 'hand')) run(piece, loc.area);
        else if (!loc && piece.mergedInto != null) run(piece, area);
      }
      return;
    }
    for (const { piece } of boardOrder(ps.board)) if (piece.kind === 'chess') run(piece, 'board');
    for (const p of ps.hand) if (p && p.kind === 'chess') run(p, 'hand');
  }

  /**
   * Run the garrisons of `piece` whose eventType is `eventType` as if that event happened now (ctx.triggerGarrisons).
   * `asPiece` runs them with another piece as `ctx.source.piece` (特质 "与其相同" copies). 投资人 still multiplies
   * SERVER_GAIN. SERVER_PRICE cannot be triggered. Returns the number of garrison handlers run.
   */
  triggerGarrisons(ps, piece, eventType, { asPiece = null, triggeredBy = null } = {}) {
    const gd = ps.gd || this.m.gd;
    const hook = eventType === 'SERVER_PRICE' ? null : GARRISON_HOOK[eventType];
    const rec = piece && piece.kind === 'chess' ? gd.chess(piece.id) : null;
    if (!hook || !rec || !Array.isArray(rec.garrisonIds) || this.depth >= MAX_DEPTH) return 0;
    const self = asPiece || piece;
    let n = 0;
    this.depth++;
    try {
      for (const gid of rec.garrisonIds) {
        const g = gd.garrison(gid);
        if (!g || g.eventType !== eventType) continue;
        const key = `garrison:${g.effectKey}`;
        const h = g.operatorTrait && eventType === 'SERVER_GAIN'
          ? operatorTraitHandler(g.operatorTrait, hook) : this.registry.get(key);
        if (!h) continue;
        const ev = hook === 'onGain' ? { piece: self, kind: 'chess', source: 'trigger' }
          : hook === 'onSold' ? { piece: self, gain: 0 }
          : hook === 'onRefresh' ? { slots: ps.shop.slots, free: true, price: 0, trigger: true }
          : { round: this.m.round, trigger: true };
        const repeat = hook === 'onGain' ? this.investRepeat(ps) : 1;
        const loc = ps.find(self.uid);
        const where = loc ? (loc.area === 'board' ? 'board' : loc.area) : 'trigger';
        this._call(ps, key, h, hook, { kind: 'garrison', key, piece: self, copiedFrom: asPiece ? piece : null,
          garrisonId: gid, garrison: g, bb: g.bb || {}, bbStr: g.bbStr || {}, where, trigger: true, triggeredBy }, ev, repeat);
        n++;
      }
    } finally {
      this.depth--;
    }
    return n;
  }

  /** Item-specific hook (onEquip / onArt / onDestroy) for one item piece. */
  dispatchItem(ps, item, holder, hook, ev) {
    if (!item || this.depth >= MAX_DEPTH) return ev;
    const key = `item:${itemKey(this.m.gd.item(item.id)?.effectRef ?? item.id)}`;
    const h = this.registry.get(key);
    if (!h) return ev;
    this.depth++;
    try {
      this._call(ps, key, h, hook, { kind: 'item', key, piece: item, holder, item: this.m.gd.item(item.id) }, ev);
    } finally {
      this.depth--;
    }
    return ev;
  }

  /** Run one registry handler directly (choice cards). Returns true when a handler existed. */
  runKey(ps, key, hook, source, ev) {
    const h = this.registry.get(key);
    if (!h) return false;
    const fn = typeof h[hook] === 'function' ? h[hook] : typeof h.run === 'function' ? h.run : null;
    if (!fn) return false;
    if (this.depth >= MAX_DEPTH) return true;
    this.depth++;
    try {
      const ctx = makeCtx(this.m, ps, { ...source, key }, hook, ev);
      try { if (this._allowScript(h,hook)) fn.call(h, ctx, ev); } catch (e) { this._report(key, hook, e); }
    } finally {
      this.depth--;
    }
    return true;
  }
}

function ownedChess(ps) {
  const out = [];
  for (const { piece } of boardOrder(ps.board)) if (piece.kind === 'chess') out.push(piece);
  for (const p of ps.hand) if (p && p.kind === 'chess') out.push(p);
  for (const p of ps.temp) if (p && p.kind === 'chess') out.push(p);
  return out;
}

/** The board chess (reading order) then the hand chess, with where each stood — the pieces whose 刷新时 特质 a refresh runs (onRefresh). */
function refreshPieces(ps) {
  const out = [];
  for (const { piece } of boardOrder(ps.board)) if (piece.kind === 'chess') out.push({ piece, area: 'board' });
  for (const p of ps.hand) if (p && p.kind === 'chess') out.push({ piece: p, area: 'hand' });
  return out;
}

/** Dispatch step 5: is `it` still equipped on `holder`, and `holder` still an owned chess of `ps`? */
function stillEquipped(ps, holder, it) {
  if (!Array.isArray(holder.items) || !holder.items.includes(it)) return false;
  const loc = ps.find(holder.uid);
  return !!loc && loc.piece === holder;
}

// =====================================================================================================
// handler context — the ONLY way content mutates player state (see docs/META.md)

const finiteInt = (n) => (Number.isFinite(n) ? Math.trunc(n) : 0);

/**
 * What a pick-one offer made by an effect is called on the shop bar (m.private shop.rewardOffer.label; player report #6
 * after 0.1.0 — 凯瑟琳's three items came under the promotion reward's 晋升奖励 header): a strategy's effect name
 * (定向投放, 见者有份), an item's name (寻呼模块, 信标), the operator whose 特质 it is (松果), else null.
 * @param {import('./gamedata.js').GameData} gd
 * @param {object} source the dispatch source (kind band / item / garrison …)
 * @returns {string|null}
 */
export function offerLabel(gd, source) {
  if (!source || typeof source !== 'object') return null;
  if (source.kind === 'band') { const b = source.band || gd.band(source.bandId); return (b && (b.effectName || b.name)) || null; }
  if (source.kind === 'item') { const it = source.item || (source.piece ? gd.item(source.piece.id) : null); return (it && it.name) || null; }
  if (source.kind === 'garrison' && source.piece) { const c = gd.chess(source.piece.id); return (c && c.name) || null; }
  return null;
}

/** Who a grantChess toast names: the same speaker as an offer label, or the choice card's name. */
function grantSpeaker(gd, source) {
  return offerLabel(gd, source) || (source && source.kind === 'choice' && source.card && source.card.name) || '';
}

/**
 * @param {import('./Match.js').Match} m
 * @param {import('./PlayerState.js').PlayerState} ps
 * @param {object} source
 * @param {string} hook
 * @param {object|null} [ev] the event being dispatched (onPrice: ctx.modifyPrice / ctx.setPrice edit ev.price)
 */
export function makeCtx(m, ps, source, hook, ev = null, preview = null) {
  // the player's view of the data: its slotted 自选 slots are its operators (0.2.0, player/diy.js) — chessRecord,
  // pieceBonds, a strategy's / 特质's bond and tier reads see the operator; the match's GameData for everyone else
  const gd = ps.gd || m.gd;
  const rng = preview?.rng ?? m.rngMeta;
  // The roll helpers only read pools/data; shadow their RNG receiver without replacing the live match stream.
  const rolls = preview ? Object.assign(Object.create(m), { rngMeta: rng }) : m;
  const view = (p) => (p ? ps.pieceView(p) : null);
  // the piece whose per-round counters a handler reads: an owned one, or the handler's own source copy that a merge
  // consumed during this refresh dispatch — it still witnessed the refresh (EffectDispatcher._garrisons, GitHub #627)
  const counted = (uid) => {
    const l = ps.find(uid);
    if (l) return l.piece;
    const p = source && source.piece;
    return p && p.uid === uid && p.mergedInto != null ? p : null;
  };
  const ctx = {
    hook,
    source,
    playerId: ps.playerId,
    seat: ps.seat,
    name: ps.name,
    get round() { return m.round; },
    get phase() { return m.phase; },
    modeId: m.modeId,
    difficulty: m.difficulty,
    isSolo: m.isSolo,
    isCoop: !m.isSolo,
    data: gd.raw,
    gd,
    rng,
    /**
     * A uint32 derived from the match seed and `salt`: the same for every player, dispatch and preview, consuming no
     * stream — for a draw that every player of a round must share (鸭爵's swaps, GitHub #839: createRng(seedFor(…))).
     */
    seedFor: (salt) => deriveSeed(m.seed, `meta:${String(salt)}`),
    log: (msg) => m.log.info?.(`[meta ${m.roomCode}] ${ps.playerId}: ${msg}`),

    // ---- reads
    funds: () => ps.funds,
    lp: () => ps.lp,
    alive: () => ps.alive,
    bandId: () => ps.bandId,
    commandEffectId: ps.command?.currentEffectId ?? null,
    teamMedicGranted: () => m.teamMedicGranted(),
    shopLevel: () => ps.shop.level,
    bond: (id) => (ps.bonds[id] ? { ...ps.bonds[id] } : null),
    bonds: () => Object.fromEntries(Object.entries(ps.bonds).map(([k, v]) => [k, { ...v }])),
    bondActive: (id) => !!(ps.bonds[id] && ps.bonds[id].active),
    bondCount: (id) => (ps.bonds[id] ? ps.bonds[id].count : 0),
    layers: (id) => ps.layers[id] || 0,
    board: () => boardOrder(ps.board).map(({ r, c, piece }) => ps.pieceView(piece, [r, c])),
    hand: () => ps.hand.map(view),
    temp: () => ps.temp.map(view),
    /** View of an owned piece + `area` ('board'|'hand'|'temp'|'equipped'), `holderUid`, and `row`/`col` on the board. */
    piece: (uid) => {
      const l = ps.find(uid);
      if (!l) return null;
      const v = { ...(l.area === 'board' ? ps.pieceView(l.piece, parseKey(l.key)) : view(l.piece)), area: l.area, holderUid: l.holder ? l.holder.uid : null };
      if (l.area === 'hand' || l.area === 'temp') v.idx = l.idx;
      return v;
    },
    /**
     * Board piece standing on (row, col) (row/col included, and its `dir`), or null. "身前一格" of a piece is one step
     * along its facing: sim/dir.js frontOf(row, col, piece.dir) (content/support/meta.js frontPiece / behindPiece).
     */
    pieceAt: (row, col) => { const p = Number.isInteger(row) && Number.isInteger(col) ? ps.board.get(tileKey(row, col)) : null; return p ? ps.pieceView(p, [row, col]) : null; },
    chessRecord: (id) => gd.chess(id),
    /** Bonds a chess piece counts for: its own + those granted by 变形同构体 pairings. */
    pieceBonds: (uid, fallbackPiece = null) => {
      const piece = ps.find(uid)?.piece || (source?.piece?.uid === uid ? source.piece : null)
        || (fallbackPiece?.uid === uid ? fallbackPiece : null);
      return piece?.kind === 'chess' ? bondsOfPiece(gd, piece, ps.m?.rules) : [];
    },
    /** 特质 of a chess piece: [{ garrisonId, effectKey, eventType, bb, bbStr, desc }]. */
    garrisonsOf: (uid) => {
      const l = ps.find(uid);
      const rec = l && l.piece.kind === 'chess' ? gd.chess(l.piece.id) : null;
      if (!rec || !Array.isArray(rec.garrisonIds)) return [];
      return rec.garrisonIds.map((gid) => gd.garrison(gid)).filter(Boolean)
        .map((g) => ({ garrisonId: g.garrisonId, effectKey: g.effectKey, eventType: g.eventType, bb: g.bb || {}, bbStr: g.bbStr || {}, desc: g.desc || '' }));
    },
    stats: () => ({ ...ps.stats }),
    roundStats: () => ({ ...ps.round }),
    shopSlots: () => ps.shop.slots.map((s) => (s ? { kind: s.kind, id: s.id, basePrice: s.basePrice, sold: !!s.sold, frozen: !!s.frozen } : null)),

    // ---- counters (player scope, persistent)
    counter: (k) => (Number.isFinite(ps.counters[k]) ? ps.counters[k] : 0),
    setCounter: (k, v) => { if (typeof k === 'string' && Number.isFinite(v)) ps.counters[k] = v; return ps.counters[k] ?? 0; },
    incCounter: (k, n = 1) => { if (typeof k !== 'string' || !Number.isFinite(n)) return 0; ps.counters[k] = (Number.isFinite(ps.counters[k]) ? ps.counters[k] : 0) + n; return ps.counters[k]; },
    /** Per-piece counter of the current round (0 in a new round / for a new piece, an elite merged this round included —
     *  PlayerState.pieceRoundCount). */
    pieceCounter: (uid, k) => { const p = counted(uid); return p ? ps.pieceRoundCount(p, k) : 0; },
    incPieceCounter: (uid, k, n = 1) => { const p = counted(uid); return p ? ps.bumpPieceRoundCount(p, k, n) : 0; },

    // ---- economy
    addFunds: (n, reason = '') => ps.addFunds(finiteInt(n), { reason }),
    addPendingFunds: (n) => { const v = finiteInt(n); if (v > 0) { ps.pendingFunds += v; ps.dirty(); } return v > 0 ? v : 0; },
    spendFunds: (n) => { const v = finiteInt(n); if (!ps.spend(v)) return false; ps._afterSpend(v, 'effect'); return true; },
    grantFreeRefresh: (n = 1) => { const v = finiteInt(n); if (v > 0) { ps.shop.freeRefreshes += v; ps.dirty(); } return ps.shop.freeRefreshes; },
    /**
     * One special-refresh charge: the next manual refresh shows `count` chess of `bond`. The round start and a 指挥
     * refresh pass `skipBondRefresh` and do not spend it (the latter [ASSUMED]: the shown row is the command's own
     * picks). Absent until a garrison grants it.
     */
    grantBondRefresh: (bond, count) => {
      const n = finiteInt(count);
      if (!(n > 0) || typeof bond !== 'string' || !gd.bond(bond)) return 0;
      if (!Array.isArray(ps.shop.bondRefresh)) ps.shop.bondRefresh = [];
      ps.shop.bondRefresh.push({ bond, count: n });
      return n;
    },
    /**
     * This roll is a special refresh (the slots panel plays whole_card_refresh_special). Used by a band's
     * onRefresh path that rewrites the row itself (佩佩: the charge is armed on level-up and spent by
     * the next manual refresh); the bondRefresh path marks it in rollShop instead. Spending a 佩佩 charge
     * decrements the armed count by one: a second armed charge (the next 2/4/6 upgrade before a refresh)
     * stays pending, so the button keeps its special state.
     */
    markSpecialRefresh: () => {
      ps.shop.specialRefresh = true;
      const charges = Number(ps.shop.specialRefreshCharges) || 0;
      if (charges > 0) ps.shop.specialRefreshCharges = charges - 1;
      ps.dirty();
      return true;
    },
    /**
     * Arm one special refresh WITHOUT rolling: the charge waits for the next roll, but the shop draws the
     * refresh button's special state right away (C# ctrl `_specToggle`; the roll marker `isSpecialRecruit`
     * only exists once that roll happens). 佩佩's 博学多通 uses this so 「至2、4和6级后，获得1次特殊刷新」
     * lights the button on the upgrade itself, not on the next manual refresh. Counted, because the upgrades
     * can arrive faster than the refreshes (两连升级 with no roll in between = two pending charges).
     * @returns {number} the charges now pending
     */
    armSpecialRefresh: () => {
      ps.shop.specialRefreshCharges = (Number(ps.shop.specialRefreshCharges) || 0) + 1;
      ps.dirty();
      return ps.shop.specialRefreshCharges;
    },
    /** Resolved sell price of an owned piece (an effect override, else the table). */
    sellPrice: (uid) => {
      const loc = ps.find(uid);
      if (loc && loc.piece) return ps.sellPriceOf(loc.piece);
      if (source?.piece && source.piece.uid === uid) return ps.sellPriceOf(source.piece);
      return 0;
    },
    /** Temporary bond layers copied onto the player for this settle only (规程). 0 when absent. */
    tempLayers: (bondId) => {
      const n = ps.tempLayers && ps.tempLayers[bondId];
      return typeof n === 'number' && n > 0 ? Math.floor(n) : 0;
    },
    /** Take up to `n` temporary layers of `bondId`. Returns how many were taken. */
    convertTempLayers: (bondId, n) => {
      if (!ps.tempLayers || typeof bondId !== 'string' || !bondId) return 0;
      const have = ps.tempLayers[bondId];
      if (!(typeof have === 'number' && have > 0) || !(n > 0) || !Number.isFinite(n)) return 0;
      const take = Math.min(Math.floor(have), Math.floor(n));
      if (!(take > 0)) return 0;
      const left = have - take;
      if (left > 0) ps.tempLayers[bondId] = left;
      else delete ps.tempLayers[bondId];
      return take;
    },

    // ---- prices (onPrice only; the same as writing ev.price)
    modifyPrice: (delta) => { if (hook === 'onPrice' && ev && Number.isFinite(delta)) ev.price = Math.max(0, (Number(ev.price) || 0) + delta); return ev ? ev.price : null; },
    setPrice: (v) => { if (hook === 'onPrice' && ev && Number.isFinite(v)) ev.price = Math.max(0, v); return ev ? ev.price : null; },

    // ---- layers
    addLayers: (bondId, n, opts = {}) => ps.addLayers(bondId, n, { requireActive: !!opts.requireActive, reason: opts.reason || source.key || '' }),

    // ---- pieces
    grantChess: (chessId, opts = {}) => {
      if (!ps.alive) return null;
      let id = chessId;
      if (opts.golden) id = gd.goldenIdOf(chessId) || chessId;
      if (!gd.chess(id)) return null;
      const base = gd.baseIdOf(id);
      // "some effects fail when the cap is hit" (research 06 §7): by default a chess of the pool needs a free copy (a
      // 自选 piece: one of the player's own stock — player/diy.js poolOf)
      const pool = typeof ps.poolOf === 'function' ? ps.poolOf(base) : m.pool;
      if (opts.requirePool !== false && pool.has(base) && pool.left(base) < 1) return null;
      const p = ps.acquireChess(id, { source: opts.source || source.key || 'effect', toTemp: !!opts.toTemp, fromPool: opts.fromPool !== false });
      // 「歌蕾蒂娅：获得斯卡蒂」 — every silent grantChess (a 特质, 余 SERVER_MOST_BOND, a band, an item, a choice).
      // opts.toast === false skips it. A caller that already says the same thing should pass that.
      if (p && opts.toast !== false) {
        const got = gd.chess(p.id);
        const name = got && got.name;
        if (name) {
          const who = grantSpeaker(gd, source);
          m.toast(ps, 'info', who ? msg('{who}：获得{name}', { who: dn(who), name: dn(name) }) : msg('获得{name}', { name: dn(name) }));
        }
      }
      return p ? view(p) : null;
    },
    grantItem: (itemId, opts = {}) => {
      if (!ps.alive || !gd.item(itemId)) return null;
      const p = ps.acquireItem(itemId, {
        source: opts.source || source.key || 'effect',
        toTemp: !!opts.toTemp,
        deferMerge: ps._deferItemMerge > 0,
        requirePool: opts.requirePool !== false,
      });
      return p ? view(p) : null;
    },
    /**
     * Random chess id from the shared pool (copy-weighted) — and the player's own 自选 stock (player/diy.js
     * diyStockEntries, 0.2.0: 「自选干员放入后模拟中的补给池随机范围也将被相应扩大」). opts: { maxTier, tier, bond, filter(id) };
     * bonds are read through the player's data view (a slotted slot: its operator's).
     */
    rollChess: (opts = {}) => {
      const f = (id) => {
        if (opts.bond) { const c = gd.chess(id); if (!c || !Array.isArray(c.bonds) || !c.bonds.includes(opts.bond)) return false; }
        return typeof opts.filter === 'function' ? !!opts.filter(id) : true;
      };
      let extra = typeof ps.diyStockEntries === 'function' ? ps.diyStockEntries() : null;
      if (Array.isArray(opts.tierExemptChess) && opts.tierExemptChess.length) {
        const exempt = [];
        // Only explicitly marked, non-shop normal forms may bypass a shop-level gate. Callers name the eligible copy.
        // [ASSUMED] For mixed candidates, use the existing per-tier copy weight; no official weights are published.
        for (const id of new Set(opts.tierExemptChess)) {
          const rec = gd.chess(id);
          if (rec?.recruitTierExempt !== true || !rec.isHidden || rec.isGolden || rec.isDiy || m.pool.has(id) || m.chessExcluded(rec)) continue;
          exempt.push([id, { tier: gd.tierOf(id), left: gd.poolCopies(id), tierExempt: true }]);
        }
        if (exempt.length) extra = [...(extra || []), ...exempt];
      }
      return m.pool.roll(rng, { maxTier: Number.isInteger(opts.maxTier) ? opts.maxTier : 6, tier: Number.isInteger(opts.tier) ? opts.tier : null, filter: f, extra, ignoreCounts: opts.ignoreCounts === true });
    },
    rollItem: (opts = {}) => rolls.rollItemId(opts),
    /**
     * Roll a choices.json pool: equip pools → { kind: 'item', id }; chess pools (items / weighted / shopEligible with
     * tier, minTier, bond, golden) → { kind: 'chess', id, golden } (a pool chess needs a free copy). null when empty.
     */
    rollPool: (poolId, opts = {}) => rolls.rollPool(poolId, {
      shopLevel: ps.shop.level,
      // a shared-pool draw also takes the player's 自选 stock, its bonds read through the player's view (rollChess)
      extra: typeof ps.diyStockEntries === 'function' ? ps.diyStockEntries() : null, chessOf: (id) => gd.chess(id),
      ...opts,
    }),
    /**
     * Run another owned chess's 特质 of `eventType` now (SERVER_GAIN / SERVER_PREP_START / SERVER_PREP_FIN /
     * SERVER_CHESS_SOLD / SERVER_REFRESH_SHOP). opts.asUid: run them as if they belonged to that piece. Returns the
     * number of handlers run (nesting is depth-capped).
     */
    triggerGarrisons: (uid, eventType, opts = {}) => {
      const l = ps.find(uid);
      if (!l || l.piece.kind !== 'chess' || typeof eventType !== 'string') return 0;
      const as = opts.asUid != null ? ps.find(opts.asUid) : null;
      if (opts.asUid != null && (!as || as.piece.kind !== 'chess')) return 0;
      return m.dispatcher.triggerGarrisons(ps, l.piece, eventType, { asPiece: as ? as.piece : null, triggeredBy: source.key || null });
    },
    promote: (uid) => { const l = ps.find(uid); return l ? ps.promote(l.piece) : false; },
    /** 突变细胞's transformation: destroy a chess piece wherever it stands (its equipment returns to the hand first), then
     *  gain `chessId` like any gained operator — hand, overflow temp, a completed merge as usual
     *  (PlayerState.transformChess). Returns the gained piece's view (the elite after a merge) or null. */
    transform: (uid, chessId) => { const l = ps.find(uid); if (!l || l.piece.kind !== 'chess') return null; const p = ps.transformChess(l.piece, chessId); return p ? view(p) : null; },
    /** Normal item piece → its golden version in place. */
    upgradeItem: (uid) => { const l = ps.find(uid); return l && l.piece.kind === 'item' ? ps.upgradeItem(l.piece) : false; },
    /** Forced equipment return by a trait/effect: keep the instance and allow overflow, independent of manual unequip. */
    unequipDirect: (uid) => {
      const loc = ps.find(uid);
      if (!loc || loc.piece.kind !== 'item' || loc.area !== 'equipped') return false;
      ps._detach(loc);
      if (!ps.stow(loc.piece, { allowTemp: true })) {
        ps._attach(loc.holder, loc.piece);
        return false;
      }
      ps.recompute();
      return true;
    },
    /** Attach an owned hand/temp item to an owned chess without equip effects (copies, restores). */
    equipDirect: (itemUid, chessUid) => {
      const il = ps.find(itemUid);
      const cl = ps.find(chessUid);
      if (!il || il.piece.kind !== 'item' || il.area === 'equipped' || !cl || cl.piece.kind !== 'chess' || cl.area === 'equipped') return false;
      ps._detach(il);
      ps._attach(cl.piece, il.piece);
      ps.checkItemMerges();
      ps.recompute();
      return true;
    },
    destroyPiece: (uid) => {
      const l = ps.find(uid);
      if (!l) return false;
      ps._detach(l);
      if (l.piece.kind === 'chess') {
        ps.removeTokensOf(l.piece.uid);
        const lost = [];
        for (const it of l.piece.items || []) {
          if (!ps.stow(it, { allowTemp: true })) lost.push(it);
        }
        l.piece.items = [];
        ps.returnCopies(l.piece);
        ps.checkItemMerges(); // the returned equipment auto-merges like any gain
        for (const it of lost) ps.releaseItemStock(it);
      } else if (l.piece.kind === 'item') ps.releaseItemStock(l.piece);
      ps.recompute();
      return true;
    },
    /** Queue a free pick-one offer of chess (shop.rewardOffer; `label` defaults to offerLabel(source), the bar's header). */
    offerChess: (ids, opts = {}) => !!ps.pushRewardOffer(opts.source || source.key || 'effect', { ids, tier: opts.tier ?? null, label: opts.label ?? offerLabel(gd, source), picks: opts.picks }),
    /** Queue a free offer of items (shop.rewardOffer with slots of kind 'item'). `picks` > 1 keeps the offer open. */
    offerItems: (ids, opts = {}) => !!ps.pushItemOffer(ids, { source: opts.source || source.key || 'effect', tier: opts.tier ?? null, label: opts.label ?? offerLabel(gd, source), picks: opts.picks }),
    setShopSlot: (i, slot) => {
      if (!Number.isInteger(i) || i < 0 || i >= ps.shop.slots.length) return false;
      if (slot == null) { ps.shop.slots[i] = null; ps.dirty(); return true; }
      const kind = slot.kind === 'item' ? 'item' : 'chess';
      if (kind === 'chess' ? !gd.chess(slot.id) || m.chessExcluded(gd.chess(slot.id)) : !gd.item(slot.id)) return false;
      const basePrice = Number.isFinite(slot.price) ? Math.max(0, Math.trunc(slot.price)) : kind === 'chess' ? gd.chessPrice(slot.id) : gd.itemPrice(slot.id);
      // a card put in while the whole shop is frozen is frozen too, as a reroll marks it (economy.js): the lock shows the
      // shop locked, and 巫恋's 售出 swap left an unfrozen card under it that the combat start then cleared (community
      // report via the owner, 2026-11-14, §37.205). An explicit `frozen` still wins.
      const frozen = slot.frozen != null ? !!slot.frozen : !!ps.shop.frozen;
      ps.shop.slots[i] = { kind, id: slot.id, basePrice, frozen, sold: false };
      ps.dirty();
      return true;
    },
    addDeployCap: (n) => { const v = finiteInt(n); ps.deployCapBonus += v; ps.dirty(); return ps.deployCap; },
    setDeployCapAtLeast: (n) => { const v = finiteInt(n); if (v > ps.deployCapMin) { ps.deployCapMin = Math.min(v, 12); ps.dirty(); } return ps.deployCap; },
    setBondCountBonus: (bondId, n) => { if (gd.bond(bondId) && Number.isInteger(n)) { ps.bondCountBonus[bondId] = n; ps.recompute(); } },
    setDeviceActive: (alias, on) => { if (typeof alias === 'string') { ps.deviceOverrides[alias] = !!on; ps.invalidateDeployMap(); ps.dirty(); } },
    setTileOverride: (r, c, cls) => { if (Number.isInteger(r) && Number.isInteger(c) && ['melee', 'ranged', 'none'].includes(cls)) { ps.tileOverrides[`${r},${c}`] = cls; ps.invalidateDeployMap(); ps.dirty(); } },

    // ---- effects (EffectRef: { id, key?, name, desc, iconKind, iconId, counter?, battle?, params?, data?, hidden? })
    addEffect: (ref) => {
      if (!ref || typeof ref.id !== 'string') return null;
      const existing = ps.effects.find((e) => e.id === ref.id);
      if (existing) { Object.assign(existing, ref); ps.dirty(); return existing; }
      const e = { iconKind: 'choice', battle: true, ...ref };
      ps.effects.push(e);
      ps.dirty();
      return e;
    },
    removeEffect: (id) => { const i = ps.effects.findIndex((e) => e.id === id); if (i < 0) return false; ps.effects.splice(i, 1); ps.dirty(); return true; },
    effect: (id) => ps.effects.find((e) => e.id === id) ?? null,
    setEffectCounter: (id, v) => { const e = ps.effects.find((x) => x.id === id); if (!e) return false; e.counter = v; ps.dirty(); return true; },

    // ---- bounties / choices
    addBounty: (card) => m.addBounty(ps, card),
    offerBountyChoice: (cards, sourceItemId) => m.offerBountyChoice(ps, cards, sourceItemId),
    openSkillChangeDraft: choiceId => openSkillChangeDraft(ps, choiceId, ctx),

    // ---- messaging
    // a string or a shared/i18n.js msg(msgid, params)
    toast: (text, kind = 'info') => m.toast(ps, kind, text && typeof text === 'object' ? text : String(text)),
    ticker: (text) => m.tickerText(text && typeof text === 'object' ? text : String(text)),
    /**
     * CHAR_GIFT broadcast to this player: "{0}博士给你赠送了{1}" — named as this player sees the gift (a chess it fields as
     * its 补位 stand-in by the stand-in's name: 0.2.0, the owner's recall of the official mode, 2026-10-06).
     */
    giftTicker: (fromName, chessId, fromPlayerId = null) => {
      const c = gd.chess(chessId);
      const shown = c && typeof ps.fieldRecord === 'function' ? ps.fieldRecord(c) || c : c;
      m.tickerFor('CHAR_GIFT', [String(fromName), shown ? shown.name : String(chessId)], { to: ps.playerId });
      // the recipient bot thanks the sender when the gift was a real player's CHAR_GIFT (enabled by default; SP_BOT_EMOTES=0 silences it)
      onGiftTicker(m, ps, fromPlayerId);
    },

    // ---- team
    teammates: () => m.alivePlayers().filter((p) => p !== ps).map((p) => makeCtx(m, p, source, hook, null)),
    player: (playerId) => { const p = m.players.get(playerId); return p && p.alive ? makeCtx(m, p, source, hook, null) : null; },
  };
  if (!preview) return ctx;
  const forPlayer = (p) => makeCtx(m, preview.players.get(p.playerId) || p, source, hook, null, preview);
  return previewContext(ctx, preview, {
    teammates: () => m.alivePlayers().filter((p) => p.playerId !== ps.playerId).map(forPlayer),
    player: (id) => { const p = m.players.get(id); return p?.alive ? forPlayer(p) : null; },
  });
}
