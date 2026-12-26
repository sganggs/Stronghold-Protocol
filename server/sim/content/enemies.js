// server/sim/content/enemies.js — enemy special types (特训敌人) and individual enemy abilities (DESIGN §7).
//
// Battle side: install(battle) registers ONE set of global dispatch hooks per battle (ensureInstalled — idempotent,
// bosses.js calls it too) and attaches an ability list to every spawned enemy whose key has a kit in KITS.
// Every number comes from the enemy's talent / skill blackboard (data/enemies.json, merged with the wave template's
// `overrides[key].talents/skills` — the engine only applies `overrides.stats`). Numbers that exist nowhere in the
// data are named constants (enemies/helpers.js when several kit families use them, else in the family's file), marked
// [ASSUMED] or sourced from the official term table (gamedata_const termDescriptionDict) / PRTS.
//
// Runtime model: `enemy.mem.ab = { key, t (talent bb), tS (talent bbStr), sk {prefabKey → {cd, icd, sp, pr (priority), bb, bs}},
//   list [abilities], times, atkType, immune, … }`. An ability is a plain object with optional methods
//   spawn(b,e,a,ab) · dealt(c,…) ('damaged' by one of e's ATTACKS on an ally, non-element) · taken(c,…) ('damaged' on e,
//   non-element) · hitIn(c,…) ('hit' on e, late: after every other hit handler) · hitOut(c,…) ('hit' from e, early) ·
//   (`c.source` is null for 无来源 damage — element bursts; target-side reactions that must still fire, e.g. damage
//   sharing, read `c.source || c.credit`, `credit` naming the unit that filled the gauge) ·
//   before(c,…) (beforeAttack of e) · attack(c,…) · blocked(c,…) · unblocked(c,…) (its block ended, `c.blocker`: Battle._blockEnded) · killed(c,…) (return true = revived; the kill is then
//   hidden from later 'kill' handlers) · death(c,…) · status(c,…) (statusApplied on e) · burst(c,…) (elementBurst on e)
//   · tick(b,e,a,dt) every `iv` s (every tick when iv is 0) · skill: `cd`/`left`(=icd)/`cond`/`fire` (cooldown runs
//   continuously; fires when ready, the enemy can act and `cond` holds; `clip` = the skill's clip length in s, its
//   cooldown then counting from the clip's end — castNow; `atk: true` = an attack-class skill, cast in place of a
//   normal attack when ready at a swing's damage frame — attackSlotSkill; `own: true` with it = the skill has a trigger
//   selector of its own (`cond`), so its turn also comes with the attack ready and no swing — onTick). `sil: true` = the ability's handbook line
//   is flagged SILENCE (沉默 disables it: exactly the data's `format: "SILENCE"` lines). 萨卡兹枯朽战士 / 组长's
//   【污染秽蚀】 death fog is the one NORMAL line also silenced (archetypes.js kitPolluted, `enemy_1267_nhpbr` and
//   `_2` only): the owner's official-play recall of 2026-10-12 is that a death while silenced creates no fog, and
//   that recall contradicts the PRTS / in-game text 「不可沉默」 (DESIGN §30.23). stun / freeze / sleep block
//   skills. Enemy SP skills ("数次攻击后…"): SP +1 per attack, the (spCost+1)-th attack is the skill attack (official
//   粉碎攻坚手 text: spCost 2 = "攻击2次后，下一次攻击").
// Shared mechanics: reborn() — "首次被击倒后重生 / 第二形态" (the first KO is hidden from kill credit and bounty; a
//   rebirth of Reborn.duration s, untargetable and inert, then the new form); artsBarrier() — "吸收法术伤害的屏障"
//   (absorbs arts after RES); frontGuard() — "来自正面的伤害降低" (facing = walking direction or the bigger crowd);
//   unbalanced() — 失衡 detection (displacement beyond the enemy's own speed; engine displace() has no hook);
//   husk() — "被击倒时暂时变为…，一段时间后重生" (Revive[Trigger]: every knock-out of the first form ⇒ 1 s 重生 ⇒ a walking
//   hit-count husk — 隐匿 逐火 embers, the unblockable 再生 puppet — until the real death or its revival); every 重生
//   (reborn / husk / statue) clears the enemy's statuses and the buffs allies gave it (rebirthCleanse, PRTS 特殊机制
//   §重生 "清空自身身上除白名单外所有Buff"); a data-unarmed
//   enemy armed by a form (转译基底) sets `e.profile` noAttack / melee / dmgType / maxTargets and attacks through the
//   engine (ai.js enemyAttack); float() — 近地悬浮 (an air unit that
//   keeps its ground path, Unit.isFlying; kitSyufo / kitParrot lose it when stunned). `e.profile.canTarget(ally)` = the
//   enemy's own target rule (只攻击地面单位 …), applied by the engine to the candidates before its priority order; a
//   special priority (优先攻击防御力最高的… / 生命上限最高的…) sorts by its key, ties by taunt then latest deployed
//   (targeting.js aggroCmp — PRTS 索敌: 特殊优先级 → 仇恨值). Area effects — splash, blasts, area skills and statuses,
//   pulses, the zones an enemy leaves, chain / bounce jumps, 周围四格 additions, whole-column / whole-field skills —
//   select with areaAllies / areaAlliesInTiles / fieldAllies (targeting.js areaSelectable; PRTS 作战机制 §AOE伤害判定
//   "AOE的判定是对攻击范围内的每个可以被选中的敌人进行判定"): no 隐匿 ally, the one blocking the enemy included (GitHub #97), no untargetable
//   or sleeping one, no airborne 起飞 one for a ground enemy; 迷彩 is not checked (splash-type, 中点判定 / 格子判定 and
//   aura effects ignore it — ba.camou "无法躲避溅射类攻击", PRTS 异常效果 迷彩; the sites with no such reading are
//   [ASSUMED] in DESIGN §22.12). Buff auras select with auraAllies (auraSelectable: 隐匿 kept out, 起飞 not). A locked
//   target (an attack's, a channel's, a C4's) is hit as a direct pick, only the others around it as an area
//   (targetAndArea). Until 0.1.2 they took every ally in the area (GitHub issue #32 item 6; DESIGN §22.12). An airborne ally
//   (起飞, flag `liftoff`) is no target of a ground enemy (对地规避, targeting.js evadesGround): targetsNear / allTargets
//   skip it through canTargetAlly, the area selectors through areaSelectable, and the engine refuses a ground enemy's
//   damage and statuses on it. Not selections, so they still reach it (`ignoreSelect`): abilities PRTS marks "无视无法
//   选择 / 无视(目标)可选性" (【污染秽蚀】, 【盲信之誓】, 萨卡兹悖谬暴虐兵长's 暴击 splash, 假想敌：淤困's burst spread),
//   direct picks of the attacker (碎铳之簧's counter — PRTS 异常效果 "'直接选中'的能力…不受这些仅在选择时生效的异常效果
//   制约"), the blasts of flying units credited to a ground leader (刺胄之弹, 斩胄之剑 / 破胄之锤) and the ticks of a debuff
//   already on it (出血, 沙狱, “庞贝”'s burning, 淤困, 【自然涌动】 — a tick selects nobody). Ground enemies' buff auras
//   (深池伙友卫队, 扎罗's 远古威慑) and the sourceless 毒雾 of 假想敌：蚀裂 still reach it [ASSUMED, §21.22] while keeping
//   a 隐匿 ally out; 寒霜's aura (PRTS: its debuff "无视隐匿状态起作用") and map / tile effects (“墓碑” — PRTS: a map effect —,
//   【国度】, the chimera's 源石污染区 [ASSUMED]) reach every ally.
//
// Special types (factions.json):
//   FLY        — engine (FLY motion, ranged-only targeting). Flyer kits in enemies/fly.js (御4, 护障, 寒霜, 萨科塔之翼/眼, 黑云 …).
//   TIMES 频次 — "需要N次伤害击倒": maxHp := N hits; engine buff flag hitCount — every damage instance (any type, element
//                bursts included) removes exactly 1 on its own DamageInfo (茶器 hitCountArts: only arts and true
//                instances remove 1, phys and 元素伤害 remove 0 — DESIGN §35.32, PRTS 青瓷茶器); HP loss
//                (loseHp) bypasses the rule. The faction's enemies
//                create those units (death spawns, embers, blades, 再生).
//   ELEMENT    — element damage on hit = ATK × ep_damage_ratio into the ally's gauge. 侵蚀 (erosion) is an engine
//                gauge whose burst is the official one (termDescription ba.dt.erosion: "永久降低100点防御力并受到800点物理伤害").
//   DOT        — damage zones (污染秽蚀: true damage, one tick per second however many cover a unit, "可对空，无视无法选择"
//                — `ignoreSelect`, 起飞 / 隐匿 allies included; 燃烧区域: the enemy's area selection — PRTS 集团军重型火炮
//                "碰撞不受迷彩制约，不可对空", no 无视无法选择 —, so no 起飞 or 隐匿 ally; 假想敌：蚀裂's sourceless
//                毒雾 skips a 隐匿 ally, not a 起飞 one), bleeding (removed by healing), pulsing damage around an enemy
//                (area selection).
//   INVISIBLE  — permanent `stealth` flag (engine: untargetable unless blocked or revealed). An operator's radius area
//                damage skips an unblocked one too (Battle.foesInRadius: profession splash around a struck target,
//                skill circles — PRTS 作战机制 §AOE伤害判定 "对攻击范围内的每个可以被选中的敌人进行判定"; until 0.1.1 it
//                still hit it); tile selectors (enemiesInKeys) always skipped it. After a block it hides again only
//                STEALTH_RESTORE (3) s later — or after the "（解除阻挡N秒后恢复）" of its PRTS page (STEALTH_RESTORE_BY_KEY,
//                清明's veil 0 s) — Battle._stealthSwitch / targeting.js enemyStealthed (until 0.1.2: at once).
//                The mirror rule for an ally's 隐匿 — enemy area effects skip it even when it blocks the enemy (0.1.3, GitHub #97) — is areaAllies.
//   REFLECTION — 折射 (ba.refraction "生效时，法术抗性+70"): RES +refracting.magic_resistance while NOT silenced
//                (the ability line is SILENCE-flagged: silencing turns it off); 镜膜 also gets max HP +100 % until its first silence, which permanently stops its fan.
//   SPECIAL    — mostly stats; prisoners, 穿刺手, 暴虐兵长, 镜卫, 动力装甲 … in enemies/special.js.
// Every enemy key of data/enemies.json is either in KITS (this file), BOSS_KEYS (bosses.js) or STATS_ONLY (with the
// reason) — pinned by test/content/enemies_bosses.test.js. Bounty (悬赏) leaders are included: multi-form ones
// (巨大的丑东西, 杰斯顿, 自在, 锏, 扎罗) get their second form; event-only mechanics (芦苇, 摄影区, 狂欢时刻, 悬索桥, 唤血祭坛,
// 封冻/供暖器, 赘生甲壳, 锁链, 血债账款, 晦明) have no counterpart in this mode and are listed where they apply.
//
// fx kinds emitted (battle.fx(kind, {x, y, …})): 'explode' {r, kind} · 'zone' {r, dur, kind} · 'telegraph' {r, dur,
//   kind, tiles?, id?, form?} (delayed strikes, charges, 'reborn' with form 'reborn') · 'beam' {from, to, kind} ·
//   'summon' {id, key} · 'ember' {id, hits, dur, form: 'husk'} · 'revive' {id, kind?, form: 'form2' | 'revived' | 'fly'}
//   · 'stone' {id, dur, form: 'stone'} · 'blink' {id, fx, fy} · 'charge' {id, tx, ty} · 'expose' {id} · 'shieldBreak'
//   {id} · 'liberate' {id, form: 'liberty'} · 'phase' {id, kind, dur?, form?} (form changes — 掠海漂移体 'crawl', 暴鸰
//   'bombed', translator_*, a prisoner's 'warning' — and barrier / charge states) · 'lpLoss' {value, reason} · 'steal' · 'ignite'. Forms go through
//   setForm(): the unit keeps it (`e.form`, UnitInfo `form`) and the fx's `form` is the model's clip set from then on
//   (render/app.js → UnitView.setForm, units.js FORMS); the client keeps every fx with a `form` through catch-ups and
//   hidden tabs (shared/protocol.js fxForm).
// Custom hook: 'lpLoss' {amount, reason, source} — leader "扣除目标生命" effects; also summed into result.lpLoss.
//
// Code layout (0.2.0): this file installs the battle-wide dispatch hooks (ensureInstalled), runs the global
// dispatchers, builds KITS from the kit families and lists STATS_ONLY; the rest lives in server/sim/content/enemies/ —
//   helpers.js      constants several families use, per-battle state, ability bookkeeping (abOf / attach / dispatch, T,
//                   canCast …), selection and damage helpers (elem, hurt, areaAllies & friends, zone, spawnChildren,
//                   setForm, lpLoss, expose …)
//   archetypes.js   ability building blocks (stealth, splashAttack, deathBoom, refraction, float, reborn, husk, statue,
//                   artsBarrier, bleed, pollution, dmgZone, skill(), blinkForward …) and the archetype kits reused by
//                   several keys (kitEp, kitStealth, kitTimes, kitRefraction, kitPrisoner, kitDeathSpawn, kitStun3 …)
//   invisible.js, times.js, element.js, dot.js, reflection.js, fly.js, special.js — one file per special type
//                   (factions.json): its kits, its kit-only constants and its part of KITS
//   passengers.js   shared 载客 for the two carriers in special.js (伊利昂的木驮兽, “越长尘”)
//   leaders.js      bounty (悬赏) leaders: kitLeaderMisc (single form) and the multi-form kits
// Every name this file exported before the split is still exported from here.

