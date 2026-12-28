// server/sim/content/kits/ops/chess_char_6_04-skadi2.js — 浊心斯卡蒂 (char_1012_skadi2) kit, tier 6.
// Conventions of the tier-6 kits: ../shared/tier6.js; kit contract and rules: ../README.md.

import { reserveTransfer } from '../../../attack.js';
import { installInjuryAura } from '../shared/injury.js';
import { aggregateMods } from '../../../buffs.js';
import { COLS } from '../../../constants.js';
import { bardRegen } from '../../../professions.js';
import { startCountdown } from '../../tokens.js';
import {
  num, bv, tbb, tdesc, moduleBb, parseN, live, enemiesIn, isTok, onDefaultSkill, selectedSkill, aura,
} from '../shared/tier6.js';
import { abyssalOf } from '../shared/tier5.js';

/**
 * S3's damage (skadi2_s_3[damage]): her DamageAura and each 海嗣's put one on every enemy in their range; it triggers first
 * `first` s after the enemy came in, then every second, and goes as the enemy leaves.
 */
const TIDE = Object.freeze({ own: 0.9, token: 0.85, every: 1 });

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/**
 * 深海猎人 (character_table groupId "abyssal" — checked against the official table; data/chess.json has no group id): the
 * list of the loaded data (../shared/tier5.js abyssalOf), by charId only.
 */
export const isAbyssal = (u) => abyssalOf().has(u?.def?.charId);

/**
 * 鼓舞 (ba.inspire "获得额外附加的基础属性加成（同类属性取最高）"): +`val` ATK after the target's own multipliers (flat
 * compensated), strongest source wins. Units flagged `mem.noInspire` (浊心斯卡蒂 "自身不受鼓舞影响") never receive it.
 */
function inspire(battle, target, val, src, stat = 'atk') {
  if (!(val > 0) || !live(target) || target.mem.noInspire) return;
  const key = stat === 'def' ? 'inspire:def' : 'inspire';
  const cur = target.findBuff(key);
  if (cur && cur.data && cur.data.src !== src.id && cur.data.val > val && cur.timeLeft > 0.1) return;
  const { add, mul } = aggregateMods(target.buffs.filter((b) => b.key !== key));
  const f = stat === 'def'
    ? Math.max(0, 1 + (add.defPct ?? 0)) * (mul.defMul ?? 1)
    : Math.max(0, 1 + (add.atkPct ?? 0)) * (mul.atkMul ?? 1);
  const flat = f > 1e-6 ? val / f : val;
  battle.addBuff(target, { key, mods: stat === 'def' ? { defFlat: flat } : { atkFlat: flat }, duration: 0.75, refresh: 'replace', source: src, visible: true, data: { src: src.id, val } });
}

// ------------------------------------------------------------------------------------------------------------------
// 浊心斯卡蒂 chess_char_6_04 (吟游者) — S3 "潮涌，潮枯"; 远古血亲 (海嗣); 捕食习性; module 蜕化的残迹

