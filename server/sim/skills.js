// server/sim/skills.js — skill runtime: SP, charges, trigger rules, kinds, SkillSpec interpretation (DESIGN §5.6).
//
// SP types: 'time' (+spRecovery/s), 'attack' (+1 per attack), 'hurt' (+1 per hit taken), 'none'.
// No SP gain while a duration/ammo/toggle skill is active, or while the unit has the noSp flag (阻回: no SP gain of any
// kind — time, attack, hurt or granted). A stunned / frozen / levitated unit (canAct false) neither attacks nor casts, but
// its time SP keeps recovering (PRTS: only 阻回 pauses the SP cooldown; 晕眩 does not — community report #18).
// Charges (maxCharges > 1): SP fills to spCost → +1 charge (SP restarts) until charges == max (SP stays full).
// Trigger rules (the official 技能策略, PRTS 卫戍协议/帮助 §作战阶段 技能操作; data: tools/build-data.mjs resolveTrigger):
//   DEFAULT — the basic strategy: ready + about to attack/heal + enemy / injured ally in the INITIAL range (or blocked by
//   a melee unit) — or, checked every tick, an enemy inside one of the content trigger ranges added with
//   addTriggerRange: 海嗣, 流形, 谬因 S2's beam, the summons' areas a skill acts through (麦哲伦 S1, 令 S3, 电弧 S2 / S3 —
//   the owner's larger-range rule, 2026-10-06: kits/shared/summoner.js summonTriggerArea);
//   SKILL_RANGE — a MANUAL skill with a 技能范围 of its own: "不通过普通攻击/治疗触发技能，仅在技能范围内存在敌人（无视其
//   不可选中）时释放技能": any living enemy on the trigger grid (the skill range; stealthed / untargetable / flying ones
//   too), checked every tick, no attack needed. Kit option `trigger.allies` (+ `hpAtMost`, default 1): a healable,
//   injured ally of the grid whose HP ratio is at most that instead (an AUTO heal skill's own rule — 古米 S1 waits in
//   its heal mode until it has healed) — or a function (battle, unit) → boolean, the kit's own test of the allies
//   (暴雨 S1, whose patients 禁疗 does not exclude);
//   ACTIVE_RANGE — the owner's rule (2026-10-05, a deliberate deviation): a MANUAL skill on the basic strategy (深巡 S2's
//   DEFAULT deviation included) or on the SEARCH row (薄绿 S1, 玛恩纳 S2, 安洁莉娜 S3 …) whose attack range while it runs
//   strictly contains the unit's own range checks the DEFAULT condition on that larger range (trigger grid = the running
//   range, grown by the unit's permanent rangeExtend unless the skill ignores 攻击距离), every tick, no attack needed —
//   an enemy the unit can target there (or one it blocks), a heal skill an injured ally;
//   TAKE_DAMAGE (ready + just took a hit: 重装 "不受技能范围影响，受到伤害时释放技能"; the record's `trigger.onHit` adds this
//   to any other rule: the 规程 condition lists), SP_FULL/ALWAYS (as soon as ready),
//   CUSTOM_RANGE (enemy inside the custom trigger grid), SEARCH (an enemy inside the INITIAL range, checked every tick
//   without waiting for an attack: "不受基础策略影响，在初始攻击范围内存在敌人时释放技能" — not any enemy on the field,
//   which burnt the skill on enemies that had just spawned), GDGLOW_SKILL_2 ("全场存在可选目标时释放技能": a targetable
//   enemy anywhere on the field — for a heal skill an ally that needs healing — every tick), NEVER/MANUAL (never
//   auto-cast: the kit calls skill.activate() itself); any unknown rule falls back to DEFAULT. Units that never attack
//   (noAttack profiles) evaluate DEFAULT every tick instead. DEFAULT with `trigger.allies` (+ `hpAtMost`): the basic
//   rule AND such an ally on the trigger grid — the cast replaces the attack about to be made (塞雷娅 S1 "触发时会替换当
//   次攻击"); should that ally condition fail before the attack, the cast is withdrawn and its charge returned.
//   A registered ally target (Battle.setAllyTarget: 白铁's 铁钳号·原型机, an enemy-camp summon our attacks select) counts
//   like an enemy in each of these enemy conditions for a skill that acts on it (`_allyTargetIn`, `allyTargetsOk` — the
//   owner's rule of 2026-10-08): one that acts through the unit's own attacks, or whose kit flags `allyTargets: true` (its
//   selectors take ally targets too); a skill that picks its own victims among enemies only is not opened by it.
// Automatic operations cool down (constants.js AUTO_OP_COOLDOWN, "自动操作具有3s冷却，在完成一次操作或作战开始时部署的单位
//   将进入冷却"): the engine auto-casts a MANUAL skill (def.skillType) no sooner than 3 s after its previous cast (so a
//   charged skill spends its charges 3 s apart) or after the unit's deployment at the battle start (Battle._deploy
//   `initial`). AUTO skills are exempt; a kit with its own automatic cast checks `opCooling`; a cast made by activate()
//   directly is not held back (it still starts the cooldown). While a cast "next attack" waits for its attack, no
//   further charge is cast.
// Kinds: duration (mods for `duration` s), ammo (mods until `ammo` attacks were made; optional duration cap),
//   instant (onStart + optional one-shot attack override for the next attack), charges (= instant with charges),
//   passive (always on from deployment, no SP), toggle (stays on until death once activated).
//   An instant / charge skill with no attack of its own is a moment by default: its effect lands at the cast and the
//   unit's attacks go on (the attack it was cast before follows in the same check). SkillSpec `cast` { time, hit } makes
//   it a cast clip instead (莫菲丝 S1, from frame data: §37.511): the skill stays on for `time` s — no attack, no other
//   cast, no SP of any kind (as a running timed skill) — and `onCast` runs `hit` s after the cast. A clip with several
//   hits gives `hits` [s, …] instead of `hit` (左乐 S3's 7 slashes, §37.519): `onCast` runs at each, its ctx `hit` = the
//   hit's index and `hits` = their count. The attack it was cast before is not made (its cooldown stays ready for the
//   clip's end). A unit that cannot act at a hit (晕眩 / 冻结 …) loses that hit [ASSUMED: as an enemy swing cut before
//   its damage frame, GitHub #187]; the clip still runs out. 缴械 only loses the hits of a cast that takes the place of an
//   attack (`_castHit`). `cast.time`, `cast.hit` and `cast.hits` may be functions of
//   the cast's ctx (引星棘刺's throws: 「投掷阻回等于自身攻击间隔」; 贝洛内 S1 scales with ASPD). `cast.keepSp` makes a clip that holds attacks and casts but
//   not SP (方舟测评#62 凛御银灰 S1's 1 s release 「期间可以回复技力，即没有阻回」, §37.520).
//   `cast: 'client'` takes the length and the hits from the official client's own data (`clientCast`, §37.548; without any the
//   effect comes at the cast). It may stand beside `attack`: the skill is then an attack of its own, made on the first hit after
//   `onCast`, not the unit's next one (without data: the next one, `onCast` at the cast). SkillSpec `aim(ctx)` returns whom a cast hits; the client's data (or `cast.aim`) says when it
//   is asked — as the clip starts ('cast', the default), on its first hit ('hit'), on every one ('each') or as it starts and again
//   before a hit whose first target is gone ('lost') — and `onCast` gets
//   them as `targets`, less those that died or can no longer be selected (`aimAs`: the profile enemies are checked with).
//   A timed skill (duration / ammo / toggle) starts its 黄条 at the cast by default. SkillSpec `windup` (s) gives it a
//   前摇 instead (方舟测评 frame charts, §37.520): the cast spends the SP and plays the clip, and the 黄条 starts `windup` s
//   later — only then do the duration count, the mods go on and `onStart` / `skillStart` run (`lastStart` is that time).
//   During the windup the unit makes no attack, casts nothing else and gains no SP of any kind, as in a clip; it runs
//   out whatever happens to the unit meanwhile [ASSUMED: like a clip], and a unit that left the field starts nothing.
//   `windup` may be a function of the cast's ctx returning the seconds (run once at the cast: 乌尔比安 S3 locks its anchor's
//   stop there and flies it that far). A timed skill the client opens with a clip of its own (data `skillCasts[].opens`, §37.550) runs
//   from the cast on, holds its attacks until the clip is over, and does what the clip does (`onOpen`, with `hit` / `hits` / `targets`
//   as `onCast`) on its strike frames. An ammo skill whose last bullet is spent by an attack stays on after that attack
//   until that attack is over (SkillSpec `ammoTail`, default 'cycle': its clip, or the whole interval where that is no longer —
//   §37.557; s from the strike, or 0 = it ends with that attack) — as a clip: no attack, no
//   other cast, no SP, then the end ('ammo'). 方舟测评#70: 凯尔希·思衡托 S2 ends
//   71 frames after its tenth shot, its shots 86 frames apart and landing 16 frames into their attack; every ammo skill
//   can be closed by hand once its bullets are gone to cut that 后摇 short (§37.520) — no manual close here, so it plays
//   out (§37.521; before, only the three skills with the frame data had it).
// SkillSpec fields (all optional): kind, duration, ammo, spCost, initSp, charges, spType, trigger,
//   mods, flags, targeting {maxTargets, rangeGrid, priority, allInRange, rangeExtend, noRangeExtend (the range ignores
//   the unit's 攻击距离), showOwnRange (rangeGrid only selects targets: the detail card keeps the unit's own range)},
//   attack {dmgType, atkScale, splashRadius, splashScale, hits, projectile, maxTargets, dmgMul, onHit, heal…},
//   heal (bool: heal-type skill for the trigger rule), allyTargets (bool: the skill acts on a registered ally target — see
//   `allyTargetsOk`), castIf(ctx) (the skill's own cast condition: see `activate`), cast { time, hit | hits, keepSp, aim } | 'client' and
//   aim(ctx), aimAs (see Kinds), windup (s or (ctx) => s, timed skills: see Kinds), ammoTail ('cycle' or s: see Kinds), onStart(ctx), onCast(ctx), onOpen(ctx),
//   onEnd(ctx), onHit(ctx), onAttack(ctx), onTick(ctx).
// ctx passed to spec callbacks: { battle, unit, skill, bb, target?, dealt?, targets?, dt?, reason? }; onAttack's ctx
//   also carries `noAmmo` (set it to true: this attack spends no ammo). onEnd runs while the skill's mods / range are
//   still applied (`active` is already false); they are removed right after it (unless onEnd re-activated the skill).

