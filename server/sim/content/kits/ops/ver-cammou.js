// server/sim/content/kits/ops/ver-cammou.js — 卡达 (char_328_cammou), 规程·序列Ⅰ.
// The unreleased drone ramp is the funnel profession (init_atk_scale / delta / max). max_stack_cnt is that ramp's
// stack cap, not a drone count.
// S2 同步索敌攻击: a larger range, ATK +atk, and her drone released (../shared/drones.js, the branch's rule: her attack sends it,
// it locks and attacks at once, drops a target it can no longer attack and leaves again with her next attack); her own
// hits and the drone's stun the enemy with attack@prob for attack@stun s.

import { releasedDrones } from '../shared/drones.js';
import { num, skillBbOf, statBuff, talentBb } from '../shared/tier1.js';
import { gridOf, kitSkills, posDur } from '../shared/version.js';

const S1 = 'skcom_atk_up[2]';
const S2 = 'skchr_cammou_2';
const DRONE = 'cammou:drone';

function maybeStun(battle, unit, target, prob, dur) {
  if (!(dur > 0) || !target?.alive || !battle.rng.chance(prob)) return;
  battle.applyStatus(target, 'stun', { duration: dur, source: unit });
}

function cammou(_bb, chess, def) {
  const aspd = num(talentBb(chess, 0).attack_speed);
  const s2 = skillBbOf(chess, S2);
  const prob = num(s2['attack@prob']);
  const stun = num(s2['attack@stun']);
  const { skills, skill } = kitSkills(chess, def, (id, rec, sbb) => {
    if (id === S1) return { kind: 'duration', duration: posDur(rec), mods: { atkPct: num(sbb.atk) } };
    if (id === S2) {
      const g = gridOf(rec);
      return {
        kind: 'duration', duration: posDur(rec),
        mods: { atkPct: num(sbb.atk) },
        targeting: g ? { rangeGrid: g } : undefined,
        ...releasedDrones({ tag: DRONE, onHit: ({ battle, unit, target }) => maybeStun(battle, unit, target, prob, stun) }),
      };
    }
    return { kind: 'instant' };
  });
  return {
    skills, skill,
    install(battle, unit) {
      if (aspd) statBuff(battle, unit, 'cammou:sync', { aspd });
      battle.on('hit', (ctx) => {
        if (ctx.source !== unit || !unit.skill || unit.skill.id !== S2 || !unit.skill.active) return;
        const dmg = ctx.dmg;
        if (!dmg?.isAttack || !ctx.target) return;
        const tags = dmg.tags || [];
        if (tags.includes('drone') || tags.includes('addition') || tags.includes('funnel') || tags.includes(DRONE)) return;
        maybeStun(battle, unit, ctx.target, prob, stun);
      }, { owner: unit });
    },
  };
}

export default { char_328_cammou: cammou };