import { TICK } from '../constants.js';
import { stOf, abOf, attach, safe, dispatch, canCast, elem, alliesInTiles, castSlot, clipSpeed, playClip } from './enemies/helpers.js';
import { INVISIBLE_KITS } from './enemies/invisible.js';
import { TIMES_KITS } from './enemies/times.js';
import { ELEMENT_KITS } from './enemies/element.js';
import { DOT_KITS } from './enemies/dot.js';
import { REFLECTION_KITS } from './enemies/reflection.js';
import { FLY_KITS } from './enemies/fly.js';
import { SPECIAL_KITS } from './enemies/special.js';
import { LEADER_KITS } from './enemies/leaders.js';
import { REGULATION_KITS } from './enemies/regulation.js';
import { hypot } from '../detmath.js';
import { attackUnused, startAttackClock } from '../ai.js';

export {
  EROSION, EROSION_BURST, HUSK_REBIRTH, nthOf, abOf, attach, T, silenced, canCast, unbalancedNow, elem, hurt, alliesInTiles,
  targetsNear, allTargets, areaAllies, areaAlliesInTiles, fieldAllies, auraAllies, targetAndArea, byPriority, zone,
  remainingRoute, stayRoute, spawnChildren, stepToward, setHits, hitCount, isHitCount, setForm, lpLoss, expose,
  castSlot,
} from './enemies/helpers.js';
export { TRANSLATOR_CHANGE } from './enemies/leaders.js';
export { BOMBD_RELEASE, BOMBD_POST_DELAY } from './enemies/fly.js';
export { HOVER_KEYS, blinkForward } from './enemies/archetypes.js';

