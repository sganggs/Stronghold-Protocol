// server/sim/ai.js — operator attack loop and enemy AI (route following, blocking, attacks) (DESIGN §5.5).
//
// Operators/tokens: the attack interval counts down whatever holds them; when ready and a valid target exists the
// DEFAULT skill trigger is checked ("about to attack"), then the swing starts (its targets locked, the next cycle counted
// from now) and strikes after its wind-up (allyWindup) with the effective profile (profession profile + active skill
// overrides). Ranged profiles fire projectiles; damage applies on impact.
// Enemies: follow compiled route legs (move / wait / disappear / appear). WALK legs follow the official flow field
// of the leg's target (grid.js, research 08 §3.4): from the tile it stands on the enemy walks straight to the centre
// of `next[tile]`, then on to `next[next[tile]]` … (tile centre to tile centre, so the Bresenham line-of-sight check
// of the smoothing guarantees it never clips a wall or crate corner); the plan is re-read when the grid version
// changes (obstacles) or content displaces the enemy (route.pts = null). FLY legs fly straight between checkpoints; the
// path always follows `motion` — a hovering (近地悬浮) enemy is an air unit for targeting and blocking (Unit.isFlying)
// but walks the ground. An unblocked enemy touching an ally with free block capacity — within its block radius (0.7071
// ground, 0.8944 air, devices 0.4472; Battle._checkBlock) — is blocked, moving or not (stunned or frozen too: GitHub
// #232), so an enemy overlapping an operator is taken over once its blocker is gone; never one holding 不可阻挡 (恐惧,
// 诱导, 浮空, 沉睡): an enemy falling asleep is let go by its blocker, whose slot frees, and stays where it is until it
// wakes (DESIGN §24.9). Blocked enemies fight their blocker (ranged ones may pick anyone in
// range, blocker first); every blocker whose attack hits enemies — a ranged operator on a melee tile included — may
// always target the enemies it blocks, in range or not, whatever its facing, and targets them first (acquireTargets,
// Battle.blockedTargets; user playtest #6: "阻挡了就一定要能打到"); a heal attack keeps selecting injured allies while
// its unit blocks (PRTS 卫戍协议/帮助 "对于医疗干员（咒愈师分支除外），攻击目标为需要治疗的单位"). An ally target
// (Battle.setAllyTarget: 白铁's 铁钳号·原型机, an enemy-camp summon our operators attack, 嘲讽等级 −2) on the range comes after
// every enemy (acquireTargets) and a ranged attack flies to it like to an enemy.
// Every attack — an enemy's (attackWindup) and, since §37.522, an operator's or summon's (allyWindup) — strikes on the
// first frame after its clip's strike frame, counted from its swing's start (attackClock.js: the client's timing of an attack,
// its interval and its clip; a stun before then cuts the swing — enemyAttack, GitHub #187; cutSwing). The allies locked when the swing starts are the ones it hits, even if
// they leave range before the frame (PRTS 作战机制 锁定人数; a melee hit settles on that ally, a ranged shot chases).
// An operator whose attack is due on this tick keeps the target they had before enemies moved (noteAttackCommit;
// a `rangeAoe` / `allInRange` attack and a heal are not snapshotted); a swing locks its targets, a heal's too, and a
// `rangeAoe` / `allInRange` attack selects at the strike (strikeIfDue). Unblocked ranged enemies attack allies within their radius and stand for
// each attack's clip — through its wind-up and until the clip ends — then walk on (attackStand, GitHub #58;
// ATTACK_PAUSE after the strike when no clip is known; 「不停止移动」 attackers never stop); every enemy whose block ends
// after its strike (its blocker stunned by that strike, knocked out, retreated) stands for the rest of the clip too
// (PRTS 状态机: an enemy's COMBAT state ends with its attack, not with its blocker); the candidates pass the
// enemy's own rule (`e.profile.canTarget`) and are ordered
// blocker → taunt → latest deployed (targeting.js sortAllyTargets). An enemy's damage type is its data's unless content
// arms it (`e.profile.dmgType`: 转译基底's forms, whose data never attacks). Reaching the final leg's end = leak — on a
// portal entrance it is a teleport to the far exit and a walk to that side's blue door instead (portalPickup). A `fear`
// (恐惧) status suspends the route: the enemy runs between random checkpoints away from the fear's source (fear.js
// moveFeared; a self-inflicted fear flutters inside its own tile); an `attract` (诱导) status walks it to the status
// point instead (moveAttracted); both re-plan the route when released (恐惧 outranks 诱导).

import { ATTACK_PAUSE, ALLY_COLLIDER_RADIUS, MOVE_SCALE, PROJECTILE_SPEEDS, PROJECTILE_SPEED, BOOMERANG_RETURN_SPEED, COLS, CHAIN_RADIUS, TICK } from './constants.js';
import { attackDue, foeDue, leaveAttack, runClock, startClock, swingPlan, waitTicks } from './attackClock.js';
export { attackCountdown, attackDue, clipScale, clipTicks, intervalOver, leaveAttack, reachTicks, startClock, strikeFrames, swingPlan, waitTicks } from './attackClock.js';
import { sortEnemyTargets, sortAllyTargets, canTargetEnemy, canTargetAlly, tileKeyOf, birthLocalTargets, enemyStealthed } from './targeting.js';
import { straightClear } from './grid.js';
import { moveFeared, endFear } from './fear.js';
import { hypot, powi } from './detmath.js';
import { STEALTH_FORMS } from '../../shared/enemyForms.js';
import { PLUGIN_TIMES_MAX } from '../../shared/plugins/limits.js';

// ---------------------------------------------------------------------------------------------------------------
// profiles

/** Effective attack profile of an ally unit (base profile + active skill overrides). */
export function effectiveProfile(u) {
  const base = u.profile;
  const sk = u.skill;
  const ov = sk ? sk.attackOverride() : null;
  const tg = sk ? sk.targetingOverride() : null;
  if (!ov && !tg) return base;
  const p = Object.assign({}, base);
  p.isSkill = true;
  if (ov) {
    for (const k in ov) {
      if (k === 'onHit') p.skillOnHit = ov.onHit;
      else if (k === 'onEachHit') p.skillOnEachHit = ov.onEachHit;
      else if (k === 'dmgMul' && typeof ov.dmgMul === 'number') p.skillDmgMul = ov.dmgMul;
      else p[k] = ov[k];
    }
    if (ov.dmgType === 'heal' && !p.heal) p.heal = { mode: 'single' };
    if (ov.dmgType && ov.dmgType !== 'heal' && !ov.heal) p.heal = null;
  }
  if (tg) {
    if (tg.maxTargets != null) p.maxTargets = tg.maxTargets;
    if (tg.priority) p.priority = tg.priority;
    if (tg.allInRange != null) p.allInRange = tg.allInRange;
    if (tg.canHitFly != null) p.canHitFly = tg.canHitFly;
  }
  return p;
}

// ---------------------------------------------------------------------------------------------------------------
// ally attack loop

/**
 * The clip `u` swings with now (data `attackAnim` / `skillAnims`, the model's clips the client plays): that of the mode a
 * summon is in (`formAnims`: 凯尔希's Mon3tr during her S2, §37.549), else its skill's own
 * clip while that skill runs — not a passive; an instant skill's "next attack" runs until that attack is made, and a clip
 * the client plays once for the cast (`cast`, §37.543) is that attack's only, not the ones of a skill that lasts —,
 * else its attack clip — or, with a skill whose stance is there as long as it is carried (`carried`: 引星棘刺 S3, 望 S2, the
 * passive 傀影 S2), that stance's; null when that clip has no strike frame (a channelled beam's loop — 逻各斯 S2, whose hits come at
 * the skill's own cadence) or none is known. Not the client's 0.5 s ANIM.SKILL window (`skillAnimUntil`: a passive's
 * deployment, a moment skill's cast): the attacks after it are plain ones (Grok review of §37.522: 森蚺's first
 * swing, 莱伊 / 松果 S1's follow-up took the skill clip). While it blocks an enemy an operator with a blow of its own for
 * that strikes with it (`blocked`: 银灰's Combat, §37.545).
 */
function swingClip(u) {
  const d = u.def;
  if (!d) return null;
  const sk = u.skill;
  const own = (sk && d.skillAnims?.[String(d.skill?.index ?? 0)]) || null;
  if (u.form && d.formAnims?.[u.form]) return d.formAnims[u.form];
  if (own && sk.active && sk.kind !== 'passive' && !(own.cast && sk.isTimed)) return own;
  return own?.carried ? (own.carried === true ? own : own.carried) : d.attackAnim;
}

/** The clip of the swing `u` makes now, its blow at the enemies it blocks included; null when none is known. */
function allyClip(b, u) {
  const c = swingClip(u);
  return (c?.blocked && u.blocking.length ? c.blocked : c) ?? null;
}

/** An operator's / summon's wind-up for a swing starting now, in ticks (attackClock.js swingPlan); 0 = no clip known. */
export function allyWindup(b, u) {
  return swingPlan(allyClip(b, u), u.s.intervalExact ?? u.s.interval).wind;
}

/**
 * A swing short of its strike is cut (晕眩 / 冻结 / 沉睡 / 浮空 …, 缴械, a cast clip, an attack-free skill): no damage — and what was left of
 * an attack already struck is not played out. Its interval runs on from its start (attackClock.js): the client's interrupted
 * attack ability keeps its timer (Ability.InterruptIfNot; PRTS 异常效果 "正在进行的普通攻击将被中断"). Until §37.557 the attack was ready again.
 */
export const cutSwing = leaveAttack;

/**
 * 重置普攻: a skill that switches the operator's mode, as it starts and as it ends — the attack ability of the mode it comes to is a new one,
 * ready at once; the attack under way and what is left of its interval are dropped. PRTS 作战机制/sandbox 「当更改攻击方式的技能开启后，
 * 当前攻击动作会跳过剩余的攻击动画和待机动画，强制从攻击前摇阶段重新开始」; 方舟测评#78 塔露拉 S3: an attack every 80 frames, the last on frame 482,
 * her overload mode on 542, the next attack on 543 (§37.556). `u.attackAnew` (a kit's): what the unit was doing instead takes this long
 * from its start (莱伊's reload).
 */
export function restartAttack(b, u) {
  leaveAttack(u);
  u.altCd = 0;
  const anew = +(u.attackAnew?.() ?? 0) || 0;
  u.atkCd = 0;
  if (anew > 0) actionClock(u, b.tickCount, anew);
  u.loopAt = b.tickCount;
}

/** `u` does something `s` long in place of an attack (莱伊's reload): its own time, whatever its attack speed; the next attack follows at once. */
export function actionClock(u, tick, s) {
  u.atkCd = 0;
  startClock(u, tick, s, { end: waitTicks(s), full: true });
  u.atkFixed = true;
}

/**
 * An operator whose blow at the enemies it blocks is an attack ability of its own (its clip's `blocked` without `same`: 银灰, 棘刺,
 * 拉普兰德 …): each of the two has its own interval, and going from one to the other drops the attack under way — the client's
 * ATTACK state leaves for COMBAT as soon as it blocks an enemy, COMBAT for IDLE once it blocks none (PRTS 状态机).
 */
function changeBlow(u) {
  const own = swingClip(u), c = own?.cast ? u.def.attackAnim : own;   // (a skill in place of one attack: 银灰 S1 strikes with one clip in either state)
  const fights = !!(c?.blocked && !c.blocked.same && u.blocking.length);
  if (fights === u.fights) return;
  u.fights = fights;
  leaveAttack(u);
  const other = u.altCd;
  u.altCd = u.atkCd;
  u.atkCd = other;
}

