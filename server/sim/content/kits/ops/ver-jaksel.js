// server/sim/content/kits/ops/ver-jaksel.js — 杰克 (char_347_jaksel), 规程·序列Ⅰ.
// Talent and the module are separate dodge chances. A physical dodge grants ASPD, then (while S2 is up) one
// counter hit. [ASSUMED] the counter is a damage instance, not an attack: it gives no attack SP and is not
// an attack. Its target is picked as it starts: a ground enemy he blocks first, then by the ordinary order among those in his
// range; with none there is no counter. It is a swing of the skill's clip (StrikeBack: Skill_Loop, half of it to the strike): S2's
// `base_attack_time` scales his attack time (jaksel_skill_2[strikeback]), the clip fills it, and no other counter starts until it
// is over. 晕眩 or 缴械 only keeps one from starting; under way, a stun takes the clip's strike frame away and the blow lands as the
// clip's time is up. The end of the skill cuts it.

import { swingPlan, waitTicks } from '../../../ai.js';
import { TICK } from '../../../constants.js';
import { sortEnemyTargets } from '../../../targeting.js';
import { num, skillRec, talentBb, traitBb, up } from '../shared/tier1.js';
import { chargeKind, kitSkills } from '../shared/version.js';

const S1 = 'skchr_jaksel_1';
const S2 = 'skchr_jaksel_2';

const GROUND = Object.freeze({ canHitFly: false });

function counterTarget(battle, unit) {
  const list = battle.enemiesInKeys(unit.rangeKeys, unit, GROUND);
  for (const e of battle.blockedTargets(unit, GROUND)) if (!list.includes(e)) list.push(e);
  return sortEnemyTargets(battle, unit, list, null)[0] ?? null;
}

function jaksel(_bb, chess) {
  const t0 = talentBb(chess, 0);
  const tb = traitBb(chess);
  const s2 = skillRec(chess, S2)?.bb ?? {};
  const { skills, skill } = kitSkills(chess, null, (id, rec, sbb) => {
    if (id === S1) {
      return {
        kind: chargeKind(rec),
        attack: { atkScale: num(sbb.atk_scale, 1) },
      };
    }
    if (id === S2) {
      return {
        kind: 'duration',
        attack: { noAttack: true },
        mods: { dodgePhys: num(sbb['jaksel_skill_2[evade].prob']) },
      };
    }
    return { kind: 'instant' };
  });
  return {
    skills, skill,
    install(battle, unit) {
      const talentP = num(t0.prob);
      if (talentP > 0) {
        battle.addBuff(unit, {
          key: 'jaksel:talentDodge', mods: { dodgePhys: talentP }, persist: true, allowDead: true, tags: ['talent'],
        });
      }
      const moduleP = num(tb.prob);
      if (moduleP > 0) {
        battle.addBuff(unit, {
          key: 'jaksel:moduleDodge', mods: { dodgePhys: moduleP }, persist: true, allowDead: true, tags: ['talent'],
        });
      }
      const aspd = num(t0['charge_atk_speed_on_evade.attack_speed']);
      const aspdDur = num(t0['charge_atk_speed_on_evade.duration']);
      // Registered before the counter so the ASPD is on the interval the counter reads.
      battle.on('dodge', (ctx) => {
        if (ctx.target !== unit || !ctx.cancelled || ctx.dmg?.type !== 'phys') return;
        if (!(aspd > 0) || !(aspdDur > 0)) return;
        battle.addBuff(unit, {
          key: 'jaksel:evadeAspd', mods: { aspd }, duration: aspdDur, refresh: 'replace', tags: ['talent'],
        });
      }, { owner: unit });
      battle.on('dodge', (ctx) => {
        if (ctx.target !== unit || !ctx.cancelled || ctx.dmg?.type !== 'phys') return;
        const running = () => up(unit) && unit.skill?.active && unit.skill.id === S2;
        if (!running() || !unit.canAct || unit.s.flags.disarm || battle.tickCount < (unit.mem.jakselReady ?? 0)) return;
        const target = counterTarget(battle, unit);
        const scale = num(s2['attack@atk_scale']);
        if (!target || !(scale > 0)) return;
        const T = unit.s.intervalExact * num(s2.base_attack_time, 1), act = unit.skill.activations;
        unit.mem.jakselReady = battle.tickCount + waitTicks(T);
        const { wind } = swingPlan(unit.def.skillAnims?.[1], T);
        const strike = (late) => {
          if (!running() || unit.skill.activations !== act || !target.alive) return;
          const rest = unit.mem.jakselReady - battle.tickCount;
          if (!late && !unit.canAct && rest > 0) { battle.after(rest * TICK, () => strike(true), { owner: unit }); return; }
          battle.dealDamage(unit, target, {
            amount: unit.s.atk * scale, type: 'phys', isSkill: true, tags: ['skill', 'jaksel:counter'],
          });
        };
        battle.after(wind * TICK, () => strike(false), { owner: unit });
      }, { owner: unit });
    },
  };
}

export default { char_347_jaksel: jaksel };
