// server/sim/content/kits/ops/chess_char_1_11-skgoat.js — 地灵 (char_183_skgoat), tier 1.
// Conventions of the tier-1 kits: ../shared/tier1.js; kit contract and rules: ../README.md.

import { moduleOn, num, skillBbOf, talentBb, traitBb } from '../shared/tier1.js';

// PRTS 地灵 / 流沙化 and client prefab skchr_skgoat_2 (26-04-13-12-31-42_e9b560): each selectable enemy in range gets
// slow3_s_2[aura] with waitFirstTriggerInterval = 0. Leaving removes the aura and its timer.
// Its ON_BUFF_TRIGGER creates the ordinary sluggish status, which keeps its own duration.
function quicksand(interval, duration) {
  function pulse({ battle, unit }) {
    const prev = unit.mem.quicksandDue;
    const current = new Map();
    for (const enemy of battle.enemiesInKeys(unit.rangeKeys, unit, { canHitFly: true })) {
      let due = prev?.get(enemy) ?? battle.time;
      if (battle.time + 1e-9 >= due) {
        battle.applyStatus(enemy, 'sluggish', { duration, source: unit });
        due += interval;
      }
      current.set(enemy, due);
    }
    unit.mem.quicksandDue = current;
  }
  return {
    kind: 'duration',
    flags: { disarm: true },
    attack: { noAttack: true },
    onStart(ctx) {
      ctx.unit.mem.quicksandDue = new Map();
      pulse(ctx);
    },
    onTick(ctx) {
      // SkillRuntime calls onTick before ending the skill on its expiry tick.
      if (ctx.skill.timeLeft > ctx.dt + 1e-9) pulse(ctx);
    },
    onEnd({ unit }) { unit.mem.quicksandDue = null; },
  };
}

export default {
  // ---------------------------------------------------------------------------------------------------------------
  // 1_11 地灵 攻击力强化·β型: ATK +atk. Elite 地质勘探: trait 停顿 +sluggish s (module trait 1.2 s included).
  chess_char_1_11_a: (bb, chess) => {
    const add = num(talentBb(chess, 0).sluggish);
    const s2 = skillBbOf(chess, 'skchr_skgoat_2');
    // PRTS 流沙化 备注: DEC-Y replaces the base slow, then 地质勘探 extends it.
    const baseSlow = num(moduleOn(chess) ? traitBb(chess).sluggish : s2.sluggish, 0.8);
    const kit = {
      skill: { kind: 'duration', mods: { atkPct: num(bb.atk) } },
      skills: { skchr_skgoat_2: quicksand(num(s2.interval), baseSlow + add) },
    };
    if (add > 0) kit.trait = { onHitStatus: { key: 'sluggish', duration: num(traitBb(chess).sluggish, 0.8) + add } };
    return kit;
  },
};