// ---------------------------------------------------------------------------------------------------------------
// per-battle state + installation

/** Register the global dispatch hooks once per battle (idempotent). */
export function ensureInstalled(b) {
  const st = stOf(b);
  if (st.installed) return st;
  st.installed = true;
  b.on('enemySpawn', ({ enemy }) => onSpawn(b, enemy), { priority: 100 });
  b.on('hit', (c) => onHitOut(b, c), { priority: 200 });
  b.on('hit', (c) => chaliceShare(b, c), { priority: -400 });
  b.on('hit', (c) => onHitIn(b, c), { priority: -500 });
  b.on('damaged', (c) => onDamaged(b, c), { priority: 50 });
  b.on('beforeAttack', (c) => onBeforeAttack(b, c), { priority: 50 });
  b.on('enemyTurn', (c) => onEnemyTurn(b, c), { priority: 50 });
  b.on('attack', (c) => { if (c.attacker && c.attacker.side === 'enemy') dispatch(b, c.attacker, 'attack', c); }, { priority: 50 });
  b.on('blocked', (c) => dispatch(b, c.enemy, 'blocked', c), { priority: 50 });
  b.on('unblocked', (c) => dispatch(b, c.enemy, 'unblocked', c), { priority: 50 });
  b.on('kill', (c) => onKill(b, c), { priority: 1000 });
  b.on('death', (c) => onDeath(b, c), { priority: 50 });
  b.on('beforeStatus', (c) => {
    const ab = c.target && c.target.mem && c.target.mem.ab;
    if (!ab) return;
    if (ab.immune && ab.immune.has(c.status)) c.cancel = true;
  }, { priority: 50 });
  b.on('statusApplied', (c) => { if (c.target && c.target.side === 'enemy') dispatch(b, c.target, 'status', c); }, { priority: 50 });
  b.on('heal', (c) => {
    // 逐腐兽 bleeding ends when the target receives healing (natural regeneration excluded)
    if (c.amount > 0 && c.target && c.target.side === 'ally' && !(c.opts && c.opts.regen) && c.target.findBuff('ab:bleed')) b.removeBuff(c.target, 'ab:bleed');
  }, { priority: -50 });
  b.on('elementBurst', (c) => onBurst(b, c), { priority: 50 });
  b.on('tick', (c) => onTick(b, c.dt), { priority: 50 });
  b.on('battleEnd', ({ result }) => { if (st.lpLoss > 0 && result) result.lpLoss = (result.lpLoss ?? 0) + st.lpLoss; });
  return st;
}