import { absoluteRangeKeys, canTargetEnemy } from './targeting.js';
import { acquireTargets, clipScale, clipTicks, cutSwing, effectiveProfile, performAttack, reachTicks, restartAttack, restartAttackCycle, stillLocked, waitTicks } from './ai.js';
import { AUTO_OP_COOLDOWN, COLS, ROWS, TICK } from './constants.js';
import { boundedCount } from '../../shared/plugins/limits.js';
import { fieldCap } from '../../shared/plugins/officialBounds.js';

const TICK_RULES = new Set(['SP_FULL', 'SEARCH', 'CUSTOM_RANGE', 'SKILL_RANGE', 'ACTIVE_RANGE', 'GDGLOW_SKILL_2']);
/** True when a SkillSpec `targeting` changes the unit's range while the skill runs (Battle._refreshRange). */
const changesRange = (tg) => !!(tg && (tg.rangeGrid || tg.rangeExtend || tg.noRangeExtend));
/** Enemies that satisfy a content trigger range (any targetable enemy, flyers included). */
const TRIGGER_PROFILE = Object.freeze({ canHitFly: true });
/** Every tile of the stage (GDGLOW_SKILL_2: the whole field). */
const ALL_TILES = new Set(Array.from({ length: ROWS * COLS }, (_, i) => i));

/**
 * The 'skill' animation window the sim reports to the client: `unit.skillAnimUntil` (snapshot.js `animOf` → ANIM.SKILL,
 * and the `['skill', id, 1]` / `0` events). An instant cast and a deploy-time passive both use it.
 */
const SKILL_ANIM_WINDOW = 0.5;

/** The profile a cast's locked enemies are checked with (SkillSpec `aim`; `aimAs` gives another): its pick already sorted out ground and air. */
const ANY_ENEMY = Object.freeze({ canHitFly: true });

/** The targets of the cast `c` are picked as its clip starts (_castTargets). */
const aimsAtStart = (c) => c.aim === 'cast' || c.aim === 'lost';

/**
 * SkillSpec `cast: 'client'` (§37.548): the clip the official client casts `def`'s skill with (data `skillCasts`) at an attack
 * time of `T` s → { time, hits (s), aim, own, speed, clip, T }, or null when the record has none (no clip of its own, a plugin's operator).
 * - `by: 'clip'` (the client's `_timeMode` 1, 「时间模式为跟随动画」): the clip at its own speed; or over the `time` the ability has (2 / 3)
 *   (塔露拉 S2: 42 frames in 1.3 s — 方舟测评#78: struck on frame 5, over on 40);
 * - else by the attack interval, as an attack's own clip (attackClock.js clipScale): played faster when the interval is shorter
 *   (贝洛内 S1, 引星棘刺 S1: 45 frames in 43, 方舟测评#49) and, with `fit` "stretch" (`_maxAnimScale` -1), slower to fill a longer one
 *   (菲亚梅塔 S2: a 阻回 of 2.8 s, 方舟测评#4; 艾丽妮 S2), or with `max` at most that many times its length (瑕光 S1, 梅 S1: 2).
 * It strikes on the tick that reaches each of the clip's OnAttack frames, as an attack does (莫菲丝 S1: frame 16 → 17, 冻河 S1 11 → 12, 左乐 S3
 * 6 … 36 → 7 … 37), or `delay` s after its start (伊芙利特 S2: 1.25), and a cast of its own is over the tick after its clip (莫菲丝 S1 48 → 49, 塔露拉 S1 36 → 37, S2 39 → 40). `aim`: when the client picks the targets
 * (see _castTargets); `own` false: its ability takes the place of an attack, and the next one comes when its own timer is over: the
 * attack time `T`, or its clip's; `speed`: how fast the clip plays (told to the client with the 'skill' event).
 */
export function clientCast(def, T) {
  const c = def?.skillCasts?.[String(def.skill?.index ?? 0)];
  if (!c) return null;
  const dur = clipTicks(c.dur) * TICK, byClip = c.by === 'clip', max = c.fit === 'stretch' ? -1 : c.max ?? 1, own = byClip ? c.time ?? dur : T;
  const k = clipScale(dur, own, max), ticks = waitTicks(dur * k);
  const hits = c.delay ? [waitTicks(c.delay * k)] : c.hits.map((h) => reachTicks(clipTicks(h) * k));
  return { time: (ticks + (c.own ? 1 : 0)) * TICK, hits: hits.map((h) => Math.min(ticks, h) * TICK), aim: c.aim, own: c.own,
    speed: 1 / k, clip: { dur: c.dur, ...(c.delay ? { delay: c.delay } : c.hits.length ? { hit: c.hits[0] } : null), max, ...(c.shot != null ? { shot: c.shot } : c.life != null ? { life: c.life } : null) }, T: own };
}

/** ['skill', id, 1] — and the speed its clip plays at when that is not its own (a cast squeezed into, or stretched over, the attack interval). */
const skillOnEvent = (u, speed) => (speed > 0 && Math.abs(speed - 1) > 1e-3 ? ['skill', u.id, 1, Math.round(speed * 1000) / 1000] : ['skill', u.id, 1]);