/**
 * The same for an enemy whose blow at its blocker is an attack ability of its own (碎骨's, 隐形弩手's …), between two attacks: the one
 * under way when its block starts or ends is played out first (PRTS 状态机: an enemy's ATTACK / COMBAT state looks at no blocker).
 */
function changeFoeBlow(e, tick) {
  const fights = !!(e.blockedBy && formAttack(e)?.blocked);
  if (fights === e.fights || e.swing || tick < e.atkEnd) return;
  e.fights = fights;
  const other = e.altCd;
  e.altCd = e.atkCd;
  e.atkCd = other;
}

/**
 * A target its swing locked that the strike still hits: alive and selectable, and of the kind the profile acts on now —
 * a heal an ally on the field, an attack an enemy (or a registered ally target): a skill that turned the attacks into
 * heals or back during the wind-up never heals an enemy nor strikes an ally. The lock of a released drone too
 * (kits/shared/drones.js, §37.539).
 */
export function stillLocked(b, u, prof, t) {
  if (!t || !t.alive) return false;
  if (prof.heal && prof.dmgType === 'heal') return t.side !== 'enemy' && t.deployed !== false && !b.isAllyTarget(t);
  return t.side === 'enemy' ? canTargetEnemy(u, t, prof) : b.isAllyTarget(t);
}

/** The deployments a swing locks: a target that fell and took the field again meanwhile is another one (the projectiles' `tseq`). */
const seqsOf = (targets) => targets.map((t) => t.deploySeq);

/**
 * The strike of `u`'s swing once its wind-up has run (updateAlly), with the attack the swing started — its profile then
 * (a skill attack stays one when the skill ends during the wind-up; a "next attack" cast meanwhile waits for the next
 * swing; the unit's stats are read at the hit as always — Grok review of §37.522). Its targets are those the swing locked — out of
 * reach is still a hit (a ranged shot chases) — less those that died or can no longer be selected, or the ones in its range now
 * where the client picks them only as it strikes (`late`; without its data: a 锁定攻击范围 attack, `rangeAoe` / `allInRange`).
 * With nobody left to hit there is no attack, nor its interval: the next one may start at once (空A: Ability.FinishIfNot TARGET_DEAD;
 * PRTS 作战机制/sandbox 「在攻击动作结束前如果攻击目标消失，就不会计算攻击间隔，直接开始下一次攻击」) — but for the few that strike
 * the empty ground as well (`empty`: 伊芙利特, 莫斯提马, 夕 …), whose interval is spent.
 * Returns true when the swing ended this tick (struck, missed or stale).
 */
function strikeIfDue(b, u) {
  const sw = u.swing;
  if (sw.seq !== u.deploySeq) { leaveAttack(u); return true; }
  if (b.tickCount < sw.at) return false;   // (when it strikes was settled as it started, whatever the attack speed does meanwhile)
  u.swing = null;
  const prof = sw.prof, c = sw.clip;
  if (prof.fortress) prof._fortressMelee = sw.melee;   // the mode its swing chose (acquireTargets)
  const known = c && (c.shot != null || c.life != null);
  let targets = known ? c.late === 1 : prof.rangeAoe || prof.allInRange;
  targets = targets ? acquireTargets(b, u, prof) : sw.targets.filter((t, i) => t.deploySeq === sw.seqs[i] && stillLocked(b, u, prof, t));
  if (!targets.length && c?.late === 2) targets = acquireTargets(b, u, prof);
  if (targets.length) performAttack(b, u, prof, targets, { windup: sw.wind * TICK, clip: c, later: sw.later });
  else if (!c?.empty) { leaveAttack(u); u.atkCd = 0; }
  return true;
}

/**
 * The hits after the first of an attack that makes several (performAttack: 陈's two blows, 风笛 S3's three shots …) that are due: each on its own
 * strike frame of the clip, or a fixed time after the one before (attackClock.js swingPlan `later`), on the targets of the first that still
 * stand. True once there is none to come. An attack that is broken off — 晕眩 …, 缴械, another mode — loses those it had not made (leaveAttack).
 */
function volleyTick(b, u) {
  const v = u.volley;
  while (u.volley === v && v.next < v.count && b.tickCount >= v.tick + laterTicks(v.later, v.next)) {   // loop-cap: `count` hits (PLUGIN_TIMES_MAX)
    const k = v.next++;
    for (const s of v.shots) if (k < s.count && stands(s)) v.hit(s, k);
  }
  if (u.volley !== v) return true;
  if (v.shots.some((s) => v.next < s.count && stands(s))) return false;
  u.volley = null;
  v.over();
  return true;
}

/** Ticks from the first hit of an attack to its hit `k`; hits beyond the clip's strike frames come with the last of them [ASSUMED]. */
const laterTicks = (later, k) => (typeof later === 'number' ? later * k : later[Math.min(k, later.length) - 1]);
/** Is the target of one of those hits still the one the attack started on? */
const stands = (s) => s.target.alive && s.target.deploySeq === s.seq && !s.target.s.flags.untargetable;

export function updateAlly(b, u, _dt) {
  if (u.blocking.length) enforceBlockCapacity(b, u);
  changeBlow(u);
  // the state machine looks before the timers run; they run whatever holds the unit (attackClock.js)
  let due = attackDue(u, b.tickCount), chained = due && b.tickCount === u.atkEnd;   // (chained: straight after the attack before)
  runClock(u, b.tickCount);
  if (due) { u.atkCd = 0; u.dueAt = b.tickCount; }
  if (!u.canAct || !u.profile) { cutSwing(u); return; }
  // a rangeExtend change (buff added / expired) rebuilds the range — also for units that never attack (auras)
  if (b.rangeChanged(u)) b._refreshRange(u);
  const sk = u.skill;
  if (u.volley) {
    if (u.s.flags.disarm || (sk && ((sk.cast && !sk.cast.tail) || sk.holding))) cutSwing(u);
    else if (!volleyTick(b, u) || !u.alive || !u.canAct) return;
  }
  let prof = effectiveProfile(u);
  // no attack now — nor the rest of a swing under way (cutSwing). A skill's cast clip (SkillSpec `cast`, skills.js
  // header) or the one a skill that lasts is opened with (`holding`): no attack until it ends
  if (prof.noAttack || (prof.noAttackUnlessSkill && !(sk && sk.active)) || u.s.flags.disarm || (sk && (sk.cast || sk.holding))) { if (u.swing) cutSwing(u); return; }
  if (u.swing) {
    if (!strikeIfDue(b, u) || !u.alive || !u.canAct) return;
    // nobody was left to hit: the next swing may start in this tick
    due = chained = u.atkCd <= 0;
    prof = effectiveProfile(u);
    if (prof.noAttack || (prof.noAttackUnlessSkill && !(sk && sk.active)) || u.s.flags.disarm || (sk && (sk.cast || sk.holding))) return;
  }
  if (!due) return;
  // (a 秘术师's `canAttack` is its own target rule: false = no valid target — 深靛's bound enemies, 维伊's marked ones)
  if (prof.canAttack && !prof.canAttack(b, u)) { if (prof.storeEnergy) { u.trait.hadTarget = false; storeEnergy(b, u, prof); } return; }
  let targets = acquireTargets(b, u, prof);
  // A DEFAULT charged heal can replace this attack with an eligible ally even when no enemy exists.
  // Run after cooldown/control checks so silence, disarm and the exact attack cadence still apply (#406).
  if (!targets.length && sk?.triggerAllies && sk.onAboutToAttack()) {
    if (sk.cast) return;
    prof = effectiveProfile(u);
    if (prof.noAttack || !u.alive) return;
    targets = acquireTargets(b, u, prof);
  } else if (!targets.length) {
    // The enemy phase already ran. A target that was in range when this cooldown reached 0 (noteAttackCommit,
    // before that phase) is still this attack: the projectile chases them. A cast that found nobody is not one.
    const committed = committedAttackTargets(b, u, prof);
    if (committed.length) targets = committed;
  }
  if (!targets.length) { u.trait.hadTarget = false; storeEnergy(b, u, prof); return; }
  u.trait.hadTarget = true;
  if (sk && sk.onAboutToAttack()) {
    if (sk.cast) return;   // a cast clip replaces this attack (莫菲丝 S1): the unit attacks when the clip has ended
    prof = effectiveProfile(u);
    if (prof.noAttack || !u.alive) return;
    targets = acquireTargets(b, u, prof);
    if (!targets.length) { storeEnergy(b, u, prof); return; }   // the cast left none (a range change): still this check
  }
  // the swing starts (抬手): its interval runs from now, and it strikes `wind` ticks later at the targets locked now (strikeIfDue) —
  // PRTS 作战机制 §AOE伤害判定 「在抬手时选取…目标」; a stun before then cuts it (cutSwing)
  const clip = allyClip(b, u), T = prof.attackTime ?? u.s.intervalExact, plan = swingPlan(clip, T, !chained, b.tickCount - u.loopAt);
  startClock(u, b.tickCount, T, plan);
  u.atkFixed = prof.attackTime != null;   // (its own time: 逻各斯 S2's 0.5 s)
  if (!plan.wind) performAttack(b, u, prof, targets, { clip });   // no attack clip known: the strike as the swing starts (the rule before §37.522)
  else {
    u.swing = { at: b.tickCount + plan.wind, wind: plan.wind, later: plan.later, clip, targets: targets.slice(), seqs: seqsOf(targets), seq: u.deploySeq, melee: !!prof._fortressMelee, prof };
    swingStarts(b, u, targets, shotKind(prof, flightOf(prof, clip)), plan.wind);
  }
}

/**
 * `u` made an attack now that is not a swing of the loop above — a cast in place of one (the client's ReplacementSkill, whose timer the
 * ordinary attack takes over: Ability.UpdateCooldownToMatch), a kit's own shot: its interval runs from now (`T` s: the attack time, or
 * the time of its own a cast has), `clip` (the one it plays; else its attack's) says when it is over. Called before the unit's turn of this tick (its skill tick, an earlier phase, between steps)
 * the countdown still to come is not the attack's.
 */
export function restartAttackCycle(b, u, clip = allyClip(b, u), T = u.s.intervalExact) {
  u.atkCd = 0;
  startClock(u, b.tickCount, T, swingPlan(clip, T));
}

/**
 * For a kit's `tick` hook (it runs after the attacks of the tick): `u`'s attack was due in this tick and it made none — what the kit does
 * instead takes that attack's place (restartAttackCycle).
 */
export const attackUnused = (b, u) => u.dueAt === b.tickCount && !u.swing && u.atkCd <= 0;

/**
 * The attack check of a ready unit found no valid target: a 秘术师 profile stores one energy instead (`storeEnergy`,
 * professions.js installMystic — PRTS 分支特性信息 秘术师 "若无有效目标且能量储存数未满，则改为储存一份攻击能量（属于攻击
 * 行为）": the attack interval starts again); with a full store it idles, ready to attack.
 */
function storeEnergy(b, u, prof) {
  if (prof.storeEnergy && prof.storeEnergy(b, u)) restartAttackCycle(b, u);
}

/** Release blocked enemies beyond the current block capacity (latest blocked first). */
export function enforceBlockCapacity(b, u) {
  const cap = u.alive && u.deployed ? u.s.blockCnt : 0;
  let used = 0;
  for (const e of u.blocking) used += e.blockWeight ?? 1;
  while (used > cap && u.blocking.length) { // loop-cap: block cap and the blocking list
    const e = u.blocking.pop();
    if (e.blockedBy === u) { e.blockedBy = null; b._blockEnded(e, u); }   // a released 隐匿 enemy hides again later; 'unblocked'
    used -= e.blockWeight ?? 1;
  }
}