export function install(battle) { ensureInstalled(battle); }

export function registerMeta() {}

// ---------------------------------------------------------------------------------------------------------------
// global dispatchers

function onSpawn(b, e) {
  // Regulation-only keys stay out of KITS: test/content/enemies_bosses.test.js requires every KITS key in the default
  // enemies.json. The fallback is the act3 record (absent from the default table).
  const key = e.def.raw?.effectRef ?? e.defId;
  const kit = KITS[key] || REGULATION_KITS[key];
  if (typeof kit !== 'function') return;
  const ab = abOf(b, e);
  const list = safe(b, e, () => kit(ab, e, b)) || [];
  attach(b, e, list);
}

function onHitOut(b, c) {
  const s = c.source;
  if (!s || s.side !== 'enemy' || !s.mem.ab || c.dmg.cancel) return;
  const ab = s.mem.ab;
  if (ab.atkType && c.dmg.isAttack && c.dmg.type !== 'element') c.dmg.type = ab.atkType;
  dispatch(b, s, 'hitOut', c);
}

function onHitIn(b, c) {
  const t = c.target;
  if (!t || t.side !== 'enemy' || !t.mem.ab || c.dmg.cancel) return;
  dispatch(b, t, 'hitIn', c);
}

function onDamaged(b, c) {
  const { source: s, target: t, dmg } = c;
  if (!dmg || dmg.type === 'element') return;
  if (t && t.side === 'enemy' && t.mem.ab) dispatch(b, t, 'taken', c);
  if (s && s.side === 'enemy' && s.mem.ab && dmg.isAttack && t && t.side === 'ally') dispatch(b, s, 'dealt', c);
}