export class SkillRuntime {
  /**
   * @param {object} battle
   * @param {object} unit
   * @param {object|null} def normalised skill def (data)
   * @param {object|null} spec SkillSpec from the kit
   * @param {object} bb blackboard
   */
  constructor(battle, unit, def, spec, bb = {}) {
    Object.defineProperty(this, 'battle', { value: battle, writable: true, enumerable: false });
    Object.defineProperty(this, 'unit', { value: unit, writable: true, enumerable: false });
    this.def = def || {};
    this.spec = spec || {};
    this.bb = bb;
    const s = this.spec;
    const d = this.def;
    this.id = s.id ?? d.id ?? 'skill';
    this.name = s.name ?? d.name ?? '';
    this.kind = s.kind ?? 'instant';
    this.duration = Number.isFinite(+s.duration) ? +s.duration : (d.duration > 0 ? d.duration : 0);
    this.ammo = Math.max(0, Math.floor(+s.ammo || 0));
    this.baseSpCost = Math.max(0, Number.isFinite(+s.spCost) ? +s.spCost : (d.spCost ?? 0));
    this.initSp = Math.max(0, Number.isFinite(+s.initSp) ? +s.initSp : (d.initSp ?? 0));
    this.maxCharges = Math.max(1, Math.floor(boundedCount(s.charges ?? d.maxCharges ?? 1, fieldCap('skill.maxCharges'), 1)));
    this.spType = s.spType ?? d.spType ?? 'time';
    const trig = typeof s.trigger === 'string' ? { rule: s.trigger } : (s.trigger || d.trigger || {});
    this.rule = String(trig.rule ?? 'DEFAULT').toUpperCase();
    if (this.rule === 'ALWAYS') this.rule = 'SP_FULL';
    if (this.rule === 'MANUAL') this.rule = 'NEVER';
    if (this.rule.startsWith('CUSTOM_RANGE')) this.rule = 'CUSTOM_RANGE';
    this.triggerGrid = trig.grid ?? trig.rangeGrid ?? d.trigger?.grid ?? null;
    // kit options: an injured, healable ally of the trigger grid with an HP ratio of at most `hpAtMost` (SKILL_RANGE:
    // instead of an enemy; DEFAULT: a heal target at the normal attack cadence)
    this.triggerAllies = !!trig.allies;
    // a hit casts it too, whatever the rule (the record's `onHit`, kept when a kit names a rule of its own but NEVER)
    this.triggerOnHit = this.rule === 'TAKE_DAMAGE' || (this.rule !== 'NEVER' && !!d.trigger?.onHit);
    this.triggerAllyTest = typeof trig.allies === 'function' ? trig.allies : null;   // the kit's own condition instead
    this.triggerEnemies = !!trig.enemies; // mixed attack/heal skills may also open for a selectable enemy
    this.triggerHpAtMost = Number.isFinite(+trig.hpAtMost) && +trig.hpAtMost > 0 ? +trig.hpAtMost : 1;
    this.healSkill = s.heal ?? (unit.profile && unit.profile.dmgType === 'heal' && !!unit.profile.heal);
    // the official skill strategies automate the manual 开启: only MANUAL skills wait for the operation cooldown
    this.manual = String(d.skillType ?? 'MANUAL').toUpperCase() === 'MANUAL';
    this.opReadyAt = -Infinity;   // no automatic cast before this battle time (AUTO_OP_COOLDOWN)
    this.holdUntil = -Infinity;   // (see `holding`)
    this.opening = null;          // the strike frames of the clip it opens with, not yet made (`_openTick`)
    this.nextCastAt = -Infinity;  // instant / charges with no attack of its own: no cast from the tick before (GitHub #298)
    if (this.kind === 'passive') this.baseSpCost = 0;
    this._spCostMul = 1;          // content may set spCostMul (e.g. 绝技 ×0.7) — see the accessor below
    this.sp = 0;
    this.charges = 0;
    this.active = false;
    this.timeLeft = 0;
    this.ammoLeft = 0;
    this.ammoMax = 0;             // ammo kind: the most bullets this activation held (snapshot's draining bar)
    this.pending = false;         // instant/charges: next attack uses spec.attack
    this.cast = null;             // SkillSpec `cast` running: { hitsAt, next, until } (battle times; see the header Kinds),
    //                               or a timed skill's `windup`: { hitsAt: [], next, until, windup: true, reason }, or an
    //                               ammo skill's `ammoTail`: { hitsAt: [], next, until, tail: true }
    this.activations = 0;
    this.lastStart = -Infinity;
    this._spHeldAt = -1;          // battle.tickCount of the end of a skill that held SP: no natural SP in that tick (§37.521)
    this._buffKey = `skill:${unit.id}`;
    this._trigKeys = null;
    this._trigSet = null;
    this.triggerRanges = [];      // content trigger ranges (addTriggerRange)
    this.attackTriggerRanges = new Set(); // special targeting checked only at the next attack
    this.noSkill = !spec;         // unit without any skill spec
  }

  /**
   * Change the trigger rule and grid mid-battle — a kit whose skill's running range changes with its own use (薇薇安娜 S3:
   * "首次技能结束后，本技能的技能范围永久扩大至3-2" — ACTIVE_RANGE on 3-2 from then, DEFAULT again at her next deployment).
   * `grid`: a facing-RIGHT [dRow, dCol] grid (ACTIVE_RANGE / SKILL_RANGE / CUSTOM_RANGE), or null. (0.2.0 WE2, additive.)
   * @param {string} rule @param {number[][]|null} [grid]
   */
  setTrigger(rule, grid = null) {
    this.rule = String(rule ?? 'DEFAULT').toUpperCase();
    this.triggerGrid = Array.isArray(grid) && grid.length ? grid : null;
    this._trigKeys = null;
    this._trigSet = null;
  }

  /**
   * Extra DEFAULT-trigger range (海嗣 "攻击范围视为自身攻击范围的延伸", 流形): `fn(battle, unit)` returns a list whose
   * entries are ally units (their current `rangeKeys` count while they are on the field), arrays of absolute tile
   * keys, or `{ keys, profile }` — tile keys with the enemy profile the effect selects by (`canHitFly` false: ground
   * enemies only — the owner's larger-range rule through a summon's area, kits/shared/summoner.js summonTriggerArea;
   * 0.2.0 WV, additive). A targetable enemy (flyers included unless the entry's profile says otherwise) on those tiles
   * satisfies the DEFAULT rule (and unknown DEFAULT-like rules). Summon effect areas are checked every tick;
   * { attackOnly: true } is for special targeting that must wait for the next attack (蕾缪安, 死芒).
   * Returns an unregister fn.
   */
  addTriggerRange(fn, { attackOnly = false } = {}) {
    if (typeof fn !== 'function') return () => {};
    this.triggerRanges.push(fn);
    if (attackOnly) this.attackTriggerRanges.add(fn);
    return () => { this.attackTriggerRanges.delete(fn); const i = this.triggerRanges.indexOf(fn); if (i >= 0) this.triggerRanges.splice(i, 1); };
  }

  /** An enemy inside one of the content trigger ranges. */
  _extraTriggerSatisfied(allowAttackOnly = true) {
    const b = this.battle;
    const u = this.unit;
    for (const fn of this.triggerRanges) {
      if (!allowAttackOnly && this.attackTriggerRanges.has(fn)) continue;
      const list = b._safe(() => fn(b, u), 'skill.triggerRange', u);
      if (!list || typeof list[Symbol.iterator] !== 'function') continue;
      for (const x of list) {
        let keys = null, prof = TRIGGER_PROFILE;
        if (Array.isArray(x)) keys = x;
        else if (x && typeof x === 'object' && x.side === 'ally' && x.alive && x.deployed && !x.hidden) keys = x.rangeKeys;
        else if (x && typeof x === 'object' && Array.isArray(x.keys)) { keys = x.keys; if (x.profile) prof = x.profile; }
        if (keys && keys.length && (b.enemiesInKeys(keys, u, prof).length || this._allyTargetIn(keys))) return true;
      }
    }
    return false;
  }

  /**
   * A registered ally target (Battle.setAllyTarget: 白铁's 铁钳号·原型机, a summon of the enemy camp our attacks select) on
   * `keys` (tile keys or a Set): a non-heal skill's automatic start counts it like an enemy — the owner's rule of
   * 2026-10-08 (a community report and their recall of the official mode: 干员攻击范围/技能范围内有白铁的装置时技能也自动开、自动
   * 消耗，装置对干员的仇恨类似敌方单位; PRTS 铁钳号·原型机 备注 "该召唤物阵营为敌方"). It stays out of enemiesInKeys /
   * canTargetEnemy (every other selector keeps to enemies); a heal skill never counts it (禁疗: not a patient).
   */
  _allyTargetIn(keys) {
    if (!keys || !this.allyTargetsOk) return false;
    const b = this.battle;
    return !!(b._allyTargets && b._allyTargets.size) && b.allyTargetsInKeys(keys, this.unit).length > 0;
  }

  /**
   * Does this skill act on a registered ally target, so that one may start it (`_allyTargetIn`)? Never a heal skill.
   * SkillSpec `allyTargets` (true / false) answers for a kit: true where its selectors take ally targets too
   * (allyTargetsInKeys / allyTargetsInRadius — 蕾缪安 S3, 艾丽妮 S3, 陈 S2, 引星棘刺 S2), false where they never do although
   * the skill keeps attacking. Without it: a skill that acts through the unit's own attacks — which select the device
   * (ai.js acquireTargets) —, a timed one that keeps attacking (no `attack.noAttack`) or a cast that is the next attack
   * (`spec.attack`), on a unit that attacks. [ASSUMED] Any other skill picks its victims itself among the enemies
   * (enemiesInKeys, foesInRadius …) and would be spent on nothing: the device does not open it — it waits for an enemy.
   * (Grok's review of round 22: 蕾缪安 S3 / 艾丽妮 S3 / 陈 S2 / 引星棘刺 S2 opened on the device alone and did nothing.)
   */
  get allyTargetsOk() {
    if (this.healSkill || this.noSkill || this.kind === 'passive') return false;
    const s = this.spec;
    if (s.allyTargets != null) return !!s.allyTargets;
    const p = this.unit.profile;
    if (p && p.noAttack) return false;
    if (s.attack && s.attack.noAttack) return false;
    return this.isTimed || !!s.attack;
  }