/**
 * Snapshot, before enemies move this tick, the targets of every ally whose attack cooldown reaches 0 this tick.
 * updateAlly falls back to it when the post-move search is empty, so an attack that was already due still fires
 * and its projectile chases (PRTS 作战机制: a shot that has started keeps its target). `rangeAoe` / `allInRange`
 * re-select at the strike (锁定攻击范围). Heals, disarmed units and units that cannot attack are not snapshotted.
 */
export function noteAttackCommit(b, _dt) {
  b._attackCommit = null;
  const allies = b.allyUnits;
  if (!allies || !allies.length) return;
  let map = null;
  const meleeState = { fortressMelee: false };
  for (let i = 0; i < allies.length; i++) {
    const u = allies[i];
    if (!u.alive || !u.deployed || !u.canAct || !u.profile) continue;
    if (u.s.flags.disarm) continue;
    if (u.swing) continue;   // its swing locked its targets already
    if (!attackDue(u, b.tickCount)) continue;
    // ready since an earlier tick and its last search (after that tick's enemy moves, the positions seen now) found
    // nobody: nothing to keep, and no second search per idle ally per tick
    if (u.atkCd <= 0 && u.trait && u.trait.hadTarget === false) continue;
    const prof = effectiveProfile(u);
    if (prof.noAttack || (prof.noAttackUnlessSkill && !(u.skill && u.skill.active))) continue;
    if (prof.heal && prof.dmgType === 'heal') continue;
    if (prof.allInRange || prof.rangeAoe) continue;
    if (prof.canAttack && !prof.canAttack(b, u)) continue;
    // The fortress melee/ranged switch is a per-search answer, not profile state: `acquireTargets` reports it in this
    // scratch object instead of writing `_fortressMelee` on the live profile (a hook that runs during the search must
    // never see it). Reused across calls — one object per battle, no copy per ally per tick.
    const targets = acquireTargets(b, u, prof, meleeState);
    if (!targets.length) continue;
    (map ??= new Map()).set(u.id, targets.filter((t) => t && t.alive));
  }
  b._attackCommit = map;
}

/** The pre-move snapshot for `u`, dropping anyone who died or became unselectable. Empty for a re-selecting AoE. */
function committedAttackTargets(b, u, prof) {
  if (!prof || prof.rangeAoe || prof.allInRange || (prof.heal && prof.dmgType === 'heal')) return [];
  const raw = b._attackCommit && b._attackCommit.get(u.id);
  if (!raw || !raw.length) return [];
  const out = [];
  for (let i = 0; i < raw.length; i++) if (raw[i] && canTargetEnemy(u, raw[i], prof)) out.push(raw[i]);
  return out;
}

/** Write the fortress switch where the caller expects it: a scratch object when one was given, else the profile. */
function setFortressMelee(prof, state, v) {
  if (state) state.fortressMelee = v; else prof._fortressMelee = v;
}

/**
 * Collect targets for an ally with profile `prof`. `state` (optional) receives the fortress switch instead of it being
 * written on `prof`: `{fortressMelee}` — a caller that must not touch the live profile passes a scratch object.
 */
export function acquireTargets(b, u, prof, state = null) {
  // a heal attack (医师 / 群愈师 / 疗养师 / 链愈师 / 行医, a skill attack turned into a heal) selects injured allies only,
  // never the enemies its unit blocks — a blocking healer keeps healing: PRTS 卫戍协议/帮助 "对于医疗干员（咒愈师分支除外），
  // 攻击目标为需要治疗的单位" (the blocked-first rule below is for attackers of enemies; community feedback after 0.1.0, E2)
  if (prof.heal && prof.dmgType === 'heal') {
    let cands = b.injuredAlliesInKeys(u.rangeKeys, u, !!prof.heal.elementHealRatio);
    // a heal restricted to allies at or below an HP ratio (塞雷娅 S1 急救 "血量小于等于一半")
    if (prof.heal.hpAtMost > 0) cands = cands.filter((a) => a.hpRatio <= prof.heal.hpAtMost + 1e-9);
    if (!cands.length) return cands;
    let n = prof.heal.mode === 'multi' ? Math.max(1, prof.heal.count || 3) : 1;
    if (prof.maxTargets > n) n = Math.floor(prof.maxTargets);   // skill targeting override (e.g. heal 2 targets)
    return cands.slice(0, n + Math.max(0, Math.floor(u.s.maxTargets)));
  }
  // A NOTE born into attackable enemies on its death tile stays focused on that fixed tile until its local set empties.
  // This branch also governs noteAttackCommit, so a pre-move snapshot cannot silently take a global target instead.
  const birthLocal = birthLocalTargets(b, u, prof);
  if (birthLocal) {
    sortEnemyTargets(b, u, birthLocal, prof.priority);
    return birthLocal.slice(0, Math.max(1, targetCount(u, prof)));
  }
  // fortress: melee while blocking, ranged splash otherwise
  if (prof.fortress) {
    if (u.blocking.length) {
      const t = u.blocking.filter((e) => canTargetEnemy(u, e, { canHitFly: false }));
      setFortressMelee(prof, state, true);
      return t.slice(0, 1);
    }
    setFortressMelee(prof, state, false);
  }
  // A data-driven enemy summon can carry an actual radial attack radius instead of a tile grid. Use the same enemy
  // collider semantics as enemy ranged attacks; ordinary allies stay on the existing range-grid path.
  const cands = Number.isFinite(prof.attackRangeRadius)
    ? b.foesInColliderRadius(u.x, u.y, prof.attackRangeRadius).filter((e) => canTargetEnemy(u, e, prof))
    : b.enemiesInKeys(u.rangeKeys, u, prof);
  // "可以选择且优先选择阻挡单位" (PRTS 选择器): the enemies a unit blocks are always selectable by it — the block radius
  // (0.7071) reaches past its own tile, so a blocked enemy may stand outside a short range or behind its facing (user
  // playtest #5 item 4); a ranged operator on a melee tile too (user playtest #6: "阻挡了就一定要能打到")
  if (u.blocking.length && !prof.strictAttackRange) {
    for (const e of b.blockedTargets(u, prof)) if (!cands.includes(e)) cands.push(e);
  }
  // an ally target (Battle.setAllyTarget: 白铁's 铁钳号·原型机, an enemy-camp summon with 嘲讽等级 −2) after every enemy
  const extra = b._allyTargets && b._allyTargets.size ? b.allyTargetsInKeys(u.rangeKeys, u) : null;
  // Fortress has an extra melee tile even against enemies it cannot block (PRTS branch / 号角). Its ordinary
  // ranged targets still take priority; this does not fill the other tiles in its ranged blind spot.
  if (prof.fortress && !cands.length && !extra?.length) {
    const here = [u.tileR * COLS + u.tileC];
    const near = b.enemiesInKeys(here, u, prof);
    if (!near.length && b._allyTargets?.size) near.push(...b.allyTargetsInKeys(here, u));
    setFortressMelee(prof, state, near.length > 0);
    sortEnemyTargets(b, u, near, prof.priority);
    return near.slice(0, 1);
  }
  if (extra && extra.length) {
    if (prof.allInRange) return cands.concat(extra);
    sortEnemyTargets(b, u, cands, prof.priority);
    const all = cands.concat(extra);
    const n = targetCount(u, prof);
    return n >= all.length ? all : all.slice(0, n);
  }
  if (!cands.length) return cands;
  if (prof.allInRange) return cands;
  const n = targetCount(u, prof);
  sortEnemyTargets(b, u, cands, prof.priority);
  return n >= cands.length ? cands : cands.slice(0, n);
}

/**
 * How many targets one attack of `u` takes. `hitAllBlocked` — "同时攻击阻挡的所有敌人": the 强攻手 / 重剑手 / 推击手 traits and every
 * skill worded so, whose client selectors carry `_limitedMaxTargetNumToBlockedCnt` (with `_allowZeroBlockCntLimit` off) —
 * takes up to its block count, never fewer than 1, from its range and the enemies it blocks, the blocked ones first
 * (acquireTargets' order): PRTS 分支特性信息 强攻手 / 重剑手 / 推击手 "普通攻击最大目标数等于阻挡数（不会低于1）", PRTS 作战机制 §AOE伤害判定
 * "锁定人数的无弹道AOE攻击（例如近卫分支“强攻手”）…在抬手时选取范围内的全体目标（不超过其攻击目标上限）", PRTS 忍冬 S3 备注 "可对空" (a
 * flyer she cannot block). Until 0.2.0 it struck the blocked enemies only (one in range when it blocked none).
 */
function targetCount(u, prof) {
  const base = prof.hitAllBlocked ? Math.max(1, Math.floor(u.s.blockCnt)) : (prof.maxTargets || 1);
  return Math.max(1, Math.floor(base + u.s.maxTargets));
}

/**
 * How an attack with the clip `c` goes from its strike to its target (§37.558) → { speed } tiles / s, { life } s whatever the distance,
 * or null: the hit comes with the strike. The client's own data where the clip has it (`shot`, `life`: many a 狙击 or 术师 fires no
 * projectile at all, 领主 and a few others throw one, a healer's heal flies too); else by the profile's projectile kind. It lands though the
 * shooter died meanwhile, but for a shot the client ends with its source (attack `stopWithSource`).
 */
function flightOf(prof, c) {
  if (prof._fortressMelee) return null;
  const ends = prof.stopWithSource ? { stopWithSource: true } : null;
  if (c && (c.shot != null || c.life != null)) return c.shot > 0 ? { speed: c.shot, ...ends } : c.life > 0 ? { life: c.life, ...ends } : null;
  const flies = prof.attack === 'ranged' && prof.projectile && prof.projectile !== 'none' && prof.projectile !== 'beam' && prof.dmgType !== 'heal';
  return flies ? { speed: PROJECTILE_SPEEDS[prof.projectile] ?? PROJECTILE_SPEED, ...ends } : null;
}

/** What the page draws an attack as ('atk' / 'swing' event): the profile's projectile; a shot of an attack it knows none of flies as an arrow, or a bolt. */
function shotKind(prof, flight) {
  const own = prof._fortressMelee ? 'none' : (prof.projectile || 'none');
  return flight && own === 'none' ? (prof.heal && prof.dmgType === 'heal' ? 'orb' : prof.dmgType === 'arts' ? 'bolt' : 'arrow') : own;
}

/** `u` starts a swing at `targets` that strikes in `wind` ticks: the page plays its clip from here (['swing', id, target, kind, s, 1 for several targets]). */
function swingStarts(b, u, targets, kind, wind) {
  const ev = ['swing', u.id, targets[0].id, kind, Math.round(wind * TICK * 1000) / 1000];
  if (targets.some((t) => t !== targets[0])) ev.push(1);
  b._ev(ev);
}

/** The seconds from a strike to its hit on `t` ('atk' event: the page draws the shot by it). */
const flightTime = (f, u, t) => (!f ? 0 : Math.round((f.life ?? hypot(t.x - u.x, t.y - u.y) / f.speed) * 1000) / 1000);

/**
 * Perform an attack/heal with profile `prof` against `targets`. opts: { noAmmo } (Battle.forceAttack), { windup } (s: the
 * strike of a swing that started that long ago — skills.js onAttackPerformed counts an ammo skill's tail from its start), { clip }
 * (the clip it is made with: flightOf; default the unit's attack clip), { later } (when its hits after the first come: volleyTick; default all at once), { mark } (a kit's own: what a heal attack carries to its landing).
 */