function skadi2(bb, chess, def) {
  const t1 = tbb(def, 1), mod = moduleBb(chess), tb = def?.traitBb || {};
  const isDef = onDefaultSkill(chess), sid = selectedSkill(chess, def);
  const tokId = def?.talents?.[0]?.tokenKey || (chess?.tokens || [])[0] || 'token_10017_skadi2_dedant';
  const auraRatio = num(tb['attack@atk_to_hp_recovery_ratio'], 0.1);
  // S1 / S2 raise the trait ("特性效果提高至N%") while they run; S3 (default) turns it into the tide. The trait is a
  // 生命回复速度 buff on the allies, not a heal (PRTS 分支特性信息 吟游者; professions.js bardRegen)
  const skillRatio = num(bb['attack@atk_to_hp_recovery_ratio'], auraRatio);
  const seaborns = (battle, unit) => battle.allyUnits.filter((t) => isTok(t, tokId, unit) && live(t));
  const covered = (battle, unit, toks) => { // allies inside her range ∪ the seaborns' ranges
    const set = new Set(battle.alliesInGrid(unit));
    for (const t of toks) for (const a of battle.alliesInGrid(t)) set.add(a);
    for (const t of toks) set.delete(t);
    return [...set];
  };
  const inCover = (battle, unit, a) => {
    const k = a.tileR * COLS + a.tileC;
    if (unit.rangeKeySet?.has(k)) return true;
    return seaborns(battle, unit).some((t) => t.rangeKeySet?.has(k));
  };
  const skills = {
    // S1 同归殊途之吟 (SP_FULL): full self heal, max HP +max_hp, trait attack@atk_to_hp_recovery_ratio, and
    // damage_resistance of the damage taken by every ally of her (+ 海嗣) range is transferred to her (install)
    skchr_skadi2_1: {
      kind: 'duration',
      mods: { hpPct: num(bb.max_hp) },
      onStart({ battle, unit }) { unit.hp = unit.s.maxHp; battle.fx('heal', { x: unit.x, y: unit.y, id: unit.id }); },
    },
    // S2 同葬无光之愿 (toggle): 鼓舞 ATK / DEF = atk / def × her ATK / DEF on every other ally of her (+ 海嗣) range,
    // trait attack@atk_to_hp_recovery_ratio (trait pulse). 自动触发 with effects on her allies only (nothing to target):
    // on as soon as it is ready (SP_FULL, like 魔王 S1 往昔萦绕身旁); until 0.2.0 the data's DEFAULT left it off until an
    // enemy came into her (or a 海嗣's) range.
    skchr_skadi2_2: { kind: 'toggle', trigger: 'SP_FULL' },
  };
  return {
    skills,
    skill: {
      kind: 'duration', // effects run in the trait pulse below ("特性变为…")
      onStart({ battle, unit }) {
        unit.mem.tideTicks = 0;
        unit.mem.tideNext = new Map();
        battle.fx('tide', { x: unit.x, y: unit.y, id: unit.id });
      },
      onTick({ battle, unit }) {
        if (!live(unit)) return;
        const clocks = unit.mem.tideNext, now = new Map();
        for (const src of [unit, ...seaborns(battle, unit)]) {
          const held = clocks.get(src), next = new Map();
          for (const e of enemiesIn(battle, src)) next.set(e, held?.get(e) ?? battle.time + (src === unit ? TIDE.own : TIDE.token));
          now.set(src, next);
        }
        unit.mem.tideNext = now;
        const dmg = unit.s.atk * num(bb.atk_scale);
        for (const next of now.values()) for (const [e, at] of next) {
          if (battle.time + 1e-9 < at) continue;
          next.set(e, at + TIDE.every);
          if (dmg > 0 && e.alive) battle.dealDamage(unit, e, { amount: dmg, type: 'true', isSkill: true, tags: ['skill', 'tide'] });
        }
      },
      // The drain rides the trait's 0.5 s pulse, which is aligned to her deployment, not to the cast. When the cast
      // starts and ends on a pulse, the pulse runs before the cast on the first beat and after its end on the last one,
      // so a 20 s cast drained 19 times and left her on 5 % (issue #1030, on 0.4.1 after #975). Whatever the alignment,
      // a cast that runs its full duration drains once per second of it: the missing seconds are drained at the end.
      onEnd({ battle, unit, reason }) {
        if (reason !== 'duration' || !live(unit)) return;
        const loss = unit.s.maxHp * num(bb.hp_ratio);
        const due = Math.floor((unit.skill?.duration || 0) + 1e-6) - (unit.mem.tideTicks || 0);
        for (let i = 0; i < due && loss > 0 && live(unit); i++) {
          unit.mem.tideTicks++;
          battle.loseHp(unit, loss, { source: unit, silent: true });
        }
      },
    },
    trait: {
      install(battle, unit) { // replaces the bard aura: 生命回复速度 normally, tide (true damage + 鼓舞 + self drain) during S3 (its damage: the skill's onTick)
        unit.mem.noInspire = true; // 自身不受鼓舞影响
        const isInspire = (b) => b.key === 'inspire' || b.status === 'inspire' || b.key.startsWith('inspire:') || b.key.endsWith(':inspire');
        // "海嗣的攻击范围视为自身攻击范围的延伸": an enemy in a 海嗣's range also satisfies her DEFAULT trigger
        if (unit.skill) unit.skill.addTriggerRange(() => seaborns(battle, unit));
        let n = 0;
        battle.every(0.5, () => {
          if (!live(unit)) return; // the continuous trait (including its skill conversion) survives stun
          for (let i = unit.buffs.length - 1; i >= 0; i--) if (isInspire(unit.buffs[i])) battle.removeBuff(unit, unit.buffs[i]);
          n++;
          const toks = seaborns(battle, unit);
          const allies = covered(battle, unit, toks);
          const sk = unit.skill;
          const on = !!(sk && sk.active);
          if (on && isDef) {
            // 特性变为: the tide replaces the 吟游者 regen at once. The last trait:bard buff would otherwise
            // keep ticking for its 0.75 s refresh and leave a sliver of HP at the end of S3 (issue #975).
            const regenKey = `trait:bard:${unit.id}`;
            for (const a of battle.allyUnits) {
              const b = a.findBuff(regenKey);
              if (b) battle.removeBuff(a, b);
            }
            const val = unit.s.atk * num(bb.atk);
            for (const a of allies) if (a !== unit) inspire(battle, a, val, unit);
            if (n % 2 === 0) {
              // 流失 hp_ratio of max HP each second (skill text / blackboard). It is ordinary 流失: the tick that
              // reaches 0 knocks her out (loseHp → kill). A 1 HP floor left her deployed after S3 (issue #975).
              const loss = unit.s.maxHp * num(bb.hp_ratio);
              unit.mem.tideTicks = (unit.mem.tideTicks || 0) + 1;
              if (loss > 0) battle.loseHp(unit, loss, { source: unit, silent: true });
            }
            return;
          }
          if (on && sid === 'skchr_skadi2_2') {
            const va = unit.s.atk * num(bb.atk), vd = unit.s.def * num(bb.def);
            for (const a of allies) if (a !== unit) { inspire(battle, a, va, unit); inspire(battle, a, vd, unit, 'def'); }
          }
          // the trait over her range ∪ the 海嗣' ranges, refreshed every pulse (it lapses 0.75 s after the last one)
          const v = unit.s.atk * (on ? skillRatio : num(unit.profile?.auraRatio, auraRatio));
          for (const a of allies) bardRegen(battle, unit, a, v, 0.75);
        }, { owner: unit });
      },
    },
    install(battle, unit) {
      // PRTS S1: -2000, after barriers; the transferred share is HP loss, not a second damage instance.
      if (sid === 'skchr_skadi2_1') {
        const share = clamp(num(bb.damage_resistance), 0, 1);
        unit.mem.skadiTransferShare = share;
        battle.on('hpDamage', (ctx) => {
          const t = ctx.target;
          if (!(share > 0) || !(ctx.amount > 0) || !t || t === unit || t.side !== 'ally' || t.kind === 'device'
            || ctx.dmg.tags?.includes('transfer') || !live(unit) || !unit.skill?.active || !inCover(battle, unit, t)) return;
          // 同类效果取最高: choose the strongest covering S1; equal values use stable unit order.
          if (battle.allyUnits.some((u) => u !== unit && u !== t && live(u) && u.skill?.active
            && (u.mem.skadiTransferShare > share || (u.mem.skadiTransferShare === share && u.id < unit.id))
            && inCover(battle, u, t))) return;
          if (ctx.skadiTransferred) return;
          ctx.skadiTransferred = true;
          const moved = reserveTransfer(ctx, share, 'transfer', (amount, tags) => {
            battle.dealHPLose({ source: ctx.source, credit: ctx.credit, target: unit, amount,
              type: 'true', origin: ctx.dmg, tags });
          });
          // cosmetic fx (round 86): both ON_TAKE_DAMAGE hits of skadi2_s_1[protect], on the ally. No HP change.
          if (moved > 0) battle.fx('skadiWard', { x: t.x, y: t.y, id: unit.id, target: t.id, skill: 'skadi2:transfer' });
        }, { owner: unit, priority: -2000 });
      }
      // PRTS 伤害减免: per-type strongest flat reduction, at the aura buff's acquisition position.
      const flat = -num(mod.damage_resistance);
      if (flat > 0) {
        installInjuryAura(battle, unit, {
          key: `skadi2:reduction:${unit.id}`,
          covers: target => target.side === 'ally' && target.kind !== 'device' && live(target)
            && live(unit) && unit.skill?.active && inCover(battle, unit, target),
          // one name for every 浊心斯卡蒂's aura: two of them covering a unit keep only the stronger (PRTS 伤害减免)
          effect: { damageReduction: { phys: flat, arts: flat }, reductionGroup: 'skadi2:reduction' },
        });
      }
    },
    talents: [
      { install(battle, unit) { // 远古血亲: the seaborn is an inert range extension with a limited life
        battle.on('deploy', ({ unit: t }) => {
          if (!isTok(t, tokId, unit)) return;
          if (t.profile) t.profile.noAttack = true;
          const dur = num(t.def?.talents?.[0]?.bb?.duration, parseN(tdesc(def, 0), /持续(\d+(?:\.\d+)?)秒/, 25));
          const seq = t.deploySeq, r = t.tileR, c = t.tileC;
          startCountdown(battle, t, dur); // a countdown summon: 无敌, 禁疗, its bar = the life left (content/tokens.js)
          battle.after(dur, () => {
            if (!t.alive || t.deploySeq !== seq) return;
            battle.retreat(t, { reason: 'expired', permanent: true });
            const wait = num(t.base.respawnTime, 30), cost = num(t.base.cost, 0);
            let tries = 0;
            const again = () => {
              if (battle.finished || tries++ > 300) return;
              const ps = battle.getPlayer(unit.ownerId);
              if (!live(unit) || !ps || ps.dp + 1e-9 < cost || battle.unitAt(r, c)) { battle.after(1, again, { owner: unit }); return; }
              battle.addDp(unit.ownerId, -cost);
              if (!battle.spawnToken(unit, tokId, r, c)) { battle.addDp(unit.ownerId, cost); battle.after(1, again, { owner: unit }); }
            };
            battle.after(wait, again, { owner: unit });
          }, { owner: t });
        }, { owner: unit });
      } },
      { install(battle, unit) { // 捕食习性 (module 新生代: ATK 9 / 20 %, DEF +8 %, +3 SP per op deployed in range) + module (≥2 other ops in range: ATK +8 %)
        const a1 = num(t1['skadi2_e_003_t_2[atk][1].atk'], bv(t1, 'skadi2_t_2[atk][1].atk', 0));
        const a2 = num(t1['skadi2_e_003_t_2[atk][2].atk'], bv(t1, 'skadi2_t_2[atk][2].atk', a1));
        const d1 = num(t1['skadi2_e_003_t_2[def].def']), sp = num(t1.sp);
        const mCnt = num(mod.cnt, Infinity), mAtk = num(mod.atk);
        aura(battle, unit, 0.5, () => {
          const toks = seaborns(battle, unit);
          const ops = covered(battle, unit, toks).filter((a) => a !== unit && a.kind === 'op');
          const val = ops.some(isAbyssal) ? a2 : ops.length ? a1 : 0;
          const own = battle.alliesInGrid(unit).filter((a) => a !== unit && a.kind === 'op').length;
          const total = val + (own >= mCnt ? mAtk : 0);
          const dPct = ops.length ? d1 : 0;
          if (total > 0 || dPct > 0) battle.addBuff(unit, { key: 'skadi2:predator', mods: { atkPct: total, defPct: dPct }, duration: 0.75, refresh: 'replace' });
        });
        // "我方干员部署于自身或海嗣范围内后，自身立刻获得3点技力"
        if (sp > 0) battle.on('deploy', ({ unit: u }) => {
          if (!u || u === unit || u.kind !== 'op' || u.side !== 'ally' || !live(unit) || !unit.skill) return;
          if (inCover(battle, unit, u)) unit.skill.gainSp(sp, 'talent');
        }, { owner: unit });
      } },
    ],
  };
}

export default {
  chess_char_6_04_a: skadi2,
};