  get spCost() {
    const c = Math.floor(this.baseSpCost * this.spCostMul + (this.unit.s ? this.unit.s.spCostFlat : 0));
    // content writes spCostMul / spCostFlat: a NaN/Infinity cost would freeze SP forever — use the base cost instead
    return Number.isFinite(c) ? Math.max(0, c) : this.baseSpCost;
  }

  /** SP cost multiplier (content-writable). Invalid values count as 1; SP/charges are re-normalised immediately. */
  get spCostMul() { return this._spCostMul; }
  set spCostMul(v) {
    this._spCostMul = typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 1;
    if (this.unit) this._normalize();
  }

  get ready() { return !this.noSkill && this.kind !== 'passive' && this.charges >= 1; }

  get isTimed() { return this.kind === 'duration' || this.kind === 'ammo' || this.kind === 'toggle'; }

  _ctx(extra) { return { battle: this.battle, unit: this.unit, skill: this, bb: this.bb, ...extra }; }

  _call(fnName, extra) {
    const fn = this.spec[fnName];
    if (typeof fn !== 'function') return undefined;
    return this.battle._safe(() => fn(this._ctx(extra)), `skill.${fnName}`, this.unit);
  }

  /**
   * The official 技力 (PRTS 技能: "可充能X次…当前技力上限等于该技能技力需求的X倍"): the stored charges × cost plus the SP
   * towards the next one — what 联防 carries (BattleResult unitsEnd `sp`; reset rebuilds the charges from it).
   */
  get spTotal() {
    if (this.noSkill || this.kind === 'passive') return 0;
    const cost = this.spCost;
    return this.charges >= this.maxCharges ? this.maxCharges * cost : this.charges * cost + this.sp;
  }

  /**
   * Set the official 技力 to `total` (charges rebuilt, nothing fired — a 修改, not a gain): the 联防 carry, applied again
   * once the deployment is done (Battle._deploy). A passive skill, or a timed one that runs already or winds up (its SP
   * spent at the cast, §37.520), is left as it is.
   */
  setSpTotal(total) {
    if (this.noSkill || this.kind === 'passive' || (this.active && this.isTimed) || this.cast?.windup || !Number.isFinite(total)) return;
    this.sp = 0;
    this.charges = 0;
    this.gainSp(Math.max(0, total), 'init', true);
    if (this.spCost <= 0) this.charges = this.maxCharges;
  }

  /**
   * Called on every (re)deployment. `carry` = { sp } for unite (联防) helpers: their 技力 at the end of their own combat
   * (unitsEnd `sp` = spTotal, rebuilt into charges here). Nothing else of the skill is carried — PRTS 卫戍协议/帮助 §联防阶段
   * "将对应单位的生命比例、技力修改至与上一阶段结束时相同": a skill that was running enters 联防 switched off, with the SP it
   * had left (spent at its activation: 0 for a one-charge skill — PRTS 技能 "触发技能后…消耗相应的技力").
   */
  reset(carry = null) {
    this.active = false;
    this.pending = false;
    this.cast = null;
    this.timeLeft = 0;
    this.ammoLeft = 0;
    this.ammoMax = 0;
    this.charges = 0;
    this.sp = 0;
    this._trigKeys = null;
    this._trigSet = null;
    this.opReadyAt = -Infinity;   // (Battle._deploy starts the operation cooldown of the battle-start deployment)
    this.holdUntil = -Infinity;   // (see `holding`)
    this.opening = null;
    this.nextCastAt = -Infinity;
    this._spHeldAt = -1;
    if (this.noSkill) return;
    if (this.kind === 'passive') {
      this._startPassive();
      return;
    }
    this.sp = 0;
    this.gainSp(carry && Number.isFinite(carry.sp) ? carry.sp : this.initSp, 'init', true);
    // a free (spCost 0) non-passive skill is available once per deployment
    if (this.spCost <= 0) this.charges = this.maxCharges;
    if (this.spec.activateOnDeploy) this.activate('deploy');
  }

  _startPassive() {
    this.active = true;
    this._applyMods();
    this._call('onStart', { reason: 'passive' });
    // A deploy-time passive (琳琅诗怀雅 S1 仗义疏财 / S2 “见面礼”: kind 'passive' with no duration) never goes through
    // `activate()`, so the client saw no 'skill' event at all and its model never played the skill clip the manifest
    // carries for it (player report follow-up: the 57 instant clips with no Begin / own Idle — 2 of them passives;
    // 凯瑟琳 S1 is `kind: instant` in the sim and already casts). Fire the same bounded window an instant cast uses, so
    // the actor plays that clip once and then goes back to its idle with attacks on the normal clip. A passive WITH a
    // duration (缄默德克萨斯 S1–S3, 野鬃 S1, 伊内丝 S3, 耀骑士临光 S2) is left alone: the sim keeps it active until
    // death, so "how long should its stance show" is a separate question.
    // [§37.546] 琳琅诗怀雅's two show theirs when she heals or throws (`showCast`), not at the deployment.
    if (!this.noSkill && !(this.duration > 0) && !this.spec.showsCasts) this.showCast();
  }

  /** The client plays the skill's clip once from now: the window of an instant cast, for an action of a passive. */
  showCast(speed = 1) {
    const b = this.battle;
    const u = this.unit;
    if (u.skillAnimUntil > b.time + 1e-9) b._ev(['skill', u.id, 0]);   // the one before still shows: the clip starts again
    b._ev(skillOnEvent(u, speed));
    const until = (u.skillAnimUntil = b.time + SKILL_ANIM_WINDOW);
    b.after(SKILL_ANIM_WINDOW, () => { if (u.alive && u.skillAnimUntil <= until) b._ev(['skill', u.id, 0]); }, { owner: u });
  }

  _applyMods() {
    const s = this.spec;
    if (s.mods || s.flags) {
      this.battle.addBuff(this.unit, { key: this._buffKey, mods: s.mods || null, flags: s.flags || null, tags: ['skill'] });
    }
    if (changesRange(s.targeting)) this.battle._refreshRange(this.unit);
  }

  _removeMods() {
    this.battle.removeBuff(this.unit, this._buffKey);
    if (changesRange(this.spec.targeting)) this.battle._refreshRange(this.unit);
  }

  /** Add SP (fires the `spGain` hook). Ignored while a duration/ammo/toggle skill runs (its bar shows the skill). */
  // ignoreLock is reserved for explicitly documented exceptions (黄沙罗盘), not ordinary SP gifts.
  gainSp(amount, reason = 'time', silent = false, { ignoreLock = false } = {}) {
    if (this.noSkill || this.kind === 'passive' || !(amount > 0)) return 0;
    if (((this.active && this.isTimed) || this._castLocksSp()) && reason !== 'init' && !ignoreLock) return 0;
    // 阻回 (the operators' 凋亡 burst, attack/element.js): "停止并阻止任意形式的技力回复" — no SP of any kind (time, attack, hurt, gifts)
    if (reason !== 'init' && !ignoreLock && this.unit.s.flags.noSp) return 0;
    let cost = this.spCost;
    if (this.charges >= this.maxCharges && this.sp >= cost) return 0;
    let amt = amount;
    const b = this.battle;
    if (!silent && b._hooks.spGain) {
      const ctx = { unit: this.unit, amount: amt, reason, skill: this };
      b.emit('spGain', ctx);
      amt = Number.isFinite(ctx.amount) ? ctx.amount : 0;
      if (!(amt > 0)) return 0;
      // handlers may change the cost (spCostMul), end the skill or kill the unit: re-read, never use a stale cost
      if (this.kind === 'passive' || this.noSkill) return 0;
      cost = this.spCost;
      if (this.charges >= this.maxCharges && this.sp >= cost) return 0;
    }
    if (cost <= 0) return 0; // free skills never recharge (see reset)
    const before = this.spTotal;
    this.sp += amt;
    // within 1e-9 of the cost is the cost (the timer tolerance of `timeLeft` below; PR #402): 300 time gains of 1/30 SP
    // add up to 9.999999999999975 in floating point, which held a 10-SP charge one tick
    while (this.sp > cost - 1e-9 && this.charges < this.maxCharges) { // loop-cap: fieldCap skill.maxCharges
      this.charges++;
      if (this.charges < this.maxCharges) this.sp = Math.max(0, this.sp - cost);
      else this.sp = cost;
    }
    if (this.charges >= this.maxCharges) this.sp = cost;
    // #657: only extra recovery, after hooks, charge rollover and the cap; never the mutable spGain request.
    if (reason === 'bond' || reason === 'talent' || reason === 'skill') {
      b.resourceNumber?.(this.unit, 'sp', this.spTotal - before, reason);
    }
    return amt;
  }