export function performAttack(b, u, prof, targets, opts = null) {
  const isSkill = !!prof.isSkill;
  if (b._hooks.beforeAttack) {
    // `startedAt`: when this attack's swing started (its strike less its wind-up, §37.522) — a skill cast "about to attack"
    // in the same moment knows the attack it was cast for by it (菲亚梅塔 S2, W S2 / S3)
    const ctx = { attacker: u, targets, isSkill, profile: prof, startedAt: b.time - (+(opts && opts.windup) || 0) };
    b.emit('beforeAttack', ctx);
    targets = (ctx.targets || []).filter((t) => t && t.alive);
    if (!targets.length || !u.alive) return;
  }
  u.lastAttackAt = b.time;
  u.stats.attacks++;
  const attackId = ++b._attackSeq; // every damage instance of this attack (all targets, splash, chain) carries it
  const isHeal = !!(prof.heal && prof.dmgType === 'heal');
  // 首次接敌 (official voice type ENCOUNTER_ENEMY, ≥ 3 s between two such lines): one event the first time a unit
  // attacks an enemy, whatever the attack is — the client answers with that operator's 行动开始 line (audio.js voice).
  if (!isHeal && u.side === 'ally' && !u.mem.engaged && targets.some((t) => t && t.side === 'enemy')) {
    u.mem.engaged = true;
    b._ev(['engage', u.id]);
  }
  const flight = flightOf(prof, opts && opts.clip !== undefined ? opts.clip : allyClip(b, u));
  const vis = shotKind(prof, flight);
  // 秘术师: the stored energies leave with this attack, at its main target (professions.js installMystic)
  const energy = !isHeal && prof.releaseEnergy ? prof.releaseEnergy(b, u) : 0;
  // what a heal tells the kits when it lands: it is the attack it left with (流明 S1's "next heal" is over by then)
  const cure = isHeal ? { attackId, isSkill, mark: opts?.mark ?? null, onHit: (u.skill?.active && u.skill.spec.onHit) || null } : null;
  // an attack of several hits, one after another (volleyTick): how many on each target is settled now
  const later = !isHeal && prof.projectile !== 'boomerang' ? opts?.later : null, shots = [];
  const fire = (t, info) => {
    if (flight) b.addProjectile({ from: u, target: t, ...flight, visual: vis, source: u, hitDead: prof.splashRadius > 0,
      onHit: (c) => resolveHit(b, u, prof, c.target, info, c.x, c.y) });
    else resolveHit(b, u, prof, t, info, t.x, t.y);
  };
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    b._ev(['atk', u.id, t.id, vis, flightTime(flight, u, t)]);
    if (isHeal) {
      if (!flight) doHeal(b, u, prof, t, cure);
      else b.addProjectile({ from: u, target: t, ...flight, visual: vis, source: u, onHit: (c) => { if (c.target) doHeal(b, u, prof, c.target, cure); } });
      continue;
    }
    // Target acquisition mutates the fortress profile. Keep this shot's mode while its shell is in flight.
    const info = { isSkill, index: i, attackId, fortressMelee: !!prof._fortressMelee, energy: i === 0 ? energy : 0 };
    const foe = t.side === 'enemy' || b.isAllyTarget(t);
    if (flight && foe && prof.projectile === 'boomerang') {
      throwBoomerang(b, u, prof, t, info);
    } else if (later && foe && attackHits(b, u, prof, info) > 1) {
      const count = Math.max(info.hits, prof.funnelMul && i === 0 ? bodyHitsOf(prof) : 0), roll = { count };
      shots.push({ target: t, seq: t.deploySeq, count, info: { ...info, roll } });
      fire(t, { ...info, roll, k: 0 });
    } else if (flight && foe) {
      fire(t, info);   // projectiles land even if the shooter died meanwhile (damage is credited to it)
    } else {
      resolveHit(b, u, prof, t, info, t.x, t.y);
    }
  }
  const made = () => {
    if (b._hooks.attack) b.emit('attack', { attacker: u, targets, isSkill, attackId });
    if (u.skill) u.skill.onAttackPerformed(targets, isSkill, !!(opts && opts.noAmmo), +(opts && opts.windup) || 0);
    if (prof.afterAttack) b._safe(() => prof.afterAttack(b, u, targets), 'profile.afterAttack', u);
  };
  // a "next attack" is spent, and its skill over, with its last hit; any other attack counts from its first
  const spends = isSkill && !!u.skill?.pending && !u.skill.isTimed;
  if (shots.length) {
    const seq = u.deploySeq;
    u.volley = { tick: b.tickCount, later, next: 1, count: shots.reduce((n, s) => Math.max(n, s.count), 0), shots,
      hit(s, k) {
        if (flight) b._ev(['atk', u.id, s.target.id, vis, flightTime(flight, u, s.target), 1]);
        fire(s.target, { ...s.info, k });
      },
      over() { if (spends && u.alive && u.deploySeq === seq && u.skill.pending) made(); } };
  }
  if (!spends || !shots.length) made();
}

/** The hits of one attack on its main target (settled once: `info.hits`). A count from a kit, a trait or text is capped here too: an attack of a
 * target that takes no damage would otherwise loop as often as it says — DESIGN §32.5; official counts stay far below PLUGIN_TIMES_MAX. */
const attackHits = (b, u, prof, info) => (info.hits ??= Math.min(PLUGIN_TIMES_MAX, prof.hitsFn ? prof.hitsFn(b, u, info) : Math.max(1, prof.hits || 1)));
/** … and those of a drone master's own body beside its drone's (`funnelBodyHits`). */
const bodyHitsOf = (prof) => (prof.funnelBodyHits === 0 ? 0 : Math.min(PLUGIN_TIMES_MAX, Math.max(1, prof.funnelBodyHits > 0 ? prof.funnelBodyHits : 1)));

/**
 * 回环射手 boomerang (projectile 'boomerang', professions.js loopshooter): it flies out to the target at
 * PROJECTILE_SPEEDS.boomerang and the attack hits on arrival; a target that died / vanished meanwhile is not hit (the
 * boomerang still flies to its last position — a splash profile would burst there), then it flies back to the thrower's
 * current position at BOOMERANG_RETURN_SPEED, dealing nothing on the way back, and is caught (u.trait.boomerangsOut −1:
 * the thrower attacks again once every boomerang is back). A thrower knocked out / withdrawn meanwhile loses it — nothing
 * returns to a unit off the field or to a later deployment of it (the deploy hook hands it a fresh one).
 * Content: a catch fires the hook `boomerangCaught` { unit, attackId, isSkill, x, y } (娜仁图亚 LPS-Y "每回收5次回旋投射物",
 * S3 "投射物全部回收时"); an attack profile with `boomerangOnward(ctx)` (a skill's attack override: 娜仁图亚 S1's bounces,
 * S2's dash) takes the flight over after the first hit — ctx { battle, unit, profile, target, x, y, attackId, isSkill,
 * home(), hit(target, x, y) (resolveHit with this attack's profile), comeBack(x, y) (sends it back from there, once;
 * returns the return projectile or null) } — and a content error there sends it back from the hit point.
 */
function throwBoomerang(b, u, prof, t, info) {
  const seq = u.deploySeq;
  u.trait.boomerangsOut = (u.trait.boomerangsOut || 0) + 1;
  const home = () => u.alive && u.deployed && u.deploySeq === seq;
  let sent = false;
  const comeBack = (x, y) => {
    if (sent || !home()) return null;
    sent = true;
    // hitDead: flies on to the thrower's last position even while it is hidden, caught there when it is still home
    return b.addProjectile({ from: { x, y }, target: u, speed: BOOMERANG_RETURN_SPEED, visual: 'boomerangReturn', source: u, hitDead: true,
      onHit: (r) => {
        if (!home() || !(u.trait.boomerangsOut > 0)) return;
        u.trait.boomerangsOut--;
        if (b._hooks.boomerangCaught) b.emit('boomerangCaught', { unit: u, attackId: info.attackId ?? 0, isSkill: !!info.isSkill, x: r.x, y: r.y });
      } });
  };
  b.addProjectile({ from: u, target: t, speed: PROJECTILE_SPEEDS.boomerang, visual: 'boomerang', source: u, hitDead: true,
    onHit: (c) => {
      // (guarded on its own: a content error in the hit must not cost the thrower its boomerang for the battle)
      if (c.target || prof.splashRadius > 0) b._safe(() => resolveHit(b, u, prof, c.target, info, c.x, c.y), 'boomerang.hit', u);
      if (!home()) return;
      if (typeof prof.boomerangOnward === 'function') {
        const ctx = { battle: b, unit: u, profile: prof, target: c.target, x: c.x, y: c.y, attackId: info.attackId ?? 0, isSkill: !!info.isSkill,
          home, comeBack, hit: (tgt, x, y) => b._safe(() => resolveHit(b, u, prof, tgt, info, x, y), 'boomerang.hit', u) };
        if (b._safe(() => { prof.boomerangOnward(ctx); return true; }, 'boomerang.onward', u) === true) return;
      }
      comeBack(c.x, c.y);
    } });
}

