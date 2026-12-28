// server/sim/content/kits/ops/chess_char_5_01-excu2.js — 圣约送葬人 (char_1032_excu2) kit, tier 5.
// Conventions of the tier-5 kits: ../shared/tier5.js; kit contract and rules: ../README.md.

import {
  num, on, talent, batPct, mods, inFaction, isOp, selectedId, lazySkills, skillRange,
} from '../shared/tier5.js';

import { damageApplyWay } from '../../../attack.js';
import { clipScale, clipTicks, reachTicks, restartAttack } from '../../../ai.js';
import { TICK } from '../../../constants.js';

/** S3's closing blow (S3_End, clip Skill_3_End): its length in s and the ticks to its strike. */
const FINAL = 'excu2:final', FINAL_TIME = 1, FINAL_WIND = reachTicks(clipTicks(0.4));

/**
 * 受选之人's double attack plays the _B clip of his attack (ProbReplaceNextAtkTalent → MultiMeleeAttack), which strikes twice: { dur, hits, max? } —
 * ordinary attacks and S1 on Attack_B, S2 on Skill_2_Attack_B, S3 on Skill_3_Attack_B.
 */
const DOUBLE = { dur: 1.3, hits: [0.3, 0.3667] };
const DOUBLES = { skchr_excu2_2: { dur: 1.3, hits: [0.4, 0.5333] }, skchr_excu2_3: { dur: 1.6333, hits: [0.2667, 0.3667], max: 1.2 } };
const doubleOf = (unit) => (unit.skill?.active && DOUBLES[unit.skill.id]) || DOUBLE;
/** Ticks between its two strikes: the clip follows the interval as his attack's does. */
function doubleGap(unit) {
  const c = doubleOf(unit), k = clipScale(c.dur, unit.s.intervalExact, c.max);
  const [a, b] = c.hits.map((t) => reachTicks(clipTicks(t) * k));
  return Math.max(1, b - a);
}

const isLaterano = (u) => inFaction(u, 'lateranoShip', ['laterano']);