  /** Re-establish sp/charges invariants after an SP-cost change (e.g. content sets spCostMul mid-battle). */
  _normalize() {
    if (this.noSkill || this.kind === 'passive') return;
    const cost = this.spCost;
    if (cost <= 0) { if (this.sp > 0) { this.sp = 0; this.charges = this.maxCharges; } return; } // became free
    while (this.sp > cost - 1e-9 && this.charges < this.maxCharges) {   // loop-cap: fieldCap skill.maxCharges (the 1e-9 of gainSp)
      this.charges++;
      this.sp = this.charges < this.maxCharges ? Math.max(0, this.sp - cost) : cost;
    }
    if (this.sp > cost) this.sp = cost;
  }

  /**
   * A SkillSpec `cast` clip (header, Kinds): `onCast` at each hit frame — not for a unit that cannot act then (晕眩 /
   * 冻结 …: that hit is lost [ASSUMED]) — and the skill's end when the clip runs out. Runs first in the skill tick, before
   * the unit's attack check of the same tick (lifecycle `allies`): the clip's end frame is free to attack or cast again.
   */
  _castTick() {
    const c = this.cast;
    const b = this.battle;
    // loop-cap: one pass per hit of the clip (`next` only grows)
    while (this.cast === c && c.next < c.hitsAt.length && b.time + 1e-9 >= c.hitsAt[c.next]) {
      const hit = c.next++;
      if (this.unit.alive && this.unit.canAct) this._castHit(c, hit);
    }
    if (this.cast === c && b.time + 1e-9 >= c.until) {
      this.cast = null;
      if (c.windup) this._windupEnd(c.reason);
      else {
        if (!c.keepSp) this._spHeldAt = b.tickCount;   // the clip held SP: natural SP from the next tick (§37.521)
        this.end(c.tail ? 'ammo' : 'instant');
      }
    }
  }

  /**
   * One hit of a cast: `onCast` with the targets (SkillSpec `aim`), then its attack when it has one (`cast: 'client'` with `attack`).
   * 缴械 stops ordinary attacks only (PRTS 异常效果: 「无法触发普通攻击，正在进行的普通攻击将被中断」), so also a cast that takes the place
   * of one (the client's ReplacementSkill: 锡人 S1, 号角 S1, 引星棘刺 S1 …): that hit is lost. A skill's own cast goes on.
   */
  _castHit(c, hit) {
    const b = this.battle, u = this.unit;
    if (c.replaces && u.s.flags.disarm) return;
    if (!c.attack) { this._call('onCast', { hit, hits: c.hitsAt.length, targets: this._castTargets(c) }); return; }
    const prof = effectiveProfile(u);
    const targets = this._castTargets(c, prof);
    this._call('onCast', { hit, hits: c.hitsAt.length, targets });
    if (prof.fortress) prof._fortressMelee = c.melee;   // the mode its targets were picked in (ai.js strikeIfDue)
    if (targets.length) performAttack(b, u, prof, targets, { clip: c.clip });
  }

  /**
   * The targets of a cast's hit: picked as the clip started (`aim` "cast", the client's `_selectTargetTiming` 0), anew on every strike
   * frame ("each", 1), as the clip started and anew when the first of them is gone ("lost", 2) or on its first strike frame ("hit", 3), less those that died or can no longer be selected since — one that
   * left the range is still hit, as with an attack's swing (ai.js stillLocked). `prof`: the attack profile of an attack.
   */
  _castTargets(c, prof = null) {
    const b = this.battle, u = this.unit;
    const there = (t) => (prof ? stillLocked(b, u, prof, t)
      : !!t && t.alive && (t.side === 'enemy' ? canTargetEnemy(u, t, this.spec.aimAs ?? ANY_ENEMY) : t.deployed !== false));
    if (!c.targets || c.aim === 'each' || (c.aim === 'lost' && !(c.targets.length && there(c.targets[0])))) this._aim(c, prof);
    return c.targets.filter(there);
  }

  _aim(c, prof = null) {
    const picked = prof ? acquireTargets(this.battle, this.unit, prof) : this._call('aim', {});
    c.targets = Array.isArray(picked) ? picked : [];
    c.melee = !!prof?._fortressMelee;
  }

  /** A running clip / windup / tail stops SP — not a clip with `keepSp` (凛御银灰 S1: 「期间可以回复技力，即没有阻回」). */
  _castLocksSp() { return !!this.cast && !this.cast.keepSp; }

  /**
   * When the client starts the unit's ordinary attack anew around this skill (重置普攻, ai.js restartAttack; data `skillRestarts`,
   * §37.556): the sum of 1 as it starts, 2 as it ends, 4 as its cast ends; null = not known (a unit without the client's data).
   */
  get restarts() {
    const m = this.unit.def?.skillRestarts;
    return m ? m[String(this.unit.def.skill?.index ?? 0)] ?? 0 : null;
  }

  /**
   * A timed skill's state at the start of its 黄条: the duration / ammo / toggle runs and its mods are on. One that changes how the unit
   * attacks restarts its attack (`restarts`: 方舟测评#44 「二三技能开启时都会重置攻击动画和投掷物」); under any other a swing under way
   * goes on as the attack it is, at the stats of its strike (PRTS 「对于纯粹增加面板类型的技能…」). Not known: with a swing under way as
   * with a restart, the next one is the skill's (§37.522). A cast made as the unit is about to attack (DEFAULT) comes before its swing.
   */
  _beginTimed() {
    const anew = this.restarts;
    if (anew == null ? this.unit.swing : anew & 1) restartAttack(this.battle, this.unit);
    this.active = true;
    this.timeLeft = this.kind === 'duration' ? Math.max(0.01, this.duration) : (this.kind === 'ammo' && this.duration > 0 ? this.duration : Infinity);
    this.ammoLeft = this.kind === 'ammo' ? Math.max(1, this.ammo) : 0;
    this.ammoMax = this.ammoLeft;
    this._applyMods();
    // a skill the client opens with a cast of its own (data `skillCasts[].opens`: 刺玫 S2, 森蚺 S3 …) or a stage before it (`skillHolds`:
    // 蒂比 takes off): it runs from the cast on, its attacks start when the clip is over (§37.550; ai.js updateAlly). SkillSpec
    // `hold` (s) gives another length
    const u = this.unit, i = String(u.def?.skill?.index ?? 0);
    const now = this.battle.time, clip = !this.spec.activateOnDeploy && u.def?.skillCasts?.[i]?.opens ? clientCast(u.def, u.s.intervalExact) : null;
    const opening = this.spec.activateOnDeploy ? 0 : clip ? clip.time : u.def?.skillHolds?.[i] ?? 0;
    this.holdUntil = now + (this.spec.hold ?? opening);
    // … and what that clip does on its strike frames (SkillSpec `onOpen`: 瑕光 S2's sleep, 阿 S2's shots); with the skill itself when the record has none
    this.opening = this.spec.onOpen ? { hitsAt: (clip?.hits.length ? clip.hits : [0]).map((h) => now + h), next: 0, aim: clip?.aim ?? 'cast', targets: null } : null;
  }

  /**
   * The strike frames of an opening clip that are due: `onOpen` for each, with the targets of SkillSpec `aim` picked when the client picks
   * them — as with a cast's `onCast`, not for a unit that cannot act then (that strike is lost). Right after `onStart`, then every tick.
   */
  _openTick() {
    const o = this.opening, b = this.battle;
    if (!o) return;
    if (o.next === 0 && !o.targets && aimsAtStart(o) && this.spec.aim) this._aim(o);
    // loop-cap: one pass per strike of the clip (`next` only grows)
    while (this.opening === o && o.next < o.hitsAt.length && b.time + 1e-9 >= o.hitsAt[o.next]) {
      const hit = o.next++;
      if (this.unit.alive && this.unit.canAct) this._call('onOpen', { hit, hits: o.hitsAt.length, targets: this._castTargets(o) });
    }
    if (this.opening === o && o.next >= o.hitsAt.length) this.opening = null;
  }