function onBeforeAttack(b, c) {
  const a = c.attacker;
  if (!a || a.side !== 'enemy' || !a.mem.ab) return;
  if (!c.isSkill && attackSlotSkill(b, a, c)) return;
  dispatch(b, a, 'before', c);
}

/**
 * An attack-class skill (`atk: true`: its official ability is a MeleeAttack / RangedAttack, the class of the normal
 * attack — PRTS 「触发索敌和普通攻击相同」) takes the attack's turn instead of running beside it — PRTS 盐风主教昆图斯, the
 * site's 「关于技能」 rules: 「大多数技能自动触发会占用攻击间隔（即可以攻击时不进行攻击，改为触发技能…）」. When a swing
 * reaches its damage frame and such a skill is ready (cooldown run out), castable and its `cond` holds, the skill is cast
 * and the strike is not made, the attack interval running on as after a strike; no target, no swing, no skill. Several
 * ready: the highest data priority, equal ones at random (`b.rng`) — 「同时存在多个可触发的技能时，优先级最高的技能优先
 * 触发，优先级相同则随机触发其中之一」. Its cooldown counts from the end of its clip (`clip`, castNow: 「同一技能的冷却时间
 * 于该技能结束时开始计时」), so 盐风主教昆图斯's third-form 【大潮】 (cooldown 3.5 + its 1.667 s clip, attack interval 3.5)
 * is not ready at the next turn and alternates with the attack — arknights.wiki.gg: never "Great Tide twice in a row"
 * (an interval past 5.167 s gives it every turn: a loss of attack speed alone, 寒冷, does not stretch the clip, bosses.js QUINTUS_CLIP).
 * The next swing waits for the skill's clip when that is longer than the attack interval (attackSlotSkill: 高准度伦蒂尼姆城防
 * 自行炮's 10 s Cannon over its 6 s interval, W's 4.8 s C4 over 4: the official unit is held by its ability's clip and
 * cannot attack inside it; DESIGN §35.54). [ASSUMED] (no source): readiness checked at the damage frame, not when the
 * swing starts (a skill that becomes ready during the wind-up takes that turn; PRTS 「可以攻击时」 reads as the swing's
 * start, where the attack would go ahead and the skill wait one turn), the skill's effect at the attack's damage frame (not
 * its own clip's), no attack-clip stand after it (昆图斯 is 自缚).
 */