export default {
  // ---------------------------------------------------------------------------------------------------------------
  // 圣约送葬人 — S2 近身铳斗 (ammo, attack SP): ATK/DEF +, block +1, melee hits dodged with prob (+ammo refill).
  // T1 受选之人: extra attack chance (+prob_add per ammo spent in the skill). T2 铳弹共感: +ammo per Laterano op.
  // S1 遗嘱执行 (ammo 8, attack SP): skill range, ATK +, ignores def_penetrate_fixed DEF.
  // S3 圣约决裁 (ammo 16): skill range, BAT +0.5 s, ATK +; +attack@atk ATK per bullet spent (≤ attack@max_stack_cnt),
  // reaper self-heal ×trait_ratio; as it ends, a closing blow of its own clip (1 s; no attack, no SP, its ATK kept until then)
  // hits every enemy attacked during the skill for attack@final_atk_scale × ATK phys on frame 12. It starts once he can attack;
  // a stun or 缴械 after that cuts it. The self-heal stays doubled until it is over.
  // Module REA-Y (elite): ASPD +12 with ≥ 2 enemies in range.
  chess_char_5_01_a: (bb, chess, def) => {
    const t0 = talent(chess, 0), t1 = talent(chess, 1), tm = talent(chess, -1);
    const sid = selectedId(chess, def);
    const prob = num(bb.prob), refill = num(bb.recover_cnt, 1);
    // S2 近身铳斗, also by id: on 第一期 S3 is the record's default, so `skill` alone left a selected S2 on the generic spec
    // every skill of his is an ammo skill that stays on for the rest of its last attack's cycle (skills.js `ammoTail`,
    // §37.520: 方舟测评#25 (BV1zu411Y7mk) 4:18 「子弹打完还有个关技能的延迟」, the rule 方舟测评#70 measured on 凯尔希·思衡托)
    const s2 = () => ({
      kind: 'ammo', ammo: num(bb['attack@trigger_time'], 12), ammoTail: 'cycle',
      mods: mods({ atkPct: num(bb.atk), defPct: num(bb.def), blockCnt: num(bb.block_cnt) }),
      onStart({ battle, unit }) {
        // PRTS: +2000, enemy-source melee-route damage; all four HP damage types can be dodged.
        battle.addBuff(unit, { key: 'excu2:meleeDodge', injuryPriority: 2000, tags: ['skill'], injury(c) {
          if (c.source?.side !== 'enemy' || damageApplyWay(c.dmg) === 'RANGED') return;
          if (c.dodge(prob)) unit.skill.addAmmo(refill);
        } });
      },
      onEnd({ battle, unit }) { battle.removeBuff(unit, 'excu2:meleeDodge'); },
    });
    return {
      skills: lazySkills({
        skchr_excu2_2: s2,
        skchr_excu2_1: () => ({
          kind: 'ammo', ammo: num(bb['attack@trigger_time'], 8), ammoTail: 'cycle',
          mods: mods({ atkPct: num(bb.atk), defIgnoreFlat: num(bb.def_penetrate_fixed) }),
          targeting: skillRange(chess, def),
        }),
        skchr_excu2_3: () => ({
          kind: 'ammo', ammo: num(bb['attack@trigger_time'], 16), ammoTail: 'cycle',
          mods: mods({ atkPct: num(bb.atk), batPct: batPct(bb.base_attack_time, chess) }),
          targeting: skillRange(chess, def),
          attack: { onEachHit({ unit, target }) { if (target && target.side === 'enemy') unit.mem.verdict?.add(target); } },
          onStart({ unit }) {
            unit.mem.verdict = new Set();
            // 特性的回复生命效果提高至2倍 (the reaper profile reads profile.selfHeal on every attack)
            if (unit.profile) { unit.mem.verdictHeal0 ??= num(unit.profile.selfHeal, 50); unit.profile.selfHeal = unit.mem.verdictHeal0 * num(bb.trait_ratio, 1); }
          },
          onEnd({ battle, unit, reason }) {
            const hit = unit.mem.verdict;
            unit.mem.verdict = null;
            const over = () => {
              if (unit.profile && unit.mem.verdictHeal0 != null) unit.profile.selfHeal = unit.mem.verdictHeal0;
              battle.removeBuff(unit, 'excu2:verdict');
            };
            if (reason === 'death' || !hit) { over(); return; }
            const able = () => unit.canAct && !unit.s.flags.disarm;
            const start = (buff, duration) => { buff.data.at = battle.tickCount + FINAL_WIND; buff.timeLeft = buff.duration = duration; };
            const final = battle.addBuff(unit, {
              key: FINAL, mods: mods({ atkPct: num(bb.atk) }), flags: { noSp: true }, tags: ['skill'],
              onTick({ buff, dt }) {
                if (buff.data.at == null) {   // held up as the skill ended: it starts now if he can attack
                  if (able()) { start(buff, FINAL_TIME + dt); restartAttack(battle, unit); }   // (this tick is taken off right after)
                  return;
                }
                if (!able()) { battle.removeBuff(unit, buff); return; }
                if (battle.tickCount !== buff.data.at) return;
                for (const e of hit) {
                  if (e.alive) battle.dealDamage(unit, e, { amount: unit.s.atk * num(bb['attack@final_atk_scale']), type: 'phys', isSkill: true, tags: ['skill', 'verdict'] });
                }
                battle.fx('aoe', { x: unit.x, y: unit.y, id: unit.id, r: 1.5, skill: 'excu2' });
              },
              onExpire: over, onRemove: over,
            });
            if (final && able()) start(final, FINAL_TIME);
          },
        }),
      }),
      skill: s2(),
      // REA-Y: its trait part is DISPLAY-only (official battle_equip_table uniequip_003_excu2: target DISPLAY, the ASPD
      // text "{value}" = 12; the ASPD rider itself is the talent −1 part). data/chess.json merges that display blackboard
      // into trait.bb ({value: 12}), which the reaper profile would read as its per-hit heal: the heal stays the base
      // trait's (50).
      trait: tm['trigger_cnt[equip]'] != null && chess?.traitBase?.bb?.value != null ? { selfHeal: num(chess.traitBase.bb.value, 50) } : undefined,
      talents: [
        { install(battle, unit) { // 受选之人
          let spent = 0;
          const reset = (c) => { if (c.unit === unit) spent = 0; };
          battle.on('skillStart', reset, { owner: unit });
          battle.on('skillEnd', reset, { owner: unit });
          battle.on('ammoUsed', (c) => { if (c.unit === unit) spent++; }, { owner: unit });
          // PRTS 备注: "触发时可额外回复1点攻击回复技力，不额外消耗弹药" — the extra attack is an attack (attack SP, trait
          // heal) but consumes no ammo (engine forceAttack `noAmmo`: no bullet, no ammoUsed for any listener — the
          // 7-bullet 特质 counter, items, bonds and the prob_add counter above). It strikes doubleGap ticks after the first
          const roll = () => {
            const p = num(t0.prob) + (unit.skill?.active ? num(t0.prob_add) * spent : 0);
            return p > 0 && battle.rng.chance(Math.min(1, p));
          };
          // … and is rolled as the swing starts: the first strike is that of the _B clip
          let double = null;
          unit.swingWith = (clip) => {
            double = roll();
            if (!double || clip?.hit == null) return clip;
            const { dur, hits, max } = doubleOf(unit);
            return { ...clip, dur, hit: hits[0], ...(max ? { max } : null) };
          };
          battle.on('attack', (c) => {
            if (c.attacker !== unit || unit.mem.extraAttack || !on(unit)) return;
            const twice = double ?? roll();   // (an attack made without a swing rolls as it strikes)
            double = null;
            if (!twice) return;
            const dep = unit.deploySeq;
            battle.after(doubleGap(unit) * TICK, () => {
              if (!on(unit) || unit.deploySeq !== dep || !unit.canAct || unit.s.flags.disarm) return;
              unit.mem.extraAttack = true;
              let hit = false;
              try { hit = battle.forceAttack(unit, null, { noAmmo: true }); } finally { unit.mem.extraAttack = false; }
              if (hit) battle.fx('extraAttack', { x: unit.x, y: unit.y, id: unit.id });
            }, { owner: unit });
          }, { owner: unit });
        } },
        { install(battle, unit) { // 铳弹共感
          battle.on('skillStart', (c) => {
            if (c.unit !== unit || c.skill.kind !== 'ammo') return;
            const n = battle.allies().filter((a) => isOp(a) && isLaterano(a)).length;
            const stacks = Math.min(num(t1.add_count_max_stack, 4), n);
            if (stacks > 0) c.skill.addAmmo(stacks * num(t1.add_count, 1));
          }, { owner: unit });
        } },
      ],
      install(battle, unit) {
        // REA-Y "攻击范围内存在2名及以上敌人时攻击速度+12": the ENGINE owns this trait line now
        // (server/sim/content/traitMods.js, applied from battle/players.js _setupUnit for every operator) — a second
        // implementation here would count the same 12 points twice.
        if (sid === 'skchr_excu2_3') { // S3: +attack@atk ATK per bullet spent
          battle.on('deploy', (c) => { if (c.unit === unit && unit.profile && unit.mem.verdictHeal0 != null) unit.profile.selfHeal = unit.mem.verdictHeal0; });
          unit.attackAnew = () => (unit.findBuff(FINAL)?.data.at != null ? FINAL_TIME : 0);   // the next attack follows its closing blow
          battle.on('ammoUsed', (c) => {
            if (c.unit !== unit || !unit.skill?.active) return;
            battle.addBuff(unit, { key: 'excu2:verdict', refresh: 'stack', maxStacks: Math.max(1, num(bb['attack@max_stack_cnt'], 30)), mods: mods({ atkPct: num(bb['attack@atk']) }) });
          }, { owner: unit });
        }
      },
    };
  },
};