  /** Its opening clip still plays: no attack yet. */
  get holding() { return this.active && this.holdUntil > this.battle.time + 1e-9; }

  /**
   * The end of a SkillSpec `windup` (前摇, header Kinds): the 黄条 starts now — the duration counts from here, the mods go
   * on, `onStart` and `skillStart` run (with the reason of the cast). Nothing for a unit that left the field meanwhile.
   */
  _windupEnd(reason) {
    const u = this.unit;
    const b = this.battle;
    if (!u.alive || !u.deployed) return;
    this._beginTimed();
    this.lastStart = b.time;
    this._call('onStart', { reason });
    if (this.opening) this._openTick();
    if (b._hooks.skillStart) b.emit('skillStart', { unit: u, skill: this, reason });
    if (this.active && this.ammoLeft > this.ammoMax) this.ammoMax = this.ammoLeft;
  }

  /** Per-tick update: durations, SP regen, tick-based triggers. */
  tick(dt) {
    if (this.noSkill) return;
    const u = this.unit;
    if (this.kind !== 'passive' && this.sp > this.spCost) this._normalize();
    // a 黄条 that starts in this tick (the end of a `windup`) counts from the next one, as one cast directly
    const winding = !!(this.cast && this.cast.windup);
    if (this.cast) this._castTick();
    if (winding && !this.cast) {
      // (the skill began this tick: no onTick / duration step yet)
    } else if (this.active && this.kind !== 'passive') {
      if (this.opening) this._openTick();
      if (this.spec.onTick && this.active) this._call('onTick', { dt });
      if (this.kind === 'duration' || (this.kind === 'ammo' && Number.isFinite(this.timeLeft))) {
        this.timeLeft -= dt;
        if (this.timeLeft <= 1e-9) { this.end('duration'); }
      }
    } else if (this.active && this.kind === 'passive' && this.spec.onTick) {
      this._call('onTick', { dt });
    }
    // natural SP recovery stops only under 阻回 (noSp; a running timed skill holds it too, and the tick a skill or clip
    // that held it ends: `_spHeldAt`, below) — not while 晕眩 / 冻结 / 浮空
    // keep the unit from acting: PRTS 技能 "在阻回状态或技力条已满时，保留剩余冷却时间，计时暂停"; PRTS 异常效果 STUNNED
    // "无法攻击、释放技能、阻挡敌人类单位" says nothing of SP (community report #18: 洛洛's S2 self-stun froze her SP)
    if (this.spType === 'time' && !(this.active && this.isTimed) && !this._castLocksSp() && this._spHeldAt !== this.battle.tickCount
      && !u.s.flags.noSp && u.alive && u.deployed && !u.hidden) {
      const rate = u.s.spRecovery;
      if (rate > 0) this.gainSp(rate * dt, 'time');
    }
    if (!u.canAct) return;
    // PRTS 卫戍协议/帮助, removed 2026-03-14: 斩业星熊 S3 closes after half its duration
    // when an enemy is in its running range. Use the manual close so the kit enters 临死模式.
    if (this.rule === 'AUTO_STOP' && this.active && this.timeLeft < this.duration / 2 && !this._opCooling() && !u.s.flags.silence) {
      if (this.battle.rangeChanged(u)) this.battle._refreshRange(u);
      if (this.battle.anyEnemyInKeys(u.rangeKeys, u)) {
        this.opReadyAt = this.battle.time + AUTO_OP_COOLDOWN;
        this.end('manual');
      }
    }
    // a DEFAULT cast bound to an ally condition (塞雷娅 S1) replaces the attack about to be made: should the condition
    // have failed before that attack (the ally healed meanwhile), the cast is withdrawn — no heal mode stays behind
    if (this.pending && !this.cast && this.triggerAllies && this.rule !== 'SKILL_RANGE' && !this._allyTriggerSatisfied()) {
      this.end('withdrawn');
      this.addCharge(1);
    }
    if (!this.ready || u.s.flags.silence) return;
    if ((this.active && this.isTimed) || this.cast) return;
    // a cast "next attack" still waits for its attack: another charge now would be spent on the same attack
    if (this.pending || this._opCooling()) return;
    // an instant / charge skill with no attack of its own is cast at most once per attack interval of its unit
    // (activate sets nextCastAt; GitHub #298): the casts checked here wait for it — the unit's attacks are not touched
    if (!this.isTimed && !this.spec.attack && this.battle.time < this.nextCastAt - 1e-9) return;
    if (TICK_RULES.has(this.rule)) {
      if (this._tickRuleSatisfied()) this.activate(this.rule);
    } else if (this.rule !== 'TAKE_DAMAGE' && this.rule !== 'NEVER') {
      // DEFAULT (and unknown rules) for units that cannot attack right now: check the initial range every tick;
      // content trigger ranges are checked every tick for everyone (nothing may be in the unit's own range)
      const prof = u.profile;
      if (prof && (prof.noAttack || (prof.noAttackUnlessSkill && !this.active))) {
        if (this._defaultCondition()) this.activate('DEFAULT');
      } else if (this.triggerRanges.length && !this.healSkill && this._extraTriggerSatisfied(false)) this.activate('DEFAULT');
    }
  }

  /** The automatic operations of a MANUAL skill are cooling down (AUTO_OP_COOLDOWN). */
  _opCooling() { return this.manual && this.battle.time < this.opReadyAt - 1e-9; }

  /** Public form of the operation cooldown, for kits with their own automatic cast of a MANUAL skill. */
  get opCooling() { return this._opCooling(); }

  /**
   * Absolute tile keys of the trigger grid at the unit's current tile and direction (cached, with their Set). ACTIVE_RANGE
   * grows it by the unit's permanent rangeExtend (the range the skill would run with — Battle._refreshRange) unless the
   * skill's range ignores 攻击距离 (targeting.noRangeExtend).
   */
  _triggerKeys() {
    const u = this.unit;
    const tile = u.tileR * COLS + u.tileC;
    const ext = this.rule === 'ACTIVE_RANGE' && !this.spec.targeting?.noRangeExtend ? (u.s.baseRangeExtend || 0) : 0;
    if (!this._trigKeys || this._trigTile !== tile || this._trigDir !== u.dir || this._trigExt !== ext) {
      this._trigKeys = absoluteRangeKeys(this.triggerGrid, u.tileR, u.tileC, u.dir, ext);
      this._trigSet = new Set(this._trigKeys);
      this._trigTile = tile;
      this._trigDir = u.dir;
      this._trigExt = ext;
    }
    return this._trigKeys;
  }

  /** `trigger.allies`: an injured, healable ally on the trigger grid (the unit's own range without one) ≤ hpAtMost, or the kit's own test. */
  _allyTriggerSatisfied() {
    const b = this.battle;
    const u = this.unit;
    if (this.triggerAllyTest) return !!b._safe(() => this.triggerAllyTest(b, u), 'skill.trigger.allies', u);
    let keys;
    if (this.triggerGrid) { this._triggerKeys(); keys = this._trigSet; } else keys = u.baseRangeKeys || u.rangeKeys;
    const lim = this.triggerHpAtMost + 1e-9;
    return b.injuredAlliesInKeys(keys, u).some((a) => a.hpRatio <= lim);
  }