function attackSlotSkill(b, e, c) {
  const a = attackTurnSkill(b, e);
  if (!a) return false;
  c.targets = [];
  // (the interval runs since the swing's start; the unit is held by the skill's clip when that is longer [ASSUMED: DESIGN §35.54])
  if (a.castLeft > 0) e.atkCd = Math.max(e.atkCd, a.castLeft);
  return true;
}

/**
 * The attack's turn of enemy `e` has come: cast its ready attack-class skill (`atk`) — the highest priority (`a.pr`, else
 * the data's `sk.pr`), equal ones at random (`b.rng`) — and return that ability, or return null (the turn goes to the
 * attack).
 * The engine's swing calls it at the damage frame (attackSlotSkill); a kit whose leader attacks through its own loop
 * (假想敌：管 / 弦's strikes on 余音, “萨米的意志”'s 【冰凌】: bosses.js) calls it when that loop's attack is due and has a
 * target, and skips the attack when it returns true (DESIGN §35.29). `ownOnly`: only the skills with a trigger selector
 * of their own (`own`) — the turn of an attack that is ready with no swing (onTick). `wound`: the skills played on their own
 * clip (`wind`: onEnemyTurn) instead of the others.
 */
export function attackTurnSkill(b, e, ownOnly = false, wound = false) {
  const ab = e.mem.ab;
  if (!ab) return null;
  let ready = null, top = -Infinity;
  for (const a of ab.list) {
    if (!a || !a.atk || !a.fire || a.cd == null || a.left > 1e-9 || (ownOnly && !a.own) || (a.wind > 0) !== wound) continue;
    if (!canCast(e, a.sil, b) || (a.cond && !safe(b, e, () => a.cond(b, e, a)))) continue;
    const pr = a.pr ?? ((a.sk && a.sk.pr) || 0);
    if (pr > top) { top = pr; ready = [a]; } else if (pr === top) ready.push(a);
  }
  if (!ready) return null;
  const a = ready.length > 1 ? b.rng.pick(ready) : ready[0];
  castNow(b, e, a);
  return a;
}

/**
 * The attack of `c.enemy` is ready and none is under way (ai.js enemyAttack): a skill with its clip's strike frame (`wind`) is
 * cast now, before the attack looks for a target, and takes its place: a ready skill is picked as the attack would start, and
 * strikes on its own clip (castNow). The attack interval restarts as after a strike, at the clip's length at least; `resets`
 * (`_resetMainAbilityCdWhenCastEnd`): it restarts as the clip ends. The refusals are those of a normal attack.
 */
function onEnemyTurn(b, c) {
  const e = c.enemy, f = e.s.flags;
  if (f.fear || f.disarm || (f.tremble && e.blockedBy)) return;
  const a = attackTurnSkill(b, e, false, true);
  if (!a) return;
  startAttackClock(b, e, a.castLeft);
  c.cast = true;
}

/**
 * Cast content skill `a` of enemy `e` now: its cooldown restarts — counted from the end of its clip when the kit gives
 * its length (`a.clip`, s: PRTS 「同一技能的冷却时间于该技能结束时开始计时」), else from the cast —, then it fires: at once, or
 * with `a.wind` on its clip's strike frame (helpers.js playClip). `a.aim`: what it picks as the cast starts (`a.aimed` for `fire`);
 * `a.over`: the clip is over, or was cut.
 * Under 迟钝 the clip plays as much slower as the enemy moves (Unit.s.slowDown), except a `steady` one (its ability's `_affectedBySlowDown` 0).
 */
function castNow(b, e, a) {
  a.castLeft = a.clip > 0 ? a.clip / clipSpeed(e, a.steady) : 0;   // what is left of its clip
  a.left = Math.max(TICK, a.cd + a.castLeft);
  a.casts = (a.casts ?? 0) + 1;
  e.skillAnimUntil = b.time + 0.5;
  // display only: the skill slot it uses (render/app.js 'cast'); an attack-class one with its clip (DESIGN §35.57)
  if (a.sk) castSlot(b, e, a.sk, a.atk ? a.castLeft : null);
  if (a.aim) a.aimed = safe(b, e, () => a.aim(b, e, a));
  if (!(a.wind > 0)) { safe(b, e, () => a.fire(b, e, a)); return; }
  playClip(b, e, {
    wind: a.wind, clip: a.clip, steady: a.steady, sil: a.sil, turn: !!a.atk, fire: () => a.fire(b, e, a),
    done(cut) {
      if (cut) { a.left = Math.max(TICK, a.cd); a.castLeft = 0; }
      if (a.over) a.over(b, e, a);
      if (a.resets) startAttackClock(b, e);
    },
  });
}