/** Apply one attack hit (called on impact for projectiles). `target` may be null (splash on a dead target's spot). */
export function resolveHit(b, u, prof, target, info, x, y) {
  // one hit (`k`) of an attack whose hits come one after another: they share the attack's damage rolls; the rest of the attack — its
  // statuses, splash, chain and the kits' callbacks — comes once, with the last hit or the one the target falls to [ASSUMED]
  const roll = info.roll ?? null;
  if (roll?.over) return;
  const atk = u.s.atk;
  const scale = (prof.atkScale ?? 1) * u.s.atkScaleMul;
  let dealtTotal = 0;
  const baseType = prof.dmgType === 'heal' || prof.dmgType === 'none' ? 'phys' : prof.dmgType;
  const skillMul = prof.skillDmgMul ?? 1;
  const attackId = info.attackId ?? 0;
  // per-victim callbacks (main target, every splash / chain victim): profile `onEachHit(b, u, victim, hctx)` and
  // SkillSpec `attack.onEachHit(ctx)` — `attack.onHit` stays once per attack with the main target
  const each = prof.onEachHit || prof.skillOnEachHit ? (victim, dealt, kind) => {
    const hc = { dealt, kind, isSplash: kind === 'splash', isChain: kind === 'chain', main: target, attackId, isSkill: info.isSkill };
    if (prof.onEachHit) b._safe(() => prof.onEachHit(b, u, victim, hc), 'profile.onEachHit', u);
    if (prof.skillOnEachHit && u.skill) {
      const fn = prof.skillOnEachHit;
      b._safe(() => fn({ battle: b, unit: u, skill: u.skill, bb: u.skill.bb, target: victim, ...hc }), 'skill.attack.onEachHit', u);
    }
  } : null;
  if (target && target.alive) {
    let mulT = skillMul;
    if (roll?.mul != null) mulT = roll.mul;
    else if (prof.dmgMul) { const m = typeof prof.dmgMul === 'function' ? prof.dmgMul(b, u, target) : prof.dmgMul; if (Number.isFinite(m)) mulT *= m; }
    const funnelMul = roll?.funnel ?? (prof.funnelMul ? prof.funnelMul(b, u, target) : 1);
    if (roll) { roll.mul = mulT; roll.funnel = funnelMul; }
    // Unreleased drones are additional damage on the caster's attack (PRTS 驭械术师), including a skill that only
    // buffs or retargets that attack. `info.isSkill` is set for every attack or targeting override, so it must not
    // decide this. `funnelBodyHits === 0` is the drone-only opt-out (the ramp stays inside the hits, no body).
    // A volley shares one talent roll and attackId; extra drones never duplicate the body.
    // [ASSUMED] Body instances precede additions at the existing projectile impact; a multi-hit volley keeps one ramp.
    const attachedFunnel = !!prof.funnelMul && prof.funnelBodyHits !== 0;
    if (!attachedFunnel) mulT *= funnelMul;
    const total = attackHits(b, u, prof, info), from = roll ? info.k : 0, to = (n) => (roll ? Math.min(n, info.k + 1) : n);
    // `hitDmgMul` (professions.js header): each instance's 伤害倍率 — the DamageInfo `mul`, after DEF / RES — and only the
    // first instance may give 受击回复 (砾's two 50 % hits, PRTS 砾 特性备注)
    const split = Number.isFinite(prof.hitDmgMul) && prof.hitDmgMul > 0 ? prof.hitDmgMul : null;
    let dealtMain = roll?.dealt ?? 0;
    if (attachedFunnel && info.index === 0) {
      for (let h = from; h < to(bodyHitsOf(prof)) && target.alive; h++) { // loop-cap: funnelBodyHits ≤ PLUGIN_TIMES_MAX
        dealtMain += b.dealDamage(u, target, { amount: atk * scale * mulT, type: baseType,
          isAttack: true, isSkill: info.isSkill, tags: prof.tags || [], attackId });
      }
    }
    for (let h = from; h < to(total) && target.alive; h++) { // loop-cap: hits ≤ PLUGIN_TIMES_MAX
      const d = { amount: atk * scale * mulT * (attachedFunnel ? funnelMul : 1), type: baseType,
        isAttack: !attachedFunnel, isSkill: info.isSkill, tags: attachedFunnel ? [...(prof.tags || []), 'addition', 'funnel'] : (prof.tags || []), attackId };
      if (split != null) { d.mul = split; if (h > 0) d.noSp = true; }
      dealtMain += b.dealDamage(u, target, d);
      if (prof.onStrike && target.alive) b._safe(() => prof.onStrike({ battle: b, unit: u, target, strike: h }), 'skill.attack.onStrike', u);
    }
    if (roll) {
      roll.dealt = dealtMain;
      if (info.k < roll.count - 1 && target.alive) return;
    }
    dealtTotal += dealtMain;
    if (prof.onHitStatus && target.alive) b.applyStatus(target, prof.onHitStatus.key, { duration: prof.onHitStatus.duration, source: u, value: prof.onHitStatus.value });
    if (each) each(target, dealtMain, 'main');
    x = target.x; y = target.y;
  }
  if (roll) roll.over = true;
  // splash: a 中点判定 radius around the target's position — a huge enemy counts by its 判定中心 (Battle.enemiesInRadius)
  if (prof.splashRadius > 0 && (!info.fortressMelee || prof.fortressMeleeSplash)) {
    const r = prof.splashRadius;
    const sc = prof.splashScale ?? 1;
    for (const e of b.foesInRadius(x, y, r, true)) {
      if (e === target) continue;
      if (prof.groundOnly && e.isFlying) continue;
      if (!prof.canHitFly && e.isFlying && !prof.splashHitsFly) continue;
      if (e.s.flags.untargetable) continue;
      const d = b.dealDamage(u, e, { amount: atk * scale * sc * skillMul, type: baseType, isAttack: true, isSplash: true, isSkill: info.isSkill, attackId });
      dealtTotal += d;
      if (each) each(e, d, 'splash');
    }
  }
  // chain
  if (prof.chain && target) {
    const hit = new Set([target.id]);
    let prev = target;
    const n = Math.max(1, prof.chain.count || 3);
    for (let k = 1; k < n; k++) {
      let best = null, bd = Infinity;
      for (const e of b.enemiesInRadius(prev.x, prev.y, prof.chain.radius || CHAIN_RADIUS)) {
        if (hit.has(e.id) || !canTargetEnemy(u, e, prof)) continue;
        const d = hypot(e.x - prev.x, e.y - prev.y);
        if (d < bd - 1e-9 || (Math.abs(d - bd) <= 1e-9 && best && e.spawnSeq < best.spawnSeq)) { bd = d; best = e; }
      }
      if (!best) break;
      hit.add(best.id);
      b._ev(['atk', prev.id, best.id, 'chain']);
      const d = b.dealDamage(u, best, { amount: atk * scale * skillMul * powi(1 - (prof.chain.falloff ?? 0.15), k), type: baseType, isAttack: true, isSkill: info.isSkill, tags: ['chain'], attackId });
      dealtTotal += d;
      if (prof.chain.sluggish && best.alive) b.applyStatus(best, 'sluggish', { duration: prof.chain.sluggish, source: u });
      if (each) each(best, d, 'chain');
      prev = best;
    }
    if (prof.chain.sluggish && target.alive) b.applyStatus(target, 'sluggish', { duration: prof.chain.sluggish, source: u });
  }
  const hctx = { dealt: dealtTotal, x, y, isSkill: info.isSkill };
  if (prof.afterHit) b._safe(() => prof.afterHit(b, u, target, hctx), 'profile.afterHit', u);
  if (prof.skillOnHit && u.skill) {
    const fn = prof.skillOnHit;
    b._safe(() => fn({ battle: b, unit: u, skill: u.skill, bb: u.skill.bb, target, dealt: dealtTotal, x, y }), 'skill.attack.onHit', u);
  }
  if (u.skill && u.skill.active && u.skill.spec.onHit) {
    const fn = u.skill.spec.onHit;
    b._safe(() => fn({ battle: b, unit: u, skill: u.skill, bb: u.skill.bb, target, dealt: dealtTotal, x, y }), 'skill.onHit', u);
  }
}

/**
 * The next unit of a 链愈师 heal chain of `healer` from `prev` — PRTS 分支特性信息 链愈师: "跳跃范围为x-4，无特殊说明的场合一次
 * 治疗链不会对已跳跃过的单位重复跳跃", "优先跳跃至范围内生命比例最低＞部署时间点最晚的我方单位。可选择满生命我方单位为跳跃目标，但仍受
 * 禁疗制约": an ally on the 3×3 of tiles around prev's (range x-4), not yet in this chain (`seen` ids), no device, no hidden
 * or 孤立 unit, no 禁疗 / 无法被治疗 one (as Battle.injuredAlliesInKeys: the healer's `healThrough` lets its own summon in —
 * 凯尔希 / Mon3tr); the lowest HP ratio first — a full-HP ally too, healed for nothing, and the chain jumps on from it —,
 * then the latest deployed (aggroSeq). Null when none. Shared by the profession (doHeal) and Mon3tr's kit.
 */
export function chainHealNext(b, healer, prev, seen) {
  const through = healer && healer.profile && typeof healer.profile.healThrough === 'function' ? healer.profile.healThrough : null;
  const r0 = prev.tileR, c0 = prev.tileC;
  let best = null;
  for (const a of b.allyUnits) {
    if (!a.alive || !a.deployed || a.hidden || a.kind === 'device' || seen.has(a.id)) continue;
    if (Math.abs(a.tileR - r0) > 1 || Math.abs(a.tileC - c0) > 1) continue;
    if (a !== healer && (a.s.flags.isolated || (a.s.flags.noHeal && !(through && through(healer, a))) || (a.profile && a.profile.noHeal))) continue;
    if (!best || a.hpRatio < best.hpRatio - 1e-12 || (Math.abs(a.hpRatio - best.hpRatio) <= 1e-12 && a.aggroSeq > best.aggroSeq)) best = a;
  }
  return best;
}

/**
 * The heal of a heal attack lands on `t`, its chain with it. `cure`: the attack ({ attackId, isSkill, mark }), which `heal` handlers find in
 * `opts.attack`; then the hook `healLanded` { healer, target, amount (its base), … } (a kit's own chain goes on from there).
 */
function doHeal(b, u, prof, t, cure) {
  const atk = u.s.atk;
  const scale = (prof.atkScale ?? 1) * (prof.healScale ?? 1) * u.s.atkScaleMul;
  const h = prof.heal || { mode: 'single' };
  let amount = atk * scale;
  if (h.farMul && Math.max(Math.abs(t.tileR - u.tileR), Math.abs(t.tileC - u.tileC)) > (h.nearDist ?? 2)) amount *= h.farMul;
  if (h.elementHealRatio) b.healElement({ target: t, amount: atk * h.elementHealRatio });
  b.heal(u, t, amount, { attack: cure });
  if (h.mode === 'chain') {
    const seen = new Set([t.id]);
    let prev = t;
    const n = Math.max(1, h.count || 3);
    for (let k = 1; k < n; k++) {
      const best = chainHealNext(b, u, prev, seen);
      if (!best) break;
      seen.add(best.id);
      b._ev(['atk', prev.id, best.id, 'chainHeal']);
      b.heal(u, best, amount * powi(1 - (h.falloff ?? 0.25), k), { attack: cure });
      prev = best;
    }
  }
  const { onHit, ...attack } = cure;
  if (onHit) b._safe(() => onHit({ battle: b, unit: u, skill: u.skill, bb: u.skill.bb, target: t, heal: amount, x: t.x, y: t.y, profile: prof }), 'skill.onHit', u);
  if (b._hooks.healLanded) b.emit('healLanded', { healer: u, target: t, amount, ...attack });
}

// ---------------------------------------------------------------------------------------------------------------
// enemy routes

/**
 * Compile a RouteSpec into legs. With `rect`, positional legs are clamped onto the field: a checkpoint outside the
 * rect (e.g. h07_01's extra fly route along row 6) could never be reached because positions are clamped to the rect
 * every tick — the enemy would hover at the border forever instead of finishing its route.
 */
export function compileRoute(route, rect = null) {
  const legs = [];
  const cr = (r) => (rect ? Math.max(rect.r0, Math.min(rect.r1, r)) : r);
  const cc = (c) => (rect ? Math.max(rect.c0, Math.min(rect.c1, c)) : c);
  for (const cp of route.checkpoints || []) {
    if (cp.type === 'MOVE') legs.push({ t: 'move', r: cr(cp.pos[0]), c: cc(cp.pos[1]) });
    else if (cp.type === 'WAIT') legs.push({ t: 'wait', time: Number.isFinite(cp.time) ? Math.max(0, cp.time) : 0 });
    else if (cp.type === 'DISAPPEAR') legs.push({ t: 'disappear' });
    else if (cp.type === 'APPEAR') legs.push({ t: 'appear', r: cr(cp.pos[0]), c: cc(cp.pos[1]) });
  }
  if (route.end) legs.push({ t: 'move', r: cr(route.end[0]), c: cc(route.end[1]), final: true });
  return legs;
}

/**
 * Flow field of a WALK leg target usable from tile key `k`: the live field, else the obstacle-free one (the goal is
 * walled off by hard blocks), else null.
 */
function legField(b, r, c, k) {
  const g = b.grid;
  const f = g.flowField(r, c);
  if (k >= 0 && f.dist[k] >= 0) return f;
  const f2 = g.flowField(r, c, { ignoreObstacles: true });
  if (k >= 0 && f2.dist[k] >= 0) return f2;
  return null;
}

const tileKey = (b, e) => {
  const r = Math.round(e.y), c = Math.round(e.x);
  return b.grid.inBounds(r, c) ? r * COLS + c : -1;
};

/**
 * Build the waypoint list (world points) for the current move leg. Ground legs: the smoothed flow-field chain from
 * the enemy's tile (next[tile], next[next[tile]], …, the target) — straight to the target when no field reaches it.
 */