  _tickRuleSatisfied() {
    const b = this.battle;
    const u = this.unit;
    if (this.rule === 'SP_FULL') return true;
    // SEARCH: an enemy inside the initial attack range, every tick (librators / phalanxes and 安洁莉娜 do not attack
    // while the skill is off, so DEFAULT's "about to attack" never comes)
    if (this.rule === 'SEARCH') return this._defaultCondition();
    // (CUSTOM_RANGE / SKILL_RANGE / GDGLOW_SKILL_2 / the DEFAULT condition: a registered ally target — 白铁's 铁钳号·原型机 —
    // counts like an enemy for a non-heal skill, `_allyTargetIn`)
    if (this.rule === 'CUSTOM_RANGE') {
      if (!this.triggerGrid) return this._defaultCondition();
      const keys = this._triggerKeys();
      return b.enemiesInKeys(keys, u, { canHitFly: true }).length > 0 || this._allyTargetIn(this._trigSet);
    }
    if (this.rule === 'SKILL_RANGE') {
      if (this.triggerAllies) return this._allyTriggerSatisfied();
      if (!this.triggerGrid) return this._defaultCondition();
      return b.anyEnemyInKeys(this._triggerKeys(), u) || this._allyTargetIn(this._trigSet);
    }
    if (this.rule === 'ACTIVE_RANGE') return this._defaultCondition(this.triggerGrid ? this._triggerKeys() : null);
    // GDGLOW_SKILL_2 "全场存在可选目标时释放技能": a targetable enemy anywhere (heal skill: an ally that needs healing)
    if (this.rule === 'GDGLOW_SKILL_2') {
      if (this.healSkill) return b.injuredAlliesInKeys(ALL_TILES, u, !!u.profile?.heal?.elementHealRatio).length > 0;
      return b.enemies.some((e) => canTargetEnemy(u, e, TRIGGER_PROFILE)) || this._allyTargetIn(ALL_TILES);
    }
    return false;
  }

  /**
   * DEFAULT rule condition: an enemy (or injured ally for heal skills) inside the initial range (baseRangeKeys: own
   * grid + permanent rangeExtend) — a registered ally target there too (`_allyTargetIn`: 铁钳号·原型机; not for heal
   * skills) — or an enemy inside a content trigger range (addTriggerRange; not for heal skills).
   * `range` (ACTIVE_RANGE): those absolute tile keys instead of the initial range.
   */
  _defaultCondition(range = null) {
    const b = this.battle;
    const u = this.unit;
    if (b.rangeChanged(u)) b._refreshRange(u);
    const keys = range || u.baseRangeKeys || u.rangeKeys;
    if (keys) {
      if (this.healSkill) return b.injuredAlliesInKeys(keys, u, !!u.profile?.heal?.elementHealRatio).length > 0
        || (this.triggerEnemies && b.enemiesInKeys(keys, u, TRIGGER_PROFILE).length > 0);
      if (b.enemiesInKeys(keys, u, u.profile).length > 0 || this._allyTargetIn(keys)) return true;
    }
    if (!this.healSkill && u.profile?.fortress) {
      // The branch's own-tile melee range also satisfies the basic cast condition for unblockable fragments.
      const here = [u.tileR * COLS + u.tileC];
      if (b.enemiesInKeys(here, u, u.profile).length > 0 || this._allyTargetIn(here)) return true;
    }
    // the enemies a unit blocks are always its targets (Battle.blockedTargets), in range or not — PRTS 卫戍协议/帮助
    // "敌人被近战干员自身阻挡" satisfies the target condition of the basic strategy (a ranged blocker too: user playtest #6)
    if (!this.healSkill && u.blocking.length && b.blockedTargets(u, u.profile).length > 0) return true;
    return !this.healSkill && this.triggerRanges.length > 0 && this._extraTriggerSatisfied();
  }

  /** Called by the attack loop right before a normal attack/heal. Returns true when the skill fired. */
  onAboutToAttack() {
    if (!this.ready || this.unit.s.flags.silence) return false;
    if ((this.active && this.isTimed) || this.cast) return false;
    if (this.rule === 'TAKE_DAMAGE' || this.rule === 'NEVER' || TICK_RULES.has(this.rule)) return false;
    if (this.pending || this._opCooling()) return false;
    // Guardian charged heals supply their own attack target; no enemy is required (#406).
    if (this.triggerAllies ? !this._allyTriggerSatisfied() : !this._defaultCondition()) return false;
    this._beforeAttack = true;   // the attack follows this cast in the same check (ai.js updateAlly): attacks pace it
    try { return this.activate('DEFAULT'); } finally { this._beforeAttack = false; }
  }

  /** TAKE_DAMAGE / `onHit` trigger + INCREASE_WHEN_TAKEN_DAMAGE SP. */
  onDamaged() {
    if (this.noSkill) return;
    if (this.spType === 'hurt' && !(this.active && this.isTimed)) this.gainSp(1, 'hurt');
    if (this.triggerOnHit && this.ready && !this.pending && !(this.active && this.isTimed) && this.unit.canAct && !this.unit.s.flags.silence && !this._opCooling()) {
      this.activate('TAKE_DAMAGE');
    }
  }

  /** Activate now (consumes one charge). Returns true on success. */
  activate(reason = 'manual', { free = false } = {}) {
    if (this.noSkill || this.kind === 'passive') return false;
    if (!free && !this.ready) return false;
    if ((this.active && this.isTimed) || this.cast) return false;
    const u = this.unit;
    if (!u.alive || !u.deployed) return false;
    // SkillSpec castIf: the skill's own cast condition, the client prefab's SkillTrigger that a MANUAL skill flagged
    // `_useTriggerInManualMode` — or any AUTO skill — must meet before a cast (陈 S3: `_minTargetNum` 1 on a ground
    // selector, so a ground enemy in its x-1; 矩 S1: an enemy at half HP). The strategy's rule (SP_FULL / SKILL_RANGE /
    // DEFAULT …) only says when to try: while castIf is false every activation is refused, an automatic cast and
    // content's alike, and the SP and charges stay.
    if (typeof this.spec.castIf === 'function' && !this._call('castIf', { reason })) return false;
    if (!free) {
      const wasFull = this.charges >= this.maxCharges;
      this.charges--;
      if (this.maxCharges === 1 || wasFull) this.sp = 0;
    }
    this.activations++;
    this.lastStart = this.battle.time;
    const b = this.battle;
    if (this.manual) this.opReadyAt = b.time + AUTO_OP_COOLDOWN;
    if (this.isTimed) {
      // SkillSpec `windup` (前摇): the SP is spent now, the 黄条 starts `windup` s later (_windupEnd) — a number, or a
      // function of the cast's ctx returning it (a 前摇 that depends on the cast: 乌尔比安 S3's anchor flight)
      // Without one, a skill the client starts with a clip of its own (data `skillLeads`, §37.550) has that clip's length — not
      // a deployment skill, which starts with the landing.
      const w = typeof this.spec.windup === 'function' ? +this._call('windup', { reason })
        : +(this.spec.windup ?? (this.spec.activateOnDeploy ? 0 : u.def?.skillLeads?.[String(u.def.skill?.index ?? 0)]) ?? 0);
      if (w > 0) this.cast = { hitsAt: [], next: 0, until: b.time + w, windup: true, reason };
      else this._beginTimed();
    } else {
      // instant / charges
      this.active = true;
      this.pending = !!this.spec.attack;
      // (a targeting-only instant skill must still switch to its skill range for the pending attack)
      if (this.spec.mods || this.spec.flags || this.spec.targeting) this._applyMods();
      // a cast clip (SkillSpec `cast`): the skill stays on until the clip ends, its effect at the hit frame (_castTick)
      // (`cast: 'client'` with `attack`: that attack is made on the hit frame; without it `cast` belongs to a skill with no attack)
      const client = this.spec.cast === 'client';
      const c = client ? clientCast(u.def, u.s.intervalExact) : this.spec.cast;
      if (c && (client || !this.pending)) {
        const castCtx = (typeof c.hits === 'function' || typeof c.hit === 'function' || typeof c.time === 'function')
          ? this._ctx({ reason }) : null;
        const rawHits = typeof c.hits === 'function' ? b._safe(() => c.hits(castCtx), 'skill.cast.hits', u) : c.hits;
        const rawHit = typeof c.hit === 'function' ? +b._safe(() => c.hit(castCtx), 'skill.cast.hit', u) : c.hit;
        const hits = (Array.isArray(rawHits) && rawHits.length ? rawHits : [rawHit]).map((h) => b.time + Math.max(0, h || 0));
        // (`time` / `hit` / `hits` may be functions of the cast's ctx: 引星棘刺's throws, 贝洛内 S1's ASPD-scaled clip)
        const len = typeof c.time === 'function' ? +b._safe(() => c.time(castCtx), 'skill.cast.time', u) : +c.time;
        this.cast = { hitsAt: hits.sort((x, y) => x - y), next: 0, until: b.time + Math.max(0, len || 0), keepSp: !!c.keepSp,
          attack: this.pending, aim: c.aim ?? 'cast', targets: null, speed: c.speed ?? 1, clip: c.clip,
          replaces: u.def?.skillCasts?.[String(u.def.skill?.index ?? 0)]?.own === false };
        cutSwing(u);   // a swing under way is cut: its attack is not made (§37.522); its interval runs on, unless one starts below or in `onStart`
        if (client && !c.own) restartAttackCycle(b, u, c.clip, c.T);
      }
    }
    b._ev(skillOnEvent(u, this.cast?.speed));
    // the client plays the skill clip for the whole cast; a moment's cast shows it for the bounded window
    u.skillAnimUntil = this.cast ? this.cast.until : b.time + SKILL_ANIM_WINDOW;
    if (this.cast && this.cast.windup) return true;   // onStart / skillStart when the 黄条 starts (_windupEnd)
    this._call('onStart', { reason });
    if (this.opening) this._openTick();
    if (this.cast && !this.isTimed && this.active && aimsAtStart(this.cast) && (this.cast.attack || this.spec.aim)) this._aim(this.cast, this.cast.attack ? effectiveProfile(u) : null);
    // (no clip known: its effect at once, as a skill without `cast`)
    if (this.spec.cast === 'client' && !this.cast) {
      if (this.pending) this._call('onCast', { hit: 0, hits: 1, targets: [] });
      else this._castHit({ hitsAt: [b.time], targets: null }, 0);
    }
    if (b._hooks.skillStart) b.emit('skillStart', { unit: u, skill: this, reason });
    // bullets added in skillStart (拉特兰's ×(1.05 + 0.015 × layers), 逃犯引渡手续, talents): the bar's full mark
    // (community report #35: the extra bullets sat above a full bar until fewer than the base count were left)
    if (this.active && this.ammoLeft > this.ammoMax) this.ammoMax = this.ammoLeft;
    if (this.cast && this.active && this.cast.until <= b.time + 1e-9) this._castTick();   // a zero-length clip: hit and end now
    if (!this.isTimed && !this.pending && !this.cast) {
      this.end('instant');
      // an instant / charge skill with no attack of its own (no spec.attack: a throw, a heal, a buff, DP …) waits one
      // attack interval of its unit before it is cast again from the tick (GitHub #298: 引星棘刺 S1 度算浪波, an SP_FULL
      // cast, was recast every tick once 迅捷's refund refilled its bar at once, whatever the attack speed) — on the skill
      // only: the cast is no attack, the unit's attacks / heals keep their own rhythm. [ASSUMED] one attack interval: PRTS
      // prints no 前后摇 for such casts. A cast made right before an attack (DEFAULT) is paced by those attacks already;
      // a cast onEnd opened again owns its own gap.
      if (!this.active && !this.spec.attack && !this._beforeAttack && u.alive && u.s.interval > 0) this.nextCastAt = b.time + u.s.interval;
    }
    return true;
  }