function onKill(b, c) {
  const v = c.victim;
  if (!v || v.side !== 'enemy' || !v.mem.ab) return;
  if (dispatch(b, v, 'killed', c) && v.hp > 0) c.stopPropagation = true; // revived: not a kill for anyone else
}

function onDeath(b, c) {
  const u = c.unit;
  const st = stOf(b);
  if (u && u.side === 'enemy' && u.mem.ab) dispatch(b, u, 'death', c);
  if (st.deathWatch.size) for (const w of [...st.deathWatch]) { if (!w.alive) { st.deathWatch.delete(w); continue; } dispatch(b, w, 'otherDeath', c); }
}

function onBurst(b, c) {
  const t = c.target;
  if (!t) return;
  if (t.side === 'enemy') { if (t.mem.ab) dispatch(b, t, 'burst', c); return; }
  // 假想敌：淤困 parasite: the host's burst spreads the same element to the 4 neighbouring allies — PRTS 天赋 "（中点判定，
  // 无视目标可选性，不受迷彩制约）": every ally there, 隐匿 / untargetable / airborne 起飞 ones included (`ignoreSelect`)
  const par = t.findBuff('ab:parasite');
  if (par && par.data && par.data.src) {
    const src = par.data.src;
    for (const o of alliesInTiles(b, t.tileR, t.tileC, 'plus', 1)) if (o !== t) elem(b, src, o, c.element, par.data.spread, { ignoreSelect: true });
  }
}