function planLeg(b, e, leg) {
  const R = e.route;
  let pts;
  if (e.motion === 'FLY') {
    pts = [{ x: leg.c, y: leg.r }];
  } else {
    const k = tileKey(b, e);
    const f = legField(b, leg.r, leg.c, k);
    pts = [];
    if (f) {
      let x = k;
      let guard = COLS * 32;
      while (x !== f.dest && guard-- > 0) { // loop-cap: flow-field guard
        x = f.next[x];
        if (x < 0) break;
        pts.push({ x: x % COLS, y: (x / COLS) | 0 });
      }
    }
    const last = pts[pts.length - 1];
    if (!last || last.x !== leg.c || last.y !== leg.r) pts.push({ x: leg.c, y: leg.r });
    // The smoothed chain is line-of-sight clear from the tile CENTRE only. An enemy re-planning off-centre (pushed,
    // released by 诱导, an obstacle change mid-segment) first steps back to its tile centre when the straight line to
    // the first waypoint would cut a tile it cannot walk (a fence corner, a crate) — else it would walk inside it.
    if (f && (e.x !== k % COLS || e.y !== ((k / COLS) | 0)) && !straightClear(b.grid, e.x, e.y, pts[0])) {
      pts.unshift({ x: k % COLS, y: (k / COLS) | 0 });
    }
  }
  R.pts = pts;
  R.ptIdx = 0;
  R.version = b.grid.version;
  // suffix lengths for remaining-distance queries
  const suf = new Float64Array(pts.length);
  for (let i = pts.length - 2; i >= 0; i--) suf[i] = suf[i + 1] + hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  R.suffix = suf;
}

/** Estimated length of legs after index `idx` (cached per grid version). */
function tailLength(b, e, idx) {
  const R = e.route;
  if (R.tailVersion !== b.grid.version || !R.tail) {
    R.tail = new Float64Array(R.legs.length + 1);
    // walk legs backwards: need the start point of each move leg = target of the previous positional leg
    const starts = [];
    let pr = Math.round(e.spawnY ?? e.y), pc = Math.round(e.spawnX ?? e.x);
    for (let i = 0; i < R.legs.length; i++) {
      starts.push([pr, pc]);
      const L = R.legs[i];
      if (L.t === 'move' || L.t === 'appear') { pr = L.r; pc = L.c; }
    }
    for (let i = R.legs.length - 1; i >= 0; i--) {
      const L = R.legs[i];
      let len = 0;
      if (L.t === 'move') {
        const [sr, sc] = starts[i];
        len = hypot(L.r - sr, L.c - sc);
        if (e.motion !== 'FLY' && b.grid.inBounds(sr, sc)) {
          const f = legField(b, L.r, L.c, sr * COLS + sc);
          const fl = f ? b.grid.fieldLength(f, sr * COLS + sc) : Infinity;
          if (Number.isFinite(fl)) len = fl;
        }
      }
      R.tail[i] = R.tail[i + 1] + len;
    }
    R.tailVersion = b.grid.version;
  }
  return R.tail[idx] ?? 0;
}

/** Remaining path distance of an enemy to its goal (tiles). */
export function remainingDistance(b, e) {
  const R = e.route;
  if (!R) return 0;
  let d = tailLength(b, e, R.legIdx + 1);
  const leg = R.legs[R.legIdx];
  if (leg && leg.t === 'move' && R.pts && R.ptIdx < R.pts.length) {
    const p = R.pts[R.ptIdx];
    d += hypot(p.x - e.x, p.y - e.y) + R.suffix[R.ptIdx];
  } else if (leg && leg.t === 'move') {
    d += hypot(leg.c - e.x, leg.r - e.y);
  }
  return d;
}

// ---------------------------------------------------------------------------------------------------------------
// enemy update

export function updateEnemy(b, e, dt) {
  const R = e.route;
  if (!e.alive) return;
  // Carried (§32.14.4): pinned by the carrier, route and attacks frozen. A hidden teleport still advances its
  // wait legs below; a passenger must not, including a wait or a disappear/appear leg.
  if (e.mem.carrier) { e.moving = false; return; }
  // hidden (teleporting) enemies only advance wait legs
  const stunned = e.s.flags.stun;
  if (stunned || e.hidden || e.s.flags.fear) b._cutAttackStand(e);
  // 失衡 (UNBALANCE, battle/displacement.js _unbalance): a state machine, not a status — 浮空 ends it (PRTS 术语释义 浮空
  // 「触发浮空时清除受到的推/拉力…无法陷入失衡」); while it lasts the enemy neither walks nor starts a normal attack
  if (e.s.flags.levitate && e.unbalanceUntil > b.time) e.unbalanceUntil = -Infinity;
  const unbalanced = b.time < e.unbalanceUntil - 1e-9;   // (the 1e-9: a float-summed end such as 35/30 s keeps its frame)
  changeFoeBlow(e, b.tickCount);
  const due = foeDue(e, b.tickCount);   // (its interval runs whatever holds it: attackClock.js)
  runClock(e, b.tickCount);
  if (due) { e.atkCd = 0; e.dueAt = b.tickCount; }
  // a stun / freeze / sleep / 浮空 / 失衡 — or leaving the field — takes the enemy out of its attack: a swing short of its
  // damage frame does not land, and the next one starts when its interval is over (enemyAttack)
  if (stunned || e.hidden || unbalanced) leaveAttack(e);
  // true: an unblocked ranged enemy in the wind-up of its next attack with a target in range (it stands)
  const winding = !e.hidden && !stunned && !unbalanced && enemyAttack(b, e, due);
  if (!e.alive) return;
  // a stun / freeze / sleep cuts the attack clip short: no stand left once it ends [ASSUMED]. 沉睡 also holds 不可阻挡
  // (PRTS 异常效果 SLEEPING = 无法行动+无敌+不可阻挡): a sleeper's blocker lets go — its swing was cut above; Battle.applyStatus
  // (battle/status.js) releases it at once, this catches a sleep added as a plain buff (`flags.sleep` makes it `stun` too,
  // units.js) — and it stays where it is until it wakes (DESIGN §24.9). 晕眩 / 冻结 hold no 不可阻挡 (PRTS 异常效果: the
  // STUN / FROZEN state machines stop the enemy's moves and attacks, not its being blocked; 术语释义 冻结 names no block):
  // it is still blocked by contact where it stands, like a standing enemy — an operator redeployed or deployed onto it,
  // another one taking it over or one whose capacity frees up blocks it, and the block lifts its 隐匿 (GitHub #232; until
  // 0.2.0 the check waited for the status to end). The contact rule of a moving enemy (Battle._checkBlock, which still
  // refuses 沉睡 / 浮空 / 恐惧 / 不可阻挡): one stunned short of its blocker is blocked once it walks into contact
  if (stunned && !e.hidden) {
    e.atkStandUntil = -Infinity;
    if (e.blockedBy && e.s.flags.sleep) b._unblock(e);
    b._checkBlock(e);
    return;
  }
  if (e.blockedBy) {
    const bl = e.blockedBy;
    // (unblockable/levitate/fear may also arrive through a plain addBuff, which does not unblock by itself; a
    // stunned/sleeping blocker — noBlock — lets go)
    const ef = e.s.flags;
    if (!bl.alive || !bl.deployed || bl.hidden || bl.s.flags.noBlock || bl.s.flags.sleep || ef.unblockable || ef.levitate || ef.fear) b._unblock(e);
    else return;
  }
  if (!e.hidden && b._checkBlock(e)) return;
  if (b.time < e.pauseUntil) return;
  // standing for an attack clip (attackStand, GitHub #58) or a 持续施法 (channel, SIM.md §移动): only the walking waits — a
  // checkpoint's WAIT keeps running and DISAPPEAR / APPEAR legs still happen (advanceRoute); drawn idle (the client plays the
  // clip, then Move again); a 恐惧 runs at once (it cannot attack). 失衡 holds the walking too — under 恐惧 / 诱导 as well
  // (失衡免疫 says 「失衡期间无法自主移动」; no source exempts a fear). A channel is read from its buff, not a `noMove` flag:
  // `noMove` would also freeze a route WAIT / a portal, the leak and a 恐惧 — a channel only holds the walking.
  const channeling = !!e.findBuff('ab:channel');
  const standing = winding || unbalanced || (channeling && !e.s.flags.fear) || (b.time < e.atkStandUntil - 1e-6 && !e.s.flags.fear);
  if (e.s.flags.noMove) { e.moving = false; return; }   // standing (a 重生, a form change): drawn idle, not walking
  // 恐惧 (ba.fear "无法被阻挡并四散逃跑"; PRTS 诱发移动: 恐惧 outranks 诱导): runs to random tiles of the fan away from
  // its source — a self-inflicted fear flutters inside its own tile (fear.js); the route re-plans once it ends
  if (e.s.flags.fear && !e.hidden) { if (unbalanced) e.moving = false; else moveFeared(b, e, dt); return; }
  if (e.mem.fearMove) endFear(e);
  // 诱导 (ba.attract "无法被阻挡并向目标位置移动"): walks to the attract point instead of following its route
  if (e.s.flags.attract) { if (standing) e.moving = false; else moveAttracted(b, e, dt); return; }
  advanceRoute(b, e, dt, R, standing);
}

/**
 * 诱导: walk the enemy (own speed; ground: grid path, flyers: straight) to the point of its `attract` status
 * (Battle._setAttractPoint) and keep it there. The path re-plans from where the enemy stands when an obstacle changed
 * or something else moved it since its last step (a push / pull, or a 恐惧 that outranked the 诱导 for a while) —
 * a stale path would walk through walls. Its route re-plans from wherever it stands once the status ends (route.pts
 * is reset whenever it moved).
 */
function moveAttracted(b, e, dt) {
  let A = null;
  for (const x of e.buffs) if (x.status === 'attract' && x.data && x.data.attract) { A = x.data.attract; break; }
  if (!A) { e.moving = false; return; }
  if (!A.pts || A.ver !== b.grid.version || e.x !== A.px || e.y !== A.py) {
    const sr = Math.round(e.y), sc = Math.round(e.x);
    let pts = null;
    if (e.motion !== 'FLY') { // (a hovering 近地悬浮 enemy is an air unit but walks the ground: motion decides the path)
      const path = b.grid.waypoints(sr, sc, A.r, A.c) || b.grid.waypoints(sr, sc, A.r, A.c, { ignoreObstacles: true });
      if (path) {
        pts = [];
        for (let i = 0; i < path.length; i++) {
          const [r, c] = path[i];
          if (i === 0 && Math.abs(e.x - c) < 1e-6 && Math.abs(e.y - r) < 1e-6) continue;
          pts.push({ x: c, y: r });
        }
      }
    }
    A.pts = pts || [{ x: A.c, y: A.r }];
    A.i = 0;
    A.ver = b.grid.version;
  }
  let dist = e.s.moveSpeed * MOVE_SCALE * dt;
  let moved = false;
  while (dist > 1e-9 && A.i < A.pts.length) { // loop-cap: path points
    const p = A.pts[A.i];
    const dx = p.x - e.x, dy = p.y - e.y, d = hypot(dx, dy);
    if (d <= dist) { e.x = p.x; e.y = p.y; dist -= d; A.i++; } else { e.x += (dx / d) * dist; e.y += (dy / d) * dist; dist = 0; }
    moved = true;
  }
  A.px = e.x; A.py = e.y;
  e.moving = moved;
  if (moved && e.route) e.route.pts = null;
}