  /**
   * Called after each attack/heal performed by the unit. `noAmmo` (Battle.forceAttack opts, or `ctx.noAmmo = true`
   * set by the spec's onAttack) = this attack spends no ammo of a running ammo skill (no `ammoUsed`).
   */
  onAttackPerformed(targets, usedOverride, noAmmo = false, windup = 0) {
    if (this.noSkill) return;
    const b = this.battle;
    // AK: attacks made by the skill (the "next attack" of an instant/charge skill, every attack of a running timed
    // skill — including the one that ends it) never recover attack-type SP ⇒ a cost-N skill fires every N+1 attacks.
    const skillAttack = this.active && (this.isTimed || (!!usedOverride && this.pending));
    if (this.active && typeof this.spec.onAttack === 'function') {
      const fn = this.spec.onAttack;
      const ctx = this._ctx({ targets, noAmmo: !!noAmmo });
      b._safe(() => fn(ctx), 'skill.onAttack', this.unit);
      noAmmo = !!ctx.noAmmo;
    }
    if (this.active && this.kind === 'ammo' && (noAmmo || this.cast?.tail)) {
      // an extra attack that spends no bullet — or an attack forced in the `ammoTail` (a counter, a kit's strike): no
      // bullet is left to spend, and the tail runs on
    } else if (this.active && this.kind === 'ammo') {
      this.ammoLeft--;
      if (b._hooks.ammoUsed) b.emit('ammoUsed', { unit: this.unit, left: this.ammoLeft, skill: this });
      if (this.ammoLeft <= 0) {
        // SkillSpec `ammoTail` (header Kinds; 'cycle' unless the spec says otherwise): the skill stays on until its last attack
        // is over (attackClock.js; one that is no swing of the loop, `windup` s before this strike: one attack interval from there)
        const ts = this.spec.ammoTail ?? 'cycle', u = this.unit;
        const rest = u.atkEnd > b.tickCount ? (u.atkEnd - b.tickCount) * TICK : Math.max(0, u.s.interval - windup);
        const tail = ts === 'cycle' ? rest : +ts;
        if (tail > 0 && !this.cast) this.cast = { hitsAt: [], next: 0, until: b.time + tail, tail: true };
        else this.end('ammo');
      }
    } else if (usedOverride && this.pending && !this.isTimed) {
      this.pending = false;
      if (!this.cast?.attack) this.end('instant');   // (the attack of a cast: the skill ends with its clip, _castTick)
    }
    if (this.spType === 'attack' && !skillAttack && !(this.active && this.isTimed)) this.gainSp(1, 'attack');
  }

  /**
   * End the active skill. onEnd runs while the skill's mods / range are still applied (end-of-skill effects — finishers,
   * bombardments — use the skill's stats and range; `active` is already false), then they are removed and `skillEnd`
   * fires — neither when onEnd re-activated the skill (the new cast owns both).
   */
  end(reason = 'end') {
    if (!this.active || this.kind === 'passive' && reason !== 'death') return;
    const u = this.unit;
    const b = this.battle;
    // a skill that held SP (a running timed skill, a clip cut short) gives no natural SP in the tick it ends (§37.521)
    if (this.isTimed || this._castLocksSp()) this._spHeldAt = b.tickCount;
    this.active = false;
    this.pending = false;
    this.cast = this.opening = null;   // a cast clip ended early (death, retreat, stop) loses a hit it had not made yet
    this.timeLeft = 0;
    this.ammoLeft = 0;
    this.ammoMax = 0;
    const n = this.activations;
    this._call('onEnd', { reason });
    // onEnd started the next cast (耀骑士临光 S2 retreats on its duration end and 不屈 redeploys her inside that call; the
    // deploy-timed skill starts again, PR #109): that cast owns the mods and its events — a trailing skillEnd would make
    // listeners (骑士戒律) clear the new cast and the client would see the skill off while it runs
    if (this.active || this.activations !== n) return;
    this._removeMods();
    const anew = this.restarts ?? 0;   // the ordinary attack begins anew (at its interval of now: the skill's mods are gone)
    if (anew & 6) restartAttack(b, u);
    if (b._hooks.skillEnd) b.emit('skillEnd', { unit: u, skill: this, reason });
    if (this.kind !== 'passive') b._ev(['skill', u.id, 0]);
  }

  /** The attack override to use for the next attack, or null. */
  attackOverride() {
    if (!this.active) return null;
    if (this.isTimed || this.kind === 'passive') return this.spec.attack || null;
    return this.pending ? (this.spec.attack || null) : null;
  }

  targetingOverride() {
    if (!this.active || !this.spec.targeting) return null;
    if (!this.isTimed && this.kind !== 'passive' && !this.pending) return null;
    return this.spec.targeting;
  }

  // ---- helpers for content -------------------------------------------------------------------------------
  // (non-finite arguments are ignored: a NaN timer/ammo count would keep the skill active forever)
  // (bullets added above the activation's most so far raise the bar's full mark: the bar drains one bullet at a time)
  addAmmo(n) {
    if (!this.active || this.kind !== 'ammo' || !Number.isFinite(n)) return;
    if (n > 0 && this.cast?.tail) this.cast = null;   // a bullet back in its `ammoTail`: the skill goes on
    this.ammoLeft += n;
    if (this.ammoLeft > this.ammoMax) this.ammoMax = this.ammoLeft;
  }
  extend(seconds) { if (this.active && Number.isFinite(this.timeLeft) && Number.isFinite(seconds)) this.timeLeft += seconds; }
  addCharge(n = 1) { if (!Number.isFinite(n)) return; this.charges = Math.max(0, Math.min(this.maxCharges, this.charges + n)); if (this.charges >= this.maxCharges) this.sp = this.spCost; }
  stop() { this.end('stopped'); }

  [Symbol.for('nodejs.util.inspect.custom')]() {
    return `Skill<${this.id} ${this.kind} sp=${this.sp.toFixed(2)}/${this.spCost} ch=${this.charges}${this.active ? ' active' : ''}>`;
  }
}