function onTick(b, dt) {
  const list = b.enemies;
  const n = list.length;
  for (let i = 0; i < n; i++) {
    const e = list[i];
    if (!e || !e.alive || e.mem.carrier || !e.mem.ab) continue;
    const ab = e.mem.ab;
    for (let j = 0; j < ab.list.length; j++) {
      const a = ab.list[j];
      if (!e.alive) break;
      if (a.tick) {
        if (!(a.sil && e.s.flags.silence)) {
          if (!(a.iv > 0)) safe(b, e, () => a.tick(b, e, a, dt));
          else {
            a._acc = (a._acc ?? 0) + dt;
            let k = 0;
            while (a._acc >= a.iv - 1e-9 && k++ < 4 && e.alive) { a._acc -= a.iv; safe(b, e, () => a.tick(b, e, a, a.iv)); } // loop-cap: at most 4 ability ticks
          }
        }
      }
      if (a.fire && a.cd != null) {
        // 迟钝 slows the cooldown (EnemySkill.OnTick: the time × SLOW_DOWN), not the SP of a skill that counts it (`sp`)
        const clip = a.castLeft > 0 ? Math.min(dt, a.castLeft) : 0;
        if (clip) a.castLeft -= clip;
        a.left -= a.sp ? dt : clip + (dt - clip) * e.s.slowDown;
        // an attack-class skill (`atk`) waits for the attack's turn instead (attackSlotSkill)
        if (!a.atk && a.left <= 1e-9 && canCast(e, a.sil, b) && (!a.cond || safe(b, e, () => a.cond(b, e, a)))) castNow(b, e, a);
      }
    }
    // An attack-class skill with a trigger selector of its own (`own`: 卢西恩 / 不祥幻影's aoe, 「仅在半径2范围内存在我方单位时
    // 触发」) also takes a turn when the attack is ready and no swing started this tick — the attack has no target (a melee
    // enemy nobody blocks: 卢西恩 past his blocker) —, PRTS 「可以攻击时不进行攻击，改为触发技能」 read as the attack's
    // cooldown being over (DESIGN §35.29). The attack cooldown restarts as after a strike, or at the skill's longer clip
    // (DESIGN §35.54). [ASSUMED] the effect comes at once (no wind-up: no swing), and the refusals of a
    // normal attack hold (恐惧 / 缴械 / 战栗 while blocked); an enemy that makes no normal attack (`profile.noAttack`) has
    // none to give up, its cooldown still running out.
    if (ab.ownTurn && e.alive && attackUnused(b, e)
      && !e.s.flags.fear && !e.s.flags.disarm && !(e.s.flags.tremble && e.blockedBy)) {
      const a = attackTurnSkill(b, e, true);
      if (a) startAttackClock(b, e, a.castLeft);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// KITS: enemyKey → (ab, e, battle) => ability list. One line per key (name · what), in the family files
// (enemies/*.js); spread here in the original order — the same keys in the same order as before the split.

export const KITS = Object.freeze({
  ...INVISIBLE_KITS,
  ...TIMES_KITS,
  ...ELEMENT_KITS,
  ...DOT_KITS,
  ...REFLECTION_KITS,
  ...FLY_KITS,
  ...SPECIAL_KITS,
  ...LEADER_KITS,
});

/** Keys deliberately left to their data stats (reason). */
export const STATS_ONLY = Object.freeze({
  enemy_1000_gopro_2: 'plain melee', enemy_1001_bigbo: 'plain leader (bounty)', enemy_1005_yokai: 'FLY, no attack (engine)',
  enemy_1005_yokai_2: 'FLY ranged (engine)', enemy_1005_yokai_3: 'FLY ranged (engine)', enemy_1006_shield: 'heavy defender',
  enemy_1006_shield_2: 'heavy defender', enemy_1006_shield_3: 'heavy defender', enemy_1007_slime: 'plain',
  enemy_1010_demon: 'plain', enemy_1010_demon_2: 'plain', enemy_1041_lazerd: 'FLY arts (engine)', enemy_1041_lazerd_2: 'FLY arts (engine)',
  enemy_1043_zomsbr: 'regen is data (hpRecoveryPerSec 80)', enemy_1061_zomshd: 'regen is data (hpRecoveryPerSec 200)',
  enemy_1046_agent: 'plain', enemy_1071_dftman: 'plain', enemy_1092_mdgint: 'plain (bounty)',
  enemy_1251_lysyta: 'R-series armour interaction absent', enemy_1251_lysyta_2: 'same',
  enemy_1252_lysytb_2: 'same', enemy_1254_lypa_2: 'no listed ability', enemy_1325_cbgpro: 'plain', enemy_1325_cbgpro_2: 'plain',
  enemy_1381_winman: 'plain', enemy_1381_winman_2: 'plain', enemy_1387_winshd: '封冻/供暖器 zones absent', enemy_1415_mmkabi_2: 'chains absent',
  enemy_1433_dsbasi: 'plain', enemy_1433_dsbasi_2: 'plain', enemy_1438_dspred: '赘生甲壳 absent',
  enemy_2002_bearmi: 'plain', enemy_2002_bearmi_2: 'plain',
  enemy_9012_acloon: '炎佑 is a bond summon (bonds.js)', enemy_10040_cnvbln: '狂欢时刻 absent', enemy_10043_sailor: 'bridges absent; cannon teleport speed is devices.js',
  enemy_10073_mpcar: 'plain', enemy_10124_uashld_2: 'taunt is data; 矿工游击队 absent',
});

// 圣杯 damage sharing (PRTS 愧悔魂灵圣杯: "令半径1.7范围内…行动方式为地面的敌方单位受到的伤害降低至5%…以此减少的伤害以真实
// 伤害的形式由自身承受"): a ground enemy near a living chalice keeps `share` (takeDmg.damage_scale 0.05) of the damage, the
// chalice takes the rest as true damage. Until round 58 it was the other way round (the enemy kept 95 %). [ASSUMED] still:
// the split happens on the raw amount before DEF / RES (PRTS: priority −3000, after them), 斩杀 is not exempted, and the
// first chalice in range takes it (no "already shared by another chalice" mark).
function chaliceShare(b, c) {
  const st = stOf(b);
  if (!(st.chalices > 0)) return;
  const t = c.target;
  if (!t || t.side !== 'enemy' || t.isFlying || c.dmg.cancel || c.dmg.type === 'element' || (c.dmg.tags && c.dmg.tags.includes('chalice'))) return;
  for (const o of b.enemies) {
    if (!o.alive || o === t || o.defId !== 'enemy_1430_lrrook' || !o.mem.ab) continue;
    const a = o.mem.ab.list[0];
    if (!a || !(a.share > 0) || hypot(o.x - t.x, o.y - t.y) > a.r) continue;
    const kept = c.dmg.amount * a.share;
    const part = c.dmg.amount - kept;
    c.dmg.amount = kept;
    // a 无来源 burst's share stays 无来源, credited like the burst (attack/element.js)
    b.dealDamage(c.dmg.sourceless ? c.credit : c.source, o, { amount: part, type: 'true', canDodge: false, sourceless: c.dmg.sourceless, tags: [...(c.dmg.tags || []), 'chalice'] });
    break;
  }
}