/**
 * One tick along the route legs. `standing` (an attack clip, attackStand): the time-based legs go on — a WAIT runs
 * down, DISAPPEAR / APPEAR happen (leaving the field ends the clip) — and a MOVE leg holds (GitHub #58 review).
 */
function advanceRoute(b, e, dt, R, standing = false) {
  let budget = dt;
  let guard = 16;
  while (budget > 1e-9 && guard-- > 0 && e.alive) { // loop-cap: route guard
    const leg = R.legs[R.legIdx];
    if (!leg) {
      if (!portalPickup(b, e)) { b.leak(e); return; }
      continue;
    }
    if (leg.t === 'wait') {
      if (R.waitLeft == null) R.waitLeft = leg.time;
      const use = Math.min(budget, R.waitLeft);
      R.waitLeft -= use;
      budget -= use;
      e.moving = false;
      if (R.waitLeft <= 1e-9) { R.waitLeft = null; R.legIdx++; R.pts = null; }
      continue;
    }
    if (leg.t === 'disappear') {
      b._cutAttackStand(e);
      b._setHidden(e, true);
      e.atkStandUntil = -Infinity; standing = false;   // off the field: its attack clip is over
      R.legIdx++; R.pts = null;
      continue;
    }
    if (leg.t === 'appear') {
      e.x = leg.c; e.y = leg.r;
      b._setHidden(e, false);
      // a relocation is a forced state switch: it ends a 失衡 (PRTS 失衡位移机制 「被强制切换至其他状态机」)
      e.unbalanceUntil = -Infinity;
      R.legIdx++; R.pts = null;
      continue;
    }
    // move
    if (standing) { e.moving = false; return; }   // the walking waits for the attack clip
    if (!R.pts || R.version !== b.grid.version) planLeg(b, e, leg);
    const speed = e.s.moveSpeed * MOVE_SCALE;
    if (speed <= 0) { e.moving = false; return; }
    let dist = speed * budget;
    e.moving = true;
    let steps = 64;
    while (dist > 1e-9 && steps-- > 0) { // loop-cap: step budget
      if (!R.pts || R.version !== b.grid.version) planLeg(b, e, leg);
      if (R.ptIdx >= R.pts.length) break;
      const p = R.pts[R.ptIdx];
      const dx = p.x - e.x, dy = p.y - e.y;
      const d = hypot(dx, dy);
      if (d <= dist) {
        e.x = p.x; e.y = p.y;
        dist -= d;
        R.ptIdx++;
      } else {
        e.x += (dx / d) * dist;
        e.y += (dy / d) * dist;
        dist = 0;
      }
      if (b._checkBlock(e)) return;
    }
    budget = dist / speed;
    if (R.pts && R.ptIdx >= R.pts.length) {
      if (leg.final) {
        if (!portalPickup(b, e)) { b.leak(e); return; }
      }
      R.legIdx++;
      R.pts = null;
    }
  }
}

/**
 * Boss-field portal pickup (tile_telin / tile_telout; GitHub #336, PR #337 by @2321Robin, both with a recording of the
 * official game): a route that ENDS on a portal entrance does not leak there — the enemy is teleported out of the far
 * exit and walks on to the blue door on the entrance's side, where it leaks. The boss / Hidden Core circuits end on
 * an entrance ([1,3] / [1,17]; 137 routes of data/waves.json); their mid-route crossings are the routes' own DISAPPEAR /
 * WAIT / APPEAR steps, every MOVE onto an entrance being followed by a DISAPPEAR, so only the route's end needs this.
 * Appends vanish → wait → reappear → walk-to-door legs to the live route and returns true (false: not on an entrance,
 * or no exit in the field). The exit is the telout farthest from the entrance, the door the end tile nearest to it:
 * every explicit pair of the data (95, routes and extra routes) reads [1,3] / [1,17] → [5,10] — the farther of the two
 * telouts [5,10] / [2,10] of the battle stages — and the doors [2,2] / [2,18] stand beside the entrances. Inside the
 * portal the enemy stays hidden PORTAL_WAIT s, the wait of the explicit crossings of the same tiles (WAIT 3 s in 85 of
 * the 95; 5 s in 9, 1 s in 1). [ASSUMED] the pairing (no tile carries a link) and the 3 s (no source times this one).
 */
const PORTAL_WAIT = 3;
function portalPickup(b, e) {
  const r = Math.round(e.y), c = Math.round(e.x);
  if (!b.grid.inBounds(r, c) || b.grid.tile(r, c).special !== 'telin') return false;
  const outs = b.grid.specialTiles('telout');
  if (!outs.length) return false;
  const dist = (p) => hypot(p[0] - r, p[1] - c);
  const out = outs.reduce((a, x) => (dist(x) > dist(a) ? x : a));
  const R = e.route;
  R.legs.splice(R.legIdx + 1, 0, { t: 'disappear' }, { t: 'wait', time: PORTAL_WAIT }, { t: 'appear', r: out[0], c: out[1] });
  const ends = b.grid.specialTiles('end');
  if (ends.length) {
    const door = ends.reduce((a, x) => (dist(x) < dist(a) ? x : a));
    R.legs.push({ t: 'move', r: door[0], c: door[1], final: true });
  }
  R.pts = null;
  R.tailVersion = -1;   // the appended tail invalidates the cached remaining-distance suffixes
  return true;
}

/**
 * How long an enemy stands for one attack: an unblocked ranged enemy for its whole clip (GitHub #58 — the owner's
 * decision of 2026-10-04 from first-hand memory of the official game: a ranged enemy stops for each attack's animation
 * and walks on between attacks; the handbook names attacking on the move as a special ability, “十字路口”量产型's
 * 「不停止移动的四向攻击」), and any enemy for the rest of it after the strike once its block ends meanwhile (enemyAttack;
 * PRTS 状态机 ATTACK / COMBAT "攻击结束后回退到MOVE状态", 0.2.0).
 * It stands as long as the attack lasts (the client's ATTACK state; §37.557): its clip — data/enemies.json `attackAnim` { dur, hit }, from the
 * asset manifest (tools/build-data.mjs) — as it plays in its interval (attackClock.js swingPlan): the wind-up before the strike (attackWindup)
 * and the rest of it after; a tick later it is back in the MOVE state, and it walks from the tick after that on (one that was blocked as it
 * struck: a tick earlier; foeDue). An enemy in
 * another form (扎罗's second form, 转译基底's 特战术师) stands for that form's clip (formAttack).
 * Returns the wind-up and rest (s) into `out`: an enemy with no attack clip known stands ATTACK_PAUSE after the strike
 * (the old rule), a 「不停止移动」 one (`attackMoves`: data or content) never stops. `c`: the clip of the attack.
 */
export function attackStand(e, out = { wind: 0, rest: 0 }, c = enemyClip(e)) {
  out.wind = 0; out.rest = 0;
  if (e.profile?.attackMoves ?? e.def?.attackMoves) return out;
  if (!c) { out.rest = ATTACK_PAUSE; return out; }
  const plan = swingPlan(c, e.s.intervalExact ?? e.s.interval);
  out.wind = plan.wind * TICK;
  // the rest of the clip as it plays in this interval, after the strike, and the way back to walking
  out.rest = (plan.end - plan.wind + (e.atkOpen ?? !e.blockedBy ? 2 : 1)) * TICK;
  return out;
}
const STAND = { wind: 0, rest: 0 };

/** The attack of the form an enemy is in now (data/enemies.json `attackAnim`, its `forms` where that form's is timed otherwise), or null. */
function formAttack(e) {
  const a = e.def?.attackAnim;
  if (!a?.forms) return a;
  const seen = STEALTH_FORMS[e.def.spine];
  return a.forms[seen && !enemyStealthed(e) ? seen : e.form] ?? a;
}

/**
 * The clip of an enemy's attack starting now (data/enemies.json `attackAnim`; its blow at its blocker where that is an attack of its own,
 * `blocked`: 碎骨 throws a grenade on Attack and strikes its blocker on Combat_NoPre), or null.
 * One whose strike frame is not known strikes in the middle of it, as the client's own frames mostly are.
 */
function enemyClip(e) {
  const a = formAttack(e);
  if (!a || !(a.dur > 0)) return null;
  const c = a.blocked && e.blockedBy ? a.blocked : a;
  return c.hit != null || c.delay != null ? c : { ...c, hit: c.dur / 2 };
}

/**
 * The damage frame of an enemy's normal attack: seconds from the start of its swing to the strike — the first frame
 * after its attack clip's strike frame (data/enemies.json `attackAnim.hit`, half the clip when the manifest names none;
 * attackClock.js swingPlan, the operators' rule since §37.522 — until then the strike frame itself), with the clip as it plays in
 * its interval (as attackStand; a 「不停止移动」 attacker swings on the move); 0 with no clip known (the strike as the swing
 * starts — the rule before 0.2.0).
 */
export function attackWindup(e) {
  const c = enemyClip(e);
  return c ? swingPlan(c, e.s.intervalExact ?? e.s.interval).wind * TICK : 0;
}

/**
 * The allies `e` could hit now: its blocker (and, with a range, the others in reach), passing its own target rule. An
 * enemy whose 索敌不受阻挡影响 (profile `blockFree`: 自制投石机) selects as if unblocked: the allies in reach it may target.
 */
function attackTargets(b, e, radius, reach, own) {
  let targets = [];
  if (e.blockedBy && !(radius > 0 && e.profile && e.profile.blockFree)) {
    const bl = e.blockedBy;
    if (radius > 0) {
      targets = b.alliesInRadius(e.x, e.y, reach, null).filter((a) => a === bl || canTargetAlly(e, a, true));
      if (!targets.includes(bl) && bl.alive) targets.push(bl);
    } else if (bl.alive && bl.deployed) targets = [bl];
  } else if (radius > 0) {
    targets = b.alliesInRadius(e.x, e.y, reach, null).filter((a) => canTargetAlly(e, a, true));
  }
  if (own && targets.length) targets = targets.filter((a) => own(a));
  return targets;
}

/**
 * One tick of an enemy's attack. `due` (updateEnemy): its interval is over (attackClock.js, as an operator's): with a target in reach
 * (attackTargets) the swing starts, the interval runs from that tick, and it strikes on its clip's damage frame (attackWindup) — a ready enemy
 * walks until it has a target. The allies it could hit when the swing started stay the ones it hits at the frame, even
 * after they leave its reach (PRTS 作战机制 §AOE伤害判定: 锁定人数的无弹道攻击在抬手时选取目标，前摇结束时仍对它们造成伤害;
 * a ranged shot is the projectile that then chases) — or it picks them as it strikes, where the client does (`late`).
 * A swing short of its frame is cut by a stun / freeze / sleep / 浮空 / leaving the field (updateEnemy), 缴械, 恐惧 or 战栗
 * while blocked: no damage, and the interval runs on from its start — PRTS 状态机
 * (ATTACK / COMBAT "每帧检查异常状态，若有则切换到异常状态的状态") and 异常效果 (STUNNED, DISARMED "正在进行的普通攻击将被
 * 中断"); GitHub #187 / #170 (a 0.1 s 卡西米尔 pulse, 忍冬 S3's 0.2 s stun); until §37.557 the next swing started right after the stun.
 * Leaving range does not cut it. A target that died or became unselectable (隐匿, 沉睡, 无法选择) is skipped; with none left there is no
 * attack and no interval (空A: the next swing may start in the next tick, or once it is back to walking), but for the few that strike the empty ground (`empty`). A strike
 * already made stays made (a shot in flight lands). An enemy with no attack clip known has no wind-up: it strikes as the swing
 * starts (the old rule). An enemy healer's heal has no wind-up.
 * Returns true while an unblocked ranged enemy swings (its wind-up): it stands (updateEnemy).
 */
function enemyAttack(b, e, due) {
  const def = e.def;
  if (e.profile && e.profile.noAttack) { leaveAttack(e); return false; }
  const dmgType = (e.profile && e.profile.dmgType) || def.dmgType;
  if (dmgType === 'none' || e.s.atk <= 0) { leaveAttack(e); return false; }
  // 恐惧 / 缴械 / 战栗 (被阻挡后无法进行普通攻击): no normal attack, and the one swung is interrupted
  if (e.s.flags.fear || e.s.flags.disarm || (e.s.flags.tremble && e.blockedBy)) { leaveAttack(e); return false; }
  if (dmgType === 'heal') { if (due) enemyHeal(b, e, e.base.rangeRadius); return false; }
  // applyWay MELEE enemies only ever hit their blocker, even when their data carries a rangeRadius (粉碎攻坚手 2.5,
  // 宿主士兵 2.5, 深池伙友卫队 1.4 … — that radius belongs to their abilities/splash, handled by content).
  // Content may flip it with `e.profile.melee = false`.
  const melee = e.profile?.melee ?? def.applyWay === 'MELEE';
  const radius = melee ? 0 : e.base.rangeRadius;
  // the range circle takes an ally whose 0.25 collider touches it (PRTS 作战机制 §碰撞体积: 索敌 uses the colliders)
  const reach = radius > 0 ? radius + ALLY_COLLIDER_RADIUS : 0;
  // `e.profile.canTarget(ally)`: the enemy's own target rule (只攻击地面单位, 不会攻击飞行单位 …; content/enemies/*.js),
  // applied to the candidates before the priority sort and the target count
  const own = e.profile && typeof e.profile.canTarget === 'function' ? e.profile.canTarget : null;
  if (!e.swing) {
    if (!due) return false;   // the interval runs
    // A swing locks the allies it had when it started. Losing every current target does not cut it. (A clip that runs on by itself, `loop`,
    // begins with an enemy's attack: no phase.)
    const found = attackTargets(b, e, radius, reach, own);
    if (!found.length) return false;
    const c = enemyClip(e), T = e.s.intervalExact, plan = swingPlan(c, T, !(e.atkEnd >= 0 && b.tickCount <= e.atkEnd + 1));
    startClock(e, b.tickCount, T, plan);
    e.atkOpen = !!c && !e.blockedBy;
    e.swing = { at: b.tickCount + (c ? plan.wind : 0), targets: found.slice(), seqs: seqsOf(found), clip: c };
    if (c && plan.wind) {
      if (found.length > 1) sortAllyTargets(e, found);
      const shoots = c.shot > 0 || c.life > 0 || (radius > 0 && !(found[0] === e.blockedBy && radius < 1));
      swingStarts(b, e, found, e.profile?.deferHit ? (e.profile.shot || 'none') : shoots ? 'enemy' : 'none', plan.wind);
    }
  }
  // the wind-up (GitHub #58): an unblocked ranged enemy stands through it (a 「不停止移动」 one walks on)
  if (b.tickCount < e.swing.at) return !e.blockedBy && radius > 0 && !(e.profile?.attackMoves ?? def.attackMoves);
  const sw = e.swing;
  e.swing = null;
  const locked = sw.clip?.late === 1 ? attackTargets(b, e, radius, reach, own) : sw.targets.filter((t, i) => t.deploySeq === sw.seqs[i]);
  // Out of reach is still a hit. Dead, hidden, asleep or (for a ranged shot) stealthed is not.
  const still = (t) => {
    if (!t || !t.alive) return false;
    // its blocker is struck whatever its selectability — a crate too (attackTargets: PRTS 作战机制 「阻挡优先级最高」)
    if (e.blockedBy === t && !(radius > 0 && e.profile && e.profile.blockFree)) return !!t.deployed;
    return canTargetAlly(e, t, radius > 0);
  };
  let targets = locked.filter(still);
  if (targets.length > 1) sortAllyTargets(e, targets);
  // `enemyAttackStart` { enemy, targets }: the enemy starts a normal attack, before 麻痹 may interrupt it (the client's
  // ON_BEFORE_ABILITY_SPELL_ON of an attack that 麻痹 can interrupt — 酒神 堕梦 "攻击范围内的敌人普通攻击时受到70点神经损伤",
  // PRTS 备注 "于敌人成功普通攻击前之前触发（意味着触发的元素爆发可打断当次普攻…）": a burst it causes interrupts this attack)
  if (b._hooks.enemyAttackStart) {
    b.emit('enemyAttackStart', { enemy: e, targets });
    if (!e.alive || e.s.flags.stun) return false;
  }
  // 麻痹 (ba.palsy): each stack interrupts one normal attack. The `palsyTrigger` hook { enemy, buff, keep } fires as it
  // does (PRTS 真言 备注: "触发麻痹时" = the attack interrupted by 麻痹, not a stack gained): a handler may set `keep` — the
  // stack is not consumed (真言 噤声限域 "触发麻痹时有N%概率不消耗麻痹层数") — or deal damage (the enemy may die there)
  const palsy = e.buffs.length ? e.findBuff('palsy') : null;
  if (palsy) {
    let keep = false;
    if (b._hooks.palsyTrigger) {
      keep = !!b.emit('palsyTrigger', { enemy: e, buff: palsy, keep: false }).keep;
      if (!e.alive) return false;
    }
    if (!keep) { if (--palsy.stacks <= 0) b.removeBuff(e, palsy); else e.markDirty(); }
    // (its interval runs on: Ability.FinishIfNot PALSY)
    // the interrupted attack ends its clip: the old short stand after it (PRTS 异常效果 麻痹: 0.5 s 麻痹震颤 — not modelled)
    if (!e.blockedBy && radius > 0 && !(e.profile?.attackMoves ?? def.attackMoves)) e.atkStandUntil = b.time + ATTACK_PAUSE;
    b.fx('palsy', { x: e.x, y: e.y, id: e.id });
    return false;
  }
  if (!targets.length && !sw.clip?.empty) {   // 空A: no interval; one that nobody blocks is back to walking first (foeDue)
    leaveAttack(e);
    e.atkCd = 0;
    if (e.atkOpen) e.atkEnd = b.tickCount;
    return false;
  }
  const n = Math.max(1, Math.floor(e.profile?.maxTargets ?? 1) + Math.floor(e.s.maxTargets));
  if (targets.length > n) targets = targets.slice(0, n);
  if (b._hooks.beforeAttack) {
    // A dead locked ally is still passed through so a volley that does not need a living target (自制投石机)
    // can aim at the last position. Content that clears the list cancels the strike, as before.
    const ctx = { attacker: e, targets: targets.length ? targets : locked, isSkill: false, profile: e.profile };
    b.emit('beforeAttack', ctx);
    if (!e.alive || !ctx.targets || !ctx.targets.length) return false;
    targets = ctx.targets.filter(still);
  }
  e.lastAttackAt = b.time;
  e.stats.attacks++;
  const attackId = ++b._attackSeq;
  const type = dmgType === 'heal' ? 'arts' : dmgType;
  // (a shot is 远程途径 whether the client gives it a projectile or not: flightOf's rule, `sw.clip`)
  const rangedShot = radius > 0 && !(e.blockedBy && targets[0] === e.blockedBy && radius < 1);
  const c = sw.clip, known = c && (c.shot != null || c.life != null);
  // content-resolved attacks (`e.profile.deferHit`: 帝国炮火先兆者's shell landing 3 s later): the attack itself happens
  // — the 'atk' event (kind `e.profile.shot`, drawn by the content's own fx), cooldown, pause, the 'attack' hook — and
  // the content's 'attack' handler deals its damage
  const deferred = !!(e.profile && e.profile.deferHit);
  // A lethal strike may immediately redeploy its target. Post-attack effects still belong to the struck deployment.
  const targetDeployments = new Map(targets.map((t) => [t, t.deploySeq]));
  for (const t of targets) {
    const flight = known ? (c.shot > 0 ? { speed: c.shot } : c.life > 0 ? { life: c.life } : null)
      : rangedShot && hypot(t.x - e.x, t.y - e.y) > 0.75 ? { speed: PROJECTILE_SPEEDS.enemy } : null;
    b._ev(['atk', e.id, t.id, deferred ? (e.profile.shot || 'none') : rangedShot || flight ? 'enemy' : 'none', deferred ? 0 : flightTime(flight, e, t)]);
    if (deferred) continue;
    // a shot that flies as a projectile is 远程途径 (DamageInfo `isProjectile`; PRTS 作战机制 "有弹道的攻击固定为10，无弹道的攻击
    // 固定为01"): what only 近战途径 damage triggers skips it (薇薇安娜's 散华 护盾, kits/ops/op-vvana.js)
    const hit = (tt, isProjectile = false) => {
      if (!tt || !tt.alive || !e.alive && !rangedShot) return;
      b.dealDamage(e, tt, { amount: e.s.atk * (e.profile?.atkScale ?? 1), type, isAttack: true, attackId, isProjectile });
    };
    if (flight) b.addProjectile({ from: e, target: t, ...flight, visual: 'enemy', source: e, onHit: (p) => hit(p.target, true) });
    else hit(t);
  }
  if (b._hooks.attack) b.emit('attack', { attacker: e, targets, targetDeployments, isSkill: false, attackId });
  // stands for the rest of its attack clip (attackStand; the wind-up was stood before the strike) — every enemy, blocked
  // or not: PRTS 状态机, an enemy's ATTACK / COMBAT state "攻击结束后回退到MOVE状态" and checks only 异常状态 every frame
  // (only a character's COMBAT "检测到不存在阻挡对象时强行切回IDLE状态"), so an enemy whose block ends after its strike — the
  // strike stunned its blocker (流泪小子: 晕眩 "无法…阻挡"), knocked it out, or the blocker retreated — finishes its clip
  // before it walks on (until 0.2.0 it walked on at once; community report of 2026-10-07 「哭狗瞬间隐匿没有后摇」). A
  // blocked enemy never walks, so the stand matters only once it is free; a stun / freeze / sleep / 浮空, hiding or a
  // displacement (失衡) ends it (updateEnemy, advanceRoute, Battle.displace)
  e.atkStandUntil = b.time + attackStand(e, STAND, sw.clip).rest;
  return false;
}

/** An attack of `e` that is not a swing of enemyAttack (a skill in its place, a heal): its interval runs from now, at least `least` s. */
export function startAttackClock(b, e, least = 0) {
  const T = e.s.intervalExact, c = enemyClip(e);
  e.atkCd = 0;
  startClock(e, b.tickCount, T, swingPlan(c, T));
  e.atkOpen = !!c && !e.blockedBy;
  if (e.atkCd < least) e.atkCd = least;
}

/** Enemy healers (dmgType 'heal'): heal the lowest-HP% other enemy within their radius. */
function enemyHeal(b, e, radius) {
  let best = null;
  for (const o of b.enemiesInRadius(e.x, e.y, Math.max(radius, 1))) {
    if (o === e || o.hp >= o.s.maxHp || o.bossPool) continue;
    if (!best || o.hpRatio < best.hpRatio) best = o;
  }
  if (!best) return;
  e.lastAttackAt = b.time;
  e.stats.attacks++;
  b._ev(['atk', e.id, best.id, 'orb']);
  b.heal(e, best, e.s.atk);
  startAttackClock(b, e);
}

export { tileKeyOf, COLS };
